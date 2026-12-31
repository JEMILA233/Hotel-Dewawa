// Hotel Dewawa • guest accounts. Run with Node.js 24 or later.
const http = require('node:http');
const path = require('node:path');
const fs = require('node:fs');
const { homedir } = require('node:os');
const { randomBytes, createHash, scrypt, timingSafeEqual } = require('node:crypto');
const derive = require('node:util').promisify(scrypt);
const { DatabaseSync } = require('node:sqlite');

const port = Number(process.env.PORT || 3100);
const host = '127.0.0.1';
const publicDir = path.join(__dirname, 'public');
// Keep personal data outside both the website and VS Code Live Server.
const dataDir = process.env.DEWAWA_DATA || path.join(homedir(), '.hotel-dewawa');
fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
// Private settings stay outside the website. Mail and payment keys are separate.
// Environment variables supplied by a host take priority over the local file.
const paymentSettings = path.join(dataDir, 'paystack.env');
if (fs.existsSync(paymentSettings)) {
    const values = require('node:util').parseEnv(fs.readFileSync(paymentSettings, 'utf8'));
    for (const key of ['PAYSTACK_SECRET_KEY','PAYSTACK_WEBHOOK_SECRET','DEWAWA_PUBLIC_URL','DEWAWA_LIVE_PAYMENTS']) {
        if (values[key] && process.env[key] === undefined) process.env[key] = values[key];
    }
}
const db = new DatabaseSync(path.join(dataDir, 'guests.sqlite'));
// 1. Add the feedback table to the existing guest database. Keep existing accounts.
db.exec(`
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS guests (
        id INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        email TEXT NOT NULL UNIQUE,
        salt TEXT NOT NULL,
        password_hash BLOB NOT NULL,
        location TEXT NOT NULL DEFAULT '',
        phone TEXT NOT NULL DEFAULT '',
        photo TEXT NOT NULL DEFAULT '',
        joined INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sessions (
        digest TEXT PRIMARY KEY,
        guest_id INTEGER NOT NULL REFERENCES guests(id) ON DELETE CASCADE,
        expires INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS feedback (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        guest_id INTEGER NOT NULL REFERENCES guests(id) ON DELETE CASCADE,
        rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
        message TEXT NOT NULL,
        share INTEGER NOT NULL DEFAULT 0 CHECK (share IN (0,1)),
        created INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS by_guest ON feedback(guest_id, created DESC);
    CREATE INDEX IF NOT EXISTS public_feedback ON feedback(id DESC) WHERE share=1;
`);

// 2. Validate incoming forms and send JSON responses.
function check(test, message, status = 400) {
    if (!test) throw Object.assign(new Error(message), { status });
}

function field(value, label, limit, required = false) {
    check(typeof value === 'string', 'Check the ' + label + ' field.');
    const clean = value.trim();
    check(!required || clean.length, 'Enter your ' + label + '.');
    check(clean.length <= limit, 'Please shorten your ' + label + '.');
    return clean;
}

function json(res, value, status = 200) {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(value));
}

async function readForm(req, limit) {
    check(req.headers['content-type']?.split(';')[0] === 'application/json', 'Expected a JSON form.', 415);
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
        size += chunk.length;
        check(size <= limit, 'The form is too large. Check the photo or text length.', 413);
        chunks.push(chunk);
    }
    let data;
    try { data = JSON.parse(Buffer.concat(chunks).toString()); } catch {}
    check(data && typeof data === 'object' && !Array.isArray(data), 'Please check the form.');
    return data;
}

// 3. Each password has its own random salt. Only a derived hash goes into SQLite.
function hashPassword(password, salt) {
    return derive(password, salt, 64, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 });
}

function validPassword(value) {
    check(typeof value === 'string' && value.trim().length >= 10 && value.length <= 128,
        'Use a password with 10 to 128 characters.');
}

const attempts = new Map();
function limitAttempts(req, group = 'account', maximum = 25) {
    const key = group + ':' + req.socket.remoteAddress;
    const now = Date.now();
    for (const [ip, record] of attempts) if (record.end <= now) attempts.delete(ip);
    const record = attempts.get(key) || { count: 0, end: now + 600000 };
    check(++record.count <= maximum, 'Please wait ten minutes before trying again.', 429);
    attempts.set(key, record);
}

