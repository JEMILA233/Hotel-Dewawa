// Hotel Dewawa | Turso connector for the original login folder. Node.js 24+.
// Run node .\login\turso.cjs from the Hotel Dewawa folder. Paste the token only at the hidden prompt.
// The database address is already set. This file contains the Node API, no guest data or private token.
var __getOwnPropNames = Object.getOwnPropertyNames;
var __commonJS = (cb, mod) => function __require() {
  return mod || (0, cb[__getOwnPropNames(cb)[0]])((mod = { exports: {} }).exports, mod), mod.exports;
};

// login/database.js
var require_database = __commonJS({
  "login/database.js"(exports2, module2) {
    var { AsyncLocalStorage } = require("node:async_hooks");
    function database(client, hosted) {
      const current = new AsyncLocalStorage();
      let localLock;
      async function query(sql, method, args = []) {
        while (!hosted && !current.getStore() && localLock) await localLock;
        const target = current.getStore() || client;
        if (!hosted) return method === "exec" ? target.exec(sql) : target.prepare(sql)[method](...args);
        if (method === "exec") return target.executeMultiple(sql);
        const result = await target.execute({ sql, args });
        if (method === "run") {
          return { changes: result.rowsAffected, lastInsertRowid: Number(result.lastInsertRowid ?? 0) };
        }
        const rows = result.rows.map((row) => {
          const record = {};
          for (const name of result.columns) {
            record[name] = row[name] instanceof ArrayBuffer ? Buffer.from(row[name]) : row[name];
          }
          return record;
        });
        return method === "get" ? rows[0] : rows;
      }
      async function transaction(action) {
        if (current.getStore()) return action();
        let unlock, tx;
        if (!hosted) {
          while (localLock) await localLock;
          localLock = new Promise((resolve) => {
            unlock = resolve;
          });
        }
        try {
          if (hosted) tx = await client.transaction("write");
          else {
            client.exec("BEGIN IMMEDIATE");
            tx = client;
          }
          const result = await current.run(tx, action);
          if (hosted) await tx.commit();
          else tx.exec("COMMIT");
          return result;
        } catch (error) {
          if (hosted && tx && !tx.closed) await tx.rollback();
          else if (!hosted && tx?.isTransaction) tx.exec("ROLLBACK");
          throw error;
        } finally {
          if (hosted) tx?.close();
          if (unlock) {
            localLock = void 0;
            unlock();
          }
        }
      }
      return {
        hosted,
        transaction,
        exec: (sql) => query(sql, "exec"),
        prepare: (sql) => ({
          get: (...args) => query(sql, "get", args),
          all: (...args) => query(sql, "all", args),
          run: (...args) => query(sql, "run", args)
        })
      };
    }
    module2.exports = { database };
  }
});

