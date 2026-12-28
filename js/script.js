// 1. Navigation
// Keep section headings visible below the sticky header, including on phones.
const header = document.querySelector('header');
const navLinks = document.querySelectorAll('.nav-links a');
const aboutSection = document.getElementById('about');
const sections = Array.from(navLinks)
    .map(link => document.getElementById(link.hash.slice(1)))
    .filter(Boolean);

function updateNavigation() {
    const marker = header.offsetHeight + Math.min(180, window.innerHeight / 4);
    let current = '#home';
    for (const section of sections) {
        if (section.getBoundingClientRect().top <= marker) current = '#' + section.id;
    }

    // A short final section may never reach the marker on a tall screen.
    if (window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 1) {
        current = '#' + sections[sections.length - 1].id;
    }

    for (const link of navLinks) {
        const active = link.hash === current;
        link.classList.toggle('active', active);
        if (active) {
            link.setAttribute('aria-current', 'location');
        } else {
            link.removeAttribute('aria-current');
        }
    }
}

const headerObserver = new ResizeObserver(() => {
    document.documentElement.style.setProperty('--header-height', header.offsetHeight + 'px');
    updateNavigation();
});

headerObserver.observe(header);
window.addEventListener('scroll', updateNavigation, { passive: true });
window.addEventListener('resize', updateNavigation);

// 2. Select and validate stay dates
const bookingForm = document.getElementById('booking-form');
const checkIn = document.getElementById('checkin');
const checkOut = document.getElementById('checkout');
const guests = document.getElementById('guests');
const rooms = document.getElementById('room-count');
const bookingMessage = document.getElementById('booking-message');
const compareRooms = document.getElementById('compare-rooms');
const roomSelection = document.getElementById('room-selection');
let selectedRoom = null;

// Ghana uses UTC throughout the year.
function todayString() {
    return new Date().toISOString().slice(0, 10);
}

function updateDates() {
    checkIn.min = todayString();

    // Date inputs store YYYY-MM-DD. UTC arithmetic avoids daylight-saving shifts.
    const arrival = checkIn.value > checkIn.min && checkIn.value <= checkIn.max && checkIn.value.length === 10
        ? checkIn.value : checkIn.min;
    const nextDay = new Date(arrival + 'T00:00:00Z');
    nextDay.setUTCDate(nextDay.getUTCDate() + 1);
    checkOut.min = nextDay.toISOString().slice(0, 10);

    if (checkOut.value && checkOut.value < checkOut.min) {
        checkOut.value = checkOut.min;
        clearSummary();
    }
}

// Make a one-night stay ready to check. Guests can change both dates.
if (!checkIn.value) checkIn.value = todayString();
updateDates();
if (!checkOut.value) checkOut.value = checkOut.min;
checkIn.addEventListener('change', updateDates);
window.addEventListener('focus', updateDates);

function clearSummary() {
    bookingMessage.textContent = '';
    compareRooms.hidden = true;
}

bookingForm.addEventListener('input', clearSummary);

// 3. js/stay.js handles availability, requests and the contact form.

// 4. About Us
const discoverButton = document.getElementById('discover-btn');
const moreAbout = document.getElementById('more-about');

discoverButton.addEventListener('click', () => {
    const opening = moreAbout.hidden;
    moreAbout.hidden = !opening;
    discoverButton.setAttribute('aria-expanded', String(opening));
    discoverButton.querySelector('span').textContent = opening ? 'Show Less' : 'Discover More';
    discoverButton.querySelector('i').className =
        opening ? 'fa-solid fa-arrow-up' : 'fa-solid fa-arrow-right';
});

// Animate once when the About section first enters the viewport.
if ('IntersectionObserver' in window) {
    const observer = new IntersectionObserver(([entry]) => {
        if (entry.isIntersecting) {
            aboutSection.classList.add('show-about');
            observer.disconnect();
        }
    }, { threshold: 0.1 });

    observer.observe(aboutSection);
}

