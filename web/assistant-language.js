import { formationCatalog, normalizeFormationName } from './formation-layout.js';
import { getPlayLeague } from './game-formats.js';
import { ROUTE_CONCEPTS } from './assistant-schema.js';

const normalized = s=>s.normalize('NFKC').trim().replace(/[ \t]+/g,' ');
const normalizeInstruction = s=>normalized(s).replace(/[。.!！]$/,'').trim();
const negative = /^(?:请\s*|please\s+)?(?:先别|不要|请勿|别|不许|不用|无需|do not\b|don't\b|don’t\b|never\b)/i;
// The host and the tool gate interpret scope before they interpret actions.
// A courtesy phrase, a board reference or a follow-up must not turn a
// hypothetical into a write. An expressly negated scope is handled first.
const negateScope = text=>text
  .replace(/(?:请)?(?:不要|不用|别|不必)(?:仅仅?|只是?)(?:需要?|做)?(?:回答|解释|分析|试算|模拟|说明|检查|校验|讲解|查看|看看|给我看|显示|展示)(?:一下)?/g,'')
  .replace(/\b(?:do not|don't|don’t) (?:just|only) (?:explain|answer|simulate|check|validate|show|inspect|look at|tell me)\b/ig,'');
const simulateOnly = /^(?:(?:这次|本轮)?(?:请问|请帮我|请|帮我|能否帮我|能帮我|可以帮我|麻烦你?|我)?\s*(?:在(?:当前|这张|这套)(?:战术图?|画板|战术板)(?:上|中)?)?(?:先)?(?:仅仅?|只)?(?:想|要|需)?(?:做(?:一次)?)?(?:试算|模拟)(?:一下|下)?|(?:(?:could|can|would) you )?(?:please )?(?:(?:just|only) )?simulat(?:ion[ -]only|e(?:[ -]only)?)\b)\s*:?\s*/i;
export function requestsSimulation(instruction) {
  return typeof instruction === 'string' && clauses(negateScope(normalizeInstruction(instruction))).some(part=>simulateOnly.test(part));
}

// Split only at separators or before a new verb. An "and" between two
// player names, or a pair of counts belonging to one front, stays intact.
function clauses(text) {
  return text.split(/[,，;；。\r\n]+|\.(?=\s)|然后|接着|并且|(?:并|再)(?=\s*(?:把|将|让|互换|交换|添加|换成|改成|改为|改跑|跑|查看|检查|设置|调整|传给|解释|说明|分析|标注|保留|保持))|\s+(?:and\s+)?then\s+|\s+and\s+(?=(?:swap|copy|add|move|reset|replace|change|set|run|pass|throw|have|send|assign|explain|describe|summarize|tell me|check|validate|annotate|keep|leave|do not|don['’]t|never)\b)/i)
    .map(part=>part.trim().replace(/^(?:(?:请|帮我|请帮我|我要)?(?:先|直接|最后|再|然后|接着|请直接|请先)|我要|(?:first|then|next|finally|and)\s+)/i,'').trim())
    .filter(Boolean);
}

// A question about the result is different from a conditional order such
// as "If possible, pass to Y". The latter still needs a planning decision.
function hypothetical(text) {
  if (/^(?:请问)?(?:如果|假如|假设|若|要是)/.test(text))
    return /会怎样|会怎么样|会如何|是否|合适吗|会不会|(?:会.*|在)哪|会.*吗|能赶上|来得及|呢[?？]?$/.test(text);
  return /^(?:what if\b|what (?:happens|would happen) if\b|if\b[^?]*,\s*(?:how|who|where|when|which|what|does|do(?! not\b)|did|is|are|has|have (?:we|they|I)|(?:will|would|can|could|should) (?!you\b)\w+)\b)/i.test(text);
}

function prohibitsExecution(part) {
  const zh = part.match(/^(?:请)?(?:先)?(?:别|请勿|不要|不许|不准|不用|无需|不)(?:实际|真的|真正)?(.+?)[!?？]?$/)?.[1];
  if (zh && /^(?:(?:执行|操作|改动?|修改|编辑|更改|预览|应用)(?:任何(?:操作|修改|改动|内容|更改)|(?:当前|这张|这套|原来|现有)的?(?:战术图?|战术板|画板|图))?|(?:做出?|进行|作出?|生成|提交|应用)(?:任何)?(?:修改|改动|更改|编辑|预览|操作))$/.test(zh)) return true;
  const en = part.replace(/^(?:please )/i,'').replace(/(?: please| yet| for now)?[!?.]?$/i,'');
  if (/^no (?:edits?|changes?|actions?|previews?)$/i.test(en)) return true;
  return /^(?:do not|don['’]t|never) (?:actually )?(?:do anything|(?:make|apply|submit|generate|create) (?:(?:any|a|an|the) )?(?:changes?|edits?|previews?)|(?:execute|edit|act|change|modify|apply|preview)(?: anything| this| it| (?:(?:the|this|my|our) )?(?:current )?(?:play|board|diagram))?)$/i.test(en);
}

// These requests can still use read and simulation tools. A preview is not
// an answer when the coach explicitly asks for a text-only explanation.
export function isReadOnlyRequest(instruction) {
  if (typeof instruction !== 'string') return false;
  const text = negateScope(normalizeInstruction(instruction));
  if (inspection(text.replace(/[。.!！?？]$/,'').trim()) || requestsSimulation(text)) return true;
  if (hypothetical(text)) return true;
  const parts = clauses(text);
  if (parts.some(prohibitsExecution)) return true;
  if (/(?:^|[，,。；;\s])(?:请)?(?:先)?(?:别|请勿|不要|不许|不用|无需|不)(?:实际)?(?:改动?|修改|编辑|更改|动)(?:任何(?:东西|内容|地方)?|这张图|原图|战术图?|战术板|画板|本图|图)?(?:[，,。；;!]|$)/.test(text)) return true;
  if (/\b(?:(?:do not|don't|don’t|never) (?:edit|modify|change|update)|without (?:editing|modifying|changing|updating)) (?:anything|(?:this |the )?(?:diagram|play|board))\b/i.test(text)) return true;
  if (/(?:仅|只)(?:想|要|需)?(?:看一?下|看看|查看|了解|展示|显示|给我看)|\b(?:just|only) (?:show|look at|inspect|tell me)\b/i.test(text)) return true;
  if (/(?:仅|只)(?:想|要|需要?|做)?(?:检查|校验|讲解|回答|解释|说明|分析)|\b(?:just|only) (?:check|validate)\b|\b(?:check|validate) (?:(?:this |the |my |our )?(?:current )?play )?only\b/i.test(text)) return true;
  if (negative.test(text)
      && !parts.some(clause=>!negative.test(clause))) return true;
  return /只读(?:检查|分析|查看|模式|[，,。]|$)|(?:仅|只)(?:做)?(?:试算|回答|解释|说明|分析|检查)|(?:仅|只)(?:用|返回|回复|给出)文字|(?:不要|不|别|请勿)生成(?:待应用)?修改|(?:不要|请勿|别)(?:实际)?(?:修改|改动)(?:原图|战术图|画板|本图)(?:[，,。!]|$)|\b(?:read[ -]only|(?:text|answer|analysis|simulation)[ -]only|(?:just|only) (?:explain|simulate|answer)|do not (?:generate a preview|edit|modify) (?:the |this )?(?:diagram|play|board))\b/i.test(text);
}

// A high-precision, opt-in lane. Recognizers accept a whole utterance only.
// They never execute commands. Null keeps the full model/tool loop available.
function alignDefense(text, {play, formations = []}) {
  if (/^(?:(?:请帮我|帮我|请)?(?:添加|加上?|摆出|增加|布置|重设|更换|重置)(?:一个|一套)?防守(?:阵型|阵容)?|(?:please )?(?:add|reset|replace) (?:a )?defen[cs](?:e|ive (?:formation|front)))$/i.test(text))
    return {kind:'chooseDefense',mode:/重设|更换|重置|reset|replace/i.test(text) ? 'reset' : 'add'};
  const command = text.match(/^(?:请|帮我|请帮我|给我|please\s+)?\s*(?:把|将)?\s*(?:现有)?(?:防守(?:阵[型容])?)?\s*(添加|加上?|增加|摆出|布置|重置|重设|改为|改成|换成|换为|替换|切换到|add|reset|replace|switch to)\s*(?:为|成|一个|一套|上|an?\s+)?\s*(?:防守(?:阵[型容])?|defen[cs](?:e|ive)(?:\s+(?:formation|front))?)?\s*(.+?)\s*(?:的?防守(?:阵[型容])?|阵型|\s+defen[cs](?:e|ive)(?:\s+(?:formation|front))?)?$/i);
  if (!command) return;
  const [,verb,raw] = command;
  const mode = /^(添加|加上?|增加|摆出|布置|add)$/i.test(verb) ? 'add' : 'reset';
  const grouping = raw.match(/^(\d{1,2})\s*(?:(?:名|个)?(?:防守)?锋线(?:球员)?|DL)[、,，\s]*(\d{1,2})\s*(?:(?:名|个)?线卫|LB)[、,，\s]*(\d{1,2})\s*(?:(?:名|个)?(?:防守)?后卫|DB)$/i);
  const name = normalizeFormationName(grouping ? grouping.slice(1).join('-') : raw);
  const catalog = formationCatalog({count:getPlayLeague(play), formations});
  const numeric = /^\d{1,2}–\d{1,2}(?:–\d{1,2})?$/.test(name);
  const candidate = name.toLowerCase();
  const saved = catalog.saved.filter(item => normalizeFormationName(item.name).toLowerCase() === candidate);
  const known = catalog.presets.includes(name) || numeric;
  if (!known && !saved.length) return;
  if (saved.length > 1 || (known && saved.length)) return {kind:'ambiguousFormation', name};
  return {kind:'align', name, mode, spec:known ? {formation:name} : {formationId:saved[0].id}};
}

// Restrict local parsing to an unambiguous verb, subject and object. Keep
// tactical qualifiers, conditionals and free-form combinations for the model.
const actor = String.raw`([a-z][\da-z-]{0,9}|(?:内|中|外|强侧|弱侧)?线卫|防守后卫|角卫|安全卫|外接手|跑卫|近端锋|中锋|冲传手)`;
const swapPattern = new RegExp(String.raw`^(互换)?${actor}\s*(?:和|与|跟|、|,|&|\/)\s*${actor}\s*(?:两人|两个)?(互换)?的?路线(互换)?$`,'i');
const transferPattern = new RegExp(String.raw`^${actor}\s*的?路线\s*(复制|转移|移)(?:给|到)\s*${actor}$`,'i');
const inspectPattern = new RegExp(String.raw`^(?:请帮我|请|帮我)?(?:查看|看看|看一下|显示)\s*${actor}(?:\s*(?:和|与|、)\s*${actor})?\s*的?(?:主|跑动)?路线$`,'i');
function exchange(text) {
  const phrase = text.replace(/^(?:请帮我|帮我|请|please\s+)\s*/i, '').replace(/^(?:把|将|让)\s*/, '');
  const modifier = phrase.match(/(?:\s*[,，]?\s*)(保留原(?:落点|终点)|按原方向平移|keep (?:the )?(?:original )?landmarks|translate without mirroring)$/i);
  const geometry = !modifier ? {} : {geometry:/平移|translate/i.test(modifier[1]) ? 'relative' : 'landmarks'};
  const request = (modifier ? phrase.slice(0,modifier.index) : phrase).trim();
  const simplified = request.replace(/^(?:他们|她们|这)(?:两个(?:人)?|两人|俩)/,'两人')
    .replace(/(互换|交换|对调)(?:一下|下)?\s*/g,'互换')
    .replace(/(?:跑动|跑位|跑|主)路线/g,'路线');
  const chinese = simplified.match(swapPattern);
  if (chinese && [chinese[1],chinese[4],chinese[5]].filter(Boolean).length === 1)
    return {kind:'exchange', mode:'swap', labels:chinese.slice(2,4), ...geometry};
  const english = simplified.match(/^(?:swap|exchange|switch)\s+(?:the\s+)?(?:routes?\s+(?:of|for|between)\s+)?([a-z][\da-z-]{0,9})\s*(?:\band\b|&|,|\bwith\b)\s*([a-z][\da-z-]{0,9})(?:['’]s?)?(?:\s+routes?)?$/i);
  if (english && /\broutes?\b/i.test(simplified)) return {kind:'exchange',mode:'swap',labels:english.slice(1),...geometry};
  if (/^(?:(?:这|选中的?)?(?:两人|两名球员|两个人|两个球员|两个|二人|他们|她们)?(?:的?路线互换|互换(?:他们(?:俩|两人)?|她们(?:俩|两人)?|这两人|选中的?(?:两人|两名球员)?|两个球员)?的?路线)|swap (?:the )?(?:selected )?routes)$/i.test(simplified))
    return {kind:'exchange',mode:'swap',...geometry,
      ...(/选中|\bselected\b/i.test(request) ? {reference:'selected'} : /他们|她们/.test(request) ? {reference:'previous'} : {})};
  const transfer = simplified.match(transferPattern);
  if (transfer) return {kind:'exchange',mode:transfer[2]==='复制' ? 'copy' : 'move',labels:[transfer[1],transfer[3]],...geometry};
  const transferEN = simplified.match(/^(copy|move)\s+([a-z][\da-z-]{0,9})['’]s\s+route\s+to\s+([a-z][\da-z-]{0,9})$/i);
  if (transferEN) return {kind:'exchange',mode:transferEN[1].toLowerCase(),labels:transferEN.slice(2),...geometry};
}

function playback(text) {
  if (/^(?:请)?(?:暂停(?:播放|战术演练|演练|动画)|(?:please )?pause (?:the )?(?:playback|animation|rehearsal))$/i.test(text))
    return {kind:'playback',action:{kind:'playback_set',playing:false}};
  const speed = text.match(/^(?:请)?(?:切换到|播放速度(?:改为|设为)|调到|(?:set )?(?:playback )?speed (?:to )?)\s*(0?\.5|1|1\.5|2)\s*(?:倍速|倍|x)$/i);
  if (speed) return {kind:'playback',action:{kind:'playback_set',speed:Number(speed[1])}};
}

function inspection(text) {
  if (/^(?:请帮我|帮我|请|麻烦你?)?(?:仅仅?|只)?(?:需|做)?(?:(?:校验|检查)(?:一下|下)?(?:(?:当前|这套|这张|这档)的?)?战术图?|战术校验)$/.test(text) ||
      /^(?:(?:could|can|would) you )?(?:please )?(?:(?:just|only) )?(?:(?:check|validate) (?:this |the |my |our )?(?:current )?play|tactical check)(?: only)?$/i.test(text))
    return {kind:'inspect',validation:true};
  if (/^(?:请问)?(?:当前|这套|现在|这张图上|场上|图上)?的?防守(?:阵型|阵容|方)?(?:一共|总共|总计)?有?(?:几|多少)(?:人|名球员|个球员)(?:呢|呀|吗)?$/.test(text))
    return {kind:'inspect',role:'total'};
  const question = text.match(/^(?:请问)?(?:当前|这套|现在|这张图上|场上|图上)?(?:的?防守(?:阵型|阵容|方)?)?(?:一共)?有?(?:几名|几个|多少名?|多少个)\s*(防守锋线|锋线|线卫|防守后卫|后卫|冲传手|防守球员|防守队员|防守人|DLs?|LBs?|DBs?)(?:呢|呀|吗)?$/i)
    || text.match(/^how many (defensive linemen|linebackers|defensive backs|rushers|defenders|DLs?|LBs?|DBs?)(?: are (?:there(?: on the (?:field|board))?|on the (?:field|board)|in (?:this|the) (?:formation|defense|front|play)))?(?: now| (?:in )?total)?$/i);
  if (question) {
    const roles = {dl:'dl',dls:'dl',lb:'lb',lbs:'lb',db:'db',dbs:'db',防守锋线:'dl',锋线:'dl','defensive linemen':'dl',线卫:'lb',linebackers:'lb',防守后卫:'db',后卫:'db','defensive backs':'db',冲传手:'r',rushers:'r'};
    return {kind:'inspect',role:roles[question[1].toLowerCase()] || 'total'};
  }
  const parsed = text.match(inspectPattern)
    || text.match(/^what routes? (?:are|is) ([a-z][a-z0-9-]{0,9})(?: (?:and|&) ([a-z][a-z0-9-]{0,9}))? running$/i)
    || text.match(/^([a-z][a-z0-9-]{0,9})\s*(?:(?:和|与|、)\s*([a-z][a-z0-9-]{0,9})\s*)?(?:分别|各自|都)?跑(?:的)?(?:是)?什么路线$/i)
    || text.match(/^(?:please )?(?:show|inspect|check)(?: me)? (?:the )?([a-z][a-z0-9-]{0,9})(?: (?:and|&) ([a-z][a-z0-9-]{0,9}))?(?:['’]s?)? (?:primary )?routes?$/i);
  if (parsed && !/^(?:all|my|selected|his|her|their|the|our)$/i.test(parsed[1]))
    return {kind:'inspect',labels:parsed.slice(1).filter(Boolean)};
}

// Require both a named football concept and an explicit depth. A pronoun can
// reuse the last route's stated depth, but never infer one from vague prose.
const routePattern = new RegExp(String.raw`^(?:请帮我|帮我|请)?(?:让|把|将)?\s*(?:${actor}\s*(?:的?(?:主)?路线)?|(?:那|这)条路线)\s*(?:改成|改为|换成|改跑|跑)\s*(?:(\d{1,2}(?:\.\d)?)\s*码\s*)?([a-z]+)(?:路线)?$`,'i');
function namedRoute(text) {
  const timing = text.match(/\s*[,]?\s*(?:再|然后|并)?(提前|晚|推迟)(?:启动|出发)?\s*(半|\d{1,2}(?:\.\d{1,2})?)\s*秒(?:启动|出发)?$/)
    || text.match(/,? (?:start|release) (later|earlier) by (\d{1,2}(?:\.\d{1,2})?)\s*(?:s|seconds?)$/i);
  const main = timing ? text.slice(0,timing.index).trim() : text;
  const parsed = main.match(routePattern) ||
    main.match(/^(?:please )?have ([a-z][a-z0-9-]{0,9}) run (?:an? )?(\d{1,2}(?:\.\d)?)[ -]?(?:yds?|yards?)[ -]([a-z]+)(?: route)?$/i) ||
    main.match(/^(?:please )?(?:set|change|switch) ([a-z][a-z0-9-]{0,9})(?:['’]s)?(?: (?:primary )?route)? to (?:an? )?(\d{1,2}(?:\.\d)?)[ -]?(?:yds?|yards?)[ -]([a-z]+)(?: route)?$/i);
  if (!parsed) return;
  const [,label,depth,name] = parsed;
  const concept = name.toLowerCase();
  if (!ROUTE_CONCEPTS.includes(concept) || concept==='screen' || (label && !depth)) return;
  const delay = timing && (/^(提前|earlier)$/i.test(timing[1]) ? -1 : 1)*(timing[2]==='半' ? .5 : Number(timing[2]));
  return {kind:'route',concept,...(label && {labels:[label]}),...(depth && {depthYards:Number(depth)}),...(timing && {delay})};
}
// A concrete coverage can run locally. A family such as "deep" still
// constrains an open plan without silently deciding half vs third.
const coverageTerms = new Map([
  ['deep_half',['深半区','纵深半区','深区二分之一','deep half']],
  ['deep_third',['深三分之一区','纵深三分之一区','深区三分之一','deep third']],
  ['flat',['外侧浅区','浅区','flat']],
  ['hook_curl',['钩区与回切区','hook curl','hook/curl']],
  ['curl_flat',['回切区与外侧浅区','curl flat','curl/flat']],
  ['middle_hole',['空当','空档','hole']],
]);
const coverageZH = new RegExp(String.raw`^(?:请帮我|帮我|请)?(?:再|并)?(?:给|让|安排|由)?\s*(?:新阵型(?:中)?的?)?\s*(?:(左|右)(?:侧|边)?的?)?\s*${actor}\s*(?:负责|布置|防守|覆盖|守住|守)\s*(左|右|中)(?:侧|边|路|间)?的?\s*(.+)$`,'i');
function coverage(text) {
  const match = text.match(coverageZH) || text.match(/^(?:please )?(?:assign |have )?(?:the )?(?:(left|right) )?([a-z][a-z0-9-]{0,9}) (?:cover|covers|take|to|to cover) (?:the )?(left|right|middle) (.+)$/i);
  if (!match) return;
  const [,field,label,area,description] = match;
  const side = part=>/^(左|left)$/i.test(part) ? 'left' : /^(右|right)$/i.test(part) ? 'right' : 'middle';
  const term = description.toLowerCase().replace(/-/g,' ');
  const preset = [...coverageTerms].find(([,aliases])=>aliases.includes(term))?.[0];
  if (!preset && !/^(深区|纵深区域?|deep zone)$/.test(term)) return;
  if (preset==='middle_hole' && side(area)!=='middle') return;
  if (side(area)==='middle' && ['deep_half','flat','curl_flat'].includes(preset)) return;
  const selector = {side:'defense',...(field && {fieldSide:side(field)})};
  return {kind:'zone',labels:[label],selector,side:side(area),
    ...(preset ? {preset} : {presets:side(area)==='middle' ? ['deep_third'] : ['deep_half','deep_third']})};
}
function explicitCoverage(text) {
  const zone = coverage(text);
  if (zone?.preset) return zone;
}

// Only offer a generated timing adjustment if its receiver can be named
// unambiguously in the same grammar that will handle the submitted text.
export function canNamePassTarget(label) {
  return typeof label==='string' && /^[a-z][\da-z-]{0,9}$/i.test(label) &&
    !/^(?:him|her|them|me|us|you|someone|anyone|the|it|this|that|here|there|left|right|middle)$/i.test(label);
}

// Keep named passes and motion as explicit requirements even when another
// clause needs a model. Time is measured on the existing rehearsal clock.
function passRequest(text,{play}) {
  const zh = text.replace(/^((?:请)?(?:(?:让)?QB\s*)?)给\s*([a-z][\da-z-]{0,9})\s*传球/i,'$1传给 $2 ')
    .replace(/^((?:请)?(?:(?:让)?QB\s*)?)传(?=\s*[a-z])/i,'$1传给').trim();
  // In "传给Y10秒出手", prefer a two-digit clock to swallowing its tens
  // digit into the label. If Y1 also exists the coach must disambiguate.
  const timed = zh.match(/^(?:请)?(?:(?:让)?(QB)\s*)?(?:把球)?(?:传给|传球给)\s*([a-z][\da-z-]{0,9}?)(?:\s*[,、]?\s*(\d{1,2}(?:\.\d+)?)\s*(?:秒|s)?\s*(?:出手|传))?(?:\s*[,、]?\s*(\d{1,2}(?:\.\d+)?)\s*(?:秒|s)?\s*(?:到达|到球|接球|接到|到))?$/i)
    || text.match(/^(?:please )?(?:(?:have )?(?:the )?(QB) )?(?:pass(?:es)?|throws?)(?: the ball)? to ([a-z][\da-z-]{0,9})(?:,? (?:release|throw)(?: at)? (\d{1,2}(?:\.\d+)?)(?:\s*(?:s|seconds?)|(?=,? (?:and )?(?:arriv|catch))))?(?:,? (?:and )?(?:arriv(?:e|al|es)|catch)(?: at)? (\d{1,2}(?:\.\d+)?)\s*(?:s|seconds?))?$/i);
  if (timed && canNamePassTarget(timed[2])) {
    const [,passer,target,release,arrival] = timed;
    const compact = zh.match(/(?:传给|传球给)\s*([a-z][\da-z-]{0,9}?)(\d)\d(?:\.\d+)?\s*(?:秒|s)?\s*(?:出手|传|到|接)/i);
    if (compact && play.players.some(p=>p.label.toLowerCase()===(compact[1]+compact[2]).toLowerCase()))
      return {kind:'pass',labels:[target],ambiguousTime:true};
    return {kind:'pass',labels:[target],...(passer && {passer:'QB'}),...(release && {throwAt:Number(release)}),...(arrival && {arriveAt:Number(arrival)})};
  }
  const chinese = text.match(/^(?:请)?(QB)\s*在\s*(\d{1,2}(?:\.\d+)?)\s*秒传给\s*([a-z][\da-z-]{0,9})\s*[,、]\s*(\d{1,2}(?:\.\d+)?)\s*秒(?:到达|到球|接球)$/i);
  if (chinese && canNamePassTarget(chinese[3]))
    return {kind:'pass',labels:[chinese[3]],passer:chinese[1],throwAt:Number(chinese[2]),arriveAt:Number(chinese[4])};
}

function motionRequest(text) {
  const zh = text.match(/^(?:请)?(?:让|给)?\s*([a-z][\da-z-]{0,9})\s*(?:先)?(?:做)?向(左|右)\s*(?:做)?\s*(jet|orbit|across|shift)\s*(?:motion|预动)$/i);
  const en = !zh && text.match(/^(?:please )?(?:send |have )?([a-z][\da-z-]{0,9}) (?:in |run )?(jet|orbit|across|shift) motion (?:to the )?(left|right)$/i);
  if (!zh && !en) return;
  return {kind:'motion', labels:[(zh || en)[1]], type:(zh ? zh[3] : en[2]).toLowerCase(),
    toward:zh ? (zh[2]==='左'?'left':'right') : en[3].toLowerCase()};
}
// Only an adjacent, explicit motion can supply an omitted route subject.
// Keep the same label for lookahead, planning, and tool verification.
function afterMotion(text,label) {
  if (/^(?:跑|改跑|改为|改成|换成)/.test(text)) return namedRoute(label+' '+text);
  if (/^run\b/i.test(text)) return namedRoute('have '+label+' '+text);
}
function recentMotionLabel({play,previous}) {
  const turn=previous?.at(-1);
  if (!['pending','applied','redone'].includes(turn?.status) || turn.operations?.length!==1) return;
  const [op]=turn.operations;
  if (op?.kind!=='motion' || !play.routes.some(r=>r.playerId===op.playerId && r.kind==='motion' &&
      !r.optional && turn.routeIds?.includes(r.id))) return;
  const label=play.players.find(p=>p.id===op.playerId)?.label;
  if (/^[a-z][\da-z-]{0,9}$/i.test(label || '') &&
      play.players.filter(p=>normalized(p.label).toLowerCase()===normalized(label).toLowerCase()).length===1)
    return label;
}

// The conversation can keep valid earlier drafts without making the two
// turns on either side of a discarded instruction appear adjacent.
export function activeConversation(records) {
  const history = Array.isArray(records) ? records : [];
  const inactive = turn=>['discarded','canceled','stale','undone'].includes(turn?.status);
  const boundary = history.findLastIndex(inactive);
  if (boundary<0) return {previous:history,recent:history,interrupted:false};
  return {previous:history.filter(turn=>!inactive(turn)),recent:history.slice(boundary+1),interrupted:true};
}
const recognizers = [alignDefense, exchange, namedRoute, explicitCoverage, passRequest, motionRequest, playback];
export const isAssignment = decision=>['route','exchange','zone','pass','motion'].includes(decision?.kind);
export const isEditIntent = decision=>decision?.kind==='align' || isAssignment(decision);
export const acceptsPlayerChoice = decision=>decision?.kind==='inspect' || isAssignment(decision);
export function recognizeBoardRequest(instruction, context) {
  if (typeof instruction !== 'string' || !context?.play || instruction.length > 2000) return null;
  const text = normalizeInstruction(instruction);
  if (!text || /[\r\n]/.test(text)) return null;
  const read = inspection(text.replace(/[?？]$/,'').trim());
  if (read) return read;
  if (/[?？]/.test(text) || isReadOnlyRequest(text)) return null;
  for (const recognize of recognizers) {
    const decision = recognize(text, context);
    if (decision) return decision;
  }
  return null;
}

// Keep explicit invariants separate from affirmative actions. For example,
// "don't move X" can accompany an edit to a different assignment.
function preservation(clause) {
  const text = clause.replace(/^(?:并|请|请帮我|please\s+|and\s+)\s*/i,'');
  const protectedObject = text.match(/^(?:不要|别|不许|不|请勿)(?:改变|改动?|修改|调整|移动|动|更改|换掉|替换)\s*(.+)$/)
    || text.match(/^(?:保留|保持)\s*(.+?)(?:不变|原样)?$/)
    || text.match(/^(.+?)\s*(?:保持不变|不动|不变)$/)
    || text.match(/^(?:(?:do not|don['’]t|never) (?:change|move|touch|alter|modify)|without (?:moving|changing)|keep|leave) (?:the |our )?(.+?)(?: (?:unchanged|intact|as is|alone))?$/i);
  if (!protectedObject) return;
  const subject = protectedObject[1].trim().replace(/^(?:原有|现有|原来|原本)的?/,'');
  if (/^(?:球员)?(?:位置|站位)$|^(?:player )?positions?$/i.test(subject))
    return {scope:'positions'};
  if (/^(?:接球人|接球手|接球目标|传球目标|receiver|pass target|intended receiver)$/i.test(subject))
    return {scope:'ball',fields:['receiverId']};
  if (/^(?:球权|持球人|球权归属|possession|ball carrier|ball holder)$/i.test(subject))
    return {scope:'ball',fields:['holderId','holderConfirmed','unconfirmedHolderId']};
  if (/^(?:传球时机|传球时间|传球时序|pass timing)$/i.test(subject))
    return {scope:'ball',fields:['passAt','arriveAt']};
  if (/^(?:进攻|防守)(?:方|球员|阵型|和路线)?$|^(?:offen[cs]e|defen[cs]e)$/i.test(subject))
    return {scope:'side',side:/进攻|offen/i.test(subject) ? 'offense' : 'defense'};
  const named = subject.match(/^([a-z][\da-z-]{0,9})(?:\s*(?:和|与|、|\band\b)\s*([a-z][\da-z-]{0,9}))?\s*(?:的?(?:路线|站位|位置)|['’]s (?:route|position))?$/i);
  if (named && !/^(?:it|them|anything|that|those|routes?|players?|positions?|things|everything|this|both|all)$/i.test(named[1]))
    return {scope:'actors',labels:named.slice(1).filter(Boolean),
      field:/路线|route$/i.test(subject) ? 'routes' : /站位|位置|position$/i.test(subject) ? 'positions' : 'all'};
}

// A trial can directly answer questions about the final geometry. Tactical
// evaluation, comparisons and unknown conditions stay with the model.
const trialOnly = /^(?:请)?(?:不(?:要)?(?:改动?|修改)(?:原图|战术图?|画板|图)?|不(?:要)?生成(?:待应用)?修改|只(?:返回|回复)(?:文字)?(?:结论|结果)|(?:do not|don't) (?:edit|change|modify) (?:anything|the (?:diagram|play|board)))$/i;
const trialRoutes = /^(?:请)?(?:(?:最终|交换后|互换后)?谁(?:跑直线|直插)|(?:其他人|另两人|分别|各自)?(?:向哪边|往哪边|怎么)折|(?:who runs|which player runs) straight)$/i;
const preserveRest = /^(?:(?:其余|其他|其它)(?:的|部分|内容|地方|对象)?(?:都|全部|一律)?(?:保持)?(?:不变|不动|不改|别动|不要改)|(?:不要|别|不)(?:改动?|动)(?:其余|其他|其它)(?:的|部分|内容)?|(?:leave|keep) (?:everything else|the rest) (?:alone|unchanged|intact|as is)|(?:change|modify) nothing else)$/i;
// These adjuncts need a reply from the model but give it no more edit scope.
// Keep tactical qualifiers ("choose a better arrival time") open to planning.
const explanation = /^(?:请?(?:解释|说明|分析)(?:一下|下)?(?:原因|理由|效果|结果|为什么)?|(?:please )?(?:explain|describe|summarize)(?: (?:why|(?:the )?(?:reasons?|results?|effects?|changes?|outcome)|it))?|tell me why)$/i;
const addNote = /^(?:请?(?:添加|加上?|增加)(?:一?[条个处])?(?:标注|注释|备注)|(?:please )?add (?:a note|an annotation))$/i;

// Bind unambiguous requirements even inside a larger request. Conditions,
// questions and unknown clauses still require planning. Negated clauses
// cannot be promoted to an edit or suppress a later explicit requirement.
export function requestedChanges(instruction, context) {
  const single = recognizeBoardRequest(instruction, context);
  if (single) return {decisions:[single],complete:true};
  const text = normalizeInstruction(instruction);
  const trial = requestsSimulation(text);
  const polite = text.match(/^(?:please )?(?:could|would|can) you (?:please )?([^?？]+)[?？]?$/i);
  if ((!trial && !polite && /[?？]/.test(text)) || /^(?:如果|假设|是否|只读|if\b|what if\b)/i.test(text)) return {decisions:[]};
  const parts = clauses(trial ? text.replace(/[?？]/g,'。') : polite?.[1] || text);
  if (!parts.length || parts.length>12) return {decisions:[]};
  if (!context.selectedPlayerIds?.length && context.previous?.length) {
    const {previous,recent,interrupted} = activeConversation(context.previous);
    const earlier = interrupted && !recent.length && recentMotionLabel({...context,previous});
    // Looking up a known ID again cannot substitute for the coach choosing
    // a player when the only apparent antecedent is across this boundary.
    if (earlier && afterMotion(parts[0],earlier)) return {decisions:[],missingRunner:true};
  }
  const decisions = [], forbidden = [], preserve = [];
  let complete = true, needsModel = !!polite, notes = 0, asksForRoutes = false, motionLabel=recentMotionLabel(context);
  for (let i=0; i<parts.length; i++) {
    const previousMotion = motionLabel;
    motionLabel = undefined;
    const part = trial ? parts[i].replace(simulateOnly,'').trim() : parts[i];
    if (trial && (!part || trialOnly.test(part))) continue;
    if (trial && trialRoutes.test(part)) { asksForRoutes=true; continue; }
    // Keep any independent prefix, but do not turn a conditional branch
    // into a mandatory operation merely because the verb followed a comma.
    if (/^(?:如果|假设|假如|若|要是|仅当|只有|除非|否则|(?:only )?if\b|unless\b|provided\b|otherwise\b|when\b)/i.test(part)) {
      complete = false;
      break;
    }
    if (preserveRest.test(part)) continue;
    if (explanation.test(part)) { needsModel=true; continue; }
    if (addNote.test(part)) { notes++; needsModel=true; continue; }
    const rule = preservation(part);
    if (rule) { preserve.push(rule); continue; }
    const denied = negative.test(part);
    const phrase = denied ? part.replace(negative,'').trim() : part
      .replace(/^(?:swapping|exchanging)\s+(?=.+\broutes?\b)/i,match=>trial?'swap ':match)
      .replace(/^(?:只|only\s+)(?=互换|交换|添加|改成|swap\b|add\b)/i,'');
    if (!phrase) { complete=false; continue; }
    // Commas can separate actors, personnel groups, timing and path
    // modifiers. Prefer the longest whole command the grammar can verify.
    let decision;
    for (let end=Math.min(i+3,parts.length); end>i; end--) {
      const command = [phrase,...parts.slice(i+1,end)].join(', ');
      decision = recognizeBoardRequest(command,context);
      if (!decision && previousMotion && !denied) decision = afterMotion(command,previousMotion);
      if (decision) { i=end-1; break; }
    }
    if (!decision && trial && !denied && simulateOnly.test(parts[i]))
      decision = alignDefense('add ' + phrase,context);
    if (!decision) {
      decision = coverage(phrase);
      if (decision) complete = false;
    }
    if (!decision) complete = false;
    else if (denied) forbidden.push(decision);
    else {
      decisions.push(decision);
      if (decision.kind==='motion') motionLabel = decision.labels[0];
    }
  }
  if (asksForRoutes && !decisions.some(d=>d.kind==='exchange' || d.kind==='route')) complete = false;
  return {decisions,forbidden,preserve,complete,trial,needsModel,notes};
}
