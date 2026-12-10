# JT Abuja Attendance Portal

Static web app (plain HTML, CSS, JS) deployed on Vercel. Data lives in Google Sheets through an Apps Script backend. No build step.

## Files

```
index.html           app markup
js/core.js           config (backend URL, PINs), state, DOM helpers, boot loader
js/lock.js           lock screen, app start, first data load
js/desk.js           navigation, member cache, Home (search and marking), today log, polling
js/members.js        Members page, add/edit, profile, delete
js/pages.js          Offerings, Analytics, Reports, Settings
js/net.js            offline queue, API layer, toasts, utilities
js/features.js       remove with PIN, History, Combined Sunday, add from search,
                     Expected today, Follow-up, Export and backup
style.css            base styles
theme.css            light/dark themes, fonts, layout polish, Sunday live
icons.css            thin line icons (CSS masks)
theme.js             theme switching, greeting
shell.js             floating dock, More sheet, Mark button
sheets.js            custom dropdowns, sheet-style modals
polish.js            unlock animation, haptics, counter animation, pull to refresh
extras.js            Just marked strip, swipe to remove, streak badge, Sunday live
sw.js                service worker: offline app shell and caching
site.webmanifest     installed-app name and icons
assets/, favicon/    logos, crests, app icons
backend/             Apps Script files and install steps (not deployed by Vercel)
tests/run.js         checks the counting rules in backend/Stage1.gs
docs/                plan, design mockup, logo source
```

The scripts are plain files that share one global scope, loaded in the order shown in `index.html`. Keep that order when adding a file, and list new files in `sw.js` (`SHELL`) so they work offline.

## What the app does

- Mark attendance by search (accent-insensitive, any word order, last phone digits). "Expected today" lists regulars who are not yet marked.
- Normal Sunday (First and Second) and Combined Sunday modes. A person at both services counts once in the total.
- Remove, restore and edit records with a PIN (2-minute unlock). Undo right after a mark needs no PIN.
- History for any date, Offerings with a confirm step, Analytics, Reports (PDF).
- Follow-up: members who missed 3+ Sundays, and birthdays this week, each with a Call button.
- Export CSV (attendance, offerings, members) and a full JSON backup, from Settings.
- Works offline: marks are saved on the phone and sync when the connection returns. A banner shows what is waiting.
- Sunday live: a large full-screen count for the door (counter card corner, or More).
- Light, dark and auto themes. Theme button top right, also on the lock screen.

## Set up

1. Backend: follow `backend/README.md`. After any change to `backend/Stage1.gs`, paste it into Apps Script and deploy a new version of the same deployment.
2. Set the backend URL and PINs in `CONFIG` in `js/core.js`.
3. Push to the repo. Vercel serves the folder as is.
4. After a release, open the app twice so the phone replaces its saved copy. Change `VERSION` in `sw.js` on each release so phones drop old files.

## Tests

```
node tests/run.js
```

Checks the Expected today, absentee and streak rules against sample Sundays. It reads `backend/Stage1.gs` directly, so it needs no setup and no Sheet.