// 5. Rooms & Suites. Rates are refreshed from the hotel database.
const roomTypes = [
    {
        name: 'Standard Room',
        rate: 600,
        capacity: 2,
        bed: 'Double bed',
        photo: 'images/standard.jpg',
        alt: 'A double bed with pendant lights and a dark wood headboard',
        description: 'A cosy double room with warm wood finishes and bedside reading lights.',
        amenities: ['Free Wi-Fi', 'Air conditioning', 'Private bathroom', 'Reading lights']
    },
    {
        name: 'Deluxe Room',
        rate: 900,
        capacity: 2,
        bed: 'King bed',
        photo: 'images/deluxe.jpg',
        alt: 'A king bed, window seating and a blue upholstered bench',
        description: 'Enjoy a morning coffee by the window or step out onto your private balcony.',
        amenities: ['Free Wi-Fi', 'Air conditioning', 'Private balcony', 'Minibar', 'Writing desk', 'Coffee maker']
    },
    {
        name: 'Executive Suite',
        rate: 1400,
        capacity: 4,
        bed: 'King + sofa bed',
        photo: 'images/executive.jpg',
        alt: 'A suite with a sofa, tall windows and a king bed',
        description: 'A spacious suite with a lounge area and a sofa bed for two extra guests.',
        amenities: ['Free Wi-Fi', 'Air conditioning', 'Lounge area', 'Sofa bed', 'Minibar', 'Bathrobes']
    }
];

const roomGrid = document.getElementById('room-grid');
const template = document.getElementById('room-template');
const details = document.getElementById('room-details');

function cedis(amount) {
    return 'GH₵' + amount.toLocaleString('en-GH');
}

function chooseRoom(room) {
    selectedRoom = room;
    clearSummary();
    roomSelection.hidden = !room;
    document.getElementById('selected-room').textContent = room
        ? room.name + ' · ' + cedis(room.rate) + ' per room per night'
        : '';
}

document.getElementById('clear-room').addEventListener('click', () => {
    chooseRoom(null);
    checkIn.focus({ preventScroll: true });
});

// The grid and the details dialog use the same room data and card layout.
function buildRoomCard(room, expanded = false) {
    const card = template.content.querySelector('.room-card').cloneNode(true);
    card.dataset.room = roomTypes.indexOf(room);
    const photo = card.querySelector('img');
    photo.src = room.photo;
    photo.alt = room.alt;
    card.querySelector('.room-rate strong').textContent = cedis(room.rate);
    card.querySelector('h3').textContent = room.name;
    const [capacity, bed] = card.querySelectorAll('.room-specs span');
    capacity.textContent = room.capacity + ' guests';
    bed.textContent = room.bed;
    card.querySelector('.room-description').textContent = room.description;

    const viewButton = card.querySelector('.view-details');
    if (expanded) {
        card.querySelector('h3').id = 'detail-title';
        viewButton.remove();
        const list = card.querySelector('.room-amenities');
        list.hidden = false;
        for (const amenity of room.amenities) {
            const item = document.createElement('li');
            item.textContent = amenity;
            list.append(item);
        }
    } else {
        viewButton.setAttribute('aria-label', 'View details for ' + room.name);
        viewButton.addEventListener('click', () => {
            document.getElementById('detail-content').replaceChildren(buildRoomCard(room, true));
            details.showModal();
            details.scrollTop = 0;
        });
    }

    const book = card.querySelector('.book-btn');
    book.setAttribute('aria-label', 'Book now: ' + room.name);
    book.addEventListener('click', () => {
        if (details.open) details.close();
        chooseRoom(room);
    });
    return card;
}

for (const room of roomTypes) {
    roomGrid.append(buildRoomCard(room));
}

// 6. Hotel Facilities
const facilityTabs = Array.from(document.querySelectorAll('.facility-tabs button'));

