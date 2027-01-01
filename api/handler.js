let connection;
module.exports = async function handler(req, res) {

    res.setHeader(
        'Cache-Control',
        'private, no-store'
    );

    try {

        const { connectTurso } =
            require('../login/turso.cjs');

        connection ||= connectTurso({

            url: process.env.TURSO_DATABASE_URL?.trim(),

            authToken:
                process.env.TURSO_AUTH_TOKEN?.trim(),

            setupCode:
                process.env.DEWAWA_ADMIN_SETUP_CODE?.trim(),

            defer:
                require('@vercel/functions').waitUntil

        }).catch(error => {

            connection = undefined;
            throw error;

        });

        const url = new URL(
            req.url,
            'https://hotel.invalid'
        );

        const route =
            url.pathname.startsWith('/api/handler')
                ? '/api/' + (
                    url.searchParams.get('route') ||
                    req.query?.route ||
                    ''
                )
                : url.pathname;

        await (await connection).handle(
            req,
            res,
            route
        );

    } catch (error) {

        if (res.headersSent) return;

        res.writeHead(
            error.hotelError ? error.status : 503,
            {
                'Content-Type': 'application/json'
            }
        );

        res.end(JSON.stringify({
            error: error.hotelError
                ? error.message
                : 'Service unavailable'
        }));
    }
};
