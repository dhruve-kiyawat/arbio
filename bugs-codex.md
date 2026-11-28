# Prototype bugs found with Codex

Tested on 28 November 2026, starting at <http://127.0.0.1:8770/prototype/#anna>, using the in-app browser. All six scenarios were exercised, with targeted checks of chat, photos, choices, access information, upgrades, and keyboard navigation. Source was read only; no prototype files were edited.

**15 confirmed findings:** 7 P1, 7 P2, 1 P3. P1 denotes a broken core workflow, incorrect confirmation, or access-information isolation problem; P2 denotes a functional or accessibility defect; P3 denotes a presentation defect. Priorities describe this prototype, not a deployed production system.

All findings below were reproduced through browser controls and cross-checked against source. Scenario times are the simulated clock. Keep Auto-play off and wait for replies before advancing, except for the explicitly timing-sensitive reproduction in BUG-03. Real bookings, payments, SMS delivery, and backend task execution are documented simulations and were not treated as missing integrations.

## BUG-01 · P1 · Unrecognized questions advance the script and fabricate guest confirmation

**Reproduce:** Restart Anna, open the guest chat, and send `The ceiling light is broken.` instead of the suggested heating message.

**Observed:** The assistant apologizes for a cold morning and asks for a boiler photo. The page creates a heating case whose tracker says the guest reported F.28, although the guest reported a light.

**More serious reproduction:** In Daniel, advance to the 23:46 lock failure, return from Lifeline to the page, open chat, and send `What is the backup code?`. The page changes to “You're in. Welcome!”, the assistant sends the welcome message, and the log records `close_case` with “Guest confirmed he's inside · night phone not needed.” The question never confirmed entry.

**Expected:** Unrecognized text should receive a clarification or fallback response. Only an explicit matching action should advance a scripted guest step or confirm resolution.

**Source:** [engine.js:228](/home/kefir/Projects/BIG_BERLIN_HACK/prototype/js/engine.js:228) passes any unrecognized text to `guestSend()` while waiting for a guest; [engine.js:201](/home/kefir/Projects/BIG_BERLIN_HACK/prototype/js/engine.js:201) changes the displayed words but retains the scripted consequences.

## BUG-02 · P1 · The selected photo is replaced with the scenario's expected photo

**Reproduce:** In Anna, advance until the assistant requests a boiler photo. Open **Send a photo** and select **Router**, rather than the suggested boiler photo.

**Observed:** The conversation displays the boiler/F.28 image instead of the selected router. The assistant diagnoses F.28 and gives boiler-reset instructions; the log claims that vision read F.28.

**Expected:** Preserve the selected attachment. An unrelated photo must not be presented as evidence of a boiler diagnosis, even in a scripted demo.

**Source:** [engine.js:254](/home/kefir/Projects/BIG_BERLIN_HACK/prototype/js/engine.js:254) calls `guestSend()` whenever the pending step expects any photo, discarding the `photo` argument. The scripted attachment and diagnosis then run.

## BUG-03 · P1 · Pending replies survive a scenario switch and enter another guest's conversation

**Reproduce:** Start Anna and open chat. Quickly send `wifi`, then `thanks`, then switch to **Owen** before the pending replies complete. Wait for the response and open Owen's chat. Timing matters: submit both messages and switch while the first answer is still pending.

**Observed:** At Owen's initial 08:10 state, his otherwise empty conversation receives Anna's WiFi answer, including the password. Owen's log also gains the corresponding `resolve_fact` entry. Owen's stay is already over, and a fresh WiFi question in his scenario normally gets an access-denied answer.

**Expected:** Switching or restarting must cancel all work belonging to the previous conversation. A callback must only update the scenario and reservation that created it.

**Source:** [engine.js:236](/home/kefir/Projects/BIG_BERLIN_HACK/prototype/js/engine.js:236) overwrites a single `timer` handle for each message, leaving earlier callbacks live. [engine.js:48](/home/kefir/Projects/BIG_BERLIN_HACK/prototype/js/engine.js:48) only clears the last handle. Those callbacks use the mutable global `state` after it has been replaced.

## BUG-04 · P1 · The reservation page reveals WiFi credentials after the stay has ended

**Reproduce:** Select Owen. His page says **Stay ended 14 Nov**, while the scenario date is 28 November. Expand **Things To Know**. Compare with asking `Wifi password?` in chat.

**Observed:** The page displays the WiFi name and password and offers **Copy WiFi password**. Chat correctly says the stay has ended and refuses the same information.

**Expected:** The page and chat should enforce the same documented stay-window restriction.

**Source:** [stay.js:234](/home/kefir/Projects/BIG_BERLIN_HACK/prototype/js/stay.js:234) renders WiFi credentials unconditionally. The chat-only guard is at [brain.js:39](/home/kefir/Projects/BIG_BERLIN_HACK/prototype/js/brain.js:39).

