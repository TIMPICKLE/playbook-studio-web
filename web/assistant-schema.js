import { z } from './vendor/assistant-zod.js';
import { EditorPlayOperationSchema } from './editor-play-commands.js';
import { EditorActionSchema } from './editor-actions.js';
import { FILM_COMMAND_SCHEMAS } from './coach-film-commands.js';
import { formationVariants, formationMode } from './formation-commands.js';

const id = z.string().min(1).max(100);
const routeId = id.optional();
const waypoint = z.strictObject({ x: z.number().min(0).max(100), y: z.number().min(0).max(100) });
const conceptBreaks = {
  slant: 'inside', out: 'outside', in: 'inside', dig: 'inside', curl: 'straight', comeback: 'outside',
  hitch: 'straight', post: 'inside', corner: 'outside', go: 'straight', fade: 'outside', seam: 'straight',
  flat: 'outside', wheel: 'outside', drag: 'inside', screen: null,
};
export const ROUTE_CONCEPTS = Object.keys(conceptBreaks);
export const routeBreak = operation => operation.breakTo ?? conceptBreaks[operation.concept] ?? 'inside';
const conflictingBreak = operation => operation.breakTo != null && operation.concept !== 'screen' &&
  Object.hasOwn(conceptBreaks, operation.concept) && conceptBreaks[operation.concept] !== operation.breakTo;
const direction = z.enum(['left', 'right']);
const semanticRoute = z.strictObject({ kind: z.literal('route'), playerId: id, routeId,
  concept: z.enum(ROUTE_CONCEPTS), depthYards: z.number().positive().max(40)
    .describe('Yards upfield from the line of scrimmage. Use the finish depth for slant and the break depth for dig, out, post and corner.'),
  breakTo: z.enum(['inside','outside']).optional().describe('Optional. Slant, in, dig, post and drag break inside. Out, corner, fade, flat, wheel and comeback break outside. Omit for go, seam, curl and hitch. Screen accepts either direction.'),
}).refine(operation => !conflictingBreak(operation), {path:['breakTo'], message:'Route break direction conflicts with its concept.'});
const pointRoute = z.strictObject({ kind: z.literal('route'), playerId: id, routeId, points: z.array(waypoint).min(1).max(199) });
const targetBlock = z.strictObject({ kind: z.literal('block'), playerId: id, routeId, targetIds: z.array(id).min(1).max(6) });
const groupBlock = z.strictObject({ kind: z.literal('block'), playerIds: z.array(id).min(1).max(11), scheme: z.enum(['zone','gap','pass_pro']), direction });
const lateralYards = z.number().min(-53.333333).max(53.333333).describe('Lateral yards. Positive moves right and negative moves left in the offense perspective.');
const forwardYards = z.number().min(-30).max(30).describe('Forward yards in the offense direction. Positive moves upfield (decreasing canvas y), negative moves backward (increasing canvas y).');
const offset = z.union([
  z.strictObject({ kind: z.literal('move_player'), playerId: id, dxYards: lateralYards, dyYards: forwardYards.optional() }),
  z.strictObject({ kind: z.literal('move_player'), playerId: id, dxYards: lateralYards.optional(), dyYards: forwardYards }),
]);
const alignment = z.strictObject({ kind: z.literal('move_player'), playerId: id, alignment: z.enum(['wide','slot','tight','off']) });

export const SEMANTIC_OPERATIONS = [
  semanticRoute, pointRoute, targetBlock, groupBlock,
  ...formationVariants('defense_formation', {mode:formationMode}),
  z.strictObject({kind:z.literal('route_exchange'), playerId:id, otherPlayerId:id, routeId, otherRouteId:routeId,
    geometry:z.enum(['relative','landmarks']).optional().describe('Default: preserve route concepts and mirror hand-drawn cuts across the center. Use landmarks for fixed field destinations or relative for exact offsets.'),
    mode:z.enum(['swap','copy','move']).describe('Swap both route or block assignments at once, or copy/move from playerId to otherPlayerId. Keep positions. Specify route IDs to disambiguate or replace an existing destination.')}),
  z.strictObject({ kind: z.literal('motion'), playerId: id, routeId, type: z.enum(['jet','orbit','across','shift']), toward: direction }),
  offset, alignment,
  z.strictObject({ kind: z.literal('pass'), receiverId: id, routeId, throwAt: z.number().min(0).max(10),
    arriveAt: z.number().min(.1).max(15).describe('Arrival on the rehearsal clock, strictly later than throwAt.') })
    .refine(pass=>pass.arriveAt>pass.throwAt,{path:['arriveAt'],message:'Invalid pass timing.'}),
  z.strictObject({ kind: z.literal('zone'), preset: z.enum(['deep_third','deep_half','flat','hook_curl','curl_flat','middle_hole']), side: z.enum(['left','middle','right']), playerId: id.optional() }),
  z.strictObject({ kind: z.literal('timing'), playerId: id, routeId, delay: z.number().min(0).max(10), duration: z.number().min(.2).max(10) }),
  z.strictObject({ kind: z.literal('remove_route'), playerId: id, routeId }),
  z.strictObject({ kind: z.literal('annotate'), nearId: id, text: z.string().trim().min(1).max(200) }),
];
export const BoardOperationSchema = z.union([EditorPlayOperationSchema, ...SEMANTIC_OPERATIONS]);
export const MAX_BOARD_OPERATIONS = 20;
export const BoardOperationsSchema = z.array(BoardOperationSchema).min(1).max(MAX_BOARD_OPERATIONS);
const context = z.strictObject({ instruction: z.string().max(2000).optional(), coverage: z.enum(['unknown','cover3_spot','cover3_match','cover2','man']).optional(), defensePlayId: id.optional() });
export const BoardResultSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('edit'), summary: z.string().max(500).optional(), operations: BoardOperationsSchema }),
  z.strictObject({ kind: z.literal('editor'), summary: z.string().max(500).optional(), actions: z.array(EditorActionSchema).min(1).max(20) }),
  z.strictObject({ kind: z.literal('search'), matches: z.array(z.strictObject({ id, reason: z.string().trim().min(1).max(450) })).max(4) }),
  z.strictObject({ kind: z.literal('answer'), message: z.string().trim().min(1).max(1500), highlights: z.array(id).max(32).optional() }),
  z.strictObject({ kind: z.literal('clarify'), message: z.string().trim().min(1).max(420) }),
  z.strictObject({ kind: z.literal('handoff'), message: z.string().trim().min(1).max(420), playId: id, context: context.optional() }),
]);
export const PreviewEditSchema = z.strictObject({ operations: BoardOperationsSchema });
export const PreviewActionsSchema = z.strictObject({ actions: z.array(EditorActionSchema).min(1).max(20) });
export const SubmitResultSchema = z.strictObject({ result: BoardResultSchema });
// Transport shorthand only. The editor accepts fully expanded operations.
const previewReference = kind => z.strictObject({kind:z.literal(kind), previewId:id, summary:z.string().max(500).optional()});
export const PreviewReferenceSchema = previewReference('edit');
export const ActionPreviewReferenceSchema = previewReference('editor');
export const DesignResultKinds = Object.freeze(['edit','answer','clarify']);
const draftResultSchema = z.strictObject({result:z.discriminatedUnion('kind',
  BoardResultSchema.options.filter(option=>DesignResultKinds.includes(option.shape.kind.value)))});
