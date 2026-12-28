// The guest menu belongs to the main hotel page. Keep its variables separate from script.js.
(() => {
    const signIn = document.getElementById('guest-signin');
    const menu = document.getElementById('hotel-account');
    const avatar = document.getElementById('guest-avatar');
    const summary = menu.querySelector('summary');
    const signOut = document.getElementById('guest-logout');
    const error = document.getElementById('guest-error');
    const tabs = 'BroadcastChannel' in window ? new BroadcastChannel('dewawa-guest') : null;
    let version = 0;

    // 1. Switch between the sign-in link and the guest's own name and picture.
    function display(guest) {
        signIn.hidden = Boolean(guest);
        menu.hidden = !guest;
        menu.open = false;
        error.textContent = '';
        const name = guest?.name || '';
        const parts = name.trim().split(/\s+/);
        document.getElementById('guest-first').textContent = parts[0];
        document.getElementById('guest-name').textContent = name;
        summary.setAttribute('aria-label', 'Guest menu for ' + name);
        const initials = [parts[0], parts.length > 1 ? parts.at(-1) : ''];
        avatar.textContent = initials.map(part => Array.from(part)[0]).join('').toUpperCase();
        if (guest?.photo) {
            const photo = new Image();
            photo.alt = '';
            photo.src = guest.photo;
            avatar.replaceChildren(photo);
        }
    }

    // 2. Ask the server which guest is signed in. Do not store guest data in the browser.
    async function updateMenu() {
        const request = ++version;
        try {
            const response = await fetch('/api/session', { cache: 'no-store' });
            if (!response.ok) throw new Error();
            const { guest } = await response.json();
            if (request === version) display(guest);
        } catch {
            if (request === version) display(null);
        }
    }

    // 3. Close the menu on an outside click or Escape.
    document.addEventListener('click', event => {
        if (!menu.contains(event.target) || event.target.closest('a')) menu.open = false;
    });
    document.addEventListener('keydown', event => {
        if (event.key === 'Escape' && menu.open) {
            menu.open = false;
            summary.focus();
        }
    });
    menu.addEventListener('focusout', event => {
        if (event.relatedTarget && !menu.contains(event.relatedTarget)) menu.open = false;
    });

    // 4. Sign out without leaving the hotel website.
    signOut.addEventListener('click', async () => {
        signOut.disabled = true;
        try {
            const response = await fetch('/api/logout', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'X-Dewawa': 'guest' },
                body: '{}'
            });
            if (!response.ok) throw new Error();
            version++;
            display(null);
            tabs?.postMessage('logout');
            signIn.focus({ preventScroll: true });
        } catch {
            error.textContent = 'Could not sign out. Please try again.';
        } finally {
            signOut.disabled = false;
        }
    });

    // 5. Refresh after login, logout or visiting the profile page.
    if (tabs) tabs.onmessage = updateMenu;
    window.addEventListener('pageshow', event => { if (event.persisted) updateMenu(); });
    document.addEventListener('visibilitychange', () => {
        if (!document.hidden) updateMenu();
    });
    updateMenu();
})();