// 4. Look up a guest from their sign-in cookie, never from a form field.
const digest = token => createHash('sha256').update(token).digest('hex');
function sessionId(req) {
    const cookie = /(?:^|;\s*)dewawa_guest=([a-f0-9]{64})(?:;|$)/.exec(req.headers.cookie || '');
    return cookie ? digest(cookie[1]) : '';
}
function userId(req) {
    return db.prepare('SELECT guest_id FROM sessions WHERE digest = ? AND expires > ?')
        .get(sessionId(req), Date.now())?.guest_id;
}
function cookie(req, res, value, duration) {
    const secure = req.socket.encrypted || req.headers['x-forwarded-proto'] === 'https';
    res.setHeader('Set-Cookie', 'dewawa_guest=' + value + '; Path=/; HttpOnly; SameSite=Lax' +
        (secure ? '; Secure' : '') + (duration === undefined ? '' : '; Max-Age=' + duration));
}
function signIn(req, res, id, remember = false) {
    const token = randomBytes(32).toString('hex');
    const seconds = remember ? 30 * 86400 : 12 * 3600;
    db.prepare('DELETE FROM sessions WHERE digest = ? OR expires <= ?').run(sessionId(req), Date.now());
    db.prepare('INSERT INTO sessions VALUES (?, ?, ?)').run(digest(token), id, Date.now() + seconds * 1000);
    cookie(req, res, token, remember ? seconds : undefined);
    hotel.endVisit(req,res,id);
}

// 5. Return only this guest’s contact details, photo and feedback.
function account(id) {
    const guest = db.prepare('SELECT name, email, location, phone, joined, photo FROM guests WHERE id = ?').get(id);
    const reviews = db.prepare(`SELECT id, rating, message, share, created FROM feedback
        WHERE guest_id = ? ORDER BY created DESC, id DESC`).all(id);
    return { guest, reviews };
}

// The homepage requests one shared review at a time, including its current photo.
// A link from review history can open a specific shared review.
function publicReview(req) {
    const params = new URL(req.url, 'http://localhost').searchParams;
    const total = db.prepare('SELECT count(*) AS n FROM feedback WHERE share=1').get().n;
    if (!total) return { total: 0, page: 0, review: null };

    let page = Number(params.get('page'));
    const target = Number(params.get('review'));
    if (Number.isSafeInteger(target) && target > 0) {
        const position = db.prepare(`
            SELECT count(*) AS n FROM feedback WHERE share=1 AND id >= ?
            HAVING min(id)=?
        `).get(target, target);
        page = position?.n || 1;
    }
    if (!Number.isSafeInteger(page) || page < 1 || page > total) page = 1;
    const row = db.prepare(`
        SELECT f.id, f.rating, f.message, g.name, g.photo
        FROM feedback f JOIN guests g ON g.id = f.guest_id
        WHERE f.share=1 ORDER BY f.id DESC LIMIT 1 OFFSET ?
    `).get(page - 1);
    return {
        total, page,
        review: {
            id: row.id,
            firstName: row.name.trim().split(/\s+/)[0],
            photo: row.photo,
            rating: row.rating,
            message: row.message
        }
    };
}

// Operations use the same SQLite file as the guest accounts.
const hotel = require('./hotel.js')({ db, check, field, json, userId, digest, validPassword, hashPassword });
const recovery = require('./password-reset.js')({
    db, dataDir, port, check, field, json, digest, validPassword, hashPassword, limitAttempts
});

