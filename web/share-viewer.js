import { validatePlay } from './model.js';
import { fieldSVG, updateAnimation } from './field.js';
import { createPlaybackClock } from './playback-clock.js';
import { getFilmTimeline, formatFilmTime } from './coach-film-model.js';
import { positionLabels, practiceGuide } from './share-practice.js';
import { getLocale, setLocale } from './i18n.js';

const copy = {
  loading:['正在加载战术…','Loading play…'], missing:['分享链接无效或已撤销','Invalid or revoked link'],
  invalid:['战术数据无法读取','Unreadable play data'], expired:['分享链接已过期或已撤销','Share link expired or revoked'],
  failed:['无法加载战术','Could not load play'], denied:['此账号无权查看该战术','This account cannot view the play'],
  limited:['请求过于频繁，请稍后重试','Too many requests. Try again later.'],
  team:['队内战术','Team play'], public:['公开战术','Public play'],
  credentials:['账号或密码不正确','Incorrect username or password'],
  username:['账号','Username'], password:['密码','Password'], login:['登录查看','Sign in to view'],
  retry:['重试','Retry'], position:['我的位置','My position'], all:['全队','All'], notes:['教练笔记','Coach notes'],
  speed:['慢放 0.5×','Slow motion 0.5×'], loop:['循环播放','Loop playback'],
  moments:['跳到关键时刻','Jump to key moments'], seconds:['秒','seconds'],
  created:['分享于','Shared'], expiry:['到期时间','Expires'], play:['播放','Play'], pause:['暂停','Pause'],
  replay:['重新播放','Replay'], seek:['播放进度','Seek'], fullscreen:['全屏','Fullscreen'], exit:['退出全屏','Exit fullscreen']
};

