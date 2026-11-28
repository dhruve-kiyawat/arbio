# Arbio Front Desk Prototype — Bug Report

**Target:** `http://127.0.0.1:8770/prototype/#anna` (plus standalone `stay.html` and scenarios `S01`–`S12`)  
**Source inspected (read-only):** `/home/kefir/Projects/BIG_BERLIN_HACK/prototype/` and `/home/kefir/Projects/BIG_BERLIN_HACK/arbio-bbh-2026/data/`  
**Verification method:** Live Chromium (Electron 43) browser automation, DOM/layout measurements, interactive flows, visual screenshot inspection, and source/data cross-checks. Zero runtime console JS errors or failed HTTP requests were observed on initial load, so all bugs below are functional, security/guardrail, state, layout, or localization defects.

---

## Summary

| Severity | Count | Key Themes |
|---|---:|---|
| **Critical / High** | 7 | Stale ghost cards across restarts/switches, WiFi & door-code guardrail leaks, stage layout pushing phone off-screen, invisible white-on-white dark status bar, literal `TRUE` rendered in chat bubbles, broken non-default scenario branches, shared timer race dropping messages |
| **Medium** | 9 | Internal staff note leaked to guest, `FDBrain` substring/ordering misroutes (incl. false emergency alarm), photo picker ignoring chosen photo, iframe/stage theme & Lifeline status bar desync, Owen's broken step-3-only Access section, non-functional Upgrade/Call controls, Carlos garage contradiction, standalone mobile devbar overlap |
| **Low / Polish** | 6 | Stale red chat tracker badge after resolution, visual overlaps (home indicator, toast vs FAB, oversized metric digit), incomplete German i18n & stale picker, iframe keyboard focus trap, corrupted `First reply` metric after photo, dead `#` links |

---

## Critical / High

### 1. Stale `#fd-now` cards persist across restarts and scenario switches ("ghost cards")
- **Location:** `prototype/js/stay.js` (lines 347–349, 608)
- **Repro:**
  1. Open `http://127.0.0.1:8770/prototype/#anna`, run Anna to completion (or click scenario **2 · Daniel** so `#fd-now` displays *"Ready for your late arrival"*).
  2. Click **Restart** (on Anna) or switch back to **1 · Anna** (or **4 · Henrik**, **6 · Owen**).
- **Observed:** The previous scenario's `#fd-now` card remains rendered in the DOM (e.g. Daniel's *"CHECK-IN · READY · Ready for your late arrival"* stays visible on Anna's *Night 3 of 5* page and on Owen's *Stay ended 14 Nov* page; Anna's completed *"RESOLVED · HEATING"* card stays visible after Restart at `07:46`). Because `renderNow()` returns `false`, `renderHero()` also renders the full non-compact hero and map around the ghosted card.
- **Root cause:** `loadScenario()` sets `$("#fd-now")._last = ""` (line 608) without clearing `$("#fd-now").innerHTML`. When the newly loaded scenario has an empty `#fd-now`, `renderNow()` computes `h = ""`, checks `if (el._last !== h)` (`"" !== ""` → `false`), and skips clearing the DOM.
- **Fix:** Clear `$("#fd-now").innerHTML = ""` (or set `_last = null`) inside `loadScenario()`.

### 2. Access & WiFi guardrails leak credentials outside the stay window and break after late check-out
- **Location:** `prototype/js/stay.js` (lines 102–107, 224–228, 236–239), `prototype/js/brain.js` (lines 39–56)
- **Repro & Observed:**
  1. **On-page WiFi leak (post-stay & pre-stay):** Open **6 · Owen** (stay ended `2026-11-14`) and expand **Things To Know**. The page exposes the **live WiFi credentials** (`Lindenhof-31` / `Dachboden-3376`) for Loft 31, where Anna is currently staying. Same leak pre-check-in for **2 · Daniel** (`09:58`, check-in `15:00`, exposes `Kastanie-2203`) and **5 · Carlos** (`08:50`, exposes `Ufer-4410-Loft`).
  2. **On-page building door code leak before check-in:** Open **5 · Carlos** at `08:50` (check-in `15:00`). **Access My Apartment** hides the key box code (`Your code works from 3pm`) but immediately exposes `Building door · 4471#`.
  3. **Chat guardrail bypass via `"internet"`:** Open **6 · Owen**, open chat, and type `internet`. Unlike `wifi` (which is blocked), `"internet"` is missing from the `stayOver` keyword list on `brain.js:42` and falls through to the WiFi handler on `brain.js:47`, replying: *"The network is Lindenhof-31 and the password is Dachboden-3376."*
  4. **Chat guardrail missing pre-check-in check:** Open **2 · Daniel** at `09:58` and ask *"What is the wifi password?"* — returns `Lindenhof-11` / `Kastanie-2203` despite `brain.js:39` stating *"a past or future guest never gets the wifi or door codes."*
  5. **False lockout after late check-out extension:** In **3 · Hoffmann**, accept `Bis 12:00`, then advance to `10:20`. Both `stay.js:codeActive()` and `brain.js:stayOver` still compare against the unextended `10:00` time: **Access** hides code `779659` and says *"Ihr Code gilt ab Mi, 25. Nov. · 15:00 Uhr"*, and asking for WiFi in chat replies *"Ihr Aufenthalt ist vorbei, deshalb kann ich keine Zugangsdaten mehr teilen."*
