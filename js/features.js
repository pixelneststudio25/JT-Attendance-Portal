'use strict';
/* Remove with PIN, History, Combined Sunday, add from search, Expected today, Follow-up, Export */

/* ── Stage 1: remove any record, with PIN (2-minute unlock) ── */
STATE.editUntil = 0;

function confirmWithPin(message, opts) {
  return new Promise(resolve => {
    const needPin = !(opts && opts.noPin) && Date.now() > STATE.editUntil;
    const box = document.createElement('div');
    box.className = 'pin-confirm';
    box.setAttribute('role', 'dialog');
    box.innerHTML = `<div class="pin-confirm-card"><p>${escHtml(message)}</p>` +
      (needPin ? `<input type="password" inputmode="numeric" maxlength="4" autocomplete="off" placeholder="Enter PIN" aria-label="PIN">` : '') +
      `<p class="pin-confirm-err" hidden>Incorrect PIN</p>
       <div class="pin-confirm-actions"><button data-act="no">Cancel</button><button data-act="yes">Confirm</button></div></div>`;
    document.body.appendChild(box);
    const input = box.querySelector('input');
    if (input) input.focus();
    const close = ok => { document.removeEventListener('keydown', onKey); box.remove(); resolve(ok); };
    const submit = () => {
      if (needPin && !CONFIG.ADMIN_PINS.includes(input.value)) {
        box.querySelector('.pin-confirm-err').hidden = false; input.value = ''; input.focus(); return;
      }
      if (needPin) STATE.editUntil = Date.now() + 2 * 60 * 1000;
      close(true);
    };
    const onKey = e => { if (e.key === 'Escape') close(false); if (e.key === 'Enter') submit(); };
    document.addEventListener('keydown', onKey);
    box.addEventListener('click', e => {
      const act = e.target.dataset && e.target.dataset.act;
      if (act === 'no' || e.target === box) close(false);
      if (act === 'yes') submit();
    });
  });
}

document.addEventListener('click', async e => {
  const btn = e.target.closest('.log-remove');
  if (!btn) return;
  const id = btn.dataset.id, service = btn.dataset.service;
  const entry = STATE.todayLog.find(l => String(l.id) === id && l.service === service);
  if (!entry) return;
  if (!(await confirmWithPin(`Remove ${entry.name} from ${service} service?`))) return;
  btn.disabled = true;
  try {
    await apiSubmit({ action: 'removeAttendance', memberId: id, service, date: formatDate(new Date()), reason: 'Removed from today list' });
    STATE.todayLog = STATE.todayLog.filter(l => l !== entry);
    renderLogList(); renderCounters(); runSearch($('searchInput').value.trim());
    showToast(`${entry.name} removed`, 'info');
  } catch (err) {
    btn.disabled = false;
    showToast(err.type === 'app' ? (err.message || 'Could not remove') : 'No connection. Nothing was removed.', 'error');
  }
});