export function mount(win) {
  const doc = win.document;
  const $ = selector => doc.querySelector(selector);
  const field = $('#field'), stage = $('#stage'), seek = $('#seek'), form = $('form');
  const clock = createPlaybackClock(win, present);
  const moments = $('#moments');
  let locale = getLocale(), state, share, selected, timeline, labels, time, timer, requestId = 0;
  let speed = 1, loop = false, currentMoment;
  const text = key => copy[key][locale === 'en' ? 1 : 0];

  function label(selector, key, active = false) {
    const node = $(selector);
    node.title = text(key);
    node.setAttribute('aria-label',node.title);
    node.classList.toggle('active',active);
  }

  function syncScreen() {
    const full = doc.fullscreenElement === stage || stage.classList.contains('expanded');
    label('#fullscreen',full ? 'exit' : 'fullscreen',full);
  }

  function translate() {
    doc.documentElement.lang = locale;
    $('#language').textContent = locale === 'en' ? '中文' : 'English';
    for (const node of doc.querySelectorAll('[data-copy]')) node.textContent = text(node.dataset.copy);
    $('h1').textContent = share ? share.play.title : text(state === 'credentials' ? 'team' : state);
    doc.title = `${$('h1').textContent} · Playbook Studio`;
    $('#status p').textContent = state === 'credentials' ? text(state) : '';
    if (!share) return;
    const date = new Intl.DateTimeFormat(locale,{dateStyle:'medium',timeStyle:'short'});
    $('#access').textContent = text(share.access);
    $('#created').textContent = `${text('created')} ${date.format(Date.parse(share.createdAt))}`;
    $('#expiry').textContent = `${text('expiry')} ${date.format(Date.parse(share.expiresAt))}`;
    label('#seek','seek');
    label('#replay','replay');
    label('#speed','speed');
    label('#loop','loop');
    moments.setAttribute('aria-label',text('moments'));
    labels = positionLabels(share.play.players, locale);
    for (const button of $('#positions').querySelectorAll('[data-id]')) {
      button.textContent = labels.get(button.dataset.id);
    }
    syncScreen();
    draw();
  }

  function present(at) {
    if (!timeline?.hasMotion) return;
    time = at;
    updateAnimation(field.firstElementChild,share.play,time);
    seek.value = String(time);
    currentMoment?.removeAttribute('aria-current');
    currentMoment = clock.running ? null : [...moments.children].find(node => Number(node.dataset.at) === time);
    currentMoment?.setAttribute('aria-current','true');
    const display = currentMoment ? formatFilmTime(time,true) : time.toFixed(clock.running ? 1 : 2);
    const reading = `${display} / ${timeline.lengthLabel} s`;
    if ($('#time').textContent !== reading) $('#time').textContent = reading;
    const spoken = `${display} ${text('seconds')}`;
    if (seek.getAttribute('aria-valuetext') !== spoken) seek.setAttribute('aria-valuetext',spoken);
    const key = clock.running ? 'pause' : 'play';
    if ($('#toggle').title !== text(key)) label('#toggle',key,clock.running);
  }

  function renderGuide(play) {
    const guide = practiceGuide(play,timeline,labels,selected,locale);
    $('#focus').textContent = guide.summary;
    moments.replaceChildren();
    for (const {at,label,seconds} of guide.moments) {
      const button = doc.createElement('button');
      button.dataset.at = String(at);
      const stamp = doc.createElement('span');
      stamp.textContent = `${seconds} s`;
      button.append(label,stamp);
      moments.append(button);
    }
    moments.hidden = !guide.moments.length;
  }

  function draw() {
    const {play} = share;
    field.innerHTML = fieldSVG(play,{fieldTheme:'dark'},{time,selectedPlayerIds:[selected]});
    const svg = field.firstElementChild;
    svg.removeAttribute('tabindex');
    svg.setAttribute('role',play.reference ? 'img' : 'group');
    svg.setAttribute('aria-label',play.title);
    const routes = new Set(play.routes.filter(r => r.playerId === selected).map(r => r.id));
    for (const node of svg.querySelectorAll('[role="button"]')) {
      const player = node.dataset.player;
      if (!player) {
        node.removeAttribute('tabindex');
        node.removeAttribute('role');
      } else node.setAttribute('aria-label',labels.get(player));
      node.classList.toggle('dim',!!selected && player !== selected && !routes.has(node.dataset.route));
    }
    for (const button of $('#positions').children) {
      button.setAttribute('aria-pressed',String(button.dataset.id === selected));
    }
    if (!play.reference) renderGuide(play);
    present(time);
  }

  function focusPlayer(id) {
    selected = selected === id ? undefined : id;
    draw();
  }

  function show(next) {
    state = next;
    clock.pause();
    win.clearTimeout(timer);
    if (next !== 'ready') {
      share = null;
      selected = undefined;
      timeline = labels = currentMoment = null;
      speed = 1;
      loop = false;
      stage.classList.remove('expanded');
      if (doc.fullscreenElement === stage) doc.exitFullscreen().catch(() => {});
      field.replaceChildren();
      $('#positions').replaceChildren($('#all'));
      moments.replaceChildren();
      for (const key of ['formation','notes','focus','access','created','expiry','time']) $('#'+key).textContent = '';
      seek.removeAttribute('aria-valuetext');
      seek.max = seek.value = '0';
      $('#speed').setAttribute('aria-pressed','false');
      $('#loop').setAttribute('aria-pressed','false');
    }
    $('#viewer').hidden = !share;
    $('#status').hidden = !!share;
    $('#status').dataset.state = state;
    form.hidden = !['team','credentials','denied'].includes(state);
    $('#retry').hidden = !['failed','limited','invalid'].includes(state);
    translate();
  }

  function checkExpiry() {
    if (!share) return;
    win.clearTimeout(timer);
    const remaining = Date.parse(share.expiresAt) - Date.now();
    if (remaining <= 0) return show('expired');
    timer = win.setTimeout(checkExpiry,Math.min(remaining,2147483647));
  }

  function display(data) {
    if (!['public','team'].includes(data.access) || !Number.isFinite(Date.parse(data.createdAt)) ||
        !Number.isFinite(Date.parse(data.expiresAt))) return show('invalid');
    if (Date.parse(data.expiresAt) <= Date.now()) return show('expired');
    const play = validatePlay(data.play);
    share = {...data,play};
    time = 0;
    timeline = getFilmTimeline(play);
    timeline.lengthLabel = formatFilmTime(timeline.duration,true);
    seek.max = String(timeline.duration);
    $('#controls').classList.toggle('still',!timeline.hasMotion);
    $('#formation').textContent = [play.formation,play.personnel].filter(Boolean).join(' · ');
    $('#notes').textContent = play.notes;
    $('#notes').parentElement.hidden = !play.notes;
    $('#positions').parentElement.hidden = !play.players.length;
    $('#review').hidden = !!play.reference;
    for (const player of play.players) {
      const button = doc.createElement('button');
      button.dataset.id = player.id;
      button.style.setProperty('--player',player.color);
      $('#positions').append(button);
    }
    show('ready');
    checkExpiry();
  }

  async function load(credentials) {
    const id = ++requestId;
    const token = win.location.hash.slice(1);
    show('loading');
    if (!/^[\w~-]+$/.test(token)) return show('missing');
    const options = {credentials:'same-origin',cache:'no-store',signal:AbortSignal.timeout(20000)};
    try {
      if (credentials) {
        const login = await win.fetch('/api/auth/login',{
          ...options,method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(credentials)
        });
        if (id !== requestId) return;
        if (!login.ok) return show(login.status === 429 ? 'limited' : login.status >= 500 ? 'failed' : 'credentials');
      }
      const response = await win.fetch(`/api/shares/${encodeURIComponent(token)}`,options);
      if (id !== requestId) return;
      if (!response.ok) return show(({401:'team',403:'denied',404:'missing',410:'expired',429:'limited'})[response.status] || 'failed');
      const data = await response.json();
      if (id === requestId) {
        try { display(data); } catch { show('invalid'); }
      }
    } catch {
      if (id === requestId) show('failed');
    }
  }

  form.onsubmit = event => {
    event.preventDefault();
    const password = $('#password').value;
    $('#password').value = '';
    load({username:$('#username').value.trim(),password});
  };
  $('#retry').onclick = () => load();
  $('#language').onclick = () => {
    locale = locale === 'en' ? 'zh-CN' : 'en';
    try { setLocale(locale); } catch { setLocale(locale,{persist:false}); }
    translate();
  };
  $('#positions').onclick = event => {
    const button = event.target.closest('button');
    if (button) focusPlayer(button.dataset.id);
  };
  field.onclick = event => {
    const player = event.target.closest('[data-player]');
    if (player) focusPlayer(player.dataset.player);
  };
  field.onkeydown = event => {
    if (event.target.dataset.player && ['Enter',' '].includes(event.key)) {
      event.preventDefault();
      const index = [...field.querySelectorAll('[data-player]')].indexOf(event.target);
      focusPlayer(event.target.dataset.player);
      field.querySelectorAll('[data-player]')[index].focus();
    }
  };
  function start(at) {
    if (timeline?.hasMotion) present(clock.start(at,{duration:timeline.duration,speed,loop}));
  }
  function pause() {
    if (clock.running) present(clock.pause());
  }
  function jump(at) {
    clock.pause();
    present(at);
  }
  function configure() {
    $('#speed').setAttribute('aria-pressed',String(speed === .5));
    $('#loop').setAttribute('aria-pressed',String(loop));
    if (clock.running) present(clock.configure(speed,loop));
  }
  $('#toggle').onclick = () => clock.running ? pause() : start(time);
  $('#replay').onclick = () => start(0);
  $('#speed').onclick = () => { speed = speed === 1 ? .5 : 1; configure(); };
  $('#loop').onclick = () => { loop = !loop; configure(); };
  seek.oninput = () => jump(Number(seek.value));
  moments.onclick = event => {
    const button = event.target.closest('[data-at]');
    if (button) jump(Number(button.dataset.at));
  };
  $('#fullscreen').onclick = async () => {
    const active = share;
    if (!active) return;
    if (stage.classList.contains('expanded')) stage.classList.remove('expanded');
    else if (doc.fullscreenElement === stage) await doc.exitFullscreen();
    else {
      try {
        await stage.requestFullscreen();
        if (active !== share && doc.fullscreenElement === stage) await doc.exitFullscreen();
      } catch {
        if (active === share) stage.classList.add('expanded');
      }
    }
    syncScreen();
  };
  doc.addEventListener('fullscreenchange',syncScreen);
  doc.addEventListener('keydown',event => {
    if (event.key === 'Escape') {
      stage.classList.remove('expanded');
      syncScreen();
    }
  });
  doc.addEventListener('visibilitychange',() => {
    if (doc.hidden) pause();
    checkExpiry();
  });
  win.addEventListener('pagehide',pause);
  win.addEventListener('pageshow',checkExpiry);
  win.addEventListener('hashchange',() => { form.reset(); load(); });
  return load();
}

if (typeof window !== 'undefined') mount(window);
