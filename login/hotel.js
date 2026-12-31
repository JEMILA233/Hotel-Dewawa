// Hotel Dewawa • room inventory, bookings, enquiries and staff access.
// This file runs only in Node. It uses the same private SQLite database as guest accounts.
const { randomBytes, timingSafeEqual } = require('node:crypto');

module.exports = function hotel({ db, check, field, json, userId, digest, validPassword, hashPassword }) {
    db.exec(`
        CREATE TABLE IF NOT EXISTS hotel (
            id INTEGER PRIMARY KEY CHECK(id=1), phone TEXT NOT NULL DEFAULT '',
            email TEXT NOT NULL DEFAULT '', address TEXT NOT NULL DEFAULT ''
        );
        INSERT OR IGNORE INTO hotel(id,phone,address,email) VALUES(1,'055 805 9440','Fiapre, Sunyani, Ghana','hoteldewawa@gmail.com');
        CREATE TABLE IF NOT EXISTS inventory (
            code TEXT PRIMARY KEY, name TEXT NOT NULL, capacity INTEGER NOT NULL,
            rate INTEGER NOT NULL, stock INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS room_photos (
            room TEXT PRIMARY KEY REFERENCES inventory(code) ON DELETE CASCADE,
            version TEXT NOT NULL, jpeg BLOB NOT NULL
        );
        INSERT OR IGNORE INTO inventory(code,name,capacity,rate,stock) VALUES
            ('standard','Standard Room',2,600,8),
            ('deluxe','Deluxe Room',2,900,5),
            ('executive','Executive Suite',4,1400,2);
        CREATE TABLE IF NOT EXISTS reservations (
            id INTEGER PRIMARY KEY, ref TEXT NOT NULL UNIQUE, submission TEXT NOT NULL UNIQUE,
            guest_id INTEGER REFERENCES guests(id) ON DELETE SET NULL,
            name TEXT NOT NULL, email TEXT NOT NULL, phone TEXT NOT NULL,
            room TEXT NOT NULL REFERENCES inventory(code), arrival TEXT NOT NULL, departure TEXT NOT NULL,
            guests INTEGER NOT NULL, rooms INTEGER NOT NULL, total INTEGER NOT NULL,
            notes TEXT NOT NULL, status TEXT NOT NULL, created INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS by_stay ON reservations(room, status, departure, arrival);
        CREATE TABLE IF NOT EXISTS room_assignments (
            booking INTEGER NOT NULL REFERENCES reservations(id) ON DELETE CASCADE,
            number TEXT NOT NULL, PRIMARY KEY (booking,number)
        );
        CREATE INDEX IF NOT EXISTS assigned_number ON room_assignments(number);
        CREATE INDEX IF NOT EXISTS stays_by_guest ON reservations(guest_id, created);
        CREATE TABLE IF NOT EXISTS enquiries (
            id INTEGER PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL,
            subject TEXT NOT NULL, message TEXT NOT NULL, status TEXT NOT NULL, created INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS staff (
            id INTEGER PRIMARY KEY CHECK(id=1), email TEXT NOT NULL,
            salt TEXT NOT NULL, password_hash BLOB NOT NULL
        );
        CREATE TABLE IF NOT EXISTS staff_sessions (digest TEXT PRIMARY KEY, expires INTEGER NOT NULL);
    `);

    // Upgrade existing hotels in place. Keep the owner's saved rates and room counts.
    if (!db.prepare('PRAGMA table_info(inventory)').all().some(column => column.name === 'description')) {
        db.exec("ALTER TABLE inventory ADD COLUMN description TEXT NOT NULL DEFAULT ''");
    }
    // Never link an old enquiry to a new profile just because their email matches.
    const columns = db.prepare('PRAGMA table_info(enquiries)').all().map(c=>c.name);
    if (!columns.includes('guest_id')) db.exec('ALTER TABLE enquiries ADD COLUMN guest_id INTEGER REFERENCES guests(id) ON DELETE SET NULL');
    if (!columns.includes('visitor_hash')) db.exec('ALTER TABLE enquiries ADD COLUMN visitor_hash TEXT');
    if (!columns.includes('seen')) db.exec('ALTER TABLE enquiries ADD COLUMN seen INTEGER NOT NULL DEFAULT 0');
    if (!columns.includes('booking_id')) db.exec('ALTER TABLE enquiries ADD COLUMN booking_id INTEGER REFERENCES reservations(id)');
    db.exec(`
        CREATE TABLE IF NOT EXISTS visitor_inboxes (
            digest TEXT PRIMARY KEY, expires INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS inbox_visitor ON enquiries(visitor_hash);
        CREATE UNIQUE INDEX IF NOT EXISTS inbox_booking ON enquiries(booking_id);
        CREATE INDEX IF NOT EXISTS inbox_owner ON enquiries(guest_id);
        CREATE TABLE IF NOT EXISTS replies (
            id INTEGER PRIMARY KEY, enquiry INTEGER NOT NULL REFERENCES enquiries(id) ON DELETE CASCADE,
            sender TEXT NOT NULL CHECK(sender IN ('guest','hotel')), message TEXT NOT NULL, created INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS thread_order ON replies(enquiry,id);
    `);

    // First setup requires access to the server terminal. There is no default password.
    const staff = () => db.prepare('SELECT * FROM staff WHERE id=1').get();
    const setup = randomBytes(12).toString('hex');
    // An opaque marker tells an open page when to refresh. It contains no guest information.
    let revision = randomBytes(12).toString('hex');
    // New reservations are paid at reception. Keep previous stays and request codes.
    const bookingFields=db.prepare('PRAGMA table_info(reservations)').all().map(f=>f.name);
    transaction(()=>{
        for (const [name,type] of Object.entries({
            visitor_hash:'TEXT',request_code:'TEXT',pay_ref:'TEXT',pay_mode:'TEXT',pay_state:"TEXT DEFAULT 'Legacy'",
            hold_until:'INTEGER DEFAULT 0',pay_channel:'TEXT',paid_at:'INTEGER'
        })) {
            if (!bookingFields.includes(name)) db.exec('ALTER TABLE reservations ADD COLUMN '+name+' '+type);
        }
        db.exec(`
            CREATE UNIQUE INDEX IF NOT EXISTS request_reference ON reservations(request_code);
            UPDATE reservations SET request_code=ref, status='Pending', pay_state='Pay at hotel'
            WHERE pay_ref IS NULL AND paid_at IS NULL AND
              ((status='Pending' AND pay_state='Legacy') OR (status='Awaiting payment' AND pay_state='Unpaid'));
        `);
    });
    // An existing checkout installation can still reconcile earlier transactions.
    const previousCheckout=process.env.PAYSTACK_SECRET_KEY &&
        require('node:fs').existsSync(require('node:path').join(__dirname,'payments.js'));
    const pay = previousCheckout ? require('./payments.js')({
        db,check,json,transaction,peak,today:()=>today(),
        changed:()=>{revision=randomBytes(12).toString('hex');}
    }) : {mode:'off'};

    const settings = () => db.prepare('SELECT address,phone,email FROM hotel WHERE id=1').get();
    // Only small versioned URLs travel with availability and settings responses.
    const inventory = () => db.prepare(`SELECT i.*, COALESCE(p.version,'') AS photoVersion
        FROM inventory i LEFT JOIN room_photos p ON p.room=i.code ORDER BY i.rowid`).all()
        .map(row=>({...row,photoUrl:row.photoVersion?'/api/room-photos/'+row.code+'?v='+row.photoVersion:''}));

    // Browser uploads are re-encoded as JPEG. Reject oversized or malformed frames.
    function roomJpeg(value) {
        const prefix='data:image/jpeg;base64,';
        const invalid='Choose a valid JPG, PNG or WebP room photo.';
        check(typeof value==='string' && value.startsWith(prefix),invalid);
        const data=value.slice(prefix.length);
        const bytes=Buffer.from(data,'base64');
        check(bytes.length>=100 && bytes.length<=750000 && data===bytes.toString('base64') &&
            bytes.readUInt16BE(0)===0xffd8 && bytes.readUInt16BE(bytes.length-2)===0xffd9,invalid);
        let frame=false;
        for (let pos=2;pos+4<bytes.length;) {
            check(bytes[pos]===0xff,invalid);
            const type=bytes[pos+1], size=bytes.readUInt16BE(pos+2);
            check(size>=2 && pos+2+size<bytes.length,invalid);
            if (type===0xc0 || type===0xc1 || type===0xc2) {
                check(size>=11 && !frame,invalid);
                const h=bytes.readUInt16BE(pos+5), w=bytes.readUInt16BE(pos+7);
                check(w>0 && h>0 && w<=1800 && h<=1800,invalid);
                frame=true;
            }
            if (type===0xda && frame) return bytes;
            pos+=size+2;
        }
        check(false,invalid);
    }
    function savePhoto(code,form) {
        const jpeg=form.photo===null ? null : roomJpeg(form.photo);
        return transaction(()=>{
            const room=inventory().find(item=>item.code===code);
            check(room,'Room not found.',404);
            check(room.photoVersion===form.version,'This picture changed in another tab. Refresh and try again.',409);
            if (jpeg) {
                db.prepare(`INSERT INTO room_photos (room,version,jpeg) VALUES (?,?,?)
                    ON CONFLICT(room) DO UPDATE SET version=excluded.version,jpeg=excluded.jpeg`)
                    .run(code,randomBytes(12).toString('hex'),jpeg);
            } else {
                db.prepare('DELETE FROM room_photos WHERE room=?').run(code);
            }
            return inventory().find(item=>item.code===code);
        });
    }
    const today = () => new Date().toISOString().slice(0,10); // Accra uses UTC all year.
    const date=day=>new Date(day).toLocaleDateString('en-GB',{day:'numeric',month:'long',year:'numeric',timeZone:'Africa/Accra'});
    function integer(n, min, max, label) {
        check(Number.isSafeInteger(n) && n >= min && n <= max, label + ' must be between ' + min + ' and ' + max + '.');
        return n;
    }
    function email(value, required = true) {
        const v = field(value, 'email', 254, required).toLowerCase();
        check(!v || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v), 'Enter a valid email address.');
        return v;
    }
    function phone(value, required = true) {
        const v = field(value, 'phone number', 30, required);
        check(!v || (/^\+?[\d(). -]+$/.test(v) && v.replace(/\D/g,'').length >= 6), 'Enter a valid phone number.');
        return v;
    }
    function transaction(action) {
        db.exec('BEGIN IMMEDIATE');
        try {
            const result = action();
            db.exec('COMMIT');
            return result;
        } catch (err) {
            db.exec('ROLLBACK');
            throw err;
        }
    }

    // Keep staff sign-in attempts separate from guest submissions.
    const counters = new Map();
    function limit(req, group, max) {
        const key = group + req.socket.remoteAddress;
        const now = Date.now();
        for (const [k, v] of counters) if (v.end <= now) counters.delete(k);
        const record = counters.get(key) || { n: 0, end: now + 600000 };
        counters.set(key, record);
        check(++record.n <= max, 'Please wait ten minutes and try again.', 429);
    }
    function session(req) {
        const match = /(?:^|;\s*)dewawa_staff=([a-f0-9]{64})(?:;|$)/.exec(req.headers.cookie || '');
        return match ? digest(match[1]) : '';
    }
    function setSession(req, res, token) {
        const secure = req.socket.encrypted || req.headers['x-forwarded-proto'] === 'https';
        res.setHeader('Set-Cookie', 'dewawa_staff=' + token + '; HttpOnly; Path=/; SameSite=Strict' +
            (secure ? '; Secure' : '') + (token ? '' : '; Max-Age=0'));
    }
    async function staffLogin(req, res, form) {
        limit(req, 'staff', 12);
        const address = email(form.email);
        validPassword(form.password);
        const account = staff();
        if (!account) {
            check(form.code === setup, 'Check the private setup code in the running Node terminal.', 403);
            const salt = randomBytes(16).toString('hex');
            const hash = await hashPassword(form.password, salt);
            const saved = db.prepare('INSERT OR IGNORE INTO staff VALUES(1,?,?,?)').run(address,salt,hash);
            check(saved.changes, 'Admin setup is complete. Sign in again.', 409);
        } else {
            const hash = await hashPassword(form.password, account.salt);
            check(timingSafeEqual(hash, account.password_hash) && address === account.email,
                'The admin email or password is incorrect.', 401);
        }
        const token = randomBytes(32).toString('hex');
        db.prepare('DELETE FROM staff_sessions WHERE expires<=? OR digest=?').run(Date.now(),session(req));
        db.prepare('INSERT INTO staff_sessions VALUES(?,?)').run(digest(token),Date.now()+8*3600000);
        setSession(req,res,token);
        return json(res,{ok:true});
    }

    // Validate actual calendar dates, including leap years, before pricing a stay.
    function stay(data) {
        const { arrival, departure, rooms, guests } = data;
        for (const date of [arrival, departure]) {
            check(typeof date === 'string' && /^\d{4}-\d\d-\d\d$/.test(date) &&
                Number.isFinite(Date.parse(date)) && new Date(date).toISOString().slice(0,10) === date,
                'Select valid check-in and check-out dates.');
        }
        check(arrival >= today() && departure > arrival, 'Check your travel dates. Check-out must follow check-in.');
        integer(rooms,1,5,'Rooms');
        integer(guests,1,8,'Guests');
        check(guests >= rooms, 'Select at least one guest per room.');
        return { arrival, departure, rooms, guests, nights:(Date.parse(departure)-Date.parse(arrival))/86400000 };
    }

    // The busiest night limits availability. Check-out releases the room that morning.
    function peak(room, start, end, exclude=0) {
        const rows = db.prepare(`SELECT arrival,departure,rooms FROM reservations
            WHERE room=? AND id<>? AND arrival<? AND departure>? AND
            (pay_mode IS NULL OR pay_mode=? OR ?='off') AND
            (status IN ('Confirmed','Checked in') OR (status='Pending' AND pay_state='Paid')
             OR (status='Awaiting payment' AND hold_until>?))`)
            .all(room,exclude,end,start,pay.mode,pay.mode,Date.now());
        const changes = new Map();
        function add(day,n) { changes.set(day, (changes.get(day)||0)+n); }
        for (const row of rows) {
            add(row.arrival < start ? start : row.arrival, row.rooms);
            add(row.departure, -row.rooms);
        }
        let count=0, max=0;
        for (const date of [...changes.keys()].sort()) {
            count+=changes.get(date);
            max=Math.max(count,max);
        }
        return max;
    }
    function quote(s) {
        const options = inventory().map(r => {
            const available = r.stock - peak(r.code,s.arrival,s.departure);
            return { ...r, available, total:s.nights*s.rooms*r.rate,
                fits:s.guests <= r.capacity*s.rooms && s.rooms <= available };
        });
        return { ...s, options };
    }

    // Never accept a price, booking status or account ID from the client's form.
    // The guest's private receipt includes the room only after reception assigns it.
    const receipt = `CASE WHEN request_code=ref THEN NULL ELSE ref END AS ref,
        request_code AS requestCode,room,arrival,departure,guests,rooms,total,status,
        guest_id IS NULL AS visitor,
        CASE WHEN status<>'Cancelled' THEN (SELECT group_concat(number, ', ' ORDER BY rowid)
            FROM room_assignments WHERE booking=reservations.id) END AS roomNumbers,
        (SELECT id FROM enquiries WHERE booking_id=reservations.id) AS messageId,
        pay_state AS payment,pay_mode AS payMode,pay_channel AS channel,hold_until AS holdUntil`;
    // A guest may cancel a whole stay through the arrival date, before checking in.
    function eligibleForCancellation(stay) {
        return ['Pending','Confirmed'].includes(stay.status) && stay.arrival>=today();
    }
    function receiptFor(id,guest) {
        const { owner, ...stay }=db.prepare('SELECT guest_id AS owner,'+receipt+' FROM reservations WHERE id=?').get(id);
        return { ...stay, canCancel:!!guest && guest===owner && eligibleForCancellation(stay) };
    }
    function findBooking(req,form) {
        const code=field(form.ref,'request or booking code',45,true).toUpperCase();
        const item=db.prepare('SELECT id,email,guest_id FROM reservations WHERE ref=? OR request_code=?').get(code,code);
        const owner=userId(req);
        const match=item && ((owner && item.guest_id===owner) ||
            (typeof form.email==='string' && item.email===form.email.trim().toLowerCase()));
        if (!match) limit(req,'lookup',25);
        check(match,'Check the code and the email used when booking.',404);
        return item.id;
    }
    // Visitors may compare prices. Only a valid guest session can create a stay.
    function reserve(req, form) {
        const guest=userId(req);
        check(guest, 'Register or sign in to request a booking.', 401);
        const s = stay(form);
        const name = field(form.name,'full name',70,true);
        const contact = email(form.email);
        const number = phone(form.phone);
        const notes = field(form.notes || '','special requests',600);
        const key = field(form.submission,'submission',64,true);
        check(/^[a-zA-Z0-9-]{32,64}$/.test(key), 'Recheck availability before booking.');
        return transaction(() => {
            const existing = db.prepare('SELECT '+receipt+',email,guest_id FROM reservations WHERE submission=?').get(key);
            if (existing) {
                check(existing.guest_id === guest && existing.email === contact,'Check availability again.',409);
                delete existing.email;
                delete existing.guest_id;
                return { ...existing, canCancel:eligibleForCancellation(existing) };
            }
            const current = quote(s);
            const room = current.options.find(r => r.code === form.room);
            check(room?.fits,'This room is no longer available for your group. Check availability again.',409);
            check(room.total === form.total,
                'The rate changed. Please check availability again.',409);
            const ref = 'RQ-' + randomBytes(10).toString('hex').toUpperCase();
            const insert=db.prepare(`INSERT INTO reservations
                (ref,submission,guest_id,name,email,phone,room,arrival,departure,guests,rooms,total,notes,status,created)
                VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(ref,key,guest,name,contact,number,
                room.code,s.arrival,s.departure,s.guests,s.rooms,room.total,notes,
                'Pending',Date.now());
            db.prepare("UPDATE reservations SET request_code=ref,pay_state='Pay at hotel' WHERE id=?")
                .run(insert.lastInsertRowid);
            revision=randomBytes(12).toString('hex');
            return receiptFor(insert.lastInsertRowid,guest);
        });
    }

    // Assign every requested room and send the guest's message in the approval transaction.
    function assignRooms(item,numbers,ref) {
        check(Array.isArray(numbers) && numbers.length===item.rooms,'Enter one room number for each room requested.');
        const rooms=numbers.map(number=>{
            const room=field(number,'room number',12,true).toUpperCase();
            check(/^[A-Z0-9]+(?:-[A-Z0-9]+)*$/.test(room),'Use letters and numbers, such as A20 or B19A.');
            return room;
        });
        check(new Set(rooms).size===rooms.length,'Each room needs a different number.');
        const occupied=db.prepare(`SELECT 1 FROM room_assignments a JOIN reservations r ON a.booking=r.id
            WHERE a.number=? AND r.status IN ('Confirmed','Checked in') AND r.arrival<? AND r.departure>?`);
        for (const room of rooms) {
            check(!occupied.get(room,item.departure,item.arrival),'Room '+room+' is already assigned for these dates. Choose another room.',409);
            db.prepare('INSERT INTO room_assignments(booking,number) VALUES(?,?)').run(item.id,room);
        }
        const roomName=inventory().find(r=>r.code===item.room).name;
        const assignment=rooms.length===1?'Your room number is '+rooms[0]+'.':'Your room numbers are '+rooms.join(', ')+'.';
        const text=['Your booking at Hotel Dewawa is confirmed.',assignment,'',
            rooms.length===1?roomName:rooms.length+' × '+roomName,
            'Check-in · '+date(item.arrival),'Check-out · '+date(item.departure),
            'Booking reference · '+ref,'','Please show this reference at reception when you arrive.'].join('\n');
        bookingMessage(item,'Booking confirmed',text);
    }

    // Keep every update about a booking in one private conversation. A cancelled
    // pending request has no approval conversation yet, so create one here.
    function bookingMessage(item,subject,text,notifyStaff=false) {
        const now=Date.now();
        const thread=db.prepare(`INSERT INTO enquiries(name,email,subject,message,status,created,guest_id,booking_id,visitor_hash)
            VALUES(?,?,?,?,?,?,?,?,?)
            ON CONFLICT(booking_id) DO UPDATE SET subject=excluded.subject,
                status=CASE WHEN excluded.status='Unread' THEN 'Unread' ELSE enquiries.status END
            RETURNING id`).get(item.name,item.email,subject,text,notifyStaff?'Unread':'Read',
                now,item.guest_id,item.id,item.visitor_hash);
        db.prepare("INSERT INTO replies(enquiry,sender,message,created) VALUES(?,'hotel',?,?)")
            .run(thread.id,text,now);
    }

    // Both the stock calculation and the room-number conflict check ignore
    // cancelled stays. Keep the historical reservation and its original codes.
    function cancelStay(item,byGuest) {
        db.prepare(`UPDATE reservations SET status='Cancelled', hold_until=0,
            pay_state=CASE WHEN pay_state='Paid' THEN 'Refund required' ELSE pay_state END WHERE id=?`).run(item.id);
        const room=inventory().find(r=>r.code===item.room);
        const text=[
            byGuest ? 'Your booking has been cancelled at your request.' : 'Reception has cancelled your booking.',
            '', item.rooms+' × '+(room?.name || item.room),
            'Check-in · '+date(item.arrival), 'Check-out · '+date(item.departure),
            (item.ref===item.request_code?'Request code · ':'Booking reference · ')+item.ref
        ];
        if (item.pay_state==='Paid') text.push('','Please contact reception about your refund.');
        bookingMessage(item,'Booking cancelled',text.join('\n'),byGuest);
    }

    function cancelOwnStay(req,form) {
        return transaction(()=>{
            // Lookup by reference and email is read-only. Always require the booking owner.
            const guest=userId(req);
            check(guest,'Please sign in again to cancel a booking.',401);
            check(form.confirm===true,'Confirm the cancellation first.');
            const ref=field(form.ref,'request or booking code',45,true).toUpperCase();
            const item=db.prepare(`SELECT * FROM reservations
                WHERE guest_id=? AND (request_code=? OR ref=?)`).get(guest,ref,ref);
            check(item,'This booking is unavailable in your account.',404);
            // A retry after a network interruption must not send a second notification.
            if (item.status!=='Cancelled') {
                check(item.status===form.expectedStatus && eligibleForCancellation(item),
                    'The booking has changed or can no longer be cancelled online. Review it in My bookings.',409);
                cancelStay(item,true);
            }
            return receiptFor(item.id,guest);
        });
    }

    function setStatus(id,status,numbers) {
        const transitions = {
            Pending:['Confirmed','Declined'], Confirmed:['Checked in','Cancelled'],
            'Checked in':['Checked out']
        };
        transaction(() => {
            const item = db.prepare('SELECT * FROM reservations WHERE id=?').get(id);
            check(item && transitions[item.status]?.includes(status),'Refresh the booking list and try again.',409);
            check(!item.pay_mode || item.pay_mode===pay.mode,'Switch to the original payment mode to manage this booking.',409);
            if (status === 'Confirmed') {
                check((item.pay_state==='Pay at hotel' && !item.pay_ref) ||
                    (item.pay_state==='Paid' && item.paid_at),'Verify the previous payment before approval.',409);
                check(item.arrival >= today(),'This arrival date has already passed.',409);
                const r = db.prepare('SELECT stock FROM inventory WHERE code=?').get(item.room);
                check(peak(item.room,item.arrival,item.departure,id)+item.rooms <= r.stock,
                    'There are no longer enough rooms for these dates.',409);
                const ref='DW-'+randomBytes(8).toString('hex').toUpperCase();
                assignRooms(item,numbers,ref);
                db.prepare('UPDATE reservations SET ref=? WHERE id=?').run(ref,id);
            }
            if (status==='Cancelled') return cancelStay(item,false);
            if (status==='Declined' && item.pay_state==='Paid') {
                db.prepare("UPDATE reservations SET pay_state='Refund required' WHERE id=?").run(id);
            }
            if (status === 'Checked in') check(item.arrival<=today() && item.departure>today(),
                'Guests can only be checked in during their reserved dates.',409);
            db.prepare('UPDATE reservations SET status=? WHERE id=?').run(status,id);
        });
    }
    function configure(form) {
        transaction(() => {
            const address = field(form.address,'hotel address',200);
            db.prepare('UPDATE hotel SET address=?,phone=?,email=? WHERE id=1')
                .run(address,phone(form.phone,false),email(form.email,false));
            for (const room of inventory()) {
                const next = form.inventory?.[room.code];
                const rate = integer(next?.rate,1,100000,'Nightly rate');
                const stock = integer(next?.stock,0,1000,'Room count');
                const used = peak(room.code,today(),'9999-12-31');
                check(stock>=used,room.name+' needs at least '+used+' rooms for existing stays.',409);
                const description = field(next.description ?? room.description,'room description',180);
                db.prepare('UPDATE inventory SET rate=?,stock=?,description=? WHERE code=?')
                    .run(rate,stock,description,room.code);
            }
        });
    }
    // Signed-out visitors have a private inbox in the browser that sent the message.
    // The browser handles the HttpOnly cookie. Only its digest goes into the database.
    const browserLife=30*24*60*60;
    function visitorToken(req) {
        return /(?:^|;\s*)dewawa_inbox=([a-f0-9]{64})(?:;|$)/.exec(req.headers.cookie || '')?.[1];
    }
    function visitorCookie(req,res,value,seconds) {
        const secure=req.socket.encrypted || req.headers['x-forwarded-proto']==='https';
        res.appendHeader('Set-Cookie','dewawa_inbox='+value+'; Path=/; HttpOnly; SameSite=Lax; Max-Age='+seconds+
            (secure?'; Secure':''));
    }
    function visitorInbox(req,res) {
        const token=visitorToken(req);
        const now=Date.now();
        const existing=token && db.prepare('SELECT digest FROM visitor_inboxes WHERE digest=? AND expires>?')
            .get(digest(token),now);
        if (!res) return existing?.digest || null;
        const value=existing ? token : randomBytes(32).toString('hex');
        const hash=digest(value);
        db.prepare('DELETE FROM visitor_inboxes WHERE expires<=?').run(now);
        db.prepare(`INSERT INTO visitor_inboxes(digest,expires) VALUES(?,?)
            ON CONFLICT(digest) DO UPDATE SET expires=excluded.expires`).run(hash,now+browserLife*1000);
        visitorCookie(req,res,value,browserLife);
        return hash;
    }
    // Claim only messages sent in this browser with the same address as the account.
    // Signing in to another account never makes somebody else's messages visible.
    handle.endVisit=(req,res,guest)=>{
        if (!visitorToken(req)) return;
        const hash=visitorInbox(req);
        if (hash) transaction(()=>{
            if (guest) {
                const address=db.prepare('SELECT email FROM guests WHERE id=?').get(guest).email;
                db.prepare(`UPDATE enquiries SET guest_id=?,visitor_hash=NULL
                    WHERE visitor_hash=? AND email=? AND guest_id IS NULL`).run(guest,hash,address);
                db.prepare(`UPDATE reservations SET guest_id=?,visitor_hash=NULL
                    WHERE visitor_hash=? AND email=? AND guest_id IS NULL`).run(guest,hash,address);
            }
            db.prepare('DELETE FROM visitor_inboxes WHERE digest=?').run(hash);
        });
        visitorCookie(req,res,'',0);
    };
    function inboxOwner(req) {
        const guest=userId(req) || null;
        return {guest,visitor:guest?null:visitorInbox(req)};
    }
    const unread=db.prepare("SELECT COUNT(*) AS n FROM replies WHERE enquiry=? AND sender='hotel' AND id>?");
    function conversations(owner) {
        if (owner && !owner.guest && !owner.visitor) return [];
        const fields=owner ? 'id,subject,created,seen,booking_id IS NOT NULL AS booking' :
            'id,name,email,subject,message,status,created,booking_id IS NOT NULL AS booking';
        const sql='SELECT '+fields+`, COALESCE((SELECT MAX(created) FROM replies WHERE enquiry=enquiries.id),created) AS updated
            FROM enquiries`+(owner?' WHERE guest_id=? OR (guest_id IS NULL AND visitor_hash=?)':'')+
            ' ORDER BY updated DESC,id DESC';
        const rows=db.prepare(sql).all(...(owner?[owner.guest,owner.visitor]:[]));
        if (owner) for (const row of rows) row.unread=unread.get(row.id,row.seen).n;
        return rows;
    }
    function findConversation(req,form) {
        const id=integer(form.id,1,Number.MAX_SAFE_INTEGER,'Conversation');
        const owner=inboxOwner(req);
        let row=db.prepare(`SELECT * FROM enquiries WHERE id=?
            AND (guest_id=? OR (guest_id IS NULL AND visitor_hash=?))`).get(id,owner.guest,owner.visitor);
        // A guest who already opened a receipt through Find a booking can read that stay only.
        if (!row && form.booking && typeof form.booking.ref==='string') {
            const booking=findBooking(req,form.booking);
            row=db.prepare('SELECT * FROM enquiries WHERE id=? AND booking_id=? AND guest_id IS NULL').get(id,booking);
        }
        if (!row) limit(req,'inbox-miss',20);
        check(row,'Open this message in the original browser or sign in to the guest account that sent it.',404);
        return row;
    }
    function thread(row) {
        const posts=db.prepare('SELECT id,sender,message,created FROM replies WHERE enquiry=? ORDER BY id').all(row.id);
        if (!row.booking_id) posts.unshift({id:0,sender:'guest',message:row.message,created:row.created});
        return {id:row.id,subject:row.subject,visitor:!row.guest_id,posts};
    }
    // Earlier messages may predate browser inboxes. Only staff may verify their owner.
    function deliveryFor(row) {
        if (row.guest_id) return {kind:'account'};
        if (row.visitor_hash && db.prepare('SELECT 1 FROM visitor_inboxes WHERE digest=? AND expires>?')
            .get(row.visitor_hash,Date.now())) return {kind:'browser'};
        const guest=db.prepare('SELECT id,name,email,joined FROM guests WHERE email=?').get(row.email.trim().toLowerCase());
        const candidate=guest ? {
            name:guest.name,
            key:digest(JSON.stringify([row.id,guest.id,guest.joined,guest.name,guest.email]))
        } : null;
        return {kind:'unlinked',candidate};
    }
    function staffThread(id) {
        const saved=db.prepare('SELECT * FROM enquiries WHERE id=?').get(id);
        const result=thread(saved);
        const last=result.posts.at(-1);
        return {...result,delivery:deliveryFor(saved),
            seen:last.sender==='hotel' && saved.seen>=last.id};
    }
    function linkAccount(row,form) {
        const delivery=deliveryFor(row);
        check(delivery.kind==='unlinked' && delivery.candidate && form.verified===true &&
            delivery.candidate.key===form.recipientKey,'Confirm the original sender and the matching account first.',409);
        const guest=db.prepare('SELECT id FROM guests WHERE email=?').get(row.email.trim().toLowerCase());
        db.prepare('UPDATE enquiries SET guest_id=?,visitor_hash=NULL WHERE id=?').run(guest.id,row.id);
    }
    function addReply(row,sender,form) {
        const message=field(form.message,'reply',1500,true);
        transaction(()=>{
            if (sender==='hotel') {
                const fresh=db.prepare('SELECT * FROM enquiries WHERE id=?').get(row.id);
                const delivery=deliveryFor(fresh);
                check(!form.expected || form.expected===delivery.kind,'The recipient changed. Reopen this conversation.',409);
                if (delivery.kind==='unlinked' && form.recipientKey) linkAccount(fresh,form);
                else if (delivery.kind==='unlinked') check(form.saveOnly===true,'Verify the guest account before sending.',409);
            }
            db.prepare('INSERT INTO replies(enquiry,sender,message,created) VALUES(?,?,?,?)')
                .run(row.id,sender,message,Date.now());
            db.prepare('UPDATE enquiries SET status=? WHERE id=?').run(sender==='hotel'?'Read':'Unread',row.id);
        });
    }

    // The server sends the public site only hotel information, never guest records.
    async function handle(req, res, route, form) {
        const method = req.method;
        const image=/^\/api\/room-photos\/([a-z]+)$/.exec(route);
        if (image && method==='GET') {
            const saved=db.prepare('SELECT jpeg FROM room_photos WHERE room=?').get(image[1]);
            if (!saved) {
                check(inventory().some(item=>item.code===image[1]),'Room not found.',404);
                res.writeHead(302,{Location:'/images/'+image[1]+'.jpg'});
                return res.end();
            }
            res.writeHead(200,{'Content-Type':'image/jpeg','Content-Length':saved.jpeg.length});
            return res.end(saved.jpeg);
        }
        if (route === '/api/hotel' && method === 'GET') {
            // When a hold expires without an admin action, refresh the open room picker too.
            const first=db.prepare("SELECT MIN(hold_until) AS expiry FROM reservations WHERE status='Awaiting payment' AND hold_until>?").get(Date.now());
            return json(res,{...settings(),inventory:inventory(),revision:revision+'-'+(first.expiry||0),payMode:pay.mode});
        }
        if (route === '/api/availability' && method === 'POST') return json(res,{...quote(stay(form)),payMode:pay.mode});
        if (route === '/api/contact' && method === 'POST') {
            limit(req,'message',20);
            const guest=userId(req) || null;
            const name=field(form.name,'full name',70,true);
            const address=email(form.email);
            const subject=field(form.subject,'subject',90,true);
            const message=field(form.message,'message',1500,true);
            const visitor=guest ? null : visitorInbox(req,res);
            const result=db.prepare(`INSERT INTO enquiries(name,email,subject,message,status,created,guest_id,visitor_hash)
                VALUES(?,?,?,?,'Unread',?,?,?)`).run(name,address,subject,message,Date.now(),guest,visitor);
            return json(res,{ok:true,id:result.lastInsertRowid,signedIn:!!guest},201);
        }
        if (route==='/api/contact/inbox' && method==='GET') {
            const owner=inboxOwner(req);
            return json(res,{signedIn:!!owner.guest,remembered:!!owner.visitor,items:conversations(owner)});
        }
        if (route==='/api/contact/forget' && method==='POST') {
            check(!userId(req),'Sign out to end this account session.',409);
            handle.endVisit(req,res);
            return json(res,{ok:true});
        }
        if (method==='POST' && ['/api/contact/read','/api/contact/reply'].includes(route)) {
            const row=findConversation(req,form);
            if (route.endsWith('/reply')) {
                limit(req,'message',20);
                addReply(row,'guest',form);
            }
            const current=thread(row);
            if (form.markRead===true) db.prepare('UPDATE enquiries SET seen=MAX(seen,?) WHERE id=?')
                .run(current.posts.at(-1).id,row.id);
            return json(res,current);
        }
        if (route === '/api/bookings' && method === 'POST') {
            limit(req,'reserve',30);
            return json(res,reserve(req,form),201);
        }
        if (route === '/api/bookings/cancel' && method === 'POST') {
            limit(req,'cancel-booking',30);
            const result=cancelOwnStay(req,form);
            revision=randomBytes(12).toString('hex');
            return json(res,result);
        }
        if (route === '/api/bookings' && method === 'GET') {
            const id = userId(req);
            const profile = id ? db.prepare('SELECT name,email,phone FROM guests WHERE id=?').get(id) : null;
            const list = id ? db.prepare('SELECT '+receipt+' FROM reservations WHERE guest_id=? ORDER BY id DESC').all(id) : [];
            return json(res,{profile,list:list.map(stay=>({...stay,canCancel:eligibleForCancellation(stay)}))});
        }
        if (method==='POST' && ['/api/bookings/find','/api/bookings/pay','/api/bookings/verify'].includes(route)) {
            const id=findBooking(req,form);
            if (route.endsWith('/pay')) {
                check(false,'Online payments are paused. Please contact reception.',409);
            }
            if (route.endsWith('/verify')) {
                limit(req,'verify-payment',65);
                check(pay.verify,'Please ask reception to check this earlier transaction.',409);
                await pay.verify(id);
            }
            return json(res,receiptFor(id,userId(req)));
        }
        if (route === '/api/admin/login' && method === 'POST') return staffLogin(req,res,form);
        if (route === '/api/admin/logout' && method === 'POST') {
            db.prepare('DELETE FROM staff_sessions WHERE digest=?').run(session(req));
            setSession(req,res,'');
            return json(res,{ok:true});
        }
        if (route === '/api/admin/session' && method === 'GET') {
            return json(res,{setup:!staff(),signedIn:isAdmin(req)});
        }
        handle.requireAdmin(req);
        // This directory is only requested from the Guest accounts tab.
        // Staff credentials, guest passwords and session tokens are never returned.
        if (route==='/api/admin/accounts' && method==='GET') {
            const accounts=db.prepare(`
                SELECT g.id,g.name,g.email,g.phone,g.joined,
                    (SELECT count(*) FROM reservations r WHERE r.guest_id=g.id) AS bookings
                FROM guests g ORDER BY g.joined DESC, g.id DESC
            `).all();
            return json(res,{accounts});
        }
        const accountRoute=/^\/api\/admin\/accounts\/(\d+)$/.exec(route);
        if (accountRoute && method==='DELETE') {
            const id=integer(Number(accountRoute[1]),1,Number.MAX_SAFE_INTEGER,'Guest ID');
            check(form.confirm===true,'Confirm deletion of this guest account.');
            const joined=integer(form.joined,0,Number.MAX_SAFE_INTEGER,'Registration date');
            const address=field(form.email,'guest email',254,true);
            const sameBrowser=userId(req)===id;
            // Guard against an old dialog targeting a new registration with a reused ID.
            // Foreign keys delete sessions and reviews but retain stays and messages.
            const result=db.prepare('DELETE FROM guests WHERE id=? AND email=? AND joined=?')
                .run(id,address,joined);
            check(result.changes===1,'This account changed or was already deleted. Refresh the guest list.',409);
            return json(res,{ok:true,sameBrowser});
        }
        const photoUpdate=/^\/api\/admin\/rooms\/([a-z]+)\/photo$/.exec(route);
        if (method==='PUT' && photoUpdate) {
            const room=savePhoto(photoUpdate[1],form);
            revision=randomBytes(12).toString('hex');
            return json(res,{room});
        }
        if (route === '/api/admin/desk' && method === 'GET') {
            const bookings = db.prepare('SELECT id,'+receipt+',pay_ref AS payRef,paid_at AS paidAt,name,email,phone,notes,created FROM reservations ORDER BY id DESC').all();
            const messages = conversations(null);
            return json(res,{bookings,messages,email:staff().email,hotel:settings(),inventory:inventory(),today:today(),payMode:pay.mode});
        }
        if (method==='POST' && /^\/api\/admin\/bookings\/\d+\/verify$/.test(route)) {
            check(pay.verify,'Check this earlier transaction with the payment provider.',409);
            await pay.verify(Number(route.split('/')[4]));
            return json(res,{ok:true});
        }
        // Deliver a saved conversation once staff have verified the original sender.
        const link=/^\/api\/admin\/messages\/(\d+)\/link$/.exec(route);
        if (link && method==='POST') {
            const id=Number(link[1]);
            transaction(()=>{
                const row=db.prepare('SELECT * FROM enquiries WHERE id=?').get(id);
                check(row,'Message not found.',404);
                linkAccount(row,form);
            });
            return json(res,staffThread(id));
        }
        const conversation=/^\/api\/admin\/messages\/(\d+)\/thread$/.exec(route);
        if (conversation && ['GET','POST'].includes(method)) {
            const row=db.prepare('SELECT * FROM enquiries WHERE id=?').get(Number(conversation[1]));
            check(row,'Message not found.',404);
            if (method==='POST') addReply(row,'hotel',form);
            return json(res,staffThread(row.id));
        }
        if (method === 'PUT') {
            if (route === '/api/admin/hotel') {
                configure(form);
                revision = randomBytes(12).toString('hex');
            } else if (/^\/api\/admin\/bookings\/\d+$/.test(route)) {
                setStatus(Number(route.split('/').pop()),form.status,form.roomNumbers);
                revision = randomBytes(12).toString('hex');
            } else if (/^\/api\/admin\/messages\/\d+$/.test(route)) {
                check(['Unread','Read','Resolved'].includes(form.status),'Select a valid message status.');
                const saved = db.prepare('UPDATE enquiries SET status=? WHERE id=?').run(form.status,Number(route.split('/').pop()));
                check(saved.changes,'Message not found.',404);
            } else check(false,'Page not found.',404);
            return json(res,{ok:true});
        }
        check(false,'Page not found.',404);
    }

    function isAdmin(req) {
        return !!db.prepare('SELECT 1 FROM staff_sessions WHERE digest=? AND expires>?').get(session(req),Date.now());
    }
    handle.requireAdmin=req=>check(isAdmin(req),'Sign in as the hotel administrator.',401);
    handle.webhook=pay.webhook;
    handle.onStart = () => {
        if (!staff()) console.log('Private admin setup code (use once at /admin.html): ' + setup);
        console.log('New reservations: reception approval and payment at the hotel.');
    };
    return handle;
};