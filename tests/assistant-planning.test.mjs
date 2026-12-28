import test from 'node:test';
import assert from 'node:assert/strict';
import * as runtime from '@langchain/langgraph';
import { makePlay, starterWorkspace, addRoute } from '../web/model.js';
import { boardAssistantInput } from '../web/assistant-provider.js';
import { previewEditTool, submitResultTool } from '../web/assistant-schema.js';
import { createBoardTools } from '../web/assistant-tools.js';
import { runBoardAssistant, validateBoardReply } from '../web/assistant-harness.js';
import { proposeEdit } from '../web/assistant-proposal.js';
import { LEAGUE_SIZES } from '../web/game-formats.js';
import { buildModelRequest } from '../web/model-protocol.js';

const inputFor = (board = makePlay(), options = {}) => boardAssistantInput({
  instruction:'Plan a diagram change',locale:'en',board,...options,
});
const call = (name,args={},id=name) => ({role:'assistant',content:null,tool_calls:[
  {type:'function',id,function:{name,arguments:JSON.stringify(args)}},
]});
const submit = (result,extra) => call('submit_result',{result,...extra});
const evidence = messages => JSON.parse(messages.filter(entry => entry.role === 'tool').at(-1).content);
const note = text => ({kind:'annotation_add',x:50,y:40,text});
const expand = (tools,previewId,kind='edit') => tools.expandPreview({kind,previewId});
const preview = (tools,operations,extendPreviewId) => tools.run('preview_edit',
  {operations,...(extendPreviewId ? {extendPreviewId} : {})});

test('board and command discovery agree with actual target sides, saved templates and defaults at every size',async () => {
  for (const count of LEAGUE_SIZES) for (const book of ['offense','defense','special']) {
    const board = makePlay({book,count});
    const tools = createBoardTools(inputFor(board));
    const {capabilities:c} = await tools.run('read_board',{});
    const opposite = book === 'defense' ? 'offense' : 'defense';
    for (const [command,side] of [['formation_apply',book],['opponents_set',opposite],['defense_formation','defense']]) {
      const {catalog,schema} = await tools.run('get_command_schema',{command});
      assert.deepEqual(catalog,c.formationCatalog[side]);
      assert.equal(catalog.count,count);
      for (const source of ['formation','formationId','alignment'])
        assert.ok(schema.anyOf.some(item => item.properties[source]),command+' '+source);
    }
    const generic = await preview(tools,[c.addOpponents]);
    const explicit = await preview(tools,[{...c.addOpponents,formation:c.defaultOpponentFormation}]);
    assert.equal(generic.error,undefined);
    assert.equal(explicit.error,undefined);
    assert.deepEqual(generic.effects[0].playerLabels,explicit.effects[0].playerLabels);
    assert.equal(generic.playerIds.length,count);
  }
  const data = starterWorkspace();
  const markers = makePlay({book:'defense'}).players;
  data.formations = [{id:'ours',name:'Side install',book:'defense',league:11,players:markers},
    {id:'other',name:'Five install',book:'defense',league:5,players:makePlay({book:'defense',count:5}).players}];
  const tools = createBoardTools(inputFor(data.plays[0],{editor:{data}}));
  const viewer = createBoardTools(inputFor(data.plays[0],{editor:{data,readOnly:true}}));
  const {capabilities:restricted}=await viewer.run('read_board',{});
  assert.equal(restricted.canApplyFormations,false);
  assert.deepEqual(restricted.defenseFormationModes,[]);
  assert.equal(restricted.addOpponents,undefined);
  const {capabilities:c} = await tools.run('read_board',{});
  assert.deepEqual(c.formationCatalog.defense.saved,[{id:'ours',name:'Side install'}]);
  assert.deepEqual(c.formationCatalog.offense.saved,[]);
  const flag = await tools.run('get_command_schema',{command:'opponents_set',count:5});
  assert.deepEqual(flag.catalog.saved,[{id:'other',name:'Five install'}]);
  assert.deepEqual(flag.catalog.presets,['Flag 5 Zone','Flag 5 Man']);
  assert.ok((await tools.run('get_command_schema',{command:'defense_formation',count:5})).error);
  assert.equal((await preview(tools,[{kind:'defense_formation',formationId:'ours',mode:'add'}])).playerIds.length,11);
});

test('draft discovery follows every executable play schema and never opens workspace, roster or device lanes',async () => {
  const input = inputFor(makePlay(),{designDraft:true});
  const tools = createBoardTools(input,undefined,{read(){assert.fail('draft must not access device');}});
  const {capabilities} = await tools.run('list_capabilities',{});
  const flatten = schema => schema.anyOf ? schema.anyOf.flatMap(flatten) : [schema];
  const executable = flatten(previewEditTool.function.parameters.properties.operations.items);
  assert.deepEqual(new Set(capabilities.map(c=>c.id)),new Set(executable.map(branch=>branch.properties.kind.const)));
  assert.ok(capabilities.every(c=>c.lane==='play'));
  for (const {id} of capabilities) {
    const {schema} = await tools.run('get_command_schema',{command:id});
    assert.deepEqual(flatten(schema),executable.filter(branch=>branch.properties.kind.const===id),id);
  }
  assert.deepEqual((await tools.run('list_capabilities',{category:'film'})).capabilities,[]);
  for (const command of ['play_create','film_lesson','view_set','constructor','__proto__'])
    assert.ok((await tools.run('get_command_schema',{command})).error,command);
  assert.ok((await tools.run('get_command_schema',{command:'opponents_set',count:5})).error);
  assert.ok((await tools.run('read_editor',{})).error);
});

