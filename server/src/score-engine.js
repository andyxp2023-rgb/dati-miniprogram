// Re-export the verified core scoring & report engine so server/ is cleanly decoupled
export {
  normalizeAnswer,
  gradeQuestion,
  evaluateRating,
  generateReport
} from '../../scripts/score_engine.mjs';
