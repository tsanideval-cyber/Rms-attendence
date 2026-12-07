const API = '';
let token = localStorage.getItem('rms_token') || '';
let currentUser = null;
let allEmployees = [];
let allShifts = [];

const $ = (id) => document.getElementById(id);

function showToast(msg, isError = false) {
  let toast = document.querySelector('.toast');
  if (!toast) {
    toast = document.createElement('div');
    toast.className = 'toast';
    document.body.appendChild(toast);
  }
  toast.textContent = msg;
  toast.style.background = isError ? '#dc2626' : '#111827';
  toast.classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => toast.classList.remove('show'), 2500);
}

async function apiFetch(url, opts = {}) {
  const headers = { 'Content-Type': 'application/json', ...(opts.headers || {}) };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(API + url, { ...opts, headers });
  const text = await res.text();
  let data = {};
  try { data = JSON.parse(text); } catch { data = { error: text }; }
  if (!res.ok) throw new Error(data.error || 'Request failed');
  return data;
}

// टैब स्विच करना (Employee Login / Employee Register / Admin Login)
function initTabs() {
  document.querySelectorAll('[data-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = btn.getAttribute('data-tab');
      document.querySelectorAll('[data-tab]').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      document.querySelectorAll('.tab-panel, .auth-panel, form[data-panel]').forEach((p) => {
        const match = p.id === target || p.getAttribute('data-panel') === target;
        p.style.display = match ? 'block' : 'none';
      });
    });
  });
}

// सभी लॉगिन और रजिस्टर फ़ॉर्म को जोड़ना
function bindAuthForms() {
  document.querySelectorAll('form').forEach((form) => {
    const id = (form.id || '').toLowerCase();
    const panel = (form.getAttribute('data-panel') || '').toLowerCase();

    // 1. Admin Login
    if (id.includes('admin') || panel.includes('admin')) {
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const inputs = form.querySelectorAll('input');
        const email = inputs[0]?.value.trim();
        const pin = inputs[1]?.value.trim();
        try {
          const data = await apiFetch('/api/admin/login', {
            method: 'POST',
            body: JSON.stringify({ email, pin }),
          });
          token = data.token;
          localStorage.setItem('rms_token', token);
          await loadApp();
        } catch (err) {
          showToast(err.message, true);
        }
      });
    }
    // 2. Employee Register
    else if (id.includes('reg') || panel.includes('reg')) {
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const inputs = form.querySelectorAll('input');
        const emp_id = inputs[0]?.value.trim();
        const name = inputs[1]?.value.trim();
        const email = inputs[2]?.value.trim();
        const password = inputs[3]?.value.trim();
        try {
          const data = await apiFetch('/api/register', {
            method: 'POST',
            body: JSON.stringify({ emp_id, name, email, password }),
          });
          showToast(data.message || 'Registered! Wait for Admin approval.');
          form.reset();
        } catch (err) {
          showToast(err.message, true);
        }
      });
    }
    // 3. Employee Login
    else if (id.includes('login') || id.includes('emp') || panel.includes('login')) {
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const inputs = form.querySelectorAll('input');
        const identifier = inputs[0]?.value.trim();
        const password = inputs[1]?.value.trim();
        try {
          const data = await apiFetch('/api/login', {
            method: 'POST',
            body: JSON.stringify({ identifier, password }),
          });
          token = data.token;
          localStorage.setItem('rms_token', token);
          await loadApp();
        } catch (err) {
          showToast(err.message, true);
        }
      });
    }
  });
}

function logout() {
  token = '';
  currentUser = null;
  localStorage.removeItem('rms_token');
  location.reload();
}

async function loadApp() {
  if (!token) return;
  try {
    const me = await apiFetch('/api/me');
    currentUser = me;
    const authSec = $('auth-section') || $('authSection') || document.querySelector('.auth-card, .auth-container');
    if (authSec) authSec.style.display = 'none';
    const logoutBtn = $('logout-btn') || $('logoutBtn') || document.querySelector('.logout-btn');
    if (logoutBtn) {
      logoutBtn.style.display = 'inline-block';
      logoutBtn.onclick = logout;
    }

    if (me.role === 'admin') {
      const empView = $('employee-dashboard') || $('employeeDashboard');
      const admView = $('admin-dashboard') || $('adminDashboard');
      if (empView) empView.style.display = 'none';
      if (admView) admView.style.display = 'block';
      await renderAdmin();
    } else {
      const admView = $('admin-dashboard') || $('adminDashboard');
      const empView = $('employee-dashboard') || $('employeeDashboard');
      if (admView) admView.style.display = 'none';
      if (empView) empView.style.display = 'block';
      await renderEmployee(me.employee);
    }
  } catch {
    localStorage.removeItem('rms_token');
    token = '';
  }
}

