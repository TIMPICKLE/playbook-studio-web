import test from 'node:test';
import assert from 'node:assert/strict';
import {starterWorkspace} from '../web/model.js';
import {prepareBatch} from '../web/import-batch.js';

test('vision copies preserve references without changing the originals',()=>{
  const data=starterWorkspace(), source=data.plays[0];
  const [a,b]=prepareBatch(data,[source,source],true);
  assert.notEqual(a.id,b.id);
  assert.notEqual(a.players[0].id,source.players[0].id);
  assert.ok(a.routes.every(r=>a.players.some(p=>p.id===r.playerId)));
  assert.throws(()=>prepareBatch(data,[],true));
  assert.throws(()=>prepareBatch({...data,plays:Array(500).fill(source)},[source],false));
  assert.throws(()=>prepareBatch({...data,extra:'中'.repeat(320000)},[source],true));
});
