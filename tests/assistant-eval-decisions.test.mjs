import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { buildAssistantEdit } from '../web/assistant-edit.js';
import {
  assertEvaluationResult, evaluationPlay, loadEvaluationCases, runEvaluation, runEvaluationCase,
} from '../scripts/eval-board-assistant.mjs';

const decisions = await loadEvaluationCases('decisions');
const scenario = id => decisions.find(row=>row.id === id);
const add = formation => ({kind:'defense_formation',mode:'add',formation});
const swap = {kind:'route_exchange',mode:'swap',playerId:'y',otherPlayerId:'z'};
const execute = (before, operation) => buildAssistantEdit(before,[],operation).play;
const errors = (row, before, after, operation) =>
  assertEvaluationResult(row,{kind:'edit',operations:[operation]},{before,after});

test('the decision suite is additive, bilingual and separately runnable from the earlier 50 cases', async () => {
  const legacy = await loadEvaluationCases();
  const all = await loadEvaluationCases('all');
  assert.equal(legacy.length,50);
  assert.deepEqual(all,[...legacy,...decisions]);
  assert.equal(new Set(all.map(row=>row.id)).size,all.length);
  for (const category of ['formation','exchange','composition','clarification','inspection','personnel',
    'motion','coverage','pass','validation']) {
    for (const locale of ['zh-CN','en'])
      assert.ok(decisions.some(row=>row.category===category && row.locale===locale),category+' '+locale);
  }
  await assert.rejects(loadEvaluationCases('unknown'),/--suite/);
  await assert.rejects(runEvaluation(legacy,{offline:true}),/--suite decisions/);
});

test('offline mode uses the actual decision, staging and preview code without invoking any model or transport', async t => {
  let calls = 0;
  const unexpected = () => { calls++; throw Error('Offline evaluation cannot call a provider.'); };
  t.mock.method(globalThis,'fetch',unexpected);
  const report = await runEvaluation(decisions,{offline:true,invoke:unexpected,concurrency:3});
  assert.equal(calls,0);
  assert.equal(report.provider,'offline');
  assert.equal(report.providerCalls,0);
  assert.equal(report.modelCalls,0);
  assert.equal(report.passed,decisions.length,JSON.stringify(report.outcomes.filter(o=>!o.passed)));
  assert.deepEqual(report.outcomes.map(o=>o.id),decisions.map(c=>c.id));
  const turns = decisions.flatMap(row=>row.turns || [row]);
  assert.equal(report.checks.localTurns+report.checks.scriptedTurns,turns.length);
  assert.ok(report.checks.localTurns>=80 && report.checks.scriptedTurns>=6);
  assert.ok(report.checks.rejectedProbes>=54 && report.checks.deferredProbes>=13);
  assert.ok(report.checks.routeChoices>=8);
  assert.equal(report.timing.scope,'offline-evaluation');
  assert.equal(report.timing.concurrency,3);
  assert.ok(report.timing.elapsedMs>=0);
  assert.equal(report.durationMs,report.outcomes.reduce((sum,outcome)=>sum+outcome.durationMs,0));
  assert.deepEqual(report.outcomes.find(o=>o.id==='followup-report-swap-zh').turns.map(t=>t.result.kind),['answer','edit']);
  assert.deepEqual(report.outcomes.find(o=>o.id==='followup-report-missing-en').turns.map(t=>t.result.kind),['answer','clarify']);
  assert.deepEqual(report.provenance.fixtures.map(row=>row.file),['decisions.json']);
  const files = new Map(report.provenance.files.map(row=>[row.path,row.sha256]));
  assert.equal(files.size,report.provenance.files.length);
  for (const file of ['web/assistant-decision.js','web/assistant-film-intent.js','web/assistant-json.js',
    'web/play-validator.js','web/assistant-review.js','web/assistant-display.js','web/defense-impact.js','web/field-metrics.js',
    'web/assistant-language.js','web/assistant-route-report.js','web/defense-picker.js',
    'web/formation-layout.js','web/formation-commands.js','web/assistant-targets.js',
    'web/formation-operations.js','web/operation-bindings.js','web/route-exchange.js','web/assistant-draft.js',
    'web/defense-formation.js','web/editor-actions.js','web/editor-capabilities.js','scripts/eval-board-decisions.mjs']) {
    assert.match(files.get(file) || '',/^[a-f0-9]{64}$/,file);
  }
  const staged = report.outcomes.find(o=>o.id==='compound-staged-zh');
  assert.equal(staged.turns.length,4);
  assert.match(staged.turns[2].result.message,/待应用预览/);
  assert.match(staged.turns[2].result.message,/Y[^\n]*Post/);
  assert.match(staged.turns[2].result.message,/Z[^\n]*Out/);
});

