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

// Bilingual Voice Alert (English + Hindi)
function speakBilingualAutoAbsentAlert(empName, missedDate) {
  try {
    if (!('speechSynthesis' in window)) return;
    window.speechSynthesis.cancel();

    const enText = `Attention ${empName}! You did not mark your attendance within 24 hours for ${missedDate}. You have been marked automatic absent.`;
    const hiText = `ध्यान दें ${empName}! आपने ${missedDate} की हाज़िरी 24 घंटे के अंदर नहीं लगाई है, इसलिए आपकी ऑटोमैटिक एब्सेंट लग गई है।`;

    const uEn = new SpeechSynthesisUtterance(enText);
    uEn.lang = 'en-US';
    uEn.rate = 0.96;

    const uHi = new SpeechSynthesisUtterance(hiText);
    uHi.lang = 'hi-IN';
    uHi.rate = 0.95;

    window.speechSynthesis.speak(uEn);
    window.speechSynthesis.speak(uHi);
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

// Zero-Dependency Instant PDF Builder (No external CDN required — Never fails!)
function buildInstantPdfBlob(lines) {
  const escPdf = (s) => String(s || '').replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
  let contentStream = 'BT\n';
  let y = 800;
  lines.forEach((item, idx) => {
    const size = item.size || 11;
    const font = item.bold ? '/F2' : '/F1';
    contentStream += `${font} ${size} Tf\n`;
    contentStream += `1 0 0 1 40 ${y} Tm\n`;
    contentStream += `(${escPdf(item.text)}) Tj\n`;
    y -= item.gap || 18;
    if (idx === 0) {
      contentStream += `ET\n0.06 0.46 0.43 RG 2 w 40 ${y + 8} m 555 ${y + 8} l S\nBT\n`;
      y -= 8;
    }
  });
  contentStream += 'ET\n';

  const objects = [];
  objects.push('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
  objects.push('2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n');
  objects.push('3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R /F2 6 0 R >> >> >>\nendobj\n');
  objects.push(`4 0 obj\n<< /Length ${contentStream.length} >>\nstream\n${contentStream}endstream\nendobj\n`);
  objects.push('5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n');
  objects.push('6 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>\nendobj\n');

  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  objects.forEach((obj) => {
    offsets.push(pdf.length);
    pdf += obj;
  });

  const xrefStart = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n`;
  pdf += '0000000000 65535 f \n';
  for (let i = 1; i < offsets.length; i++) {
    pdf += String(offsets[i]).padStart(10, '0') + ' 00000 n \n';
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF`;

  return new Blob([pdf], { type: 'application/pdf' });
}

// Generate Alert Beep + Chime Audio (.wav) for WhatsApp Voice Alert Attachment
function buildVoiceAlertWavBlob() {
  const sampleRate = 16000;
  const durationSec = 2.4;
  const numSamples = Math.floor(sampleRate * durationSec);
  const buffer = new ArrayBuffer(44 + numSamples * 2);
  const view = new DataView(buffer);

  const writeStr = (off, str) => {
    for (let i = 0; i < str.length; i++) view.setUint8(off + i, str.charCodeAt(i));
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + numSamples * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, numSamples * 2, true);

  for (let i = 0; i < numSamples; i++) {
    const t = i / sampleRate;
    const freq = (Math.floor(t * 4) % 2 === 0) ? 880 : 660;
    const sample = Math.sin(2 * Math.PI * freq * t) * 0.45;
    view.setInt16(44 + i * 2, sample * 32767, true);
  }
  return new Blob([buffer], { type: 'audio/wav' });
}

// Bank-to-IFSC Auto-Fill Map
const BANK_IFSC_MAP = {
  'State Bank of India (SBI)': { code: 'SBIN000', full: false },
  'Punjab National Bank (PNB)': { code: 'PUNB0', full: false },
  'Bank of Baroda (BOB)': { code: 'BARB0', full: false },
  'Canara Bank': { code: 'CNRB000', full: false },
  'Union Bank of India': { code: 'UBIN0', full: false },
  'Bank of India (BOI)': { code: 'BKID000', full: false },
  'Indian Bank': { code: 'IDIB000', full: false },
  'Central Bank of India': { code: 'CBIN028', full: false },
  'Indian Overseas Bank (IOB)': { code: 'IOBA000', full: false },
  'UCO Bank': { code: 'UCBA000', full: false },
  'Bank of Maharashtra': { code: 'MAHB000', full: false },
  'Punjab & Sind Bank': { code: 'PSIB000', full: false },
  'HDFC Bank': { code: 'HDFC000', full: false },
  'ICICI Bank': { code: 'ICIC000', full: false },
  'Axis Bank': { code: 'UTIB000', full: false },
  'Kotak Mahindra Bank': { code: 'KKBK000', full: false },
  'IndusInd Bank': { code: 'INDB000', full: false },
  'YES Bank': { code: 'YESB000', full: false },
  'IDFC FIRST Bank': { code: 'IDFB00', full: false },
  'Federal Bank': { code: 'FDRL000', full: false },
  'Bandhan Bank': { code: 'BDBL000', full: false },
  'RBL Bank': { code: 'RATN000', full: false },
  'South Indian Bank': { code: 'SIBL000', full: false },
  'Karur Vysya Bank': { code: 'KVBL000', full: false },
  'Karnataka Bank': { code: 'KARB000', full: false },
  'City Union Bank': { code: 'CIUB000', full: false },
  'DCB Bank': { code: 'DCBL000', full: false },
  'CSB Bank': { code: 'CSBK000', full: false },
  'Tamilnad Mercantile Bank': { code: 'TMBL000', full: false },
  'Jammu & Kashmir Bank': { code: 'JAKA0', full: false },
  'Dhanlaxmi Bank': { code: 'DLXB000', full: false },
  'Nainital Bank': { code: 'NTBL0', full: false },
  'India Post Payments Bank (IPPB)': { code: 'IPOS0000001', full: true },
  'Airtel Payments Bank': { code: 'AIRP0000001', full: true },
  'Fino Payments Bank': { code: 'FINO0000001', full: true },
  'Jio Payments Bank': { code: 'JIOP0000001', full: true },
  'AU Small Finance Bank': { code: 'AUBL000', full: false },
  'Equitas Small Finance Bank': { code: 'ESFB000', full: false },
  'Ujjivan Small Finance Bank': { code: 'UJVN000', full: false },
  'Jana Small Finance Bank': { code: 'JSFB000', full: false },
  'Utkarsh Small Finance Bank': { code: 'UTKS000', full: false },
  'ESAF Small Finance Bank': { code: 'ESMF000', full: false },
  'Suryoday Small Finance Bank': { code: 'SURY000', full: false },
  'North East Small Finance Bank': { code: 'NESF000', full: false },
  'Jharkhand Rajya Gramin Bank (JRGB)': { code: 'SBIN0RRJRGB', full: true },
  'Maharashtra Gramin Bank': { code: 'MAHG000', full: false },
  'Vidharbha Konkan Gramin Bank': { code: 'BKID0WA', full: false },
  'Dakshin Bihar Gramin Bank': { code: 'PUNB0MBGB06', full: true },
  'Uttar Bihar Gramin Bank': { code: 'CBIN0R10001', full: true },
  'Baroda UP Bank': { code: 'BARB0BUPGBX', full: true },
  'Aryavart Bank': { code: 'BKID0ARYAGB', full: true },
  'Prathama UP Gramin Bank': { code: 'PUNB0SUPGB5', full: true },
  'Bangiya Gramin Vikash Bank': { code: 'PUNB0RRBBGB', full: true },
  'Paschim Banga Gramin Bank': { code: 'UCBA0RRBPBG', full: true },
  'Madhya Pradesh Gramin Bank': { code: 'BKID0NAMRGB', full: true },
  'Chhattisgarh Rajya Gramin Bank': { code: 'SBIN0RRCHGB', full: true },
  'Odisha Gramya Bank': { code: 'IOBA0ROGB01', full: true },
  'Karnataka Gramin Bank': { code: 'PKGB001', full: false },
  'Saraswat Co-operative Bank': { code: 'SRCB000', full: false },
  'Cosmos Co-operative Bank': { code: 'COSB000', full: false },
  'District Central Co-operative Bank (DCCB)': { code: '', full: false },
  'Other Bank': { code: '', full: false }
};

function autoFillIFSCFromBankAndAccount() {
  const bankEl = $('reg-bank');
  const accEl = $('reg-acc');
  const ifscEl = $('reg-ifsc');
  const hintEl = $('ifsc-auto-hint');
  if (!bankEl || !accEl || !ifscEl) return;

  const bankName = bankEl.value;
  const accVal = accEl.value.trim();
  const entry = BANK_IFSC_MAP[bankName];

  if (!entry || !entry.code) return;

  if (accVal.length >= 1) {
    const current = ifscEl.value.trim().toUpperCase();
    if (!current || current.length < 11 || !current.startsWith(entry.code.slice(0, 4))) {
      ifscEl.value = entry.code;
      if (hintEl) {
        hintEl.textContent = entry.full
          ? '(11-char IFSC auto-filled!)'
          : `(Prefix ${entry.code} auto-filled — enter last ${11 - entry.code.length} branch chars)`;
      }
    }
  }
}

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
let selfieCapturedStamp = null;
let isSubmittingShift = false;
let latestAdminShifts = [];
let latestAdminEmployees = [];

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
  selfieCapturedStamp = null;
  if ($('selfie-input')) $('selfie-input').value = '';
  if ($('selfie-preview')) $('selfie-preview').style.display = 'none';
}

function findSubmittedShiftByDate(dateStr) {
  return cachedEmployeeShifts.find((s) => s.in_date === dateStr) || null;
}

let liveClockInterval = null;

function getLocalDateTimeStrings() {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const dateStr = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  const timeStr = `${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;
  return { dateStr, timeStr };
}

function enforceAutoRealTimeLocks() {
  ['in-date', 'in-time', 'out-date', 'out-time'].forEach((id) => {
    const el = $(id);
    if (el) {
      if (id.includes('time')) el.setAttribute('step', '1');
      el.setAttribute('readonly', 'readonly');
      el.style.pointerEvents = 'none';
    }
  });
}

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
  enforceAutoRealTimeLocks();
  const statusVal = $('shift-status') ? $('shift-status').value : 'Present';
  const activeIn = getSavedCheckin();

  if (statusVal === 'Absent') {
    $('present-fields').style.display = 'none';
    $('checkin-banner').style.display = 'none';
    $('cancel-checkin-btn').style.display = 'none';
    $('in-date').disabled = false;
    setSubmitButtonState('Submit Absent (Auto Today)', 'linear-gradient(135deg, #dc2626 0%, #e11d48 100%)', false);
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
    if (latestSelfieDataUrl && selfieCapturedStamp) {
      setSubmitButtonState(`✓ Selfie & Time (${selfieCapturedStamp.timeStr}) Ready — Submit In`, 'linear-gradient(135deg, #2563eb 0%, #059669 100%)', false);
    } else {
      setSubmitButtonState('Submit In Date & Time', 'linear-gradient(135deg, #2563eb 0%, #4f46e5 50%, #7c3aed 100%)', false);
    }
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
    $('out-lock-tag').textContent = '(Auto Real-Time — Ready to Submit)';
    setSubmitButtonState('✓ In-Time Saved! Now Submit Out & Complete', 'linear-gradient(135deg, #059669 0%, #10b981 100%)', false);
  }
}

function syncRealTimeDateTime() {
  enforceAutoRealTimeLocks();
  const { dateStr, timeStr } = getLocalDateTimeStrings();
  const activeIn = getSavedCheckin();

  if (!activeIn) {
    const targetIn = selfieCapturedStamp || { dateStr, timeStr };
    if ($('in-date')) $('in-date').value = targetIn.dateStr;
    if ($('in-time')) $('in-time').value = targetIn.timeStr;
  }
  if ($('out-date')) $('out-date').value = dateStr;
  if ($('out-time')) $('out-time').value = timeStr;
}

function startLiveDateTimeAutoFill() {
  syncRealTimeDateTime();
  applyAttendanceWorkflowUI();
  if (liveClockInterval) clearInterval(liveClockInterval);
  liveClockInterval = setInterval(() => syncRealTimeDateTime(), 1000);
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
    const { dateStr } = getLocalDateTimeStrings();
    if ($('adm-man-in-date') && !$('adm-man-in-date').value) $('adm-man-in-date').value = dateStr;
    if ($('adm-man-out-date') && !$('adm-man-out-date').value) $('adm-man-out-date').value = dateStr;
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

    const latestAutoAbsent = (shifts || []).find((s) => s.selfie === 'AUTO_ABSENT');
    if (latestAutoAbsent) {
      const alertKey = `rms_spoken_absent_${profile.empId}_${latestAutoAbsent.in_date}`;
      if (!localStorage.getItem(alertKey)) {
        const info = parseWorkerDetails(profile.name);
        speakBilingualAutoAbsentAlert(info.name, latestAutoAbsent.in_date);
        localStorage.setItem(alertKey, '1');
      }
    }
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
          <span>${s.status}${s.selfie === 'AUTO_ABSENT' ? ' (Auto 24h Missed)' : ''}</span>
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
  if (!dataUrl || dataUrl === 'ADMIN_MANUAL' || dataUrl === 'AUTO_ABSENT') {
    showToast('No selfie photo attached for this entry.', true);
    return;
  }
  const win = window.open('', '_blank');
  if (win) {
    win.document.write(`<title>Attendance Selfie</title><body style="margin:0;background:#0f172a;display:flex;align-items:center;justify-content:center;height:100vh;"><img src="${dataUrl}" style="max-width:95%;max-height:95%;border-radius:12px;border:3px solid #22c55e;"/></body>`);
  }
};

// ---- Send Bilingual Voice & Audio Alert on WhatsApp ----
window.sendWhatsAppAutoAbsentAlert = async (empId, rawName, missedDate) => {
  const emp = latestAdminEmployees.find((e) => e.emp_id === empId);
  const info = parseWorkerDetails(rawName);
  const mobile = emp ? formatContact(emp.email) : '';
  const cleanPhone = String(mobile || '').replace(/\D/g, '');
  const phoneWithCode = cleanPhone.length === 10 ? `91${cleanPhone}` : cleanPhone;
  const dateLabel = missedDate || new Date().toISOString().slice(0, 10);

  // Speak English + Hindi voice alert immediately
  speakBilingualAutoAbsentAlert(info.name, dateLabel);

  const msg =
    `*RMS Attendance - Voice & Attendance Alert*\n\n` +
    `*English:* Attention ${info.name} (${empId}), you did not submit your attendance within 24 hours (${dateLabel}). Your status is marked *Automatic Absent*.\n\n` +
    `*Hindi:* Dhyan dein ${info.name} (${empId}), aapne ${dateLabel} ki hazri 24 ghante ke andar nahi lagayi hai, isliye aapki *Automatic Absent* lag gayi hai.`;

  try {
    const wavBlob = buildVoiceAlertWavBlob();
    const audioFile = new File([wavBlob], `RMS_Voice_Alert_${empId}.wav`, { type: 'audio/wav' });
    if (navigator.canShare && navigator.canShare({ files: [audioFile] })) {
      await navigator.share({
        files: [audioFile],
        title: `Voice Alert - ${info.name}`,
        text: msg
      });
      showToast('Voice Alert ready to share on WhatsApp!');
      return;
    }
  } catch (err) {
    if (err && err.name === 'AbortError') return;
  }

  const url = phoneWithCode
    ? `https://wa.me/${phoneWithCode}?text=${encodeURIComponent(msg)}`
    : `https://wa.me/?text=${encodeURIComponent(msg)}`;
  window.open(url, '_blank');
};

// ---- Instant Built-in PDF Generator & WhatsApp Share (No external library needed) ----
window.sendWhatsAppSlip = async (mobile, empId, name, presentDays, absentDays, hms, gross, advance, netPayable) => {
  try {
    const empShifts = latestAdminShifts.filter((s) => s.emp_id === empId).slice(0, 16);
    const pdfLines = [
      { text: 'RMS ATTENDANCE & PAYROLL SLIP', size: 16, bold: true, gap: 22 },
      { text: `Generated Date: ${new Date().toLocaleDateString('en-IN')}`, size: 10, gap: 18 },
      { text: `Employee Name: ${name}    |    Employee ID: ${empId}`, size: 12, bold: true, gap: 16 },
      { text: `Mobile Number: ${mobile}`, size: 11, gap: 16 },
      { text: `Present Days: ${presentDays}    |    Absent Days: ${absentDays}    |    Working Time: ${hms}`, size: 11, gap: 22 },
      { text: '-------------------------------------------------------------------------', size: 10, gap: 14 },
      { text: `Gross Working Earnings :   Rs. ${Number(gross).toFixed(2)}`, size: 12, gap: 16 },
      { text: `Advance Deducted       : - Rs. ${Number(advance).toFixed(2)}`, size: 12, gap: 16 },
      { text: `NET PAYABLE SALARY     :   Rs. ${Number(netPayable).toFixed(2)}`, size: 14, bold: true, gap: 22 },
      { text: '-------------------------------------------------------------------------', size: 10, gap: 16 },
      { text: 'Recent Attendance Log:', size: 11, bold: true, gap: 16 }
    ];

    if (empShifts.length) {
      empShifts.forEach((s) => {
        const lineText = s.status === 'Absent'
          ? `${s.in_date}  |  ABSENT  |  0h 00m 00s  |  Rs. 0.00`
          : `${s.in_date}  |  ${s.in_time} - ${s.out_time}  |  ${formatDurationHMS(s.hours)}  |  Rs. ${Number(s.earnings).toFixed(2)}`;
        pdfLines.push({ text: lineText, size: 9.5, gap: 14 });
      });
    } else {
      pdfLines.push({ text: 'No attendance entries recorded yet.', size: 10, gap: 14 });
    }

    const fileName = `RMS_Slip_${empId}_${name.replace(/\s+/g, '_')}.pdf`;
    const pdfBlob = buildInstantPdfBlob(pdfLines);
    const pdfFile = new File([pdfBlob], fileName, { type: 'application/pdf' });

    if (navigator.canShare && navigator.canShare({ files: [pdfFile] })) {
      await navigator.share({
        files: [pdfFile],
        title: `Salary Slip - ${name} (${empId})`,
        text: `RMS Attendance PDF Slip for ${name} (${empId})`
      });
      showToast('PDF Slip ready to send on WhatsApp!');
      return;
    }

    // Fallback: Direct download PDF + Open WhatsApp chat
    const blobUrl = URL.createObjectURL(pdfBlob);
    const a = document.createElement('a');
    a.href = blobUrl;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();

    const cleanPhone = String(mobile || '').replace(/\D/g, '');
    const phoneWithCode = cleanPhone.length === 10 ? `91${cleanPhone}` : cleanPhone;
    showToast('PDF Downloaded! Opening WhatsApp...');
    setTimeout(() => {
      window.open(phoneWithCode ? `https://wa.me/${phoneWithCode}` : 'https://wa.me/', '_blank');
    }, 500);
  } catch (err) {
    if (err && err.name === 'AbortError') return;
    showToast('PDF share cancelled or failed.', true);
  }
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
  latestAdminEmployees = employees;
  latestAdminShifts = shifts;
  const totals = shiftRes.totals || { hours: 0, earnings: 0 };

  if ($('adm-man-emp')) {
    const prevVal = $('adm-man-emp').value;
    $('adm-man-emp').innerHTML =
      '<option value="">-- Select Employee --</option>' +
      employees.map((e) => {
        const info = parseWorkerDetails(e.name);
        return `<option value="${e.id}">${e.emp_id} - ${info.name} (${formatContact(e.email)})</option>`;
      }).join('');
    if (prevVal) $('adm-man-emp').value = prevVal;
  }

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
              <button class="btn-wa" onclick="sendWhatsAppSlip('${mobile}', '${e.emp_id}', '${info.name.replace(/'/g, '')}', ${pDays}, ${aDays}, '${formatDurationHMS(empHrs)}', ${gross.toFixed(2)}, ${adv.toFixed(2)}, ${net.toFixed(2)})">WhatsApp PDF</button>
              <button class="btn-sm" style="background:#fef3c7;color:#92400e;border:1px solid #f59e0b;" onclick="sendWhatsAppAutoAbsentAlert('${e.emp_id}', '${e.name.replace(/'/g, '')}', '')">Voice Alert</button>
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
      let proofHtml = '';
      if (s.selfie === 'ADMIN_MANUAL') {
        proofHtml = '<span class="badge-warn">Added by Admin</span>';
      } else if (s.selfie === 'AUTO_ABSENT') {
        proofHtml = `<span class="badge-bad">Auto Absent (24h)</span> <button class="btn-wa" onclick="sendWhatsAppAutoAbsentAlert('${s.emp_id}', '${s.name.replace(/'/g, '')}', '${s.in_date}')">Voice + WA Alert</button>`;
      } else if (s.selfie) {
        proofHtml = `<button class="btn-sm" onclick="viewSelfieModal('${s.selfie}')">View Selfie</button>`;
      }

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
            <div style="display:flex;gap:4px;align-items:center;">
              ${proofHtml}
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
  enforceAutoRealTimeLocks();

  if ($('reg-bank')) {
    $('reg-bank').addEventListener('change', autoFillIFSCFromBankAndAccount);
  }
  if ($('reg-acc')) {
    $('reg-acc').addEventListener('input', autoFillIFSCFromBankAndAccount);
  }

  if ($('adm-man-status')) {
    $('adm-man-status').addEventListener('change', () => {
      if ($('adm-man-present-box')) {
        $('adm-man-present-box').style.display = $('adm-man-status').value === 'Absent' ? 'none' : 'block';
      }
    });
  }

  if ($('admin-manual-form')) {
    $('admin-manual-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const userId = $('adm-man-emp').value;
      const status = $('adm-man-status').value;
      const inDate = $('adm-man-in-date').value;
      const inTime = $('adm-man-in-time').value;
      const outDate = $('adm-man-out-date').value;
      const outTime = $('adm-man-out-time').value;

      if (!userId) {
        showToast('Please select an employee first.', true);
        return;
      }
      if (!inDate) {
        showToast('Please select In Date.', true);
        return;
      }

      const btn = $('adm-man-submit');
      if (btn) {
        btn.disabled = true;
        btn.textContent = 'Saving Attendance...';
      }

      try {
        await apiFetch('/api/admin/manual-shift', {
          method: 'POST',
          body: JSON.stringify({
            user_id: userId,
            status,
            in_date: inDate,
            in_time: inTime,
            out_date: outDate,
            out_time: outTime
          })
        });
        showToast('Worker attendance saved by Admin!');
        await renderAdmin();
      } catch (err) {
        showToast(err.message, true);
      } finally {
        if (btn) {
          btn.disabled = false;
          btn.textContent = 'Save Worker Attendance';
        }
      }
    });
  }

  if ($('selfie-input')) {
    $('selfie-input').addEventListener('change', async (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      try {
        latestSelfieDataUrl = await compressSelfieFile(file);
        selfieCapturedStamp = getLocalDateTimeStrings();
        syncRealTimeDateTime();
        if ($('selfie-preview')) {
          $('selfie-preview').src = latestSelfieDataUrl;
          $('selfie-preview').style.display = 'block';
        }
        applyAttendanceWorkflowUI();
        showToast(`Selfie & Time (${selfieCapturedStamp.timeStr}) locked!`);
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
    if (!mobile) {
      showToast('Mobile number is compulsory. Please enter a 10-digit mobile number.', true);
      return;
    }
    if (!/^\d{10}$/.test(mobile)) {
      showToast('Please enter a valid 10-digit mobile number.', true);
      return;
    }
    if (!aadhaar) {
      showToast('Aadhaar number is compulsory. Please enter a 12-digit Aadhaar number.', true);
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
    syncRealTimeDateTime();
    applyAttendanceWorkflowUI();
    showToast('Check-in reset.');
  });

  $('shift-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (isSubmittingShift) return;

    const statusVal = $('shift-status').value;
    const activeIn = getSavedCheckin();

    if (statusVal === 'Absent') {
      const { dateStr: todayDate } = getLocalDateTimeStrings();
      if (activeIn) {
        showToast(`You already checked in on ${activeIn.in_date}. Complete or cancel check-in first.`, true);
        return;
      }
      const existing = findSubmittedShiftByDate(todayDate);
      if (existing) {
        showToast(`You have already marked ${existing.status} for ${todayDate}.`, true);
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
            in_date: todayDate,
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
        syncRealTimeDateTime();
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
      if (!latestSelfieDataUrl) {
        showToast('Please take a live selfie photo before submitting In Date and Time.', true);
        return;
      }
      const stamp = selfieCapturedStamp || getLocalDateTimeStrings();
      const existing = findSubmittedShiftByDate(stamp.dateStr);
      if (existing) {
        showToast(`You have already marked ${existing.status} for ${stamp.dateStr}.`, true);
        return;
      }

      isSubmittingShift = true;
      setSubmitButtonState('Checking GPS Location... ⏳', 'linear-gradient(135deg, #d97706 0%, #f59e0b 100%)', true);
      try {
        await verifyEmployeeWorkLocation();
        saveCheckin({ in_date: stamp.dateStr, in_time: stamp.timeStr, selfie: latestSelfieDataUrl });
        syncRealTimeDateTime();
        isSubmittingShift = false;
        applyAttendanceWorkflowUI();
        showToast(`In-Time (${stamp.timeStr}) & Selfie locked! Out Date is now unlocked.`);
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

    const outNow = getLocalDateTimeStrings();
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
          out_date: outNow.dateStr,
          out_time: outNow.timeStr,
          lat: gps.lat,
          lng: gps.lng,
          selfie: selfieToSend,
          deviceId: getDeviceId()
        })
      });
      clearCheckin();
      setSubmitButtonState(`✓ Completed at ${outNow.timeStr}!`, 'linear-gradient(135deg, #059669 0%, #10b981 100%)', true);
      showToast('Attendance Submitted Successfully!');
      syncRealTimeDateTime();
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