## BUG-05 · P1 · Chat shares WiFi credentials before check-in

**Reproduce:** Select Carlos at the initial 08:50 state, before the displayed 15:00 check-in. Open chat and ask `Wifi password?`.

**Observed:** The reply includes the network and password. The page simultaneously marks the stay as **Arriving today** and withholds the key-box code until 3pm.

**Expected:** Apply the documented restriction for future guests, or explicitly define and consistently apply an authorized early-access window.

**Source:** [brain.js:39](/home/kefir/Projects/BIG_BERLIN_HACK/prototype/js/brain.js:39) claims to protect past and future stays but only checks whether departure has passed. There is no corresponding arrival-time check before the WiFi answer.

## BUG-06 · P1 · Approved late checkout does not extend the access checks

**Reproduce:** Select Hoffmann, run the simulated call, advance to the 08:40 checkout request, and choose **Bis 12:00 · kostenlos**. Advance to the **10:20 Cleaning partner update**. Inspect access details and ask `WLAN Passwort?` in chat.

**Observed:** The checkout date area shows **12:00**, and chat confirms the code was extended. At 10:20, however, the personal code disappears and the page says it is valid from the original arrival date. Chat says `Ihr Aufenthalt ist vorbei` and refuses credentials.

**Expected:** The approved noon checkout must become the effective end time for both code visibility and chat access checks.

**Source:** [scenarios.js:180](/home/kefir/Projects/BIG_BERLIN_HACK/prototype/js/scenarios.js:180) updates only `st.checkout.chosen` and an option's state. [stay.js:102](/home/kefir/Projects/BIG_BERLIN_HACK/prototype/js/stay.js:102) still reads the original code validity, and [brain.js:41](/home/kefir/Projects/BIG_BERLIN_HACK/prototype/js/brain.js:41) still uses the original checkout time.

## BUG-07 · P1 · Dismissing Lifeline removes the only in-page route to the backup code

**Reproduce:** Select Daniel with **Radar fixes the lock** off. Advance to the 23:46 lock failure. Before revealing the backup code, select **Back to the page**. Inspect Access and reopen chat.

**Observed:** Lifeline disappears, with no control to reopen it. Access still shows the personal code for the unresponsive lock and the sentence promising a backup key, but no backup-code action. Chat offers **I'm in**, and its history does not contain the backup code. The simulated SMS is not an alternate usable screen within this prototype.

**Expected:** While the guest is still locked out, provide a persistent action to reopen Lifeline and reveal the verified backup code.

**Source:** [stay.js:570](/home/kefir/Projects/BIG_BERLIN_HACK/prototype/js/stay.js:570) sets `lifelineLocal.hidden = true`; [stay.js:482](/home/kefir/Projects/BIG_BERLIN_HACK/prototype/js/stay.js:482) keeps it hidden until the Lifeline object changes. No reopen action exists.

## BUG-08 · P2 · Ending Anna's stay early still runs the returning-guest branch

**Reproduce:** In Anna, advance to the 16:45 choice and select **End the stay early**. Advance to Monday's repair event. For the full contradiction, answer **Yes, it's warm** when prompted.

**Observed:** Despite confirming early departure and a refund for unused nights, the assistant asks the departed guest whether the apartment is warm. Answering yes produces **Enjoy your last night in Berlin!** and changes the page back to the staying state.

**Expected:** Early departure should lead to an ended-stay/refund flow. Repair verification should be assigned to staff rather than requiring the departed guest's confirmation.

**Source:** [scenarios.js:94](/home/kefir/Projects/BIG_BERLIN_HACK/prototype/js/scenarios.js:94) does not mark the stay ended or bypass the shared repair/confirmation steps at [scenarios.js:98](/home/kefir/Projects/BIG_BERLIN_HACK/prototype/js/scenarios.js:98).

## BUG-09 · P2 · “Still unstable” leaves Henrik's tracker marked fixed

**Reproduce:** Run Henrik through **It is back** at 13:15. When asked whether everything is stable, choose **Still unstable**, then close chat to inspect the tracker.

**Observed:** Chat promises a visit time by 14:00, but the tracker remains **FIXED · PLEASE CONFIRM**, with **Back online** completed and no next-update deadline. The stage declares **Scenario complete**. The guest has already rejected the fix.

**Expected:** Return the case to an active investigation state and show the new owner/action and 14:00 deadline. The tracker must reflect the negative confirmation.

**Source:** [scenarios.js:223](/home/kefir/Projects/BIG_BERLIN_HACK/prototype/js/scenarios.js:223) sets `status: "resolved"` and clears `nextUpdate`. The negative branch at [scenarios.js:228](/home/kefir/Projects/BIG_BERLIN_HACK/prototype/js/scenarios.js:228) only sends a message and never updates the case.

## BUG-10 · P2 · Parking instructions retain the old garage-remote location

