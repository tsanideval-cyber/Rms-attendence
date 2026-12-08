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
  toast._t = setTimeout(() => toast.classList.remove('show'), 2800);
}

async function apiFetch(url, opts = {}) {
  const headers = { 'Content-Type': 'application/json', ...(opts.headers || {}) };
  const res = await fetch(url, {
    ...opts,
    headers,
    credentials: 'include'
  });
  const text = await res.text();
  let data = {};
  try { data = JSON.parse(text); } catch { data = { error: text }; }
  if (!res.ok) throw new Error(data.error || 'Request failed');
  return data;
}

window.switchAuthTab = function(targetId, btn) {
  document.querySelectorAll('.tab-btn').forEach((b) => b.classList.remove('active'));
  if (btn) btn.classList.add('active');
  document.querySelectorAll('.tab-panel').forEach((p) => {
    p.style.display = p.id === targetId ? 'block' : 'none';
  });
};

async function loadApp() {
  try {
    const me = await apiFetch('/api/me');
    $('auth-section').style.display = 'none';
    $('logout-btn').style.display = 'inline-block';

    if (me.role === 'admin') {
      $('employee-dashboard').style.display = 'none';
      $('admin-dashboard').style.display = 'block';
      await renderAdmin();
    } else {
      $('admin-dashboard').style.display = 'none';
      $('employee-dashboard').style.display = 'block';
      await renderEmployee();
    }
  } catch {
    $('auth-section').style.display = 'block';
    $('logout-btn').style.display = 'none';
    $('employee-dashboard').style.display = 'none';
    $('admin-dashboard').style.display = 'none';
  }
}

async function renderEmployee() {
  const data = await apiFetch('/api/shifts');
  const { profile, shifts, summary } = data;

  $('emp-present').textContent = summary.present;
  $('emp-absent').textContent = summary.absent;
  $('emp-hours').textContent = Number(summary.hours).toFixed(2);
  $('emp-earnings').textContent = `₹${Number(summary.earnings).toFixed(2)}`;
  $('emp-rate').value = Number(profile.rate || 0).toFixed(2);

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
  const [empRes, shiftRes] = await Promise.all([
    apiFetch('/api/admin/employees'),
    apiFetch('/api/admin/shifts')
  ]);

  const employees = empRes.employees || [];
  const shifts = shiftRes.shifts || [];
  const totals = shiftRes.totals || { hours: 0, earnings: 0 };

  const presentCount = shifts.filter((s) => s.status === 'Present').length;
  const absentCount = shifts.filter((s) => s.status === 'Absent').length;

  $('adm-present').textContent = presentCount;
  $('adm-absent').textContent = absentCount;
  $('adm-hours').textContent = Number(totals.hours).toFixed(2);
  $('adm-earnings').textContent = `₹${Number(totals.earnings).toFixed(2)}`;

  $('admin-employees').innerHTML = employees.length
    ? employees.map((e) => `
      <div style="border-bottom:1px solid #e5e7eb;padding:12px 0;">
        <div style="display:flex;justify-content:space-between;align-items:center;">
          <strong>${e.name} <span style="font-size:11px;background:#e5e7eb;padding:2px 6px;border-radius:4px;">${e.emp_id}</span></strong>
          <span style="font-size:12px;color:#2563eb;font-weight:600;">${e.status}</span>
        </div>
        <div style="font-size:12px;color:#6b7280;">${e.email}</div>
        <div style="font-size:12px;color:#374151;margin:4px 0;">
          Hourly Rate: ₹${Number(e.rate).toFixed(2)}
        </div>
        <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px;">
          ${e.status !== 'Approved' ? `<button class="btn-sm" onclick="adminEmpAction(${e.id}, 'Approved')">Approve</button>` : ''}
          ${e.status !== 'Deactivated' ? `<button class="btn-sm" onclick="adminEmpAction(${e.id}, 'Deactivated')">Disable</button>` : `<button class="btn-sm" onclick="adminEmpAction(${e.id}, 'Approved')">Enable</button>`}
          <button class="btn-sm" onclick="adminEmpRate(${e.id}, ${e.rate})">Set Rate</button>
          <button class="btn-sm" onclick="adminEmpPass(${e.id})">Reset Password</button>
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
          <button class="btn-sm" onclick="deleteShift(${s.id})">Delete</button>
        </div>
      </div>`).join('')
    : '<p style="color:#6b7280;font-size:13px;">No attendance entries yet.</p>';
}