/* ── Stage 1: History (any date) ── */
async function hPost(payload, write) {
  if (write) payload.requestId = crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random();
  const res = await fetch(CONFIG.WEB_APP_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify(payload) });
  const data = await res.json();
  if (data.success === false) throw Object.assign(new Error(data.message || 'Rejected'), { type: 'app' });
  return data.data;
}
function historyDate() {
  const el = $('historyDate');
  if (!el.value) el.value = formatDate(new Date());
  el.max = formatDate(new Date());
  return el.value;
}
async function loadHistory() {
  const date = historyDate();
  $('historyMemberList').innerHTML = STATE.members.map(m => `<option value="${escHtml(m.name)}">`).join('');
  $('historySummary').textContent = 'Loading…';
  try {
    const [att, off] = await Promise.all([hPost({ action: 'listAttendance', date }), hPost({ action: 'listOfferings', date })]);
    if (date !== $('historyDate').value) return;
    const by = s => att.filter(a => a.service === s);
    const first = new Set(by('First').map(a => a.memberId));
    const both = by('Second').filter(a => first.has(a.memberId)).length;
    hPost({ action: 'listRemoved', date }).then(list => {
      $('historyRemoved').innerHTML = list.length ? list.map(r => `<div class="offering-record"><div class="offering-record-svc">${escHtml(r.name)} · ${escHtml(r.service)}</div><button class="log-remove hist-restore" data-audit="${escHtml(r.auditId)}">Restore</button></div>`).join('') : '<div class="empty-state"><p>Nothing removed</p></div>';
    }).catch(() => {});
    hPost({ action: 'listDeletedMembers' }).then(list => {
      $('historyDeletedMembers').innerHTML = list.length ? list.map(m => `<div class="offering-record"><div class="offering-record-svc">${escHtml(m.name)}</div><button class="log-remove hist-restore-member" data-id="${escHtml(m.id)}" data-name="${escHtml(m.name)}">Restore</button></div>`).join('') : '<div class="empty-state"><p>No deleted members</p></div>';
    }).catch(() => {});
    $('historySummary').textContent = `First ${by('First').length} · Second ${by('Second').length} · Combined ${by('Combined').length} · Both services ${both} · ${new Set(att.map(a => a.memberId)).size} people`;
    $('historyAttendance').innerHTML = att.length ? att.map(a => `
      <div class="offering-record"><div class="offering-record-svc">${escHtml(a.name)} · ${escHtml(a.service)} ${a.time}</div>
      <button class="log-remove hist-remove" data-id="${escHtml(a.memberId)}" data-service="${escHtml(a.service)}" data-name="${escHtml(a.name)}">Remove</button></div>`).join('')
      : '<div class="empty-state"><p>No attendance recorded</p></div>';
    $('historyOfferings').innerHTML = off.length ? off.map(o => `
      <div class="offering-record"><div class="offering-record-svc">${escHtml(o.service)} · ₦${Number(o.amount).toLocaleString()}</div>
      <span><button class="log-remove hist-off-edit" data-id="${escHtml(o.id)}" data-amount="${o.amount}">Edit</button>
      <button class="log-remove hist-off-void" data-id="${escHtml(o.id)}">Void</button></span></div>`).join('')
      : '<div class="empty-state"><p>No offerings recorded</p></div>';
  } catch (e) {
    $('historySummary').textContent = 'Could not load. Check your connection.';
  }
}
async function historyAct(msg, fn, okMsg) {
  if (!(await confirmWithPin(msg))) return;
  try { await fn(); showToast(okMsg, 'info'); } catch (e) { showToast(e.type === 'app' ? e.message : 'No connection. Nothing was changed.', 'error'); }
  loadHistory(); loadTodayLogSoon();
}
function loadTodayLogSoon() { if (typeof loadTodayLog === 'function') loadTodayLog(); }

document.addEventListener('change', e => { if (e.target.id === 'historyDate') loadHistory(); });
document.addEventListener('click', e => {
  const t = e.target, date = $('historyDate') && $('historyDate').value;
  if (t.closest('.hist-remove')) {
    const b = t.closest('.hist-remove');
    historyAct(`Remove ${b.dataset.name} from ${b.dataset.service} on ${date}?`,
      () => hPost({ action: 'removeAttendance', memberId: b.dataset.id, service: b.dataset.service, date, reason: 'Removed from History' }, true), 'Record removed');
  } else if (t.closest('.hist-off-void')) {
    const id = t.closest('.hist-off-void').dataset.id;
    historyAct(`Void this offering on ${date}?`, () => hPost({ action: 'voidOffering', id, reason: 'Voided from History' }, true), 'Offering voided');
  } else if (t.closest('.hist-off-edit')) {
    const b = t.closest('.hist-off-edit');
    const amount = Number(prompt('New amount (₦)', b.dataset.amount));
    if (!(amount > 0)) return;
    historyAct(`Change offering to ₦${amount.toLocaleString()}?`, () => hPost({ action: 'editOffering', id: b.dataset.id, amount, reason: 'Edited from History' }, true), 'Offering updated');
  } else if (t.closest('.hist-restore')) {
    const a = t.closest('.hist-restore').dataset.audit;
    historyAct('Restore this attendance record?', () => hPost({ action: 'restoreAttendance', auditId: a }, true), 'Record restored');
  } else if (t.closest('.hist-restore-member')) {
    const b = t.closest('.hist-restore-member');
    historyAct(`Restore ${b.dataset.name}?`, () => hPost({ action: 'restoreMember', id: b.dataset.id }, true), 'Member restored. Reload the app to see them in the list.');
  } else if (t.id === 'historyAddBtn') {
    const matches = STATE.members.filter(m => m.name.toLowerCase() === $('historyMember').value.trim().toLowerCase());
    if (matches.length !== 1) return showToast(matches.length ? 'Several members share this name' : 'Pick a member from the list', 'error');
    const m = matches[0], service = $('historyService').value;
    historyAct(`Add ${m.name} to ${service} on ${date}?`,
      () => hPost({ action: 'addAttendanceOn', memberId: m.id, memberName: m.name, service, date }, true), 'Record added');
    $('historyMember').value = '';
  }
});


