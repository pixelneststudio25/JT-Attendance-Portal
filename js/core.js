'use strict';
/* ================================================================
   JT ATTENDANCE PORTAL — js/core.js (was one script.js)
   Jesus Tribe Abuja — v3.1

   v2.5 CHANGES:
   - FIX: apiFetch/apiSubmit now throw a typed ApiError distinguishing
     'network' failures (offline, HTTP error, bad JSON) from 'app'
     failures (server responded but data.success === false, e.g.
     DUPLICATE / MISSING_FIELDS / NOT_FOUND). This closes the original
     silent-failure bug where a rejected request looked identical to
     a successful one because only res.ok was ever checked.
   - FIX: app-level failures are NEVER queued for offline retry —
     retrying a DUPLICATE or NOT_FOUND will just fail again forever.
     Only genuine network/offline failures get queued.
   - ADDED: initApp() now fires a single 'bootstrap' call (members +
     today's log + today's offerings in one response) instead of
     three separate cold-start requests. Falls back to the old
     three-call path if bootstrap itself fails. Boot overlay now
     tracks exactly 1 task instead of 3.
   - ADDED: cross-device polling — getAttendance + getTodayOfferings
     refresh every ~17s while the tab is visible, plus an immediate
     refresh on visibilitychange (tab refocus). Polling MERGES server
     data with any locally-pending (unsynced/offline-queued) entries
     instead of overwriting, so an in-flight mark doesn't flicker
     away while waiting on its own network round-trip.
   - ADDED: setButtonLoading() reusable spinner helper, wired into
     every action button in the app (mark attendance, save member,
     delete member, record offering, generate report, sync now,
     test connection, change PIN, undo).

   Changes from v2.3 → v2.4 (kept):
   - Premium boot overlay with animated progress during initial
     Apps Script cold-start fetch (~5–10s).
   - Skeleton loaders for member grid, log list, and analytics
     charts on subsequent refreshes.
   - 20s hard cap so a dead server never traps the user.

   Changes from v2.2 → v2.3 (kept):
   - Backend URL is now HARDCODED (see CONFIG.WEB_APP_URL).
     The Settings screen no longer allows the user to change it.
   - Legacy localStorage key 'jt_backend_url' is purged on init.

   Changes from v2.1 (kept):
   - DOB field replaced with 3-select picker (day/month/year)
   - Service switch re-runs search so mark-state refreshes
   - Offline queue deduplication (memberId + service + date)
   - Undo failure handling — re-adds entry if server undo fails
   - formatDisplayDate handles full ISO timestamps safely
   - Print stylesheet injected for PDF reports
================================================================ */


/* ── 1. CONFIGURATION ──────────────────────────────────────── */
const CONFIG = {
  // FIXED backend endpoint — hardcoded at build time.
  // To point at a different deployment, edit this string and re-ship.
  WEB_APP_URL: 'https://script.google.com/macros/s/AKfycbzS-j3fLTZZDnaf4SU9t5tgdy_14wKUjBZBM_bo8doVyoEyZgJiPBJ44-dp-L4q8Ei00Q/exec',
  // FIX (fixed-PIN rework): 3 interchangeable 4-digit PINs, hardcoded
  // at build time. Any one of them unlocks the app on any device —
  // there's no per-device setup or storage anymore. To rotate a PIN,
  // change a value here and re-deploy/re-share the updated file(s).
  ADMIN_PINS: ['2627', '0954', '2209'],
  CACHE_TTL_MS: 5 * 60 * 1000,
  LOG_PAGE_SIZE: 20,
  UNDO_TIMEOUT_MS: 8000,
  DEBOUNCE_MS: 300,
  OFFLINE_SYNC_INTERVAL_MS: 30000,
  POLLING_INTERVAL_MS: 17000, // FIX v2.5: cross-device refresh cadence (15–20s target)
};

/* ── 2. STATE ──────────────────────────────────────────────── */
const STATE = {
  pinUnlocked: false,
  members: [],
  memberCacheTime: 0,
  selectedService: 'First',
  todayLog: [],
  logFilter: 'All',
  logPage: 1,
  searchDebounceTimer: null,
  offeringService: 'First',
  todayOfferings: [],
  memberSearchQuery: '',
  memberSort: 'recent',
  memberGenderFilter: 'all',
  analyticsRange: 'all',
  charts: {},
  reportPeriod: 'this-month',
  undoTimer: null,
  lastMarked: null,
  offlineQueue: JSON.parse(localStorage.getItem('jt_offline_queue') || '[]'),
  syncIntervalId: null,
  pollIntervalId: null, // FIX v2.5
};

/* ── 3. DOM HELPERS ────────────────────────────────────────── */
const $ = id => document.getElementById(id);
const $$ = sel => document.querySelectorAll(sel);

