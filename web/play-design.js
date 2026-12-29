import { validatePlay, addRoute, uid } from './model.js';
import { LEAGUE_SIZES } from './game-formats.js';
import { formationCatalog } from './formation-layout.js';
import { makeAlignedPlay } from './formation-operations.js';
import { proposeEdit } from './assistant-proposal.js';

// All starters are fresh diagrams. They never copy the coach's roster or current play.
export function designExamples(locale) {
  const en = locale === 'en';
  return [
    {id:'flag', count:5, book:'offense', formation:'Flag 5 Spread', title:en?'Slant & flat':'斜插配短外切',
      notes:en?'X cuts inside while Y releases to the flat. Rehearse the quick throw to X, then try the outlet to Y.':'X 向内斜插，Y 短距离外切。先演练快传给 X，再试试把传球目标改为 Y。'},
    {id:'flood', count:11, book:'offense', formation:'Gun Trips', title:en?'Flood right':'右侧三层',
      notes:en?'Z clears the sideline, Y breaks out and RB releases underneath. Compare Y and RB at the release.':'Z 拉开纵深，Y 外切，RB 接应短传。定格在出手时刻，检查 Y 与 RB 的落点间距。'},
    {id:'shell', count:11, book:'defense', formation:'4–3', title:en?'Two deep':'双深区防守',
      notes:en?'SS and FS split the deep field. Watch the space behind the flat defenders. Front rush paths are left open.':'SS 和 FS 各守一侧深区，留意两侧短区身后的空间。前线冲传路线留给教练安排。'},
  ];
}

function drawExample(play, id) {
  const route = (label,points,duration) => addRoute(play,label,points,'route',{duration});
  const pass = (label,passAt,arriveAt) => Object.assign(play.ball,{receiverId:play.players.find(p=>p.label===label).id,passAt,arriveAt});
  if (id === 'flag') {
    route('X',[[16,61],[41,48]],2.5);
    route('Y',[[30,65],[6,62]],2);
    route('C',[[50,54],[60,54]],2.4);
    route('Z',[[84,25]],4);
    pass('X',1.1,1.8);
  } else if (id === 'flood') {
    route('X',[[13,34],[46,34]],4.8);
    route('Z',[[87,16]],4.3);
    route('Y',[[72,45],[95,45]],3.7);
    route('RB',[[67,73],[91,62]],2.8);
    route('H',[[80,60],[52,57]],3);
    pass('Y',2.2,3.1);
  } else {
    // CB is not a unique label. Assign corners by side of the diagram.
    for (const p of play.players) {
      const spot = {SS:[25,20,24,11,'DEEP ½'],FS:[75,20,24,11,'DEEP ½'],
        CB:[p.x<50?12:88,52,11,8,'FLAT'],W:[31,41,10,9,'HOOK'],S:[69,41,10,9,'HOOK'],M:[50,35,10,10,'MIDDLE']}[p.label];
      if (!spot) continue;
      const [x,y,rx,ry,label] = spot;
      const coverageRouteId = uid();
      play.zones.push({id:uid(),coverageRouteId,x,y,rx,ry,label,color:'#88bfff'});
      play.routes.push({id:coverageRouteId,playerId:p.id,points:[{x:p.x,y:p.y},{x,y}],kind:'route',color:p.color,
        smooth:false,endCap:'arrow',delay:0,duration:p.label==='CB'?1:2,optional:false});
    }
  }
}

export function designSeed(options = {},locale = 'zh-CN') {
  const example = designExamples(locale).find(item=>item.id===options.example);
  const instruction = options.instruction || '';
  const format = /(^|\D)(11|12|[5-9])\s*(?:v(?:s\.?)?\s*\2(?!\d)|人制?)/i;
  const count = example?.count || Number(instruction.match(format)?.[2] || options.count || 11);
  const intent = instruction.replace(format,'$1').trim();
  const opening = intent.replace(/^(?:(?:请|帮我|给我)*\s*(?:设计|画|做|生成|创建)(?:一套|一个)?|(?:create|make|draw|design)\s+(?:an?\s+)?)\s*/i, '');
  const namedDefense = opening.match(/^((?:\d{1,2}\s*[-–—]\s*){1,2}\d{1,2}|nickel|dime)\s*(?:防守|defen[cs](?:e|ive))/i);
  const defense = namedDefense || /^(防守|defen[cs]e|defensive|cover\s*[0-9])/i.test(opening);
  const book = example?.book || options.book || (defense?'defense':'offense');
  if (!LEAGUE_SIZES.includes(count) || !['offense','defense'].includes(book) ||
      (!example && options.alignment != null && options.formation != null))
    throw Error(locale==='en'?'Select a compatible formation.':'请选择适用的阵型。');
  const title = example?.title || options.title?.trim() || (locale==='en'?'New play':'新战术');
  const formation = (example || options).formation || (book==='defense' && namedDefense?.[1]) || formationCatalog({side:book,count}).presets[0];
  const spec = !example && options.alignment != null ? {alignment:options.alignment} : {formation};
  const play = makeAlignedPlay({book,count,title,category:!example && options.category?.trim(),...spec}, {locale});
  if (example) {
    play.notes = example.notes;
    drawExample(play,example.id);
  }
  return validatePlay(play);
}

export function designPrompt(play, text, locale) {
  const side = locale==='en' ? play.book : play.book==='defense'?'防守':'进攻';
  const context = `${play.league}v${play.league} · ${side} · ${play.formation}`;
  return locale==='en'
    ? `Design this draft (${context}). Keep the format and side. Use editable assignments. Coach request:\n${text.trim()}`
    : `设计这套草稿（${context}）。保持人数制和攻防方，用可编辑的图上动作实现。教练要求如下\n${text.trim()}`;
}

export function applyDesign(play,result,locale) {
  if (result?.kind !== 'edit') throw Error(locale==='en'?'No draft changes returned.':'未返回草稿修改。');
  return proposeEdit(play,result.operations || [result.operation],{locale,designDraft:true});
}
