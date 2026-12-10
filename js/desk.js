'use strict';
/* Date picker, print styles, navigation, member cache, Home (search + marking), today log, polling */

/* ── 7. DOB SELECT BUILDER ─────────────────────────────────── */
// FIX: Replaces the single <input type="date"> with three native <select>
// elements — Day, Month, Year — so mobile users can jump straight to their
// birth year without scrolling through a drum-roll picker month-by-month.
function buildDobSelects() {
  const dayEl   = $('mDobDay');
  const monthEl = $('mDobMonth');
  const yearEl  = $('mDobYear');

  if (!dayEl || !monthEl || !yearEl) return;

  // Days 1–31
  dayEl.innerHTML = '<option value="">Day</option>' +
    Array.from({ length: 31 }, (_, i) => {
      const v = String(i + 1).padStart(2, '0');
      return `<option value="${v}">${i + 1}</option>`;
    }).join('');

  // Months Jan–Dec
  const months = ['January','February','March','April','May','June',
                  'July','August','September','October','November','December'];
  monthEl.innerHTML = '<option value="">Month</option>' +
    months.map((m, i) => {
      const v = String(i + 1).padStart(2, '0');
      return `<option value="${v}">${m}</option>`;
    }).join('');

  // Years: current year down to 1940
  const currentYear = new Date().getFullYear();
  yearEl.innerHTML = '<option value="">Year</option>' +
    Array.from({ length: currentYear - 1939 }, (_, i) => {
      const y = currentYear - i;
      return `<option value="${y}">${y}</option>`;
    }).join('');
}

// Helper: read DOB from the three selects and return YYYY-MM-DD or ''
function getDobValue() {
  const d = $('mDobDay').value;
  const m = $('mDobMonth').value;
  const y = $('mDobYear').value;
  return (y && m && d) ? `${y}-${m}-${d}` : '';
}

// Helper: populate the three selects from a YYYY-MM-DD string
function setDobValue(dateStr) {
  if (!dateStr) {
    $('mDobDay').value   = '';
    $('mDobMonth').value = '';
    $('mDobYear').value  = '';
    return;
  }
  const parts = dateStr.split('-');
  if (parts.length === 3) {
    $('mDobYear').value  = parts[0];
    $('mDobMonth').value = parts[1];
    $('mDobDay').value   = parts[2];
  }
}

/* ── 8. PRINT STYLES ───────────────────────────────────────── */
// FIX: Injects a <style media="print"> so the report doesn't print
// as a dark page consuming full ink cartridges.
function injectPrintStyles() {
  const style = document.createElement('style');
  style.media = 'print';
  style.textContent = `
    body { background: #fff !important; color: #000 !important; }
    .app-header, .counter-strip, .tab-bar, .undo-bar,
    .toast-container, #pinOverlay, .btn-primary, .btn-secondary,
    .btn-danger, .report-filters, #generateReportBtn,
    .boot-overlay { display: none !important; }
    .page-container { padding: 0 !important; overflow: visible !important; }
    .page { display: flex !important; }
    .page:not(#pageReports) { display: none !important; }
    .card { background: #fff !important; border: 1px solid #ccc !important; box-shadow: none !important; }
    .report-table th, .report-table td { color: #000 !important; border-color: #ccc !important; }
    .report-totals td { background: #f5f5f5 !important; color: #000 !important; }
    .tag.absent { background: #fee !important; color: #900 !important; border-color: #fcc !important; }
    .tag.new-member { background: #efe !important; color: #060 !important; border-color: #cfc !important; }
    .badge { background: #333 !important; }
    .card-title, .card-title i { color: #000 !important; }
    #reportOutput.hidden { display: block !important; }
  `;
  document.head.appendChild(style);
}

/* ── 9. NAVIGATION ─────────────────────────────────────────── */
function setupNavigation() {
  $$('.tab-item').forEach(tab => {
    tab.addEventListener('click', () => { if (tab.dataset.page) navigateTo(tab.dataset.page); });
  });
  $('settingsHeaderBtn').addEventListener('click', () => navigateTo('pageSettings'));
}

