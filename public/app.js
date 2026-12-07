const app = document.getElementById('app');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const inr = n => '₹' + Number(n || 0).toFixed(2);
const today = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };

async function api(path, opts = {}) {
  const r = await fetch(path, { credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, ...opts, body: opts.body ? JSON.stringify(opts.body) : undefined });
  const t = await r.text(); let d = {}; try { d = JSON.parse(t); } catch (e) {}
  if (!r.ok) throw new Error(d.error || 'Request failed');
  return d;
}

function toast(msg, err) {
  const t = document.getElementById('toast'); t.textContent = msg; t.className = 'show' + (err ? ' err' : '');
  clearTimeout(toast.t); toast.t = setTimeout(() => t.className = '', 2500);
}

const guard = fn => async (...a) => { try { await fn(...a); } catch (e) { toast(e.message, true); } };
const logoutBtn = document.getElementById('logoutBtn');
logoutBtn.onclick = guard(async () => { await api('/api/logout', { method: 'POST' }); init(); });

function modal(title, fields, onSubmit, note) {
  const m = document.getElementById('modal');
  m.innerHTML = `<div class="box"><h3>${esc(title)}</h3>${note ? `<p class="muted">${esc(note)}</p>` : ''}<form id="mf">${fields.map(f => f.type === 'select'
    ? `<label>${esc(f.label)}</label><select name="${f.name}">${f.options.map(o => `<option ${o === f.value ? 'selected' : ''}>${o}</option>`).join('')}</select>`
    : `<label>${esc(f.label)}</label><input name="${f.name}" type="${f.type || 'text'}" value="${esc(f.value ?? '')}" ${f.step ? `step="${f.step}"` : ''}>`).join('')}
    <button class="primary full">Confirm</button><button type="button" class="full" id="mc">Cancel</button></form></div>`;
  m.hidden = false;
  document.getElementById('mc').onclick = () => m.hidden = true;
  document.getElementById('mf').onsubmit = guard(async e => { e.preventDefault(); await onSubmit(Object.fromEntries(new FormData(e.target))); m.hidden = true; });
}

const cards = s => `<div class="grid"><div class="stat"><small>Total Present Days</small><b>${s.present}</b></div><div class="stat"><small>Total Absent Days</small><b>${s.absent}</b></div>
  <div class="stat"><small>Total Working Hours</small><b>${Number(s.hours).toFixed(2)}</b></div><div class="stat"><small>Total Payable Earnings</small><b>${inr(s.earnings)}</b></div></div>`;

// ---------- Auth: 3 tabs ----------
function authView(mode = 'login') {
  logoutBtn.hidden = true;
  const forms = {
    login: `<label>Employee ID or Email</label><input name="identifier" required autocomplete="username">
      <label>Password</label><input name="password" type="password" required autocomplete="current-password">`,
    reg: `<label>Employee ID</label><input name="empId" required>
      <label>Full Name</label><input name="name" required>
      <label>Email</label><input name="email" type="email" required>
      <label>Password (min 6 characters)</label><input name="password" type="password" minlength="6" required>`,
    admin: `<label>Admin Email</label><input name="email" type="email" required autocomplete="username">
      <label>6-digit PIN</label><input name="password" type="password" inputmode="numeric" maxlength="6" required autocomplete="current-password">`
  };
  const names = { login: 'Employee Login', reg: 'Employee Register', admin: 'Admin Login' };
  app.innerHTML = `<div class="card"><div class="tabs">${Object.keys(names).map(k => `<button data-m="${k}" class="${mode === k ? 'on' : ''}">${names[k]}</button>`).join('')}</div>
    <form id="af">${forms[mode]}<button class="primary full">${mode === 'reg' ? 'Register' : 'Login'}</button></form>
    ${mode === 'reg' ? '<p class="muted">New accounts stay pending until the admin approves them.</p>' : ''}</div>`;
  app.querySelectorAll('[data-m]').forEach(b => b.onclick = () => authView(b.dataset.m));
  document.getElementById('af').onsubmit = guard(async e => {
    e.preventDefault(); const b = Object.fromEntries(new FormData(e.target));
    if (mode === 'login') { await api('/api/login', { method: 'POST', body: b }); init(); }
    else if (mode === 'admin') { await api('/api/admin/login', { method: 'POST', body: b }); init(); }
    else { const r = await api('/api/register', { method: 'POST', body: b }); toast(r.message); authView('login'); }
  });
}

