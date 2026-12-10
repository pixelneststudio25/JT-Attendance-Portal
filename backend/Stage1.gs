// Stage1.gs — batch 1: locking, retry protection, remove/restore.
// Requires: in Code.gs rename `function doPost(e)` to `function legacyDoPost_(e)`.
// Adds two tabs when first needed: AuditLog and RequestLog.

var AUDIT_HEAD = ['AuditID', 'When', 'Action', 'Record', 'Reason', 'RestoredAt'];
var REQUEST_HEAD = ['RequestID', 'Response', 'When'];

function doPost(e) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return fail('BUSY', 'Server is busy, please try again');
  try {
    var p = JSON.parse(e.postData.contents);
    var requests = null;
    if (p.requestId) {
      requests = getOrCreateSheet('RequestLog', REQUEST_HEAD);
      var seen = findRow_(requests, p.requestId);
      if (seen) {
        return ContentService.createTextOutput(String(seen.values[1]))
          .setMimeType(ContentService.MimeType.JSON);
      }
    }

    var out;
    if (p.action === 'undoAttendance' || p.action === 'removeAttendance') {
      out = removeAttendance_(p);
    } else if (p.action === 'restoreAttendance') {
      out = restoreAttendance_(p);
    } else if (BATCH2[p.action]) {
      out = BATCH2[p.action](p);
    } else {
      out = legacyDoPost_(e);
      if (p.action === 'addMember' || p.action === 'editMember') {
        var res = JSON.parse(out.getContent());
        if (res.success) fixPhoneCells_(p, res.data.id);
      }
      if (p.action === 'markAttendance' && JSON.parse(out.getContent()).success) {
        syncCalendar_(p.memberId, p.memberName, getTodayString());
      }
    }

    if (requests && JSON.parse(out.getContent()).success) {
      requests.appendRow([p.requestId, out.getContent(), new Date()]);
    }
    SpreadsheetApp.flush();
    return out;
  } catch (err) {
    return fail('SERVER_ERROR', err.message);
  } finally {
    lock.releaseLock();
  }
}

// Finds a row by the exact value in column A.
function findRow_(sheet, key) {
  var rows = sheet.getDataRange().getValues();
  for (var i = 1; i < rows.length; i++) {
    if (String(rows[i][0]) === String(key)) return { row: i + 1, values: rows[i] };
  }
  return null;
}

function findAttendance_(rows, memberId, date, service) {
  for (var i = rows.length - 1; i >= 1; i--) {
    if (String(rows[i][A.MEMBER_ID]) === String(memberId) &&
        formatDateSafe(rows[i][A.DATE]) === date &&
        String(rows[i][A.SERVICE]) === service) return i;
  }
  return -1;
}

function removeAttendance_(p) {
  if (!p.memberId || !p.service) return fail('MISSING_FIELDS', 'memberId and service are required');
  var date = p.date || getTodayString();
  var sheet = getSheet(SHEETS.ATTENDANCE);
  if (!sheet) return fail('SHEET_NOT_FOUND', 'AttendanceLog sheet missing');

  var rows = sheet.getDataRange().getValues();
  var i = findAttendance_(rows, p.memberId, date, p.service);
  if (i === -1) return fail('NOT_FOUND', 'No matching attendance record found');

  var r = rows[i];
  var record = {
    date: date, memberId: String(r[A.MEMBER_ID]), name: r[A.NAME],
    service: r[A.SERVICE], timestamp: r[A.TIMESTAMP]
  };
  var auditId = Utilities.getUuid();
  // Save the copy first, then delete, so a failure never loses the record.
  getOrCreateSheet('AuditLog', AUDIT_HEAD).appendRow(
    [auditId, new Date(), 'removeAttendance', JSON.stringify(record), p.reason || '', '']);
  sheet.deleteRow(i + 1);
  patchDailySummary(date, p.service, -1);
  syncCalendar_(record.memberId, record.name, date);
  return ok({ undone: true, auditId: auditId });
}

