// 1. Choose the fields to show on the page.
const form = document.getElementById('access-form');
const title = document.getElementById('title');
const intro = document.getElementById('intro');
const password = document.getElementById('password');
const confirmPassword = document.getElementById('confirm');
const submit = document.getElementById('submit');
const error = form.querySelector('.error');
const mode = document.getElementById('mode');
const connectionNote = document.getElementById('server-note');
let serverReady = false;

function showForm() {
    const creating = location.hash === '#register';
    title.textContent = creating ? 'Create account' : 'Welcome back';
    document.title = (creating ? 'Create account' : 'Guest sign in') + ' | Hotel Dewawa';
    intro.textContent = creating ? 'Create your Hotel Dewawa guest account.' : 'Sign in to your Hotel Dewawa account.';
    for (const id of ['name', 'confirm']) {
        document.getElementById(id + '-field').hidden = !creating;
        document.getElementById(id).disabled = !creating;
        document.getElementById(id).required = creating;
    }
    for (const field of [password, confirmPassword]) {
        field.value = '';
        if (field.type === 'text') field.parentElement.querySelector('.reveal').click();
    }
    password.autocomplete = creating ? 'new-password' : 'current-password';
    password.placeholder = creating ? 'At least 10 characters' : 'Enter your password';
    password.minLength = creating ? 10 : 1;
    document.getElementById('stay').hidden = creating;
    submit.textContent = creating ? 'Create account' : 'Sign in';
    document.getElementById('question').textContent = creating ? 'Already have an account?' : 'New to Hotel Dewawa?';
    mode.textContent = creating ? 'Sign in' : 'Create account';
    mode.href = creating ? '#login' : '#register';
    error.textContent = location.hash === '#expired' ? 'Your session ended. Please sign in again.' : '';
}

window.addEventListener('hashchange', () => {
    showForm();
    document.getElementById(location.hash === '#register' ? 'name' : 'email').focus();
});

// 2. Show or hide each password when the eye button is clicked.
for (const button of document.querySelectorAll('.reveal')) {
    button.addEventListener('click', () => {
        const input = document.getElementById(button.getAttribute('aria-controls'));
        const show = input.type === 'password';
        input.type = show ? 'text' : 'password';
        button.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
        button.querySelector('use').setAttribute('href', 'icons.svg#' + (show ? 'eye-off' : 'eye'));
    });
}

// 3. Only the local Node.js server can create or check an account.
async function request(action, data) {
    const options = data ? {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Dewawa': 'guest' },
        body: JSON.stringify(data)
    } : {};
    let result;
    let response;
    try {
        response = await fetch('/api/' + action, options);
        result = await response.json();
    } catch {
        throw new Error('Could not reach the login server. Run node server.js and open http://localhost:3100.');
    }
    if (!response.ok) throw new Error(result.error || 'Please try again.');
    return result;
}

// 4. Confirm the sign-in cookie before returning to the main hotel website.
async function checkSession(afterSubmit = false) {
    try {
        const session = await request('session');
        if (!Object.hasOwn(session, 'guest')) throw new Error();
        connectionNote.hidden = true;
        if (session.guest) {
            form.reset();
            if (afterSubmit) tabs?.postMessage('changed');
            location.replace('/index.html');
            return;
        }
        serverReady = true;
        if (afterSubmit) error.textContent = 'Allow cookies to sign in, then try again.';
    } catch {
        serverReady = false;
        connectionNote.hidden = false;
        connectionNote.textContent = 'Start node server.js in the login folder and open http://localhost:3100.';
    }
    submit.disabled = !serverReady;
}

// 5. Submit the login or registration form.
form.addEventListener('submit', async event => {
    event.preventDefault();
    if (!serverReady || submit.disabled) return;
    const creating = location.hash === '#register';
    if (creating && password.value !== confirmPassword.value) {
        error.textContent = 'The passwords do not match.';
        confirmPassword.focus();
        return;
    }
    submit.disabled = true;
    error.textContent = '';
    try {
        await request(creating ? 'register' : 'login', {
            name: document.getElementById('name').value,
            email: document.getElementById('email').value,
            password: password.value,
            remember: document.getElementById('remember').checked
        });
        await checkSession(true);
    } catch (problem) {
        error.textContent = problem.message;
        submit.disabled = !serverReady;
    }
});

// 6. Respond to a sign-in or sign-out in another tab.
const tabs = 'BroadcastChannel' in window ? new BroadcastChannel('dewawa-guest') : null;
if (tabs) tabs.onmessage = () => checkSession();
window.addEventListener('pageshow', event => { if (event.persisted) checkSession(); });
showForm();
checkSession();