test('read-only answers bind only exact board objects and unambiguous labels, never promoting them to edit actors',async () => {
  const flood = starterWorkspace().plays.find(play=>play.title.includes('Flood'));
  const input = inputFor(flood,{instruction:'Inspect Y and Z'});
  const tools = createBoardTools(input);
  const y = flood.players.find(player=>player.label==='Y'), z = flood.players.find(player=>player.label==='Z');
  const route = flood.routes.find(item=>item.playerId===z.id);
  const answer = {kind:'answer',message:'Read the outside release.',highlights:['Ｙ',z.id,'Z',route.id,'bogus','',null,{id:y.id}]};
  assert.throws(()=>validateBoardReply(answer,input,tools));
  await tools.run('read_board',{});
  assert.deepEqual(validateBoardReply(answer,input,tools).highlights,[y.id,z.id,route.id]);
  assert.deepEqual(validateBoardReply({...answer,highlights:['unknown']},input,tools).highlights,[]);
  assert.deepEqual(validateBoardReply({...answer,highlights:'Y'},input,tools).highlights,[y.id]);
  assert.throws(()=>validateBoardReply({...answer,operations:[note('No')]},input,tools));
  assert.equal(tools.resolved.size,0);
  const duplicate = inputFor(makePlay({book:'defense'}));
  const defense = createBoardTools(duplicate);
  await defense.run('read_board',{});
  assert.deepEqual(validateBoardReply({...answer,highlights:['CB','DE']},duplicate,defense).highlights,[]);
  let step = 0;
  const result = await runBoardAssistant({runtime,input,callModel:async()=>++step===1?call('read_board'):submit(answer)});
  assert.deepEqual(result.highlights,[y.id,z.id,route.id]);
  assert.equal(result.repairs,0);
});

test('both route exchange actors and both assignment owners must be grounded, including exact label and ID selectors',async () => {
  const board = makePlay();
  addRoute(board,'Y',[[72,61],[76,56]]);
  addRoute(board,'Z',[[87,49]]);
  const [first,second] = board.routes;
  const input = inputFor(board,{instruction:'Swap Y and Z routes'});
  const tools = createBoardTools(input);
  const swap = {kind:'route_exchange',mode:'swap',playerId:first.playerId,otherPlayerId:second.playerId,routeId:first.id,otherRouteId:second.id};
  await tools.run('read_board',{});
  assert.equal((await tools.run('resolve_player',{label:'Y'})).status,'found');
  const bad = await preview(tools,[swap]);
  assert.match(bad.error,/Resolve every/);
  assert.match(bad.retry,/resolve_players/);
  const resolved = await tools.run('resolve_players',{selectors:[{label:'Y'},{playerId:second.playerId}]});
  assert.deepEqual(resolved.results.map(result=>result.status),['found','found']);
  for (const patch of [{routeId:second.id},{otherRouteId:first.id},{otherRouteId:'invented'}])
    assert.match((await preview(tools,[{...swap,...patch}])).error,/belong|no matching route/);
  const checked = await preview(tools,[swap]);
  assert.equal(checked.error,undefined);
  assert.deepEqual(validateBoardReply({kind:'edit',operations:[swap]},input,tools,{requirePreview:true}).operations,[swap]);
});

test('ownership follows a moved assignment and a changed holder in the same verified group',async () => {
  const play=starterWorkspace().plays.find(p=>p.title.includes('Flood'));
  const id=label=>play.players.find(p=>p.label===label).id;
  const input=inputFor(play), tools=createBoardTools(input);
  await tools.run('read_board',{});
  await tools.run('resolve_players',{selectors:[{label:'Y'},{label:'H'}]});
  const move={kind:'route_exchange',mode:'move',playerId:id('Y'),otherPlayerId:id('H')};
  const first=await preview(tools,[move]);
  const path=first.effects[0].routes[0];
  assert.equal(path.playerId,id('H'));
  const timing={kind:'timing',playerId:id('H'),routeId:path.id,delay:1,duration:2};
  assert.match((await preview(tools,[{...timing,playerId:id('Y')}],first.previewId)).error,/belong/);
  const extended=await preview(tools,[timing],first.previewId);
  assert.ok(extended.previewId,extended.error);
  assert.deepEqual(validateBoardReply(expand(tools,extended.previewId),input,tools,{requirePreview:true}).operations,[move,timing]);

  const board=makePlay();
  addRoute(board,'Y',[[86,30]],'pass');
  const passer=board.players.find(p=>p.label==='Y'), receiver=board.players.find(p=>p.label==='Z');
  const context=inputFor(board), passing=createBoardTools(context);
  await passing.run('read_board',{});
  await passing.run('resolve_player',{label:'Z'});
  const pass={kind:'pass',routeId:board.routes[0].id,receiverId:receiver.id,throwAt:1,arriveAt:3};
  assert.match((await preview(passing,[pass])).error,/belong/);
  const operations=[{kind:'ball_update',patch:{holderId:passer.id}},pass];
  const checked=await preview(passing,operations);
  assert.ok(checked.previewId,checked.error);
  assert.deepEqual(validateBoardReply(expand(passing,checked.previewId),context,passing,{requirePreview:true}).operations,operations);
});

test('a real imported $ID stays a real object, and an automatic formation prefix cannot shadow it',async () => {
  const play=makePlay();
  const y=play.players.find(p=>p.label==='Y');
  y.id='$front.11';
  addRoute(play,'Y',[[75,45]]);
  play.routes[0].id='$path';
  play.zones=[{id:'$area',x:50,y:36,rx:12,ry:12,color:'#abc123',label:'Deep'}];
  play.annotations=[{id:'$note',x:42,y:35,text:'Original'}];
  const input=inputFor(play),tools=createBoardTools(input);
  await tools.run('read_board',{});
  const actor=(await tools.run('resolve_player',{label:'Y'})).candidates[0];
  assert.equal(actor.id,y.id);
  const front={kind:'defense_formation',mode:'add',formation:'3-4'};
  const move={kind:'move_player',playerId:actor.id,dxYards:2};
  assert.ok((await preview(tools,[{...front,as:'front'},move])).error);
  const base=await preview(tools,[front]);
  const fs=base.effects[0].bindings.find(slot=>slot.label==='FS');
  assert.notEqual(fs.ref,y.id);
  const next=await preview(tools,[move,{kind:'annotate',nearId:fs.ref,text:'Free safety'},
    {kind:'timing',playerId:y.id,routeId:'$path',delay:1,duration:2},
    {kind:'zone_update',zoneId:'$area',patch:{label:'Updated'}},
    {kind:'annotation_update',annotationId:'$note',patch:{text:'Updated'}}],base.previewId);
  assert.ok(next.previewId,next.error);
  const result=validateBoardReply(expand(tools,next.previewId),input,tools,{requirePreview:true});
  const replay=proposeEdit(play,result.operations);
  assert.deepEqual(replay.effects[1].playerLabels,['Y']);
  assert.deepEqual(replay.effects[2].playerLabels,['FS']);
  assert.equal(replay.play.routes[0].delay,1);
  assert.equal(replay.play.zones[0].label,'Updated');
  assert.equal(replay.play.annotations[0].text,'Updated');
});

