'use strict';
/* Members page, add/edit, profile, delete */

/* ── 12. MEMBERS PAGE ─────────────────────────────────────── */
function setupMembersEvents() {
  $('addMemberBtn').addEventListener('click', openAddMemberModal);

  $('memberSearch').addEventListener('input', debounce(() => {
    STATE.memberSearchQuery = $('memberSearch').value.trim().toLowerCase();
    renderMemberGrid();
  }, CONFIG.DEBOUNCE_MS));

  $('memberSort').addEventListener('change', () => {
    STATE.memberSort = $('memberSort').value;
    renderMemberGrid();
  });

  $('memberGenderFilter').addEventListener('change', () => {
    STATE.memberGenderFilter = $('memberGenderFilter').value;
    renderMemberGrid();
  });
}

function renderMemberGrid() {
  const grid = $('memberGrid');
  let list   = [...STATE.members];

  if (STATE.memberSearchQuery) {
    const q = STATE.memberSearchQuery;
    list = list.filter(m =>
      m.name?.toLowerCase().includes(q) ||
      String(m.phone || '').includes(q) ||
      m.email?.toLowerCase().includes(q)
    );
  }

  if (STATE.memberGenderFilter !== 'all') {
    list = list.filter(m => m.gender?.toLowerCase() === STATE.memberGenderFilter);
  }

  if (STATE.memberSort === 'az')              list.sort((a,b) => (a.name||'').localeCompare(b.name||''));
  else if (STATE.memberSort === 'za')         list.sort((a,b) => (b.name||'').localeCompare(a.name||''));
  else if (STATE.memberSort === 'recent')     list.sort((a,b) => new Date(b.dateJoined||0) - new Date(a.dateJoined||0));
  else if (STATE.memberSort === 'attendance') list.sort((a,b) => (b.totalAttendance||0) - (a.totalAttendance||0));

  if (!list.length) {
    grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1"><i class="li li-users-slash"></i><p>${STATE.members.length ? 'No members match your filters' : 'No members yet'}</p></div>`;
  } else {
    grid.innerHTML = list.map(buildMemberCard).join('');
    grid.querySelectorAll('.member-card').forEach(card => {
      card.addEventListener('click', () => openProfileModal(card.dataset.id));
    });
  }
  updateMemberStats();
}

function buildMemberCard(m) {
  const initials = getInitials(m.name);
  const gClass   = m.gender?.toLowerCase() === 'male' ? 'male' : '';
  const joined   = m.dateJoined ? formatDisplayDate(m.dateJoined) : '';

  return `
    <div class="member-card" data-id="${escHtml(String(m.id))}">
      <div class="member-avatar ${gClass}">${initials}</div>
      <div class="member-card-name">${escHtml(m.name)}</div>
      <div class="member-card-sub">${joined}</div>
    </div>`;
}

function buildAttDots(history) {
  const slots = 12;
  const arr   = history.slice(-slots);
  while (arr.length < slots) arr.unshift(null);
  return arr.map(v => `<div class="att-dot ${v === true ? 'present' : ''}"></div>`).join('');
}

function updateMemberStats() {
  const total  = STATE.members.length;
  const male   = STATE.members.filter(m => m.gender?.toLowerCase() === 'male').length;
  const female = STATE.members.filter(m => m.gender?.toLowerCase() === 'female').length;
  $('totalMembersCount').textContent = total;
  $('maleCount').textContent  = male;
  $('femaleCount').textContent = female;
}

/* ── MEMBER MODAL ─────────────────────────────────────────── */
function openAddMemberModal() {
  $('memberModalTitle').textContent = 'Add New Member';
  $('editMemberId').value = '';
  ['mName','mPhone','mParentPhone','mEmail','mAddress'].forEach(id => $(id).value = '');
  $('mGender').value = '';
  setDobValue('');                        // FIX: use DOB helper
  $('mDateJoined').value = formatDate(new Date());
  $('memberModal').classList.remove('hidden');
}

function openEditMemberModal(m) {
  $('memberModalTitle').textContent = 'Edit Member';
  $('editMemberId').value  = m.id;
  $('mName').value         = m.name || '';
  $('mGender').value       = m.gender || '';
  $('mPhone').value        = m.phone || '';
  $('mParentPhone').value  = m.parentPhone || '';
  $('mEmail').value        = m.email || '';
  $('mAddress').value      = m.address || '';
  setDobValue(m.dob || '');              // FIX: use DOB helper
  $('mDateJoined').value   = m.dateJoined || '';
  $('memberModal').classList.remove('hidden');
  $('profileModal').classList.add('hidden');
}

function closeMemberModal() {
  $('memberModal').classList.add('hidden');
}

// FIX v2.5: uses setButtonLoading + distinguishes app-level rejection
// (e.g. NOT_FOUND on edit) from a network failure in the toast wording.
async function saveMember() {
  const id   = $('editMemberId').value;
  const name = $('mName').value.trim();
  if (!name) { showToast('Full name is required', 'error'); return; }

  const memberData = {
    action:      id ? 'editMember' : 'addMember',
    id,
    name,
    gender:      $('mGender').value,
    phone:       $('mPhone').value.trim(),
    parentPhone: $('mParentPhone').value.trim(),
    email:       $('mEmail').value.trim(),
    address:     $('mAddress').value.trim(),
    dob:         getDobValue(),          // FIX: reads from three selects
    dateJoined:  $('mDateJoined').value,
  };

  if (!id) {
    const digits = v => String(v || '').replace(/\D/g, '');
    const twin = STATE.members.find(m => m.name.trim().toLowerCase() === name.toLowerCase() ||
      (digits(memberData.phone).length > 6 && digits(m.phone) === digits(memberData.phone)));
    if (twin && !(await confirmWithPin(`${twin.name} already exists${twin.phone ? ' (' + twin.phone + ')' : ''}. Add this as a new member anyway?`, { noPin: true }))) return;
  }
  const btn = $('saveMemberBtn');
  setButtonLoading(btn, true, 'Saving…');
  try {
    await apiSubmit(memberData);
    showToast(id ? 'Member updated' : 'Member added', 'success');
    closeMemberModal();
    await loadMembersCache(true);
  } catch (e) {
    if (e.type === 'app') {
      showToast(e.message || 'Failed to save', 'error');
    } else {
      showToast('Network error — please retry', 'error');
    }
  } finally {
    setButtonLoading(btn, false);
  }
}

