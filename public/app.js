let token = localStorage.getItem('rms_token') || '';
let currentUser = null;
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
  const res = await fetch(url, { ...opts, headers });
  const text = await res.text();
  let data = {};
  try { data = JSON.parse(text); } catch { data = { error: text }; }
  if (!res.ok) throw new Error(data.error || 'Request failed');
  return data;
}

function initTabs() {
  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = btn.getAttribute('data-tab');
      document.querySelectorAll('.tab-btn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      document.querySelectorAll('.tab-panel').forEach((p) => {
        p.style.display = p.id === target ? 'block' : 'none';
      });
    });
  });
}

async function loadApp() {
  if (!token) return;
  try {
    const me = await apiFetch('/api/me');
    currentUser = me;
    $('auth-section').style.display = 'none';
    $('logout-btn').style.display = 'inline-block';

    if (me.role === 'admin') {
      $('employee-dashboard').style.display = 'none';
      $('admin-dashboard').style.display = 'block';
      await renderAdmin();
    } else {
      $('admin-dashboard').style.display = 'none';
      $('employee-dashboard').style.display = 'block';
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

  $('emp-present').textContent = present;
  $('emp-absent').textContent = absent;
  $('emp-hours').textContent = hours.toFixed(2);
  $('emp-earnings').textContent = `₹${earnings.toFixed(2)}`;
  $('emp-rate').value = Number(emp.hourly_rate || 0).toFixed(2);

  $('shift-history').innerHTML = shifts.length
    ? shifts.map((s) => `
      <div style="border-bottom:1px solid #e5e7eb;padding:10px 0;">
        <div style="display:flex;justify-content:space-between;font-weight:600;">
          <span>${s.status}</span>
          <span>₹${Number(s.earnings).toFixed(2)}</span>
        </div>
        <div style="font-size:12px;color:#4b5563;margin-top:4px;">
          ${s.status === 'Absent' ? s.in_date : `In ${s.in_date} ${s.in_time} · Out ${s.out_date} ${s.out_time}<br>${Number(s.hours).toFixed(2)} h × ₹${Number(s.rate).toFixed(2)}`}
        </div>
      </div>`).join('')
    : '<p style="color:#6b7280;font-size:13px;">No shifts yet.</p>';
}

async function renderAdmin() {
  const [summary, employees, shifts] = await Promise.all([
    apiFetch('/api/admin/summary'),
    apiFetch('/api/admin/employees'),
    apiFetch('/api/admin/shifts'),
  ]);

  $('adm-present').textContent = summary.present_days;
  $('adm-absent').textContent = summary.absent_days;
  $('adm-hours').textContent = Number(summary.total_hours).toFixed(2);
  $('adm-earnings').textContent = `₹${Number(summary.total_earnings).toFixed(2)}`;

  $('admin-employees').innerHTML = employees.length
    ? employees.map((e) => `
      <div style="border-bottom:1px solid #e5e7eb;padding:12px 0;">
        <div style="display:flex;justify-content:space-between;align-items:center;">
          <strong>${e.name} <span style="font-size:11px;background:#e5e7eb;padding:2px 6px;border-radius:4px;">${e.emp_id}</span></strong>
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
      </div>`).join('')
    : '<p style="color:#6b7280;font-size:13px;">No employees registered yet.</p>';

  $('admin-shifts').innerHTML = shifts.length
    ? shifts.map((s) => `
      <div style="border-bottom:1px solid #e5e7eb;padding:12px 0;">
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
      </div>`).join('')
    : '<p style="color:#6b7280;font-size:13px;">No attendance entries yet.</p>';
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

async function exportCSV(type) {
  try {
    const res = await fetch(`/api/admin/export.csv?type=${type}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const csv = await res.text();
    const blob = new Blob([csv], { type: 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `rms_${type}.csv`;
    a.click();
    showToast('CSV Downloaded.');
  } catch {
    showToast('Export failed', true);
  }
}

document.addEventListener('DOMContentLoaded', () => {
  initTabs();

  $('logout-btn').onclick = () => {
    token = '';
    currentUser = null;
    localStorage.removeItem('rms_token');
    location.reload();
  };

  $('form-admin-login').addEventListener('submit', async (e) => {
    e.preventDefault();
    const [emailEl, pinEl] = e.target.querySelectorAll('input');
    try {
      const data = await apiFetch('/api/admin/login', {
        method: 'POST',
        body: JSON.stringify({ email: emailEl.value.trim(), pin: pinEl.value.trim() }),
      });
      token = data.token;
      localStorage.setItem('rms_token', token);
      await loadApp();
    } catch (err) {
      showToast(err.message, true);
    }
  });

  $('form-emp-reg').addEventListener('submit', async (e) => {
    e.preventDefault();
    const [empEl, nameEl, emailEl, passEl] = e.target.querySelectorAll('input');
    try {
      const data = await apiFetch('/api/register', {
        method: 'POST',
        body: JSON.stringify({
          emp_id: empEl.value.trim(),
          name: nameEl.value.trim(),
          email: emailEl.value.trim(),
          password: passEl.value.trim(),
        }),
      });
      showToast(data.message || 'Registered!');
      e.target.reset();
    } catch (err) {
      showToast(err.message, true);
    }
  });

  $('form-emp-login').addEventListener('submit', async (e) => {
    e.preventDefault();
    const [idEl, passEl] = e.target.querySelectorAll('input');
    try {
      const data = await apiFetch('/api/login', {
        method: 'POST',
        body: JSON.stringify({ identifier: idEl.value.trim(), password: passEl.value.trim() }),
      });
      token = data.token;
      localStorage.setItem('rms_token', token);
      await loadApp();
    } catch (err) {
      showToast(err.message, true);
    }
  });

  $('shift-status').addEventListener('change', (e) => {
    $('present-fields').style.display = e.target.value === 'Absent' ? 'none' : 'block';
  });

  $('shift-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await apiFetch('/api/shifts', {
        method: 'POST',
        body: JSON.stringify({
          status: $('shift-status').value,
          in_date: $('in-date').value,
          in_time: $('in-time').value,
          out_date: $('out-date').value,
          out_time: $('out-time').value,
        }),
      });
      showToast('Saved.');
      renderEmployee(currentUser.employee);
    } catch (err) {
      showToast(err.message, true);
    }
  });

  $('btn-payroll-csv').onclick = () => exportCSV('payroll');
  $('btn-detailed-csv').onclick = () => exportCSV('detailed');

  loadApp();
});
