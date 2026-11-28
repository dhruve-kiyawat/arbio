# BIG BERLIN HACK — Arbio Track Index

Project workspace for the **Arbio · From Guest Problem to Fixed** track (28–29 November 2026).

## Root Files

- [`index.md`](index.md) — Directory index and workspace overview.
- [`.gitignore`](.gitignore) — Git ignore rules ignoring the sub-cloned data pack (`arbio-bbh-2026/`), local IDE settings, Python caches, and OS artifacts.
- [`bugs-codex.md`](bugs-codex.md) — Targeted QA report of 15 confirmed findings (7 P1, 7 P2, 1 P3) in the Front Desk prototype, covering script advancement on unrecognized text, photo substitution, cross-scenario state leaks, stay-window access guardrails, late checkout extension, and Lifeline dismissal.
- [`bugs-gemini.md`](bugs-gemini.md) — Comprehensive QA bug report and browser audit of the Front Desk prototype (22 issues categorized by Critical/High, Medium, and Low/Polish covering access guardrails, state leaks, layout, and theme desync).

## Folders

### [`arbio-bbh-2026/`](arbio-bbh-2026/)
Official hackathon data pack, operational documentation, and reference mockups.
- [`.gitignore`](arbio-bbh-2026/.gitignore) — Git ignore configuration for the data pack repository.
- [`data/`](arbio-bbh-2026/data/) — Synthetic JSON snapshot (Sat 28 Nov 2026, 10:00 Berlin) containing apartments (`units.json`), hierarchy (`properties.json`), bookings (`reservations.json`), guest chats (`conversations.json`), team knowledge base (`knowledge.json`), staff/vendors (`people.json`), schedules (`cleaning_and_repairs.json`), lock devices & access codes (`smart_locks.json`), shared ops inbox (`emails.json`), scenarios (`situations.json`), and snapshot metadata (`_meta.json`).
- [`README.md`](arbio-bbh-2026/README.md) — Data pack overview, schema links, entity ID prefixes, and team roles.
- [`HOW_WE_WORK.md`](arbio-bbh-2026/HOW_WE_WORK.md) — Current Arbio operational playbooks and rules of thumb for handling common guest cases.
- [`SITUATIONS.md`](arbio-bbh-2026/SITUATIONS.md) — Readable guide to the 14 example scenarios and their post-10:00 event timelines.
- [`guest-reservation-page-mock.html`](arbio-bbh-2026/guest-reservation-page-mock.html) — Self-contained mock of Arbio's existing guest reservation details page.

### [`Brainstorming/`](Brainstorming/)
Problem analysis, data modeling, product specifications, and interactive HTML concept prototypes.
- [`arbio.txt`](Brainstorming/arbio.txt) — Original challenge prompt, 3-layer track goals, and judging criteria.
- [`arbio-analysis-and-proposal.md`](Brainstorming/arbio-analysis-and-proposal.md) — Deep dive into all 14 situations, 10 recurring operational failure patterns, hidden dataset issues, and the shared Case Graph / 3-layer architecture proposal.
- [`arbio-er-model.md`](Brainstorming/arbio-er-model.md) — Mermaid entity-relationship diagram and schema documentation of the Arbio data pack.
- [`layer1-guest-front-desk-spec.md`](Brainstorming/layer1-guest-front-desk-spec.md) — Product spec for Layer 1 (*Arbio Front Desk*: guest-facing chat, live Stay page, voice, Fix Tracker, and unified "one card, one header, one order" design architecture).
- [`layer2-copilot-spec.md`](Brainstorming/layer2-copilot-spec.md) — Product spec for Layer 2 (*Sous*: Guest Communication copilot with Shift Board, Case Briefs, Promise ledger, and Teach-back).
- [`side-challenges.txt`](Brainstorming/side-challenges.txt) — Partner side challenges overview (Vonage 2FA, Gradium voice, Tavily, Aikido, ClickHouse, Google DeepMind Gemini).
- [`front-desk-vision.html`](Brainstorming/front-desk-vision.html) — Interactive editorial HTML showcase for the Layer 1 *Arbio Front Desk* vision, demonstrating the "one card on top for the guest's moment, everything else stays put" design architecture with interactive moment switching.
- [`sous-concept.html`](Brainstorming/sous-concept.html) — Interactive HTML UI prototype for the Layer 2 *Sous* ops copilot.

