import test from 'node:test';
import assert from 'node:assert/strict';
import { starterWorkspace } from '../web/model.js';
import { editor } from './helpers/coach-film-editor.mjs';

function controls(f) {
  const dialogs = [], alerts = [];
  f.win.confirm = message => { dialogs.push(message); return false; };
  f.win.alert = message => { alerts.push(message); };
  const click = action => f.click('[data-ba="' + action + '"]');
  const type = (value, selector = '[data-ba-prompt]') => {
    const input = f.node(selector);
    input.value = value;
    f.emit(input, 'input');
  };
  click('open');
  return {click,type,dialogs,alerts};
}

test('canceling a desktop language change preserves a closed preview, message and session key in one prompt', async t => {
  const f = await editor(t, {locale:'zh-CN'});
  const {click,type,dialogs} = controls(f);
  const switchLanguage = () => f.change('#locale-select','en');
  const original = f.raw();
  type('添加防守阵型 3-4');
  click('send');
  await f.waitFor('[data-ba="apply"]');
  click('close');
  switchLanguage();
  assert.equal(dialogs.length,1);
  assert.match(dialogs[0],/未应用的预览/);
  assert.doesNotMatch(dialogs[0],/API Key|未发送/);
  assert.equal(f.node('#locale-select').value,'zh-CN');
  assert.equal(f.win.localStorage.getItem('playbook-studio.locale'),'zh-CN');

  click('open');
  type('稍后检查接球点');
  click('settings');
  type('test-memory-only','[data-ba-key]');
  click('done');
  click('close');
  switchLanguage();
  assert.equal(dialogs.length,2);
  assert.match(dialogs[1],/未应用的预览[\s\S]*未发送[\s\S]*API Key/);
  assert.doesNotMatch(dialogs[1],/test-memory-only|稍后检查接球点/);
  assert.doesNotMatch(f.win.localStorage.getItem('playbook-studio:model-connection:v1'),/test-memory-only/);
  click('open');
  assert.equal(f.node('[data-ba-prompt]').value,'稍后检查接球点');
  assert.equal(f.node('[data-ba-key]').value,'test-memory-only');
  assert.equal(f.node('[data-ba="apply"]').disabled,false);
  assert.ok(f.q('.assistant-preview'));
  assert.equal(f.raw(),original);
});

test('mobile language switching checks active work and drafts on other plays without reusing a stale draft', async t => {
  const seed = starterWorkspace();
  const f = await editor(t,{locale:'en',device:'iphone',seed});
  const {click,type,dialogs,alerts} = controls(f);
  const switchLanguage = () => f.action('switch-language');
  type('Add 3-4 defense');
  click('send');
  switchLanguage();
  assert.match(dialogs[0],/task will stop/);
  await f.waitFor('[data-ba="apply"]');
  click('apply');
  switchLanguage();
  assert.equal(dialogs.length,1);
  assert.match(alerts[0],/finish applying/);
  await f.waitFor('[data-ba="undo"]');
  type('A private draft');
  click('close');
  f.action('choose:'+seed.plays[1].id);
  switchLanguage();
  assert.match(dialogs[1],/unsent/);
  assert.doesNotMatch(dialogs[1],/preview|API key|A private draft/);

  f.action('choose:'+seed.plays[0].id);
  click('open');
  assert.equal(f.node('[data-ba-prompt]').value,'A private draft');
  type('');
  click('settings');
  type('unsaved-test-value','[data-ba-key]');
  switchLanguage();
  assert.equal(dialogs.length,3);
  assert.match(dialogs[2],/API key/);
  assert.doesNotMatch(dialogs[2],/unsent|unsaved-test-value/);
  assert.equal(f.node('#locale-select').value,'en');
});