// 6. Read public reviews, sign in, create an account or sign out.
async function api(req, res, route) {
    const method = req.method;
    if (method === 'GET' && route === '/api/reviews') {
        return json(res, publicReview(req));
    }
    if (method === 'GET' && route === '/api/session') {
        const id = userId(req);
        const guest = id ? db.prepare('SELECT name, photo FROM guests WHERE id=?').get(id) : null;
        return json(res, { guest });
    }
    if (method !== 'GET') {
        check(!req.headers['sec-fetch-site'] || req.headers['sec-fetch-site'] === 'same-origin',
            'Open the guest login in the same browser tab.', 403);
        check(req.headers['x-dewawa'] === 'guest', 'Please reload the page.', 403);
    }
    // Check staff access before accepting a larger room photo upload.
    const roomUpdate = method === 'PUT' && /^\/api\/admin\/rooms\/[a-z]+\/photo$/.test(route);
    if (roomUpdate) hotel.requireAdmin(req);
    const profileUpdate = method === 'PUT' && route === '/api/profile';
    if (profileUpdate) check(userId(req), 'Please sign in again.', 401);
    const form = method === 'GET' ? {} : await readForm(req, roomUpdate ? 1050000 : profileUpdate ? 560000 : 8192);
    // Guest recovery is available before sign-in, with the same form protection as login.
    if (method === 'POST' && ['/api/forgot-password', '/api/reset-password/check', '/api/reset-password'].includes(route)) {
        return recovery(req, res, route, form);
    }
    if (/^\/api\/(hotel|room-photos|availability|bookings|contact|admin)(?:\/|$)/.test(route)) {
        return hotel(req, res, route, form);
    }
    if (method === 'POST' && ['/api/register', '/api/login'].includes(route)) {
        limitAttempts(req);
        const email = field(form.email, 'email', 254, true).toLowerCase();
        check(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email), 'Enter a valid email address.');
        if (route === '/api/register') {
            const name = field(form.name, 'name', 70, true);
            validPassword(form.password);
            const salt = randomBytes(16).toString('hex');
            const hash = await hashPassword(form.password, salt);
            const insert = db.prepare(`INSERT OR IGNORE INTO guests(name,email,salt,password_hash,joined)
                VALUES (?, ?, ?, ?, ?)`).run(name, email, salt, hash, Date.now());
            check(insert.changes, 'An account with that email already exists. Please sign in.', 409);
            signIn(req, res, insert.lastInsertRowid);
        } else {
            const existing = db.prepare('SELECT id, password_hash, salt FROM guests WHERE email = ?').get(email);
            const invalid = 'The email or password is incorrect.';
            check(typeof form.password === 'string' && form.password.length <= 128, invalid, 401);
            const hash = await hashPassword(form.password, existing?.salt || randomBytes(16).toString('hex'));
            check(existing && timingSafeEqual(existing.password_hash, hash), invalid, 401);
            // An old password must not open a new session during a password change.
            check(db.prepare('SELECT 1 FROM guests WHERE id = ? AND salt = ?').get(existing.id, existing.salt), invalid, 401);
            signIn(req, res, existing.id, form.remember === true);
        }
        return json(res, { ok: true });
    }
    if (route === '/api/logout' && method === 'POST') {
        db.prepare('DELETE FROM sessions WHERE digest = ?').run(sessionId(req));
        cookie(req, res, '', 0);
        hotel.endVisit(req,res);
        return json(res, { ok: true });
    }

    // 7. The remaining routes require a signed-in guest.
    const id = userId(req);
    check(id, 'Your session has ended. Please sign in again.', 401);
    if (method === 'GET' && route === '/api/me') return json(res, account(id));

    // Delete only the current guest. Never use an account ID supplied by the browser.
    if (method === 'DELETE' && route === '/api/account') {
        limitAttempts(req);
        check(form.confirm === true, 'Confirm that you want to delete your account.');
        check(typeof form.current === 'string' && form.current.length > 0 && form.current.length <= 128,
            'Enter your current password.');
        const guest = db.prepare('SELECT salt, password_hash FROM guests WHERE id=?').get(id);
        const hash = await hashPassword(form.current, guest.salt);
        check(timingSafeEqual(guest.password_hash, hash), 'Your current password is incorrect.');

        // Password checks take time. Verify the session and password version again at deletion.
        // Foreign keys remove reviews and sessions, and detach the hotel's reservation records.
        const deleted = db.prepare(`DELETE FROM guests WHERE id=? AND salt=? AND EXISTS (
            SELECT 1 FROM sessions WHERE guest_id=guests.id AND digest=? AND expires>?
        )`).run(id,guest.salt,sessionId(req),Date.now());
        check(deleted.changes === 1, 'Please sign in again.', 401);
        cookie(req, res, '', 0);
        hotel.endVisit(req,res);
        return json(res, { ok: true });
    }

    if (profileUpdate) {
        const name = field(form.name, 'name', 70, true);
        const location = field(form.location, 'location', 80);
        const phone = field(form.phone, 'phone number', 30);
        check(!phone || (/^\+?[\d(). -]+$/.test(phone) && phone.replace(/\D/g, '').length >= 5), 'Enter a valid phone number.');
        // The browser resizes the photo and exports a small JPEG before saving.
        const photo = field(form.photo, 'photo', 500000);
        if (photo) {
            check(/^data:image\/jpeg;base64,\/9j\/[0-9a-zA-Z+/]+=*$/.test(photo), 'Choose another photo.');
            const jpeg = Buffer.from(photo.split(',')[1], 'base64');
            check(jpeg.length >= 100 && jpeg.at(-2) === 255 && jpeg.at(-1) === 217, 'Choose another photo.');
        }
        db.prepare('UPDATE guests SET name=?, location=?, phone=?, photo=? WHERE id=?')
            .run(name, location, phone, photo, id);
    } else if (method === 'PUT' && route === '/api/password') {
        // Check the old password and sign out other devices after a change.
        limitAttempts(req);
        validPassword(form.password);
        check(typeof form.current === 'string' && form.current.length <= 128, 'Enter your current password.');
        const guest = db.prepare('SELECT password_hash, salt FROM guests WHERE id = ?').get(id);
        const old = await hashPassword(form.current, guest.salt);
        check(timingSafeEqual(guest.password_hash, old), 'Your current password is incorrect.');
        check(form.password !== form.current, 'Choose a different new password.');
        const salt = randomBytes(16).toString('hex');
        const hash = await hashPassword(form.password, salt);
        check(userId(req) === id, 'Please sign in again.', 401);
        db.exec('BEGIN IMMEDIATE');
        try {
            const changed = db.prepare('UPDATE guests SET salt=?, password_hash=? WHERE id=? AND salt=?')
                .run(salt, hash, id, guest.salt);
            check(changed.changes === 1, 'Please sign in again.', 401);
            db.prepare('DELETE FROM password_resets WHERE guest_id=?').run(id);
            db.prepare('DELETE FROM sessions WHERE guest_id=?').run(id);
            signIn(req, res, id);
            db.exec('COMMIT');
        } catch (error) {
            db.exec('ROLLBACK');
            throw error;
        }
    } else if (route === '/api/feedback' && method === 'POST' ||
            /^\/api\/feedback\/\d+$/.test(route) && ['PUT','DELETE'].includes(method)) {
        // Always match the review to the signed-in guest before editing or deleting.
        const reviewId = Number(route.split('/')[3]);
        const missing = 'That review is no longer available. Refresh the page.';
        if (method === 'DELETE') {
            const result = db.prepare('DELETE FROM feedback WHERE id=? AND guest_id=?').run(reviewId, id);
            check(result.changes, missing, 404);
        } else {
            const rating = form.rating;
            check(Number.isInteger(rating) && rating >= 1 && rating <= 5, 'Choose a star rating.');
            const message = field(form.message, 'feedback', 1000, true);
            // Only an explicit opt-in makes the review visible on the homepage.
            const share = form.share === true ? 1 : 0;
            if (method === 'POST') {
                db.prepare('INSERT INTO feedback(guest_id,rating,message,share,created) VALUES(?,?,?,?,?)')
                    .run(id, rating, message, share, Date.now());
            } else {
                const result = db.prepare('UPDATE feedback SET rating=?, message=?, share=? WHERE id=? AND guest_id=?')
                    .run(rating, message, share, reviewId, id);
                check(result.changes, missing, 404);
            }
        }
    } else {
        check(false, 'Page not found.', 404);
    }
    return json(res, account(id));
}