test('read and preview measure field depth separately from each receiver’s upfield change',async () => {
  const board=makePlay();
  const y=board.players.find(p=>p.label==='Y'), z=board.players.find(p=>p.label==='Z');
  Object.assign(y,{x:72,y:70});
  Object.assign(z,{x:87,y:67});
  addRoute(board,'Y',[[72,44],[94,44]]);
  addRoute(board,'Z',[[87,17]]);
  const tools=createBoardTools(inputFor(board,{instruction:'Only simulate the route exchange'}));
  const {routes}=await tools.run('read_board',{});
  assert.deepEqual(routes.find(r=>r.playerLabel==='Y').depthYards,{
    fromLOS:{start:-1.5,firstWaypoint:11.5,end:11.5},fromStart:{firstWaypoint:13,end:13},
  });
  assert.deepEqual(routes.find(r=>r.playerLabel==='Z').depthYards,{fromLOS:{start:0,end:25},fromStart:{end:25}});
  await tools.run('resolve_players',{selectors:[{label:'Y'},{label:'Z'}]});
  const after=await preview(tools,[{kind:'route_exchange',mode:'swap',playerId:y.id,otherPlayerId:z.id}]);
  const straight=after.effects[0].routes.find(r=>r.vertical);
  assert.equal(straight.playerLabel,'Y');
  assert.deepEqual(straight.depthYards,{fromLOS:{start:-1.5,end:23.5},fromStart:{end:25}});
});

test('a formation can be inspected and extended with measured bindings before a compact, atomic submission',async () => {
  const input = inputFor(makePlay(),{instruction:'添加 3-4 防守，然后让左侧角卫负责左侧深区'});
  const original = structuredClone(input.board.play);
  const front = {kind:'defense_formation',formation:'3-4',mode:'add',as:'front'};
  let step = 0, assignment;
  const result = await runBoardAssistant({runtime,input,callModel:async messages=>{
    if (++step===1) return call('read_board');
    if (step===2) return call('preview_edit',{operations:[front]});
    const current = evidence(messages);
    assert.equal(current.error,undefined);
    if (step===3) {
      const corner = current.effects[0].bindings.find(p=>p.label==='CB'&&p.x<50);
      assert.match(corner.ref,/^\$front\.[1-9]/);
      assignment = {kind:'zone',preset:'deep_half',side:'left',playerId:corner.ref};
      return call('preview_edit',{extendPreviewId:current.previewId,operations:[assignment]});
    }
    assert.equal(current.effects.length,2);
    assert.equal(current.effects[1].routes.length,1);
    return submit({kind:'edit',previewId:current.previewId});
  }});
  assert.deepEqual(result.operations,[front,assignment]);
  assert.equal('previewId' in result,false);
  assert.equal(result.repairs,0);
  const {play} = proposeEdit(input.board.play,result.operations);
  assert.equal(play.players.length,22);
  assert.equal(play.zones.length,1);
  const actor = play.players.find(p=>p.id===play.routes[0].playerId);
  assert.equal(actor.label,'CB');
  assert.ok(actor.x<50);
  assert.deepEqual(input.board.play,original);
});

test('a named defense rejects wrong fronts, default toggles, reset substitution and attempts through another lane',async () => {
  const data=starterWorkspace();
  const input=inputFor(data.plays[0],{instruction:'添加防守阵型 3-4',editor:{data}});
  const tools=createBoardTools(input);
  await tools.run('read_board',{});
  const wanted={kind:'defense_formation',formation:'3-4',mode:'add'};
  const wrong={...wanted,formation:'4-3'};
  for (const group of [[wrong],[{kind:'opponents_set',enabled:true}],[wanted,{...wrong,mode:'reset'}]]) {
    const invalid=await preview(tools,group);
    assert.match(invalid.error,/3.4/);
    assert.throws(()=>validateBoardReply({kind:'edit',operations:group},input,tools),/3.4/);
  }
  await tools.run('read_editor',{});
  const actions=[{kind:'view_set',grid:false}];
  const invalid=await tools.run('preview_actions',{actions});
  assert.match(invalid.error,/3.4/);
  assert.equal(invalid.previewId,undefined);
  assert.throws(()=>validateBoardReply({kind:'editor',actions},input,tools),/3.4/);
  let step=0;
  const result=await runBoardAssistant({runtime,input,callModel:async messages=>{
    if (++step===1) return call('read_board');
    if (step===2) return call('preview_edit',{operations:[wrong]});
    if (step===3) {
      assert.match(evidence(messages).error,/3.4/);
      return call('preview_edit',{operations:[wanted]});
    }
    return submit({kind:'edit',previewId:evidence(messages).previewId});
  }});
  assert.equal(result.repairs,1);
  assert.deepEqual(result.operations,[wanted]);
  assert.deepEqual(input.board.play,data.plays[0]);
});

test('a recognized two-part edit can grow in either order but only a complete, matching result can be submitted',async () => {
  const board=starterWorkspace().plays.find(play=>play.title.includes('Flood'));
  const id=label=>board.players.find(player=>player.label===label).id;
  const swap={kind:'route_exchange',mode:'swap',playerId:id('Y'),otherPlayerId:id('Z')};
  const front={kind:'defense_formation',mode:'add',formation:'3-4'};
  const wrong={...front,formation:'4-3'};
  for (const [instruction,a,b] of [
    ['Swap Y and Z routes, then add a 3-4 defense',swap,front],
    ['添加 3-4 防守，然后互换 Y 和 Z 的路线',front,swap],
  ]) {
    const input=inputFor(board,{instruction});
    const tools=createBoardTools(input);
    await tools.run('read_board',{});
    await tools.run('resolve_players',{selectors:[{label:'Y'},{label:'Z'}]});
    const mismatch=[a,b].map(op=>op===front?wrong:op);
    assert.match((await preview(tools,mismatch)).error,/3.4/);
    assert.throws(()=>validateBoardReply({kind:'edit',operations:mismatch},input,tools),/3.4/);
    const partial=await preview(tools,[a]);
    assert.ok(partial.previewId,partial.error);
    assert.throws(()=>validateBoardReply(expand(tools,partial.previewId),input,tools,{requirePreview:true}));
    const complete=await preview(tools,[b],partial.previewId);
    assert.ok(complete.previewId,complete.error);
    const result=validateBoardReply(expand(tools,complete.previewId),input,tools,{requirePreview:true});
    assert.deepEqual(result.operations,[a,b]);
  }
});

