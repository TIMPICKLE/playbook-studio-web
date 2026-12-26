import { cp, mkdir, rm } from 'node:fs/promises';
import { materializeHuddleArt } from './huddle-art.mjs';
await materializeHuddleArt();
const pages = new URL('../github-pages/', import.meta.url);
await rm(pages, { recursive: true, force: true }); await mkdir(pages, { recursive: true });
await cp(new URL('../web/', import.meta.url), pages, { recursive: true });
await cp(new URL('../web/index.html', import.meta.url), new URL('local.html', pages));

// Keep lesson recordings out of the application bundle and service worker precache.
const lessons = new URL('learn/', pages);
await cp(new URL('../docs/learn/', import.meta.url), lessons, { recursive: true });
await cp(new URL('../samples/coach-film/pilot-a.json', import.meta.url), new URL('pilot-a.json', lessons));
