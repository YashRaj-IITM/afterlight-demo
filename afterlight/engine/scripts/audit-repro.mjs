// Usage (from afterlight/engine): npm run build && node scripts/audit-repro.mjs
import { readFileSync } from 'node:fs';
const engine = new URL('../', import.meta.url); // afterlight/engine/, wherever the repository lives
const { solver } = await import(new URL('build/src/index.js', engine).href);
const fx = () => JSON.parse(readFileSync(new URL('fixtures/demo-scenario.v1.json', engine)));
const s = solver.parseScenario(fx()).scenario;
const ev = (label, d) => { try { const e = solver.evaluatePlan(s, d); console.log(label, '→', e.resolution, e.violations.filter(v=>!v.preExisting).map(v=>v.code).join(',')||'-'); } catch (e) { console.log(label, '→ THROWS', e.name, e.message); } };
const A = (days, hours, as) => [{ exhibitionId: 'EX-SYN-A', days, hoursPerDay: hours, assignments: as }];
const F = (o, lux=50) => ({ roleId: 'R-FEATURE', kind: 'single', objectId: o, lux });
const S = (o, lux=50) => ({ roleId: 'R-SUPPORT', kind: 'single', objectId: o, lux });
ev('P0-1 negative days -60      ', A(-60, 8, [F('OBJ-SYN-01'), S('OBJ-SYN-04')]));
ev('P0-1 days 1 (< minDays 30)  ', A(1, 8, [F('OBJ-SYN-01'), S('OBJ-SYN-04')]));
ev('P0-1 hours 0.001            ', A(60, 0.001, [F('OBJ-SYN-01'), S('OBJ-SYN-04')]));
ev('P0-1 hours 24 (not option)  ', A(30, 24, [F('OBJ-SYN-02'), S('OBJ-SYN-04')]));
ev('P0-1 duplicate role         ', A(60, 8, [F('OBJ-SYN-02'), F('OBJ-SYN-01'), S('OBJ-SYN-04')]));
ev('P0-1 unknown role           ', A(60, 8, [F('OBJ-SYN-02'), S('OBJ-SYN-04'), { roleId: 'R-X', kind: 'single', objectId: 'OBJ-SYN-01', lux: 50 }]));
ev('P0-1 rotation same object   ', A(60, 8, [{ roleId: 'R-FEATURE', kind: 'rotation', firstObjectId: 'OBJ-SYN-02', secondObjectId: 'OBJ-SYN-02', lux: 50 }, S('OBJ-SYN-04')]));
ev('P0-1 rotation not allowed   ', A(60, 8, [F('OBJ-SYN-02'), { roleId: 'R-SUPPORT', kind: 'rotation', firstObjectId: 'OBJ-SYN-04', secondObjectId: 'OBJ-SYN-06', lux: 50 }]));
ev('P0-1 decision on locked EX-B', [{ exhibitionId: 'EX-SYN-B', days: 1, hoursPerDay: 8, assignments: [] }, ...A(60, 8, [F('OBJ-SYN-01'), S('OBJ-SYN-04')])]);
ev('P0-1 unknown exhibition     ', [{ exhibitionId: 'EX-NOPE', days: 1, hoursPerDay: 8, assignments: [] }]);
ev('P0-1 NaN lux                ', A(60, 8, [F('OBJ-SYN-02', NaN), S('OBJ-SYN-04')]));
ev('P0-1 malformed (no array)   ', [{ exhibitionId: 'EX-SYN-A', days: 60, hoursPerDay: 8, assignments: 'x' }]);
for (const [p, v] of [['policies.0.allowanceLuxHours', 1e12], ['historicalExposure.0.days', 1e12], ['exhibitions.0.requestedDays', 1e12]]) {
  const f = fx(); const [a, i, k] = p.split('.'); f[a][+i][k] = v;
  if (a === 'exhibitions') f.changeRequest = null;
  try { const r = solver.parseScenario(f); console.log('P1-1', p, '=1e12 →', r.ok ? 'ok' : r.issues.map(x=>x.code).join(','), r.ok ? '' : ''); if (r.ok) { const x = solver.solve(r.scenario); console.log('      solve →', x.status); } }
  catch (e) { console.log('P1-1', p, '=1e12 → THROWS', e.name, e.message); }
}
const f3 = fx(); const ex = f3.exhibitions.find(e=>e.id==='EX-SYN-A'); ex.roles[0].allowRotation = true;
f3.reservations = f3.reservations.filter(r=>r.lineageId!=='LIN-SYN-A-FEAT');
f3.reservations.push({ id:'R1', lineageId:'L1', revision:1, objectId:'OBJ-SYN-02', exhibitionId:'EX-SYN-A', roleId:'R-FEATURE', status:'proposed', start:'2027-03-01', days:30, lux:50, hoursPerDay:8 });
f3.reservations.push({ id:'R2', lineageId:'L2', revision:1, objectId:'OBJ-SYN-03', exhibitionId:'EX-SYN-A', roleId:'R-FEATURE', status:'proposed', start:'2027-03-31', days:30, lux:50, hoursPerDay:8 });
const s3 = solver.parseScenario(f3); if (!s3.ok) console.log(s3.issues);
const e3 = solver.evaluatePlan(s3.scenario, A(60, 8, [{ roleId:'R-FEATURE', kind:'rotation', firstObjectId:'OBJ-SYN-03', secondObjectId:'OBJ-SYN-02', lux:50 }, S('OBJ-SYN-04')]));
console.log('P1-3 original 02>03, plan 03>02 → changes =', e3.rank?.changes, '| changedAssignments =', JSON.stringify(e3.changedAssignments));
