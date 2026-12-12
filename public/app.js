const $ = (id) => document.getElementById(id);

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.getRegistrations().then((regs) => {
    regs.forEach((r) => r.unregister());
  }).catch(() => {});
}

let authToken = localStorage.getItem('rms_auth_token') || '';

function setAuthToken(t) {
  authToken = t || '';
  if (authToken) {
    localStorage.setItem('rms_auth_token', authToken);
  } else {
    localStorage.removeItem('rms_auth_token');
  }
}

// Hours, Minutes aur Seconds ko saaf dikhane ka helper (e.g., 17h 52m 48s)
function formatDurationHMS(decimalHours) {
  const totalSeconds = Math.max(0, Math.round((Number(decimalHours) || 0) * 3600));
  const hrs = Math.floor(totalSeconds / 3600);
  const mins = Math.floor((totalSeconds % 3600) / 60);
  const secs = totalSeconds % 60;
  return `${hrs}h ${String(mins).padStart(2, '0')}m ${String(secs).padStart(2, '0')}s`;
}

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
  toast._t = setTimeout(() => toast.classList.remove('show'), 3200);
}

async function apiFetch(url, opts = {}) {
  const headers = { 'Content-Type': 'application/json', ...(opts.headers || {}) };
  if (authToken) {
    headers.Authorization = `Bearer ${authToken}`;
  }
  const res = await fetch(url, {
    ...opts,
    headers,
    credentials: 'include',
    cache: 'no-store'
  });
  const text = await res.text();
  let data = {};
  try { data = JSON.parse(text); } catch { data = { error: text }; }
  if (!res.ok) {
    const err = new Error(data.error || 'Request failed');
    err.status = res.status;
    throw err;
  }
  return data;
}

window.switchAuthTab = function(targetId, btn) {
  document.querySelectorAll('.tab-btn').forEach((b) => b.classList.remove('active'));
  if (btn) btn.classList.add('active');
  document.querySelectorAll('.tab-panel').forEach((p) => {
    p.style.display = p.id === targetId ? 'block' : 'none';
  });
};

let currentEmpKey = 'default';
let cachedEmployeeShifts = [];
const getCheckinStorageKey = () => `rms_active_checkin_${currentEmpKey}`;

function getSavedCheckin() {
  try {
    return JSON.parse(localStorage.getItem(getCheckinStorageKey()) || 'null');
  } catch {
    return null;
  }
}

function saveCheckin(data) {
  localStorage.setItem(getCheckinStorageKey(), JSON.stringify(data));
}

function clearCheckin() {
  localStorage.removeItem(getCheckinStorageKey());
}

function findSubmittedShiftByDate(dateStr) {
  return cachedEmployeeShifts.find((s) => s.in_date === dateStr) || null;
}

let liveClockInterval = null;
const userEditedFields = new Set();

