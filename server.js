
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

// ---- PostgreSQL configuration ----
if (!process.env.DATABASE_URL) {
  console.error('DATABASE_URL environment variable is required.');
  process.exit(1);
}

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: false }
});

// Convert SQLite-style ? placeholders to PostgreSQL $1, $2, etc.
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
app.use(express.json());
app.use(cookieParser());

// ---- Database initialization ----
async function initDb() {
  await db.run(`CREATE TABLE IF NOT EXISTS users (
    id SERIAL PRIMARY KEY,
    emp_id TEXT UNIQUE NOT NULL,
    name TEXT NOT NULL,
    email TEXT UNIQUE NOT NULL,
    pass_hash TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'Pending Approval',
    rate NUMERIC(10,2) NOT NULL DEFAULT ${DEFAULT_RATE},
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
    hours NUMERIC(10,2) NOT NULL DEFAULT 0,
    rate NUMERIC(10,2) NOT NULL DEFAULT 0,
    earnings NUMERIC(10,2) NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    UNIQUE (user_id, in_date)
  )`);
}

// ---- Helpers ----
const r2 = n => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^\d{2}:\d{2}$/;

const ts = (d, t) => {
  const [y, m, da] = d.split('-').map(Number);
  const [h, mi] = t.split(':').map(Number);
  return Date.UTC(y, m - 1, da, h, mi);
};

const fixUser = u => u && { ...u, rate: Number(u.rate) };

const fixShift = s => ({
  ...s,
  hours: Number(s.hours),
  rate: Number(s.rate),
  earnings: Number(s.earnings)
});

const lc = s => String(s || '').trim().toLowerCase();

// Validates a shift and calculates hours/earnings.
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

  if (
    !TIME_RE.test(b.in_time || '') ||
    !DATE_RE.test(b.out_date || '') ||
    !TIME_RE.test(b.out_time || '')
  ) {
    return {
      error: 'In Time, Out Date and Out Time are required for Present'
    };
  }

  const diff = ts(b.out_date, b.out_time) - ts(b.in_date, b.in_time);

  if (!(diff > 0)) {
    return { error: 'Out date/time must be after In date/time' };
  }

  const hours = r2(diff / 3600000);

  return {
    status,
    in_date: b.in_date,
    in_time: b.in_time,
    out_date: b.out_date,
    out_time: b.out_time,
    hours,
    earnings: r2(hours * rate)
  };
}

function summarize(shifts) {
  const present = shifts.filter(s => s.status === 'Present');

  return {
    present: present.length,
    absent: shifts.filter(s => s.status === 'Absent').length,
    hours: r2(present.reduce((a, s) => a + s.hours, 0)),
    earnings: r2(shifts.reduce((a, s) => a + s.earnings, 0))
  };
}

function setCookie(res, payload) {
  const token = jwt.sign(payload, SECRET, { expiresIn: '30d' });

  res.cookie('rms', token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: PROD,
    maxAge: 30 * 864e5,
    path: '/'
  });
}

const wrap = fn => (req, res) =>
  fn(req, res).catch(e => {
    console.error(e);
    res.status(500).json({ error: 'Server error' });
  });

