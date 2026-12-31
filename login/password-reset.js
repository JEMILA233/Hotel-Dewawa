// Guest recovery only. The front desk uses its own, separate administrator account.
const { randomBytes, timingSafeEqual } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { parseEnv } = require('node:util');

const lifetime = 15 * 60 * 1000;
const invalidLink = 'This link has expired or was already used. Request a new link.';
const emailPattern = /^[^\s@<>,;:"\\()[\]\x00-\x1f]+@[a-z0-9.-]+\.[a-z0-9-]+$/i;

// Only the operator can choose the link origin. Never build it from an HTTP Host header.
function setupDelivery(dataDir, port) {
    const file = path.join(dataDir, 'mail.env');
    const settings = fs.existsSync(file) ? parseEnv(fs.readFileSync(file, 'utf8')) : {};
    const value = key => process.env[key] ?? settings[key];
    const production = process.env.NODE_ENV === 'production';
    const base = new URL(value('DEWAWA_PUBLIC_URL') || 'http://localhost:' + port);
    const local = ['localhost', '127.0.0.1'].includes(base.hostname);
    if (base.username || base.password || base.pathname !== '/' || base.search || base.hash ||
        (production && local) || (base.protocol !== 'https:' && !(local && base.protocol === 'http:'))) {
        throw new Error('Check DEWAWA_PUBLIC_URL');
    }

    // Local development only. This private file is outside the site and never served by Node.
    if (process.argv.includes('--preview-reset')) {
        if (production || !local) throw new Error('Local preview is disabled');
        const preview = path.join(dataDir, 'reset-preview.txt');
        console.log('Local password reset preview enabled. Test messages go to ' + preview);
        return {
            origin: base.origin,
            preview: true,
            async send(email, text) {
                await fs.promises.writeFile(preview, text, { mode: 0o600 });
            }
        };
    }

    const user = value('DEWAWA_SMTP_USER');
    const pass = value('DEWAWA_SMTP_PASS');
    const smtpPort = Number(value('DEWAWA_SMTP_PORT') || 465);
    if (!user || !emailPattern.test(user) || !pass || ![465, 587].includes(smtpPort)) return null;
    const mailer = require('nodemailer').createTransport({
        host: value('DEWAWA_SMTP_HOST') || 'smtp.gmail.com',
        port: smtpPort,
        secure: smtpPort === 465,
        requireTLS: true,
        auth: { user, pass },
        connectionTimeout: 10000,
        greetingTimeout: 10000,
        socketTimeout: 20000,
        disableFileAccess: true,
        disableUrlAccess: true
    });
    return {
        origin: base.origin,
        preview: false,
        verify: () => mailer.verify(),
        send(email, text) {
            return mailer.sendMail({
                from: { name: 'Hotel Dewawa', address: user },
                to: { address: email },
                subject: 'Reset your Hotel Dewawa password',
                text
            });
        }
    };
}

module.exports = function passwordReset({ db, dataDir, port, check, field, json, digest,
                                          validPassword, hashPassword, limitAttempts }) {
    // One current link per guest. Deleting the account also removes its reset link.
    db.exec('CREATE TABLE IF NOT EXISTS password_resets (' +
        'guest_id INTEGER PRIMARY KEY REFERENCES guests(id) ON DELETE CASCADE,' +
        'digest TEXT NOT NULL UNIQUE, expires INTEGER NOT NULL)');
    const clearExpired = db.prepare('DELETE FROM password_resets WHERE expires <= ?');
    clearExpired.run(Date.now());
    let delivery;
    try {
        delivery = setupDelivery(dataDir, port);
    } catch {
        console.error('Password recovery is unavailable. Check mail.env and run npm ci in the login folder.');
    }

    // Limit mail per account as well as by network address. Keep the response identical
    // for unknown addresses, repeated requests and ordinary deliveries.
    const sent = new Map();
    async function issueLink(email, next) {
        const now = Date.now();
        clearExpired.run(now);
        for (const [key, record] of sent) if (record.end <= now) sent.delete(key);
        const guest = db.prepare('SELECT id FROM guests WHERE email=?').get(email);
        if (!guest) return;
        const record = sent.get(guest.id) || { count: 0, last: 0, end: now + 3600000 };
        if (record.count >= 3 || now - record.last < 60000) return;
        sent.set(guest.id, { ...record, last: now, count: record.count + 1 });

        const token = randomBytes(32).toString('hex');
        const fingerprint = digest(token);
        db.prepare('INSERT INTO password_resets(guest_id, digest, expires) VALUES(?,?,?) ' +
            'ON CONFLICT(guest_id) DO UPDATE SET digest=excluded.digest, expires=excluded.expires')
            .run(guest.id, fingerprint, now + lifetime);

        // The browser removes the fragment before drawing the form. It never goes in HTTP access logs.
        const link = new URL('/reset-password.html', delivery.origin);
        if (next === 'booking' || next === 'review') link.searchParams.set('next', next);
        link.hash = token;
        const text = [
            'Hotel Dewawa', '',
            'Use this private link to choose a new guest password. It expires in 15 minutes.',
            link.href, '',
            'If you did not request a reset, ignore this email. Your password has not changed.',
            'Never share this link, even with hotel staff.'
        ].join('\n');
        try {
            await delivery.send(email, text);
        } catch {
            // Provider errors may contain credentials or recipient details. Keep them out of logs.
            db.prepare('DELETE FROM password_resets WHERE digest=?').run(fingerprint);
            console.error('Password reset delivery failed. Check your email settings and connection.');
        }
    }

    return async function handleRecovery(req, res, route, form) {
        if (route === '/api/forgot-password') {
            limitAttempts(req, 'reset-mail', 10);
            const email = field(form.email, 'email', 254, true).toLowerCase();
            check(emailPattern.test(email), 'Enter a valid email address.');
            check(delivery, 'Password recovery is unavailable right now. Please contact reception.', 503);
            // Do not make the browser wait for SMTP or reveal whether the email is registered.
            json(res, { ok: true, preview: delivery.preview }, 202);
            setImmediate(() => issueLink(email, form.next).catch(() => {
                console.error('Could not prepare the password reset email.');
            }));
            return;
        }

        limitAttempts(req, 'reset-token');
        check(typeof form.token === 'string' && /^[a-f0-9]{64}$/.test(form.token), invalidLink, 410);
        const fingerprint = digest(form.token);
        const guest = db.prepare('SELECT g.id,g.password_hash,g.salt FROM password_resets r ' +
            'JOIN guests g ON g.id=r.guest_id WHERE r.digest=? AND r.expires>?')
            .get(fingerprint, Date.now());
        check(guest, invalidLink, 410);
        // Merely opening a link never consumes it. Email security scanners may open links first.
        if (route === '/api/reset-password/check') return json(res, { ok: true });

        validPassword(form.password);
        check(form.password === form.confirm, 'The passwords do not match.');
        const previous = await hashPassword(form.password, guest.salt);
        check(!timingSafeEqual(previous, guest.password_hash), 'Choose a different password from your current one.');
        const salt = randomBytes(16).toString('hex');
        const hash = await hashPassword(form.password, salt);

        // Recheck expiry and ownership after hashing. Only one simultaneous submission can win.
        db.exec('BEGIN IMMEDIATE');
        try {
            const consumed = db.prepare('DELETE FROM password_resets WHERE guest_id=? AND digest=? AND expires>?')
                .run(guest.id, fingerprint, Date.now());
            check(consumed.changes === 1, invalidLink, 410);
            const changed = db.prepare('UPDATE guests SET salt=?,password_hash=? WHERE id=? AND salt=?')
                .run(salt, hash, guest.id, guest.salt);
            check(changed.changes === 1, invalidLink, 410);
            db.prepare('DELETE FROM sessions WHERE guest_id=?').run(guest.id);
            db.exec('COMMIT');
        } catch (error) {
            db.exec('ROLLBACK');
            throw error;
        }
        return json(res, { ok: true });
    };
};

// The hotel can check its outgoing email credentials without sending a guest message.
if (require.main === module) {
    async function verifyMail() {
        const dataDir = process.env.DEWAWA_DATA || path.join(require('node:os').homedir(), '.hotel-dewawa');
        const delivery = setupDelivery(dataDir, process.env.PORT || 3100);
        if (!delivery?.verify) throw new Error('Missing email settings');
        await delivery.verify();
        console.log('Email sign-in succeeded. Password reset links will open at ' + delivery.origin);
    }
    verifyMail().catch(() => {
        console.error('Email sign-in failed. Check mail.env, your app password and your connection. Run npm ci in login first.');
        process.exitCode = 1;
    });
}