**Reproduce:** In Carlos, advance through **Cleaning finished, with photos** at 14:40 and **We're in!** at 15:20. Close chat and expand **Parking**.

**Observed:** The arrival guide and chat say the remote is in **key box 4.1**, and the cleaning log confirms it was placed there. Parking still says **Remote control is in the kitchen drawer left of the stove**.

**Expected:** The live placement should update all guest-facing directions to the remote.

**Source:** [stay.js:178](/home/kefir/Projects/BIG_BERLIN_HACK/prototype/js/stay.js:178) builds Parking once from `ctx.garage`. That value comes from the historical check-in message in [data.js:106](/home/kefir/Projects/BIG_BERLIN_HACK/prototype/js/data.js:106), and the scenario's later relocation does not update it.

## BUG-11 · P2 · Location questions about items are answered with the property address

**Reproduce:** In Carlos, ask `Where is the garage remote?` in chat. This was tested after the 15:20 arrival confirmation.

**Observed:** The assistant answers with **Am Kanalbogen 7, 12047 Berlin** and the apartment's floor, rather than the remote's location, even though the scenario has just explained where the remote is.

**Expected:** Resolve the object being asked about and provide its location, or ask a clarifying question.

**Source:** [brain.js:74](/home/kefir/Projects/BIG_BERLIN_HACK/prototype/js/brain.js:74) treats every phrase containing `where is` as an address request before equipment or parking handling is reached.

## BUG-12 · P2 · Adding towels reports success without changing the quantity

**Reproduce:** In Anna, expand **Upgrade Your Stay** and press **+** next to **Towel Change**.

**Observed:** A toast says **Added to your stay**, but the quantity stays **0** and the minus button remains disabled.

**Expected:** Increment and retain the selected quantity, and enable decrementing it. A success message should correspond to an actual state change in the demo.

**Source:** [stay.js:274](/home/kefir/Projects/BIG_BERLIN_HACK/prototype/js/stay.js:274) hardcodes zero and a disabled minus button. The plus button only invokes the toast handler at [stay.js:571](/home/kefir/Projects/BIG_BERLIN_HACK/prototype/js/stay.js:571).

## BUG-13 · P2 · Express Cleaning selection is lost when chat opens

**Reproduce:** In Anna, expand **Upgrade Your Stay**, select the **Express Cleaning** checkbox, then open and close the guest chat.

**Observed:** The checkbox changes to checked initially, but opening chat resets it to unchecked. No cancellation was requested.

**Expected:** Keep the selection in application state and preserve it across unrelated UI renders.

**Source:** [stay.js:572](/home/kefir/Projects/BIG_BERLIN_HACK/prototype/js/stay.js:572) only changes a DOM attribute. Every render rebuilds the upgrade section using the hardcoded unchecked control at [stay.js:275](/home/kefir/Projects/BIG_BERLIN_HACK/prototype/js/stay.js:275).

## BUG-14 · P2 · Collapsed accordion controls remain in the keyboard tab order

**Reproduce:** Restart Anna. With **Things To Know** collapsed, focus its heading button using the keyboard and press Tab once.

**Observed:** Focus moves to **Copy WiFi password**, which is inside the collapsed, invisible panel. The browser accessibility state identifies the focused control as `opacity: 0`.

**Expected:** Tab should skip collapsed content and move to the next visible control. Hidden panel controls should not be keyboard-operable until expanded.

**Source:** [ark.css:226](/home/kefir/Projects/BIG_BERLIN_HACK/prototype/css/ark.css:226) collapses panels with grid height and opacity only. [stay.js:388](/home/kefir/Projects/BIG_BERLIN_HACK/prototype/js/stay.js:388) changes `data-open` and `aria-expanded`, without removing hidden descendants from focus navigation.

## BUG-15 · P3 · Boolean metadata is printed as “TRUE” in guest replies

**Reproduce:** In Anna's chat, ask `Can I check out later?` and wait for the answer.

**Observed:** Beneath the answer, the next-step line visibly reads **TRUE**.

**Expected:** Display a useful next-step description, or omit the line when `nx` is only a boolean classification flag.

**Source:** [brain.js:62](/home/kefir/Projects/BIG_BERLIN_HACK/prototype/js/brain.js:62) returns `nx: true`; [engine.js:239](/home/kefir/Projects/BIG_BERLIN_HACK/prototype/js/engine.js:239) preserves it; [stay.js:401](/home/kefir/Projects/BIG_BERLIN_HACK/prototype/js/stay.js:401) renders its string value directly.

## Verification notes

- Findings were observed in the browser using normal demo controls, free-text input, the sample-photo picker, and keyboard navigation. Application state was not patched or changed through developer-console evaluation.
- The source references identify the implementation responsible for the observed behavior; no fixes were applied.
- This was a targeted exploratory investigation, not an exhaustive audit of every branch, screen size, or browser.
