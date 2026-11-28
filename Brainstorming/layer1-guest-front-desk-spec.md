# Arbio Front Desk · Layer 1 product spec (the guest's view)

> **The front desk your apartment never had.**
> One AI front desk across chat, a live Stay page and a phone line. It answers in seconds, acts instead of forwarding, and always tells the guest what happens next and when.

Builds on `arbio-analysis-and-proposal.md` (Case Graph, playbooks, truth layer, L2 copilot, L3 ops board). That document is about how the system thinks. This one is about **what the guest sees, hears and feels**.

Snapshot for all examples: **Sat 28 Nov 2026, 10:00**. Facts point to records in `arbio-bbh-2026/data/`.

---

## 0. TL;DR

- **The insight.** Guests do not mainly lack answers. They lack *certainty*: is anyone on it, what happens next, and when? Every "Any news?", "Hallo??" and "We have not heard anything" in the data is that feeling.
- **The product.** *Arbio Front Desk* is one brain with three surfaces: **chat wherever the guest already is**, a **live Stay page** (web, no install), and a **voice line** that answers at once at 03:12.
- **The signature move.** Every problem becomes a **Fix Tracker**, like a parcel tracker for the problem: what we did, who comes, when, and when we will update next. It is the guest-safe view of the Layer 3 ticket.
- **Eight features** make it feel magical: Fix Tracker, Live Arrival Guide, Snap to Solve, Heads-ups, Choice Cards, Promise Receipts, Instant Stay Changes and Lifeline Mode.
- **North-star metric:** *"Any news?" messages per case → 0.* If guests never have to chase, we have won.

---

## 1. Problem statement

When something goes wrong in an Arbio apartment, the guest writes into a void. In the data pack:

- **19 of 32 automatic replies (59 %)** say only *"I have passed this on to my colleagues"*. There is no plan and no time.
- **At 10:00 on Saturday, 10 guests are waiting** in that state (Owen, Henrik, Arjun, Hoffmann, Chloé, Moreau, Anna, Berger, Laura, Julia).
- **Hoffmann has waited 6 h 48 min** since 03:12 with a beeping smoke detector and two children awake. The answer was in an AI-eligible knowledge entry (`kne-43feb2ed2cf0`): "twist it off the mount".
- **At least 7 automatic answers were wrong or harmful**, because they read static text instead of the live state:
  - "Yes, there is a washing machine" (it is `out_of_order`, S05).
  - "Unplug the Vodafone Station" (it was replaced by a FRITZ!Box on 15 Nov, S09, twice).
  - "Of course!" to a party in a flat flagged *party risk* (S10).
  - "Let the water run a minute" on the morning of announced building works (S04).
  - "Open the window after showering" to a family whose flat has had mould four times (S03, and Lisa in Oct).
  - "Arrive any time" with the lock battery at 9 % (S02).
- **Promises evaporate.** Owen was told on 12 Nov that "someone will contact you about a gesture". 16 days later, on the last day of his review window, nobody had.

**What it costs:** cold children, missed client calls, guests waiting in cafés with a dog and a four-year-old, a 2-star review, owners hearing about problems from the building management, and a Guest Communication team that spends its day answering "Any news?".

---

## 2. Who we design for

| Persona | From the data | What they need most | What hurts today |
|---|---|---|---|
| **The protective parent** | Anna (toddler, 15 °C), Moreau (asthma), Hoffmann (kids awake at 3 am), Berger (4-year-old + dog), Laura (8-month-old) | Safety and warmth *now*, and a plan they can trust | Generic tips, blame, silence at night |
| **The working guest** | Henrik (client call at 11:00), Arjun (company approves the cost by Monday), Daniel (business, arriving from Lagos) | Speed, reliability, documents | "Restart the Vodafone Station", answers that take hours |
| **The group** | Carlos (5 friends, car, football kits), Rhys (4 friends, penthouse) | Logistics that work the first time, and clear rules | Wrong promises, finding problems on arrival |
| **The future guest** | Julia (dog), Laura (cot, parking), Robert and Mei (double booking), Mateusz (Sunday kiosk) | A straight answer before they travel | Handover to "colleagues", surprises on arrival |
| **The past guest** | Owen (promised gesture), Henrik and Carlos (refund questions) | Closure: the promise kept, without a fight | Having to chase, needing to threaten a review |

**Jobs to be done**

- *When something breaks,* I want it fixed or a credible plan right away, *so I can get on with my trip and keep my family OK.*
- *While I wait,* I want to know exactly what happens and when, *so I can plan my day.* ("Tell us before 18:00", "We'd like to shower before going out", "Call at 11:00".)
- *When I'm stuck at a door at midnight,* I want to be inside in two minutes without needing a person.
- *When I need a change,* I want a yes or no and a price now, *so I can tell my company, my train or my kids.*
- **Emotional jobs:** be taken seriously, not blamed. Feel looked after, not processed. Never feel that I have to fight.

