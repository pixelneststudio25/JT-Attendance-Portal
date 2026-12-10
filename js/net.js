'use strict';
/* Offline queue, API layer, toasts, utilities */

/* ── 17. OFFLINE QUEUE ────────────────────────────────────── */
// FIX: Deduplicate the queue before pushing. For attendance and undo
// actions, if an identical memberId + service + date combo already
// exists in the queue we skip the duplicate to avoid double-marking.
function enqueueOffline(payload) {
  // Deduplication for attendance-type actions
  if (payload.action === 'markAttendance' || payload.action === 'undoAttendance') {
    const isDuplicate = STATE.offlineQueue.some(
      q => q.action === payload.action &&
           q.memberId === payload.memberId &&
           q.service  === payload.service &&
           q.date     === payload.date
    );
    if (isDuplicate) return;
  }

  payload._queuedAt = Date.now();
  STATE.offlineQueue.push(payload);
  persistQueue();
  updateSyncBadge();
}

function persistQueue() {
  localStorage.setItem('jt_offline_queue', JSON.stringify(STATE.offlineQueue));
}

function updateSyncBadge() {
  const count = STATE.offlineQueue.length;
  const badge = $('syncBadge');
  badge.textContent = count;
  badge.classList.toggle('hidden', count === 0);
  $('queueStatus').textContent = count > 0
    ? `${count} record${count > 1 ? 's' : ''} pending sync`
    : 'All synced';
}

// FIX v2.5: uses setButtonLoading; app-level failures during sync (e.g.
// a queued markAttendance that's now a genuine DUPLICATE because it
// synced from another device in the meantime) are DROPPED from the
// queue instead of retried forever, since retrying can't fix them.
async function flushOfflineQueue() {
  if (!STATE.offlineQueue.length) { showToast('Nothing to sync', 'info'); return; }
  if (!CONFIG.WEB_APP_URL) { showToast('Backend URL is not configured in js/core.js', 'error'); return; }

  const btn = $('manualSyncBtn');
  setButtonLoading(btn, true, 'Syncing…');
  let synced = 0;
  let dropped = 0;

  for (const payload of [...STATE.offlineQueue]) {
    try {
      await apiSubmit(payload);
      STATE.offlineQueue = STATE.offlineQueue.filter(q => q !== payload);
      synced++;
    } catch (e) {
      if (e.type === 'app') {
        // Retrying won't change the outcome — drop it rather than
        // retry forever every sync cycle.
        STATE.offlineQueue = STATE.offlineQueue.filter(q => q !== payload);
        dropped++;
      }
      // Network failures: leave in queue for next sync attempt.
    }
  }

  const remaining = STATE.offlineQueue.length;
  persistQueue();
  updateSyncBadge();
  setButtonLoading(btn, false);

  if (synced > 0)    showToast(`${synced} record${synced > 1 ? 's' : ''} synced`, 'success');
  if (dropped > 0)   showToast(`${dropped} record${dropped > 1 ? 's' : ''} rejected by server and dropped`, 'error');
  if (remaining > 0) showToast(`${remaining} record${remaining > 1 ? 's' : ''} still pending — will retry`, 'info');
}

function startOfflineSyncLoop() {
  if (STATE.syncIntervalId) clearInterval(STATE.syncIntervalId);
  STATE.syncIntervalId = setInterval(() => {
    if (STATE.offlineQueue.length > 0 && navigator.onLine) flushOfflineQueue();
  }, CONFIG.OFFLINE_SYNC_INTERVAL_MS);

  window.addEventListener('online', () => {
    if (STATE.offlineQueue.length > 0) {
      showToast('Back online — syncing…', 'info');
      flushOfflineQueue();
    }
  });
}

/* ── 18. API LAYER (FIX v2.5) ─────────────────────────────── */
// Typed error so callers can tell "the network/server didn't respond
// properly" apart from "the server responded and said no". This is
// the fix for the original silent-failure bug: previously only
// res.ok (HTTP status) was checked, so a well-formed
// {success:false, code:'DUPLICATE', ...} response — a real rejection —
// was treated as success by every caller.
class ApiError extends Error {
  constructor(message, { type = 'network', code = null } = {}) {
    super(message);
    this.name = 'ApiError';
    this.type = type; // 'network' | 'app'
    this.code = code; // e.g. 'DUPLICATE', 'MISSING_FIELDS', 'NOT_FOUND'
  }
}