test('a smaller play never gets an eleven-player overlay from an implicit request or a route yardage',async () => {
  for (const count of [5,7]) {
    const input=inputFor(makePlay({count}),{instruction:'添加防守，Y 跑 11 码'});
    const tools=createBoardTools(input);
    await tools.run('read_board',{});
    for (const operation of [
      {kind:'opponents_set',enabled:true,count:11},
      {kind:'defense_formation',formation:'4-3',mode:'add'},
      {kind:'formation_apply',formation:'Gun Doubles',count:11},
    ]) {
      const result=await preview(tools,[operation]);
      assert.match(result.error,/current .*?-player format/);
      assert.equal(result.previewId,undefined);
      assert.throws(()=>validateBoardReply({kind:'edit',operations:[operation]},input,tools),/current .*?-player format/);
    }
    const matching=await preview(tools,[{kind:'opponents_set',enabled:true}]);
    assert.equal(matching.playerIds.length,count);
    const comparison=createBoardTools(inputFor(input.board.play,{instruction:'添加 11 人防守做对比'}));
    await comparison.run('read_board',{});
    const cross=await preview(comparison,[{kind:'opponents_set',enabled:true,count:11,formation:'3-4'}]);
    assert.equal(cross.playerIds.length,11);
  }
});

test('an explicit edit needs a proposal or clarification while questions and conditional instructions can receive text',async () => {
  const answer={kind:'answer',message:'Done.'};
  for (const instruction of ['Add a 3-4 defense','互换 Y 和 Z 的路线']) {
    const input=inputFor(makePlay(),{instruction});
    let step=0;
    const result=await runBoardAssistant({runtime,input,callModel:async messages=>{
      if (++step===1) return call('read_board');
      if (step===2) return submit(answer);
      assert.match(messages.at(-1).content,/previewId.*clarify/);
      return submit({kind:'clarify',message:'Which personnel group?'});
    }});
    assert.equal(result.kind,'clarify');
    assert.equal(result.repairs,1);
  }
  for (const instruction of ['Add a 3-4 defense?', '互换 Y 和 Z 的路线，是否有风险？','如果添加 3-4 防守，先说明有什么影响']) {
    const input=inputFor(makePlay(),{instruction});
    const tools=createBoardTools(input);
    await tools.run('read_board',{});
    assert.equal(validateBoardReply(answer,input,tools).kind,'answer');
  }
});

test('a rejected follow-up preserves the exact base for extension retries but never permits partial submission',async () => {
  const tools=createBoardTools(inputFor());
  await tools.run('read_board',{});
  const base=[{kind:'defense_formation',mode:'add',formation:'2-4-5',as:'front'}];
  const {previewId}=await preview(tools,base);
  const bad=await preview(tools,[{kind:'annotate',nearId:'$front.12',text:'Check alert'}],previewId);
  assert.ok(bad.error);
  assert.equal(bad.retryExtension.extendPreviewId,previewId);
  assert.equal(tools.getPreview(base),undefined);
  assert.throws(()=>expand(tools,previewId),/latest previewId/);
  const corrected=[{kind:'annotate',nearId:'$front.11',text:'Check alert'}];
  const latest=await preview(tools,corrected,previewId);
  assert.equal(latest.error,undefined);
  assert.deepEqual(expand(tools,latest.previewId).operations,[...base,...corrected]);
});

test('a coach can simulate three steps, recover a missed extension and answer from the final players without writing',async () => {
  const board=starterWorkspace().plays.find(p=>p.title.includes('Flood')), before=structuredClone(board);
  const instruction='只试算，不生成待应用修改。先增加 3-4 防守，再给右侧安全卫布置右侧深区，最后互换 Y 和 Z 主路线。只返回文字结论。';
  const previous=[{status:'discarded',instruction:'Discarded X route',playerIds:[board.players[0].id]}];
  const input=inputFor(board,{instruction,previous,locale:'zh-CN'});
  const front={kind:'defense_formation',formation:'3-4',mode:'add'};
  let step=0, zone, swap;
  const events=[];
  const message='3 名锋线、4 名线卫、4 名防守后卫。右侧深区由 FS 负责，互换后 Y 跑直线。';
  const result=await runBoardAssistant({runtime,input,onEvent:event=>events.push(event),film:{execute(){assert.fail('no device action');}},callModel:async (messages,tools)=>{
    if (++step===1) {
      assert.doesNotMatch(messages[1].content,/Discarded X route|focus/);
      assert.ok(!tools.some(tool=>tool.function.name==='control_film'));
      const schema=tools.find(tool=>tool.function.name==='submit_result').function.parameters.properties.result;
      assert.deepEqual(schema.oneOf.map(option=>option.properties.kind.const),['answer','clarify']);
      return call('read_board');
    }
    const current=evidence(messages);
    if (step===2) {
      assert.equal(current.routes.find(r=>r.vertical && r.playerLabel==='Z').kind,'route');
      return call('resolve_players',{selectors:[{label:'Y'},{label:'Z'}]});
    }
    if (step===3) {
      const [playerId,otherPlayerId]=current.results.map(r=>r.candidates[0].id);
      swap={kind:'route_exchange',mode:'swap',playerId,otherPlayerId};
      return call('preview_edit',{operations:[front]});
    }
    if (step===4) {
      const fs=current.effects[0].bindings.find(slot=>slot.fieldSide==='right' && slot.label==='FS');
      assert.ok(current.playerIds.includes(fs.ref));
      assert.match(current.next,/extendPreviewId/);
      zone={kind:'zone',preset:'deep_half',side:'right',playerId:fs.ref};
      return call('preview_edit',{operations:[zone,swap]});
    }
    if (step===5) {
      assert.ok(current.retryExtension.newPlayers.some(([label,side,id])=>label==='FS'&&side==='right'&&id===zone.playerId));
      return call('preview_edit',{extendPreviewId:current.retryExtension.extendPreviewId,operations:[zone,swap]});
    }
    assert.equal(step,6);
    const [formation,coverage,exchange]=current.effects;
    assert.deepEqual(formation.groups,[3,4,4]);
    assert.deepEqual(coverage.playerLabels,['FS']);
    assert.equal(coverage.side,'right');
    assert.equal(exchange.routes.find(route=>route.vertical).playerLabel,'Y');
    return submit({kind:'answer',message});
  }});
  assert.equal(result.message,message);
  assert.equal(result.repairs,1);
  assert.match(result.measurements,/3 锋线、4 线卫、4 后卫[\s\S]*FS.*向右[\s\S]*Y.*直线.*中轴右侧 11\.73 码.*23\.5 码[\s\S]*Z.*13 码/);
  assert.doesNotMatch(result.measurements,/proposal-|previewId|playerId|\$front/);
  assert.deepEqual(events.filter(event=>event.previewCount).map(event=>event.previewCount),[1,3]);
  assert.equal(result.operations,undefined);
  assert.deepEqual(board,before);
});