### [`prototype/`](prototype/)
Interactive **Arbio Front Desk** guest stay prototype driven by the hackathon data pack with Layer 2 (*Sous*) demo sync.
- [`README.md`](prototype/README.md) — Architecture guide, runner instructions, scenario breakdown (S01 Anna, S02 Daniel, S06 Hoffmann, S09 Henrik, S05 Carlos, S12 Owen), real vs. simulated boundary, enforced guardrails, "one card, one header, one order" design rules, and integration contracts for Layers 2 & 3.
- [`index.html`](prototype/index.html) — Demo stage & director panel wrapping the guest phone viewport with scenario selection, world clock controls, auto-play/voice toggles, "Behind the screen" tool call log, live operational metrics, and demo navigation (visitor demo, technician demo, side-by-side).
- [`stay.html`](prototype/stay.html) — Live guest reservation & Stay page with unified "now" card layout, stable section order, EN/DE language toggle, light/dark themes, Fix Tracker, Front Desk chat, Lifeline, simulated voice call UI, and Layer 2 demo bus link.
- [`sous.html`](prototype/sous.html) — Dedicated Layer 2 (*Sous* ops copilot) technician demo featuring Lena's Shift Board, conversation pane, Case Briefs, action moves ("The Move"), pre-send policy checks, promise ledger, and live FDBus sync.
- [`live.html`](prototype/live.html) — Side-by-side synchronized demo displaying both Layer 1 (guest phone) and Layer 2 (*Sous* technician copilot) side-by-side driven by a shared world clock, timeline scrubber, and director bar.
- [`serve.py`](prototype/serve.py) — Local no-cache HTTP server (`127.0.0.1:8770`) serving the project root so the prototype can fetch `../arbio-bbh-2026/data/`.
- [`js/`](prototype/js/) — Front Desk and Sous runtime scripts:
  - [`brain.js`](prototype/js/brain.js) — Client-side heuristic AI brain answering free off-script inquiries directly from data pack facts and truth layer (wifi, check-out, equipment status, pets, parking, trash, luggage, Sunday shops, airport, emergency/fire triage, human handover) with strict stay-window guardrails.
  - [`bus.js`](prototype/js/bus.js) — BroadcastChannel & localStorage demo event bus (`FDBus`) synchronizing Layer 1 (guest stay) and Layer 2 (*Sous* ops copilot) across tabs and windows (`fd.hello`, `fd.state`, `sous.hello`, `sous.approve`, `sous.reply`, `sous.load`).
  - [`data.js`](prototype/js/data.js) — Data layer fetching, indexing, and validating the synthetic JSON dataset, resolving city/property/unit inheritance, and building per-reservation stay contexts with truth-layer conflict detection.
  - [`engine.js`](prototype/js/engine.js) — Event replay engine and simulated back end managing timeline clocks, step progression (guest/world/choice pauses, free-text matching, photo validation), scoped timer lifecycles, tool action logging, and Layer 2 link endpoints (`current()`, `say()`).
  - [`link.js`](prototype/js/link.js) — Layer 1 → Layer 2 runtime bridge running in `stay.html` that publishes live guest state snapshots to *Sous* and handles incoming ops actions (one-click approvals, human chat replies).
  - [`scenarios.js`](prototype/js/scenarios.js) — Six playable guest scenarios adapted from `SITUATIONS.md` (S01 Anna, S02 Daniel, S06 Hoffmann, S09 Henrik, S05 Carlos, S12 Owen) with interactive decision branches, verifiable data pack tool calls, and Layer 2 approval metadata (`l2`).
  - [`sous-cases.js`](prototype/js/sous-cases.js) — Layer 2 (*Sous* ops copilot) case definitions and shift board data (Saturday 10:00), mapping data pack threads, structured case briefs, action moves, grounded draft replies, policy checks, timeline events, vendor phone scripts, and visitor demo links.
  - [`sous.js`](prototype/js/sous.js) — Layer 2 (*Sous* ops copilot) technician demo runtime controller managing Lena's Saturday 10:00 shift board sorted by consequence, case briefs, action moves ("The Move"), draft replies with pre-send policy checks, promise ledger, live call triage, 15:00 handover/teach-back, and FDBus synchronization with Front Desk visitor demos.
  - [`stage.js`](prototype/js/stage.js) — Demo stage director controller for scenario switching, clock advancement, keyboard shortcuts, inspector streaming, waiting state hints (including Sous approval wait hints), and remote scenario loading via the demo bus (`sous.load`).
  - [`stay.js`](prototype/js/stay.js) — Stay page UI renderer (implementing unified "now" card architecture, stable Arbio section order, and unified card patterns), chat drawer with inline status cards, and simulated voice call handler.
- [`css/`](prototype/css/) — Ark design system styles and component stylesheets:
  - [`ark.css`](prototype/css/ark.css) — Ark base design system tokens, typography, surfaces, and theme variables.
  - [`frontdesk.css`](prototype/css/frontdesk.css) — Front Desk component styling (unified "now" card, stable section layout, inline chat status cards, drawer, and modal sheets).
  - [`sous.css`](prototype/css/sous.css) — Layer 2 (*Sous*) ops copilot stylesheet (Shift Board, conversation thread, Sous copilot panel, promise ledger, call mode, Ark design tokens, responsive phone stack, light/dark mode).
- [`assets/`](prototype/assets/) — SVG vector assets including Arbio brandmark and stay/amenity icons (arrival, lock, wifi, departure, etc.).

### [`.claude/`](.claude/)
Workspace development and preview configuration.
- [`launch.json`](.claude/launch.json) — Local preview server configs for project root (`8765`), no-cache `prototype/serve.py` (`8770`), dedicated Sous server (`8771`), and design system preview (`8766`).
