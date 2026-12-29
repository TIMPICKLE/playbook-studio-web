const CACHE = 'playbook-studio-v36-play-review';
// Heavy graph, PDF.js, and Madden geometry modules are fetched and cached on first use.
const FILES = [
  './play-validator.js', './assistant-check-view.js', './defense-impact.js', './play-design.js', './play-designer.js', './play-designer.css', './assistant-review.js', './assistant-tasks.js', './import-batch.js',
  './locales/analysis-knowledge.zh-CN.js', './locales/analysis-knowledge.en.js',
  './knowledge-base.js', './knowledge-store.js', './knowledge-panel.js', './analysis-evidence.js', './data/football-knowledge.js',
  './login-transition.js', './vision-compiler.js', './vision-agent.js', './vision-media.js',
  './editor-history.js', './workspace-merge.js', './player-group.js', './editor-selection.js', './model-connection.js', './workspace-ui.js', './locales/madden-workflow.js',
  './playback-clock.js', './scrub-presentation.js', './field-metrics.js', './coach-film-model.js', './coach-film-room.js', './coach-film-view.js', './coach-film-field.js',
  './coach-film-players-gl.js', './coach-film.css', './coach-film-field.css', './locales/coach-film.zh-CN.js', './locales/coach-film.en.js',
  './coach-film-assistant.js', './coach-film-bridge.js', './coach-film-commands.js', './coach-film-pilot.js', './coach-film-lesson.js', './coach-film-lesson.css',
  './assistant-transition.js', './assistant-display.js', './history-transition.js', './vendor/d3-interpolate-path-2.3.0.js',
  './assistant-schema.js', './assistant-proposal.js', './assistant-conflicts.js', './assistant-draft.js', './assistant-session.js', './vendor/assistant-zod.js',
  './game-formats.js', './defense-formation.js', './editor-play-commands.js', './editor-actions.js', './editor-capabilities.js',
  './formation-layout.js', './formation-commands.js', './formation-operations.js', './defense-picker.js',
  './operation-bindings.js', './route-exchange.js', './assistant-decision.js', './assistant-language.js', './assistant-targets.js',
  './assistant-json.js', './assistant-route-report.js', './assistant-film-intent.js',
  './model-protocol.js', './editor-render.js', './editor-dialog.css', './component-layout.css', './mobile-studio.css',
  './madden-traces.js', './data/madden-trace-index.js', './data/madden-trace-evidence.js', './locales/madden-loading.js',
  './onboarding.js', './onboarding-steps.js', './onboarding.css', './locales/onboarding.en.js', './locales/onboarding.zh-CN.js', './vendor/driver-1.14.0.js', './vendor/driver-1.14.0.css',
  './board-assistant.js', './board-assistant.css', './assistant-edit.js', './assistant-operations.js', './assistant-search.js', './madden-catalog.js', './madden-concepts.js', './data/madden-search-tags.js',
  './assistant-provider.js', './assistant-harness.js', './assistant-tools.js', './locales/assistant-edit.js',
  './locales/assistant-provider.js', './locales/board-assistant.en.js', './locales/board-assistant.zh-CN.js',
  './depth-formation.js', './depth-formation-layout.js', './depth-formation.css', './locales/depth-formation.zh-CN.js', './locales/depth-formation.en.js',
  './depth-model.js', './model-values.js', './board-personnel.js', './depth-chart.js', './depth-chart-motion.js', './depth-chart.css',
  './personnel-groups.js', './personnel-groups.css', './locales/depth-chart.zh-CN.js', './locales/depth-chart.en.js',
  './locales/personnel-groups.zh-CN.js', './locales/personnel-groups.en.js',
  './studio-home.js', './studio-home.css', './guest-workspace.js', './roster.js', './roster.css', './locales/roster.zh-CN.js', './locales/roster.en.js', './i18n.js', './locales/zh-CN.js', './locales/en.js', './locales/cloud.zh-CN.js', './locales/cloud.en.js', './locales/madden-ai.zh-CN.js', './locales/madden-ai.en.js', './locales/support.zh-CN.js', './locales/support.en.js', './locales/landing.zh-CN.js', './locales/landing.en.js', './theme.css', './vendor/big-shoulders-display-5.3.0/big-shoulders-display-latin-wght-normal.woff2', './matchup-model.js', './ai-matchup.js', './ai-demo.js', './ai-matchup.css', './digital-field-palette.js', './digital-piece-geometry.js', './digital-puck.js', './digital-fallback.js', './digital-export.js', './layout-polish.css', './field-coordinates.js', './digital-projection.js', './visual-mode.js', './visual-mode.css', './digital-board.js', './digital-routes.js', './digital-materials.js', './liquid.css', './liquid-materials.js', './liquid-optics.js', './liquid-canvas.js', './vendor/paper-shaders-0.0.82/paper-liquid-metal-0.0.82.js', './book-switcher.js', './book-switcher.css', './vendor/embla-carousel-8.6.0/embla-carousel.esm.js', './responsive.css', './workspace-panels.js', './viewport-layout.js', './data/madden-team-trace-aliases.js', './data/madden-trace-status.js', './reconcile.js', './madden.js', './madden-model.js', './madden.css', './data/huddle-catalog.json', './index.html', './styles.css', './cloud.css', './interaction.css', './glass.css', './board-layout.css', './board-layout.js', './effects.js', './vendor/tsparticles.slim-4.4.0.min.js', './app.js', './play-thumbnails.js', './play-preview-popover.js', './model.js', './field.js', './motion.js', './cloud.js', './sync.js', './ui.js', './icon.svg', './assets/brand/playbook-studio-icon.svg', './assets/brand/playbook-studio-logo-light.svg', './assets/brand/playbook-studio-logo-dark-transparent.svg', './assets/brand/icon-32.png', './assets/brand/icon-180.png', './assets/brand/icon-192.png', './assets/brand/icon-512.png', './assets/brand/icon-maskable-512.png', './manifest.webmanifest'];
self.addEventListener('install', event => event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(FILES)).then(() => self.skipWaiting())));
self.addEventListener('activate', event => event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith('playbook-studio-') && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', event => {
  if (new URL(event.request.url).pathname.startsWith('/api/') || ['/signin-with-chatgpt','/signout-with-chatgpt','/callback'].includes(new URL(event.request.url).pathname)) return;
  if (event.request.method !== 'GET' || new URL(event.request.url).origin !== self.location.origin) return;
  event.respondWith(fetch(event.request).then(response => {
    if (response.ok && !response.redirected) { const copy = response.clone(); event.waitUntil(caches.open(CACHE).then(cache => cache.put(event.request, copy))); }
    return response;
  }).catch(() => caches.match(event.request).then(cached => cached || (event.request.mode === 'navigate' ? caches.match('./index.html') : Response.error()))));
});
