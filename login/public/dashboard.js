
// 1. Read and save guest data through the local Node.js server.
const $ = selector => document.querySelector(selector);

async function request(path, method = 'GET', data = {}) {
    if (location.protocol === 'file:') throw new Error('Start node server.js and open http://localhost:3100.');
    const options = { method };
    if (method !== 'GET') {
        options.headers = { 'Content-Type': 'application/json', 'X-Dewawa': 'guest' };
        options.body = JSON.stringify(data);
    }
    let response;
    try {
        response = await fetch('/api/' + path, options);
    } catch {
        throw new Error('Could not reach Hotel Dewawa. Check your connection and try again.');
    }
    if (response.status === 401) {
        $('#dashboard').hidden = true;
        location.replace('login.html#expired');
        throw new Error('Your session has ended.');
    }
    const result = await response.json().catch(() => null);
    if (!result) throw new Error('Start node server.js in the login folder and open http://localhost:3100.');
    if (!response.ok) throw new Error(result.error);
    return result;
}

// 2. Keep forms from submitting twice. Show errors beside the form.
function handleForm(selector, action) {
    const form = $(selector);
    const submit = form.querySelector('[type="submit"]');
    const message = form.querySelector('.error');
    form.addEventListener('submit', async event => {
        event.preventDefault();
        if (submit.disabled || !account) return;
        submit.disabled = true;
        message.textContent = '';
        try {
            await action(form);
        } catch (error) {
            message.textContent = error.message;
        } finally {
            submit.disabled = false;
        }
    });
}

// Re-check the server session when the browser restores an older page.
window.addEventListener('pageshow', event => {
    if (event.persisted) location.reload();
});

// A sign-in or sign-out in one tab also refreshes any other open guest tabs.
const sessionChanges = 'BroadcastChannel' in window ? new BroadcastChannel('dewawa-guest') : null;
if (sessionChanges) sessionChanges.onmessage = () => location.replace('/');
// Notify open homepages without sending names, comments or other private information.
const reviewUpdates = 'BroadcastChannel' in window ? new BroadcastChannel('dewawa-reviews') : null;

// 3. Use the guest name, initials, saved photo and dates in the dashboard.
let account;
let pendingPhoto = '';
let photoVersion = 0;
let editingId = null;
let deletingId = null;
let nextNotice = '';

function formatDate(value, day = false) {
    return new Date(value).toLocaleDateString('en-GB', {
        month: 'long', year: 'numeric', day: day ? 'numeric' : undefined
    });
}

function avatar(container, photo, name) {
    const parts = name.trim().split(/\s+/);
    const initials = [parts[0], parts.length > 1 ? parts.at(-1) : ''].map(part => Array.from(part)[0]).join('');
    container.textContent = initials.toUpperCase();
    if (photo) {
        const image = new Image();
        image.alt = '';
        image.src = photo;
        container.replaceChildren(image);
    }
}

// 4. Hotel information. Replace these sample hours and locations as needed.
const facilities = [
    ['dine', 'Restaurant', '6:30 am – 10 pm', 'Ground floor, beside reception',
        'Join us for breakfast or try grilled tilapia with banku and fresh pepper sauce over dinner.'],
    ['pool', 'Swimming pool', '7 am – 8 pm', 'Pool terrace, first floor',
        'Swim a few lengths or enjoy the sunset from a lounger. Fresh towels are available by the pool.'],
    ['gym', 'Fitness centre', '5 am – 11 pm', 'First floor, next to the pool',
        'Choose a treadmill or exercise bike for cardio, or use the free weights and benches.'],
    ['spa', 'Spa & wellness', '9 am – 7 pm', 'Wellness suite, second floor',
        'Book a massage or a facial through reception. Ask the team about available appointment times.']
];

for (const [icon, name, hours, where, description] of facilities) {
    // Only the hotel details defined above are used in these templates.
    $('#hours').insertAdjacentHTML('beforeend', `
        <li><svg aria-hidden="true"><use href="#icon-${icon}"/></svg>${name}<span>${hours}</span></li>`);
    $('#facilities').insertAdjacentHTML('beforeend', `
        <section class="card facility">
            <h3><svg aria-hidden="true"><use href="#icon-${icon}"/></svg>${name}</h3>
            <p>${description}</p>
            <p><svg aria-hidden="true"><use href="#icon-calendar"/></svg>Daily, ${hours}</p>
            <p><svg aria-hidden="true"><use href="#icon-pin"/></svg>${where}</p>
        </section>`);
}