/* ── PROFILE MODAL ────────────────────────────────────────── */
async function openProfileModal(memberId) {
  const m = STATE.members.find(m => m.id == memberId);
  if (!m) return;

  const gClass   = m.gender?.toLowerCase() === 'male' ? 'male' : '';
  const initials = getInitials(m.name);

  $('profileBody').innerHTML = `
    <div class="profile-header">
      <div class="profile-avatar ${gClass}">${initials}</div>
      <div>
        <div class="profile-name">${escHtml(m.name)}</div>
        <div class="profile-since">Member since ${m.dateJoined ? formatDisplayDate(m.dateJoined) : '—'}</div>
      </div>
    </div>
    <div class="profile-stats">
      <div class="profile-stat"><div class="profile-stat-val" id="ps-sundays">—</div><div class="profile-stat-label">Sundays</div></div>
      <div class="profile-stat"><div class="profile-stat-val" id="ps-streak">—</div><div class="profile-stat-label">Streak</div></div>
      <div class="profile-stat"><div class="profile-stat-val" id="ps-lastseen">—</div><div class="profile-stat-label">Last Seen</div></div>
    </div>
    <div class="attendance-dots" id="ps-dots" style="justify-content:flex-start;margin:4px 0 12px;">
      ${buildAttDots([])}
    </div>
    <div class="profile-fields">
      ${profileField('li-venus-mars', 'Gender', m.gender)}
      ${profileField('li-phone', 'Phone', m.phone)}
      ${profileField('li-phone-volume', "Parent's Phone", m.parentPhone)}
      ${profileField('li-envelope', 'Email', m.email)}
      ${profileField('li-location-dot', 'Address', m.address)}
      ${profileField('li-cake-candles', 'Date of Birth', m.dob ? formatDisplayDate(m.dob) : null)}
    </div>`;

  $('profileEditBtn').onclick   = () => openEditMemberModal(m);
  $('profileDeleteBtn').onclick = () => confirmDeleteMember(m);
  $('profileModal').classList.remove('hidden');

  try {
    const data = { data: await hPost({ action: 'memberProfile', id: memberId }) };
    if (data.data) {
      const p = data.data;
      if ($('ps-sundays'))  $('ps-sundays').textContent  = p.totalAttended ?? 0;
      if ($('ps-streak'))   $('ps-streak').textContent   = p.streak ?? 0;
      if (window.JTExtras) JTExtras.streak();
      if ($('ps-lastseen')) $('ps-lastseen').textContent = p.lastSeen ? formatDisplayDate(p.lastSeen) : 'Never';
      const psDots = $('ps-dots');
      if (psDots && Array.isArray(p.history)) {
        const seen = new Set(p.history.map(h => h.date));
        const slots = [];
        const sun = new Date(formatDate(new Date()) + 'T12:00:00Z');
        sun.setUTCDate(sun.getUTCDate() - sun.getUTCDay());
        for (let i = 0; i < 12; i++) { slots.unshift(seen.has(sun.toISOString().slice(0, 10))); sun.setUTCDate(sun.getUTCDate() - 7); }
        psDots.innerHTML = buildAttDots(slots);
      }
    }
  } catch (e) { /* non-critical — stats stay as dashes */ }
}

function profileField(icon, label, val) {
  if (!val) return '';
  return `
    <div class="profile-field">
      <i class="li ${icon} profile-field-icon"></i>
      <div>
        <div class="profile-field-label">${label}</div>
        <div class="profile-field-val">${escHtml(String(val))}</div>
      </div>
    </div>`;
}

function closeProfileModal() {
  $('profileModal').classList.add('hidden');
}

/* ── DELETE MEMBER ────────────────────────────────────────── */
let _pendingDeleteId = null;

function confirmDeleteMember(m) {
  _pendingDeleteId = m.id;
  $('deleteConfirmName').textContent = m.name;
  $('deleteConfirmModal').classList.remove('hidden');
  $('confirmDeleteBtn').onclick = executeSoftDelete;
}

function closeDeleteModal() {
  $('deleteConfirmModal').classList.add('hidden');
  _pendingDeleteId = null;
}

// FIX v2.5: spinner on the confirm button + app/network error distinction.
async function executeSoftDelete() {
  if (!_pendingDeleteId) return;
  const btn = $('confirmDeleteBtn');
  setButtonLoading(btn, true, 'Deleting…');
  try {
    await apiSubmit({ action: 'softDeleteMember', id: _pendingDeleteId });
    STATE.members = STATE.members.filter(m => m.id != _pendingDeleteId);
    closeDeleteModal();
    closeProfileModal();
    renderMemberGrid();
    showToast('Member removed from directory', 'success');
  } catch (e) {
    showToast(e.type === 'app' ? (e.message || 'Delete failed') : 'Network error', 'error');
  } finally {
    setButtonLoading(btn, false);
  }
}
