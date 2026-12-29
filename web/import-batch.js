import {uid, validatePlay} from './model.js';
import {getLocale} from './i18n.js';

function copyPlay(source) {
  // Normalize missing targets before changing namespaces. Otherwise an
  // unavailable ID becomes undefined and prevents the entire batch import.
  const play = validatePlay(source), players = new Map();
  play.id = uid();
  play.createdAt = new Date().toISOString();
  for (const player of play.players) {
    players.set(player.id, uid());
    player.id = players.get(player.id);
    delete player.rosterId;
  }
  const paths = new Map(play.routes.map(route => [route.id,uid()]));
  for (const item of [...play.zones, ...play.annotations]) item.id = uid();
  for (const zone of play.zones) if (zone.coverageRouteId) zone.coverageRouteId = paths.get(zone.coverageRouteId);
  for (const route of play.routes) {
    route.id = paths.get(route.id);
    route.playerId = players.get(route.playerId);
    if (route.blockTargets) route.blockTargets = route.blockTargets.map(id => id === null ? null : players.get(id));
  }
  for (const key of ['holderId','receiverId','unconfirmedHolderId']) if (play.ball[key]) play.ball[key] = players.get(play.ball[key]);
  return validatePlay(play);
}

export function prepareBatch(data, selected, cloud) {
  const en = getLocale() === 'en';
  if (!selected.length || data.plays.length + selected.length > 500) {
    throw Error(en ? 'Select at least one play, up to 500 per book.' : '请至少选择一套战术，每本最多 500 套。');
  }
  const copies = selected.map(copyPlay);
  const next = {...data, plays: [...data.plays, ...copies]};
  if (cloud && new TextEncoder().encode(JSON.stringify(next)).length > 949000) {
    throw Error(en ? 'Cloud limit exceeded. Select fewer plays or use another book.' : '超出云端容量，请减少选择或换用其他战术本。');
  }
  return copies;
}