function navigateTo(pageId) {
  $$('.page').forEach(p => p.classList.remove('active'));
  $$('.tab-item').forEach(t => t.classList.remove('active'));

  $(pageId).classList.add('active');
  const tab = document.querySelector(`.tab-item[data-page="${pageId}"]`);
  if (tab) tab.classList.add('active');

  const titles = {
    pageHome:      'Attendance Desk',
    pageMembers:   'Member Directory',
    pageOfferings: 'Offerings',
    pageAnalytics: 'Analytics',
    pageReports:   'Reports',
    pageSettings:  'Settings',
    pageHistory:   'History',
    pageFollowup:  'Follow-up',
  };
  $('headerPageTitle').textContent = titles[pageId] || '';

  if (pageId === 'pageAnalytics') renderAnalytics();
  if (pageId === 'pageMembers')   renderMemberGrid();
  if (pageId === 'pageHistory')   loadHistory();
}

/* ── 10. MEMBER CACHE ──────────────────────────────────────── */
async function loadMembersCache(force = false) {
  const now = Date.now();
  if (!force && STATE.members.length && (now - STATE.memberCacheTime) < CONFIG.CACHE_TTL_MS) return;

  // Skeleton only on explicit force-reload — the initial load is
  // covered by the boot overlay, so the grid behind it doesn't need one.
  if (force) {
    const grid = $('memberGrid');
    if (grid) grid.innerHTML = skeletonMemberCards(6);
  }

  try {
    const data = await apiFetch({ action: 'getMembers' });
    if (Array.isArray(data.data)) {
      STATE.members = data.data;
      STATE.memberCacheTime = Date.now();
      renderMemberGrid();
      updateMemberStats();
    }
  } catch (e) {
    console.warn('Member cache load failed:', e);
    if (force) {
      const grid = $('memberGrid');
      if (grid) grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1">
        <i class="li li-triangle-exclamation"></i>
        <p>Could not load members — check connection</p>
      </div>`;
    }
  }
}

function clearMemberCache() {
  STATE.members = [];
  STATE.memberCacheTime = 0;
  showToast('Cache cleared — reloading…', 'info');
  loadMembersCache(true);
}

/* ── 11. HOME PAGE ─────────────────────────────────────────── */
function setupHomeEvents() {
  // Service selector
  // FIX: after switching service, re-run search so "Present"/"Marked"
  // states update immediately for the newly selected service.
  $$('#markCard .svc-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      $$('#markCard .svc-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      STATE.selectedService = btn.dataset.service;
      // Re-run search so mark-state reflects the new service choice
      const query = $('searchInput').value.trim();
      if (query) runSearch(query);
    });
  });

  // Search input
  const input = $('searchInput');
  const clear = $('searchClear');

  input.addEventListener('input', () => {
    clear.classList.toggle('hidden', !input.value);
    clearTimeout(STATE.searchDebounceTimer);
    STATE.searchDebounceTimer = setTimeout(() => runSearch(input.value.trim()), CONFIG.DEBOUNCE_MS);
  });

  // scroll-fade hint: show only while more results sit below the fold
  const sr = $('searchResults');
  const paintFade = () => sr.classList.toggle('more', sr.scrollHeight - sr.scrollTop - sr.clientHeight > 6);
  sr.addEventListener('scroll', paintFade, { passive: true });
  new MutationObserver(paintFade).observe(sr, { childList: true });

  clear.addEventListener('click', () => {
    input.value = '';
    clear.classList.add('hidden');
    $('searchResults').innerHTML = '';
  });

  // Log filters
  $$('#logCard .filter-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      $$('#logCard .filter-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      STATE.logFilter = btn.dataset.filter;
      STATE.logPage = 1;
      renderLogList();
    });
  });

  // Pagination
  $('logPrevBtn').addEventListener('click', () => {
    if (STATE.logPage > 1) { STATE.logPage--; renderLogList(); }
  });
  $('logNextBtn').addEventListener('click', () => {
    const filtered = getFilteredLog();
    const pages = Math.ceil(filtered.length / CONFIG.LOG_PAGE_SIZE);
    if (STATE.logPage < pages) { STATE.logPage++; renderLogList(); }
  });
}

function runSearch(query) {
  const results = $('searchResults');
  if (!query) { renderExpected(); return; }

  const norm = t => String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const toks = norm(query).split(/\s+/).filter(Boolean);
  const qDigits = query.replace(/\D/g, '');
  const scored = [];
  STATE.members.forEach(m => {
    const name = norm(m.name), digits = String(m.phone || '').replace(/\D/g, '');
    let score = 0;
    if (qDigits.length >= 3 && /^[\d\s+()-]+$/.test(query)) {
      if (digits.endsWith(qDigits)) score = 90; else if (digits.includes(qDigits)) score = 60;
    } else if (toks.every(t => name.includes(t))) {
      const words = name.split(/\s+/);
      score = name.startsWith(toks.join(' ')) ? 100 : toks.every(t => words.some(w => w.startsWith(t))) ? 80 : 50;
    }
    if (score) scored.push({ m, score });
  });
  const matches = scored.sort((a, b) => b.score - a.score || a.m.name.localeCompare(b.m.name)).slice(0, 12).map(x => x.m);

  if (!matches.length) {
    results.innerHTML = `<div class="empty-state"><i class="li li-user-slash"></i><p>No member found for "${escHtml(query)}"</p><button class="btn-primary btn-sm" id="addFromSearchBtn" data-q="${escHtml(query)}" type="button">Add "${escHtml(query)}" as a new member</button></div>`;
    return;
  }

  const total = scored.length;
  results.innerHTML = `<div class="results-head">${total} match${total === 1 ? '' : 'es'}${total > matches.length ? ' · showing top ' + matches.length : ''}</div>` +
    matches.map(m => buildResultCard(m, query)).join('');
  results.scrollTop = 0;

  results.querySelectorAll('.mark-btn:not(.already-marked)').forEach(btn => {
    btn.addEventListener('click', () => markAttendance(btn.dataset.id));
  });
}

function highlightName(name, q) {
  const toks = String(q || '').split(/\s+/).filter(Boolean).map(t => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  if (!toks.length || /^[\d\s+()-]+$/.test(q)) return escHtml(name);
  return String(name).split(new RegExp('(' + toks.join('|') + ')', 'ig'))
    .map((part, i) => i % 2 ? '<mark>' + escHtml(part) + '</mark>' : escHtml(part)).join('');
}

function buildResultCard(m, q) {
  q = typeof q === 'string' ? q : '';
  const initials = getInitials(m.name);
  const genderClass = m.gender?.toLowerCase() === 'male' ? 'male' : '';
  const alreadyMarked = STATE.todayLog.some(l => l.id == m.id && l.service === STATE.selectedService);
  const maskedPhone = maskPhone(m.phone);
  const genderAccent = m.gender?.toLowerCase() === 'male' ? 'male' : 'female';

  return `
    <div class="result-card result-card--${genderAccent}">
      <div class="result-avatar ${genderClass}">${initials}</div>
      <div class="result-info">
        <div class="result-name">${q ? highlightName(m.name, q) : escHtml(m.name)}</div>
        <div class="result-meta">
          <span class="result-meta-tag"><i class="li li-${m.gender?.toLowerCase() === 'male' ? 'mars' : 'venus'}"></i> ${escHtml(m.gender || '—')}</span>
          <span class="result-phone-masked">${maskedPhone}</span>
        </div>
      </div>
      <div class="result-action">
        <button class="mark-btn ${alreadyMarked ? 'already-marked' : ''}" data-id="${escHtml(String(m.id))}">
          ${alreadyMarked ? '<i class="li li-check"></i> Marked' : '<i class="li li-plus"></i> Present'}
        </button>
      </div>
    </div>`;
}

// FIX v2.5: real error handling — network failures still queue offline
// and keep the optimistic entry (unchanged UX); app-level rejections
// (e.g. a genuine server-side duplicate) now REVERT the optimistic
// entry and surface the real reason, instead of silently pretending
// it worked.
async function markAttendance(memberId) {
  const member = STATE.members.find(m => m.id == memberId);
  if (!member) return;

  const service = STATE.selectedService;
  const now     = new Date();
  const timeStr = now.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  const today   = formatDate(now);

  if (STATE.todayLog.some(l => l.id == memberId && l.service === service)) {
    showToast(`${member.name} already marked for ${service} service`, 'error');
    return;
  }

  const logEntry = {
    id: memberId,
    name: member.name,
    gender: member.gender,
    service,
    time: timeStr,
    isNew: isNewMemberToday(member),
    _pending: true, // FIX v2.5: marks this as not-yet-confirmed by the server
  };
  STATE.todayLog.unshift(logEntry);
  STATE.lastMarked = { memberId, service, logIndex: 0 };
  renderLogList();
  renderCounters();
  runSearch($('searchInput').value.trim()); // re-render flips this button to "Marked" immediately

  showUndoBar(member.name, service);

  const payload = { action: 'markAttendance', memberId, memberName: member.name, service, date: today };
  try {
    await apiSubmit(payload);
    logEntry._pending = false;
    showToast(`${member.name} marked present`, 'success', `${service} Service · ${timeStr}`);
   } catch (e) {
    if (e.type === 'app') {
      STATE.todayLog = STATE.todayLog.filter(l => l !== logEntry);
      hideUndoBar();
      renderLogList();
      renderCounters();
      runSearch($('searchInput').value.trim());
      showToast(e.message || `${member.name} could not be marked`, 'error');
    } else {
      showToast('Saved offline — will sync shortly', 'info');
    }
  }
}   

// FIX v2.5: undo now also distinguishes app-level vs network failures,
// and shows a spinner on the undo button for the round-trip.
async function undoAttendance() {
  if (!STATE.lastMarked) return;
  const { memberId, service } = STATE.lastMarked;

  const undoBtn = $('undoBtn');
  setButtonLoading(undoBtn, true, 'Undoing…');

  // Optimistically remove from local state
  const removedEntry = STATE.todayLog.find(l => l.id == memberId && l.service === service);
  STATE.todayLog = STATE.todayLog.filter(l => !(l.id == memberId && l.service === service));
  clearTimeout(STATE.undoTimer);
  renderLogList();
  renderCounters();
  runSearch($('searchInput').value.trim());

  try {
    await apiSubmit({ action: 'undoAttendance', memberId, service, date: formatDate(new Date()) });
    hideUndoBar();
    showToast('Attendance undone', 'info');
  } catch (e) {
    // Either a network failure or a genuine NOT_FOUND from the server —
    // either way, restore the entry so local state stays consistent
    // with what's actually confirmed.
    if (removedEntry) {
      STATE.todayLog.unshift(removedEntry);
      renderLogList();
      renderCounters();
      runSearch($('searchInput').value.trim());
    }
    hideUndoBar();
    showToast(e.type === 'app' ? (e.message || 'Undo failed') : 'Undo failed — record remains on server', 'error');
  } finally {
    setButtonLoading(undoBtn, false);
    STATE.lastMarked = null;
  }
}

function showUndoBar(name, service) {
  clearTimeout(STATE.undoTimer);
  $('undoMsg').textContent = `${name} marked for ${service}`;
  $('undoBar').classList.remove('hidden');
  $('undoBtn').onclick = undoAttendance;
  STATE.undoTimer = setTimeout(hideUndoBar, CONFIG.UNDO_TIMEOUT_MS);
}

function hideUndoBar() {
  $('undoBar').classList.add('hidden');
}

/* ── TODAY LOG ─────────────────────────────────────────────── */
async function loadTodayLog() {
  // Only show skeleton if the log is empty AND we're not already
  // populated — the boot overlay covers the very first fetch anyway.
  const list = $('logList');
  const showSkeleton = list && !STATE.todayLog.length;
  if (showSkeleton) list.innerHTML = skeletonLogItems(5);

  try {
    const data = await apiFetch({ action: 'getAttendance' });
    if (Array.isArray(data.data)) {
      STATE.todayLog = data.data.map(r => ({
        id: r.memberId,
        name: r.memberName,
        gender: r.gender,
        service: r.service,
        time: r.time,
        isNew: r.isNew || false,
      }));
      renderLogList();
      renderCounters();
    } else if (showSkeleton) {
      renderLogList();
    }
  } catch (e) {
    if (showSkeleton) renderLogList();
  }
}

/* ── 11a. POLLING (FIX v2.5) ───────────────────────────────── */
// Refreshes today's attendance log + offerings on an interval while the
// tab is visible, plus immediately whenever the tab regains focus — so
// a second device marking attendance shows up here without a manual
// reload. Uses a MERGE strategy rather than overwrite: any locally
// pending entry (an optimistic mark whose apiSubmit call is still in
// flight, or one sitting in the offline queue) is preserved on top of
// whatever the server returns, so it can't flicker away mid-sync.
function startPolling() {
  if (STATE.pollIntervalId) clearInterval(STATE.pollIntervalId);

  STATE.pollIntervalId = setInterval(() => {
    if (document.visibilityState === 'visible') pollTodayData();
  }, CONFIG.POLLING_INTERVAL_MS);

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') pollTodayData();
  });
}

async function pollTodayData() {
  try {
    const [logData, offerData] = await Promise.all([
      apiFetch({ action: 'getAttendance' }),
      apiFetch({ action: 'getTodayOfferings' }),
    ]);

    if (Array.isArray(logData.data))   mergeTodayLog(logData.data);
    if (Array.isArray(offerData.data)) mergeTodayOfferings(offerData.data);
  } catch (e) {
    // Silent by design — a failed poll shouldn't interrupt the user.
    // The offline queue + manual "Sync Now" remain the real fallback.
  }
}

function mergeTodayLog(serverLog) {
  const mapped = serverLog.map(r => ({
    id: r.memberId,
    name: r.memberName,
    gender: r.gender,
    service: r.service,
    time: r.time,
    isNew: r.isNew || false,
  }));

  // Keep any locally pending entry the server doesn't know about yet.
  const pendingLocal = STATE.todayLog.filter(l =>
    l._pending && !mapped.some(m => m.id == l.id && m.service === l.service)
  );

  STATE.todayLog = [...pendingLocal, ...mapped];
  renderLogList();
  renderCounters();
  runSearch($('searchInput').value.trim());
}

function mergeTodayOfferings(serverOfferings) {
  // Keep any offline-queued offering the server hasn't recorded yet.
  // Rough de-dupe on service+amount since offerings have no client-side id.
  const stillPending = STATE.todayOfferings.filter(p =>
    p.offline && !serverOfferings.some(s => s.service === p.service && Number(s.amount) === Number(p.amount))
  );

  STATE.todayOfferings = [...serverOfferings, ...stillPending];
  renderOfferingHistory();
}

function getFilteredLog() {
  if (STATE.logFilter === 'All') return STATE.todayLog;
  return STATE.todayLog.filter(l => l.service === STATE.logFilter);
}

function renderLogList() {
  const filtered  = getFilteredLog();
  const list      = $('logList');
  const paginator = $('logPagination');
  const pageSize  = CONFIG.LOG_PAGE_SIZE;
  const pages     = Math.max(1, Math.ceil(filtered.length / pageSize));

  STATE.logPage = Math.min(STATE.logPage, pages);
  const slice = filtered.slice((STATE.logPage - 1) * pageSize, STATE.logPage * pageSize);

  if (!filtered.length) {
    list.innerHTML = `<div class="empty-state"><i class="li li-moon"></i><p>No attendance marked yet today</p></div>`;
    paginator.classList.add('hidden');
    if (window.JTExtras) JTExtras.recent();
    return;
  }

  list.innerHTML = slice.map(buildLogItem).join('');
  if (window.JTExtras) JTExtras.recent();
  paginator.classList.toggle('hidden', pages <= 1);
  $('logPageInfo').textContent = `${STATE.logPage} / ${pages}`;
  $('logPrevBtn').disabled = STATE.logPage <= 1;
  $('logNextBtn').disabled = STATE.logPage >= pages;
}

function buildLogItem(entry) {
  const initials = getInitials(entry.name);
  const gClass   = entry.gender?.toLowerCase() === 'male' ? 'male' : '';
  const svcClass = entry.service?.toLowerCase() || 'first';
  const svcLabel = entry.service || 'First';
  const newTag   = entry.isNew ? `<span class="new-visitor-tag">NEW</span>` : '';
  return `
    <div class="log-item ${entry.isNew ? 'new-member-today' : ''}">
      <div class="log-avatar-sm ${gClass}">${initials}</div>
      <div class="log-info">
        <div class="log-name">${escHtml(entry.name)} ${newTag}</div>
        <div class="log-sub">${entry.time || ''}</div>
      </div>
      <span class="log-badge ${svcClass}">${svcLabel}</span>
      <button class="log-remove" data-id="${escHtml(String(entry.id))}" data-service="${escHtml(entry.service || '')}" aria-label="Remove ${escHtml(entry.name)} from ${svcLabel}">Remove</button>
    </div>`;
}

function renderCounters() {
  const counts = { First: 0, Second: 0, Combined: 0 };
  STATE.todayLog.forEach(l => { if (counts[l.service] !== undefined) counts[l.service]++; });
  const total = counts.First + counts.Second + counts.Combined;

  const ids = { First: 'cnt1st', Second: 'cnt2nd', Combined: 'cntComb' };
  Object.entries(ids).forEach(([svc, id]) => {
    const el     = $(id);
    const oldVal = parseInt(el.textContent) || 0;
    el.textContent = counts[svc];
    if (counts[svc] !== oldVal) {
      el.classList.add('pulse');
      setTimeout(() => el.classList.remove('pulse'), 400);
    }
  });
  $('cntTotal').textContent = total;
}
