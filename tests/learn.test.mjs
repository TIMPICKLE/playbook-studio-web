import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (file, encoding) => readFileSync(new URL('../' + file, import.meta.url), encoding);
const lessons = JSON.parse(read('docs/learn/lessons.json', 'utf8'));
const media = (name, encoding) => read('docs/learn/media/' + name, encoding);

function requireText(item, fields, label) {
  for (const field of fields) {
    assert.ok(typeof item[field] === 'string' && item[field].trim(), label + ' missing ' + field);
  }
}

test('the lesson catalog contains 20 distinct bilingual walkthroughs with seekable chapters', () => {
  assert.ok(Array.isArray(lessons));
  assert.equal(lessons.length, 20);
  assert.equal(new Set(lessons.map(lesson => lesson.id)).size, lessons.length);
  for (const lesson of lessons) {
    const { id, viewport, duration, steps } = lesson;
    requireText(lesson, ['id', 'title', 'en', 'success', 'successEn', 'tip', 'tipEn'], id);
    assert.match(id, /^[a-z][a-z0-9-]*$/);
    for (const size of [viewport.width, viewport.height]) assert.ok(Number.isInteger(size) && size > 0, id);
    assert.ok(Number.isFinite(duration) && duration > 0, id);
    assert.ok(Array.isArray(steps) && steps.length > 0, id);
    assert.equal(steps[0].at, 0, id);
    for (const [i, step] of steps.entries()) {
      const label = id + ' step ' + (i + 1);
      requireText(step, ['title', 'detail', 'en', 'ex'], label);
      assert.ok(Number.isFinite(step.at) && step.at < (steps[i + 1]?.at ?? duration), label);
    }
  }
});

test('both READMEs link directly to every lesson in the matching language', () => {
  for (const [file, suffix] of [['README.md', ''], ['README.en.md', '&lang=en']]) {
    const links = new Set(Array.from(read(file, 'utf8').matchAll(/\]\(([^\s)]+)\)|\bhref=["']([^"']+)["']/g),
      match => (match[1] || match[2]).replaceAll('&amp;', '&')));
    for (const { id } of lessons) {
      const url = 'https://timpickle.github.io/playbook-studio-web/learn/?lesson=' + id + suffix;
      assert.ok(links.has(url), file + ' missing ' + url);
    }
  }
});

const timestamp = seconds => new Date(Math.round(seconds * 1000)).toISOString().slice(11, 23);

test('every caption matches the lesson text and covers the exact chapter interval', () => {
  for (const { id, steps, duration } of lessons) {
    for (const [language, field] of [['zh', 'detail'], ['en', 'ex']]) {
      const name = id + '-' + language + '.vtt';
      const cues = steps.map((step, i) => {
        const end = steps[i + 1]?.at ?? duration;
        return timestamp(step.at) + ' --> ' + timestamp(end) + '\n' + step[field];
      });
      assert.equal(media(name, 'utf8').replaceAll('\r\n', '\n').trimEnd(), ['WEBVTT', ...cues].join('\n\n'), name);
    }
  }
});

// Read the small, non-fragmented MP4s generated for these lessons without an external decoder.
function boxes(bytes, name) {
  const result = new Map();
  for (let pos = 0; pos < bytes.length;) {
    const size = bytes.readUInt32BE(pos);
    assert.ok(size >= 8 && pos + size <= bytes.length, name + ' invalid MP4 box');
    result.set(bytes.toString('ascii', pos + 4, pos + 8), bytes.subarray(pos + 8, pos + size));
    pos += size;
  }
  return result;
}

test('lesson media has complete WebP and MP4 containers and the expected movie duration', () => {
  for (const { id, duration } of lessons) {
    const poster = media(id + '.webp');
    assert.equal(poster.toString('ascii', 0, 4), 'RIFF', id);
    assert.equal(poster.readUInt32LE(4) + 8, poster.length, id);
    assert.match(poster.toString('ascii', 8, 16), /^WEBPVP8[ LX]$/, id);
    assert.ok(poster.readUInt32LE(16) >= 10 && poster.readUInt32LE(16) + 20 <= poster.length, id);

    const file = boxes(media(id + '.mp4'), id);
    assert.ok(file.has('ftyp') && file.has('moov') && file.get('mdat')?.length, id);
    const movie = boxes(file.get('moov'), id);
    assert.ok(movie.get('trak')?.includes('vide'), id + ' missing video track');
    const header = movie.get('mvhd');
    assert.ok(header && (header[0] === 0 || header[0] === 1), id + ' invalid movie header');
    const scale = header.readUInt32BE(header[0] ? 20 : 12);
    const ticks = header[0] ? Number(header.readBigUInt64BE(24)) : header.readUInt32BE(16);
    assert.ok(Math.abs(ticks / scale - duration) <= 0.002, id + ' MP4 duration differs from the catalog');
  }
});