// login/schema.js
var require_schema = __commonJS({
  "login/schema.js"(exports2, module2) {
    var tables = `
    CREATE TABLE IF NOT EXISTS guests (
        id INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        email TEXT NOT NULL UNIQUE,
        salt TEXT NOT NULL,
        password_hash BLOB NOT NULL,
        location TEXT NOT NULL DEFAULT '',
        phone TEXT NOT NULL DEFAULT '',
        photo TEXT NOT NULL DEFAULT '',
        joined INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sessions (
        digest TEXT PRIMARY KEY,
        guest_id INTEGER NOT NULL REFERENCES guests(id) ON DELETE CASCADE,
        expires INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS feedback (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        guest_id INTEGER NOT NULL REFERENCES guests(id) ON DELETE CASCADE,
        rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
        message TEXT NOT NULL,
        share INTEGER NOT NULL DEFAULT 0 CHECK (share IN (0,1)),
        created INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS by_guest ON feedback(guest_id, created DESC);
    CREATE INDEX IF NOT EXISTS public_feedback ON feedback(id DESC) WHERE share=1;
    CREATE TABLE IF NOT EXISTS hotel (
        id INTEGER PRIMARY KEY CHECK(id=1), phone TEXT NOT NULL DEFAULT '',
        email TEXT NOT NULL DEFAULT '', address TEXT NOT NULL DEFAULT ''
    );
    CREATE TABLE IF NOT EXISTS inventory (
        code TEXT PRIMARY KEY, name TEXT NOT NULL, capacity INTEGER NOT NULL,
        rate INTEGER NOT NULL, stock INTEGER NOT NULL, description TEXT NOT NULL DEFAULT ''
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
        notes TEXT NOT NULL, status TEXT NOT NULL, created INTEGER NOT NULL,
        visitor_hash TEXT, request_code TEXT, pay_ref TEXT, pay_mode TEXT,
        pay_state TEXT DEFAULT 'Legacy', hold_until INTEGER DEFAULT 0,
        pay_channel TEXT, paid_at INTEGER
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
        subject TEXT NOT NULL, message TEXT NOT NULL, status TEXT NOT NULL, created INTEGER NOT NULL,
        guest_id INTEGER REFERENCES guests(id) ON DELETE SET NULL, visitor_hash TEXT,
        seen INTEGER NOT NULL DEFAULT 0, booking_id INTEGER REFERENCES reservations(id)
    );
    CREATE TABLE IF NOT EXISTS staff (
        id INTEGER PRIMARY KEY CHECK(id=1), email TEXT NOT NULL,
        salt TEXT NOT NULL, password_hash BLOB NOT NULL
    );
    CREATE TABLE IF NOT EXISTS staff_sessions (digest TEXT PRIMARY KEY, expires INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS visitor_inboxes (
        digest TEXT PRIMARY KEY, expires INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS replies (
        id INTEGER PRIMARY KEY, enquiry INTEGER NOT NULL REFERENCES enquiries(id) ON DELETE CASCADE,
        sender TEXT NOT NULL CHECK(sender IN ('guest','hotel')), message TEXT NOT NULL, created INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS thread_order ON replies(enquiry,id);

    CREATE TABLE IF NOT EXISTS password_resets (
        guest_id INTEGER PRIMARY KEY REFERENCES guests(id) ON DELETE CASCADE,
        digest TEXT NOT NULL UNIQUE, expires INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS hotel_state (
        id INTEGER PRIMARY KEY CHECK(id=1), revision INTEGER NOT NULL DEFAULT 0
    );
    INSERT OR IGNORE INTO hotel_state(id) VALUES(1);
    CREATE TABLE IF NOT EXISTS request_limits (
        bucket TEXT PRIMARY KEY, hits INTEGER NOT NULL, expires INTEGER NOT NULL
    );
`;
    var indexes = `
    CREATE INDEX IF NOT EXISTS inbox_visitor ON enquiries(visitor_hash);
    CREATE UNIQUE INDEX IF NOT EXISTS inbox_booking ON enquiries(booking_id);
    CREATE INDEX IF NOT EXISTS inbox_owner ON enquiries(guest_id);
    CREATE UNIQUE INDEX IF NOT EXISTS request_reference ON reservations(request_code);
`;
    var triggers = ["reservations", "room_photos", "inventory", "hotel"].flatMap(
      (table) => ["INSERT", "UPDATE", "DELETE"].map((event) => `
    CREATE TRIGGER IF NOT EXISTS changed_${table}_${event} AFTER ${event} ON ${table}
    BEGIN UPDATE hotel_state SET revision=revision+1 WHERE id=1; END;`)
    ).join("\n");
    async function upgradeLocal(db) {
      if (!(await db.prepare("PRAGMA table_info(inventory)").all()).some((column) => column.name === "description")) {
        await db.exec("ALTER TABLE inventory ADD COLUMN description TEXT NOT NULL DEFAULT ''");
      }
      const columns = (await db.prepare("PRAGMA table_info(enquiries)").all()).map((c) => c.name);
      if (!columns.includes("guest_id")) await db.exec("ALTER TABLE enquiries ADD COLUMN guest_id INTEGER REFERENCES guests(id) ON DELETE SET NULL");
      if (!columns.includes("visitor_hash")) await db.exec("ALTER TABLE enquiries ADD COLUMN visitor_hash TEXT");
      if (!columns.includes("seen")) await db.exec("ALTER TABLE enquiries ADD COLUMN seen INTEGER NOT NULL DEFAULT 0");
      if (!columns.includes("booking_id")) await db.exec("ALTER TABLE enquiries ADD COLUMN booking_id INTEGER REFERENCES reservations(id)");
      const bookingFields = (await db.prepare("PRAGMA table_info(reservations)").all()).map((f) => f.name);
      for (const [name, type] of Object.entries({
        visitor_hash: "TEXT",
        request_code: "TEXT",
        pay_ref: "TEXT",
        pay_mode: "TEXT",
        pay_state: "TEXT DEFAULT 'Legacy'",
        hold_until: "INTEGER DEFAULT 0",
        pay_channel: "TEXT",
        paid_at: "INTEGER"
      })) {
        if (!bookingFields.includes(name)) await db.exec("ALTER TABLE reservations ADD COLUMN " + name + " " + type);
      }
      await db.exec(`
        UPDATE reservations SET request_code=ref, status='Pending', pay_state='Pay at hotel'
        WHERE pay_ref IS NULL AND paid_at IS NULL AND
          ((status='Pending' AND pay_state='Legacy') OR (status='Awaiting payment' AND pay_state='Unpaid'));
    `);
    }
    module2.exports = async function initialize(db) {
      if (db.hosted) {
        const enabled = await db.prepare("PRAGMA foreign_keys").get();
        if (!enabled?.foreign_keys) throw new Error("Enable foreign key enforcement on the demo database.");
        const active = await db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='hotel_state'").get();
        if (active) return;
        await db.transaction(async () => {
          const names = await db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all();
          if (names.some((row) => row.name === "hotel_state")) return;
          if (names.length) throw new Error("Use an empty, dedicated database for Hotel Dewawa.");
          await db.exec(tables + indexes + triggers);
          await db.exec("INSERT INTO hotel(id,address,email) VALUES(1,'Fiapre, Sunyani, Ghana','reception@example.org');");
        });
      } else {
        await db.exec("PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
        await db.transaction(async () => {
          await db.exec(tables);
          await db.exec("INSERT OR IGNORE INTO hotel(id,phone,address,email) VALUES(1,'055 805 9440','Fiapre, Sunyani, Ghana','hoteldewawa@gmail.com');");
          await upgradeLocal(db);
          await db.exec(indexes + triggers);
        });
      }
    };
  }
});

// login/hotel.js
var require_hotel = __commonJS({
  "login/hotel.js"(exports2, module2) {
    var { randomBytes: randomBytes2, timingSafeEqual } = require("node:crypto");
    module2.exports = async function hotel({ db, setupCode, secureCookie, limitAttempts, check, field, json, userId, digest, validPassword, hashPassword }) {
      const staff = async () => await db.prepare("SELECT * FROM staff WHERE id=1").get();
      const setup = db.hosted ? setupCode : randomBytes2(12).toString("hex");
      const transaction = db.transaction;
      const limit = limitAttempts;
      const previousCheckout = !db.hosted && process.env.PAYSTACK_SECRET_KEY && require("node:fs").existsSync(require("node:path").join(__dirname, "payments.js"));
      const pay = previousCheckout ? await require("./payments.js")({
        db,
        check,
        json,
        transaction,
        peak,
        today
      }) : { mode: "off" };
      const settings = async () => await db.prepare("SELECT address,phone,email FROM hotel WHERE id=1").get();
      const inventory = async () => (await db.prepare(`SELECT i.*, COALESCE(p.version,'') AS photoVersion
        FROM inventory i LEFT JOIN room_photos p ON p.room=i.code ORDER BY i.rowid`).all()).map((row) => ({ ...row, photoUrl: row.photoVersion ? "/api/room-photos/" + row.code + "?v=" + row.photoVersion : "" }));
      function roomJpeg(value) {
        const prefix = "data:image/jpeg;base64,";
        const invalid = "Choose a valid JPG, PNG or WebP room photo.";
        check(typeof value === "string" && value.startsWith(prefix), invalid);
        const data = value.slice(prefix.length);
        const bytes = Buffer.from(data, "base64");
        check(bytes.length >= 100 && bytes.length <= 75e4 && data === bytes.toString("base64") && bytes.readUInt16BE(0) === 65496 && bytes.readUInt16BE(bytes.length - 2) === 65497, invalid);
        let frame = false;
        for (let pos = 2; pos + 4 < bytes.length; ) {
          check(bytes[pos] === 255, invalid);
          const type = bytes[pos + 1], size = bytes.readUInt16BE(pos + 2);
          check(size >= 2 && pos + 2 + size < bytes.length, invalid);
          if (type === 192 || type === 193 || type === 194) {
            check(size >= 11 && !frame, invalid);
            const h = bytes.readUInt16BE(pos + 5), w = bytes.readUInt16BE(pos + 7);
            check(w > 0 && h > 0 && w <= 1800 && h <= 1800, invalid);
            frame = true;
          }
          if (type === 218 && frame) return bytes;
          pos += size + 2;
        }
        check(false, invalid);
      }
      async function savePhoto(code, form) {
        const jpeg = form.photo === null ? null : roomJpeg(form.photo);
        return await transaction(async () => {
          const room = (await inventory()).find((item) => item.code === code);
          check(room, "Room not found.", 404);
          check(room.photoVersion === form.version, "This picture changed in another tab. Refresh and try again.", 409);
          if (jpeg) {
            await db.prepare(`INSERT INTO room_photos (room,version,jpeg) VALUES (?,?,?)
                    ON CONFLICT(room) DO UPDATE SET version=excluded.version,jpeg=excluded.jpeg`).run(code, randomBytes2(12).toString("hex"), jpeg);
          } else {
            await db.prepare("DELETE FROM room_photos WHERE room=?").run(code);
          }
          return (await inventory()).find((item) => item.code === code);
        });
      }
      function today() {
        return (/* @__PURE__ */ new Date()).toISOString().slice(0, 10);
      }
      const date = (day) => new Date(day).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "Africa/Accra" });
      function integer(n, min, max, label) {
        check(Number.isSafeInteger(n) && n >= min && n <= max, label + " must be between " + min + " and " + max + ".");
        return n;
      }
      function email(value, required = true) {
        const v = field(value, "email", 254, required).toLowerCase();
        check(!v || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v), "Enter a valid email address.");
        return v;
      }
      function phone(value, required = true) {
        const v = field(value, "phone number", 30, required);
        check(!v || /^\+?[\d(). -]+$/.test(v) && v.replace(/\D/g, "").length >= 6, "Enter a valid phone number.");
        return v;
      }
      function session(req) {
        const match = /(?:^|;\s*)dewawa_staff=([a-f0-9]{64})(?:;|$)/.exec(req.headers.cookie || "");
        return match ? digest(match[1]) : "";
      }
      function setSession(req, res, token) {
        const secure = secureCookie(req);
        res.setHeader("Set-Cookie", "dewawa_staff=" + token + "; HttpOnly; Path=/; SameSite=Strict" + (secure ? "; Secure" : "") + (token ? "" : "; Max-Age=0"));
      }
      async function staffLogin(req, res, form) {
        await limit(req, "staff", 12);
        const address = email(form.email);
        validPassword(form.password);
        const account = await staff();
        if (!account) {
          check(setup && form.code === setup, "Check your private admin setup code.", 403);
          const salt = randomBytes2(16).toString("hex");
          const hash = await hashPassword(form.password, salt);
          const saved = await db.prepare("INSERT OR IGNORE INTO staff VALUES(1,?,?,?)").run(address, salt, hash);
          check(saved.changes, "Admin setup is complete. Sign in again.", 409);
        } else {
          const hash = await hashPassword(form.password, account.salt);
          check(
            timingSafeEqual(hash, account.password_hash) && address === account.email,
            "The admin email or password is incorrect.",
            401
          );
        }
        const token = randomBytes2(32).toString("hex");
        await db.prepare("DELETE FROM staff_sessions WHERE expires<=? OR digest=?").run(Date.now(), session(req));
        await db.prepare("INSERT INTO staff_sessions VALUES(?,?)").run(digest(token), Date.now() + 8 * 36e5);
        setSession(req, res, token);
        return json(res, { ok: true });
      }
      function stay(data) {
        const { arrival, departure, rooms, guests } = data;
        for (const date2 of [arrival, departure]) {
          check(
            typeof date2 === "string" && /^\d{4}-\d\d-\d\d$/.test(date2) && Number.isFinite(Date.parse(date2)) && new Date(date2).toISOString().slice(0, 10) === date2,
            "Select valid check-in and check-out dates."
          );
        }
        check(arrival >= today() && departure > arrival, "Check your travel dates. Check-out must follow check-in.");
        integer(rooms, 1, 5, "Rooms");
        integer(guests, 1, 8, "Guests");
        check(guests >= rooms, "Select at least one guest per room.");
        return { arrival, departure, rooms, guests, nights: (Date.parse(departure) - Date.parse(arrival)) / 864e5 };
      }
      async function peak(room, start2, end, exclude = 0) {
        const rows = await db.prepare(`SELECT arrival,departure,rooms FROM reservations
            WHERE room=? AND id<>? AND arrival<? AND departure>? AND
            (pay_mode IS NULL OR pay_mode=? OR ?='off') AND
            (status IN ('Confirmed','Checked in') OR (status='Pending' AND pay_state='Paid')
             OR (status='Awaiting payment' AND hold_until>?))`).all(room, exclude, end, start2, pay.mode, pay.mode, Date.now());
        const changes = /* @__PURE__ */ new Map();
        function add(day, n) {
          changes.set(day, (changes.get(day) || 0) + n);
        }
        for (const row of rows) {
          add(row.arrival < start2 ? start2 : row.arrival, row.rooms);
          add(row.departure, -row.rooms);
        }
        let count = 0, max = 0;
        for (const date2 of [...changes.keys()].sort()) {
          count += changes.get(date2);
          max = Math.max(count, max);
        }
        return max;
      }
      async function quote(s) {
        const options = [];
        for (const r of await inventory()) {
          const available = r.stock - await peak(r.code, s.arrival, s.departure);
          options.push({
            ...r,
            available,
            total: s.nights * s.rooms * r.rate,
            fits: s.guests <= r.capacity * s.rooms && s.rooms <= available
          });
        }
        return { ...s, options };
      }
      const receipt = `CASE WHEN request_code=ref THEN NULL ELSE ref END AS ref,
        request_code AS requestCode,room,arrival,departure,guests,rooms,total,status,
        guest_id IS NULL AS visitor,
        CASE WHEN status<>'Cancelled' THEN (SELECT group_concat(number, ', ')
            FROM (SELECT number FROM room_assignments WHERE booking=reservations.id ORDER BY rowid)) END AS roomNumbers,
        (SELECT id FROM enquiries WHERE booking_id=reservations.id) AS messageId,
        pay_state AS payment,pay_mode AS payMode,pay_channel AS channel,hold_until AS holdUntil`;
      function eligibleForCancellation(stay2) {
        return ["Pending", "Confirmed"].includes(stay2.status) && stay2.arrival >= today();
      }
      async function receiptFor(id, guest) {
        const { owner, ...stay2 } = await db.prepare("SELECT guest_id AS owner," + receipt + " FROM reservations WHERE id=?").get(id);
        return { ...stay2, canCancel: !!guest && guest === owner && eligibleForCancellation(stay2) };
      }
      async function findBooking(req, form) {
        const code = field(form.ref, "request or booking code", 45, true).toUpperCase();
        const item = await db.prepare("SELECT id,email,guest_id FROM reservations WHERE ref=? OR request_code=?").get(code, code);
        const owner = await userId(req);
        const match = item && (owner && item.guest_id === owner || typeof form.email === "string" && item.email === form.email.trim().toLowerCase());
        if (!match) await limit(req, "lookup", 25);
        check(match, "Check the code and the email used when booking.", 404);
        return item.id;
      }
      async function reserve(req, form) {
        const guest = await userId(req);
        check(guest, "Register or sign in to request a booking.", 401);
        const s = stay(form);
        const name = field(form.name, "full name", 70, true);
        const contact = email(form.email);
        const number = phone(form.phone);
        const notes = field(form.notes || "", "special requests", 600);
        const key = field(form.submission, "submission", 64, true);
        check(/^[a-zA-Z0-9-]{32,64}$/.test(key), "Recheck availability before booking.");
        return await transaction(async () => {
          const existing = await db.prepare("SELECT " + receipt + ",email,guest_id FROM reservations WHERE submission=?").get(key);
          if (existing) {
            check(existing.guest_id === guest && existing.email === contact, "Check availability again.", 409);
            delete existing.email;
            delete existing.guest_id;
            return { ...existing, canCancel: eligibleForCancellation(existing) };
          }
          const current = await quote(s);
          const room = current.options.find((r) => r.code === form.room);
          check(room?.fits, "This room is no longer available for your group. Check availability again.", 409);
          check(
            room.total === form.total,
            "The rate changed. Please check availability again.",
            409
          );
          const ref = "RQ-" + randomBytes2(10).toString("hex").toUpperCase();
          const insert = await db.prepare(`INSERT INTO reservations
                (ref,submission,guest_id,name,email,phone,room,arrival,departure,guests,rooms,total,notes,status,created)
                VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
            ref,
            key,
            guest,
            name,
            contact,
            number,
            room.code,
            s.arrival,
            s.departure,
            s.guests,
            s.rooms,
            room.total,
            notes,
            "Pending",
            Date.now()
          );
          await db.prepare("UPDATE reservations SET request_code=ref,pay_state='Pay at hotel' WHERE id=?").run(insert.lastInsertRowid);
          return await receiptFor(insert.lastInsertRowid, guest);
        });
      }
      async function assignRooms(item, numbers, ref) {
        check(Array.isArray(numbers) && numbers.length === item.rooms, "Enter one room number for each room requested.");
        const rooms = numbers.map((number) => {
          const room = field(number, "room number", 12, true).toUpperCase();
          check(/^[A-Z0-9]+(?:-[A-Z0-9]+)*$/.test(room), "Use letters and numbers, such as A20 or B19A.");
          return room;
        });
        check(new Set(rooms).size === rooms.length, "Each room needs a different number.");
        const occupied = db.prepare(`SELECT 1 FROM room_assignments a JOIN reservations r ON a.booking=r.id
            WHERE a.number=? AND r.status IN ('Confirmed','Checked in') AND r.arrival<? AND r.departure>?`);
        for (const room of rooms) {
          check(!await occupied.get(room, item.departure, item.arrival), "Room " + room + " is already assigned for these dates. Choose another room.", 409);
          await db.prepare("INSERT INTO room_assignments(booking,number) VALUES(?,?)").run(item.id, room);
        }
        const roomName = (await inventory()).find((r) => r.code === item.room).name;
        const assignment = rooms.length === 1 ? "Your room number is " + rooms[0] + "." : "Your room numbers are " + rooms.join(", ") + ".";
        const text = [
          "Your booking at Hotel Dewawa is confirmed.",
          assignment,
          "",
          rooms.length === 1 ? roomName : rooms.length + " × " + roomName,
          "Check-in · " + date(item.arrival),
          "Check-out · " + date(item.departure),
          "Booking reference · " + ref,
          "",
          "Please show this reference at reception when you arrive."
        ].join("\n");
        await bookingMessage(item, "Booking confirmed", text);
      }
      async function bookingMessage(item, subject, text, notifyStaff = false) {
        const now = Date.now();
        const thread2 = await db.prepare(`INSERT INTO enquiries(name,email,subject,message,status,created,guest_id,booking_id,visitor_hash)
            VALUES(?,?,?,?,?,?,?,?,?)
            ON CONFLICT(booking_id) DO UPDATE SET subject=excluded.subject,
                status=CASE WHEN excluded.status='Unread' THEN 'Unread' ELSE enquiries.status END
            RETURNING id`).get(
          item.name,
          item.email,
          subject,
          text,
          notifyStaff ? "Unread" : "Read",
          now,
          item.guest_id,
          item.id,
          item.visitor_hash
        );
        await db.prepare("INSERT INTO replies(enquiry,sender,message,created) VALUES(?,'hotel',?,?)").run(thread2.id, text, now);
      }
      async function cancelStay(item, byGuest) {
        await db.prepare(`UPDATE reservations SET status='Cancelled', hold_until=0,
            pay_state=CASE WHEN pay_state='Paid' THEN 'Refund required' ELSE pay_state END WHERE id=?`).run(item.id);
        const room = (await inventory()).find((r) => r.code === item.room);
        const text = [
          byGuest ? "Your booking has been cancelled at your request." : "Reception has cancelled your booking.",
          "",
          item.rooms + " × " + (room?.name || item.room),
          "Check-in · " + date(item.arrival),
          "Check-out · " + date(item.departure),
          (item.ref === item.request_code ? "Request code · " : "Booking reference · ") + item.ref
        ];
        if (item.pay_state === "Paid") text.push("", "Please contact reception about your refund.");
        await bookingMessage(item, "Booking cancelled", text.join("\n"), byGuest);
      }
      async function cancelOwnStay(req, form) {
        return await transaction(async () => {
          const guest = await userId(req);
          check(guest, "Please sign in again to cancel a booking.", 401);
          check(form.confirm === true, "Confirm the cancellation first.");
          const ref = field(form.ref, "request or booking code", 45, true).toUpperCase();
          const item = await db.prepare(`SELECT * FROM reservations
                WHERE guest_id=? AND (request_code=? OR ref=?)`).get(guest, ref, ref);
          check(item, "This booking is unavailable in your account.", 404);
          if (item.status !== "Cancelled") {
            check(
              item.status === form.expectedStatus && eligibleForCancellation(item),
              "The booking has changed or can no longer be cancelled online. Review it in My bookings.",
              409
            );
            await cancelStay(item, true);
          }
          return await receiptFor(item.id, guest);
        });
      }
      async function setStatus(id, status, numbers) {
        const transitions = {
          Pending: ["Confirmed", "Declined"],
          Confirmed: ["Checked in", "Cancelled"],
          "Checked in": ["Checked out"]
        };
        await transaction(async () => {
          const item = await db.prepare("SELECT * FROM reservations WHERE id=?").get(id);
          check(item && transitions[item.status]?.includes(status), "Refresh the booking list and try again.", 409);
          check(!item.pay_mode || item.pay_mode === pay.mode, "Switch to the original payment mode to manage this booking.", 409);
          if (status === "Confirmed") {
            check(item.pay_state === "Pay at hotel" && !item.pay_ref || item.pay_state === "Paid" && item.paid_at, "Verify the previous payment before approval.", 409);
            check(item.arrival >= today(), "This arrival date has already passed.", 409);
            const r = await db.prepare("SELECT stock FROM inventory WHERE code=?").get(item.room);
            check(
              await peak(item.room, item.arrival, item.departure, id) + item.rooms <= r.stock,
              "There are no longer enough rooms for these dates.",
              409
            );
            const ref = "DW-" + randomBytes2(8).toString("hex").toUpperCase();
            await assignRooms(item, numbers, ref);
            await db.prepare("UPDATE reservations SET ref=? WHERE id=?").run(ref, id);
          }
          if (status === "Cancelled") return await cancelStay(item, false);
          if (status === "Declined" && item.pay_state === "Paid") {
            await db.prepare("UPDATE reservations SET pay_state='Refund required' WHERE id=?").run(id);
          }
          if (status === "Checked in") check(
            item.arrival <= today() && item.departure > today(),
            "Guests can only be checked in during their reserved dates.",
            409
          );
          await db.prepare("UPDATE reservations SET status=? WHERE id=?").run(status, id);
        });
      }
      async function configure(form) {
        await transaction(async () => {
          const address = field(form.address, "hotel address", 200);
          await db.prepare("UPDATE hotel SET address=?,phone=?,email=? WHERE id=1").run(address, phone(form.phone, false), email(form.email, false));
          for (const room of await inventory()) {
            const next = form.inventory?.[room.code];
            const rate = integer(next?.rate, 1, 1e5, "Nightly rate");
            const stock = integer(next?.stock, 0, 1e3, "Room count");
            const used = await peak(room.code, today(), "9999-12-31");
            check(stock >= used, room.name + " needs at least " + used + " rooms for existing stays.", 409);
            const description = field(next.description ?? room.description, "room description", 180);
            await db.prepare("UPDATE inventory SET rate=?,stock=?,description=? WHERE code=?").run(rate, stock, description, room.code);
          }
        });
      }
      const browserLife = 30 * 24 * 60 * 60;
      function visitorToken(req) {
        return /(?:^|;\s*)dewawa_inbox=([a-f0-9]{64})(?:;|$)/.exec(req.headers.cookie || "")?.[1];
      }
      function visitorCookie(req, res, value, seconds) {
        const secure = secureCookie(req);
        res.appendHeader("Set-Cookie", "dewawa_inbox=" + value + "; Path=/; HttpOnly; SameSite=Lax; Max-Age=" + seconds + (secure ? "; Secure" : ""));
      }
      async function visitorInbox(req, res) {
        const token = visitorToken(req);
        const now = Date.now();
        const existing = token && await db.prepare("SELECT digest FROM visitor_inboxes WHERE digest=? AND expires>?").get(digest(token), now);
        if (!res) return existing?.digest || null;
        const value = existing ? token : randomBytes2(32).toString("hex");
        const hash = digest(value);
        await db.prepare("DELETE FROM visitor_inboxes WHERE expires<=?").run(now);
        await db.prepare(`INSERT INTO visitor_inboxes(digest,expires) VALUES(?,?)
            ON CONFLICT(digest) DO UPDATE SET expires=excluded.expires`).run(hash, now + browserLife * 1e3);
        visitorCookie(req, res, value, browserLife);
        return hash;
      }
      handle.endVisit = async (req, res, guest) => {
        if (!visitorToken(req)) return;
        const hash = await visitorInbox(req);
        if (hash) await transaction(async () => {
          if (guest) {
            const address = (await db.prepare("SELECT email FROM guests WHERE id=?").get(guest)).email;
            await db.prepare(`UPDATE enquiries SET guest_id=?,visitor_hash=NULL
                    WHERE visitor_hash=? AND email=? AND guest_id IS NULL`).run(guest, hash, address);
            await db.prepare(`UPDATE reservations SET guest_id=?,visitor_hash=NULL
                    WHERE visitor_hash=? AND email=? AND guest_id IS NULL`).run(guest, hash, address);
          }
          await db.prepare("DELETE FROM visitor_inboxes WHERE digest=?").run(hash);
        });
        visitorCookie(req, res, "", 0);
      };
      async function inboxOwner(req) {
        const guest = await userId(req) || null;
        return { guest, visitor: guest ? null : await visitorInbox(req) };
      }
      async function conversations(owner) {
        if (owner && !owner.guest && !owner.visitor) return [];
        const fields = owner ? `id,subject,created,seen,booking_id IS NOT NULL AS booking,
            (SELECT COUNT(*) FROM replies WHERE enquiry=enquiries.id AND sender='hotel' AND id>enquiries.seen) AS unread` : "id,name,email,subject,message,status,created,booking_id IS NOT NULL AS booking";
        const sql = "SELECT " + fields + `, COALESCE((SELECT MAX(created) FROM replies WHERE enquiry=enquiries.id),created) AS updated
            FROM enquiries` + (owner ? " WHERE guest_id=? OR (guest_id IS NULL AND visitor_hash=?)" : "") + " ORDER BY updated DESC,id DESC";
        const rows = await db.prepare(sql).all(...owner ? [owner.guest, owner.visitor] : []);
        return rows;
      }
      async function findConversation(req, form) {
        const id = integer(form.id, 1, Number.MAX_SAFE_INTEGER, "Conversation");
        const owner = await inboxOwner(req);
        let row = await db.prepare(`SELECT * FROM enquiries WHERE id=?
            AND (guest_id=? OR (guest_id IS NULL AND visitor_hash=?))`).get(id, owner.guest, owner.visitor);
        if (!row && form.booking && typeof form.booking.ref === "string") {
          const booking = await findBooking(req, form.booking);
          row = await db.prepare("SELECT * FROM enquiries WHERE id=? AND booking_id=? AND guest_id IS NULL").get(id, booking);
        }
        if (!row) await limit(req, "inbox-miss", 20);
        check(row, "Open this message in the original browser or sign in to the guest account that sent it.", 404);
        return row;
      }
      async function thread(row) {
        const posts = await db.prepare("SELECT id,sender,message,created FROM replies WHERE enquiry=? ORDER BY id").all(row.id);
        if (!row.booking_id) posts.unshift({ id: 0, sender: "guest", message: row.message, created: row.created });
        return { id: row.id, subject: row.subject, visitor: !row.guest_id, posts };
      }
      async function deliveryFor(row) {
        if (row.guest_id) return { kind: "account" };
        if (row.visitor_hash && await db.prepare("SELECT 1 FROM visitor_inboxes WHERE digest=? AND expires>?").get(row.visitor_hash, Date.now())) return { kind: "browser" };
        const guest = await db.prepare("SELECT id,name,email,joined FROM guests WHERE email=?").get(row.email.trim().toLowerCase());
        const candidate = guest ? {
          name: guest.name,
          key: digest(JSON.stringify([row.id, guest.id, guest.joined, guest.name, guest.email]))
        } : null;
        return { kind: "unlinked", candidate };
      }
      async function staffThread(id) {
        const saved = await db.prepare("SELECT * FROM enquiries WHERE id=?").get(id);
        const result = await thread(saved);
        const last = result.posts.at(-1);
        return {
          ...result,
          delivery: await deliveryFor(saved),
          seen: last.sender === "hotel" && saved.seen >= last.id
        };
      }
      async function linkAccount(row, form) {
        const delivery = await deliveryFor(row);
        check(delivery.kind === "unlinked" && delivery.candidate && form.verified === true && delivery.candidate.key === form.recipientKey, "Confirm the original sender and the matching account first.", 409);
        const guest = await db.prepare("SELECT id FROM guests WHERE email=?").get(row.email.trim().toLowerCase());
        await db.prepare("UPDATE enquiries SET guest_id=?,visitor_hash=NULL WHERE id=?").run(guest.id, row.id);
      }
      async function addReply(row, sender, form) {
        const message = field(form.message, "reply", 1500, true);
        await transaction(async () => {
          if (sender === "hotel") {
            const fresh = await db.prepare("SELECT * FROM enquiries WHERE id=?").get(row.id);
            const delivery = await deliveryFor(fresh);
            check(!form.expected || form.expected === delivery.kind, "The recipient changed. Reopen this conversation.", 409);
            if (delivery.kind === "unlinked" && form.recipientKey) await linkAccount(fresh, form);
            else if (delivery.kind === "unlinked") check(form.saveOnly === true, "Verify the guest account before sending.", 409);
          }
          await db.prepare("INSERT INTO replies(enquiry,sender,message,created) VALUES(?,?,?,?)").run(row.id, sender, message, Date.now());
          await db.prepare("UPDATE enquiries SET status=? WHERE id=?").run(sender === "hotel" ? "Read" : "Unread", row.id);
        });
      }
      async function handle(req, res, route, form) {
        const method = req.method;
        const image = /^\/api\/room-photos\/([a-z]+)$/.exec(route);
        if (image && method === "GET") {
          const saved = await db.prepare("SELECT jpeg FROM room_photos WHERE room=?").get(image[1]);
          if (!saved) {
            check((await inventory()).some((item) => item.code === image[1]), "Room not found.", 404);
            res.writeHead(302, { Location: "/images/" + image[1] + ".jpg" });
            return res.end();
          }
          res.writeHead(200, { "Content-Type": "image/jpeg", "Content-Length": saved.jpeg.length });
          return res.end(saved.jpeg);
        }
        if (route === "/api/hotel" && method === "GET") {
          const first = await db.prepare("SELECT MIN(hold_until) AS expiry FROM reservations WHERE status='Awaiting payment' AND hold_until>?").get(Date.now());
          const { revision } = await db.prepare("SELECT revision FROM hotel_state WHERE id=1").get();
          return json(res, { ...await settings(), inventory: await inventory(), revision: revision + "-" + (first.expiry || 0), payMode: pay.mode });
        }
        if (route === "/api/availability" && method === "POST") return json(res, { ...await quote(stay(form)), payMode: pay.mode });
        if (route === "/api/contact" && method === "POST") {
          await limit(req, "message", 20);
          const guest = await userId(req) || null;
          const name = field(form.name, "full name", 70, true);
          const address = email(form.email);
          const subject = field(form.subject, "subject", 90, true);
          const message = field(form.message, "message", 1500, true);
          const visitor = guest ? null : await visitorInbox(req, res);
          const result = await db.prepare(`INSERT INTO enquiries(name,email,subject,message,status,created,guest_id,visitor_hash)
                VALUES(?,?,?,?,'Unread',?,?,?)`).run(name, address, subject, message, Date.now(), guest, visitor);
          return json(res, { ok: true, id: result.lastInsertRowid, signedIn: !!guest }, 201);
        }
        if (route === "/api/contact/inbox" && method === "GET") {
          const owner = await inboxOwner(req);
          return json(res, { signedIn: !!owner.guest, remembered: !!owner.visitor, items: await conversations(owner) });
        }
        if (route === "/api/contact/forget" && method === "POST") {
          check(!await userId(req), "Sign out to end this account session.", 409);
          await handle.endVisit(req, res);
          return json(res, { ok: true });
        }
        if (method === "POST" && ["/api/contact/read", "/api/contact/reply"].includes(route)) {
          const row = await findConversation(req, form);
          if (route.endsWith("/reply")) {
            await limit(req, "message", 20);
            await addReply(row, "guest", form);
          }
          const current = await thread(row);
          if (form.markRead === true) await db.prepare("UPDATE enquiries SET seen=MAX(seen,?) WHERE id=?").run(current.posts.at(-1).id, row.id);
          return json(res, current);
        }
        if (route === "/api/bookings" && method === "POST") {
          await limit(req, "reserve", 30);
          return json(res, await reserve(req, form), 201);
        }
        if (route === "/api/bookings/cancel" && method === "POST") {
          await limit(req, "cancel-booking", 30);
          const result = await cancelOwnStay(req, form);
          return json(res, result);
        }
        if (route === "/api/bookings" && method === "GET") {
          const id = await userId(req);
          const profile = id ? await db.prepare("SELECT name,email,phone FROM guests WHERE id=?").get(id) : null;
          const list = id ? await db.prepare("SELECT " + receipt + " FROM reservations WHERE guest_id=? ORDER BY id DESC").all(id) : [];
          return json(res, { profile, list: list.map((stay2) => ({ ...stay2, canCancel: eligibleForCancellation(stay2) })) });
        }
        if (method === "POST" && ["/api/bookings/find", "/api/bookings/pay", "/api/bookings/verify"].includes(route)) {
          const id = await findBooking(req, form);
          if (route.endsWith("/pay")) {
            check(false, "Online payments are paused. Please contact reception.", 409);
          }
          if (route.endsWith("/verify")) {
            await limit(req, "verify-payment", 65);
            check(pay.verify, "Please ask reception to check this earlier transaction.", 409);
            await pay.verify(id);
          }
          return json(res, await receiptFor(id, await userId(req)));
        }
        if (route === "/api/admin/login" && method === "POST") return staffLogin(req, res, form);
        if (route === "/api/admin/logout" && method === "POST") {
          await db.prepare("DELETE FROM staff_sessions WHERE digest=?").run(session(req));
          setSession(req, res, "");
          return json(res, { ok: true });
        }
        if (route === "/api/admin/session" && method === "GET") {
          return json(res, { setup: !await staff(), signedIn: await isAdmin(req) });
        }
        await handle.requireAdmin(req);
        if (route === "/api/admin/accounts" && method === "GET") {
          const accounts = await db.prepare(`
                SELECT g.id,g.name,g.email,g.phone,g.joined,
                    (SELECT count(*) FROM reservations r WHERE r.guest_id=g.id) AS bookings
                FROM guests g ORDER BY g.joined DESC, g.id DESC
            `).all();
          return json(res, { accounts });
        }
        const accountRoute = /^\/api\/admin\/accounts\/(\d+)$/.exec(route);
        if (accountRoute && method === "DELETE") {
          const id = integer(Number(accountRoute[1]), 1, Number.MAX_SAFE_INTEGER, "Guest ID");
          check(form.confirm === true, "Confirm deletion of this guest account.");
          const joined = integer(form.joined, 0, Number.MAX_SAFE_INTEGER, "Registration date");
          const address = field(form.email, "guest email", 254, true);
          const sameBrowser = await userId(req) === id;
          const result = await db.prepare("DELETE FROM guests WHERE id=? AND email=? AND joined=?").run(id, address, joined);
          check(result.changes === 1, "This account changed or was already deleted. Refresh the guest list.", 409);
          return json(res, { ok: true, sameBrowser });
        }
        const photoUpdate = /^\/api\/admin\/rooms\/([a-z]+)\/photo$/.exec(route);
        if (method === "PUT" && photoUpdate) {
          const room = await savePhoto(photoUpdate[1], form);
          return json(res, { room });
        }
        if (route === "/api/admin/desk" && method === "GET") {
          const bookings = await db.prepare("SELECT id," + receipt + ",pay_ref AS payRef,paid_at AS paidAt,name,email,phone,notes,created FROM reservations ORDER BY id DESC").all();
          const messages = await conversations(null);
          return json(res, { bookings, messages, email: (await staff()).email, hotel: await settings(), inventory: await inventory(), today: today(), payMode: pay.mode });
        }
        if (method === "POST" && /^\/api\/admin\/bookings\/\d+\/verify$/.test(route)) {
          check(pay.verify, "Check this earlier transaction with the payment provider.", 409);
          await pay.verify(Number(route.split("/")[4]));
          return json(res, { ok: true });
        }
        const link = /^\/api\/admin\/messages\/(\d+)\/link$/.exec(route);
        if (link && method === "POST") {
          const id = Number(link[1]);
          await transaction(async () => {
            const row = await db.prepare("SELECT * FROM enquiries WHERE id=?").get(id);
            check(row, "Message not found.", 404);
            await linkAccount(row, form);
          });
          return json(res, await staffThread(id));
        }
        const conversation = /^\/api\/admin\/messages\/(\d+)\/thread$/.exec(route);
        if (conversation && ["GET", "POST"].includes(method)) {
          const row = await db.prepare("SELECT * FROM enquiries WHERE id=?").get(Number(conversation[1]));
          check(row, "Message not found.", 404);
          if (method === "POST") await addReply(row, "hotel", form);
          return json(res, await staffThread(row.id));
        }
        if (method === "PUT") {
          if (route === "/api/admin/hotel") {
            await configure(form);
          } else if (/^\/api\/admin\/bookings\/\d+$/.test(route)) {
            await setStatus(Number(route.split("/").pop()), form.status, form.roomNumbers);
          } else if (/^\/api\/admin\/messages\/\d+$/.test(route)) {
            check(["Unread", "Read", "Resolved"].includes(form.status), "Select a valid message status.");
            const saved = await db.prepare("UPDATE enquiries SET status=? WHERE id=?").run(form.status, Number(route.split("/").pop()));
            check(saved.changes, "Message not found.", 404);
          } else check(false, "Page not found.", 404);
          return json(res, { ok: true });
        }
        check(false, "Page not found.", 404);
      }
      async function isAdmin(req) {
        return !!await db.prepare("SELECT 1 FROM staff_sessions WHERE digest=? AND expires>?").get(session(req), Date.now());
      }
      handle.requireAdmin = async (req) => check(await isAdmin(req), "Sign in as the hotel administrator.", 401);
      handle.webhook = pay.webhook;
      handle.onStart = async () => {
        if (!db.hosted && !await staff()) console.log("Private admin setup code (use once at /admin.html): " + setup);
        console.log("New reservations: reception approval and payment at the hotel.");
      };
      return handle;
    };
  }
});

// login/password-reset.js
var require_password_reset = __commonJS({
  "login/password-reset.js"(exports2, module2) {
    var { randomBytes: randomBytes2, timingSafeEqual } = require("node:crypto");
    var fs2 = require("node:fs");
    var path2 = require("node:path");
    var { parseEnv } = require("node:util");
    var lifetime = 15 * 60 * 1e3;
    var invalidLink = "This link has expired or was already used. Request a new link.";
    var emailPattern = /^[^\s@<>,;:"\\()[\]\x00-\x1f]+@[a-z0-9.-]+\.[a-z0-9-]+$/i;
    function setupDelivery(dataDir, port) {
      const file = dataDir && path2.join(dataDir, "mail.env");
      const settings = file && fs2.existsSync(file) ? parseEnv(fs2.readFileSync(file, "utf8")) : {};
      const value = (key) => process.env[key] ?? settings[key];
      const production = !dataDir || process.env.NODE_ENV === "production";
      if (!dataDir && !value("DEWAWA_PUBLIC_URL")) return null;
      const base = new URL(value("DEWAWA_PUBLIC_URL") || "http://localhost:" + port);
      const local = ["localhost", "127.0.0.1"].includes(base.hostname);
      if (base.username || base.password || base.pathname !== "/" || base.search || base.hash || production && local || base.protocol !== "https:" && !(local && base.protocol === "http:")) {
        throw new Error("Check DEWAWA_PUBLIC_URL");
      }
      if (process.argv.includes("--preview-reset")) {
        if (production || !local) throw new Error("Local preview is disabled");
        const preview = path2.join(dataDir, "reset-preview.txt");
        console.log("Local password reset preview enabled. Test messages go to " + preview);
        return {
          origin: base.origin,
          preview: true,
          async send(email, text) {
            await fs2.promises.writeFile(preview, text, { mode: 384 });
          }
        };
      }
      const user = value("DEWAWA_SMTP_USER");
      const pass = value("DEWAWA_SMTP_PASS");
      const smtpPort = Number(value("DEWAWA_SMTP_PORT") || 465);
      if (!user || !emailPattern.test(user) || !pass || ![465, 587].includes(smtpPort)) return null;
      const mailer = require("nodemailer").createTransport({
        host: value("DEWAWA_SMTP_HOST") || "smtp.gmail.com",
        port: smtpPort,
        secure: smtpPort === 465,
        requireTLS: true,
        auth: { user, pass },
        connectionTimeout: 1e4,
        greetingTimeout: 1e4,
        socketTimeout: 2e4,
        disableFileAccess: true,
        disableUrlAccess: true
      });
      return {
        origin: base.origin,
        preview: false,
        verify: () => mailer.verify(),
        send(email, text) {
          return mailer.sendMail({
            from: { name: "Hotel Dewawa", address: user },
            to: { address: email },
            subject: "Reset your Hotel Dewawa password",
            text
          });
        }
      };
    }
    module2.exports = function passwordReset({
      db,
      dataDir,
      port,
      check,
      field,
      json,
      digest,
      validPassword,
      hashPassword,
      limitAttempts,
      defer
    }) {
      const clearExpired = db.prepare("DELETE FROM password_resets WHERE expires <= ?");
      let delivery;
      try {
        delivery = setupDelivery(dataDir, port);
      } catch {
        console.error("Password recovery is unavailable. Check mail.env and run npm ci in the login folder.");
      }
      const sent = /* @__PURE__ */ new Map();
      async function issueLink(email, next) {
        const now = Date.now();
        await clearExpired.run(now);
        for (const [key, record2] of sent) if (record2.end <= now) sent.delete(key);
        const guest = await db.prepare("SELECT id FROM guests WHERE email=?").get(email);
        if (!guest) return;
        const record = sent.get(guest.id) || { count: 0, last: 0, end: now + 36e5 };
        if (record.count >= 3 || now - record.last < 6e4) return;
        sent.set(guest.id, { ...record, last: now, count: record.count + 1 });
        const token = randomBytes2(32).toString("hex");
        const fingerprint = digest(token);
        await db.prepare("INSERT INTO password_resets(guest_id, digest, expires) VALUES(?,?,?) ON CONFLICT(guest_id) DO UPDATE SET digest=excluded.digest, expires=excluded.expires").run(guest.id, fingerprint, now + lifetime);
        const link = new URL("/reset-password.html", delivery.origin);
        if (next === "booking" || next === "review") link.searchParams.set("next", next);
        link.hash = token;
        const text = [
          "Hotel Dewawa",
          "",
          "Use this private link to choose a new guest password. It expires in 15 minutes.",
          link.href,
          "",
          "If you did not request a reset, ignore this email. Your password has not changed.",
          "Never share this link, even with hotel staff."
        ].join("\n");
        try {
          await delivery.send(email, text);
        } catch {
          await db.prepare("DELETE FROM password_resets WHERE digest=?").run(fingerprint);
          console.error("Password reset delivery failed. Check your email settings and connection.");
        }
      }
      async function handleRecovery(req, res, route, form) {
        if (route === "/api/forgot-password") {
          await limitAttempts(req, "reset-mail", 10);
          const email = field(form.email, "email", 254, true).toLowerCase();
          check(emailPattern.test(email), "Enter a valid email address.");
          check(delivery, "Password recovery is unavailable right now. Please contact reception.", 503);
          json(res, { ok: true, preview: delivery.preview }, 202);
          defer(issueLink(email, form.next).catch(() => {
            console.error("Could not prepare the password reset email.");
          }));
          return;
        }
        await limitAttempts(req, "reset-token");
        check(typeof form.token === "string" && /^[a-f0-9]{64}$/.test(form.token), invalidLink, 410);
        const fingerprint = digest(form.token);
        const guest = await db.prepare("SELECT g.id,g.password_hash,g.salt FROM password_resets r JOIN guests g ON g.id=r.guest_id WHERE r.digest=? AND r.expires>?").get(fingerprint, Date.now());
        check(guest, invalidLink, 410);
        if (route === "/api/reset-password/check") return json(res, { ok: true });
        validPassword(form.password);
        check(form.password === form.confirm, "The passwords do not match.");
        const previous = await hashPassword(form.password, guest.salt);
        check(!timingSafeEqual(previous, guest.password_hash), "Choose a different password from your current one.");
        const salt = randomBytes2(16).toString("hex");
        const hash = await hashPassword(form.password, salt);
        await db.transaction(async () => {
          const consumed = await db.prepare("DELETE FROM password_resets WHERE guest_id=? AND digest=? AND expires>?").run(guest.id, fingerprint, Date.now());
          check(consumed.changes === 1, invalidLink, 410);
          const changed = await db.prepare("UPDATE guests SET salt=?,password_hash=? WHERE id=? AND salt=?").run(salt, hash, guest.id, guest.salt);
          check(changed.changes === 1, invalidLink, 410);
          await db.prepare("DELETE FROM sessions WHERE guest_id=?").run(guest.id);
        });
        return json(res, { ok: true });
      }
      handleRecovery.enabled = !!delivery;
      return handleRecovery;
    };
    if (require.main === module2) {
      async function verifyMail() {
        const dataDir = process.env.DEWAWA_DATA || path2.join(require("node:os").homedir(), ".hotel-dewawa");
        const delivery = setupDelivery(dataDir, process.env.PORT || 3100);
        if (!delivery?.verify) throw new Error("Missing email settings");
        await delivery.verify();
        console.log("Email sign-in succeeded. Password reset links will open at " + delivery.origin);
      }
      verifyMail().catch(() => {
        console.error("Email sign-in failed. Check mail.env, your app password and your connection. Run npm ci in login first.");
        process.exitCode = 1;
      });
    }
  }
});

// login/application.js
var require_application = __commonJS({
  "login/application.js"(exports2, module2) {
    var { randomBytes: randomBytes2, createHash, scrypt, timingSafeEqual } = require("node:crypto");
    var derive = require("node:util").promisify(scrypt);
    module2.exports = async function createApp({ db, dataDir, port, setupCode, localHttp = !db.hosted, defer = (task) => void task }) {
      await require_schema()(db);
      function check(test, message, status = 400) {
        if (!test) throw Object.assign(new Error(message), { status, hotelError: true });
      }
      function field(value, label, limit, required = false) {
        check(typeof value === "string", "Check the " + label + " field.");
        const clean = value.trim();
        check(!required || clean.length, "Enter your " + label + ".");
        check(clean.length <= limit, "Please shorten your " + label + ".");
        return clean;
      }
      function json(res, value, status = 200) {
        res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
        res.end(JSON.stringify(value));
      }
      async function readForm(req, limit) {
        check(req.headers["content-type"]?.split(";")[0] === "application/json", "Expected a JSON form.", 415);
        if (db.hosted && req.body !== void 0) {
          const data2 = req.body;
          check(data2 && typeof data2 === "object" && !Array.isArray(data2) && !Buffer.isBuffer(data2), "Please check the form.");
          check(Buffer.byteLength(JSON.stringify(data2)) <= limit, "The form is too large.", 413);
          return data2;
        }
        const chunks = [];
        let size = 0;
        for await (const chunk of req) {
          size += chunk.length;
          check(size <= limit, "The form is too large. Check the photo or text length.", 413);
          chunks.push(chunk);
        }
        let data;
        try {
          data = JSON.parse(Buffer.concat(chunks).toString());
        } catch {
        }
        check(data && typeof data === "object" && !Array.isArray(data), "Please check the form.");
        return data;
      }
      function hashPassword(password, salt) {
        return derive(password, salt, 64, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 });
      }
      function validPassword(value) {
        check(
          typeof value === "string" && value.trim().length >= 10 && value.length <= 128,
          "Use a password with 10 to 128 characters."
        );
      }
      async function limitAttempts(req, group = "account", maximum = 25) {
        const ip = !localHttp ? req.headers["x-forwarded-for"]?.split(",")[0].trim() : req.socket.remoteAddress;
        const bucket = digest(group + ":" + (ip || "unknown"));
        const now = Date.now();
        const row = await db.prepare(`INSERT INTO request_limits(bucket,hits,expires) VALUES(?,1,?)
            ON CONFLICT(bucket) DO UPDATE SET
                hits=CASE WHEN expires<=? THEN 1 ELSE hits+1 END,
                expires=CASE WHEN expires<=? THEN excluded.expires ELSE expires END
            RETURNING hits`).get(bucket, now + 6e5, now, now);
        if (Math.random() < 0.02) await db.prepare("DELETE FROM request_limits WHERE expires<=?").run(now);
        check(row.hits <= maximum, "Please wait ten minutes before trying again.", 429);
      }
      const digest = (token) => createHash("sha256").update(token).digest("hex");
      function sessionId(req) {
        const cookie2 = /(?:^|;\s*)dewawa_guest=([a-f0-9]{64})(?:;|$)/.exec(req.headers.cookie || "");
        return cookie2 ? digest(cookie2[1]) : "";
      }
      async function userId(req) {
        return (await db.prepare("SELECT guest_id FROM sessions WHERE digest = ? AND expires > ?").get(sessionId(req), Date.now()))?.guest_id;
      }
      const secureCookie = (req) => !localHttp || req.socket.encrypted || req.headers["x-forwarded-proto"] === "https";
      function cookie(req, res, value, duration) {
        const secure = secureCookie(req);
        res.setHeader("Set-Cookie", "dewawa_guest=" + value + "; Path=/; HttpOnly; SameSite=Lax" + (secure ? "; Secure" : "") + (duration === void 0 ? "" : "; Max-Age=" + duration));
      }
      async function signIn(req, res, id, remember = false) {
        const token = randomBytes2(32).toString("hex");
        const seconds = remember ? 30 * 86400 : 12 * 3600;
        await db.prepare("DELETE FROM sessions WHERE digest = ? OR expires <= ?").run(sessionId(req), Date.now());
        await db.prepare("INSERT INTO sessions VALUES (?, ?, ?)").run(digest(token), id, Date.now() + seconds * 1e3);
        cookie(req, res, token, remember ? seconds : void 0);
        await hotel.endVisit(req, res, id);
      }
      async function account(id) {
        const guest = await db.prepare("SELECT name, email, location, phone, joined, photo FROM guests WHERE id = ?").get(id);
        const reviews = await db.prepare(`SELECT id, rating, message, share, created FROM feedback
            WHERE guest_id = ? ORDER BY created DESC, id DESC`).all(id);
        return { guest, reviews };
      }
      async function publicReview(req) {
        const params = new URL(req.url, "http://localhost").searchParams;
        const total = (await db.prepare("SELECT count(*) AS n FROM feedback WHERE share=1").get()).n;
        if (!total) return { total: 0, page: 0, review: null };
        let page = Number(params.get("page"));
        const target = Number(params.get("review"));
        if (Number.isSafeInteger(target) && target > 0) {
          const position = await db.prepare(`
                SELECT count(*) AS n FROM feedback WHERE share=1 AND id >= ?
                HAVING min(id)=?
            `).get(target, target);
          page = position?.n || 1;
        }
        if (!Number.isSafeInteger(page) || page < 1 || page > total) page = 1;
        const row = await db.prepare(`
            SELECT f.id, f.rating, f.message, g.name, g.photo
            FROM feedback f JOIN guests g ON g.id = f.guest_id
            WHERE f.share=1 ORDER BY f.id DESC LIMIT 1 OFFSET ?
        `).get(page - 1);
        return {
          total,
          page,
          review: {
            id: row.id,
            firstName: row.name.trim().split(/\s+/)[0],
            photo: row.photo,
            rating: row.rating,
            message: row.message
          }
        };
      }
      const hotel = await require_hotel()({ db, setupCode, secureCookie, limitAttempts, check, field, json, userId, digest, validPassword, hashPassword });
      const recovery = require_password_reset()({
        db,
        dataDir,
        port,
        check,
        field,
        json,
        digest,
        validPassword,
        hashPassword,
        limitAttempts,
        defer
      });
      async function api(req, res, route) {
        if (route === "/api/paystack/webhook" && hotel.webhook) return hotel.webhook(req, res);
        const method = req.method;
        if (method === "GET" && route === "/api/reviews") {
          return json(res, await publicReview(req));
        }
        if (method === "GET" && route === "/api/session") {
          const id2 = await userId(req);
          const guest = id2 ? await db.prepare("SELECT name, photo FROM guests WHERE id=?").get(id2) : null;
          return json(res, { guest, recoveryEnabled: recovery.enabled });
        }
        if (method !== "GET") {
          check(
            !req.headers["sec-fetch-site"] || req.headers["sec-fetch-site"] === "same-origin",
            "Open the guest login in the same browser tab.",
            403
          );
          check(req.headers["x-dewawa"] === "guest", "Please reload the page.", 403);
        }
        const roomUpdate = method === "PUT" && /^\/api\/admin\/rooms\/[a-z]+\/photo$/.test(route);
        if (roomUpdate) await hotel.requireAdmin(req);
        const profileUpdate = method === "PUT" && route === "/api/profile";
        if (profileUpdate) check(await userId(req), "Please sign in again.", 401);
        const form = method === "GET" ? {} : await readForm(req, roomUpdate ? 105e4 : profileUpdate ? 56e4 : 8192);
        if (method === "POST" && ["/api/forgot-password", "/api/reset-password/check", "/api/reset-password"].includes(route)) {
          return recovery(req, res, route, form);
        }
        if (/^\/api\/(hotel|room-photos|availability|bookings|contact|admin)(?:\/|$)/.test(route)) {
          return hotel(req, res, route, form);
        }
        if (method === "POST" && ["/api/register", "/api/login"].includes(route)) {
          await limitAttempts(req);
          const email = field(form.email, "email", 254, true).toLowerCase();
          check(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email), "Enter a valid email address.");
          if (route === "/api/register") {
            const name = field(form.name, "name", 70, true);
            validPassword(form.password);
            const salt = randomBytes2(16).toString("hex");
            const hash = await hashPassword(form.password, salt);
            await db.transaction(async () => {
              const insert = await db.prepare(`INSERT OR IGNORE INTO guests(name,email,salt,password_hash,joined)
                        VALUES (?, ?, ?, ?, ?)`).run(name, email, salt, hash, Date.now());
              check(insert.changes, "An account with that email already exists. Please sign in.", 409);
              await signIn(req, res, insert.lastInsertRowid);
            });
          } else {
            const existing = await db.prepare("SELECT id, password_hash, salt FROM guests WHERE email = ?").get(email);
            const invalid = "The email or password is incorrect.";
            check(typeof form.password === "string" && form.password.length <= 128, invalid, 401);
            const hash = await hashPassword(form.password, existing?.salt || randomBytes2(16).toString("hex"));
            check(existing && timingSafeEqual(existing.password_hash, hash), invalid, 401);
            await db.transaction(async () => {
              check(await db.prepare("SELECT 1 FROM guests WHERE id = ? AND salt = ?").get(existing.id, existing.salt), invalid, 401);
              await signIn(req, res, existing.id, form.remember === true);
            });
          }
          return json(res, { ok: true });
        }
        if (route === "/api/logout" && method === "POST") {
          await db.prepare("DELETE FROM sessions WHERE digest = ?").run(sessionId(req));
          cookie(req, res, "", 0);
          await hotel.endVisit(req, res);
          return json(res, { ok: true });
        }
        const id = await userId(req);
        check(id, "Your session has ended. Please sign in again.", 401);
        if (method === "GET" && route === "/api/me") return json(res, await account(id));
        if (method === "DELETE" && route === "/api/account") {
          await limitAttempts(req);
          check(form.confirm === true, "Confirm that you want to delete your account.");
          check(
            typeof form.current === "string" && form.current.length > 0 && form.current.length <= 128,
            "Enter your current password."
          );
          const guest = await db.prepare("SELECT salt, password_hash FROM guests WHERE id=?").get(id);
          const hash = await hashPassword(form.current, guest.salt);
          check(timingSafeEqual(guest.password_hash, hash), "Your current password is incorrect.");
          const deleted = await db.prepare(`DELETE FROM guests WHERE id=? AND salt=? AND EXISTS (
                SELECT 1 FROM sessions WHERE guest_id=guests.id AND digest=? AND expires>?
            )`).run(id, guest.salt, sessionId(req), Date.now());
          check(deleted.changes === 1, "Please sign in again.", 401);
          cookie(req, res, "", 0);
          await hotel.endVisit(req, res);
          return json(res, { ok: true });
        }
        if (profileUpdate) {
          const name = field(form.name, "name", 70, true);
          const location = field(form.location, "location", 80);
          const phone = field(form.phone, "phone number", 30);
          check(!phone || /^\+?[\d(). -]+$/.test(phone) && phone.replace(/\D/g, "").length >= 5, "Enter a valid phone number.");
          const photo = field(form.photo, "photo", 5e5);
          if (photo) {
            check(/^data:image\/jpeg;base64,\/9j\/[0-9a-zA-Z+/]+=*$/.test(photo), "Choose another photo.");
            const jpeg = Buffer.from(photo.split(",")[1], "base64");
            check(jpeg.length >= 100 && jpeg.at(-2) === 255 && jpeg.at(-1) === 217, "Choose another photo.");
          }
          await db.prepare("UPDATE guests SET name=?, location=?, phone=?, photo=? WHERE id=?").run(name, location, phone, photo, id);
        } else if (method === "PUT" && route === "/api/password") {
          await limitAttempts(req);
          validPassword(form.password);
          check(typeof form.current === "string" && form.current.length <= 128, "Enter your current password.");
          const guest = await db.prepare("SELECT password_hash, salt FROM guests WHERE id = ?").get(id);
          const old = await hashPassword(form.current, guest.salt);
          check(timingSafeEqual(guest.password_hash, old), "Your current password is incorrect.");
          check(form.password !== form.current, "Choose a different new password.");
          const salt = randomBytes2(16).toString("hex");
          const hash = await hashPassword(form.password, salt);
          check(await userId(req) === id, "Please sign in again.", 401);
          await db.transaction(async () => {
            const changed = await db.prepare("UPDATE guests SET salt=?, password_hash=? WHERE id=? AND salt=?").run(salt, hash, id, guest.salt);
            check(changed.changes === 1, "Please sign in again.", 401);
            await db.prepare("DELETE FROM password_resets WHERE guest_id=?").run(id);
            await db.prepare("DELETE FROM sessions WHERE guest_id=?").run(id);
            await signIn(req, res, id);
          });
        } else if (route === "/api/feedback" && method === "POST" || /^\/api\/feedback\/\d+$/.test(route) && ["PUT", "DELETE"].includes(method)) {
          const reviewId = Number(route.split("/")[3]);
          const missing = "That review is no longer available. Refresh the page.";
          if (method === "DELETE") {
            const result = await db.prepare("DELETE FROM feedback WHERE id=? AND guest_id=?").run(reviewId, id);
            check(result.changes, missing, 404);
          } else {
            const rating = form.rating;
            check(Number.isInteger(rating) && rating >= 1 && rating <= 5, "Choose a star rating.");
            const message = field(form.message, "feedback", 1e3, true);
            const share = form.share === true ? 1 : 0;
            if (method === "POST") {
              await db.prepare("INSERT INTO feedback(guest_id,rating,message,share,created) VALUES(?,?,?,?,?)").run(id, rating, message, share, Date.now());
            } else {
              const result = await db.prepare("UPDATE feedback SET rating=?, message=?, share=? WHERE id=? AND guest_id=?").run(rating, message, share, reviewId, id);
              check(result.changes, missing, 404);
            }
          }
        } else {
          check(false, "Page not found.", 404);
        }
        return json(res, await account(id));
      }
      return { handle: api, check, json, userId, onStart: hotel.onStart };
    };
  }
});

// login/turso-link.js
var require_turso_link = __commonJS({
  "login/turso-link.js"(exports2, module2) {
    var { database } = require_database();
    var createApp = require_application();
    function validateUrl2(url) {
      if (!url || !/^(libsql|https):\/\/[a-z0-9.-]+\.turso\.io\/?$/i.test(url)) {
        throw new Error("Invalid Turso URL");
      }
      return url;
    }
    async function connectTurso2({ url, authToken, setupCode, localHttp = false, defer, onCheck }) {
      validateUrl2(url);
      if (!authToken || !setupCode || setupCode.length < 24 || setupCode.length > 60) {
        throw new Error("Missing demo configuration");
      }
      const { createClient } = require("@libsql/client/http");
      const client = createClient({ url, authToken });
      try {
        if (localHttp) {
          onCheck?.("connection");
          await client.execute("SELECT 1");
          onCheck?.("tables");
        }
        const db = database(client, true);
        const app = await createApp({ db, setupCode, localHttp, defer });
        if (localHttp) {
          onCheck?.("read");
          const hotel = await db.prepare("SELECT id FROM hotel WHERE id=1").get();
          if (!hotel) throw new Error("Hotel settings unavailable");
          onCheck?.("write");
          await db.prepare("UPDATE hotel_state SET revision=revision WHERE 1=0").run();
        }
        return { ...app, close: () => client.close() };
      } catch (error) {
        client.close();
        throw error;
      }
    }
    module2.exports = { connectTurso: connectTurso2, validateUrl: validateUrl2 };
  }
});

// login/turso-check.js
var require_turso_check = __commonJS({
  "login/turso-check.js"(exports2, module2) {
    function cleanToken2(input) {
      const token = input.trim().replace(/^(?:export\s+)?TURSO_AUTH_TOKEN\s*=\s*/i, "").replace(/^(['"])(.*)\1$/, "$2").replace(/^Bearer\s+/i, "").trim();
      if (!token) throw new Error("Empty token");
      if (!/^[\x21-\x7e]+$/.test(token) || /['"]/.test(token) || /^(?:libsql|https?):\/\//i.test(token)) {
        throw new Error("Invalid token paste");
      }
      return token;
    }
    function diagnose2(error) {
      const seen = /* @__PURE__ */ new Set();
      const codes = /* @__PURE__ */ new Set();
      let status;
      function collect(err) {
        if (!err || seen.has(err) || seen.size >= 20) return;
        seen.add(err);
        codes.add(err.code);
        if (Number.isInteger(err.status)) status ??= err.status;
        collect(err.cause);
        if (Array.isArray(err.errors)) err.errors.forEach(collect);
      }
      collect(error);
      const has = (...values) => values.some((code) => codes.has(code));
      const messages = Array.from(seen, (e) => e.message).join(" ");
      if (error?.name === "AbortError") return ["CANCELLED", "Connection cancelled."];
      if (has("MODULE_NOT_FOUND")) return ["INSTALL", "Run npm.cmd install --prefix .\\login --save-exact @libsql/client@0.18.0 from the Hotel Dewawa folder."];
      if (has("EADDRINUSE")) return ["PORT", "Stop the old server in its terminal with Ctrl+C, then retry."];
      if (has("EACCES", "EPERM", "EROFS")) return ["LOCAL-ACCESS", "Check Windows permissions for the project and your private .hotel-dewawa folder."];
      if (has("ENOTFOUND", "EAI_AGAIN", "EAI_FAIL")) return ["DNS", "Windows could not find the database host. Verify the URL in Turso and try another network."];
      if (has("UND_ERR_CONNECT_TIMEOUT", "UND_ERR_HEADERS_TIMEOUT", "ETIMEDOUT", "ESOCKETTIMEDOUT")) return ["TIMEOUT", "The database did not respond in time. Retry or switch to a mobile hotspot."];
      if (has("ENETUNREACH", "EHOSTUNREACH", "ECONNREFUSED", "ECONNRESET", "UND_ERR_SOCKET", "EPIPE")) return ["NETWORK", "The connection failed or was interrupted. Check your network or try a mobile hotspot."];
      if (Array.from(codes).some((code) => /CERT|TLS|SSL|SELF_SIGNED|UNABLE_TO_VERIFY/.test(code))) {
        return ["TLS", "Check the Windows date and time and trusted certificates. Keep TLS verification enabled."];
      }
      switch (error?.message) {
        case "Invalid Turso URL":
          return ["URL", "Use the libsql:// database URL from the Turso Connect section."];
        case "Interactive terminal required":
          return ["TERMINAL", "Run the command in the VS Code terminal."];
        case "Private folder inside project":
        case "Invalid setup file":
          return ["SETUP-FILE", "Check the private setup file in your home folder."];
        case "Empty token":
          return ["EMPTY", "Nothing was entered. Paste your database token at the hidden prompt before pressing Enter."];
        case "Invalid token paste":
          return ["PASTE", "Copy only the database token and paste it once at the hidden prompt."];
        case "Missing demo configuration":
          return ["CONFIG", "Check the database token and separate admin setup code."];
        case "Use an empty, dedicated database for Hotel Dewawa.":
          return ["OTHER-TABLES", "This database contains other tables. Choose an empty demo database. Keep the existing data."];
        case "Enable foreign key enforcement on the demo database.":
          return ["FOREIGN-KEYS", "Enable foreign key enforcement on the demo database."];
        case "Hotel settings unavailable":
          return ["SETTINGS", "The database is missing the hotel settings row."];
      }
      if (has("SQLITE_READONLY", "SQLITE_AUTH", "SQLITE_PERM") || /read.?only|write permission|not authorized to (write|execute)/i.test(messages)) {
        return ["WRITE-ACCESS", "Use a read/write database token for hotel-dewawa."];
      }
      if (status === 401 || status === 403 || /\b(401|403|unauthorized|forbidden|invalid jwt|authentication failed)\b/i.test(messages)) {
        return ["ACCESS", "Turso denied access. Use a new read/write database token from hotel-dewawa, then retry."];
      }
      if (status === 404) return ["HTTP-404", "Check that the database exists and the URL matches its Connect section."];
      if (status === 429) return ["HTTP-429", "Wait a minute and check your Turso usage limits before retrying."];
      if (status >= 500 && status <= 599) return ["HTTP-5XX", "The database service or a gateway failed. Wait a minute and retry."];
      if (status >= 400 && status <= 499) return ["HTTP-4XX", "Check the database URL and token in the Turso Connect section."];
      if (has("SQLITE_BUSY", "SQLITE_LOCKED") || /database is locked/i.test(messages)) return ["BUSY", "The database is busy. Wait a moment and retry."];
      if (/transaction.*(timed out|timeout|expired)/i.test(messages)) return ["TRANSACTION-TIMEOUT", "Retry setup on a stable connection."];
      if (has("HRANA_PROTO_ERROR", "HRANA_CLOSED_ERROR", "PROTOCOL_VERSION_ERROR")) return ["PROTOCOL", "The database connection closed or returned an unexpected response."];
      if (has("SQL_PARSE_ERROR")) return ["SQL-PARSE", "The libSQL server could not parse the database query."];
      if (has("SQLITE_ERROR", "SQLITE_UNKNOWN", "SQLITE_CONSTRAINT") || /SQLITE_/.test(messages)) return ["SQL", "The database could not complete the SQL operation. Keep the existing tables."];
      if (/fetch failed/i.test(messages)) return ["FETCH", "The network request failed. Try a different network."];
      return ["UNKNOWN", "Share only this diagnostic line for help."];
    }
    module2.exports = { cleanToken: cleanToken2, diagnose: diagnose2 };
  }
});

// login/site.js
var require_site = __commonJS({
  "login/site.js"(exports2, module2) {
    var http = require("node:http");
    var path2 = require("node:path");
    var fs2 = require("node:fs");
    var { once } = require("node:events");
    async function serveSite2({ check, json, handle, userId }, port) {
      const publicDir = path2.join(__dirname, "public");
      const siteDir = path2.join(__dirname, "..");
      const types = {
        ".html": "text/html; charset=utf-8",
        ".js": "text/javascript; charset=utf-8",
        ".css": "text/css; charset=utf-8",
        ".jpg": "image/jpeg",
        ".jpeg": "image/jpeg",
        ".png": "image/png",
        ".webp": "image/webp",
        ".svg": "image/svg+xml",
        ".woff2": "font/woff2"
      };
      const files = /* @__PURE__ */ new Map();
      for (const name of ["css/theme.css", "js/theme.js", "index.html", "css/style.css", "css/account.css", "js/script.js", "js/account.js", "css/stay.css", "js/stay.js", "js/messages.js"]) {
        files.set("/" + name, path2.join(siteDir, name));
      }
      for (const name of ["login.html", "login.css", "login.js", "dashboard.html", "dashboard.css", "dashboard.js", "icons.svg", "checkout.html", "checkout.js"]) {
        files.set("/" + name, path2.join(publicDir, name));
      }
      files.set("/reset-password.html", path2.join(publicDir, "login.html"));
      const adminDir = path2.join(siteDir, fs2.existsSync(path2.join(siteDir, "admin")) ? "admin" : "Admin");
      for (const name of ["admin.html", "admin.css", "admin.js"]) {
        files.set("/" + name, path2.join(adminDir, name));
      }
      if (!fs2.existsSync(files.get("/admin.html")) && fs2.existsSync(path2.join(adminDir, "login.html"))) {
        files.set("/admin.html", path2.join(adminDir, "login.html"));
        files.set("/Admin/login.html", path2.join(adminDir, "login.html"));
      }
      function addAssets(directory, urlPrefix, extensions) {
        if (!fs2.existsSync(directory)) return;
        for (const item of fs2.readdirSync(directory, { withFileTypes: true })) {
          const extension = path2.extname(item.name).toLowerCase();
          if (item.isFile() && extensions.includes(extension)) {
            files.set(urlPrefix + encodeURIComponent(item.name), path2.join(directory, item.name));
          }
        }
      }
      const pictures = [".jpg", ".jpeg", ".png", ".webp", ".svg"];
      addAssets(path2.join(siteDir, "images"), "/images/", pictures);
      addAssets(path2.join(publicDir, "fonts"), "/fonts/", [".woff2"]);
      addAssets(path2.join(siteDir, "fonts"), "/fonts/", [".woff2"]);
      files.set("/images/login-bg.jpg", path2.join(publicDir, "images", "login-bg.jpg"));
      function redirect(res, location) {
        res.writeHead(303, { Location: location });
        res.end();
      }
      const server = http.createServer(async (req, res) => {
        res.setHeader("Cache-Control", "no-store");
        res.setHeader("X-Content-Type-Options", "nosniff");
        res.setHeader("Referrer-Policy", "same-origin");
        res.setHeader("Content-Security-Policy", "default-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'");
        try {
          const url = new URL(req.url, "http://localhost");
          const route = url.pathname;
          if (route === "/checkout.html") return redirect(res, "/index.html#my-bookings");
          if (route.startsWith("/api/")) return await handle(req, res, route);
          check(["GET", "HEAD"].includes(req.method), "Method not allowed.", 405);
          if (route === "/admin" || route === "/admin/") return redirect(res, "/admin.html");
          if (route === "/dashboard.html" && !await userId(req)) return redirect(res, "/login.html");
          if (route === "/login.html" && await userId(req)) {
            if (url.searchParams.get("next") === "booking") return redirect(res, "/index.html#booking");
            return redirect(res, url.searchParams.get("next") === "review" ? "/dashboard.html#write" : "/index.html");
          }
          const file = files.get(route === "/" ? "/index.html" : route);
          check(file && fs2.existsSync(file), "Page not found.", 404);
          if (route === "/" || route === "/index.html") {
            res.setHeader("Content-Security-Policy", "default-src 'self'; img-src 'self' data:; font-src 'self' https://cdn.jsdelivr.net https://cdnjs.cloudflare.com; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'");
          }
          const content = await fs2.promises.readFile(file);
          res.writeHead(200, { "Content-Type": types[path2.extname(file).toLowerCase()] });
          res.end(content);
        } catch (error) {
          if (res.headersSent) return;
          if (!error.hotelError) console.error("Request failed. Check the server and database connection.");
          json(
            res,
            { error: error.hotelError ? error.message : "Something went wrong. Please try again." },
            error.hotelError ? error.status : 500
          );
        }
      });
      server.listen(port, "127.0.0.1");
      await once(server, "listening");
      console.log("Hotel Dewawa is running at http://localhost:" + server.address().port);
      return server;
    }
    module2.exports = { serveSite: serveSite2 };
  }
});

// login/turso.cjs
var fs = require("node:fs");
var path = require("node:path");
var { homedir } = require("node:os");
var { randomBytes } = require("node:crypto");
var { createInterface } = require("node:readline/promises");
var { Writable } = require("node:stream");
var { connectTurso, validateUrl } = require_turso_link();
var { cleanToken, diagnose } = require_turso_check();
var { serveSite } = require_site();
var defaultUrl = "libsql://hotel-dewawa-jemi440.aws-us-east-1.turso.io";
async function readToken() {
  if (process.env.TURSO_AUTH_TOKEN) return process.env.TURSO_AUTH_TOKEN.trim();
  if (!process.stdin.isTTY || !process.stdout.isTTY) throw new Error("Interactive terminal required");
  const silent = new Writable({ write(chunk, encoding, done) {
    done();
  } });
  const prompt = createInterface({ input: process.stdin, output: silent, terminal: true, historySize: 0 });
  const cancel = new AbortController();
  prompt.once("SIGINT", () => cancel.abort());
  prompt.once("close", () => cancel.abort());
  try {
    process.stdout.write("Paste your Turso token (hidden), then press Enter: ");
    return (await prompt.question("", { signal: cancel.signal })).trim();
  } finally {
    prompt.close();
    process.stdout.write("\n");
  }
}
function adminSetup() {
  const configured = process.env.DEWAWA_ADMIN_SETUP_CODE?.trim();
  if (configured) return { code: configured };
  const directory = path.join(homedir(), ".hotel-dewawa");
  const file = path.join(directory, "turso-setup.txt");
  if (path.relative(path.resolve(__dirname, ".."), file).split(path.sep)[0] !== "..") {
    throw new Error("Private folder inside project");
  }
  fs.mkdirSync(directory, { recursive: true, mode: 448 });
  try {
    fs.writeFileSync(file, randomBytes(24).toString("hex") + "\n", { flag: "wx", mode: 384 });
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
  }
  const code = fs.readFileSync(file, "utf8").trim();
  if (!/^[0-9a-f]{48}$/.test(code)) throw new Error("Invalid setup file");
  return { code, file };
}
async function start() {
  let app;
  let stage = "startup";
  function onCheck(name) {
    stage = name;
    if (name === "connection") console.log("Checking the connection to Turso...");
    if (name === "tables") console.log("Connected. Checking Hotel Dewawa tables...");
    if (name === "write") console.log("Read check passed. Checking write access...");
  }
  try {
    if (Number(process.versions.node.split(".")[0]) < 24) {
      console.error("Use Node.js 24 or later.");
      process.exitCode = 1;
      return;
    }
    if (!fs.existsSync(path.join(__dirname, "..", "index.html")) || !fs.existsSync(path.join(__dirname, "public", "login.html"))) {
      console.error("Save turso.cjs next to server.js in the original Hotel Dewawa login folder.");
      process.exitCode = 1;
      return;
    }
    require("@libsql/client/http");
    const url = validateUrl((process.env.TURSO_DATABASE_URL || defaultUrl).trim());
    console.log("Hotel Dewawa will use " + url);
    stage = "token";
    const authToken = cleanToken(await readToken());
    stage = "setup-file";
    const setup = adminSetup();
    stage = "client";
    app = await connectTurso({ url, authToken, setupCode: setup.code, localHttp: true, onCheck });
    stage = "local-server";
    const server = await serveSite(app, Number(process.env.PORT || 3100));
    server.once("close", app.close);
    console.log("Turso connected. Hotel tables are ready.");
    if (setup.file) console.log("Private admin setup code file: " + setup.file);
    console.log("Use test accounts only. Press Ctrl+C to stop.");
    return server;
  } catch (error) {
    app?.close();
    const [code, hint] = diagnose(error);
    console.error("[Dewawa " + stage + "/" + code + "] " + hint);
    process.exitCode = 1;
  }
}
module.exports = { start, connectTurso };
if (require.main === module) start();