function restoreAttendance_(p) {
  var audit = getSheet('AuditLog');
  var hit = audit && p.auditId ? findRow_(audit, p.auditId) : null;
  if (!hit) return fail('NOT_FOUND', 'No such removed record');
  if (hit.values[5]) return fail('DUPLICATE', 'This record was already restored');

  var rec = JSON.parse(hit.values[3]);
  var sheet = getOrCreateSheet(SHEETS.ATTENDANCE, HEADERS.ATTENDANCE);
  if (findAttendance_(sheet.getDataRange().getValues(), rec.memberId, rec.date, rec.service) !== -1) {
    return fail('DUPLICATE', 'That attendance is already recorded');
  }
  sheet.appendRow([rec.date, rec.memberId, rec.name, rec.service,
                   rec.timestamp ? new Date(rec.timestamp) : '']);
  sheet.getRange(sheet.getLastRow(), A.DATE + 1).setNumberFormat('@').setValue(rec.date);
  patchDailySummary(rec.date, rec.service, 1);
  syncCalendar_(rec.memberId, rec.name, rec.date);
  audit.getRange(hit.row, 6).setValue(new Date());
  return ok({ restored: true });
}

// Writes every service attended that day into the calendar cell, e.g. "FS".
function syncCalendar_(memberId, name, date) {
  var log = getSheet(SHEETS.ATTENDANCE).getDataRange().getValues();
  var services = ['First', 'Second', 'Combined'].filter(function (s) {
    return findAttendance_(log, memberId, date, s) !== -1;
  });
  if (!services.length) return clearCalendarCell(memberId, date);

  patchCalendarCell(memberId, name, date, services[0]); // ensures row and column exist
  var cal = getSheet(SHEETS.CALENDAR);
  var rows = cal.getDataRange().getValues();
  var col = rows[0].map(function (h, i) { return i < 2 ? h : formatDateSafe(h); }).indexOf(date);
  var hit = findRow_(cal, memberId);
  cal.getRange(hit.row, col + 1).setValue(services.map(function (s) { return s.charAt(0); }).join(''));
}

// ---------- Batch 2: offerings, member restore, Combined days ----------
var BATCH2 = {
  listOfferings: function (p) { return listOfferings_(p); },
  editOffering: function (p) { return changeOffering_(p, false); },
  voidOffering: function (p) { return changeOffering_(p, true); },
  listDeletedMembers: function () { return listDeletedMembers_(); },
  restoreMember: function (p) { return restoreMember_(p); },
  getDayType: function (p) { return getDayType_(p); },
  setDayType: function (p) { return setDayType_(p); },
  listAttendance: function (p) { return listAttendance_(p); },
  memberProfile: function (p) { return memberProfile_(p); },
  exportData: function (p) { return exportData_(p); },
  absentees: function () { return absentees_(); },
  expectedToday: function () { return expectedToday_(); },
  listRemoved: function (p) { return listRemoved_(p); },
  addAttendanceOn: function (p) { return addAttendanceOn_(p); }
};

function audit_(action, record, reason) {
  getOrCreateSheet('AuditLog', AUDIT_HEAD).appendRow(
    [Utilities.getUuid(), new Date(), action, JSON.stringify(record), reason || '', '']);
}

// Column F holds a permanent ID; older rows receive one on first listing.
function listOfferings_(p) {
  var date = p.date || getTodayString();
  var sheet = getOrCreateSheet(SHEETS.OFFERINGS, HEADERS.OFFERINGS);
  if (sheet.getMaxColumns() < 6) sheet.insertColumnAfter(sheet.getMaxColumns());
  sheet.getRange(1, 6).setValue('OfferingID');
  var rows = sheet.getDataRange().getValues();
  var list = [];
  for (var i = 1; i < rows.length; i++) {
    if (formatDateSafe(rows[i][O.DATE]) !== date) continue;
    var id = rows[i][5];
    if (!id) { id = Utilities.getUuid(); sheet.getRange(i + 1, 6).setValue(id); }
    list.push({ id: id, date: date, service: rows[i][O.SERVICE], amount: Number(rows[i][O.AMOUNT]) || 0 });
  }
  return ok(list);
}

