const express = require('express');
const { Pool } = require('pg');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET || 'rms_attendance_secret_key_2026';

// दोनों ईमेल सपोर्ट (tsanideval@gmail.com और tsanideval@mail.com) + PIN 990597
const ADMIN_EMAILS = ['tsanideval@gmail.com', 'tsanideval@mail.com'];
const ADMIN_PIN = '990597';

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_URL ? { rejectUnauthorized: false } : false,
});

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

async function initDB() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS employees (
      id SERIAL PRIMARY KEY,
      emp_id VARCHAR(50) UNIQUE NOT NULL,
      name VARCHAR(120) NOT NULL,
      email VARCHAR(150) UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      status VARCHAR(30) DEFAULT 'pending',
      hourly_rate NUMERIC(10, 2) DEFAULT 0,
      created_at TIMESTAMP DEFAULT NOW()
    );
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS shifts (
      id SERIAL PRIMARY KEY,
      employee_id INTEGER REFERENCES employees(id) ON DELETE CASCADE,
      status VARCHAR(20) DEFAULT 'Present',
      in_date VARCHAR(20),
      in_time VARCHAR(20),
      out_date VARCHAR(20),
      out_time VARCHAR(20),
      hours NUMERIC(10, 2) DEFAULT 0,
      rate NUMERIC(10, 2) DEFAULT 0,
      earnings NUMERIC(10, 2) DEFAULT 0,
      created_at TIMESTAMP DEFAULT NOW()
    );
  `);

  // पुराने स्टेटस को नए स्टेटस में बदलें
  await pool.query(`UPDATE employees SET status = 'disabled' WHERE LOWER(status) IN ('rejected', 'deactivated')`);
  await pool.query(`UPDATE employees SET status = LOWER(status)`);
}

function authMiddleware(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) return res.status(401).json({ error: 'Unauthorized' });
  try {
    req.user = jwt.verify(token, JWT_SECRET);
    next();
  } catch {
    return res.status(401).json({ error: 'Invalid token' });
  }
}

function adminOnly(req, res, next) {
  if (req.user?.role !== 'admin') return res.status(403).json({ error: 'Admin only' });
  next();
}

function calcShift(status, inDate, inTime, outDate, outTime, rate) {
  const r = Number(rate) || 0;
  if (status === 'Absent') {
    return { hours: 0, rate: r, earnings: 0 };
  }
  const start = new Date(`${inDate}T${inTime}`);
  const end = new Date(`${outDate}T${outTime}`);
  let diffMs = end - start;
  if (isNaN(diffMs)) return { hours: 0, rate: r, earnings: 0 };
  if (diffMs < 0) diffMs += 24 * 60 * 60 * 1000;
  const hours = Number((diffMs / (1000 * 60 * 60)).toFixed(2));
  const earnings = Number((hours * r).toFixed(2));
  return { hours, rate: r, earnings };
}

// 1. Admin Login (दोनों रूट सपोर्ट ताकि कभी Not Found न आए)
const handleAdminLogin = (req, res) => {
  const email = String(req.body.email || '').trim().toLowerCase();
  const pin = String(req.body.pin || req.body.password || '').trim();
  if (!ADMIN_EMAILS.includes(email) || pin !== ADMIN_PIN) {
    return res.status(401).json({ error: 'Invalid Admin Email or PIN' });
  }
  const token = jwt.sign({ role: 'admin', email }, JWT_SECRET, { expiresIn: '30d' });
  res.json({ token, role: 'admin', email });
};
app.post('/api/admin/login', handleAdminLogin);

// 2. Employee Register
app.post('/api/register', async (req, res) => {
  try {
    const emp_id = String(req.body.emp_id || req.body.empId || '').trim();
    const name = String(req.body.name || req.body.fullName || '').trim();
    const email = String(req.body.email || '').trim().toLowerCase();
    const password = String(req.body.password || '').trim();

    if (!emp_id || !name || !email || password.length < 6) {
      return res.status(400).json({ error: 'Fill all fields (password min 6 chars)' });
    }
    if (ADMIN_EMAILS.includes(email)) {
      return res.status(400).json({ error: 'This email is reserved for Admin' });
    }

    const hash = await bcrypt.hash(password, 10);
    await pool.query(
      `INSERT INTO employees (emp_id, name, email, password_hash, status) VALUES ($1, $2, $3, $4, 'pending')`,
      [emp_id, name, email, hash]
    );
    res.json({ message: 'Registered! Wait for Admin approval.' });
  } catch (err) {
    if (err.code === '23505') return res.status(400).json({ error: 'Employee ID or Email already exists' });
    res.status(500).json({ error: 'Registration failed' });
  }
});

// 3. Employee Login
app.post('/api/login', async (req, res) => {
  try {
    const identifier = String(req.body.identifier || req.body.email || req.body.emp_id || '').trim().toLowerCase();
    const password = String(req.body.password || '').trim();

    if (ADMIN_EMAILS.includes(identifier)) {
      return res.status(400).json({ error: 'Please use the Admin Login tab' });
    }

    const { rows } = await pool.query(
      `SELECT * FROM employees WHERE LOWER(email) = $1 OR LOWER(emp_id) = $1 LIMIT 1`,
      [identifier]
    );
    const emp = rows[0];
    if (!emp) return res.status(401).json({ error: 'Employee not found' });

    const ok = await bcrypt.compare(password, emp.password_hash);
    if (!ok) return res.status(401).json({ error: 'Wrong password' });

    if (emp.status === 'pending') return res.status(403).json({ error: 'Account pending Admin approval' });
    if (emp.status === 'disabled') return res.status(403).json({ error: 'Account is disabled' });

    const token = jwt.sign({ role: 'employee', id: emp.id, emp_id: emp.emp_id }, JWT_SECRET, { expiresIn: '30d' });
    res.json({
      token,
      role: 'employee',
      employee: { id: emp.id, emp_id: emp.emp_id, name: emp.name, email: emp.email, hourly_rate: Number(emp.hourly_rate) }
    });
  } catch {
    res.status(500).json({ error: 'Login failed' });
  }
});

// 4. Current User Info
app.get('/api/me', authMiddleware, async (req, res) => {
  if (req.user.role === 'admin') return res.json({ role: 'admin', email: req.user.email });
  const { rows } = await pool.query(`SELECT id, emp_id, name, email, status, hourly_rate FROM employees WHERE id = $1`, [req.user.id]);
  if (!rows[0]) return res.status(404).json({ error: 'Not found' });
  res.json({ role: 'employee', employee: { ...rows[0], hourly_rate: Number(rows[0].hourly_rate) } });
});

// 5. Employee Shifts (Get & Add)
app.get('/api/shifts', authMiddleware, async (req, res) => {
  const { rows } = await pool.query(`SELECT * FROM shifts WHERE employee_id = $1 ORDER BY id DESC`, [req.user.id]);
  res.json(rows);
});

app.post('/api/shifts', authMiddleware, async (req, res) => {
  try {
    const { rows: empRows } = await pool.query(`SELECT hourly_rate, status FROM employees WHERE id = $1`, [req.user.id]);
    const emp = empRows[0];
    if (!emp || emp.status !== 'approved') return res.status(403).json({ error: 'Not approved' });

    const status = req.body.status === 'Absent' ? 'Absent' : 'Present';
    const in_date = req.body.in_date || req.body.inDate || '';
    const in_time = status === 'Absent' ? '' : (req.body.in_time || req.body.inTime || '');
    const out_date = status === 'Absent' ? '' : (req.body.out_date || req.body.outDate || in_date);
    const out_time = status === 'Absent' ? '' : (req.body.out_time || req.body.outTime || '');

    if (!in_date || (status === 'Present' && (!in_time || !out_time))) {
      return res.status(400).json({ error: 'Please fill Date and Time' });
    }

    const { hours, rate, earnings } = calcShift(status, in_date, in_time, out_date, out_time, emp.hourly_rate);
    const { rows } = await pool.query(
      `INSERT INTO shifts (employee_id, status, in_date, in_time, out_date, out_time, hours, rate, earnings)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING *`,
      [req.user.id, status, in_date, in_time, out_date, out_time, hours, rate, earnings]
    );
    res.json(rows[0]);
  } catch {
    res.status(500).json({ error: 'Failed to save shift' });
  }
});

// 6. Admin Summary & Employees
app.get('/api/admin/summary', authMiddleware, adminOnly, async (req, res) => {
  const { rows } = await pool.query(`
    SELECT
      COALESCE(SUM(CASE WHEN status = 'Present' THEN 1 ELSE 0 END), 0)::int AS present_days,
      COALESCE(SUM(CASE WHEN status = 'Absent' THEN 1 ELSE 0 END), 0)::int AS absent_days,
      COALESCE(SUM(hours), 0)::numeric(10,2) AS total_hours,
      COALESCE(SUM(earnings), 0)::numeric(10,2) AS total_earnings
    FROM shifts
  `);
  res.json(rows[0]);
});

app.get('/api/admin/employees', authMiddleware, adminOnly, async (req, res) => {
  const { rows } = await pool.query(`
    SELECT e.id, e.emp_id, e.name, e.email, e.status, e.hourly_rate,
      COALESCE(SUM(CASE WHEN s.status = 'Present' THEN 1 ELSE 0 END), 0)::int AS present_days,
      COALESCE(SUM(CASE WHEN s.status = 'Absent' THEN 1 ELSE 0 END), 0)::int AS absent_days,
      COALESCE(SUM(s.hours), 0)::numeric(10,2) AS total_hours,
      COALESCE(SUM(s.earnings), 0)::numeric(10,2) AS total_earnings
    FROM employees e
    LEFT JOIN shifts s ON s.employee_id = e.id
    GROUP BY e.id
    ORDER BY e.id DESC
  `);
  res.json(rows);
});

app.patch('/api/admin/employees/:id', authMiddleware, adminOnly, async (req, res) => {
  const id = req.params.id;
  if (req.body.status) {
    await pool.query(`UPDATE employees SET status = $1 WHERE id = $2`, [req.body.status, id]);
  }
  if (req.body.hourly_rate !== undefined) {
    await pool.query(`UPDATE employees SET hourly_rate = $1 WHERE id = $2`, [Number(req.body.hourly_rate) || 0, id]);
  }
  if (req.body.new_password) {
    const hash = await bcrypt.hash(String(req.body.new_password), 10);
    await pool.query(`UPDATE employees SET password_hash = $1 WHERE id = $2`, [hash, id]);
  }
  res.json({ ok: true });
});

// 7. Admin Shifts Log & Edit/Delete
app.get('/api/admin/shifts', authMiddleware, adminOnly, async (req, res) => {
  const { rows } = await pool.query(`
    SELECT s.*, e.name, e.emp_id
    FROM shifts s
    JOIN employees e ON e.id = s.employee_id
    ORDER BY s.id DESC
  `);
  res.json(rows);
});

app.patch('/api/admin/shifts/:id', authMiddleware, adminOnly, async (req, res) => {
  const id = req.params.id;
  const newRate = Number(req.body.rate) || 0;
  const { rows } = await pool.query(`SELECT * FROM shifts WHERE id = $1`, [id]);
  if (!rows[0]) return res.status(404).json({ error: 'Shift not found' });
  const earnings = Number((Number(rows[0].hours) * newRate).toFixed(2));
  await pool.query(`UPDATE shifts SET rate = $1, earnings = $2 WHERE id = $3`, [newRate, earnings, id]);
  res.json({ ok: true });
});

app.delete('/api/admin/shifts/:id', authMiddleware, adminOnly, async (req, res) => {
  await pool.query(`DELETE FROM shifts WHERE id = $1`, [req.params.id]);
  res.json({ ok: true });
});

// 8. CSV Export (Payroll & Detailed)
app.get('/api/admin/export.csv', authMiddleware, adminOnly, async (req, res) => {
  const type = req.query.type || 'payroll';
  res.setHeader('Content-Type', 'text/csv');
  if (type === 'detailed') {
    const { rows } = await pool.query(`
      SELECT e.emp_id, e.name, s.status, s.in_date, s.in_time, s.out_date, s.out_time, s.hours, s.rate, s.earnings
      FROM shifts s JOIN employees e ON e.id = s.employee_id ORDER BY s.id DESC
    `);
    const lines = ['Employee ID,Name,Status,In Date,In Time,Out Date,Out Time,Hours,Rate,Earnings'];
    rows.forEach(r => lines.push(`${r.emp_id},"${r.name}",${r.status},${r.in_date},${r.in_time},${r.out_date},${r.out_time},${r.hours},${r.rate},${r.earnings}`));
    return res.send(lines.join('\n'));
  }
  const { rows } = await pool.query(`
    SELECT e.emp_id, e.name, e.hourly_rate,
      COALESCE(SUM(CASE WHEN s.status = 'Present' THEN 1 ELSE 0 END), 0) AS present_days,
      COALESCE(SUM(CASE WHEN s.status = 'Absent' THEN 1 ELSE 0 END), 0) AS absent_days,
      COALESCE(SUM(s.hours), 0) AS total_hours,
      COALESCE(SUM(s.earnings), 0) AS total_earnings
    FROM employees e LEFT JOIN shifts s ON s.employee_id = e.id
    GROUP BY e.id ORDER BY e.emp_id ASC
  `);
  const lines = ['Employee ID,Name,Hourly Rate,Present Days,Absent Days,Total Hours,Total Earnings'];
  rows.forEach(r => lines.push(`${r.emp_id},"${r.name}",${r.hourly_rate},${r.present_days},${r.absent_days},${r.total_hours},${r.total_earnings}`));
  res.send(lines.join('\n'));
});

app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

initDB()
  .then(() => {
    app.listen(PORT, () => console.log(`RMS Attendance running on ${PORT}`));
  })
  .catch((err) => {
    console.error('DB Init Error:', err);
    process.exit(1);
  });
