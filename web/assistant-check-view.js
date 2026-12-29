import { positionLabel } from './assistant-display.js';
import { rehearsalTimeLabel } from './assistant-review.js';

// A single imported route can have 199 stages. Build only one page of
// controls at a time, even when every stage needs its own list of opponents.
const pageSize = 6;

// State is keyed by the host's report identity. A repaint keeps the coach's
// selection, but a new preview cannot inherit old opponent IDs or warnings.
export function createCheckPanels({doc, pill, readable}) {
  const reports = new WeakMap();
  const state = handle => {
    if (!reports.has(handle)) reports.set(handle,{picks:new Map(),start:0});
    return reports.get(handle);
  };
  let saveOpen;
  function capture() {
    saveOpen?.();
    saveOpen = null;
  }
  // Only data crosses a play switch. Rebind selections to the *new* report's
  // objects after replay, and never substitute another player with the same label.
  function snapshot(handle) {
    const view = reports.get(handle);
    if (!view?.picks.size) return;
    const choices = [...view.picks].map(([row,id])=>[row.routeIds[0],row.contact,id]);
    return {diagram:view.diagram,choices};
  }
  function restore(handle,saved) {
    const play = handle.reviewPlay?.();
    if (!play || !handle.checks || JSON.stringify(play)!==saved.diagram) return false;
    const picks = new Map();
    for (const [route,index,id] of saved.choices) {
      const row = handle.checks.issues.find(r=>r.code==='block-target' && r.routeIds[0]===route && r.contact===index);
      if (!row || !play.players.some(player=>player.id===id)) return false;
      picks.set(row,id);
    }
    Object.assign(state(handle),{picks,diagram:saved.diagram,open:true});
    showSelection(handle);
    return true;
  }
  function showSelection(handle) {
    const view = reports.get(handle);
    if (!view?.picks.size) return false;
    const issues=handle.checks.issues;
    if (issues.slice(view.start,view.start+pageSize).some(row=>view.picks.has(row))) return false;
    const index=issues.findIndex(row=>view.picks.has(row));
    if (index<0) return false;
    view.start=Math.floor(index/pageSize)*pageSize;
    return true;
  }
  function render(handle, {play, preview, lang, en, busy, canEdit, ready, focus, adjust, onChange, onPage, onKeep}) {
    const {pass,issues} = handle.checks;
    const view = state(handle), picks = view.picks;
    const details = doc.createElement('details'), summary = doc.createElement('summary');
    details.className = 'ba-checks';
    details.id = 'ba-check-report';
    details.open = view.open ?? (!preview || !!issues.length);
    saveOpen = () => { view.open = details.open; };
    details.classList.toggle('ba-checks-warn',!!issues.length && !view.kept);
    const title = preview ? lang.checkTitle : lang.checkCurrent;
    summary.textContent = title+' · '+(view.kept ? lang.checkKept :
      issues.length ? lang.checkCount.replace('{count}',issues.length) : lang.checkClear);
    details.append(summary);
    const control = (action,text,fn,index) => {
      const b = pill(action,text,busy);
      if (index!==undefined) b.dataset.index = index;
      b.addEventListener('click',event=>{
        event.stopPropagation();
        if (b.isConnected && ready()) fn(b);
      });
      return b;
    };
    const actors = new Map(play.players.map(p=>[p.id,p]));
    const routes = new Map(play.routes.map(r=>[r.id,r]));
    function matchup(row,index) {
      const actor = actors.get(row.playerIds[0]), route = routes.get(row.routeIds[0]);
      if (!actor || !route) return;
      const assigned = new Set(route.blockTargets);
      for (const [other,id] of picks) if (other!==row && other.routeIds[0]===route.id) assigned.add(id);
      const targets = play.players.filter(p=>p.side!==actor.side && !assigned.has(p.id))
        .sort((a,b)=>a.x-b.x || a.y-b.y);
      if (!targets.length) return;
      const select = doc.createElement('select');
      select.disabled = busy;
      select.dataset.ba='check-choice';
      select.dataset.index=index;
      select.setAttribute('aria-label',readable(row.text));
      function option(value,text) {
        const o = doc.createElement('option');
        o.value=value; o.textContent=text; select.append(o);
      }
      option('',lang.checkChoose);
      for (const p of targets) option(p.id,readable(positionLabel(play.players,p,en)));
      select.value=picks.get(row) || '';
      select.addEventListener('change',event=>{
        event.stopPropagation();
        if (!select.isConnected || !ready()) return;
        if (select.value && targets.some(p=>p.id===select.value)) picks.set(row,select.value);
        else picks.delete(row);
        view.diagram = picks.size ? view.diagram ?? JSON.stringify(play) : undefined;
        view.kept = false;
        onChange();
      });
      return select;
    }
    function checkRow(row,index,isPass=false) {
      const item=doc.createElement('div'), text=doc.createElement('p');
      item.dataset.check = isPass?'pass':row.code;
      text.textContent = readable(row.text);
      item.append(text);
      if (row.playerIds.length && focus) {
        const caption = (isPass ? lang.checkCatch : lang.checkFocus)+' · '+rehearsalTimeLabel(row.time)+' s';
        item.append(control('check-focus',caption,b=>focus(row,b),index));
      }
      if (!isPass && canEdit) {
        if (row.code==='block-target' && handle.retarget) {
          const select = matchup(row,index);
          if (select) item.append(select);
          else {
            const note=doc.createElement('small');
            note.textContent=lang.checkNoOpponent;
            item.append(note);
          }
        } else {
          const b=control('check-adjust',lang.checkAdjust,()=>adjust(row),index);
          b.disabled ||= !!picks.size;
          item.append(b);
        }
      }
      details.append(item);
    }
    const end = Math.min(view.start+pageSize,issues.length);
    for (let i=view.start;i<end;i++) checkRow(issues[i],i);
    if (issues.length>pageSize) {
      const nav = doc.createElement('div'), range = doc.createElement('span');
      nav.className = 'ba-check-pages';
      range.textContent = (view.start+1)+'–'+end+' / '+issues.length;
      summary.setAttribute('aria-label',summary.textContent+' · '+range.textContent);
      const move = direction => { view.start+=direction*pageSize; onPage(); };
      const previous = control('check-prev',lang.checkPrev,()=>move(-1));
      const next = control('check-next',lang.checkNext,()=>move(1));
      previous.disabled ||= !view.start;
      next.disabled ||= end===issues.length;
      nav.append(previous,range,next);
      details.append(nav);
    }
    if (pass) checkRow(pass,issues.length,true);
    const note = doc.createElement('small');
    note.textContent = preview ? lang.checkNote : lang.checkReadOnly;
    details.append(note);
    if (preview && issues.length && !picks.size) details.append(control('check-keep',lang.checkKeep,()=>{
      view.kept=true;
      details.open=false;
      onKeep();
    }));
    return details;
  }
  return {
    render, capture, snapshot, restore, showSelection,
    kept:handle=>!!reports.get(handle)?.kept,
    selections:handle=>reports.get(handle)?.picks,
    reopen(handle) {
      capture();
      const view=state(handle);
      view.open=true;
      view.kept=false;
      view.start=0;
    },
  };
}