async function renderEmployee(emp) {
  const shifts = await apiFetch('/api/shifts');
  const present = shifts.filter((s) => s.status === 'Present').length;
  const absent = shifts.filter((s) => s.status === 'Absent').length;
  const hours = shifts.reduce((a, b) => a + Number(b.hours || 0), 0);
  const earnings = shifts.reduce((a, b) => a + Number(b.earnings || 0), 0);

  if ($('emp-present')) $('emp-present').textContent = present;
  if ($('emp-absent')) $('emp-absent').textContent = absent;
  if ($('emp-hours')) $('emp-hours').textContent = hours.toFixed(2);
  if ($('emp-earnings')) $('emp-earnings').textContent = `₹${earnings.toFixed(2)}`;
  if ($('emp-rate')) $('emp-rate').value = Number(emp.hourly_rate || 0).toFixed(2);

  const list = $('shift-history') || $('shiftHistory');
  if (list) {
    list.innerHTML = shifts.length
      ? shifts.map((s) => `
        <div class="card shift-item" style="margin-bottom:10px;padding:12px;">
          <div style="display:flex;justify-content:space-between;font-weight:600;">
            <span>${s.status === 'Absent' ? 'Absent' : 'Present'}</span>
            <span>₹${Number(s.earnings).toFixed(2)}</span>
          </div>
          <div style="font-size:13px;color:#4b5563;margin-top:4px;">
            ${s.status === 'Absent' ? s.in_date : `In ${s.in_date} ${s.in_time} · Out ${s.out_date} ${s.out_time}<br>${Number(s.hours).toFixed(2)} h × ₹${Number(s.rate).toFixed(2)}`}
          </div>
        </div>`).join('')
      : '<p style="color:#6b7280;font-size:14px;">No shifts yet.</p>';
  }
}

async function renderAdmin() {
  const [summary, employees, shifts] = await Promise.all([
    apiFetch('/api/admin/summary'),
    apiFetch('/api/admin/employees'),
    apiFetch('/api/admin/shifts'),
  ]);
  allEmployees = employees;
  allShifts = shifts;

  if ($('adm-present')) $('adm-present').textContent = summary.present_days;
  if ($('adm-absent')) $('adm-absent').textContent = summary.absent_days;
  if ($('adm-hours')) $('adm-hours').textContent = Number(summary.total_hours).toFixed(2);
  if ($('adm-earnings')) $('adm-earnings').textContent = `₹${Number(summary.total_earnings).toFixed(2)}`;

  const empList = $('admin-employees') || $('adminEmployees');
  if (empList) {
    empList.innerHTML = employees.map((e) => `
      <div class="emp-item" style="border-bottom:1px solid #e5e7eb;padding:12px 0;">
        <div style="display:flex;justify-content:space-between;align-items:center;">
          <strong>${e.name} <span style="font-size:12px;background:#e5e7eb;padding:2px 6px;border-radius:4px;">${e.emp_id}</span></strong>
          <span style="font-size:12px;color:#4b5563;">${e.status}</span>
        </div>
        <div style="font-size:12px;color:#6b7280;">${e.email}</div>
        <div style="font-size:12px;color:#374151;margin:4px 0;">
          Rate: ${Number(e.hourly_rate) > 0 ? '₹' + Number(e.hourly_rate).toFixed(2) : 'not set'} · Present ${e.present_days} · Absent ${e.absent_days} · ${Number(e.total_hours).toFixed(2)} h · ₹${Number(e.total_earnings).toFixed(2)}
        </div>
        <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px;">
          ${e.status === 'pending' ? `<button class="btn-sm" onclick="adminEmpAction(${e.id}, 'approve')">Approve</button>` : ''}
          <button class="btn-sm" onclick="adminEmpAction(${e.id}, '${e.status === 'disabled' ? 'enable' : 'disable'}')">${e.status === 'disabled' ? 'Enable' : 'Disable'}</button>
          <button class="btn-sm" onclick="adminEmpAction(${e.id}, 'rate')">Set rate</button>
          <button class="btn-sm" onclick="adminEmpAction(${e.id}, 'reset')">Reset OTP</button>
        </div>
      </div>`).join('');
  }

  const logList = $('admin-shifts') || $('adminShifts');
  if (logList) {
    logList.innerHTML = shifts.map((s) => `
      <div class="log-item" style="border-bottom:1px solid #e5e7eb;padding:12px 0;">
        <div style="display:flex;justify-content:space-between;font-weight:600;">
          <span>${s.name} (${s.emp_id})</span>
          <span>${s.status === 'Absent' ? 'Absent' : '₹' + Number(s.earnings).toFixed(2)}</span>
        </div>
        <div style="font-size:12px;color:#4b5563;margin:4px 0;">
          ${s.status === 'Absent' ? s.in_date : `In ${s.in_date} ${s.in_time}<br>Out ${s.out_date} ${s.out_time}<br>${Number(s.hours).toFixed(2)} h × ₹${Number(s.rate).toFixed(2)}`}
        </div>
        <div style="display:flex;gap:6px;margin-top:6px;">
          ${s.status === 'Present' ? `<button class="btn-sm" onclick="editShiftRate(${s.id}, ${s.rate})">Edit rate</button>` : ''}
          <button class="btn-sm" onclick="deleteShift(${s.id})">Delete</button>
        </div>
      </div>`).join('');
  }
}