// The date and time reflect the hotel in Ghana, even if the guest is abroad.
function hotelClock() {
    const now = new Date();
    $('#today').textContent = now.toLocaleDateString('en-GB', {
        timeZone: 'Africa/Accra', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric'
    });
    $('#local-time').textContent = 'Accra · ' + now.toLocaleTimeString('en-GB', {
        timeZone: 'Africa/Accra', hour: 'numeric', minute: '2-digit', hour12: true
    });
}
hotelClock();
setInterval(hotelClock, 15000);

// 5. Show recent activity only in the optional account overview.
function activityItem(heading, timestamp, icon, colour, stars = 0) {
    const row = $('#activity-item').content.cloneNode(true);
    row.querySelector('.event-icon').classList.add(colour);
    row.querySelector('use').setAttribute('href', '#icon-' + icon);
    row.querySelector('strong').textContent = heading;
    const time = row.querySelector('time');
    time.dateTime = new Date(timestamp).toISOString();
    time.textContent = new Date(timestamp).toLocaleDateString('en-GB', {
        day: 'numeric', month: 'short', year: 'numeric'
    });
    const detail = row.querySelector('small');
    if (stars) {
        detail.className = 'review-stars';
        detail.setAttribute('role', 'img');
        drawRating(detail, stars);
    } else {
        detail.textContent = 'Hotel Dewawa';
    }
    $('#activity').append(row);
}

function showSummary() {
    const { guest, reviews } = account;
    const firstName = guest.name.split(/\s+/)[0];
    avatar($('#portrait'), guest.photo, guest.name);
    $('#full-name').textContent = guest.name;
    $('#guest-email').textContent = guest.email;
    $('#joined').textContent = 'Guest since ' + formatDate(guest.joined);
    $('#welcome').textContent = (reviews.length ? 'Welcome back, ' : 'Welcome, ') + firstName + '!';
    $('#review-total').hidden = !reviews.length;
    $('#review-total').textContent = reviews.length;
    $('#history-label').textContent = reviews.length === 1 ? '1 saved review' : reviews.length + ' saved reviews';
    $('#draft-label').textContent = draft ? 'Continue your draft' : 'Share your experience';
    $('#activity').replaceChildren();
    for (const review of reviews.slice(0, 3)) {
        activityItem('Review submitted', review.created, 'star', 'gold-bg', review.rating);
    }
    if (reviews.length < 3) activityItem('Account created', guest.joined, 'person', 'blue');
    $('#view-all').hidden = !reviews.length;
    if (!reviews.length) {
        const note = document.createElement('li');
        note.className = 'sub';
        note.textContent = 'Your recent reviews will appear here once you submit one.';
        $('#activity').append(note);
    }
}

function showPhoto() {
    avatar($('#preview-photo'), pendingPhoto, $('#name').value);
    $('#remove').hidden = !pendingPhoto;
}

function fillProfile() {
    const guest = account.guest;
    for (const key of ['name', 'email', 'location', 'phone']) $('#' + key).value = guest[key];
    pendingPhoto = guest.photo;
    $('#photo').value = '';
    showPhoto();
}

$('#choose').onclick = () => $('#photo').click();
$('#remove').onclick = () => {
    pendingPhoto = '';
    $('#photo').value = '';
    showPhoto();
};
$('#name').oninput = showPhoto;

// 6. Centre-crop the image on the device. Only the small JPEG goes to the server.
$('#photo').onchange = async event => {
    const file = event.target.files[0];
    if (!file) return;
    const version = ++photoVersion;
    const error = $('#profile-form .error');
    error.textContent = '';
    event.target.value = '';
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 5 * 1024 * 1024) {
        error.textContent = 'Choose a JPG, PNG or WebP picture up to 5 MB.';
        return;
    }
    const controls = [$('#choose'), $('#remove'), $('#profile-form [type=submit]')];
    controls.forEach(button => button.disabled = true);
    try {
        const image = await createImageBitmap(file);
        try {
            if (version !== photoVersion) return;
            const side = Math.min(image.width, image.height);
            const canvas = document.createElement('canvas');
            canvas.width = canvas.height = 480;
            const context = canvas.getContext('2d');
            context.fillStyle = 'white';
            context.fillRect(0, 0, 480, 480);
            context.drawImage(image, (image.width - side) / 2, (image.height - side) / 2,
                side, side, 0, 0, 480, 480);
            pendingPhoto = canvas.toDataURL('image/jpeg', 0.88);
            showPhoto();
        } finally {
            image.close();
        }
    } catch {
        if (version === photoVersion) error.textContent = 'That picture could not be opened. Please choose another.';
    } finally {
        controls.forEach(button => button.disabled = false);
    }
};

