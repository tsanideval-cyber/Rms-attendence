const express = require('express');
const path = require('path');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const cookieParser = require('cookie-parser');
const { Pool } = require('pg');

// ---- Single-owner admin lock (checked ONLY on the backend) ----
const ADMIN_EMAIL = 'tsanideval@gmail.com';
const ADMIN_PASS = '990597';
const SECRET = process.env.JWT_SECRET || 'rms-attendance-change-this-secret';
const PROD = process.env.NODE_ENV === 'production' || !!process.env.RENDER;
const DEFAULT_RATE = 58.33;

if (!process.env.DATABASE_URL) {
  console.error('DATABASE_URL environment variable is required.');
  process.exit(1);
}

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: false }
});

const convertPlaceholders = sql => {
  let index = 0;
  return sql.replace(/\?/g, () => '$' + (++index));
};

const db = {
  all: async (sql, params = []) => {
    const result = await pool.query(convertPlaceholders(sql), params);
    return result.rows;
  },
  run: async (sql, params = []) => {
    await pool.query(convertPlaceholders(sql), params);
  }
};

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '5mb' }));
app.use(cookieParser());

// ---- Database initialization & safe migrations ----
async function initDb() {
  await db.run(`CREATE TABLE IF NOT EXISTS users (
    id SERIAL PRIMARY KEY,
    emp_id TEXT UNIQUE NOT NULL,
    name TEXT NOT NULL,
    email TEXT UNIQUE NOT NULL,
    pass_hash TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'Pending Approval',
    rate NUMERIC(10,2) NOT NULL DEFAULT ${DEFAULT_RATE},
    advance NUMERIC(10,2) NOT NULL DEFAULT 0,
    device_id TEXT DEFAULT '',
    created_at TEXT NOT NULL
  )`);

  await db.run(`CREATE TABLE IF NOT EXISTS shifts (
    id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL,
    in_date TEXT NOT NULL,
    in_time TEXT NOT NULL DEFAULT '',
    out_date TEXT NOT NULL DEFAULT '',
    out_time TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL,
    hours NUMERIC(10,4) NOT NULL DEFAULT 0,
    rate NUMERIC(10,2) NOT NULL DEFAULT 0,
    earnings NUMERIC(10,2) NOT NULL DEFAULT 0,
    selfie TEXT DEFAULT '',
    created_at TEXT NOT NULL,
    UNIQUE (user_id, in_date)
  )`);

  await db.run(`CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  )`);

  await db.run(`ALTER TABLE shifts ALTER COLUMN hours TYPE NUMERIC(10,4)`).catch(() => {});
  await db.run(`ALTER TABLE users ADD COLUMN IF NOT EXISTS advance NUMERIC(10,2) NOT NULL DEFAULT 0`).catch(() => {});
  await db.run(`ALTER TABLE users ADD COLUMN IF NOT EXISTS device_id TEXT DEFAULT ''`).catch(() => {});
  await db.run(`ALTER TABLE shifts ADD COLUMN IF NOT EXISTS selfie TEXT DEFAULT ''`).catch(() => {});
}

// ---- Helpers ----
const r2 = n => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const r4 = n => Math.round((Number(n) + Number.EPSILON) * 10000) / 10000;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^\d{1,2}:\d{2}(:\d{2})?$/;

const normTime = t => {
  const s = String(t || '').trim();
  const m = s.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?/);
  if (!m) return s;
  const hh = m[1].padStart(2, '0');
  const mm = m[2];
  const ss = (m[3] || '00').padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
};

const ts = (d, t) => {
  const [y, m, da] = d.split('-').map(Number);
  const [h, mi, s] = normTime(t).split(':').map(Number);
  return Date.UTC(y, m - 1, da, h, mi, s || 0);
};

function getDistanceMeters(lat1, lon1, lat2, lon2) {
  const R = 6371000;
  const toRad = deg => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) *
    Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return R * (2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
}

