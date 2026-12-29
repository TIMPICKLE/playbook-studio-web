import { CHECK_SUMMARY_LIMIT, validateTactics } from './play-validator.js';
import { crossingDefenders } from './defense-impact.js';
import { resolveBoardPlayer, defensivePersonnel } from './assistant-edit.js';
import { proposeEdit } from './assistant-proposal.js';
import { routeCenterX } from './assistant-operations.js';
import { routeFacts, trialReport } from './assistant-route-report.js';
import { previewEditTool, previewActionsTool, PreviewReferenceSchema, ActionPreviewReferenceSchema, parseBoardOperations, controlFilmParameters } from './assistant-schema.js';
import { FILM_COMMAND_SCHEMAS, pendingFilmDecision } from './coach-film-commands.js';
import { createRequestedFilmExecutor } from './assistant-film-intent.js';
import { EDITOR_PLAY_COMMANDS } from './editor-play-commands.js';
import { parseEditorActions, prepareEditorActions, getEditorOverview, usesLivePlayback, interruptsPendingEdit, pendingEditMessage } from './editor-actions.js';
import { editorCapabilities, editorCommandSchema } from './editor-capabilities.js';
import { loadEditableEntries } from './madden-model.js';
import { conversationContext } from './assistant-session.js';
import { FLAG5_FORMATIONS, LEAGUE_SIZES, getPlayLeague, isFlag5Play } from './game-formats.js';
import { defaultOpponentLayout } from './formation-operations.js';
import { formationCatalog } from './formation-layout.js';
import { createOperationAliases, nextFormationPrefix, registerOperationAliases } from './operation-bindings.js';
import { assertRequestedEdit, isReadOnlyRequest } from './assistant-decision.js';
import { activeConversation } from './assistant-language.js';

const unresolved = 'Resolve every referenced player before previewing or submitting.';
const string = { type: 'string' };
const object = properties => ({ type: 'object', properties, additionalProperties: false });
const noArgs = object({});
const fields = object({
  playerId: {type:'string',description:'Exact players[].id from read_board.'},
  label: {type:'string',description:'Exact marker label, e.g. Y or Z. Use a separate selector for each player.'},
  name: {type:'string',description:'Roster name.'}, role: {type:'string',description:'Role or role group, e.g. CB or OL.'}, number: string,
  side: { type: 'string', enum: ['offense', 'defense'] },
  relativeToId: string, selectMany: {type:'boolean'}, receiverNumber: {type:'number'}, fieldSide: {type:'string',enum:['left','right']},
  relation: { type: 'string', enum: ['in_front', 'nearest', 'left_of', 'right_of', 'outside_of', 'inside_of', 'over', 'strong_side', 'weak_side', 'receiver_number'] },
});
const filters = object({ concepts: { type: 'array', items: string, maxItems: 8 },
  formation: string, tags: { type: 'array', items: string, maxItems: 8 }, similarToCurrent: {type:'boolean'}, team: string, editableOnly: { type: 'boolean' } });
const proposalKinds = {
  edit:{property:'operations',prefix:'p',parse:parseBoardOperations,tool:previewEditTool,reference:PreviewReferenceSchema},
  editor:{property:'actions',prefix:'a',parse:parseEditorActions,tool:previewActionsTool,reference:ActionPreviewReferenceSchema},
};
function previewParameters(tool) {
  const schema = tool.function.parameters;
  return {...schema, properties:{...schema.properties,
    extendPreviewId:{type:'string', description:'Optional. Append only new steps to the latest matching preview. The combined group must pass all checks. Omit to preview a replacement group.'},
  }};
}
function stalePreview(kind) {
  return Error('Call '+proposalKinds[kind].tool.function.name+' and use its latest previewId for this request.');
}

const actorIds = op => [op.playerId,op.otherPlayerId,op.receiverId,op.nearId,...(op.playerIds || []),...(op.targetIds || []),...(op.patch?.blockTargets || [])];

// Use the same bounded evidence for a read-only question and a simulation.
// A board read never issues a preview handle or authorizes an edit.
function tacticalEvidence(play,options) {
  const {issues,pass,unavailable} = validateTactics(play,options);
  if (unavailable) return {};
  return {...(pass && {plannedPass:pass.text}),checkCount:issues.length,
    ...(issues.length && {checks:issues.slice(0,CHECK_SUMMARY_LIMIT).map(({code,text,time})=>({code,text,time}))})};
}

