export { renderHtmlReport } from "./html";
export {
  caseFailures,
  deepEqual,
  emptyCounts,
  resolvedPassRule,
  scoreCase,
  summarizeReport,
} from "./score";
export {
  BUCKETS,
  type Bucket,
  type CaseReport,
  type ExpectedItemValues,
  type PassRule,
  type ReplayReport,
  type ScoredValue,
  type Scorer,
} from "./types";

/** Identity helper so a product's scorer.ts is type-checked against `Scorer`. @provisional */
export function defineScorer<E>(scorer: import("./types").Scorer<E>): import("./types").Scorer<E> {
  return scorer;
}