/* ── Stage 1: Combined Sunday ── */
STATE.dayType = 'Normal';
function applyDayType() {
  const combined = STATE.dayType === 'Combined';
  const btn = $('dayTypeBtn');
  if (btn) btn.textContent = combined ? ('Combined Sunday' + (STATE.occasion ? ' · ' + STATE.occasion : '')) : 'Normal Sunday';
  $$('.service-selector .svc-btn').forEach(b => { b.hidden = combined ? b.dataset.service !== 'Combined' : b.dataset.service === 'Combined'; });
  const want = combined ? 'Combined' : 'First';
  const bad = combined ? STATE.selectedService !== 'Combined' : STATE.selectedService === 'Combined';
  if (bad) {
    STATE.selectedService = want;
    $$('.service-selector .svc-btn').forEach(b => b.classList.toggle('active', b.dataset.service === want));
  }
  if (STATE.offeringService && ((combined && STATE.offeringService !== 'Combined') || (!combined && STATE.offeringService === 'Combined'))) STATE.offeringService = want;
}
let _dayTypeAt = 0;
async function loadDayType() {
  if (Date.now() - _dayTypeAt < 60000) return;
  _dayTypeAt = Date.now();
  try {
    const d = await hPost({ action: 'getDayType', date: formatDate(new Date()) });
    STATE.dayType = d.type; STATE.occasion = d.occasion || '';
    applyDayType();
  } catch (e) {}
}
document.addEventListener('click', async e => {
  if (e.target.id !== 'dayTypeBtn') return;
  let type = 'Combined', occasion = '';
  if (STATE.dayType === 'Combined') { if (!confirm('Switch back to a normal Sunday (First and Second services)?')) return; type = 'Normal'; }
  else { const o = prompt('Combined Sunday: what is the occasion? (e.g. Thanksgiving)', ''); if (o === null) return; occasion = o.trim(); }
  try {
    await hPost({ action: 'setDayType', type, occasion, date: formatDate(new Date()) }, true);
    STATE.dayType = type; STATE.occasion = occasion; applyDayType();
    showToast(type === 'Combined' ? 'Combined Sunday on' : 'Normal Sunday', 'success');
  } catch (err) { showToast('Could not change. Check your connection.', 'error'); }
});
(function () {
  const orig = loadTodayLog;
  loadTodayLog = async function () { const r = await orig.apply(this, arguments); loadDayType(); return r; };
})();


/* ── Add a new member straight from an empty search ── */
document.addEventListener('click', e => {
  const b = e.target.closest('#addFromSearchBtn');
  if (!b) return;
  $('addMemberBtn').click();
  const q = b.dataset.q;
  if (/^[\d\s+()-]{6,}$/.test(q)) $('mPhone').value = q; else $('mName').value = q;
});


/* ── Expected today: regulars (3 of the last 6 Sundays) not yet marked ── */
STATE.expected = [];
try { STATE.expected = JSON.parse(localStorage.getItem('jt_expected') || '[]'); } catch (e) {}

function renderExpected() {
  const results = $('searchResults');
  const people = STATE.expected.map(id => STATE.members.find(m => String(m.id) === String(id)))
    .filter(m => m && !STATE.todayLog.some(l => l.id == m.id && l.service === STATE.selectedService));
  if (!STATE.expected.length) { results.innerHTML = ''; return; }
  if (!people.length) { results.innerHTML = '<div class="expected-head">Expected today</div><p class="expected-done">Everyone expected is here.</p>'; return; }
  results.innerHTML = `<div class="expected-head">Expected today <span>${people.length}</span></div>` +
    people.slice(0, 8).map(buildResultCard).join('');
  results.querySelectorAll('.mark-btn:not(.already-marked)').forEach(btn => {
    btn.addEventListener('click', () => markAttendance(btn.dataset.id));
  });
}

async function loadExpected() {
  try {
    const list = await hPost({ action: 'expectedToday' });
    STATE.expected = list.map(x => String(x.id));
    localStorage.setItem('jt_expected', JSON.stringify(STATE.expected));
  } catch (e) { /* keep the last saved list */ }
  const box = $('searchInput');
  if (box && !box.value.trim()) renderExpected();
}
setTimeout(loadExpected, 4000);
setInterval(loadExpected, 5 * 60 * 1000);