// 8. Use one Node server for the existing hotel website and the private account pages.
// The hotel's index.html is one folder above login/server.js.
const siteDir = path.join(__dirname, '..');
const types = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png',
    '.webp': 'image/webp', '.svg': 'image/svg+xml', '.woff2': 'font/woff2'
};

// Publish named pages and browser assets only. Keep the rest of the project private.
const files = new Map();
for (const name of ['css/theme.css', 'js/theme.js', 'index.html', 'css/style.css', 'css/account.css', 'js/script.js', 'js/account.js', 'css/stay.css', 'js/stay.js', 'js/messages.js']) {
    files.set('/' + name, path.join(siteDir, name));
}
for (const name of ['login.html', 'login.css', 'login.js', 'dashboard.html', 'dashboard.css', 'dashboard.js', 'icons.svg','checkout.html','checkout.js']) {
    files.set('/' + name, path.join(publicDir, name));
}
// A guest can open a recovery link even if this browser has an active session.
files.set('/reset-password.html', path.join(publicDir, 'login.html'));

// The staff login screen is public. All hotel records require an admin session.
for (const name of ['admin.html', 'admin.css', 'admin.js']) {
    files.set('/' + name, path.join(siteDir, 'admin', name));
}

function addAssets(directory, urlPrefix, extensions) {
    if (!fs.existsSync(directory)) return;
    for (const item of fs.readdirSync(directory, { withFileTypes: true })) {
        const extension = path.extname(item.name).toLowerCase();
        if (item.isFile() && extensions.includes(extension)) {
            files.set(urlPrefix + encodeURIComponent(item.name), path.join(directory, item.name));
        }
    }
}
const pictures = ['.jpg', '.jpeg', '.png', '.webp', '.svg'];
addAssets(path.join(siteDir, 'images'), '/images/', pictures);
addAssets(path.join(siteDir, 'fonts'), '/fonts/', ['.woff2']);
// Keep the login picture separate from any file of the same name on the homepage.
files.set('/images/login-bg.jpg', path.join(publicDir, 'images', 'login-bg.jpg'));

