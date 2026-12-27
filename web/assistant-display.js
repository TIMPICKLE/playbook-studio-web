// The conversation and tool contracts keep their original data. This module
// projects them into text and a small, inert set of elements for the coach.
const objectId = /\b(?:proposal-[\w-]+-\d+|[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})\b/gi;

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

export function traceStep(event, key) {
  if (event.type === 'validation_error') return {step:'validation', issue:true};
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
      const label = item?.role || item?.name || (item?.number && '#' + item.number);
      const text = readableText(label, '', key);
      return /^[\p{L}\p{N} .#'’\-]{1,32}$/u.test(text) ? text : '';
    }).filter(Boolean);
    step.subject = [...new Set(labels)].join(' · ').slice(0, 72);
    step.ambiguous = groups.some(group => group?.status === 'ambiguous');
    step.issue ||= groups.some(group => group?.error || group?.status === 'missing');
  } else if (name === 'preview_edit' || name === 'preview_actions') {
    step.count = array(name === 'preview_edit' ? args?.operations : args?.actions).length;
  }
  return step;
}

export function describeStep(entry, lang) {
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
    .replace(/ · 路线 · ([a-z_]+) · 折点深度 (-?[\d.]+) 码 · (向内|向外) · 终点深度 (-?[\d.]+) 码/g,
      (_, name, depth, side, end) => ' · ' + concept(name) + ' 路线 · ' + depth + ' 码处' + (side === '向内' ? '内切' : '外切') + '，终点 ' + end + ' 码')
    .replace(/ · route · ([a-z_]+) · break depth (-?[\d.]+) yd · (inside|outside) · end depth (-?[\d.]+) yd/g,
      (_, name, depth, side, end) => ' · ' + concept(name) + ' · break ' + side + ' at ' + depth + ' yd, finish at ' + end + ' yd');
  return text.replace(/ · (移动站位|move) · x (-?\d+(?:\.\d+)?) (?:码|yd) · y (-?\d+(?:\.\d+)?) (?:码|yd)$/, (_, move, dx, dy) => {
    const en = move === 'move', x = Number(dx), y = Number(dy);
    const parts = en
      ? [x && Math.abs(x) + ' yd ' + (x > 0 ? 'right' : 'left'), y && Math.abs(y) + ' yd ' + (y > 0 ? 'upfield' : 'back')]
      : [x && (x > 0 ? '向右' : '向左') + ' ' + Math.abs(x) + ' 码', y && (y > 0 ? '前移' : '后移') + ' ' + Math.abs(y) + ' 码'];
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
