import test from 'node:test';
import assert from 'node:assert/strict';
import { Window } from 'happy-dom';
import { appendAnswer, changeText, coachAnswer, describeStep, readableText, traceStep } from '../web/assistant-display.js';
import en from '../web/locales/board-assistant.en.js';
import zh from '../web/locales/board-assistant.zh-CN.js';

test('readable answers keep tactical prose on both sides of provider data', () => {
  const prose = '4–3 防守，前移 2 码。\n"X": Run a post.\n"Y": Stay deep.';
  assert.equal(readableText(prose),prose);
  for (const dump of [
    JSON.stringify({effects:[{text:'A } nested " [',playerIds:['raw-id']}] }),
    JSON.stringify(['private-roster','private-annotation']),
    '\x60\x60\x60json\n{"payload":100}\n\x60\x60\x60',
    '[{"id":"raw-id"}]'
  ]) {
    const visible = readableText('先找 X。' + dump + '记得前移 2 码。');
    assert.match(visible,/先找 X。[\s\S]*记得前移 2 码。/);
    assert.doesNotMatch(visible,/raw-id|playerIds|payload|private-|json/);
  }
  assert.equal(readableText('X 先跑。\n{"summary":"nested","effects":[{"routes":['),'X 先跑。');
  assert.equal(readableText('{"truncated":"...', 'Try again'),'Try again');
  assert.equal(readableText('QB 需要 2.5s，Z 向右 11.73 码。'.repeat(60)).length, 'QB 需要 2.5s，Z 向右 11.73 码。'.repeat(60).length);
  assert.doesNotMatch(readableText('X 13ba7493-f417-4f29-9e18-2825b4d1b715 proposal-route-23 data:image/png;base64,abcdef'),/13ba|proposal-|data:image/);
});

test('the activity log describes only public steps in both languages', () => {
  const raw={name:'preview_edit',type:'tool',args:{operations:[{playerId:'raw'},{id:'raw2'}]},summary:'{"effects":[{"routes":['};
  const step=traceStep(raw);
  assert.equal(step.count,2);
  for (const lang of [en,zh]) {
    assert.match(describeStep(step,lang),/2/);
    for(const name of ['constructor','__proto__','toString','unknown_tool']) {
      assert.equal(describeStep(traceStep({type:'tool',name,args:{password:'secret'},summary:'private'}),lang),lang.steps.other);
    }
    const display=describeStep(traceStep({type:'tool',name:'resolve_players',args:{selectors:[{role:'X'},{name:'test-opaque-value'},{role:'Y'}]},summary:'{}'},'test-opaque-value'),lang);
    assert.match(display,/X.*Y/);
    assert.doesNotMatch(display,/opaque|role|name|resolve_/);
  }
  assert.deepEqual(Object.keys(en.steps).sort(),Object.keys(zh.steps).sort());
  assert.equal(raw.args.operations[0].playerId,'raw');
});

test('coaching answers drop abbreviated identifiers and translate command names without changing the evidence',()=>{
  const raw='Z（f032108c…0aca，右侧） · 25 码。命令就是 defense_formation（mode: add）。capabilities.assignsCoverage:false。';
  const output=coachAnswer(readableText(raw),'zh-CN');
  assert.match(output,/Z（右侧） · 25 码。添加防守阵型。仅布阵，不指定覆盖/);
  assert.doesNotMatch(output,/108c|mode|capabilities|_formation|false/);
  assert.equal(coachAnswer('X · 12 yd · Post, inside break.','en'),'X · 12 yd · Post, inside break.');
  assert.equal(coachAnswer('Y（ID：） · 右侧','zh-CN'),'Y · 右侧');
});

test('incremental previews count the whole verified plan, with bounded and localized retry steps',()=>{
  const trial=traceStep({type:'tool',name:'preview_edit',args:{operations:[{}]},previewCount:3});
  const players=traceStep({type:'tool',name:'resolve_players',args:{selectors:[{label:'Y'},{label:'Z'}]}});
  const check=traceStep({type:'validation_error',reason:'formation',retrying:true,error:'internal model text'});
  assert.equal(trial.count,3);
  assert.equal(players.subject,'Y · Z');
  assert.equal(traceStep({type:'tool',name:'preview_edit',args:{operations:[{}]},previewCount:900}).count,1);
  for (const lang of [zh,en]) {
    assert.equal(describeStep(check,lang),lang.checkSubjects.formation+' · '+lang.recheck);
    assert.equal(describeStep({...check,recovered:true},lang),lang.rechecked);
    assert.doesNotMatch(JSON.stringify(check),/internal/);
    assert.equal(describeStep({...check,reason:'constructor'},lang),lang.steps.validation);
  }
});

