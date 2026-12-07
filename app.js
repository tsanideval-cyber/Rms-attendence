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
  clearTimeout(toast.t); toast.t = setTimeout(() => t.className = '', 3000);
}
const guard = fn => async (...a) => { try { await fn(...a); } catch (e) { toast(e.message, true); } };

// Theme
const setTheme = t => { document.documentElement.dataset.theme = t; try { localStorage.setItem('theme', t); } catch (e) {} };
try { setTheme(localStorage.getItem('theme') || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')); } catch (e) {}
document.getElementById('themeBtn').onclick = () => setTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
document.getElementById('logoutBtn').onclick = guard(async () => { await api('/api/logout', { method: 'POST' }); init(); });

// Generic modal form
function modal(title, fields, onSubmit, extra = '') {
  const m = document.getElementById('modal');
  m.innerHTML = `<div class="box"><h3>${esc(title)}</h3>${extra}<form id="mf">${fields.map(f => f.type === 'select'
    ? `<label>${esc(f.label)}</label><select name="${f.name}">${f.options.map(o => `<option ${o === f.value ? 'selected' : ''}>${o}</option>`).join('')}</select>`
    : `<label>${esc(f.label)}</label><input name="${f.name}" type="${f.type || 'text'}" value="${esc(f.value ?? '')}" ${f.step ? `step="${f.step}"` : ''} inputmode="${f.mode || ''}">`).join('')}
    <button class="full">Save</button><button type="button" class="ghost full" id="mc">Cancel</button></form></div>`;
  m.hidden = false;
  document.getElementById('mc').onclick = () => m.hidden = true;
  document.getElementById('mf').onsubmit = guard(async e => { e.preventDefault(); await onSubmit(Object.fromEntries(new FormData(e.target))); m.hidden = true; });
}

// ---------- Auth screen ----------
function authView(mode = 'login') {
  document.getElementById('logoutBtn').hidden = true;
  app.innerHTML = `<div class="card auth"><div class="tabs"><button id="tl" class="${mode === 'login' ? 'on' : ''}">Login</button><button id="tr" class="${mode === 'reg' ? 'on' : ''}">Register</button></div>
  <form id="af">${mode === 'login' ? `
    <label>Email or Employee ID</label><input name="identifier" required autocomplete="username">
    <label>Password / PIN</label><input name="password" type="password" required autocomplete="current-password" inputmode="text">`
    : `<label>Employee ID</label><input name="empId" required>
    <label>Full Name</label><input name="name" required>
    <label>Email</label><input name="email" type="email" required>
    <label>Password (min 6 characters, numbers allowed)</label><input name="password" type="password" minlength="6" required>`}
    <button class="full">${mode === 'login' ? 'Login' : 'Register'}</button></form></div>`;
  document.getElementById('tl').onclick = () => authView('login');
  document.getElementById('tr').onclick = () => authView('reg');
  document.getElementById('af').onsubmit = guard(async e => {
    e.preventDefault(); const b = Object.fromEntries(new FormData(e.target));
    if (mode === 'login') { await api('/api/login', { method: 'POST', body: b }); init(); }
    else { const r = await api('/api/register', { method: 'POST', body: b }); toast(r.message); authView('login'); }
  });
}

// ---------- Employee ----------
async function employeeView() {
  const { profile: p, shifts, summary: s } = await api('/api/shifts');
  const cls = p.status === 'Pending Approval' ? 'Pending' : p.status;
  const rows = shifts.map(x => `<tr><td>${x.in_date} ${x.in_time}</td><td>${x.out_date} ${x.out_time}</td><td><span class="badge ${x.status}">${x.status}</span></td><td>${x.hours.toFixed(2)}</td><td>${inr(x.rate)}</td><td>${inr(x.earnings)}</td></tr>`).join('');
  app.innerHTML = `<div class="card"><h2>${esc(p.name)}</h2><div class="muted">ID: ${esc(p.empId)} · ${esc(p.email)}</div>
    <p>Status: <span class="badge ${cls}">${esc(p.status)}</span> &nbsp; Hourly Rate: <b>${inr(p.rate)}</b> <span class="muted">(set by admin)</span></p></div>
  <div class="cards"><div class="stat"><small>Present Days</small><b>${s.present}</b></div><div class="stat"><small>Absent Days</small><b>${s.absent}</b></div>
  <div class="stat"><small>Working Hours</small><b>${s.hours.toFixed(2)}</b></div><div class="stat"><small>Payable Earnings</small><b>${inr(s.earnings)}</b></div></div>
  ${p.status === 'Approved' ? `<div class="card"><h3>Add Shift</h3><form id="sf">
    <div class="row"><div><label>In Date</label><input type="date" name="in_date" value="${today()}" required></div><div><label>In Time</label><input type="time" name="in_time"></div></div>
    <div class="row"><div><label>Out Date</label><input type="date" name="out_date" value="${today()}"></div><div><label>Out Time</label><input type="time" name="out_time"></div></div>
    <label>Attendance Status</label><select name="status"><option>Present</option><option>Absent</option></select>
    <button class="full">Submit (cannot be edited later)</button></form></div>`
    : `<div class="card"><b>You cannot submit attendance</b><p class="muted">Your account must be approved by the admin before you can submit shifts.</p></div>`}
  <div class="card"><h3>My Shift History</h3><div class="scroll"><table><thead><tr><th>In</th><th>Out</th><th>Status</th><th>Hours</th><th>Rate</th><th>Earnings</th></tr></thead><tbody>${rows || '<tr><td colspan="6" class="muted">No shifts yet</td></tr>'}</tbody></table></div></div>`;
  const f = document.getElementById('sf');
  if (f) f.onsubmit = guard(async e => {
    e.preventDefault(); const b = Object.fromEntries(new FormData(f));
    if (b.status === 'Present') {
      if (!b.in_time || !b.out_date || !b.out_time) throw new Error('Fill In Time, Out Date and Out Time');
      if (new Date(b.out_date + 'T' + b.out_time) <= new Date(b.in_date + 'T' + b.in_time)) throw new Error('Out must be after In');
    }
    await api('/api/shifts', { method: 'POST', body: b }); toast('Shift submitted'); employeeView();
  });
}

// ---------- Admin ----------
let tab = 'pending', F = { q: '', from: '', to: '' };
async function adminView() {
  document.getElementById('logoutBtn').hidden = false;
  app.innerHTML = `<div class="tabs">${[['pending', 'Pending Approvals'], ['emps', 'Manage Employees'], ['logs', 'Attendance & Payroll']].map(([k, v]) => `<button data-t="${k}" class="${tab === k ? 'on' : ''}">${v}</button>`).join('')}</div><div id="pane"></div>`;
  app.querySelectorAll('[data-t]').forEach(b => b.onclick = () => { tab = b.dataset.t; adminView(); });
  const pane = document.getElementById('pane');
  if (tab === 'logs') return logsView(pane);
  const { employees } = await api('/api/admin/employees');
  const list = tab === 'pending' ? employees.filter(e => e.status === 'Pending Approval') : employees;
  const act = e => tab === 'pending'
    ? `<button class="sm" data-a="st" data-id="${e.id}" data-v="Approved">Approve</button><button class="sm danger" data-a="st" data-id="${e.id}" data-v="Rejected">Reject</button>`
    : `<button class="sm" data-a="rate" data-id="${e.id}" data-r="${e.rate}">Rate</button>
       <button class="sm ghost" data-a="st" data-id="${e.id}" data-v="${e.status === 'Approved' ? 'Deactivated' : 'Approved'}">${e.status === 'Approved' ? 'Deactivate' : 'Activate'}</button>
       <button class="sm ghost" data-a="pw" data-id="${e.id}">Reset PW</button>`;
  pane.innerHTML = `<div class="card scroll"><table><thead><tr><th>ID</th><th>Name</th><th>Email</th><th>Status</th><th>Rate</th><th></th></tr></thead><tbody>${list.map(e => `<tr><td>${esc(e.emp_id)}</td><td>${esc(e.name)}</td><td>${esc(e.email)}</td><td><span class="badge ${e.status === 'Pending Approval' ? 'Pending' : e.status}">${e.status}</span></td><td>${inr(e.rate)}</td><td>${act(e)}</td></tr>`).join('') || '<tr><td colspan="6" class="muted">Nothing here</td></tr>'}</tbody></table></div>`;
  pane.querySelectorAll('[data-a]').forEach(b => b.onclick = guard(async () => {
    const id = b.dataset.id, a = b.dataset.a;
    if (a === 'st') { await api(`/api/admin/employees/${id}/status`, { method: 'POST', body: { status: b.dataset.v } }); toast('Updated'); adminView(); }
    if (a === 'rate') modal('Hourly Rate (₹)', [{ name: 'rate', type: 'number', step: 'any', value: b.dataset.r, mode: 'decimal' }], async v => { await api(`/api/admin/employees/${id}/rate`, { method: 'POST', body: v }); toast('Rate saved'); adminView(); });
    if (a === 'pw') modal('Reset Password', [{ name: 'password', value: '' }], async v => { await api(`/api/admin/employees/${id}/password`, { method: 'POST', body: v }); toast('Password reset'); });
  }));
}

async function logsView(pane) {
  const qs = new URLSearchParams(F).toString();
  const { shifts, totals } = await api('/api/admin/shifts?' + qs);
  const rows = shifts.map(s => `<tr><td>${esc(s.emp_id)}</td><td>${esc(s.name)}</td><td>${s.in_date} ${s.in_time}</td><td>${s.out_date} ${s.out_time}</td><td><span class="badge ${s.status}">${s.status}</span></td><td>${s.hours.toFixed(2)}</td><td>${inr(s.rate)}</td><td>${inr(s.earnings)}</td>
    <td><button class="sm" data-e="${s.id}">Edit</button><button class="sm danger" data-d="${s.id}">Del</button></td></tr>`).join('');
  pane.innerHTML = `<div class="card"><div class="filters"><input id="fq" class="wide" placeholder="Employee name or ID" value="${esc(F.q)}"><input id="ff" type="date" value="${F.from}"><input id="ft" type="date" value="${F.to}">
    <button id="fa">Apply</button><button id="fx" class="ghost">Export CSV</button></div>
    <div class="scroll"><table><thead><tr><th>ID</th><th>Name</th><th>In</th><th>Out</th><th>Status</th><th>Hours</th><th>Rate</th><th>Earnings</th><th></th></tr></thead><tbody>${rows || '<tr><td colspan="9" class="muted">No records</td></tr>'}</tbody>
    <tfoot><tr><td colspan="5">Grand Total</td><td>${totals.hours.toFixed(2)}</td><td></td><td>${inr(totals.earnings)}</td><td></td></tr></tfoot></table></div></div>`;
  const read = () => F = { q: document.getElementById('fq').value, from: document.getElementById('ff').value, to: document.getElementById('ft').value };
  document.getElementById('fa').onclick = () => { read(); adminView(); };
  document.getElementById('fx').onclick = guard(async () => { read(); await exportCsv(); });
  pane.querySelectorAll('[data-d]').forEach(b => b.onclick = guard(async () => {
    modal('Delete this shift?', [], async () => { await api('/api/admin/shifts/' + b.dataset.d, { method: 'DELETE' }); toast('Deleted'); adminView(); });
  }));
  pane.querySelectorAll('[data-e]').forEach(b => b.onclick = () => {
    const s = shifts.find(x => x.id == b.dataset.e);
    modal('Edit Shift', [
      { name: 'in_date', type: 'date', label: 'In Date', value: s.in_date }, { name: 'in_time', type: 'time', label: 'In Time', value: s.in_time },
      { name: 'out_date', type: 'date', label: 'Out Date', value: s.out_date }, { name: 'out_time', type: 'time', label: 'Out Time', value: s.out_time },
      { name: 'status', type: 'select', label: 'Status', options: ['Present', 'Absent'], value: s.status },
      { name: 'rate', type: 'number', step: 'any', label: 'Rate (₹)', value: s.rate }
    ], async v => { await api('/api/admin/shifts/' + s.id, { method: 'PUT', body: v }); toast('Shift updated'); adminView(); });
  });
}

// CSV export that also works inside Android WebView: shows text to copy/share if download is blocked
async function exportCsv() {
  const r = await fetch('/api/admin/export.csv?' + new URLSearchParams(F), { credentials: 'same-origin' });
  if (!r.ok) throw new Error('Export failed');
  const text = await r.text();
  const m = document.getElementById('modal');
  m.innerHTML = `<div class="box"><h3>Payroll CSV</h3><p class="muted">Tap Download, or copy/share the text below if your app blocks downloads.</p>
    <textarea id="csvt" rows="8" readonly>${esc(text)}</textarea>
    <button class="full" id="cd">Download</button><button class="full ghost" id="cc">Copy</button><button class="full ghost" id="cs">Share</button><button class="full ghost" id="cx">Close</button></div>`;
  m.hidden = false;
  const file = () => new File([text], 'rms-payroll.csv', { type: 'text/csv' });
  document.getElementById('cd').onclick = () => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv' })); a.download = 'rms-payroll.csv'; document.body.appendChild(a); a.click(); a.remove(); };
  document.getElementById('cc').onclick = async () => { try { await navigator.clipboard.writeText(text); } catch (e) { const t = document.getElementById('csvt'); t.select(); document.execCommand('copy'); } toast('Copied'); };
  document.getElementById('cs').onclick = async () => { try { if (navigator.canShare && navigator.canShare({ files: [file()] })) await navigator.share({ files: [file()] }); else await navigator.share({ title: 'RMS Payroll', text }); } catch (e) { toast('Share not available', true); } };
  document.getElementById('cx').onclick = () => m.hidden = true;
}

async function init() {
  try {
    const me = await api('/api/me');
    document.getElementById('logoutBtn').hidden = false;
    if (me.role === 'admin') await adminView(); else await employeeView();
  } catch (e) { authView(); }
}
init();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
