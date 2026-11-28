# Arbio · From Guest Problem to Fixed: Analysis and Proposal

Snapshot: **Sat 28 Nov 2026, 10:00 (Berlin)**. Based on every file in `arbio-bbh-2026/data/`, plus `HOW_WE_WORK.md` and `SITUATIONS.md`.
IDs (`rsv-…`, `unt-…`, job numbers) point to records in the data pack, so each claim can be checked.

---

## 0. TL;DR

1. **The 14 situations are not 14 different problems.** They come from **10 recurring failure patterns** (section 3). The three biggest:
   - **Information never reaches the case.** Unread emails, stale knowledge entries, technician advice buried in job notes.
   - **Changes do not spread to the things that depend on them.** A late check-out does not move the cleaning. An extension does not move the cleaning or the codes. A code change does not update the check-in guide.
   - **Problems are tracked per conversation, but they belong to an apartment or a building.** So repeats and weak early signals are missed.
2. **In 11 of the 14 situations, the data already held the warning before the guest escalated**, often days earlier:
   - The boiler replacement offer had sat unanswered for 2 days.
   - The Studio 11 lock battery is at 9% on the morning of a late arrival.
   - The heating-maintenance email is unread.
   - The double booking has existed since 26 Nov.
   - A guest reported itchy bites in Stadtbahn Studio on 19 Nov.
   - There have been 4 mould complaints since 03/2025.
3. **The data also holds time bombs that `SITUATIONS.md` does not mention** (section 2). Examples:
   - The new building door code from 1 Dec affects *every* Kanalblick guest, not only Carlos.
   - Mateusz arrives on a **Sunday** at a flat whose key kiosk is closed on Sundays.
   - **All** Hofgarten smoke detectors are reaching end of life.
   - Studio 11 has **two different backup key codes** on file.
4. **The proposal** is one shared **Case Graph** (ontology, playbooks, a truth layer and an event stream) that feeds three layers:
   - **L1 Front Desk Agent** (chat and voice). It *acts* on live state: codes, cleaning slots, jobs, backup keys. It does not only answer questions.
   - **L2 Copilot.** It gives the person who takes over a case brief, next-best actions they can run in one click, drafts in the guest's language, a compensation helper and **automatic tracking of every promise**.
   - **L3 Ops Board.** It has **Incident → Guest case → Task** tickets, a **ripple engine** that spreads changes, availability-aware ownership and escalation, a **risk radar**, and "done means verified".

---

## 1. Situation by situation: what happened and why

Each block shows **evidence** from the data, the **root causes**, **ripple effects** on other guests or dates, and **what "good" looks like at 10:00**.

### S01 · Loft 31: the heating stops on a cold Saturday

**Evidence**
- The **same F.28 failure happened on 11 Nov** (Owen, S12). On 12 Nov, Kowalczyk (job 31360996) wrote: *"Ignition electrode dirty, cleaned … boiler is from 2009, we recommend replacing it. Offer follows by email."*
- The offer arrived on **26 Nov**: 4,380 EUR, delivery 2–3 weeks after the order. It is marked `read: true`, but nothing happened. The unit note still says *"Owner asked us in Nov to get an offer for a new boiler, open."*
- The owner rule is *"call BEFORE any repair over 300 EUR"*. The owner's auto-reply says she is out of office until Monday. A weekend call-out costs 180 EUR plus hours, which is probably over 300 EUR, and no emergency delegation is defined.
- There is **one** electric heater in the flat, bought 11/2026 after Owen's night. The bedroom is under the roof.

**Root causes**
- The job was closed, but the problem was not solved. The symptom was cleaned and the root cause, an end-of-life boiler, stayed open. (Pattern P8.)
- A decision that needs the owner had no owner and no deadline inside Arbio. (P4 and P6.)
- Nobody has authority to spend money on a weekend emergency. (P7.)

**Ripple effects**
- **Hannah Fischer arrives Tue 1 Dec** (`rsv-ab1caa1e96cf`). The Monday repair must be *verified* before she arrives.
- If the boiler is replaced (2–3 weeks), the install has to fit around Jessica Garcia (4–10 Dec) and Erik Holm with two kids (11–17 Dec).
- There is **no free family-sized flat with working heating in Berlin tonight.** Balcony 21 is free 29 Nov – 3 Dec, but it runs on the front-building central heating, which is down (S04).

**Good at 10:00**
- Severity **Urgent**: a 2-year-old, 15 °C, no hot water, a weekend.
- Approve the weekend visit under a documented emergency override by the Property Management person on call. Last time the fix was simply "clean the electrode".
- **At the same time**, line up a hotel for Saturday and Sunday nights, so the 16:45 news "part arrives Monday" does not start a new search.
- Sophie is on call and has a car. She buys and brings **two more heaters today**, because Berlin shops are closed on Sunday.
- Give Anna **one concrete plan plus the time of the next update**. Book the Monday 08:00 slot as well, and ask Kowalczyk to have the electrode on hand.
- On Monday, Jonas calls the owner with the business case: two failures in 17 days, plus Owen's compensation, plus Anna's compensation and hotel, against 4,380 EUR. Then verify the repair before Hannah arrives.

### S02 · Studio 11: a late arrival

**Evidence**
- The lock battery is at **9% at 09:58** (`sml-a8eb8ee4c426`). The batteries were last changed on 29 Jul (job 31917320).
- The unit note and the knowledge entry both say a low battery makes the keypad lose the lock and blink red. The batteries (4×AA) sit **inside, on the door**. Once the door will not open, they cannot be changed.
- The flat has been **empty since 23 Nov**. The batteries could be changed today.
- **The backup key box has two codes on file.** The unit note says `2580 (changed 10/2026?)`. Knowledge entry `kne-c0ef2ad3446e` (2 Oct) says `1937`.
- The backup check-in step says *"Ask us for the code"*, so a person is needed exactly when there are the fewest. Guest Communication's shift ends at **23:00**. Marek on the night phone works remotely and cannot go to the flat.
- On 27 Nov the auto-reply said *"yes … any time after 15:00"* without checking the device.
- The front building has no heating or hot water today (S04). Daniel will arrive from Lagos into a cold flat (his 00:40 message).

**Root causes**
- Lock data is not linked to upcoming arrivals. (P10.)
- The fallback key code is contradictory. (P2.)
- The fallback needs a person at night. (P7.)
- The building outage is not linked to arriving guests. (P1.)

**Good at 10:00**
- The risk radar fires: *"battery 9% + arrival 23:30 after the shift ends"*.
- **Task for Sophie today:** change the 4×AA (the flat is empty), physically check the backup box code and fix the conflicting knowledge entry, and drop off a heater.
- Message Daniel: confirm the late arrival, mention the building maintenance, and give him the night number.
- At 23:00, write a handover note for Marek.
- **If it still fails:** the system sees the gate opened with Daniel's code (23:41), the house door with Daniel's code (23:44) and *"lock not reachable"* (23:46). Presence is proven, so L1 sends the backup code by itself and stays with him until he writes "I'm in". It then opens a "backup key out" job (HOW_WE_WORK §6).

