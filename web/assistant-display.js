// The conversation and tool contracts keep their original data. This module
// projects them into text and a small, inert set of elements for the coach.
const objectId = /\b(?:proposal-[\w-]+-\d+|[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}|[0-9a-f]{6,12}(?:…|\.{3})[0-9a-f]{3,12})\b/gi;

// Number duplicates against the full unit, never a filtered picker list
// whose order changes as other opponents are selected.
export function positionLabel(players,player,en) {
  const label = p => (p.label || '').replace(/[\r\n|*]/g,' ').trim() || (en?'Player':'球员');
  const key = p => label(p).normalize('NFKC').toLowerCase();
  const name = label(player), base = key(player);
  const peers = players.filter(p=>p.side===player.side && key(p)===base);
  if (peers.length<2 || !peers.some(p=>p.id===player.id)) return name;
  const side = Math.sign(player.x-50);
  const location = side===0 ? (en?'middle':'中路') : side<0 ? (en?'left':'左侧') : (en?'right':'右侧');
  const ordered = peers.sort((a,b)=>a.x-b.x || a.y-b.y);
  const rank = ordered.findIndex(p=>p.id===player.id)+1;
  const ordinal = ordered.some(p=>p.id!==player.id && Math.sign(p.x-50)===side)
    ? (en?', #'+rank+' '+name+' from left':'，左起第 '+rank+' 个 '+name) : '';
  return en ? name+' ('+location+ordinal+')' : name+'（'+location+ordinal+'）';
}