/* ── Follow-up: absentees + birthdays ── */
function fuRow(m, sub, extra) {
  const num = String(m.phone || m.parentPhone || '').replace(/[^\d+]/g, '');
  return `<div class="fu-row"><div class="result-avatar">${getInitials(m.name)}</div>
    <div class="fu-info"><div class="fu-name">${escHtml(m.name)}</div><div class="fu-sub">${escHtml(sub)}</div></div>
    ${num ? `<a class="fu-call" href="tel:${escHtml(num)}" aria-label="Call ${escHtml(m.name)}">Call</a>` : '<span class="fu-sub">No phone</span>'}</div>`;
}
function nice(d) { return new Date(d + 'T12:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }); }

async function loadFollowup() {
  const box = $('fuAbsentees'), bd = $('fuBirthdays');
  /* birthdays: today and the next 6 days, from the member list */
  const t0 = new Date(formatDate(new Date()) + 'T12:00:00'), days = [];
  for (let i = 0; i < 7; i++) { const d = new Date(t0); d.setDate(t0.getDate() + i); days.push(d); }
  const hits = [];
  STATE.members.forEach(m => {
    const mm = /^\d{4}-(\d{2})-(\d{2})/.exec(m.dob || '');
    if (!mm) return;
    days.forEach((d, i) => { if (d.getMonth() + 1 === +mm[1] && d.getDate() === +mm[2]) hits.push({ m, i, d }); });
  });
  hits.sort((a, b) => a.i - b.i);
  bd.innerHTML = hits.length ? hits.map(h => fuRow(h.m, (h.i === 0 ? 'Today' : h.d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })))).join('')
    : '<div class="empty-state"><p>No birthdays this week</p></div>';
  box.innerHTML = '<div class="empty-state"><p>Loading…</p></div>';
  try {
    const list = await hPost({ action: 'absentees' });
    const rows = list.map(a => ({ a, m: STATE.members.find(x => String(x.id) === String(a.id)) })).filter(x => x.m);
    box.innerHTML = rows.length ? rows.map(x => fuRow(x.m, `Missed ${x.a.missed} Sundays · ${x.a.lastSeen ? 'last seen ' + nice(x.a.lastSeen) : 'never attended'}`)).join('')
      : '<div class="empty-state"><p>Nobody has missed 3 Sundays in a row</p></div>';
  } catch (e) {
    box.innerHTML = '<div class="empty-state"><p>Could not load. Check your connection.</p></div>';
  }
}


/* ── Export & backup ── */
function csvCell(v, asText) {
  let t = String(v ?? '');
  if (asText && t) t = '="' + t.replace(/"/g, '""') + '"';
  else if (/[",\r\n]/.test(t)) t = '"' + t.replace(/"/g, '""') + '"';
  return t;
}
function toCsv(tbl, textCols) {
  const isText = i => (textCols || []).includes(tbl.headers[i]);
  return '\ufeff' + [tbl.headers.map(h => csvCell(h)).join(','), ...tbl.rows.map(r => r.map((v, i) => csvCell(v, isText(i))).join(','))].join('\r\n');
}
function downloadFile(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 2000);
}
function exportRange() {
  const today = formatDate(new Date()), [y, m] = today.split('-');
  const v = $('exportRange').value;
  if (v === 'month') return { from: `${y}-${m}-01` };
  if (v === 'year') return { from: `${y}-01-01` };
  if (v === '3m') { const d = new Date(today + 'T12:00:00'); d.setMonth(d.getMonth() - 3); return { from: formatDate(d) }; }
  return {};
}
document.addEventListener('click', async e => {
  const b = e.target.closest('[data-export]');
  if (!b) return;
  const kind = b.dataset.export, label = b.textContent;
  b.disabled = true; b.textContent = 'Preparing…';
  try {
    const data = await hPost({ action: 'exportData', kind, ...exportRange() });
    const stamp = formatDate(new Date());
    if (kind === 'all') downloadFile(`jt-backup-${stamp}.json`, JSON.stringify(data, null, 2), 'application/json');
    else downloadFile(`jt-${kind}-${stamp}.csv`, toCsv(data, kind === 'members' ? ['Phone', 'Parent Phone'] : []), 'text/csv;charset=utf-8');
    showToast('Download ready', 'success');
  } catch (err) {
    showToast(err.type === 'app' ? err.message : 'No connection. Try again when online.', 'error');
  }
  b.disabled = false; b.textContent = label;
});