async function getWorkLocation() {
  const rows = await db.all('SELECT value FROM settings WHERE key = ?', ['work_location']);
  if (!rows.length) return null;
  try {
    return JSON.parse(rows[0].value);
  } catch {
    return null;
  }
}

const fixUser = u => u && {
  ...u,
  rate: Number(u.rate || DEFAULT_RATE),
  advance: Number(u.advance || 0),
  device_id: u.device_id || ''
};

const fixShift = s => ({
  ...s,
  hours: Number(s.hours || 0),
  rate: Number(s.rate || 0),
  earnings: Number(s.earnings || 0),
  selfie: s.selfie || ''
});

const lc = s => String(s || '').trim().toLowerCase();

function calcShift(b, rate) {
  const status = b.status;

  if (!['Present', 'Absent'].includes(status)) {
    return { error: 'Status must be Present or Absent' };
  }

  if (!DATE_RE.test(b.in_date || '')) {
    return { error: 'In Date is required' };
  }

  if (status === 'Absent') {
    return {
      status,
      in_date: b.in_date,
      in_time: '',
      out_date: '',
      out_time: '',
      hours: 0,
      earnings: 0
    };
  }

  const inT = normTime(b.in_time);
  const outT = normTime(b.out_time);

  if (
    !TIME_RE.test(inT) ||
    !DATE_RE.test(b.out_date || '') ||
    !TIME_RE.test(outT)
  ) {
    return {
      error: 'In Time, Out Date and Out Time are required for Present'
    };
  }

  const diff = ts(b.out_date, outT) - ts(b.in_date, inT);

  if (!(diff > 0)) {
    return { error: 'Out date and time must be after In date and time' };
  }

  const exactHours = diff / 3600000;
  const safeRate = Number(rate) || DEFAULT_RATE;

  return {
    status,
    in_date: b.in_date,
    in_time: inT,
    out_date: b.out_date,
    out_time: outT,
    hours: r4(exactHours),
    earnings: r2(exactHours * safeRate)
  };
}

function summarize(shifts, advance = 0) {
  const present = shifts.filter(s => s.status === 'Present');
  const gross = r2(shifts.reduce((a, s) => a + s.earnings, 0));
  const adv = r2(advance);

  return {
    present: present.length,
    absent: shifts.filter(s => s.status === 'Absent').length,
    hours: r4(present.reduce((a, s) => a + s.hours, 0)),
    earnings: gross,
    advance: adv,
    netPayable: r2(Math.max(0, gross - adv))
  };
}

function issueAuth(res, payload) {
  const token = jwt.sign(payload, SECRET, { expiresIn: '30d' });

  res.cookie('rms', token, {
    httpOnly: true,
    sameSite: PROD ? 'none' : 'lax',
    secure: PROD,
    maxAge: 30 * 864e5,
    path: '/'
  });

  return token;
}

const wrap = fn => (req, res, next) =>
  fn(req, res, next).catch(e => {
    console.error('API Error:', e);
    res.status(500).json({ error: e.message || 'Server error' });
  });

// ---- Auth middleware ----
function auth(req, res, next) {
  try {
    const authHdr = req.headers.authorization || '';
    const bearer = authHdr.startsWith('Bearer ') ? authHdr.slice(7).trim() : '';
    const token = bearer || (req.cookies && req.cookies.rms);
    if (!token) return res.status(401).json({ error: 'Not logged in' });
    req.auth = jwt.verify(token, SECRET);
    next();
  } catch {
    res.status(401).json({ error: 'Session expired, please login again' });
  }
}

function adminOnly(req, res, next) {
  if (req.auth.role === 'admin' && req.auth.email === ADMIN_EMAIL) {
    return next();
  }
  res.status(403).json({ error: 'Admin access only' });
}