window.adminEmpAction = async (id, status) => {
  try {
    await apiFetch(`/api/admin/employees/${id}/status`, {
      method: 'POST',
      body: JSON.stringify({ status })
    });
    showToast(`Status updated to ${status}`);
    renderAdmin();
  } catch (err) {
    showToast(err.message, true);
  }
};

window.adminEmpRate = async (id, currentRate) => {
  const r = prompt('Enter hourly rate (₹):', currentRate || '58.33');
  if (r === null) return;
  try {
    await apiFetch(`/api/admin/employees/${id}/rate`, {
      method: 'POST',
      body: JSON.stringify({ rate: parseFloat(r) || 0 })
    });
    showToast('Rate updated.');
    renderAdmin();
  } catch (err) {
    showToast(err.message, true);
  }
};

window.adminEmpPass = async (id) => {
  const p = prompt('Enter new password (min 6 chars):', '123456');
  if (!p || p.length < 6) return;
  try {
    await apiFetch(`/api/admin/employees/${id}/password`, {
      method: 'POST',
      body: JSON.stringify({ password: p })
    });
    showToast('Password reset.');
  } catch (err) {
    showToast(err.message, true);
  }
};

window.deleteShift = async (id) => {
  if (!confirm('Delete this entry?')) return;
  try {
    await apiFetch(`/api/admin/shifts/${id}`, { method: 'DELETE' });
    showToast('Deleted.');
    renderAdmin();
  } catch (err) {
    showToast(err.message, true);
  }
};

document.addEventListener('DOMContentLoaded', () => {
  $('logout-btn').onclick = async () => {
    await apiFetch('/api/logout', { method: 'POST' }).catch(() => {});
    location.reload();
  };

  // Admin Login (First Tab)
  $('form-admin-login').addEventListener('submit', async (e) => {
    e.preventDefault();
    const [emailEl, pinEl] = e.target.querySelectorAll('input');
    try {
      await apiFetch('/api/login', {
        method: 'POST',
        body: JSON.stringify({
          identifier: emailEl.value.trim(),
          password: pinEl.value.trim()
        })
      });
      showToast('Admin Logged In!');
      await loadApp();
    } catch (err) {
      showToast(err.message, true);
    }
  });

  // Employee Login (Second Tab)
  $('form-emp-login').addEventListener('submit', async (e) => {
    e.preventDefault();
    const [idEl, passEl] = e.target.querySelectorAll('input');
    try {
      await apiFetch('/api/login', {
        method: 'POST',
        body: JSON.stringify({
          identifier: idEl.value.trim(),
          password: passEl.value.trim()
        })
      });
      showToast('Logged In!');
      await loadApp();
    } catch (err) {
      showToast(err.message, true);
    }
  });

  // Employee Register (Third Tab)
  $('form-emp-reg').addEventListener('submit', async (e) => {
    e.preventDefault();
    const [empEl, nameEl, emailEl, passEl] = e.target.querySelectorAll('input');
    try {
      const data = await apiFetch('/api/register', {
        method: 'POST',
        body: JSON.stringify({
          empId: empEl.value.trim(),
          name: nameEl.value.trim(),
          email: emailEl.value.trim(),
          password: passEl.value.trim()
        })
      });
      showToast(data.message || 'Registered! Wait for admin approval.');
      e.target.reset();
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
          out_time: $('out-time').value
        })
      });
      showToast('Attendance Saved.');
      e.target.reset();
      await renderEmployee();
    } catch (err) {
      showToast(err.message, true);
    }
  });

  $('btn-payroll-csv').onclick = () => { window.location.href = '/api/admin/export.csv'; };
  $('btn-detailed-csv').onclick = () => { window.location.href = '/api/admin/export.csv'; };

  loadApp();
});