---

## 3. The guest promise: six principles

1. **Answer in seconds, at any hour, in your language.** No "office hours" for a guest who is in the flat right now.
2. **Fix, don't forward.** The front desk *does* things. It moves cleanings, extends codes, books technicians, holds hotel rooms and sends refunds.
3. **You always know what's next.** Every reply ends with the next step **and a time**. A bare "we're checking" is not allowed.
4. **We tell you first.** When we know something that will affect your stay, you hear it from us before you notice it.
5. **Honest by default.** Live truth over brochure text. No blame. When we got it wrong, we say so first.
6. **Your choice, one tap.** When there is a decision, you get real options, already checked and held for you.

And one rule over all of them: **tell guests what they need, not everything we know.** Guests see outcomes, names and times. They never see owner disputes, budget approvals, other guests or internal tools. This is the challenge's own wording: *"the guest should know what is going on, without hearing more than they need."*

---

## 4. The product: one brain, three surfaces

```
             ┌────────────────────────── one brain ──────────────────────────┐
             │ Claude agent + tools · reads the Case Graph (truth layer,     │
             │ live devices, cleaning plan, calendar, incidents, playbooks)  │
             │ writes cases, tasks, decisions and promises into the graph    │
             └──────────────┬──────────────────┬──────────────────┬──────────┘
                            │                  │                  │
               CHAT, wherever you are   STAY PAGE (web)      VOICE LINE
               Airbnb · Booking · Expedia   magic link, no login   same guest number
               WhatsApp · email · SMS       works offline for      answers at once 24/7,
               plain text everywhere,       access info            sends a written
               buttons where possible                              summary after the call
```

- **Chat** stays where the guest already writes, because we cannot move OTA guests. Every message works as plain text, and on WhatsApp it gets buttons. Each message carries one short link to the Stay page.
- **Stay page** is **Arbio's existing reservation page, made alive** (see 4.1). It is a web page with no app and no login: a magic link per reservation. It holds:
  - the status strip;
  - codes and the arrival guide (cached for offline use);
  - live Fix Trackers;
  - our promises;
  - stay changes and extras;
  - the apartment guide with **live equipment status**.
- **Voice line**: the guest line answers at once with the same agent and the same memory. At night it pages a person (Marek on the night phone) only when the playbook says so, and the guest stays connected while it does.

### 4.1 Build on the page guests already have (`guest-reservation-page-mock.html`)

Arbio already sends every guest a reservation page, in its own design system. It uses the `ark` tokens: lime `#ddf299` on `#121212`, Neue Haas Grotesk with mono uppercase labels, and accordion section cards. **The Stay page is not a new product. It is this page, made alive.** What exists today, and what each part becomes:

