# Arbio Front Desk · Layer 1 prototype

The guest's side of the product. It is Arbio's own reservation page (same markup and CSS as `arbio-bbh-2026/guest-reservation-page-mock.html`), built from the data pack and made live. A card on top always shows what's happening now; the header and sections stay where guests know them. It also has a front desk chat, a Lifeline for lockouts and a voice call. A demo stage replays Saturday 28 November around it.

Concept and spec: `../Brainstorming/layer1-guest-front-desk-spec.md` · vision page: `../Brainstorming/front-desk-vision.html`

## Run it

```bash
python3 prototype/serve.py
```

Open <http://127.0.0.1:8770/prototype/>. The page loads the data pack from `../arbio-bbh-2026/data/`, so the server serves the whole `BIG_BERLIN_HACK` folder. `serve.py` turns off browser caching, so a reload always shows your latest edit.

- **Demo stage** (`index.html`): the phone, plus a director panel with the scenario picker, the world clock, **Next**, Auto-play, the "Behind the screen" tool-call log, and live metrics.
- **The page alone** (`stay.html?s=anna`): what a guest would open on their phone. It has a small Next button for testing.

Keys on the stage: `Space` next · `A` auto-play · `R` restart · `1`–`6` pick a scenario. You can also act as the guest on the phone: tap the suggested replies, tap options, send a photo, or type anything.

## Two demos, connected

| Page | Demo | What it shows |
|---|---|---|
| `index.html` | **Visitor demo** (Layer 1, the guest) | The phone and the director panel, as above |
| `sous.html` | **Technician demo** (Layer 2, *Sous*) | Lena's Shift Board on Sat 28 Nov from 10:00: cases sorted by consequence, brief, The Move, drafts written from the plan, pre-send check, promise ledger, the Kowalczyk live call, the 15:00 handover, teach-back. Threads come from `conversations.json` and `emails.json` |
| `live.html` | **Side by side** (for the pitch) | Both at once, on one clock |

Sous has two worlds (top bar):
- **Today** is the auto-reply plus a person, as in the data pack.
- **With Front Desk** is the world with Layer 1. Front Desk answers most guests alone. Sous keeps the approvals Front Desk waits on (A2), the cases handed to a person (A3), promises, and a **live lane** for the guest on the phone. It switches to this world by itself as soon as a visitor demo is open.

**How they connect.** `js/bus.js` is one `BroadcastChannel`, so it works in two windows, two tabs or side by side. `js/link.js` runs inside `stay.html`. It publishes a guest-safe snapshot of the scenario (cases, promises, chat, tool calls), and it carries Sous's actions back into the engine:
- **Approvals.** Steps tagged `l2: { kind: "approval", key, … }` in `scenarios.js` (Anna 08:52 · Sophie's weekend call-out, Owen 08:29 · Lena's €121 refund) show up in Sous's "Needs you". One click there continues the scenario on the phone. Next on the stage still works too.
- **Handovers.** Any `handover_to_human` (for example the guest types "I want to talk to a person") lands in Sous with a drafted reply. Sending it puts the message in the guest's chat, signed with the agent's name.
- **Opening a guest.** Clicking a Front Desk case in Sous opens that scenario on the phone.

Try it: open `live.html#owen`, press Space once, then approve in Sous on the right.

## Scenarios

| # | Situation | What it shows |
|---|---|---|
| 1 | S01 Anna · heating stops | Snap to Solve (F.28 photo), one guided reset, Fix Tracker with names and times, heaters, the 16:45 Choice Card (hotel held), closure only after the guest confirms |
| 2 | S02 Daniel · late arrival | Risk radar (battery 9 %, two backup codes on file), proactive heads-up, Live Arrival Guide ticking doors from lock events, **Lifeline** at 23:46. Toggle **"Radar fixes the lock"** to see the prevented version |
| 3 | S06 Hoffmann · 03:12 | **Voice call in German** (turn on *Voice audio*), SMS summary, then an instant late check-out from the live cleaning plan (12:00 free, 13:00 not possible) |
| 4 | S09 Henrik · internet down | Router photo → "the line is down, not your router", stale knowledge ignored, updates on time, gesture before he asks |
| 5 | S05 Carlos · group by car | Honest answer about the broken washer, the cleaning clash fixed, the garage remote in the key box, the 1 Dec door code heads-up |
| 6 | S12 Owen · old promise | Promise Receipts, owning the miss, one-click approval by Lena, one-tap refund |

## How it is built