// 7. Save a new profile or change the password. The email stays fixed.
handleForm('#profile-form', async () => {
    account = await request('profile', 'PUT', {
        name: $('#name').value, location: $('#location').value,
        phone: $('#phone').value, photo: pendingPhoto
    });
    reviewUpdates?.postMessage('refresh');
    go('profile', 'Your profile has been updated.');
});

handleForm('#password-form', async form => {
    if ($('#new-password').value !== $('#repeat').value) throw new Error('The new passwords do not match.');
    account = await request('password', 'PUT', {
        current: $('#current').value, password: $('#new-password').value
    });
    form.reset();
    go('security', 'Your password has been changed.');
});

// 8. Real radio buttons allow guests to choose a rating with the keyboard.
const labels = ['', 'Poor', 'Fair', 'Good', 'Very good', 'Excellent'];
const starIcon = '<svg aria-hidden="true"><use href="#icon-star"/></svg>';
const feedback = $('#feedback-form');
// Keep a new comment in this tab while the guest visits My profile to add a photo.
let draft = null;
function readFeedback() {
    return {
        rating: Number(feedback.elements.rating.value),
        message: $('#message').value,
        share: $('#share').checked
    };
}
feedback.addEventListener('input', () => {
    if (!editingId) draft = readFeedback();
});
$('#cancel-edit').onclick = () => {
    if (!editingId) draft = null;
};

function paintStars(value) {
    document.querySelectorAll('#stars label').forEach((label, index) => {
        label.classList.toggle('gold', index < value);
    });
    $('#meaning').textContent = labels[value];
}
for (let rating = 1; rating <= 5; rating++) {
    const label = document.createElement('label');
    const radio = document.createElement('input');
    radio.type = 'radio';
    radio.name = 'rating';
    radio.value = String(rating);
    radio.setAttribute('aria-label', rating + ' out of 5, ' + labels[rating]);
    radio.required = true;
    radio.onchange = () => {
        paintStars(rating);
        updatePreview();
    };
    label.onmouseenter = () => paintStars(rating);
    label.append(radio);
    label.insertAdjacentHTML('beforeend', starIcon);
    $('#stars').append(label);
}
$('#stars').onmouseleave = () => paintStars(Number(feedback.elements.rating.value));
function countText() {
    updatePreview();
    $('#count').textContent = $('#message').value.length + ' / 1000';
}
$('#message').oninput = countText;

// 9. Show a private testimonial preview while the sharing box is checked.
// Use textContent for guest-written text, including names and messages.
function drawRating(container, value) {
    container.innerHTML = starIcon.repeat(5);
    container.setAttribute('aria-label', value + ' out of 5 stars');
    Array.from(container.children).slice(0, value).forEach(star => star.classList.add('gold'));
}

function updatePreview() {
    const show = $('#share').checked;
    $('#preview').hidden = !show;
    if (!show) return;
    const firstName = account.guest.name.split(/\s+/)[0];
    $('#sample-name').textContent = firstName;
    drawRating($('#sample-stars'), Number(feedback.elements.rating.value));
    const message = $('#message').value.trim();
    $('#sample-message').textContent = message ? '“' + message + '”' : 'Your review will appear here.';
}

$('#share').onchange = updatePreview;

// 10. The same form creates new feedback and edits an existing review.
function fillReview(review) {
    feedback.reset();
    editingId = review?.id || null;
    $('#form-title').textContent = review ? 'Edit your review' : 'How was your stay?';
    avatar($('#sample-photo'), account.guest.photo, account.guest.name.split(/\s+/)[0]);
    $('#send-label').textContent = review ? 'Save changes' : 'Submit review';
    $('#cancel-edit').href = review ? '#history' : '/index.html';
    const contents = review || draft;
    if (contents) {
        feedback.elements.rating.value = String(contents.rating);
        $('#message').value = contents.message;
        $('#share').checked = Boolean(contents.share);
    }
    paintStars(contents?.rating || 0);
    countText();
}

