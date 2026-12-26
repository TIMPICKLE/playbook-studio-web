import { fieldSVG } from './field.js';
import { t, getLocale } from './i18n.js';
import { escapeHTML as e } from './model.js';
import { getPlayLeague } from './game-formats.js';
import { onboardingLabels } from './onboarding-steps.js';
import { designExamples } from './play-design.js';

const label = (zh, en) => getLocale() === 'en' ? en : zh;
const pageSize = 12;
const homeInputs = new WeakMap();
const libraries = new WeakMap();

// A library visit lives in this tab, separate from the playbook and the
// editor's own search. A new login gets a fresh set of views.
function libraryView(root, {user, book}) {
  let library = libraries.get(root);
  if (!library) {
    library = {views: new Map()};
    libraries.set(root, library);
    const win = root.ownerDocument.defaultView;
    win.addEventListener('scroll', () => {
      const mounted = homeInputs.get(root.firstElementChild);
      if (mounted) mounted.view.top = win.scrollY;
    }, {passive: true});
  }
  if (library.user !== user) {
    library.user = user;
    library.views.clear();
  }
  const key = book?.id;
  if (!library.views.has(key)) library.views.set(key, {filter:'all', query:'', limit:pageSize});
  library.current = library.views.get(key);
  return library.current;
}

export function homeSide(root) {
  const side = libraries.get(root)?.current?.filter;
  return ['offense','defense','special'].includes(side) ? side : undefined;
}

const normalizeSearch = text => text.normalize('NFKC').toLowerCase().replace(/[‐‑–—]/g,'-');
export const playSearchLabel = () => label('搜索战术、阵型、人数、人员组或笔记','Search by play, formation, format, personnel or notes');

// Both surfaces accept the same football shorthand, including pasted 5×5
// and full-width digits. Preserve multi-word title searches such as "Drill 1".
export function playMatcher(query, fallback) {
  const normalized = normalizeSearch(query.trim())
    .replace(/(\d+)\s*(?:v(?:s\.?)?|x|×|对)\s*(\d+)\b/g, '$1v$2 ')
    .replace(/(\d+)\s*(?:人(?:制|\s*\/\s*每方)?|[- ]?a[- ]side|per side)/g, '$1人 ');
  if (!normalized) return () => true;
  const sizes = [];
  const phrase = normalized.replace(/(?:^|\s)(\d+)(?:人|v(\d+))(?=\s|$)/g, (_, a, b) => {
    sizes.push(Number(a));
    if (b) sizes.push(Number(b));
    return ' ';
  }).trim().replace(/\s+/g, ' ');
  return play => {
    const size = getPlayLeague(play, fallback);
    if (sizes.some(n => n !== size)) return false;
    return !phrase || normalizeSearch([play.title,play.formation,play.category,play.personnel,play.notes,
      size === 5 ? 'flag 腰旗' : ''].join(' ')).replace(/\s+/g, ' ').includes(phrase);
  };
}

// Lucide paths for the standalone, unbundled editor.
const paths = {
  spark:'m10 3 2.2 6.8L19 12l-6.8 2.2L10 21l-2.2-6.8L1 12l6.8-2.2L10 3ZM19 2v6m-3-3h6',
  arrow:'M4 12h16m-6-6 6 6-6 6',
  plus:'M5 12h14M12 5v14',
  upload:'M12 15V3m-5 5 5-5 5 5M3 15v4a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-4',
  search:'M21 21l-4.34-4.34M19 11a8 8 0 1 1-16 0 8 8 0 1 1 16 0',
  users:'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M13 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75',
  star:'m12 2 3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z',
  down:'m6 9 6 6 6-6',
};
const icon = key => `<svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${paths[key]}"/></svg>`;

