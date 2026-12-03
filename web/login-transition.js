import { t } from './i18n.js';
import { escapeHTML as e } from './model.js';
import { reducedMotion } from './motion.js';

const DEFAULT_TIMINGS = Object.freeze({
  closeMs: 280,
  holdMs: 880,
  partMs: 480,
});

function playAnimation(node, keyframes, options) {
  if (!node?.animate) return null;
  try {
    return node.animate(keyframes, options);
  } catch {
    return null;
  }
}

export function animateStudioHomeEntrance(root) {
  const win = root?.ownerDocument?.defaultView;
  if (!root || reducedMotion(win)) return;
  const targets = [
    root.querySelector('.studio-home-header, .cloud-bar'),
    root.querySelector('.studio-home-intro, .cloud-empty'),
    ...root.querySelectorAll('.studio-home-cards > *'),
    root.querySelector('.studio-home-foot'),
  ].filter(Boolean);
  targets.forEach((node, index) => {
    playAnimation(
      node,
      [
        { opacity: 0, translate: '0 14px', scale: '0.985' },
        { opacity: 1, translate: '0 0', scale: '1' },
      ],
      {
        duration: 380,
        delay: 70 + index * 48,
        easing: 'cubic-bezier(.22, 1, .36, 1)',
        fill: 'backwards',
      },
    );
  });
}

function buildCurtainMarkup(displayName) {
  return `<div class="kickoff-shutter kickoff-shutter-left" aria-hidden="true"></div>
    <div class="kickoff-shutter kickoff-shutter-right" aria-hidden="true"></div>
    <div class="kickoff-crest">
      <span class="kickoff-kicker">${e(t('cloud.kickoffBadge'))}</span>
      <div class="kickoff-mark-wrap" aria-hidden="true">
        <svg class="kickoff-brand-mark" viewBox="0 0 512 512" focusable="false">
          <rect width="512" height="512" rx="108" fill="#0C192C"/>
          <g transform="translate(79.86, 76.88) scale(1.24)">
            <g fill="none" stroke="#FFFFFF" stroke-width="22" stroke-linecap="butt" stroke-linejoin="miter">
              <circle class="kickoff-stroke kickoff-stroke-outer" cx="48.17" cy="240.87" r="37"/>
              <path class="kickoff-stroke kickoff-stroke-outer" d="M 58.68 205.39 L 99.29 68.28 A 80 80 0 0 1 209.81 18.50"/>
              <path class="kickoff-stroke kickoff-stroke-outer" d="M 255.89 86.81 A 80 80 0 0 1 176.00 171.00 H 131.49"/>
            </g>
            <g fill="none" stroke="#3E9B58" stroke-width="19" stroke-linecap="butt" stroke-linejoin="miter">
              <path class="kickoff-stroke kickoff-stroke-inner" d="M 98.38 191.08 L 131.89 77.94 A 46 46 0 0 1 192.48 48.06"/>
              <path class="kickoff-stroke kickoff-stroke-inner" d="M 221.99 91.80 A 46 46 0 0 1 176.00 137.00 H 141.12"/>
            </g>
            <polygon class="kickoff-arrow" fill="#FFDC42" points="199.22,63.14 241.00,33.89 230.67,19.15 284.13,15.29 262.22,64.20 251.90,49.45 210.12,78.71"/>
          </g>
        </svg>
      </div>
      <h2 class="kickoff-title">${e(t('cloud.kickoffWelcome', { name: displayName }))}</h2>
      <div class="kickoff-meta-pill" data-state="syncing">
        <i class="kickoff-dot" aria-hidden="true"></i>
        <span data-kickoff-meta>${e(t('cloud.kickoffSyncing'))}</span>
      </div>
      <span class="kickoff-skip-hint">${e(t('cloud.kickoffSkipHint'))}</span>
    </div>`;
}

