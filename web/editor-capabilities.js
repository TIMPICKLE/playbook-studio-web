import { z } from './vendor/assistant-zod.js';
import { EDITOR_PLAY_COMMANDS } from './editor-play-commands.js';
import { EDITOR_ACTIONS, requiresLocalConfirmation, interruptsPendingEdit, pendingEditMessage } from './editor-actions.js';
import { SEMANTIC_OPERATIONS } from './assistant-schema.js';
import { pendingFilmDecision } from './coach-film-commands.js';

const descriptions = {
  defense_formation: 'Add or explicitly reset a defense from a preset, numeric front, saved formation or custom alignment. Inspect read_board for this diagram.',
  route_exchange: 'Swap, copy or move assignments between two resolved players. Use their route IDs to disambiguate. Do not redraw or rename the players.',
  route: 'Generate a measured route concept or waypoints.', block: 'Assign ordered blocks or a blocking scheme.',
  motion: 'Generate pre-snap motion.', move_player: 'Move or align a marker.', pass: 'Create a timed pass.',
  zone: 'Draw a named coverage zone.', timing: 'Adjust assignment timing.', remove_route: 'Remove an assignment.', annotate: 'Place a note by a player.',
};
const entries = registry => Object.values(registry);
// Discovery, draft access and tool schemas all follow the executable operation union.
// A new semantic branch becomes discoverable even before it gets a short description.
const variants = schema => schema.options ? schema.options.flatMap(variants) : [schema];
const semantic = new Map();
for (const schema of SEMANTIC_OPERATIONS.flatMap(variants)) {
  const id = schema.shape.kind.value;
  if (!semantic.has(id)) semantic.set(id, []);
  semantic.get(id).push(schema);
}
const playCommands = [
  ...Array.from(semantic, ([id, schemas]) => ({
    id, description:descriptions[id] || id.replaceAll('_',' '), undoable:true,
    schema:schemas.length === 1 ? schemas[0] : z.union(schemas),
    ...(id === 'defense_formation' ? {uiBindings:['defense-formation']} : {}),
  })),
  ...entries(EDITOR_PLAY_COMMANDS),
].map(command => ({...command,lane:'play'}));
const allCommands = [...playCommands, ...entries(EDITOR_ACTIONS)];
export function editorCapabilities(input) {
  const hasWorkspace = !!input.editor?.data;
  return (input.designDraft ? playCommands : allCommands).map(({schema, ...command}) => {
    let unavailable = '';
    if (input.editor?.readOnly && (command.lane === 'play' || command.lane === 'workspace' || requiresLocalConfirmation({kind:command.id}))) unavailable = 'This workspace is read-only.';
    if (input.board.reference && command.lane === 'play' && command.id !== 'play_update') unavailable = 'A reference image has no editable geometry.';
    if (!hasWorkspace && command.lane === 'workspace') unavailable = 'Workspace context is unavailable.';
    if (!unavailable && input.board.source === 'staged' && interruptsPendingEdit({kind:command.id}))
      unavailable = command.id === 'playback_set' ? pendingFilmDecision(input.locale).error : pendingEditMessage(input.locale);
    return {...command, available:!unavailable, ...(unavailable ? {reason:unavailable} : {})};
  });
}
export function editorCommandSchema(id) {
  const command = allCommands.find(item => item.id === id);
  if (!command) return null;
  const {$schema, ...schema} = z.toJSONSchema(command.schema,{io:'input',target:'draft-7'});
  return schema;
}