export function firstTaskChecklist(progress, locale = getLocale()) {
  if (!progress || typeof progress !== 'object') return '';
  const copy = onboardingLabels(locale);
  const steps = [['createdPlay','firstTaskCreated'],['routeAdded','firstTaskRoute'],['rehearsed','firstTaskRehearsed'],['exported','firstTaskExported']];
  const completed = steps.filter(([key]) => progress[key] === true).length;
  return `<details class="home-first-task" data-onboarding-ui>
    <summary>${e(copy.firstTaskTitle)} <span>${completed} / ${steps.length} ${e(copy.taskProgress)}</span></summary>
    <p>${e(copy.firstTaskIntro)}</p><ol>${steps.map(([key,label]) => `<li data-first-task="${key}" data-complete="${progress[key] === true}"><span aria-hidden="true">${progress[key] === true ? '✓' : '○'}</span><span>${e(copy[label])}</span><small>${e(progress[key] === true ? copy.taskDone : copy.taskPending)}</small></li>`).join('')}</ol>
    <button type="button" data-cloud-action="enter-editor">${e(copy.taskStart)} →</button>
  </details>`;
}

function filters() {
  return {all:label('全部','All'), favorite:label('收藏','Favorites'), offense:label('进攻','Offense'), defense:label('防守','Defense'), special:label('特勤','Special')};
}

function designBar() {
  const placeholder = label('描述你的想法，例如三档短码，给右侧设计两条快传路线','Describe a play, e.g. two quick options on the right for 3rd & short');
  return `<section class="home-design" aria-labelledby="home-design-label">
    <div class="home-composer">
      <label id="home-design-label" for="home-prompt">${icon('spark')}${label('AI 战术设计','AI play designer')}</label>
      <input id="home-prompt" type="text" autocomplete="off" maxlength="1400" placeholder="${placeholder}">
      <button type="button" data-design-start class="home-primary">${label('开始设计','Start designing')}${icon('arrow')}</button>
    </div>
    <div class="home-examples"><span>${label('本地范例','Local examples')}</span>
      ${designExamples(getLocale()).map(item=>`<button type="button" data-design-start="${item.id}">${item.count}v${item.count} · ${item.title}</button>`).join('')}
    </div></section>`;
}

function results({data, recentPlay, canEdit = true}, {filter = 'all', query = '', limit = pageSize, pinnedId = recentPlay?.id} = {}) {
  const plays = data?.plays ?? (recentPlay ? [recentPlay] : []);
  const recent = recentPlay && plays.find(p => p.id === recentPlay.id);
  const pinned = pinnedId && plays.find(p => p.id === pinnedId);
  const ordered = pinned ? [pinned, ...plays.filter(p => p !== pinned)] : plays;
  const matchesQuery = playMatcher(query, data?.settings?.league);
  const matches = ordered.filter(p => (filter === 'all' || (filter === 'favorite' ? p.favorite : p.book === filter)) && matchesQuery(p));
  const sides = {...filters(), special:label('特勤','Special teams')};
  const visible = matches.slice(0,limit);
  const tourTarget = visible.includes(recent) ? recent : visible[0];
  const cards = visible.map((play,index) => {
    const preview = Array.isArray(play.players) && Array.isArray(play.routes)
      ? fieldSVG({zones:[],annotations:[],...play}, {showGrid:true}, {thumbnail:true,prefix:`home-${index}`}) : '';
    const resume = play === recent && canEdit;
    const action = resume ? onboardingLabels(getLocale()).continueEditing : label('打开战术','Open play');
    const info = [sides[play.book],play.formation,`${getPlayLeague(play,data?.settings?.league)} ${label('人／每方','per side')}`].filter(Boolean).join(' · ');
    return `<article class="home-play ${play === tourTarget ? 'studio-choice-editor' : ''}">
      ${play === recent ? `<h2>${resume ? e(action) : label('最近打开','Recent')}</h2>` : ''}
      <button type="button" data-cloud-action="enter-editor" ${play.id ? `data-home-action="open" data-play-id="${e(play.id)}"` : ''} aria-label="${e(action)}: ${e(play.title)}">
        <span class="home-diagram" inert>${preview}</span>
        <span class="home-caption"><strong>${e(play.title)}</strong>${play.favorite ? icon('star') : ''}</span>
        <span class="home-meta">${e(info)}</span>
      </button>
      ${play.id && !play.reference && preview ? `<button type="button" class="home-review" data-cloud-action="enter-editor" data-home-action="review" data-review-id="${e(play.id)}" aria-label="${label('AI 复盘','AI review')} · ${e(play.title)}">${icon('spark')}${label('AI 复盘','AI review')}</button>` : ''}
    </article>`;
  }).join('');
  return `<div class="home-grid">${cards || `<p role="status">${plays.length ? label('没有匹配的战术','No matching plays') : label('暂无战术','No plays yet')}
    ${plays.length ? `<button type="button" data-home-reset>${label('清除筛选','Clear filters')}</button>` : ''}</p>`}</div>
    ${matches.length > limit ? `<button class="home-more" type="button">${label('显示更多','Show more')} · ${limit} / ${matches.length}</button>` : ''}`;
}