| Today on the page | What the guest experiences | Becomes |
|---|---|---|
| **Report Issue**: category → issue → details → *"Request Sent. We will respond shortly."* Some categories end with *"please contact us via the platform or give us a call"*. | A form that ends in a void, or sends you somewhere else | **Conversation that resolves.** The same entry point opens the agent. Photos go to *Snap to Solve*. The success screen is a **Fix Tracker** with names and times. |
| **Access trouble**: tips → reason → backup → *"call +49 …"* | Phone calls at midnight; *"codes cannot be given over the phone"* | **Live Arrival Guide + Lifeline.** Doors tick off from device events. The backup code is released on the page when presence is proven. The voice line never *reads* codes aloud: it pushes them to the page or SMS (this keeps today's security rule). |
| **Upgrade Your Stay**: *Late check-out 30 €*, *Early check-in 30 €* as static cards | You pay first and find out later whether it is possible | **Live availability** from the cleaning plan and the next arrival: *"Until 12:00: free today"*, *"13:00: not possible, next guests arrive"*, *"Ready at ~14:00, we'll ping you"*. |
| **Things To Know**: static wifi and house rules | The wifi card is wrong when the router changed | **Apartment guide with live status**: the current network, equipment marked *out of order* honestly, and the building works banner. |
| **Get Help** as the *last*, collapsed card | Help is hardest to find when you need it most | **One card on top that always shows what's happening now**: the arrival, an open problem, the check-out or a refund, all in one fixed layout. The front desk button floats on every screen. The sections below keep Arbio's order, so nothing moves around. |
| **Contact**: phone numbers + "use the booking platform" | Three channels, no memory between them | **One thread**: chat, page and voice share one memory. "Talk to a person" is one tap. |
| **Share instructions via SMS** (no internet) | Already good | Kept, and extended to an **offline-cached guide** and SMS for Lifeline. |
| **NPS Typeform** after the stay | A survey, not closure | **Closure first:** open promises are settled, *then* we ask how it was. |

---

## 5. Signature features

### 5.0 Design rule: one card, one header, one order
Different problems need different content, never a different screen. Guests learn the page once.
- **One card layout** for everything at the top, always in this order:
  - topic and status;
  - title;
  - one big value, if any (a code, an amount);
  - steps with times;
  - a note (plan B, what's prepared);
  - the next step and when;
  - at most one button.

  The Fix Tracker, arrival guide, check-out choice, heads-up and refund are all this card with different words. The same card appears, compact, inside the chat.
- **One header** for every guest and every moment: the stay status, the flat's name and the address.
- **One section order** (Arbio's own, plus "Our promises" when there are any). Only the cards on top change; nothing below moves.
- **Two exceptions**: Lifeline (locked out, at night, low battery) and the phone call take the whole screen, because those moments need it.

### 5.1 Fix Tracker: "parcel tracking for problems"
Every problem becomes a live card. It shows each step done, now and next, with a **name, a time and an ETA**, the **"next update by"** time, and the **plan B already held**.

```
 Heating · Loft 31                                     URGENT · on it
 ✓ 07:48  You reported: no heating, boiler shows F.28
 ✓ 08:31  Reset tried; F.28 came back, so a technician is needed
 ✓ 09:40  Technician booked: Haustechnik Kowalczyk, today 16:00
 ● 12:40  Sophie brings 2 more heaters · on her way, 12 min
 ○ 16:00  Repair
 ○        You confirm it's warm again
 Plan B: a family hotel room is on hold for tonight if it can't be fixed today.
 Next update from us: by 12:00
```
- It is the guest-safe projection of the L3 Incident → Guest Case → Task chain (contract in §9).
- When something changes (the 16:45 technician note says "part arrives Monday"), the tracker updates **before the guest asks**. If a decision is needed, it turns into a Choice Card.
- It closes only when **the guest confirms** ("Is it warm again?" → 👍). No answer is not a yes.

### 5.2 Live Arrival Guide
A door-by-door guide with a photo of each door, the personal code in large type, and steps that **tick themselves off** as the guest's code opens each door. The vendor_a pinpads report "opened with the personal code" events.

```
 Lindenhof Studio 11 · your code 833445
 ✓ 23:41 Courtyard gate   ✓ 23:44 Front building door   ✗ 23:46 Apartment door: lock not responding
 → Plan B, right now: the backup key is in the bike room, left side of the courtyard. Box code [show]
   Sent by SMS too. I'll stay with you until you're in.               [ I'm in ]
```
- The guide is cached, so it works **offline**. Daniel lands from Lagos with roaming off.
- Because the device events prove where the guest is, the agent can safely hand out the backup code. It says *why* it knows, for example "your code just worked at the gate and the house door".

### 5.3 Snap to Solve
The guest sends a photo or short video instead of describing the problem.
- **Reads displays and lights:** boiler "F.28", router LEDs, keypad blinking red.
- **Identifies the device** and answers for *this* flat's model, for example "This is a FRITZ!Box, not a Vodafone Station".
- **Documents damage and hygiene problems** (mould, bites, stains) without blame. It compares with the flat's history ("this matches earlier reports") and attaches the photos to the case for L2 and L3.
- It guides one safe self-fix with a picture of the exact button, for example the Vaillant reset, *once*, as the playbook allows.

### 5.4 Heads-ups (proactive)
The risk radar and incidents (L3) trigger guest messages **before the guest notices**:
- Sarah and Daniel: building heating works today, from the unread HV Brandl email.
- Carlos and Henrik: the house door code changes on 1 Dec, from the unread email with `8124#`.
- Carlos: the washing machine is out of order. This is a **correction** of the earlier wrong answer.
- Daniel: "Everything is ready for your late arrival. We checked your door lock today."
- Rhys: house rules before his last night.

Heads-ups are rate-limited, bundled and sent only when they **change what the guest will do**.

### 5.5 Choice Cards
When there is a real decision, the guest gets **2–3 options that are already checked and held**, each with its trade-off and its cost to the guest, and one tap to choose.

```
 The part only arrives on Monday. What works best for you?
 [ Hotel tonight and Sunday ]  family room, 10 min by taxi · hotel + taxi paid by us · back Monday
 [ Stay, with 3 heaters ]      we refund the nights without heating
 [ End the stay early ]        full refund for the unused nights
 Held for you until 18:30
```
- It follows HOW_WE_WORK §10: hold the replacement before offering it, say any downgrade clearly, and treat no answer as not a yes.
- Options that need a human yes (cost above the limit) show **"confirming, answer by 17:15"** instead of a dead end.

### 5.6 Promise Receipts
Every promise, from the agent or from a colleague, becomes a visible receipt with an owner and a due time:

```
 Our promises to you
 ✓ Technician today 16:00                       Kowalczyk     kept
 ● Update on the repair                         Front Desk    by 12:00
 ● Gesture for the night without heating        Guest Exp.    by Wed 2 Dec
```
L3 chases each one internally before it is due. With this feature, Owen's case (S12) never happens.

### 5.7 Instant Stay Changes
Late check-out, early check-in, extension and extras (cot, parking, pet fee). Each is answered **in seconds** with a price, calculated from the live cleaning plan, calendar and access codes.
- Hoffmann: "You can stay until **12:00, free**. Your code is extended. 13:00 isn't possible today: the next family arrives."
- Berger: "Your apartment will be ready at about **14:00**. We'll message you the minute it's clean. Meanwhile: staffed luggage service at Hauptbahnhof (open 06–22), and the pet fee can be paid now [Pay €40]."
- Arjun: an extension offer at his current rate, **with a PDF quote addressed to Fennwick & Doyle** for Monday's approval.
- The ripple rules from L3 (cleaning ↔ check-out ↔ codes) run behind every change, so a cleaner never walks in mid-stay.

### 5.8 Lifeline Mode
This mode starts when the guest is **stuck or in danger**: locked out, night, battery under 10 %, health, smoke or gas.
- A minimal screen with big type and one action at a time.
- **SMS fallback** and a call-back offer.
- **Safety first:** emergency numbers come first (112 in DE, 144/122/112 in AT) and a person is paged at any hour.
- It **stays with the guest until they confirm**: "I'm in", "it's quiet now", "we're safe".

### Plus: fair-play compensation
Gestures are **offered before the guest asks**. They are explained by the problem and its duration ("in line with similar cases"), accepted with one tap and paid automatically within the limits. A review threat never changes the amount, and with this design it never arises.

---

## 6. How hand-offs feel to the guest

The guest only ever sees one of three states, and never "passed on":

| State | When | What the guest sees |
|---|---|---|
| **Done** | The agent can act within rules (A0/A1) | "Done: your check-out is 12:00 and your code is extended." |
| **Confirming, answer by HH:MM** | A person must approve in one click (A2): money above the limit, hotel, relocation, waiving a fee | "I've asked my colleague to approve the hotel. You'll have an answer by 10:40." A tracker opens. |
| **{Name} is taking over** | Human only (A3): disputes, police and noise, emotional escalation, owners | "Katharina from our Vienna team is taking over. She has read everything, so you don't need to repeat anything. She'll write by 11:15." |

Human replies appear **in the same thread**, signed with a name. The AI says it is an AI, the *Arbio Front Desk*. "Talk to a person" is always one tap away.

---

## 7. Saturday 28 Nov, through the guests' eyes

| | Guest | Today they got | With Front Desk they get | State |
|---|---|---|---|---|
| S06 | **Hoffmann**, 03:12, kids awake | Silence until morning | **Voice, in German, at once:** "A short beep every ~40 s means the detector has reached end of life. You may twist it off the ceiling mount and leave it on the table. We'll fit a new one today." Later: "Stay until 12:00, free." | Done |
| S04 | **Sarah**, 07:00 | "Let it run a minute" | **Heads-up** about the building works until 16:00, with an apology. A heater by 11:00. At 16:10: "Yes, the building management extended it to Monday. You leave tomorrow, so we've refunded your last night." | Done |
| S09 | **Henrik**, 08:52, call at 11:00 | "Restart the Vodafone Station" | **Snap to Solve:** "The Internet light is off: the fibre line is down, not your router. *Kanalblick-12* isn't ours, don't join it. For your 11:00 call, use your hotspot; we'll cover the data." 10:50: "Outage confirmed in 12047, fix expected 13:00." 13:15: a gesture **before he asks**. | Done |
| S05 | **Carlos**, 08:55 | "Yes, washer and dryer" (wrong) | **Honest answer:** the washer is broken, the dryer works, laundromat 300 m away and the cost is on us. **Arrival guide for cars:** "Stop at the door, take the key *and the garage remote* from your key box, then drive in from Kanalgasse." (Olena puts the remote in the box at 13:20.) 30 Nov: **heads-up** about the new door code. | Done |
| S11 | **Chloé**, 09:15 | "Passed on" | "I'm so sorry. You don't need to sleep there again." **Choice:** we book a hotel tonight (held), or upload your own receipt and we reimburse it. Tonight is refunded. Tips to check the luggage. | Confirming → Done |
| S03 | **Moreau**, 09:30 | "Air the bathroom" | "Thank you for the photos. This isn't from you, we know this flat has had damp problems. With your daughter's asthma you shouldn't stay." **Choice** (well before their 18:00): hotel for the 4 nights, held and paid by us, or free cancellation of the rest. Emergency pharmacy info for the inhaler on Sunday. | Confirming by 11:00 |
| S01 | **Anna**, 07:48 | Reset tip, "passed on", "one heater?" | **Snap:** F.28, then one guided reset. On the repeat, the case goes **Urgent** (toddler, 15 °C) and a **Fix Tracker** opens: technician 16:00, Sophie with 2 more heaters, hotel on hold. 16:45 "part Monday" → **Choice Card**. | Confirming → Done |
| S06 | **Berger**, 07:55, at the station with child and dog | "Check-in from 15:00, lockers at Hbf" | **Honest ready time** (~14:00), the luggage service, a dog-friendly café, the pet-fee link, and a **ping when it's clean**. "Your code works now." | Done |
| S07 | **Arjun**, 08:05 | "Passed on" | **Instant offer** at his current rate, with a PDF quote for Fennwick & Doyle. "Same apartment, confirming by 16:00", because it depends on another guest's upgrade (A2). | Confirming |
| S12 | **Owen**, 08:12 | "Passed on" (again) | "You're right: we promised and didn't follow through. That's on us." A fair offer with the reason, and one tap to accept. *(With Promise Receipts it would have been settled on 19 Nov.)* | Confirming by 10:00 |
| S13 | **Julia**, 09:20 (German) | "Passed on" | In German: no dogs in the whole house (the owner's lease). "Our Booking.com page was wrong, so you can cancel for free." [Cancel free] [Keep without dog] | Confirming |
| S14 | **Laura**, 09:05 (Italian) | Half an answer | In Italian: travel cot **ready on arrival** (from the storage room in the same building). High chair confirmed by tomorrow. A 01:00 arrival is fine; the guide works at any hour. Parking: "We'll send verified options by tomorrow 12:00" (a knowledge gap, not a guess). | Done / Confirming |
| S10 | **Rhys**, 26 Nov | "Of course!" | "Dinner is welcome! House rules: max 4 people, no visitors after 22:00, the terrace is closed for winter." | Done |
| S02 | **Daniel**, 23:41 | "Arrive any time" | **Heads-up** at 18:00: "Lock checked today. Heads-up: the building's heating is down until Monday, there's a heater in your studio." **Live Arrival Guide** ticks the doors. If the lock fails: **Lifeline** with a verified backup code and SMS, and the agent stays until he's in. | Done |
| S08 | **Robert**, before arrival | Nothing (double booking unseen) | "Good news: because of a booking error on our side, we've upgraded you to the Kanalblick Loft in the same building, at no extra cost." Mei never notices anything. | Confirming → Done |
| S11 | **Mateusz**, arrives Sun 11:00 | A check-in message for a closed kiosk and a flat that has to be treated | Told **on Saturday**: "Your apartment isn't available, there's an issue we have to fix first. Here is your new place, same price or better, and how to get in on a Sunday." (On a need-to-know basis.) | Confirming → Done |

---

## 8. Voice and tone: before and after

| Today (real auto-replies) | Front Desk |
|---|---|
| "I have passed this on to my colleagues, they will get back to you shortly." | "I've asked Sophie, our on-call colleague in Berlin, to bring two more heaters. She'll be there by about 12:40, and I'll message you when she's on her way." |
| "For good air in the bathroom, please open the window for 10 minutes after showering." *(to a family with an asthmatic child)* | "Thank you for the photos. This isn't from you. With your daughter's asthma, let's get you out of there today. Here are two options…" |
| "Of course! Please respect the quiet hours." | "Dinner is welcome! Max 4 people in the apartment and no visitors after 22:00 (the owner's rule). The terrace is closed for winter." |
| "Yes, the apartment has a washing machine and a dryer." | "The dryer works, but the washing machine is out of order (a part is on order). The laundromat 300 m away is open until 22:00, and we'll cover it for your kits." |
| "Danke für Ihre Nachricht. Ich habe das weitergegeben…" *(03:13)* | "Ein kurzer Piepton etwa alle 40 Sekunden heißt: Der Melder ist am Ende seiner Lebensdauer. Sie dürfen ihn von der Halterung an der Decke abdrehen und auf den Tisch legen. Wir setzen heute einen neuen ein. Gute Nacht!" |

**Style rules**
- Lead with the action or answer, not the apology. One short apology, and only when we are at fault.
- Short sentences. Mirror the guest's language and level of urgency.
- One question per message. Use buttons when the channel allows them.
- Every message ends with **next step + time**.
- Name people and say what they will do: "Sophie brings heaters", not "a colleague will look into it".

---

## 9. Interface to Layers 2 and 3: the guest-safe case view

L1 does not own tickets. It **reads and writes the shared Case Graph** through a small set of tools, and it renders a **guest-safe projection** of each case.

```ts
GuestCaseView {
  caseId: string
  title: string                 // in the guest's words, in the guest's language
  severity: "urgent"|"high"|"medium"|"low"
  status: "reported"|"diagnosing"|"planned"|"in_progress"|"waiting_on_guest"|"resolved"|"confirmed"
  steps: { label, state: "done"|"now"|"next", at?, eta?, who?: { firstName, role } }[]
  nextUpdateBy: ISODateTime     // required while status < resolved
  contingency?: string          // "If not fixed by 18:00, a hotel room is on hold"
  choices?: { id, title, detail, costToGuest, heldUntil, needsApproval: boolean }[]
  promises: { text, owner, due, state: "open"|"kept"|"late" }[]
  guestActions: { label, action }[]   // "Confirm it's warm", "Send a photo", "I'm in"
}
// NEVER projected: owner names and disputes, costs to Arbio, approval limits,
// other guests, internal notes, technician prices, data conflicts.
```

**Agent tools (Claude tool use).** Each tool has guardrails and its own autonomy level:

| Tool | Level | Guardrail |
|---|---|---|
| `get_stay_context`, `resolve_fact`, `get_live_status`, `get_unit_timeline` | A0 | Facts come with source and freshness. Conflicting facts are returned as *conflict*, and the agent must not use them. |
| `start_self_fix(playbook)` | A1 | Only steps marked guest-safe, with max attempts (boiler reset: 1) |
| `create_case`, `create_task`, `schedule_followup` | A1 | Every promise becomes a commitment with an owner and a due time |
| `change_checkout`, `change_checkin`, `extend_access_code` | A1 | Only if the cleaning plan and the next arrival allow it. The ripple engine moves the cleaning. |
| `send_payment_link`, `issue_gesture` | A1 | Under the auto-limit. Above it → `request_approval`. |
| `send_backup_access` | A1 | Only with **presence proven** by device events, within the stay window, from a **verified** code |
| `hold_option` (hotel, flat), `request_approval` | A2 | Returns a deadline that is shown to the guest |
| `handover_to_human` | A3 | Writes a brief (L2). The guest gets the person's name and time. |
| `page_on_call` | A1 | Safety and urgent playbooks, at any hour |

---

## 10. Goals

| Goal | Measure | Baseline (data pack) | Target |
|---|---|---|---|
| Guests never have to chase | **"Any news?" messages per case** (north star) | Chasers in S01, S03, S04, S06, S09, S12 | **0** in the replay |
| A plan, not a pause | Share of replies that contain a next step **and** a time | ~0 % of auto-replies | **100 %** |
| Fast at every hour | Time to first *meaningful* reply | Median ~40 min by day; at night, until 07:00 | **< 60 s, 24/7** |
| Fixed without a person | Requests and problems resolved by L1, **confirmed by the guest** | ≈ FAQ only | **≥ 60 % of requests, ≥ 40 % of problems** |
| We tell you first | Share of issues where the guest heard from us first | 0 of 15 time bombs | **≥ 10 of 15** in the replay |
| No wrong answers | Answers contradicted by live state | ≥ 7 in the data | **0** |
| Promises are kept | Commitments kept on time | Owen: 0 of 1 | **100 %** |

---

## 11. Non-goals (v1)

- **Replacing Guest Communication.** People stay for judgment and empathy-heavy cases. L1 makes those cases rarer and better prepared.
- **Talking to owners, building managements or platforms.** That is A3 work for Property Management and Central Ops (L2/L3).
- **Owning the ticket system.** L3 owns cases and tasks. L1 creates them and reads the guest-safe view.
- **A native app.** Install friction kills adoption for 3-night stays. We use chat, the web and the phone only.
- **Upselling.** Extras appear only when they solve a stated need (cot, parking, late check-out).
- **Smart-home control beyond locks** (thermostats, cameras). It is out of scope, and cameras are a privacy no-go.

---

## 12. User stories (by priority)

**Protective parent**
1. As a parent in a flat without heating, I want a concrete plan with times within minutes, so that I can decide whether to stay or leave with my child.
2. As a parent with a sick child, I want to be believed and offered a way out without arguing, so that I can focus on my child.
3. As a parent woken by a beeping device at night, I want an immediate answer I can act on, so that my children can sleep.

**Working guest**
4. As a remote worker with a call in an hour, I want to know whether the outage is mine or the provider's and what to do right now, so that I don't miss my call.
5. As a business guest, I want an extension quote addressed to my company today, so that it can be approved in time.

**Arriving guest**
6. As a guest arriving late at night, I want the guide to work offline and a Plan B that needs nobody awake, so that I'm never stuck in a staircase.
7. As a group arriving by car, I want the arrival steps to fit how we actually arrive, so that we don't get stuck at the garage.
8. As a family arriving early, I want an honest ready time and a ping when it's clean, so that we can plan the hours in between.

**Any guest**
9. As a guest who reported a problem, I want to see who is doing what and when, so that I don't have to keep asking.
10. As a guest who was promised something, I want to see that promise and its due date, so that I trust it will happen.
11. As a guest facing a decision, I want options that are already available and held, so that one tap settles it.
12. As a guest who wrote in Italian or German, I want answers in my language, so that nothing gets lost.

**Edge cases**
13. Conflicting facts (backup code `2580` vs `1937`): the agent does not send either code. It pages on call and opens Lifeline with a call-back.
14. A guest asks for something outside policy (dog in Lindenhof): the agent gives a clear no, explains why, and offers the best alternative.
15. A guest goes silent after a Choice Card: a reminder before `heldUntil` runs out. No answer is not a yes.
16. Threatening language or a review threat: the tone stays calm and the facts stay the same. Escalate to A3 if it is abusive.
17. A guest asks about another guest or the owner: the agent politely declines.

---

## 13. Requirements

### P0: cannot ship without
| # | Requirement | Acceptance criteria |
|---|---|---|
| R1 | **Live-state answers.** Every answer checks equipment status, open incidents (unit, building, property), devices, cleaning plan and calendar, through the truth layer. | Carlos's washer question → "out of order". Henrik → FRITZ!Box / `KB12-5G`. Rhys → house rules. Sarah at 08:15 → building works. |
| R2 | **Safety triage, any hour.** Danger and health signals → emergency info first and a person paged. | "Smell gas", "child locked in", "smoke" → 112 / 144 shown first; `page_on_call` is fired within 60 s. |
| R3 | **Next step + time in every reply.** "Passed on" without a time is blocked by an output check. | 100 % of agent messages in the replay contain a next step and a time, or a final resolution. |
| R4 | **Fix Tracker** in chat (text form) and on the Stay page, live from the case. | The Anna tracker updates at 12:40, 16:00 and 16:45 without a guest message. It closes only after the guest confirms. |
| R5 | **Guided self-fix playbooks** with photos: boiler reset (max 1), smoke detector, router lights, keypad red. | Hoffmann gets the twist-off instruction at 03:12. Anna's second F.28 → no second reset, the case goes to Urgent. |
| R6 | **Choice Cards with held options** and approval deadlines. | 16:45 Anna gets 3 options with `heldUntil`. Choosing one confirms it and updates the tracker. |
| R7 | **Lifeline access recovery**, gated on presence. | 23:46 "lock not reachable" after gate and house-door events → backup instructions in < 30 s, plus SMS. No code is sent if the code fact is in conflict. |
| R8 | **Instant late check-out and early check-in** from the cleaning plan, with codes extended. | Hoffmann → "12:00 free, 13:00 not possible", and his code is extended. Berger → ETA ~14:00 and a ping when the cleaning is finished. |
| R9 | **Promise Receipts.** Every "we will…" becomes a commitment with an owner and a due time, visible to the guest. | Owen's 12 Nov promise shows up as a receipt due 19 Nov. L3 sees it as overdue. |
| R10 | **Multilingual.** Reply in the guest's language (at least de, en, fr, it, es, pl); the internal record is in English. | Julia (de), Laura (it), Carlos (es greeting) all get native replies. |
| R11 | **Three-state handoff** (Done / Confirming by HH:MM / Name takes over), in the same thread. | No message in the replay leaves a guest without a time. |
| R12 | **AI disclosure + "talk to a person"** always available. | The first message in each thread says it's the Arbio digital front desk (EU AI Act Art. 50). |

### P1: next, makes it magical
| # | Requirement | Acceptance criteria |
|---|---|---|
| R13 | **Snap to Solve** (image input) | A boiler photo with "F.28" is read correctly. A FRITZ!Box with the Internet LED off is diagnosed as "line down". Mould photos are attached to the case. |
| R14 | **Heads-ups** from radar and incidents | Sarah and Daniel get the building-works notice. Carlos and Henrik get the door code on 30 Nov. The Carlos correction is sent before 15:00. |
| R15 | **Voice line** (same brain), with a written summary after the call | A call at 03:12 is solved by voice in German, and the guest gets an SMS summary. |
| R16 | **Live Arrival Guide** with device-event ticks, offline cache | Daniel's steps tick at 23:41 and 23:44. The page works in airplane mode. |
| R17 | **Instant extension** with price and company quote PDF | Arjun gets an offer and a PDF within 1 minute, or "confirming by 16:00" if another booking is affected. |
| R18 | **Fair-play compensation**, proactive | Henrik is offered a gesture at 13:15, before his Sunday ask. |
| R19 | **WhatsApp rich buttons**, SMS fallback | Choice Cards are rendered as buttons on WhatsApp and as numbered options in OTA chat. |

### P2: design for, don't build yet
- A pre-arrival **"stay check"** for vulnerable guests: health flags let us pick flats proactively (no mould flat for an asthmatic child).
- **Video call with the technician** for remote diagnosis.
- **Memory across stays** (returning business guests like Arjun).
- **Privacy-safe noise nudges** for party-risk flats (decibels only).
- **Guest-side incident map**: "3 apartments in your building are affected; we're on it".

---

## 14. Guardrails

- **Never guess.** If sources conflict or confidence is low, the agent says "I'm confirming this; answer by HH:MM" and opens a tracker. It never invents.
- **No unconfirmed dates or money.** It gives technician times only once they are confirmed. Otherwise it gives "next update by".
- **No blame.** Ventilation or "user error" advice is blocked on flats with a chronic incident.
- **Need-to-know.** It never mentions other guests, owners' views, internal teams' conflicts, or costs to Arbio.
- **Codes.** It never sends a code outside the stay window. Backup codes only go out with presence proof and a verified fact.
- **Money.** It pays only within auto-limits. Above them → A2 with a deadline shown to the guest.
- **Night.** Safety and Urgent cases page the on-call person at any hour. Everything else is solved by the agent or gets a morning time.

---

## 15. Hackathon plan (Layer 1 slice)

**The demo is a phone.** We show a real guest phone next to the L3 ops board, driven by the event replayer.

**Prototype:** `prototype/`. Run `python3 prototype/serve.py` and open <http://127.0.0.1:8770/prototype/>. It contains six scenarios (S01, S02, S06, S09, S05, S12) on Arbio's own page, plus a director panel with the live tool-call log. See `prototype/README.md`.

| Block | What | Done when |
|---|---|---|
| Sat afternoon | Data loader (with inheritance), `get_stay_context`, truth-resolved facts. **Fork `guest-reservation-page-mock.html`** as the Stay page (keep the `ark` tokens) and add a chat sheet plus a status region at the top. | Chat answers Carlos's washer question correctly, inside Arbio's own page |
| Sat evening | Claude agent + tools + guardrails; 3 playbooks (heat and water, access, equipment); Fix Tracker driven by replay events | Anna's tracker plays from 07:48 to 16:45 |
| Night / Sun morning | Choice Cards + approval stub (L2), Heads-ups, Lifeline arrival, Snap to Solve | Daniel gets in at 23:46. Henrik's router photo is diagnosed. |
| Sun | Polish, multilingual pass, voice if there is time, demo script | 4-minute demo runs twice without help |

**Demo script (≈4 min)**
1. **03:12, the call nobody answered.** Hoffmann's detector is solved in 20 seconds, in German.
2. **Anna's heating.** The Fix Tracker fills in by itself. At 16:45 "part Monday" → Choice Card → hotel confirmed, with no human typing.
3. **Carlos, corrected.** The honest correction, plus the garage remote waiting in the key box.
4. **23:46, Daniel at the door.** The guide ticks gate ✓, house door ✓, then the lock fails → Lifeline → "I'm in" in under a minute.
5. **The numbers:** "Any news?" messages 6 → 0. Replies with a plan and a time 0 % → 100 %. Night wait 6 h 48 min → 20 s.

**Model choice:** `claude-opus-5-5` for the agent (tool use, multilingual, vision for Snap to Solve), with the stable playbook and ontology prompt cached. `claude-haiku-5-5` for fast triage and heads-up bundling if latency matters.

---

## 16. Open questions for the mentors

| # | Question | Who | Blocking? |
|---|---|---|---|
| 1 | May an AI send a backup key code when device events prove the guest is at the door? | Security / Guest Comm | Yes, for R7 |
| 2 | What gesture amount may the AI grant alone? A per-case and per-night cap? | Guest Experience | Yes, for R18 |
| 3 | On weekends, who gives the one-click yes for a hotel? What is the hotel cap per city? | Guest Comm / PM | Yes, for R6 |
| 4 | Do Airbnb, Booking.com and Expedia allow a Stay page link and a move to WhatsApp after booking? | Central Ops | No |
| 5 | How much should guests see of who is coming (first names of cleaners and technicians, live ETA)? | PM / partners | No |
| 6 | Which signals must wake the night phone (Marek) vs wait for 07:00? | Guest Comm | No |
| 7 | Can the voice agent sit on the existing guest number, with Marek as the escalation? | Guest Comm | No |
| 8 | How do you tell a guest about bed bugs or a double booking today? How much do you say? | Guest Comm | No |