handleForm('#feedback-form', async () => {
    if (!$('#message').value.trim()) {
        $('#message').focus();
        throw new Error('Write a comment before submitting your feedback.');
    }
    const editing = Boolean(editingId);
    const endpoint = editing ? 'feedback/' + editingId : 'feedback';
    const data = readFeedback();
    account = await request(endpoint, editing ? 'PUT' : 'POST', data);
    reviewUpdates?.postMessage('refresh');
    if (!editing) draft = null;
    $('#sort').value = 'latest';
    $('#filter').value = 'all';
    go('history', data.share ? 'Your review is now on the homepage.' : 'Your feedback has been saved privately.');
});

// 11. Display saved reviews with sharing permission, date, edit and delete controls.
function showReviews() {
    const reviews = $('#reviews');
    reviews.replaceChildren();
    $('#review-tools').hidden = !account.reviews.length;
    $('#status-note').textContent = account.reviews.length
        ? 'Edit a review to publish it or make it private.'
        : 'You haven’t submitted any reviews yet. Select “Write a review” to get started.';
    // Sort a copy so that the account activity list stays in date order.
    const filter = $('#filter').value;
    const list = account.reviews.filter(review =>
        filter === 'all' || Boolean(review.share) === (filter === 'allowed')
    );
    if ($('#sort').value === 'oldest') list.reverse();
    if ($('#sort').value === 'high') list.sort((a, b) => b.rating - a.rating);
    if ($('#sort').value === 'low') list.sort((a, b) => a.rating - b.rating);
    if (account.reviews.length && !list.length) {
        const note = document.createElement('p');
        note.textContent = 'No reviews match this filter. Choose “All reviews” to see them all.';
        reviews.append(note);
    }
    for (const review of list) {
        const item = $('#review-template').content.cloneNode(true);
        drawRating(item.querySelector('.review-stars'), review.rating);
        const time = item.querySelector('time');
        time.dateTime = new Date(review.created).toISOString();
        time.textContent = formatDate(review.created, true);
        item.querySelector('.review-message').textContent = review.message;
        const visibility = item.querySelector('.visibility');
        if (review.share) {
            const link = document.createElement('a');
            link.href = '/index.html?review=' + review.id + '#testimonials';
            link.textContent = 'View on homepage';
            visibility.append(link);
        } else {
            visibility.textContent = 'Private feedback';
        }
        item.querySelector('.edit').href = '#edit-' + review.id;
        item.querySelector('.delete').onclick = () => {
            deletingId = review.id;
            $('#confirm-delete .error').textContent = '';
            $('#confirm-delete').showModal();
        };
        reviews.append(item);
    }
}

$('#sort').onchange = $('#filter').onchange = showReviews;
$('#keep').onclick = () => $('#confirm-delete').close();
$('#delete').onclick = async () => {
    $('#delete').disabled = true;
    try {
        account = await request('feedback/' + deletingId, 'DELETE');
        reviewUpdates?.postMessage('refresh');
        $('#confirm-delete').close();
        go('history', 'Your review has been deleted.');
    } catch (error) {
        $('#confirm-delete .error').textContent = error.message;
    } finally {
        $('#delete').disabled = false;
    }
};

// 12. Open and close the phone menu. Keep keyboard focus on the visible controls.
const sidebar = $('#sidebar');
const mobile = window.matchMedia('(max-width: 960px)');
const accountMenu = $('#account-menu');

function setMenu(open) {
    accountMenu.open = false;
    sidebar.classList.toggle('open', open);
    $('#open-nav').setAttribute('aria-expanded', String(open));
    $('#shade').hidden = !open;
    $('.workspace').inert = open;
    if (open) $('#close-nav').focus();
    else if (mobile.matches && sidebar.contains(document.activeElement)) $('#open-nav').focus();
}
$('#open-nav').onclick = () => setMenu(true);
$('#close-nav').onclick = $('#shade').onclick = () => setMenu(false);
mobile.onchange = () => setMenu(false);

document.addEventListener('click', event => {
    if (!accountMenu.contains(event.target) || event.target.closest('a')) accountMenu.open = false;
    if (event.target.closest('#sidebar a')) setMenu(false);
});
document.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    if (sidebar.classList.contains('open')) setMenu(false);
    if (accountMenu.open) {
        accountMenu.open = false;
        accountMenu.querySelector('summary').focus();
    }
});

