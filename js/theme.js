// Hotel Dewawa • Use the same theme on the hotel, guest and staff pages.
(() => {
    const key = 'dewawa-theme';
    const system = window.matchMedia('(prefers-color-scheme: dark)');
    const root = document.documentElement;
    let buttons = [];

    // Only save a colour preference. Browsing still works if storage is blocked.
    function savedTheme() {
        try {
            const value = localStorage.getItem(key);
            if (value === 'light' || value === 'dark') return value;
        } catch { /* Storage is optional. */ }
        return null;
    }

    let choice = savedTheme();
    function applyTheme() {
        const theme = choice || (system.matches ? 'dark' : 'light');
        root.dataset.theme = theme;
        const label = theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode';
        for (const button of buttons) {
            button.title = label;
            button.setAttribute('aria-label', label);
        }
    }

    // Run in the head so the correct colours appear on the first paint.
    applyTheme();

    document.addEventListener('DOMContentLoaded', () => {
        buttons = document.querySelectorAll('.theme-toggle');
        for (const button of buttons) {
            // The moon and sun are drawn locally, with no icon downloads.
            button.innerHTML = `
                <svg viewBox="0 0 24 24" aria-hidden="true">
                    <path class="moon" d="M20.6 14a9 9 0 0 1-10.7-10.7A9 9 0 1 0 20.6 14Z"/>
                    <g class="sun">
                        <circle cx="12" cy="12" r="4.4"/>
                        <path d="M12 1.5V4m0 16v2.5M1.5 12H4m16 0h2.5M4.6 4.6l1.8 1.8m11.2 11.2 1.8 1.8m0-14.8-1.8 1.8M6.4 17.6l-1.8 1.8"/>
                    </g>
                </svg>`;
            button.addEventListener('click', () => {
                choice = root.dataset.theme === 'dark' ? 'light' : 'dark';
                applyTheme();
                try { localStorage.setItem(key, choice); }
                catch { /* Keep the choice for this page. */ }
            });
            button.hidden = false;
        }
        applyTheme();
    });

    // Follow the system until a choice is made, and sync other open tabs.
    system.addEventListener('change', applyTheme);
    window.addEventListener('storage', event => {
        if (event.key === key || event.key === null) {
            choice = savedTheme();
            applyTheme();
        }
    });
    window.addEventListener('pageshow', event => {
        if (event.persisted) {
            choice = savedTheme();
            applyTheme();
        }
    });
})();