test('answers use real headings, lists and inline emphasis, never provider HTML', t => {
  const win=new Window(); t.after(()=>win.close());
  const root=win.document.body;
  appendAnswer(root,'### Timing\n**H** runs a \x60post\x60.\n- X outside\n- Z inside\n\n1. Read\n2. Throw\n<img src=x onerror=run()> <button data-ba="apply">bad</button>');
  assert.equal(root.querySelector('h4').textContent,'Timing');
  assert.equal(root.querySelector('strong').textContent,'H');
  assert.equal(root.querySelector('code').textContent,'post');
  assert.equal(root.querySelectorAll('ul li').length,2);
  assert.equal(root.querySelectorAll('ol li').length,2);
  assert.equal(root.querySelector('img,button'),null);
  assert.match(root.textContent,/onerror/);
});

test('tactical tables preserve row and column relationships, emphasis and literal pipes without rendering HTML', t=>{
  const win=new Window(); t.after(()=>win.close());
  const root=win.document.body;
  const answer=appendAnswer(root,[
    '## 传球时机','| 目标 | 触发条件 | QB 的选择 |','| :--- | :---: | ---: |',
    '| **X** | 角卫压住内侧 | 外切 \\| 边线 |','| H | 单高 | <img src=x> |',
    '然后读 Z。','','Player | Landmark','---|---','Y | **10 yd**','','Line with | no divider'
  ].join('\n'));
  assert.equal(answer.querySelectorAll('table').length,2);
  assert.equal(answer.querySelectorAll('table:first-of-type thead th[scope=col]').length,3);
  assert.equal(answer.querySelector('tbody th[scope=row] strong').textContent,'X');
  assert.equal(answer.querySelector('tbody tr td:last-child').textContent,'外切 | 边线');
  assert.equal(answer.querySelector('img'),null);
  assert.equal(answer.querySelector('table:last-of-type td strong').textContent,'10 yd');
  assert.match(answer.textContent,/然后读 Z。/);
  assert.match(answer.textContent,/Line with \| no divider/);
  assert.doesNotMatch(answer.textContent,/---/);
});

test('extra columns become labelled values in a narrow assistant, malformed tables stay readable',t=>{
  const win=new Window(); t.after(()=>win.close());
  const root=win.document.body;
  const answer=appendAnswer(root,'球员 | 路线 | 深度 | 说明\n---|---|---|---\nX | **Post** | 14 码 | 注意单高\nZ | Vertical | 20 码 | 拉开','ba-turn-answer');
  assert.equal(answer.querySelectorAll('dl').length,2);
  assert.equal(answer.querySelector('dd strong').textContent,'Post');
  for (const list of answer.querySelectorAll('dl')) assert.equal(list.querySelectorAll('dt').length,4);
  assert.equal(answer.querySelector('dl:last-of-type dd:last-child').textContent,'拉开');
  const plain=appendAnswer(root,'Use X | Z\n---|---\nOne option');
  assert.equal(plain.querySelector('table,dl'),null);
  assert.match(plain.textContent,/Use X \| Z.*One option/);
});

test('notes, dividers and nested drills are readable without raw Markdown punctuation',t=>{
  const win=new Window(); t.after(()=>win.close());
  const article=appendAnswer(win.document.body,'1. 观察安全卫\n   - 髋部\n   - 站位\n2. 观察角卫\n\n> **提示**：先出手。\n---\n结束');
  assert.equal(article.querySelectorAll('ol > li').length,2);
  assert.equal(article.querySelectorAll('ol > li:first-child > ul > li').length,2);
  assert.equal(article.querySelector('blockquote strong').textContent,'提示');
  assert.ok(article.querySelector('hr'));
  assert.doesNotMatch(article.textContent,/---|>/);
  assert.match(article.textContent,/先出手。.*结束/);
});

test('field directions use signed yards and preserve zero, fractions and ordinary prose',()=>{
  assert.match(changeText('X · 移动站位 · x 11.73 码 · y 0 码'),/X · 向右\s*11\.73 码$/);
  assert.match(changeText('Z · 移动站位 · x -11.73 码 · y -1 码'),/向左\s*11\.73 码.*后移\s*1 码/);
  assert.equal(changeText('Y · move · x 0 yd · y 0 yd'),'Y · Position unchanged');
  assert.equal(changeText('Y · move · x 2 yd · y 3.5 yd'),'Y · 2 yd right · 3.5 yd upfield');
  assert.equal(changeText('Move to x -3 yd. Then break.'),'Move to x -3 yd. Then break.');
});