const employeeOnly = wrap(async (req, res, next) => {
  if (req.auth.role !== 'employee') {
    return res.status(403).json({ error: 'Employee access only' });
  }

  const [u] = await db.all(
    'SELECT * FROM users WHERE id = ?',
    [req.auth.uid]
  );

  if (!u) {
    return res.status(401).json({ error: 'Account not found' });
  }

  req.user = fixUser(u);
  next();
});

// ---- Public auth routes ----
app.post('/api/register', wrap(async (req, res) => {
  const empId = String(req.body.empId || '').trim();
  const name = String(req.body.name || '').trim();
  const email = lc(req.body.email);
  const password = String(req.body.password || '');
  const deviceId = String(req.body.deviceId || '').trim();

  if (!empId || !name || !/^\d{10}@rms\.local$/.test(email)) {
    return res.status(400).json({
      error: 'Employee ID, full name and mandatory 10-digit mobile number are required'
    });
  }

  const aadhaarMatch = name.match(/AADHAAR:(\d{12})/);
  if (!aadhaarMatch) {
    return res.status(400).json({
      error: 'Mandatory 12-digit Aadhaar number is required'
    });
  }

  if (password.length < 6) {
    return res.status(400).json({
      error: 'Password must be at least 6 characters'
    });
  }

  if (email === ADMIN_EMAIL) {
    return res.status(403).json({
      error: 'This ID cannot be registered'
    });
  }

  const dup = await db.all(
    'SELECT id FROM users WHERE LOWER(emp_id) = LOWER(?) OR email = ?',
    [empId, email]
  );

  if (dup.length) {
    return res.status(409).json({
      error: 'Employee ID or Mobile Number already registered'
    });
  }

  await db.run(
    `INSERT INTO users
      (emp_id, name, email, pass_hash, status, rate, advance, device_id, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      empId,
      name,
      email,
      bcrypt.hashSync(password, 10),
      'Pending Approval',
      DEFAULT_RATE,
      0,
      deviceId,
      new Date().toISOString()
    ]
  );

  res.json({
    ok: true,
    message: 'Registered! Wait for admin approval.'
  });
}));

app.post('/api/login', wrap(async (req, res) => {
  const id = lc(req.body.identifier);
  const password = String(req.body.password || '');
  const deviceId = String(req.body.deviceId || '').trim();

  if (id === ADMIN_EMAIL) {
    if (password !== ADMIN_PASS) {
      return res.status(401).json({ error: 'Invalid admin email or PIN' });
    }

    const token = issueAuth(res, { role: 'admin', email: ADMIN_EMAIL });
    return res.json({ ok: true, role: 'admin', token });
  }

  const [u] = await db.all(
    'SELECT * FROM users WHERE LOWER(email) = ? OR LOWER(emp_id) = ?',
    [id, id]
  );

  if (!u || !bcrypt.compareSync(password, u.pass_hash)) {
    return res.status(401).json({ error: 'Invalid employee ID or password' });
  }

  if (deviceId) {
    if (u.device_id && u.device_id !== deviceId) {
      return res.status(403).json({
        error: 'Device locked! This account is bound to another phone. Contact Admin to unlock.'
      });
    }
    if (!u.device_id) {
      await db.run('UPDATE users SET device_id = ? WHERE id = ?', [deviceId, u.id]);
    }
  }

  const token = issueAuth(res, { role: 'employee', uid: u.id, deviceId });
  res.json({ ok: true, role: 'employee', token });
}));

app.post('/api/logout', (req, res) => {
  res.clearCookie('rms', { path: '/' });
  res.json({ ok: true });
});

// ---- Employee routes ----
const profile = u => ({
  role: 'employee',
  empId: u.emp_id,
  name: u.name,
  email: u.email,
  status: u.status,
  rate: u.rate,
  advance: u.advance
});

app.get('/api/me', auth, wrap(async (req, res) => {
  if (req.auth.role === 'admin') {
    return res.json({ role: 'admin', email: ADMIN_EMAIL });
  }

  const [u] = await db.all(
    'SELECT * FROM users WHERE id = ?',
    [req.auth.uid]
  );

  if (!u) {
    return res.status(401).json({ error: 'Account not found' });
  }

  res.json(profile(fixUser(u)));
}));

app.get('/api/shifts', auth, employeeOnly, wrap(async (req, res) => {
  const shifts = (
    await db.all(
      'SELECT * FROM shifts WHERE user_id = ? ORDER BY in_date DESC, id DESC',
      [req.user.id]
    )
  ).map(fixShift);

  const workLocation = await getWorkLocation();

  res.json({
    profile: profile(req.user),
    shifts,
    summary: summarize(shifts, req.user.advance),
    workLocation
  });
}));

app.post('/api/shifts', auth, employeeOnly, wrap(async (req, res) => {
  if (req.user.status !== 'Approved') {
    return res.status(403).json({
      error: 'Your account is not approved by Admin yet'
    });
  }

  const reqDevice = String(req.body.deviceId || '').trim();
  if (req.user.device_id && reqDevice && req.user.device_id !== reqDevice) {
    return res.status(403).json({
      error: 'Unauthorized phone! You can only submit attendance from your registered device.'
    });
  }

  const workLoc = await getWorkLocation();
  if (workLoc && workLoc.enabled) {
    const empLat = Number(req.body.lat);
    const empLng = Number(req.body.lng);
    if (!Number.isFinite(empLat) || !Number.isFinite(empLng)) {
      return res.status(400).json({
        error: 'GPS location is required. Please enable location permission and try again.'
      });
    }
    const dist = Math.round(getDistanceMeters(workLoc.lat, workLoc.lng, empLat, empLng));
    const maxRadius = Number(workLoc.radius) || 100;
    if (dist > maxRadius) {
      return res.status(403).json({
        error: `Wrong location! You are ${dist} meters away from the work site. Allowed range is ${maxRadius} meters.`
      });
    }
  }

  const c = calcShift(req.body, req.user.rate);

  if (c.error) {
    return res.status(400).json({ error: c.error });
  }

  if (c.status === 'Present') {
    const selfieData = String(req.body.selfie || '').trim();
    if (!selfieData.startsWith('data:image/')) {
      return res.status(400).json({
        error: 'Live selfie photo is required to mark Present attendance.'
      });
    }
  }

  const dup = await db.all(
    'SELECT id, status FROM shifts WHERE user_id = ? AND in_date = ?',
    [req.user.id, c.in_date]
  );

  if (dup.length) {
    const existingStatus = dup[0].status;
    return res.status(409).json({
      error: `Attendance (${existingStatus}) is already marked for ${c.in_date}. You cannot submit ${c.status} on the same date.`
    });
  }

  const selfieSafe = c.status === 'Present' ? String(req.body.selfie || '').slice(0, 600000) : '';

  await db.run(
    `INSERT INTO shifts
      (user_id, in_date, in_time, out_date, out_time, status,
       hours, rate, earnings, selfie, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      req.user.id,
      c.in_date,
      c.in_time,
      c.out_date,
      c.out_time,
      c.status,
      c.hours,
      Number(req.user.rate) || DEFAULT_RATE,
      c.earnings,
      selfieSafe,
      new Date().toISOString()
    ]
  );

  res.json({ ok: true });
}));