export function studioHome(options = {}, view = {}) {
  const {user,book,cloudUrl,data,canEdit = true,firstTask} = options;
  const empty = user && !book;
  const search = label('搜索战术、阵型、人数或笔记','Search plays, formats or notes');
  const account = user
    ? `<span>${t('cloud.hello')}${e(user.name || user.username || t('cloud.player'))}</span><button type="button" data-cloud-action="logout">${t(user.authMode === 'password' ? 'cloud.signOut' : 'cloud.switchAccount')}</button>`
    : cloudUrl ? `<a href="${e(cloudUrl)}" target="_top">${t('cloud.demoTeamSignIn')}</a>` : '';
  return `<div class="studio-home play-library">
    <header class="home-bar"><img src="./assets/brand/playbook-studio-logo-dark-transparent.svg" width="200" height="42" alt="Playbook Studio">
      <nav class="home-secondary-nav" aria-label="${label('工作区','Workspace')}">
        <button type="button" data-cloud-action="enter-editor">${label('战术板','Editor')}</button>
        <button type="button" class="studio-choice-roster" data-cloud-action="enter-roster">${icon('users')}${t('roster.title')}</button>
      </nav>
      <div class="studio-home-account">${account}</div>
    </header>
    <main class="home-library">
      <div class="home-title"><div><h1>${user && book ? `<button class="home-book" type="button" data-cloud-action="books" aria-haspopup="dialog" aria-label="${t('cloud.switchBookLabel')}${e(book.title)}" title="${t('cloud.switchBook')}">${e(book.title)}${icon('down')}</button>` : e(book?.title || label('我的战术本','My playbook'))}</h1>
        <span>${user ? (book ? t(canEdit ? 'cloud.teamPlays' : 'cloud.readonly') : t('cloud.noBooksIntro')) : t('cloud.demoBadge')} ${data ? `· ${data.plays.length} ${label('个战术',data.plays.length === 1 ? 'play' : 'plays')}` : ''}</span></div>
        ${empty ? `<button data-cloud-action="migrate">${t('cloud.importExisting')}</button><button class="home-primary" data-cloud-action="new">${t('cloud.newTeamBook')}</button>` : canEdit ? `
          <button type="button" data-cloud-action="enter-editor" data-home-action="import">${icon('upload')}${label('导入','Import')}</button>
          <button type="button" data-cloud-action="enter-editor" data-home-action="new">${icon('plus')}${label('新建战术','New play')}</button>` : ''}
      </div>
      ${empty ? `<section class="studio-choice-editor"><h2>${t('cloud.editBook')}</h2><button data-cloud-action="enter-editor">${t('cloud.enterBook')} →</button></section>` : `
      ${canEdit && data ? designBar() : ''}
      <div class="home-tools"><div class="home-tabs" role="group" aria-label="${label('战术筛选','Filter plays')}">
        ${Object.entries(filters()).map(([key,text])=>`<button type="button" data-home-filter="${key}" aria-pressed="${key === (view.filter || 'all')}">${text}</button>`).join('')}
      </div><label>${icon('search')}<input type="search" autocomplete="off" aria-label="${playSearchLabel()}" placeholder="${search}"></label></div>
      <div class="home-results">${results(options,view)}</div>
      ${canEdit ? firstTaskChecklist(firstTask) : ''}`}
      <details class="home-shortcuts"><summary>${label('更多工具','More tools')}</summary>
        <button type="button" data-cloud-action="enter-analysis">${label('对阵分析','Analysis')}</button>
        ${user ? '' : `<a class="home-guide" href="./landing.html">${t('cloud.demoGuide')}</a>`}
      </details>
    </main></div>`;
}

