import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { solver } from '../../src/index.js';

type Mutable<T> = { -readonly [K in keyof T]: T[K] extends readonly (infer U)[] ? Mutable<U>[] : T[K] extends object ? Mutable<T[K]> : T[K] };
export type MutableScenario = Mutable<solver.ScenarioFile>;

const FIXTURE = fileURLToPath(new URL('../../fixtures/demo-scenario.v1.json', import.meta.url));

/** Fresh deep copy of the SYNTHETIC demo fixture. */
export function demo(): MutableScenario {
  return JSON.parse(readFileSync(FIXTURE, 'utf8')) as MutableScenario;
}

export function parsed(f: unknown): solver.NormalizedScenario {
  const p = solver.parseScenario(f);
  if (!p.ok) throw new Error(`Scenario invalid: ${JSON.stringify(p.issues, null, 2)}`);
  return p.scenario;
}

/** Deterministic run: no wall-clock limit. */
export function run(f: unknown, limits: solver.SolverLimits = {}): solver.SolverResult {
  return solver.solve(parsed(f), { timeLimitMs: Number.POSITIVE_INFINITY, ...limits });
}

export function exA(f: MutableScenario) {
  return f.exhibitions.find((e) => e.id === 'EX-SYN-A')!;
}
export function role(f: MutableScenario, id: string) {
  return exA(f).roles.find((r) => r.id === id)!;
}

/** Mulberry32: tiny deterministic PRNG for generated cases. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function shuffled<T>(xs: readonly T[], r: () => number): T[] {
  const a = xs.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}
