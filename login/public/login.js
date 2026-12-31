// 1. Shared guest form. Keep the recovery secret in this page's memory only.
const byId = id => document.getElementById(id);
const form = byId('access-form');
const title = byId('title');
const intro = byId('intro');
const password = byId('password');
const confirmPassword = byId('confirm');
const submit = byId('submit');
const error = form.querySelector('.error');
const mode = byId('mode');
const connectionNote = byId('server-note');
const resultAction = byId('result-action');
const nextPage = new URLSearchParams(location.search).get('next');
const returnTo = ['booking', 'review'].includes(nextPage) ? '?next=' + nextPage : '';
const loginURL = '/login.html' + returnTo;
const resetPage = location.pathname === '/reset-password.html';
const tabs = 'BroadcastChannel' in window ? new BroadcastChannel('dewawa-guest') : null;
let token = resetPage ? location.hash.slice(1) : '';
if (resetPage) history.replaceState(null, '', location.pathname + returnTo);
let serverReady = false;
let view;
let busy = false;

function heading(text, details) {
    title.textContent = text;
    intro.textContent = details;
    document.title = (text === 'Welcome back' ? 'Guest sign in' : text) + ' | Hotel Dewawa';
}

function footer(question, label, href) {
    mode.parentElement.hidden = !label;
    byId('question').textContent = question;
    mode.textContent = label;
    mode.href = href;
}

// 2. Each form only validates the fields that the guest can see.
function showForm(page) {
    view = page;
    const login = view === 'login';
    const creating = view === 'register';
    const resetting = view === 'reset';
    const choosing = creating || resetting;

    form.hidden = false;
    byId('result-icon').hidden = true;
    resultAction.hidden = true;
    if (view === 'forgot') {
        heading('Forgot password?', 'Enter the email address you used to register. We’ll send you a private link to reset your password.');
        submit.textContent = 'Send reset link';
        footer('Remember your password?', 'Sign in', '#login');
    } else if (resetting) {
        heading('New password', 'Choose a different password with 10 to 128 characters.');
        submit.textContent = 'Reset password';
        footer('', 'Back to sign in', loginURL);
    } else if (creating) {
        heading('Create account', nextPage === 'booking' ? 'Register to continue your booking.' : 'Create your Hotel Dewawa guest account.');
        submit.textContent = 'Create account';
        footer('Already have an account?', 'Sign in', '#login');
    } else {
        heading('Welcome back', nextPage === 'booking' ? 'Sign in to continue your booking.' : 'Sign in to your Hotel Dewawa account.');
        submit.textContent = 'Sign in';
        footer('New to Hotel Dewawa?', 'Create account', '#register');
    }

    const visible = { name: creating, email: !resetting, password: view !== 'forgot', confirm: choosing };
    for (const [id, active] of Object.entries(visible)) {
        byId(id + '-field').hidden = !active;
        byId(id).disabled = !active;
        byId(id).required = active;
    }
    for (const field of [password, confirmPassword]) {
        field.value = '';
        if (field.type === 'text') field.parentElement.querySelector('.reveal').click();
    }
    byId('password-label').textContent = resetting ? 'New password' : 'Password';
    byId('confirm-label').textContent = resetting ? 'Confirm new password' : 'Confirm password';
    password.autocomplete = choosing ? 'new-password' : 'current-password';
    password.placeholder = choosing ? 'At least 10 characters' : 'Enter your password';
    password.minLength = choosing ? 10 : 1;
    byId('stay').hidden = !login;
    byId('forgot').hidden = !login;
    submit.disabled = !serverReady || busy;
    error.textContent = location.hash === '#expired' ? 'Your session ended. Please sign in again.' : '';
}

function showResult(state, detail) {
    view = state;
    form.reset();
    form.hidden = true;
    byId('result-icon').hidden = !['sent', 'updated'].includes(state);
    byId('envelope').style.display = state === 'sent' ? '' : 'none';
    byId('tick').style.display = state === 'updated' ? '' : 'none';
    resultAction.hidden = false;
    resultAction.href = loginURL;
    resultAction.textContent = 'Back to sign in';
    if (state === 'sent') {
        heading(detail ? 'Local test mode' : 'Check your email', detail
            ? 'For a registered test account, open reset-preview.txt in the server’s .hotel-dewawa folder. No email was sent. The link expires in 15 minutes.'
            : 'If that email is registered, you’ll receive a link that expires in 15 minutes. Check your spam folder too.');
        footer('Wait a minute before retrying.', 'Try again', '#forgot');
        // Allow the same #forgot link to be opened again.
        history.replaceState(null, '', loginURL);
    } else if (state === 'updated') {
        heading('Password updated', 'You’ve been signed out on all devices. Sign in with your new password.');
        resultAction.textContent = 'Sign in';
        footer('', '', loginURL);
    } else {
        heading('Link unavailable', detail);
        resultAction.textContent = 'Request a new link';
        resultAction.href = loginURL + '#forgot';
        footer('', 'Back to sign in', loginURL);
    }
    title.focus();
}