function showFacility(selectedTab) {
    for (const tab of facilityTabs) {
        const active = tab === selectedTab;
        const panel = document.getElementById(tab.getAttribute('aria-controls'));

        tab.setAttribute('aria-selected', String(active));
        tab.tabIndex = active ? 0 : -1;
        panel.hidden = !active;
    }
}

facilityTabs.forEach((tab, index) => {
    tab.addEventListener('click', () => showFacility(tab));

    // Keyboard users can move between tabs without using a mouse.
    tab.addEventListener('keydown', (event) => {
        const count = facilityTabs.length;
        let next;
        switch (event.key) {
            case 'ArrowRight': next = (index + 1) % count; break;
            case 'ArrowLeft': next = (index + count - 1) % count; break;
            case 'Home': next = 0; break;
            case 'End': next = count - 1; break;
            default: return;
        }
        event.preventDefault();
        showFacility(facilityTabs[next]);
        facilityTabs[next].focus();
    });
});

// 7. Photo Gallery
const galleryGrid = document.querySelector('.gallery-grid');
const photoButtons = Array.from(galleryGrid.querySelectorAll('button'));
const filters = document.querySelectorAll('.gallery-filters button');
const viewer = document.getElementById('gallery-viewer');
const largePhoto = document.getElementById('gallery-image');
const caption = document.getElementById('gallery-caption');
const photoCount = document.getElementById('gallery-count');

let visiblePhotos = photoButtons;
let photoIndex = 0;

// Match each filter to the data-category on the photo buttons.
for (const filter of filters) {
    filter.addEventListener('click', () => {
        const category = filter.dataset.filter;
        galleryGrid.dataset.filter = category;

        for (const button of filters) {
            button.setAttribute('aria-pressed', String(button === filter));
        }

        for (const photo of photoButtons) {
            photo.hidden = category !== 'all' && photo.dataset.category !== category;
        }
        visiblePhotos = photoButtons.filter(photo => !photo.hidden);
    });
}

// Wrap from the last photo to the first, staying inside the selected category.
function showPhoto(index) {
    const total = visiblePhotos.length;
    photoIndex = (index + total) % total;
    const button = visiblePhotos[photoIndex];
    const image = button.querySelector('img');

    largePhoto.src = image.src;
    largePhoto.alt = image.alt;
    caption.textContent = button.querySelector('span').textContent;
    photoCount.textContent = (photoIndex + 1) + ' / ' + total;
}

for (const button of photoButtons) {
    button.addEventListener('click', () => {
        showPhoto(visiblePhotos.indexOf(button));
        viewer.showModal();
    });
}

document.getElementById('gallery-close').addEventListener('click', () => viewer.close());
document.getElementById('gallery-prev').addEventListener('click', () => showPhoto(photoIndex - 1));
document.getElementById('gallery-next').addEventListener('click', () => showPhoto(photoIndex + 1));

// The native dialog handles Escape and returns focus to the thumbnail.
viewer.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowLeft') showPhoto(photoIndex - 1);
    if (event.key === 'ArrowRight') showPhoto(photoIndex + 1);
});

// Swipe horizontally across the large image on a touch screen.
let swipeStart = null;
largePhoto.addEventListener('touchstart', (event) => {
    swipeStart = event.touches.length === 1 ? event.touches[0] : null;
});

largePhoto.addEventListener('touchend', (event) => {
    if (!swipeStart) return;
    const end = event.changedTouches[0];
    const dx = end.clientX - swipeStart.clientX;
    const dy = end.clientY - swipeStart.clientY;
    swipeStart = null;

    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy)) {
        showPhoto(photoIndex + (dx < 0 ? 1 : -1));
    }
});

