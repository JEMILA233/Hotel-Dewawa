function build() {

    const fs = require('node:fs');
    const path = require('node:path');

    const photos = new Set();

    // Copy website files into the deployment folder.
    function copy(src, dest = src) {

        const out = 'dist/' + dest;

        fs.mkdirSync(path.dirname(out), {
            recursive: true
        });

        if (!/\.(html|css|js)$/.test(src)) {
            return fs.copyFileSync(src, out);
        }

        let text = fs.readFileSync(src, 'utf8');

        // Find images used by the website.
        for (const m of text.matchAll(
            /images\/([\w.-]+\.(?:jpe?g|png|webp|svg))\b/gi
        )) {
            photos.add(m[1]);
        }

        // Add a notice for the personal demo.
        text = text.replace(
            'Experience luxury, comfort and exceptional hospitality.',
            'Personal demo - test bookings only'
        )
        .replace(
            'Guest portal',
            'Demo - test accounts only'
        )
        .replace(
            '<input name="code"',
            '<input type="password" name="code"'
        );

        fs.writeFileSync(out, text);
    }


    // =========================================
    // 2. HOMEPAGE
    // =========================================

    copy('index.html');


    // =========================================
    // 3. CSS FILES
    // =========================================

    for (const n of [
        'style',
        'account',
        'stay',
        'theme'
    ]) {
        copy('css/' + n + '.css');
    }


    // =========================================
    // 4. JAVASCRIPT FILES
    // =========================================

    for (const n of [
        'script',
        'account',
        'stay',
        'messages',
        'theme'
    ]) {
        copy('js/' + n + '.js');
    }


    // =========================================
    // 5. GUEST LOGIN AND DASHBOARD
    // =========================================

    for (const n of [
        'login.html',
        'login.css',
        'login.js',
        'dashboard.html',
        'dashboard.css',
        'dashboard.js',
        'icons.svg'
    ]) {
        copy('login/public/' + n, n);
    }

    copy(
        'login/public/login.html',
        'reset-password.html'
    );


    // =========================================
    // 6. ADMIN DASHBOARD
    // =========================================

    for (const n of [
        'admin.html',
        'admin.css',
        'admin.js'
    ]) {
        copy('Admin/' + n, n);
    }


    // =========================================
    // 7. HOTEL IMAGES
    // =========================================

    for (const n of photos) {

        if (fs.existsSync('images/' + n)) {
            copy('images/' + n);
        }
    }

    copy(
        'login/public/images/login-bg.jpg',
        'images/login-bg.jpg'
    );


    // =========================================
    // 8. WEBSITE FONTS
    // =========================================

    for (const dir of [
        'login/public/fonts',
        'fonts'
    ]) {

        if (fs.existsSync(dir)) {

            for (const n of fs.readdirSync(dir)) {

                if (/(\.woff2|-license\.txt)$/i.test(n)) {
                    copy(dir + '/' + n, 'fonts/' + n);
                }
            }
        }
    }
}
build();