test('validation events identify the failure and retry state without exposing a player or raw provider text',async () => {
  const board=makePlay(), events=[];
  const [a,b]=board.players;
  a.label='Private';
  const input=inputFor({...board,selectedPlayerIds:[a.id,b.id]});
  const failure=call('preview_edit',{operations:[{kind:'route_exchange',mode:'swap',playerId:a.id,otherPlayerId:b.id}]});
  const queue=[call('read_board'),failure,failure];
  await assert.rejects(runBoardAssistant({runtime,input,onEvent:event=>events.push(event),callModel:async()=>queue.shift()}));
  assert.deepEqual(events.filter(event=>event.type==='validation_error'),[
    {type:'validation_error',reason:'route',retrying:true},
    {type:'validation_error',reason:'route',retrying:false},
  ]);
  assert.ok(events.filter(event=>event.name==='preview_edit').every(event=>!event.summary.includes('Private')));
});

test('an implicit group reference is compiled into explicit operations only when needed, and survives host replay',async () => {
  const input=inputFor(), tools=createBoardTools(input);
  await tools.run('read_board',{});
  const front={kind:'defense_formation',mode:'add',formation:'3-4'};
  const initial=await preview(tools,[front]);
  assert.deepEqual(expand(tools,initial.previewId).operations,[front]);
  const ref=initial.effects[0].bindings.find(p=>p.label==='FS').ref;
  const coverage={kind:'zone',preset:'deep_half',side:'right',playerId:ref};
  const complete=await preview(tools,[coverage],initial.previewId);
  const result=validateBoardReply(expand(tools,complete.previewId),input,tools,{requirePreview:true});
  assert.deepEqual(result.operations,[{...front,as:'front'},coverage]);
  const {play}=proposeEdit(input.board.play,result.operations);
  assert.equal(play.players.find(p=>p.label==='FS').id,play.routes[0].playerId);
});

test('a text-only turn can inspect a proposal but cannot submit changes or control a device',async () => {
  const data=starterWorkspace(), input=inputFor(data.plays[0],{editor:{data},instruction:'Read-only analysis'});
  let writes=0;
  const tools=createBoardTools(input,undefined,{execute(){writes++;}});
  await tools.run('read_board',{});
  await tools.run('read_editor',{});
  assert.ok((await tools.run('control_film',{command:{operation:'pause'}})).error);
  assert.equal(writes,0);
  const proposal=await preview(tools,[note('Trial')]);
  assert.throws(()=>validateBoardReply(expand(tools,proposal.previewId),input,tools,{requirePreview:true}),/Read-only/);
  const action=await tools.run('preview_actions',{actions:[{kind:'view_set',grid:true}]});
  assert.throws(()=>validateBoardReply(expand(tools,action.previewId,'editor'),input,tools,{requirePreview:true}),/Read-only/);
  assert.equal(validateBoardReply({kind:'clarify',message:'Which team?'},input,tools).kind,'clarify');
});

test('preview references are local, stable under repeat calls, and invalid after replacement or a failed extension',async () => {
  const input = inputFor();
  const tools = createBoardTools(input);
  await tools.run('read_board',{});
  const start = [note('first')];
  const first = await preview(tools,start);
  assert.ok(first.previewId);
  assert.equal((await preview(tools,start)).previewId,first.previewId);
  const borrowed = expand(tools,first.previewId).operations;
  borrowed[0].text = 'tampered';
  assert.deepEqual(expand(tools,first.previewId).operations,start);
  assert.throws(()=>expand(createBoardTools(input),first.previewId),/latest previewId/);
  const more = Array.from({length:19},(_,i)=>note('extra '+i));
  const latest = await preview(tools,more,first.previewId);
  assert.equal(latest.effects.length,20);
  assert.throws(()=>expand(tools,first.previewId),/latest previewId/);
  assert.equal(tools.getPreview(start),undefined);
  assert.match((await preview(tools,[note('too many')],latest.previewId)).error,/20 operations/);
  assert.throws(()=>expand(tools,latest.previewId),/latest previewId/);
  assert.match((await preview(tools,start,first.previewId)).error,/latest previewId/);
  assert.match((await tools.run('preview_edit',{operations:start,previewId:'p1'})).error,/extendPreviewId/);
});

test('legacy singular edits on both transports require a complete matching preview',async () => {
  const operation=note('Legacy');
  for (const text of [false,true]) {
    const reply=operation=>text ? {role:'assistant',textFallback:true,content:JSON.stringify({kind:'edit',operation})} : submit({kind:'edit',operation});
    const sequence=[call('read_board'),call('preview_edit',{operations:[operation]}),reply(note('Unseen')),reply(operation)];
    const result=await runBoardAssistant({runtime,input:inputFor(),callModel:async()=>sequence.shift()});
    assert.equal(result.repairs,1);
    assert.deepEqual(result.operations,[operation]);
  }
});