function changeOffering_(p, remove) {
  var sheet = getSheet(SHEETS.OFFERINGS);
  var rows = sheet ? sheet.getDataRange().getValues() : [];
  for (var i = 1; i < rows.length; i++) {
    if (!p.id || rows[i][5] !== p.id) continue;
    var r = rows[i], date = formatDateSafe(r[O.DATE]);
    var amount = remove ? 0 : Number(p.amount);
    if (!remove && !(amount > 0)) return fail('INVALID_AMOUNT', 'Amount must be a positive number');
    audit_(remove ? 'voidOffering' : 'editOffering',
      { row: r, newAmount: amount }, p.reason);
    patchDailySummaryOffering(date, r[O.SERVICE], amount - (Number(r[O.AMOUNT]) || 0));
    if (remove) sheet.deleteRow(i + 1);
    else sheet.getRange(i + 1, O.AMOUNT + 1).setValue(amount);
    return ok({ id: p.id, amount: amount });
  }
  return fail('NOT_FOUND', 'Offering not found');
}

function listDeletedMembers_() {
  var rows = getSheet(SHEETS.MEMBERS).getDataRange().getValues().slice(1);
  return ok(rows.filter(function (r) { return String(r[M.STATUS]).toLowerCase() === 'deleted'; })
    .map(function (r) { return { id: String(r[M.ID]), name: r[M.NAME] }; }));
}

function restoreMember_(p) {
  var sheet = getSheet(SHEETS.MEMBERS);
  var hit = p.id ? findRow_(sheet, p.id) : null;
  if (!hit) return fail('NOT_FOUND', 'Member not found');
  sheet.getRange(hit.row, M.STATUS + 1).setValue('active');
  invalidateMembersCache();
  return ok({ restored: true, id: p.id });
}

function daySheet_() {
  return getOrCreateSheet('ServiceDays', ['Date', 'Type', 'Occasion']);
}

function getDayType_(p) {
  var date = p.date || getTodayString();
  var rows = daySheet_().getDataRange().getValues();
  for (var i = 1; i < rows.length; i++) {
    if (formatDateSafe(rows[i][0]) === date) return ok({ date: date, type: rows[i][1], occasion: rows[i][2] });
  }
  return ok({ date: date, type: 'Normal', occasion: '' });
}

function setDayType_(p) {
  if (p.type !== 'Normal' && p.type !== 'Combined') return fail('INVALID_TYPE', 'Use Normal or Combined');
  var date = p.date || getTodayString();
  var sheet = daySheet_();
  var rows = sheet.getDataRange().getValues();
  var row = sheet.getLastRow() + 1;
  for (var i = 1; i < rows.length; i++) {
    if (formatDateSafe(rows[i][0]) === date) row = i + 1;
  }
  sheet.getRange(row, 1).setNumberFormat('@');
  sheet.getRange(row, 1, 1, 3).setValues([[date, p.type, p.occasion || '']]);
  return ok({ date: date, type: p.type });
}

function listAttendance_(p) {
  var date = p.date || getTodayString();
  var rows = getSheet(SHEETS.ATTENDANCE).getDataRange().getValues();
  var out = [];
  for (var i = 1; i < rows.length; i++) {
    if (formatDateSafe(rows[i][A.DATE]) !== date) continue;
    var ts = rows[i][A.TIMESTAMP];
    out.push({ memberId: String(rows[i][A.MEMBER_ID]), name: rows[i][A.NAME], service: rows[i][A.SERVICE],
      time: ts instanceof Date ? Utilities.formatDate(ts, TZ, 'HH:mm') : '' });
  }
  return ok(out);
}

function listRemoved_(p) {
  var audit = getSheet('AuditLog');
  var rows = audit ? audit.getDataRange().getValues().slice(1) : [];
  var out = [];
  rows.forEach(function (r) {
    if (r[2] !== 'removeAttendance' || r[5]) return;
    var rec = JSON.parse(r[3]);
    if (rec.date === p.date) out.push({ auditId: r[0], name: rec.name, service: rec.service });
  });
  return ok(out);
}