// 13. Only open a guest tool when selected. All Home links use the main website.
// Each menu destination has its own link, so Back and Forward work.
// Account deletion requires a fresh password and an explicit confirmation.
const deleteAccount = $('#delete-account');
const keepAccount = $('#keep-account');
$('#ask-delete-account').onclick = () => {
    $('#delete-account-form').reset();
    $('#delete-email').value = account.guest.email;
    $('#delete-account-form .error').textContent = '';
    deleteAccount.showModal();
};
keepAccount.onclick = () => deleteAccount.close();
deleteAccount.oncancel = event => {
    if (keepAccount.disabled) event.preventDefault();
};
deleteAccount.onclose = () => $('#delete-account-form').reset();
handleForm('#delete-account-form', async () => {
    keepAccount.disabled = true;
    try {
        await request('account', 'DELETE', {
            current: $('#delete-password').value,
            confirm: $('#delete-agree').checked
        });
        account = null;
        reviewUpdates?.postMessage('changed');
        sessionChanges?.postMessage('logout');
        deleteAccount.close();
        try { sessionStorage.setItem('dewawa-account-removed', 'yes'); } catch {}
        location.replace('/index.html');
    } finally {
        keepAccount.disabled = false;
    }
});

function go(section, notice) {
    nextNotice = notice;
    if (location.hash === '#' + section) render();
    else location.hash = section;
}

const screens = {
    overview: ['#overview-page', 'Account overview'],
    guide: ['#guide-page', 'Hotel guide'],
    write: ['#composer', 'Write a review'],
    history: ['#history-page', 'Review history'],
    profile: ['#profile-page', 'My profile'],
    security: ['#security-page', 'Security']
};

function render() {
    if (!account) return;
    setMenu(false);
    $('#confirm-delete').close();
    deleteAccount.close();
    const slug = location.hash.slice(1);
    const review = account.reviews.find(item => slug === 'edit-' + item.id);
    let page = Object.hasOwn(screens, slug) ? slug : null;
    if (slug === 'feedback' || slug.startsWith('edit-')) page = 'history';
    if (review) page = 'write';
    if (!page) {
        location.replace('/index.html');
        return;
    }
    for (const [key, [selector]] of Object.entries(screens)) {
        $(selector).hidden = key !== page;
    }
    const title = review ? 'Edit review' : screens[page][1];
    $('#title').textContent = title;
    document.title = title + ' | Hotel Dewawa';
    for (const link of document.querySelectorAll('nav a')) {
        if (link.hash === '#' + (review ? 'history' : page)) link.setAttribute('aria-current', 'page');
        else link.removeAttribute('aria-current');
    }

    $('#password-form').reset();
    $('#account-email').value = account.guest.email;
    document.querySelectorAll('.error').forEach(el => el.textContent = '');
    photoVersion++;
    showSummary();
    if (page === 'profile') fillProfile();
    if (page === 'write') fillReview(review);
    if (page === 'history') showReviews();

    $('#notice').classList.remove('problem');
    $('#notice').textContent = nextNotice;
    $('#notice').hidden = !nextNotice;
    nextNotice = '';
    $('#loading').hidden = true;
    $('#dashboard').hidden = false;
    $('#title').focus({ preventScroll: true });
    window.scrollTo(0, 0);
}

// 14. Both sign-out buttons end the same server session.
const logoutButtons = document.querySelectorAll('[data-logout]');
async function logout() {
    logoutButtons.forEach(button => button.disabled = true);
    try {
        await request('logout', 'POST');
        sessionChanges?.postMessage('logout');
        location.replace('/index.html');
    } catch (error) {
        logoutButtons.forEach(button => button.disabled = false);
        setMenu(false);
        $('#notice').classList.add('problem');
        $('#notice').textContent = error.message;
        $('#notice').hidden = false;
        window.scrollTo(0, 0);
    }
}
logoutButtons.forEach(button => button.onclick = logout);

// Load only the signed-in guest's information.
window.addEventListener('hashchange', render);
if (['', '#home'].includes(location.hash)) {
    location.replace('/index.html');
} else {
    request('me').then(data => {
        account = data;
        render();
    }).catch(error => $('#loading').textContent = error.message);
}