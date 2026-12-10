'use strict';
/* Offerings, Analytics, Reports, Settings */

/* ── 13. OFFERINGS PAGE ───────────────────────────────────── */
function setupOfferingsEvents() {
  $$('#offeringForm .svc-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      $$('#offeringForm .svc-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      STATE.offeringService = btn.dataset.service;
    });
  });
}

async function loadTodayOfferings() {
  try {
    const data = await apiFetch({ action: 'getTodayOfferings', date: formatDate(new Date()) });
    if (Array.isArray(data.data)) {
      STATE.todayOfferings = data.data;
      renderOfferingHistory();
    }
  } catch (e) {}
}

// FIX v2.5: real error handling — network failure still queues offline
// (unchanged UX with the "pending sync" tag); an app-level rejection
// (e.g. INVALID_AMOUNT slipping past the client check) reverts nothing
// optimistic since nothing was added yet, and just surfaces the reason.
async function submitOffering() {
  const amount = parseFloat($('offeringAmount').value);
  if (!amount || amount <= 0) { showToast('Enter a valid amount', 'error'); return; }

  const service = STATE.offeringService;
  const date    = formatDate(new Date());
  const btn     = $('submitOfferingBtn');

  if (!(await confirmWithPin(`Record ₦${amount.toLocaleString()} for ${service} service?`, { noPin: true }))) return;
  setButtonLoading(btn, true, 'Recording…');
  try {
    await apiSubmit({ action: 'recordOffering', service, amount, date });
    STATE.todayOfferings.push({
      service, amount,
      time: new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }),
    });
    renderOfferingHistory();
    $('offeringAmount').value = '';
    showToast(`₦${amount.toLocaleString()} recorded for ${service} service`, 'success');
  } catch (e) {
    if (e.type === 'app') {
      showToast(e.message || 'Failed to record offering', 'error');
    } else {
      showToast('Saved offline — will sync', 'info');
      STATE.todayOfferings.push({ service, amount, time: '--:--', offline: true });
      renderOfferingHistory();
      $('offeringAmount').value = '';
      // Already enqueued inside apiSubmit for network failures.
    }
  } finally {
    setButtonLoading(btn, false);
  }
}

function renderOfferingHistory() {
  const container = $('offeringHistory');
  if (!STATE.todayOfferings.length) {
    container.innerHTML = `<div class="empty-state"><i class="li li-coins"></i><p>No offerings recorded today</p></div>`;
    return;
  }
  container.innerHTML = STATE.todayOfferings.map(o => `
    <div class="offering-record">
      <div>
        <div class="offering-record-svc">${escHtml(o.service)} Service · ${o.time || ''}${o.offline ? ' <span style="color:var(--orange);font-size:0.65rem">(pending sync)</span>' : ''}</div>
      </div>
      <div class="offering-record-amount">₦${Number(o.amount).toLocaleString()}</div>
    </div>`).join('');
}

/* ── 14. ANALYTICS PAGE ───────────────────────────────────── */
function setupAnalyticsEvents() {
  $('analyticsRange').addEventListener('change', () => {
    STATE.analyticsRange = $('analyticsRange').value;
    renderAnalytics();
  });
}

async function renderAnalytics() {
  // Kick off loading indicators immediately so the user sees the
  // page respond the moment they tap a range or open Analytics.
  setChartLoading(true);
  const lb = $('leaderboard');
  if (lb) lb.innerHTML = skeletonLeaderboard(5);

  try {
    const data = await apiFetch({ action: 'getAnalytics', range: STATE.analyticsRange });
    const d = data.data;
    renderKPIs(d);
    renderTrendChart(d.trendLabels, d.trendData);
    renderOfferChart(d.offerLabels, d.offerData);
    renderGenderChart(d.maleCount, d.femaleCount);
    renderAvgSvcChart(d.avgFirst, d.avgSecond, d.avgCombined);
    renderGrowthChart(d.growthLabels, d.growthData);
    renderLeaderboard(d.topMembers);
  } catch (e) {
    console.warn('Analytics load failed:', e);
    renderLeaderboard([]);
  } finally {
    setChartLoading(false);
  }
}

function renderKPIs(d) {
  $('kpiTotal').textContent  = d.totalMembers ?? '—';
  $('kpiAvg').textContent    = d.avgAttendance ?? '—';
  $('kpiMale').textContent   = d.totalMembers ? Math.round((d.maleCount / d.totalMembers) * 100) + '%' : '—';
  $('kpiFemale').textContent = d.totalMembers ? Math.round((d.femaleCount / d.totalMembers) * 100) + '%' : '—';
}

function buildChart(id, config) {
  if (STATE.charts[id]) STATE.charts[id].destroy();
  const ctx = $(id).getContext('2d');
  STATE.charts[id] = new Chart(ctx, config);
}