test('the offline CLI honors case filters and emits a verifiable summary', () => {
  const output = execFileSync(process.execPath,[
    'scripts/eval-board-assistant.mjs','--offline','--case','compound-extend-en','--limit','1',
  ],{cwd:new URL('../',import.meta.url),encoding:'utf8',stdio:['ignore','pipe','pipe'],
    env:{PATH:process.env.PATH,SystemRoot:process.env.SystemRoot}});
  const result = JSON.parse(output);
  assert.equal(result.cases,1);
  assert.equal(result.passed,1);
  assert.equal(result.providerCalls,0);
  assert.equal(result.checks.scriptedTurns,1);
  assert.equal(result.timing.scope,'offline-evaluation');
  assert.equal(result.checks.rejectedProbes,3);
});

test('the evaluator rejects a wrong executed front, altered offense, added coverage and changed possession', () => {
  const row = scenario('front-34-zh');
  const before = evaluationPlay(row.setup);
  assert.deepEqual(errors(row,before,execute(before,add('3-4')),add('3-4')),[]);
  const wrong = execute(before,add('4-3'));
  wrong.players.find(p=>p.id==='y').x+=4;
  wrong.ball.receiverId='x';
  wrong.zones.push({id:'unsolicited'});
  const failures = errors(row,before,wrong,add('3-4')).join(' ');
  for (const failure of [/DL\/LB\/DB/,/offensive markers/,/possession/,/implicitly assigned coverage/])
    assert.match(failures,failure);
});

test('a claimed exchange fails when rendered cuts, untouched assignments or fixed landmarks disagree', () => {
  const row = scenario('exchange-yz-zh'), before = evaluationPlay(row.setup);
  const after = execute(before,swap);
  assert.deepEqual(errors(row,before,after,swap),[]);
  const y = after.routes.find(r=>r.playerId==='y');
  y.points.at(-1).x=y.points[0].x-2;
  after.routes = after.routes.filter(r=>r.id!=='option-y');
  assert.match(errors(row,before,after,swap).join(' '),/wrong direction/);
  assert.match(errors(row,before,after,swap).join(' '),/unrelated assignments/);
  const fixed = scenario('exchange-landmarks-en');
  assert.match(errors(fixed,before,execute(before,swap),{...swap,geometry:'landmarks'}).join(' '),/fixed landmarks/);
});

test('a correct final pass cannot mask a lost intermediate request, wrong clock or missed catch', async () => {
  const row = scenario('coach-pass-en'), before = evaluationPlay(row.setup);
  const operations = row.offline.batches.flat(), after = execute(before,operations);
  const failures = () => assertEvaluationResult(row,{kind:'edit',operations},{before,after}).join(' ');
  assert.equal(failures(),'');
  const lost = await runEvaluationCase({...row,offline:{...row.offline,remaining:[[],[]]}},{offline:true});
  assert.match(lost.turns[0].failures.join(' '),/remaining plan after preview 1/);
  after.ball.passAt += .5;
  assert.match(failures(),/pass clock/);
  after.ball.passAt -= .5;
  after.routes.find(r=>r.playerId==='y').delay = 4;
  assert.match(failures(),/animated catch/);
});

test('motion must run the requested way and connect to the actual assignment', async () => {
  const row = scenario('coach-motion-zh'), before = evaluationPlay(row.setup);
  const {result} = (await runEvaluationCase(row,{offline:true})).turns[0];
  const after = execute(before,result.operations);
  const failures = () => assertEvaluationResult(row,result,{before,after}).join(' ');
  assert.equal(failures(),'');
  after.routes.find(r=>r.kind==='motion').points.at(-1).x = 10;
  assert.match(failures(),/wrong way/);
  assert.match(failures(),/detached/);
});

test('coverage must stay bound to one defender with a single matching ellipse', () => {
  const row = scenario('coach-coverage-zh'), before = evaluationPlay(row.setup);
  const [op] = row.offline.batches.flat(), after = execute(before,op);
  const failures = () => errors(row,before,after,op).join(' ');
  assert.equal(failures(),'');
  after.zones.push({...after.zones[0],id:'duplicate'});
  assert.match(failures(),/duplicate/);
  after.zones.pop();
  after.zones[0].coverageRouteId = 'route-y';
  assert.match(failures(),/detached/);
});