function getLocalDateTimeStrings() {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const dateStr = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  const timeStr = `${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;
  return { dateStr, timeStr };
}

function enableSecondsOnTimeInputs() {
  ['in-time', 'out-time'].forEach((id) => {
    const el = $(id);
    if (el) el.setAttribute('step', '1');
  });
}

function applyAttendanceWorkflowUI() {
  const statusVal = $('shift-status') ? $('shift-status').value : 'Present';
  const activeIn = getSavedCheckin();

  if (statusVal === 'Absent') {
    $('present-fields').style.display = 'none';
    $('checkin-banner').style.display = 'none';
    $('cancel-checkin-btn').style.display = 'none';
    $('in-date').disabled = false;
    $('shift-submit-btn').textContent = 'Submit Absent';
    return;
  }

  $('present-fields').style.display = 'block';

  if (!activeIn) {
    $('checkin-banner').style.display = 'none';
    $('cancel-checkin-btn').style.display = 'none';
    $('in-date').disabled = false;
    $('in-time').disabled = false;
    $('out-date').disabled = true;
    $('out-time').disabled = true;
    $('out-fields-box').style.opacity = '0.55';
    $('out-lock-tag').textContent = '(Locked — Submit In Date first)';
    $('shift-submit-btn').textContent = 'Submit In Date & Time';
  } else {
    $('checkin-banner').style.display = 'block';
    $('checkin-banner').textContent = `Checked In: ${activeIn.in_date} at ${activeIn.in_time} — Now submit Out Date & Time`;
    $('cancel-checkin-btn').style.display = 'block';

    $('in-date').value = activeIn.in_date;
    $('in-time').value = activeIn.in_time;
    $('in-date').disabled = true;
    $('in-time').disabled = true;

    $('out-date').disabled = false;
    $('out-time').disabled = false;
    $('out-fields-box').style.opacity = '1';
    $('out-lock-tag').textContent = '(Unlocked — Ready to Submit)';
    $('shift-submit-btn').textContent = 'Submit Out & Complete';
  }
}

function syncRealTimeDateTime(forceReset = false) {
  if (forceReset) userEditedFields.clear();
  enableSecondsOnTimeInputs();
  const { dateStr, timeStr } = getLocalDateTimeStrings();
  const activeIn = getSavedCheckin();

  if (!activeIn) {
    if ($('in-date') && !userEditedFields.has('in-date')) $('in-date').value = dateStr;
    if ($('in-time') && !userEditedFields.has('in-time')) $('in-time').value = timeStr;
  }
  if ($('out-date') && !userEditedFields.has('out-date')) $('out-date').value = dateStr;
  if ($('out-time') && !userEditedFields.has('out-time')) $('out-time').value = timeStr;
}

function startLiveDateTimeAutoFill() {
  syncRealTimeDateTime(true);
  applyAttendanceWorkflowUI();
  if (liveClockInterval) clearInterval(liveClockInterval);
  liveClockInterval = setInterval(() => syncRealTimeDateTime(false), 1000);
}

const toBackendContact = (val) => {
  const clean = String(val || '').trim();
  return /^\d{10}$/.test(clean) ? `${clean}@rms.local` : clean;
};
const formatContact = (val) => String(val || '').replace(/@rms\.local$/i, '');

function packWorkerDetails(name, aadhaar, bank, acc, ifsc) {
  return `${name} || AADHAAR:${aadhaar} | BANK:${bank} | ACC:${acc} | IFSC:${ifsc}`;
}

function parseWorkerDetails(rawName) {
  const str = String(rawName || '');
  if (!str.includes(' || ')) {
    return { name: str, aadhaar: '', bank: '', acc: '', ifsc: '' };
  }
  const [name, meta] = str.split(' || ');
  const get = (key) => {
    const m = meta.match(new RegExp(`${key}:([^|]+)`));
    return m ? m[1].trim() : '';
  };
  return {
    name: name.trim(),
    aadhaar: get('AADHAAR'),
    bank: get('BANK'),
    acc: get('ACC'),
    ifsc: get('IFSC')
  };
}

function showDashboardView(role) {
  $('auth-section').style.display = 'none';
  $('logout-btn').style.display = 'inline-block';
  if (role === 'admin') {
    $('employee-dashboard').style.display = 'none';
    $('admin-dashboard').style.display = 'block';
  } else {
    $('admin-dashboard').style.display = 'none';
    $('employee-dashboard').style.display = 'block';
    startLiveDateTimeAutoFill();
  }
}

function showLoginView() {
  if (liveClockInterval) clearInterval(liveClockInterval);
  $('auth-section').style.display = 'block';
  $('logout-btn').style.display = 'none';
  $('employee-dashboard').style.display = 'none';
  $('admin-dashboard').style.display = 'none';
}

async function loadApp(forcedRole = null) {
  try {
    let role = forcedRole;
    if (!role) {
      const me = await apiFetch('/api/me');
      role = me.role;
      if (me.empId) currentEmpKey = me.empId;
    }
    showDashboardView(role);

    if (role === 'admin') {
      await renderAdmin();
    } else {
      await renderEmployee();
    }
  } catch (err) {
    if (err && err.status === 401) {
      setAuthToken('');
      showLoginView();
    } else if (forcedRole) {
      showDashboardView(forcedRole);
      showToast(err.message || 'Data loading issue', true);
    } else {
      showLoginView();
    }
  }
}

async function renderEmployee() {
  const data = await apiFetch('/api/shifts');
  const { profile, shifts, summary } = data;
  cachedEmployeeShifts = shifts || [];
  if (profile && profile.empId) {
    currentEmpKey = profile.empId;
    applyAttendanceWorkflowUI();
  }

  $('emp-present').textContent = summary.present;
  $('emp-absent').textContent = summary.absent;
  $('emp-hours').style.fontSize = '18px';
  $('emp-hours').textContent = formatDurationHMS(summary.hours);
  $('emp-earnings').textContent = `₹${Number(summary.earnings).toFixed(2)}`;
  $('emp-rate').value = Number(profile.rate || 58.33).toFixed(2);

  $('shift-history').innerHTML = shifts.length
    ? shifts.map((s) => `
      <div style="border-bottom:1px solid #e5e7eb;padding:10px 0;">
        <div style="display:flex;justify-content:space-between;font-weight:600;">
          <span>${s.status}</span>
          <span>₹${Number(s.earnings).toFixed(2)}</span>
        </div>
        <div style="font-size:12px;color:#4b5563;margin-top:4px;">
          ${s.status === 'Absent' ? s.in_date : `In ${s.in_date} ${s.in_time} · Out ${s.out_date} ${s.out_time}<br><strong>${formatDurationHMS(s.hours)}</strong> × ₹${Number(s.rate).toFixed(2)}/hr`}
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
  $('adm-hours').style.fontSize = '18px';
  $('adm-hours').textContent = formatDurationHMS(totals.hours);
  $('adm-earnings').textContent = `₹${Number(totals.earnings).toFixed(2)}`;

  $('admin-employees').innerHTML = employees.length
    ? employees.map((e) => {
        const info = parseWorkerDetails(e.name);
        return `
      <div style="border-bottom:1px solid #e5e7eb;padding:12px 0;">
        <div style="display:flex;justify-content:space-between;align-items:center;">
          <strong>${info.name} <span style="font-size:11px;background:#e5e7eb;padding:2px 6px;border-radius:4px;">${e.emp_id}</span></strong>
          <span style="font-size:12px;color:#2563eb;font-weight:600;">${e.status}</span>
        </div>
        <div style="font-size:12px;color:#4b5563;margin-top:3px;">Mobile: <strong>${formatContact(e.email)}</strong></div>
        ${info.aadhaar ? `<div style="font-size:12px;color:#4b5563;">Aadhaar: <strong>${info.aadhaar}</strong></div>` : ''}
        ${info.bank ? `<div style="font-size:12px;color:#4b5563;">Bank: <strong>${info.bank}</strong> · A/c: <strong>${info.acc}</strong> · IFSC: <strong>${info.ifsc}</strong></div>` : ''}
        <div style="font-size:12px;color:#111827;margin:5px 0;">
          Hourly Rate: <strong>₹${Number(e.rate).toFixed(2)}</strong>
        </div>
        <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px;">
          ${e.status !== 'Approved' ? `<button class="btn-sm" onclick="adminEmpAction(${e.id}, 'Approved')">Approve</button>` : ''}
          ${e.status !== 'Deactivated' ? `<button class="btn-sm" onclick="adminEmpAction(${e.id}, 'Deactivated')">Disable</button>` : `<button class="btn-sm" onclick="adminEmpAction(${e.id}, 'Approved')">Enable</button>`}
          <button class="btn-sm" onclick="adminEmpRate(${e.id}, ${e.rate})">Set Rate</button>
          <button class="btn-sm" onclick="adminEmpPass(${e.id})">Reset Password</button>
        </div>
      </div>`;
      }).join('')
    : '<p style="color:#6b7280;font-size:13px;">No employees registered yet.</p>';

  $('admin-shifts').innerHTML = shifts.length
    ? shifts.map((s) => {
        const info = parseWorkerDetails(s.name);
        return `
      <div style="border-bottom:1px solid #e5e7eb;padding:12px 0;">
        <div style="display:flex;justify-content:space-between;font-weight:600;">
          <span>${info.name} (${s.emp_id})</span>
          <span>${s.status === 'Absent' ? 'Absent' : '₹' + Number(s.earnings).toFixed(2)}</span>
        </div>
        <div style="font-size:12px;color:#4b5563;margin:4px 0;">
          ${s.status === 'Absent' ? s.in_date : `In ${s.in_date} ${s.in_time}<br>Out ${s.out_date} ${s.out_time}<br><strong>${formatDurationHMS(s.hours)}</strong> × ₹${Number(s.rate).toFixed(2)}/hr`}
        </div>
        <div style="display:flex;gap:6px;margin-top:6px;">
          <button class="btn-sm" onclick="deleteShift(${s.id})">Delete</button>
        </div>
      </div>`;
      }).join('')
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
  enableSecondsOnTimeInputs();

  ['in-date', 'out-date', 'in-time', 'out-time'].forEach((fieldId) => {
    const el = $(fieldId);
    if (el) {
      el.addEventListener('input', () => userEditedFields.add(fieldId));
      el.addEventListener('change', () => userEditedFields.add(fieldId));
    }
  });

  $('logout-btn').onclick = async () => {
    await apiFetch('/api/logout', { method: 'POST' }).catch(() => {});
    setAuthToken('');
    showLoginView();
    showToast('Logged Out');
  };

  $('form-admin-login').addEventListener('submit', async (e) => {
    e.preventDefault();
    const [emailEl, pinEl] = e.target.querySelectorAll('input');
    try {
      const res = await apiFetch('/api/login', {
        method: 'POST',
        body: JSON.stringify({
          identifier: emailEl.value.trim(),
          password: pinEl.value.trim()
        })
      });
      if (res.token) setAuthToken(res.token);
      showToast('Admin Logged In!');
      await loadApp(res.role || 'admin');
    } catch (err) {
      showToast(err.message, true);
    }
  });

  $('form-emp-login').addEventListener('submit', async (e) => {
    e.preventDefault();
    const [idEl, passEl] = e.target.querySelectorAll('input');
    currentEmpKey = idEl.value.trim().toLowerCase() || 'default';
    try {
      const res = await apiFetch('/api/login', {
        method: 'POST',
        body: JSON.stringify({
          identifier: toBackendContact(idEl.value),
          password: passEl.value.trim()
        })
      });
      if (res.token) setAuthToken(res.token);
      showToast('Logged In!');
      await loadApp(res.role || 'employee');
    } catch (err) {
      showToast(err.message, true);
    }
  });

  $('form-emp-reg').addEventListener('submit', async (e) => {
    e.preventDefault();
    const empId = $('reg-emp-id').value.trim();
    const rawName = $('reg-name').value.trim();
    const mobile = $('reg-mobile').value.trim();
    const aadhaar = $('reg-aadhaar').value.trim();
    const bank = $('reg-bank').value.trim();
    const acc = $('reg-acc').value.trim();
    const ifsc = $('reg-ifsc').value.trim().toUpperCase();
    const password = $('reg-pass').value.trim();

    if (!/^\d{10}$/.test(mobile)) {
      showToast('Please enter a valid 10-digit mobile number', true);
      return;
    }
    if (!/^\d{12}$/.test(aadhaar)) {
      showToast('Please enter a valid 12-digit Aadhaar number', true);
      return;
    }
    if (!bank) {
      showToast('Please select a Bank Name', true);
      return;
    }
    if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(ifsc)) {
      showToast('Please enter a valid 11-character IFSC Code (e.g. SBIN0001234)', true);
      return;
    }

    try {
      const data = await apiFetch('/api/register', {
        method: 'POST',
        body: JSON.stringify({
          empId,
          name: packWorkerDetails(rawName, aadhaar, bank, acc, ifsc),
          email: toBackendContact(mobile),
          password
        })
      });
      showToast(data.message || 'Registered! Wait for admin approval.');
      e.target.reset();
    } catch (err) {
      showToast(err.message, true);
    }
  });

  $('shift-status').addEventListener('change', () => {
    applyAttendanceWorkflowUI();
  });

  $('cancel-checkin-btn').addEventListener('click', () => {
    if (!confirm('Cancel current check-in and reset In Date?')) return;
    clearCheckin();
    syncRealTimeDateTime(true);
    applyAttendanceWorkflowUI();
    showToast('Check-in reset.');
  });

  $('shift-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const statusVal = $('shift-status').value;
    const activeIn = getSavedCheckin();

    if (statusVal === 'Absent') {
      const selectedDate = $('in-date').value;
      if (!selectedDate) {
        showToast('Please select In Date first.', true);
        return;
      }
      if (activeIn) {
        showToast(`You already checked in on ${activeIn.in_date}. Complete or cancel check-in first.`, true);
        return;
      }
      const existing = findSubmittedShiftByDate(selectedDate);
      if (existing) {
        showToast(`You have already marked ${existing.status} for ${selectedDate}.`, true);
        return;
      }

      try {
        await apiFetch('/api/shifts', {
          method: 'POST',
          body: JSON.stringify({
            status: 'Absent',
            in_date: selectedDate,
            in_time: '',
            out_date: '',
            out_time: ''
          })
        });
        showToast('Absent Attendance Submitted.');
        syncRealTimeDateTime(true);
        applyAttendanceWorkflowUI();
        await renderEmployee();
      } catch (err) {
        showToast(err.message, true);
      }
      return;
    }

    if (!activeIn) {
      const inDate = $('in-date').value;
      const inTime = $('in-time').value;
      if (!inDate || !inTime) {
        showToast('Please enter In Date and In Time first.', true);
        return;
      }
      const existing = findSubmittedShiftByDate(inDate);
      if (existing) {
        showToast(`You have already marked ${existing.status} for ${inDate}.`, true);
        return;
      }
      saveCheckin({ in_date: inDate, in_time: inTime });
      userEditedFields.delete('out-date');
      userEditedFields.delete('out-time');
      syncRealTimeDateTime(false);
      applyAttendanceWorkflowUI();
      showToast('In Date & Time submitted! Out Date is now unlocked.');
      return;
    }

    try {
      await apiFetch('/api/shifts', {
        method: 'POST',
        body: JSON.stringify({
          status: 'Present',
          in_date: activeIn.in_date,
          in_time: activeIn.in_time,
          out_date: $('out-date').value,
          out_time: $('out-time').value
        })
      });
      clearCheckin();
      showToast('Attendance Submitted Successfully!');
      syncRealTimeDateTime(true);
      applyAttendanceWorkflowUI();
      await renderEmployee();
    } catch (err) {
      showToast(err.message, true);
    }
  });

  $('btn-payroll-csv').onclick = async () => {
    try {
      const res = await fetch('/api/admin/export.csv', {
        headers: authToken ? { Authorization: `Bearer ${authToken}` } : {},
        credentials: 'include'
      });
      const csv = await res.text();
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8;' }));
      a.download = 'rms-payroll.csv';
      a.click();
    } catch {
      showToast('CSV export failed', true);
    }
  };
  $('btn-detailed-csv').onclick = () => $('btn-payroll-csv').click();

  loadApp();
});
