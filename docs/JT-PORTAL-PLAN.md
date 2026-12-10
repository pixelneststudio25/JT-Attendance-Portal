# JT Attendance Portal: Upgrade Plan

## Status (December 2026)
Built: Stage 1 (data safety and flow), Stage 2 (look and feel, thin line icons), Stage 3 (offline mode, Expected today, Follow-up, export and backup, Just marked strip, swipe to remove, streak badges, Sunday live), plus cleanup (script split into `js/`, old Change PIN code removed, README, counting-rule tests).
Still to check on real data: marking offline then syncing, a Combined Sunday, the backend actions on the live Sheet.

## 1. Ground rules
- Goal: flexible, premium and as frictionless as possible.
- Stack: current HTML/CSS/JS on Vercel, Google Apps Script and Google Sheets.
- All existing Sheet data is preserved.
- Advanced security and authentication are deferred to a later version. Current PINs stay.
- Release in three stages. Each must pass its checks before the next starts.

## 2. Product rules
**Services**
- Normal Sunday: First (7:30) and Second (9:30).
- Special Sunday (Thanksgiving, Heritage Sunday, special events): one Combined service for everyone.
- The day type is set once, with an optional occasion name, and shared by all devices. Normal is the default.
- No midweek services or separate events.

**Counting**
- A person may attend First and Second on the same day and counts in each.
- The day view shows each service count, unique people and an "Attended both" filter.
- Combined days show one count and are labelled with the occasion.
- Averages for First, Second and Combined are kept separate.

**People**
- First-timer: newly added to the database.
- Absentee: missed 3 or more recorded Sundays in a row. Any service counts as present. Sundays before joining are ignored.

**Access**
- The app stays unlocked on a device until the end of the day (Lagos time).
- Editing or removing records asks for a PIN, which unlocks editing for 2 minutes.
- The immediate Undo on a fresh mark needs no PIN.

## 3. Before any change
- [ ] Copy the whole Google Sheet as an untouched backup.
- [ ] Make a second copy, with its own script deployment, for testing.
- [ ] Record row counts for every tab.
- [ ] Do not run the `repair...` functions: two of them delete and rebuild tabs.
- [ ] Add new columns only at the end of tabs. Never reorder existing ones.

## Stage 1: Reliable data and full record control (current design)
**Backend**
- [ ] LockService on every write.
- [ ] A unique request ID on every write, so retries never duplicate attendance, offerings or members.
- [ ] AuditLog tab for edits and removals (old value, new value, time, reason). Removed records can be restored.
- [ ] ServiceDays tab for the day type and occasion.
- [ ] Calculate totals from AttendanceLog and Offerings, so hand edits show up. Review member cache so Sheet edits appear promptly.
- [ ] Calendar cells show every service attended that day; removing one keeps the others.
- [ ] Fix the 24-record cap on total attendance.
- [ ] Keep leading zeros in phone numbers; report any already lost for checking.
- [ ] Deleted members keep their names in history and can be restored.
- [ ] Fix streaks so an unfinished Sunday doesn't reset them.
- [ ] Add the backend source to the repo.

**App**
- [ ] Remove any attendance record at any time.
- [ ] History: pick any past date; view, add, edit or remove records.
- [ ] Edit and void offerings, with a confirm step before saving.
- [ ] "Add as new member" from an empty search; warn about duplicate name or phone.
- [ ] Combined Sunday switch and "Attended both" view.
- [ ] Real attendance timeline on profiles.
- [ ] Use Lagos dates everywhere.
- [ ] Apply custom service labels everywhere.
- [ ] Escape the remaining unescaped values.
- [ ] End-of-day unlock and 2-minute edit unlock.

**Done when:** old row counts and records match the backup; a repeated request creates one record; two devices marking the same person create one record; a removed record can be restored. Then update the existing script deployment so its URL stays the same.

## Stage 2: New design
- [ ] Recreate the JT logo as a vector for approval.
- [ ] Approve lock screen and Home mockups before building.
- [ ] Light and dark themes (Covenant theme later).
- [ ] Fraunces headings, Plus Jakarta Sans text, tabular numbers, Lucide icons.
- [ ] Floating dock: Home, Members, Mark, History, More (Offerings, Analytics, Reports, Settings).
- [ ] Mark opens search with the service preselected.
- [ ] Bottom sheets, custom dropdowns, date picker, toggles and segmented controls.
- [ ] JT logo bleed at low opacity; circular JT avatar.
- [ ] Covenant Nation logo on the lock screen and in Settings, with no extra text.
- [ ] Initials for members.
- [ ] Tablet and desktop layouts.
- [ ] Focus styles, labels, keyboard support, readable contrast.

**Done when:** every Stage 1 action works in both themes on phone and tablet, and text stays readable over the logo.

## Stage 3: Offline and extras
**Offline**
- [ ] Service worker; app, fonts, icons and charts available offline after first load.
- [ ] Local member list; queued marks, new members and offerings.
- [ ] "Waiting" / "Synced" status and a warning while anything is unsynced.
- [ ] Editing and removal of older records require internet.
- [ ] Fix manifest and icons.

**Extras**
- [ ] Absentee list with tap-to-call.
- [ ] Birthdays this week.
- [ ] Recently marked strip, swipe actions, pull to refresh.
- [ ] Count-up animations, light haptics, milestone and streak badges.
- [ ] "Sunday live" large display.
- [ ] CSV and Excel export, plus backup and restore.

**Performance and upkeep**
- [ ] Less frequent polling, cached analytics, faster member list.
- [ ] Split script.js into modules; remove inline handlers and dead code.
- [ ] Fix link preview tags and version labels; compress the preview image.
- [ ] README, .gitignore and tests for counting and sync rules.

**Done when:** the app opens and marks in airplane mode after first load, then syncs once with no duplicates.

## Later
Stronger security, member photos, Covenant theme, WhatsApp follow-up, member groups and roles, first-timer follow-up status.

## Design decisions (approved)
- Fonts: Newsreader headings, Hanken Grotesk text. Calm and premium, like the Apex reference.
- Colours: charcoal #1C1B19 and ivory #F2EEE6 (no pure black or white). Accent: Covenant crest orange #E56621 on the Mark button, active tab, PIN dots, lead counter and member initials only.
- Themes: light and dark for launch, following the phone setting with a manual override.
- Logo: traced vector `jt-logo.svg` (currentColor), used as a faint background bleed (about 6-7%). Covenant Nation logo on the lock screen foot and Settings, no extra text.
- Added to Stage 2/3: "Expected today" strip (regulars not yet marked), fast search (name, phone digits, recent), mark haptics and check animation, quick-add first-timer sheet, Sunday live mode with keep-awake, calm motion (count-up, draggable sheets).
