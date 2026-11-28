# Arbio situations, case by case

The scenario dataset starts at **28 November 2026, 10:00 Europe/Berlin**. It uses the 14 source situations, 20 involved bookings and their conversations, 27 relevant source jobs, and all 73 possible events. Open cases and work at the snapshot are stored in Relay. Possible case tracks and conditional events remain linked scenario inputs.

A **case** follows one guest request on one booking. An **incident** has a reservation, unit, or building scope and can affect several stays. A **task** represents work owned by a team. A **decision** records the proposed approval or outcome to review. Calendar, payment, access, and health-sensitive decisions remain human actions. Possible events and proposed decisions do not update live bookings, send messages, or move money.

See [the Arbio source pack](https://github.com/Namainchick/arbio-bbh-2026) for original evidence. The names and references below belong to that synthetic dataset.

## S01 · The heating stops on a cold Saturday

**Reservations and roles**

- Anna Zielińska (`rsv-3eeb36b503f1`): Current guest. Stay 2026-11-26 to 2026-12-01.
- Hannah Fischer (`rsv-ab1caa1e96cf`): Next arrival at risk. Stay 2026-12-01 to 2026-12-04.

**Incident scope and case tracks**

- Loft 31 boiler repeatedly faults · unit scope · at the snapshot. Open case “The heating stops on a cold Saturday” (urgent priority).
- Temporary accommodation and compensation · reservation scope · possible. Handled as internal operational work.

**What changes and what closes**

- Anna’s guest case is urgent and belongs to her reservation. The boiler fault belongs to Loft 31 and remains open if she moves. The next booked stay is a potential impact, not a second complaint.
- Keep the prior reset, temporary heater and repeat fault in the conversation. The vendor quote, owner out-of-office message and ignition-electrode finding are conditional. Store a proposed €180 callout separately from any authorization or actual work.
- A decision to relocate or reimburse needs separate approval. Close the guest case after confirming the housing outcome with Anna. Close the unit incident after repair and testing.

**Work, decisions, and dependencies**

- Local team · Confirm technician availability and keep Anna updated (task).
- Local team · Review weekend visit and owner approval (possible decision).
- Central Ops · Review a move or short-term hotel (possible decision).
- Local team · Verify heat and hot water after repair (possible task). Follows “Confirm technician availability and keep Anna updated”.

**Related situations**

- S12 · Same apartment and reported F.28 symptom. Compare the earlier repair evidence before declaring a shared cause.

## S02 · A late arrival at the studio

**Reservations and roles**

- Daniel Okafor (`rsv-198d6c3f0eda`): Late arriving guest. Stay 2026-11-28 to 2026-12-01.

**Incident scope and case tracks**

- Studio 11 apartment lock failure · unit scope · possible. Possible case “Daniel cannot enter Studio 11” (urgent priority).
- Recover the backup key after entry · unit scope · possible. Handled as internal operational work.

**What changes and what closes**

- The late arrival was already answered at 10:00, so the lockout is a possible case. Gate, building door and apartment door are three device observations. Success on the first two does not establish entry into the apartment.
- A critical battery event is unit/device work even before a guest report. Once Daniel reports being stuck, hand off urgently to the night phone with exact entry progress. Keep backup access details in the verified channel.
- Guest confirmation of entry and repair of the lock are independent. A borrowed backup key opens a return task. A subsequent heating report is a different issue with S04 as a candidate relation.

**Work, decisions, and dependencies**

- Local team · Escalate apartment-lock battery warning to on-call staff (possible task).
- Guest care · Night phone verifies arrival and checks authorized access options (possible task).
- Housekeeping · Inventory and return the backup key if used (possible task). Follows “Night phone verifies arrival and checks authorized access options”.

**Related situations**

- S04 · If Daniel gets inside and reports no heat or hot water, give him a separate case on the candidate front-building incident.

## S03 · Mould, and a child with asthma

**Reservations and roles**

- Camille Moreau (`rsv-02979f46a940`): Current family. Stay 2026-11-26 to 2026-12-02.
- Sven Johansson (`rsv-a807152275eb`): Next arrival at risk. Stay 2026-12-03 to 2026-12-07.

**Incident scope and case tracks**

- Reported mould in Garden Flat 02 · unit scope · at the snapshot. Open case “Mould, and a child with asthma” (urgent priority).

**What changes and what closes**

- Keep the asthma report and photos private in the reservation case. Escalate the family’s request to a person. The mould record belongs to the unit, includes reported locations, and is connected to historical mould work as evidence.
- The 18:00 update is a guest commitment. A later room photo expands the affected space. The owner’s response and the family remaining overnight are conditional timeline items.
- Treat relocation, owner approval, remediation and unit clearance as separate decisions. The family’s response can close their case while the unit remains unavailable.

**Work, decisions, and dependencies**

- Central Ops · Assess alternative accommodation and update the family (task).
- Local team · Inspect reported areas and review prior mould jobs (task).
- Local team · Track owner response and approval for remediation (possible decision).
- Local team · Verify remediation and release the unit for arrivals (possible decision). Follows “Inspect reported areas and review prior mould jobs”.

## S04 · Cold shower in flat 21

**Reservations and roles**

- Sarah Whitfield (`rsv-03585cf0370c`): Current reporting guest. Stay 2026-11-25 to 2026-11-29.
- Daniel Okafor (`rsv-198d6c3f0eda`): Incoming guest in same building. Stay 2026-11-28 to 2026-12-01.
- Julia Brenner (`rsv-972e641d2606`): Later arrival in flat 21. Stay 2026-12-03 to 2026-12-06.

**Incident scope and case tracks**

- Suspected Lindenhof front-building heat interruption · building scope · at the snapshot. Open case “Cold shower in flat 21” (high priority). Possible case “Daniel reports cold apartment after gaining entry” (high priority).

**What changes and what closes**

- Sarah starts with cold water and later reports cold radiators. Both symptoms can share a building heating incident. Its scope is the front building, not every Lindenhof unit.
- A basement lock, maintenance notice and the weekend recording are evidence to verify. Keep the Monday estimate as reported until confirmed. Daniel’s arrival is potential impact, and only a later report opens his own heating case.
- Use one building-management follow-up. Sarah and Daniel each receive their own updates and each stay has its own outcome.

**Work, decisions, and dependencies**

- Local team · Confirm the scope and restoration estimate with building management (task).
- Guest care · Review individual updates for Sarah and later arrivals (possible task). Follows “Confirm the scope and restoration estimate with building management”.

## S05 · Five friends arrive by car

**Reservations and roles**

- Carlos Medina (`rsv-7d4f21c4d58c`): Incoming group. Stay 2026-11-28 to 2026-12-02.
- Tobias Keller (`rsv-844fbcc19919`): Outgoing stay before turnover. Stay 2026-11-24 to 2026-11-28.

**Incident scope and case tracks**

- Kanalblick Loft turnover quality · unit scope · possible. Possible case “Cleaning and linen shortfall on arrival” (high priority).
- Known washing machine fault · unit scope · at the snapshot. Possible case “Broken washer despite earlier promise” (high priority).
- Garage remote inaccessible on arrival · reservation scope · possible. Possible case “Garage access and parking charge” (normal priority).
- December building access change · building scope · possible. Possible case “Building code no longer works” (urgent priority).

**What changes and what closes**

- Carlos and Tobias are different reservations on one unit. Departure cleaning has a preceding checkout dependency. The checklist saying Finished and the later guest complaint can coexist. Open corrective cleaning work if the complaint arrives.
- The source already has an unscheduled washer repair. Attach the future laundry complaint to that work rather than creating a second repair. Track the match and laundry deadline separately from part delivery.
- Parking access and a possible refund belong to Carlos’s booking. The December door change is separate building-wide access work, and a lockout case is conditional on the failure to notify.

**Work, decisions, and dependencies**

- Housekeeping · Reference the outgoing stay’s departure clean (possible task). Uses source job `31295767`.
- Housekeeping · Verify beds, sofa bed, waste and five towels after a reclean (possible task). Follows “Reference the outgoing stay’s departure clean”.
- Maintenance · Track existing washer repair and part availability (task). Uses source job `31143390`.
- Guest care · Offer laundry alternative before kits are needed (possible decision).
- Guest Experience · Review unused garage charge (possible decision).
- Local team · Notify eligible stays of the December code change (possible task).

## S06 · Stay longer, come earlier

**Reservations and roles**

- Markus Hoffmann (`rsv-20f03ee86992`): Outgoing Hoffmann family. Stay 2026-11-25 to 2026-11-28.
- Emma Berger (`rsv-a461f8854adb`): Incoming Berger family. Stay 2026-11-28 to 2026-12-01.

**Incident scope and case tracks**

- Top 7 turnover and competing access requests · unit scope · at the snapshot. Open case “Hoffmann late checkout request” (high priority). Open case “Berger early arrival request” (high priority).
- Beeping smoke detector in children’s room · unit scope · at the snapshot. Open case “Smoke detector beeping overnight” (urgent priority). Possible case “Berger reports the same detector” (urgent priority).

**What changes and what closes**

- Model three open cases from the two conversations: late checkout, early arrival, and the detector issue. The first two share the turnover calendar; the detector has its own unit incident and survives the outgoing booking.
- Keep requested times separate from confirmed times. Cleaning can start only after checkout. A staffing delay changes the feasible window for early check-in. Release also depends on the safety review.
- A detector complaint from the incoming family opens their own guest case on the same unit issue. Keep both conversations private and route the detector decision to qualified staff.

**Work, decisions, and dependencies**

- Guest care · Confirm actual outgoing checkout and reply to both stays (task).
- Housekeeping · Check departure cleaning schedule (task). Uses source job `31961140`. Follows “Confirm actual outgoing checkout and reply to both stays”.
- Local team · Escalate detector inspection to qualified staff (task).
- Guest care · Confirm readiness after the clean and safety review (possible decision). Follows “Check departure cleaning schedule”.

## S07 · Can I stay one more week?

**Reservations and roles**

- Arjun Mehta (`rsv-42e3c5922f83`): Extension requester. Stay 2026-11-23 to 2026-11-30.
- Laura Bianchi (`rsv-0a334b7e3d49`): Confirmed overlapping future stay in Top 3. Stay 2026-12-02 to 2026-12-06.
- Rhys Pendlebury (`rsv-7cb7747f20b4`): Penthouse outgoing before possible competing booking. Stay 2026-11-26 to 2026-11-29.

**Incident scope and case tracks**

- Company-funded extension decision · reservation scope · at the snapshot. Open case “Can I stay one more week?” (normal priority).

**What changes and what closes**

- An extension request is not a confirmed booking. Arjun asks through December 7. Laura already has Top 3 for December 2–6, so the desired unit cannot be promised for the full interval.
- The possible Penthouse booking changes alternative inventory after 14:20. Keep that event distinct from snapshot bookings. Check the work setup, total rate, company approval and invoice recipient before committing an alternative.
- Only a confirmed extension changes dates or replaces a booking and departure clean. The guest case closes with an accepted booking or a clearly communicated decline.

**Work, decisions, and dependencies**

- Central Ops · Check Top 3 and alternatives against confirmed bookings (task).
- FinOps · Quote rate and confirm company invoicing (possible decision). Follows “Check Top 3 and alternatives against confirmed bookings”.
- Housekeeping · Review the existing departure clean only if the extension is booked (possible task). Uses source job `31186268`. Follows “Quote rate and confirm company invoicing”.

**Related situations**

- S14 · Laura already has Top 3 booked for December 2–6. Arjun’s requested extension would overlap that confirmed stay.

## S08 · A new booking for Kanalblick 1.2

**Reservations and roles**

- Robert Kline (`rsv-e4c67947410e`): Robert’s Expedia reservation. Stay 2026-12-03 to 2026-12-06.
- Mei Tanaka (`rsv-35d51096e409`): Mei’s overlapping reservation. Stay 2026-12-04 to 2026-12-07.
- Henrik Lund (`rsv-c3c3c18f9dec`): Current stay ending before Robert. Stay 2026-11-21 to 2026-12-03.

**Incident scope and case tracks**

- Confirmed reservations overlap in Kanalblick 1.2 · unit scope · at the snapshot. Possible case “Robert requests check-in details” (high priority). Possible case “Mei’s arrival is affected by a booking overlap” (high priority).

**What changes and what closes**

- There is no guest complaint at the snapshot. The overlap is discoverable by joining confirmed stays on the same unit and intersecting their occupancy intervals: Robert December 3–6 and Mei December 4–7.
- Open one internal Central Ops incident. Gate access automation while the allocation is unresolved. Robert and Mei have separate private communication tracks once they contact staff or are affected.
- Both automated guide sends are listed as future events. The later report of another person’s belongings is conditional on no correction. Close after clearing the overlap and communicating the correct assignments.

**Work, decisions, and dependencies**

- Central Ops · Resolve overlapping bookings before sending access (task).
- Guest care · Release the correct private guide after allocation is confirmed (possible decision). Follows “Resolve overlapping bookings before sending access”.

**Related situations**

- S09 · The current stay in the same apartment has a separate Wi-Fi fault. The observations do not establish causation.

## S09 · Internet down before an important call

**Reservations and roles**

- Henrik Lund (`rsv-c3c3c18f9dec`): Current guest working remotely. Stay 2026-11-21 to 2026-12-03.

**Incident scope and case tracks**

- Kanalblick 1.2 internet interruption · unit scope · at the snapshot. Open case “Internet down before an important call” (high priority).

**What changes and what closes**

- The failed restart and hardware mismatch are evidence, not grounds for retrying the same instruction. Keep the 11:00 call as the guest deadline. A provider status report can shift the diagnosis to external service without proving which other apartments are affected.
- The stated 13:00 ETA is from a possible provider status update. Henrik’s “It is back” confirms his outcome. Record the stale equipment guide separately from the restored outage.
- A compensation request the next morning needs its own decision. It does not require reopening the technical incident if service remains restored.

**Work, decisions, and dependencies**

- Local team · Check provider status and identify the installed router (task).
- Guest care · Ask Henrik to confirm service after the reported recovery (possible task). Follows “Check provider status and identify the installed router”.
- Guest Experience · Review compensation if requested after restoration (possible decision). Follows “Ask Henrik to confirm service after the reported recovery”.

## S10 · The neighbours called the police

**Reservations and roles**

- Rhys Pendlebury (`rsv-7cb7747f20b4`): Current stay named in complaint. Stay 2026-11-26 to 2026-11-29.

**Incident scope and case tracks**

- Building-management noise complaint · unit scope · at the snapshot. Open case “The neighbours called the police” (high priority).
- Post-checkout damage and cleaning observations · unit scope · possible. Handled as internal operational work.

**What changes and what closes**

- The complaint originates in a building-management email. Store its allegations, police timestamp, owner relationship and deadline separately from what Rhys later says. The apartment can have recurring complaints across reservations without assigning older incidents to Rhys.
- The guest conversation supplies prior dinner permission and the quiet-hours instruction. Owner and building-management messages stay internal. A repeat complaint that night depends on staff inaction.
- Post-checkout findings are a separate inspection track. Keep evidence and approval separate from a payment decision. Close each track on its own outcome.

**Work, decisions, and dependencies**

- Local team · Review management’s email and prepare Monday statement (task).
- Guest care · Review the guest response and agree a contact plan (task).
- Housekeeping · Record evidence from the scheduled departure clean (possible task). Uses source job `31215138`.
- Guest Experience · Review damage responsibility and any charge (possible decision). Follows “Record evidence from the scheduled departure clean”.

## S11 · Bites in the bed

**Reservations and roles**

- Chloé Laurent (`rsv-3a2725a885d0`): Chloé, current guest at snapshot. Stay 2026-11-25 to 2026-11-29.
- Mateusz Wójcik (`rsv-640448e63676`): Mateusz, next arrival. Stay 2026-11-29 to 2026-12-03.

**Incident scope and case tracks**

- Suspected bed bugs in Stadtbahn Studio · unit scope · at the snapshot. Open case “Bites in the bed” (urgent priority). Possible case “Mateusz’s arrival and luggage options” (urgent priority).
- Chloé’s hotel expense and last-night refund · reservation scope · possible. Handled as internal operational work.

**What changes and what closes**

- Chloé reports suspected bed bugs; the photos are later evidence and the source contains attachment descriptions. Mateusz’s next arrival is at risk on the same apartment. His luggage request opens a separate private thread if it arrives.
- The owner heard about Chloé leaving with her suitcase. The keys are a separate handover fact from her scheduled checkout. Access permission, inspection time, treatment follow-up and unit clearance are separate decisions.
- Track the €148 hotel reimbursement and one-night refund as claims requiring evidence and approval. Keep the unit incident open until specialist clearance, even if Chloé’s claim and Mateusz’s relocation are settled.

**Work, decisions, and dependencies**

- Central Ops · Review a unit hold and an alternative for Mateusz (decision).
- Local team · Arrange inspection and confirm access with the owner (task).
- Housekeeping · Review departure clean schedule pending inspection (task). Uses source job `31601188`.
- Guest Experience · Verify hotel receipt and review last-night refund separately (possible decision).
- Local team · Review treatment, follow-up visit and unit release (possible decision). Follows “Arrange inspection and confirm access with the owner”.

## S12 · An old promise

**Reservations and roles**

- Owen Garrity (`rsv-4008fed7aa7f`): Completed stay and outstanding promise. Stay 2026-11-10 to 2026-11-14.

**Incident scope and case tracks**

- Unfulfilled compensation follow-up for Owen · reservation scope · at the snapshot. Open case “An old promise” (high priority).

**What changes and what closes**

- The older heating repair was confirmed during Owen’s stay. The open problem is the promise of compensation follow-up. Link the original message and completed jobs as evidence with their own timestamps.
- The 40% figure is a request. The review deadline makes communication urgent. A lower offer, channel dispute or two-star review can happen only under the stated conditions.
- Close the promise case after communicating the approved outcome and recording any outstanding channel follow-up. Do not reopen the historical repair solely because a refund is requested.

**Work, decisions, and dependencies**

- Guest Experience · Review the original promise and respond by the review deadline (task).
- Guest Experience · Track any later Airbnb dispute or review (possible decision). Follows “Review the original promise and respond by the review deadline”.

**Related situations**

- S01 · Earlier fault and repair on the same Loft 31 boiler. Owen’s financial case stays on his completed reservation.

## S13 · Can I bring my dog?

**Reservations and roles**

- Julia Brenner (`rsv-972e641d2606`): Upcoming Booking.com stay. Stay 2026-12-03 to 2026-12-06.

**Incident scope and case tracks**

- Pet-policy permission for Julia’s stay · reservation scope · at the snapshot. Open case “Can I bring my dog?” (normal priority).
- Building-management pet-policy observation · building scope · possible. Handled as internal operational work.

**What changes and what closes**

- The guest asks permission for a specific reservation. Keep the Booking.com wording, apartment policy and building rules as distinct sources. Staff need to resolve the discrepancy before granting permission.
- A fee-free cancellation is a later request and needs approval. The building-management complaint is conditional on the guest arriving with the dog; if it happens, identify a separate building-policy observation.
- Close with a recorded permission decision or completed approved cancellation, and a clear German reply to Julia.

**Work, decisions, and dependencies**

- Local team · Reconcile listing wording with the front-building rules (task).
- Guest Experience · Review request for a fee-free cancellation (possible decision). Follows “Reconcile listing wording with the front-building rules”.

## S14 · Questions in Italian

**Reservations and roles**

- Laura Bianchi (`rsv-0a334b7e3d49`): Upcoming family stay in Top 3. Stay 2026-12-02 to 2026-12-06.

**Incident scope and case tracks**

- Cot and high-chair fulfillment for Top 3 · reservation scope · at the snapshot. Open case “Questions in Italian · Travel cot” (normal priority).
- Parking availability for Laura · reservation scope · at the snapshot. Open case “Parking for Laura’s rental car” (normal priority).
- Arrival shifts past midnight · reservation scope · possible. Handled as internal operational work.

**What changes and what closes**

- One Italian conversation contains independent cot and parking requests and an already answered check-in question. Open two work tracks under the same reservation, preserving the shared original message.
- A high chair, if requested later, is another fulfillment item on the cot track. Parking needs separate availability and payment confirmation. The flight delay updates arrival after midnight without changing the booking dates.
- One outbound Italian reply can summarize confirmed actions. Each request retains a separate status so a parking delay cannot hide a completed cot delivery.

**Work, decisions, and dependencies**

- Housekeeping · Verify cot inventory and coordinate delivery before arrival (task).
- Housekeeping · Add high-chair fulfillment if requested (possible task).
- Guest care · Check parking options and any payment requirements (task).
- Guest care · Confirm the updated arrival channel and guide validity (possible task).

**Related situations**

- S07 · Laura’s confirmed booking constrains Arjun’s proposed Top 3 extension.
