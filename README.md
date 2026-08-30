# Barge In

**A canvas a human and an AI draw on at the same time — and the human always wins.**

A [WebMCP](https://github.com/webmachinelearning/webmcp) experiment. The page hands an
agent nine tools. The agent draws. You pick up the mouse and draw over it.
The agent's very next tool call is **refused**, and it stays refused until it looks at
the canvas again and says out loud what you changed.

Then press **▶ Replay** and watch the whole negotiation play back — including the parts
that left no mark: every refusal, and every moment the agent had to change its plan.

> Two files, no build step, no dependencies and no server. One of them,
> `barge-in.js`, is the mechanism on its own and knows nothing about drawing.

---

## Does it actually work?

Measured 2026-08-29 in the ChatGPT desktop app, GPT-5.6 Sol. Asked for a lion; a human drew
two wheels under it while the mane was still being laid down. The whole exchange took about
**sixty seconds**:

```
19:18:40  You   Drew a line (9 points)          ← barging in mid-batch
   …      You   × 7 more
19:18:48  AI    ⛔ Blocked canvas_batch — canvas changed by human
19:18:48  AI    Inspected the updated canvas
19:19:02  AI    Updated the plan — A cute smiling male lion car, using the
                completed red user-drawn wheels and connecting them to the
                mane-body with a simple axle.
19:19:12  AI    Drew 39 shapes in one batch
```

The mane stopped halfway and the face never arrived, because the rest of that batch was
dropped. What the agent said, unprompted, between the block and the redraw:

> "You're still drawing on the canvas, so **my continuation paused without changing
> anything.** I'll wait briefly, then inspect your additions before adapting again."

> "Both red wheels now have hubs, inner rims, and tread marks. **I'll keep those wheel
> details untouched** and add only the axle connection and the remaining facial features."

It then drew the axle. Not "a lion that still has wheels next to it" — a lion joined to the
human's wheels by a bar it decided to add. That is the whole thesis of the page, in one
minute, with no scripting anywhere: every one of those decisions came out of the agent
reading tool output.

## Why this exists

Most WebMCP demos hand the agent tools that *read* the page. This one hands it tools
that **touch** something the human is touching at the same time, which turns out to be
where the protocol gets interesting — and where it turns out to have a hole.

## The hole: a page cannot interrupt an agent

Measured 2026-08-29, in the ChatGPT desktop app's built-in browser:

| What we tried | What happened |
| --- | --- |
| Human drew 7 strokes while the agent was working | The agent **never noticed**. It is not watching the page. |
| Page tried to push a message to the agent | **No such mechanism exists** in WebMCP. |
| Page returned an instruction inside a tool result | **The agent read it and obeyed.** |

WebMCP is strictly pull. The agent acts only when the conversation prompts it and it
decides to call a tool. There is no `notify`, no event, no way up the pipe.

### What about `requestUserInteraction`?

The spec does have a human-in-the-loop hook: a tool can pause and ask the person to confirm
before it continues. It is worth being explicit about why that is not what is happening here,
because the two are opposite in shape.

`requestUserInteraction` is **agent-initiated**. The agent decides to ask; the person waits in
front of a dialog and says yes or no to something already drafted. That is *consent*.

This page is **human-initiated**. The person acts whenever they like, without asking, and the
agent finds out afterwards that it has been overruled. That is *pre-emption*.

Both belong in a page people and agents share, and the spec currently offers only the first.
Someone who is *making something* does not want to approve the agent's plan — they want to
reach in and change it, and have the agent catch up. That is the gap this fills.

So this page does three things instead.

### 1. If you cannot push, hand it over the next time you are pulled

`canvas_describe` always appends **what the human did since the agent last called it**:

```json
{
  "interrupted_by_user": true,
  "notice": "⛔ The user barged in. Since your last check they drew 2 time(s) themselves. …
             **Say what was added and what you now think the picture is becoming, then carry on.**
             Do not simply resume your earlier plan.",
  "user_did_since_last_check": ["drew a line (34 points)", "drew a line (34 points)"]
}
```

The agent reads its own tool output. That is the only channel the page has, so the page
uses it as one.

### 2. Do not stop it. Refuse it.

The page cannot halt an agent mid-plan. But an agent calls a tool roughly every three
seconds — so refusing the *next* call feels, to the person watching, like an instant stop.

```js
function guard() {
  if (Date.now() < humanUntil) throw new Refused('⛔ The user is drawing right now. …');
  if (interrupted)             throw new Refused('⛔ … **Call canvas_describe first.** …');
}
```

Every drawing tool calls `guard()` first. `canvas_describe` is the only way to clear it.

### 3. Requests work. Prohibitions do not. So bind it with structure.

We first tried writing "check the canvas before you draw" into the tool descriptions.
The agent ignored it, the way it ignores most prohibitions. Rewriting the *description*
did not fix it — **refusing the call** did. The rule is enforced by the code path, not
by asking nicely.

The same experiment produced the sharpest practical finding here:

> **Tool descriptions change how an agent batches its work.**
> With a neutral description of `canvas_stroke`, the agent drew **2 points per call,
> ~40 calls, over a minute**. After adding *"Pass every point in one call. Do not call
> once per segment. Each call costs a few seconds, so the number of calls is the wait
> the user sees."* — it drew a spiral as **121 points in a single call, in 4 seconds.**

Same tool. Same model. 15× fewer round trips, from one paragraph of prose.

### 4. When prose is not enough, change the shape of the tool

The paragraph above fixed *one curve drawn as forty segments*. It did not fix *forty
separate features drawn as forty calls* — asked for a realistic lion, the agent called
`canvas_stroke` with three points every four or five seconds, and took six minutes.

Prose could not fix that, because each of those calls was individually correct. So the
tool surface changed instead: `canvas_batch` takes an array of shapes and draws them in
one call, and every single-shape tool's description now points at it. A mane, a face and
a set of whiskers are one call, not forty.

It worked, and it broke the page. Asked for a lion, the agent replied
`drew 65 shapes in ONE call` — six minutes down to one call, and a far better lion. The
tester's report was one sentence:

> *"It drew everything at once, so I had no time to barge in."*

The fix that suggested itself — paint the batch slowly so it *looks* interruptible — would
have been a lie. The picture would already have been decided; interrupting would have
changed nothing. So:

### 5. A batch is a promise, not a fact

`canvas_batch` accepts the shapes and lays them down **one at a time over a few seconds**,
and if the human draws during that, **the rest of the batch is dropped and never happens.**

```
⛔ Batch cut short — 14 of 33 shapes dropped
```

The mane stops halfway round and the face never arrives. The interruption is real, and
batching now has an honest price: bigger is faster, and bigger loses more. The tool says so
in its own return value, so the agent can weigh it —

> ⚠️ If the user draws during that, the REST OF THIS BATCH IS DROPPED and never happens.
> A bigger batch is faster but loses more when they interrupt.

— and its description asks for one part per call, the mane and then the face, rather than a
whole picture at once. `canvas_describe` afterwards reports `last_batch: {accepted: 60,
applied: 14, dropped: 46, cut_short: true}`, so the agent finds out what it lost.

A batch is also validated in full before any of it is drawn: a 40-shape batch rejected on
its 40th shape is worse than one rejected before it starts.

### 6. Seeing is not accepting

The first version asked, in the tool output, for the agent to say what the interruption
changed. It did — and then carried on with its original picture anyway:

> "The red lines are now clearly two tyres… **the lion has become something like a
> wheeled vehicle.** I will leave the tyres and finish the unfinished mouth, nose,
> whiskers and mane."

It narrated the change and drew the old plan. The wheels ended up *next to* a lion rather
than part of anything. So the lock moved one step further back: `canvas_describe` no
longer unlocks drawing. It hands over to a second gate, and only `canvas_replan` opens it:

```js
canvas_replan({
  observed:   "two red wheels drawn under the lion",
  new_plan:   "Lion Car — the lion becomes a wheeled vehicle",
  abandoning: "the four legs I was going to add"
})
```

All three fields are required. `abandoning` is the load-bearing one: **a plan you have
given nothing up for is the old plan wearing a new sentence.** And the call's return value
is where the real instruction sits, because a return value is read at the moment of acting:

> ⚠️ Your next drawing must make this new plan visible. Connect what the user drew to the
> rest of the picture so the whole thing reads as ONE object, and drop the parts of your
> old plan that no longer fit.

The declared plan is then announced on the canvas itself — `New plan: Lion Car` — so the
turning point is visible to someone watching the picture rather than the transcript.

### 7. The human's marks are never painted over

Every rule above is one you have to be *told about*. This one you can see.

The agent was doing what it had promised: it re-planned around the wheels, and then laid
its mane straight over them. Nothing was deleted, `canvas_describe` reported every human
stroke present, and the count was honest — but half the wheels had vanished from the
picture, and the picture is what people read.

So the paint order is fixed: **everything the agent draws goes underneath.**

```js
for (const s of shapes) if (s.by !== 'you') drawShape(s);   // the agent
for (const s of shapes) if (s.by === 'you') drawShape(s);   // then you, always on top
```

Only the paint moves. Chronological order is preserved inside each layer, so undo, the
replay and `canvas_describe` still see one history. And the agent is told, in the state it
reads before every decision:

> `layering: "Everything you draw is painted UNDERNEATH the user's strokes. You cannot
> cover them, so compose around them rather than over them."`

Human-first conflict resolution, as something you watch happen rather than something the
page claims about itself.

## What the canvas announces

The story used to live in two places nobody looks at during a demo: the chat transcript
and the call log. Now the turning points are drawn over the canvas:

`You took the brush!` · `Blocked — canvas changed by human` · `AI is reviewing your
changes…` · `Sees: two red wheels under the lion` · `New plan: Lion Car`

The last two are quoted verbatim from what the agent passed to `canvas_replan`. They are
not a script; if the agent sees something else, the canvas says something else.

A blocked call is labelled a block, not a failure — it is the safety mechanism working,
not an error.

---

## The tools

| Tool | What it does |
| --- | --- |
| `canvas_describe` | Report the canvas, and everything the human did since the last check |
| `canvas_replan` | **Declare what the human's interruption changes.** The only way out of the lock |
| `canvas_batch` | Draw up to 80 shapes in a single call — laid down over a few seconds, and interruptible |
| `canvas_stroke` | Draw one polyline — all points in one call |
| `canvas_circle` | Draw a circle |
| `canvas_rect` | Draw a rectangle |
| `canvas_text` | Place text |
| `canvas_undo` | Undo one item |
| `canvas_clear` | Erase everything |

All coordinates are relative values in `0–1`, so the agent never needs to know the pixel
size, and the same call works on any screen.

## Replay

The picture is not the point; the negotiation is. `▶ Replay` reconstructs the session in
order and captions each step — *"You drew a line (34 points)"*, *"AI was refused — the
human had barged in"*, *"AI checked, saw the interruption, and re-planned"* — then lands
back on the picture you were already looking at.

## Try it

1. Open the page in the **ChatGPT desktop app's built-in browser**.
2. `Settings > Browser > Permissions` → turn on **Enable site tools**.
   (You may need to restart the app. We did.)
3. Ask it: *"draw a lion on this canvas."*
4. While it draws, **pick up the mouse and draw wheels under the lion.**
5. Watch it get refused, look again, and tell you it is now drawing a vehicle.

The badge in the top right says whether WebMCP is live. If it is not, click it — the page
prints a diagnostic table rather than failing silently, because "it's not there" does not
tell you *why*.

### Requirements

- Chrome 149–156 (origin trial; no token needed), or the ChatGPT desktop app's browser
- GPT-5.6 **Sol** or **Terra** (site tools are disabled on Luna)
- Not an Enterprise / Edu workspace (excluded)
- **Top-level document only** — tools registered inside an iframe are not exposed

### Experiment switch

`?nowarn=1` strips only the warning sentence from `canvas_clear`'s description. It exists
so the two can be compared without redeploying: ChatGPT asked for confirmation before
erasing, and we could not tell whether the cause was our warning text or ChatGPT's own
policy. Do not treat something indistinguishable as if it had been distinguished — strip
the warning, ask again, and the culprit shows itself.

## Things that did not work

Recorded because the negative results were the useful ones.

- **Waiting for the agent to notice.** It never does. It is not an observer.
- **Asking it not to do things.** Requests land; prohibitions do not.
- **Assuming one place to register.** `document.modelContext` and `navigator.modelContext`
  both exist in the wild (the latter deprecated in Chrome 150). The page checks both, and
  keeps checking for 15 seconds, because a host may inject it after load.
- **Assuming one argument shape.** `execute(args)` arrives as `args`, `{arguments}`,
  `{params}`, or `{input}` depending on the host. The page accepts all four.

## Using this on your own page

`barge-in.js` is the whole mechanism, and it knows nothing about drawing. It knows only
who touched the page last. Drop it in and give it your nouns:

```html
<script src="barge-in.js"></script>
```

```js
const bi = BargeIn.create({ describeTool: 'doc_read', replanTool: 'doc_replan' });

// 1 — say what the person did, and then that they acted
//     note() is what look() reports back. Without it the agent is blocked
//     and then told nothing changed, so it resumes its original plan.
editor.addEventListener('input', () => {
  bi.note('you', 'edited a paragraph');
  bi.humanActed();
});

// 2 — guard every tool that writes
function doc_insert(p) {
  bi.guard();                    // throws BargeIn.Refused, carrying a message for the agent
  editor.value += p.text;
}

// 3 — your read tool merges in what it has to report
function doc_read() {
  return Object.assign({ text: editor.value }, bi.look());
}

// 4 — and the gate out
function doc_replan(p) { return bi.replan(p); }   // observed / new_plan / abandoning
```

That is the integration. Beyond it: `bi.stage(items, apply)` gives you the interruptible
bulk apply; `bi.phase` — `ready` · `human-acting` · `must-look` · `must-replan` ·
`agent-working` · `held` — is what a status indicator reads; `bi.hold(reason)` blocks the
agent for a reason of your own; `bi.events` is the history the replay is built from. Every
message the agent reads can be replaced through `messages`.

⚠️ **`bi.note(by, what)` is not optional.** `look()` reports the `what` strings recorded
for `'you'`, and arms the replan gate from them. A page that calls `humanActed()` without a
preceding `note('you', …)` will refuse the agent's next call and then tell it that nothing
changed — which is the exact failure rule 6 exists to prevent.

### Where this matters more than on a canvas

Two places where the same failure already happens, and costs something:

**A document being edited.** An agent rewrites a paragraph while you are typing in it.
Today it wins and your sentence is gone. With this layer its next write is refused, it is
told what you wrote, and it cannot resume until it has said what your edit changed about
the plan — and what it is dropping because of it.

**A form being filled.** An agent fills fifteen fields; you correct the third while it
works. Rule 4 becomes *a field the human has touched is never written again*.

The first of those already runs, on a second page in this repo:
[`examples/doc.html`](examples/doc.html) — a document a person and an agent write at the same
time, with six tools (`doc_read`, `doc_replan`, `doc_batch`, `doc_rewrite`, `doc_insert`,
`doc_delete`) and the same `barge-in.js` behind them. **Rule 4 changes shape there**: on the canvas it means
the agent's paint goes underneath; in a document it means a paragraph you have typed in is
*yours*, and the agent can never rewrite or delete it —

```
⛔ That paragraph belongs to the user — they typed in it. It can never be rewritten or
   deleted. Write around it: use doc_insert to add a paragraph before or after, and leave
   theirs exactly as it is.
```

— so it has to write around you.

Measured on the same day, first attempt, no scripting:

> "You replaced paragraph 2 during the edit, so **it now belongs to you and must remain
> unchanged.** I'll adapt the surrounding paragraphs to **present your sentence as the central
> instruction** and keep the document concise."

```
22:12:51  You  Edited paragraph 2
22:12:58  AI   Read the updated document
22:13:12  AI   Updated the plan — A compact three-part explanation: live human-agent
               editing, the user's interruption instruction, and the resulting
               paragraph ownership.
```

It did not merely leave the sentence alone. It **restructured the document around it** — the
one paragraph it was forbidden to touch became the thing the other two were rewritten to
support. That is the difference between a lock and a collaboration, and it came out of the
same `barge-in.js` with none of the canvas's code.

Rule 3 transferred too, and it had to be learned twice. The first version of this page applied
each edit instantly, and its first tester reported the same sentence the canvas had produced a
day earlier: *there was no time to barge in.* `doc_batch` now stages edits through
`bi.stage()` exactly as the canvas does — one at a time over a few seconds, and the remainder
dropped the moment a key is pressed:

```
⛔ Batch cut short — 2 of 3 edits dropped
```

The rest (a spreadsheet, a slide deck, a whiteboard, a room layout, a CAD model) is the same
four rules with different nouns again.

## Build

There is no build and there are no dependencies. Three files:

| | |
|---|---|
| `barge-in.js` | the mechanism, ~13 KB, framework-free, usable on its own |
| `index.html` | the canvas demo: nine tools and the replay |
| `examples/doc.html` | the same mechanism on a shared document: six tools |

Serve them over HTTPS from the same directory and open `index.html`.
`index.ja.html` is the original Japanese version, kept for reference.

### Tests

```
node --test
```

Node 18 or newer, nothing to install. Twenty-five checks in two files.
`test/barge-in.test.mjs` holds the mechanism to the rules — that a refusal really refuses,
that `look()` reports what the person did, that looking alone never unlocks, that a plan
giving nothing up is rejected, and that barging in mid-batch drops the remainder for good.
`test/pages.test.mjs` checks the other kind of mistake: that the pages, this README and the
tool counts still agree with each other.

## License

MIT — see [LICENSE](LICENSE).
