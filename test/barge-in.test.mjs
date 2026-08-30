// Run with:  node --test test/
//
// These lock down the four rules. Each test is named after the failure it
// prevents — if one goes red, the mechanism has stopped keeping a promise the
// README makes.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const BargeIn = require('../barge-in.js');

const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const make = (o = {}) => BargeIn.create(Object.assign({ cooldownMs: 0 }, o));

// ── the ordinary case ───────────────────────────────────────────────────────

test('an untouched page lets the agent write', () => {
  const bi = make();
  assert.equal(bi.phase, 'ready');
  assert.equal(bi.blocked, false);
  assert.doesNotThrow(() => bi.guard());
});

// ── rule 2: refuse, don't stop ──────────────────────────────────────────────

test('the human acting refuses the agent next call', () => {
  const bi = make();
  bi.note('you', 'drew a line');
  bi.humanActed();
  assert.equal(bi.phase, 'must-look');
  assert.equal(bi.blocked, true);
  assert.throws(() => bi.guard(), (e) => e.name === 'Refused');
});

test('a hold of your own blocks, and releasing lifts it', () => {
  const bi = make();
  bi.hold('replaying');
  assert.equal(bi.phase, 'held');
  assert.throws(() => bi.guard(), (e) => e.message === 'replaying');
  bi.release();
  assert.equal(bi.phase, 'ready');
});

test('the cooldown keeps the agent out for its whole window', async () => {
  const bi = BargeIn.create({ cooldownMs: 120 });
  bi.note('you', 'drew a line');
  bi.humanActed();
  assert.equal(bi.phase, 'human-acting');
  await sleep(160);
  assert.equal(bi.phase, 'must-look');   // cooldown over, but still must look
});

// ── rule 1: the return value is the channel ─────────────────────────────────

test('look() reports what the human did, and names the tool to call next', () => {
  const bi = make({ replanTool: 'doc_replan' });
  bi.note('you', 'edited paragraph 2');
  bi.humanActed();
  const out = bi.look();
  assert.equal(out.interrupted_by_user, true);
  assert.deepEqual(out.user_did_since_last_check, ['edited paragraph 2']);
  assert.equal(out.must_call_next, 'doc_replan');
});

test('look() shows at most historyShown items, most recent last', () => {
  const bi = make({ historyShown: 2 });
  bi.note('you', 'a'); bi.note('you', 'b'); bi.note('you', 'c');
  bi.humanActed();
  assert.deepEqual(bi.look().user_did_since_last_check, ['b', 'c']);
});

test('a second look with nothing new says so instead of repeating itself', () => {
  const bi = make();
  bi.note('you', 'drew a line');
  bi.humanActed();
  bi.look();
  const again = bi.look();
  assert.equal(again.interrupted_by_user, undefined);
  assert.equal(typeof again.notice, 'string');
});

// ⚠️ This is the trap the README used to walk into. humanActed() records no
// event of its own, so a page that forgets note('you', …) blocks the agent and
// then tells it nothing changed — and the replan gate never arms.
test('humanActed() without note() blocks but reports nothing — note() is required', () => {
  const bi = make();
  bi.humanActed();
  assert.equal(bi.blocked, true, 'still blocked');
  const out = bi.look();
  assert.equal(out.interrupted_by_user, undefined);
  assert.equal(out.must_call_next, undefined);
  assert.equal(bi.phase, 'ready', 'gate never armed — this is why note() is not optional');
});

// ── rule 3 / 6: seeing is not accepting ─────────────────────────────────────

test('looking does not unlock; only a new plan does', () => {
  const bi = make();
  bi.note('you', 'drew two wheels');
  bi.humanActed();
  bi.look();
  assert.equal(bi.phase, 'must-replan');
  assert.throws(() => bi.guard(), (e) => e.name === 'Refused');

  bi.replan({ observed: 'two wheels under the lion',
              new_plan: 'a lion car joined by an axle',
              abandoning: 'the AI-drawn rear wheel' });
  assert.equal(bi.phase, 'ready');
  assert.doesNotThrow(() => bi.guard());
});

test('a plan that gives nothing up is refused', () => {
  const bi = make();
  bi.note('you', 'drew two wheels'); bi.humanActed(); bi.look();
  for (const bad of [
    { new_plan: 'a lion car', abandoning: 'the rear wheel' },        // no observed
    { observed: 'two wheels', abandoning: 'the rear wheel' },        // no new_plan
    { observed: 'two wheels', new_plan: 'a lion car' },              // no abandoning
    { observed: 'two wheels', new_plan: 'a lion car', abandoning: '   ' },
  ]) assert.throws(() => bi.replan(bad));
  assert.equal(bi.phase, 'must-replan', 'still locked after every bad attempt');
});

test('requireReplan:false makes looking enough', () => {
  const bi = make({ requireReplan: false });
  bi.note('you', 'drew a line'); bi.humanActed();
  assert.equal(bi.look().must_call_next, undefined);
  assert.equal(bi.phase, 'ready');
});

// ── rule 5: a batch is a promise, not a fact ────────────────────────────────

test('an undisturbed batch lands in full', async () => {
  const bi = make();
  const done = [];
  const { accepted } = bi.stage([1, 2, 3, 4, 5], (i) => done.push(i), { ms: 60 });
  assert.equal(accepted, 5);
  await sleep(200);
  assert.deepEqual(done, [1, 2, 3, 4, 5]);
});

test('barging in mid-batch drops the rest — it never happens', async () => {
  const bi = make();
  const done = [];
  bi.stage([1, 2, 3, 4, 5, 6, 7, 8], (i) => done.push(i), { ms: 800 });
  await sleep(60);
  const partial = done.length;
  assert.ok(partial > 0 && partial < 8, `expected a partial batch, got ${partial}`);

  bi.note('you', 'drew a line');
  const dropped = bi.humanActed();
  assert.equal(dropped, 8 - partial);

  await sleep(200);
  assert.equal(done.length, partial, 'nothing landed after the interruption');

  const out = bi.look();
  assert.equal(out.last_batch.cut_short, true);
  assert.equal(out.last_batch.applied, partial);
  assert.equal(out.last_batch.dropped, 8 - partial);
  assert.equal(out.last_batch.accepted, 8);
});

test('flushStaged lands everything at once, for an undo or a reset', async () => {
  const bi = make();
  const done = [];
  bi.stage([1, 2, 3, 4, 5], (i) => done.push(i), { ms: 5000 });
  bi.flushStaged();
  assert.deepEqual(done, [1, 2, 3, 4, 5]);
});

test('a guard inside the apply callback does not refuse its own batch', async () => {
  const bi = make();
  const done = [];
  bi.stage([1, 2, 3], (i) => { bi.guard(); done.push(i); }, { ms: 40 });
  await sleep(200);
  assert.deepEqual(done, [1, 2, 3]);
});

// ── the history the replay is built from ────────────────────────────────────

test('note() returns a rising sequence and keeps the story', () => {
  const bi = make();
  const a = bi.note('you', 'drew a line');
  const b = bi.note('ai', 'drew a circle');
  assert.ok(b > a);
  assert.equal(bi.events.length, 2);
  assert.equal(bi.events[0].by, 'you');
  assert.equal(bi.events[1].what, 'drew a circle');
});

test('onEvent and onChange are called for the UI', () => {
  const events = []; let changes = 0;
  const bi = make({ onEvent: (e) => events.push(e), onChange: () => changes++ });
  bi.note('you', 'drew a line');
  bi.humanActed();
  assert.equal(events.length, 1);
  assert.ok(changes > 0);
});