// FIX: Resolve chart colors dynamically from CSS variables at call time,
// not once at module load. This makes them work correctly if the user's
// system switches light/dark mode mid-session.
function getChartColors() {
  const style = getComputedStyle(document.documentElement);
  return {
    text:   style.getPropertyValue('--text-secondary').trim() || '#9a9690',
    orange: '#e8621a',
    blue:   '#4a9eff',
    green:  '#3dba7e',
    pink:   '#e879a0',
    grid:   'rgba(255,255,255,0.06)',
  };
}

function chartScales(yLabel = '') {
  const C = getChartColors();
  return {
    x: {
      grid:  { color: C.grid },
      ticks: { color: C.text, font: { family: 'Montserrat', size: 10 } },
    },
    y: {
      grid:  { color: C.grid },
      ticks: { color: C.text, font: { family: 'Montserrat', size: 10 } },
      title: yLabel ? { display: true, text: yLabel, color: C.text } : undefined,
    },
  };
}

function chartLegend() {
  const C = getChartColors();
  return { labels: { color: C.text, font: { family: 'Montserrat', size: 10 }, boxWidth: 10 } };
}

function renderTrendChart(labels = [], data = []) {
  const C = getChartColors();
  buildChart('trendChart', {
    type: 'line',
    data: {
      labels,
      datasets: [{
        label: 'Total Attendance',
        data,
        borderColor: C.orange,
        backgroundColor: 'rgba(232,98,26,0.12)',
        borderWidth: 2,
        pointBackgroundColor: C.orange,
        pointRadius: 4,
        fill: true,
        tension: 0.4,
      }],
    },
    options: {
      responsive: true, maintainAspectRatio: false,
      plugins: { legend: chartLegend() },
      scales: chartScales('Members'),
    },
  });
}

function renderOfferChart(labels = [], data = []) {
  const C = getChartColors();
  buildChart('offerChart', {
    type: 'bar',
    data: {
      labels,
      datasets: [{
        label: 'Offering (₦)',
        data,
        backgroundColor: 'rgba(232,98,26,0.7)',
        borderColor: C.orange,
        borderWidth: 1,
        borderRadius: 4,
      }],
    },
    options: {
      responsive: true, maintainAspectRatio: false,
      plugins: { legend: chartLegend() },
      scales: chartScales('₦'),
    },
  });
}

function renderGenderChart(male = 0, female = 0) {
  const C = getChartColors();
  buildChart('genderChart', {
    type: 'doughnut',
    data: {
      labels: ['Male', 'Female'],
      datasets: [{ data: [male, female], backgroundColor: [C.blue, C.pink], borderWidth: 0 }],
    },
    options: {
      responsive: true, maintainAspectRatio: false,
      plugins: { legend: chartLegend() },
      cutout: '65%',
    },
  });
}

function renderAvgSvcChart(first = 0, second = 0, combined = 0) {
  const C = getChartColors();
  buildChart('avgSvcChart', {
    type: 'doughnut',
    data: {
      labels: ['1st Service', '2nd Service', 'Combined'],
      datasets: [{
        data: [first, second, combined],
        backgroundColor: [C.orange, C.blue, C.green],
        borderWidth: 0,
      }],
    },
    options: {
      responsive: true, maintainAspectRatio: false,
      plugins: { legend: chartLegend() },
      cutout: '65%',
    },
  });
}

function renderGrowthChart(labels = [], data = []) {
  const C = getChartColors();
  buildChart('growthChart', {
    type: 'line',
    data: {
      labels,
      datasets: [{
        label: 'Cumulative Members',
        data,
        borderColor: C.green,
        backgroundColor: 'rgba(61,186,126,0.10)',
        borderWidth: 2,
        pointBackgroundColor: C.green,
        pointRadius: 3,
        fill: true,
        tension: 0.4,
      }],
    },
    options: {
      responsive: true, maintainAspectRatio: false,
      plugins: { legend: chartLegend() },
      scales: chartScales('Members'),
    },
  });
}

function renderLeaderboard(top = []) {
  const lb = $('leaderboard');
  if (!top.length) {
    lb.innerHTML = `<div class="empty-state"><i class="li li-trophy"></i><p>No data yet</p></div>`;
    return;
  }
  const max = top[0]?.count || 1;
  lb.innerHTML = top.map((m, i) => `
    <div class="lb-item" style="animation-delay:${i * 0.04}s">
      <div class="lb-rank ${i < 3 ? 'top' : ''}">${i + 1}</div>
      <div class="lb-name">${escHtml(m.name)}</div>
      <div class="lb-bar-wrap"><div class="lb-bar" style="width:${Math.round((m.count / max) * 100)}%"></div></div>
      <div class="lb-count">${m.count}</div>
    </div>`).join('');
}

/* ── 15. REPORTS PAGE ─────────────────────────────────────── */
function setupReportsEvents() {
  $$('.period-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      $$('.period-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      STATE.reportPeriod = btn.dataset.period;
    });
  });
}