test('a validation follow-up must inspect the pending play and highlight its actual issue', async () => {
  const row = scenario('coach-validation-zh'), base = evaluationPlay(row.setup);
  const {turns} = await runEvaluationCase(row,{offline:true});
  const staged = execute(base,turns[0].result.operations);
  const inspect = (before,changes={}) => assertEvaluationResult({...row,expect:row.turns[1].expect},
    {...turns[1].result,...changes},{before}).join(' ');
  assert.equal(inspect(staged),'');
  assert.match(inspect(base),/wrong receiver, time or target/);
  assert.match(inspect(staged,{highlights:['x']}),/warning targets/);
  assert.match(inspect(staged,{message:turns[3].result.message}),/early catch/);
});

test('invalid negative controls cannot pass by resolving nonexistent actors or rejecting the wrong phase', async () => {
  const check = async (at,operations,expected) => {
    const row = {...scenario('front-34-zh'),offline:{reject:[{at,operations}]}};
    const report = await runEvaluationCase(row,{offline:true});
    assert.equal(report.passed,false);
    assert.match(report.turns[0].failures.join(' '),expected);
  };
  await check('preview',[{...swap,playerId:'absent'}],/could not be resolved/);
  await check('preview',[add('3-4')],/produced a preview/);
  await check('submit',[add('3-4')],/was accepted/);
});

test('the original invocation protocol sees previous pending edits but no scripted answers', async () => {
  let turn = 0;
  const row = scenario('compound-staged-zh');
  const result = await runEvaluationCase(row,{invoke:async request=>{
    assert.ok(!('offline' in request) && !('expect' in request));
    assert.equal(request.board.source,turn ? 'staged' : 'committed');
    if (turn) {
      const lastEdit = request.previous.filter(entry=>entry.kind==='edit').at(-1);
      assert.equal(lastEdit.status,'pending');
      assert.equal(request.board.players.filter(p=>p.side==='defense').length,11);
    }
    switch (turn++) {
      case 0: return {kind:'edit',operations:[add('3-4')]};
      case 1: return {kind:'edit',operations:[swap]};
      case 2:
        assert.deepEqual(request.previous.at(-1).playerIds,['y','z']);
        assert.equal(request.board.routes.find(r=>r.playerId==='y').intent.concept,'post');
        return {kind:'answer',message:'Y Post / Z Out',highlights:['y','z']};
      default: return {kind:'edit',operations:[{...add('3-3-5'),mode:'reset'}]};
    }
  }});
  assert.equal(result.passed,true,JSON.stringify(result.turns.flatMap(t=>t.failures)));
  assert.equal(turn,4);
});

test('personnel checks bind the requested count, known IDs, and current board independently', () => {
  const row = scenario('count-lb-zh'), before = evaluationPlay(row.setup);
  const response = {kind:'answer',offlinePath:'local',message:'### 当前战术\n**线卫 3 人**\n锋线 4 人 · 防守球员 11 人',
    highlights:['avery','mike','sam'],playerIds:['mike','sam','avery']};
  const check = changes => assertEvaluationResult(row,{...response,...changes},{before}).join(' ');
  assert.equal(check({}),'');
  assert.match(check({message:'### 当前战术\n**线卫 4 人**\n防守后卫 3 人'}),/incorrect personnel count/);
  assert.match(check({message:'### 当前战术\n**线卫 13 人**'}),/incorrect personnel count/);
  assert.match(check({highlights:['avery','mike','fs']}),/wrong defenders/);
  assert.match(check({playerIds:['avery','avery','sam']}),/wrong defenders/);
  assert.match(check({message:response.message.replace('当前战术','待应用预览')}),/wrong source/);
  const unknown = scenario('count-unknown-zh');
  const failures = assertEvaluationResult(unknown,{...response,message:'已识别线卫 2 人',
    highlights:['avery','mike'],playerIds:['avery','mike']},{before:evaluationPlay(unknown.setup)});
  assert.match(failures.join(' '),/unclassified/);
});

