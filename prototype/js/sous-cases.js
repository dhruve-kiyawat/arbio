/* Sous · Layer 2 copilot · the cases on Lena's Shift Board, Saturday 28 Nov, 10:00
 *
 * Threads are read from the data pack (conversations.json, emails.json) by reservation ID.
 * Briefs, plans, drafts and checks stand in for the model's output (Claude with structured
 * outputs in production); every fact names the record it comes from.
 *
 * `fd` says how the case looks once Front Desk (Layer 1) is live:
 *   A1 = Front Desk handles it alone · A2 = Front Desk waits for a one-click approval · A3 = a person takes over
 *   l1 = the visitor demo scenario that plays it on the guest's phone
 */
window.SousCases = (function () {
  "use strict";

  var P = {
    sophie: { n: "Sophie Wendt", r: "PM Berlin · on call · car", ok: 1 },
    katharina: { n: "Katharina Gruber", r: "PM Wien · on call", ok: 1 },
    kowalczyk: { n: "Kowalczyk", r: "weekend emergency · 180 € call-out", ok: 1 },
    owner_lh: { n: "Frau Weiß (owner)", r: "not yet contacted", ok: 2 },
    ge: { n: "Guest Experience", r: "Mon–Fri", ok: 0 },
    finops: { n: "FinOps", r: "Mon–Fri", ok: 0 },
    felix: { n: "Felix Brandt", r: "Central Ops · Sat 09–17", ok: 1 },
    sauber: { n: "Sauber & Co", r: "every day 09–17", ok: 1 },
    cleancrew: { n: "CleanCrew", r: "every day 10–18", ok: 1 },
    stefan: { n: "Stefan Huber", r: "not on weekends", ok: 0 },
    lechner: { n: "Herr Lechner (owner)", r: "call before anyone enters", ok: 2 },
    marek: { n: "Marek (night)", r: "23:00–07:00 · phone", ok: 1 },
    jonas: { n: "Jonas Albrecht", r: "PM Berlin · Mon–Fri", ok: 0 }
  };

  function make() {
    return {
      top7: {
        id: "top7", domain: "safety_smoke_detector", name: "Top 7 · Hoffmann + Berger", sub: "Hofgarten Family 7 · Wien", lang: "DE", sev: "urgent", section: "now", score: 98, since: 192,
        next: "Check-out and door code end 10:00", effort: "2 min", tagline: "2 guests · same flat",
        fd: { tier: "A1", l1: "hoffmann", note: "Voice call at 03:12, then a late check-out straight from the cleaning plan" },
        reasons: ["Check-out and Hoffmann's door code end now (10:00)", "Children on both sides: 2 kids · daughter (4) + dog", "Smoke detector beeping since 03:12, no human reply", "One decision answers both guests"],
        title: "Hofgarten Family 7: two families, one flat, one day",
        meta: ["Wien", "Hoffmann: Airbnb · 2 adults, 2 kids · leaves today 10:00", "Berger: Booking.com · 2 adults, daughter 4, beagle · arrives today 15:00"],
        vars: { cleanStart: 660, until: 660 },
        threadDefs: [
          { rsv: "rsv-20f03ee86992", title: "Markus Hoffmann · Airbnb · DE", flags: { "2026-11-28T03:13": { k: "bad", t: "Night: no human until 07:00. Knowledge entry kne-43feb2ed2cf0 has the answer (end of life, twist off the mount)." } } },
          { rsv: "rsv-a461f8854adb", title: "Emma Berger · Booking.com · DE" }
        ],
        brief: {
          what: "Hoffmann asks to stay until 13:00 (train 14:30); the kids' smoke detector beeps. Berger waits in a café since 09:30 with a 4-year-old and a dog, asking to come in early.",
          tried: "Only automatic replies. Nobody answered the 03:12 message.",
          diff: "Two requests for one flat on one day. Cleaning here takes 3 h (unit note). Smoke detectors in Hofgarten are from 2016 with 10-year batteries: a beep every 40 s means end of life.",
          facts: [
            { l: "Cleaning 11:00 · Dario · job 31961140", s: "cleaning_and_repairs.json · Hofgarten Family 7 · scheduled 2026-11-28 11:00 · not_started" },
            { l: "Cleaning takes 3 h · unit note", s: "units.json · Hofgarten Family 7 · 'Cleaning takes 3h here (family flat, often dog hair). Cleaner Mirela usually starts 11:00.'" },
            { l: "Detector end of life · kne-43feb2ed2cf0", s: "Beep every 40 s = end of life. Guests may twist it off the mount. Spares: Katharina has 2 in the Vienna office. Installed 2016." },
            { l: "Hoffmann code ends 10:00 · slc-4badd42310be", s: "smart_locks.json · code 779659 · valid until 2026-11-28T10:00" },
            { l: "Pet fee 40 € unpaid · rsv-a461f8854adb", s: "paymentState partially_paid · extras: Pet fee 40 EUR · kne-9a1115fd02be: paid by link before arrival" },
            { l: "Top bunk only 6+ · kne-9a1115fd02be", s: "'Bunk bed: top bed only for kids 6+.' The Berger daughter is 4." }
          ],
          reach: ["katharina", "sauber", "stefan"]
        },
        move: [
          { id: "extend", t: "Extend Hoffmann's door code to {until}", owner: "Sous, on send", ok: 1, on: true },
          { id: "mirela", t: "Ask Sauber & Co to add Mirela, so two cleaners start at {cleanStart}", owner: "Sauber & Co", ok: 1, due: "10:15", on: true },
          { id: "detector", t: "Katharina brings a spare detector from the office and fits it before the Bergers arrive", owner: "Katharina", ok: 1, due: "before ready time", on: true },
          { id: "petfee", t: "Send Berger the pet-fee payment link (40 €)", owner: "Lena", ok: 1, on: true },
          { id: "late13", t: "Let Hoffmann stay until 13:00", dis: true, why: "Pushes the Bergers' ready time past 16:00 (cleaning takes 3 h)." },
          { id: "early9", t: "Let Berger in at 09:00", dis: true, why: "The Hoffmann family is still inside, and cleaning takes 3 h." }
        ],
        drafts: [
          { to: "Markus Hoffmann", lang: "DE", s: [
            { t: "Guten Morgen Herr Hoffmann, es tut mir sehr leid, dass Sie in der Nacht keine Antwort bekommen haben.", en: "Good morning Mr Hoffmann, I'm very sorry you got no answer during the night." },
            { t: "Der Rauchmelder piept, weil seine fest eingebaute Batterie am Ende ist. Sie dürfen ihn von der Deckenhalterung abdrehen und auf den Tisch legen. Wir ersetzen ihn heute.", en: "The detector beeps because its built-in battery has reached end of life. You may twist it off the ceiling mount and put it on the table. We'll replace it today.", src: ["kne-43feb2ed2cf0"], req: "detector", p: { o: "Katharina", d: "today", key: "detector", c: true } },
            { t: "Sie können gern bis {until} Uhr bleiben, ohne Aufpreis. Ihr Türcode gilt bis dahin.", en: "You're welcome to stay until {until} at no extra cost. Your door code works until then.", src: ["job 31961140", "slc-4badd42310be"], req: "extend" },
            { t: "Länger geht es heute leider nicht, weil danach die Reinigung beginnt.", en: "Longer isn't possible today, sorry, because the cleaning starts then." },
            { t: "Für Ihr Gepäck: Am Hauptbahnhof gibt es eine Gepäckaufbewahrung mit Personal (6 bis 22 Uhr).", en: "For your luggage: Hauptbahnhof has a staffed luggage service (6:00 to 22:00).", src: ["kne-ad1a1d43d3f8"] },
            { t: "Wenn Sie noch etwas brauchen, schreiben Sie mir einfach. Ich bin bis 15:00 Uhr da.", en: "If you need anything else, just write to me. I'm here until 15:00." }
          ] },
          { to: "Emma Berger", lang: "DE", s: [
            { t: "Liebe Frau Berger, entschuldigen Sie bitte, dass Sie so lange auf eine Antwort warten mussten.", en: "Dear Ms Berger, I'm sorry you had to wait so long for an answer." },
            { t: "Die Wohnung ist heute ab ca. {ready} Uhr fertig. Wir schicken zwei Reinigungskräfte, damit es schneller geht.", en: "The flat will be ready from about {ready} today. We're sending two cleaners to make it faster.", req: "mirela", alt: "Die Wohnung ist heute ab ca. {ready} Uhr fertig.", altEn: "The flat will be ready from about {ready} today.", src: ["job 31961140"], p: { o: "Sauber & Co", d: "{ready}", key: "mirela", c: false }, softT: "Die Wohnung ist heute voraussichtlich zwischen {ready} und {readySlow} Uhr fertig.", softEn: "The flat should be ready between {ready} and {readySlow} today." },
            { t: "Bis dahin können Sie Ihr Gepäck bei der Gepäckaufbewahrung am Hauptbahnhof abgeben (mit Personal, 6 bis 22 Uhr).", en: "Until then you can leave your luggage at the staffed luggage service at Hauptbahnhof (6:00 to 22:00).", src: ["kne-ad1a1d43d3f8"] },
            { t: "Die Haustiergebühr von 40 € ist noch offen. Hier ist der Zahlungslink: [Link]", en: "The €40 pet fee is still open. Here is the payment link: [link]", src: ["rsv-a461f8854adb"], req: "petfee" },
            { t: "Ich melde mich spätestens um {update} Uhr mit dem genauen Zeitpunkt.", en: "I'll get back to you by {update} at the latest with the exact time.", p: { o: "Lena", d: "{update}", key: "upd", c: true } }
          ] }
        ],
        checks: [
          { key: "mirela", kind: "confirm", st: "warn", t: "'ab ca. {ready}' depends on Mirela joining. Sauber & Co hasn't confirmed yet.", okT: "Sauber & Co confirmed Mirela.", who: "Sauber & Co" },
          { kind: "static", st: "ok", t: "Code extension goes out with the message (slc-4badd42310be, slc-e3f20088406b → {until})." },
          { kind: "static", st: "ok", t: "No other guest is mentioned in either message." },
          { key: "bunk", kind: "apply", st: "info", t: "Berger's daughter is 4; the top bunk is for 6+. Add a note to the cleaning job?", okT: "Note added to job 31961140: make up the lower bed.", fix: "Add note to cleaning job" }
        ]
      },

      anna: {
        id: "anna", domain: "heating", name: "Anna Zielińska", sub: "Lindenhof Loft 31 · Berlin", lang: "EN", sev: "urgent", section: "now", score: 95, since: 511,
        next: "Book a technician while one is free", effort: "6 min", tagline: "toddler · 15 °C",
        fd: { tier: "A2", l1: "anna", note: "Front Desk diagnoses F.28 from a photo; the weekend call-out waits for Sophie's one-click approval" },
        reasons: ["No heating or hot water, 15 °C", "Son is 2 years old", "Weekend: technicians and shops are limited", "The 09:04 reply promised nothing concrete"],
        title: "Anna Zielińska · no heating or hot water",
        meta: ["Booking.com", "2 adults + son (2)", "26 Nov → 1 Dec", "EN"],
        threadDefs: [{ rsv: "rsv-3eeb36b503f1", title: "Anna Zielińska · Booking.com · EN", flags: { "2026-11-28T09:04": { k: "promise", t: "Promise without a time: 'will update you as soon as we know'." } } }],
        brief: {
          what: "No heating or hot water since the night. The boiler shows F.28; the reset worked briefly, then F.28 came back. 15 °C, son is 2.",
          tried: "Reset at 08:31 (failed). One electric heater. Lena promised a technician at 09:04, with no time.",
          diff: "2nd F.28 failure in 17 days (Owen, 11 Nov). The technician recommended replacing the 2009 boiler; the 4,380 € offer has been unanswered since 26 Nov. Next guest: Hannah, Tue 1 Dec.",
          facts: [
            { l: "Vaillant ecoTEC, 2009 · kne-0c2424dac83b", s: "F.28 = no ignition. Reset once. If F.28 comes back within the hour: technician." },
            { l: "Job 31360996 · 12 Nov", s: "Kowalczyk: ignition electrode dirty, cleaned. Boiler from 2009, we recommend replacing it." },
            { l: "Email 26 Nov · offer 4,380 €", s: "emails.json · 'Angebot Gastherme Lindenhofer Str. 38, HH 3. OG' · read · no action" },
            { l: "Owner: call before > 300 € · Lindenhof", s: "properties.json · 'Wants a call BEFORE any repair over 300 EUR.'" },
            { l: "1 electric heater · unit equipment", s: "units.json · Loft 31 · Electric heater · Cupboard in the hallway · 1 piece, bought 11/2026" }
          ],
          reach: ["sophie", "kowalczyk", "owner_lh", "ge"]
        },
        move: [
          { id: "call", t: "Call Kowalczyk for a weekend emergency visit today", owner: "Lena", ok: 1, due: "now", on: true },
          { id: "heaters", t: "Sophie buys 2 more heaters (shops close Sunday) and brings them by 13:00", owner: "Sophie", ok: 1, due: "13:00", on: true },
          { id: "approve", t: "Approval for the call-out: over 300 € goes to the owner first", owner: "Owner → Sophie", ok: 2, gate: "Owner not reached and urgent → Sophie (on call) decides. Rule to confirm with mentors.", on: true },
          { id: "hotel", t: "Hold a family hotel room for tonight in case there's no fix by 17:00", owner: "Lena", ok: 1, due: "17:00", on: true },
          { id: "move", t: "Move the family to another flat", dis: true, why: "No free family flat with working heating in Berlin tonight. Balcony 21 is in the front building, whose heating is off today." }
        ],
        drafts: [{ to: "Anna Zielińska", lang: "EN", s: [
          { t: "Hi Anna, I'm sorry. A cold flat with a two-year-old is not OK, and we're treating this as urgent." },
          { t: "Sophie, our colleague on call, is bringing two more electric heaters by 13:00, so the bedroom gets one too.", req: "heaters", src: ["unit equipment"], p: { o: "Sophie", d: "13:00", key: "heaters", c: false }, softT: "Sophie, our colleague on call, is bringing two more electric heaters early this afternoon, so the bedroom gets one too." },
          { t: "We're booking our heating technician for a visit today. I'll tell you the time as soon as it's confirmed.", req: "call", p: { o: "Lena", d: "on confirm", key: "tech", c: true } },
          { t: "If the boiler can't be fixed today, we'll arrange a warm place for you to sleep tonight. You won't have to organise it yourself.", req: "hotel", p: { o: "Lena", d: "17:00", key: "hotel", c: true } },
          { t: "I'll update you by 12:00 at the latest.", p: { o: "Lena", d: "12:00", key: "upd", c: true } }
        ] }],
        checks: [
          { key: "heaters", kind: "confirm", st: "warn", t: "'by 13:00' depends on Sophie. She hasn't confirmed yet.", okT: "Sophie confirmed: heaters by 13:00.", who: "Sophie" },
          { kind: "static", st: "ok", t: "No technician time promised before it's confirmed." },
          { kind: "static", st: "ok", t: "Next update time included (12:00)." },
          { kind: "static", st: "ok", t: "One apology, no blame. Replying in English (the guest writes English)." }
        ]
      },

      henrik: {
        id: "henrik", domain: "wifi", unitId: "unt-467bd4d4d64f", name: "Henrik Lund", sub: "Kanalblick 1.2 · Berlin", lang: "EN", sev: "high", section: "now", score: 90, since: 532,
        next: "Client call at 11:00", effort: "3 min", tagline: "remote worker",
        fd: { tier: "A1", l1: "henrik", note: "Router photo → line down, not the router · hotspot for the call · gesture before he asks" },
        reasons: ["Remote worker, 12-night stay in a 'Work and Stay' flat", "Client call in 60 minutes", "The bot gave the old router's steps (Vodafone Station)"],
        title: "Henrik Lund · internet down before a client call",
        meta: ["Direct · WhatsApp", "1 adult", "21 Nov → 3 Dec", "EN"],
        vars: { provider: 0 },
        threadDefs: [{ rsv: "rsv-c3c3c18f9dec", title: "Henrik Lund · WhatsApp · EN", flags: { "2026-11-28T08:53": { k: "bad", t: "Stale knowledge entry kne-4ce8284acf81 (2025). The router is a FRITZ!Box since 15 Nov (job 31906841)." } } }],
        brief: {
          what: "Internet down since about 08:30. Client call at 11:00.",
          tried: "Restarted the FRITZ!Box; the Internet light stays off.",
          diff: "Internet light off means the line or provider is down, not the router. The knowledge entry still describes the old Vodafone Station. 'Kanalblick-12' is the old network name. Precedent: Nina, 12 Nov, 1 night refunded for slow wifi.",
          facts: [
            { l: "Router FRITZ!Box 5590 · since 15 Nov", s: "units.json · wifi KB12-5G · 'New router since 15.11.2026 (FRITZ!Box 5590 Fiber)'" },
            { l: "Stale entry · kne-4ce8284acf81", s: "Kanalblick 1.2 internet (2025-06-12) · WLAN Kanalblick-12 · Vodafone Station · AI eligible: yes" },
            { l: "Precedent · Nina Petrova · 1 night", s: "conversations.json · 12 Nov · Aylin: 'As a small gesture we refund one night.'" }
          ],
          reach: ["sophie", "jonas"]
        },
        move: [
          { id: "hotspot", t: "Tell Henrik to use his phone hotspot for the 11:00 call; we cover the mobile data", owner: "Lena", ok: 1, on: true },
          { id: "provider", t: "Check the provider's status for 12047 and give an ETA", owner: "Lena", ok: 1, due: "10:45", on: true },
          { id: "kb", t: "Fix knowledge entry kne-4ce8284acf81 (FRITZ!Box, KB12-5G) so the bot stops repeating it", owner: "Lena", ok: 1, on: true },
          { id: "ssid", t: "Repair job: find out where the old 'Kanalblick-12' network comes from", owner: "PM Berlin", ok: 0, due: "Mon", on: true }
        ],
        drafts: [{ to: "Henrik Lund", lang: "EN", s: [
          { t: "Hi Henrik, thanks for checking, and sorry for the wrong router instructions earlier." },
          { t: "If the Internet light on the FRITZ!Box stays off, the line itself is down, so restarting won't help.", src: ["unit wifi details"] },
          { t: "For your 11:00 call, please use your phone's hotspot. We'll cover the extra mobile data.", req: "hotspot", p: { o: "Lena", d: "on receipt", key: "data", c: true } },
          { t: "{providerText}", req: "provider", p: { o: "Lena", d: "{providerDue}", key: "upd", c: true } },
          { t: "Please don't join 'Kanalblick-12': it isn't the flat's network. We'll check where it comes from.", src: ["units.json wifi: KB12-5G"], req: "ssid" }
        ] }],
        checks: [
          { kind: "static", st: "ok", t: "Next update time included." },
          { key: "kbfix", kind: "apply", st: "warn", conflictId: "cfl-wifi-unt-467bd4d4d64f-kne-4ce8284acf81", kbId: "kne-4ce8284acf81", unitId: "unt-467bd4d4d64f", t: "The bot will keep giving the Vodafone steps until kne-4ce8284acf81 is fixed.", okT: "Knowledge fix applied: FRITZ!Box 5590, KB12-5G. The bot uses it from now on.", fix: "Apply knowledge fix" }
        ]
      },

      sarah: {
        id: "sarah", domain: "heating", name: "Sarah Whitfield", sub: "Lindenhof Balcony 21 · Berlin", lang: "EN", sev: "high", section: "now", score: 86, since: 495,
        next: "Wants to shower before going out", effort: "2 min", tagline: "cause known",
        fd: { tier: "A1", l1: null, note: "Front Desk read the building-works email and sent a heads-up with an apology" },
        reasons: ["Cause known: planned building work until about 16:00 (unread email)", "Lena's 09:14 reply had no time", "Quick win: one honest message"],
        title: "Sarah Whitfield · cold shower, cold radiators",
        meta: ["Airbnb", "2 adults", "25 → 29 Nov", "EN"],
        threadDefs: [{ rsv: "rsv-03585cf0370c", title: "Sarah Whitfield · Airbnb · EN", flags: {
          "2026-11-28T08:16": { k: "bad", t: "Contradicts a known building event: no hot water or heating in the front building 08:00–16:00 (email 27 Nov, unread)." },
          "2026-11-28T09:14": { k: "promise", t: "Promise without a time: 'will come back to you'." } } }],
        brief: {
          what: "No hot water; radiators cold.",
          tried: "Ran the water for 5 minutes.",
          diff: "Planned work: HV Brandl replaces the central heating pump in the front building today, 08:00 to about 16:00. The owner forwarded the notice to ops@ on Fri at 18:47; it is still unread. Same building: Daniel arrives tonight.",
          facts: [
            { l: "Email 27 Nov 18:47 · unread", s: "emails.json · 'WG: Wartungsarbeiten Heizung Vorderhaus' · Sat 28.11. 08:00 to ca. 16:00" },
            { l: "Front building central heating · HV Brandl", s: "kne-354d3eb61abf · 'Run by HV Brandl, NOT by us. Boiler room in the basement, we have no key.'" }
          ],
          reach: ["sophie"]
        },
        move: [
          { id: "explain", t: "Tell Sarah: planned building work until about 16:00", owner: "Lena", ok: 1, on: true },
          { id: "gesture", t: "Partial refund for today, within your limit", owner: "Lena", ok: 1, on: true },
          { id: "incident", t: "Open building incident 'Front building heating 08:00–16:00' and link Daniel (arrives 23:30)", owner: "Layer 3", ok: 1, on: true }
        ],
        drafts: [{ to: "Sarah Whitfield", lang: "EN", s: [
          { t: "Hi Sarah, I'm sorry. We should have told you this yesterday." },
          { t: "The building management is replacing a pump in the central heating today, so the whole front building has no hot water or heating until about 16:00.", src: ["email 27 Nov", "kne-354d3eb61abf"] },
          { t: "It's not something we can speed up, but we'll refund part of today. I'll confirm the amount by 12:00.", req: "gesture", p: { o: "Lena", d: "12:00", key: "refund", c: true } },
          { t: "I'll check with you at 16:30 that the hot water is back.", p: { o: "{lateOwner}", d: "16:30", key: "check", c: true } }
        ] }],
        checks: [
          { key: "handover", kind: "apply", st: "warn", t: "16:30 is after your shift (ends 15:00). Who owns this promise?", okT: "Promise assigned to Tomás (late shift). It's in the 15:00 handover.", fix: "Assign to Tomás" },
          { kind: "static", st: "ok", t: "The cause comes from a source (email 27 Nov)." }
        ]
      },

      chloe: {
        id: "chloe", domain: "pests", name: "Chloé Laurent", sub: "Stadtbahn Studio · Wien", lang: "EN", sev: "high", section: "now", score: 84, since: 555,
        next: "Won't sleep there tonight · next guest Sun 11:00", effort: "10 min", tagline: "suspected bed bugs",
        fd: { tier: "A2", l1: null, ask: "Reimburse her hotel and refund the last night", told: "Answer by 10:30" },
        reasons: ["Suspected bed bugs: health and hygiene", "The owner must be called before anyone enters", "Mateusz arrives Sun 11:00, and the key kiosk is closed on Sundays", "Early signal on 19 Nov: 'itchy red spots'"],
        title: "Chloé Laurent · bites in the bed",
        meta: ["Airbnb", "1 adult", "25 → 29 Nov", "writes EN · profile FR"],
        threadDefs: [{ rsv: "rsv-3a2725a885d0", title: "Chloé Laurent · Airbnb · EN" }],
        brief: {
          what: "Itchy red bites, small brown bugs at the mattress seam. She suspects bed bugs and won't sleep there again (leaves Sunday).",
          tried: "Nothing yet.",
          diff: "Early signal on 19 Nov: Felipe wrote 'itchy, red spots' and was told 'different detergent'. Herr Lechner (owner, lives in Top 9) must be called before anyone enters and chooses the pest company himself. Mateusz arrives Sun 11:00: the kiosk is closed on Sundays.",
          facts: [
            { l: "Felipe · 19 Nov · 'red spots'", s: "conversations.json · Lena: 'We will ask the cleaning team to use a different detergent.'" },
            { l: "Owner rules · kne-5a470477d5d1", s: "Before any technician or company goes into the flat: call him. He wants to decide who comes." },
            { l: "Kiosk closed Sunday · kne-95725f03ae54", s: "Trafik: Mon to Sat 6 to 19, Sunday closed!! Sunday arrivals: owner hands over the key, or Stefan." },
            { l: "Pest control: 2 visits, 14 days apart", s: "people.json · Schädlingsfrei Wien · first visit usually within 2 to 3 working days" }
          ],
          reach: ["katharina", "lechner", "felix", "stefan"]
        },
        move: [
          { id: "photos", t: "Ask Chloé for photos of the bites and the bugs", owner: "Lena", ok: 1, on: true },
          { id: "owner", t: "Katharina calls Herr Lechner before anyone enters", owner: "Katharina", ok: 1, due: "11:00", on: true },
          { id: "block", t: "Block Stadtbahn Studio on all channels until it's treated", owner: "Felix (Central Ops)", ok: 1, on: true },
          { id: "dario", t: "Hold Dario's Sunday 10:30 cleaning (he also cleans Hofgarten)", owner: "Sauber & Co", ok: 1, on: true },
          { id: "refund", t: "Reimburse her hotel tonight and refund the last night", owner: "Lena → approval", ok: 1, on: true },
          { id: "mateusz", t: "Rebook Mateusz (Sun 11:00) and tell the 3 later guests", owner: "Lena + Felix", ok: 1, on: true }
        ],
        drafts: [{ to: "Chloé Laurent", lang: "EN", s: [
          { t: "Hi Chloé, I'm so sorry. That sounds awful, and you're right not to sleep there again." },
          { t: "Could you send me photos of the bites and the bugs? It helps the pest specialist.", req: "photos" },
          { t: "Please book a hotel for tonight if you haven't yet. We'll reimburse it and refund your last night.", req: "refund", p: { o: "Lena", d: "13:00", key: "refund", c: true } },
          { t: "Before you go, wash your clothes at 60 °C and check the seams of your luggage, so nothing travels with you.", key: "advice" },
          { t: "I'll confirm the refund by 13:00.", p: { o: "Lena", d: "13:00", key: "upd", c: true } }
        ] }],
        checks: [
          { key: "advice", kind: "unsourced", st: "warn", t: "'wash at 60 °C…' has no source in our knowledge.", okT: "Kept. Task created: add a bed bug guest-advice entry to the knowledge base.", fix: "Keep and add a knowledge task", fix2: "Remove the sentence" },
          { kind: "static", st: "ok", t: "Replying in English: the guest writes English, though her profile says French." },
          { kind: "static", st: "info", t: "Refund + hotel may be above your limit. Approval route: Guest Experience is off → weekend fallback (to confirm with mentors)." }
        ]
      },

      moreau: {
        id: "moreau", domain: "mould_health", name: "Camille Moreau", sub: "Lindenhof Garden Flat 02 · Berlin", lang: "EN", sev: "high", section: "now", score: 82, since: 570,
        next: "4 nights left · child with asthma", effort: "8 min", tagline: "4th mould complaint",
        fd: { tier: "A2", l1: null, ask: "Hotel for the 4 nights, or free cancellation of the rest", told: "Answer by 11:00" },
        reasons: ["Child with asthma coughed all night", "4th mould complaint since 03/2025", "The bot implied blame ('open the window')", "No free 4-person flat in Berlin → hotel or free cancellation"],
        title: "Camille Moreau · mould, and a child with asthma",
        meta: ["Airbnb", "2 adults, children 6 and 9", "26 Nov → 2 Dec", "writes EN · profile FR"],
        threadDefs: [{ rsv: "rsv-02979f46a940", title: "Camille Moreau · Airbnb · EN", flags: { "2026-11-28T09:31": { k: "bad", t: "Ventilation tip in a flat with an open mould history (kne-49ac76f409fb): reads as blame." } } }],
        brief: {
          what: "Black mould on the bathroom ceiling and behind the washing machine. Their daughter has asthma and coughed all night. They ask to move for the last 4 nights.",
          tried: "The bot told them to air the bathroom; they do.",
          diff: "4th mould complaint: 03/2025, 01/2026, 10/2026 (Lisa, 15 % refund, same spots), now. The owner says guests cause it. No free 4-person flat in Berlin until 2 Dec. Sophie speaks French.",
          facts: [
            { l: "Mould history · kne-49ac76f409fb", s: "03/2025 cleaned · 01/2026 painter · 10/2026 complaint with photos, 15% refund, anti-mould paint 16.10., dehumidifier 21.10." },
            { l: "Precedent · Lisa · 15 %", s: "conversations.json · 15 Oct · Aylin: 'A cleaner will come today at 14:00 to clean it and we will refund 15% of your stay.'" }
          ],
          reach: ["sophie", "owner_lh", "ge"]
        },
        move: [
          { id: "believe", t: "Apologise without blame: the history confirms what they say", owner: "Lena", ok: 1, on: true },
          { id: "offer", t: "Offer a hotel for the remaining nights (Arbio pays) or free cancellation of the 4 nights", owner: "Lena → approval", ok: 1, on: true },
          { id: "visit", t: "Sophie (speaks French) visits today and photographs it for the incident", owner: "Sophie", ok: 1, due: "15:00", on: true },
          { id: "chronic", t: "Open unit incident 'Chronic mould' with all 4 complaints · owner meeting Monday", owner: "Layer 3 · Jonas", ok: 0, due: "Mon", on: true },
          { id: "relocate", t: "Move them to another Berlin flat", dis: true, why: "No free 4-person flat in Berlin until 2 Dec." }
        ],
        drafts: [{ to: "Camille Moreau", lang: "EN", s: [
          { t: "Dear Camille, thank you for the photos, and I'm sorry. This is not caused by you, and we take it seriously, especially with your daughter's asthma." },
          { t: "We don't have another flat for four people free in Berlin right now, so we'd like to offer you two options: a hotel for your remaining nights, paid by us, or cancelling your remaining 4 nights free of charge.", req: "offer", p: { o: "Lena", d: "on answer", key: "offer", c: true } },
          { t: "My colleague Sophie, who speaks French, can come by today to look at it with you.", req: "visit", p: { o: "Sophie", d: "today", key: "visit", c: false }, softT: "A colleague can come by to look at it with you." },
          { t: "Please tell me which option you prefer. I'll check in with you by 13:00 either way.", p: { o: "Lena", d: "13:00", key: "upd", c: true } }
        ] }],
        checks: [
          { key: "visit", kind: "confirm", st: "warn", t: "Sophie hasn't confirmed a visit today.", okT: "Sophie confirmed: visit at 14:30.", who: "Sophie" },
          { kind: "static", st: "ok", t: "No ventilation advice in a flat with an open mould history." },
          { kind: "static", st: "ok", t: "Answer comes before their 18:00 deadline." }
        ]
      },

      owen: {
        id: "owen", domain: "compensation_claim", name: "Owen Garrity", sub: "Loft 31 · stayed 10–14 Nov", lang: "EN", sev: "high", section: "now", score: 78, since: 492,
        next: "Review window closes tonight", effort: "5 min", tagline: "promise overdue 9 days",
        fd: { tier: "A2", l1: "owen", note: "Front Desk owns the broken promise; the €121 refund waits for Lena's one-click approval" },
        reasons: ["Promise from 12 Nov was never tracked: overdue 9 days", "Last day to write his review", "Same boiler as Anna's case today"],
        title: "Owen Garrity · an old promise",
        meta: ["Airbnb", "2 adults", "10 → 14 Nov · 585 € total", "EN"],
        threadDefs: [{ rsv: "rsv-4008fed7aa7f", title: "Owen Garrity · Airbnb · EN", flags: { "2026-11-12T12:45": { k: "promise", t: "Promise to another team, with no task and no date. Never followed up." } } }],
        brief: {
          what: "Asks for 40 % back (about 234 € of 585 €) for a cold night and a morning waiting for the technician. Today is the last day for his review.",
          tried: "Nothing since 12 Nov.",
          diff: "We broke a promise: on 12 Nov Tomás wrote that Guest Experience would contact him. No task was created. Rule: a review threat does not change the amount. Same boiler as Anna's case today.",
          facts: [
            { l: "Promise · 12 Nov 12:45 · Tomás", s: "'My colleagues from Guest Experience will get in touch with you about a gesture after your stay.'" },
            { l: "Rule · compensation", s: "HOW_WE_WORK.md · 'A threat of a bad review does not change the amount.'" },
            { l: "rsv-4008fed7aa7f · 585.30 €", s: "accommodation 484 € (121 €/night) · cleaning 65 € · tax 36.30 €" }
          ],
          reach: ["ge"]
        },
        move: [
          { id: "own", t: "Own the broken promise in plain words", owner: "Lena", ok: 1, on: true },
          { id: "comp", t: "Offer compensation within the band (see helper)", owner: "Lena", ok: 1, on: true },
          { id: "link", t: "Link to the Loft 31 boiler incident (same root cause as Anna)", owner: "Layer 3", ok: 1, on: true },
          { id: "close", t: "Close the 12 Nov promise in the ledger as 'kept late'", owner: "Sous", ok: 1, on: true }
        ],
        drafts: [{ to: "Owen Garrity", lang: "EN", s: [
          { t: "Hi Owen, you're right, and I'm sorry. On 12 Nov we told you a colleague would contact you, and nobody did. That's our mistake.", req: "own" },
          { t: "For the cold night and the morning waiting for the technician, we'd like to refund {amount}.", req: "comp" },
          { t: "I'll send the refund through Airbnb today and confirm here once it's done, by 14:00.", p: { o: "Lena", d: "14:00", key: "refund", c: true } }
        ] }],
        checks: [
          { kind: "static", st: "ok", t: "The review is not mentioned. We don't bargain over reviews." },
          { kind: "static", st: "ok", t: "Next update time included (14:00)." },
          { kind: "compcheck", st: "ok", t: "" }
        ],
        comp: true
      },

      arjun: {
        id: "arjun", domain: "extension", name: "Arjun Mehta + Laura Bianchi", sub: "Hofgarten Top 3 · Wien", lang: "EN · IT", sev: "medium", section: "now", score: 60, since: 485,
        next: "Arjun wants confirmation today", effort: "10 min", tagline: "linked: one flat, two stays",
        fd: { tier: "A2", l1: null, ask: "Move Laura to Family 7 (free upgrade) so Arjun can extend", told: "Confirmation by 14:00" },
        reasons: ["Arjun can stay in Top 3 only if Laura moves", "Family 7 (same building) is free 1–6 Dec and has a baby cot", "Availability changes during the day: hold now"],
        title: "Top 3: an extension and a family with a baby",
        meta: ["Arjun: direct · until Mon 30 Nov · invoice to Fennwick & Doyle", "Laura: Booking.com · 2 → 6 Dec · baby (8 months) · IT"],
        threadDefs: [
          { rsv: "rsv-42e3c5922f83", title: "Arjun Mehta · email · EN" },
          { rsv: "rsv-0a334b7e3d49", title: "Laura Bianchi · Booking.com · IT" }
        ],
        brief: {
          what: "Arjun (Top 3 until Mon 30 Nov) wants to stay until Mon 7 Dec in the same flat. Laura arrives in Top 3 on 2 Dec at 22:30 with a baby and asks for a travel cot and parking.",
          tried: "Only automatic replies. Nobody on shift speaks Italian.",
          diff: "Top 3 is booked by Laura 2–6 Dec. Family 7 in the same building is free 1–6 Dec and has a baby cot. If Laura takes a free upgrade, Arjun keeps his flat and desk. Hofgarten has no parking data at all.",
          facts: [
            { l: "Family 7 free 1–6 Dec · has baby cot", s: "reservations.json + kne-9a1115fd02be · 'Baby cot: also in the storage room.'" },
            { l: "Cleaning 30 Nov · job 31186268", s: "Departure cleaning for Arjun, must move if he extends" },
            { l: "Over 30 nights needs an addendum", s: "units.json · Top 3 note · 14 nights total → not needed" },
            { l: "Parking: no data", s: "properties.json · Hofgarten · parking: null → knowledge gap" }
          ],
          reach: ["felix", "katharina", "finops"]
        },
        move: [
          { id: "hold", t: "Hold Hofgarten Family 7 (1–6 Dec) + Top 3 gap nights (30 Nov–2 Dec, 6–7 Dec) until Laura answers", owner: "Felix (Central Ops)", ok: 1, due: "now", on: true },
          { id: "upgrade", t: "Offer Laura a free upgrade to Family 7, cot set up (in Italian)", owner: "Lena", ok: 1, on: true },
          { id: "ripple", t: "If yes: move Laura's booking, extend Arjun's codes to 7 Dec, cancel job 31186268, add cleaning 7 Dec", owner: "Sous → Layer 3", ok: 1, on: true },
          { id: "quote", t: "Quote for Arjun at 129 €/night to Fennwick & Doyle (FinOps invoices Monday)", owner: "Lena", ok: 1, due: "14:00", on: true },
          { id: "parking", t: "Find the nearest public garage and add it to the knowledge base", owner: "Katharina", ok: 0, due: "Mon", on: true }
        ],
        drafts: [
          { to: "Laura Bianchi", lang: "IT", s: [
            { t: "Buongiorno Laura, grazie per il messaggio!", en: "Good morning Laura, thanks for your message!" },
            { t: "Abbiamo una bella notizia: possiamo offrirvi gratuitamente un appartamento più grande nello stesso edificio, Hofgarten Top 7, con due camere e un lettino per la vostra bambina già montato.", en: "Good news: we can offer you a bigger flat in the same building for free, Hofgarten Top 7, with two bedrooms and a cot already set up for your baby.", src: ["kne-9a1115fd02be"], req: "upgrade" },
            { t: "Il check-in resta self check-in, quindi potete arrivare anche alle 22:30.", en: "Check-in stays self check-in, so arriving at 22:30 is fine.", src: ["unit access info"] },
            { t: "Per il parcheggio vi mandiamo un suggerimento entro lunedì.", en: "For parking, we'll send you a suggestion by Monday.", req: "parking", p: { o: "Katharina", d: "Mon", key: "parking", c: true } },
            { t: "Ci fate sapere se l'upgrade vi va bene?", en: "Let us know if the upgrade works for you?" }
          ] },
          { to: "Arjun Mehta", lang: "EN", s: [
            { t: "Hi Arjun, good news is likely: we're holding your flat for the extra week while we confirm one detail.", req: "hold" },
            { t: "I'll confirm by 14:00 today, with a quote at your current rate (129 € per night) for Fennwick & Doyle.", req: "quote", p: { o: "Lena", d: "14:00", key: "quote", c: true } }
          ] }
        ],
        checks: [
          { kind: "static", st: "ok", t: "Italian written from the plan; back-translation matches." },
          { kind: "static", st: "info", t: "Arjun's message keeps the price at 129 €/night. Is that within your authority? (Question for mentors.)" }
        ]
      },

      julia: {
        id: "julia", domain: "pet_policy", name: "Julia Brenner", sub: "Lindenhof Balcony 21 · arrives 3 Dec", lang: "DE", sev: "medium", section: "now", score: 50, since: 560,
        next: "Same-day answer", effort: "3 min", tagline: "dog question",
        fd: { tier: "A2", l1: null, ask: "Waive the cancellation fee: our Booking.com listing was wrong", told: "Answer today" },
        reasons: ["No pets anywhere in Lindenhof (owner's lease)", "Booking.com says 'pets on request': our listing is wrong", "Free cancellation ended 26 Nov → waive the fee"],
        title: "Julia Brenner · can I bring my dog?",
        meta: ["Booking.com", "3 → 6 Dec", "DE"],
        threadDefs: [{ rsv: "rsv-972e641d2606", title: "Julia Brenner · Booking.com · DE" }],
        brief: {
          what: "Wants to bring a small dog (6 kg) on 3 Dec. The Booking.com listing said 'pets on request'.",
          tried: "Nothing yet.",
          diff: "No pets in the whole Lindenhof (owner's lease, maxPetsAllowed 0). The listing is wrong. Free cancellation ended 26 Nov (7 days before arrival). No Berlin flat allows pets.",
          facts: [
            { l: "No pets · kne-c8bca49063ac", s: "Lindenhof house manual · 'No pets in the whole building (lease of the owner).'" },
            { l: "Cancellation: free until 7 days before", s: "rsv-972e641d2606 · free cancellation ended 26 Nov" }
          ],
          reach: ["felix"]
        },
        move: [
          { id: "no", t: "Say no and explain the owner's rule", owner: "Lena", ok: 1, on: true },
          { id: "waive", t: "Offer free cancellation, because our listing was wrong", owner: "Lena", ok: 1, on: true },
          { id: "listing", t: "Central Ops fixes the pet setting on Booking.com and checks all Lindenhof listings", owner: "Felix", ok: 1, due: "today", on: true }
        ],
        drafts: [{ to: "Julia Brenner", lang: "DE", s: [
          { t: "Hallo Frau Brenner, vielen Dank für Ihre Nachricht.", en: "Hello Ms Brenner, thank you for your message." },
          { t: "Leider sind Hunde im ganzen Haus Lindenhof nicht erlaubt. Das ist eine Regel aus dem Mietvertrag der Eigentümerin.", en: "Unfortunately dogs aren't allowed anywhere in the Lindenhof building. It's a rule in the owner's lease.", src: ["kne-c8bca49063ac"] },
          { t: "Die Angabe 'Haustiere auf Anfrage' bei Booking.com war unser Fehler, das tut mir leid.", en: "The 'pets on request' on Booking.com was our mistake, I'm sorry.", req: "listing" },
          { t: "Wenn Sie deshalb lieber stornieren möchten, ist das für Sie kostenlos.", en: "If you'd rather cancel because of this, it's free of charge for you.", req: "waive", p: { o: "Lena", d: "on answer", key: "waive", c: true } },
          { t: "Schreiben Sie mir einfach, wie Sie sich entscheiden.", en: "Just let me know what you decide." }
        ] }],
        checks: [
          { kind: "static", st: "ok", t: "Formal 'Sie' (German default)." },
          { kind: "static", st: "info", t: "Fee waiver because of our listing error: within your authority? (Question for mentors.)" }
        ]
      },

      carlos: {
        id: "carlos", domain: "appliance", unitId: "unt-01c572fed84c", name: "Carlos Medina", sub: "Kanalblick Loft · arrives 15:00", lang: "EN", sev: "high", section: "hidden", score: 88, since: 536,
        next: "Arrives 15:00 with 5 people", effort: "5 min", tagline: "bot said the washer works",
        fd: { tier: "A1", l1: "carlos", note: "Honest answer about the washer, the cleaning clash fixed, the garage remote in the key box, 1 Dec code 8124#" },
        reasons: ["Washing machine out_of_order since 20 Nov; the bot said it works", "Cleaning 11:30, but the previous guest leaves at 12:30", "5 guests next: 5 towel sets, sofa bed made", "Building door code rotates from 4471# to 8124# on Tue 1 Dec (unread HV Sommer email)"],
        title: "Carlos Medina · five friends arrive by car",
        meta: ["Airbnb", "5 adults", "28 Nov → 2 Dec · garage booked", "writes EN · profile ES"],
        threadDefs: [
          { rsv: "rsv-7d4f21c4d58c", title: "Carlos Medina · Airbnb · EN", flags: { "2026-11-28T08:56": { k: "bad", t: "Wrong: the washing machine is out_of_order since 20 Nov (job 31143390, part ordered, no date)." } } },
          { rsv: "rsv-844fbcc19919", title: "Same flat · Tobias Keller · Booking.com · DE", flags: { "2026-11-27T20:10": { k: "promise", t: "Side effect not handled: cleaning job 31295767 is still at 11:30." } } }
        ],
        brief: {
          what: "5 friends arrive around 15:00 by car (garage booked). They asked about the washing machine for football kits.",
          tried: "The bot said yes, washer and dryer.",
          diff: "The washing machine is out of order (part ordered, no date). Tobias checks out at 12:30, but the cleaning is planned for 11:30. This loft's cleaning takes 2.5 to 4.5 h. 5 guests need 5 towel sets and the sofa bed. The garage remote is inside the flat. Plus: HV Sommer emailed an unread building door code rotation to 8124# from Tue 1 Dec (kne-703be3faee5d still says 4471#).",
          facts: [
            { l: "Washing machine · out_of_order", s: "units.json · Kanalblick Loft · job 31143390 'Waiting for the part. No date.'" },
            { l: "Cleaning 11:30 · job 31295767", s: "cleaning_and_repairs.json · Olena · not_started · Tobias leaves 12:30" },
            { l: "5 guests = 5 towel sets · unit note", s: "'Cleaning: 5 guests = 5 towel sets, sofa bed made only if more than 4 guests.'" },
            { l: "Garage · kne-68cf4ec7d881", s: "Entry from Kanalgasse. Remote in the kitchen drawer left of the stove. Spare remote with the building management, weekdays only." },
            { l: "Laundromat 300 m · 19 Nov", s: "Tomás to Sofia: 'Laundromat Waschsalon Kanal is 300 m away (open until 22:00).'" },
            { l: "Door code 8124# from 1 Dec · email 27 Nov", s: "emails.json · HV Sommer 'Neuer Türcode Am Kanalbogen 7 ab 01.12.2026' (unread) · kne-703be3faee5d still lists November code 4471#" }
          ],
          reach: ["cleancrew", "sophie"]
        },
        move: [
          { id: "clean", t: "Move cleaning job 31295767 to 12:30", owner: "CleanCrew", ok: 1, on: true },
          { id: "ana", t: "Add a second cleaner (Ana works Thu–Mon) so the flat is ready by 15:00", owner: "CleanCrew", ok: 1, due: "12:30", on: true },
          { id: "towels", t: "Tell the cleaners: 5 guests next → 5 towel sets, sofa bed made", owner: "CleanCrew", ok: 1, on: true },
          { id: "correct", t: "Correct the bot: washer broken, dryer works, laundromat 300 m, we cover it", owner: "Lena", ok: 1, on: true },
          { id: "garage", t: "Garage tip: go up first, the remote is in the kitchen drawer", owner: "Lena", ok: 1, on: true },
          { id: "doorcode", t: "Heads-up on Tue 1 Dec building door code (8124#) & patch kne-703be3faee5d (4471# → 8124#)", owner: "Lena", ok: 1, due: "30 Nov", on: true }
        ],
        drafts: [{ to: "Carlos Medina", lang: "EN", s: [
          { t: "Hola Carlos, a correction to our automatic reply, sorry about that: the washing machine is out of order at the moment (a part is on order). The dryer works.", req: "correct", src: ["equipment status"] },
          { t: "The laundromat Waschsalon Kanal is 300 m away (open until 22:00), and we'll cover the cost of washing your kits.", req: "correct", src: ["message 19 Nov"], p: { o: "Lena", d: "on receipt", key: "laundry", c: true } },
          { t: "For the garage: the entrance is on Kanalgasse, and the remote is in the kitchen drawer left of the stove. So please stop briefly, go up first, then park.", req: "garage", src: ["kne-68cf4ec7d881"] },
          { t: "Heads-up for Tuesday 1 Dec: the building door code changes from 4471# to 8124# at 00:00 (your key box code stays 3307).", req: "doorcode", src: ["email 27 Nov", "kne-703be3faee5d"] },
          { t: "The apartment will be ready for you at 15:00.", req: "ana", p: { o: "CleanCrew", d: "15:00", key: "ana", c: false }, softT: "The apartment should be ready around 15:00." },
          { t: "If anything changes, I'll write to you by 14:00.", p: { o: "Lena", d: "14:00", key: "upd", c: true } }
        ] }],
        checks: [
          { key: "ripple", kind: "apply", st: "warn", t: "Side effects in this flat: cleaning at 11:30 while Tobias stays until 12:30, and the next group is 5 people.", okT: "Applied: cleaning 12:30, second cleaner requested, 5 towel sets and sofa bed noted.", fix: "Apply all 3 to the cleaning plan" },
          { key: "ana", kind: "confirm", st: "warn", t: "'ready at 15:00' depends on a second cleaner. CleanCrew hasn't confirmed.", okT: "CleanCrew confirmed Ana from 12:30.", who: "CleanCrew" },
          { key: "doorcode_kbfix", kind: "apply", st: "warn", conflictId: "cfl-code-unt-01c572fed84c-kne-703be3faee5d", kbId: "kne-703be3faee5d", unitId: "unt-01c572fed84c", t: "kne-703be3faee5d still lists November building code 4471# instead of 8124# (from 1 Dec).", okT: "Knowledge fix applied: kne-703be3faee5d updated with 1 Dec door code 8124#.", fix: "Patch door-code KB" }
        ]
      },

      daniel: {
        id: "daniel", domain: "access", name: "Daniel Okafor", sub: "Lindenhof Studio 11 · arrives ~23:30", lang: "EN", sev: "high", section: "hidden", score: 85, since: 600,
        next: "Lock battery 9 % · arrives after the shift", effort: "4 min", tagline: "bot said 'any time'",
        fd: { tier: "A1", l1: "daniel", note: "Risk radar, heads-up, the live arrival guide and the Lifeline backup key at 23:46" },
        reasons: ["Arrives after the shift ends (23:00)", "Lock battery 9 %; the batteries are inside the door", "Backup code on file twice: 2580 vs 1937", "Front building: no heating until about 16:00"],
        title: "Daniel Okafor · a late arrival",
        meta: ["Booking.com", "1 adult", "28 Nov → 1 Dec", "EN"],
        threadDefs: [{ rsv: "rsv-198d6c3f0eda", title: "Daniel Okafor · Booking.com · EN", flags: { "2026-11-27T21:06": { k: "bad", t: "Answered without checking the device: lock sml-a8eb8ee4c426 battery at 9 %." } } }],
        brief: {
          what: "Arrives around 23:30 from Lagos via Frankfurt. Self check-in: one code for the gate, the house door and the flat.",
          tried: "The bot said 'arrive any time'.",
          diff: "Lock battery 9 %. The 4×AA sit inside the door, so they can't be changed once he's locked out. The flat has been empty since 23 Nov, so they can be changed today. The front building has no heating until about 16:00. He arrives after the shift; Marek works remotely.",
          facts: [
            { l: "Lock 11 · battery 9 % · 09:58", s: "smart_locks.json · sml-a8eb8ee4c426 · vendor_b · batteryLevel 9" },
            { l: "Red blink = lock not reached · kne-c0ef2ad3446e", s: "Very often it is the lock battery (4x AA in the lock, NOT in the keypad)." }
          ],
          conflict: "Backup key box code: 2580 (unit note, 'changed 10/2026?') vs 1937 (kne-c0ef2ad3446e, 2 Oct). Blocked from every draft until someone checks the box.",
          reach: ["sophie", "marek"]
        },
        move: [
          { id: "batt", t: "Sophie changes the lock batteries today, checks the key box code, and sends a photo", owner: "Sophie", ok: 1, due: "18:00", on: true },
          { id: "fixcode", t: "After Sophie's check: correct the wrong code in the unit note or the knowledge entry", owner: "Sous", ok: 1, on: true },
          { id: "msg", t: "Message Daniel: late arrival is fine, building work today, night line", owner: "Lena", ok: 1, on: true },
          { id: "ho", t: "Put Daniel in the 23:00 handover for Marek", owner: "Sous", ok: 1, on: true }
        ],
        drafts: [{ to: "Daniel Okafor", lang: "EN", s: [
          { t: "Hello Daniel, a late arrival is no problem. Your personal code opens the courtyard gate, the house door and your apartment.", req: "msg", src: ["check-in steps"] },
          { t: "Heads-up: the building had planned heating work today. It should be warm again by the time you arrive.", req: "msg", src: ["email 27 Nov"] },
          { t: "If anything doesn't work when you arrive, call our guest line. At night it goes straight to our colleague on call.", req: "msg" },
          { t: "Safe travels!" }
        ] }],
        checks: [
          { kind: "conflict", st: "block", t: "The backup key code (2580 / 1937) is blocked from drafts until it's verified. This draft doesn't use it." },
          { key: "batt", kind: "confirm", st: "warn", t: "Sophie hasn't confirmed the battery change yet.", okT: "Sophie confirmed: batteries today by 18:00, photo of the key box.", who: "Sophie" }
        ]
      },

      rhys: {
        id: "rhys", domain: "noise_complaint", name: "Rhys Pendlebury", sub: "Hofgarten Penthouse · last night tonight", lang: "EN", sev: "high", section: "hidden", score: 80, since: 581,
        next: "Owner hears about it around 13:00", effort: "5 min", tagline: "bot said 'Of course!'",
        fd: { tier: "A3", l1: null, ask: "Police and noise: Front Desk hands it to a person", told: "Lena writes by 11:15" },
        reasons: ["Police came at 01:50 (building management email 09:41, unread)", "Owner rules: max 4 guests, no visitors after 22:00", "3rd complaint this year: a formal warning is possible"],
        title: "Rhys Pendlebury · the neighbours called the police",
        meta: ["Booking.com", "4 adults", "26 → 29 Nov", "EN"],
        threadDefs: [
          { rsv: "rsv-7cb7747f20b4", title: "Rhys Pendlebury · Booking.com · EN", flags: { "2026-11-26T14:01": { k: "bad", t: "The flat is marked 'Party risk!!'. Owner rules: max 4 guests, no visitors after 22:00." } } },
          { email: "0c68605f-8d65-4806-a1b4-3efcace2cf91", title: "Ops mailbox · to Katharina, cc ops@", flags: { "2026-11-28T09:41": { k: "promise", t: "Unread. Statement due Monday." } } }
        ],
        brief: {
          what: "4 guests, last night tonight. On 26 Nov they asked to invite friends; the bot said 'Of course!'.",
          tried: "Nothing yet.",
          diff: "The building management emailed at 09:41: loud music 23:00–02:30, 10+ people, police at 01:50, 3rd complaint in 2026, statement wanted by Monday. Terrace is closed Nov–Mar but the door isn't locked. The owner will hear it from the building management.",
          facts: [
            { l: "Owner rules · kne-8ec212f630fe", s: "Max 4 guests. The owner does not want visitors after 22:00. Terrace closed November to March; the terrace door is NOT locked." },
            { l: "House rules · kne-bd0f087c097f", s: "Quiet hours 22:00 to 06:00. After the third complaint in a year, a formal warning is possible." },
            { l: "Unit note: 'Party risk!!'", s: "units.json · Hofgarten Penthouse · complaints June and 2 Nov 2026" }
          ],
          reach: ["katharina"]
        },
        move: [
          { id: "rules", t: "Message Rhys: house rules for tonight, firm and friendly", owner: "Lena", ok: 1, on: true },
          { id: "owner", t: "Katharina calls the owner before the building management does", owner: "Katharina", ok: 1, due: "12:30", on: true },
          { id: "statement", t: "Draft the statement for Pichler (due Monday)", owner: "Katharina", ok: 0, due: "Mon", on: true },
          { id: "damage", t: "After check-out: damage check with photos", owner: "Sauber & Co", ok: 1, due: "Sun", on: true }
        ],
        drafts: [{ to: "Rhys Pendlebury", lang: "EN", s: [
          { t: "Hi Rhys, we heard about last night: the neighbours called the police at about 01:50.", req: "rules", src: ["email 09:41"] },
          { t: "Our automatic reply on Thursday should have mentioned the house rules, so that's on us.", req: "rules" },
          { t: "For your last night, please keep to them: at most 4 people in the apartment, no visitors after 22:00, and the terrace stays closed in winter.", req: "rules", src: ["kne-8ec212f630fe"] },
          { t: "If there's another complaint tonight, we'll have to ask your visitors to leave.", key: "threat" },
          { t: "Thanks for helping us keep things good with the neighbours. Enjoy your last evening." }
        ] }],
        checks: [
          { key: "threat", kind: "unsourced", st: "warn", t: "'we'll have to ask your visitors to leave' isn't in a written rule.", okT: "Kept. Question for mentors logged: the consequence for a repeat complaint.", fix: "Keep and log a question", fix2: "Remove the sentence" },
          { kind: "static", st: "ok", t: "No details about the neighbours or the building management." }
        ]
      }
    };
  }

  var ARRIVAL = [
    { k: "hoffmann", c: "top7", n: "Markus Hoffmann", t: "03:12", prev: "Der Rauchmelder im Kinderzimmer piept alle paar Sekunden…", lang: "DE" },
    { k: "berger", c: "top7", n: "Emma Berger", t: "07:55", prev: "Können wir schon um 9 Uhr in die Wohnung?", lang: "DE" },
    { k: "arjun", c: "arjun", n: "Arjun Mehta", t: "08:05", prev: "Could I stay one more week, until Monday 7 December?", lang: "EN" },
    { k: "owen", c: "owen", n: "Owen Garrity", t: "08:12", prev: "Two weeks ago you told me someone would contact me…", lang: "EN" },
    { k: "henrik", c: "henrik", n: "Henrik Lund", t: "08:52", prev: "The internet is down since about 8:30. I have a client call at 11:00.", lang: "EN" },
    { k: "laura", c: "arjun", n: "Laura Bianchi", t: "09:05", prev: "Avete un lettino da campeggio? E c'è un parcheggio vicino…", lang: "IT" },
    { k: "anna", c: "anna", n: "Anna Zielińska", t: "09:11", prev: "One heater for the whole apartment?", lang: "EN" },
    { k: "sarah", c: "sarah", n: "Sarah Whitfield", t: "09:14", prev: "You: We are checking what is going on…", lang: "EN" },
    { k: "chloe", c: "chloe", n: "Chloé Laurent", t: "09:15", prev: "I think these are bed bugs…", lang: "EN" },
    { k: "julia", c: "julia", n: "Julia Brenner", t: "09:21", prev: "Darf ich meinen kleinen Hund mitbringen?", lang: "DE" },
    { k: "moreau", c: "moreau", n: "Camille Moreau", t: "09:52", prev: "We do open the window. This is not from us…", lang: "EN" }
  ];

  var BASE_PROMISES = [
    { id: "p-owen", g: "Owen", o: "Guest Experience", text: "will get in touch about a gesture after your stay", made: "12 Nov", due: "19 Nov", st: "overdue", c: "owen" },
    { id: "p-anna", g: "Anna", o: "Lena", text: "will update you as soon as we know", made: "09:04", due: "", st: "notime", c: "anna" },
    { id: "p-sarah", g: "Sarah", o: "Lena", text: "will come back to you", made: "09:14", due: "", st: "notime", c: "sarah" },
    { id: "p-arjun", g: "Arjun", o: "FinOps", text: "invoice to Fennwick & Doyle after your stay", made: "23 Nov", due: "30 Nov", st: "ok", c: "arjun" }
  ];

  // Guest messages after 10:00 from SITUATIONS.md. A "chase" is the guest asking for news.
  var EVENTS = [
    { at: 615, c: "top7", kind: "chase", th: 0, text: "Hallo, können wir nun bis 13 Uhr bleiben oder nicht? Wir müssen packen." },
    { at: 620, c: "top7", kind: "patch", fn: "dario" },
    { at: 620, c: "anna", kind: "chase", th: 0, text: "Any news? It is getting colder. The heater only warms the living room." },
    { at: 625, c: "henrik", kind: "chase", th: 0, text: "Still nothing. Is there anything else I can try? Otherwise I need to find a café with good wifi." },
    { at: 640, c: "sarah", kind: "chase", th: 0, text: "Any update? We would like to shower before going out." },
    { at: 645, c: "top7", kind: "chase", th: 1, text: "Unsere Tochter ist müde und der Hund muss raus. Gibt es eine Antwort?" },
    { at: 650, c: "henrik", kind: "patch", fn: "outage" },
    { at: 690, c: "moreau", kind: "chase", th: 0, text: "Any news? We are going out for the day, please tell us before 18:00 what will happen." },
    { at: 700, c: "anna", kind: "patch", fn: "callIn" },
    { at: 720, c: "arjun", kind: "chase", th: 0, text: "Hi, could you confirm today? My company needs to approve the cost by Monday." },
    { at: 860, c: "arjun", kind: "patch", fn: "penthouseBooked" },
    { at: 900, kind: "handover" },
    { at: 900, c: "owen", kind: "chase", th: 0, text: "No answer yet. I am writing my review tonight." },
    { at: 960, c: "arjun", kind: "chase", th: 0, text: "If it has to be another apartment: I need a proper desk and a stable internet connection, I am on calls all day." },
    { at: 970, c: "sarah", kind: "patch", fn: "sarahDelay" },
    { at: 1005, c: "anna", kind: "patch", fn: "part" },
    { at: 1030, c: "anna", kind: "chase", th: 0, after: 1005, text: "So we will be cold until Monday?? We want to move to another apartment or get money back." }
  ];
  var STOPS = [600, 620, 700, 860, 900, 970, 1005, 1030];

  var CALL = [
    { who: "Kowalczyk", t: "Kowalczyk Haustechnik, guten Tag.", en: "Kowalczyk heating, hello." },
    { who: "Lena", t: "Hallo, hier ist Lena von Arbio. Die Therme in der Lindenhofer Straße 38, Hinterhaus, 3. OG zeigt wieder F.28.", en: "Hi, Lena from Arbio. The boiler at Lindenhofer Str. 38, back building, 3rd floor, shows F.28 again.", w: { k: "say", t: "Mention: same boiler as job 31360996 on 12 Nov. The ignition electrode was cleaned then." } },
    { who: "Kowalczyk", t: "Ah, die alte ecoTEC von 2009. Heute kann ich um 16 Uhr, mit Wochenendzuschlag: 180 Euro Anfahrt plus Stunden. Oder Montag um 8 zum normalen Satz.", en: "Ah, the old 2009 ecoTEC. Today I can do 16:00 with the weekend surcharge: 180 € call-out plus hours. Or Monday at 8 at the normal rate.", offer: true, w: { k: "ask", t: "Ask next: can he bring a spare ignition electrode? Last time the electrode was the cause." } },
    { who: "Lena", t: "Können Sie eine Zündelektrode als Ersatz mitbringen?", en: "Can you bring a spare ignition electrode?" },
    { who: "Kowalczyk", t: "Wenn ich eine im Wagen habe. Versprechen kann ich es nicht.", en: "If I have one in the van. I can't promise it.", w: { k: "dont", t: "Don't tell the guest it will be fixed today. Only the visit is confirmed." } },
    { who: "Lena", t: "Dann bitte heute um 16 Uhr. Ich bestätige Ihnen das gleich schriftlich.", en: "Then today at 16:00, please. I'll confirm in writing right away." },
    { who: "Kowalczyk", t: "Passt. Bis später.", en: "Fine. See you later." }
  ];

  // Visitor demo scenario → the Sous case it belongs to.
  var L1_TO_CASE = { anna: "anna", daniel: "daniel", hoffmann: "top7", henrik: "henrik", carlos: "carlos", owen: "owen" };

  return { P: P, make: make, ARRIVAL: ARRIVAL, BASE_PROMISES: BASE_PROMISES, EVENTS: EVENTS, STOPS: STOPS, CALL: CALL, L1_TO_CASE: L1_TO_CASE };
})();