export async function runLoginKickoffTransition({
  user,
  loadSession,
  getMeta,
  timings = {},
  document: doc = globalThis.document,
} = {}) {
  const win = doc?.defaultView || globalThis.window;
  if (!doc?.body || reducedMotion(win)) {
    await loadSession?.();
    return { reduced: true, finished: Promise.resolve() };
  }

  const { closeMs, holdMs, partMs } = { ...DEFAULT_TIMINGS, ...timings };
  doc.querySelectorAll('.login-kickoff-curtain').forEach(node => node.remove());

  const displayName = String(user?.name || user?.username || t('cloud.player')).trim();
  const curtain = doc.createElement('div');
  curtain.className = 'login-kickoff-curtain';
  curtain.dataset.kickoffPhase = 'closing';
  curtain.setAttribute('role', 'status');
  curtain.setAttribute('aria-live', 'polite');
  curtain.innerHTML = buildCurtainMarkup(displayName);
  doc.body.append(curtain);

  const leftShutter = curtain.querySelector('.kickoff-shutter-left');
  const rightShutter = curtain.querySelector('.kickoff-shutter-right');
  const crest = curtain.querySelector('.kickoff-crest');
  const metaPill = curtain.querySelector('.kickoff-meta-pill');
  const metaText = curtain.querySelector('[data-kickoff-meta]');

  playAnimation(leftShutter, [{ transform: 'translateX(-101%)' }, { transform: 'translateX(0)' }], {
    duration: closeMs,
    easing: 'cubic-bezier(.22, 1, .36, 1)',
    fill: 'forwards',
  });
  playAnimation(rightShutter, [{ transform: 'translateX(101%)' }, { transform: 'translateX(0)' }], {
    duration: closeMs,
    easing: 'cubic-bezier(.22, 1, .36, 1)',
    fill: 'forwards',
  });
  playAnimation(crest, [{ opacity: 0, transform: 'scale(0.93) translateY(8px)' }, { opacity: 1, transform: 'scale(1) translateY(0)' }], {
    duration: Math.min(280, closeMs + 40),
    delay: Math.round(closeMs * 0.55),
    easing: 'cubic-bezier(.22, 1, .36, 1)',
    fill: 'both',
  });

  let holdTimer = null;
  let phaseTimer = null;
  let resolveHold;
  const holdDone = new Promise(resolve => {
    resolveHold = resolve;
  });

  const skip = event => {
    if (event.type === 'keydown' && !['Escape', 'Enter', ' '].includes(event.key)) return;
    if (holdTimer) win.clearTimeout(holdTimer);
    if (phaseTimer) win.clearTimeout(phaseTimer);
    resolveHold();
  };
  curtain.addEventListener('click', skip);
  doc.addEventListener('keydown', skip);

  phaseTimer = win.setTimeout(() => {
    if (curtain.isConnected && curtain.dataset.kickoffPhase === 'closing') {
      curtain.dataset.kickoffPhase = 'holding';
    }
  }, closeMs);
  holdTimer = win.setTimeout(resolveHold, closeMs + holdMs);

  const cleanupSkip = () => {
    if (holdTimer) win.clearTimeout(holdTimer);
    if (phaseTimer) win.clearTimeout(phaseTimer);
    curtain.removeEventListener('click', skip);
    doc.removeEventListener('keydown', skip);
  };

  const sessionTask = Promise.resolve()
    .then(() => loadSession?.())
    .then(result => {
      if (curtain.isConnected && metaText) {
        const meta = getMeta?.() || {};
        const summary = meta.bookTitle
          ? [meta.bookTitle, meta.roleLabel].filter(Boolean).join(' · ')
          : t('cloud.kickoffReadyCreate');
        metaText.textContent = summary;
        if (metaPill) metaPill.dataset.state = 'ready';
      }
      return result;
    });

  try {
    await Promise.all([sessionTask, holdDone]);
  } catch (error) {
    cleanupSkip();
    curtain.remove();
    throw error;
  }

  cleanupSkip();
  curtain.dataset.kickoffPhase = 'parting';

  playAnimation(crest, [{ opacity: 1, transform: 'scale(1)' }, { opacity: 0, transform: 'scale(1.05)' }], {
    duration: Math.min(200, Math.max(80, Math.round(partMs * 0.42))),
    easing: 'ease-out',
    fill: 'forwards',
  });
  playAnimation(leftShutter, [{ transform: 'translateX(0)' }, { transform: 'translateX(-102%)' }], {
    duration: partMs,
    delay: Math.min(50, Math.round(partMs * 0.1)),
    easing: 'cubic-bezier(.65, 0, .25, 1)',
    fill: 'forwards',
  });
  playAnimation(rightShutter, [{ transform: 'translateX(0)' }, { transform: 'translateX(102%)' }], {
    duration: partMs,
    delay: Math.min(50, Math.round(partMs * 0.1)),
    easing: 'cubic-bezier(.65, 0, .25, 1)',
    fill: 'forwards',
  });

  animateStudioHomeEntrance(doc.querySelector('#cloud-root'));

  const finished = new Promise(resolve => {
    win.setTimeout(() => {
      curtain.remove();
      doc.querySelector('#cloud-root h1, #cloud-root [data-cloud-action]')?.focus?.({ preventScroll: true });
      resolve();
    }, partMs + Math.min(60, Math.round(partMs * 0.12)));
  });

  return { reduced: false, curtain, finished };
}