const toJSON = schema => { const { $schema, ...json } = z.toJSONSchema(schema, { io: 'input', target: 'draft-7' }); return json; };
function submissionParameters(schema) {
  const parameters = toJSON(schema);
  parameters.properties.result.oneOf.push(toJSON(PreviewReferenceSchema));
  if (schema === SubmitResultSchema) parameters.properties.result.oneOf.push(toJSON(ActionPreviewReferenceSchema));
  return parameters;
}
export const submitResultTool = { type: 'function', function: { name: 'submit_result', description: 'Submit a final grounded result. Preview edits, inspect the actual effects, then submit {result:{kind:"edit",previewId}} using the returned handle or the exact operations. Ends this request.', parameters: submissionParameters(SubmitResultSchema) } };
export const submitDesignTool = {type:'function',function:{...submitResultTool.function,parameters:submissionParameters(draftResultSchema)}};
export const previewEditTool = { type: 'function', function: { name: 'preview_edit', description: 'Simulate the complete operation group against the current diagram with full play validation, without saving. Inspect actual depth, breaks, boundary adjustments, target order and changed IDs before submitting. Inside and outside are relative to the offensive center, or the field midpoint when there is no unique center. Treat clipped geometry as an approximation.', parameters: toJSON(PreviewEditSchema) } };
export const previewActionsTool = {type:'function',function:{name:'preview_actions',description:'Prepare workspace, local editor, or file interaction actions without executing them. Keep one execution lane per group. Inspect actual changes before submitting kind editor with the same actions.',parameters:toJSON(PreviewActionsSchema)}};
export const controlFilmParameters = {
  type: 'object', required: ['command'], additionalProperties: false,
  properties: { command: { oneOf: FILM_COMMAND_SCHEMAS } },
};

function operationError(operations) {
  if (!Array.isArray(operations) || !operations.length || operations.length > MAX_BOARD_OPERATIONS)
    return 'Expected 1–'+MAX_BOARD_OPERATIONS+' operations.';
  for (const operation of operations) {
    if (BoardOperationSchema.safeParse(operation).success) continue;
    if (operation?.kind === 'route' && ['inside', 'outside'].includes(operation.breakTo) && conflictingBreak(operation))
      return 'Route break direction conflicts with its concept.';
    const names = { route: operation?.points ? 'Invalid route waypoints.' : 'Invalid route concept or depth.',
      block: operation?.playerIds ? 'Invalid blocking scheme.' : 'Invalid block targets.', motion: 'Invalid motion.',
      move_player: operation?.alignment ? 'Invalid alignment.' : 'Invalid movement.', pass: 'Invalid pass timing.',
      zone: 'Invalid zone.', timing: 'Invalid timing.', annotate: 'Invalid annotation.', route_exchange: 'Specify both players and swap, copy or move.',
      defense_formation: 'Choose one formation, formationId or alignment and an explicit add or reset mode.' };
    return names[operation?.kind] || 'Invalid operation.';
  }
  return 'Invalid operation.';
}
export function parseBoardOperations(value) {
  const parsed = BoardOperationsSchema.safeParse(value);
  if (!parsed.success) throw new Error(operationError(value));
  return parsed.data;
}
export function parseBoardResult(value) {
  // Existing callers may still replay saved single-operation results.
  const normalized = value?.kind === 'edit' && value.operation && !value.operations
    ? { kind:'edit', summary:value.summary, operations:[value.operation] } : value;
  if (normalized?.kind === 'edit') parseBoardOperations(normalized.operations);
  const parsed = BoardResultSchema.safeParse(normalized);
  if (!parsed.success) throw new Error('Invalid result format.');
  return parsed.data;
}