### S03 · Garden Flat 02: mould, and a child with asthma

**Evidence**
- Knowledge entry `kne-49ac76f409fb` lists complaints in **03/2025, 01/2026 and 10/2026**:
  - The 10/2026 complaint came from Lisa Bergström with photos of the *same two spots*. She got a 15% refund.
  - A painter came on 16 Oct and a dehumidifier was placed on 21 Oct.
  - Now, 5 weeks later, the mould is back.
- The building note says *"Ground floor flats get damp in winter."* The owner says the guests cause it and will look at the walls *"in spring 2027"*.
- The listing says **"Ideal for families"**. Its rating is 4.38, the lowest in the portfolio.
- The auto-reply sent the ventilation FAQ to a family with an asthmatic child. That implies blame. Their answer: *"This is not from us."*

**Root causes**
- A structural defect is treated cosmetically, and each complaint is handled as if it were new. (P6 and P8.)
- The flat carries no health-risk flag.
- Nobody owns the decision "stop selling this flat to families until it is fixed".
- The auto-reply ignores the flat's history. (P3.)

**Ripple effects**
- **Deniz Yılmaz arrives 8 Dec with two children.** Sven Johansson (3 adults) arrives 3 Dec.
- **No free 4-person flat in Berlin tonight** (I checked all six Berlin units). So the options are a hotel, or free cancellation of the unused nights (HOW_WE_WORK §10).
- On Sunday the inhaler runs out, and in Berlin only the emergency pharmacy is open (knowledge `kne-940f5a5a1162`).