// FIX v2.5: uses the shared setButtonLoading helper instead of its own
// manual innerHTML swap, and surfaces app-level report failures cleanly.
async function generateReport() {
  const btn = $('generateReportBtn');
  setButtonLoading(btn, true, 'Generating…');

  try {
    const data = await apiFetch({ action: 'generateReport', period: STATE.reportPeriod });
    renderReport(data.data);
    $('reportOutput').classList.remove('hidden');
  } catch (e) {
    showToast('Failed to generate report: ' + (e.message || ''), 'error');
  } finally {
    setButtonLoading(btn, false);
  }
}

function renderReport(r) {
  const tbody = $('reportTableBody');
  let t1=0, t2=0, tC=0, tT=0, tO=0;

  tbody.innerHTML = (r.rows || []).map(row => {
    t1 += row.first||0; t2 += row.second||0; tC += row.combined||0;
    tT += row.total||0; tO += row.offering||0;
    return `<tr>
      <td>${escHtml(row.date)}</td>
      <td>${row.first||0}</td>
      <td>${row.second||0}</td>
      <td>${row.combined||0}</td>
      <td>${row.total||0}</td>
      <td>₦${(row.offering||0).toLocaleString()}</td>
    </tr>`;
  }).join('');

  $('rTot1').textContent = t1;
  $('rTot2').textContent = t2;
  $('rTotC').textContent = tC;
  $('rTotT').textContent = tT;
  $('rTotO').textContent = '₦' + tO.toLocaleString();

  const absentees = r.absentees || [];
  $('absenteeBadge').textContent = absentees.length;
  $('absenteeList').innerHTML = absentees.length
    ? absentees.map(n => `<span class="tag absent">${escHtml(n)}</span>`).join('')
    : '<p class="helper-text">None — great turnout!</p>';

  const newMembers = r.newMembers || [];
  $('newMemberBadge').textContent = newMembers.length;
  $('newMemberList').innerHTML = newMembers.length
    ? newMembers.map(n => `<span class="tag new-member">${escHtml(n)}</span>`).join('')
    : '<p class="helper-text">No new members this period</p>';
}

async function downloadReportPDF() {
  showToast('Preparing PDF…', 'info');
  window.print();
}

/* ── 16. SETTINGS PAGE ────────────────────────────────────── */
function setupSettingsEvents() {
  // FIX: Backend URL is fixed in code — the input is display-only and
  // the Edit button is disabled. Guards make this safe even if either
  // node is ever removed from index.html.
  const urlInput = $('backendUrlInput');
  if (urlInput) {
    urlInput.value    = CONFIG.WEB_APP_URL;
    urlInput.readOnly = true;
    urlInput.classList.remove('hidden');   // show it so admins can verify the endpoint
  }
  const editBtn = $('editUrlBtn');
  if (editBtn) {
    editBtn.disabled    = true;
    editBtn.textContent = 'Fixed';
    editBtn.title       = 'Backend URL is set in js/core.js and cannot be changed here';
  }

  $('manualSyncBtn').addEventListener('click', flushOfflineQueue);
}

function loadServiceNames() {
  const names = JSON.parse(localStorage.getItem('jt_service_names') || 'null');
  if (names) {
    $('svcName1').value = names[0] || 'First';
    $('svcName2').value = names[1] || 'Second';
    $('svcName3').value = names[2] || 'Combined';
    ['First', 'Second', 'Combined'].forEach((svc, i) => {
      if (names[i]) $$('.svc-btn[data-service="' + svc + '"]').forEach(b => { b.textContent = names[i]; });
    });
  }
}

function saveServiceNames() {
  const names = [
    $('svcName1').value.trim(),
    $('svcName2').value.trim(),
    $('svcName3').value.trim(),
  ];
  localStorage.setItem('jt_service_names', JSON.stringify(names));
  showToast('Service names saved', 'success');
  const services = ['First','Second','Combined'];
  $$('.svc-btn').forEach(btn => {
    const idx = services.indexOf(btn.dataset.service);
    if (idx !== -1 && names[idx]) btn.textContent = names[idx];
  });
}

// FIX v2.5: spinner on the Test button for the round-trip.
async function testConnection() {
  const status = $('connStatus');
  const btn = document.querySelector('button[onclick="testConnection()"]');
  setButtonLoading(btn, true, 'Testing…');
  status.textContent = 'Testing…';
  try {
    const data = await apiFetch({ action: 'ping' });
    status.textContent = '✓ Connected — ' + new Date().toLocaleTimeString();
    showToast('Backend connection successful', 'success');
  } catch (e) {
    status.textContent = e.type === 'app' ? '✗ Connected but error returned' : '✗ Could not reach backend';
    showToast('Connection failed — check deployment access in Apps Script', 'error');
  } finally {
    setButtonLoading(btn, false);
  }
}
