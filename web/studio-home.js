import { fieldSVG } from './field.js';
import { t, getLocale } from './i18n.js';
import { escapeHTML as e } from './model.js';
import { getPlayLeague } from './game-formats.js';
import { onboardingLabels } from './onboarding-steps.js';

const label = (zh, en) => getLocale() === 'en' ? en : zh;
const pageSize = 12;

// Lucide paths for the standalone, unbundled editor.
const paths = {
  plus:'M5 12h14M12 5v14',
  upload:'M12 15V3m-5 5 5-5 5 5M3 15v4a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-4',
  search:'M21 21l-4.34-4.34M19 11a8 8 0 1 1-16 0 8 8 0 1 1 16 0',
  users:'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M13 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75',
  star:'m12 2 3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z',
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
  return {all:label('全部','All'), favorite:label('收藏','Favorites'), offense:label('进攻','Offense'), defense:label('防守','Defense')};
}

function results({data, recentPlay, canEdit = true}, filter = 'all', query = '', limit = pageSize) {
  const plays = data?.plays ?? (recentPlay ? [recentPlay] : []);
  const recent = recentPlay && plays.find(p => p.id === recentPlay.id);
  const ordered = recent ? [recent, ...plays.filter(p => p !== recent)] : plays;
  const matches = ordered.filter(p => (filter === 'all' || (filter === 'favorite' ? p.favorite : p.book === filter)) &&
    [p.title,p.formation,p.category,p.personnel].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
  const sides = {...filters(), special:label('特勤','Special teams')};
  const cards = matches.slice(0,limit).map((play,index) => {
    const preview = Array.isArray(play.players) && Array.isArray(play.routes)
      ? fieldSVG({zones:[],annotations:[],...play}, {showGrid:true}, {thumbnail:true,prefix:`home-${index}`}) : '';
    const resume = play === recent && canEdit;
    const action = resume ? onboardingLabels(getLocale()).continueEditing : label('打开战术','Open play');
    const info = [sides[play.book],play.formation,`${getPlayLeague(play,data?.settings?.league)} ${label('人／每方','per side')}`].filter(Boolean).join(' · ');
    return `<article class="home-play ${play === recent ? 'studio-choice-editor' : ''}">
      ${play === recent ? `<h2>${resume ? e(action) : label('最近打开','Recent')}</h2>` : ''}
      <button type="button" data-cloud-action="enter-editor" ${play.id ? `data-home-action="open" data-play-id="${e(play.id)}"` : ''} aria-label="${e(action)}: ${e(play.title)}">
        <span class="home-diagram" inert>${preview}</span>
        <span class="home-caption"><strong>${e(play.title)}</strong>${play.favorite ? icon('star') : ''}</span>
        <span class="home-meta">${e(info)}</span>
      </button>
    </article>`;
  }).join('');
  return `<div class="home-grid">${cards || `<p role="status">${plays.length ? label('没有匹配的战术','No matching plays') : label('暂无战术','No plays yet')}</p>`}</div>
    ${matches.length > limit ? `<button class="home-more" type="button">${label('显示更多','Show more')} · ${limit} / ${matches.length}</button>` : ''}`;
}

export function studioHome(options = {}) {
  const {user,book,cloudUrl,data,canEdit = true,firstTask} = options;
  const empty = user && !book;
  const search = label('搜索战术、阵型','Search plays or formations');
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
      <div class="home-title"><div><h1>${e(book?.title || label('我的战术本','My playbook'))}</h1>
        <span>${user ? (book ? t(canEdit ? 'cloud.teamPlays' : 'cloud.readonly') : t('cloud.noBooksIntro')) : t('cloud.demoBadge')} ${data ? `· ${data.plays.length} ${label('个战术',data.plays.length === 1 ? 'play' : 'plays')}` : ''}</span></div>
        ${empty ? `<button data-cloud-action="migrate">${t('cloud.importExisting')}</button><button class="home-primary" data-cloud-action="new">${t('cloud.newTeamBook')}</button>` : canEdit ? `
          <button type="button" data-cloud-action="enter-editor" data-home-action="import">${icon('upload')}${label('导入','Import')}</button>
          <button type="button" class="home-primary" data-cloud-action="enter-editor" data-home-action="new">${icon('plus')}${label('新建战术','New play')}</button>` : ''}
      </div>
      ${empty ? `<section class="studio-choice-editor"><h2>${t('cloud.editBook')}</h2><button data-cloud-action="enter-editor">${t('cloud.enterBook')} →</button></section>` : `
      <div class="home-tools"><div class="home-tabs" role="group" aria-label="${label('战术筛选','Filter plays')}">
        ${Object.entries(filters()).map(([key,text])=>`<button type="button" data-home-filter="${key}" aria-pressed="${key === 'all'}">${text}</button>`).join('')}
      </div><label>${icon('search')}<input type="search" aria-label="${search}" placeholder="${search}"></label></div>
      <div class="home-results">${results(options)}</div>
      ${canEdit ? firstTaskChecklist(firstTask) : ''}`}
      <details class="home-shortcuts"><summary>${label('更多工具','More tools')}</summary>
        <button type="button" data-cloud-action="enter-analysis">${label('对阵分析','Analysis')}</button>
        ${user ? '' : `<a class="home-guide" href="./landing.html">${t('cloud.demoGuide')}</a>`}
      </details>
    </main></div>`;
}

export function mountHome(root, options) {
  root.innerHTML = studioHome(options);
  const search = root.querySelector('input[type=search]');
  if (!search) return;
  const list = root.querySelector('.home-results');
  const buttons = root.querySelectorAll('[data-home-filter]');
  let filter = 'all', limit = pageSize;
  function update(more = false) {
    limit = more ? limit + pageSize : pageSize;
    list.innerHTML = results(options,filter,search.value,limit);
    if (more) list.querySelectorAll('.home-play button')[limit-pageSize]?.focus();
  }
  search.addEventListener('input', () => update());
  buttons.forEach(button => button.addEventListener('click', () => {
    filter = button.dataset.homeFilter;
    buttons.forEach(item => item.setAttribute('aria-pressed',String(item === button)));
    update();
  }));
  list.addEventListener('click', event => { if (event.target.closest('.home-more')) update(true); });
}