// Members who attended at least 3 of the last 6 Sundays (not counting today).
function expectedFrom_(rows, activeIds, today) {
  var d = new Date(today + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() - (d.getUTCDay() === 0 ? 7 : d.getUTCDay()));
  var sundays = {};
  for (var i = 0; i < 6; i++) { sundays[d.toISOString().slice(0, 10)] = true; d.setUTCDate(d.getUTCDate() - 7); }
  var seen = {};
  rows.forEach(function (r) {
    if (!sundays[r.date] || !activeIds[r.id]) return;
    (seen[r.id] = seen[r.id] || {})[r.date] = true;
  });
  return Object.keys(seen).map(function (id) { return { id: id, count: Object.keys(seen[id]).length }; })
    .filter(function (x) { return x.count >= 3; })
    .sort(function (a, b) { return b.count - a.count; }).slice(0, 80);
}

function expectedToday_() {
  var active = {};
  getMembersRaw().forEach(function (m) { active[m.id] = true; });
  var rows = getSheet(SHEETS.ATTENDANCE).getDataRange().getValues().slice(1).map(function (r) {
    return { id: String(r[A.MEMBER_ID]), date: formatDateSafe(r[A.DATE]) };
  });
  return ok(expectedFrom_(rows, active, getTodayString()));
}

// Members who missed the last 3+ recorded Sundays in a row (a recorded Sunday = any Sunday with attendance in the log).
function absenteesFrom_(rows, members, today) {
  var held = {}, seen = {};
  rows.forEach(function (r) {
    if (r.date >= today || new Date(r.date + 'T12:00:00Z').getUTCDay() !== 0) return;
    held[r.date] = true;
    (seen[r.id] = seen[r.id] || {})[r.date] = true;
  });
  var sundays = Object.keys(held).sort().reverse();
  var out = [];
  members.forEach(function (m) {
    var missed = 0, last = null;
    for (var i = 0; i < sundays.length; i++) {
      if (m.dateJoined && sundays[i] < m.dateJoined) break;
      if (seen[m.id] && seen[m.id][sundays[i]]) { last = sundays[i]; break; }
      missed++;
    }
    if (missed >= 3) {
      if (!last) Object.keys(seen[m.id] || {}).forEach(function (d) { if (!last || d > last) last = d; });
      out.push({ id: m.id, missed: missed, lastSeen: last });
    }
  });
  return out.sort(function (a, b) { return a.missed - b.missed; }).reverse().slice(0, 150);
}

function absentees_() {
  var rows = getSheet(SHEETS.ATTENDANCE).getDataRange().getValues().slice(1).map(function (r) {
    return { id: String(r[A.MEMBER_ID]), date: formatDateSafe(r[A.DATE]) };
  });
  return ok(absenteesFrom_(rows, getMembersRaw(), getTodayString()));
}