test('rejected preview references cannot smuggle extra edits, revive a stale group or end the same model response',async () => {
  for (const invalid of [
    id=>submit({kind:'edit',previewId:id,operations:[note('extra')]}),
    id=>submit({kind:'edit',previewId:id,operation:note('extra')}),
    id=>submit({kind:'edit',previewId:id},{extra:true}),
    id=>({role:'assistant',textFallback:true,content:JSON.stringify({kind:'edit',previewId:id,actions:[]})}),
    ()=>({role:'assistant',textFallback:true,content:JSON.stringify({kind:'edit',operation:note('confirmed'),extra:true})}),
    ()=>submit({kind:'edit',operation:note('confirmed'),operations:null}),
    () => submit({kind:'edit',previewId:'fabricated'}),
    () => submit({kind:'editor',previewId:'p1'}),
    () => ({role:'assistant',content:null,tool_calls:[
      ...call('preview_edit',{operations:[note('replace')]}).tool_calls,
      ...submit({kind:'edit',previewId:'p1'}).tool_calls,
    ]}),
  ]) {
    let step=0;
    const result = await runBoardAssistant({runtime,input:inputFor(),callModel:async messages=>{
      if (++step===1) return call('read_board');
      if (step===2) return call('preview_edit',{operations:[note('confirmed')]});
      if (step===3) return invalid(evidence(messages).previewId);
      assert.match(messages.at(-1).content,/rejected/i);
      return submit({kind:'clarify',message:'Confirm the group.'});
    }});
    assert.equal(result.kind,'clarify');
    assert.equal(result.repairs,1);
    assert.equal(result.operations,undefined);
  }
});

test('workspace composition uses scoped action references and a size-specific catalog without executing anything',async () => {
  const data = starterWorkspace(), before = structuredClone(data);
  const input = inputFor(data.plays[0],{editor:{data},instruction:'Build a seven-a-side practice card'});
  const create = {kind:'play_create',book:'defense',count:7,title:'Seven',formation:'2-2-3'};
  const save = {kind:'formation_save',name:'Seven package'};
  let step=0;
  const result=await runBoardAssistant({runtime,input,callModel:async messages=>{
    if (++step===1) return call('read_editor');
    if (step===2) return call('get_command_schema',{command:'play_create',count:7,book:'defense'});
    const current = evidence(messages);
    assert.equal(current.error,undefined);
    if (step===3) {
      assert.equal(current.catalog.side,'defense');
      assert.equal(current.catalog.count,7);
      assert.ok(current.catalog.presets.includes('2–2–3'));
      return call('preview_actions',{actions:[create]});
    }
    assert.match(current.previewId,/^a/);
    assert.equal(current.lane,'workspace');
    if (step===4) return call('preview_actions',{extendPreviewId:current.previewId,actions:[save]});
    assert.equal(current.changes.length,2);
    return submit({kind:'editor',previewId:current.previewId});
  }});
  assert.equal(result.kind,'editor');
  assert.deepEqual(result.actions,[create,save]);
  assert.equal('previewId' in result,false);
  assert.deepEqual(data,before);
});

test('a pending edit allows an accidental navigation preview to be corrected once, then returns a clear device notice',async () => {
  const data=starterWorkspace(), board={...data.plays[0],source:'staged'};
  const input=inputFor(board,{instruction:'Compare these two plays.',editor:{data}});
  const change = call('preview_actions',{actions:[{kind:'play_select',playId:data.plays[1].id}]});
  for (const repeat of [false,true]) {
    const steps=[call('read_editor'),change,...(repeat ? [change] : [call('read_board'),submit({kind:'answer',message:'Two plays.'})])];
    const result=await runBoardAssistant({runtime,input,callModel:async()=>steps.shift()});
    assert.equal(result.kind,'answer');
    assert.match(result.message,repeat ? /Apply or discard/ : /Two plays/);
    assert.equal(result.repairs,1);
    assert.equal(steps.length,0);
  }
});

test('editor references cannot cross kinds, mix execution lanes or override a pending-film decision',async () => {
  const data = starterWorkspace(), board = {...data.plays[0],source:'staged'};
  const tools=createBoardTools(inputFor(board,{editor:{data}}));
  await tools.run('read_editor',{});
  await tools.run('read_board',{});
  const actions = [{kind:'view_set',grid:false}];
  const first = await tools.run('preview_actions',{actions});
  assert.deepEqual(expand(tools,first.previewId,'editor').actions,actions);
  assert.throws(()=>expand(tools,first.previewId,'edit'),/latest previewId/);
  assert.throws(()=>tools.expandPreview({kind:'editor',previewId:first.previewId,actions}),/Invalid result/);
  const bad = await tools.run('preview_actions',{extendPreviewId:first.previewId,actions:[{kind:'print_request',scope:'current',layout:'playbook'}]});
  assert.match(bad.error,/mix/);
  assert.throws(()=>expand(tools,first.previewId,'editor'),/latest previewId/);
  const active = await preview(tools,[note('next')]);
  assert.throws(()=>expand(tools,active.previewId,'editor'),/latest previewId/);
  assert.match((await tools.run('preview_actions',{actions,extendPreviewId:active.previewId})).error,/latest previewId/);
  const fresh = await tools.run('preview_actions',{actions});
  const pending = await tools.run('preview_actions',{actions:[{kind:'playback_set',playing:true}]});
  assert.equal(pending.code,'FILM_PREVIEW_PENDING');
  assert.equal(pending.previewId,undefined);
  assert.throws(()=>expand(tools,fresh.previewId,'editor'),/latest previewId/);
  for (const action of [{kind:'play_select',playId:data.plays[1].id},{kind:'history_action',action:'undo'},{kind:'draft_action',action:'finish'}]) {
    const blocked = await tools.run('preview_actions',{actions:[action]});
    assert.equal(blocked.code,'PENDING_EDIT');
    assert.equal(blocked.previewId,undefined);
  }
});

test('a newer diagram preview wins even if an older asynchronous action finishes later',async () => {
  const data=starterWorkspace(), tools=createBoardTools(inputFor(data.plays[0],{editor:{data}}));
  await tools.run('read_editor',{});
  await tools.run('read_board',{});
  const pending=tools.run('preview_actions',{actions:[{kind:'view_set',grid:true}]});
  const latest=await preview(tools,[note('current')]);
  assert.match((await pending).error,/latest previewId/);
  assert.deepEqual(expand(tools,latest.previewId).operations,[note('current')]);
});