```
js/data.js       loads the data pack, resolves city › property › building › unit, builds a stay context
                 + a small truth layer (unit data beats stale knowledge, conflicts are flagged, never guessed)
js/brain.js      answers anything typed outside the script straight from the data (wifi, check-out, equipment
                 status, pets, parking, trash, luggage, Sunday shops, airport, emergencies, "talk to a person")
js/engine.js     replay engine: steps on the clock, waits for the guest / the world / a choice, typing delays,
                 the tool-call log and metrics
js/scenarios.js  the six scenarios. Steps name real records (rsv-…, unt-…, kne-…), so every claim can be checked
js/stay.js       renders the guest page from the engine state (never decides anything itself)
js/stage.js      the director panel
css/ark.css      Arbio's styles and fonts, extracted unchanged from the mock
css/frontdesk.css  new components, all prefixed fd-, on top of Arbio's tokens (light and dark)

js/bus.js        BroadcastChannel between the visitor demo and Sous
js/link.js       Layer 1 → Layer 2 bridge inside stay.html (snapshots out, approvals and replies in)
js/sous-cases.js the cases on Lena's board: briefs, plans, drafts, checks (stand-ins for the model's
                 structured output), each fact naming its record; threads are read from the data pack
js/sous.js       the Sous app: board, conversation, Sous panel, live call, handover, teach-back, live lane
css/sous.css     Sous on Ark tokens (monochrome ink, lime for selection and AI), light and dark
```

**Real vs. simulated.** These parts are real and come from the data pack:
- the page itself: listing, dates, personal codes and when they become valid, check-in steps, wifi, live equipment status, house rules, payment state;
- the answers to free questions;
- the guardrails, for example no wifi or codes outside the stay window, and safety words that put emergency numbers first.

These parts are simulated:
- world events (they come from `SITUATIONS.md`);
- the agent's replies inside scenarios (scripted);
- approvals, payments and bookings (log entries only);
- the voice, which is browser text-to-speech.

## Design rule: one card, one header, one order

Every problem uses the same screen. Only the words, times and the one button change.
- **One card layout**: everything at the top is `card()` in `js/stay.js`, always in this order:
  - topic and status;
  - title;
  - one big value, if any;
  - steps with times;
  - a note;
  - the next step and when;
  - at most one button.

  Cases, arrival, readiness, check-out, heads-ups, refunds and the Lifeline reminder all go through it. The chat shows the same card, compact.
- **One header and one section order** (`ORDER` in `js/stay.js`). Nothing below the cards moves.
- **Two full-screen exceptions**: Lifeline and the phone call.

When you add a new kind of situation, write an adapter that returns a `card({...})` spec. Don't write new card markup.

## Rules the prototype enforces

- **One stay window for the page and the chat** (`FDData.stayWindow`). Codes and wifi only appear between check-in and the *effective* check-out. An approved late check-out (`state.checkoutTime`) moves the end, and `state.earlyAccess` opens access when the flat is ready early. Past and future guests get neither.
- **The guest's words are never rewritten.** Typed text only advances a scripted step when it matches that step (`guest.match`). Anything else gets its own answer from the brain, or a clarifying question.
- **Photos are never swapped.** A photo only advances a photo step when it is the photo that step needs. A different photo is shown as sent, and the agent asks again.
- **Nothing leaks between scenarios.** Every timer belongs to one scenario load. Switching or restarting cancels all of them.
- **Backup codes only for a locked-out guest.** The code is released only after lock events prove the guest is at the door. Lifeline can be reopened until the guest says they're in.

When you add a scenario, give every typed guest step a `match` pattern and every photo step a `photoLabel`. Put branch-specific later steps behind `when: (flags, state) => state.choices[...]`.

## Plugging into Layers 2 and 3

- **Cases.** `state.cases[]` follows the *guest-safe case view* from the spec (§9): title, severity, status, steps (`done` / `now` / `next` / `bad`), `hold` (plan B), `nextUpdate`. If Layer 3 sends this shape, the Fix Tracker renders it unchanged.
- **Tool calls.** Each one the log shows (`create_task`, `request_approval`, `hold_option`, `extend_access_code`, …) is a write that Layer 2 or 3 should own. Today they are log lines.
- **Approvals.** `request_approval` is where Layer 2's one-click yes plugs in. The guest sees "confirming, answer by HH:MM" until the yes arrives. Wired to Sous for the steps tagged `l2` (see "Two demos, connected").

## Next steps

1. Swap the scripted agent for Claude with tool use. `FDBrain.answer(text, ctx, state)` and the scenario `agent` steps have the same output shape (`{ text, nx, calls }`), so the live model can replace them one at a time.
2. Read the cases and promises from Layer 3 instead of from the scenario.
3. Add the Berger family (S06, early check-in with a dog) and Laura (S14, Italian) as scenarios.
