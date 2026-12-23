import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';

const site = new URL('../site/', import.meta.url);
const files = readdirSync(site, { recursive: true }).map(String);
const read = (name) => readFileSync(new URL(name, site), 'utf8');
const html = read('index.html');
const scripts = files.filter((name) => name.endsWith('.js'));

test('the security policy comes first and allows only the site itself', () => {
  const [, first] = /<head>\s*(<[^>]+>)/.exec(html);
  const [, policy] = /http-equiv="Content-Security-Policy" content="([^"]+)"/.exec(first);
  assert.deepEqual(policy.split('; ').sort(), [
    "base-uri 'none'", "connect-src 'none'", "default-src 'none'", "font-src 'self'", "form-action 'none'", "img-src 'self'", "script-src 'self'",
    "style-src 'self'", 'worker-src blob:'
  ]);
});

test('workers are only started from a blob, which puts them under the policy', () => {
  const makers = scripts.filter((name) => /\bnew (Shared)?Worker\b|serviceWorker|importScripts|\bWorklet\b/.test(read(name)));
  assert.deepEqual(makers, ['js/page/background.js']);
  const [use, ...others] = read(makers[0]).match(/new (?:Shared)?Worker\([^)]*\)/g);
  assert.match(use, /^new Worker\(url,/);
  assert.equal(others.length, 0);
  assert.match(read(makers[0]), /const url = URL\.createObjectURL\(new Blob\(\[source\]/);
});

test('nothing in the page needs the policy to be weaker', () => {
  assert.doesNotMatch(html, /\sstyle=|\son[a-z]+=|<style/);
  for (const [, body] of html.matchAll(/<script[^>]*>(.*?)<\/script>/gs)) assert.equal(body, '');
  for (const name of scripts) {
    assert.doesNotMatch(read(name), /innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\(|new Function|setAttribute\('style/, name);
  }
});

test('nothing is stored or sent, and every address is relative', () => {
  for (const name of scripts) {
    assert.doesNotMatch(read(name), /localStorage|sessionStorage|indexedDB|document\.cookie|\bfetch\(|XMLHttpRequest|WebSocket|sendBeacon|https?:\/\/(?!www\.w3\.org\/2000\/svg)/, name);
  }
  for (const [, address] of html.matchAll(/(?:src|href)="([^"]+)"/g)) assert.match(address, /^(#|[a-z]|https:\/\/github\.com\/Japh\/home-battery-simulator)/);
});

test('every style sheet is one of those published, is used, and only loads files of the site', () => {
  const sheets = files.filter((name) => name.endsWith('.css')).sort();
  assert.deepEqual(sheets, ['answer.css', 'entry.css', 'style.css']);
  const linked = [...html.matchAll(/<link rel="stylesheet" href="([^"]+)">/g)].map(([, address]) => address);
  assert.deepEqual([...linked].sort(), sheets);
  assert.equal(linked[0], 'style.css'); // the others build on it
  const check = readFileSync(new URL('../.github/check-published.sh', import.meta.url), 'utf8');
  for (const name of sheets) {
    assert.ok(check.includes(name.replace('.', '\\.')), name);
    const loaded = [...read(name).matchAll(/url\(\s*["']?([^"')]*)/g)].map(([, address]) => address);
    for (const address of loaded) assert.ok(files.includes(address), `${name}: ${address}`);
    assert.doesNotMatch(read(name), /@import|https?:|image-set/, name);
  }
});

test('the fonts are there with their licence', () => {
  const fonts = files.filter((name) => name.endsWith('.woff2')).map((name) => name.split('/').at(-1));
  assert.deepEqual(fonts.sort(), ['bricolage-grotesque.woff2', 'figtree.woff2']);
  const licence = read('fonts/OFL.txt');
  for (const name of [...fonts, 'Bricolage Grotesque Project Authors', 'Figtree Project Authors', 'SIL OPEN FONT LICENSE Version 1.1']) assert.ok(licence.includes(name), name);
});