// A model can discover the actual layout first, without anticipating the need
// for an alias. Keep that original operation intact unless an extension uses a
// returned reference. The expanded group then carries the same explicit 'as'
// that a one-shot call would use, including during host replay.
function describeEdit(operations,proposal,diagram) {
  const players = new Map(proposal.play.players.map(p=>[p.id,p]));
  const center = routeCenterX(proposal.play.players);
  const names = new Set([...operations.map(op=>op.as).filter(Boolean),...createOperationAliases(diagram).keys()]);
  const optionalBindings = [];
  for (const effect of proposal.effects) {
    const op = operations[effect.index];
    effect.routes = effect.routes.map(route=>routeFacts(route,players));
    if (op.kind === 'zone') Object.assign(effect,{preset:op.preset,side:op.side});
    if (!effect.formation) continue;
    if (!effect.bindings) {
      // A paired saved template can also restore opponents. Only expose
      // slots for the requested unit, in the same order as its executor.
      const created = effect.createdPlayerIds.slice(0,effect.count).map(id=>players.get(id));
      if (created.length !== effect.count || created.some(player=>!player)) continue;
      const prefix = nextFormationPrefix(names, effect.side);
      names.add(prefix);
      const source = op.formation || op.formationId || op.alignment ? {} : {formation:effect.formation};
      optionalBindings.push({index:effect.index,prefix,source});
      effect.bindings = created.map(({label,side,x,y},i)=>({ref:'$'+prefix+'.'+(i+1),label,side,x,y}));
    }
    for (const slot of effect.bindings || [])
      slot.fieldSide = slot.x < center ? 'left' : slot.x > center ? 'right' : 'middle';
  }
  return optionalBindings;
}

function extendGroup(previous,changes) {
  const base = JSON.parse(previous.key);
  if (previous.optionalBindings?.length) {
    const targets = changes.flatMap(op=>[...actorIds(op),op.objectId,op.patch?.holderId,op.patch?.receiverId]);
    for (const {index,prefix,source} of previous.optionalBindings)
      if (targets.some(id=>id?.startsWith('$'+prefix+'.'))) base[index] = {...base[index],...source,as:prefix};
  }
  return [...base,...changes];
}

// Handles are request-local pointers to complete, parsed groups. No new
// authority is granted. Even when a reference is used, the host still gets
// the original operations/actions for its normal checks and confirmation.
function createPreviews() {
  const issued = {edit:new Map(),editor:new Map()};
  let active, version = 0;
  return {
    begin(kind,args) {
      const {property,prefix,parse} = proposalKinds[kind];
      const revision = ++version, previous = active;
      active = previous?.kind === kind ? {...previous,evidence:undefined} : undefined;
      if (!args || !Object.hasOwn(args,property) || Object.keys(args).some(key => key !== property && key !== 'extendPreviewId'))
        throw Error('Supply '+property+' and, only to append, extendPreviewId.');
      const append = Object.hasOwn(args,'extendPreviewId');
      // A rejected replacement or extension keeps the prior group only as
      // retry context. It must never authorize an incomplete submission.
      if (append && (!active || active.previewId !== args.extendPreviewId)) throw stalePreview(kind);
      const changes = parse(args[property]);
      const group = append ? parse(extendGroup(previous,changes)) : changes;
      return {group, publish(details,optionalBindings) {
        if (version !== revision) throw stalePreview(kind);
        const key = JSON.stringify(group), ids = issued[kind];
        // Repeating an equivalent group must not count as new evidence.
        if (!ids.has(key)) ids.set(key,prefix+(ids.size+1));
        const previewId = ids.get(key);
        const evidence = {previewId,stepCount:group.length,...details};
        const slots = details.effects?.flatMap(effect=>(effect.bindings || []).map(({label,fieldSide,ref})=>[label,fieldSide,ref]));
        active = {kind,key,previewId,evidence,optionalBindings,slots};
        return evidence;
      }};
    },
    evidence(kind,group) {
      return active?.kind === kind && active.key === JSON.stringify(group) ? active.evidence : undefined;
    },
    complete: () => !!active?.evidence && !active.evidence.remaining?.length,
    measurements: () => active?.kind==='edit' && !active.evidence?.remaining?.length
      ? active.evidence?.finalMeasurements : undefined,
    expand(value) {
      const parsed = typeof value?.kind === 'string' && Object.hasOwn(proposalKinds,value.kind) && proposalKinds[value.kind].reference.safeParse(value);
      if (!parsed?.success) throw Error('Invalid result format.');
      const {kind,previewId,...result} = parsed.data;
      if (!active?.evidence || active.kind !== kind || active.previewId !== previewId) throw stalePreview(kind);
      return {...result,kind,[proposalKinds[kind].property]:JSON.parse(active.key)};
    },
    retry(name) {
      if (!active || active.evidence || proposalKinds[active.kind].tool.function.name !== name) return;
      return {extendPreviewId:active.previewId,instruction:'Correct only the appended steps. The partial group cannot be submitted.',
        ...(active.slots?.length ? {newPlayers:active.slots} : {})};
    },
  };
}

