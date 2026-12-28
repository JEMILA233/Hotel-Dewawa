// Hotel Dewawa, local administrator recovery. Node.js 24 or later.
// Stop the server first. Run this from a private terminal on the server computer.
const { DatabaseSync } = require('node:sqlite');
const { randomBytes, scryptSync } = require('node:crypto');
const { existsSync } = require('node:fs');
const { homedir } = require('node:os');
const { join } = require('node:path');
const { createInterface } = require('node:readline/promises');
const { Writable } = require('node:stream');

async function resetAdmin() {
    if (!process.stdin.isTTY || !process.stdout.isTTY) {
        throw new Error('Run this file directly in the VS Code terminal.');
    }
    const folder = process.env.DEWAWA_DATA || join(homedir(), '.hotel-dewawa');
    const file = join(folder, 'guests.sqlite');
    if (!existsSync(file)) {
        throw new Error('Database not found. Use the same Windows account and data folder that ran the hotel server.');
    }

    const db = new DatabaseSync(file);
    try {
        const exists = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='staff'").get();
        const admin = exists && db.prepare('SELECT email, salt FROM staff WHERE id=1').get();
        if (!admin) {
            throw new Error('No admin account found. Start the hotel server and use the first-time setup code at /admin.html.');
        }
        console.log('Admin email:', admin.email);
        console.log('Choose a new password of 10 to 128 characters. This signs out every admin session.');
        console.log('Typing is hidden. Press Ctrl+C to cancel.');

        // Send the terminal echo to a silent stream. No password is stored in shell history.
        const silent = new Writable({ write(chunk, encoding, done) { done(); } });
        const rl = createInterface({ input: process.stdin, output: silent, terminal: true, historySize: 0 });
        const cancel = new AbortController();
        rl.on('SIGINT', () => cancel.abort());
        rl.on('close', () => cancel.abort());
        const ask = label => {
            process.stdout.write(label);
            return rl.question('', { signal: cancel.signal });
        };
        let password;
        try {
            password = await ask('New password: ');
            if (password.trim().length < 10 || password.length > 128) {
                throw new Error('Use a password of 10 to 128 characters. Run the command again.');
            }
            const repeat = await ask('\nConfirm new password: ');
            if (password !== repeat) throw new Error('Passwords did not match. Run the command again.');
        } finally {
            rl.close();
            process.stdout.write('\n');
        }

        // Use the same password settings as login/server.js.
        const salt = randomBytes(16).toString('hex');
        const hash = scryptSync(password, salt, 64, {
            N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024
        });
        db.exec('BEGIN IMMEDIATE');
        try {
            const saved = db.prepare('UPDATE staff SET salt=?, password_hash=? WHERE id=1 AND salt=? AND email=?')
                .run(salt, hash, admin.salt, admin.email);
            if (saved.changes !== 1) throw new Error('The admin account changed. Check the account and try again.');
            db.exec('DELETE FROM staff_sessions');
            db.exec('COMMIT');
        } catch (error) {
            db.exec('ROLLBACK');
            throw error;
        }
        console.log('Password reset. Restart the hotel server and sign in at http://localhost:3100/admin.html');
    } finally {
        db.close();
    }
}

resetAdmin().catch(error => {
    console.error(error.name === 'AbortError' ? 'Reset cancelled.' : error.message);
    process.exitCode = 1;
});