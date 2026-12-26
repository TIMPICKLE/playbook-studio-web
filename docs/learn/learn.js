// A static, bilingual film room. Only manually completed lessons are stored.
const $ = selector => document.querySelector(selector);
const params = new URL(location.href).searchParams;
const english = params.get('lang') === 'en';
const t = (zh, en) => english ? en : zh;
const pad = n => String(n).padStart(2, '0');
const clock = seconds => Math.floor(seconds / 60) + ':' + pad(Math.floor(seconds % 60));
const tracks = {
  coach: [t('教练', 'Coach'), 'editor', 'timing', 'rehearsal', 'film', 'sharing'],
  player: [t('球员', 'Player'), 'player', 'rehearsal', 'mobile'],
  team: [t('领队', 'Manager'), 'roster', 'team', 'sharing', 'import', 'export']
};
const groups = [
  t('上手与画图', 'Draw your first play'), t('演练与讲解', 'Rehearsal and film'),
  t('AI 与战术库', 'AI and the play library'), t('管理与交付', 'Team and delivery')
];
const colors = ['#9ef0c7', '#ffd057', '#90d2ff', '#ffb59d'];
const storageKey = 'playbook.learn.completed.v1';
const cloud = 'https://playbook-d8gv8tvxiac9ddb6d-1539632452.ap-shanghai.app.tcloudbase.com/editor/index.html';
const nameOf = lesson => english ? lesson.en : lesson.title;
const video = $('video');

function put(selector, value) {
  $(selector).textContent = value;
}

function link(id, track, en = english) {
  const url = new URLSearchParams({ lesson: id });
  if (en) url.set('lang', 'en');
  if (track) url.set('track', track);
  return '?' + url;
}

function completed() {
  try {
    const value = JSON.parse(localStorage.getItem(storageKey));
    if (Array.isArray(value)) return new Set(value);
  } catch { /* Private mode can disable storage. */ }
  return new Set();
}

