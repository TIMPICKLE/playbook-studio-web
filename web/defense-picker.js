import { lostBlockTargets } from './defense-impact.js';
import { t } from './i18n.js';
import { clone, escapeHTML as e, validatePlay } from './model.js';
import { getPlayLeague } from './game-formats.js';
import { formationCatalog } from './formation-layout.js';
import { applyUnitFormation } from './formation-operations.js';
import { fieldSVG, project } from './field.js';
import { SCRIMMAGE_Y } from './field-metrics.js';
import { morphPreviewField } from './motion.js';

export const defenseTitle = play => t(play.players.some(p => p.side === 'defense') ? 'editor.defense_reset' : 'editor.defense_add');

function replacementEffects(play, defenders, next) {
  const notes = [];
  if (defenders.size) {
    notes.push(t('editor.defense_replace', {count:defenders.size}));
    const routes = play.routes.filter(r => defenders.has(r.playerId)).length;
    const loss = lostBlockTargets(play,next);
    const links = loss.reduce((total,item) => total + item.count,0);
    const labels = play.players.filter(player => loss.some(item => item.playerId === player.id)).map(p => p.label);
    const zones = play.zones.length - next.zones.length;
    if (routes) notes.push(t('editor.defense_routes', {count:routes}));
    if (zones) notes.push(t('editor.defense_zones', {count:zones}));
    if (next.zones.length) notes.push(t('editor.defense_areas', {count:next.zones.length}));
    if (links) notes.push(t('editor.defense_targets', {count:links,players:labels.join(' / ')}));
    if ([play.ball.holderId, play.ball.unconfirmedHolderId, play.ball.receiverId].some(id => defenders.has(id)))
      notes.push(t('editor.defense_ball'));
  }
  if (play.players.some(p => p.side === 'offense')) notes.push(t('editor.defense_kept'));
  return notes.join(' ');
}

function previewAlignment(mount, play, settings) {
  const starts = {...play, routes:[], zones:[], annotations:[], ball:{}};
  morphPreviewField(mount, starts, fieldSVG(starts, {...settings,showNames:false}, {prefix:'defense-preview',thumbnail:true}));
  // Keep the line of scrimmage, the full formation and some breathing room.
  // Crop only unused depth so small screens can still distinguish the front.
  const ys = [...starts.players.map(p => project(p).y), project({x:50,y:SCRIMMAGE_Y}).y];
  const top = Math.max(0, Math.min(...ys) - 70), bottom = Math.min(800, Math.max(...ys) + 70);
  mount.querySelector('svg').setAttribute('viewBox', `0 ${top} 1000 ${bottom - top}`);
  const offense = new Set(starts.players.filter(p => p.side === 'offense').map(p => p.id));
  for (const node of mount.querySelectorAll('[data-player]')) {
    if (offense.has(node.dataset.player)) node.classList.add('defense-context');
    node.removeAttribute('tabindex');
  }
}

