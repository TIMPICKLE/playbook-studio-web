import { clone, validatePlay } from './model.js';
import { applyUnitFormation } from './formation-operations.js';
export { applyUnitFormation, defensiveCount, formationPersonnel, defaultOpponentLayout } from './formation-operations.js';

export function withDefenseFormation(play, spec, options = {}) {
  const next = clone(play);
  applyUnitFormation(next, spec, {...options, side:'defense'});
  return validatePlay(next);
}

export function withDefense43(play, options = {}) {
  return withDefenseFormation(play, {formation:'4–3'}, {...options, count:11});
}
