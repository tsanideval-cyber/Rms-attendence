const express = require('express');
const path = require('path');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const cookieParser = require('cookie-parser');

// ---- Single-owner admin lock (checked ONLY on the backend) ----
const ADMIN_EMAIL = 'tsanideval@gmail.com';
const ADMIN_PASS = '990597';
const SECRET = process.env.JWT_SECRET || 'rms-attendance-change-this-secret';
const PROD = process.env.NODE_ENV === 'production' || !!process.env.RENDER;
const DEFAULT_RATE = 58.33;

const app = express();
app.set('trust proxy', 1);
app.use(express.json());
app.use(cookieParser());

// ---- Database: PostgreSQL (DATABASE_URL) or local SQLite ----
const isPg = !!process.env.DATABASE_URL;
let db;
if (isPg) {
  const { Pool } = require('pg');
  const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: process.env.PGSSL === 'false' ? false : { rejectUnauthorized: false }
  });
  const conv = s => { let i = 0; return s.replace(/\?/g, () => '$' + (++i)); };
  db = {
    all: async (s, p = []) => (await pool.query(conv(s), p)).rows,
    run: async (s, p = []) => { await pool.query(conv(s), p); }
  };
} else {
  const Database = require('better-sqlite3');
  const sq = new Database(process.env.SQLITE_PATH || path.join(__dirname, 'data.db'));
  db = {
    all: async (s, p = []) => sq.prepare(s).all(...p),
    run: async (s, p = []) => { sq.prepare(s).run(...p); }
  };
}

async function initDb() {
  const id = isPg ? 'SERIAL PRIMARY KEY' : 'INTEGER PRIMARY KEY AUTOINCREMENT';
  const num = isPg ? 'NUMERIC(10,2)' : 'REAL';
  await db.run(`CREATE TABLE IF NOT EXISTS users (
    id ${id}, emp_id TEXT UNIQUE NOT NULL, name TEXT NOT NULL, email TEXT UNIQUE NOT NULL,
    pass_hash TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending',
    rate ${num} NOT NULL DEFAULT ${DEFAULT_RATE}, created_at TEXT NOT NULL)`);
  await db.run(`CREATE TABLE IF NOT EXISTS shifts (
    id ${id}, user_id INTEGER NOT NULL, in_date TEXT NOT NULL, in_time TEXT NOT NULL DEFAULT '',
    out_date TEXT NOT NULL DEFAULT '', out_time TEXT NOT NULL DEFAULT '', status TEXT NOT NULL,
    hours ${num} NOT NULL DEFAULT 0, rate ${num} NOT NULL DEFAULT 0, earnings ${num} NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL, UNIQUE (user_id, in_date))`);
  // migrate older status names
  await db.run("UPDATE users SET status='pending' WHERE status='Pending Approval'");
  await db.run("UPDATE users SET status='approved' WHERE status='Approved'");
  await db.run("UPDATE users SET status='disabled' WHERE status IN ('Rejected','Deactivated')");
}

// ---- Helpers ----
const r2 = n => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/, TIME_RE = /^\d{2}:\d{2}$/;
const ts = (d, t) => { const [y, m, da] = d.split('-').map(Number); const [h, mi] = t.split(':').map(Number); return Date.UTC(y, m - 1, da, h, mi); };
const fixUser = u => u && { ...u, rate: Number(u.rate) };
const fixShift = s => ({ ...s, hours: Number(s.hours), rate: Number(s.rate), earnings: Number(s.earnings) });
const lc = s => String(s || '').trim().toLowerCase();

// Validates a shift and calculates hours/earnings. Returns {error} or values.
function calcShift(b, rate) {
  const status = b.status;
  if (!['Present', 'Absent'].includes(status)) return { error: 'Status must be Present or Absent' };
  if (!DATE_RE.test(b.in_date || '')) return { error: 'In Date is required' };
  if (status === 'Absent') return { status, in_date: b.in_date, in_time: '', out_date: '', out_time: '', hours: 0, earnings: 0 };
  if (!TIME_RE.test(b.in_time || '') || !DATE_RE.test(b.out_date || '') || !TIME_RE.test(b.out_time || ''))
    return { error: 'In Time, Out Date and Out Time are required for Present' };
  const diff = ts(b.out_date, b.out_time) - ts(b.in_date, b.in_time);
  if (!(diff > 0)) return { error: 'Out date/time must be after In date/time' };
  const hours = r2(diff / 3600000);
  return { status, in_date: b.in_date, in_time: b.in_time, out_date: b.out_date, out_time: b.out_time, hours, earnings: r2(hours * rate) };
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
  res.cookie('rms', token, { httpOnly: true, sameSite: 'lax', secure: PROD, maxAge: 30 * 864e5, path: '/' });
}