// ---------- Employee ----------
async function employeeView() {
  logoutBtn.hidden = false;
  const { profile: p, shifts, summary } = await api('/api/shifts');
  const list = shifts.map(x => `<div class="item"><div class="between"><b>${x.status === 'Absent' ? 'Absent' : x.in_date}</b><b>${inr(x.earnings)}</b></div>
    ${x.status === 'Absent' ? `<div class="muted">${x.in_date}</div>` : `<div class="muted">In ${x.in_date} ${x.in_time}<br>Out ${x.out_date} ${x.out_time}<br>${x.hours.toFixed(2)} h × ${inr(x.rate)}</div>`}</div>`).join('');
  const form = p.status === 'approved' ? `<div class="card"><h3>Add attendance</h3><form id="sf">
    <label>Status</label><select name="status" id="ss"><option>Present</option><option>Absent</option></select>
    <div class="row"><div><label>In Date</label><input type="date" name="in_date" value="${today()}" required></div><div class="tm"><label>In Time</label><input type="time" name="in_time"></div></div>
    <div class="row tm"><div><label>Out Date</label><input type="date" name="out_date" value="${today()}"></div><div><label>Out Time</label><input type="time" name="out_time"></div></div>
    <label>Hourly Rate (₹)</label><input value="${Number(p.rate).toFixed(2)}" readonly>
    <button class="primary full">Save</button></form></div>`
    : `<div class="card"><h3>Add attendance</h3><p class="muted">Your account is <b>${esc(p.status)}</b>. You can submit attendance once the admin approves it.</p></div>`;
  app.innerHTML = cards(summary) + form + `<div class="card"><h3>Shift history</h3>${list || '<div class="muted">No records yet</div>'}</div>`;
  const f = document.getElementById('sf');
  if (f) {
    const sync = () => app.querySelectorAll('.tm').forEach(e => e.style.display = f.status.value === 'Absent' ? 'none' : '');
    f.status.onchange = sync;
    f.onsubmit = guard(async e => {
      e.preventDefault(); const b = Object.fromEntries(new FormData(f));
      if (b.status === 'Present') {
        if (!b.in_time || !b.out_date || !b.out_time) throw new Error('Fill In Time, Out Date and Out Time');
        if (new Date(b.out_date + 'T' + b.out_time) <= new Date(b.in_date + 'T' + b.in_time)) throw new Error('Out must be after In');
      }
      await api('/api/shifts', { method: 'POST', body: b }); toast('Saved.'); employeeView();
    });
  }
}

