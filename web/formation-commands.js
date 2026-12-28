import { z } from './vendor/assistant-zod.js';

// Only the origin of the layout varies. Count, side and replacement policy are
// supplied by the caller, never by a nested player or a free-form layout.
const label = max => z.string().trim().min(1).max(max);
const coordinate = z.number().min(0).max(100);
const sources = [
  {formation:label(100).describe('Exact preset name from the board or a defense grouping, e.g. 4-3, 3-4, 3-3-5. Never approximate a different front.')},
  {formationId:label(100).describe('An available saved formation ID, not a play ID.')},
  {alignment:z.strictObject({
    name:label(100),
    players:z.array(z.strictObject({label:label(10),x:coordinate,y:coordinate})).min(5).max(12),
  }).describe('Custom alignment. Supply one distinct marker per player on this side in board coordinates. No IDs, roster assignments or coverage.')},
];
const prefix = z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,39}$/).optional()
  .describe('Local group prefix. The preview lists $prefix.1, $prefix.2, ... in layout order for use in later operations in this group.');
export const formationMode = z.enum(['add','reset']).describe('Add requires an empty side. Only reset when explicitly requested. Aligning players never assigns coverage.');
export function formationVariants(kind, fields, {bindings = true} = {}) {
  return sources.map(source => z.strictObject({kind:z.literal(kind), ...fields, ...source,
    ...(!bindings && source.formation ? {formation:label(107)} : {}),
    ...(bindings ? {as:prefix} : {})}));
}