function redirect(res, location) {
    res.writeHead(303, { Location: location });
    res.end();
}
http.createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'");
    try {
        const url = new URL(req.url, 'http://localhost');
        const route = url.pathname;
        // Authenticate Paystack's raw request body separately from browser requests.
        if (route === '/api/paystack/webhook' && hotel.webhook) return await hotel.webhook(req,res);
        if (route === '/checkout.html') return redirect(res,'/index.html#my-bookings');
        if (route.startsWith('/api/')) return await api(req, res, route);
        check(['GET','HEAD'].includes(req.method), 'Method not allowed.', 405);
        // Everyone can browse the real homepage. Guest tools require a session.
        if (route === '/admin' || route === '/admin/') return redirect(res, '/admin.html');
        if (route === '/dashboard.html' && !userId(req)) return redirect(res, '/login.html');
        if (route === '/login.html' && userId(req)) {
            if (url.searchParams.get('next') === 'booking') return redirect(res, '/index.html#booking');
            return redirect(res, url.searchParams.get('next') === 'review' ? '/dashboard.html#write' : '/index.html');
        }
        const file = files.get(route === '/' ? '/index.html' : route);
        check(file && fs.existsSync(file), 'Page not found.', 404);
        if (route === '/' || route === '/index.html') {
            // The homepage stylesheet has online fallback fonts for missing local fonts.
            res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' data:; font-src 'self' https://cdn.jsdelivr.net https://cdnjs.cloudflare.com; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'");
        }
        const content = await fs.promises.readFile(file);
        res.writeHead(200, { 'Content-Type': types[path.extname(file).toLowerCase()] });
        res.end(content);
    } catch (error) {
        if (!error.status) console.error(error.message);
        json(res, { error: error.status ? error.message : 'Something went wrong. Please try again.' }, error.status || 500);
    }
}).on('error', error => {
    console.error(error.code === 'EADDRINUSE'
        ? 'Port ' + port + ' is in use. Stop your previous local server with Ctrl+C, then run node server.js again.'
        : error.message);
    process.exitCode = 1;
}).listen(port, host, () => {
    console.log('Hotel Dewawa is running at http://localhost:' + port);
    hotel.onStart();
});