// Run with:  node --test
//
// These check that the pages, the README and the submission agree with each
// other. A wrong tool count in prose is not a crash, so nothing else catches
// it — and a judge who counts the tools will find it in ten seconds.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => readFileSync(join(root, f), 'utf8');

const CANVAS = ['canvas_describe', 'canvas_replan', 'canvas_batch', 'canvas_stroke',
                'canvas_circle', 'canvas_rect', 'canvas_text', 'canvas_undo', 'canvas_clear'];
const DOC    = ['doc_read', 'doc_replan', 'doc_batch', 'doc_rewrite', 'doc_insert', 'doc_delete'];

const toolsIn = (src, prefix) => {
  const found = new Set();
  for (const m of src.matchAll(/name:\s*'([a-z_]+)'/g)) {
    if (m[1].startsWith(prefix)) found.add(m[1]);
  }
  return [...found].sort();
};

test('the canvas registers exactly the nine tools it claims', () => {
  assert.deepEqual(toolsIn(read('index.html'), 'canvas_'), [...CANVAS].sort());
});

test('the document registers exactly the six tools it claims', () => {
  assert.deepEqual(toolsIn(read('examples/doc.html'), 'doc_'), [...DOC].sort());
});

test('every tool name fits the 30-character cap Chrome enforces', () => {
  for (const n of [...CANVAS, ...DOC]) assert.ok(n.length <= 30, `${n} is ${n.length} chars`);
});

test('both pages load the shared mechanism rather than their own copy', () => {
  for (const f of ['index.html', 'examples/doc.html']) {
    assert.match(read(f), /barge-in\.js/, `${f} does not load barge-in.js`);
  }
});

// This is the test that would have caught "five tools" in the README and in
// the Devpost write-up.
test('the README states the real tool counts', () => {
  const readme = read('README.md');
  assert.match(readme, /nine tools/, 'canvas count missing or wrong');
  assert.match(readme, /six tools/, 'document count missing or wrong');
  assert.doesNotMatch(readme, /five tools/, 'the document has six tools, not five');
  for (const n of DOC) assert.ok(readme.includes(n), `README never mentions ${n}`);
});

test('the README build table lists every shipped file', () => {
  const readme = read('README.md');
  for (const f of ['barge-in.js', 'index.html', 'examples/doc.html']) {
    assert.ok(readme.includes(f), `README does not list ${f}`);
  }
  assert.doesNotMatch(readme, /dependencies\. Two files:/,
    'the build table lists three files');
});

// The hackathon requires a public repo with a detectable open-source licence.
test('the licence is present and is the one the README claims', () => {
  assert.match(read('LICENSE'), /^MIT License/);
  assert.match(read('README.md'), /MIT/);
});

test('the README teaches note() alongside humanActed()', () => {
  const readme = read('README.md');
  const i = readme.indexOf('bi.humanActed()');
  assert.ok(i > 0, 'the integration example is gone');
  const near = readme.slice(Math.max(0, i - 400), i);
  assert.match(near, /bi\.note\('you'/,
    "the example calls humanActed() without note() — look() would report nothing");
});