// 3. Show or hide each password when the eye button is clicked.
for (const button of document.querySelectorAll('.reveal')) {
    button.addEventListener('click', () => {
        const input = byId(button.getAttribute('aria-controls'));
        const show = input.type === 'password';
        input.type = show ? 'text' : 'password';
        button.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
        button.querySelector('use').setAttribute('href', 'icons.svg#' + (show ? 'eye-off' : 'eye'));
    });
}

// 4. Never put a password or reset token in a query string.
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
        throw new Error('Could not reach Hotel Dewawa. Check your connection and try again.');
    }
    if (!response.ok) {
        throw Object.assign(new Error(result.error || 'Please try again.'), { status: response.status });
    }
    return result;
}

// Only return to a known page on the hotel website.
async function checkSession(afterSubmit = false) {
    try {
        const session = await request('session');
        if (!Object.hasOwn(session, 'guest')) throw new Error();
        connectionNote.hidden = true;
        if (session.guest) {
            form.reset();
            if (afterSubmit) tabs?.postMessage('changed');
            if (nextPage === 'booking') location.replace('/index.html#booking');
            else if (nextPage === 'review') location.replace('/dashboard.html#write');
            else location.replace('/index.html');
            return;
        }
        serverReady = true;
        if (afterSubmit) error.textContent = 'Allow cookies to sign in, then try again.';
    } catch {
        serverReady = false;
        connectionNote.hidden = false;
        connectionNote.textContent = 'Could not reach the sign-in service. Please try again later.';
    }
    submit.disabled = !serverReady || busy;
}

// Check a link before asking for a new password. The server checks it again on submission.
async function openReset() {
    form.hidden = true;
    mode.parentElement.hidden = true;
    heading('Reset password', 'Checking your link…');
    try {
        if (!token) throw new Error('Reopen the link in your email or request a new one.');
        await request('reset-password/check', { token });
        serverReady = true;
        showForm('reset');
    } catch (problem) {
        token = '';
        showResult('invalid', problem.message);
    }
}

// 5. Submission is separate for each action, so a reset never signs anyone in automatically.
form.addEventListener('submit', async event => {
    event.preventDefault();
    if (!serverReady || busy || form.hidden) return;
    const action = view;
    if ((action === 'register' || action === 'reset') && password.value !== confirmPassword.value) {
        error.textContent = 'The passwords do not match.';
        confirmPassword.focus();
        return;
    }
    busy = true;
    submit.disabled = true;
    error.textContent = '';
    try {
        const email = byId('email').value;
        if (action === 'forgot') {
            const result = await request('forgot-password', { email, next: nextPage });
            if (view === action) showResult('sent', result.preview);
        } else if (action === 'reset') {
            await request('reset-password', { token, password: password.value, confirm: confirmPassword.value });
            token = '';
            tabs?.postMessage('changed');
            showResult('updated');
        } else {
            await request(action, {
                name: byId('name').value, email, password: password.value, remember: byId('remember').checked
            });
            await checkSession(true);
        }
    } catch (problem) {
        if (action === 'reset' && problem.status === 410) {
            token = '';
            showResult('invalid', problem.message);
        } else if (view === action) {
            error.textContent = problem.message;
        }
    } finally {
        busy = false;
        submit.disabled = !serverReady;
    }
});

// 6. Keep existing booking, review and sign-in links working.
function openForm() {
    showForm(location.hash === '#register' ? 'register' : location.hash === '#forgot' ? 'forgot' : 'login');
}
if (resetPage) {
    // Pasting another link in the same tab can change only the fragment.
    // Start fresh so the old form and its token can never carry over.
    window.addEventListener('hashchange', () => location.reload());
    window.addEventListener('pageshow', event => {
        if (event.persisted && token) openReset();
    });
    openReset();
} else {
    window.addEventListener('hashchange', () => {
        openForm();
        byId(view === 'register' ? 'name' : 'email').focus();
    });
    if (tabs) tabs.onmessage = () => checkSession();
    window.addEventListener('pageshow', event => { if (event.persisted) checkSession(); });
    openForm();
    checkSession();
}