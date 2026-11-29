/* Arbio Front Desk prototype · scenarios
 * Six situations from SITUATIONS.md, replayed the way the guest would experience them with
 * Front Desk. World events come from the data pack's "what can still happen" lists; the
 * tool calls name real records, so judges can check every claim against the data.
 */
window.FDScenarios = (function () {
  "use strict";

  function row(state, at, label, sub) { return { state: state, at: at || "", label: label, sub: sub || "" }; }
  function setCase(st, c) {
    var i = st.cases.findIndex(function (x) { return x.id === c.id; });
    if (i >= 0) st.cases[i] = Object.assign({}, st.cases[i], c); else st.cases.push(c);
  }
  function getCase(st, id) { return st.cases.find(function (x) { return x.id === id; }); }
  function promise(st, text, owner, due, state) {
    var p = st.promises.find(function (x) { return x.text === text; });
    if (p) { p.owner = owner || p.owner; p.due = due || p.due; p.state = state || p.state; }
    else st.promises.push({ text: text, owner: owner, due: due, state: state || "open" });
  }
  function keep(st, text) { var p = st.promises.find(function (x) { return x.text === text; }); if (p) p.state = "kept"; }
  function noon(f, st) { return st.choices.checkout === "noon"; }
  function notNoon(f, st) { return st.choices.checkout !== "noon"; }

  var list = [];

  /* ------------------------------------------------------------------ S01 Anna */
  list.push({
    id: "anna", situation: "S01", guest: "Anna Zielińska", title: "The heating stops on a cold Saturday",
    blurb: "Toddler, 15 °C, boiler F.28. Snap to Solve, Fix Tracker, Choice Card, closure.",
    rsv: "rsv-3eeb36b503f1", day: "2026-11-28", start: "07:46", battery: 0.71, todayChasers: 2,
    setup: function (st) { st.eyebrow = "Your stay · night 3 of 5"; },
    steps: [
      { at: "07:48", guest: { label: "No heating, boiler shows F.28", match: /heat|heiz|boiler|therme|f\.?\s?28|cold|kalt|hot water|warmwasser|radiator/i, text: "Hello, there is no heating and no hot water since the night. The boiler in the bathroom shows F.28. It is 15 degrees in the apartment and our son is 2 years old. Please help." } },
      { agent: { text: "Good morning Anna, I'm sorry, that's a cold start with a little one. Could you send me a photo of the boiler display? Then I can tell you exactly what it means.", nx: "Next: your photo, then the fix" },
        calls: [["get_stay_context", "rsv-3eeb36b503f1 · 2 adults + son (2) · Loft 31 · until Tue 1 Dec"], ["get_live_status", "unt-a80ad179fd0b · own gas boiler (Vaillant ecoTEC, 2009) · not a building outage"], ["history", "Same boiler failed with F.28 on 11 Nov · technician: \"we recommend replacing it\""]],
        apply: function (st) {
          st.moment = "problem";
          setCase(st, { id: "heating", area: "Heating", title: "No heating or hot water", severity: "high", status: "diagnosing",
            steps: [row("done", "07:48", "You reported it", "Boiler display: F.28"), row("now", "", "Diagnosis", "Send a photo of the display"), row("next", "", "Fix"), row("next", "", "You confirm it's warm again")], nextUpdate: "07:55" });
        } },
      { at: "07:49", guest: { label: "Send a photo of the display", text: "", photo: "boiler", photoLabel: { en: "the boiler display", de: "dem Heizungsdisplay" } } },
      { agent: { text: "Thanks. F.28 means the boiler didn't ignite. You can try one reset: press the round button with the flame symbol for about 3 seconds, then wait 2 minutes.\n\nIf it starts, great. If F.28 comes back, please don't try again. I'll get a technician.", nx: "Tell me in 2 minutes whether it's running", card: { type: "howto", photo: "reset" } },
        calls: [["vision", "Display reads \"F.28\" · Vaillant ecoTEC"], ["resolve_fact", "kne-0c2424dac83b · F.28 = no ignition · guest may reset once, then technician"]],
        apply: function (st) { setCase(st, { id: "heating", steps: [row("done", "07:48", "You reported it", "Boiler display: F.28"), row("done", "07:49", "Diagnosed from your photo", "F.28: the boiler didn't ignite"), row("now", "", "One reset, by you", "Flame button, 3 seconds"), row("next", "", "You confirm it's warm again")], nextUpdate: "08:00" }); } },
      { at: "08:31", guest: { label: "F.28 came back", match: /\b(back|again|wieder|still|immer noch|stopped|didn'?t|did not|not work\w*|cold|kalt)\b|f\.?\s?28/i, text: "We did it, it worked for some time and now it shows F.28 again. The radiators are getting cold again." } },
      { agent: { text: "Thank you for trying. Please don't reset it again. Since the reset didn't hold, I'm treating this as urgent and booking a technician for today.\n\nUntil then, the electric heater in the hallway cupboard works best in the bedroom. Two more are on their way to you.", nx: "Technician confirmed by 09:15" },
        calls: [["severity", "Urgent · child under 3 · 15 °C · weekend · reset failed"], ["request_approval", "Sophie Wendt (Property Management on call) · weekend call-out 180 € + hours · owner away until Mon"], ["create_task", "Sophie · bring 2 more heaters today (Berlin shops are closed on Sunday)"], ["hold_option", "Family room with a cot, Hotel Nordlicht · held until 18:30"]],
        apply: function (st) {
          setCase(st, { id: "heating", severity: "urgent", status: "planned",
            steps: [row("done", "07:48", "You reported it", "Boiler display: F.28"), row("done", "08:31", "Reset tried, F.28 came back"), row("now", "", "Booking a technician", "Confirmed by 09:15"), row("next", "", "Repair"), row("next", "", "You confirm it's warm again")],
            hold: "<b>Plan B on hold:</b> a family hotel room for tonight, if it can't be fixed today.", nextUpdate: "09:15" });
          promise(st, "Technician confirmed", "Front Desk", "by 09:15");
        } },
      { at: "08:52", world: { label: "Approval and technician slot", text: "Sophie approved the weekend call-out in one click · Haustechnik Kowalczyk: today 16:00" },
        l2: { kind: "approval", key: "anna-callout", title: "Weekend call-out for Loft 31", amount: "180 € call-out + hours",
          detail: "Haustechnik Kowalczyk can come today at 16:00 at the weekend rate. Over the owner's 300 € line, and the owner is away until Monday, so the person on call decides.",
          approver: "Sophie Wendt · Property Management on call", told: "Technician confirmed by 09:15" },
        calls: [["approval", "PM on call approved the weekend call-out (owner out of office until Mon) · 08:49"], ["book_technician", "Haustechnik Kowalczyk · today 16:00 · weekend rate"]] },
      { agent: { text: "Update: a technician from Haustechnik Kowalczyk is booked for today at 16:00. Sophie from our Berlin team brings two more heaters at about 12:40. And if it can't be fixed today, a family hotel room is on hold for you tonight.", nx: "Next update by 12:00, or as soon as anything changes", card: { type: "tracker", caseId: "heating" } },
        apply: function (st) {
          setCase(st, { id: "heating", steps: [row("done", "07:48", "You reported it", "Boiler display: F.28"), row("done", "08:31", "Reset tried, F.28 came back"), row("done", "08:52", "Technician booked", "Haustechnik Kowalczyk · today 16:00"), row("now", "12:40", "Sophie brings 2 more heaters", "Around 12:40"), row("next", "16:00", "Repair"), row("next", "", "You confirm it's warm again")], nextUpdate: "12:00" });
          keep(st, "Technician confirmed");
          promise(st, "Technician today at 16:00", "Kowalczyk", "today 16:00");
          promise(st, "Two more heaters", "Sophie", "about 12:40");
          promise(st, "Next update", "Front Desk", "by 12:00");
        } },
      { at: "09:10", guest: { label: "Thank you!", match: /\b(thanks?|thank you|danke|relief|great|perfect|ok(ay)?)\b/i, text: "Thank you, that's a relief. We'll put the heater in the bedroom." } },
      { agent: { text: "Good plan. Keep the bedroom door closed and it warms up faster. I'll be back in touch by 12:00 at the latest.", final: true } },
      { at: "11:58", world: { label: "Update due", text: "Promise \"Next update by 12:00\" is due" }, calls: [["promise_check", "Update due 12:00 · Sophie's ETA known · send it"]] },
      { agent: { text: "As promised, an update: Sophie leaves in a few minutes and will be with you at about 12:40. The technician is still confirmed for 16:00.", nx: "Next: Sophie at the door around 12:40" }, apply: function (st) { keep(st, "Next update"); } },
      { at: "12:31", world: { label: "Sophie is on her way", text: "Sophie Wendt shares her ETA: 9 min" },
        apply: function (st) { var c = getCase(st, "heating"); c.steps[3] = row("now", "12:40", "Sophie brings 2 more heaters", "On her way · 9 min"); } },
      { at: "12:40", world: { label: "Heaters delivered", text: "Sophie: 2 heaters delivered to Loft 31 (photo attached)" },
        apply: function (st) {
          setCase(st, { id: "heating", steps: [row("done", "07:48", "You reported it", "Boiler display: F.28"), row("done", "08:31", "Reset tried, F.28 came back"), row("done", "08:52", "Technician booked", "Haustechnik Kowalczyk · today 16:00"), row("done", "12:40", "Sophie brought 2 more heaters"), row("now", "16:00", "Repair", "Technician comes at 16:00"), row("next", "", "You confirm it's warm again")], nextUpdate: "16:00" });
          keep(st, "Two more heaters");
        } },
      { agent: { text: "Sophie has dropped off the two heaters. Next is the technician at 16:00. I'll message you as soon as I know more.", nx: "Next update at 16:00" } },
      { at: "16:02", world: { label: "Technician on site", text: "Haustechnik Kowalczyk arrived at Loft 31" },
        apply: function (st) { var c = getCase(st, "heating"); c.steps[4] = row("now", "16:02", "Repair in progress", "The technician is with you"); keep(st, "Technician today at 16:00"); } },
      { at: "16:45", world: { label: "Technician note", text: "Ignition electrode broken. The part arrives Monday. No safe temporary fix." },
        calls: [["event", "technician_note · part arrives Mon · no safe temporary fix"], ["gate", "No fix within 12 h + child under 3 → offer the options now, before she asks"], ["hold_option", "Hotel Nordlicht family room with cot · Sat + Sun · held until 18:30"], ["hold_option", "Third heater from Sophie tonight · refund for nights without heating"], ["schedule", "Repair Mon 08:00 · check it works before Hannah Fischer arrives Tue 15:00"]],
        apply: function (st) {
          setCase(st, { id: "heating", hold: null, steps: [row("done", "07:48", "You reported it", "Boiler display: F.28"), row("done", "12:40", "Sophie brought 2 more heaters"), row("bad", "16:45", "A part is broken", "It arrives Monday. No safe temporary fix"), row("now", "", "Your choice for tonight", "Options held until 18:30"), row("next", "Mon", "Repair with the new part"), row("next", "", "You confirm it's warm again")], nextUpdate: "18:30" });
        } },
      { agent: { text: "Anna, I'm sorry. The technician found a broken part that only arrives on Monday, and there's no safe temporary fix. You don't have to spend another cold night. What works best for your family?" },
        choice: { id: "anna-plan", heldUntil: "18:30", default: "hotel",
          options: [
            { id: "hotel", label: "Hotel tonight and Sunday", sub: "Family room with a cot at Hotel Nordlicht, 12 min by taxi. Hotel and taxi paid by us. Back on Monday when it's warm.", reply: "The hotel, please." },
            { id: "heaters", label: "Stay, with 3 heaters", sub: "Sophie brings a third heater tonight. We refund the nights without heating.", reply: "We'll stay with the heaters." },
            { id: "end", label: "End the stay early", sub: "Full refund for the unused nights.", reply: "We'd like to end the stay." }],
          branches: {
            hotel: [{ agent: { text: "Done. A family room with a cot is booked at Hotel Nordlicht, Danziger Straße, for tonight and Sunday. A taxi picks you up at 17:30. Hotel and taxi are paid by us, and the nights without heating are refunded.", nx: "Taxi at 17:30 · we'll message you on Monday when it's warm" },
              calls: [["book_option", "Hotel Nordlicht family room · Sat + Sun · within weekend authority"], ["book_taxi", "17:30 · Lindenhofer Straße 38"], ["create_task", "Guest Experience · refund the nights without heating · by Wed 2 Dec"], ["create_task", "Sophie · Mon after the repair: check the flat is warm before the family returns"]],
              apply: function (st) { var c = getCase(st, "heating"); c.steps[3] = row("done", "16:47", "Hotel booked for tonight and Sunday", "Taxi at 17:30"); c.hold = "<b>Tonight:</b> Hotel Nordlicht, family room with a cot. Taxi at 17:30."; c.nextUpdate = "Mon 10:00"; promise(st, "Refund for the nights without heating", "Guest Experience", "by Wed 2 Dec"); promise(st, "Taxi to the hotel", "Front Desk", "17:30"); } }],
            heaters: [{ agent: { text: "OK. Sophie brings a third heater by 18:30, and we refund the nights without heating. If it gets too cold, write to me any time tonight and I'll book the hotel.", nx: "Third heater by 18:30" },
              calls: [["create_task", "Sophie · third heater · by 18:30"], ["create_task", "Guest Experience · refund the nights without heating"]],
              apply: function (st) { var c = getCase(st, "heating"); c.steps[3] = row("done", "16:47", "You're staying, with 3 heaters", "Third heater by 18:30"); c.nextUpdate = "Mon 10:00"; promise(st, "Third heater", "Sophie", "by 18:30"); promise(st, "Refund for the nights without heating", "Guest Experience", "by Wed 2 Dec"); } }],
            end: [{ agent: { text: "Understood. You can leave whenever suits you. We'll refund the unused nights in full, and a taxi is on us if you need one.", nx: "Refund confirmed by email within the hour" },
              calls: [["refund", "Unused nights Sat–Tue · full · FinOps queue"], ["calendar", "Block Loft 31 until the repair is verified"]],
              apply: function (st) {
                st.moment = "after"; st.eyebrow = "Stay ended 28 Nov";
                var c = getCase(st, "heating");
                c.status = "confirmed"; c.hold = null; c.nextUpdate = null;
                c.steps = [row("done", "07:48", "You reported it", "Boiler display: F.28"), row("done", "12:40", "Sophie brought 2 more heaters"), row("bad", "16:45", "A part is broken", "It arrives Monday"), row("done", "16:47", "You ended the stay early", "Full refund for the unused nights")];
                promise(st, "Refund for the unused nights", "Guest Experience", "within the hour");
              } }]
          } } },
      // If Anna ended her stay early, the repair is verified by staff, not by a guest who has left.
      { day: "2026-11-30", at: "09:40", when: function (f, st) { return st.choices["anna-plan"] === "end"; }, world: { label: "Repair done", text: "Kowalczyk: new ignition electrode fitted · boiler running · 21 °C" },
        calls: [["verify", "Sophie checks the flat is warm before the next guest (Hannah Fischer, Tue 15:00) · Anna has left, no guest confirmation needed"], ["refund", "Unused nights refunded · Guest Experience"]],
        apply: function (st) { st.promises.forEach(function (p) { if (/Refund/.test(p.text)) p.state = "kept"; }); } },
      { when: function (f, st) { return st.choices["anna-plan"] === "end"; }, agent: { text: "One last update, Anna: your refund for the unused nights has been sent and will be on your card in 3–5 days. We're sorry your stay ended this way.", final: true } },
      { day: "2026-11-30", at: "09:40", when: function (f, st) { return st.choices["anna-plan"] !== "end"; }, world: { label: "Repair done", text: "Kowalczyk: new ignition electrode fitted · boiler running · 21 °C" },
        calls: [["event", "technician_note · fixed"], ["verify", "Waiting for the guest to confirm before closing the case"]],
        apply: function (st) { var c = getCase(st, "heating"); c.severity = "high"; c.steps = [row("done", "Sat", "You reported it", "Boiler display: F.28"), row("done", "Sat", "Plan for the weekend"), row("done", "09:40", "Repaired with the new part", "Running again, 21 °C"), row("now", "", "You confirm it's warm again")]; c.hold = null; c.nextUpdate = null; } },
      { when: function (f, st) { return st.choices["anna-plan"] !== "end"; }, agent: { text: "Good news: the boiler is repaired and the flat is warming up. Is it warm again?" },
        choice: { id: "anna-confirm", default: "yes", options: [{ id: "yes", label: "Yes, it's warm", reply: "Yes, it's warm again. Thank you!" }, { id: "no", label: "Not yet", reply: "Not yet." }],
          branches: {
            yes: [{ agent: { text: "Wonderful. I've closed the case. The refund for the cold nights is on its way (3–5 days). Enjoy your last night in Berlin!", final: true },
              calls: [["close_case", "Fix verified: technician note + guest confirmation"], ["watch", "90-day repeat watch on this boiler · owner decision on replacement opened for Jonas"]],
              apply: function (st) { st.moment = "stay"; var c = getCase(st, "heating"); c.status = "confirmed"; c.steps[3] = row("done", "09:44", "You confirmed it's warm again"); st.promises.forEach(function (p) { if (p.text.indexOf("Taxi") === 0 || p.text.indexOf("Third") === 0) p.state = "kept"; }); } }],
            no: [{ agent: { text: "Thanks for telling me. I've asked the technician to come back today. You'll have a time by 11:00.", nx: "A time by 11:00" },
              calls: [["reopen_case", "Guest says it's not warm yet · technician recalled · update due 11:00"]],
              apply: function (st) {
                st.moment = "problem";
                setCase(st, { id: "heating", status: "in_progress", severity: "high", hold: null, nextUpdate: "11:00",
                  steps: [row("done", "Sat", "You reported it", "Boiler display: F.28"), row("done", "09:40", "Repaired with the new part"), row("bad", "09:44", "You told us it's not warm yet"), row("now", "", "Technician comes back", "A time by 11:00"), row("next", "", "You confirm it's warm again")] });
                promise(st, "Technician visit time", "Front Desk", "by 11:00");
              } }]
          } } }
    ]
  });

  /* ------------------------------------------------------------------ S02 Daniel */
  list.push({
    id: "daniel", situation: "S02", guest: "Daniel Okafor", title: "A late arrival at the studio",
    blurb: "Lock battery at 9 %. Risk radar, heads-up, Live Arrival Guide, Lifeline at 23:46.",
    rsv: "rsv-198d6c3f0eda", day: "2026-11-28", start: "09:58", battery: 0.62, todayChasers: 1, flags: ["prevention"],
    setup: function (st) { st.eyebrow = "Arriving tonight"; st.moment = "before"; st.readiness = { kind: "late", title: "Ready for your late arrival", text: "Self check-in works at any hour. Your code opens all three doors from 15:00." }; },
    steps: [
      { at: "10:00", world: { label: "Morning risk radar", text: "Lock Lindenhof 11 battery 9 % · arrival 23:30, after the evening shift · two backup key box codes on file" },
        calls: [["radar", "sml-a8eb8ee4c426 battery 9 % + arrival 23:30 → task before 20:00"], ["truth_layer", "Backup key box: 2580 (unit note) vs 1937 (kne-c0ef2ad3446e) → conflict, locked until checked on site"], ["create_task", "Sophie (on call, has a car) · change 4×AA in lock 11 + check the key box code · the flat is empty"]] },
      { at: "12:46", when: function (f) { return f.prevention; }, world: { label: "Batteries changed", text: "Sophie (at Lindenhof for Loft 31): new batteries in lock 11, key box code checked on site: 1937" },
        calls: [["device", "sml-a8eb8ee4c426 battery 100 %"], ["truth_layer", "Backup code verified on site: 1937 · unit note corrected"]] },
      { at: "12:46", when: function (f) { return !f.prevention; }, world: { label: "Key box checked", text: "Sophie (at Lindenhof for Loft 31) checked the key box: 1937. The lock batteries could not be done before her next call-out." },
        calls: [["truth_layer", "Backup code verified on site: 1937 · unit note corrected"], ["task", "Lock batteries still open · reassigned to the evening on-call"]] },
      { at: "18:00", sys: "Heads-up", agent: { text: "Hi Daniel, everything is ready for your arrival tonight. Your code 833445 opens the gate, the house door and your apartment. Open this page once now while you have internet: it then works offline.\n\nOne heads-up: because of building works, the heating and hot water in your building are off until Monday. There's an electric heater in your studio, and you won't pay full price for those nights.", nx: "At the door tonight, this page helps you at any hour" },
        calls: [["affected_stays", "Building incident bld-c4dd6b9eba2c (front building heating, until Mon) → Daniel, arriving 23:30"], ["create_task", "Sophie · electric heater into Studio 11 before arrival"], ["create_task", "Guest Experience · partial refund for the nights without heating"]],
        apply: function (st) { st.banners = [{ title: "Building works", text: "Heating and hot water in your building are off until Monday. An electric heater is ready in your studio." }]; } },
      { at: "18:30", when: function (f) { return !f.prevention; }, world: { label: "Battery critical", text: "Apartment smart lock Lindenhof 11: battery critical (5 %)" },
        calls: [["radar", "Battery 5 % · nobody can reach the flat before 23:40 → Lifeline armed: backup code verified, night phone briefed"]] },
      { at: "22:10", guest: { label: "Flight delayed, there ~23:40", match: /\b(delay\w*|late|later|später|verspät\w*|flight|flug|arriv\w*|23[:.]\d\d)\b/i, text: "Flight delayed, I will be there around 23:40." } },
      { agent: { text: "No problem at all, self check-in works at any hour. When you reach the big wooden gate next to the bakery, just open this page. It follows you door by door.", nx: "See you at the gate around 23:40" },
        calls: [["update_eta", "rsv-198d6c3f0eda · ETA 23:40"]],
        apply: function (st) { st.moment = "arrival"; st.readiness = null; st.arrival = { code: "833445", doors: [row("now", "", "Courtyard gate", "Big wooden gate next to the bakery. Keypad on the left."), row("next", "", "Front building door", "First door on the left. After 22:00 use your code."), row("next", "", "Apartment 11", "1st floor, door on the left. Code, then ✓.")] }; } },
      { at: "23:41", world: { label: "Gate opened", text: "Courtyard gate opened with Daniel's personal code" },
        apply: function (st) { st.wantPage = true; st.battery = 0.09; st.arrival.doors[0] = row("done", "23:41", "Courtyard gate"); st.arrival.doors[1].state = "now"; } },
      { at: "23:44", world: { label: "House door opened", text: "Front building door opened with Daniel's personal code" },
        apply: function (st) { st.arrival.doors[1] = row("done", "23:44", "Front building door"); st.arrival.doors[2].state = "now"; } },
      { at: "23:46", when: function (f) { return f.prevention; }, world: { label: "Apartment door unlocked", text: "Lock Lindenhof 11 unlocked with Daniel's code" },
        apply: function (st) { st.arrival.doors[2] = row("done", "23:46", "Apartment 11"); st.arrival.welcome = true; st.eyebrow = "Your stay · night 1 of 3"; } },
      { when: function (f) { return f.prevention; }, agent: { text: "Welcome to Berlin, Daniel! The heater is next to the bed. Wifi: Lindenhof-11 / Kastanie-2203. Sleep well.", final: true } },
      { at: "23:46", when: function (f) { return !f.prevention; }, world: { label: "Lock not reachable", text: "Keypad Lindenhof 11: code entered, lock not reachable" },
        calls: [["device_events", "Gate 23:41 + house door 23:44 with Daniel's code → he is in the staircase"], ["send_backup_access", "Key box code 1937 (verified on site 12:46) · on the page + SMS to +234 000 789 3990"], ["create_task", "Backup key is out · check at the next cleaning"], ["schedule", "Page Marek (night phone) if no \"I'm in\" within 10 min"]],
        apply: function (st) { st.wantPage = true; st.battery = 0.08; st.arrival.doors[2] = row("bad", "23:46", "Apartment 11", "The lock didn't respond"); st.lifeline = { code: "1937", shown: false, hidden: false }; } },
      { when: function (f) { return !f.prevention; }, delay: 500, agent: { text: "Your code worked at the gate and the house door, but the lock on your door didn't respond. No problem: the backup key takes a minute. I've also sent the steps by SMS, because your battery is low.", nx: "Tap \"I'm in\" when you're inside. I'll stay with you" } },
      { at: "23:48", when: function (f) { return !f.prevention; }, openChat: false, guest: { label: "I'm in", match: /\b(i'?m in|i am in|inside|got in|made it|bin drin|drinnen)\b/i, text: "I'm in! Thank you." } },
      { when: function (f) { return !f.prevention; }, agent: { text: "Welcome to Berlin, Daniel! Leave the key on the table and we'll collect it. The heater is next to the bed, and the wifi is Lindenhof-11 / Kastanie-2203. Sleep well.", final: true },
        calls: [["close_case", "Guest confirmed he's inside · night phone not needed"], ["create_task", "Sophie · Sun: change the lock batteries, put the backup key back"]],
        apply: function (st) { st.lifeline = null; st.arrival.doors[2] = row("done", "23:48", "Apartment 11", "With the backup key"); st.arrival.welcome = true; st.eyebrow = "Your stay · night 1 of 3"; } }
    ]
  });

  /* ------------------------------------------------------------------ S06 Hoffmann */
  list.push({
    id: "hoffmann", situation: "S06", guest: "Markus Hoffmann", title: "A beeping detector at 03:12, then check-out",
    blurb: "Voice in German at night, then an instant late check-out from the live cleaning plan.",
    rsv: "rsv-20f03ee86992", day: "2026-11-28", start: "03:10", battery: 0.31, todayChasers: 3, lang: "de",
    setup: function (st) { st.eyebrow = "Ihr Aufenthalt · letzte Nacht"; },
    steps: [
      { at: "03:12", call: { label: "Call the front desk", lang: "de-DE", calls: [["voice", "Inbound call · guest line · German detected · rsv-20f03ee86992 matched by caller ID"]],
        lines: [
          { who: "guest", text: "Hallo? Der Rauchmelder im Kinderzimmer piept alle paar Sekunden. Die Kinder können nicht schlafen." },
          { who: "agent", text: "Guten Abend, hier ist die Arbio Rezeption. Das tut mir leid. Kurze Frage zuerst: Riechen Sie Rauch, oder ist es ein lauter Dauerton?", calls: [["triage", "Safety first: smoke? continuous alarm? → no"]] },
          { who: "guest", text: "Nein, kein Rauch. Nur ein kurzes Piepen, immer wieder." },
          { who: "agent", text: "Dann ist der Melder am Ende seiner Lebensdauer. Sie dürfen ihn gegen den Uhrzeigersinn von der Halterung an der Decke drehen und auf den Tisch legen. Wir setzen heute Vormittag einen neuen ein.", calls: [["resolve_fact", "kne-43feb2ed2cf0 · 10-year battery, installed 2016 · end of life · twist-off allowed"]] },
          { who: "guest", text: "Okay … er ist ab. Endlich Ruhe. Danke!" },
          { who: "agent", text: "Gern. Gute Nacht! Ich schicke Ihnen eine kurze Zusammenfassung per SMS." }] } },
      { at: "03:15", sys: "SMS", agent: { text: "Zusammenfassung unseres Anrufs:\n• Rauchmelder im Kinderzimmer abgenommen\n• Neuer Melder: heute Vormittag, Katharina aus unserem Wiener Team bringt ihn\n• Fragen? Einfach hier antworten, rund um die Uhr.", nx: "Neuer Melder bis 11:30" },
        calls: [["create_task", "Katharina Gruber (on call) · spare detector from the Vienna office · fit before 12:00"], ["radar", "All Hofgarten detectors are from 2016 · property task: replace them all"]],
        apply: function (st) {
          st.moment = "problem";
          setCase(st, { id: "detector", area: "Sicherheit", title: "Rauchmelder Kinderzimmer", severity: "medium", status: "planned", steps: [row("done", "03:13", "Melder abgenommen", "Am Telefon gelöst"), row("now", "", "Neuer Melder", "Katharina · bis 11:30"), row("next", "", "Fertig")], nextUpdate: "11:30" });
          promise(st, "Neuer Rauchmelder", "Katharina", "bis 11:30");
        } },
      { at: "08:40", guest: { label: "Bis 13 Uhr bleiben?", match: /\b(13|later|länger|bleiben|stay|check-?out|auschecken|zug|train)\b/i, text: "Guten Morgen. Wir haben kaum geschlafen. Können wir bitte bis 13 Uhr bleiben? Unser Zug geht erst um 14:30." } },
      { agent: { text: "Guten Morgen! Bis 12:00 können Sie gern bleiben, kostenlos. 13:00 geht heute leider nicht: Die nächste Familie kommt an, und die Reinigung dauert drei Stunden.\n\nSoll ich 12:00 für Sie eintragen?" },
        calls: [["get_unit_timeline", "Next arrival today: Berger family (asked for early check-in) · cleaning takes 3 h · Dario planned 11:00"], ["plan", "Check-out 12:00 + a second cleaner (Mirela) → ready ~14:00 · 13:00 would push the Bergers to 16:00"]],
        apply: function (st) { st.moment = "checkout"; st.checkout = { choiceId: "checkout", options: [{ id: "noon", label: "Bis 12:00", sub: "Heute kostenlos · Code wird verlängert", state: "pick" }, { id: "ten", label: "10:00", sub: "Wie gebucht", state: "ok" }, { id: "one", label: "13:00", sub: "Nicht möglich, die nächste Familie kommt", state: "no" }], chosen: null, checklist: ["Fenster schließen", "Licht ausschalten", "Tür zuziehen, sie sperrt von selbst"] }; },
        choice: { id: "checkout", default: "noon", options: [{ id: "noon", label: "Bis 12:00 · kostenlos", sub: "Ihr Code wird bis 12:00 verlängert", reply: "Ja, bis 12:00 bitte!" }, { id: "ten", label: "10:00 wie geplant", sub: "Standard-Check-out", reply: "Danke, wir gehen um 10:00." }],
          branches: {
            noon: [{ agent: { text: "Erledigt: Check-out bis 12:00, Ihr Code ist verlängert. Beim Gehen einfach die Tür zuziehen, sie sperrt von selbst. Gute Reise nach Hause!", nx: "Neuer Rauchmelder bis 11:30" },
              calls: [["change_checkout", "rsv-20f03ee86992 → 12:00"], ["extend_access_code", "779659 valid until 12:00 (Top 7 + building door)"], ["update_job", "Departure cleaning → 12:00 (Dario) + Mirela as second cleaner"]],
              apply: function (st) { st.checkout.chosen = "noon"; st.checkout.options[0].state = "chosen"; st.checkoutTime = "12:00"; } }],
            ten: [{ agent: { text: "Alles klar, dann 10:00 wie geplant. Gute Reise nach Hause!", final: true }, apply: function (st) { st.checkout.chosen = "ten"; st.checkout.options[1].state = "chosen"; } },
              { at: "10:02", world: { label: "Check-out", text: "Apartment door closed · code 779659 expired at 10:00" },
                calls: [["update_job", "Departure cleaning stays as planned · ready for the Bergers by 15:00"]],
                apply: function (st) { st.moment = "after"; st.eyebrow = "Aufenthalt beendet"; st.checkout = null; } },
              { agent: { text: "Danke für Ihren Aufenthalt, Familie Hoffmann! Den neuen Rauchmelder setzen wir heute noch ein. Gute Reise!", final: true } }]
          } } },
      { at: "10:20", when: noon, world: { label: "Cleaning partner update", text: "Sauber & Co: Dario can start Top 7 only at 12:00 instead of 11:00" },
        calls: [["ripple", "Cleaning already moved to 12:00 · nothing changes for either family"]] },
      { at: "10:20", when: notNoon, world: { label: "Cleaning partner update", text: "Sauber & Co: Dario can start Top 7 only at 12:00 instead of 11:00" },
        calls: [["ripple", "Hoffmanns left at 10:00 · Dario starts 12:00, Mirela added → flat ready ~14:00 for the Bergers"]] },
      { at: "11:24", world: { label: "New detector fitted", text: "Katharina: new smoke detector fitted in the kids room" },
        apply: function (st) { setCase(st, { id: "detector", status: "confirmed", steps: [row("done", "03:13", "Melder abgenommen", "Am Telefon gelöst"), row("done", "11:24", "Neuer Melder montiert", "Katharina")], nextUpdate: null }); keep(st, "Neuer Rauchmelder"); } },
      { when: noon, agent: { text: "Der neue Rauchmelder im Kinderzimmer ist montiert. Danke für Ihre Geduld heute Nacht!", final: true } },
      { at: "11:58", when: noon, world: { label: "Check-out", text: "Apartment door closed · code 779659 expires at 12:00" },
        apply: function (st) { st.moment = "after"; st.eyebrow = "Aufenthalt beendet"; st.checkout = null; } },
      { when: noon, agent: { text: "Danke für Ihren Aufenthalt, Familie Hoffmann! Wir hoffen, Sie kommen trotz der kurzen Nacht gern wieder.", final: true } }
    ]
  });

  /* ------------------------------------------------------------------ S09 Henrik */
  list.push({
    id: "henrik", situation: "S09", guest: "Henrik Lund", title: "Internet down before an important call",
    blurb: "A photo of the router: the line is down, not the router. Updates on time, gesture before he asks.",
    rsv: "rsv-c3c3c18f9dec", day: "2026-11-28", start: "08:50", battery: 0.67, todayChasers: 1,
    setup: function (st) { st.eyebrow = "Your stay · night 8 of 12"; },
    steps: [
      { at: "08:52", guest: { label: "Internet down, call at 11", match: /\b(down|offline|broken|kaputt)\b|not work\w*|doesn'?t work|isn'?t working|no (internet|wifi)|kein (internet|wlan)|geht nicht/i, text: "Morning, the internet is down since about 8:30. I have a client call at 11:00." } },
      { agent: { text: "Let's sort this out before your call. Could you send me a photo of the box on the top shelf of the hallway cupboard? That's your router.", nx: "Next: your photo, then a diagnosis" },
        calls: [["get_stay_context", "rsv-c3c3c18f9dec · remote worker · 12 nights · Work and Stay"], ["get_live_status", "Router: FRITZ!Box 5590 Fiber since 15 Nov · network KB12-5G"], ["truth_layer", "kne-4ce8284acf81 still says Vodafone Station / Kanalblick-12 → stale, not used, flagged for update"]],
        apply: function (st) { st.moment = "problem"; setCase(st, { id: "internet", area: "Internet", title: "Internet is down", severity: "high", status: "diagnosing", steps: [row("done", "08:52", "You reported it", "Down since about 08:30"), row("now", "", "Diagnosis", "Send a photo of the router"), row("next", "", "Back online")], nextUpdate: "09:00" }); } },
      { at: "08:54", guest: { label: "Send a photo of the router", text: "", photo: "fritzbox", photoLabel: { en: "the router", de: "dem Router" } } },
      { agent: { text: "Thanks! That's your FRITZ!Box, and the Internet light is off. That means the fibre line is down, not the router, so there's no need to restart it again.\n\nFor your 11:00 call, please use your phone's hotspot. We'll pay for the mobile data. And the network \"Kanalblick-12\" isn't ours, so please don't join it.", nx: "Next update by 09:45" },
        calls: [["vision", "FRITZ!Box · Power on · Internet off · WLAN on → line outage, not the router"], ["create_case", "Internet · line outage · high (remote worker, client call 11:00)"], ["create_task", "Sophie (PM Berlin, on call) · check the provider · find out who broadcasts \"Kanalblick-12\""]],
        apply: function (st) {
          setCase(st, { id: "internet", title: "Line outage in your area", status: "in_progress", steps: [row("done", "08:54", "Diagnosed from your photo", "The fibre line is down, not your router"), row("now", "", "Checking with the provider"), row("next", "", "Back online"), row("next", "", "You confirm it works")], hold: "<b>For today:</b> the mobile data you use is on us.", nextUpdate: "09:45" });
          promise(st, "Update on the outage", "Front Desk", "by 09:45"); promise(st, "Mobile data paid back", "Guest Experience", "send us the bill");
        } },
      { at: "09:45", world: { label: "No provider notice yet", text: "Provider status page: nothing for 12047 yet · outage reported to the provider" }, calls: [["report", "Outage reported to the provider · ticket open"]] },
      { agent: { text: "Quick update, as promised: the provider hasn't confirmed anything yet, and we've reported the outage. Your hotspot is still the safest choice for 11:00. Good luck with the call!", nx: "Next update by 11:00" },
        apply: function (st) { keep(st, "Update on the outage"); promise(st, "Next update", "Front Desk", "by 11:00"); getCase(st, "internet").nextUpdate = "11:00"; } },
      { at: "10:50", world: { label: "Provider confirms outage", text: "Provider status page: fibre outage in 12047 Berlin Neukölln, expected fix 13:00" },
        apply: function (st) { setCase(st, { id: "internet", steps: [row("done", "08:54", "Diagnosed from your photo", "The fibre line is down, not your router"), row("done", "10:50", "Provider confirms the outage", "Area 12047 · fix expected 13:00"), row("next", "~13:00", "Back online"), row("next", "", "You confirm it works")], nextUpdate: "13:15" }); } },
      { agent: { text: "The provider has confirmed a fibre outage in your area, with the fix expected at 13:00. I'll check in with you then.", nx: "Next update at 13:15" }, apply: function (st) { keep(st, "Next update"); } },
      { at: "13:15", guest: { label: "It is back", match: /\b(back|works|working|online|wieder da|läuft|geht wieder)\b/i, text: "It is back." } },
      { agent: { text: "Great, glad you're back online! You lost a working morning, so we've refunded half a night (€47.50). It'll be on your card in 3–5 days. Send us the bill for your mobile data and we'll cover that too.\n\nIs everything stable?" },
        calls: [["issue_gesture", "€47.50 (half a night) · within the auto-limit · before he asks (his Sunday message never comes)"], ["update_knowledge", "kne-4ce8284acf81 → FRITZ!Box / KB12-5G · owner: Guest Comm"]],
        apply: function (st) { setCase(st, { id: "internet", status: "resolved", hold: null, steps: [row("done", "08:54", "Diagnosed from your photo"), row("done", "10:50", "Provider confirms the outage"), row("done", "13:15", "Back online"), row("now", "", "You confirm it works")], nextUpdate: null }); promise(st, "Half a night refunded", "Guest Experience", "3–5 days", "kept"); },
        choice: { id: "net-ok", default: "yes", options: [{ id: "yes", label: "Yes, all good", reply: "Yes, all good. Thanks!" }, { id: "no", label: "Still unstable", reply: "It still drops sometimes." }],
          branches: {
            yes: [{ agent: { text: "Perfect. I've closed the case. Have a good rest of your stay!", final: true }, calls: [["close_case", "Fix verified: provider status + guest confirmation"]],
              apply: function (st) { var c = getCase(st, "internet"); c.status = "confirmed"; c.steps[3] = row("done", "13:16", "You confirmed it works"); } }],
            no: [{ agent: { text: "Thanks for telling me. Sophie from our Berlin team (on call today) will check the line and the router today. You'll have a time by 14:00.", nx: "A time by 14:00" },
              calls: [["reopen_case", "Guest reports drops after the fix · Sophie (PM Berlin, on call) · visit time due 14:00"]],
              apply: function (st) {
                st.moment = "problem";
                setCase(st, { id: "internet", title: "Connection still unstable", status: "in_progress", hold: null, nextUpdate: "14:00",
                  steps: [row("done", "08:54", "Diagnosed from your photo"), row("done", "13:15", "Back online"), row("bad", "13:16", "You told us it still drops"), row("now", "", "Sophie checks the line and the router", "A visit time by 14:00"), row("next", "", "You confirm it's stable")] });
                promise(st, "Visit time for the check", "Sophie", "by 14:00");
              } }]
          } } }
    ]
  });

  /* ------------------------------------------------------------------ S05 Carlos */
  list.push({
    id: "carlos", situation: "S05", guest: "Carlos Medina", title: "Five friends arrive by car",
    blurb: "An honest answer about the broken washer, a garage remote in the key box, the new door code.",
    rsv: "rsv-7d4f21c4d58c", day: "2026-11-28", start: "08:50", battery: 0.93, todayChasers: 0,
    setup: function (st) { st.eyebrow = "Arriving today"; st.moment = "before"; st.readiness = { kind: "clean", title: "Ready at 15:00", stages: ["Guests leave", "Cleaning", "Ready"], idx: 0, text: "We'll message you the moment it's ready." }; },
    steps: [
      { at: "08:55", guest: { label: "Ready at 15:00? Washing machine?", match: /\b(wash\w*|waschmaschine|ready|fertig|arriv\w*|by car|mit dem auto|football|kits?)\b/i, text: "Hola! We are 5 friends coming by car from Hamburg, we arrive around 15:00. Is the apartment ready? Also do you have a washing machine? We need to wash our football kits after the match on Sunday." } },
      { agent: { text: "¡Hola Carlos! Honest answer first: the dryer works, but the washing machine is broken right now (a part is on order). Sorry about that. Waschsalon Kanal is 300 m away and open until 22:00, and we'll pay for your kits.", final: true },
        calls: [["get_live_status", "Washing machine · out_of_order since 20 Nov · part on order, no date"], ["create_promise", "Laundromat costs for the kits · Guest Comm · refund on request"]],
        apply: function (st) { promise(st, "Laundromat paid for your kits", "Front Desk", "keep the receipt"); } },
      { agent: { text: "Arriving by car: stop briefly at the door, Am Kanalbogen 7. Your key and the garage remote will be together in key box 4.1. Then drive in from Kanalgasse to space 17.\n\nThe flat will be ready for five: five towel sets, and the sofa bed made.", nx: "We'll confirm it's ready by 14:45" },
        calls: [["get_unit_timeline", "Departure cleaning 11:30 clashes with Tobias's approved 12:30 check-out → moved to 12:30"], ["update_job", "Olena · 5 towel sets · make the sofa bed (5 guests) · garage remote into key box 4.1"], ["schedule_heads_up", "Mon 30 Nov · new house door code 8124# from 1 Dec (email from HV Sommer, unread)"]],
        apply: function (st) { st.garageNote = "Garage space no. 17, entry from Kanalgasse. Today the remote is in key box 4.1, together with your key."; st.readiness.items = ["5 towel sets", "Sofa bed made for guest 5", "Garage remote in key box 4.1"]; st.readiness.stages = ["Guests leave 12:30", "Cleaning", "Ready"]; promise(st, "Flat ready for five", "Olena (cleaning)", "by 14:45"); } },
      { at: "12:30", world: { label: "Previous guests left", text: "Tobias Keller checked out at 12:30, as agreed" }, apply: function (st) { st.readiness.idx = 1; } },
      { at: "14:40", world: { label: "Cleaning finished, with photos", text: "Olena: departure cleaning finished · photo checklist: 5 towel sets, sofa bed made, remote in key box 4.1" },
        calls: [["verify", "Cleaning took 2 h 10 min · photos attached · checklist complete (last time: 50 min, \"all ticked\")"]],
        apply: function (st) { st.earlyAccess = true; st.wantPage = true; st.readiness = null; st.moment = "arrival"; keep(st, "Flat ready for five"); st.arrival = { kind: "keybox", code: "4471#", doors: [row("now", "", "Building door", "Code 4471# on the keypad next to the bells"), row("next", "", "Key box 4.1 · code 3307", "Bike room, ground floor, right of the lift. Key + garage remote"), row("next", "", "Garage space 17", "Entry from Kanalgasse, the side street")] }; } },
      { agent: { text: "Your apartment is ready! Building door code 4471#, then key box 4.1 in the bike room, code 3307. The garage remote is in there too.", nx: "Drive safe, see you around 15:00" } },
      { at: "15:20", guest: { label: "We're in!", match: /\b(we'?re in|we are in|inside|arrived|made it|remote worked|angekommen|drin)\b/i, text: "We're in, the remote worked! Nice place." } },
      { agent: { text: "Welcome to Berlin! Good luck at the match tomorrow. The laundromat is on us, just keep the receipt.", final: true },
        apply: function (st) { st.moment = "stay"; st.arrival = null; st.eyebrow = "Your stay · night 1 of 4"; } },
      { day: "2026-11-30", at: "18:00", world: { label: "Door code changes tomorrow", text: "House door code changes on Tue 1 Dec, 00:00 → guests in the building get a heads-up" },
        calls: [["ingest_email", "\"Neuer Türcode Am Kanalbogen 7 ab 01.12.2026\" (unread since 27 Nov) → access change"], ["affected_stays", "Carlos (4.1) · Henrik (1.2) · next check-in messages: Robert, Mei"], ["update_fact", "Building door code 8124# from 1 Dec · check-in step and knowledge entry updated"]] },
      { sys: "Heads-up", agent: { text: "Heads-up for tomorrow: from Tue 1 Dec, 00:00, the house door code is 8124#. Your key box code stays the same. Enjoy your last nights!", final: true },
        apply: function (st) { st.banners = [{ title: "New house door code from Tue 1 Dec", text: "From 00:00 the code is 8124#. Your key box code stays 3307." }]; } }
    ]
  });

  /* ------------------------------------------------------------------ S12 Owen */
  list.push({
    id: "owen", situation: "S12", guest: "Owen Garrity", title: "An old promise",
    blurb: "A promise broken 16 days ago, owned in plain words. One-click approval, one-tap refund.",
    rsv: "rsv-4008fed7aa7f", day: "2026-11-28", start: "08:10", battery: 0.77, todayChasers: 1,
    setup: function (st) {
      st.eyebrow = "Stay ended 14 Nov"; st.moment = "after";
      st.promises = [{ text: "Heater the same evening", owner: "Sophie", due: "11 Nov", state: "kept" }, { text: "Technician the next morning", owner: "Kowalczyk", due: "12 Nov", state: "kept" }, { text: "Gesture for the cold night", owner: "Guest Experience", due: "19 Nov", state: "late" }];
    },
    steps: [
      { at: "08:12", guest: { label: "Nobody contacted me", match: /\b(compensat\w*|promis\w*|refund|money|review|contact\w*|nobody|heating|cold|40 ?%)\b/i, text: "Hi, two weeks ago you told me someone would contact me about compensation for the night without heating. Nobody did. I paid 4 nights, one of them we froze and the next day we waited for the technician until noon. I think 40% back is fair. Otherwise I will mention it in my review, today is the last day I can write it." } },
      { agent: { text: "Hi Owen. You're right: on 12 Nov we promised that someone would contact you, and nobody did. That's on us, and I'm sorry.", nx: "A concrete offer by 08:45 at the latest" },
        calls: [["get_promises", "12 Nov \"Guest Experience will contact you about a gesture\" · never done · 9 days late"], ["precedents", "1 night (wifi, Nina) · 15 % (mould, Lisa) · €20 (cleaning, Lucas)"], ["request_approval", "Lena Hartmann (weekend fallback for GE) · 1 night = €121 · policy band"], ["rule", "A review threat does not change the amount"]],
        apply: function (st) { var p = st.promises.find(function (x) { return x.text === "Gesture for the cold night"; }); p.due = "today 08:45"; p.state = "open"; } },
      { at: "08:29", world: { label: "Lena approves", text: "Lena Hartmann (Guest Communication) approved the offer in one click" }, calls: [["approval", "€121 approved · 08:29"]],
        l2: { kind: "approval", key: "owen-refund", title: "Refund one night to Owen", amount: "€121 · 1 night",
          detail: "We broke a promise from 12 Nov. Precedents: Nina 1 night (wifi), Lisa 15 % (mould), Lucas €20 (cleaning). A review threat does not change the amount.",
          approver: "Lena Hartmann · Guest Communication", told: "A concrete offer by 08:45" } },
      { agent: { text: "For the cold night and the morning you spent waiting for the technician, we'd like to refund one night: €121. That's what we give in similar cases." },
        choice: { id: "owen", default: "accept", options: [{ id: "accept", label: "Accept the refund", sub: "Back on your card in 3–5 days", reply: "OK, that is fair. Thank you." }, { id: "talk", label: "Talk to a person", sub: "Priya from Guest Experience calls you on Monday at 09:00", reply: "I'd like to talk to someone." }],
          branches: {
            accept: [{ agent: { text: "Thank you, Owen. The €121 is on its way to your card (3–5 days). Thanks for telling us, and sorry again for the cold night.", final: true },
              calls: [["issue_refund", "€121 → rsv-4008fed7aa7f · FinOps queue"], ["close_case", "Promise kept 28 Nov · linked to the Loft 31 boiler incident"]],
              apply: function (st) { var p = st.promises.find(function (x) { return x.text === "Gesture for the cold night"; }); p.state = "kept"; p.due = "kept 28 Nov"; st.offer = { kind: "refund", amount: "€121", state: "on its way", at: st.clock.time }; } }],
            talk: [{ agent: { text: "Of course. Priya from Guest Experience will call you on Monday at 09:00. She has the full history, so you won't need to repeat anything.", nx: "Call on Monday at 09:00" },
              calls: [["handover_to_human", "Priya Menon (Guest Experience) · Mon 09:00 · brief written"]],
              apply: function (st) { var p = st.promises.find(function (x) { return x.text === "Gesture for the cold night"; }); p.owner = "Priya"; p.due = "Mon 09:00"; } }]
          } } }
    ]
  });

  return { list: list, byId: function (id) { return list.find(function (s) { return s.id === id; }); } };
})();
