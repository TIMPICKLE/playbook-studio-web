import test from 'node:test';
import assert from 'node:assert/strict';
import { Window } from 'happy-dom';
import { makePlay } from '../web/model.js';
import { openDefensePicker } from '../web/defense-picker.js';
import { getLocale, setLocale } from '../web/i18n.js';

function picker(t, count = 11) {
  const win = new Window();
  t.after(() => win.happyDOM.abort());
  const saved = makePlay({book:'defense', formation:count === 5 ? 'Flag 5 Man' : '3–4', count});
  const play = makePlay({count});
  const state = {
    scope:'one', play, blocked:'',
    formations:[
      {...saved, name:'Nickel', id:'named'},
      {...saved, name:'Strong "Left" & Roll', id:'two', players:[...saved.players, ...play.players]},
      {...play, name:'Offense', id:'other'},
      {...saved, name:'Wrong size', id:'mismatch', league:count === 5 ? 11 : 5},
    ],
  };
  const commits = [];
  const dialog = win.document.createElement('dialog');
  win.document.body.append(dialog);
  openDefensePicker({
    openModal(_title, body, footer) {
      dialog.innerHTML = body + footer;
      dialog.showModal();
      return dialog;
    },
    read:() => state,
    settings:{showNames:false},
    commit:next => commits.push(next),
  });
  const q = selector => dialog.querySelector(selector);
  const set = (selector,value,event='change') => {
    q(selector).value = value;
    q(selector).dispatchEvent(new win.Event(event,{bubbles:true}));
  };
  return {state,dialog,q,commits,apply:q('#defense-apply'),
    choose:name=>set('#defense-template',name),
    type:name=>set('#defense-groups',name,'input')};
}

for (const [count, formation] of [[5,'1-2-2'],[6,'1-2-3'],[7,'2-2-3'],[8,'3-1-4'],[9,'3-2-4'],[11,'3-3-5'],[12,'3-4-5']]) {
  test('numeric alignment is previewed and applied exactly once in ' + count + 'v' + count, t => {
    const {q,apply,type,commits,state} = picker(t,count);
    const before = structuredClone(state);
    q('[data-defense-method="groups"]').click();
    assert.equal(apply.disabled,true);
    type('4-7-8');
    assert.equal(q('#defense-groups').getAttribute('aria-invalid'),'true');
    assert.ok(q('.new-formation-preview').hidden);
    apply.click();
    type(formation);
    assert.equal(apply.disabled,false);
    assert.equal(q('#defense-groups').getAttribute('aria-invalid'),null);
    assert.equal(commits.length,0);
    const markers = [...q('.new-formation-preview').querySelectorAll('[data-player]')];
    assert.equal(markers.length,2 * count);
    assert.ok(markers.every(node => !node.hasAttribute('tabindex')));
    apply.click(); apply.click();
    assert.equal(commits.length,1);
    assert.deepEqual(commits[0].players.map(p => p.id), markers.map(node => node.dataset.player));
    assert.deepEqual(commits[0].players.filter(p => p.side === 'offense'),before.play.players);
    assert.equal(commits[0].players.filter(p => p.side === 'defense').length,count);
    assert.deepEqual(state,before);
  });
}

test('saved defense choices are scoped, escaped and independent from a same-named preset',t => {
  const {q,choose,commits,apply,state} = picker(t);
  assert.deepEqual([...q('#defense-template').options].filter(item => item.value.startsWith('saved:')).map(item => item.textContent),
    ['Nickel','Strong "Left" & Roll']);
  choose('Nickel');
  assert.match(q('#defense-status').textContent,/4.*2.*5/);
  choose('saved:named');
  assert.match(q('#defense-status').textContent,/Nickel.*(?:已保存|Saved)/);
  assert.doesNotMatch(q('#defense-status').textContent,/4.*2.*5/);
  apply.click();
  assert.deepEqual(commits[0].players.filter(p=>p.side==='defense').map(p=>p.label),state.formations[0].players.map(p=>p.label));
  assert.equal(commits[0].players[11].label,'LE');
});

for (const [reason,mutate] of [
  ['team switch', s=>{s.scope = 'two';}],
  ['permission loss', s=>{s.blocked = 'Read-only';}],
  ['newer edit', s=>{s.play.players[0].x++;}],
  ['updated template', s=>{s.formations[1].players[0].x++;}],
  ['removed template', s=>{s.formations.splice(1,1);}],
]) {
  test('a ' + reason + ' after preview blocks the write and keeps the dialog recoverable',t => {
    const previous = getLocale();
    setLocale('en',{persist:false});
    t.after(()=>setLocale(previous,{persist:false}));
    const {q,choose,commits,apply,state} = picker(t);
    choose('saved:two');
    assert.equal(apply.disabled,false);
    assert.equal(q('.new-formation-preview').querySelectorAll('[data-player]').length,22);
    mutate(state);
    apply.click();
    assert.equal(apply.disabled,true);
    assert.equal(commits.length,0);
    assert.match(q('#defense-status').textContent,/Read-only|Reopen/);
    assert.ok(q('#defense-template').disabled);
  });
}

test('an unreviewed value or a closed picker cannot submit a stale preview',t => {
  const {q,dialog,commits,apply} = picker(t);
  q('#defense-template').value='Dime';
  apply.click();
  assert.match(q('#defense-status').textContent,/Dime/);
  assert.equal(commits.length,0);
  dialog.close();
  apply.click();
  assert.equal(commits.length,0);
});