// 8. Load shared guest reviews directly from the hotel server.
(() => {
    const section = document.getElementById('testimonials');
    const figure = document.getElementById('guest-review');
    const status = document.getElementById('review-status');
    const controls = document.getElementById('review-controls');
    const retry = document.getElementById('review-retry');
    const photo = document.getElementById('review-photo');
    const stars = document.getElementById('review-stars');
    let page = 1;
    let total = 0;
    let requestNumber = 0;
    let target = new URLSearchParams(location.search).get('review');
    let lastReview;

    function clearReview() {
        lastReview = null;
        photo.replaceChildren();
        stars.textContent = '';
        stars.removeAttribute('aria-label');
        document.getElementById('review-quote').textContent = '';
        document.getElementById('review-author').textContent = '';
        document.getElementById('review-position').textContent = '';
    }

    // Fall back to the first initial if there is no usable photo.
    function showGuest(review) {
        const initial = Array.from(review.firstName)[0].toUpperCase();
        photo.textContent = initial;
        if (review.photo) {
            const image = new Image();
            image.alt = '';
            image.onerror = () => image.replaceWith(initial);
            image.src = review.photo;
            photo.replaceChildren(image);
        }
        stars.textContent = '★'.repeat(review.rating) + '☆'.repeat(5 - review.rating);
        stars.setAttribute('aria-label', review.rating + ' out of 5 stars');
        // A guest's name and message must always be treated as plain text.
        document.getElementById('review-quote').textContent = '“' + review.message + '”';
        document.getElementById('review-author').textContent = review.firstName;
    }

    async function loadReviews() {
        const request = ++requestNumber;
        const params = new URLSearchParams(target ? { review: target } : { page });
        try {
            const response = await fetch('/api/reviews?' + params, { cache: 'no-store' });
            if (!response.ok) throw new Error();
            const result = await response.json();
            if (request !== requestNumber) return;
            const review = result.review;
            page = result.page || 1;
            total = result.total;
            retry.hidden = true;
            controls.hidden = total < 2;
            figure.hidden = !review;
            status.hidden = Boolean(review);
            if (!review) {
                clearReview();
                status.textContent = 'Stayed with us? Be the first to share your experience.';
                target = null;
                return;
            }
            // Avoid re-announcing unchanged reviews to screen readers on refresh.
            if (!lastReview || Object.keys(review).some(key => review[key] !== lastReview[key])) {
                showGuest(review);
                lastReview = review;
            }
            const counter = document.getElementById('review-position');
            const value = page + ' of ' + total;
            if (counter.textContent !== value) counter.textContent = value;
            // Keep the selected review in view if another guest posts.
            target = page === 1 ? null : review.id;
        } catch {
            if (request !== requestNumber) return;
            figure.hidden = controls.hidden = true;
            clearReview();
            status.hidden = retry.hidden = false;
            status.textContent = 'Guest reviews could not be loaded.';
        }
    }

    function changeReview(step) {
        if (total < 2) return;
        target = null;
        page = (page - 1 + step + total) % total + 1;
        loadReviews();
    }
    document.getElementById('review-previous').onclick = () => changeReview(-1);
    document.getElementById('review-next').onclick = () => changeReview(1);
    retry.onclick = loadReviews;

    // Support a horizontal swipe on phones.
    let start;
    figure.addEventListener('touchstart', event => {
        start = event.touches.length === 1 ? event.touches[0] : null;
    }, { passive: true });
    figure.addEventListener('touchend', event => {
        if (!start) return;
        const dx = event.changedTouches[0].clientX - start.clientX;
        const dy = event.changedTouches[0].clientY - start.clientY;
        start = null;
        if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy)) changeReview(dx < 0 ? 1 : -1);
    });

    // Refresh on return, on changes from another tab and while guests browse this section.
    window.addEventListener('pageshow', event => { if (event.persisted) loadReviews(); });
    document.addEventListener('visibilitychange', () => { if (!document.hidden) loadReviews(); });
    if ('BroadcastChannel' in window) {
        const updates = new BroadcastChannel('dewawa-reviews');
        updates.onmessage = loadReviews;
    }
    setInterval(() => {
        const rect = section.getBoundingClientRect();
        if (!document.hidden && rect.top < innerHeight && rect.bottom > 0) loadReviews();
    }, 30000);
    loadReviews();
})();