/**
 * Benchmarks solver limits on deterministic SYNTHETIC instances of increasing size.
 * Run: npm run bench   (prints a markdown table; numbers vary by machine)
 */
import { solver } from '../src/index.js';
import { generate } from '../tests/solver/generator.js';

const row = (label: string, f: unknown, limits: solver.SolverLimits) => {
  const p = solver.parseScenario(f);
  if (!p.ok) return null;
  const times: number[] = [];
  let r!: solver.SolverResult;
  for (let i = 0; i < 5; i++) {
    r = solver.solve(p.scenario, limits);
    times.push(r.elapsedMs);
  }
  times.sort((a, b) => a - b);
  const heapMb = process.memoryUsage().heapUsed / 1e6;
  return `| ${label} | ${r.searchSpaceSize.toLocaleString('en-US')} | ${limits.maxNodes ?? '-'} | ${limits.timeLimitMs ?? '-'} | ${r.nodesVisited.toLocaleString('en-US')} | ${(r.leavesEvaluated + r.candidatesPrunedAsRejected).toLocaleString('en-US')} | ${r.status} | ${r.stoppedBy} | ${times[2]!.toFixed(1)} | ${times[4]!.toFixed(1)} | ${heapMb.toFixed(0)} |`;
};

console.log('| instance | search space | maxNodes | timeLimitMs | nodes | candidates covered | status | stoppedBy | median ms | max ms | heap MB |');
console.log('|---|---|---|---|---|---|---|---|---|---|---|');
const sizes: [string, Parameters<typeof generate>[1], number][] = [
  ['6 obj, 1 ex, ≤2 roles', { objects: 6, editable: 1, maxRoles: 2 }, 11],
  ['8 obj, 2 ex, ≤3 roles', { objects: 8, editable: 2, maxRoles: 3 }, 12],
  ['10 obj, 3 ex, ≤3 roles', { objects: 10, editable: 3, maxRoles: 3 }, 13],
  ['12 obj, 3 ex, ≤4 roles', { objects: 12, editable: 3, maxRoles: 4 }, 14],
];
for (const [label, opt, seed] of sizes) {
  const f = generate(seed, opt);
  for (const limits of [
    { maxNodes: 50_000, timeLimitMs: 500 },
    { maxNodes: 1_000_000, timeLimitMs: 2_000 },
    { maxNodes: 1e9, timeLimitMs: 20_000 },
  ]) {
    const line = row(label, f, { ...limits, topK: 25 });
    if (line) console.log(line);
  }
}