/* ── 3a. BUTTON LOADING HELPER (FIX v2.5) ─────────────────── */
// Reusable spinner toggle for any action button. Stashes the button's
// original innerHTML in a data attribute so it can be restored exactly,
// regardless of icon/label content. Safe to call with a null/undefined
// button (no-op) so callers don't need extra guards.
function setButtonLoading(btn, loading, loadingLabel) {
  if (!btn) return;
  if (loading) {
    if (btn.dataset.origHtml === undefined) btn.dataset.origHtml = btn.innerHTML;
    btn.disabled = true;
    btn.classList.add('btn-loading');
    btn.innerHTML = `<i class="li li-spinner li-spin"></i> ${loadingLabel || 'Working…'}`;
  } else {
    btn.disabled = false;
    btn.classList.remove('btn-loading');
    if (btn.dataset.origHtml !== undefined) {
      btn.innerHTML = btn.dataset.origHtml;
      delete btn.dataset.origHtml;
    }
  }
}

/* ── 3b. BOOT LOADER & SKELETON HELPERS ───────────────────── */

const BOOT = {
  tasks: 0,
  done: 0,
  startedAt: 0,
  hidden: true,
  warmingTimer: null,
  creepInterval: null,   // ADD THIS LINE
  minVisibleMs: 900,
  maxWaitMs: 20000,
};

function bootStart() {
  BOOT.tasks = 0;
  BOOT.done  = 0;
  BOOT.hidden = false;
  BOOT.startedAt = Date.now();
  BOOT.creepPct = 6;

  const overlay = $('bootOverlay');
  if (!overlay) return;

  overlay.classList.remove('hidden', 'fading');

  const status = $('bootStatus');
  if (status) {
    status.textContent = 'Connecting to server…';
    status.classList.remove('warming');
  }
  const bar = $('bootProgressBar');
  if (bar) bar.style.width = BOOT.creepPct + '%';

  // FIX: with a single bootstrap call there's no real progress to report
  // mid-flight, so the bar used to sit dead at 6% for the whole cold
  // start then jump to 100%. This creeps it toward 85% so the wait
  // reads as progress instead of looking stuck.
  clearInterval(BOOT.creepInterval);
  BOOT.creepInterval = setInterval(() => {
    if (BOOT.hidden) { clearInterval(BOOT.creepInterval); return; }
    BOOT.creepPct = Math.min(85, BOOT.creepPct + (85 - BOOT.creepPct) * 0.12);
    if (bar) bar.style.width = BOOT.creepPct + '%';
  }, 400);

  clearTimeout(BOOT.warmingTimer);
  BOOT.warmingTimer = setTimeout(() => {
    if (BOOT.hidden) return;
    if (status) { status.textContent = 'Loading up the server…'; status.classList.add('warming'); }
  }, 3000);

  setTimeout(() => {
    if (BOOT.hidden) return;
    if (status) status.textContent = 'Almost there…';
  }, 6500);

  setTimeout(() => { if (!BOOT.hidden) bootFinish(true); }, BOOT.maxWaitMs);
}
function bootRegister() { BOOT.tasks++; }

function bootComplete() {
  BOOT.done++;
  const pct = BOOT.tasks
    ? Math.min(95, Math.round((BOOT.done / BOOT.tasks) * 100))
    : 0;
  const bar = $('bootProgressBar');
  if (bar) bar.style.width = pct + '%';
  if (BOOT.done >= BOOT.tasks && !BOOT.hidden) bootFinish(false);
}

function bootFinish(forced) {
  if (BOOT.hidden) return;
  BOOT.hidden = true;
  clearTimeout(BOOT.warmingTimer);
  clearInterval(BOOT.creepInterval); // FIX: stop creeping once real data is in

  const bar = $('bootProgressBar');
  if (bar) bar.style.width = '100%';

  const elapsed = Date.now() - BOOT.startedAt;
  const hold    = Math.max(0, BOOT.minVisibleMs - elapsed) + 300;

  setTimeout(() => {
    const overlay = $('bootOverlay');
    if (!overlay) return;
    overlay.classList.add('fading');
    setTimeout(() => overlay.classList.add('hidden'), 450);
  }, hold);
}

function skeletonMemberCards(n = 6) {
  let html = '';
  for (let i = 0; i < n; i++) {
    html += `<div class="skel-member-card">
      <div class="skel skel-circle skel-member-avatar"></div>
      <div class="skel skel-line skel-member-name"></div>
      <div class="skel skel-line skel-member-sub"></div>
    </div>`;
  }
  return html;
}

function skeletonLogItems(n = 5) {
  let html = '';
  for (let i = 0; i < n; i++) {
    html += `<div class="skel-log-item">
      <div class="skel skel-circle skel-log-avatar"></div>
      <div class="skel-log-body">
        <div class="skel skel-line skel-log-name"></div>
        <div class="skel skel-line skel-log-sub"></div>
      </div>
      <div class="skel skel-log-badge"></div>
    </div>`;
  }
  return html;
}

function skeletonLeaderboard(n = 5) {
  let html = '';
  for (let i = 0; i < n; i++) {
    html += `<div class="lb-item" style="opacity:0.55">
      <div class="skel" style="width:16px;height:14px;border-radius:4px;"></div>
      <div class="skel skel-line" style="flex:1;height:10px;"></div>
      <div class="skel" style="width:60px;height:4px;border-radius:2px;"></div>
      <div class="skel" style="width:24px;height:10px;"></div>
    </div>`;
  }
  return html;
}

function setChartLoading(on) {
  document.querySelectorAll('#pageAnalytics .chart-wrap').forEach(el => {
    el.classList.toggle('loading', on);
  });
}
