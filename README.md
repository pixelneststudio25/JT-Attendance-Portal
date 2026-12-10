# JT Abuja Attendance Portal

Static web app (plain HTML, CSS, JS) deployed on Vercel. Data lives in Google Sheets through an Apps Script backend.

```
index.html          app markup
script.js           app logic
style.css           base styles
theme.css           themes (light/dark), fonts, logo bleed
theme.js            theme switching, greeting
shell.js           floating dock, More sheet, Mark button
sheets.js          custom dropdowns, sheet-style modals
polish.js          unlock animation, haptics, counters, pull to refresh
sw.js              service worker: offline app shell and caching
site.webmanifest    installed-app name and icons
jt.png, jt-app.jpeg legacy images (link previews)
favicon/            browser icons
assets/             logo vector, crests, app icons
backend/            Apps Script files and install steps (not deployed by Vercel)
docs/               plan, design mockup, logo source
```

Set the backend URL in `CONFIG.WEB_APP_URL` in `script.js`.
