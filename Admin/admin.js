// 1. Hotel icons are local drawings. No additional downloads are needed.
const icons = {
    hotel:'M3 2h18v2h-1v16h2v2h-7v-3a3 3 0 0 0-6 0v3H2v-2h2V4H3ZM7 6v3h2V6Zm4 0v3h2V6Zm4 0v3h2V6Zm-8 5v3h2v-3Zm4 0v3h2v-3Zm4 0v3h2v-3Z',
    grid:'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
    calendar:'M5 5h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V7q0-2 2-2ZM3 10h18M8 3v4m8-4v4M8 14h1m3 0h1m3 0h1',
    mail:'M3 4h18q1 0 1 1v14q0 1-1 1H3q-1 0-1-1V5q0-1 1-1ZM2 6l10 7L22 6',
    sliders:'M3 7h3m6 0h9M3 17h9m6 0h3M6 7a3 3 0 1 0 6 0 3 3 0 1 0-6 0m6 10a3 3 0 1 0 6 0 3 3 0 1 0-6 0',
    exit:'M10 4H4v16h6m-2-8h13m-5-5 5 5-5 5',
    refresh:'M21 4v6h-6M3 20v-6h6M4 9a8.5 8.5 0 0 1 16-1l1 2M3 14l1 2a8.5 8.5 0 0 0 16-1',
    bed:'M2 20V5m20 15v-7H2m0 4h20m-12-4V7h8q4 0 4 4v2M5 9a1.5 1.5 0 1 0 3 0 1.5 1.5 0 1 0-3 0',
    clock:'M21 12a9 9 0 1 0-18 0 9 9 0 1 0 18 0M12 7v5l3 2',
    arrival:'M14 3h6v18h-6M3 12h12m-5-5 5 5-5 5'
};
const $ = id => document.getElementById(id);
const el = (tag,text,cls) => {
    const node=document.createElement(tag);
    if (text!==undefined) node.textContent=text;
    if (cls) node.className=cls;
    return node;
};
function icon(key) {
    const holder=el('span');
    holder.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><path fill-rule="evenodd" d="'+icons[key]+'"/></svg>';
    return holder.firstChild;
}
for (const item of document.querySelectorAll('[data-icon]')) item.replaceWith(icon(item.dataset.icon));
const modal=$('detail');
// Tell other open tabs to fetch fresh data. Never broadcast guest records.
const changes='BroadcastChannel' in window ? new BroadcastChannel('dewawa-hotel') : null;
const titles={overview:'Overview',bookings:'Bookings',messages:'Messages',settings:'Hotel settings'};
const money=n=>'GH₵'+n.toLocaleString('en-GH');
const date=value=>new Date(value).toLocaleDateString('en-GB',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'});
const roomName=code=>data.inventory.find(row=>row.code===code).name;
let data;
let revision=0;
let signingIn=false;

// 2. The server checks a staff session for every private request.
async function api(path,method='GET',body={}) {
    const options={method};
    if (method!=='GET') {
        options.headers={'Content-Type':'application/json','X-Dewawa':'guest'};
        options.body=JSON.stringify(body);
    }
    let r, result;
    try {
        r=await fetch('/api/admin/'+path,options);
        result=await r.json();
    } catch {
        throw new Error('Cannot reach the hotel server. Check the connection and try again.');
    }
    if (!r.ok) {
        if (r.status===401 && path!=='login') showLogin(false);
        throw new Error(result.error || 'Please try again.');
    }
    return result;
}
function showLogin(setup) {
    revision++;
    data=null;
    modal.close();
    // Clear guest information if the staff session has expired on a shared computer.
    for (const id of ['record','actions','detail-title','staff-email','recent','reservations','inbox','letters','stats','room-counts','stock']) {
        $(id).replaceChildren();
    }
    $('room-photos').replaceChildren();
    $('config').reset();
    $('query').value=$('filter').value=$('arrival').value=$('mail-filter').value='';
    $('access').reset();
    $('loading').hidden=$('desk').hidden=true;
    $('auth').hidden=false;
    $('setup-note').hidden=$('code-label').hidden=!setup;
    $('access').elements.code.required=setup;
    $('access').elements.password.autocomplete=setup?'new-password':'current-password';
    $('auth-title').textContent=setup?'Set up the admin account':'Staff sign in';
    $('access').querySelector('button').textContent=setup?'Create admin account':'Sign in';
    $('access').querySelector('.error').textContent='';
}
async function init() {
    try {
        const state=await api('session');
        if (state.signedIn) await load();
        else showLogin(state.setup);
    } catch (err) { $('loading').textContent=err.message; }
}
$('access').onsubmit=async event=>{
    event.preventDefault();
    const form=event.target;
    const button=form.querySelector('button');
    button.disabled=signingIn=true;
    try {
        await api('login','POST',Object.fromEntries(new FormData(form)));
        form.reset();
        await load();
    } catch (err) { form.querySelector('.error').textContent=err.message; }
    finally { button.disabled=signingIn=false; }
};
async function logout() {
    try {
        await api('logout','POST');
        location.replace('/admin.html');
    } catch (err) { notify(err.message,true); }
}
$('logout').onclick=$('mobile-logout').onclick=logout;
window.addEventListener('pageshow',e=>{ if (e.persisted) location.reload(); });

function notify(message,problem=false) {
    $('notice').textContent=message;
    $('notice').classList.toggle('error',problem);
}
function current() {
    const key=location.hash.slice(1);
    return Object.hasOwn(titles,key)?key:'overview';
}
function showPage() {
    if (!data) return;
    const view=current();
    modal.close();
    notify('');
    for (const key of Object.keys(titles)) $(key).hidden=key!==view;
    for (const link of document.querySelectorAll('nav a')) {
        if (link.hash==='#'+view) link.setAttribute('aria-current','page');
        else link.removeAttribute('aria-current');
    }
    document.title=titles[view]+' | Hotel Dewawa';
    $('heading').textContent=titles[view];
    window.scrollTo(0,0);
}
window.addEventListener('hashchange',showPage);

// 3. Draw the overview from the current reservations and reception inbox.
async function load(background=false) {
    const request=++revision;
    const updated=await api('desk');
    if (request!==revision) return;
    if (background && (modal.open || current()==='settings' || !data)) return;
    // Leave the focused row alone when nothing has changed.
    if (background && JSON.stringify(updated)===JSON.stringify(data)) return;
    const changedSettings=!data || JSON.stringify([updated.inventory,updated.hotel])!==JSON.stringify([data.inventory,data.hotel]);
    data=updated;
    $('staff-email').textContent=data.email;
    $('today').textContent=new Date(data.today).toLocaleDateString('en-GB',
        {weekday:'long',day:'numeric',month:'long',year:'numeric',timeZone:'UTC'});
    $('desk').hidden=false;
    $('loading').hidden=$('auth').hidden=true;
    overview();
    reservations();
    inbox();
    if (!background || changedSettings) settings();
    if (!background) showPage();
}
$('refresh').onclick=async ()=>{
    try { await load();notify('Front desk updated.'); }
    catch(err){notify(err.message,true);}
};
function refresh() {
    if (!document.hidden && data && !signingIn && !modal.open && current()!=='settings') {
        load(true).catch(err=>notify(err.message,true));
    }
}
document.addEventListener('visibilitychange',refresh);
if (changes) changes.onmessage=refresh;
setInterval(refresh,30000);

function overview() {
    const {bookings,messages,inventory,today}=data;
    const inMode=b=>!b.payMode || b.payMode===data.payMode || data.payMode==='off';
    const pending=bookings.filter(b=>inMode(b) && b.status==='Pending').length;
    const unread=messages.filter(m=>m.status==='Unread').length;
    const arrivals=bookings.filter(b=>inMode(b) && b.arrival===today && b.status==='Confirmed').length;
    const tonight=bookings.filter(b=>inMode(b) && b.arrival<=today && b.departure>today &&
        (['Checked in','Confirmed'].includes(b.status) || (b.status==='Pending' && b.payment==='Paid') ||
        (b.status==='Awaiting payment' && b.holdUntil>Date.now())));
    const used=code=>tonight.filter(b=>b.room===code).reduce((n,b)=>n+b.rooms,0);
    const available=inventory.reduce((n,r)=>n+r.stock-used(r.code),0);
    $('pending').textContent=pending||'';
    $('unread').textContent=unread||'';
    $('stats').replaceChildren();
    const metrics=[
        ['Pending requests',pending,'clock','bookings','Pending'],
        ['Arrivals today',arrivals,'arrival','bookings','Confirmed'],
        ['Available tonight',available,'bed','settings',''],
        ['Unread messages',unread,'mail','messages','Unread']
    ];
    for (const [label,count,key,link,filter] of metrics) {
        const node=el('a',undefined,'panel stat '+key);
        node.href='#'+link;
        node.onclick=()=>{
            clearFilters();
            if (link==='bookings') {
                $('filter').value=filter;
                if (key==='arrival') $('arrival').value=today;
                reservations();
            }
            if (link==='messages') { $('mail-filter').value=filter; inbox(); }
        };
        const text=el('div');
        text.append(el('span',label),el('strong',count));
        node.append(icon(key),text);
        $('stats').append(node);
    }
    table($('recent'),bookings.slice(0,5),'New requests will appear here when guests book.');
    $('room-counts').replaceChildren();
    for (const r of inventory) {
        const row=el('div',undefined,'room-line');
        const label=el('div');
        label.append(el('strong',r.name),el('span',(r.stock-used(r.code))+' of '+r.stock+' free'));
        const bar=el('progress');
        bar.max=r.stock||1;
        bar.value=r.stock-used(r.code);
        bar.setAttribute('aria-label',r.name+' available');
        row.append(label,bar);
        $('room-counts').append(row);
    }
    messagesList($('inbox'),messages.slice(0,3));
}
function badge(s) {return el('span',s,'badge '+s.toLowerCase().replace(' ','-'));}
function empty(text) {return el('p',text,'empty');}
function table(box,list,placeholder) {
    box.replaceChildren();
    if (!list.length) { box.append(empty(placeholder));return; }
    const top=el('div',undefined,'line labels');
    for (const label of ['Guest','Room','Check-in','Total','Status','']) top.append(el('span',label));
    box.append(top);
    for (const b of list) {
        const row=el('button',undefined,'line');
        row.type='button';
        const guest=el('span');
        guest.append(el('strong',b.name),el('small',b.ref || b.requestCode));
        const room=el('span',roomName(b.room));
        if (b.rooms>1) room.append(el('small',b.rooms+' rooms'));
        if (b.roomNumbers && b.status!=='Cancelled') room.append(el('small',b.roomNumbers,'assigned'));
        const total=el('span',money(b.total));
        total.append(el('small',paymentLabel(b),b.payment==='Refund required'?'refund':''));
        row.append(guest,room,el('span',date(b.arrival)),total,badge(b.status),el('span','View','view'));
        row.onclick=()=>openBooking(b);
        box.append(row);
    }
}
function reservations() {
    const term=$('query').value.toLowerCase().trim();
    const rows=data.bookings.filter(b=>
        (!$('filter').value||$('filter').value===b.status) && (!$('arrival').value||$('arrival').value===b.arrival) &&
        [b.name,b.ref,b.requestCode,b.roomNumbers,b.payRef,b.email].some(v=>v && v.toLowerCase().includes(term)));
    $('booking-count').textContent=rows.length+' shown';
    table($('reservations'),rows,'No bookings match your search.');
}
function clearFilters() {
    $('query').value=$('filter').value=$('arrival').value='';
    reservations();
}
$('reset').onclick=clearFilters;
document.querySelector('#overview .panel-head a[href="#bookings"]').onclick=clearFilters;
document.querySelector('#overview .panel-head a[href="#messages"]').onclick=()=>{
    $('mail-filter').value='';
    inbox();
};
$('query').oninput=$('filter').onchange=$('arrival').onchange=reservations;
function messagesList(box,list) {
    box.replaceChildren();
    if (!list.length) box.append(empty('No messages here yet.'));
    for (const m of list) {
        const button=el('button',undefined,'letter');
        const summary=el('span');
        summary.append(el('strong',m.name),el('small',m.subject+' · '+date(m.updated || m.created)));
        button.append(summary,badge(m.status));
        button.onclick=()=>openMessage(m);
        box.append(button);
    }
}
function inbox() {
    const value=$('mail-filter').value;
    messagesList($('letters'),data.messages.filter(m=>!value||m.status===value));
}
$('mail-filter').onchange=inbox;

// 4. Show one booking or message. A change is complete only when the server accepts it.
$('close').onclick=()=>modal.close();
function open(title,status,items) {
    $('detail-title').textContent=title;
    const card=el('dl');
    for (const [key,value] of items) {
        card.append(el('dt',key),el('dd',value));
    }
    $('record').replaceChildren(badge(status),card);
    $('actions').replaceChildren();
    modal.querySelector('.error').textContent='';
    modal.showModal();
}
function action(label,path,status,cls='',confirm=false) {
    const button=el('button',label,cls);
    button.onclick=async ()=>{
        if (confirm && !window.confirm(label+'? '+(confirm===true?'This will update the guest’s reservation.':confirm))) return;
        const payload={status};
        if (status==='Confirmed') {
            const inputs=Array.from($('record').querySelectorAll('[name=room-number]'));
            if (inputs.some(input=>!input.reportValidity())) return;
            payload.roomNumbers=inputs.map(input=>input.value.trim());
        }
        const buttons=modal.querySelectorAll('button');
        buttons.forEach(b=>b.disabled=true);
        const error=modal.querySelector('.error');
        error.textContent='';
        try {
            await api(path,'PUT',payload);
            if (path.startsWith('bookings/')) changes?.postMessage('updated');
            if (['Confirmed','Cancelled'].includes(status)) changes?.postMessage('reply');
            modal.close();
            await load();
            notify(status==='Confirmed'?'Booking confirmed. The room assignment was sent to the guest’s website inbox.':
                'Status updated to '+status.toLowerCase()+'.');
        } catch (err) {
            if (modal.open) error.textContent=err.message;
            else notify(err.message,true);
        } finally {buttons.forEach(b=>b.disabled=false);}
    };
    $('actions').append(button);
}
function emailLink(address,subject,label) {
    const a=el('a',label);
    a.href='mailto:'+encodeURIComponent(address).replace('%40','@')+'?subject='+encodeURIComponent(subject);
    $('actions').append(a);
}
function paymentLabel(b) {
    if (!b.payment || b.payment==='Legacy') return 'Previous booking';
    return (b.payMode==='test'?'Test · ':'')+b.payment;
}
function openBooking(b) {
    open(b.status==='Pending'?'Booking request':'Booking details',b.status,[
        ['Guest',b.name],['Email',b.email],['Phone',b.phone],
        ...(b.ref?[['Booking reference',b.ref]]:[]),
        ['Room',b.rooms+' × '+roomName(b.room)],['Guests',b.guests],
        ...(b.roomNumbers && b.status!=='Cancelled'?[['Assigned',b.roomNumbers]]:[]),
        ['Check-in',date(b.arrival)],['Check-out',date(b.departure)],
        ['Total',money(b.total)],['Payment',paymentLabel(b)],
        ...(b.requestCode?[['Request code',b.requestCode]]:[]),
        ...(b.payRef?[['Paystack ID',b.payRef]]:[]),
        ...(b.channel?[['Method',b.channel.replace('_',' ')]]:[]),['Requests',b.notes||'None']
    ]);
    const path='bookings/'+b.id;
    emailLink(b.email,'Hotel Dewawa booking '+(b.ref || b.requestCode),'Email guest');
    if (b.payMode && b.payMode!==data.payMode) {
        $('record').append(el('p','Payment mode changed. To manage this booking, return to '+b.payMode+' mode.','refund'));
        return;
    }
    const refund=b.payment==='Paid'?'You must refund the guest separately in Paystack.':true;
    if (b.payment==='Refund required') {
        $('record').append(el('p','Refund required. Use the Paystack ID to check and refund this payment in the Paystack dashboard.','refund'));
    }
    if (b.status==='Awaiting payment' && b.payRef) {
        const verify=el('button','Check payment','primary');
        verify.onclick=async()=>{
            verify.disabled=true;
            try {
                await api(path+'/verify','POST');
                changes?.postMessage('updated');
                modal.close();
                await load();
                const item=data.bookings.find(item=>item.id===b.id);
                if (item) openBooking(item);
            } catch(err){modal.querySelector('.error').textContent=err.message;}
            finally {verify.disabled=false;}
        };
        $('actions').append(verify);
    } else if (b.status==='Pending' && ['Paid','Pay at hotel'].includes(b.payment)) {
        const section=el('section',undefined,'assignment');
        const group=el('div');
        for (let i=0;i<b.rooms;i++) {
            const label=el('label',b.rooms===1?'Room number':'Room '+(i+1)+' number');
            const number=el('input');
            number.name='room-number';
            number.type='text';
            number.required=true;
            number.maxLength=12;
            number.autocomplete='off';
            number.placeholder=i===0?'e.g. A20':'e.g. B19A';
            label.append(number);
            group.append(label);
        }
        section.append(group,el('small','Approval sends the room assignment, stay dates and booking reference to the guest’s private inbox.'));
        $('record').append(section);
        action('Decline',path,'Declined','danger',refund);
        action('Approve booking',path,'Confirmed','primary');
    } else if (b.status==='Confirmed') {
        action('Cancel booking',path,'Cancelled','danger',refund);
        if (b.arrival<=data.today && b.departure>data.today) action('Check in',path,'Checked in','primary');
    } else if (b.status==='Checked in') {
        action('Check out',path,'Checked out','primary',true);
    }
}
function openMessage(m) {
    open(m.subject,m.status,[['From',m.name],['Email',m.email]]);
    const path='messages/'+m.id;
    const log=el('section',undefined,'thread');
    log.setAttribute('role','log');
    const error=modal.querySelector('.error');
    $('record').append(log);
    let latest=-1;
    function draw(thread) {
        const id=thread.posts.at(-1).id;
        if (!log.isConnected || id<=latest) return;
        latest=id;
        log.replaceChildren();
        for (const post of thread.posts) {
            const mine=post.sender==='hotel';
            const bubble=el('article',undefined,mine?'bubble mine':'bubble');
            const when=new Date(post.created).toLocaleString('en-GB',{
                day:'numeric',month:'short',hour:'2-digit',minute:'2-digit',timeZone:'Africa/Accra'
            });
            bubble.append(el('small',(mine?'Reception':m.name)+' · '+when),el('p',post.message));
            log.append(bubble);
        }
        log.scrollTop=log.scrollHeight;
    }
    draw({posts:[{...m,id:0,sender:m.booking?'hotel':'guest'}]});
    // Every enquiry has a reply box, including resolved and earlier messages.
    const form=el('form',undefined,'staff-reply');
    const route=el('div',undefined,'reply-destination');
    const label=el('label','Reply on the website');
    const box=el('textarea');
    box.rows=3;
    box.required=true;
    box.maxLength=1500;
    box.placeholder='Write a private reply…';
    const send=el('button','Send reply','primary');
    send.type='submit';
    send.disabled=true;
    const sent=el('span');
    sent.setAttribute('role','status');
    label.append(box);
    form.append(label,route,send,sent);
    $('record').append(form);
    box.oninput=()=>sent.textContent='';

    // A linked account or browser gets the reply immediately. For an older
    // enquiry, reception must first verify who owns the matching account.
    let delivery, confirmGuest, routeKey='', sending=false, closed=false;
    const active=()=>!closed && modal.open && log.isConnected;
    function showRoute(result) {
        if (!active()) return;
        draw(result);
        delivery=result.delivery;
        const waiting=delivery.kind==='unlinked' && result.posts.some(post=>post.sender==='hotel');
        const key=JSON.stringify([delivery,waiting]);
        if (key!==routeKey) {
            routeKey=key;
            route.replaceChildren();
            confirmGuest=null;
            send.textContent='Send reply';
            if (delivery.kind==='unlinked') {
                if (delivery.candidate) {
                    const confirm=el('label',undefined,'verify-guest');
                    confirmGuest=el('input');
                    confirmGuest.type='checkbox';
                    confirm.append(confirmGuest,el('span','I verified that '+delivery.candidate.name+' sent this enquiry. Link it to their guest account.'));
                    route.append(confirm);
                    confirmGuest.onchange=()=>{send.disabled=sending || !confirmGuest.checked;};
                    if (waiting) {
                        const link=el('button','Deliver saved replies','link-thread');
                        link.type='button';
                        link.onclick=async()=>{
                            if (!confirmGuest.checked) {
                                error.textContent='Verify the account above first.';
                                return;
                            }
                            link.disabled=send.disabled=sending=true;
                            error.textContent='';
                            try {
                                const updated=await api(path+'/link','POST',{verified:true,recipientKey:delivery.candidate.key});
                                sending=false;
                                showRoute(updated);
                                changes?.postMessage('reply');
                            } catch(err) { if (active()) error.textContent=err.message; }
                            finally {link.disabled=sending=false;send.disabled=!!confirmGuest && !confirmGuest.checked;}
                        };
                        route.append(link);
                    }
                } else {
                    send.textContent='Save reply';
                    route.append(el('p','This older enquiry has no connected inbox. Save your reply here. When the guest has an account with this email, verify the sender and deliver the saved reply.'));
                }
            } else {
                route.append(el('p',delivery.kind==='account'?
                    'The guest will see a homepage notification and can read your reply in My messages.':
                    'The guest will see your reply in My messages on the browser they used to contact the hotel.'));
            }
        }
        send.disabled=sending || (!!confirmGuest && !confirmGuest.checked);
        if (!sending && !box.value) {
            sent.textContent=waiting?'Saved · Waiting for a guest account':
                result.posts.at(-1).sender==='hotel'?(result.seen?'Seen by guest':'Reply sent'):'';
        }
    }
    form.onsubmit=async event=>{
        event.preventDefault();
        if (sending || !delivery || send.disabled) return;
        const payload={message:box.value,expected:delivery.kind};
        if (delivery.kind==='unlinked') {
            if (confirmGuest?.checked) {
                payload.recipientKey=delivery.candidate.key;
                payload.verified=true;
            } else if (!delivery.candidate) payload.saveOnly=true;
            else return;
        }
        sending=send.disabled=box.disabled=true;
        if (confirmGuest) confirmGuest.disabled=true;
        sent.textContent=error.textContent='';
        try {
            const result=await api(path+'/thread','POST',payload);
            changes?.postMessage('reply');
            if (!active()) return;
            box.value='';
            sending=false;
            showRoute(result);
            $('record').querySelector('.badge').replaceWith(badge('Read'));
            $('actions').replaceChildren();
            action('Mark unread',path,'Unread');
            action('Resolve',path,'Resolved','primary');
        } catch(err) { if (active()) error.textContent=err.message; }
        finally {
            sending=send.disabled=box.disabled=false;
            if (confirmGuest) confirmGuest.disabled=false;
        }
    };
    const pull=async()=>{
        if (sending || !active()) return;
        const before=latest;
        try {
            const result=await api(path+'/thread');
            if (!sending && before===latest && active()) showRoute(result);
        } catch(err) { if (active()) error.textContent=err.message; }
    };
    pull();
    const timer=setInterval(pull,6000);
    modal.addEventListener('close',()=>{
        closed=true;
        clearInterval(timer);
        route.replaceChildren();
        refresh();
    },{once:true});
    if (m.status==='Unread') action('Mark read',path,'Read');
    else action('Mark unread',path,'Unread');
    if (m.status!=='Resolved') action('Resolve',path,'Resolved','primary');
}

// 5. Fit a room photo to the website and remove the camera's private metadata.
// We only upload the JPEG drawn by the browser, never the original file.
async function preparePhoto(file) {
    if (!['image/jpeg','image/png','image/webp'].includes(file.type)) {
        throw new Error('Choose a JPG, PNG or WebP picture.');
    }
    if (file.size>10*1024*1024) throw new Error('Choose a photo under 10 MB.');
    let source;
    try { source=await createImageBitmap(file); }
    catch { throw new Error('This picture could not be opened. Try another one.'); }
    try {
        const canvas=document.createElement('canvas');
        const context=canvas.getContext('2d',{alpha:false});
        for (const [max,quality] of [[1800,0.88],[1600,0.8],[1280,0.75],[1024,0.68]]) {
            const ratio=Math.min(1,max/Math.max(source.width,source.height));
            canvas.width=Math.max(1,Math.round(source.width*ratio));
            canvas.height=Math.max(1,Math.round(source.height*ratio));
            context.fillStyle='white';
            context.fillRect(0,0,canvas.width,canvas.height);
            context.drawImage(source,0,0,canvas.width,canvas.height);
            const photo=canvas.toDataURL('image/jpeg',quality);
            if (photo.startsWith('data:image/jpeg;base64,') && photo.length<=1000023) return photo;
        }
        throw new Error('Please choose a smaller picture.');
    } finally { source.close(); }
}

// Saving a picture never submits the other rooms, rates or contact details.
function photoEditor(item) {
    const card=el('article',undefined,'photo-editor');
    card.dataset.code=item.code;
    card.setAttribute('aria-label',item.name);
    const original='/images/'+item.code+'.jpg';
    const frame=el('div',undefined,'photo-frame');
    const img=new Image();
    img.alt=item.name;
    const preview=el('span','Preview');
    frame.append(img,preview);
    const title=el('h3',item.name);
    const input=el('input');
    input.type='file';
    input.accept='image/jpeg,image/png,image/webp';
    input.hidden=true;
    input.setAttribute('aria-label','Upload a picture for '+item.name);
    const toolbar=el('div',undefined,'photo-actions');
    const status=el('p',undefined,'photo-status');
    status.setAttribute('role','status');
    function control(label,cls) {
        const button=el('button',label,cls);
        button.type='button';
        button.setAttribute('aria-label',label+' for '+item.name);
        toolbar.append(button);
        return button;
    }
    const choose=control('Change photo','choose-photo');
    const restore=control('Restore original','photo-link');
    const save=control('Save photo','primary');
    const cancel=control('Cancel','photo-link');
    card.append(frame,title,input,toolbar,status);
    let pending;
    function locked(value) {
        for (const button of [choose,restore,save,cancel]) button.disabled=value;
    }
    function display(photo,message='') {
        pending=photo;
        const editing=photo!==undefined;
        img.src=editing ? (photo || original) : (item.photoUrl || original);
        save.hidden=cancel.hidden=preview.hidden=!editing;
        choose.hidden=editing;
        restore.hidden=editing || !item.photoVersion;
        status.classList.remove('problem');
        status.textContent=message;
        input.value='';
    }
    function problem(err) {
        status.classList.add('problem');
        status.textContent=err.message;
    }
    choose.onclick=()=>input.click();
    input.onchange=async()=>{
        const file=input.files[0];
        if (!file) return;
        locked(true);
        status.textContent='Preparing preview…';
        try { display(await preparePhoto(file)); }
        catch (err) { display(); problem(err); }
        finally { locked(false); }
    };
    cancel.onclick=()=>display();
    restore.onclick=()=>display(null,'Save to restore the original photo.');
    save.onclick=async()=>{
        if (pending===undefined || save.disabled) return;
        locked(true);
        status.classList.remove('problem');
        status.textContent='Saving photo…';
        try {
            const result=await api('rooms/'+item.code+'/photo','PUT',{photo:pending,version:item.photoVersion});
            changes?.postMessage('updated');
            if (!card.isConnected || !data) return;
            const saved=data.inventory.find(room=>room.code===item.code);
            item.photoUrl=saved.photoUrl=result.room.photoUrl;
            item.photoVersion=saved.photoVersion=result.room.photoVersion;
            $('room-photos').dataset.versions=JSON.stringify(data.inventory.map(r=>[r.code,r.photoVersion]));
            const thumb=document.querySelector('[data-stock-image="'+item.code+'"]');
            if (thumb) thumb.src=item.photoUrl || original;
            display(undefined,'Photo saved on the website.');
        } catch(err) { problem(err); }
        finally { locked(false); }
    };
    display();
    return card;
}

// 6. Public contact information and stock. Existing stays keep their quoted price.
function settings() {
    const form=$('config');
    // Preserve unsaved previews when another section is saved.
    const photoList=$('room-photos');
    const versions=JSON.stringify(data.inventory.map(r=>[r.code,r.photoVersion]));
    if (!photoList.children.length || photoList.dataset.versions!==versions) {
        photoList.replaceChildren(...data.inventory.map(photoEditor));
        photoList.dataset.versions=versions;
    }
    for (const key of ['address','email','phone']) form.elements[key].value=data.hotel[key];
    $('stock').replaceChildren();
    for (const item of data.inventory) {
        const row=el('div',undefined,'inventory');
        const room=el('div');
        const img=new Image();
        img.alt='';
        img.src=item.photoUrl || '/images/'+item.code+'.jpg';
        img.dataset.stockImage=item.code;
        room.append(img,el('strong',item.name));
        row.append(room);
        for (const key of ['stock','rate']) {
            const label=el('label',key==='stock'?'Room count':'Nightly rate (GH₵)');
            const input=el('input');
            input.name=item.code+'-'+key;
            input.required=true;
            input.type='number';
            input.min=key==='stock'?0:1;
            input.max=key==='stock'?1000:100000;
            input.value=item[key];
            label.append(input);
            row.append(label);
        }
        const description=el('label','Homepage description','description');
        const input=el('textarea');
        input.name=item.code+'-description';
        input.rows=2;
        input.maxLength=180;
        input.value=item.description;
        input.placeholder='Leave blank to use the original room description';
        description.append(input);
        row.append(description);
        $('stock').append(row);
    }
}
$('config').onsubmit=async event=>{
    event.preventDefault();
    const form=event.target;
    const button=form.querySelector('button');
    const error=form.querySelector('.error');
    const payload={inventory:{}};
    for (const key of ['address','email','phone']) payload[key]=form.elements[key].value;
    for (const room of data.inventory) {
        payload.inventory[room.code]={
            stock:form.elements[room.code+'-stock'].valueAsNumber,
            rate:form.elements[room.code+'-rate'].valueAsNumber,
            description:form.elements[room.code+'-description'].value
        };
    }
    button.disabled=true;
    error.textContent='';
    try {
        await api('hotel','PUT',payload);
        changes?.postMessage('updated');
        await load();
        notify('Hotel settings saved.');
    } catch(err){ error.textContent=err.message; }
    finally{ button.disabled=false; }
};
init();