const wrap = fn => (req, res) => fn(req, res).catch(e => { console.error(e); res.status(500).json({ error: 'Server error' }); });

// ---- Auth middleware ----
function auth(req, res, next) {
  try { req.auth = jwt.verify(req.cookies.rms, SECRET); next(); }
  catch { res.status(401).json({ error: 'Not logged in' }); }
}
function adminOnly(req, res, next) {
  if (req.auth.role === 'admin' && req.auth.email === ADMIN_EMAIL) return next();
  res.status(403).json({ error: 'Admin access only' });
}
const employeeOnly = wrap(async (req, res, next) => {
  if (req.auth.role !== 'employee') return res.status(403).json({ error: 'Employee access only' });
  const [u] = await db.all('SELECT * FROM users WHERE id = ?', [req.auth.uid]);
  if (!u) return res.status(401).json({ error: 'Account not found' });
  req.user = fixUser(u);
  next();
});

// ---- Public auth routes ----
app.post('/api/register', wrap(async (req, res) => {
  const empId = String(req.body.empId || '').trim(), name = String(req.body.name || '').trim();
  const email = lc(req.body.email), password = String(req.body.password || '');
  if (!empId || !name || !/^\S+@\S+\.\S+$/.test(email)) return res.status(400).json({ error: 'Employee ID, name and a valid email are required' });
  if (password.length < 6) return res.status(400).json({ error: 'Password must be at least 6 characters' });
  if (email === ADMIN_EMAIL) return res.status(403).json({ error: 'This email cannot be registered' });
  const dup = await db.all('SELECT id FROM users WHERE emp_id = ? OR email = ?', [empId, email]);
  if (dup.length) return res.status(409).json({ error: 'Employee ID or email already registered' });
  await db.run('INSERT INTO users (emp_id,name,email,pass_hash,status,rate,created_at) VALUES (?,?,?,?,?,?,?)',
    [empId, name, email, bcrypt.hashSync(password, 10), 'pending', DEFAULT_RATE, new Date().toISOString()]);
  res.json({ ok: true, message: 'Registered. Wait for admin approval.' });
}));

app.post('/api/login', wrap(async (req, res) => {
  const id = lc(req.body.identifier), password = String(req.body.password || '');
  if (id === ADMIN_EMAIL) return res.status(403).json({ error: 'Admins must use the Admin Login tab' });
  const [u] = await db.all('SELECT * FROM users WHERE LOWER(email) = ? OR LOWER(emp_id) = ?', [id, id]);
  if (!u || !bcrypt.compareSync(password, u.pass_hash)) return res.status(401).json({ error: 'Invalid credentials' });
  setCookie(res, { role: 'employee', uid: u.id });
  res.json({ ok: true, role: 'employee' });
}));

app.post('/api/admin/login', (req, res) => {
  if (lc(req.body.email) !== ADMIN_EMAIL || String(req.body.password || '') !== ADMIN_PASS) return res.status(401).json({ error: 'Invalid admin credentials' });
  setCookie(res, { role: 'admin', email: ADMIN_EMAIL });
  res.json({ ok: true, role: 'admin' });
});

app.post('/api/logout', (req, res) => { res.clearCookie('rms', { path: '/' }); res.json({ ok: true }); });

// ---- Employee routes (own data only; user id comes from the session, never the request) ----
const profile = u => ({ role: 'employee', empId: u.emp_id, name: u.name, email: u.email, status: u.status, rate: u.rate });

app.get('/api/me', auth, wrap(async (req, res) => {
  if (req.auth.role === 'admin') return res.json({ role: 'admin', email: ADMIN_EMAIL });
  const [u] = await db.all('SELECT * FROM users WHERE id = ?', [req.auth.uid]);
  if (!u) return res.status(401).json({ error: 'Account not found' });
  res.json(profile(fixUser(u)));
}));