// The manual chooser uses the same compiler and reducer as an assistant edit.
// Keep the exact result pictured here and recheck its inputs before the one write.
export function openDefensePicker({openModal, read, settings, commit}) {
  const {scope, play, formations} = clone(read());
  const count = getPlayLeague(play), context = {side:'defense', count, formations};
  const {presets, saved} = formationCatalog(context);
  const defenders = new Set(play.players.filter(p => p.side === 'defense').map(p => p.id));
  const reset = !!defenders.size;
  const title = defenseTitle(play);
  const example = count === 5 ? '1-2-2' : count >= 11 ? `3-3-${count - 6}` : presets[0].replaceAll('–','-');
  const presetOptions = presets.map(name => `<option value="${e(name)}">${e(name)}</option>`).join('');
  const savedOptions = saved.map(row => `<option value="saved:${e(row.id)}">${e(row.name)}</option>`).join('');
  const dialog = openModal(title, `<div class="defense-picker">
    <div class="defense-method" role="group" aria-label="${t('editor.defense_method')}">
      <button type="button" data-defense-method="preset" aria-pressed="true">${t('editor.defense_pick')}</button>
      <button type="button" data-defense-method="groups" aria-pressed="false">${t('editor.defense_custom')}</button>
    </div>
    <label class="form-field"><span>${t('editor.defense_format',{count})}</span>
      <select id="defense-template">${saved.length
        ? `<optgroup label="${t('editor.defense_preset')}">${presetOptions}</optgroup><optgroup label="${t('editor.defense_saved')}">${savedOptions}</optgroup>`
        : presetOptions}</select></label>
    <label class="form-field" hidden><span>${t(count === 5 ? 'editor.defense_flag_group_label' : 'editor.defense_group_label', {count})}</span>
      <input id="defense-groups" maxlength="24" autocomplete="off" spellcheck="false" placeholder="${e(example)}" aria-describedby="defense-status"></label>
    <div id="defense-status" role="status" aria-atomic="true" tabindex="-1"></div>
    <p id="defense-effects"${reset ? ' class="has-replacement"' : ''}></p>
    <div class="new-formation-preview" inert aria-hidden="true"></div>
  </div>`, `<button type="button" class="button subtle" data-action="close-modal">${t('modal.cancel')}</button>
    <button type="button" class="button primary" id="defense-apply" aria-describedby="defense-effects" disabled>${title}</button>`);
  const find = selector => dialog.querySelector(selector);
  const template = find('#defense-template'), groups = find('#defense-groups');
  const preview = find('.new-formation-preview'), status = find('#defense-status'), apply = find('#defense-apply');
  const methods = [...dialog.querySelectorAll('[data-defense-method]')];
  let custom = false, ready;
  const choice = () => custom ? {formation:groups.value.trim()} : template.value.startsWith('saved:')
    ? {formationId:template.value.slice(6)} : {formation:template.value};
  function unavailable(message, error = true) {
    ready = null;
    apply.disabled = true;
    preview.hidden = true;
    status.textContent = message;
    status.classList.toggle('is-error', error);
    groups.setAttribute('aria-invalid', String(custom && error));
  }
  function show() {
    const spec = choice();
    const hint = t('editor.defense_group_error', {count,example});
    if (custom && !spec.formation) return unavailable(hint, false);
    let layout, next;
    try {
      next = clone(play);
      layout = applyUnitFormation(next, spec, {...context, reset});
      next = validatePlay(next);
    } catch {
      return unavailable(custom ? hint : t('editor.defense_missing'));
    }
    const summary = layout.groups
      ? t('editor.defense_group_summary',{line:layout.groups[0],backers:layout.groups[1],backs:layout.groups[2]})
      : t('editor.defense_count',{count});
    status.classList.remove('is-error');
    status.textContent = [layout.name, layout.source === 'saved' && t('editor.defense_saved'), summary].filter(Boolean).join(' · ');
    groups.removeAttribute('aria-invalid');
    dialog.querySelector('#defense-effects').textContent = replacementEffects(play, defenders, next);
    previewAlignment(preview, next, settings);
    preview.hidden = false;
    ready = {spec, next, name:layout.name};
    apply.disabled = false;
  }
  for (const button of methods) button.addEventListener('click', () => {
    custom = button.dataset.defenseMethod === 'groups';
    for (const item of methods) item.setAttribute('aria-pressed', String(item === button));
    template.closest('label').hidden = custom;
    groups.closest('label').hidden = !custom;
    show();
    (custom ? groups : template).focus();
  });
  template.addEventListener('change', show);
  groups.addEventListener('compositionstart', () => { apply.disabled = true; });
  groups.addEventListener('input', event => { if (!event.isComposing) show(); });
  groups.addEventListener('compositionend', show);
  apply.addEventListener('click', () => {
    if (!ready || !dialog.open || !dialog.isConnected) return;
    if (JSON.stringify(ready.spec) !== JSON.stringify(choice())) return show();
    const latest = read(), {formationId} = ready.spec;
    const source = items => JSON.stringify(items.find(item => item.id === formationId));
    if (latest.blocked || latest.scope !== scope || JSON.stringify(latest.play) !== JSON.stringify(play) ||
        (formationId && source(latest.formations) !== source(formations))) {
      unavailable(latest.blocked || t('editor.formation_outdated'));
      for (const control of [template, groups, ...methods]) control.disabled = true;
      status.focus();
      return;
    }
    apply.disabled = true;
    commit(ready.next, ready.name, reset);
  });
  show();
}