// Export: plain tables for CSV files and the full backup.
function exportData_(p) {
  var from = p.from || '', to = p.to || '9999-12-31';
  var inRange = function (d) { return d >= from && d <= to; };
  function hhmm(ts) { return ts instanceof Date ? Utilities.formatDate(ts, TZ, 'HH:mm') : ''; }
  function build(kind) {
    if (kind === 'attendance') {
      var s = getSheet(SHEETS.ATTENDANCE), rows = s ? s.getDataRange().getValues().slice(1) : [];
      return { headers: ['Date', 'Member ID', 'Name', 'Service', 'Time'], rows: rows.map(function (r) {
        return [formatDateSafe(r[A.DATE]), String(r[A.MEMBER_ID]), r[A.NAME], r[A.SERVICE], hhmm(r[A.TIMESTAMP])]; })
        .filter(function (r) { return inRange(r[0]); }) };
    }
    if (kind === 'offerings') {
      var o = getSheet(SHEETS.OFFERINGS), orows = o ? o.getDataRange().getValues().slice(1) : [];
      return { headers: ['Date', 'Service', 'Amount', 'Time', 'Recorded By'], rows: orows.map(function (r) {
        return [formatDateSafe(r[O.DATE]), r[O.SERVICE], Number(r[O.AMOUNT]) || 0, hhmm(r[O.TIMESTAMP]), r[O.RECORDED_BY] || '']; })
        .filter(function (r) { return inRange(r[0]); }) };
    }
    var m = getSheet(SHEETS.MEMBERS), mrows = m ? m.getDataRange().getValues().slice(1) : [];
    return { headers: ['Member ID', 'Name', 'Phone', 'Parent Phone', 'Gender', 'Email', 'Address', 'Date of Birth', 'Date Joined', 'Status'],
      rows: mrows.map(function (r) { return [String(r[M.ID]), r[M.NAME], String(r[M.PHONE] || ''), String(r[M.PARENT_PHONE] || ''), r[M.GENDER] || '',
        r[M.EMAIL] || '', r[M.ADDRESS] || '', formatDateSafe(r[M.DOB]), formatDateSafe(r[M.DATE_JOINED]), r[M.STATUS] || 'active']; }) };
  }
  if (p.kind === 'all') return ok({ exportedAt: new Date().toISOString(), attendance: build('attendance'), offerings: build('offerings'), members: build('members') });
  if (['attendance', 'offerings', 'members'].indexOf(p.kind) === -1) return fail('INVALID_KIND', 'Unknown export');
  return ok(build(p.kind));
}

// Adds attendance for any past date (backfill a missed Sunday).
function addAttendanceOn_(p) {
  var date = p.date;
  if (!p.memberId || !p.memberName || !p.service || !date) return fail('MISSING_FIELDS', 'memberId, memberName, service and date are required');
  if (date > getTodayString()) return fail('INVALID_DATE', 'Date cannot be in the future');
  var sheet = getOrCreateSheet(SHEETS.ATTENDANCE, HEADERS.ATTENDANCE);
  if (findAttendance_(sheet.getDataRange().getValues(), p.memberId, date, p.service) !== -1)
    return fail('DUPLICATE', p.memberName + ' is already marked for ' + p.service + ' on ' + date);
  sheet.appendRow([date, p.memberId, p.memberName, p.service, new Date()]);
  sheet.getRange(sheet.getLastRow(), A.DATE + 1).setNumberFormat('@').setValue(date);
  patchDailySummary(date, p.service, 1);
  syncCalendar_(p.memberId, p.memberName, date);
  audit_('addAttendanceOn', { date: date, memberId: p.memberId, service: p.service }, p.reason || 'Added from History');
  return ok({ added: true });
}

// ---------- Batch 3: phones, names, profile ----------

// Keeps leading zeros: phone cells are stored as text.
function fixPhoneCells_(p, id) {
  var sheet = getSheet(SHEETS.MEMBERS);
  var hit = findRow_(sheet, id);
  if (!hit) return;
  [['phone', M.PHONE], ['parentPhone', M.PARENT_PHONE]].forEach(function (f) {
    if (p[f[0]] === undefined || p[f[0]] === '') return;
    sheet.getRange(hit.row, f[1] + 1).setNumberFormat('@').setValue(String(p[f[0]]));
  });
  invalidateMembersCache();
}

// Names for every member, including deleted ones (so reports never say "Unknown").
function getAllNames_() {
  var map = {};
  getSheet(SHEETS.MEMBERS).getDataRange().getValues().slice(1).forEach(function (r) {
    map[String(r[M.ID])] = r[M.NAME];
  });
  return map;
}

// Consecutive Sundays attended; a Sunday that hasn't happened yet today doesn't break it.
function streakFor_(dateSet) {
  var today = getTodayString();
  var d = new Date(today + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() - d.getUTCDay());
  var key = function () { return d.toISOString().slice(0, 10); };
  if (key() === today && !dateSet[today]) d.setUTCDate(d.getUTCDate() - 7);
  var n = 0;
  while (dateSet[key()] && n < 520) { n++; d.setUTCDate(d.getUTCDate() - 7); }
  return n;
}