app.get('/api/shifts', auth, employeeOnly, wrap(async (req, res) => {
  const shifts = (await db.all('SELECT * FROM shifts WHERE user_id = ? ORDER BY in_date DESC, id DESC', [req.user.id])).map(fixShift);
  res.json({ profile: profile(req.user), shifts, summary: summarize(shifts) });
}));

app.post('/api/shifts', auth, employeeOnly, wrap(async (req, res) => {
  if (req.user.status !== 'approved') return res.status(403).json({ error: 'Your account is not approved to submit attendance' });
  const c = calcShift(req.body, req.user.rate);
  if (c.error) return res.status(400).json({ error: c.error });
  const dup = await db.all('SELECT id FROM shifts WHERE user_id = ? AND in_date = ?', [req.user.id, c.in_date]);
  if (dup.length) return res.status(409).json({ error: 'Attendance already submitted for this In Date' });
  await db.run('INSERT INTO shifts (user_id,in_date,in_time,out_date,out_time,status,hours,rate,earnings,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)',
    [req.user.id, c.in_date, c.in_time, c.out_date, c.out_time, c.status, c.hours, req.user.rate, c.earnings, new Date().toISOString()]);
  res.json({ ok: true });
}));
// Employees have no PUT/DELETE shift routes: submitted entries are locked.

// ---- Admin routes ----
const admin = [auth, adminOnly];

app.get('/api/admin/employees', ...admin, wrap(async (req, res) => {
  const rows = await db.all(`SELECT u.id,u.emp_id,u.name,u.email,u.status,u.rate,
    COALESCE(SUM(CASE WHEN s.status='Present' THEN 1 ELSE 0 END),0) AS present,
    COALESCE(SUM(CASE WHEN s.status='Absent' THEN 1 ELSE 0 END),0) AS absent,
    COALESCE(SUM(s.hours),0) AS hours, COALESCE(SUM(s.earnings),0) AS earnings
    FROM users u LEFT JOIN shifts s ON s.user_id = u.id GROUP BY u.id,u.emp_id,u.name,u.email,u.status,u.rate ORDER BY u.created_at DESC`);
  res.json({ employees: rows.map(r => ({ ...r, rate: Number(r.rate), present: Number(r.present), absent: Number(r.absent), hours: r2(r.hours), earnings: r2(r.earnings) })) });
}));

app.get('/api/admin/summary', ...admin, wrap(async (req, res) => {
  const shifts = (await db.all('SELECT status,hours,earnings FROM shifts')).map(fixShift);
  res.json(summarize(shifts));
}));

app.post('/api/admin/employees/:id/status', ...admin, wrap(async (req, res) => {
  const st = req.body.status;
  if (!['approved', 'disabled', 'pending'].includes(st)) return res.status(400).json({ error: 'Invalid status' });
  await db.run('UPDATE users SET status = ? WHERE id = ?', [st, req.params.id]);
  res.json({ ok: true });
}));

app.post('/api/admin/employees/:id/rate', ...admin, wrap(async (req, res) => {
  const rate = r2(req.body.rate);
  if (!(rate >= 0) || rate > 100000) return res.status(400).json({ error: 'Invalid rate' });
  await db.run('UPDATE users SET rate = ? WHERE id = ?', [rate, req.params.id]);
  res.json({ ok: true });
}));

app.post('/api/admin/employees/:id/password', ...admin, wrap(async (req, res) => {
  const p = String(req.body.password || '');
  if (p.length < 6) return res.status(400).json({ error: 'Password must be at least 6 characters' });
  await db.run('UPDATE users SET pass_hash = ? WHERE id = ?', [bcrypt.hashSync(p, 10), req.params.id]);
  res.json({ ok: true });
}));

async function queryShifts(q) {
  const w = [], p = [];
  if (q.q) { w.push('(LOWER(u.name) LIKE ? OR LOWER(u.emp_id) LIKE ?)'); const k = '%' + lc(q.q) + '%'; p.push(k, k); }
  if (DATE_RE.test(q.from || '')) { w.push('s.in_date >= ?'); p.push(q.from); }
  if (DATE_RE.test(q.to || '')) { w.push('s.in_date <= ?'); p.push(q.to); }
  const rows = (await db.all(
    `SELECT s.*, u.emp_id, u.name FROM shifts s JOIN users u ON u.id = s.user_id
     ${w.length ? 'WHERE ' + w.join(' AND ') : ''} ORDER BY s.in_date DESC, s.id DESC`, p)).map(fixShift);
  return { shifts: rows, totals: { hours: r2(rows.reduce((a, s) => a + s.hours, 0)), earnings: r2(rows.reduce((a, s) => a + s.earnings, 0)) } };
}