window.adminEmpAction = async (id, action) => {
  try {
    if (action === 'approve') await apiFetch(`/api/admin/employees/${id}`, { method: 'PATCH', body: JSON.stringify({ status: 'approved' }) });
    if (action === 'disable') await apiFetch(`/api/admin/employees/${id}`, { method: 'PATCH', body: JSON.stringify({ status: 'disabled' }) });
    if (action === 'enable') await apiFetch(`/api/admin/employees/${id}`, { method: 'PATCH', body: JSON.stringify({ status: 'approved' }) });
    if (action === 'rate') {
      const r = prompt('Enter hourly rate (₹):', '58.33');
      if (r === null) return;
      await apiFetch(`/api/admin/employees/${id}`, { method: 'PATCH', body: JSON.stringify({ hourly_rate: parseFloat(r) || 0 }) });
    }
    if (action === 'reset') {
      const p = prompt('Enter new password (min 6 chars):', '123456');
      if (!p || p.length < 6) return;
      await apiFetch(`/api/admin/employees/${id}`, { method: 'PATCH', body: JSON.stringify({ new_password: p }) });
    }
    showToast('Saved.');
    renderAdmin();
  } catch (err) {
    showToast(err.message, true);
  }
};

window.editShiftRate = async (id, oldRate) => {
  const r = prompt('Edit hourly rate (₹):', oldRate);
  if (r === null) return;
  await apiFetch(`/api/admin/shifts/${id}`, { method: 'PATCH', body: JSON.stringify({ rate: parseFloat(r) || 0 }) });
  showToast('Saved.');
  renderAdmin();
};

window.deleteShift = async (id) => {
  if (!confirm('Delete this entry?')) return;
  await apiFetch(`/api/admin/shifts/${id}`, { method: 'DELETE' });
  showToast('Deleted.');
  renderAdmin();
};

document.addEventListener('DOMContentLoaded', () => {
  initTabs();
  bindAuthForms();

  const shiftForm = $('shift-form') || $('shiftForm');
  if (shiftForm) {
    shiftForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await apiFetch('/api/shifts', {
          method: 'POST',
          body: JSON.stringify({
            status: ($('shift-status') || $('shiftStatus'))?.value || 'Present',
            in_date: ($('in-date') || $('inDate'))?.value,
            in_time: ($('in-time') || $('inTime'))?.value,
            out_date: ($('out-date') || $('outDate'))?.value,
            out_time: ($('out-time') || $('outTime'))?.value,
          }),
        });
        showToast('Saved.');
        renderEmployee(currentUser.employee);
      } catch (err) {
        showToast(err.message, true);
      }
    });
  }

  loadApp();
});