- **Fix:** Derive effective stay window from live state (including extended check-out), gate both `fillThings()` WiFi and `fillAccess()` building code on it, show an "ended/expired" state after departure instead of *"works from [past date]"*, add `"internet"` to the guardrail word list, and enforce `nowIso < startIso` as well as `nowIso > endIso`.

### 3. Desktop stage layout breaks when the log grows — phone slides halfway off-screen
- **Location:** `prototype/index.html` (lines 16, 34, 64–69)
- **Repro:** Open `http://127.0.0.1:8770/prototype/#anna` (or `#daniel`) at `1440×960` and step through the scenario until ~10+ rows appear in **Behind the screen**.
- **Observed:** Instead of scrolling inside `#log`, the entire `.director` column expands vertically (`directorH` grows from `920px` to `2056px`; `logH === logScrollH === 1542px`). This stretches the implicit CSS grid row shared with `.device-wrap` (`wrapH: 2056px`), vertically re-centering the phone from `top: 46px` down to `top: 614px..1482px` — pushing the bottom half of the phone (including chat composer and Lifeline buttons) below the `960px` viewport.
- **Root cause:** `.stage` uses `display: grid; height: 100%` without `grid-template-rows: minmax(0, 1fr)` (and `.director` lacks `min-height: 0`), so the implicit grid row expands to content height.
- **Fix:** Add `grid-template-rows: minmax(0, 1fr); overflow: hidden;` to `.stage` (above the `1180px` breakpoint) and `min-height: 0;` to `.director`.

### 4. Stage "Dark" theme toggle makes phone status bar white-on-white (invisible clock & battery)
- **Location:** `prototype/js/stage.js` (lines 67, 121–127)
- **Repro:** Open `http://127.0.0.1:8770/prototype/#anna` and click **Dark** in the top-right stage toggle.
- **Observed:** The phone iframe switches to dark mode, and `#statusbar` gets class `.dark` (text color `#ededed`), **but `#screen` stays `#ffffff` white**, making the clock (`07:46`) and battery indicator practically invisible white-on-white until the next scenario step runs `onState()`.
- **Root cause:** `onState()` sets an inline style `$("screen").style.background = "#ffffff"` (line 67). `setPhoneTheme("dark")` (lines 125–126) only toggles `.darkmode` on `#screen`, which loses specificity to the existing inline style.
- **Fix:** Update `$("screen").style.background` inside `setPhoneTheme()` (or remove inline style manipulation in `onState()` and use CSS classes exclusively).

