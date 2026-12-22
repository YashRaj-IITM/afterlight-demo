/**
 * View model: derives everything the screens show from the engine's own output.
 * The pure helpers live in forge-app/src/presentation.ts (shared with the Rovo action).
 */
import type { AnalysisOk, solver } from './backend';
import { focusObjectOf } from '../../forge-app/src/presentation';
export {
  totals, rowFor, objectsOf, STRATEGY_LABEL, strategyOf, roleLabeler, strategyHeadline, planTerms, roleSwap, curatedStrategies, tightestWork, optionFacts,
  type ObjTotals, type Strategy,
} from '../../forge-app/src/presentation';

export type Eval = solver.PlanEvaluation;

export function focusObject(an: AnalysisOk): string | null {
  return focusObjectOf(an.result.asRequested);
}

export function independentlyConfirmed(an: AnalysisOk, planId: string): boolean {
  return !an.result.independentCheck.disagreements.some((d) => d.planId === planId);
}
