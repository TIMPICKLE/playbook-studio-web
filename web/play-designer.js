import { animationLength, escapeHTML as escape } from './model.js';
import { LEAGUE_SIZES } from './game-formats.js';
import { formationCatalog } from './formation-layout.js';
import { designExamples, designSeed, designPrompt, applyDesign } from './play-design.js';
import { assistantReview } from './assistant-review.js';
import { fieldSVG, updateAnimation } from './field.js';
import { getFilmTimeline } from './coach-film-model.js';
import { createPlaybackClock } from './playback-clock.js';
import { getModelConnection, setModelConnection } from './model-connection.js';
import { MODEL_PROVIDER_PRESETS, PROTOCOL_OPTIONS } from './model-protocol.js';
import { requestBoardAssistant } from './assistant-provider.js';
import { getLocale } from './i18n.js';

const option = (value, label=value) => `<option value="${escape(value)}">${escape(label)}</option>`;
const connectionReady = c => !!(c?.apiKey && c.model && (c.provider !== 'custom' || c.baseUrl));

function modelControls(find, tr) {
  const settings = find('.pd-settings'), provider = find('#pd-provider'), protocol = find('#pd-protocol');
  const endpoint = find('#pd-endpoint'), model = find('#pd-model'), key = find('#pd-key');
  const saved = getModelConnection();
  provider.innerHTML = Object.entries(MODEL_PROVIDER_PRESETS).map(([id,item])=>option(id,id==='custom'?tr('自定义','Custom'):item.label)).join('');
  provider.value = saved?.provider || 'openai';
  function populate(connection) {
    const preset = MODEL_PROVIDER_PRESETS[provider.value];
    protocol.innerHTML = preset.protocols.map(id=>option(id,PROTOCOL_OPTIONS[id])).join('');
    protocol.value = connection?.protocol || preset.defaultProtocol;
    endpoint.parentElement.hidden = provider.value !== 'custom';
    endpoint.value = connection?.baseUrl || '';
    model.value = connection?.model ?? preset.defaultModel;
    key.value = connection?.apiKey || '';
  }
  function read() {
    return {provider:provider.value, protocol:protocol.value, model:model.value.trim(),
      baseUrl:provider.value==='custom'?endpoint.value.trim():'',apiKey:key.value.trim()};
  }
  function refresh() {
    find('.pd-settings summary').textContent = connectionReady(read())
      ? tr('模型设置','Model settings') + ' · ' + model.value.trim() : tr('连接模型','Connect model');
  }
  populate(saved);
  refresh();
  provider.addEventListener('change',()=>{populate(); refresh();});
  endpoint.addEventListener('input',()=>{key.value='';refresh();});
  settings.addEventListener('input',refresh);
  return {
    read,
    open() {
      settings.open = true;
      const target = provider.value==='custom' && !endpoint.value.trim() ? endpoint : !model.value.trim() ? model : key;
      target.focus();
      target.scrollIntoView?.({block:'nearest'});
    },
    clear() { key.value = ''; },
  };
}

