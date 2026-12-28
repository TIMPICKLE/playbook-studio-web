import { isEditIntent, isReadOnlyRequest, requestedChanges } from './assistant-language.js';
import { pendingFilmDecision, validateFilmCommand } from './coach-film-commands.js';

// Ordinary transport and lesson navigation remain available to the model.
// Writing a personal lesson, discarding a draft or revealing a teacher's
// answer needs a matching request from the coach in this turn.
const topic = /课件|停点|停帧|备课|提问|问题|答案|出题|改题|题目|第[一二三123]题|取消编辑|\b(?:lessons?|stops?|questions?|answers?|quiz|editing|freeze[ -]frames?)\b/iu;
const otherTarget = /战术本|阵型|球员|路线|战术图|\b(?:playbook|formation|player|route|diagram)s?\b/i;
const nonAction = /不要|不许|不用|无需|(?<!分)别|请勿|禁止|不再|不保存|如果|假如|怎样|怎么|如何|是否|有没有|为什么|哪里|在哪|解释|介绍|保存了|保存过|自动保存|\b(?:not|never|without|don['’]t|how|why|where|what if|if I|should I|can I|explain|describe)\b/i;
const requests = {
  save: /保存|存(?:下|档|盘|到|入|起来|一下)|写入本机|\b(?:save|store|persist|back up)\b/i,
  load: /载入|加载|读入|恢复|还原|调出|读回来|读取(?:本机|已存)|\b(?:load|reload|restore|retrieve|bring back)\b/i,
  add: /留(?:下)?(?:[一两二三123个]|停点|问题)|记录|写|出题|添加|新增|准备|设(?:置|计)|创建|新建|做|保存[一两二三123]个|\b(?:draft|create|add|write|capture|prepare|record)\b/i,
  update: /改|编辑|调整|重写|更新|补充|填写|\b(?:update|change|edit|revise|rewrite|amend)\b/i,
  replace: /改|替换|更换|调整|重新|换到|移到|\b(?:replace|change|adjust|move|retime)\b/i,
  remove: /删|移除|去掉|清除|\b(?:remove|delete|drop|erase)\b/i,
  cancel: /取消|放弃|退出编辑|\b(?:cancel|discard|stop editing)\b/i,
  reveal: /揭晓|揭示|公开|展示|显示|公布|亮出|\b(?:reveal|show|unhide|display)\b/i,
  privateReview: /私阅|审阅|查阅|查看|检查|核对|读取|复核|\b(?:review|read|check|inspect)\b/i,
};

function stopIndices(text) {
  const ordinals = {一:0,二:1,三:2,first:0,second:1,third:2};
  const targets = text.matchAll(/第\s*([零一二三四五六七八九十百\d]+)\s*个?\s*(?:停点|问题|题)|\b(first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|\d+(?:st|nd|rd|th))\s+(?:stop|question)\b|\b(?:stop|question)\s*#?\s*(\d+)\b/gi);
  // Keep an unsupported ordinal distinct from an omitted target. There
  // are three stops, so "delete the fourth stop" must never delete #1.
  return new Set([...targets].map(match=>{
    const value=(match[1] || match[2] || match[3]).toLowerCase();
    return ordinals[value] ?? (Number.parseInt(value,10)-1);
  }));
}

function lessonPolicy(instruction) {
  const text = instruction.normalize('NFKC').replace(/“[^”]*”|「[^」]*」|"[^"]*"|\x60[^\x60]*\x60/g,'')
    .replace(/已(?:经)?保存(?:的)?/g,'已存');
  const permitted = new Set(), targets = new Map();
  let lesson = false;
  for (const part of text.split(/[，,。.!:;；\n]|(?<=\?)|然后|再(?=保存|载入)|\b(?:then|and|but)\b/i)) {
    if (otherTarget.test(part)) { lesson = false; continue; }
    if (nonAction.test(part)) continue;
    if (part.endsWith('?') && !/请|帮我|麻烦|能否|能不能|\b(?:please|(?:could|can|would) you)\b/i.test(part)) continue;
    if (topic.test(part)) lesson = true;
    if (!lesson) continue;
    for (const [action, pattern] of Object.entries(requests)) {
      if (!pattern.test(part)) continue;
      if (action === 'privateReview' && !/答案|\banswers?\b/i.test(part)) continue;
      if (action === 'reveal' && !/答案|揭晓|揭示|\banswers?\b/i.test(part)) continue;
      if (action === 'remove' && /答案|\banswers?\b/i.test(part)) continue;
      if (action === 'update' && requests.cancel.test(part)) continue;
      permitted.add(action);
      const requested = stopIndices(part);
      if (requested.size) targets.set(action,new Set([...(targets.get(action) || []),...requested]));
    }
  }
  const indices = stopIndices(text);
  const index = indices.size===1 ? [...indices][0] : undefined;
  const invalidIndex = [...indices].some(i=>!Number.isInteger(i) || i<0 || i>2);
  const currentStop = !indices.size && ['update','replace','remove','reveal','privateReview'].some(a=>permitted.has(a))
    && /(?:当前|选中|这)(?:的|这个|一个|个|道)?(?:停点|问题|题)|\b(?:current|selected|this) (?:stop|question)\b/i.test(text);
  const confirmable = lesson && !nonAction.test(text) && !otherTarget.test(text)
    && !/[?]|查看|检查|看看|看一下|\b(?:read|inspect|review|check|show|list)\b/i.test(text);
  return {permitted,targets,index,invalidIndex,currentStop,confirmable};
}

// A device call takes effect immediately. Do not let a playback receipt stand
// in for a diagram edit. Preserve mixed requests and ordinary film navigation.
function diagramOnly(input) {
  const text = input.instruction.normalize('NFKC');
  if (topic.test(text) || /播放|讲解|演练|回放|重播|演示|定格|聚焦|焦点|镜头|暂停|快进|倒回|倍速|慢放|动画|\b(?:film|playback|play (?:it|this|the)|rehears\w*|replay|pause|seek|frame|freeze|focus|pin|watch|animation|slow motion)\b/i.test(text)) return false;
  const {decisions} = requestedChanges(text,{play:input.board.play || input.board,formations:input.editor?.data?.formations});
  if (decisions.some(x=>x.kind==='playback')) return false;
  if (decisions.some(x=>isEditIntent(x) || ['chooseDefense','ambiguousFormation'].includes(x.kind))) return true;
  // Free-form moves are planned by the model. Require a distance or a
  // specific diagram object so that "move forward two seconds" still works.
  return /(?:移动|平移|左移|右移|前移|后移|挪|移到|移至|向左|向右|往左|往右).{0,48}码|\b(?:move|shift|reposition|slide|drag)\b.{0,60}\b(?:yards?|yds?)\b/i.test(text)
    || /(?:修改|调整|清空|互换|删除|添加|画出).{0,40}(?:路线|站位|阵型)|\b(?:change|edit|swap|add|remove|delete|draw)\b.{0,50}\b(?:routes?|positions?|formations?)\b/i.test(text);
}

// Run the same check locally, in the Worker, and at the browser relay before
// touching the room. Neither model arguments nor a relay response can grant it.
export function createRequestedFilmExecutor(input, film) {
  const {permitted,targets,index,invalidIndex,currentStop,confirmable} = lessonPolicy(input.instruction);
  const created = new Set();
  let revision, editOnly, selectedIndex;
  const blocked = (details, reason) => {
    const message = reason || (input.locale === 'en'
      ? 'I skipped that film action. Please name the action, for example “Save my lesson” or “Review the teacher answer privately”.'
      : '未执行这项讲解操作。请明确说明要做什么，例如“保存本机课件”或“私阅参考答案”。');
    throw Object.assign(new Error(message),{code:'FILM_CONFIRM_REQUIRED',details});
  };
  return async raw => {
    const command = validateFilmCommand(raw);
    if (input.designDraft || isReadOnlyRequest(input.instruction)) blocked();
    if (input.board.source === 'staged' && !['state','capabilities'].includes(command.operation)) {
      const {code,error,details} = pendingFilmDecision(input.locale);
      throw Object.assign(new Error(error),{code,details});
    }
    if (!['state','capabilities'].includes(command.operation) && (editOnly ??= diagramOnly(input)))
      blocked(null,input.locale === 'en'
        ? 'You requested a diagram edit. I left the diagram and playback unchanged. Please retry the edit.'
        : '你要求修改战术图，这次误选了演练操作。战术图和播放状态均未改变，请重试。');
    if (invalidIndex && command.operation==='lesson' && (command.action!=='state' || command.includeAnswers))
      blocked(null,input.locale === 'en' ? 'A lesson can have up to three stops. Please choose stop 1, 2 or 3.'
        : '每份课件最多 3 个停点，请指定第 1、2 或 3 个停点。');
    let initial;
    if (currentStop && command.operation==='lesson' && selectedIndex==null) {
      initial = await film.read();
      if (!Number.isInteger(initial?.lesson?.selectedIndex)) blocked(null,input.locale === 'en'
        ? 'Select a lesson stop first.' : '请先选中一个课件停点。');
      selectedIndex = initial.lesson.selectedIndex;
      revision = initial.lesson.contentRevision;
    }
    // Hiding a panel clears its form. Closing the room disposes the entire
    // in-memory lesson, including any stops that were never saved.
    const closing = command.operation === 'close' || command.action === 'close';
    const writing = ['add','update','replace','save','remove','cancel','load'].includes(command.action);
    if (closing || command.action === 'load' || ((writing || command.includeAnswers || command.action==='reveal') && revision != null)) {
      const state = initial || await film.read();
      if (!state || state.error) blocked();
      const lesson = state.lesson;
      if (revision != null && lesson?.contentRevision !== revision) blocked(null,input.locale === 'en'
        ? 'The lesson changed. Please request the action again.' : '课件已发生变化，已保留最新内容，请重新发起操作。');
      if (lesson?.busy || (lesson?.drafting && command.action!=='cancel')) blocked(null,input.locale === 'en'
        ? 'Finish editing or saving the current stop first.' : '请先完成正在编辑或保存的停点。');
      if (command.operation === 'close' && lesson?.dirty) blocked({action:'close'},input.locale === 'en'
        ? 'I kept the film room open to protect your unsaved lesson.' : '课件尚未保存，已保留讲解台和草稿。');
      if (command.action === 'load' && lesson?.dirty) blocked({action:'load'});
    }
    if (command.operation !== 'lesson') return film.execute(command);
    const action = command.includeAnswers ? 'privateReview' : command.action;
    // The coach may ask for a new lesson in one turn. Refining a just-created
    // stop is allowed, while the same request cannot overwrite older stops.
    const drafting = ['update','replace'].includes(action) && created.has(command.index);
    const target = index ?? selectedIndex;
    const scope = targets.get(action) || (target == null ? null : new Set([target]));
    if (scope && ['update','replace','remove','reveal','hide','select','revisit'].includes(action)) {
      if (command.index == null && scope.size===1) command.index = [...scope][0];
      if (!scope.has(command.index)) blocked();
    }
    if (Object.hasOwn(requests,action) && !permitted.has(action) && !drafting) {
      if (confirmable && !permitted.size && ['save','load','remove'].includes(action)) blocked({action,index});
      blocked();
    }
    const receipt = await film.execute(command);
    if (!receipt?.error) {
      if (writing && Number.isInteger(receipt?.lesson?.contentRevision)) revision = receipt.lesson.contentRevision;
      if (action === 'add' && Number.isInteger(receipt?.lesson?.selectedIndex)) created.add(receipt.lesson.selectedIndex);
      if (['remove','load'].includes(action)) created.clear();
      if (['save','load','remove','cancel'].includes(action)) permitted.delete(action);
      // The teacher command returns every answer. A request for a specific
      // question grants only that answer, never unrelated live-frame readings.
      if (action === 'privateReview' && scope && receipt?.lesson?.stops) {
        const stops = receipt.lesson.stops.map(({answer,...stop},i)=>scope.has(i) ? {...stop,answer} : stop);
        return {open:receipt.open,source:receipt.source,playId:receipt.playId,lesson:{...receipt.lesson,stops}};
      }
    }
    return receipt;
  };
}

// A confirmation is a local, single-use continuation. Reconstruct a narrow
// command in the browser instead of trusting a remote command or lesson body.
export async function withFilmConfirmation(input, film, result, signal) {
  if (result?.kind !== 'error' || result.code !== 'FILM_CONFIRM_REQUIRED' || !film
    || input.designDraft || input.board.source !== 'committed' || isReadOnlyRequest(input.instruction)) return result;
  const action = result.receipt?.details?.action;
  if (!['save','load','remove','close'].includes(action)) return result;
  const {permitted,index,invalidIndex,confirmable} = lessonPolicy(input.instruction);
  if (invalidIndex) return result;
  const requestedLoad = action === 'load' && permitted.has('load');
  if (action === 'close') {
    if (nonAction.test(input.instruction) || !/(?:退出|关闭|离开)(?:教练)?讲解|返回编辑器|\b(?:(?:close|exit|leave) (?:the )?(?:coach )?(?:film|room)|return to (?:the )?editor)\b/i.test(input.instruction)) return result;
  } else if (!requestedLoad && (!confirmable || permitted.size)) return result;
  if (action === 'remove' && index == null) return result;
  const command = validateFilmCommand(action === 'close' ? {operation:'close'} : {operation:'lesson',action,...(action === 'remove' ? {index} : {})});
  signal?.throwIfAborted();
  const state = await film.read();
  const lesson = state?.lesson;
  if (state?.source !== 'committed' || state.playId !== input.board.playId || !state.available?.lesson
    || lesson?.busy || lesson?.drafting || lesson?.restorePending || (lesson && !Number.isInteger(lesson.contentRevision))) return result;
  if ((action === 'save' || action === 'close' || requestedLoad) && !lesson?.dirty) return result;
  if (action === 'remove' && !lesson?.stops?.[index]) return result;
  const en = input.locale === 'en';
  const [label,done] = {
    save:en ? ['Save lesson on this device','Lesson saved on this device.'] : ['保存本机课件','课件已保存在本机。'],
    load:en ? ['Load saved lesson','Saved lesson loaded.'] : ['载入本机课件','已载入本机课件。'],
    remove:en ? ['Remove stop '+(index+1),'Stop removed.'] : ['移除第 '+(index+1)+' 个停点','已移除指定停点。'],
    close:en ? ['Discard changes and exit','Film room closed.'] : ['放弃未保存修改并退出','已退出讲解台。'],
  }[action];
  const message = action === 'close' ? (en ? 'Leaving will discard your unsaved lesson changes.' : '退出讲解台会丢失课件中尚未保存的修改。')
    : action === 'load' && lesson?.dirty
    ? (en ? 'Loading the saved lesson will replace your unsaved changes. Continue?' : '载入本机课件会覆盖尚未保存的修改。要继续吗？')
    : (en ? 'Please confirm the lesson action.' : '请确认这项课件操作。');
  const stale = en ? 'The lesson changed. Please request the action again.' : '课件状态已变化，请重新发起操作。';
  let used = false;
  return {kind:'answer',message,status:'awaiting_user',action:{label,async run() {
    if (used) throw new Error(stale);
    used = true;
    signal?.throwIfAborted();
    const current = await film.read();
    if (current?.source !== 'committed' || current.playId !== state.playId || !current.available?.lesson
      || current.lesson?.contentRevision !== lesson?.contentRevision || current.lesson?.busy || current.lesson?.drafting) throw new Error(stale);
    signal?.throwIfAborted();
    const receipt = await film.execute(command);
    if (receipt?.error) throw new Error(receipt.error);
    if (action === 'close') {
      if (receipt?.open !== false) throw new Error(stale);
    } else if (!receipt?.lesson || (action === 'remove' ? receipt.lesson.stops.length !== lesson.stops.length-1 : receipt.lesson.dirty)) throw new Error(stale);
    return {kind:'answer',message:done};
  }}};
}
