// Keep both forms on the homepage. Also support a script placed before the HTML.
(function startStayForms() {
    if (document.readyState==='loading') {
        document.addEventListener('DOMContentLoaded',startStayForms,{once:true});
        return;
    }
    const $ = id => document.getElementById(id);
    const bookingForm = $('booking-form');
    const bookingMessage = $('booking-message');
    const checkIn = $('checkin');
    const checkOut = $('checkout');
    const guests = $('guests');
    const rooms = $('room-count');
    const modal = $('stay-modal');
    const reserve = $('reserve-form');
    const contact = $('contact-form');
    const lookup = $('lookup-form');
    const info = $('stay-line');
    const update = $('stay-update') || document.createElement('div');
    // The older homepage has no update area. Add one beside the stay dates.
    if (!update.id && info) {
        update.id='stay-update';
        update.setAttribute('role','status');
        info.after(update);
    }
    // Notifications are optional. Storage restrictions must not prevent form submission.
    function channel(name) {
        try { return new BroadcastChannel(name); } catch { return null; }
    }
    const changes = channel('dewawa-hotel');
    const sessions = channel('dewawa-guest');
    let offer, selected, submission, revision, tracking;
    let view = 0, refreshNumber = 0;

    // Show the account deletion receipt once, in the same tab.
    try {
        if (sessionStorage.getItem('dewawa-account-removed') === 'yes') {
            sessionStorage.removeItem('dewawa-account-removed');
            $('account-notice').textContent='Your guest account and reviews have been deleted. Your bookings remain in place.';
            $('account-notice').hidden=false;
        }
    } catch {}

    // All details typed by guests are written as text.
    function element(tag, text, cls) {
        const el = document.createElement(tag);
        if (text !== undefined) el.textContent = text;
        if (cls) el.className = cls;
        return el;
    }
    const values = form => Object.fromEntries(new FormData(form));
    const date = value => new Date(value+'T00:00:00Z').toLocaleDateString('en-GB',
        {day:'numeric', month:'short', year:'numeric', timeZone:'UTC'});
    const units = (count, word) => count+' '+word+(count===1?'':'s');
    const summary = b => date(b.arrival)+' – '+date(b.departure)+'  ·  '+units(b.guests,'guest')+'  ·  '+units(b.rooms,'room');

    async function api(path, payload) {
        const options = payload ? {
            method:'POST', headers:{'Content-Type':'application/json','X-Dewawa':'guest'},
            body:JSON.stringify(payload)
        } : {};
        let data, res;
        try {
            res=await fetch('/api/'+path, options);
            data=await res.json();
        } catch {
            throw new Error('Could not reach reception. Check that Node is running and open http://localhost:3100.');
        }
        if (!res.ok) throw Object.assign(new Error(data.error || 'Please try again.'),{status:res.status});
        return data;
    }

    // Register the handler before enabling a button. Never POST to index.html.
    function submit(form, action) {
        if (!form || form.dataset.stayReady) return;
        const status = form.querySelector('.desk-status, #booking-message');
        const button = form.querySelector('button[type=submit],button:not([type])');
        if (!status || !button) return;
        form.addEventListener('submit', async event => {
            event.preventDefault();
            if (button.disabled) return;
            button.disabled=true;
            status.textContent='';
            status.classList.remove('saved');
            try { await action(status); }
            catch (err) { status.textContent=err.message; }
            finally { button.disabled=false; }
        });
        form.dataset.stayReady='true';
        status.textContent='';
        button.disabled=false;
    }

    // Contact works independently of the room list, date picker and booking window.
    submit(contact, async status => {
        const customer=values(contact);
        const result=await api('contact',customer);
        changes?.postMessage('message');
        contact.reset();
        status.classList.add('saved');
        status.textContent=result.signedIn
            ? 'Message sent. We’ll notify you on the homepage when reception replies.'
            : 'Message sent. Return to My messages on this browser for your reply.';
        contact.dispatchEvent(new CustomEvent('dewawa-sent',{detail:result}));
    });
    contact?.addEventListener('input', () => {
        const status=contact.querySelector('.desk-status');
        if (status) status.textContent='';
    });

    // Room cards are optional. The server always supplies live prices and availability.
    const codes = ['standard','deluxe','executive'];
    const names = ['Standard Room','Deluxe Room','Executive Suite'];
    let cards=[];
    try {
        if (Array.isArray(roomTypes)) cards=roomTypes;
    } catch {
        // A missing or incomplete script.js should not break either form.
    }
    // Remember the site's original photos so restoring also works in open tabs.
    const originals=cards.map(room=>({src:room.photo,alt:room.alt}));
    const galleryPhotos=new Map();
    for (const image of document.querySelectorAll('[data-room-photo]')) {
        galleryPhotos.set(image.dataset.roomPhoto,{image,src:image.getAttribute('src'),alt:image.alt});
    }
    function setImage(image,source,alt) {
        if (!image || !source) return;
        if (image.getAttribute('src')!==source) image.src=source;
        image.alt=alt;
    }
    function applyPicture(item,index) {
        const photo=item.photoUrl;
        const fallback=originals[index];
        const room=cards[index];
        if (room) {
            room.photo=photo || fallback.src;
            room.alt=photo ? item.name+' at Hotel Dewawa' : fallback.alt;
            for (const image of document.querySelectorAll('.room-card[data-room="'+index+'"] img')) {
                setImage(image,room.photo,room.alt);
            }
        }
        const gallery=galleryPhotos.get(item.code);
        if (gallery) {
            const large=$('gallery-image');
            const viewing=$('gallery-viewer')?.open && large?.src===gallery.image.src;
            setImage(gallery.image,photo || gallery.src,photo ? item.name+' at Hotel Dewawa' : gallery.alt);
            if (viewing) setImage(large,gallery.image.src,gallery.image.alt);
        }
        const thumbnail=document.querySelector('#room-options img[data-code="'+item.code+'"]');
        setImage(thumbnail,photo || room?.photo || 'images/'+item.code+'.jpg','');
    }
    const originalDescriptions = cards.map(room=>room.description);
    const cedis = amount => 'GH₵'+amount.toLocaleString('en-GH');
    const todayString = () => new Date().toISOString().slice(0,10);
    function preferredRoom() {
        if (!cards.length) return null;
        return typeof selectedRoom==='object' && selectedRoom ? selectedRoom : null;
    }
    function matchesChoice(item) {
        const preferred=preferredRoom();
        return preferred && preferred===cards[codes.indexOf(item.code)];
    }

    // The reception strip and the Contact section always use the same details.
    function detail(id, label, link) {
        const row=$(id);
        const top=$(id.replace('hotel-','top-'));
        if (row) {
            row.hidden=!label;
            (row.querySelector('span span') || row).textContent=label;
            row.href=link;
        }
        if (top) {
            top.hidden=!label;
            const icon=row?.querySelector('svg');
            top.replaceChildren(element('span',label));
            if (icon) top.prepend(icon.cloneNode(true));
            top.href=link;
        }
    }
    function applyHotel(data) {
        const dial=data.phone.replace(/[^+0-9]/g,'').replace(/^0/,'+233');
        detail('hotel-location',data.address,'https://www.google.com/maps/search/?api=1&query='+encodeURIComponent(data.address));
        detail('hotel-phone',data.phone,'tel:'+dial);
        detail('hotel-email',data.email,'mailto:'+encodeURIComponent(data.email).replace('%40','@'));
        for (const item of data.inventory) {
            const index=codes.indexOf(item.code);
            applyPicture(item,index);
            const room=cards[index];
            if (!room) continue;
            room.rate=item.rate;
            room.description=item.description || originalDescriptions[index];
            for (const card of document.querySelectorAll('.room-card[data-room="'+index+'"]')) {
                card.querySelector('.room-rate strong').textContent=cedis(item.rate);
                card.querySelector('.room-description').textContent=room.description;
            }
        }
        const room=preferredRoom();
        if (room && $('selected-room')) $('selected-room').textContent=room.name+' · '+cedis(room.rate)+' per room per night';
    }

    // Never send a partially copied booking form to the current page.
    if (!bookingForm || bookingForm.dataset.stayReady) return;
    if (![modal,reserve,lookup,info,bookingMessage,checkIn,checkOut,guests,rooms,
        $('close-stay'),$('back-to-rooms'),$('room-options'),$('stay-title')].every(Boolean)) {
        bookingForm.addEventListener('submit',event=>event.preventDefault());
        if (bookingMessage) bookingMessage.textContent='The booking form is incomplete. Please contact reception.';
        return;
    }
    // When script.js is missing, offer a one-night stay with editable dates.
    if (!cards.length) {
        function setDates() {
            checkIn.min=todayString();
            if (!checkIn.value) checkIn.value=checkIn.min;
            if (checkIn.validity.valid && Number.isFinite(checkIn.valueAsNumber)) {
                checkOut.min=new Date(checkIn.valueAsNumber+86400000).toISOString().slice(0,10);
                if (!checkOut.value || checkOut.value<checkOut.min) checkOut.value=checkOut.min;
            }
        }
        setDates();
        checkIn.addEventListener('change',setDates);
    }

    // The booking prompt shares the site's normal accessible dialog and colours.
    const access=element('div');
    access.id='booking-access';
    access.hidden=true;
    $('room-options').before(access);
    const cancellation=element('div');
    cancellation.id='cancel-stay';
    cancellation.hidden=true;
    $('stay-receipt').after(cancellation);
    let reservationOwner;
    const pendingKey='dewawa-booking-choice';

    // Keep only the dates, party size and room type during sign-in. The hotel
    // checks availability and calculates a fresh price when the guest returns.
    function askToRegister(roomCode, recheck=false) {
        tracking=null;
        reservationOwner=null;
        reserve.reset();
        const roomName=names[codes.indexOf(roomCode)];
        const register=element('a','Create account','book-btn');
        register.href='/login.html?next=booking#register';
        const signIn=element('a','Sign in','stay-link');
        signIn.href='/login.html?next=booking#login';
        for (const link of [register,signIn]) {
            link.addEventListener('click',()=>{
                const choice={roomCode, recheck, arrival:checkIn.value, departure:checkOut.value,
                    guestCount:guests.value, roomCount:rooms.value, expires:Date.now()+30*60*1000};
                try { sessionStorage.setItem(pendingKey,JSON.stringify(choice)); } catch {}
            });
        }
        const existing=element('div','Already have an account? ');
        existing.append(signIn);
        access.replaceChildren(register,existing);
        screen('booking-access','Register to book',
            'Please create a guest account before booking '+(roomName ? 'the '+roomName : 'a room')+
            '. After registration, you’ll return to your booking.');
    }

    function resumeBooking() {
        let saved;
        try {
            saved=JSON.parse(sessionStorage.getItem(pendingKey));
            sessionStorage.removeItem(pendingKey);
        } catch { return; }
        if (!saved || !(saved.expires>Date.now())) return;
        const room=cards[codes.indexOf(saved.roomCode)];
        if (room && typeof chooseRoom==='function') chooseRoom(room);
        if (/^\d{4}-\d\d-\d\d$/.test(saved.arrival) && saved.arrival>=todayString() &&
            /^\d{4}-\d\d-\d\d$/.test(saved.departure) && saved.departure>saved.arrival) {
            checkIn.value=saved.arrival;
            checkOut.value=saved.departure;
            checkIn.dispatchEvent(new Event('change'));
        }
        if (/^[1-8]$/.test(saved.guestCount)) guests.value=saved.guestCount;
        if (/^[1-5]$/.test(saved.roomCount)) rooms.value=saved.roomCount;
        if (saved.recheck && room && checkIn.value===saved.arrival && checkOut.value===saved.departure) {
            bookingForm.requestSubmit();
        } else {
            bookingForm.scrollIntoView({block:'center'});
            checkIn.focus({preventScroll:true});
        }
        return true;
    }

    // One accessible dialog for availability, contact details and booking status.
    function screen(id,title,line='') {
        view++;
        update.replaceChildren();
        for (const name of ['booking-access','room-options','reserve-form','stay-receipt','lookup-box','cancel-stay']) $(name).hidden=id!==name;
        if (cancellation.hidden) cancellation.replaceChildren();
        info.textContent=line;
        if (line) modal.setAttribute('aria-describedby','stay-line');
        else modal.removeAttribute('aria-describedby');
        $('stay-title').textContent=title;
        if (!modal.open) modal.showModal();
        modal.scrollTop=0;
        $('stay-title').focus({preventScroll:true});
    }
    $('close-stay').onclick=() => modal.close();
    modal.onclose=()=>{
        view++;
        tracking=null;
        reserve.reset();
        lookup.reset();
        for (const name of ['stay-receipt','lookup-result','past-bookings','cancel-stay']) $(name).replaceChildren();
    };
    function editDates() {
        modal.close();
        bookingForm.scrollIntoView({block:'center'});
        checkIn.focus({preventScroll:true});
    }
    // Check a fresh session for each Book Now click and for a direct link to #booking.
    // Being able to look up a previous stay does not grant permission to book.
    let bookingAttempt=0;
    async function openBooking(returning=false) {
        const attempt=++bookingAttempt;
        const code=codes[cards.indexOf(preferredRoom())];
        try {
            const session=await api('session');
            if (attempt!==bookingAttempt || modal.open) return;
            if (returning && location.hash!=='#booking') return;
            if (!session.guest) return askToRegister(code);
            if (returning && resumeBooking()) return;
            if (location.hash!=='#booking') history.pushState(null,'','#booking');
            bookingForm.scrollIntoView({block:'center'});
            checkIn.focus({preventScroll:true});
        } catch (err) {
            if (attempt!==bookingAttempt || modal.open) return;
            if (err.status===401) return askToRegister(code);
            bookingMessage.textContent=err.message;
            bookingForm.scrollIntoView({block:'center'});
        }
    }
    // This also covers cards created after page load and the room details dialog.
    document.addEventListener('click',event=>{
        const link=event.target.closest('a[href]');
        if (!link || link.hash!=='#booking' || link.origin!==location.origin ||
            !['/','/index.html',location.pathname].includes(link.pathname) || event.defaultPrevented) return;
        event.preventDefault();
        openBooking();
    });
    function chooseOffer(item,profile) {
        if (!profile) return askToRegister(item.code,true);
        // Keep edits when changing rooms, but never show another guest's details.
        if (reservationOwner!==profile.email) {
            reserve.reset();
            for (const key of ['name','email','phone']) reserve.elements[key].value=profile[key];
            reservationOwner=profile.email;
        }
        selected=item;
        reserve.querySelector('[type=submit]').disabled=false;
        const line=element('div',undefined,'stay-total');
        line.append(element('strong',item.name),element('strong',cedis(item.total)));
        $('stay-summary').replaceChildren(line,element('span',cedis(item.rate)+' × '+units(offer.rooms,'room')+' × '+units(offer.nights,'night')),
            element('span',units(item.available,'room')+' available for these dates'));
        reserve.querySelector('.desk-status').textContent='';
        screen('reserve-form','Your reservation',summary(offer));
    }

    function listRooms() {
        const container=$('room-options');
        container.replaceChildren();
        const first=offer.options.find(matchesChoice);
        const options=first ? [first,...offer.options.filter(item=>item!==first)] : offer.options;
        for (const item of options) {
            const room=cards[codes.indexOf(item.code)];
            const row=element('div',undefined,'offer');
            const image=new Image();
            image.dataset.code=item.code;
            image.src=item.photoUrl || room?.photo || 'images/'+item.code+'.jpg';
            image.alt='';
            const body=element('div');
            const bed=room?.bed ? room.bed+' · ' : '';
            body.append(element('strong',item.name),element('span',bed+'Sleeps '+item.capacity+' per room'));
            if (item.fits) {
                body.append(element('span',units(item.available,'room')+' available','stock'));
                body.append(element('b',cedis(item.total)+' total'));
                const pick=element('button','Select','book-btn');
                pick.setAttribute('aria-label','Select '+item.name);
                // A guest can sign out or lose their session while viewing availability.
                pick.onclick=async ()=>{
                    const here=view;
                    pick.disabled=true;
                    try {
                        const account=await api('bookings');
                        if (here===view && modal.open) chooseOffer(item,account.profile);
                    } catch (err) {
                        if (here!==view || !modal.open) return;
                        if (err.status===401) return askToRegister(item.code,true);
                        update.textContent=err.message;
                    } finally {
                        pick.disabled=false;
                    }
                };
                row.append(image,body,pick);
            } else {
                let reason='Unavailable for these dates';
                if (item.available && item.available<offer.rooms) reason='Only '+units(item.available,'room')+' available';
                else if (item.available && offer.guests>item.capacity*offer.rooms) {
                    reason='Your group needs '+units(Math.ceil(offer.guests/item.capacity),'room')+' of this type';
                }
                body.append(element('small',reason));
                row.append(image,body);
            }
            container.append(row);
        }
        const change=element('button','Change dates or guests','stay-link');
        change.onclick=editDates;
        container.append(element('p',offer.options.some(item=>item.fits)
            ? 'Totals cover the whole stay. Request a booking and pay at the hotel after approval.'
            : 'No room type matches this search. Try other dates or adjust the number of rooms.','availability-note'),change);
        screen('room-options','Choose your room',summary(offer)+'  ·  '+units(offer.nights,'night'));
    }
    $('back-to-rooms').onclick=listRooms;

    submit(bookingForm,async () => {
        if (!bookingForm.reportValidity()) return;
        const dates={arrival:checkIn.value,departure:checkOut.value,rooms:Number(rooms.value),guests:Number(guests.value)};
        if (dates.rooms>dates.guests) throw new Error('Choose at least one guest per room.');
        bookingMessage.textContent='Checking room availability…';
        const [result,account]=await Promise.all([api('availability', dates),preferredRoom() ? api('bookings') : null]);
        bookingMessage.textContent='';
        if (dates.arrival!==checkIn.value || dates.departure!==checkOut.value ||
            dates.rooms!==Number(rooms.value) || dates.guests!==Number(guests.value)) return;
        offer=result;
        submission=crypto.randomUUID();
        reserve.reset();
        reservationOwner=null;
        const requested=result.options.find(matchesChoice);
        if (requested?.fits && account?.profile) chooseOffer(requested,account.profile);
        else listRooms();
    });

    function receipt(booking,access,summaryOnly=false) {
        const card=element('article',undefined,'receipt');
        const row=element('div',undefined,'stay-total');
        const index=codes.indexOf(booking.room);
        row.append(element('strong',cards[index]?.name || names[index] || booking.room),element('strong',cedis(booking.total)));
        const state=element('span',booking.status==='Pending'?'Pending approval':booking.status,'stay-state');
        state.dataset.status=booking.status;
        card.append(row,element('p',summary(booking)),element('span',booking.ref?'Booking reference':'Request code','code-label'),
            element('b',booking.ref || booking.requestCode),state);
        if (booking.roomNumbers && booking.status!=='Cancelled') {
            const label=booking.rooms===1?'Room number':'Room numbers';
            const line=element('div',undefined,'guest-assignment');
            line.append(element('span',label),element('strong',booking.roomNumbers));
            card.append(line);
        }
        if (summaryOnly) return card;
        if (booking.payment==='Pay at hotel') {
            if (booking.status!=='Cancelled') card.append(element('p','Pay at the hotel','pay-info'));
        } else if (booking.payment && booking.payment!=='Legacy') {
            const label=booking.payMode==='test'?'Test payment · ':'';
            const note=booking.payment==='Paid'?'Paid via Paystack':booking.payment==='Refund required'?
                'Refund required. Please contact reception.':'Please contact reception about this earlier payment.';
            card.append(element('p',label+note,booking.payment==='Paid'?'pay-info':'pay-info pay-alert'));
        }
        const actions=element('div',undefined,'receipt-actions');
        if (booking.messageId) {
            const open=element('button','View message from reception','stay-link');
            open.type='button';
            const key={id:booking.messageId};
            if (booking.visitor && access?.email) key.booking={ref:access.ref,email:access.email};
            open.onclick=()=>{
                modal.close();
                document.dispatchEvent(new CustomEvent('dewawa-open-stay',{detail:key}));
            };
            actions.append(open);
        }
        if (booking.canCancel) {
            const cancel=element('button','Cancel booking','cancel-booking');
            cancel.type='button';
            cancel.dataset.request=booking.requestCode;
            cancel.setAttribute('aria-label','Cancel booking for '+(names[index] || booking.room)+' on '+date(booking.arrival));
            cancel.onclick=()=>confirmCancellation(booking,cancel);
            actions.append(cancel);
        }
        if (actions.childElementCount) card.append(actions);
        return card;
    }

    // Reuse the booking dialog. Opening this screen never changes a reservation.
    function confirmCancellation(booking,trigger) {
        const previous=$('lookup-box').hidden?'stay-receipt':'lookup-box';
        const previousTitle=$('stay-title').textContent;
        const previousLine=info.textContent;
        const scroll=modal.scrollTop;
        const keep=element('button','Keep booking','book-btn');
        const confirm=element('button','Confirm cancellation','confirm-cancel');
        keep.type=confirm.type='button';
        const actions=element('div',undefined,'cancel-actions');
        actions.append(keep,confirm);
        const error=element('p','','desk-status');
        error.setAttribute('role','alert');
        cancellation.replaceChildren(receipt(booking,null,true),error,actions);
        const warning=booking.rooms>1 ? 'This will cancel all '+booking.rooms+' rooms in this booking.'
            : booking.status==='Pending' ? 'This will withdraw your request before reception approves it.'
            : 'Your room will be available for other guests to book.';
        const payment=booking.payment==='Paid'?' Contact reception to arrange your refund.':'';
        screen('cancel-stay','Cancel this booking?',warning+' This cannot be undone.'+payment);
        const here=view;
        keep.onclick=async ()=>{
            screen(previous,previousTitle,previousLine);
            modal.scrollTop=scroll;
            trigger.focus({preventScroll:true});
            const restored=view;
            await refresh(true);
            // A refreshed list replaces the button that had keyboard focus.
            if (view===restored && modal.open && document.activeElement===document.body) {
                const controls=$(previous).querySelectorAll('.cancel-booking');
                const next=Array.from(controls).find(button=>button.dataset.request===booking.requestCode);
                (next || $('stay-title')).focus({preventScroll:true});
            }
        };
        confirm.onclick=async ()=>{
            if (confirm.disabled || here!==view) return;
            confirm.disabled=keep.disabled=$('close-stay').disabled=true;
            confirm.textContent='Cancelling…';
            error.textContent='';
            try {
                const result=await api('bookings/cancel',{
                    ref:booking.requestCode || booking.ref, expectedStatus:booking.status, confirm:true
                });
                changes?.postMessage('updated');
                if (view!==here || !modal.open) return;
                tracking=null;
                $('lookup-result').replaceChildren();
                $('past-bookings').replaceChildren();
                showReceipt(result);
            } catch (err) {
                if (view!==here || !modal.open) return;
                error.textContent=err.message;
                if ([401,404,409].includes(err.status)) {
                    confirm.hidden=true;
                    keep.textContent=err.status===401?'Sign in':'View my bookings';
                    keep.onclick=err.status===401 ? ()=>location.assign('/login.html') : myBookings;
                }
            } finally {
                confirm.disabled=keep.disabled=$('close-stay').disabled=false;
                confirm.textContent='Confirm cancellation';
            }
        };
    }

    function showReceipt(result) {
        const done=element('button','Done','book-btn');
        done.onclick=()=>modal.close();
        const pending=result.status==='Pending', unpaid=result.status==='Awaiting payment';
        const note=pending ? 'Save your request code. Reception will send your room number and booking reference to My messages after approval. You can also use Find a booking with your email.'
            : unpaid ? 'Contact reception about this earlier request.'
            : result.status==='Confirmed' ? 'Reception approved your stay. Save your booking reference for check-in.'
            : result.status==='Cancelled' ? 'You can find this cancellation in Booking history and My messages.'
            : 'For questions about this booking, please contact reception.';
        const title=pending?'Pending approval':unpaid?'Payment status':result.status==='Confirmed'?'Booking confirmed':'Booking '+result.status.toLowerCase();
        $('stay-receipt').replaceChildren(receipt(result,tracking),element('p',note,'stay-note'),done);
        if (result.status==='Cancelled') {
            done.textContent='View my bookings';
            done.onclick=myBookings;
        }
        screen('stay-receipt',title);
    }
    reserve.addEventListener('submit', () => { $('close-stay').disabled=true; $('back-to-rooms').disabled=true; });
    modal.addEventListener('cancel', e => { if ($('close-stay').disabled) e.preventDefault(); });
    submit(reserve,async () => {
        try {
            const {arrival,departure,guests,rooms}=offer;
            const customer=values(reserve);
            const result=await api('bookings',{arrival,departure,guests,rooms,room:selected.code,
                total:selected.total,submission,...customer});
            changes?.postMessage('request');
            tracking={ref:result.requestCode || result.ref,email:customer.email};
            reserve.reset();
            showReceipt(result);
            if (cards.length && typeof chooseRoom==='function') chooseRoom(null);
        } catch (error) {
            if (error.status===401) {
                reserve.reset();
                return askToRegister(selected.code,true);
            }
            if (error.status===409) {
                await refresh(true);
                if ($('reserve-form').hidden) return;
            }
            throw error;
        } finally {
            $('close-stay').disabled=false;
            $('back-to-rooms').disabled=false;
        }
    });

    // Reservations made while signed in are linked to that account.
    // Any guest may retrieve a stay with the private reference and matching email.
    function showAccount(account) {
        const history=$('past-bookings');
        history.replaceChildren();
        if (!account.profile) {
            $('stay-title').textContent='Find a booking';
            info.textContent='Enter your request code or booking reference and the email you provided.';
            return;
        }
        $('stay-title').textContent='My bookings';
        info.textContent=account.list.length ? 'Reservations made with your guest account'
            : 'You have no bookings on this account yet. Use a reference to check a booking made while signed out.';
        const active=[], past=[];
        for (const stay of account.list) {
            const finished=['Cancelled','Declined','Checked out'].includes(stay.status) || stay.departure<=todayString();
            (finished ? past : active).push(stay);
        }
        active.sort((a,b)=>a.arrival.localeCompare(b.arrival));
        if (active.length) history.append(element('h3','Current and upcoming stays'),...active.map(b=>receipt(b)));
        if (past.length) history.append(element('h3','Booking history'),...past.map(b=>receipt(b)));
        if (account.list.length) history.append(element('h3','Find another booking'));
    }
    async function myBookings() {
        tracking=null;
        $('hotel-account').open=false;
        lookup.reset();
        $('lookup-result').replaceChildren();
        $('past-bookings').replaceChildren();
        lookup.querySelector('.desk-status').textContent='';
        screen('lookup-box','Find a booking','Enter your request code or booking reference and the email you provided.');
        const here=view;
        try {
            const account=await api('bookings');
            if (here!==view) return;
            if (account.profile && !lookup.elements.email.value) lookup.elements.email.value=account.profile.email;
            showAccount(account);
        } catch (error) { lookup.querySelector('.desk-status').textContent=error.message; }
    }
    document.querySelectorAll('[data-lookup]').forEach(b=>b.onclick=myBookings);
    // Handle both dashboard links and navigation within the current page.
    function openBookingLink() {
        if (location.hash==='#booking') openBooking(true);
        if (location.hash==='#my-bookings') {
            history.replaceState(null,'',location.pathname+location.search);
            myBookings();
        }
    }
    window.addEventListener('hashchange',openBookingLink);
    submit(lookup,async () => {
        tracking=null;
        const here=++view;
        $('lookup-result').replaceChildren();
        const request=values(lookup);
        const result=await api('bookings/find',request);
        if (here!==view) return;
        tracking=request;
        $('lookup-result').append(receipt(result,tracking));
    });

    // Check an open quote again when staff update stock, prices or bookings.
    // Keep the guest's typed details, and ask them to select a changed price.
    async function refreshDialog(request) {
        const here=view;
        if (!modal.open || !cancellation.hidden) return;
        if (!$('room-options').hidden || !reserve.hidden) {
            const {arrival,departure,rooms,guests}=offer;
            const next=await api('availability',{arrival,departure,rooms,guests});
            if (view!==here || request!==refreshNumber || !modal.open) return;
            const different=next.options.some((room,index)=>{
                const old=offer.options[index];
                return room.total!==old.total || room.available!==old.available;
            });
            if (!different) return;
            offer=next;
            const current=selected && next.options.find(room=>room.code===selected.code);
            if (!reserve.hidden && current?.fits && current.total===selected.total) {
                selected=current;
                $('stay-summary').lastElementChild.textContent=units(current.available,'room')+' available for these dates';
                return;
            }
            const changedPrice=!reserve.hidden && current?.fits;
            listRooms();
            update.textContent=changedPrice ? 'The price changed. Review the new total before continuing.'
                : 'Availability has changed. Please check your room choice.';
            return;
        }
        const reference=tracking;
        const [account,result]=await Promise.all([
            !$('lookup-box').hidden ? api('bookings') : null,
            reference ? api('bookings/find',reference) : null
        ]);
        if (view!==here || request!==refreshNumber || !modal.open || reference!==tracking) return;
        if (account) showAccount(account);
        if (result && !$('stay-receipt').hidden) {
            const state=$('stay-receipt').querySelector('.stay-state');
            if (state && state.dataset.status!==result.status) showReceipt(result);
        } else if (result) $('lookup-result').replaceChildren(receipt(result,reference));
    }

    // Ask the server whenever the tab becomes visible, after an admin change in
    // this browser and every 15 seconds while the guest is viewing the page.
    async function refresh(force=false) {
        if (document.hidden && !force) return;
        const request=++refreshNumber;
        try {
            const hotel=await api('hotel');
            if (request!==refreshNumber || (!force && hotel.revision===revision && revision)) return;
            applyHotel(hotel);
            if (!revision || bookingMessage.dataset.offline) {
                delete bookingMessage.dataset.offline;
                bookingMessage.textContent='';
            }
            if ($('close-stay').disabled && !force) return;
            if (update.dataset.offline) {
                delete update.dataset.offline;
                update.textContent='';
            }
            await refreshDialog(request);
            if (request===refreshNumber) revision=hotel.revision;
        } catch (error) {
            if (request!==refreshNumber) return;
            if (modal.open) {
                update.dataset.offline='true';
                update.textContent=error.message;
            }
            else {
                bookingMessage.dataset.offline='true';
                bookingMessage.textContent=error.message;
            }
            revision=null;
        }
    }
    if (changes) changes.onmessage=event=>{
        if (event.data==='updated') refresh();
    };
    if (sessions) sessions.onmessage=()=>{
        bookingAttempt++;
        reservationOwner=null;
        if (modal.open && !$('close-stay').disabled) modal.close();
    };
    document.addEventListener('visibilitychange',()=>refresh());
    window.addEventListener('pageshow',event=>{ if (event.persisted) refresh(true); });
    setInterval(()=>refresh(),15000);
    refresh(true);
    openBookingLink();
})();