// ---- Admin routes ----
const admin = [auth, adminOnly];

// Admin Manual Attendance (For Workers Without Phone)
app.post('/api/admin/manual-shift', ...admin, wrap(async (req, res) => {
  const userId = Number(req.body.user_id);
  if (!userId) {
    return res.status(400).json({ error: 'Please select an employee first' });
  }

  const [u] = await db.all('SELECT * FROM users WHERE id = ?', [userId]);
  if (!u) {
    return res.status(404).json({ error: 'Employee not found' });
  }

  const emp = fixUser(u);
  const c = calcShift(req.body, emp.rate);
  if (c.error) {
    return res.status(400).json({ error: c.error });
  }

  const dup = await db.all(
    'SELECT id, status FROM shifts WHERE user_id = ? AND in_date = ?',
    [emp.id, c.in_date]
  );

  if (dup.length) {
    return res.status(409).json({
      error: `Attendance (${dup[0].status}) already exists for ${emp.emp_id} on ${c.in_date}.`
    });
  }

  await db.run(
    `INSERT INTO shifts
      (user_id, in_date, in_time, out_date, out_time, status,
       hours, rate, earnings, selfie, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      emp.id,
      c.in_date,
      c.in_time,
      c.out_date,
      c.out_time,
      c.status,
      c.hours,
      Number(emp.rate) || DEFAULT_RATE,
      c.earnings,
      'ADMIN_MANUAL',
      new Date().toISOString()
    ]
  );

  res.json({ ok: true });
}));

app.get('/api/admin/location', ...admin, wrap(async (req, res) => {
  res.json({ location: await getWorkLocation() });
}));

app.post('/api/admin/location', ...admin, wrap(async (req, res) => {
  const enabled = Boolean(req.body.enabled);
  if (!enabled) {
    await db.run(
      `INSERT INTO settings (key, value) VALUES ('work_location', ?)
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
      [JSON.stringify({ enabled: false })]
    );
    return res.json({ ok: true, location: { enabled: false } });
  }

  const lat = Number(req.body.lat);
  const lng = Number(req.body.lng);
  const radius = Math.max(20, Math.min(5000, Number(req.body.radius) || 100));

  if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
    return res.status(400).json({ error: 'Please capture or enter valid GPS latitude and longitude' });
  }

  const locObj = { enabled: true, lat, lng, radius };
  await db.run(
    `INSERT INTO settings (key, value) VALUES ('work_location', ?)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
    [JSON.stringify(locObj)]
  );

  res.json({ ok: true, location: locObj });
}));

app.get('/api/admin/employees', ...admin, wrap(async (req, res) => {
  const rows = (
    await db.all(
      'SELECT id, emp_id, name, email, status, rate, advance, device_id FROM users ORDER BY created_at DESC'
    )
  ).map(fixUser);

  res.json({ employees: rows });
}));

app.post('/api/admin/employees/:id/status', ...admin, wrap(async (req, res) => {
  const st = req.body.status;

  if (!['Approved', 'Rejected', 'Deactivated', 'Pending Approval'].includes(st)) {
    return res.status(400).json({ error: 'Invalid status' });
  }

  await db.run(
    'UPDATE users SET status = ? WHERE id = ?',
    [st, req.params.id]
  );

  res.json({ ok: true });
}));

app.post('/api/admin/employees/:id/rate', ...admin, wrap(async (req, res) => {
  const rate = r2(req.body.rate);

  if (!(rate >= 0) || rate > 100000) {
    return res.status(400).json({ error: 'Invalid rate' });
  }

  await db.run(
    'UPDATE users SET rate = ? WHERE id = ?',
    [rate, req.params.id]
  );

  res.json({ ok: true });
}));

app.post('/api/admin/employees/:id/advance', ...admin, wrap(async (req, res) => {
  const mode = req.body.mode || 'add';
  const amt = r2(req.body.amount);

  if (!(amt >= 0) || amt > 1000000) {
    return res.status(400).json({ error: 'Invalid advance amount' });
  }

  if (mode === 'set') {
    await db.run('UPDATE users SET advance = ? WHERE id = ?', [amt, req.params.id]);
  } else {
    await db.run('UPDATE users SET advance = COALESCE(advance, 0) + ? WHERE id = ?', [amt, req.params.id]);
  }

  res.json({ ok: true });
}));

app.post('/api/admin/employees/:id/unlock-device', ...admin, wrap(async (req, res) => {
  await db.run("UPDATE users SET device_id = '' WHERE id = ?", [req.params.id]);
  res.json({ ok: true });
}));

app.post('/api/admin/employees/:id/password', ...admin, wrap(async (req, res) => {
  const p = String(req.body.password || '');

  if (p.length < 6) {
    return res.status(400).json({
      error: 'Password must be at least 6 characters'
    });
  }

  await db.run(
    'UPDATE users SET pass_hash = ? WHERE id = ?',
    [bcrypt.hashSync(p, 10), req.params.id]
  );

  res.json({ ok: true });
}));

async function queryShifts(q) {
  const w = [];
  const p = [];

  if (q.q) {
    w.push('(LOWER(u.name) LIKE ? OR LOWER(u.emp_id) LIKE ?)');
    const k = '%' + lc(q.q) + '%';
    p.push(k, k);
  }

  if (DATE_RE.test(q.from || '')) {
    w.push('s.in_date >= ?');
    p.push(q.from);
  }

  if (DATE_RE.test(q.to || '')) {
    w.push('s.in_date <= ?');
    p.push(q.to);
  }

  const rows = (
    await db.all(
      `SELECT s.*, u.emp_id, u.name
       FROM shifts s
       JOIN users u ON u.id = s.user_id
       ${w.length ? 'WHERE ' + w.join(' AND ') : ''}
       ORDER BY s.in_date DESC, s.id DESC`,
      p
    )
  ).map(fixShift);

  return {
    shifts: rows,
    totals: {
      hours: r4(rows.reduce((a, s) => a + s.hours, 0)),
      earnings: r2(rows.reduce((a, s) => a + s.earnings, 0))
    }
  };
}

app.get('/api/admin/shifts', ...admin, wrap(async (req, res) => {
  res.json(await queryShifts(req.query));
}));

app.delete('/api/admin/shifts/:id', ...admin, wrap(async (req, res) => {
  await db.run(
    'DELETE FROM shifts WHERE id = ?',
    [req.params.id]
  );

  res.json({ ok: true });
}));

function fmtHMS(decHours) {
  const totalSec = Math.round((Number(decHours) || 0) * 3600);
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  return `${h}h ${m}m ${s}s`;
}

app.get('/api/admin/export.csv', ...admin, wrap(async (req, res) => {
  const { shifts, totals } = await queryShifts(req.query);
  const esc = v => '"' + String(v ?? '').replace(/"/g, '""') + '"';

  const lines = [
    [
      'Employee ID',
      'Name',
      'In Date',
      'In Time',
      'Out Date',
      'Out Time',
      'Status',
      'Working Time (H:M:S)',
      'Rate',
      'Earnings'
    ].map(esc).join(',')
  ];

  shifts.forEach(s => {
    lines.push([
      s.emp_id,
      s.name,
      s.in_date,
      s.in_time,
      s.out_date,
      s.out_time,
      s.status,
      fmtHMS(s.hours),
      s.rate.toFixed(2),
      s.earnings.toFixed(2)
    ].map(esc).join(','));
  });

  lines.push([
    'TOTAL',
    '',
    '',
    '',
    '',
    '',
    '',
    fmtHMS(totals.hours),
    '',
    totals.earnings.toFixed(2)
  ].map(esc).join(','));

  res.set({
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': 'attachment; filename="rms-payroll.csv"'
  });

  res.send('\uFEFF' + lines.join('\r\n'));
}));

// ---- Static files and start ----
app.use(express.static(path.join(__dirname, 'public')));

app.use('/api', (req, res) => {
  res.status(404).json({ error: 'Not found' });
});

app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

initDb()
  .then(() => {
    const port = process.env.PORT || 3000;
    app.listen(port, () => {
      console.log(`RMS Attendance running on ${port} (PostgreSQL)`);
    });
  })
  .catch(e => {
    console.error('DB init failed', e);
    process.exit(1);
  });