function validValue(schema, value) {
  if (schema.type === 'object') return value && typeof value === 'object' && !Array.isArray(value) &&
    Object.entries(value).every(([key, item]) => Object.hasOwn(schema.properties, key) && validValue(schema.properties[key], item));
  if (schema.type === 'array') return Array.isArray(value) && value.length <= schema.maxItems && value.every(item =>
    typeof schema.items === 'string' ? typeof item === schema.items && item.length <= 100 : validValue(schema.items, item));
  return typeof value === schema.type && (typeof value !== 'string' || value.length <= 150) && (!schema.enum || schema.enum.includes(value));
}
const validArgs = (schema, value) => !!validValue(schema, value);

export function createBoardTools(input, searchCatalog, film) {
  // Players this conversation already worked with, and the coach's selection,
  // are host-verified against the current board. Requiring the model to look
  // them up again only turned a follow-up without a subject into an error.
  const resolved = new Set(conversationContext({...input,previous:activeConversation(input.previous).recent}).known);
  const textOnly = isReadOnlyRequest(input.instruction);
  const executeFilm = film && createRequestedFilmExecutor(input,film);
  const candidates = new Map();
  let searched = false;
  let similarRanks = null;
  let boardRead = false;
  const routeIds = new Set();
  const previews = createPreviews();
  let editorRead = false;
  let filmObserved = false;
  let filmState = null;
  const filmSchemas = new Map(FILM_COMMAND_SCHEMAS.map(schema => ['film_' + schema.properties.operation.const, schema]));
  function capabilities() {
    const result = editorCapabilities(input);
    if (film && !input.designDraft && !textOnly) for (const [id, schema] of filmSchemas) {
      const operation = schema.properties.operation.const;
      const available = filmState?.available && (filmState.available[operation] === true || (operation === 'lesson' && filmState.lessonOnRequest === true));
      result.push({id, lane:'film', description:schema.description, available:available ?? null});
    }
    return result;
  }
  const diagram = input.board.play || input.board;
  const count = getPlayLeague(diagram);
  const opposingSide = diagram.book === 'defense' ? 'offense' : 'defense';
  const formationTargets = new Map([['defense_formation','defense'], ['formation_apply',diagram.book], ['opponents_set',opposingSide]]);
  const data = input.designDraft ? undefined : input.editor?.data;
  const catalogFor = (side, size = count) => formationCatalog({side, count:size, formations:data?.formations || []});
  function formationCapabilities() {
    const editable = !diagram.reference && !input.editor?.readOnly;
    const defenders = diagram.players.filter(player=>player.side === 'defense').length;
    const sides = new Set(formationTargets.values());
    const catalogs = diagram.reference ? {} : Object.fromEntries([...sides].map(side => [side,catalogFor(side)]));
    return {
      formationCatalog:catalogs,
      canApplyFormations:editable, currentDefenderCount:defenders,
      defenseFormations:catalogs.defense?.presets || [],
      defenseFormationCommand:'defense_formation', defenseFormationModes:!editable ? [] : defenders ? ['reset'] : ['add','reset'],
      defensePlayerCount: count, requiresEmptyDefenseForAdd:true, assignsCoverage:false,
      currentSideFormations:catalogs[diagram.book]?.presets || [],
      formationCommand:'formation_apply', opponentsCommand:'opponents_set', opponentsCount:count,
      defaultOpponentFormation:defaultOpponentLayout(opposingSide,count),
      ...(editable ? {addOpponents:{kind:'opponents_set',enabled:true,count}} : {}),
      ...(isFlag5Play(diagram) ? {flag5Formations:FLAG5_FORMATIONS,
        formatNote:'Flag templates describe alignment only. The center can receive. Do not default to blocking, tackling or kicking; competition rushing, QB-run and field rules remain unconfirmed.'} : {}),
    };
  }
  async function observeFilm(call) {
    try {
      const state = await call();
      if (!state || typeof state !== 'object' || Array.isArray(state)) throw Error('No film state was returned.');
      if (!state.error) filmObserved = true;
      if (state.available && typeof state.available === 'object') filmState = state;
      return state;
    } catch (error) {
      if (error?.awaitingFilmHost) throw error;
      return {error: error?.message || 'Film control failed.', ...(error?.code ? {code:error.code} : {}), ...(error?.details ? {details:error.details} : {})};
    }
  }
  const commandKinds = new Set(Object.values(EDITOR_PLAY_COMMANDS).map(command => command.id));
  const options = () => ({locale:input.locale,designDraft:input.designDraft,roster:data?.roster,formations:data?.formations,depthChart:data?.depthChart});
  function assertReferences(operations) {
    const aliases = createOperationAliases(diagram,data?.formations);
    const local = (id,type) => typeof id === 'string' && id.startsWith('$') && aliases.get(id.slice(1)) === type;
    const exists = (id,type) => local(id,type) || input.board[{player:'players',route:'routes',zone:'zones',annotation:'annotations'}[type]]?.some(item => item.id === id);
    for (const op of operations) {
      if (op.kind === 'defense_formation' && !boardRead) throw new Error('Read the current board before adding or resetting a defensive formation.');
      if (commandKinds.has(op.kind)) {
        if (!boardRead) throw new Error('Read the current board before preparing editor commands.');
        for (const [field,type] of [['playerId','player'],['routeId','route'],['zoneId','zone'],['annotationId','annotation']])
          if (op[field] && !exists(op[field],type)) throw new Error('The referenced editor object does not exist.');
        for (const id of op.patch?.blockTargets || []) if (id && !local(id,'player') && !resolved.has(id)) throw new Error(unresolved);
        for (const id of op.playerIds || []) if (!exists(id,'player')) throw new Error('The referenced editor object does not exist.');
        if (op.objectId && !exists(op.objectId,op.objectType)) throw new Error('The referenced editor object does not exist.');
        for (const id of [op.patch?.holderId,op.patch?.receiverId].filter(Boolean)) if (!exists(id,'player')) throw new Error('The referenced ball player does not exist.');
        registerOperationAliases(aliases,op);
        continue;
      }
      const ids = actorIds(op).filter(id => id != null);
      if (!ids.every(id => resolved.has(id) || local(id,'player'))) throw new Error(unresolved);
      // Ground each source ID here. A prior operation can transfer the route
      // or change the ball holder. The executor checks the actual owner on
      // the evolving diagram at the step where the route is used.
      for (const id of [op.routeId,op.otherRouteId]) {
        if (id && !local(id,'route') && !routeIds.has(id))
          throw new Error('The selected route does not belong to this player.');
      }
      registerOperationAliases(aliases,op);
    }
  }
  // A registry entry owns its schema, description and implementation together.
  const registry = {
    read_editor: {schema:noArgs,description:'Read available editor capabilities, real workspace play IDs, roster, saved formations, personnel groups and current view/playback state before using workspace or local actions.',
      run() {editorRead = true;return {...(input.editor?.data ? getEditorOverview(input.editor.data,input.board.playId) : {}), capabilities:capabilities(), view:input.editor?.view || {}};}},
    list_capabilities: {schema:object({category:string}),description:input.designDraft ? 'Discover the play commands available in this isolated diagram.' : 'Discover registered commands. Categories: play, workspace, local, interaction, film. Film commands run on the open editor through control_film. Read read_film for device, current scene and lesson availability.',
      async run(args) {
        if (film && !input.designDraft && args.category === 'film') {
          const scene = await observeFilm(() => film.read());
          if (scene.error) return scene;
        }
        return {capabilities:capabilities().filter(command => !args.category || command.lane === args.category)};
      }},
    get_command_schema: {schema:object({command:string,
        count:{type:'number',enum:LEAGUE_SIZES,description:'Only for a formation command at an explicitly requested team size.'},
        ...(input.designDraft ? {} : {book:{type:'string',enum:['offense','defense','special'],description:'Unit for play_create only.'}})}),
      description:'Get the executable schema for an editor or semantic command. Formation commands also show the target, presets, saved IDs and numeric options.',
      run(args) {
        if (input.designDraft && !capabilities().some(item => item.id === args.command)) return {error:'Only diagram commands are available in this draft. Use preview_edit.'};
        const schema=(film && !textOnly && filmSchemas.get(args.command)) || editorCommandSchema(args.command);
        if (!schema) return {error:'Unknown editor command. Consult list_capabilities.'};
        const creating = args.command === 'play_create';
        if (args.book && !creating) return {error:'Omit book to use the actual target side.'};
        const side = creating ? args.book || diagram.book : formationTargets.get(args.command);
        if (args.count != null && (!side || (args.count !== count && (input.designDraft || args.command === 'defense_formation'))))
          return {error:'Omit count for this command. Use the current diagram format.'};
        return {command:args.command,schema,...(side && (creating || !diagram.reference) ? {catalog:catalogFor(side,args.count)} : {})};
      }},
    ...(film ? {
      read_film: {schema:noArgs, description:'Read the film source, events and availability. A committed play can provide the live scene, time, theme, ball, focus, comparison, reference and lesson. A staged preview provides its own planned events and players for inspection. Check source, open and available before reporting an action.',
        run:() => observeFilm(() => film.read())},
      control_film: {schema:controlFilmParameters,description:'Perform a requested film or lesson action on this device and return its actual updated state or a structured error. Call again for another step. Use exact event IDs and real player IDs. Save a lesson only on an explicit request.',
        run(args) {
          if (!args || typeof args !== 'object' || !Object.hasOwn(args,'command') || Object.keys(args).length !== 1) throw Error('Supply one film command.');
          return observeFilm(() => executeFilm(args.command));
        }},
    } : {}),
    preview_actions: {schema:previewParameters(previewActionsTool),description:'Preview workspace, local editor or interaction actions without executing them. Keep one lane per group. Inspect changes and submit kind editor with the returned previewId.',
      async run(args) {
        const {group:actions,publish} = previews.begin('editor',args);
        if (!editorRead) throw new Error('Read the editor context before preparing editor actions.');
        assertRequestedEdit(input,actions,null,{partial:true});
        if (input.board.source === 'staged' && actions.some(usesLivePlayback)) return pendingFilmDecision(input.locale);
        if (input.board.source === 'staged' && actions.some(interruptsPendingEdit)) return {error:pendingEditMessage(input.locale),code:'PENDING_EDIT'};
        if (!input.editor?.data) throw new Error('Workspace context is unavailable.');
        if (actions.some(action => action.kind === 'catalog_import' && !candidates.has(action.catalogId))) throw new Error('Search the catalog and choose a returned catalog ID before importing.');
        const catalogRows=actions.some(action => action.kind === 'catalog_import') ? input.editor.catalogRows || (await input.editor.loadCatalog?.())?.plays : undefined;
        await loadEditableEntries(actions.filter(action => action.kind === 'catalog_import').map(action => action.catalogId));
        const plan=prepareEditorActions({...input.editor,selectedId:input.board.playId,catalogRows},actions,{locale:input.locale});
        return publish({lane:plan.lane,changes:plan.changes,summary:plan.summary,selectedId:plan.selectedId});
      }},
    read_board: { schema: noArgs, description:'Read the diagram, plannedPass, advisory checks, sides, selection, players, route IDs and actual format. capabilities.formationCatalog describes matching presets, saved templates and grouping. Custom alignments are also supported.',
      run() {
        boardRead = true;
        for (const route of input.board.routes) if (route.id) routeIds.add(route.id);
        const {play,...board} = input.board;
        const players = new Map(board.players.map(player=>[player.id,player]));
        return {...board,routes:board.routes.map(route=>routeFacts(route,players)),playersPerSide:count,
          ...tacticalEvidence(diagram,{locale:input.locale}),defenderCounts:defensivePersonnel(board.players).counts,
          rushEvidence:{crossingPlayerIds:crossingDefenders(board),
            note:'defenderCounts.r counts position labels only. Defensive primary routes crossing into the offensive backfield suggest possible rushers. Report separately, never sum. Positive depth is toward the defensive secondary.'},
          gameFormat:isFlag5Play(diagram) ? 'flag5' : 'unspecified',capabilities:formationCapabilities()};
      } },
    resolve_player: { schema: fields, description: 'Resolve one edit actor by playerId, label, role, roster name, number or side. All supplied filters must match. For relative positioning pass relation and relativeToId of a resolved anchor. Returns found, missing or ambiguous.',
      run(args) {
        if (args.relativeToId && !resolved.has(args.relativeToId)) return { error: 'Resolve the anchor first.' };
        const result = resolveBoardPlayer(input.board.players, args);
        if (result.status === 'found') for (const player of result.candidates) resolved.add(player.id);
        return result;
      } },
    resolve_players: { schema: object({ selectors: { type: 'array', items: fields, maxItems: 20 } }),
      description: 'Resolve edit actors together, up to 20 selectors. Example: {selectors:[{label:"Y"},{label:"Z"}]}. Set selectMany for explicit groups like OL. Left and right are the offense perspective.',
      run(args) {
        return { results: (args.selectors || []).map(selector => registry.resolve_player.run(selector)) };
      } },
    preview_edit: { schema:previewParameters(previewEditTool), description:previewEditTool.function.description,
      run(args) {
        const {group:operations,publish} = previews.begin('edit',args);
        assertReferences(operations);
        const proposal = proposeEdit(input.board.play || input.board, operations, options());
        const remaining = assertRequestedEdit(input,operations,proposal,{partial:true});
        const optionalBindings = describeEdit(operations,proposal,diagram);
        const finalMeasurements = textOnly && trialReport(proposal,{locale:input.locale,
          staged:input.board.source==='staged',flag:isFlag5Play(diagram)});
        return publish({summary:proposal.summary, effects:proposal.effects, changes:proposal.changes,
          ...tacticalEvidence(proposal.play,{before:diagram,locale:input.locale,effects:proposal.effects}),
          ...(finalMeasurements && {finalMeasurements}),
          ...(remaining?.length && {remaining}),
          routeIds:proposal.routeIds, playerIds:proposal.playerIds, zoneIds:proposal.zoneIds, annotationIds:proposal.annotationIds, removed:proposal.removed},optionalBindings);
      } },
    search_madden: { schema: filters, description: 'Search the Madden catalog by English play-name concepts (OR), approximate geometry tags, formation, team and editability. For a football concept, provide both concepts and tags to find name and geometry matches. Tags are approximate and available only for editable diagrams. Inspect evidence and refine filters if needed. Set similarToCurrent to rank editable plays by the current board.',
      async run(args) {
        const rows = await searchCatalog(args, { language: input.locale, board: input.board });
        searched = true;
        similarRanks = args.similarToCurrent ? new Map(rows.map((row, index) => [row.id, index])) : null;
        for (const row of rows) candidates.set(row.id, row);
        return { candidates: rows };
      } },
  };
  // Mode is a preference, not a second capability/permission system. An editor
  // can search an offensive catalog while viewing defense, or edit a found play.
  // A new, unsaved design has no workspace context or device actions.
  const allowed = input.designDraft
    ? ['read_board','resolve_player','resolve_players','preview_edit','get_command_schema','list_capabilities']
    : Object.keys(registry).filter(name=>!textOnly || name!=='control_film');
  const definitions = Object.entries(registry).filter(([name]) => allowed.includes(name)).map(([name, tool]) => ({ type: 'function',
    function: { name, description: tool.description, parameters: tool.schema } }));
  return { definitions, resolved, routeIds, candidates, didSearch: () => searched, didReadBoard: () => boardRead,
    getSimilarRanks: () => similarRanks, assertReferences, didReadEditor:()=>editorRead, didObserveFilm:()=>filmObserved,
    getActionPreview: actions => previews.evidence('editor',actions),
    getPreview: operations => previews.evidence('edit',operations),
    hasCompleteTrial: previews.complete,
    trialMeasurements: previews.measurements,
    expandPreview: previews.expand,
    async run(name, args) {
      const tool = Object.hasOwn(registry, name) && registry[name];
      if (!tool || !allowed.includes(name) || (!['preview_edit','preview_actions','control_film'].includes(name) && !validArgs(tool.schema, args))) return { error: 'Unknown tool or invalid parameters; consult the tool schema.' };
      try { return await tool.run(args); }
      catch (error) {
        if (error?.awaitingFilmHost) throw error;
        const retryExtension = previews.retry(name);
        return {error:error instanceof Error ? error.message : 'Tool failed.',
          ...(typeof error?.code === 'string' && /^(formation|assignment)\./.test(error.code) ? {code:error.code} : {}),
          ...(error?.message === unresolved ? {retry:'Use returned $refs for new players. Call resolve_players with one {playerId} or {label} selector per existing actor. Use confirmed IDs.'} : {}),
          ...(retryExtension ? {retryExtension} : {})};
      }
    } };
}
