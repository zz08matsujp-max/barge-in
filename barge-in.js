/*!
 * barge-in.js — human-first conflict control for WebMCP pages.
 *
 * A page that hands tools to an agent has a problem the agent does not have:
 * a person is using that page at the same time. WebMCP is pull-only — the page
 * can never speak first, and has no way to interrupt work already in flight.
 *
 * This is the layer that gives the page back its say. It knows nothing about
 * what your page does; it only knows who touched it last.
 *
 *   1. Refuse, don't stop.      An agent calls a tool every few seconds.
 *                               Refuse the next call and it feels immediate.
 *   2. If you cannot push,      Everything the page needs to tell the agent
 *      answer when pulled.      rides back on the tool it already calls.
 *   3. Seeing is not accepting. Looking does not unlock anything. Declaring a
 *                               new plan — and what it costs — does.
 *   4. Staged work is a promise, not a fact. Work handed over in bulk is
 *      applied over a few seconds and dropped if the human intervenes.
 *
 * MIT licensed. https://github.com/ (see README)
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.BargeIn = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /** Thrown by guard(). A refusal is not a failure — say so in your UI. */
  class Refused extends Error {
    constructor(message) { super(message); this.name = 'Refused'; }
  }

  const RAF = typeof requestAnimationFrame === 'function'
    ? requestAnimationFrame : (fn) => setTimeout(fn, 16);
  const CAF = typeof cancelAnimationFrame === 'function'
    ? cancelAnimationFrame : clearTimeout;
  const clock = () => (typeof performance !== 'undefined' && performance.now)
    ? performance.now() : Date.now();

  const defaults = {
    /** How long after a human action the agent stays locked out. */
    cooldownMs: 2500,
    /** false = looking is enough; the replan gate is skipped. */
    requireReplan: true,
    /** Names used in the messages the agent reads. Use your real tool names. */
    describeTool: 'describe',
    replanTool: 'replan',
    /** Longest a staged batch may take to land, and the per-item pace. */
    stageMsPerItem: 90, stageMinMs: 900, stageMaxMs: 7000,
    /** How many items of history the agent is shown at once. */
    historyShown: 6,
    onChange: null,   // (state) => void   — for your UI
    onEvent: null,    // (event) => void   — {seq, by, what, mark, at}
    messages: {}
  };

  function messagesFor(o) {
    return Object.assign({
      busy: '⛔ The user is working on this page right now. Your call was NOT executed. '
          + `Wait a few seconds, then call ${o.describeTool} to see what they did.`,
      unseen: '⛔ Since your last change, the user changed something themselves. '
            + `Your call was NOT executed. **Call ${o.describeTool} first.** `
            + 'Every writing tool stays refused until you do.',
      unplanned: '⛔ You have seen what the user did, but you have not said what it changes. '
               + `**Call ${o.replanTool}** with what you observed, what the result is now going `
               + 'to be, and which part of your earlier plan you are dropping. '
               + 'Writing stays refused until then.',
      notice: (n) => `⛔ The user barged in. Since your last check they made ${n} change(s) themselves.`
            + ' Your writing tools were refused during that time, and they are STILL refused.'
            + ' ⚠️ What they did changes what you are making.'
            + ` **Now call ${o.replanTool}** with what you see, what the result is going to become,`
            + ' and which part of your earlier plan you are dropping.'
            + ' Nothing can be written until you do.',
      quiet: 'Nothing has changed since your last check. Carry on.',
      replanIncomplete: 'observed, new_plan and abandoning are all required. '
          + 'Say what you see, what the result is now going to be, and what you are giving up.',
      replanNext: '⚠️ Your next change must make this new plan visible. Build on what the user did '
          + 'so the whole thing reads as ONE thing, and drop the parts of your old plan that no '
          + 'longer fit. Do not leave their work sitting beside yours as a separate thing.'
    }, o.messages || {});
  }

  class BargeIn {
    constructor(options) {
      const o = Object.assign({}, defaults, options || {});
      this.opt = o;
      this.msg = messagesFor(o);
      this._humanUntil = 0;
      this._unseen = false;        // they changed something the agent has not looked at
      this._unplanned = false;     // it looked, but has not said what changes
      this._hold = null;           // an external hold, e.g. a replay is playing
      this._emitting = false;      // applying already-accepted work
      this._seq = 0;
      this._seen = 0;
      this._everLooked = false;
      this._events = [];
      this._pending = [];
      this._apply = null;
      this._timer = 0;
      this._batch = null;
    }

    // ── history ────────────────────────────────────────────────────────────
    /** Record something that happened. `mark` = it leaves no trace of its own
     *  (a refusal, an undo, a re-plan) but still belongs in the story. */
    note(by, what, mark) {
      const e = { seq: ++this._seq, by, what: String(what), mark: !!mark, at: Date.now() };
      this._events.push(e);
      while (this._events.length > 400) this._events.shift();
      if (this.opt.onEvent) this.opt.onEvent(e);
      return e.seq;
    }
    get events() { return this._events; }

    // ── state, for your UI ─────────────────────────────────────────────────
    get phase() {
      if (this._hold) return 'held';
      if (Date.now() < this._humanUntil) return 'human-acting';
      if (this._unseen) return 'must-look';
      if (this._unplanned) return 'must-replan';
      if (this._pending.length) return 'agent-working';
      return 'ready';
    }
    get state() {
      return { phase: this.phase, pending: this._pending.length, batch: this._batch };
    }
    _changed() { if (this.opt.onChange) this.opt.onChange(this.state); }

    // ── the human touched the page ─────────────────────────────────────────
    /** Call this the instant the person acts. Returns how much staged agent
     *  work was dropped, so you can tell them (and the agent) about it. */
    humanActed() {
      const dropped = this.cancelStaged();
      this._humanUntil = Date.now() + this.opt.cooldownMs;
      this._unseen = true;
      this._changed();
      return dropped;
    }

    /** Block the agent for a reason of your own (a replay, a modal, a save). */
    hold(reason) { this._hold = String(reason); this._changed(); }
    release() { this._hold = null; this._changed(); }

    // ── every agent write goes through this ────────────────────────────────
    /** Throws Refused when the agent may not write. Call it first, always. */
    guard() {
      if (this._emitting) return;                     // already accepted; just landing
      if (this._hold) throw new Refused(this._hold);
      if (Date.now() < this._humanUntil) throw new Refused(this.msg.busy);
      if (this._unseen) throw new Refused(this.msg.unseen);
      if (this.opt.requireReplan && this._unplanned) throw new Refused(this.msg.unplanned);
    }
    /** True when guard() would throw — handy for painting a disabled state. */
    get blocked() { try { this.guard(); return false; } catch (e) { return true; } }

    // ── the agent's read-state tool calls this ─────────────────────────────
    /** Returns the fields to merge into whatever your describe tool reports.
     *  Looking clears the "go and look" refusal and arms the replan gate. */
    look() {
      const since = this._events.filter(e => e.seq > this._seen && e.by === 'you');
      const out = {};
      if (since.length) {
        out.interrupted_by_user = true;
        out.notice = this.msg.notice(since.length);
        out.user_did_since_last_check = since.slice(-this.opt.historyShown).map(e => e.what);
        if (this.opt.requireReplan) {
          out.must_call_next = this.opt.replanTool;
          this._unplanned = true;
        }
        this.note('ai', 'looked, and saw the interruption', true);
      } else if (this._everLooked) {
        out.notice = this.msg.quiet;
      }
      if (this._pending.length) out.still_being_applied = this._pending.length;
      if (this._batch && this._batch.cutShort) {
        const b = this._batch;
        out.last_batch = { accepted: b.accepted, applied: b.applied, dropped: b.dropped, cut_short: true };
      }
      this._seen = this._seq;
      this._everLooked = true;
      this._unseen = false;
      this._changed();
      return out;
    }

    // ── the only way out ───────────────────────────────────────────────────
    /** Requiring `abandoning` is the point: a plan you have given nothing up
     *  for is the old plan wearing a new sentence. */
    replan(p) {
      const trim = (v) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, 160);
      const observed = trim(p && p.observed);
      const plan = trim(p && p.new_plan);
      const abandoning = trim(p && p.abandoning);
      if (!observed || !plan || !abandoning) throw new Error(this.msg.replanIncomplete);
      this._unplanned = false;
      this.note('ai', `new plan — ${plan}`, true);
      this._changed();
      return { ok: true, unlocked: true, observed, new_plan: plan, abandoning,
               next: this.msg.replanNext };
    }

    // ── work handed over in bulk ───────────────────────────────────────────
    /** Apply `items` one at a time over a few seconds. If the human acts
     *  during that, the remainder is dropped and never happens — which is what
     *  makes the interruption real rather than decorative. */
    stage(items, apply, opts) {
      this.flushStaged();
      const list = Array.prototype.slice.call(items);
      const total = list.length;
      const o = this.opt;
      const ms = (opts && opts.ms) || Math.max(o.stageMinMs, Math.min(o.stageMaxMs, total * o.stageMsPerItem));
      this._pending = list;
      this._apply = apply;
      this._batch = { accepted: total, applied: 0, dropped: 0, cutShort: false, reported: false };
      const t0 = clock();
      let n = 0;
      const step = () => {
        if (!this._pending.length) { this._timer = 0; return; }
        const want = Math.ceil(total * Math.min(1, (clock() - t0) / ms));
        while (n < want && this._pending.length) { this._applyOne(this._pending.shift()); n++; }
        this._batch.applied = n;
        this._changed();
        if (this._pending.length) this._timer = RAF(step);
        else { this._timer = 0; this._finish(); }
      };
      this._timer = RAF(step);
      this._changed();
      return { accepted: total, ms };
    }

    /** Apply everything still queued, at once. Use before an undo, a reset or
     *  anything that must see the final state. */
    flushStaged() {
      CAF(this._timer); this._timer = 0;
      while (this._pending.length) this._applyOne(this._pending.shift());
      this._finish();
    }

    /** Drop what is still queued. Returns how many were lost. */
    cancelStaged() {
      if (!this._pending.length) return 0;
      const left = this._pending.length;
      this._pending = [];
      CAF(this._timer); this._timer = 0;
      if (this._batch) {
        this._batch.dropped = left;
        this._batch.applied = this._batch.accepted - left;
        this._batch.cutShort = true;
        this._batch.reported = true;
      }
      this.note('ai', `batch cut short — ${left} of ${this._batch ? this._batch.accepted : left} items were dropped`, true);
      return left;
    }

    _applyOne(item) {
      this._emitting = true;
      try { this._apply(item); } finally { this._emitting = false; }
    }
    _finish() {
      const b = this._batch;
      if (!b || b.reported || b.cutShort) return;
      b.reported = true;
      if (this.opt.onStaged) this.opt.onStaged(b);
    }
    /** Mark a batch as already reported — for work applied without staging. */
    noteStaged(total) { this._batch = { accepted: total, applied: total, dropped: 0, cutShort: false, reported: true }; }
  }

  BargeIn.Refused = Refused;
  BargeIn.create = (o) => new BargeIn(o);
  return BargeIn;
}));