**Good at 10:00**
- Severity **High** (a child's health).
- Within 2 hours, and **before 18:00 as they asked**: apologise without blame and say we believe them (we have the history). Offer a hotel paid by Arbio, or free cancellation of the 4 remaining nights. Sophie speaks French.
- Open a unit-level incident, **"chronic mould"**, with all four complaints and their photos.
- On Monday, Jonas meets the owner. Get an independent damp assessment, then decide on a calendar block before Deniz's family arrives.
- The owner's Monday email ("guests don't air the flat") is then answered by the documented history, not by the guest.

### S04 · Balcony 21: cold shower in flat 21

**Evidence**
- An email in the shared mailbox, *"WG: Wartungsarbeiten Heizung Vorderhaus"*, is `read: false`. Its history:
  - The building management (HV Brandl) told the owners on **20 Nov**.
  - The owner forwarded it to ops@ on **Fri 27 Nov at 18:47**.
  - It announces work on Sat 08:00–16:00, with no hot water or heating in the front building.
- Building `bld-c4dd6b9eba2c`: central heating run by HV Brandl, and Arbio has no key to the boiler room.
- The knowledge entry lists **HV Brandl's weekend emergency line**.
- The auto-reply said *"let it run a minute"*, using the building FAQ. Lena wrote *"checking"*.

**Root causes**
- Outside information is not ingested. (P1.)
- It is not mapped from building to units to guests. (P6.)
- The auto-reply does not check for known events in the building. (P3.)

**Ripple effects**
- **Daniel (S02)** is in the same building and arrives tonight.
- The 16:10 notice says *"until Monday"*. Sarah leaves Sunday, so she loses two days of hot water.

**Good at 10:00**
- Tell Sarah at once: planned building work until about 16:00. Apologise and offer a gesture.
- Sophie brings a heater for the evening.
- At 16:10, escalate to Property Management. The 16:30 call will only reach a weekend recording that gives a heating company's number.
- Settle a partial refund before she checks out.

### S05 · Kanalblick Loft: five friends arrive by car

**Evidence**
1. **Late check-out did not move the cleaning.** Tomás approved a 12:30 check-out for Tobias (27 Nov, 20:10), but cleaning job 31295767 still says **11:30**. Olena arrives while the guests are inside.
   - She then cleans from 12:30 to 13:20, **50 minutes**. This loft's past cleanings took 2.5–4.5 hours.
   - The checklist says *"all ticked"*.
2. **The cleaning job does not know how many guests come next.** The unit note says *"5 guests = 5 towel sets, sofa bed made only if more than 4 guests"*. Carlos has 5 guests, Tobias had 4.
3. **The washing machine has been broken since 20 Nov.** Equipment status `out_of_order`, the part is ordered, and job 31143390 says "no date" with no owner.
   - The auto-reply answered from the **profile text** ("washing machine and dryer in the bathroom") and ignored the equipment status.
   - The listing still advertises the machine. Tim Krüger (5 adults, 6–8 Dec) will expect it too.
4. **The garage remote is in the kitchen drawer.** A guest arriving by car has to enter the flat first. The spare remote is with the building management, on weekdays only.
5. **The building door code changes on 1 Dec.** An unread email from 27 Nov gives the new code, `8124#`. The knowledge entry and the check-in step still say `4471`. The property note even says *"somebody has to update the check-in guide"*: a monthly manual task that nobody owns.

**Root causes:** P5 (changes do not spread) ×3, P2 and P3 (static text beats live status), P1 (email), P8 ("finished" is not "clean").

**Ripple effects of the door code**
- Guests in the building on 1 Dec: Carlos (until 2 Dec) and **Henrik in 1.2 (until 3 Dec)**.
- The automatic check-in messages to **Robert (sent 1 Dec), Mei (sent 2 Dec), Tim (sent 4 Dec) and Andreas Steiner** would all carry the old code.

**Good at 10:00**
- Spot the clash. Move the cleaning to 12:30 and add Ana (she works Thu–Mon, and CleanCrew works until 18:00) to make 15:00. Tell the cleaners the next booking has 5 guests.
- Correct the auto-reply's mistake before Carlos finds out: the washing machine is broken, the dryer works, and there is a laundromat 300 m away. Offer to cover the cost.
- Garage: tell him to go up first, or put the remote in key box 4.1.
- Update the door code in the knowledge entry and the check-in step. On 30 Nov, notify the guests in the building.
- Refund the garage if he cannot use it.

### S06 · Hofgarten Top 7: stay longer, come earlier

**Evidence**
- **The 03:12 smoke-detector message waited until morning.** Guest Communication's rule is *"messages wait until 07:00"*. The night phone works only by phone.
  - The auto-reply did **not** use the AI-eligible knowledge entry `kne-43feb2ed2cf0`:
    - 10-year sealed battery, **installed 2016**.
    - *"short beep every 40 s = end of life → replace detector"*.
    - *"guests may twist it off the mount, then it must be put back (law)"*.
    - *"Spare detectors: Katharina has 2 in the Vienna office."*
- **All Hofgarten detectors date from 2016.** Top 3, Top 7 and Top 12 are reaching end of life together.
- **Two conflicting requests for the same flat on the same day were handled separately:**
  - Hoffmann asked to stay until 13:00 (08:40).
  - Berger asked to come in at 09:00 (07:55).
  - Cleaning takes **3 hours** (unit note). The job is at 11:00, but at 10:20 Sauber & Co says Dario can start only at 12:00. So the flat is ready at 15:00 **whatever happens**.
- Smaller points:
  - The Hoffmann access code expires at **10:00**.
  - Berger's **40 EUR pet fee is unpaid**. Policy says it is paid by link before arrival.
  - The top bunk is for children 6 and older. The Berger daughter is 4.

**Root causes:** P7 (night), P3 (knowledge not used), P9 (conflicts not seen together), P10 (end of life predictable since 2016).

**Good at 10:00 (one timeline for the flat)**
- Hoffmann may stay **until 12:00 at no cost**, because the cleaner cannot start earlier anyway. Extend their code to 12:00. 13:00 would push Berger back an hour.
- Ask Sauber & Co to send **Mirela as well** (she works Saturdays). Two cleaners from 12:00 means the flat is ready around 13:30–14:00.
- Give Berger an honest time, a dog-friendly place to wait, the staffed luggage service at the main station, and the pet-fee link.
- Detector: tell Hoffmann now that twisting it off is allowed. Katharina (on call) brings a spare from the office and fits it before the Bergers arrive.
- Open a property task: replace all detectors from 2016.

### S07 · Hofgarten Top 3: can I stay one more week?

**Evidence**
- Top 3 is booked by **Laura Bianchi 2–6 Dec** and Laura Wolf 9–11 Dec. Arjun can stay in the same flat until 7 Dec **only if Laura Bianchi moves**.
- **Family 7 is free 1–6 Dec and has a baby cot.** Laura (S14) asked for a travel cot, which Top 3 does not have, and a high chair. Family 7 fits her better: a free upgrade in the same building, with 2 bedrooms.
- The Penthouse is free 29 Nov – 5 Dec at 10:00, but a new Airbnb booking takes it at **14:20**. Options disappear as the day goes on.
- The full stay would be 14 nights. That is under 30, so no rental addendum is needed (unit note).
- **The usual extension mistakes (HOW_WE_WORK §3):**
  - Departure cleaning job 31186268 on 30 Nov must be removed.
  - The access codes expire 30 Nov at 10:00.
  - The invoice goes to Fennwick & Doyle, and FinOps works weekdays only.
  - The price is 129/night. He will ask on Sunday whether it stays the same.

**Good:** Answer the same day. Hold Top 3. Ask Laura, in Italian, whether she would like the free upgrade to Family 7 with the cot set up. If she says yes:
- Confirm Arjun's week.
- Remove the 30 Nov cleaning.
- Extend his codes to 7 Dec.
- Send the quote *today*, since his company approves on Monday, with the price answered up front.

**Plan B:** Top 3 until 2 Dec, then Family 7 from 2 to 6 Dec, then Top 3 again from 6 to 7 Dec. That means two moves and no desk.

### S08 · Kanalblick 1.2: a double booking nobody has seen

**Evidence**
- **Mei Tanaka** (Airbnb, booked **12 Nov**) stays **4–7 Dec**. **Robert Kline** (Expedia, booked **26 Nov 22:14**) stays **3–6 Dec**. They overlap on 4–6 Dec.
- Expedia availability was not closed after the Airbnb booking: a sync gap in the channel manager.
- The daily double-booking check covers *"today and the rest of the week"* and counts only paid bookings (HOW_WE_WORK §10). Seen from Thu 26 Nov, 3 Dec is outside that window.
- The conflict is even visible in the cleaning plan: **two departure cleanings, 6 and 7 Dec, for one flat.**
- The automatic check-in messages on 1 and 2 Dec would send both parties **the same key box code, 8852**. That code has not changed since at least early November (Lucas, Nina and Henrik all got it). On top of that, the door code changes on 1 Dec.

**Root causes:** P1 (sync failure with no monitor), P9 (conflict check limited to a week), P5.

**Good:** Detect it when the booking arrives, at any distance in the future. Mei has priority because she booked first.
- **Kanalblick Loft 4.1 is free 2–6 Dec** (Carlos leaves 2 Dec, Tim arrives 6 Dec): the same building, and bigger. Hold it, then offer Robert the upgrade.
- Move the booking, fix the cleaning jobs, and send the instructions by hand with the new door code. Moved bookings can stop the automatic messages (HOW_WE_WORK §10).

### S09 · Kanalblick 1.2: internet down before an important call

**Evidence**
- Knowledge entry `kne-4ce8284acf81` (2025) still says *Vodafone Station, SSID Kanalblick-12 / Neukoelln2020*. That has been stale since the router was replaced on **15 Nov** (job 31906841). The unit data was updated (FRITZ!Box, KB12-5G). The AI-eligible knowledge entry was not, and the auto-reply used it.
- The network "Kanalblick-12" that Henrik sees is the **old SSID** from earlier check-in guides. Either the old router is still running somewhere, or another network is copying our name. Someone needs to check.
- **FRITZ!Box internet light off** means the line or provider is down, not the router. The outage is confirmed at 10:50, with a fix expected at 13:00.
- Henrik is a remote worker on a long stay in a flat marketed as "Work and Stay". HOW_WE_WORK §8 says this case is more urgent for him.
- Precedent: Nina Petrova (12 Nov, slow wifi) got **1 night refunded**.

**Good:** Before 10:00, tell him:
- The light means the line, not the router.
- Use his phone's hotspot for the 11:00 call.
- We will cover mobile data or a co-working day pass.

Then:
- At 10:50, update him with the ETA. At 13:15, confirm it works.
- Offer compensation **before** he asks on Sunday.
- Fix the knowledge entry. Consider an LTE backup router for work-and-stay flats.

### S10 · Hofgarten Penthouse: the neighbours called the police

**Evidence**
- The unit note says *"Party risk!!"*. There were 2 complaints in 2026 (June and 2 Nov), **both after 4-adult leisure groups** (Tom Hartley in June, Alessandro Ferri in Oct/Nov).
- Owner rules (`kne-8ec212f630fe`): max 4 guests, **no visitors after 22:00**.
- The terrace is closed November to March, **but the terrace door is not locked**. The owner asked in June for the speakers to be removed. They are still there.
- On **26 Nov at 14:00** Rhys asked *"Can we invite a few friends for dinner on Friday?"*. The auto-reply answered **"Of course!"**
- House rules: complaints go to the owner, and after the 3rd a formal warning (Abmahnung) is possible. The building management's email (09:41) is unread.
- Next bookings: Thijs Visser 5–8 Dec (4 adults) and Natalia Nowicki 11–14 Dec (4 adults).

**Root causes:** P3 (the auto-reply allowed a party in a flagged flat), P10 (known prevention steps never done), P6 (risk lives on the flat, not in the conversation).

**Good at 10:00**
- **Before their last night**, send Rhys a firm, friendly message: at most 4 people in the flat, no visitors after 22:00, the terrace is closed, and what happens otherwise.
- Katharina calls the owner **before** the owner hears it from the building management (before 13:00).
- The copilot drafts a factual statement for the building management, due Monday.
- If there is a complaint at 22:30, call the guest at once and send whoever is on call.
- After check-out: a damage report with photos, and a claim through Booking.com (there is no deposit).
- Prevention: lock the terrace door in winter, remove the speakers, ask risky groups to accept the house rules before arrival, and consider a privacy-safe noise sensor that measures decibels only.

### S11 · Stadtbahn Studio: bites in the bed

**Evidence**
- On **19 Nov**, Felipe wrote: *"bed sheets feel itchy, I have some red spots"*. The answer was *"different detergent"*. **That was the early warning.** Thijs Bakker and Chloé stayed afterwards.
- The mattress (2021) and the bed linen belong to the owner.
- Owner rules (`kne-5a470477d5d1`):
  - Call him before anyone enters.
  - He had a bad experience with pest control in 2023.
  - He chooses the company himself.
  - He lives in Top 9 of the same building.
- Pest control: first visit Wed 2 Dec, the second about 14 days later.
- **The same cleaners (Dario, Mirela) also clean the Hofgarten flats**, so the bugs could spread. Dario is scheduled here at 10:30 on 29 Nov.
- **Mateusz arrives Sun 29 Nov at 11:00, and the key kiosk is closed on Sundays.** The knowledge entry says *"owner hands over, or Stefan"*, but Stefan cannot be reached at weekends. His check-in message, already sent, points him to the kiosk.

**Ripple effects**
- Four future stays are affected: Mateusz (non-refundable), Pablo Sánchez (4–6 Dec), Lea Richter (9–11 Dec) and Lea Becker (13–16 Dec).
- **Trade-off:** the Penthouse could take Mateusz *only if it is held before the 14:20 booking*. That would cost about 600 EUR of Penthouse revenue for a 72 EUR/night guest. A hotel is probably cheaper. The system should show this choice; a person makes it.

**Good**
- When the photos arrive at 10:30, open an incident: block the flat until it is treated and cleared, across every channel.
- Katharina calls Herr Lechner *before* he calls at 15:40, and lets him choose the company.
- Chloé: apologise, reimburse the 148 EUR hotel, and refund the last night. Tell her to hot-wash her clothes and check her luggage.
- Postpone Dario's cleaning.
- Tell Mateusz *today* and move him. Contact the other three future guests.

### S12 · Owen: an old promise

**Evidence**
- On 12 Nov Tomás wrote *"my colleagues from Guest Experience will get in touch with you about a gesture after your stay"*. No task was created and nobody followed up.
- Guest Experience works Monday to Friday. **Today is the last day of Airbnb's review window** (14 days after the 14 Nov check-out).
- He asks for 40%, about 234 EUR of the 585 EUR total.
- Rules: the threat of a review does not change the amount. Guest Communication decides within limits, and above them Guest Experience approves, but Guest Experience is not working on Saturday.
- Precedents in the data: 15% for mould (Lisa), 1 night for wifi (Nina), 20 EUR for a dirty flat (Lucas).

**Root cause:** P4. Promises are free text, not tracked items. It is also P6: this is the same boiler as S01.

**Good:** Answer **this morning**. Own the broken promise in plain words. Make an offer that matches the precedents (for example one night, about 121 EUR, roughly 25%), and say why. Link the case to the boiler incident.

### S13 · Balcony 21: can I bring my dog?

**Evidence**
- The unit allows no pets (`maxPetsAllowed: 0`). The unit note, FAQ and house manual all say *no pets in the whole Lindenhof, by the owner's lease*.
- The **Booking.com listing says "pets on request"**: channel content out of sync with the unit data.
- Her cancellation policy is free until 7 days before arrival, so free cancellation **ended 26 Nov**. She asks on 28 Nov. She has paid nothing yet.
- No Berlin flat allows pets.

**Good:** Answer in German today: no dogs, because of the owner's rule. Apologise for the listing, and **waive the cancellation fee because our listing was wrong**. Central Ops fixes the Booking.com pet setting, and the system checks every listing against the unit data.

### S14 · Hofgarten Top 3: questions in Italian

**Evidence**
- Nobody in Guest Communication speaks Italian. Nadia (FinOps) does, on weekdays.
- Top 3 lists no cot and no high chair. **Family 7, in the same building, has a baby cot.**
- Knowledge says: *"cleaner sets it up only if it is in the booking notes."*
- Hofgarten has **no parking data at all** (`parking: null`). That is a knowledge gap.
- She arrives at 22:30, later 01:00. Self check-in works (the code is valid from 15:00, the lock battery is at 72%), but it is after Guest Communication's shift.

**Good:** Answer in Italian today (machine translation, checked by a person).
- Either create a job for the cleaner to bring the cot from Top 7 to Top 3 on 2 Dec, or offer the upgrade to Family 7 (linked to S07).
- Look up the nearest public garage and add it to the knowledge base.
- Confirm the late arrival and give her the night number.

---

## 2. Time bombs the situations do not mention

These are all derivable from the data at 10:00. A good system finds them *before* a guest does.

| # | Time bomb | When it goes off | Who is hit | Detector rule |
|---|---|---|---|---|
| T1 | Kanalblick door code changes to `8124#` (unread email) | Tue 1 Dec 00:00 | Carlos, **Henrik**, plus check-in messages to Robert, Mei, Tim, A. Steiner | Email parsed as "access change", then every stay and outgoing message that crosses the date |
| T2 | Mateusz arrives **Sunday**, the kiosk is closed, Stefan is unreachable, and the flat has bed bugs anyway | Sun 29 Nov 11:00 | Mateusz | Key handover method × opening hours × arrival day |
| T3 | All Hofgarten smoke detectors installed 2016 with 10-year batteries | Now, one by one | Top 3, Top 7, Top 12 guests | Equipment install date + lifetime |
| T4 | Studio 11 backup key: `2580` vs `1937` | First lock failure (tonight) | Daniel | Two sources disagree on the same fact |
| T5 | Studio 11 lock battery at 9% (the radar would also list Top 12 at 38% and Loft 31 at 47%) | Tonight | Daniel, then Andreas Gruber (1 Dec) | Battery under threshold and arrival within 48 h |
| T6 | Double booking in Kanalblick 1.2 | Fri 4 Dec 15:20 | Robert and Mei | Overlap check over all future dates |
| T7 | Loft 31 repair must hold before the next arrival | Tue 1 Dec 15:00 | Hannah Fischer | Open incident on a flat with an arrival inside its ETA |
| T8 | Garden Flat 02 mould | Tue 8 Dec | Deniz family (2 kids) | Chronic incident and vulnerable guests booked |
| T9 | Stadtbahn Studio blocked for at least 2.5 weeks | 29 Nov – about 16 Dec | 4 future stays | Unit blocked, then list every stay that overlaps |
| T10 | Arjun's departure cleaning on 30 Nov is still planned (if he extends) | Mon 30 Nov 11:00 | Arjun (cleaner walks in) | Extension, then dependent jobs and codes |
| T11 | Kanalblick key box codes never change (8852, 3307) | Any time | Security of every stay | Same code across stays older than N days |
| T12 | The Penthouse terrace door is open in winter and the speakers are still there | Each weekend | Neighbours, owner | Open prevention tasks on high-risk flats |
| T13 | Kanalblick Loft washing machine is still advertised | 6 Dec | Tim Krüger (5 adults) | Equipment `out_of_order` while the listing or auto-reply still mentions it |
| T14 | Berger pet fee unpaid | Today | Berger | Fee status before arrival |
| T15 | The "Kanalblick-12" network: an old router, or someone copying our network name | Unknown | 1.2 guests | Guest reports an SSID that is not the unit's current one |

---

## 3. Root causes across all situations

| ID | Failure pattern | What it looks like in the data |
|---|---|---|
| **P1** | **Signals stuck outside the systems** | Unread emails (maintenance, door code), a boiler offer read but not acted on, technician advice inside job notes, a channel-sync failure with no monitor |
| **P2** | **Sources of truth disagree or are stale** | Wifi knowledge vs unit data. Backup code in the note vs knowledge. Equipment status vs profile text. Channel listing (pets) vs unit rule |
| **P3** | **The auto-reply answers from static text, blind to live state and risk** | "Yes there's a washing machine", "Of course!" to a party, "let the water run", "air the bathroom" to a family whose flat has had mould four times, "arrive any time" with a 9% battery |
| **P4** | **Promises without owners** | Owen's gesture, "a technician is being organised", "we are checking" |
| **P5** | **Changes do not spread** | Late check-out ↛ cleaning, extension ↛ cleaning or codes, new door code ↛ check-in guide, broken machine ↛ listing |
| **P6** | **Wrong scope: tickets per conversation, problems per asset** | Boiler (Owen, Anna, Hannah), mould (4 complaints), bed bugs (Felipe, Chloé, 4 future stays), building heating (Sarah, Daniel), door code (all Kanalblick guests) |
| **P7** | **Blind to time and who is available** | Messages wait until 07:00, a 23:40 arrival after the shift, no weekend approver, Sunday kiosk, Sunday shops, owner out of office |
| **P8** | **"Finished" is not "fixed"** | Electrode cleaned, then failed again; mould painted, then back; cleaning "all ticked" in 50 minutes |
| **P9** | **Competing demands on one flat never seen together** | Hoffmann vs Berger, Arjun vs Laura, relocation needs vs the 14:20 Penthouse booking, Robert vs Mei |
| **P10** | **No preventive horizon** | Lock batteries, detectors from 2016, boiler from 2009, terrace door, speakers |

| | P1 | P2 | P3 | P4 | P5 | P6 | P7 | P8 | P9 | P10 |
|---|---|---|---|---|---|---|---|---|---|---|
| S01 heating | ● | | | ● | | ● | ● | ● | | ● |
| S02 late arrival | ● | ● | ● | | | ● | ● | | | ● |
| S03 mould | | | ● | ● | | ● | | ● | | |
| S04 cold shower | ● | | ● | ● | | ● | ● | | | |
| S05 car group | ● | ● | ● | | ● | ● | | ● | ● | |
| S06 Top 7 | | | ● | | ● | | ● | | ● | ● |
| S07 extension | | | | | ● | | ● | | ● | |
| S08 double booking | ● | | | | ● | | ● | | ● | |
| S09 internet | ● | ● | ● | | ● | | | | | |
| S10 noise | ● | | ● | | | ● | ● | | | ● |
| S11 bed bugs | ● | | | | ● | ● | ● | | ● | |
| S12 old promise | | | | ● | | ● | ● | | | |
| S13 dog | | ● | | | ● | | | | | |
| S14 Italian | | ● | | | | | ● | | | |

**What this means for the design:** the hard part is not understanding the guest's message, which today's auto-reply mostly does. The hard part is **keeping one connected, current picture of the world and acting on how things depend on each other.** So the foundation of the proposal is a *Case Graph*, not a chatbot.

---

## 4. The proposal

### 4.0 Foundation: the Case Graph (ontology, playbooks, truth layer)

```mermaid
flowchart LR
  subgraph Signals["Signals (event stream)"]
    GM[Guest messages / calls]
    DEV[Lock & device events]
    EM[Ops mailbox emails]
    JOB[Cleaning & repair job updates]
    BK[New bookings / changes]
    EXT[Provider status pages, timers]
  end
  Signals --> ING[Ingest + classify + link<br/>LLM extraction → structured]
  ING --> GRAPH[(Case Graph)]
  TRUTH[Truth layer<br/>facts + source + freshness] <--> GRAPH
  PB[Playbooks / ontology<br/>YAML rules] --> ENGINE[Rules & ripple engine]
  GRAPH <--> ENGINE
  ENGINE --> L1[L1 Front Desk Agent<br/>chat + voice]
  ENGINE --> L2[L2 Copilot<br/>for Guest Comm]
  ENGINE --> L3[L3 Ops Board<br/>tickets, radar, handover]
  L1 -- escalation brief --> L2
  L2 -- actions, decisions --> GRAPH
  L1 -- actions --> GRAPH
  L3 -- task updates --> GRAPH
```

**Core objects** (these sit on top of the data-pack entities):

| Object | Scope | Example from today |
|---|---|---|
| **Asset** (City › Property › Building › Unit › Equipment/Device), with inheritance and contacts (owner, building management, technician) | physical | `bld-c4dd6b9eba2c` front building, central heating run by HV Brandl |
| **Stay** (Reservation + Guest, with *context flags*: infant/child, health need, remote worker, late arrival, business invoice, language) | one reservation | Anna: toddler · Moreau: asthma · Henrik: remote worker |
| **Signal**: anything that happens, timestamped and linked to assets or stays | event | email 27 Nov 18:47, `lock not reachable` 23:46 |
| **Incident**: a *root problem on an asset*, with ETA, status and affected window | unit / building / property / portfolio | "Front building heating outage (HV Brandl)", "Kanalblick door code Dec", "Bed bugs Stadtbahn" |
| **Guest Case**: one stay's experience of an incident or request. Guest Communication owns it | reservation | "Sarah: no hot water since 08:15" |
| **Task**: a team work item with owner, due time, dependencies and a **verification step** | team | "Sophie: change Studio 11 batteries before 20:00, photo of keypad green" |
| **Commitment**: anything *we told someone* we would do, with a due time | case | "Guest Experience contacts Owen about a gesture" (12 Nov), which would have been overdue 19 Nov |
| **Decision**: needs an approver, with a **fallback approver** when the first is unavailable | case / incident | "Weekend call-out > 300 EUR: owner unreachable → Property Management on call" |
| **Fact**: value, source, timestamp, confidence | any | backup code = {2580 from unit note, 1937 from knowledge entry} → **conflict** |

**Linking rule:** an Incident has an asset and a time window. Every Stay that **overlaps** that asset and window gets a linked Guest Case, now and in the future. That one rule finds Daniel for the front-building outage, Hannah for the boiler, the Deniz family for the mould, and the four future guests for the bed bugs.

**Severity model.** Severity is not one label. It is scored on several dimensions and then adjusted by context:
- **Dimensions:** Safety → Health → Habitability (heat, hot water, water, power, access, sleep) → Work-critical → Comfort → Information.
- **Context adjusts it up:** vulnerable guests, night, cold weather, how long it lasts, how many stays are affected.
- **It maps to the response times in HOW_WE_WORK:** Urgent = at once, High = 2 h, Medium = same working day, Low = 24 h.
- **Example:** S01 is Habitability × toddler × weekend × cold = **Urgent**. S13 is Information = **Medium**, but it has a hidden deadline (the cancellation policy).

**Playbooks** are the "knowledge in people's heads", written down as data. Each category has triggers, scope rules, steps the guest can do, team actions, decision gates, a communication rhythm, compensation guidance and closure criteria. Example:

```yaml
playbook: no_heat_or_hot_water
triggers: [intent: heating_issue, intent: hot_water_issue, device: boiler_error]
scope_rule:
  - if: unit.technical.heating contains "central heating of the building"
    then: building_incident        # front building → check building events FIRST
  - else: unit_incident            # back building Gastherme
first_checks:
  - known_building_events(asset)   # → would have found the HV Brandl email (S04)
  - incident_history(asset, 90d)   # → would have found F.28 on 11 Nov (S01)
guest_can_do:
  - {step: "Reset boiler once (flame button, 3 s)", max_attempts: 1, source: kne-0c2424dac83b}
severity:
  base: high
  raise_to_urgent_if: [guest.has_child_under_3, outside_temp < 5, night, duration > 4h]
actions:
  - {team: guest_comm, do: first_message_with_plan, sla: 5m}
  - {team: property_management, do: book_technician, sla: 60m, prefer: on_call}
  - {team: property_management, do: deliver_heaters, qty: rooms - heaters_in_unit,
     note: "Berlin shops closed Sundays → buy Saturday"}
decision_gates:
  - when: estimated_cost > owner.approval_threshold        # 300 EUR Lindenhof
    approver: owner
    fallback_if_unavailable: pm_on_call                     # documented emergency override
    allow_fallback_if: severity == urgent
  - when: no_fix_before: "+12h" and severity >= high
    offer: [relocation(same_building_first), hotel(max: city.hotel_cap)]
guest_comms:
  cadence: "every 60 min until a plan exists, then at each milestone"
  never: ["promise technician times not confirmed", "blame the guest"]
compensation: matrix(habitability, duration_nights, vulnerability)   # precedents attached
closure:
  require: [fix_verified_by: technician_note_and_guest_confirmation, guest_informed]
  watch: {recurrence_window: 90d, on_repeat: open_chronic_incident + owner_decision(replace)}
```

About eight playbooks cover all 14 situations:
- heat and water
- access
- equipment
- cleanliness
- pests and health
- noise and house rules
- stay changes (late check-out, early check-in, extension, move)
- requests (cot, parking, pets)

Plus property-level ones: building outage, code change, preventive maintenance.

**Truth layer.** Every fact keeps all its sources, with timestamps. Rules decide which source wins:
- live equipment status beats profile text;
- unit data beats an older knowledge entry;
- the owner rule beats the channel listing.

When sources truly conflict (backup code 2580 vs 1937), **automation stops for that fact**. The system creates a "data debt" task to verify it physically, and L1 escalates instead of guessing.

**Ingestion.** An LLM turns unstructured signals into structured events linked to assets. Examples:
- The email "Wartungsarbeiten Heizung Vorderhaus, Lindenhofer Str. 38" becomes `building_outage(bld-c4dd6b9eba2c, heating+hot_water, 2026-11-28 08:00–16:00)`.
- A technician note saying "we recommend replacing" becomes a **Decision** with an owner.
- The guest's "itchy, red spots" maps to `possible_pests`, so a weak signal still gets a closer look.

---

### 4.1 Layer 1: Front Desk Agent (chat and voice)

**Goal:** solve the case end to end where it is safe. Where it is not, hand over with everything already prepared.

**Principles**
1. **Check live state before every answer.** That means equipment status, open incidents on the unit, building and property, device health, the cleaning plan and the calendar.
2. **Safety first, at any hour.** Children, health, smoke or gas, someone locked out at night: the agent calls the night phone and does not wait for 07:00.
3. **Never guess when sources conflict.** Escalate with the conflict named.
4. **Every reply holds the plan and the time of the next update.** "We're checking" on its own is not allowed.
5. **Speak the guest's language.** Italian, German, Spanish and French are handled natively. The internal record stays in English.

**Actions it can take** (tools with guardrails), by autonomy level:

| Level | What | Examples |
|---|---|---|
| **A0 Inform** | Answer from resolved facts | Wifi, check-out time, pharmacy on Sunday |
| **A1 Act within rules** | Do it, log it, tell the team | Send the backup code when presence is verified. Allow a late check-out *if* the cleaning plan allows it, and move cleaning and code together. Create repair jobs. Send payment links. Give gestures under the auto-limit. Plan follow-ups |
| **A2 Propose, a person approves in one click (L2)** | Prepare everything and wait | Hotel, relocation, compensation above the limit, an extension that needs another booking moved |
| **A3 Person only** | Hand over with a brief | Disputes, owners, police or noise conflicts, emotional escalation |

**What it does in today's cases**
- **Daniel, 23:46 (voice):** The night line answers immediately. *"I can see you're at the door of Studio 11 and the lock isn't responding. The backup key is in the key box in the bike room on the left side of the courtyard. The code is … Tell me when you're in."* Because his phone is at 8%, it also sends the code by SMS. It stays on the line until he says he is in, then opens a "backup key out" task. It also tells him there is a heater and that building maintenance is going on.
- **Hoffmann, 03:12:** *"A short beep every ~40 s means the detector has reached end of life. You're allowed to twist it off the ceiling mount; please leave it on the table. We'll replace it this morning."* It opens a task for Katharina (spare in the office) due before the next arrival.
- **Carlos, 08:55:** *"The washing machine is currently out of order (a part is on order); the dryer works. The nearest laundromat is 300 m away; we'll cover the cost. With a car: park briefly, the garage remote is in the kitchen drawer."* That is honest *before* he arrives.
- **Sarah, 08:15:** *"The building management is doing planned work on the central heating today until about 16:00. Hot water and heating are off in the whole front building. Sorry we didn't tell you earlier."*
- **Henrik, 09:20:** *"If the Internet light on the FRITZ!Box stays off, the line is down, not the router. Please use your phone hotspot for your 11:00 call; we'll reimburse mobile data. We're checking with the provider and will update you by 10:45."*
- **Rhys, 26 Nov:** The agent sees the flat is flagged as a party risk and has a visitor rule, so it does **not** say "Of course!". *"Dinner is fine within the house rules: max 4 people in the apartment, no visitors after 22:00, terrace closed in winter."*
- **Julia:** It answers in German, explains the owner's rule, offers a fee-free cancellation (A2, because the listing was wrong), and flags the listing.

**Proactive messages:** the agent writes to guests *before* they notice a problem. That means Daniel, Sarah, Carlos, Henrik, Rhys, Mateusz, Laura and, on 30 Nov, every Kanalblick guest about the door code.

**Guardrails:**
- No money above the auto-limit.
- No technician dates that are not confirmed.
- No "air the room" advice when the flat has an open chronic incident.
- Never tell a guest about another guest.
- Confirm the guest understood before closing.

---

### 4.2 Layer 2: Copilot for the person who takes over

**Goal:** the person who steps in understands the case in 30 seconds, never forgets a promise, and runs the playbook in a few clicks.

**Copilot panel (beside the conversation)**

```
┌ CASE · Loft 31 · Anna Zielińska · URGENT (toddler · 15 °C · no hot water · weekend) ┐
│ Brief: F.28 since night, reset failed 08:31. Lena promised technician 09:04.        │
│ ⚠ Same boiler failed 11 Nov (Owen) → "replace" recommended; offer 4,380 € unread    │
│   since 26 Nov.  Next guest: Hannah Fischer Tue 1 Dec 15:00.                         │
├ WHO IS REACHABLE NOW ───────────────────────────────────────────────────────────────┤
│ Sophie (PM on call, car)  ✔   Kowalczyk weekend: 180 € + h  ✔   Owner: OOO till Mon ✖│
│ Guest Experience: Mon      ✖   → compensation within GC limits / weekend authority   │
├ NEXT BEST ACTIONS ──────────────────────────────────────────────────────────────────┤
│ [Call Kowalczyk – script]  [Approve weekend call-out (owner OOO → PM override)]      │
│ [Sophie: 2 heaters today (Sun shops closed)]  [Hold hotel family room Sat+Sun]       │
├ DRAFT REPLY (EN) ───────────────────────────────────────────────────────────────────┤
│ "Hi Anna, a technician is booked … two more heaters arrive by 13:00 … if it can't    │
│  be fixed today we have a hotel ready for you … next update by 12:00."               │
│  ⓘ Promise detected: "next update by 12:00" → commitment created (owner: you)        │
├ COMPENSATION HELPER ─ precedents: 15 % (mould), 1 night (wifi) · limit: GC ≤ X ─────┤
└─────────────────────────────────────────────────────────────────────────────────────┘
```

**Features**
- **Case brief:** a 5-line summary, a timeline, what has been tried, and facts with their sources. Conflicts are marked in red.
- **Linked context:** the incident, other affected guests, the unit's history (*"4th mould complaint"*), and earlier promises to this guest.
- **Who is reachable now:** built from `people.json` availability, so it shows who you can actually call.
- **Next-best actions** from the playbook, each runnable in one click. They write tasks, jobs, code changes and decisions into the graph.
- **Draft replies** in the guest's language, with a translation for the agent. A tone check flags blame, promises with no owner, or technician dates.
- **Promise capture:** every "we will …" in a draft becomes a **Commitment** with an owner and a due time, and it shows on the Ops Board. *This alone fixes S12.*
- **Compensation helper:** a severity × duration × vulnerability matrix, precedents from past cases, the agent's limit, and the right approver (with a weekend fallback). It notes that "a threat of a bad review does not change the amount".
- **Conflict view** for competing requests on one flat (S06, S07): a one-day timeline of check-out, cleaner slot and check-in. It suggests *"Hoffmann until 12:00 (free), add Mirela → Berger at ~13:30"*.
- **Relocation finder:** the availability matrix with fit scoring (capacity, beds, cot, desk, pets, same building first) and **expiring options** (*"the Penthouse is free until a pending booking lands"*).
- **Live call assist:** a transcript, a checklist (*"ask: beep every 40 s?"*), and warnings (*"don't promise a date"*).
- **Shift handover:** at 15:00 and 23:00 it writes the note automatically: open cases, the next step on each, and expected events (*"Daniel arrives ~23:40, lock risk, verified backup code: …"*).

---

### 4.3 Layer 3: Ops Board (ticketing and orchestration)

**Goal:** it is always obvious **who has the next move**. Tickets change themselves when the world changes, and nothing closes until it is really fixed.

**Three ticket levels**

```
INCIDENT  Front-building central heating outage (HV Brandl)  · building · owner: PM Berlin · ETA Mon
 ├─ GUEST CASE  Sarah Whitfield (in house, leaves Sun)       · owner: Guest Comm · ball: us
 │    ├─ TASK  Heater to flat 21           · Sophie · due 12:00 · verify: photo
 │    └─ TASK  Partial refund before c/o   · Guest Comm · due Sun 10:00
 ├─ GUEST CASE  Daniel Okafor (arrives 23:40)                · owner: Guest Comm · ball: us
 │    └─ TASK  Heater + lock batteries     · Sophie · due 20:00
 └─ TASK  Call HV emergency line / chase  · PM on call · every 4 h until a plan exists
```

**Ownership and escalation**
- Guest Communication always owns the Guest Case (the HOW_WE_WORK rule). The city's Property Management team owns the Incident. Tasks are owned by teams.
- A **"ball in court"** marker on every item shows who must move next: us, guest, cleaner, technician, owner or building management. It also shows **how long they have had it**.
- **Response-time timers by severity.** Escalation knows who is available: if a team is off, it goes to the person on call; if the approver is off, to the fallback approver; at night, the night phone gets a call.

**Event reactions** (each signal re-checks every linked ticket):

| Event | Automatic ticket change |
|---|---|
| 10:20 Sauber & Co: Dario starts at 12:00 | Top 7 timeline recalculated. Ready time moves to 15:00. Hoffmann can stay until 12:00 at no cost. The Berger guest case gets a new honest time |
| 14:20 new Penthouse booking | Relocation options for Mateusz recalculated. The Penthouse option is gone, so the hotel option comes up |
| 16:10 notice says "heating back Monday" | The incident's ETA becomes Monday. Every linked guest case gets a guest update and a compensation task |
| 16:45 technician: "part Monday, no temporary fix" | The repair task is due Mon 08:00. The Anna case hits the "no fix within 12 h" gate, so the hotel or move decision comes up. The boiler-replacement Decision gets evidence attached |
| 18:30 lock battery critical | Task for the person on call. The arrival case is raised to High |
| 13:20 cleaning "Finished" in 50 min (median for this loft ~3 h 40) | A quality-check task with a photo checklist, before the guest arrives |
| 12:00 Chloé books a hotel | A reimbursement task with the amount, routed for approval. The incident's affected stays get notices |

**Ripple engine** (dependency rules written as code):
- Check-out time ↔ cleaning slot ↔ next check-in ↔ access-code validity.
- Extension or move → remove or add departure cleanings, change codes, check the invoice target, resend instructions by hand.
- Unit blocked → every overlapping stay gets a relocation task, the calendar is blocked on all channels, and cleanings are cancelled.
- Building code change → update the knowledge entry and check-in step, notify guests in the building, and check the next outgoing messages.
- Equipment out of order → the listing and the auto-reply drop it, the guest is told, and a repair job with an owner and due date is created.

**Risk radar** (runs all the time and in a morning sweep):
- Battery under a threshold with an arrival within 48 h.
- Equipment past its lifetime.
- Overlaps across all future dates, paid or not.
- Clashes between check-out and cleaning.
- Arrivals outside key-handover hours.
- Code changes coming up.
- Listing vs unit-data mismatches.
- Unread emails that mention our addresses.
- Commitments close to their due time, and platform deadlines such as review windows.
- Chronic flats with vulnerable guests booked.
- High-risk flats (party) with group bookings.

**"Done" means verified:**
- A case closes only when the fix is **verified** (technician note plus guest confirmation, or device data such as the battery back above 90%) **and** the guest has been told.
- A job set to "finished" is not enough.
- After closing, a **90-day watch for repeats** reopens the work as a chronic incident with an owner decision.

**Views**
- **Today board** by city and severity.
- **Unit timeline:** stays, jobs, incidents and device data on one line. This is where S06 and S08 become obvious.
- **Team queues.**
- **Owner and building-management log.**
- **Night handover.**
- A **guest status card**: a short, guest-safe view, for example *"Technician booked Mon 08:00 · Hotel tonight confirmed · Next update 14:00"*.

---

### 4.4 Replaying Saturday with the system

| Time | Event | System response (layer) |
|---|---|---|
| 07:00 | Morning sweep | Radar finds T1–T15. Tasks: Sophie (Studio 11 batteries, heaters), Katharina (detector spare), Central Ops (door code, double booking, listing fix). (L3) |
| 07:55 / 08:40 | Berger early / Hoffmann late requests | Combined into one Top 7 timeline. The copilot suggests 12:00 plus a second cleaner. (L2) |
| 08:15 | Sarah: cold shower | Ingested HV email found, so an honest answer goes out at once. (L1) |
| 08:52 | Henrik: internet down | Diagnosis "line, not router", hotspot advice, ETA promise. (L1) |
| 08:55 | Carlos: washing machine? | Truthful answer from equipment status, plus a laundromat. The cleaning clash for the loft is flagged. (L1, L3) |
| 09:15 | Chloé: bed bugs | Incident: block the flat, 4 future stays affected, call the owner first, hold Dario's cleaning. (L3, L2) |
| 09:30 | Moreau: mould | Chronic incident (4th complaint). No blame. Hotel or cancellation offered before 18:00. (L2) |
| 10:00 | Owen | Commitment overdue since 19 Nov, review deadline today. First thing in the copilot queue. (L2) |
| 10:20 | Dario starts 12:00 | Timeline recalculated, Mirela asked, Bergers told. (L3, L1) |
| 11:00 | Rhys | House-rules message already sent this morning. The copilot drafts the reply. (L1, L2) |
| 14:20 | Penthouse booking | Relocation options recalculated. (L3) |
| 16:10 | "Heating back Monday" | Incident ETA Monday, guests updated, compensation tasks created. (L3, L1) |
| 18:30 | Battery critical | Already fixed at 11:00 (Sophie), so no action is needed. (L3) |
| 23:00 | Shift change | Handover note to Marek. (L2) |
| 23:46 | Keypad unreachable (if batteries had not been changed) | Presence verified, backup code sent, agent stays until he is inside. (L1) |

---

## 5. Hackathon build plan

**Must-have (the demo backbone)**
1. **Data loader and graph:** read all JSON files and resolve inheritance (city › property › building › unit).
2. **Event replayer:** take the events from `situations.json` on a clock. "If" events fire only when the system did, or did not, do the action that triggers them. This is the evaluation harness and the demo at the same time.
3. **Truth layer and risk radar** (pure rules). It finds the time bombs in section 2 at 10:00. *This is the cheapest wow moment.*
4. **Playbooks in YAML** for 5–6 categories, and an engine that turns signals into Incident → Guest Case → Task.
5. **Ripple rules:** check-out ↔ cleaning, extension, unit block, code change.
6. **Three screens:** guest chat (L1), copilot panel (L2), Ops Board with unit timeline and replay slider (L3).

**LLM use (Claude API)**
- `claude-opus-5-5` for understanding messages, parsing emails into structured events (structured outputs), writing briefs and drafting multilingual replies.
- Tool use for the L1 actions, behind the autonomy guardrails.
- Put the stable ontology and playbook prompt first and cache it.
- A cheaper model such as `claude-haiku-5-5` can do bulk triage and classification if volume matters later.

**What to fake:** phone calls (simulated voice transcript), payments and refunds (log entries), technician and owner replies (they come from the replay events).

**Demo script (about 4 minutes)**
1. 10:00 snapshot. The radar shows *"15 problems your team doesn't know about yet"*, including the door code for every Kanalblick guest and the Sunday kiosk.
2. Play events. Top 7 is solved on one timeline, with an honest ready time for the Bergers.
3. Night: Daniel at the door. The agent checks presence and sends the backup code.
4. Owen: the overdue promise surfaces in the morning, and the review never happens.
5. Kanalblick 1.2: the double booking is caught and solved with the same-building upgrade.

**Metrics to show:**
- Time to first *meaningful* reply.
- Share of cases solved without a person.
- Problems caught before the guest noticed.
- Overdue commitments (target: 0).
- Cases reopened within 90 days.

---

## 6. Questions for the mentors

1. What are the real compensation limits for Guest Communication vs Guest Experience? Is there a weekend approver?
2. Is there emergency spending authority when the owner cannot be reached (S01: over 300 EUR, owner out of office)?
3. May an automated agent send backup key codes if device events prove the guest is physically there?
4. Who decides to block a flat for health reasons (mould, bed bugs) against the owner's wishes?
5. Is the channel manager's sync status visible anywhere, for example via an API or logs?
6. Would noise sensors (decibels only) be acceptable for high-risk flats?
7. How do you handle a guest who threatens a review, given Airbnb's own policy on that?
8. Which building managements have weekend emergency lines, and where should they live in the data?
