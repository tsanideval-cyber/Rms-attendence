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

// Persistent Unique Device ID (1 Phone = 1 Employee Lock)
function getDeviceId() {
  let did = localStorage.getItem('rms_device_uid');
  if (!did) {
    did = 'DEV-' + Math.random().toString(36).slice(2, 10).toUpperCase() + '-' + Date.now().toString(36).toUpperCase();
    localStorage.setItem('rms_device_uid', did);
  }
  return did;
}

function formatDurationHMS(decimalHours) {
  const totalSeconds = Math.max(0, Math.round((Number(decimalHours) || 0) * 3600));
  const hrs = Math.floor(totalSeconds / 3600);
  const mins = Math.floor((totalSeconds % 3600) / 60);
  const secs = totalSeconds % 60;
  return `${hrs}h ${String(mins).padStart(2, '0')}m ${String(secs).padStart(2, '0')}s`;
}

// English Voice Error Alert (Text-to-Speech)
function speakErrorVoice(text) {
  try {
    if (!('speechSynthesis' in window)) return;
    window.speechSynthesis.cancel();
    const cleanText = String(text || '').replace(/[₹]/g, 'Rupees ').replace(/[^\w\s.,!?()-]/g, ' ');
    const utter = new SpeechSynthesisUtterance(cleanText);
    utter.lang = 'en-US';
    utter.rate = 0.98;
    utter.pitch = 1.0;
    window.speechSynthesis.speak(utter);
  } catch {}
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
  toast._t = setTimeout(() => toast.classList.remove('show'), 4200);

  if (isError) {
    speakErrorVoice(msg);
  }
}

// Compress Selfie Photo to lightweight JPEG Data URL
function compressSelfieFile(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        const maxW = 320;
        const scale = Math.min(1, maxW / img.width);
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL('image/jpeg', 0.65));
      };
      img.onerror = () => reject(new Error('Invalid selfie image'));
      img.src = reader.result;
    };
    reader.onerror = () => reject(new Error('Could not read selfie photo'));
    reader.readAsDataURL(file);
  });
}

function getCurrentDeviceGPS() {
  return new Promise((resolve, reject) => {
    if (!('geolocation' in navigator)) {
      reject(new Error('GPS is not supported on this device.'));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        resolve({
          lat: Number(pos.coords.latitude.toFixed(6)),
          lng: Number(pos.coords.longitude.toFixed(6))
        });
      },
      (err) => {
        if (err && err.code === 1) {
          reject(new Error('Location permission denied. Please allow GPS location in phone settings.'));
        } else if (err && err.code === 2) {
          reject(new Error('GPS signal unavailable. Please turn on device Location and try again.'));
        } else {
          reject(new Error('Location request timed out. Please turn on GPS and try again.'));
        }
      },
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 }
    );
  });
}

