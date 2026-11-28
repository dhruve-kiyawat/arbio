# Sous · the Layer 2 copilot for Guest Communication

> **Every case arrives prepped.**
> "Sous" is a working name, like a sous-chef who has everything prepared before the chef starts cooking. Rename it freely.

Product spec for Layer 2 of the Arbio track (BIG BERLIN HACK, 28 to 29 Nov 2026).
**Clickable concept:** [sous-concept.html](sous-concept.html), also published at https://claude.ai/artifact/4UNciQkV3FfRJhZ95uV8Te (private until shared). Press **Tour** for the 3-minute walkthrough.
**Built and connected to Layer 1:** [prototype/sous.html](../prototype/sous.html) (technician demo), [prototype/index.html](../prototype/index.html) (visitor demo), [prototype/live.html](../prototype/live.html) (side by side). How they connect: [prototype/README.md](../prototype/README.md#two-demos-connected).
It builds on [arbio-analysis-and-proposal.md](arbio-analysis-and-proposal.md), which covers all three layers and the failure patterns P1 to P10. This document goes deep on one layer: **the person who takes over**.
Record IDs (`rsv-…`, `unt-…`, job numbers) point to the data pack, so every claim can be checked.

---

## 0. TL;DR

1. **The moment we design for:** Saturday 10:00. Lena is the only Guest Communication agent on shift. **11 guests are waiting** in German, English, French and Italian. **3 more were told something wrong by the auto-reply** and nobody knows yet. **One promise is 9 days overdue.** Her tools: an inbox and six other systems.
2. **What breaks today is not the writing. It is everything around it.** Look at the human replies in `conversations.json`:
   - Vague replies with no time ("We are checking what is going on and will come back to you").
   - Promises nobody tracks (Owen, S12).
   - A "yes" that breaks something elsewhere (Tobias's 12:30 check-out, but the cleaning stayed at 11:30, S05).
   - Missed history ("different detergent" to the first bed bug report, S11).
   - Compensation with no basis (15 %, 20 EUR, one night).
3. **Sous turns the reply box around: plan first, words second.** The agent picks the plan. The message is generated from the plan, in the guest's language. Every sentence carries its **source**, and every promise carries an **owner and a due time**. Change the plan, and the message rewrites itself.
4. **Seven signature features:**
   - **Shift Board:** the queue sorted by consequence, not by arrival time. It includes the cases the bot thinks it closed.
   - **Brief:** the case in 3 lines, with sources and conflicts.
   - **The Move:** the recommended plan, with one-click actions.
   - **Pre-send check:** catches unconfirmed promises and the side effects of a "yes" before the message goes out.
   - **Promise ledger:** nothing we say is forgotten.
   - **Live call mode:** a transcript, prompts while you talk, and offers pulled out of the call.
   - **Teach-back:** every time an agent overrides Sous, one tap records why, and that becomes a playbook rule. **This is our answer to "the knowledge lives in people's heads".**
5. **North-star metric: chase-free cases.** That is the share of cases where the guest never has to ask "any news?". In the scripted Saturday, **10 of the 42 guest messages after 10:00 are guests chasing us**.

---

## 1. The moment we design for

**Saturday 28 Nov, 10:00, Berlin.** Lena Hartmann (de, en) works the early shift alone, 07:00 to 15:00. Tomás takes over at 15:00 and Marek has the night phone from 23:00. Guest Experience and FinOps are off until Monday. Property Management has one person on call per city: Sophie (Berlin, has a car) and Katharina (Vienna).

Here is what Lena sees today: a list of conversations, oldest first.

| Waiting since | Guest | Flat | What they said last |
|---|---|---|---|
| 03:12 | Markus Hoffmann (de) | Hofgarten Top 7 | Smoke detector beeping, kids can't sleep. 08:40: can we stay until 13:00? |
| 07:55 | Emma Berger (de) | Hofgarten Top 7 | Can we come in at 09:00? 09:30: "we are sitting in a café" with a 4-year-old and a dog |
| 08:05 | Arjun Mehta (en) | Hofgarten Top 3 | Can I stay one more week? |
| 08:12 | Owen Garrity (en) | (checked out) | "Two weeks ago you told me someone would contact me…" |
| 08:52 | Henrik Lund (en) | Kanalblick 1.2 | Internet down, client call at 11:00 |
| 09:05 | Laura Bianchi (it) | Hofgarten Top 3 | Travel cot? Parking? |
| 09:11 | Anna Zielińska (en) | Lindenhof Loft 31 | "One heater for the whole apartment?" |
| 09:14 | Sarah Whitfield (en) | Lindenhof Balcony 21 | (Lena: "we are checking") |
| 09:15 | Chloé Laurent (en) | Stadtbahn Studio | Bed bugs |
| 09:21 | Julia Brenner (de) | Lindenhof Balcony 21 | Can I bring my dog? |
| 09:52 | Camille Moreau (en, fr) | Lindenhof Garden Flat 02 | Mould, daughter with asthma: "This is not from us" |

**What is not on that list, and matters more:**
- **Carlos Medina** arrives at 15:00 with 5 people. The bot told him the washing machine works. It has been `out_of_order` since 20 Nov. His cleaning starts at 11:30, while the previous guest stays until 12:30.
- **Daniel Okafor** arrives around 23:30, after the shift ends. The bot said "arrive any time". His lock battery is at **9 %**, two different backup codes are on file, and his building has no heating today.
- **Rhys Pendlebury** asked if friends could come over. The bot said "Of course!". The police came at 01:50, and the building management emailed at 09:41 (unread).
- **Owen's promise:** Tomás wrote on 12 Nov that Guest Experience would be in touch. No task was ever created.

To answer **one** of these guests well, Lena needs the conversation and the reservation. She also needs the unit with its inherited building and property fields, equipment status, knowledge entries (some stale), the cleaning plan, the lock system, the ops mailbox and the people list. That is seven places, eleven times over, in four languages, on a weekend.

---

## 2. Problem: what goes wrong at the handover

Evidence from the human replies in `conversations.json` and the situations:

| # | Failure at the handover | Evidence | Consequence |
|---|---|---|---|
| F1 | **Vague replies with no time** | Lena to Sarah, 09:14: *"We are checking what is going on and will come back to you."* Lena to Anna, 09:04: *"will update you as soon as we know"* | Chases at 10:20 and 10:40. The guest learns the truth from a notice in the staircase (S04, 16:10) |
| F2 | **Promises nobody tracks** | Tomás to Owen, 12 Nov: *"Guest Experience will get in touch about a gesture"* | 14 days of silence, a demand for 40 % and a review threat on the last day (S12) |
| F3 | **A "yes" that breaks something elsewhere** | Tomás to Tobias, 27 Nov: *"12:30 ist in Ordnung"*. Cleaning job 31295767 stays at 11:30 | Cleaner arrives while the guests are inside, then cleans the loft in 50 min instead of 2.5 to 4.5 h. Carlos's group finds a dirty flat (S05) |
| F4 | **History and weak signals missed** | Lena to Felipe, 19 Nov: *"different detergent"* (itchy red spots). Aylin to Lisa, Oct: cleaner plus 15 % (mould, 3rd complaint) | Bed bugs found 9 days later (S11). 4th mould complaint with an asthmatic child (S03) |
| F5 | **Compensation with no basis** | 15 % (Lisa), 20 EUR (Lucas), 1 night (Nina) | Can't be defended when Owen asks for 40 % |
| F6 | **Queue sorted by arrival, not by consequence** | The Hoffmann family waited 03:12 → 10:00+. Their access code expires at 10:00. Owen's review window closes today | The most urgent cases are not at the top |
| F7 | **The bot's mistakes are invisible** | Carlos (washing machine), Daniel ("any time"), Rhys ("Of course!"), Henrik (Vodafone Station) | Not in anyone's queue until the guest is angry |
| F8 | **Several conversations about one flat are handled separately** | Hoffmann (stay longer) and Berger (come earlier) want Top 7 on the same day | Two separate answers that contradict each other |
| F9 | **Not clear who can act now** | Weekend: owner unreachable, Guest Experience off, Stefan off, kiosk closed on Sunday | Agents promise things nobody can deliver |
| F10 | **Languages without a speaker** | Laura writes in Italian. Only Nadia (FinOps, weekdays) speaks it | The reply is delayed or clumsy |

**The cost of doing nothing:**
- Guests spend their stay chasing us: 10 of the 42 scripted guest messages after 10:00 are chases.
- Reviews and platform cases (Owen).
- Refunds that a good reply on time would have avoided.
- Burned-out weekend agents.

**The structural cause:** the agent has four jobs, and today's tools support only one of them.
1. **Understand.** What is going on, what has happened before, which facts are true.
2. **Decide.** What to do, who can do it now, within which limits.
3. **Say it.** In the guest's language, honestly, without promising too much.
4. **Remember.** What we promised, to whom, by when.

Today the agent gets a text box, which covers only the third.

---

## 3. Users and jobs to be done

| Persona | Context | Main job | Emotional job |
|---|---|---|---|
| **Lena, day agent** (primary) | Alone on the weekend shift, 10+ cases at once, de/en | *When a case lands on me, I want to understand it and act in under a minute, so that no guest waits without a plan.* | Feel in control, not be the one who caused the bad review |
| **Tomás, late-shift agent** | Takes over at 15:00 with no context | *When my shift starts, I want to know what's open, what's promised and what will happen, so I don't drop anything.* | Look competent in front of guests whose history he doesn't know |
| **Marek, night phone** | Remote, phone only, 23:00 to 07:00 | *When a guest calls at midnight, I want the case on screen before I say hello, so I can solve it on the call.* | Not feel alone at night |
| **Sophie / Katharina, on-call PM** (secondary) | On the road, phone | *When Guest Communication needs me, I want one clear request with everything in it, so I can say yes or no in one tap.* | Not be woken up for things that could wait |
| **Team lead / Arbio ops** (secondary) | Owns the playbook | *I want our best people's judgment to become the standard, so new agents and the bot act like them.* | Trust the system |

**What they "fire" when they hire Sous:** reading in 7 tabs, sticky notes of promises, asking in Slack "who is on call?", remembering the history from memory, and translation websites.

---

## 4. How we got here (brainstorm summary)

### 4.1 How might we…
- …give every handed-over guest a concrete plan and a time for the next update within 10 minutes, even on a weekend with one agent?
- …make sure nothing we say becomes a forgotten promise?
- …make the side effects of a "yes" visible *before* we send it?
- …show the agent the one case that will hurt most if it waits, rather than the oldest one?
- …turn the decisions experienced agents make every day into a playbook, without asking anyone to write documentation?
- …let one decision update every guest it affects?

### 4.2 Options we considered (divergent)

| # | Idea | Kept? |
|---|---|---|
| 1 | Case brief: a 3-line summary with sources | ✅ core |
| 2 | Next-best-action cards that run in one click | ✅ core, as "The Move" |
| 3 | Draft composer in the guest's language | ✅ core, but turned around: **the plan produces the words** |
| 4 | Promise ledger | ✅ core |
| 5 | Queue sorted by consequence | ✅ core, as the "Shift Board" |
| 6 | Live call assist (transcript, prompts, extraction) | ✅ P1, demo highlight |
| 7 | Pre-send check: claims, promises, side effects | ✅ core. **Prevents S05 and S12 on its own** |
| 8 | Bot audit: re-check what the auto-reply told guests | ✅ P1. Finds Carlos, Daniel and Rhys |
| 9 | Linked cases: one decision informs several guests | ✅ P1 |
| 10 | Compensation helper with precedents | ✅ P1 |
| 11 | Automatic shift handover | ✅ P1 |
| 12 | Teach-back: capture why an agent overrides Sous | ✅ **our creative bet** |
| 13 | Prediction: what the guest will probably write next | ➖ folded into The Move ("if no fix by 17:00, Anna will ask for a hotel, so hold one now") |
| 14 | Guest mood meter | ❌ cut. A gimmick: what matters is the time since the last concrete answer, which we show instead |
| 15 | Auto-send for "easy" cases | ❌ cut. That is Layer 1's job. Layer 2 keeps a human on every send, except an explicit hand-back |
| 16 | A full new inbox | ❌ cut for Monday. Sous must **attach** to the existing inbox as a side panel. For the demo we build a thin inbox shell around it |

### 4.3 Provocations we took seriously
- **"Another panel with 8 widgets is more to read, not less."** So the default view shows **one recommendation per case** ("The Move"). Evidence is one click away, not on the screen.
- **"One wrong fact in a draft and agents stop trusting it."** So no sentence goes out without a source or an owner. Conflicting facts, like backup code 2580 vs 1937, are **blocked** from drafts until someone verifies them.
- **"Experienced agents will find it slow."** So it is keyboard-first (J/K to move, A to apply the plan, ⌘↵ to send), and every suggestion can be overridden in one keystroke.
- **"Inversion: how would we make the handover worse?"** Hide the history, answer the oldest first, let promises live in free text, let the bot's mistakes stay invisible, make the agent look up who is on call. That is today. Sous reverses each of these.

### 4.4 Riskiest assumptions and the cheapest test

| Assumption | Risk if wrong | Cheapest test (tonight, with mentors) |
|---|---|---|
| Agents will send drafts with small edits | Sous becomes a reading aid, and the time saved disappears | Show mentors drafts for S01, S06 and S12. Measure the edits and ask "would you send this?" |
| Our playbook "Move" matches what the mentors would do | Wrong suggestions destroy trust | Have mentors rate The Move for 5 situations, 15 min |
| A consequence-sorted queue beats arrival order | Agents feel the order is random | Show the 10:00 board and ask: "which one would you take first, and why?" |
| Override reasons are worth capturing | Teach-back produces noise | Ask mentors for 5 real cases where they deviated from the written process |
| Sous can attach to the tool they already use | It isn't usable on Monday | Ask which inbox they use and whether a browser side panel is allowed |

---

## 5. Product principles

1. **Plan first, words second.** The agent decides; Sous writes. Change the plan and the message changes.
2. **Every sentence has a source or an owner.** Facts link to the record they come from. Promises link to who will do it and by when.
3. **Sorted by consequence, not by arrival.** Severity × deadline × time without a concrete answer, including cases the bot thinks it closed.
4. **Show the move, hide the homework.** One recommendation up front, evidence when you ask for it.
5. **Nothing we say is forgotten.** Every "we will…" becomes a tracked commitment.
6. **Know who is awake.** Every action is routed to someone who is actually available now, with a fallback.
7. **Every override teaches.** When a person deviates, Sous asks why, and the playbook grows.
8. **The human sends.** Sous never writes to a guest by itself. Handing a case back to the bot is an explicit, bounded instruction.

---

## 6. The product

### 6.1 Layout (desktop, side panel next to the conversation)

```
┌─ SHIFT BOARD ──────────────┐┌─ CONVERSATION ───────────────────────┐┌─ SOUS ─────────────────────────────────────┐
│ Sat 28 Nov 10:00 · Lena    ││ Anna Zielińska · Loft 31 · Booking   ││ BRIEF                         URGENT ●     │
│ 11 waiting · 3 hidden · 1 ⏰││ EN · 2 adults + son (2) · until 1 Dec││ No heating or hot water since the night.   │
│                            ││                                      ││ F.28, reset failed 08:31. 15 °C, toddler.  │
│ NOW                        ││ 07:48 Guest: no heating, F.28 …      ││ ⚠ 2nd failure in 17 days (Owen, 11 Nov).   │
│ ▸ Top 7 · 2 guests  ⏱ now  ││ 07:49 Bot: reset button …            ││   Technician advised replacing (job        │
│ ▸ Anna · Loft 31   URGENT  ││ 08:31 Guest: F.28 again              ││   31360996). Offer 4,380 € unanswered.     │
│ ▸ Henrik · 1.2  ⏱ 11:00    ││ 09:04 Lena: organising a technician  ││ Next guest: Hannah, Tue 15:00              │
│ ▸ Sarah · 21   cause known ││   ⚑ promise without a time           ││────────────────────────────────────────────│
│ ▸ Chloé · Stadtbahn  HIGH  ││ 09:11 Guest: one heater for the whole││ THE MOVE                     [A] apply     │
│ ▸ Moreau · 02  child·health││   apartment? bedroom under the roof  ││ ☑ Call Kowalczyk, weekend service  Lena    │
│ ▸ Owen  ⏰ review closes 23:59││                                      ││ ☑ 2 more heaters by 13:00     Sophie ●     │
│ ▸ Arjun · extension        ││                                      ││ ☑ Approval > 300 € → owner; fallback      │
│ ▸ Julia · dog              ││                                      ││   Sophie (on call)                         │
│ ▸ Laura · IT · cot         ││                                      ││ ☐ Hold hotel for tonight (if no fix 17:00) │
│ HIDDEN RISKS (bot said…)   ││                                      ││────────────────────────────────────────────│
│ ▸ Carlos · washing machine ││                                      ││ DRAFT · EN               ⟳ from plan       │
│ ▸ Daniel · lock 9 %        ││                                      ││ Hi Anna, I'm sorry, a cold flat with a     │
│ ▸ Rhys · police last night ││                                      ││ two-year-old is not OK…  [src][src]        │
│ PROMISES                   ││                                      ││ Sophie brings two more heaters [👤Sophie   │
│ ⏰ Owen · overdue 9 days   ││                                      ││  13:00 · not confirmed ⚠]                  │
│ ⚑ Sarah, Anna · no time    ││                                      ││ I'll update you by 12:00. [👤Lena 12:00]   │
└────────────────────────────┘└──────────────────────────────────────┘│ PRE-SEND ✓ no tech time ✓ next update      │
                                                                      │   ⚠ 1 unconfirmed promise   [⌘↵ send]      │
                                                                      └────────────────────────────────────────────┘
```

### 6.2 Shift Board: the queue, sorted by consequence

- **Score = severity × vulnerability × deadline × time without a concrete answer**, plus a boost for hidden risks. It is computed by rules in code, not by the LLM, so it can be explained. Hover a row to see why it sits where it does: *"Hard deadline: access code ends 10:00 · children · waited 6 h 48 min · 2-min decision"*.
- **Each row shows:** guest, flat, language, severity, **the next deadline** ("call 11:00", "review closes 23:59", "wants answer before 18:00"), **whose move it is** (us, guest, technician, owner) and an **effort estimate** ("≈2 min"). Quick cases with a hard deadline go first.
- **Grouped by flat and incident.** Hoffmann and Berger are one Top 7 row. Sarah and Daniel share the front-building heating outage.
- **Three extra sections:**
  - **Hidden risks:** bot answers that contradict live data, or upcoming arrivals at risk.
  - **Promises:** overdue, or with no time attached.
  - **Coming up:** arrivals and events in the next 12 h.

**The 10:00 board, as Sous would sort it:**

| # | Case | Why here | Effort |
|---|---|---|---|
| 1 | **Top 7: Hoffmann + Berger** | Check-out and access code end **now**. Children on both sides. Detector beeping since 03:12. One decision answers both: the cleaner can't start before 12:00 anyway | 2 min |
| 2 | **Anna, Loft 31** | Habitability × toddler × 15 °C × weekend. The 09:04 reply had no time. Technicians need to be booked early | 6 min |
| 3 | **Henrik, 1.2** | Work-critical, client call at **11:00**. Fix: FRITZ!Box internet light off means the line is down, so use the phone hotspot | 3 min |
| 4 | **Sarah, Balcony 21** | Cause known: unread email, building work until about 16:00. One honest message solves it | 2 min |
| 5 | **Chloé, Stadtbahn** | Health and hygiene. Owner must be called before anyone enters. **Mateusz arrives Sunday 11:00, and the kiosk is closed on Sundays** | 10 min |
| 6 | **Moreau, Garden Flat 02** | Child with asthma, 4th mould complaint. No blame. No free 4-person flat in Berlin, so offer a hotel or free cancellation | 8 min |
| 7 | **Owen** | Promise overdue 9 days. Review window closes today | 5 min |
| 8 | **Arjun + Laura, Top 3 / Family 7** | Linked: Arjun can stay in Top 3 if Laura upgrades to Family 7 (it has a cot). Options change during the day | 10 min |
| 9 | **Julia** | No dogs in Lindenhof (owner's lease), but Booking.com says "pets on request". Free cancellation ended 26 Nov, so waive the fee because our listing was wrong | 3 min |
| H1 | **Carlos** (hidden) | Bot said the washing machine works (`out_of_order`). Cleaning at 11:30 vs check-out at 12:30. 5 guests vs 4 | 5 min |
| H2 | **Daniel** (hidden) | Arrives after the shift. Lock battery at 9 %. Backup codes 2580 vs 1937. Heating off | 4 min, plus a task for Sophie |
| H3 | **Rhys** (hidden) | Bot said "Of course!". Police came at 01:50. Last night is tonight. Owner hears about it at 13:00 | 5 min |

The sum is about 70 min of focused work for everything, with no tab-switching. This is a hypothesis to measure, not a promise.

### 6.3 Brief: the case in three lines

- **What is going on** (1 line), **what has been tried** (1 line), **what is different about this case** (1 line). For Anna: *"2nd failure in 17 days, the same boiler from 2009, replacement recommended on 12 Nov."*
- **Facts with sources:** every fact is a chip that opens its record (unit note, knowledge entry, job, email, lock).
- **Conflicts in red:** *"Backup code: 2580 (unit note) vs 1937 (knowledge entry, 2 Oct). Not verified. Blocked from drafts."*
- **History:** earlier cases on the same flat in the last 90 days (Owen's F.28; Lisa's mould; Felipe's "itchy spots").
- **Who can act now:** built from `people.json` availability. *"Sophie (PM Berlin, on call, car) ✔ · Kowalczyk: weekend emergency, 180 € call-out ✔ · Owner: unknown until contacted · Guest Experience: Monday ✖"*.

### 6.4 The Move: the plan, runnable in one click

- A short checklist of actions from the playbook's **action catalog**: book technician, ask on-call PM, extend access code, move cleaning, hold unit, send payment link, request approval, create repair job, and so on. Each action has an **owner** (checked against availability), a **due time** and a **way to verify** it.
- **Options that can't work are shown greyed out with the reason,** so the agent doesn't waste a call. *"Move to another flat: no free family flat with working heating in Berlin tonight (Balcony 21 is in the front building, where the heating is off)."*
- **Decision gates come built in.** *"Over 300 €: owner first (Lindenhof rule). If the owner can't be reached and the case is urgent → Sophie, PM on call (rule to confirm with mentors)."*
- **Apply** sends the actions to Layer 3 as tasks, commitments and approvals. Sous shows their live status inside the case.

### 6.5 Draft: the words come from the plan

- The draft is **rendered from the selected plan,** in the guest's language, with an English line under each sentence for the agent.
- **Each sentence carries chips:** 📎 source (fact) or 👤 owner + due (promise). Untick "hold hotel" and that sentence disappears. Switch the guest's language and the whole draft is re-rendered.
- **Voice rules for Arbio:**
  - One apology, not three.
  - Say what happens next and **when we update next**.
  - Never blame the guest.
  - Never promise a technician time that isn't confirmed.
  - Never mention other guests.
  - Short.
- The agent can always type freely. Sous then checks the typed text exactly like a draft (6.6).

### 6.6 Pre-send check: catching problems before they reach the guest

Before ⌘↵ sends, Sous checks the outgoing text, whether Sous drafted it or the agent typed it:

| Check | Example | Action offered |
|---|---|---|
| **Claims vs facts** | "the washing machine works": equipment status is `out_of_order` | Correct the sentence |
| **Promises** | "Sophie brings heaters by 13:00": Sophie hasn't confirmed | Send after she confirms, or soften the time |
| **Next update time** | No time in the message | Add "I'll update you by 12:00" (creates a commitment) |
| **Side effects of a "yes"** | **"12:30 ist in Ordnung" (Tobias)** → cleaning job 31295767 is at 11:30, the next arrival is 5 guests at 15:00 (5 towel sets, sofa bed), and cleaning this loft takes 2.5 to 4.5 h | **[Move cleaning to 12:30] [Ask CleanCrew for a 2nd cleaner] [Tell the cleaner: 5 guests next]**: apply all and send. Where a flat has personal codes (Top 7), Sous also offers **[Extend code]** |
| **Policy** | Compensation above the agent's limit | Route for approval, then send the "I've asked my colleague" version |
| **Tone** | "please ventilate" to a family with a 4th mould complaint | Remove the blame |
| **Unverified facts** | A backup code with two values on file | Blocked until verified |

**This one feature would have prevented S05 (the cleaning clash) and S12 (Owen's lost promise).**

### 6.7 Promise ledger

- Every outgoing message, from Sous, the agent or a colleague, is scanned for commitments: *"we will…"*, *"someone will contact you"*, *"I'll update you by…"*.
- **Each promise gets an owner, a due time and a status.** A promise without a time is flagged ⚑.
- **Reminders fire before a promise is due,** with the update already drafted. A promise that will fall due after the owner's shift moves to the handover.
- **The ledger is visible to Layer 3** (where the promise becomes a commitment ticket) and to the next shift.
- **Owen's case with Sous:** on 12 Nov, the promise "Guest Experience will get in touch" becomes a commitment for Guest Experience, due 19 Nov. On 19 Nov it is overdue and lands on the Shift Board. The 28 Nov message never happens.

### 6.8 Live updates: listening while things happen

Every new signal goes through the same loop: re-sort the board, update the brief, mark the draft as **stale** with a one-line diff, and propose a guest update if a promise or plan changed.

| Event | What Sous does |
|---|---|
| 10:20 Sauber & Co: Dario can start only at 12:00 | The Top 7 timeline is recalculated. The ready time moves. Draft updates for Berger, plus a proposal to ask Mirela as well |
| 10:50 Provider outage in 12047, fix expected 13:00 | Henrik's brief gets the cause and the time. An update is drafted, with an ETA promise for 13:00 |
| 11:40 Kowalczyk: today 16:00 (180 € + hours) or Monday 08:00 | The offer is pulled into the case. The approval gate opens, and a draft is ready once confirmed |
| 16:45 Technician: part arrives Monday, no safe temporary fix | **The plan breaks.** "No fix within 12 h × toddler" gate: hotel or move. **The draft to Anna is ready before she writes at 17:10** |
| 18:30 Studio 11 lock battery critical | Daniel's row jumps up the board (or shows "already done ✓" if Sophie changed the batteries at 11:20) |

### 6.9 Live call mode

When a call starts (Kowalczyk 11:40, Herr Lechner 15:40, Daniel 23:52 to Marek), the panel switches modes:
- **Live transcript,** with speaker labels.
- **Ask next:** questions taken from the playbook and the case. *"Ask: can you bring a spare ignition electrode? (12 Nov: electrode dirty, cleaned.)"*
- **Don't say:** *"Don't commit to the boiler replacement. That is the owner's decision."*
- **Pulled from the call:** offers, times and prices become structured cards. *"Option A: today 16:00 · 180 € call-out + hours · over the 300 € owner threshold."*
- **After the call:** a summary goes into the case log, tasks go to Layer 3, and the guest update is drafted.
- **Night mode (Marek):** the incoming caller is matched to the reservation, and the case opens before he answers. **Presence proof:** *"Gate 23:41 and house door 23:44 opened with Daniel's code. Lock not reachable at 23:46. Backup code verified by Sophie 11:20: 1937."*

### 6.10 Shift handover

At 15:00 and 23:00, Sous writes the handover:
- Open cases, with the next move for each.
- **Promises falling due during the next shift.**
- Expected events. *"Daniel arrives around 23:40 · lock batteries changed ✓ · backup code verified ✓"*.
- Decisions waiting for someone.

The incoming agent reads it in a minute and accepts each item, which makes ownership explicit.

### 6.11 Teach-back: the playbook writes itself

- When the agent **changes** The Move, the compensation amount or a sentence in a meaningful way, Sous asks: **"Why?"** It offers 3 to 4 one-tap reasons plus free text, for example *"We broke a promise to this guest"*, *"Guest is a regular"*, *"Owner prefers X"*, *"Faster in practice"*.
- Reasons are clustered into **rule candidates.** *"When we broke a promise, add a goodwill amount on top of the precedent (seen 4 times, 3 agents)."*
- A team lead approves or rejects them in a **Playbook inbox.** Approved rules flow into the shared playbook, so **Layer 1's bot and Sous both get smarter.**
- **This is our answer to the challenge's "why this is hard":** the knowledge in people's heads gets captured while they work, without anyone writing documentation.

### 6.12 Bot audit and knowledge fixes

- Sous re-checks every auto-reply from the last 72 h against live data. Contradictions show up as **Hidden risks**, each with a correction draft. *"Hola Carlos, a correction: the washing machine is out of order (a part is on order), the dryer works. The laundromat Waschsalon Kanal is 300 m away; we'll cover the cost."*
- When the cause is a stale knowledge entry (Kanalblick 1.2 still says *Vodafone Station*, but the unit data says FRITZ!Box since 15 Nov), Sous suggests a **knowledge fix** with the evidence. It takes one click, so the bot stops repeating the mistake.

---

## 7. Saturday, replayed with Sous

| Time | Event | Sous | Lena / Tomás |
|---|---|---|---|
| 10:00 | Shift Board opens | Sorted by consequence. 3 hidden risks and 1 overdue promise surfaced | Starts with Top 7 |
| 10:02 | Top 7 | One timeline: Hoffmann until 12:00 at no cost (the cleaner can't start earlier), detector advice, code extended, Mirela requested, honest ready time for Berger plus the pet-fee link | Apply + 2 German messages, **1 click each** |
| 10:06 | Anna | Brief: second failure. The Move: Kowalczyk, heaters via Sophie, approval route. Draft with a 12:00 update time | Calls Kowalczyk, sends |
| 10:12 | Henrik | "Line, not router", hotspot for the 11:00 call, mobile data covered | Sends |
| 10:14 | Sarah | Unread email found: building work until about 16:00. Honest message plus a gesture | Sends |
| 10:20 | Dario delayed | Top 7 recalculated, Berger update drafted | Sends |
| 10:25 | Hidden: Carlos | Correction draft. Pre-send check offers to fix the cleaning clash: 12:30, plus Ana, plus 5 towel sets | Applies all, sends |
| 11:40 | Kowalczyk calls | Live call: prompts, offer card, approval request to Sophie | Confirms 16:00 |
| 15:00 | Shift change | Handover written: 6 open cases, 4 promises falling due tonight | Tomás accepts each item |
| 16:45 | Part only on Monday | Plan breaks: hotel gate, draft ready | Tomás sends **before** Anna asks |
| 23:00 | Night | Handover to Marek, including Daniel's verified backup code | — |

**Target result:** every waiting guest has a concrete plan by about 11:00, and none has to chase us.

---

## 8. Goals and non-goals

### Goals (outcomes)
1. **Every handed-over guest gets a concrete reply (plan + time of the next update) within 10 minutes** during shift hours. Baseline: Anna 32 min with no time; Hoffmann 6 h 48 min and counting.
2. **Zero untracked promises,** and under 5 % of promises overdue.
3. **No reply causes a side effect elsewhere** (cleaning, codes, calendar) that nobody handles. Every side effect is either applied or dismissed with a reason.
4. **Handling time per case cut in half,** as a hypothesis measured with mentors on the demo cases.
5. **The playbook grows from real decisions:** at least 5 approved rules per week from teach-back in the first month.

### Non-goals
- **Auto-sending to guests.** That is Layer 1. Sous keeps a human on every send, except an explicit, bounded hand-back.
- **Owning the ticket lifecycle.** Layer 3 owns tickets, states and escalation timers. Sous creates them and displays them.
- **Replacing the inbox.** Sous attaches as a side panel. The demo has a thin inbox shell only so it can be shown.
- **Talking to owners and building management.** That belongs to Property Management. Sous may draft for Property Management later (P2).
- **Workforce planning.** We read shifts and availability. We don't schedule them.

---

## 9. User stories

**Lena (day agent)**
- As a weekend agent alone on shift, I want my queue sorted by what hurts most if it waits, so that I take the Hoffmann family before the dog question.
- As an agent opening a case, I want a 3-line brief with the history of the flat, so that I don't tell a mould family to air the bathroom.
- As an agent, I want a plan I can run in one click, with owners who are actually available, so that I don't have to ask around who is on call.
- As an agent, I want the reply written from my plan in the guest's language, so that I can answer in Italian without Nadia.
- As an agent, I want to be warned when my "yes" breaks something (cleaning, code, next arrival), so that the cleaner doesn't walk in on guests.
- As an agent, I want every promise I make to be tracked with a time, so that I never leave a guest waiting without an update.
- As an agent, I want to see what the bot told guests that is wrong, so that I can correct it before they find out.
- As an agent on the phone, I want prompts and offers pulled out of the call, so that I ask the right questions and don't promise too much.
- As an agent who disagrees with Sous, I want to say why in one tap, so that the suggestion is better next time.
- *Edge:* as an agent, when two sources disagree (backup code), I want Sous to block the fact and create a check task, so that I never send a wrong code.
- *Edge:* when the model is down, I still want the board, the facts and templates, so that I can work.

**Tomás (late shift) and Marek (night)**
- As the incoming agent, I want a handover with promises falling due in my shift, so that I own them from minute one.
- As the night phone, I want the caller's case open before I answer, with proof that the guest is at the door, so that I can solve it on the call.

**Sophie / Katharina (on-call PM)**
- As the on-call property manager, I want one request with the context, the cost and an approve/decline button, so that I can decide from the street in 10 seconds.

**Team lead**
- As the playbook owner, I want rule candidates built from agents' overrides, with examples, so that I can approve good practice into the standard.

---

## 10. Requirements

### P0: must have (the product does not work without these)

**P0-1 Shift Board**
- [ ] Cases are sorted by a rule-based score (severity, vulnerability, next deadline, minutes without a concrete answer, hidden risk). The board is re-sorted on every event.
- [ ] Each row shows the next deadline, whose move it is, and an effort estimate. Hovering shows the reasons for the score.
- [ ] Cases on the same flat on overlapping dates are grouped. "Hidden risks" and "Promises" are separate sections.
- [ ] With Layer 1 live: **Approvals** (A2 from Front Desk) appear with the deadline the guest was told, and **Handovers** (A3) arrive with their brief (§12.1).
- *Given* the 10:00 snapshot, *then* Top 7 and Anna appear above Julia and Laura, and Carlos, Daniel and Rhys appear under Hidden risks.

**P0-2 Brief**
- [ ] 3 lines: what is going on / what has been tried / what is different. Each fact links to its record.
- [ ] History of the same flat for the last 90 days, conflicts in red, and who is reachable now.
- [ ] Ready within 1 s of opening (computed in advance when the case is handed over or changes).

**P0-3 The Move**
- [ ] A plan built only from the action catalog. Each action has an owner (checked against availability), a due time and a way to verify it.
- [ ] Options that can't work are shown greyed out with the reason. Decision gates (owner threshold, compensation limit) come with a fallback approver.
- [ ] Apply sends the actions to Layer 3, and their live status shows in the case.

**P0-4 Draft from the plan**
- [ ] The draft is in the guest's preferred language, with an English line for the agent. Each sentence has a source or a promise chip.
- [ ] Changing the plan re-renders the affected sentences in under 3 s, streamed.
- [ ] Every draft contains a time for the next update.

**P0-5 Pre-send check**
- [ ] Runs on every outgoing text (draft or typed). Checks claims against facts, promises, the next-update time, side effects, policy, tone and unverified facts.
- [ ] Side effects come with one-click fixes. *Given* the reply "12:30 ist in Ordnung" for Tobias (`rsv-844fbcc19919`), *then* Sous offers to move job 31295767 to 12:30 and warns that the next arrival (Carlos, 5 guests, 15:00) leaves 2.5 h for a 2.5 to 4.5 h cleaning.
- [ ] Unverified or conflicting facts can't be sent.

**P0-6 Promise ledger**
- [ ] Commitments are pulled from every outgoing message, with owner, due time and status. A promise without a time is flagged.
- [ ] A reminder fires before the due time with a drafted update. Overdue promises go to the top of the board.

**P0-7 Live updates**
- [ ] A new message or event updates the brief and the board, and marks the draft stale with a one-line diff, in under 2 s.

### P1: should have (the demo wow, fast follow)
- **P1-1 Live call mode:** transcript, ask-next, don't-say, offers pulled out, post-call summary and tasks. The demo uses a simulated transcript from the event text.
- **P1-2 Bot audit and knowledge fixes:** contradictions between auto-replies and live data become correction drafts plus knowledge-entry fixes.
- **P1-3 Linked cases:** one decision, personalised messages to every guest it affects (front-building heating: Sarah now, Daniel tonight; the Kanalblick door code: every guest in the building).
- **P1-4 Compensation helper:** a severity × duration × vulnerability band, precedents from the data (Lisa 15 %, Nina 1 night, Lucas 20 €), the agent's limit, the approver and weekend fallback, and the note "a review threat does not change the amount".
- **P1-5 Shift handover,** accepted item by item.
- **P1-6 Teach-back** capture (reasons stored with the case).

### P2: later (design so it stays possible)
- A Playbook inbox for team leads (cluster reasons, then approve rules).
- A browser side panel that attaches to the real inbox (channel manager).
- Drafts for Property Management to send to owners and building management (statement for HV Pichler, call script for Frau Weiß).
- Analytics: chase rate, promise health, override reasons by playbook.
- Learning the ranking weights from agents' choices.

---

## 11. Success metrics

**North star: chase-free case rate.** The share of handed-over cases where the guest never sends an "any news?" message.
Baseline from the scripted Saturday: **10 of the 42 guest messages after 10:00 are chases** (S01 10:20, S02 23:58, S03 11:30 and 18:05, S04 10:40, S06 10:15 and 10:45, S07 12:00, S09 10:25, S12 15:00). Target: under 5 % of cases have any chase.

| Leading (days) | Baseline | Target |
|---|---|---|
| Time from handover to first concrete reply (plan + next-update time) | Anna 32 min, no time; Hoffmann 6 h 48 min+ | Median under 10 min in shift |
| Share of human replies with a next-update time | 0 of 2 today (Lena 09:04, 09:14) | ≥ 95 % |
| Drafts sent with under 20 % edits | n/a | ≥ 60 % week 1, ≥ 80 % week 4 |
| Side effects caught before send and applied | n/a | Count it, and expect 0 cleaning clashes |
| Promises without an owner or time | Owen: 1 lost for 14 days | 0 |

| Lagging (weeks) | Why it matters |
|---|---|
| Repeat contacts per case, cases reopened within 90 days | The quality of the fix and of the reply |
| Spread of compensation for the same severity | Consistency, defensible amounts |
| Reviews and platform claims on stays with a case | Business impact |
| Cases per agent-hour on weekends | Capacity |
| Approved playbook rules per week, and how often the bot uses them | The knowledge flywheel |

---

## 12. Integration contract with Layers 1 and 3 (proposal to agree as a team)

All three layers share one **event bus** and one **replay clock** (`situations.json` events). Sous reads the shared case graph if the Layer 3 team builds one. If not, Sous ships its own read-only context builder over the JSON files.

### 12.1 Fit with Arbio Front Desk (Layer 1 spec)
[layer1-guest-front-desk-spec.md](layer1-guest-front-desk-spec.md) §6 and §9 define what Sous receives from Layer 1. Sous adopts its terms:
- **A2, "Confirming, answer by HH:MM."** Front Desk holds a hotel, a refund over the limit, a relocation or a fee waiver, then tells the guest when they'll hear back. Each request lands on the Shift Board as an **Approval** row. The deadline the guest was given becomes a hard deadline on the board. The agent sees the brief, the held option and the cost, then approves, declines or changes it in one click. Front Desk tells the guest. *This is the most common Layer 2 job once Layer 1 is live.*
- **A3, `handover_to_human`.** Front Desk writes the brief (the `HandoffPacket` below), and the guest is told the person's name and a time. That time becomes the first promise in Sous's ledger, owned by the agent who takes over.
- **One promise object.** `GuestCaseView.promises` (Layer 1) and the Sous ledger are the same records. A promise Sous captures shows up in the guest's Fix Tracker, and a promise Front Desk makes shows up in Sous.
- **Guest view in Sous (P1).** A toggle in the Sous panel shows the `GuestCaseView` the guest currently sees: steps, next update and choices. The agent never contradicts the tracker.
- **The board changes once Layer 1 is live.** The demo shows today's world (auto-reply plus a person). With Front Desk, many of the 11 rows at 10:00 are solved without a person. The board then holds **Approvals (A2)**, **Handovers (A3)**, the **hidden risks** the radar finds, and **promises**.
- **Design:** Sous uses the team's **Ark** design system (`design-system/`): monochrome ink, Arbio lime for selection and AI suggestions, and mono labels. The Ark fonts are licensed to Arbio, so they stay in the repo; published pages use the Ark fallback stacks.

```jsonc
// L1 → L2: the bot hands a case to a person
HandoffPacket {
  caseId, reservationId, unitId, language,
  reason: "low_confidence" | "policy_gate" | "safety" | "emotion" | "out_of_scope",
  intents: ["heating_issue"], triedSteps: ["boiler_reset@07:49 → failed@08:31"],
  botClaims: [{ messageId, text, sourceIds }],     // so Sous can audit them
  urgencySignals: ["child_under_3", "15°C"]
}

// L2 → L3: actions and promises become work
Action      { caseId, type: "book_technician" | "extend_access_code" | "move_cleaning" | "request_approval" | …,
              payload, owner: { team, person? }, due, verify, createdBy }
Commitment  { caseId, text, promisedTo: "guest" | "owner" | …, owner, due, sourceMessageId, status }

// L3 → L2: status flows back (Sous subscribes)
Event       { type: "task.updated" | "job.updated" | "device.event" | "message.received" | "email.ingested" | "booking.created",
              at, refs: { reservationId?, unitId?, taskId? }, payload }

// L2 → L1: hand the case back to the bot, with limits
HandBack    { caseId, instructions, allowedActions: ["send_backup_code_if_presence_verified"],
              escalateIf: ["no_reply_15min", "guest_not_inside_by_00:10"], until }

// L2 → shared knowledge
KnowledgeFix { entryId, field, oldValue, newValue, evidence: [sourceIds] }
RuleCandidate { playbook, condition, action, examples: [caseIds], reasons, proposedBy }
```

---

## 13. Architecture and AI design

**Two engines: rules decide, the model writes.**

| Part | How | Why |
|---|---|---|
| **Context builder** | Code. For one case it collects the unit (inheriting city, property and building fields), equipment, linked knowledge, jobs, locks and codes, reservations on the same flat ±14 days, earlier conversations on the flat (90 days), emails matched by address or flat, availability at the current time, and policies. Each fact gets an ID | The facts and sources must be exact |
| **Rule engine** | Code. Severity score, deadlines, availability, approval routing, conflict detection (check-out ↔ cleaning ↔ codes ↔ next arrival), claim checks (every number, time and name in a draft must match a fact or a plan item) | Explainable, testable, fast |
| **Brief, intents, risks** | Claude, structured output, low effort, computed in advance on handover or event | Instant when the agent opens the case |
| **The Move** | Claude proposes actions **only from the action catalog** (strict schema). The rule engine validates owners, gates and options that can't work | Creative where it helps, constrained where it must be |
| **Draft** | Claude renders the plan into the guest's language as structured sentences `{text, en, sourceIds[], promise?}`. Streamed into the composer | Sentence-level chips make the pre-send check possible |
| **Promise extraction** | Claude, low effort, on every outgoing message (also messages typed by hand) | Covers colleagues who don't use the draft |
| **Live call** | Speech-to-text in chunks, then Claude for prompts and extraction (fast mode for latency) | Under 2 s from speech to prompt |
| **Teach-back clustering** | Claude, in batch overnight | Not time-critical |

**Claude API choices:**
- **Model:** `claude-opus-5-5` for every step, tuned by `output_config.effort`: `low` for extraction and classification, `medium` for the brief and draft, `high` for The Move. Set effort explicitly (the default is `medium`). One model also means one prompt cache.
- **Structured outputs:** `output_config.format` with JSON schemas for brief, plan and draft. Native citations can't be combined with structured outputs, so we carry `sourceIds` in our own schema.
- **Streaming:** for drafts, so the first words appear in about 1 s.
- **Prompt caching:** a stable prefix (system prompt, Arbio voice rules, playbooks, action catalog, policies) comes before the case context, which changes per request. During a live call, new transcript chunks are appended, so the cached prefix holds.
- **Fast mode** (`speed: "fast"`) only on the live-call path.
- **Refusal fallback:** server-side `fallbacks: "default"`. Always check `stop_reason`.

**Latency budget:**
- Board and brief: under 1 s (computed in advance).
- Plan: under 4 s.
- First draft token: under 1.5 s.
- Re-render after a plan toggle: under 3 s.
- Live prompt: under 2 s.

**Guardrails:**
- The human sends every message.
- Conflicting facts are blocked from drafts.
- Amounts above the agent's limit need approval first.
- No other guest's data in any draft.
- No technician times that aren't confirmed.
- The tone check runs on every outgoing message.
- An audit log keeps the suggestion, what the agent changed, and why.

**Failure modes:**
- **Model down:** the board, brief facts, rules and templates still work (graceful degradation).
- **Data source stale:** its chip shows the age of the data ("lock data 2 min old").

**Suggested hackathon stack:** React (Next.js or Vite) with Tailwind; a small Node or Python service; SSE or WebSocket for live events; JSON in memory; a replay clock shared with the other layers. The team decides.

---

## 14. Hackathon plan

### 14.1 Demo cut (what we really build)
1. Shift Board at 10:00, with sorting, sections and hover reasons (P0-1).
2. Case view for **Anna, Top 7, Owen and Carlos:** Brief, The Move, Draft with chips, Pre-send check, Promise ledger (P0-2 to P0-6).
3. Replay clock with 4 events: 10:20 Dario, 11:40 Kowalczyk call (live call, simulated), 16:45 technician note, 15:00 handover (P0-7, P1-1, P1-5).
4. Teach-back on Owen's compensation (P1-6).
5. **Fake:** calls (scripted transcript stream), the Layer 3 task status (unless their bus is ready), payments.

### 14.2 Order of work (about 20 h, two builders)
| Block | Builder A (data, rules, AI) | Builder B (UX) |
|---|---|---|
| 1 · first 4 h | Loader + inheritance + context builder; agree on the event bus and contract with L1/L3 | Layout, Shift Board and case view on static JSON |
| 2 · next 5 h | Score rules, conflict and side-effect rules; Claude brief, plan and draft schemas | Draft composer with chips, plan toggles, pre-send panel |
| 3 · next 5 h | Promise extraction, event loop, live-call extraction | Live call mode, handover, teach-back sheet, motion and polish |
| 4 · last 6 h | Integration with L1/L3, caching, recording a fallback demo | Demo script, light and dark mode, keyboard shortcuts, rehearse |

**Freeze the features 2 h before submission. Record a backup video of the demo.**

### 14.3 Demo script (3 minutes)
1. **0:00:** *"Saturday 10:00. Lena is alone: 11 guests, 4 languages."* The plain inbox. Press **S**: it re-sorts by consequence and reveals 3 hidden risks and a 9-day-old promise.
2. **0:30 Top 7:** two guests, one flat, one timeline. One click sends two German messages, extends the code and requests Mirela.
3. **1:00 Anna:** the brief shows the boiler's 2nd failure. Untick "hotel" and the draft rewrites itself live. The pre-send check catches *"Sophie hasn't confirmed 13:00"*.
4. **1:40 Live call with Kowalczyk:** the transcript streams; Sous prompts "ask for the electrode"; the 16:00 offer becomes a card; the approval goes to Sophie.
5. **2:15 Fast-forward to 16:45:** the part only comes on Monday. Sous re-plans, and the hotel draft is ready **before Anna writes**.
6. **2:40 Owen:** the broken promise and precedents. Lena overrides the amount, and the one-tap reason becomes a playbook rule candidate.
7. **3:00:** *"Every guest has a plan. Every promise has an owner. The playbook grows every shift."*

---

## 15. Open questions

| # | Question | For | Blocking? |
|---|---|---|---|
| 1 | What is Guest Communication's compensation limit, and who approves on weekends? | Arbio GC lead (mentor) | Yes, for P1-4 realism |
| 2 | Can the on-call PM approve over 300 € when the owner can't be reached and the case is urgent? | Property Management | Yes, for the S01 gate |
| 3 | Which inbox tool do agents use? Can a browser side panel attach to it? | Arbio engineering | No for the demo, yes for Monday |
| 4 | Do agents work on several cases in parallel or one at a time? | GC | No (affects focus mode) |
| 5 | Is there a house style for replies (name sign-off, formal "Sie")? | GC | No |
| 6 | How do on-call PMs want to get requests (WhatsApp, push, call)? | PM | No |
| 7 | May we record and transcribe calls (consent, GDPR)? | Legal | Yes, for live call in production |
| 8 | Can mentors give us 5 real cases where they deviated from the written process? | GC | No (seeds teach-back) |

---

## Appendix A · Copy rules for drafts (Arbio voice)

- **Structure:** acknowledge (1 sentence) → what happens now (numbered, with owners) → what we need from you (if anything) → **when you hear from us next**.
- **One apology.** Be specific about the problem, not generic ("a cold flat with a two-year-old is not OK", not "sorry for any inconvenience").
- **Times only when confirmed.** Otherwise use a window plus a time for the next update.
- **No blame. No other guests. No internal names of companies or systems** unless the guest needs them.
- **Mirror the guest's language and register:** German "Sie" by default; drop it if the guest writes informally.

## Appendix B · What Sous needs from the shared playbook

For each playbook: `triggers`, `scope_rule` (unit, building or property), `first_checks` (history, building events), `guest_can_do`, `severity` and what raises it, `actions` (from the action catalog), `decision_gates` (approver + fallback), `guest_comms` (cadence, the "never" list), `compensation` band, `closure` criteria.
The YAML example `no_heat_or_hot_water` in [arbio-analysis-and-proposal.md §4.0](arbio-analysis-and-proposal.md) is the shape. Sous adds one field, **`teach_back_reasons`**: the one-tap reasons offered when an agent overrides this playbook.