// ---------- Admin ----------
let F = { q: '', from: '', to: '' };
async function adminView() {
  logoutBtn.hidden = false;
  const [sum, { employees }, { shifts }] = await Promise.all([api('/api/admin/summary'), api('/api/admin/employees'), api('/api/admin/shifts?' + new URLSearchParams(F))]);
  const emps = employees.map(e => `<div class="item"><div class="between"><b>${esc(e.name)}<span class="id">${esc(e.emp_id)}</span></b><span class="st ${e.status}">${e.status}</span></div>
    <div class="muted">${esc(e.email)}<br>Rate: ${inr(e.rate)} · Present ${e.present} · Absent ${e.absent} · ${e.hours.toFixed(2)} h · ${inr(e.earnings)}</div>
    ${e.status === 'pending' ? `<button class="sm primary" data-a="st" data-id="${e.id}" data-v="approved">Approve</button>` : ''}
    <button class="sm" data-a="st" data-id="${e.id}" data-v="${e.status === 'disabled' ? 'approved' : 'disabled'}">${e.status === 'disabled' ? 'Enable' : 'Disable'}</button>
    <button class="sm" data-a="rate" data-id="${e.id}" data-r="${e.rate}">Set rate</button>
    <button class="sm" data-a="pw" data-id="${e.id}">Reset OTP</button></div>`).join('');
  const log = shifts.map(s => `<div class="item"><div class="between"><b>${esc(s.name)} (${esc(s.emp_id)})</b>${s.status === 'Absent' ? '<b>Absent</b>' : `<b>${inr(s.earnings)}</b>`}</div>
    <div class="muted">${s.status === 'Absent' ? s.in_date : `In ${s.in_date} ${s.in_time}<br>Out ${s.out_date} ${s.out_time}<br>${s.hours.toFixed(2)} h × ${inr(s.rate)}`}</div>
    ${s.status === 'Present' ? `<button class="sm" data-a="er" data-id="${s.id}">Edit rate</button>` : ''}<button class="sm" data-a="del" data-id="${s.id}">Delete</button></div>`).join('');
  app.innerHTML = cards(sum) + `<div class="card"><h3>Employees</h3>${emps || '<div class="muted">No employees yet</div>'}</div>
    <div class="card"><h3>Attendance log</h3><div class="pills"><button class="pill primary" id="cp">Payroll CSV</button><button class="pill" id="cdl">Detailed CSV</button></div>
    <div class="filters"><input id="fq" placeholder="Search name or ID" value="${esc(F.q)}"><input id="ff" type="date" value="${F.from}"><input id="ft" type="date" value="${F.to}"></div>
    <button class="sm" id="fa">Apply filter</button>${log || '<div class="muted">No records</div>'}</div>`;
  const read = () => F = { q: document.getElementById('fq').value, from: document.getElementById('ff').value, to: document.getElementById('ft').value };
  document.getElementById('fa').onclick = () => { read(); adminView(); };
  document.getElementById('cp').onclick = guard(() => { read(); return exportCsv('payroll'); });
  document.getElementById('cdl').onclick = guard(() => { read(); return exportCsv('detailed'); });
  app.querySelectorAll('[data-a]').forEach(b => b.onclick = guard(async () => {
    const id = b.dataset.id, a = b.dataset.a;
    if (a === 'st') { await api(`/api/admin/employees/${id}/status`, { method: 'POST', body: { status: b.dataset.v } }); toast('Updated.'); adminView(); }
    if (a === 'rate') modal('Set hourly rate (₹)', [{ name: 'rate', label: 'Rate', type: 'number', step: 'any', value: b.dataset.r }], async v => { await api(`/api/admin/employees/${id}/rate`, { method: 'POST', body: v }); toast('Rate saved.'); adminView(); });
    if (a === 'pw') modal('Reset OTP / Password', [{ name: 'password', label: 'New password (min 6 characters)' }], async v => { await api(`/api/admin/employees/${id}/password`, { method: 'POST', body: v }); toast('Password reset.'); });
    if (a === 'del') modal('Delete this entry?', [], async () => { await api('/api/admin/shifts/' + id, { method: 'DELETE' }); toast('Deleted.'); adminView(); });
    if (a === 'er') { const s = shifts.find(x => x.id == id);
      modal('Edit rate for this shift', [{ name: 'rate', label: 'Rate (₹)', type: 'number', step: 'any', value: s.rate }], async v => {
        await api('/api/admin/shifts/' + id, { method: 'PUT', body: { in_date: s.in_date, in_time: s.in_time, out_date: s.out_date, out_time: s.out_time, status: s.status, rate: v.rate } }); toast('Updated.'); adminView(); }); }
  }));
}

// CSV export: download button plus copy/share fallback for Android WebView
async function exportCsv(type) {
  const r = await fetch('/api/admin/export.csv?' + new URLSearchParams({ ...F, type }), { credentials: 'same-origin' });
  if (!r.ok) throw new Error('Export failed');
  const text = await r.text(), name = `rms-${type}.csv`, m = document.getElementById('modal');
  m.innerHTML = `<div class="box"><h3>${type === 'payroll' ? 'Payroll' : 'Detailed'} CSV</h3><p class="muted">Tap Download. If your app blocks downloads, use Copy or Share.</p>
    <textarea id="csvt" rows="7" readonly>${esc(text)}</textarea><button class="primary full" id="cd">Download</button><button class="full" id="cc">Copy</button><button class="full" id="cs">Share</button><button class="full" id="cx">Close</button></div>`;
  m.hidden = false;
  document.getElementById('cd').onclick = () => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv' })); a.download = name; document.body.appendChild(a); a.click(); a.remove(); };
  document.getElementById('cc').onclick = async () => { try { await navigator.clipboard.writeText(text); } catch (e) { const t = document.getElementById('csvt'); t.select(); document.execCommand('copy'); } toast('Copied.'); };
  document.getElementById('cs').onclick = async () => { try { const f = new File([text], name, { type: 'text/csv' }); if (navigator.canShare && navigator.canShare({ files: [f] })) await navigator.share({ files: [f] }); else await navigator.share({ title: name, text }); } catch (e) { toast('Share not available', true); } };
  document.getElementById('cx').onclick = () => m.hidden = true;
}

async function init() {
  try { const me = await api('/api/me'); if (me.role === 'admin') await adminView(); else await employeeView(); }
  catch (e) { authView(); }
}
init();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