async function apiFetch(params) {
  const url = CONFIG.WEB_APP_URL;
  if (!url) throw new ApiError('Backend URL is not configured in js/core.js', { type: 'network' });

  const qs = new URLSearchParams(params).toString();
  let res;
  try {
    res = await fetch(`${url}?${qs}`);
  } catch (e) {
    throw new ApiError('Network request failed', { type: 'network' });
  }
  if (!res.ok) throw new ApiError(`HTTP ${res.status}`, { type: 'network' });

  let data;
  try {
    data = await res.json();
  } catch (e) {
    throw new ApiError('Invalid server response', { type: 'network' });
  }

  if (data && data.success === false) {
    throw new ApiError(data.message || 'Server rejected the request', { type: 'app', code: data.code });
  }

  return data;
}

async function apiSubmit(payload) {
  if (!payload.requestId) payload.requestId = (crypto.randomUUID ? crypto.randomUUID() : Date.now() + '-' + Math.random().toString(36).slice(2));
  const url = CONFIG.WEB_APP_URL;
  if (!url) {
    enqueueOffline(payload);
    throw new ApiError('Backend URL is not configured in js/core.js', { type: 'network' });
  }

  if (!navigator.onLine) {
    enqueueOffline(payload);
    throw new ApiError('Offline — queued', { type: 'network' });
  }

  let res;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' },
      body: JSON.stringify(payload),
    });
  } catch (e) {
    enqueueOffline(payload);
    throw new ApiError('Network request failed — queued', { type: 'network' });
  }

  if (!res.ok) {
    enqueueOffline(payload);
    throw new ApiError(`HTTP ${res.status} — queued`, { type: 'network' });
  }

  let data;
  try {
    data = await res.json();
  } catch (e) {
    enqueueOffline(payload);
    throw new ApiError('Invalid server response — queued', { type: 'network' });
  }

  if (data && data.success === false) {
    // FIX: app-level rejection — DO NOT enqueue for offline retry.
    // Retrying a DUPLICATE/MISSING_FIELDS/NOT_FOUND will just fail
    // again every sync cycle forever.
    throw new ApiError(data.message || 'Server rejected the request', { type: 'app', code: data.code });
  }

  return data;
}

/* ── 19. TOAST SYSTEM ─────────────────────────────────────── */
function showToast(msg, type = 'info', sub = '') {
  const icons = { success: 'li-check', error: 'li-xmark', info: 'li-circle-info' };
  const container = $('toastContainer');
  const toast     = document.createElement('div');
  toast.className = `toast toast-${type}`;
  toast.innerHTML = `
    <div class="toast-icon"><i class="li ${icons[type] || icons.info}"></i></div>
    <div>
      <div class="toast-msg">${escHtml(msg)}</div>
      ${sub ? `<div class="toast-sub">${escHtml(sub)}</div>` : ''}
    </div>`;

  container.appendChild(toast);
  setTimeout(() => {
    toast.classList.add('removing');
    setTimeout(() => toast.remove(), 350);
  }, 3500);
}

/* ── 20. UTILITIES ─────────────────────────────────────────── */
function getInitials(name = '') {
  return name.split(' ').filter(Boolean).slice(0, 2).map(w => w[0]).join('').toUpperCase() || '?';
}

function maskPhone(phone = '') {
  const str = String(phone || '');
  if (!str || str.length < 8) return str || '—';
  return str.slice(0, 4) + '****' + str.slice(-3);
}

function escHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatDate(d) {
  return d.toLocaleDateString('en-CA', { timeZone: 'Africa/Lagos' }); // YYYY-MM-DD, Lagos day
}

// FIX: Only append T00:00:00 if the string is a plain date (no T already).
// Previously, passing a full ISO timestamp like "2025-06-08T14:32:00Z"
// would produce "2025-06-08T14:32:00ZT00:00:00" which silently fails parsing.
function formatDisplayDate(dateStr) {
  if (!dateStr) return '—';
  const normalised = dateStr.includes('T') ? dateStr : dateStr + 'T00:00:00';
  const d = new Date(normalised);
  if (isNaN(d.getTime())) return dateStr; // graceful fallback
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

function isNewMemberToday(member) {
  return member.dateJoined === formatDate(new Date());
}

function debounce(fn, ms) {
  let t;
  return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); };
}