### 5. Chat bubbles display literal `"TRUE"` in the next-step footer (`nx: true`)
- **Location:** `prototype/js/brain.js` (lines 32, 62, 85, 95, 103, 129), `prototype/js/engine.js` (line 238), `prototype/js/stay.js` (line 401)
- **Repro:** Open chat in any scenario and tap a default quick-reply chip such as **"Can I check out later?"**, **"Talk to a person"**, or **"Is there a washing machine?"** (in Anna's flat), or type any unrecognized message.
- **Observed:** Below the AI's reply, the next-step pill renders a green dot followed by the literal uppercase word **`TRUE`**.
- **Root cause:** `FDBrain` and `FDEngine.freeText` set `nx: true` (boolean) to increment `metrics.withNext`, while `stay.js:401` renders any truthy `m.nx` as text: `(m.nx ? '<span class="nx">' + esc(m.nx) + '</span>' : '')`.
- **Fix:** Either pass a descriptive string for `nx` (matching scripted scenario steps) or check `typeof m.nx === "string"` in `stay.js:401` before rendering `.nx`.

### 6. Non-default scenario branches are broken or contradict the guest's choice
- **Location:** `prototype/js/scenarios.js` (lines 81–108, 178–193, 224–229)
- **Repro & Observed:**
  1. **Anna → "End the stay early" (`end`, lines 94–108):** Choosing `"End the stay early"` on Saturday `16:45` leaves `c.nextUpdate` stuck at `"18:30"`. Advancing to the next step (`Mon 09:40`) still runs the repair and confirmation flow, asking Anna *"Is it warm again?"* and closing with *"The refund for the cold nights is on its way… Enjoy your last night in Berlin!"* despite her having ended the stay on Saturday.
  2. **Hoffmann → "10:00 wie geplant" (`ten`, lines 183–192):** Choosing standard `10:00` check-out still runs the `10:20`, `11:24`, and `11:58` steps: the log falsely claims *"Cleaning already moved to 12:00 · nothing changes for either family"*, the agent messages him at `11:24` after he left, and `11:58` logs *"Apartment door closed · code 779659 expires at 12:00"*.
  3. **Anna → "Not yet" (`no`, line 107) & Henrik → "Still unstable" (`no`, line 228):** Neither negative confirmation branch updates the Fix Tracker case. Henrik's card stays stuck on **`FIXED · PLEASE CONFIRM`** (`status: "resolved"`) with `nextUpdate: null` even though the agent just promised *"You'll have a time by 14:00"*; Anna's card stays stuck on `"You confirm it's warm again"` with `nextUpdate: null` despite being promised *"A time by 11:00"*.
- **Fix:** Track the guest's choice on `state` and guard downstream steps with `when`, and update `case` status/steps/`nextUpdate` in the `end` and `no` branches.

### 7. Shared `timer` variable in `FDEngine` causes race conditions that drop guest questions
- **Location:** `prototype/js/engine.js` (lines 18, 72, 85, 236, 259)
- **Repro:** In `#anna`, press `Space` to send Anna's report; while the Front Desk typing indicator is active (~1.2 s), open/use the chat composer and submit `"What is the wifi password?"`.
- **Observed:** Both guest messages appear in chat, the scripted reply arrives, and **the WiFi question is silently dropped with no reply ever**. Similarly, pressing `Space` (or Auto-play firing) while a `freeText()` reply is typing calls `pump()` → `clearTimeout(timer)`, cancelling the pending free-text reply; or if `freeText()` fires during typing, `state.waiting = resume` can overwrite `state.waiting` with `null`.
- **Root cause:** A single module-level `timer` is shared across `pump()`, `runCall()`, `freeText()`, and `guestPhoto()`.
- **Fix:** Use separate timer handles (or a unified message queue) for scripted steps vs. ad-hoc free-text/photo responses, and never restore a stale `resume` waiting state unconditionally.

---

## Medium

### 8. Internal staff instruction leaked verbatim to guest in Vienna FAQ reply
- **Location:** `prototype/js/brain.js` (lines 117–120), `arbio-bbh-2026/data/knowledge.json` (line 39)
- **Repro:** Open **3 · Hoffmann**, open chat, and send *"Wo finde ich am Sonntag eine Apotheke?"*.
- **Observed:** The agent replies with the raw staff warning from `kne-dc7cbd8025df`:
  > *"Am Sonntag haben Supermärkte zu. Offen: Billa/Spar in Westbahnhof und Hauptbahnhof, Praterstern. Apotheke: Notdienst, siehe apotheker.or.at **(nicht verlinken in Gästenachrichten, Gäste finden es nicht)**."*
- **Fix:** Strip internal parenthetical notes (or curate guest-safe summaries) before returning raw `bodyMarkdown` snippets.

### 9. `FDBrain` substring matching and rule ordering cause severe misroutes (including false emergencies)
- **Location:** `prototype/js/brain.js` (lines 11, 29, 58, 74, 79, 92, 100, 119)
- **Observed (all reproduced in live chat):**
  - **False emergency alarm (`"gas"` matches German `"Gast"`):** Sending *"Ich bin Gast in Top 7, wann kommt die Reinigung?"* in Hoffmann's chat triggers the **144 / 122 / 112 emergency response** and logs `page_on_call`.
  - **`"where is"` / `"wo ist"` swallows later topics (line 74):** Because the address rule runs before equipment, parking, trash, luggage, and pharmacy, *"Where is the nearest pharmacy on Sunday?"* and *"Where is the garage remote?"* both reply with the apartment street address.
  - **`"late"` hijacks late arrivals as late check-out (line 58):** At Daniel's `22:10` step, typing *"I am arriving late tonight"* matches `"late"` before check-in (line 69), intercepts the scripted turn, and replies about **late check-out** (`"Check-out is until 11:00..."`).
  - **`"hair"` shadows `"high chair"` (line 79):** `"hair": "Hair dryer"` is iterated before `"high chair": "High chair"`. Asking *"Do you have a high chair?"* matches `"hair"` inside `"chair"` and checks `equipment "Hair dryer"`.
  - **`"pet"` matches `"carpet"` (line 92):** *"The carpet is dirty"* replies *"I'm sorry, pets aren't allowed in this building."* (`"cat"` similarly matches `"location"`, `"vacation"`, etc.)
  - **`"car"` matches `"card"` (line 100):** In Owen's chat, *"When will the refund be on my card?"* replies with street parking rules (*"No parking on site. Street parking with paid zone..."*).
  - **Berlin `"pharmacy"` drops the pharmacy line (line 119):** Even without `"where is"`, asking `"Sunday pharmacy"` matches 4 lines in `kne-940f5a5a1162` and `.slice(0, 3)` discards the 4th line (`- pharmacies: only the emergency pharmacy...`), returning only supermarkets and Spätis.
- **Fix:** Use word-boundary regexes (`\b`), order specific intents before generic `"where is"` / `"late"` checks, sort `eqWords` keys longest-first, and match lines relevant to the user's specific keyword instead of taking `.slice(0, 3)`.

### 10. Scripted photo steps ignore the actual photo selected and force a fake photo on text replies
- **Location:** `prototype/js/engine.js` (lines 139, 231, 254–255)
- **Repro:** In `#anna`, advance to `07:49` (*"Could you send me a photo of the boiler display?"*).
  - **Case A:** Click the camera icon and pick the **FRITZ!Box router** photo (or upload any image).
  - **Case B:** Instead of sending a photo, type *"Sorry, my phone camera is broken, I cannot take a photo"*.
- **Observed:**
  - **Case A:** `guestPhoto()` ignores the chosen `photo` parameter and calls `guestSend()`, posting the **boiler `F.28` SVG** anyway and diagnosing the boiler.
  - **Case B:** `freeText()` calls `guestSend(text)`, and `exec()` still attaches `st.guest.photo` (`"boiler"`), so the guest's *"I cannot take a photo"* bubble is accompanied by the boiler photo and the agent thanks them for the photo and diagnoses `F.28`.
- **Fix:** Only auto-advance a photo step when the matching photo is sent (or pass through the actual photo), and do not attach `st.guest.photo` when the guest submitted text via `freeText()`.

### 11. Phone navbar theme toggle desyncs from the stage chrome
- **Location:** `prototype/js/stay.js` (lines 592–597), `prototype/js/stage.js` (lines 65, 121–127)
- **Repro:** Open `http://127.0.0.1:8770/prototype/#anna` and click the Moon (Dark theme) icon **inside the phone's top bar**.
- **Observed:** The page inside the iframe turns dark, but the phone's top status bar and `#screen` stay `#ffffff` light with black text, and the stage's **Light / Dark** toggle still shows `Light` pressed.
- **Fix:** Notify the parent stage (e.g. via `postMessage` or callback) when `stay.js:setTheme()` is triggered by the user.

### 12. Dismissing Lifeline leaves status bar inverted (black on white) and offers no way to reopen it
- **Location:** `prototype/js/stay.js` (lines 482–494, 570), `prototype/js/stage.js` (lines 64–67)
- **Repro:** Open **2 · Daniel**, advance to `23:46` (Lifeline opens), then click the `×` button (`data-act="hide-lifeline"`).
- **Observed:**
  1. Lifeline closes to reveal the light reservation page, but the phone status bar stays **pure black with white text** because `hide-lifeline` calls `stay.js`'s local `render(st)` without emitting through `FDEngine`, so `stage.js:onState()` never runs.
  2. Once closed, there is no button on the page to re-open Lifeline, and the verified backup key box code (`1937`) does not appear anywhere on the page — stranding the guest unless they use the stage's `Next` button or restart.
- **Fix:** Route `hide-lifeline` through `FDEngine` state/emit so the stage updates the status bar, and render a prominent "Open backup key (Lifeline)" banner/button in `#fd-now` while `st.lifeline` is active and hidden.

### 13. Owen's `Access My Apartment` section renders a lone step numbered `3`
- **Location:** `prototype/js/stay.js` (lines 214–229)
- **Repro:** Open **6 · Owen** (`rsv-4008fed7aa7f`) and expand **Access My Apartment**.
- **Observed:** Displays a single numbered step starting at **`3`**: `3  Back building, 3rd floor (top), no lift` (no steps 1 or 2), followed by an active *"Share access instructions via SMS or email"* button for a stay that ended 14 days ago.
- **Root cause:** `rsv-4008fed7aa7f` has no entries in `smart_locks.accessCodes` (`ctx.codes.length === 0`), so `personal = ctx.personalCode && ctx.codes.length` evaluates to `0` (falsy) and falls into the keybox branch where `buildingCode` and `keyBoxNo` are `null`, leaving only the hardcoded `<span class="tm">3</span>` row.
- **Fix:** Number steps dynamically from rendered items, and for past stays display an explicit *"Access expired on [date]"* message without a share button.

### 14. Non-functional interactive controls in `Upgrade Your Stay` and the `Call` screen
- **Location:** `prototype/js/stay.js` (lines 274–275, 499, 503, 514)
- **Repro & Observed:**
  1. **Towel Change stepper (line 274):** Clicking `+` only triggers a toast (`"Added to your stay"`); the `<output>` stays permanently at `0` and `−` stays `disabled`.
  2. **Express Cleaning checkbox resets on every render (lines 275, 514):** Checking the box toggles `aria-checked="true"`, but opening/closing chat or advancing any step triggers `render(st)` → `fillUpgrade(st)`, which unconditionally replaces `body("upgrade").innerHTML` and resets the checkbox back to `aria-checked="false"`. (This unconditional innerHTML replacement also wipes focus and WiFi copy feedback across `fillAccess`/`fillThings`/`fillUpgrade`/`fillPromises`.)
  3. **Call overlay buttons & timer (lines 499, 503):** During Hoffmann's `03:12` voice call, **Speaker / Laut** and **End / Ende** are plain `<span class="cbtn">` elements with no click handler, so the guest cannot mute or end the call. The call timer (`secs`) only recalculates when transcript lines arrive instead of ticking every second.
- **Fix:** Persist upgrade selections in state (and diff/skip unchanged section renders); convert call controls to `<button>` elements with handlers and run a 1-second timer while `st.call.status === "live"`.

### 15. Carlos's `Parking` section contradicts the Front Desk's garage remote fix
- **Location:** `prototype/js/stay.js` (line 182), `prototype/js/brain.js` (line 104), `prototype/js/scenarios.js` (lines 244–251)
- **Repro:** Open **5 · Carlos**, advance to `14:40` (Front Desk confirms *"Your key and the garage remote will be together in key box 4.1"*), then open the **Parking** accordion.
- **Observed:** The **Parking** section still reads: *"Garage space no. 17. **Remote control is in the kitchen drawer left of the stove.** Entry from Kanalgasse."* directly contradicting the scenario's own fix.
- **Fix:** Update the parking instructions in state (or patch `ctx.garage`) when Olena places the remote in key box 4.1.

### 16. Standalone `stay.html` mobile view: `.fd-dev` bar overlaps navbar controls
- **Location:** `prototype/css/frontdesk.css` (line 251), `prototype/js/stay.js` (lines 628–635)
- **Repro:** Open `http://127.0.0.1:8770/prototype/stay.html?s=anna` at a mobile viewport (`390×844`).
- **Observed:** `.fd-dev` (`top: 12px; left: 162px; width: 201px; height: 26px; z-index: 90`) overlaps `.ark-preferences` (`top: 30px; left: 228px; width: 127px; height: 32px`), obscuring the `EN/DE` and `Light/Dark` controls. Additionally, clicking `Next ▸` at the end of a scenario does nothing (no restart button in standalone mode).
- **Fix:** Anchor `.fd-dev` to the bottom or top-above-nav with body padding, and switch `Next ▸` to `Restart` when `st.done` is true.

---

## Low / Polish & i18n

### 17. Inline Fix Tracker card in chat stays red `"High · on it"` after resolution
- **Location:** `prototype/js/stay.js` (line 415)
- **Repro:** Complete **1 · Anna** through Monday confirmation (`Yes, it's warm`) and scroll up in chat to the `08:52` inline tracker card.
- **Observed:** While the main page card shows green **`RESOLVED`**, the live inline tracker in chat still displays a red `fd-badge--urgent` badge reading **`HIGH · ON IT`** because line 415 hardcodes `fd-badge--urgent` and never checks `k.status === "confirmed"` or `"resolved"`.
- **Fix:** Share the badge-selection helper between `caseCard()` and `cardHtml()`.

### 18. Visual overlaps inside the phone and director panel
- **Location:** `prototype/index.html` (lines 30, 80, 148), `prototype/css/ark.css` (`.toast`), `prototype/css/frontdesk.css` (lines 123, 195), `prototype/js/stage.js` (line 99)
- **Observed:**
  1. **Home indicator strikes through chat footer:** `.home-ind` (`bottom: 8px`) cuts straight across `.fd-chat-foot` (*"YOU'RE CHATTING WITH AN AI · A PERSON IS ONE TAP AWAY"*).
  2. **Toast collides with FAB:** Triggering any toast on the main page (e.g. clicking `+` on Towel Change or *Share access instructions*) renders `.toast` (`bottom: 1.5rem; left: 50%`) directly over `.fd-fab` (`bottom: 1rem; left: 50%`), making both unreadable.
  3. **Oversized number in `"Any news?"` metric caption:** `.metric b { font-size: 1.6rem }` (`index.html:80`) unintentionally matches `<b>2</b>` inside `<small>` (`stage.js:99`), rendering an oversized `2` inline with `script:`. Use `.metric > b`.
  4. **Header wrapping in `Coming up`:** At `1440×960`, `Coming up` and the shortcut hint wrap awkwardly with `1–6` orphaned on a second line.

### 19. Incomplete German (`DE`) localization and stale photo picker on language switch
- **Location:** `prototype/js/stay.js` (lines 116–117, 173, 192, 194, 201, 226–230, 263, 274–275, 335, 400, 411, 415, 417, 455–458), `prototype/js/engine.js` (lines 238, 261), `prototype/stay.html` (lines 58, 74)
- **Observed:**
  - Switching `EN` ↔ `DE` never updates `#fd-picker` because `picker._built` stays `true` (line 455), leaving `"Send a photo"` / `"Upload from your phone"` in the original language.
  - In German mode (including **3 · Hoffmann**, which defaults to German), multiple strings remain hardcoded in English: `Open in Google Maps`, `Reservation ID:`, `Booked on Airbnb`, `BOOKED` badge, `Front Desk · AI`, `Held for you until`, `Live on your page`, `Back on your card in 3–5 days.`, `€45` format, footer links (`Terms & Conditions`, `Privacy Policy`, `Contact`), toasts (`Added to your stay`, `Instructions sent by SMS`, `Opens a secure payment link`), `composition()` (`infant` / `dog`, also unpluralized), and `engine.js` fallback messages (*"I'm checking that with a colleague..."*, *"Thanks for the photo..."*).

### 20. Stage keyboard shortcuts stop working once focus is inside the phone iframe
- **Location:** `prototype/js/stage.js` (lines 148–154)
- **Repro:** Click any button or area inside the phone screen, then press `Space`, `A`, `R`, or `1–6`.
- **Observed:** Nothing happens because keydown events inside `iframe#stay` do not bubble to the parent document's `keydown` listener.
- **Fix:** Forward non-input keydown events from `stay.html` to `window.parent` (or attach a listener on `frame.contentDocument`).

### 21. `First reply` metric corrupted after sending an ad-hoc photo
- **Location:** `prototype/js/engine.js` (lines 257–265)
- **Repro:** Open chat on `#anna`, attach and send a photo outside a photo step, wait 10 seconds, then advance to a scripted agent reply.
- **Observed:** `guestPhoto()` sets `state.lastGuestAt = Date.now()` but never records `firstReplyMs` or clears `lastGuestAt = 0` when its reply fires, causing the elapsed wait time to pollute the next `firstReplyMs` measurement.

### 22. Minor polish: dead `#` links and redundant `#` in Kanalblick door instructions
- **Location:** `prototype/stay.html` (lines 24, 58), `prototype/js/stay.js` (line 226)
- **Observed:** The navbar logo link and footer links (`Terms & Conditions`, `Privacy Policy`, `Contact`) point to `href="#"` (jumping scroll to top). In Kanalblick (`Carlos`/`Henrik`), step 1 displays `Building door · 4471#` alongside `Keypad next to the bells, then #` even though the code already includes the trailing `#`.
