import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decorateLinks } from '../agent/extensions/composer-links/links.ts';

const decorate = (lines: string[], width = 30) => decorateLinks(lines, width, '<a>', '</a>');

test('URLs are styled and trailing punctuation stays outside', () => {
  assert.deepEqual(decorate(['see https://x.io/a, and (http://y.io).   '], 41), [
    'see <a>https://x.io/a</a>, and (<a>http://y.io</a>).   ',
  ]);
  assert.deepEqual(decorate(['no links here', 'ftp://nope']), ['no links here', 'ftp://nope']);
});

test('a URL hard-wrapped at the edge stays styled on the continuation rows', () => {
  const rows = [
    'see                           ',
    'https://example.com/a/very/lo ',
    'ng/path/that/wraps/around/the ',
    '/edge ok, and http://x.io.    ',
  ];
  assert.deepEqual(decorate(rows), [
    'see                           ',
    '<a>https://example.com/a/very/lo</a> ',
    '<a>ng/path/that/wraps/around/the</a> ',
    '<a>/edge</a> ok, and <a>http://x.io</a>.    ',
  ]);
});

test('a URL that ends short of the edge does not leak into the next row', () => {
  assert.deepEqual(decorate(['go https://x.io   ', 'next words'], 30), ['go <a>https://x.io</a>   ', 'next words']);
});

test('cursor markers and styles inside a URL keep the link style', () => {
  const cursor = '\x1b_pi:c\x07\x1b_pi:fc\x07';
  const styled = `\x1b[48;2;1;2;3mhttps://x${cursor}\x1b[7m.\x1b[27mio\x1b[49m`;
  assert.equal(decorate([styled])[0],
    `\x1b[48;2;1;2;3m<a>https://x${cursor}\x1b[7m<a>.\x1b[27m<a>io</a>\x1b[49m`);
});
