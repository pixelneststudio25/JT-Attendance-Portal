// Run with: node tests/run.js   (checks the counting rules in backend/Stage1.gs)
const fs = require('fs'), vm = require('vm'), path = require('path');
const src = fs.readFileSync(path.join(__dirname, '..', 'backend', 'Stage1.gs'), 'utf8');
const grab = n => { const m = src.match(new RegExp('function ' + n + '[\\s\\S]*?\\n}\\n')); if (!m) throw new Error('missing ' + n); return m[0]; };
const ctx = { getTodayString: () => '2026-12-10' }; vm.createContext(ctx);
['expectedFrom_', 'absenteesFrom_', 'streakFor_'].forEach(n => vm.runInContext(grab(n), ctx));
let fail = 0; const eq = (name, a, b) => { const ok = JSON.stringify(a) === JSON.stringify(b); console.log((ok ? 'PASS ' : 'FAIL ') + name); if (!ok) { fail++; console.log('  got', JSON.stringify(a), 'want', JSON.stringify(b)); } };
const R = (id, ...ds) => ds.map(date => ({ id, date }));
eq('expected: 3 of last 6 Sundays', ctx.expectedFrom_([...R('a','2026-12-06','2026-11-29','2026-11-22'), ...R('b','2026-12-06')], {a:1,b:1}, '2026-12-10'), [{id:'a',count:3}]);
eq('expected: ignores non-Sundays', ctx.expectedFrom_(R('a','2026-12-09','2026-12-02','2026-11-25'), {a:1}, '2026-12-10'), []);
eq('expected: ignores deleted members', ctx.expectedFrom_(R('a','2026-12-06','2026-11-29','2026-11-22'), {}, '2026-12-10'), []);
const all = [...R('x','2026-12-06','2026-11-29','2026-11-22','2026-11-15','2026-11-08'), ...R('a','2026-11-15','2026-11-08')];
const mem = [{id:'x',dateJoined:'2026-01-01'},{id:'a',dateJoined:'2026-01-01'},{id:'n',dateJoined:'2026-12-01'}];
eq('absentee: 3 Sundays missed in a row', ctx.absenteesFrom_(all, mem, '2026-12-10'), [{id:'a',missed:3,lastSeen:'2026-11-15'}]);
eq('absentee: Sundays before joining ignored', ctx.absenteesFrom_(all, [{id:'n',dateJoined:'2026-12-01'}], '2026-12-10'), []);
eq('streak: consecutive Sundays', ctx.streakFor_({'2026-12-06':1,'2026-11-29':1,'2026-11-22':1}), 3);
eq('streak: a gap ends it', ctx.streakFor_({'2026-12-06':1,'2026-11-22':1}), 1);
process.exit(fail ? 1 : 0);