test('every transport exposes the full operation schema just once and text fallback expands the same preview',async () => {
  let step=0;
  const operations=[note('Keep this text')];
  const result=await runBoardAssistant({runtime,input:inputFor(),callModel:async (messages,tools)=>{
    if (++step===1) {
      for (const protocol of ['openai','responses','anthropic']) {
        const config = {protocol,provider:protocol==='anthropic'?'anthropic':'openai',model:'test'};
        const {body} = buildModelRequest(config,messages,{tools});
        const schemas = body.tools.map(raw=>raw.function || raw);
        const schema = name => {const tool=schemas.find(item=>item.name===name);return tool.parameters || tool.input_schema;};
        for (const kind of ['edit','editor']) {
          const branches = schema('submit_result').properties.result.oneOf.filter(option=>option.properties.kind.const===kind);
          assert.equal(branches.length,1);
          assert.ok(branches[0].properties.previewId);
          assert.equal(branches[0].properties.operations,undefined);
          assert.equal(branches[0].properties.actions,undefined);
        }
        assert.deepEqual(schema('preview_edit').properties.operations,previewEditTool.function.parameters.properties.operations);
        assert.ok(schema('preview_edit').properties.extendPreviewId);
      }
      assert.ok(submitResultTool.function.parameters.properties.result.oneOf.some(option=>option.properties.operations));
      return call('read_board');
    }
    if (step===2) return call('preview_edit',{operations});
    return {role:'assistant',textFallback:true,content:JSON.stringify({kind:'edit',previewId:evidence(messages).previewId})};
  }});
  assert.deepEqual(result.operations,operations);
  assert.equal(result.submission,'text');
});

test('three distinct problems can be corrected but the same invalid operation or a fourth problem stops the loop',async () => {
  const mistakes = [
    call('read_board'),
    call('preview_edit',{operations:[{kind:'zone',preset:'invalid',side:'left'}]}),
    call('preview_edit',{operations:[{kind:'move_player',playerId:'unknown',dxYards:2}]}),
    call('preview_edit',{operations:[{kind:'route',playerId:'unknown',concept:'go',depthYards:-1}]}),
  ];
  let sequence=[...mistakes,call('preview_edit',{operations:[note('valid')]})];
  const result=await runBoardAssistant({runtime,input:inputFor(),callModel:async messages=>
    sequence.shift() || submit({kind:'edit',previewId:evidence(messages).previewId})});
  assert.equal(result.kind,'edit');
  assert.equal(result.repairs,3);
  for (const queue of [[mistakes[0],mistakes[1],mistakes[1]],[...mistakes,submit({kind:'edit',previewId:'missing'})]]) {
    await assert.rejects(runBoardAssistant({runtime,input:inputFor(),callModel:async()=>queue.shift() || assert.fail('unexpected retry')}),/Invalid zone|latest previewId/);
    assert.equal(queue.length,0);
  }
});

test('repeated previews do not count as new evidence and the forced final call can reuse the last verified group',async () => {
  let step=0;
  const operations=[note('same')];
  const result=await runBoardAssistant({runtime,input:inputFor(),callModel:async (messages,_tools,_allowed,{forceSubmit})=>{
    assert.ok(++step<7);
    if (step===1) return call('read_board');
    if (forceSubmit) return submit({kind:'edit',previewId:evidence(messages).previewId});
    return call('preview_edit',{operations});
  }});
  assert.equal(result.modelCalls,6);
  assert.deepEqual(result.operations,operations);
});

test('changing a local prefix does not make identical formation previews count as progress',async () => {
  let step=0;
  const input=inputFor(makePlay(),{instruction:'Only simulate a 3-4 defense'});
  const result=await runBoardAssistant({runtime,input,callModel:async(messages,_tools,_allowed,{forceSubmit})=>{
    assert.ok(++step<7);
    if (step===1) return call('read_board');
    if (step>3) assert.match(evidence(messages).next,/Do not repeat/);
    if (forceSubmit) return submit({kind:'answer',message:'Three down linemen and four linebackers.'});
    return call('preview_edit',{operations:[{kind:'defense_formation',formation:'3-4',mode:'add',as:'variant'+step}]});
  }});
  assert.equal(result.modelCalls,6);
  assert.equal(result.kind,'answer');
});

test('a simulation answer requires a successful complete preview and a failed extension invalidates the earlier one',async()=>{
  const board=starterWorkspace().plays.find(p=>p.title.includes('Flood'));
  const input=inputFor(board,{instruction:'只试算，不修改原图。先添加3-4，再互换 Y 和 Z 的路线。只回复结论。'});
  const tools=createBoardTools(input);
  const answer={kind:'answer',message:'Y 跑直线'};
  const finish=()=>validateBoardReply(answer,input,tools,{requirePreview:true});
  await tools.run('read_board',{});
  assert.throws(finish,/simulate the entire/);
  const partial=await preview(tools,[{kind:'defense_formation',mode:'add',formation:'3-4'}]);
  assert.ok(partial.previewId);
  assert.deepEqual(partial.remaining.map(op=>op.kind),['route_exchange']);
  assert.equal(tools.trialMeasurements(),undefined);
  assert.throws(finish,/simulate the entire/);
  const {results}=await tools.run('resolve_players',{selectors:[{label:'Y'},{label:'Z'}]});
  const [playerId,otherPlayerId]=results.map(r=>r.candidates[0].id);
  const complete=await preview(tools,[{kind:'route_exchange',mode:'swap',playerId,otherPlayerId}],partial.previewId);
  assert.equal(complete.stepCount,2);
  assert.equal(complete.remaining,undefined);
  assert.match(complete.finalMeasurements,/Y.*Straight.*23\.5[\s\S]*Z.*13 yd.*right/);
  assert.equal(tools.trialMeasurements(),complete.finalMeasurements);
  assert.throws(()=>validateBoardReply({...answer,measurements:'invented'},input,tools));
  assert.equal(finish().message,answer.message);
  assert.throws(()=>validateBoardReply(expand(tools,complete.previewId),input,tools),/Read-only/);
  const rejected=await preview(tools,[{kind:'move_player',playerId:'missing',dyYards:1}],complete.previewId);
  assert.ok(rejected.error);
  assert.equal(tools.trialMeasurements(),undefined);
  assert.throws(finish,/simulate the entire/);
  assert.equal(validateBoardReply({kind:'clarify',message:'具体调整哪位球员？'},input,tools).kind,'clarify');
});

test('a complete mixed edit cannot terminate in an unrelated answer, search or handoff',async()=>{
  const board=starterWorkspace().plays.find(p=>p.title.includes('Flood'));
  const input=inputFor(board,{instruction:'添加防守阵型 3-4，然后互换 Y 和 Z 的路线'});
  const tools=createBoardTools(input);
  await tools.run('read_board',{});
  for (const value of [{kind:'answer',message:'Done.'},{kind:'handoff',message:'Review.',playId:board.id},
    {kind:'search',matches:[{id:'example',reason:'Reviewed'}]}])
    assert.throws(()=>validateBoardReply(value,input,tools),/previewId.*clarify/);
});