function calcDistanceMetersClient(lat1, lon1, lat2, lon2) {
  const R = 6371000;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) *
    Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return R * (2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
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
let activeWorkLocation = null;
let latestSelfieDataUrl = '';
let isSubmittingShift = false;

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
  latestSelfieDataUrl = '';
  if ($('selfie-input')) $('selfie-input').value = '';
  if ($('selfie-preview')) $('selfie-preview').style.display = 'none';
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

// Button state helper: har click aur stage par rang aur text badalna
function setSubmitButtonState(text, bgGradient, disabled = false) {
  const btn = $('shift-submit-btn');
  if (!btn) return;
  btn.textContent = text;
  btn.style.background = bgGradient;
  btn.disabled = disabled;
  btn.style.opacity = disabled ? '0.8' : '1';
  btn.style.cursor = disabled ? 'wait' : 'pointer';
}

function applyAttendanceWorkflowUI() {
  if (isSubmittingShift) return;
  const statusVal = $('shift-status') ? $('shift-status').value : 'Present';
  const activeIn = getSavedCheckin();

  if (statusVal === 'Absent') {
    $('present-fields').style.display = 'none';
    $('checkin-banner').style.display = 'none';
    $('cancel-checkin-btn').style.display = 'none';
    $('in-date').disabled = false;
    setSubmitButtonState('Submit Absent', 'linear-gradient(135deg, #dc2626 0%, #e11d48 100%)', false);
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
    setSubmitButtonState('Submit In Date & Time', 'linear-gradient(135deg, #2563eb 0%, #4f46e5 50%, #7c3aed 100%)', false);
  } else {
    $('checkin-banner').style.display = 'block';
    $('checkin-banner').textContent = `✓ Checked In: ${activeIn.in_date} at ${activeIn.in_time} — Now submit Out Date & Time`;
    $('cancel-checkin-btn').style.display = 'block';

    $('in-date').value = activeIn.in_date;
    $('in-time').value = activeIn.in_time;
    $('in-date').disabled = true;
    $('in-time').disabled = true;

    if (activeIn.selfie && $('selfie-preview')) {
      latestSelfieDataUrl = activeIn.selfie;
      $('selfie-preview').src = activeIn.selfie;
      $('selfie-preview').style.display = 'block';
    }

    $('out-date').disabled = false;
    $('out-time').disabled = false;
    $('out-fields-box').style.opacity = '1';
    $('out-lock-tag').textContent = '(Unlocked — Ready to Submit)';
    setSubmitButtonState('✓ In-Time Saved! Now Submit Out & Complete', 'linear-gradient(135deg, #059669 0%, #10b981 100%)', false);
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

async function verifyEmployeeWorkLocation() {
  if (!activeWorkLocation || !activeWorkLocation.enabled) {
    return { lat: null, lng: null };
  }
  const pos = await getCurrentDeviceGPS();
  const dist = Math.round(
    calcDistanceMetersClient(activeWorkLocation.lat, activeWorkLocation.lng, pos.lat, pos.lng)
  );
  const maxRadius = Number(activeWorkLocation.radius) || 100;
  if (dist > maxRadius) {
    throw new Error(`Wrong location! You are ${dist} meters away from the work site. Allowed range is ${maxRadius} meters.`);
  }
  return pos;
}

async function renderEmployee() {
  const data = await apiFetch('/api/shifts');
  const { profile, shifts, summary, workLocation } = data;
  cachedEmployeeShifts = shifts || [];
  activeWorkLocation = workLocation || null;

  const gpsBox = $('emp-gps-status');
  if (gpsBox) {
    if (activeWorkLocation && activeWorkLocation.enabled) {
      gpsBox.style.background = '#fef3c7';
      gpsBox.style.borderColor = '#f59e0b';
      gpsBox.style.color = '#92400e';
      gpsBox.textContent = `GPS Lock Active: Attendance allowed only within ${activeWorkLocation.radius}m of Work Site.`;
    } else {
      gpsBox.style.background = '#eef2ff';
      gpsBox.style.borderColor = '#c7d2fe';
      gpsBox.style.color = '#1e3a8a';
      gpsBox.textContent = 'GPS Lock: Off (Any location allowed)';
    }
  }

  if (profile && profile.empId) {
    currentEmpKey = profile.empId;
    applyAttendanceWorkflowUI();
  }

  $('emp-present').textContent = summary.present;
  $('emp-absent').textContent = summary.absent;
  $('emp-hours').style.fontSize = '17px';
  $('emp-hours').textContent = formatDurationHMS(summary.hours);
  $('emp-earnings').textContent = `₹${Number(summary.netPayable ?? summary.earnings).toFixed(2)}`;
  $('emp-rate').value = Number(profile.rate || 58.33).toFixed(2);

  if ($('emp-advance-note')) {
    if (Number(summary.advance) > 0) {
      $('emp-advance-note').style.display = 'block';
      $('emp-advance-note').textContent = `Gross Earnings: ₹${Number(summary.earnings).toFixed(2)} | Advance Taken: -₹${Number(summary.advance).toFixed(2)} | Net Payable: ₹${Number(summary.netPayable).toFixed(2)}`;
    } else {
      $('emp-advance-note').style.display = 'none';
    }
  }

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

function getShiftFilterQueryString() {
  const params = new URLSearchParams();
  const q = $('flt-q') ? $('flt-q').value.trim() : '';
  const from = $('flt-from') ? $('flt-from').value : '';
  const to = $('flt-to') ? $('flt-to').value : '';
  if (q) params.set('q', q);
  if (from) params.set('from', from);
  if (to) params.set('to', to);
  const str = params.toString();
  return str ? `?${str}` : '';
}

window.viewSelfieModal = (dataUrl) => {
  if (!dataUrl) {
    showToast('No selfie photo attached for this entry.', true);
    return;
  }
  const win = window.open('', '_blank');
  if (win) {
    win.document.write(`<title>Attendance Selfie</title><body style="margin:0;background:#0f172a;display:flex;align-items:center;justify-content:center;height:100vh;"><img src="${dataUrl}" style="max-width:95%;max-height:95%;border-radius:12px;border:3px solid #22c55e;"/></body>`);
  }
};

window.sendWhatsAppSlip = (mobile, empId, name, presentDays, absentDays, hms, gross, advance, netPayable) => {
  const cleanPhone = String(mobile || '').replace(/\D/g, '');
  const phoneWithCode = cleanPhone.length === 10 ? `91${cleanPhone}` : cleanPhone;
  const msg =
    `*RMS Attendance - Salary Slip*\n` +
    `Employee: ${name} (${empId})\n` +
    `Present Days: ${presentDays} | Absent: ${absentDays}\n` +
    `Working Time: ${hms}\n` +
    `Gross Earnings: Rs.${Number(gross).toFixed(2)}\n` +
    `Advance Deducted: Rs.${Number(advance).toFixed(2)}\n` +
    `*Net Payable: Rs.${Number(netPayable).toFixed(2)}*`;
  const url = `https://wa.me/${phoneWithCode}?text=${encodeURIComponent(msg)}`;
  window.open(url, '_blank');
};

async function renderAdmin() {
  const filterQS = getShiftFilterQueryString();
  const [empRes, shiftRes, locRes] = await Promise.all([
    apiFetch('/api/admin/employees'),
    apiFetch(`/api/admin/shifts${filterQS}`),
    apiFetch('/api/admin/location').catch(() => ({ location: null }))
  ]);

  const loc = locRes.location;
  if ($('adm-loc-status')) {
    if (loc && loc.enabled) {
      $('adm-loc-status').style.color = '#059669';
      $('adm-loc-status').textContent = `Active: ${loc.lat}, ${loc.lng} (Radius: ${loc.radius}m)`;
      $('adm-lat').value = loc.lat;
      $('adm-lng').value = loc.lng;
      $('adm-radius').value = loc.radius;
    } else {
      $('adm-loc-status').style.color = '#dc2626';
      $('adm-loc-status').textContent = 'GPS Lock is currently OFF. Tap button below at your site to enable.';
    }
  }

  const employees = empRes.employees || [];
  const shifts = shiftRes.shifts || [];
  const totals = shiftRes.totals || { hours: 0, earnings: 0 };

  const presentCount = shifts.filter((s) => s.status === 'Present').length;
  const absentCount = shifts.filter((s) => s.status === 'Absent').length;

  $('adm-present').textContent = presentCount;
  $('adm-absent').textContent = absentCount;
  $('adm-hours').style.fontSize = '17px';
  $('adm-hours').textContent = formatDurationHMS(totals.hours);
  $('adm-earnings').textContent = `₹${Number(totals.earnings).toFixed(2)}`;

  if (employees.length) {
    let totalGrossAll = 0;
    let totalAdvAll = 0;
    let totalNetAll = 0;

    const rowsHtml = employees.map((e, idx) => {
      const info = parseWorkerDetails(e.name);
      const mobile = formatContact(e.email);
      const empShifts = shifts.filter((s) => s.emp_id === e.emp_id);
      const pDays = empShifts.filter((s) => s.status === 'Present').length;
      const aDays = empShifts.filter((s) => s.status === 'Absent').length;
      const empHrs = empShifts.reduce((a, s) => a + Number(s.hours || 0), 0);
      const gross = empShifts.reduce((a, s) => a + Number(s.earnings || 0), 0);
      const adv = Number(e.advance || 0);
      const net = Math.max(0, gross - adv);

      totalGrossAll += gross;
      totalAdvAll += adv;
      totalNetAll += net;

      const badgeCls = e.status === 'Approved' ? 'badge-ok' : (e.status === 'Pending Approval' ? 'badge-warn' : 'badge-bad');

      return `
        <tr>
          <td><strong>${idx + 1}</strong></td>
          <td><strong>${e.emp_id}</strong></td>
          <td><strong>${info.name}</strong></td>
          <td>${mobile}</td>
          <td>${info.bank ? `${info.bank} (${info.acc} / ${info.ifsc})` : '-'}</td>
          <td><span class="${badgeCls}">${e.status}</span></td>
          <td>₹${Number(e.rate).toFixed(2)}</td>
          <td>${pDays}P / ${aDays}A</td>
          <td>₹${gross.toFixed(2)}</td>
          <td style="color:#dc2626;font-weight:700;">₹${adv.toFixed(2)}</td>
          <td style="color:#15803d;font-weight:800;">₹${net.toFixed(2)}</td>
          <td>
            <div style="display:flex;gap:4px;">
              ${e.status !== 'Approved' ? `<button class="btn-sm" onclick="adminEmpAction(${e.id}, 'Approved')">Approve</button>` : ''}
              ${e.status !== 'Deactivated' ? `<button class="btn-sm" onclick="adminEmpAction(${e.id}, 'Deactivated')">Disable</button>` : `<button class="btn-sm" onclick="adminEmpAction(${e.id}, 'Approved')">Enable</button>`}
              <button class="btn-sm" onclick="adminEmpRate(${e.id}, ${e.rate})">Rate</button>
              <button class="btn-sm" onclick="adminEmpAdvance(${e.id}, ${adv})">Advance</button>
              <button class="btn-sm" onclick="adminEmpUnlockDevice(${e.id})">${e.device_id ? 'Unlock Phone' : 'No Lock'}</button>
              <button class="btn-sm" onclick="adminEmpPass(${e.id})">Reset Pass</button>
              <button class="btn-wa" onclick="sendWhatsAppSlip('${mobile}', '${e.emp_id}', '${info.name.replace(/'/g, '')}', ${pDays}, ${aDays}, '${formatDurationHMS(empHrs)}', ${gross.toFixed(2)}, ${adv.toFixed(2)}, ${net.toFixed(2)})">WhatsApp Slip</button>
            </div>
          </td>
        </tr>`;
    }).join('');

    $('admin-employees').innerHTML = `
      <div class="excel-wrap">
        <table class="excel-table">
          <thead>
            <tr>
              <th>Sr.</th>
              <th>Emp ID</th>
              <th>Employee Name</th>
              <th>Mobile</th>
              <th>Bank / A/c / IFSC</th>
              <th>Status</th>
              <th>Rate/hr</th>
              <th>Attendance</th>
              <th>Gross</th>
              <th>Advance</th>
              <th>Net Payable</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>${rowsHtml}</tbody>
          <tfoot>
            <tr>
              <td colspan="8">TOTAL (${employees.length} Employees)</td>
              <td>₹${totalGrossAll.toFixed(2)}</td>
              <td>₹${totalAdvAll.toFixed(2)}</td>
              <td>₹${totalNetAll.toFixed(2)}</td>
              <td></td>
            </tr>
          </tfoot>
        </table>
      </div>`;
  } else {
    $('admin-employees').innerHTML = '<p style="color:#6b7280;font-size:13px;">No employees registered yet.</p>';
  }

  if (shifts.length) {
    const shiftRows = shifts.map((s, idx) => {
      const info = parseWorkerDetails(s.name);
      const stBadge = s.status === 'Present' ? 'badge-ok' : 'badge-bad';
      return `
        <tr>
          <td>${idx + 1}</td>
          <td><strong>${s.emp_id}</strong></td>
          <td>${info.name}</td>
          <td>${s.in_date}</td>
          <td>${s.status === 'Absent' ? '-' : s.in_time}</td>
          <td>${s.status === 'Absent' ? '-' : s.out_date}</td>
          <td>${s.status === 'Absent' ? '-' : s.out_time}</td>
          <td><span class="${stBadge}">${s.status}</span></td>
          <td><strong>${s.status === 'Absent' ? '0h 00m 00s' : formatDurationHMS(s.hours)}</strong></td>
          <td>₹${Number(s.rate).toFixed(2)}</td>
          <td style="font-weight:800;">₹${Number(s.earnings).toFixed(2)}</td>
          <td>
            <div style="display:flex;gap:4px;">
              ${s.selfie ? `<button class="btn-sm" onclick="viewSelfieModal('${s.selfie}')">View Selfie</button>` : ''}
              <button class="btn-sm" onclick="deleteShift(${s.id})">Delete</button>
            </div>
          </td>
        </tr>`;
    }).join('');

    $('admin-shifts').innerHTML = `
      <div class="excel-wrap">
        <table class="excel-table">
          <thead>
            <tr>
              <th>Sr.</th>
              <th>Emp ID</th>
              <th>Name</th>
              <th>In Date</th>
              <th>In Time</th>
              <th>Out Date</th>
              <th>Out Time</th>
              <th>Status</th>
              <th>Working Time</th>
              <th>Rate</th>
              <th>Earnings</th>
              <th>Proof / Action</th>
            </tr>
          </thead>
          <tbody>${shiftRows}</tbody>
          <tfoot>
            <tr>
              <td colspan="8">TOTAL (${shifts.length} Entries)</td>
              <td>${formatDurationHMS(totals.hours)}</td>
              <td>-</td>
              <td>₹${Number(totals.earnings).toFixed(2)}</td>
              <td></td>
            </tr>
          </tfoot>
        </table>
      </div>`;
  } else {
    $('admin-shifts').innerHTML = '<p style="color:#6b7280;font-size:13px;">No attendance entries found.</p>';
  }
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

window.adminEmpAdvance = async (id, currentAdv) => {
  const amt = prompt(`Current Advance is ₹${Number(currentAdv).toFixed(2)}.\nEnter NEW advance amount to ADD (or enter 0 after clearing salary):`, '500');
  if (amt === null) return;
  const val = parseFloat(amt);
  if (!(val >= 0)) {
    showToast('Please enter a valid advance amount.', true);
    return;
  }
  const mode = val === 0 ? 'set' : 'add';
  try {
    await apiFetch(`/api/admin/employees/${id}/advance`, {
      method: 'POST',
      body: JSON.stringify({ amount: val, mode })
    });
    showToast(val === 0 ? 'Advance cleared to zero.' : `Added ₹${val} to advance.`);
    renderAdmin();
  } catch (err) {
    showToast(err.message, true);
  }
};

window.adminEmpUnlockDevice = async (id) => {
  if (!confirm('Unlock registered phone for this employee so they can login on a new phone?')) return;
  try {
    await apiFetch(`/api/admin/employees/${id}/unlock-device`, { method: 'POST' });
    showToast('Device lock cleared for this employee.');
    renderAdmin();
  } catch (err) {
    showToast(err.message, true);
  }
};

window.adminEmpPass = async (id) => {
  const p = prompt('Enter new password (min 6 chars):', '123456');
  if (!p) return;
  if (p.length < 6) {
    showToast('Password must be at least 6 characters.', true);
    return;
  }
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

  if ($('selfie-input')) {
    $('selfie-input').addEventListener('change', async (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      try {
        latestSelfieDataUrl = await compressSelfieFile(file);
        if ($('selfie-preview')) {
          $('selfie-preview').src = latestSelfieDataUrl;
          $('selfie-preview').style.display = 'block';
        }
        if (!getSavedCheckin() && $('shift-status').value === 'Present') {
          setSubmitButtonState('✓ Selfie Ready — Submit In Date & Time', 'linear-gradient(135deg, #2563eb 0%, #059669 100%)', false);
        }
        showToast('Selfie captured!');
      } catch (err) {
        showToast(err.message, true);
      }
    });
  }

  $('logout-btn').onclick = async () => {
    await apiFetch('/api/logout', { method: 'POST' }).catch(() => {});
    setAuthToken('');
    showLoginView();
    showToast('Logged Out');
  };

  if ($('btn-capture-gps')) {
    $('btn-capture-gps').onclick = async () => {
      try {
        $('btn-capture-gps').textContent = 'Getting GPS location...';
        const pos = await getCurrentDeviceGPS();
        $('adm-lat').value = pos.lat;
        $('adm-lng').value = pos.lng;
        showToast('Current GPS location captured! Now tap Save Work Location.');
      } catch (err) {
        showToast(err.message, true);
      } finally {
        $('btn-capture-gps').textContent = 'Use My Current Location (GPS)';
      }
    };
  }

  if ($('btn-save-gps')) {
    $('btn-save-gps').onclick = async () => {
      const lat = parseFloat($('adm-lat').value);
      const lng = parseFloat($('adm-lng').value);
      const radius = parseInt($('adm-radius').value, 10) || 100;
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
        showToast('Please tap Use My Current Location first to fill latitude and longitude.', true);
        return;
      }
      try {
        await apiFetch('/api/admin/location', {
          method: 'POST',
          body: JSON.stringify({ enabled: true, lat, lng, radius })
        });
        showToast(`Work site GPS saved with ${radius} meters range.`);
        renderAdmin();
      } catch (err) {
        showToast(err.message, true);
      }
    };
  }

  if ($('btn-disable-gps')) {
    $('btn-disable-gps').onclick = async () => {
      try {
        await apiFetch('/api/admin/location', {
          method: 'POST',
          body: JSON.stringify({ enabled: false })
        });
        showToast('GPS location lock turned off.');
        renderAdmin();
      } catch (err) {
        showToast(err.message, true);
      }
    };
  }

  if ($('btn-apply-filter')) {
    $('btn-apply-filter').onclick = () => renderAdmin();
  }
  if ($('btn-reset-filter')) {
    $('btn-reset-filter').onclick = () => {
      if ($('flt-q')) $('flt-q').value = '';
      if ($('flt-from')) $('flt-from').value = '';
      if ($('flt-to')) $('flt-to').value = '';
      renderAdmin();
    };
  }

  $('form-admin-login').addEventListener('submit', async (e) => {
    e.preventDefault();
    const [emailEl, pinEl] = e.target.querySelectorAll('input');
    const emailVal = emailEl.value.trim();
    const pinVal = pinEl.value.trim();
    if (!emailVal) {
      showToast('Please enter admin email.', true);
      return;
    }
    if (!pinVal || pinVal.length < 6) {
      showToast('Please enter your 6-digit admin PIN.', true);
      return;
    }
    try {
      const res = await apiFetch('/api/login', {
        method: 'POST',
        body: JSON.stringify({ identifier: emailVal, password: pinVal })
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
    const idVal = idEl.value.trim();
    const passVal = passEl.value.trim();
    if (!idVal) {
      showToast('Please enter your Employee ID or mobile number.', true);
      return;
    }
    if (!passVal) {
      showToast('Please enter your password.', true);
      return;
    }
    currentEmpKey = idVal.toLowerCase() || 'default';
    try {
      const res = await apiFetch('/api/login', {
        method: 'POST',
        body: JSON.stringify({
          identifier: toBackendContact(idVal),
          password: passVal,
          deviceId: getDeviceId()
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

    if (!empId) {
      showToast('Please enter your Employee ID.', true);
      return;
    }
    if (!rawName) {
      showToast('Please enter your full name.', true);
      return;
    }
    if (!/^\d{10}$/.test(mobile)) {
      showToast('Please enter a valid 10-digit mobile number.', true);
      return;
    }
    if (!/^\d{12}$/.test(aadhaar)) {
      showToast('Please enter a valid 12-digit Aadhaar number.', true);
      return;
    }
    if (!bank) {
      showToast('Please select your bank name.', true);
      return;
    }
    if (!acc || acc.length < 6) {
      showToast('Please enter a valid bank account number.', true);
      return;
    }
    if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(ifsc)) {
      showToast('Please enter a valid 11-character IFSC Code.', true);
      return;
    }
    if (password.length < 6) {
      showToast('Password must be at least 6 characters.', true);
      return;
    }

    try {
      const data = await apiFetch('/api/register', {
        method: 'POST',
        body: JSON.stringify({
          empId,
          name: packWorkerDetails(rawName, aadhaar, bank, acc, ifsc),
          email: toBackendContact(mobile),
          password,
          deviceId: getDeviceId()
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
    if (isSubmittingShift) return;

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

      isSubmittingShift = true;
      setSubmitButtonState('Checking GPS & Saving Absent... ⏳', 'linear-gradient(135deg, #d97706 0%, #f59e0b 100%)', true);
      try {
        const gps = await verifyEmployeeWorkLocation();
        await apiFetch('/api/shifts', {
          method: 'POST',
          body: JSON.stringify({
            status: 'Absent',
            in_date: selectedDate,
            in_time: '',
            out_date: '',
            out_time: '',
            lat: gps.lat,
            lng: gps.lng,
            deviceId: getDeviceId()
          })
        });
        setSubmitButtonState('✓ Absent Submitted!', 'linear-gradient(135deg, #059669 0%, #10b981 100%)', true);
        showToast('Absent Attendance Submitted.');
        syncRealTimeDateTime(true);
        await renderEmployee();
        setTimeout(() => {
          isSubmittingShift = false;
          applyAttendanceWorkflowUI();
        }, 1200);
      } catch (err) {
        isSubmittingShift = false;
        applyAttendanceWorkflowUI();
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
      if (!latestSelfieDataUrl) {
        showToast('Please take a live selfie photo before submitting In Date and Time.', true);
        return;
      }
      const existing = findSubmittedShiftByDate(inDate);
      if (existing) {
        showToast(`You have already marked ${existing.status} for ${inDate}.`, true);
        return;
      }

      isSubmittingShift = true;
      setSubmitButtonState('Checking GPS Location... ⏳', 'linear-gradient(135deg, #d97706 0%, #f59e0b 100%)', true);
      try {
        await verifyEmployeeWorkLocation();
        saveCheckin({ in_date: inDate, in_time: inTime, selfie: latestSelfieDataUrl });
        userEditedFields.delete('out-date');
        userEditedFields.delete('out-time');
        syncRealTimeDateTime(false);
        isSubmittingShift = false;
        applyAttendanceWorkflowUI();
        showToast('In Date, Time & Selfie saved! Out Date is now unlocked.');
      } catch (err) {
        isSubmittingShift = false;
        applyAttendanceWorkflowUI();
        showToast(err.message, true);
      }
      return;
    }

    const selfieToSend = latestSelfieDataUrl || activeIn.selfie || '';
    if (!selfieToSend) {
      showToast('Live selfie photo is required to submit attendance.', true);
      return;
    }

    isSubmittingShift = true;
    setSubmitButtonState('Saving Complete Attendance... ⏳', 'linear-gradient(135deg, #d97706 0%, #f59e0b 100%)', true);
    try {
      const gps = await verifyEmployeeWorkLocation();
      await apiFetch('/api/shifts', {
        method: 'POST',
        body: JSON.stringify({
          status: 'Present',
          in_date: activeIn.in_date,
          in_time: activeIn.in_time,
          out_date: $('out-date').value,
          out_time: $('out-time').value,
          lat: gps.lat,
          lng: gps.lng,
          selfie: selfieToSend,
          deviceId: getDeviceId()
        })
      });
      clearCheckin();
      setSubmitButtonState('✓ Attendance Completed!', 'linear-gradient(135deg, #059669 0%, #10b981 100%)', true);
      showToast('Attendance Submitted Successfully!');
      syncRealTimeDateTime(true);
      await renderEmployee();
      setTimeout(() => {
        isSubmittingShift = false;
        applyAttendanceWorkflowUI();
      }, 1500);
    } catch (err) {
      isSubmittingShift = false;
      applyAttendanceWorkflowUI();
      showToast(err.message, true);
    }
  });

  $('btn-payroll-csv').onclick = async () => {
    try {
      const qs = getShiftFilterQueryString();
      const res = await fetch(`/api/admin/export.csv${qs}`, {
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

  loadApp();
});