// Skip only structured data. Braces in quoted strings do not end a block,
// and an incomplete object consumes the remaining provider text.
function stripPayloads(value) {
  const text = value.replace(/\x60{3}\s*json\b[\s\S]*?(?:\x60{3}|$)/gi, '\n');
  const opening = /\{\s*(?=\\?"|[\w-]+\s*:|\})|\[\s*(?=[{"\[])/g;
  let start = 0, visible = '', match;
  while ((match = opening.exec(text))) {
    visible += text.slice(start, match.index);
    let depth = 1, quoted = false, i = opening.lastIndex;
    for (; i < text.length && depth; i++) {
      const ch = text[i];
      if (quoted && ch === '\\') i++;
      else if (ch === '"') quoted = !quoted;
      else if (!quoted && (ch === '{' || ch === '[')) depth++;
      else if (!quoted && (ch === '}' || ch === ']')) depth--;
    }
    start = opening.lastIndex = i;
  }
  return (visible + text.slice(start)).replace(/^\s*\x60{3}\s*$/gm, '');
}

export function readableText(value, fallback = '', key = '') {
  if (typeof value !== 'string') return fallback;
  const text = (key ? value.split(key).join('•••') : value)
    .replace(/\r\n?/g, '\n')
    .replace(/data:(?:image\/|application\/pdf)[^\s]+/gi, '')
    .replace(objectId, '').trim();
  return stripPayloads(text).trim() || fallback;
}

const own = (table, key) => typeof key === 'string' && Object.hasOwn(table, key);
const array = x => Array.isArray(x) ? x : [];

// Translate leaked implementation names in prose, never in requests, tool
// results, saved notes, or the operations the coach actually approves.
const commands = {
  defense_formation:['防守布阵','defensive alignment'], formation_apply:['更换阵型','change formation'],
  opponents_set:['设置对手','set opponents'], route_exchange:['调整路线归属','route transfer'],
  read_board:['读取战术板','inspect diagram'], read_editor:['查看工作区','inspect workspace'],
  preview_edit:['试算战术','preview changes'], preview_actions:['预览操作','preview actions'],
  move_player:['调整站位','move player'], play_update:['调整战术信息','update play'],
  resolve_player:['定位球员','find player'], resolve_players:['定位球员','find players'],
  submit_result:['确认结果','check result'], get_command_schema:['检查操作条件','check requirements'],
  list_capabilities:['可用操作','available actions'], capabilities:['可用操作','available actions'],
};
export function coachAnswer(text,locale) {
  const en = locale === 'en';
  return text
    .replace(/[（(]\s*[,，]\s*/g,m=>m[0])
    .replace(/[（(]\s*(?:(?:ID|编号)\s*[:：]?\s*)?[）)]/gi,'')
    .replace(/\x60?(?:capabilities\.?)?\s*\bassignsCoverage\s*[:=]\s*false\b\x60?/gi,en?' alignment only':'仅布阵，不指定覆盖')
    .replace(/(?:命令(?:就)?(?:是|为)\s*)?\x60?defense_formation\x60?\s*[（(]\s*\x60?mode\s*[:：=]\s*(add|reset)\x60?\s*[）)]/gi,
      (_,mode) => en ? (mode==='add'?'add defense':'reset defense') : (mode==='add'?'添加防守阵型':'重设防守阵型'))
    .replace(/\x60?\b([a-z]+(?:_[a-z]+)*)\b\x60?/g,(raw,name)=>own(commands,name)?commands[name][en?1:0]:raw)
    .trim();
}

export function traceStep(event, key) {
  if (event.type === 'validation_error') return {step:'validation',issue:true,reason:event.reason,retrying:event.retrying === true};
  if (event.type === 'result') return {step:'result', kind:event.kind};
  const { name, args } = event;
  let evidence;
  if (typeof event.summary === 'string') {
    try { evidence = JSON.parse(event.summary); } catch { /* Truncated evidence is optional. */ }
  }
  const step = {step:name, issue:!!evidence?.error};
  if (name === 'resolve_player' || name === 'resolve_players') {
    const groups = name === 'resolve_player' ? [evidence] : array(evidence?.results);
    const selectors = name === 'resolve_player' ? [args] : array(args?.selectors);
    const labels = selectors.slice(0, 4).map(item => {
      const label = item?.label || item?.role || item?.name || (item?.number && '#' + item.number);
      const text = readableText(label, '', key);
      return /^[\p{L}\p{N} .#'’\-]{1,32}$/u.test(text) ? text : '';
    }).filter(Boolean);
    step.subject = [...new Set(labels)].join(' · ').slice(0, 72);
    step.ambiguous = groups.some(group => group?.status === 'ambiguous');
    step.issue ||= groups.some(group => group?.error || group?.status === 'missing');
  } else if (name === 'preview_edit' || name === 'preview_actions') {
    step.count = Number.isInteger(event.previewCount) && event.previewCount > 0 && event.previewCount <= 20
      ? event.previewCount : array(name === 'preview_edit' ? args?.operations : args?.actions).length;
  }
  return step;
}

export function describeStep(entry, lang) {
  if (entry.recovered) return entry.step === 'validation' ? lang.rechecked : lang.revisedTrial;
  if (entry.step === 'validation' && own(lang.checkSubjects,entry.reason))
    return [lang.checkSubjects[entry.reason],entry.retrying ? lang.recheck : lang.checkNeeded].join(' · ');
  const { steps, outcomes } = lang;
  const title = entry.step === 'result' && own(outcomes, entry.kind) ? outcomes[entry.kind]
    : own(steps, entry.step) ? steps[entry.step] : steps.other;
  const detail = entry.ambiguous ? lang.ambiguous : entry.issue && entry.step !== 'validation' ? lang.checkNeeded
    : entry.count ? lang.changeCount.replace('{count}', String(entry.count)) : '';
  return [title, entry.subject, detail].filter(Boolean).join(' · ');
}

// Translate the measured movement in a proposal, without changing the model's
// coordinate system, turn records or undo labels.
export function changeText(text) {
  text = text
    .replace(/ · 路线 · ([a-z_]+) · 折点深度 (-?[\d.]+) ((?:图示)?码) · (向内|向外) · 终点深度 (-?[\d.]+) \3/g,
      (_, name, depth, unit, side, end) => ' · ' + concept(name) + ' 路线 · ' + depth + ' ' + unit + '处' + (side === '向内' ? '内切' : '外切') + '，终点 ' + end + ' ' + unit)
    .replace(/ · route · ([a-z_]+) · break depth (-?[\d.]+) ((?:grid )?yd) · (inside|outside) · end depth (-?[\d.]+) \3/g,
      (_, name, depth, unit, side, end) => ' · ' + concept(name) + ' · break ' + side + ' at ' + depth + ' ' + unit + ', finish at ' + end + ' ' + unit);
  return text.replace(/ · (移动站位|move) · x (-?\d+(?:\.\d+)?) (码|图示码|yd|grid yd) · y (-?\d+(?:\.\d+)?) \3(?= · |\n|$)/g, (_, move, dx, unit, dy) => {
    const en = move === 'move', x = Number(dx), y = Number(dy);
    const parts = en
      ? [x && Math.abs(x) + ' ' + unit + ' ' + (x > 0 ? 'right' : 'left'), y && Math.abs(y) + ' ' + unit + ' ' + (y > 0 ? 'upfield' : 'back')]
      : [x && (x > 0 ? '向右' : '向左') + ' ' + Math.abs(x) + ' ' + unit, y && (y > 0 ? '前移' : '后移') + ' ' + Math.abs(y) + ' ' + unit];
    return ' · ' + (parts.filter(Boolean).join(' · ') || (en ? 'Position unchanged' : '站位不变'));
  });
}

function concept(name) {
  return name.charAt(0).toUpperCase() + name.slice(1).replaceAll('_', ' ');
}

export function appendChange(parent, text) {
  const doc = parent.ownerDocument;
  for (const [index,line] of text.split('\n').entries()) {
    const row = doc.createElement('span');
    row.className = 'ba-change';
    if (index) parent.append('\n');
    const value = changeText(line);
    const subject = value.match(/^([\p{L}\d#-]{1,12}) · /u);
    if (subject) {
      const marker = doc.createElement('strong');
      marker.textContent = subject[1];
      row.append(marker);
    }
    const detail = value.slice(subject?.[1].length || 0);
    let start = 0;
    for (const match of detail.matchAll(/-?\d+(?:\.\d+)? (?:码|yd)/g)) {
      const unit = doc.createElement('span');
      unit.className = 'ba-yardage';
      unit.textContent = match[0];
      row.append(detail.slice(start, match.index), unit);
      start = match.index + match[0].length;
    }
    row.append(detail.slice(start));
    parent.append(row);
  }
}

function inline(node, line) {
  // Even text inside a formatting span must never be interpreted as HTML.
  let start = 0;
  for (const match of line.matchAll(/\*\*([^*\n]+)\*\*|\x60([^\x60\n]+)\x60/g)) {
    const mark = node.ownerDocument.createElement(match[1] ? 'strong' : 'code');
    mark.textContent = match[1] || match[2];
    node.append(line.slice(start, match.index), mark);
    start = match.index + match[0].length;
  }
  node.append(line.slice(start));
}

function tableCells(line) {
  if (!line?.includes('|')) return [];
  return line.replace(/^\|/, '').replace(/(?<!\\)\|$/, '').split(/(?<!\\)\|/)
    .map(cell => cell.replaceAll('\\|','|').trim());
}

// Require a header, a Markdown divider and at least one matching row. A
// coach's "X | Z" shorthand on its own is still just a line of text.
function appendTable(article, lines, index) {
  const divider = tableCells(lines[index + 1]);
  if (divider.length < 2 || !divider.every(s => /^:?-+:?$/.test(s))) return 0;
  const headers = tableCells(lines[index]);
  if (headers.length !== divider.length) return 0;
  const rows = [];
  for (let n = index + 2; n < lines.length; n++) {
    const cells = tableCells(lines[n]);
    if (cells.length !== headers.length) break;
    rows.push(cells);
  }
  if (!rows.length) return 0;
  const doc = article.ownerDocument;
  if (headers.length > 3) {
    // A wide scouting report would need sideways scrolling in the dock.
    for (const row of rows) {
      const list = doc.createElement('dl');
      row.forEach((value,i) => {
        const term = doc.createElement('dt'), detail = doc.createElement('dd');
        inline(term, headers[i]); inline(detail, value);
        list.append(term, detail);
      });
      article.append(list);
    }
  } else {
    const table = doc.createElement('table');
    const head = doc.createElement('thead'), body = doc.createElement('tbody');
    for (const row of [headers, ...rows]) {
      const tr = doc.createElement('tr');
      row.forEach((value,i) => {
        const cell = doc.createElement(row === headers || !i ? 'th' : 'td');
        if (row === headers || !i) cell.setAttribute('scope', row === headers ? 'col' : 'row');
        inline(cell, value);
        tr.append(cell);
      });
      (row === headers ? head : body).append(tr);
    }
    table.append(head, body);
    article.append(table);
  }
  return rows.length + 2;
}

export function appendAnswer(parent, text, className = 'ba-answer') {
  const doc = parent.ownerDocument, article = doc.createElement('div');
  article.className = className;
  let list;
  const source = text.split('\n'), lines = source.map(s => s.trim());
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line) { list = null; continue; }
    if (line.includes('|')) {
      const count = appendTable(article, lines, i);
      if (count) { list = null; i += count - 1; continue; }
    }
    const entry = line.match(/^(?:[-*•]|(\d{1,3})[.、)])\s+(.+)/);
    if (entry) {
      const tag = entry[1] ? 'ol' : 'ul';
      const parent = /^\s/.test(source[i]) && list?.lastElementChild;
      let group = parent ? parent.lastElementChild : list;
      if (group?.localName !== tag) {
        group = doc.createElement(tag);
        if (entry[1]) group.start = Number(entry[1]);
        (parent || article).append(group);
        if (!parent) list = group;
      }
      const item = doc.createElement('li');
      inline(item, entry[2]);
      group.append(item);
    } else {
      list = null;
      if (/^(?:-{3,}|\*{3,}|_{3,})$/.test(line)) { article.append(doc.createElement('hr')); continue; }
      const quote = line.match(/^>\s+(.+)/);
      const title = line.match(/^#{1,6}\s+(.+)/);
      const block = doc.createElement(title ? 'h4' : quote ? 'blockquote' : 'p');
      inline(block, title?.[1] || quote?.[1] || changeText(line));
      article.append(block);
    }
  }
  parent.append(article);
  return article;
}

// A CJK character takes roughly twice the space of a Latin letter. Keep short
// answers open, including short lists split over several lines.
const readingWidth = text => text.length + (text.match(/[^\x00-\xff]/gu)?.length || 0);
export function longAnswer(text) {
  const width = readingWidth(text);
  return width > 600 || width > 180 && text.split('\n').filter(line => line.trim()).length > 10;
}

function shortenBlock(block, budget) {
  if (readingWidth(block.textContent) <= budget * 1.2) return;
  let prefix = '', width = 0;
  for (const char of block.textContent) {
    prefix += char;
    width += readingWidth(char);
    if (width >= budget) break;
  }
  const sentence = prefix.match(/^.*[。！？]|^.*[.!?](?=\s)/u)?.[0];
  block.textContent = sentence?.length >= prefix.length / 2 ? sentence : prefix.replace(/\s+\S{0,18}$/u, '') + '…';
}

// Use the rendered blocks, so the lead never exposes Markdown delimiters or
// provider data. Keep list numbering and table headers with the first rows.
export function answerLead(article) {
  const lead = article.cloneNode(false);
  for (const block of article.children) {
    if (block.localName === 'hr') continue;
    const copy = block.cloneNode(true);
    if (copy.matches('ul,ol,table,dl')) {
      const rows = copy.localName === 'table' ? copy.querySelector('tbody') : copy;
      const limit = copy.localName === 'dl' ? 8 : 2;
      while (rows.childElementCount > limit) rows.lastElementChild.remove();
      for (const nested of copy.querySelectorAll('ul,ol')) nested.remove();
      for (const cell of copy.querySelectorAll('th,td,dt,dd,li')) shortenBlock(cell, cell.localName === 'li' ? 96 : 40);
    } else shortenBlock(copy, 200);
    lead.append(copy);
    if (copy.matches('ul,ol,dl,table') || readingWidth(lead.textContent) >= 120 || lead.childElementCount >= 3) break;
  }
  return lead;
}