// The host alone can commit. Generation, rehearsal and draft history stay in this dialog.
export function openPlayDesigner({initial={}, guard, workspace, request, commit, generate=requestBoardAssistant, onClose}) {
  const locale = getLocale(), tr = (zh,en)=>locale==='en'?en:zh;
  const dialog = document.createElement('dialog');
  dialog.className = 'play-designer';
  dialog.setAttribute('aria-labelledby','pd-heading');
  const find = selector => dialog.querySelector(selector);
  const examples = designExamples(locale);
  const instruction = initial.instruction || '';
  const seed = designSeed(initial,locale);
  const savedValue = 'seed:' + seed.id;
  let versions = [{play:seed, saved:!!initial.alignment}], pending, saving = false, closed = false, time = 0, discussion = [];
  const current = () => versions.at(-1).play;
  const win = document.defaultView;
  const entry = win.location.href;
  const clock = createPlaybackClock(win,paint);
  dialog.innerHTML = `
    <div class="pd-header"><h2 id="pd-heading">${tr('AI 战术设计','AI play designer')}</h2>
      <button type="button" data-pd="close" aria-label="${tr('关闭','Close')}">×</button>
      <div class="pd-switch" role="group" aria-label="${tr('切换视图','Switch view')}">
        <button type="button" data-pd="create" aria-controls="pd-create">${tr('设计与调整','Design')}</button>
        <button type="button" data-pd="preview" aria-controls="pd-preview">${tr('预览与演练','Preview')}</button>
      </div></div>
    <div class="pd-body">
      <div class="pd-create" id="pd-create">
        <fieldset class="pd-setup">
          <label class="pd-start">${tr('起点','Start from')}<select id="pd-source">
            ${option('',tr('空白阵型','Formation only'))}
            <optgroup label="${tr('本地范例 · 无需模型','Local examples · no model')}">
              ${examples.map(ex=>option(ex.id,`${ex.count}v${ex.count} · ${ex.title}`)).join('')}
            </optgroup></select></label>
          <div class="pd-format">
            <label>${tr('人数','Format')}<select id="pd-count">${LEAGUE_SIZES.map(n=>option(n,`${n}v${n}`)).join('')}</select></label>
            <label>${tr('攻防','Side')}<select id="pd-side">${option('offense',tr('进攻','Offense'))}${option('defense',tr('防守','Defense'))}</select></label>
            <label>${tr('阵型','Formation')}<select id="pd-formation"></select></label>
          </div>
        </fieldset>
        <label class="pd-prompt"><span>${tr('你想怎么打？','What should this play do?')}</span>
          <textarea rows="3" maxlength="1400" autocomplete="off" id="pd-prompt"></textarea></label>
        <div class="pd-cues" role="group" aria-label="${tr('填入示例指令','Insert a suggested instruction')}"></div>
        <div class="pd-controls">
          <button type="button" data-pd="generate" class="pd-primary"></button>
          <button type="button" data-pd="undo" hidden>${tr('退回上一版','Undo change')}</button>
        </div>
        <div class="pd-status" role="status" aria-live="polite"></div>
        <details class="pd-settings"><summary></summary>
          <fieldset>
            <label>${tr('服务商','Provider')}<select id="pd-provider"></select></label>
            <label>${tr('协议','Protocol')}<select id="pd-protocol"></select></label>
            <label hidden>API Base URL<input type="url" id="pd-endpoint" maxlength="400" autocomplete="off" placeholder="https://api.example.com/v1"></label>
            <label>${tr('可用模型 ID','Available model ID')}<input id="pd-model" autocomplete="off" maxlength="160" spellcheck="false"></label>
            <label>API Key<input type="password" id="pd-key" autocomplete="off" maxlength="512" spellcheck="false"></label>
            <small>${tr('密钥仅保存在当前页面，刷新后清除。','The key stays in page memory until reload.')}</small>
            <button type="button" data-pd="connect">${tr('使用此配置','Use settings')}</button>
          </fieldset>
        </details>
        <small class="pd-notice">${tr('生成时，草稿和指令会发给你选择的模型服务商，可能产生费用。','Generation sends the draft and instructions to your provider. Charges may apply.')}</small>
      </div>
      <section class="pd-preview" id="pd-preview" aria-label="${tr('战术预览','Play preview')}">
        <div class="pd-meta"><strong></strong><span></span></div>
        <div class="pd-pitch" inert></div>
        <div class="pd-transport">
          <button type="button" data-pd="play"></button>
          <input type="range" min="0" step="0.01" value="0" aria-label="${tr('演练时间','Rehearsal time')}">
          <output></output>
          <select id="pd-speed" aria-label="${tr('演练速度','Rehearsal speed')}">
            ${[0.5,1,1.5,2].map(speed=>option(speed,speed+'×')).join('')}
          </select>
        </div>
        <div class="pd-review" hidden>
          <small>${tr('定格关键时刻 · 本地图面估算','Jump to a moment · diagram estimates')}</small>
          <div class="pd-moments"></div>
          <div class="pd-inspect" hidden><p></p>
            <button type="button" data-pd="ask">${tr('带数据追问 AI','Ask AI with this data')}</button>
          </div>
        </div>
        <p class="pd-notes"></p>
        <details class="pd-changes" hidden><summary>${tr('本次修改','Latest changes')}</summary><p></p></details>
      </section>
    </div>
    <div class="pd-footer">
      <label>${tr('战术名称','Play name')}<input id="pd-title" maxlength="120" autocomplete="off"></label>
      <button type="button" data-pd="save" class="pd-primary">${tr('保存为新战术','Save as new play')}</button>
    </div>`;
  const action = name=>find(`[data-pd="${name}"]`);
  const source = find('#pd-source'), size = find('#pd-count'), side = find('#pd-side'), formation = find('#pd-formation');
  const prompt = find('#pd-prompt'), title = find('#pd-title'), status = find('.pd-status');
  const range = find('input[type=range]'), settings = find('.pd-settings');
  const model = modelControls(find,tr);
  const speed = find('#pd-speed');
  speed.value = '1';
  let baseTitle = seed.title;
  function unsaved() {
    return !!pending || versions.length > 1 || title.value !== baseTitle || prompt.value !== instruction;
  }
  let moments = [], inspected, inserted;
  function switchView(view) {
    if (view==='create') pause();
    dialog.dataset.view = view;
    for (const id of ['create','preview']) action(id).setAttribute('aria-pressed',String(id===view));
    if (find('.pd-switch').offsetWidth) {
      find('.pd-body').scrollTop=0;
      action(view).focus({preventScroll:true});
    }
  }
  source.value = initial.example || '';
  prompt.value = instruction;
  const say = (message='',error=false) => { status.textContent=message; status.dataset.error=String(error); };
  function controls() {
    const busy = !!pending || saving, revised = versions.length > 1;
    find('.pd-setup').disabled = busy || revised;
    settings.querySelector('fieldset').disabled = busy;
    prompt.disabled = title.disabled = busy;
    for (const cue of dialog.querySelectorAll('.pd-cues button')) cue.disabled = busy;
    action('close').disabled = saving;
    action('save').disabled = busy || !(source.value || revised) || !title.value.trim();
    action('undo').hidden = !revised;
    action('undo').disabled = busy;
    action('generate').disabled = saving;
    action('ask').disabled = busy;
    action('preview').disabled = busy;
    action('generate').textContent = pending ? tr('停止生成','Stop generation') :
      revised || source.value ? tr('用 AI 调整','Revise with AI') : tr('生成草稿','Generate draft');
    find('.pd-prompt span').textContent = revised || source.value ? tr('想调整哪里？','What should change?') : tr('你想怎么打？','What should this play do?');
    prompt.placeholder = revised || source.value ? tr('例如，拉开两条路线的间距，其他不变','Increase the spacing between routes. Keep the rest.') :
      current().book==='defense'?tr('例如，双深区保护中路，标出短区职责','Show two deep zones and underneath assignments'):
        tr('例如，三档短码，右侧快传，给 QB 两个选择','Third and short. Give the QB two quick options on the right.');
  }
  function suggest(play, adjust) {
    const defense = play.book === 'defense';
    const ideas = defense ? [
      [tr('保护深区','Protect deep'), tr('让两名后卫各守半边深区，标出覆盖范围。','Split the deep field between two defenders and mark their zones.')],
      [tr('封堵短传','Cover the flats'), tr('安排左右两侧防守短传，说明中路由谁补位。','Cover the flats and explain who protects the middle.')],
    ] : [
      [tr('拉开间距','Spacing'), tr('让两条接球路线错开纵深，标出第一阅读目标。','Stagger the depth of two routes and identify the first read.')],
      [tr('快速出手','Quick throw'), tr('设计右侧快传，标出四分卫的出手时机和接球目标。','Set up a quick throw to the right with release time and a target.')],
    ];
    if (adjust) ideas.push([tr('保留阵型','Keep formation'), tr('保留所有球员的起始站位。','Keep all starting positions unchanged.')]);
    const cues = find('.pd-cues');
    cues.replaceChildren();
    for (const [label, sentence] of ideas) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = label;
      button.title = sentence;
      button.onclick = () => {
        if (pending || saving) return;
        const parts = prompt.value.split('\n');
        if (!parts.includes(sentence)) {
          const combined = [prompt.value, sentence].filter(Boolean).join('\n');
          if (combined.length > prompt.maxLength) {
            say(tr('请先缩短指令。','Shorten the instruction first.'),true);
            return;
          }
          prompt.value = combined;
        }
        prompt.focus();
      };
      cues.append(button);
    }
  }
  function paint(at) {
    time = at;
    if (inspected && Math.abs(inspected.time-at)>.001) clearMoment();
    updateAnimation(find('.pd-pitch svg'),current(),time,'designer');
    range.value = String(time);
    find('output').textContent = time.toFixed(1) + 's';
    action('play').textContent = clock.running ? tr('暂停','Pause') : time>=Number(range.max)?tr('重播','Replay'):tr('演练','Play');
  }
  function clearMoment() {
    for (const node of dialog.querySelectorAll('.pd-pitch .pd-dim,.pd-pitch .pd-focus')) node.classList.remove('pd-dim','pd-focus');
    for (const node of dialog.querySelectorAll('.pd-ring')) node.remove();
    inspected=undefined;
    find('.pd-inspect').hidden=true;
    for (const button of dialog.querySelectorAll('[data-pd-moment]')) button.setAttribute('aria-pressed','false');
  }
  function showMoments(play) {
    if (inserted && prompt.value===inserted.full) prompt.value=inserted.before;
    inserted=undefined;
    clearMoment();
    moments = assistantReview({play,staged:true},locale).rows.filter(row=>row.kind!=='alignment').slice(0,2);
    find('.pd-review').hidden = !moments.length;
    find('.pd-moments').innerHTML = moments.map(row=>`<button type="button" data-pd-moment="${row.kind}" aria-pressed="false">
      <span>${row.time.toFixed(1)}s</span> ${escape(row.title)}</button>`).join('');
  }
  find('.pd-moments').addEventListener('click',event=>{
    const button=event.target.closest('[data-pd-moment]');
    if (!button) return;
    clock.pause();
    clearMoment();
    inspected=moments.find(row=>row.kind===button.dataset.pdMoment);
    paint(inspected.time);
    for (const node of dialog.querySelectorAll('.pd-pitch [data-player],.pd-pitch [data-route]')) {
      const focus = inspected.playerIds.includes(node.dataset.player) || inspected.routeIds.includes(node.dataset.route);
      node.classList.add(focus ? 'pd-focus' : 'pd-dim');
      if (focus && node.dataset.player) {
        const ring = document.createElementNS('http://www.w3.org/2000/svg','circle');
        ring.setAttribute('class','pd-ring');
        ring.setAttribute('r','29');
        node.prepend(ring);
      }
    }
    button.setAttribute('aria-pressed','true');
    find('.pd-inspect p').textContent=inspected.text;
    find('.pd-inspect').hidden=false;
    find('.pd-pitch').scrollIntoView?.({block:'nearest'});
    find('.pd-inspect').scrollIntoView?.({block:'nearest'});
  });
  action('ask').addEventListener('click',()=>{
    if (!inspected || pending || saving) return;
    const before = inserted && prompt.value===inserted.full ? inserted.before : prompt.value;
    const full = [before,inspected.prompt].filter(Boolean).join('\n');
    switchView('create');
    if (full.length>prompt.maxLength) {
      say(tr('请先缩短指令，再加入复盘数据。','Shorten the instruction before adding this observation.'),true);
    } else {
      inserted = {before,full};
      prompt.value=full;
      say(tr('数据已填入，确认后再发送。','Review the added observation before sending.'));
    }
    prompt.focus();
  });
  function display() {
    clock.pause();
    const play = current(), revised = versions.length>1;
    title.value = play.title;
    size.value = String(play.league);
    side.value = play.book;
    const {presets} = formationCatalog({side:play.book,count:play.league});
    // Keep a saved layout separate from a same-named preset. Generated
    // alignments can have a coach-defined name outside the available presets.
    const hasSaved = initial.alignment && play.book === seed.book && play.league === seed.league;
    const saved = hasSaved ? option(savedValue, seed.formation + tr(' · 已保存',' · Saved')) : '';
    if (!versions.at(-1).saved && !presets.includes(play.formation)) presets.push(play.formation);
    formation.innerHTML = presets.map(name=>option(name)).join('') + saved;
    formation.value = versions.at(-1).saved ? savedValue : play.formation;
    find('.pd-format').hidden = !!source.value || revised;
    find('.pd-meta strong').textContent = revised ? tr('AI 草稿','AI draft') + ' · V' + (versions.length-1)
      : source.value ? tr('本地范例','Local example') : tr('初始阵型','Starting formation');
    find('.pd-meta span').textContent = `${play.league}v${play.league} · ${play.formation}`;
    find('.pd-pitch').innerHTML = fieldSVG(play,{showGrid:true,showNames:false},{prefix:'designer'});
    find('.pd-notes').textContent = play.notes;
    find('.pd-changes').hidden = !revised;
    find('.pd-changes p').textContent = versions.at(-1).summary || '';
    find('.pd-transport').hidden = !getFilmTimeline(play).hasMotion;
    range.max = String(animationLength(play));
    suggest(play,revised || !!source.value);
    showMoments(play);
    paint(0);
    controls();
  }
  function reset(event) {
    if (pending || saving || versions.length>1) return;
    const form = event.target===formation ? formation.value : undefined;
    const layout = form === savedValue ? {alignment:initial.alignment} : {formation:form};
    const newSeed = designSeed({count:Number(size.value),book:side.value,...layout,example:source.value,
      category:side.value===initial.book ? initial.category : undefined,
      title:event.target!==source ? title.value : undefined},locale);
    // Changing the example must not silently replace a coach's custom name.
    if (event.target === source) {
      if (title.value !== baseTitle) newSeed.title = title.value;
      else baseTitle = newSeed.title;
    }
    versions = [{play:newSeed, saved:form === savedValue}];
    discussion = [];
    say();
    display();
    if (source.value) switchView('preview');
  }
  function stop() {
    pending?.abort();
    pending = null;
    controls();
  }
  function close() {
    if (closed) return;
    closed = true;
    pending?.abort();
    clock.pause();
    model.clear();
    document.removeEventListener('visibilitychange',pause);
    win.removeEventListener('pagehide',close);
    win.removeEventListener('popstate',back,true);
    win.removeEventListener('beforeunload',warn);
    dialog.close();
    dialog.remove();
    onClose?.();
  }
  function dismiss() {
    if (!saving && (!unsaved() || win.confirm(tr('放弃未保存的 AI 草稿？','Discard the unsaved AI draft?')))) close();
  }
  function back(event) {
    dismiss();
    if (!closed) {
      // Restore the previous hash before the workspace router can leave this surface.
      event.stopImmediatePropagation();
      if (win.location.href!==entry) win.history.pushState(null,'',entry);
    }
  }
  function warn(event) {
    if (unsaved() || saving) {
      event.preventDefault();
      event.returnValue = '';
    }
  }
  function pause() {
    if (clock.running) paint(clock.pause());
  }
  function configure() {
    const config = model.read();
    if (!connectionReady(config)) {
      say(tr('请填写可用的模型 ID 和 API Key，也可先选择本地范例。','Enter a model ID and API key, or start from a local example.'),true);
      model.open();
      return null;
    }
    setModelConnection(config);
    settings.open = false;
    say();
    return config;
  }
  async function run() {
    if (pending) { stop(); say(tr('已停止，草稿未变。','Stopped. Draft unchanged.')); return; }
    const text = prompt.value.trim();
    if (!text) { say(tr('请先描述战术或修改要求。','Describe a play or a change first.'),true); prompt.focus(); return; }
    const config = configure();
    if (!config) return;
    const job = new AbortController();
    pending = job;
    controls();
    pause();
    say(tr('正在生成，战术本未改动…','Generating. Your playbook is unchanged…'));
    try {
      guard();
      const play = {...current(),title:title.value.trim() || current().title};
      const result = await generate({designDraft:true,mode:'edit',model:config,locale,request,workspace:workspace(),
        instruction:designPrompt(play,text,locale),board:{play,source:'staged'},signal:job.signal,
        previous:discussion.slice(-8),onTool(name) {
          if (job.signal.aborted) return;
          if (name==='read_board') say(tr('正在读取草稿…','Reading the draft…'));
          if (name==='preview_edit') say(tr('正在校验路线与站位…','Checking routes and positions…'));
        }});
      if (job.signal.aborted) return;
      guard();
      if (['clarify','answer'].includes(result.kind)) {
        discussion.push({instruction:text,summary:result.message,status:'answered'});
        say(result.message);
        prompt.value = '';
        return;
      }
      const proposal = applyDesign(play,result,locale);
      versions.at(-1).play = play;
      versions.push({play:proposal.play,summary:proposal.summary,instruction:text,historyIndex:discussion.length});
      discussion.push({instruction:text,summary:proposal.summary,status:'pending',operations:result.operations});
      prompt.value = '';
      display();
      say(tr('已更新预览。可以继续修改，确认后再保存。','Preview updated. Revise it or save as a new play.'));
      action('preview').disabled = false;
      switchView('preview');
    } catch (error) {
      if (!job.signal.aborted) say(error.message || tr('生成失败，请重试。','Generation failed. Please retry.'),true);
    } finally {
      if (!closed && pending===job) { pending=null; controls(); }
    }
  }
  async function save() {
    if (saving || pending || action('save').disabled) return;
    saving = true;
    controls();
    pause();
    try {
      guard();
      await commit({...current(),title:title.value.trim()},versions.length>1);
      close();
    } catch (error) {
      saving=false;
      switchView('create');
      say(error.message,true);
      controls();
      status.scrollIntoView?.({block:'nearest'});
    }
  }
  action('generate').addEventListener('click',run);
  for (const id of ['create','preview']) action(id).addEventListener('click',()=>switchView(id));
  action('connect').addEventListener('click',()=>{ if(configure()) prompt.focus(); });
  action('undo').addEventListener('click',()=>{
    const last=versions.pop();
    discussion.length=last.historyIndex;
    prompt.value=last.instruction;
    say();
    display();
  });
  action('play').addEventListener('click',()=>{
    if (clock.running) pause();
    else paint(clock.start(time,{duration:Number(range.max),speed:Number(speed.value)}));
  });
  speed.addEventListener('change',()=>{
    const at = clock.configure(Number(speed.value));
    if (at !== null) paint(at);
  });
  range.addEventListener('input',()=>{clock.pause();paint(Number(range.value));});
  title.addEventListener('input',controls);
  for (const input of [source,size,side,formation]) input.addEventListener('change',reset);
  action('save').addEventListener('click',save);
  action('close').addEventListener('click',dismiss);
  dialog.addEventListener('cancel',event=>{event.preventDefault();dismiss();});
  dialog.addEventListener('close',close);
  dialog.addEventListener('keydown',event=>{
    if (event.target===prompt && event.key==='Enter' && (event.ctrlKey || event.metaKey) && !event.isComposing && !pending) {
      event.preventDefault();
      void run();
    }
    event.stopPropagation();
  });
  display();
  switchView(source.value?'preview':'create');
  document.addEventListener('visibilitychange',pause);
  win.addEventListener('pagehide',close);
  win.addEventListener('popstate',back,true);
  win.addEventListener('beforeunload',warn);
  document.body.append(dialog);
  try { dialog.showModal(); }
  catch (error) { close(); throw error; }
  return {close};
}
