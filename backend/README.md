# Backend (Google Apps Script)

Not deployed from this repo. Copy by hand into the Apps Script project:

1. `Code.gs` is your existing file, kept in Apps Script. Make one change: rename `function doPost(e)` to `function legacyDoPost_(e)`.
2. In `Code.gs` press Ctrl+H and replace `members.forEach(function(m){ nameMap[m.id] = m.name; });` with `nameMap = getAllNames_();` (Replace all, 3 places).
3. Add `Stage1.gs` as a new file in the same project.
4. Deploy: Deploy, Manage deployments, pencil icon, Version: New version, Deploy. The URL stays the same.

Test on a copy of the Sheet named with the word TEST first: select `runStage1Test` and Run.