app.get('/api/admin/shifts', ...admin, wrap(async (req, res) => res.json(await queryShifts(req.query))));

app.put('/api/admin/shifts/:id', ...admin, wrap(async (req, res) => {
  const [s] = await db.all('SELECT * FROM shifts WHERE id = ?', [req.params.id]);
  if (!s) return res.status(404).json({ error: 'Shift not found' });
  const rate = req.body.rate !== undefined && req.body.rate !== '' ? r2(req.body.rate) : Number(s.rate);
  const c = calcShift(req.body, rate);
  if (c.error) return res.status(400).json({ error: c.error });
  const dup = await db.all('SELECT id FROM shifts WHERE user_id = ? AND in_date = ? AND id <> ?', [s.user_id, c.in_date, s.id]);
  if (dup.length) return res.status(409).json({ error: 'That employee already has a shift on this In Date' });
  await db.run('UPDATE shifts SET in_date=?,in_time=?,out_date=?,out_time=?,status=?,hours=?,rate=?,earnings=? WHERE id=?',
    [c.in_date, c.in_time, c.out_date, c.out_time, c.status, c.hours, rate, c.earnings, s.id]);
  res.json({ ok: true });
}));

app.delete('/api/admin/shifts/:id', ...admin, wrap(async (req, res) => {
  await db.run('DELETE FROM shifts WHERE id = ?', [req.params.id]);
  res.json({ ok: true });
}));

app.get('/api/admin/export.csv', ...admin, wrap(async (req, res) => {
  const { shifts, totals } = await queryShifts(req.query);
  const esc = v => '"' + String(v ?? '').replace(/"/g, '""') + '"';
  const line = a => a.map(esc).join(',');
  const lines = [];
  if (req.query.type === 'payroll') {
    const by = {};
    shifts.forEach(s => { const k = s.emp_id; by[k] = by[k] || { name: s.name, present: 0, absent: 0, hours: 0, earnings: 0 }; const e = by[k]; if (s.status === 'Present') e.present++; else e.absent++; e.hours += s.hours; e.earnings += s.earnings; });
    lines.push(line(['Employee ID', 'Name', 'Present Days', 'Absent Days', 'Total Hours', 'Total Payable']));
    Object.entries(by).forEach(([id, e]) => lines.push(line([id, e.name, e.present, e.absent, r2(e.hours).toFixed(2), r2(e.earnings).toFixed(2)])));
    lines.push(line(['TOTAL', '', '', '', totals.hours.toFixed(2), totals.earnings.toFixed(2)]));
  } else {
    lines.push(line(['Employee ID', 'Name', 'In Date', 'In Time', 'Out Date', 'Out Time', 'Status', 'Hours', 'Rate', 'Earnings']));
    shifts.forEach(s => lines.push(line([s.emp_id, s.name, s.in_date, s.in_time, s.out_date, s.out_time, s.status, s.hours.toFixed(2), s.rate.toFixed(2), s.earnings.toFixed(2)])));
    lines.push(line(['TOTAL', '', '', '', '', '', '', totals.hours.toFixed(2), '', totals.earnings.toFixed(2)]));
  }
  res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="rms-' + (req.query.type === 'payroll' ? 'payroll' : 'detailed') + '.csv"' });
  res.send('\uFEFF' + lines.join('\r\n'));
}));

// ---- Static + start ----
app.use(express.static(path.join(__dirname, 'public')));
app.get('/sw.js', (req, res) => res.sendFile(path.join(__dirname, 'public', 'sw.js')));
app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));
app.get('*', (req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));

initDb().then(() => {
  const port = process.env.PORT || 3000;
  app.listen(port, () => console.log(`RMS Attendance running on ${port} (${isPg ? 'PostgreSQL' : 'SQLite'})`));
}).catch(e => { console.error('DB init failed', e); process.exit(1); });
