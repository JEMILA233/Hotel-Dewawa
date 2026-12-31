// Run with "npm test" in login/. Uses a temporary database and never emails a real guest.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { spawn } = require('node:child_process');
const { createServer } = require('node:net');
const { createHash } = require('node:crypto');
const { mkdtempSync, readFileSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { setTimeout: wait } = require('node:timers/promises');
const { DatabaseSync } = require('node:sqlite');

async function start(t, mode = 'test') {
    const dir = mkdtempSync(path.join(tmpdir(), 'dewawa-test-'));
    const probe = createServer().listen(0, '127.0.0.1');
    await once(probe, 'listening');
    const port = probe.address().port;
    await new Promise(resolve => probe.close(resolve));
    const base = 'http://127.0.0.1:' + port;
    const child = spawn(process.execPath, [path.resolve(__dirname, '../server.js'), '--preview-reset'], {
        env: {
            ...process.env, DEWAWA_DATA: dir, PORT: String(port), NODE_ENV: mode,
            PAYSTACK_SECRET_KEY: '',
            DEWAWA_PUBLIC_URL: base, DEWAWA_SMTP_USER: '', DEWAWA_SMTP_PASS: ''
        }
    });
    let db;
    t.after(async () => {
        db?.close();
        if (child.exitCode === null && child.signalCode === null) {
            const stopped = once(child, 'exit');
            child.kill();
            await stopped;
        }
        rmSync(dir, { recursive: true, force: true });
    });
    for (let i = 0; i < 100; i++) {
        if (child.exitCode !== null) assert.fail('Test server did not start.');
        if (await fetch(base + '/api/session').then(r => r.ok, () => false)) break;
        await wait(40);
    }
    db = new DatabaseSync(path.join(dir, 'guests.sqlite'));
    db.exec('PRAGMA busy_timeout = 5000');
    async function request(route, data, cookie = '', method = data ? 'POST' : 'GET') {
        const r = await fetch(base + '/api/' + route, {
            method,
            headers: { 'Content-Type': 'application/json', 'X-Dewawa': 'guest', cookie },
            body: data && JSON.stringify(data)
        });
        const body = await r.json();
        return { status: r.status, body, cookie: r.headers.get('set-cookie')?.split(';')[0] };
    }
    async function linkFor(email) {
        const result = await request('forgot-password', { email, next: 'booking' });
        assert.equal(result.status, 202);
        for (let i = 0; i < 100; i++) {
            let preview;
            try { preview = readFileSync(path.join(dir, 'reset-preview.txt'), 'utf8'); } catch {}
            const token = preview?.match(/#([0-9a-f]{64})/)?.[1];
            if (token) {
                const row = db.prepare('SELECT r.digest FROM password_resets r JOIN guests g ON g.id=r.guest_id WHERE g.email=?').get(email);
                if (row?.digest === createHash('sha256').update(token).digest('hex')) {
                    assert.ok(preview.includes(base + '/reset-password.html?next=booking#'));
                    return token;
                }
            }
            await wait(20);
        }
        assert.fail('The test reset link was not generated.');
    }
    return { request, linkFor, db, base };
}

const original = 'Temporary guest password';
const password = 'Different guest password';
const guest = email => ({ name: 'Test Guest', email, password: original });
const reset = token => ({ token, password, confirm: password });

test('private responses, single use, concurrent submissions and revoked sessions', async t => {
    const { request, linkFor, db, base } = await start(t);
    const user = guest('test@example.org');
    const first = await request('register', user);
    const second = await request('login', { ...user, remember: true });
    assert.ok(first.cookie && second.cookie);
    const unknown = await request('forgot-password', { email: 'unknown@example.org' });
    const token = await linkFor(user.email);
    const repeated = await request('forgot-password', { email: user.email });
    assert.deepEqual(unknown, repeated);
    assert.deepEqual(repeated.body, { ok: true, preview: true });
    assert.equal(db.prepare('SELECT count(*) AS n FROM password_resets').get().n, 1);
    assert.equal((await fetch(base + '/reset-preview.txt')).status, 404);
    assert.equal((await fetch(base + '/password-reset.js')).status, 404);
    assert.equal((await request('reset-password/check', { token })).status, 200);
    assert.equal((await request('reset-password/check', { token: '0'.repeat(64) })).status, 410);
    assert.equal((await request('reset-password', { ...reset(token), confirm: original })).status, 400);
    assert.equal((await request('reset-password', { token, password: original, confirm: original })).status, 400);
    assert.equal((await request('reset-password', { token, password: 'short', confirm: 'short' })).status, 400);
    assert.ok((await request('session', null, first.cookie)).body.guest);
    const replies = await Promise.all([request('reset-password', reset(token)), request('reset-password', reset(token))]);
    assert.deepEqual(replies.map(r => r.status).sort(), [200, 410]);
    assert.ok(replies.every(r => !r.cookie));
    for (const session of [first, second]) {
        assert.equal((await request('session', null, session.cookie)).body.guest, null);
    }
    assert.equal((await request('reset-password', reset(token))).status, 410);
    assert.equal((await request('login', user)).status, 401);
    assert.equal((await request('login', { ...user, password })).status, 200);
});

test('expiry, normal password changes and account removal cancel pending resets', async t => {
    const { request, linkFor, db } = await start(t);
    for (const action of ['expiry', 'password', 'delete']) {
        const user = guest(action + '@example.org');
        const account = await request('register', user);
        const token = await linkFor(user.email);
        if (action === 'expiry') {
            db.exec('UPDATE password_resets SET expires=1');
        } else if (action === 'password') {
            assert.equal((await request('password', { current: original, password }, account.cookie, 'PUT')).status, 200);
        } else {
            assert.equal((await request('account', { current: original, confirm: true }, account.cookie, 'DELETE')).status, 200);
            assert.equal((await request('register', user)).status, 200);
        }
        assert.equal((await request('reset-password/check', { token })).status, 410);
        assert.equal((await request('reset-password', reset(token))).status, 410);
    }
});

test('production refuses local previews and missing mail settings', async t => {
    const { request } = await start(t, 'production');
    assert.equal((await request('forgot-password', { email: 'nobody@example.org' })).status, 503);
});