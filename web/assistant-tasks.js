export { assistantReview } from './assistant-review.js';

// Only standalone commands qualify for a local edit. Questions and compound
// instructions need the normal assistant path.
export function isMirrorCommand(text) {
  return /^(?:(?:please )?mirror(?: (?:(?:this|the|current|the current) )?play)?|(?:请)?(?:左右)?镜像(?:一下)?(?:(?:当前|这个|本)?战术)?)[.!。！]?$/i.test(text.trim());
}

export function assistantTasks({play, selectedPlayerIds, title}, locale) {
  const en = locale === 'en';
  const players = play?.players || [], routes = play?.routes || [];
  const ids = new Set(selectedPlayerIds);
  const selected = players.filter(player => ids.has(player.id));
  const names = selected.map(player => player.label || player.id).join(en ? ', ' : '、');
  const multi = selected.length > 1;
  const count = selected.length ? routes.filter(route => selected.some(p => p.id === route.playerId)).length : routes.length;
  const units = (n, noun) => `${n} ${noun}${n === 1 ? '' : 's'}`;
  const target = names || play?.title || title || (en ? 'Current play' : '当前战术');
  const facts = names ? [names] : [play?.formation, en ? units(players.length,'player') : `${players.length} 名球员`];
  facts.push(en ? units(count,'route') : `${count} 条路线`);
  if (!names) facts.push(en ? units(play?.zones?.length || 0,'zone') : `${play?.zones?.length || 0} 个区域`);
  return {
    target, facts:facts.filter(Boolean).join(' · '),
    factsLabel:en ? 'Local facts' : '本地数据',
    mirror:en ? 'Mirror this play' : '镜像当前战术',
    analysis:en ? 'Professional analysis' : '专业战局分析',
    suggest:multi ? (en ? 'Check spacing' : '检查配合间距') : names ? (en ? 'Review assignment' : '检查球员职责') : (en ? 'Review play' : '复盘战术'),
    prompt:multi ? (en ? `Check spacing and timing between ${names}.` : `检查 ${names} 之间的间距和配合时机。`)
      : names ? (en ? `Explain the assignment and route for ${names}.` : `分析 ${names} 的职责和跑动路线。`)
      : (en ? `Review the formation and key reads for ${target}.` : `分析「${target}」的阵型和关键阅读点。`),
  };
}