test('only global read-only instructions suppress a valid exchange plan', async () => {
  for (const id of ['inspect-single-zh','inspect-pair-en']) {
    const row = scenario(id);
    const [control,...variants] = row.offline.reject;
    assert.ok(control.validFor && variants.every(probe=>probe.readOnly));
    const check = readOnly=>runEvaluationCase({...row,offline:{reject:[{...control,readOnly}]}},{offline:true});
    const denied = await check(variants[0].readOnly);
    assert.equal(denied.passed,true);
    // These phrasings only protect X. Failing this deliberately inverted
    // control proves the gate did not classify them as globally read-only.
    const allowed = await check(control.validFor);
    assert.equal(allowed.passed,false);
    assert.match(allowed.turns[0].failures.join(' '),/was accepted|Local action/);
  }
});

test('selection changes and contradictory history are not silently collapsed into one pair', async () => {
  for (const [id,actors] of [['pair-previous-zh',['y','z']],['pair-selected-en',['x','h']],
    ['pair-previous-second-zh',['x','h']]]) {
    const run = await runEvaluationCase(scenario(id),{offline:true});
    assert.equal(run.passed,true,id);
    const result = run.turns.at(-1).result;
    const [op] = result.operations;
    assert.deepEqual([op.playerId,op.otherPlayerId],actors);
    assert.equal(result.rejectedProbes,1);
  }
  const missing = await runEvaluationCase(scenario('pair-no-selection-zh'),{offline:true});
  assert.equal(missing.turns.at(-1).result.kind,'clarify');
});

test('a roster name, position group and literal label resolve against the same current selection', async () => {
  const run = (instruction,selected,expect) => runEvaluationCase({
    ...scenario('exchange-yz-zh'),setup:'quartet',locale:'en',instruction,selected,expect,offline:'local',
  },{offline:true});
  const named = await run('Swap Jordan and Z routes.',['x','h'],scenario('exchange-yz-zh').expect);
  assert.equal(named.passed,true);
  const ambiguous = await run('Swap WR and Z routes.',['x','h'],{kind:'clarify'});
  assert.equal(ambiguous.passed,true);
  const [choice] = ambiguous.turns;
  assert.deepEqual(choice.result.candidates.map(p=>p.id).sort(),['h','x']);
  assert.deepEqual(choice.result.resolvedIds,['z']);
  const selected = await run('Swap WR and Z routes.',['x','z'],
    {kind:'edit',operationCount:1,exchange:{mode:'swap',from:'x',to:'z'}});
  assert.equal(selected.passed,true,JSON.stringify(selected.turns[0].failures));
});

test('a choice must replay every possible pair with the same landmarks and an unambiguous label', async () => {
  const row = scenario('routes-choice-landmarks-en');
  const run = await runEvaluationCase(row,{offline:true});
  const result = run.turns[0].result;
  assert.equal(new Set(result.choices.map(c=>c.label)).size,4);
  assert.equal(new Set(result.choices.map(c=>c.routeChoice)).size,4);
  assert.deepEqual(result.verifiedChoices.map(c=>c.routes),row.expect.routeChoices);
  assert.ok(result.verifiedChoices.every(c=>c.geometry==='landmarks'));
  for (const corrupt of [
    list=>{ list[1] = list[0]; }, list=>{ list[2].geometry = 'relative'; }, list=>{ list.pop(); },
  ]) {
    const verifiedChoices = structuredClone(result.verifiedChoices);
    corrupt(verifiedChoices);
    const failures = assertEvaluationResult(row,{...result,verifiedChoices},{before:evaluationPlay(row.setup)});
    assert.match(failures.join(' '),/route choices/);
  }
});

test('two independent swaps must change both pairs on the same board exactly once', () => {
  const row = scenario('compound-two-swaps-en'), before = evaluationPlay(row.setup);
  const [first,second] = row.offline.batches.flat();
  const after = execute(before,[first,second]);
  const check = (operations,board=after) =>
    assertEvaluationResult(row,{kind:'edit',operations},{before,after:board}).join(' ');
  assert.equal(check([first,second]),'');
  assert.match(check([first,first]),/wrong players/);
  assert.match(check([first]),/exchange count/);
  assert.match(check([first,second],execute(before,first)),/concept or depth/);
});

test('fallback probes cannot mask a recognized local command or an invalid positive control', async () => {
  const row = scenario('front-34-zh');
  const trigger = offline => runEvaluationCase({...row,offline},{offline:true});
  const recognized = await trigger({defer:['添加 3-4 防守。']});
  assert.equal(recognized.passed,false);
  assert.match(recognized.turns[0].failures.join(' '),/full planner/);
  const invalid = await trigger({reject:[{at:'preview',operations:[add('4-3')],validFor:'添加 3-4 防守。'}]});
  assert.equal(invalid.passed,false);
});