function memberProfile_(p) {
  var member = getMembersRaw().filter(function (m) { return String(m.id) === String(p.id); })[0];
  if (!member) return fail('NOT_FOUND', 'Member not found');
  var rows = getSheet(SHEETS.ATTENDANCE).getDataRange().getValues().slice(1);
  var history = [], dates = {};
  rows.forEach(function (r) {
    if (String(r[A.MEMBER_ID]) !== String(p.id)) return;
    var d = formatDateSafe(r[A.DATE]);
    dates[d] = true;
    history.push({ date: d, service: r[A.SERVICE] });
  });
  history.sort(function (a, b) { return b.date.localeCompare(a.date); });
  return ok({
    member: member, history: history.slice(0, 80), streak: streakFor_(dates),
    isNewToday: member.dateJoined === getTodayString(),
    totalAttended: Object.keys(dates).length, lastSeen: history.length ? history[0].date : null
  });
}

// One-time helpers. Run checkPhoneNumbers first (changes nothing), then fixPhoneNumbers on a TEST copy.
function checkPhoneNumbers() { Logger.log(phoneScan_(false) + ' phone cells need a leading 0'); }
function fixPhoneNumbers() { Logger.log(phoneScan_(true) + ' phone cells fixed'); }
function phoneScan_(apply) {
  var sheet = getSheet(SHEETS.MEMBERS), rows = sheet.getDataRange().getValues(), n = 0;
  for (var i = 1; i < rows.length; i++) {
    [M.PHONE, M.PARENT_PHONE].forEach(function (c) {
      var v = String(rows[i][c] || '').trim();
      if (/^[789]\d{9}$/.test(v)) {
        n++;
        if (apply) sheet.getRange(i + 1, c + 1).setNumberFormat('@').setValue('0' + v);
      }
    });
  }
  if (apply) invalidateMembersCache();
  return n;
}

// ---------- Self-test: run only on a copy with "test" in its name ----------
function runStage1Test() {
  var name = SpreadsheetApp.getActiveSpreadsheet().getName();
  if (!/\btest\b/i.test(name)) throw new Error('Stopped: this Sheet is not named as a test copy: ' + name);
  function send(body) {
    var res = JSON.parse(doPost({ postData: { contents: JSON.stringify(body) } }).getContent());
    Logger.log(body.action + ' -> ' + JSON.stringify(res).slice(0, 200));
    return res;
  }
  var who = { memberId: 'TEST' + Date.now(), memberName: 'Test Person' };
  function mark(s) { return send({ action: 'markAttendance', memberId: who.memberId, memberName: who.memberName, service: s }); }
  function check(label, passed) { Logger.log((passed ? 'PASS ' : 'FAIL ') + label); }

  check('mark First', mark('First').success);
  check('mark Second', mark('Second').success);
  check('duplicate blocked', !mark('First').success);
  var removed = send({ action: 'removeAttendance', memberId: who.memberId, service: 'First' });
  check('remove', removed.success);
  check('restore', removed.success && send({ action: 'restoreAttendance', auditId: removed.data.auditId }).success);

  var once = { action: 'recordOffering', service: 'First', amount: 100, requestId: who.memberId };
  send(once); send(once);
  var mine = send({ action: 'listOfferings' }).data;
  var last = mine[mine.length - 1];
  check('edit offering', send({ action: 'editOffering', id: last.id, amount: 150 }).success);
  check('void offering', send({ action: 'voidOffering', id: last.id }).success);
  check('set Combined', send({ action: 'setDayType', type: 'Combined', occasion: 'Test' }).success);
  send({ action: 'setDayType', type: 'Normal' });
  send({ action: 'removeAttendance', memberId: who.memberId, service: 'First' });
  send({ action: 'removeAttendance', memberId: who.memberId, service: 'Second' });
}
