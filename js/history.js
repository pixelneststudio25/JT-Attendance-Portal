/* ═══════════════════════════════════════════════════════════
   HISTORY TAB, premium rebuild
   Date strip + custom calendar + sticky section tabs + skeleton
   loading + bottom-sheet "add a missed record".
   Data layer is unchanged (hPost + historyAct in features.js).
═══════════════════════════════════════════════════════════ */
(function () {
  const D = {
    today: () => formatDate(new Date()),
    parse: s => new Date(s + 'T12:00:00Z'),
    fmt: d => d.toISOString().slice(0, 10),
    add(s, n) { const d = D.parse(s); d.setUTCDate(d.getUTCDate() + n); return D.fmt(d); },
    dow: s => D.parse(s).getUTCDay(),
    text(s, o) { return D.parse(s).toLocaleDateString('en-GB', Object.assign({ timeZone: 'UTC' }, o)); },
  };
  const SVC = { First: '1st service', Second: '2nd service', Combined: 'Combined' };
  const TABS = ['att', 'off', 'rem', 'del'];
  let tab = 'att', calY = 0, calM = 0;
  window.HIST_PICK = null;

  /* ── helpers ── */
  const skelRows = n => Array.from({ length: n }, () =>
    '<div class="hist-row skel"><div class="hist-av"></div><div class="hist-main"><div class="sk sk-a"></div><div class="sk sk-b"></div></div></div>').join('');
  const empty = msg => `<div class="empty-state"><p>${msg}</p></div>`;
  const setCount = (k, n) => { const el = $('hc-' + k); if (el) el.textContent = n; };
  const avatar = n => `<div class="hist-av">${escHtml(getInitials(n))}</div>`;

  function setTab(t) {
    tab = t;
    $$('#histTabs .hist-tab').forEach(b => {
      const on = b.dataset.tab === t;
      b.classList.toggle('on', on); b.setAttribute('aria-selected', on);
    });
    $$('#pageHistory .hist-panel').forEach(p => p.classList.toggle('on', p.dataset.panel === t));
    const sel = document.querySelector('#histTabs .hist-tab.on');
    if (sel && sel.scrollIntoView) sel.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' });
  }

  /* ── date strip ── */
  function renderStrip() {
    const sel = $('historyDate').value, today = D.today();
    const lastSun = D.add(today, -D.dow(today));
    const days = [];
    for (let i = 7; i >= 0; i--) days.push(D.add(lastSun, -7 * i));
    if (today !== lastSun) days.push(today);
    if (!days.includes(sel)) days.unshift(sel);
    $('histStrip').innerHTML = days.map(d => {
      const isToday = d === today;
      return `<button type="button" class="hist-chip${d === sel ? ' on' : ''}" data-date="${d}" role="option" aria-selected="${d === sel}">
        <small>${isToday ? 'Today' : D.text(d, { weekday: 'short' })}</small><b>${D.text(d, { day: 'numeric' })}</b><small>${D.text(d, { month: 'short' })}</small></button>`;
    }).join('');
    const on = document.querySelector('#histStrip .hist-chip.on');
    if (on) { const s = $('histStrip'); s.scrollLeft = on.offsetLeft - (s.clientWidth - on.offsetWidth) / 2; }
    $('histCalLabel').textContent = D.text(sel, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
  }

  window.historyDate = function () {
    const el = $('historyDate');
    if (!el.value) el.value = D.today();
    el.max = D.today();
    return el.value;
  };

  function setDate(d) {
    if (!d || d > D.today()) return;
    $('historyDate').value = d;
    renderStrip();
    loadHistory();
  }

  /* ── calendar ── */
  function renderCal() {
    const sel = $('historyDate').value, today = D.today();
    const first = D.fmt(new Date(Date.UTC(calY, calM, 1, 12)));
    const lead = (D.dow(first) + 6) % 7;                       // Monday-first
    const days = new Date(Date.UTC(calY, calM + 1, 0)).getUTCDate();
    let html = '<span></span>'.repeat(lead);
    for (let i = 1; i <= days; i++) {
      const d = D.fmt(new Date(Date.UTC(calY, calM, i, 12)));
      const cls = ['cal-day', d === sel ? 'sel' : '', d === today ? 'today' : '', D.dow(d) === 0 ? 'sun' : ''].join(' ');
      html += `<button type="button" class="${cls}" data-date="${d}"${d > today ? ' disabled' : ''}>${i}</button>`;
    }
    $('calGrid').innerHTML = html;
    $('calTitle').textContent = new Date(Date.UTC(calY, calM, 1, 12)).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
    const t = D.parse(today);
    $('calNext').disabled = calY > t.getUTCFullYear() || (calY === t.getUTCFullYear() && calM >= t.getUTCMonth());
  }
  function openCal() {
    const s = D.parse($('historyDate').value);
    calY = s.getUTCFullYear(); calM = s.getUTCMonth();
    renderCal(); $('calModal').classList.remove('hidden');
  }
  const closeCal = () => $('calModal').classList.add('hidden');

  /* ── add a missed record (bottom sheet) ── */
  function openAdd() {
    $('addRecDate').textContent = D.text($('historyDate').value, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    window.HIST_PICK = null; $('historyMember').value = ''; $('histSuggest').innerHTML = '';
    $('addRecModal').classList.remove('hidden');
    setTimeout(() => $('historyMember').focus(), 280);
  }
  window.closeAddRec = () => $('addRecModal').classList.add('hidden');
  function suggest() {
    const q = $('historyMember').value.trim().toLowerCase();
    window.HIST_PICK = null;
    if (!q) { $('histSuggest').innerHTML = ''; return; }
    const list = STATE.members.filter(m => String(m.name || '').toLowerCase().includes(q)).slice(0, 5);
    $('histSuggest').innerHTML = list.length ? list.map(m =>
      `<button type="button" class="hist-sug" data-id="${escHtml(String(m.id))}">${avatar(m.name)}<span class="hist-main"><span class="hist-name">${escHtml(m.name)}</span><span class="hist-sub">${escHtml(maskPhone(m.phone))}</span></span></button>`).join('')
      : '<p class="hist-note">No member with that name.</p>';
  }

  /* ── load + render ── */
  let _seq = 0;
  window.loadHistory = async function () {
    const date = historyDate(), seq = ++_seq;
    renderStrip();
    $('historySummary').innerHTML = '<div class="hist-tiles">' + '<div class="hist-tile skel"><div class="sk sk-a"></div></div>'.repeat(4) + '</div>';
    ['historyAttendance', 'historyOfferings', 'historyRemoved', 'historyDeletedMembers'].forEach((id, i) => { $(id).innerHTML = skelRows(i === 0 ? 4 : 2); });
    TABS.forEach(k => setCount(k, '–'));
    const live = () => seq === _seq && date === $('historyDate').value;
    try {
      const [att, off] = await Promise.all([hPost({ action: 'listAttendance', date }), hPost({ action: 'listOfferings', date })]);
      if (!live()) return;
      const by = s => att.filter(a => a.service === s);
      const first = new Set(by('First').map(a => a.memberId));
      const both = by('Second').filter(a => first.has(a.memberId)).length;
      const people = new Set(att.map(a => a.memberId)).size;
      const tiles = [['1st', by('First').length], ['2nd', by('Second').length]];
      if (by('Combined').length) tiles.push(['Combined', by('Combined').length]); else tiles.push(['Both', both]);
      tiles.push(['People', people]);
      $('historySummary').innerHTML = '<div class="hist-tiles">' + tiles.map(t => `<div class="hist-tile"><b>${t[1]}</b><small>${t[0]}</small></div>`).join('') + '</div>';

      $('historyAttendance').innerHTML = att.length ? att.map(a => `
        <div class="hist-row">${avatar(a.name)}
          <div class="hist-main"><div class="hist-name">${escHtml(a.name)}</div>
            <div class="hist-sub"><span class="hist-pill">${escHtml(SVC[a.service] || a.service)}</span>${a.time ? escHtml(a.time) : ''}</div></div>
          <div class="hist-acts"><button type="button" class="hist-act danger hist-remove" data-id="${escHtml(a.memberId)}" data-service="${escHtml(a.service)}" data-name="${escHtml(a.name)}">Remove</button></div>
        </div>`).join('') : empty('No attendance recorded');
      setCount('att', att.length);

      const total = off.reduce((s, o) => s + Number(o.amount || 0), 0);
      $('historyOfferings').innerHTML = off.length ? (off.length > 1 ? `<div class="hist-total"><small>Total</small><b>₦${total.toLocaleString()}</b></div>` : '') + off.map(o => `
        <div class="hist-row"><div class="hist-av naira">₦</div>
          <div class="hist-main"><div class="hist-name">₦${Number(o.amount).toLocaleString()}</div>
            <div class="hist-sub"><span class="hist-pill">${escHtml(SVC[o.service] || o.service)}</span></div></div>
          <div class="hist-acts">
            <button type="button" class="hist-act hist-off-edit" data-id="${escHtml(o.id)}" data-amount="${o.amount}">Edit</button>
            <button type="button" class="hist-act danger hist-off-void" data-id="${escHtml(o.id)}">Void</button></div>
        </div>`).join('') : empty('No offerings recorded');
      setCount('off', off.length);

      hPost({ action: 'listRemoved', date }).then(list => {
        if (!live()) return;
        $('historyRemoved').innerHTML = list.length ? list.map(r => `
          <div class="hist-row">${avatar(r.name)}
            <div class="hist-main"><div class="hist-name">${escHtml(r.name)}</div><div class="hist-sub"><span class="hist-pill">${escHtml(SVC[r.service] || r.service)}</span></div></div>
            <div class="hist-acts"><button type="button" class="hist-act ok hist-restore" data-audit="${escHtml(r.auditId)}">Restore</button></div>
          </div>`).join('') : empty('Nothing removed on this date');
        setCount('rem', list.length);
      }).catch(() => { if (live()) { $('historyRemoved').innerHTML = empty('Could not load'); setCount('rem', '!'); } });

      hPost({ action: 'listDeletedMembers' }).then(list => {
        if (!live()) return;
        $('historyDeletedMembers').innerHTML = list.length ? list.map(m => `
          <div class="hist-row">${avatar(m.name)}
            <div class="hist-main"><div class="hist-name">${escHtml(m.name)}</div></div>
            <div class="hist-acts"><button type="button" class="hist-act ok hist-restore-member" data-id="${escHtml(m.id)}" data-name="${escHtml(m.name)}">Restore</button></div>
          </div>`).join('') : empty('No deleted members');
        setCount('del', list.length);
      }).catch(() => { if (live()) { $('historyDeletedMembers').innerHTML = empty('Could not load'); setCount('del', '!'); } });
    } catch (e) {
      if (!live()) return;
      $('historySummary').innerHTML = '';
      const err = '<div class="hist-error"><p>Couldn\'t load this date. Check your connection.</p><button type="button" class="hist-act" id="histRetry">Try again</button></div>';
      ['historyAttendance', 'historyOfferings', 'historyRemoved', 'historyDeletedMembers'].forEach(id => { $(id).innerHTML = err; });
      TABS.forEach(k => setCount(k, '–'));
    }
  };

  /* ── wiring ── */
  $('histStrip').addEventListener('click', e => { const c = e.target.closest('.hist-chip'); if (c) setDate(c.dataset.date); });
  $('histTabs').addEventListener('click', e => { const b = e.target.closest('.hist-tab'); if (b) setTab(b.dataset.tab); });
  $('histCalBtn').addEventListener('click', openCal);
  $('calClose').addEventListener('click', closeCal);
  $('calModal').addEventListener('click', e => { if (e.target === $('calModal')) closeCal(); });
  $('calPrev').addEventListener('click', () => { calM--; if (calM < 0) { calM = 11; calY--; } renderCal(); });
  $('calNext').addEventListener('click', () => { calM++; if (calM > 11) { calM = 0; calY++; } renderCal(); });
  $('calGrid').addEventListener('click', e => { const b = e.target.closest('.cal-day'); if (b && !b.disabled) { closeCal(); setDate(b.dataset.date); } });
  $('calToday').addEventListener('click', () => { closeCal(); setDate(D.today()); });
  $('calSun').addEventListener('click', () => { closeCal(); const t = D.today(); setDate(D.add(t, -D.dow(t))); });
  $('histAddBtn').addEventListener('click', openAdd);
  $('addRecClose').addEventListener('click', closeAddRec);
  $('addRecCancel').addEventListener('click', closeAddRec);
  $('addRecModal').addEventListener('click', e => { if (e.target === $('addRecModal')) closeAddRec(); });
  $('historyMember').addEventListener('input', suggest);
  $('histSuggest').addEventListener('click', e => {
    const b = e.target.closest('.hist-sug'); if (!b) return;
    const m = STATE.members.find(x => String(x.id) === b.dataset.id); if (!m) return;
    window.HIST_PICK = m; $('historyMember').value = m.name; $('histSuggest').innerHTML = '';
  });
  $('histSeg').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    $('historyService').value = b.dataset.val;
    $$('#histSeg button').forEach(x => x.classList.toggle('on', x === b));
  });
  document.addEventListener('click', e => { if (e.target.closest('#histRetry')) loadHistory(); });
  historyDate(); renderStrip();
})();