export function mountHome(root, options) {
  // Only keep the design prompt and caret during a live refresh of this
  // mounted book. Returning from another page restores the library, not drafts.
  const view = libraryView(root, options);
  const previous = homeInputs.get(root.firstElementChild);
  const restore = previous?.view === view ? previous.read() : null;
  const win = root.ownerDocument.defaultView;
  if (restore) view.query = restore.query;
  // A new "Recent" badge shouldn't move a card out from under a reader
  // who was already part-way down a long list.
  if (!view.top && view.limit === pageSize) view.pinnedId = options.recentPlay?.id ?? null;
  root.innerHTML = studioHome(options, view);
  const page = root.firstElementChild;
  const search = root.querySelector('input[type=search]');
  if (!search) return;
  const list = root.querySelector('.home-results');
  const buttons = root.querySelectorAll('[data-home-filter]');
  const prompt = root.querySelector('#home-prompt');
  search.value = view.query;
  homeInputs.set(page,{view,read() {
    const active=root.ownerDocument.activeElement;
    const focus=active===search?'search':active===prompt?'prompt':null;
    return {query:search.value,text:prompt?.value,focus,
      selection:focus?[active.selectionStart,active.selectionEnd]:null};
  }});
  if (restore) {
    if (prompt) prompt.value=restore.text || '';
    if (restore.focus) {
      const field=restore.focus==='search'?search:prompt;
      field?.focus({preventScroll:true});
      field?.setSelectionRange(...restore.selection);
    }
  } else if (view.top || view.returnId) {
    // Both routers reset scroll and focus after mounting the destination.
    const {top,returnId} = view;
    const initialFocus = root.ownerDocument.activeElement;
    win.requestAnimationFrame(() => {
      if (root.firstElementChild !== page || root.hidden) return;
      const active = root.ownerDocument.activeElement;
      if (active !== initialFocus && !active?.matches('[data-cloud-action^="enter-"],body')) return;
      const target = [...list.querySelectorAll('[data-play-id]')].find(btn => btn.dataset.playId === returnId);
      target?.focus({preventScroll:true});
      win.scrollTo?.({top:top || 0,behavior:'instant'});
    });
  }
  page.addEventListener('click', event => {
    const button = event.target.closest('[data-cloud-action]');
    if (!button) return;
    view.top = win.scrollY;
    view.returnId = button.dataset.playId || button.dataset.reviewId;
  });
  function update(more = false) {
    view.limit = more ? view.limit + pageSize : pageSize;
    view.query = search.value;
    view.returnId = undefined;
    if (!more) view.pinnedId = options.recentPlay?.id ?? null;
    list.innerHTML = results(options,view);
    if (more) list.querySelectorAll('[data-home-action="open"]')[view.limit-pageSize]?.focus();
  }
  search.addEventListener('input', () => update());
  buttons.forEach(button => button.addEventListener('click', () => {
    view.filter = button.dataset.homeFilter;
    buttons.forEach(item => item.setAttribute('aria-pressed',String(item === button)));
    update();
  }));
  list.addEventListener('click', event => {
    if (event.target.closest('.home-more')) update(true);
    if (event.target.closest('[data-home-reset]')) {
      search.value = '';
      root.querySelector('[data-home-filter="all"]').click();
      search.focus();
    }
  });
  const composer = root.querySelector('.home-design');
  if (!composer) return;
  composer.addEventListener('click', event => {
    const start = event.target.closest('[data-design-start]');
    if (start) options.onDesign?.({example:start.dataset.designStart, instruction:prompt.value.trim()});
  });
  prompt.addEventListener('keydown', event => {
    if (event.key === 'Enter' && !event.isComposing && event.keyCode !== 229) {
      event.preventDefault();
      composer.querySelector('[data-design-start]').click();
    }
  });
}