function setup(lessons) {
  const lesson = lessons.find(l => l.id === params.get('lesson')) || lessons[0];
  const { id, steps, duration, viewport } = lesson;
  const group = Math.floor(lessons.indexOf(lesson) / 5);
  const requested = params.get('track');
  const track = Object.hasOwn(tracks, requested) && tracks[requested].slice(1).includes(id) ? requested : null;
  const route = track ? tracks[track].slice(1).map(key => lessons.find(l => l.id === key)) : lessons;
  const number = route.indexOf(lesson) + 1;
  const next = route[number];
  const routeName = track ? tracks[track][0] + t('路线', ' track') : groups[group];
  const data = completed();
  const library = $('#library');
  const player = id === 'player';
  const online = player || ['team', 'sharing'].includes(id);
  const model = ['model', 'vision'].includes(id);
  const mobile = viewport.height > viewport.width;
  let active = -1;
  let looping = false;
  let noticeTimer;
  const stepButtons = [];

  document.documentElement.lang = t('zh-CN', 'en');
  document.documentElement.style.setProperty('--accent', colors[group]);
  document.title = nameOf(lesson) + ' · Playbook Studio';
  put('#room', t('训练室', 'Film room'));
  put('#catalog', t('全部课程', 'All lessons'));
  put('#language', t('EN', '中文'));
  put('#section', pad(number) + ' / ' + pad(route.length) + '     ' + routeName);
  put('h1', nameOf(lesson));
  put('#meta', [
    mobile ? t('手机竖屏', 'Phone') : t('桌面', 'Desktop'),
    steps.length + t(' 步', ' steps'), clock(Math.ceil(duration)),
    t('无声实录 · 中文字幕', 'Silent · Chinese UI · English captions')
  ].join('   ·   '));
  put('#how', t('跟着做', 'Follow along'));
  put('#duration', clock(Math.ceil(duration)));
  put('#loop', t('↻  循环这一步', '↻  Loop step'));
  put('#copy', t('复制这一步', 'Copy step link'));
  put('#file', 'MP4 ↓');
  put('#success', t('练完看这里', 'Check your result'));
  put('#tip', t('卡住了？', 'If you get stuck'));
  put('#goal', english ? lesson.successEn : lesson.success);
  put('#help', english ? lesson.tipEn : lesson.tip);
  put('#library-title', t('全部课程', 'All lessons') + '  /  ' + lessons.length);
  $('#close').setAttribute('aria-label', t('关闭', 'Close'));
  $('#practice').href = online ? cloud : ['start', 'designer', 'model', 'vision', 'import', 'flag', 'roster'].includes(id) ? '../' : '../local.html';
  put('#practice', online ? t('打开云端版', 'Cloud app') : t('打开练习场', 'Practice now'));

  if (online || model) {
    const message = {
      team: t('演示使用模拟成员和版本。实操请登录云端版，点标题确认战术本，并使用管理员账号。', 'Members and versions are simulated. Sign in as owner and check the playbook title before changing access.'),
      sharing: t('演示使用模拟分享链接。实操请在云端版确认战术本，编辑者只能创建团队链接。', 'The share is simulated. Check the playbook in the cloud app. Editors may only make team links.'),
      player: t('本片使用模拟的队内快照。跟练请打开教练发来的链接，团队链接需要先登录。', 'This is a simulated team snapshot. Open the link from your coach and sign in for a team-only link.'),
      model: t('示例地址、密钥和模型回复均为模拟。实际生成需要可用的模型服务和你自己的密钥。', 'The endpoint, key and model response are simulated. Generation requires your own working model credentials.'),
      vision: t('本片模拟了识别回复。实际识别图片或 PDF 需要支持视觉的模型和你自己的密钥。', 'The recognition response is simulated. Image and PDF import requires a vision model and your own key.')
    };
    put('#notice', message[id]);
    $('#notice').hidden = false;
  }
  if (id === 'roster') {
    $('#goal').append(t(' 回到可编辑战术，在战术详情中匹配人员组，核对位置预览后再应用首发。', ' Return to an editable play, match its personnel package and preview assignments before applying the starters.'));
  }
  if (id === 'import' || id === 'vision') {
    const filename = id === 'import' ? 'pilot-a.json' : 'Mesh.png';
    $('#sample').hidden = false;
    $('#sample').href = filename;
    put('#sample', filename + ' ↓');
  }

  function feedback(message, persistent = false) {
    clearTimeout(noticeTimer);
    put('#status', message);
    $('#status').hidden = false;
    if (!persistent) noticeTimer = setTimeout(() => { $('#status').hidden = true; }, 3200);
  }

  function setStep(index, follow = true) {
    if (index === active) return;
    active = index;
    stepButtons.forEach((button, i) => {
      if (i === index) button.setAttribute('aria-current', 'step');
      else button.removeAttribute('aria-current');
    });
    put('#counter', pad(active + 1) + ' / ' + pad(steps.length));
    put('#current', nameOf(steps[index]) + '  ·  ' + (english ? steps[index].ex : steps[index].detail));
    const item = stepButtons[active];
    const list = $('#steps');
    if (follow && list.scrollHeight > list.clientHeight) {
      const y = item.getBoundingClientRect().top - list.getBoundingClientRect().top;
      if (y < 0 || y + item.offsetHeight > list.clientHeight) list.scrollTop += y - 12;
    }
    $('#language').href = link(id, track, !english) + '#step-' + (active + 1);
  }

  function play() {
    $('#cover').hidden = true;
    $('#duration').hidden = true;
    video.controls = true;
    video.play().catch(error => {
      if (error.name !== 'AbortError') {
        feedback(t('如无法播放，可下载 MP4 或按右侧步骤练习。', 'If playback fails, use the MP4 download or follow the written steps.'), true);
      }
    });
  }

  function seek(index) {
    setStep(index);
    if (loadingLocalCopy) {
      $('#cover').hidden = true;
      $('#duration').hidden = true;
      return;
    }
    video.currentTime = steps[index].at;
    play();
  }

  for (const [i, step] of steps.entries()) {
    const row = document.createElement('li');
    const button = document.createElement('button');
    const time = document.createElement('time');
    const title = document.createElement('strong');
    const detail = document.createElement('span');
    time.textContent = clock(step.at);
    title.textContent = nameOf(step);
    detail.textContent = english ? step.ex : step.detail;
    button.append(time, title, detail);
    button.onclick = () => {
      seek(i);
      if (matchMedia('(max-width: 940px)').matches) $('.screen').scrollIntoView({ block: 'start' });
    };
    stepButtons.push(button);
    row.append(button);
    $('#steps').append(row);
  }

  $('.frame').classList.toggle('portrait', mobile);
  video.setAttribute('aria-label', nameOf(lesson));
  video.controls = false;
  video.poster = 'media/' + id + '.webp';
  const src = 'media/' + id + '.mp4';
  // Some static preview servers ignore Range headers. Restore chapter seeking
  // there with an in-memory copy of this lesson only.
  let loadingLocalCopy = false;
  video.addEventListener('loadedmetadata', async () => {
    if (video.seekable.length && video.seekable.end(0) >= video.duration - 0.05) return;
    loadingLocalCopy = true;
    try {
      const response = await fetch(src);
      if (!response.ok) throw new Error('Media fetch failed');
      const url = URL.createObjectURL(await response.blob());
      video.src = url;
      video.addEventListener('loadedmetadata', () => {
        loadingLocalCopy = false;
        if ($('#cover').hidden) seek(active);
      }, { once: true });
    } catch {
      loadingLocalCopy = false;
      feedback(t('暂时无法按步骤跳转，可下载视频跟练。', 'Seeking is unavailable. You can download the video.'), true);
    }
  }, { once: true });
  video.src = src;
  $('#file').href = src;
  for (const lang of ['en', 'zh']) {
    const cc = document.createElement('track');
    cc.kind = 'captions';
    cc.srclang = lang;
    cc.label = lang === 'en' ? 'English' : '简体中文';
    cc.default = english && lang === 'en';
    cc.src = 'media/' + id + '-' + lang + '.vtt';
    video.append(cc);
  }
  const initial = Math.max(0, Math.min(steps.length - 1, Number(location.hash.match(/^#step-(\d+)$/)?.[1] || 1) - 1));
  put('.cover-text', initial ? t('从第 ' + (initial + 1) + ' 步播放', 'Play from step ' + (initial + 1)) : t('播放操作视频', 'Play walkthrough'));
  $('#cover').onclick = () => seek(initial);
  video.ontimeupdate = () => {
    if (video.seeking || loadingLocalCopy || !$('#cover').hidden) return;
    const pos = video.currentTime;
    if (looping && (pos >= (steps[active + 1]?.at ?? duration) || pos < steps[active].at - 0.02)) {
      video.currentTime = steps[active].at;
    } else {
      setStep(steps.findLastIndex(step => step.at <= pos + 0.001));
    }
  };
  video.onended = () => { if (looping) seek(active); };
  $('#loop').onclick = () => {
    looping = !looping;
    $('#loop').setAttribute('aria-pressed', String(looping));
    if (looping) seek(active);
  };
  $('#copy').onclick = async () => {
    const url = new URL(link(id, track) + '#step-' + (active + 1), location.href);
    try {
      await navigator.clipboard.writeText(url.href);
      feedback(t('已复制第 ' + (active + 1) + ' 步的链接', 'Copied the link to step ' + (active + 1)));
    } catch {
      feedback(url.href, true);
    }
  };

  function drawProgress() {
    $('#done').setAttribute('aria-pressed', String(data.has(id)));
    put('#done', data.has(id) ? t('✓  已练过', '✓  Practiced') : t('标记为已练', 'Mark as practiced'));
    put('#progress', t('本机进度  ', 'On this device  ') + route.filter(l => data.has(l.id)).length + ' / ' + route.length);
  }
  $('#done').onclick = () => {
    if (data.has(id)) data.delete(id);
    else data.add(id);
    drawProgress();
    try { localStorage.setItem(storageKey, JSON.stringify([...data])); }
    catch { put('#progress', t('进度仅在此页保留', 'Progress is temporary')); }
  };
  drawProgress();
  put('#next', next ? t('下一课   ', 'Next   ') + nameOf(next) + '  →' : t('回顾课程目录', 'Review all lessons'));
  if (next) $('#next').href = link(next.id, track);
  else {
    $('#next').href = '#library';
    $('#next').onclick = e => { e.preventDefault(); $('#catalog').click(); };
  }

  function makeLink(l, key) {
    const a = document.createElement('a');
    a.href = link(l.id, key);
    a.textContent = nameOf(l);
    if (l === lesson) a.setAttribute('aria-current', 'page');
    return a;
  }
  if (track) {
    put('#route', routeName);
    for (const l of route) $('#route').append(makeLink(l, track));
  }
  $('#catalog').onclick = () => {
    video.pause();
    const list = $('#list');
    list.replaceChildren();
    for (const [i, label] of groups.entries()) {
      const section = document.createElement('section');
      section.style.setProperty('--accent', colors[i]);
      const title = document.createElement('h3');
      title.textContent = label;
      section.append(title);
      for (const l of lessons.slice(i * 5, i * 5 + 5)) {
        const a = makeLink(l);
        const mark = document.createElement('span');
        mark.textContent = data.has(l.id) ? '✓' : clock(Math.ceil(l.duration));
        a.append(mark);
        section.append(a);
      }
      list.append(section);
    }
    library.showModal();
  };
  $('#close').onclick = () => library.close();
  library.onclick = e => { if (e.target === library) library.close(); };
  $('#loading').hidden = true;
  $('article').hidden = false;
  setStep(initial);
}

fetch('lessons.json').then(response => response.json()).then(setup).catch(error => {
  console.error(error);
  put('#loading', t('课程加载失败，请刷新页面或返回 GitHub。', 'Lesson loading failed. Refresh the page or return to GitHub.'));
});