test('trial scope survives courtesy prefixes and disables both diagram writes and live playback',async()=>{
  const play=starterWorkspace().plays.find(p=>p.title.includes('Flood'));
  const id=label=>play.players.find(p=>p.label===label).id;
  const swap={kind:'route_exchange',mode:'swap',playerId:id('Y'),otherPlayerId:id('Z')};
  for (const instruction of ['请帮我试算，互换 Y 和 Z 的路线','帮我只模拟，互换 Y 和 Z 的路线。','我只想模拟一下，互换 Y 和 Z 的路线',
    '模拟一下，互换 Y 和 Z 的路线','能帮我试算一下，互换 Y 和 Z 的路线吗？','Please simulate swapping Y and Z routes.','Simulate: swap Y and Z routes.']) {
    const input=inputFor(play,{instruction});
    const tools=createBoardTools(input,undefined,{read:()=>({available:{play:true}}),execute(){assert.fail('A trial must never operate the film host.');}});
    await tools.run('read_board',{});
    await tools.run('resolve_players',{selectors:[{label:'Y'},{label:'Z'}]});
    assert.ok((await tools.run('control_film',{command:{operation:'play'}})).error,instruction);
    const group=await preview(tools,[swap]);
    assert.ok(group.previewId,group.error);
    assert.throws(()=>validateBoardReply(expand(tools,group.previewId),input,tools),/Read-only/,instruction);
    const answer={kind:'answer',message:'Y runs straight.',highlights:[]};
    assert.deepEqual(validateBoardReply(answer,input,tools),answer);
  }
});

test('mixed plans validate known commands on the corresponding intermediate diagram',async()=>{
  const board=starterWorkspace().plays.find(p=>p.title.includes('Flood'));
  const id=label=>board.players.find(p=>p.label===label).id;
  const swap={kind:'route_exchange',mode:'swap',playerId:id('H'),otherPlayerId:id('Y')};
  const add={kind:'route',playerId:id('H'),concept:'go',depthYards:10};
  const remove={kind:'remove_route',playerId:id('Z'),routeId:board.routes.find(r=>r.playerId===id('Z')).id};
  const copy={kind:'route_exchange',mode:'copy',playerId:id('Y'),otherPlayerId:id('Z')};
  for (const [instruction,first,second,wrong] of [
    ['给 H 新画一条纵深直线，再互换 H 和 Y 的路线，然后评估传球时机。',add,swap,{...swap,otherPlayerId:id('Z')}],
    ['先删除 Z 的主路线，再把 Y 的路线复制给 Z。',remove,copy,{...copy,playerId:id('X')}],
  ]) {
    const input=inputFor(board,{instruction});
    const tools=createBoardTools(input);
    await tools.run('read_board',{});
    await tools.run('resolve_players',{selectors:['H','Y','Z','X'].map(label=>({label}))});
    const canSubmit=group=>validateBoardReply(expand(tools,group.previewId),input,tools,{requirePreview:true});
    const partial=await preview(tools,[first]);
    assert.ok(partial.previewId,partial.error);
    assert.equal(partial.remaining[0].kind,'route_exchange');
    assert.throws(()=>canSubmit(partial));
    const complete=await preview(tools,[second],partial.previewId);
    assert.ok(complete.previewId,complete.error);
    assert.equal(complete.remaining,undefined);
    assert.deepEqual(canSubmit(complete).operations,[first,second]);
    const other=await preview(tools,[first,wrong]);
    assert.ok(other.error || other.remaining?.length);
    assert.throws(()=>validateBoardReply({kind:'edit',operations:[first,wrong]},input,tools));
  }
});

test('a free-form read-only plan must prove the requested front, defender, side, coverage family and swap',async()=>{
  const board=starterWorkspace().plays.find(p=>p.title.includes('Flood'));
  const instruction='只试算，不生成待应用修改。请在当前战术先试算增加 3-4 防守，再给新阵型右侧的安全卫布置右侧深区，最后互换 Y 和 Z 主路线，球员站位不动。用实际试算结果告诉我三组防守人数、右侧深区是谁，以及交换后谁跑直线。只返回文字结论。';
  const input=inputFor(board,{instruction,locale:'zh-CN'});
  const tools=createBoardTools(input);
  await tools.run('read_board',{});
  const {results}=await tools.run('resolve_players',{selectors:[{label:'Y'},{label:'Z'}]});
  const [playerId,otherPlayerId]=results.map(r=>r.candidates[0].id);
  const swap={kind:'route_exchange',mode:'swap',playerId,otherPlayerId};
  const add={kind:'defense_formation',mode:'add',formation:'3-4',as:'front'};
  const answer=()=>validateBoardReply({kind:'answer',message:'FS · Y'},input,tools,{requirePreview:true});
  assert.match((await preview(tools,[{...add,formation:'4-3'},swap])).error,/3.4/);
  assert.throws(answer,/simulate the entire/);
  const partial=await preview(tools,[add,swap]);
  assert.ok(partial.previewId,partial.error);
  assert.deepEqual(partial.remaining.map(step=>step.kind),['zone']);
  assert.throws(answer,/simulate the entire/);
  const ref=label=>partial.effects[0].bindings.find(p=>p.label===label).ref;
  const zone={kind:'zone',playerId:ref('FS'),side:'right',preset:'deep_half'};
  for (const replacement of [{side:'left'},{playerId:ref('SS')},{preset:'flat'},{playerId:undefined}]) {
    const candidate=await preview(tools,[add,{...zone,...replacement},swap]);
    assert.ok(candidate.error || candidate.remaining?.length);
    assert.throws(answer,/simulate the entire/);
  }
  for (const preset of ['deep_half','deep_third']) {
    const candidate=await preview(tools,[add,{...zone,preset},swap]);
    assert.equal(candidate.error,undefined);
    assert.equal(candidate.remaining,undefined);
    assert.match(candidate.finalMeasurements,/3 锋线、4 线卫、4 后卫[\s\S]*FS.*向右[\s\S]*Y.*直线/);
    assert.equal(answer().kind,'answer');
  }
});