// ---- Auth middleware ----
function auth(req, res, next) {
  try {
    req.auth = jwt.verify(req.cookies.rms, SECRET);
    next();
  } catch {
    res.status(401).json({ error: 'Not logged in' });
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

  if (!empId || !name || !/^\S+@\S+\.\S+$/.test(email)) {
    return res.status(400).json({
      error: 'Employee ID, name and a valid email are required'
    });
  }

  if (password.length < 6) {
    return res.status(400).json({
      error: 'Password must be at least 6 characters'
    });
  }

  if (email === ADMIN_EMAIL) {
    return res.status(403).json({
      error: 'This email cannot be registered'
    });
  }

  const dup = await db.all(
    'SELECT id FROM users WHERE emp_id = ? OR email = ?',
    [empId, email]
  );

  if (dup.length) {
    return res.status(409).json({
      error: 'Employee ID or email already registered'
    });
  }

  await db.run(
    `INSERT INTO users
      (emp_id, name, email, pass_hash, status, rate, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [
      empId,
      name,
      email,
      bcrypt.hashSync(password, 10),
      'Pending Approval',
      DEFAULT_RATE,
      new Date().toISOString()
    ]
  );

  res.json({
    ok: true,
    message: 'Registered. Wait for admin approval.'
  });
}));

app.post('/api/login', wrap(async (req, res) => {
  const id = lc(req.body.identifier);
  const password = String(req.body.password || '');

  if (id === ADMIN_EMAIL) {
    if (password !== ADMIN_PASS) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }

    setCookie(res, { role: 'admin', email: ADMIN_EMAIL });
    return res.json({ ok: true, role: 'admin' });
  }

  const [u] = await db.all(
    'SELECT * FROM users WHERE LOWER(email) = ? OR LOWER(emp_id) = ?',
    [id, id]
  );

  if (!u || !bcrypt.compareSync(password, u.pass_hash)) {
    return res.status(401).json({ error: 'Invalid credentials' });
  }

  setCookie(res, { role: 'employee', uid: u.id });
  res.json({ ok: true, role: 'employee' });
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
  rate: u.rate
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

  res.json({
    profile: profile(req.user),
    shifts,
    summary: summarize(shifts)
  });
}));

app.post('/api/shifts', auth, employeeOnly, wrap(async (req, res) => {
  if (req.user.status !== 'Approved') {
    return res.status(403).json({
      error: 'Your account is not approved to submit attendance'
    });
  }

  const c = calcShift(req.body, req.user.rate);

  if (c.error) {
    return res.status(400).json({ error: c.error });
  }

  const dup = await db.all(
    'SELECT id FROM shifts WHERE user_id = ? AND in_date = ?',
    [req.user.id, c.in_date]
  );

  if (dup.length) {
    return res.status(409).json({
      error: 'Attendance already submitted for this In Date'
    });
  }

  await db.run(
    `INSERT INTO shifts
      (user_id, in_date, in_time, out_date, out_time, status,
       hours, rate, earnings, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      req.user.id,
      c.in_date,
      c.in_time,
      c.out_date,
      c.out_time,
      c.status,
      c.hours,
      req.user.rate,
      c.earnings,
      new Date().toISOString()
    ]
  );

  res.json({ ok: true });
}));

// Employees have no PUT/DELETE shift routes: submitted entries are locked.

// ---- Admin routes ----
const admin = [auth, adminOnly];

app.get('/api/admin/employees', ...admin, wrap(async (req, res) => {
  const rows = (
    await db.all(
      'SELECT id, emp_id, name, email, status, rate FROM users ORDER BY created_at DESC'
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
      hours: r2(rows.reduce((a, s) => a + s.hours, 0)),
      earnings: r2(rows.reduce((a, s) => a + s.earnings, 0))
    }
  };
}

app.get('/api/admin/shifts', ...admin, wrap(async (req, res) => {
  res.json(await queryShifts(req.query));
}));

app.put('/api/admin/shifts/:id', ...admin, wrap(async (req, res) => {
  const [s] = await db.all(
    'SELECT * FROM shifts WHERE id = ?',
    [req.params.id]
  );

  if (!s) {
    return res.status(404).json({ error: 'Shift not found' });
  }

  const rate =
    req.body.rate !== undefined && req.body.rate !== ''
      ? r2(req.body.rate)
      : Number(s.rate);

  const c = calcShift(req.body, rate);

  if (c.error) {
    return res.status(400).json({ error: c.error });
  }

  const dup = await db.all(
    'SELECT id FROM shifts WHERE user_id = ? AND in_date = ? AND id <> ?',
    [s.user_id, c.in_date, s.id]
  );

  if (dup.length) {
    return res.status(409).json({
      error: 'That employee already has a shift on this In Date'
    });
  }

  await db.run(
    `UPDATE shifts
     SET in_date = ?, in_time = ?, out_date = ?, out_time = ?,
         status = ?, hours = ?, rate = ?, earnings = ?
     WHERE id = ?`,
    [
      c.in_date,
      c.in_time,
      c.out_date,
      c.out_time,
      c.status,
      c.hours,
      rate,
      c.earnings,
      s.id
    ]
  );

  res.json({ ok: true });
}));

app.delete('/api/admin/shifts/:id', ...admin, wrap(async (req, res) => {
  await db.run(
    'DELETE FROM shifts WHERE id = ?',
    [req.params.id]
  );

  res.json({ ok: true });
}));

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
      'Hours',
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
      s.hours.toFixed(2),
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
    totals.hours.toFixed(2),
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

app.get('/sw.js', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'sw.js'));
});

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
