/* Arbio Front Desk prototype · the guest's Stay page
 * Arbio's reservation page (same markup and CSS as guest-reservation-page-mock.html), rendered from
 * the data pack and made live: a "now" region on top, sections that reorder by moment, the front
 * desk chat, Lifeline and the voice call. It reads the engine state and never decides anything itself.
 * Access details (codes, wifi) follow FDData.stayWindow, the same rule the chat uses.
 */
(function () {
  "use strict";

  var E = window.FDEngine, DATA = window.FDData;
  var ctx = null, scenario = null, lang = "en", built = false;
  var sectionEls = {}, renderedMsgs = {}, lastOrder = "", chatOpen = false, notifTimer = null, lastNotifId = 0;
  var ui = { towels: 0, express: false };
  var themeListeners = [], callTick = null;
  var inFrame = window.parent !== window;

  /* ---------------------------------------------------------------- i18n (page chrome) */
  var I18N = {
    en: {
      yourStay: "Your stay", yourTrip: "Your Trip", checkin: "Check-in", checkout: "Check-out",
      access: "Access", accessTitle: "Access My Apartment", accessSub: "All the information you need to enter",
      yourCode: "Your personal code · opens all doors", codeFrom: "Your code works from", codesFrom: "Your codes appear here from",
      accessEnded: "Your access ended on", accessEndedSub: "The codes no longer work. If you left something behind, message us.",
      accessCancelled: "This reservation was cancelled", accessCancelledSub: "Access codes and WiFi details are not available for cancelled bookings.",
      pickupCode: "Pickup code", kioskHours: "Trafik kiosk (Mon–Sat 06:00–19:00, Sun closed). Outside kiosk hours, message us for personal key handover.",
      backupHint: "Door won't open? This page gives you the backup key, right at the door.",
      buildingDoor: "Building door", keypadBells: "Keypad next to the bells", keypadBellsHash: "Keypad next to the bells, then #", keyBox: "Key box", keyBoxWhere: "Bike room, ground floor, right of the lift",
      share: "Share access instructions via SMS or email", parking: "Parking", parkingSub: "1 spot booked for your stay",
      upgrade: "Upgrade", upgradeTitle: "Upgrade Your Stay", upgradeSub: "Live from today's cleaning plan",
      late: "Late Check-out", early: "Early Check-in", towels: "Towel Change", express: "Express Cleaning", ask: "Ask", perSet: "per set", booked: "Booked",
      lateBooked: "Booked · until {t}, free", lateLimited: "Limited today: new guests arrive", lateFree: "Until 2pm · {p} · available",
      earlyLimited: "As soon as it's clean · we'll ping you", earlyFree: "From 12pm · {p} · available",
      towelsAdded: "Towel change added · {n} set(s)", towelsRemoved: "Towel change updated · {n} set(s)", expressOn: "Express cleaning added", expressOff: "Express cleaning removed",
      essentials: "Essentials", thingsTitle: "Things To Know", thingsSub: "WiFi, what works in the flat, house rules",
      wifi: "WiFi details", wifiName: "WiFi name", wifiPw: "WiFi password", router: "Router",
      wifiBefore: "Your WiFi details appear here when check-in starts", wifiAfter: "Your stay has ended, so the WiFi details are no longer shown.", wifiCancelled: "This reservation was cancelled, so WiFi details are unavailable.",
      inFlat: "In your apartment · live status", works: "Works", outOfOrder: "Out of order", onRequest: "On request",
      arrDep: "Arrival & Departure", arrivalAt: "Arrival at", departureAt: "Departure at", during: "During your stay",
      petsNo: "Pets: not allowed", petsYes: "Pets: one dog allowed, with a pet fee", smoking: "Smoking inside: not allowed", parties: "Parties and events: not allowed", quiet: "Quiet hours",
      reservation: "Reservation", resTitle: "Reservation Details", resSub: "Information about your reservation", resId: "Reservation ID", bookedDirect: "Booked directly with Arbio", bookedVia: "Booked on",
      infant: "infant", infants: "infants", dog: "dog", dogs: "dogs",
      payment: "Payment", payTitle: "Payment Details", paySub: "Your total cost for your trip", total: "Total cost", paid: "Paid", partly: "Partly paid", pending: "Payment pending", payRest: "Pay the rest now", toastPay: "Opens a secure payment link",
      support: "Support", helpTitle: "Get Help With Your Stay", helpSub: "Answers in seconds, at any hour",
      msgDesk: "Message the front desk", msgDeskD: "Replies in seconds, any hour, in your language", callDesk: "Call us", callDeskD: "We pick up at any hour", report: "Report an issue", reportD: "Send a photo, we take it from there",
      reportMsg: "I'd like to report a problem.", callDemo: "In this demo, the call is scripted in the Hoffmann scenario", toastSms: "Instructions sent by SMS",
      promises: "Promises", promisesTitle: "Our promises to you", promisesSub: "Everything we said we'd do, with who and when",
      kept: "Kept", late2: "Late", open: "Open", nextUpdate: "Next update by", messageUs: "Message us",
      urgent: "Urgent · on it", high: "High · on it", medium: "On it", resolvedOk: "Resolved", fixedConfirm: "Fixed · please confirm",
      openCase: "Open", closedNote: "Closed after your confirmation", confirmFixed: "Confirm it's fixed", live: "Live", livePage: "Live on your page", heldUntil: "Held for you until",
      howIn: "How to get in", offline: "Works offline", welcome: "You're in. Welcome!",
      checkoutCard: "Check-out", livePlan: "Live from the cleaning plan", beforeLeave: "Before you leave", choose: "Choose",
      headsUp: "Heads-up", ready: "Ready", adults: "adults", children: "children", child: "child", adult: "adult",
      fab: "Message the front desk", fabSub: "Replies in seconds, any hour", fabReply: "The front desk is waiting for you", inputPh: "Write a message…",
      chatSub: "AI · replies in seconds", chatFoot: "You're chatting with an AI · a person is one tap away", chatFootAi: "You're chatting with an AI", talkHuman: "Talk to a person", frontDeskAi: "Front Desk · AI",
      intro: "Arbio Front Desk", introText: "Ask anything about your stay. I can fix things, change your stay and send people, at any hour.",
      photos: "Send a photo", upload: "Upload from your phone", photoBoiler: "Boiler display", photoRouter: "Router", typing: "Front Desk is typing", now: "now",
      howto: "Round button with the flame symbol. Press it for about 3 seconds, once.",
      showCode: "Show code", imIn: "I'm in", callMe: "Call me", lifeTitle: "The lock didn't respond. Plan B takes one minute.",
      life1: "Go back to the courtyard. The bike room is on the left.", life2: "Open the key box with this code:", life3: "Take the key and open your door. Leave the key on the table.",
      lifeSms: "Also sent by SMS · your battery is low", lifePending: "Our night team is verifying your backup key code right now and will call you within 2 minutes.", lifeEyebrow: "Lifeline · we're with you", back: "Back to the page",
      stillOutside: "Still outside?", stillOutsideText: "Your backup key is one minute away.", openLifeline: "Open the backup key steps", marekCalls: "Marek from our night team calls you within 2 minutes",
      refund: "Refund", onItsWay: "On its way", backOnCard: "Back on your card in 3–5 days.",
      connecting: "Connecting…", callEnded: "Call ended", speaker: "Speaker", end: "End", aiNoteCall: "You're talking to an AI · codes are never read out, only sent by SMS",
      arrivalTitle: "Your way in, door by door", planBHint: "If a door doesn't open, this page helps you right there",
      checkoutQ: "When would you like to leave?", checkoutAt: "{t} · confirmed", chooseX: "Choose {x}", otherTimes: "Other times: ask in the chat",
      readyFor: "Ready for you:", new: "New", refundApproved: "Refund approved", refundOnWay: "On its way to your card", refundOnCard: "On your card in 3–5 days",
      openMaps: "Open in Google Maps", terms: "Terms & Conditions", privacy: "Privacy Policy", contact: "Contact", linkDemo: "Opens on arbio.com",
      defaults: ["Wifi details", "Can I check out later?", "Is there a washing machine?", "Talk to a person"]
    },
    de: {
      yourStay: "Ihr Aufenthalt", yourTrip: "Ihre Reise", checkin: "Check-in", checkout: "Check-out",
      access: "Zugang", accessTitle: "Zugang zur Wohnung", accessSub: "Alles, was Sie zum Reinkommen brauchen",
      yourCode: "Ihr persönlicher Code · öffnet alle Türen", codeFrom: "Ihr Code gilt ab", codesFrom: "Ihre Codes erscheinen hier ab",
      accessEnded: "Ihr Zugang endete am", accessEndedSub: "Die Codes funktionieren nicht mehr. Haben Sie etwas vergessen? Schreiben Sie uns.",
      accessCancelled: "Diese Buchung wurde storniert", accessCancelledSub: "Für stornierte Buchungen werden keine Zugangs- oder WLAN-Daten angezeigt.",
      pickupCode: "Abholcode", kioskHours: "Trafik-Kiosk (Mo–Sa 06:00–19:00, So geschlossen). Außerhalb der Öffnungszeiten organisieren wir eine persönliche Übergabe.",
      backupHint: "Tür geht nicht auf? Diese Seite gibt Ihnen den Ersatzschlüssel, direkt an der Tür.",
      buildingDoor: "Haustür", keypadBells: "Tastenfeld neben den Klingeln", keypadBellsHash: "Tastenfeld neben den Klingeln, dann #", keyBox: "Schlüsselbox", keyBoxWhere: "Fahrradraum, Erdgeschoss, rechts vom Lift",
      share: "Zugangsdaten per SMS oder E-Mail teilen", parking: "Parken", parkingSub: "1 Platz für Ihren Aufenthalt gebucht",
      upgrade: "Extras", upgradeTitle: "Aufenthalt anpassen", upgradeSub: "Live aus dem heutigen Putzplan",
      late: "Später Check-out", early: "Früher Check-in", towels: "Handtuchwechsel", express: "Zwischenreinigung", ask: "Fragen", perSet: "pro Set", booked: "Gebucht",
      lateBooked: "Gebucht · bis {t}, kostenlos", lateLimited: "Heute begrenzt: neue Gäste kommen an", lateFree: "Bis 14:00 · {p} · verfügbar",
      earlyLimited: "Sobald es sauber ist · wir melden uns", earlyFree: "Ab 12:00 · {p} · verfügbar",
      towelsAdded: "Handtuchwechsel hinzugefügt · {n} Set(s)", towelsRemoved: "Handtuchwechsel geändert · {n} Set(s)", expressOn: "Zwischenreinigung hinzugefügt", expressOff: "Zwischenreinigung entfernt",
      essentials: "Wissenswertes", thingsTitle: "Gut zu wissen", thingsSub: "WLAN, was in der Wohnung funktioniert, Hausregeln",
      wifi: "WLAN", wifiName: "WLAN-Name", wifiPw: "WLAN-Passwort", router: "Router",
      wifiBefore: "Ihre WLAN-Daten erscheinen hier, sobald der Check-in beginnt", wifiAfter: "Ihr Aufenthalt ist vorbei, deshalb zeigen wir die WLAN-Daten nicht mehr.", wifiCancelled: "Diese Buchung wurde storniert, daher sind keine WLAN-Daten verfügbar.",
      inFlat: "In Ihrer Wohnung · Live-Status", works: "Funktioniert", outOfOrder: "Außer Betrieb", onRequest: "Auf Anfrage",
      arrDep: "Anreise & Abreise", arrivalAt: "Anreise ab", departureAt: "Abreise bis", during: "Während Ihres Aufenthalts",
      petsNo: "Haustiere: nicht erlaubt", petsYes: "Haustiere: ein Hund erlaubt, mit Gebühr", smoking: "Rauchen: nicht erlaubt", parties: "Partys: nicht erlaubt", quiet: "Ruhezeiten",
      reservation: "Buchung", resTitle: "Buchungsdetails", resSub: "Informationen zu Ihrer Buchung", resId: "Buchungsnummer", bookedDirect: "Direkt bei Arbio gebucht", bookedVia: "Gebucht über",
      infant: "Baby", infants: "Babys", dog: "Hund", dogs: "Hunde",
      payment: "Zahlung", payTitle: "Zahlungsdetails", paySub: "Ihre Gesamtkosten", total: "Gesamt", paid: "Bezahlt", partly: "Teilweise bezahlt", pending: "Zahlung offen", payRest: "Rest jetzt bezahlen", toastPay: "Öffnet einen sicheren Zahlungslink",
      support: "Hilfe", helpTitle: "Hilfe während Ihres Aufenthalts", helpSub: "Antwort in Sekunden, rund um die Uhr",
      msgDesk: "Der Rezeption schreiben", msgDeskD: "Antwort in Sekunden, rund um die Uhr, in Ihrer Sprache", callDesk: "Anrufen", callDeskD: "Wir gehen jederzeit ran", report: "Problem melden", reportD: "Schicken Sie ein Foto, wir kümmern uns",
      reportMsg: "Ich möchte ein Problem melden.", callDemo: "Im Demo ist der Anruf im Hoffmann-Szenario", toastSms: "Anleitung per SMS gesendet",
      promises: "Zusagen", promisesTitle: "Unsere Zusagen an Sie", promisesSub: "Alles, was wir versprochen haben, mit wer und wann",
      kept: "Erledigt", late2: "Verspätet", open: "Offen", nextUpdate: "Nächstes Update bis", messageUs: "Schreiben",
      urgent: "Dringend · in Arbeit", high: "Hoch · in Arbeit", medium: "In Arbeit", resolvedOk: "Erledigt", fixedConfirm: "Behoben · bitte bestätigen",
      openCase: "Offen", closedNote: "Geschlossen nach Ihrer Bestätigung", confirmFixed: "Als behoben bestätigen", live: "Live", livePage: "Live auf Ihrer Seite", heldUntil: "Für Sie reserviert bis",
      howIn: "So kommen Sie rein", offline: "Funktioniert offline", welcome: "Sie sind drin. Willkommen!",
      checkoutCard: "Check-out", livePlan: "Live aus dem Putzplan", beforeLeave: "Vor dem Gehen", choose: "Wählen",
      headsUp: "Hinweis", ready: "Fertig", adults: "Erwachsene", children: "Kinder", child: "Kind", adult: "Erwachsene",
      fab: "Der Rezeption schreiben", fabSub: "Antwort in Sekunden, rund um die Uhr", fabReply: "Die Rezeption wartet auf Sie", inputPh: "Nachricht schreiben…",
      chatSub: "KI · antwortet in Sekunden", chatFoot: "Sie schreiben mit einer KI · ein Mensch ist einen Tipp entfernt", chatFootAi: "Sie schreiben mit einer KI", talkHuman: "Mit einer Person sprechen", frontDeskAi: "Rezeption · KI",
      intro: "Arbio Rezeption", introText: "Fragen Sie alles zu Ihrem Aufenthalt. Ich kann Dinge reparieren lassen, Ihren Aufenthalt ändern und Leute schicken, rund um die Uhr.",
      photos: "Foto senden", upload: "Vom Handy hochladen", photoBoiler: "Heizungsdisplay", photoRouter: "Router", typing: "Die Rezeption schreibt", now: "jetzt",
      howto: "Runder Knopf mit dem Flammensymbol. Einmal etwa 3 Sekunden drücken.",
      showCode: "Code zeigen", imIn: "Ich bin drin", callMe: "Rufen Sie mich an", lifeTitle: "Das Schloss reagiert nicht. Plan B dauert eine Minute.",
      life1: "Zurück in den Hof. Der Fahrradraum ist links.", life2: "Öffnen Sie die Schlüsselbox mit diesem Code:", life3: "Schlüssel nehmen, Tür öffnen, Schlüssel auf den Tisch legen.",
      lifeSms: "Auch per SMS · Ihr Akku ist fast leer", lifePending: "Unser Nachtteam prüft gerade den Ersatzschlüssel-Code und ruft Sie innerhalb von 2 Minuten an.", lifeEyebrow: "Lifeline · wir sind bei Ihnen", back: "Zurück zur Seite",
      stillOutside: "Noch draußen?", stillOutsideText: "Ihr Ersatzschlüssel ist eine Minute entfernt.", openLifeline: "Schritte zum Ersatzschlüssel öffnen", marekCalls: "Marek aus unserem Nachtteam ruft Sie in 2 Minuten an",
      refund: "Erstattung", onItsWay: "Unterwegs", backOnCard: "In 3–5 Tagen auf Ihrer Karte.",
      connecting: "Verbinde …", callEnded: "Anruf beendet", speaker: "Laut", end: "Ende", aiNoteCall: "Sie sprechen mit einer KI · Codes kommen nie am Telefon, nur per SMS",
      arrivalTitle: "Ihr Weg rein, Tür für Tür", planBHint: "Geht eine Tür nicht auf, hilft Ihnen diese Seite direkt dort",
      checkoutQ: "Wann möchten Sie abreisen?", checkoutAt: "{t} · bestätigt", chooseX: "{x} wählen", otherTimes: "Andere Zeiten: im Chat fragen",
      readyFor: "Für Sie vorbereitet:", new: "Neu", refundApproved: "Erstattung genehmigt", refundOnWay: "Unterwegs auf Ihre Karte", refundOnCard: "In 3–5 Tagen auf Ihrer Karte",
      openMaps: "In Google Maps öffnen", terms: "AGB", privacy: "Datenschutz", contact: "Kontakt", linkDemo: "Öffnet sich auf arbio.com",
      defaults: ["WLAN-Daten", "Später auschecken?", "Mit einer Person sprechen"]
    }
  };
  function t(k, vars) {
    var d = I18N[lang] || I18N.en;
    var s = d[k] != null ? d[k] : I18N.en[k] != null ? I18N.en[k] : k;
    if (vars && typeof s === "string") Object.keys(vars).forEach(function (v) { s = s.replace("{" + v + "}", vars[v]); });
    return s;
  }

  /* ---------------------------------------------------------------- helpers */
  function $(s, r) { return (r || document).querySelector(s); }
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function toast(msg) { var el = $("#fd-toast"); el.textContent = msg; el.setAttribute("data-show", "true"); clearTimeout(toast._t); toast._t = setTimeout(function () { el.setAttribute("data-show", "false"); }, 2400); }
  function icon(name) { return '<img class="icon" src="assets/' + name + '.svg" alt="">'; }
  function eur(n) { return DATA.eur(n, lang).replace(/[.,]00(?= ?€|$)/, ""); }

  var PHOTOS = {
    boiler: '<svg viewBox="0 0 240 150" role="img" aria-label="Photo of a gas boiler display showing F.28"><rect width="240" height="150" fill="#d6d1c7"/><rect x="58" y="8" width="124" height="142" rx="8" fill="#f6f6f3"/><rect x="58" y="96" width="124" height="54" fill="#e7e6e1"/><text x="70" y="30" font-family="Arial, sans-serif" font-size="9" font-weight="700" fill="#2a7a4b">vaillant</text><rect x="78" y="44" width="84" height="36" rx="4" fill="#20301f"/><text x="120" y="70" text-anchor="middle" font-family="Courier New, monospace" font-size="22" font-weight="700" fill="#b9f7a6">F.28</text><circle cx="88" cy="116" r="9" fill="#d9d9d4"/><path d="M88 110c3 4 4 6 2 9a3 3 0 0 1-4 0c-1-2 0-4 2-5-1 2 0 3 1 3 1-2 0-4-1-7Z" fill="#e2591b"/><circle cx="120" cy="116" r="7" fill="#d9d9d4"/><circle cx="148" cy="116" r="7" fill="#d9d9d4"/></svg>',
    fritzbox: '<svg viewBox="0 0 240 132" role="img" aria-label="Photo of a router: power light on, internet light off, wifi on"><rect width="240" height="132" fill="#c9c6c0"/><rect y="96" width="240" height="36" fill="#b3afa8"/><rect x="34" y="30" width="172" height="70" rx="10" fill="#f4f4f2"/><rect x="34" y="30" width="172" height="12" rx="6" fill="#e3001b"/><text x="46" y="61" font-family="Arial, sans-serif" font-size="10" font-weight="700" fill="#e3001b">FRITZ!Box</text><circle cx="60" cy="80" r="4" fill="#3bd16f"/><circle cx="100" cy="80" r="4" fill="#9a9a9a"/><circle cx="140" cy="80" r="4" fill="#3bd16f"/><circle cx="180" cy="80" r="4" fill="#9a9a9a"/><g font-family="Arial, sans-serif" font-size="6.5" fill="#555" text-anchor="middle"><text x="60" y="94">Power</text><text x="100" y="94">Internet</text><text x="140" y="94">WLAN</text><text x="180" y="94">Info</text></g></svg>',
    reset: '<svg viewBox="0 0 80 80" role="img" aria-label="Round reset button with a flame symbol"><rect width="80" height="80" fill="#efeee9"/><circle cx="40" cy="40" r="22" fill="#d9d9d4" stroke="#bdbdb6" stroke-width="2"/><path d="M40 27c6 8 9 12 5 18a6 6 0 0 1-9 0c-3-4 0-9 4-11-2 4 0 7 2 7 2-4 0-8-2-14Z" fill="#e2591b"/><path d="M62 18 54 26" stroke="#121212" stroke-width="2.5" stroke-linecap="round"/><path d="M54 21v5h5" stroke="#121212" stroke-width="2.5" fill="none" stroke-linecap="round"/></svg>'
  };
  function photoHtml(p) {
    if (!p) return "";
    if (typeof p === "string") return PHOTOS[p] || "";
    if (p.dataUrl) return '<img src="' + esc(p.dataUrl) + '" alt="Your photo" style="display:block;width:100%;border-radius:0.85rem">';
    return "";
  }

  function buildingCodeNow(st) {
    if (!ctx.buildingCode) return null;
    return st.clock.day >= "2026-12-01" && ctx.property.resourceId === "prp-2907a8a99479" ? "8124#" : ctx.buildingCode;
  }
  function plural(n, one, many) { return n + " " + (n === 1 ? t(one) : t(many)); }
  function composition() {
    var c = ctx.guest.composition, parts = [];
    if (c.adults) parts.push(plural(c.adults, "adult", "adults"));
    if (c.children) parts.push(plural(c.children, "child", "children"));
    if (c.infants) parts.push(plural(c.infants, "infant", "infants"));
    if (c.pets) parts.push(plural(c.pets, "dog", "dogs"));
    return parts.join(", ");
  }
  function quietHours() {
    var k = ctx.knowledge.map(function (x) { return x.latestRevision.bodyMarkdown; }).join("\n");
    var m = k.match(/(?:Quiet hours|Ruhezeiten):\**\s*(\d{1,2}:\d{2})\s*(?:to|bis)\s*(\d{1,2}:\d{2})/i);
    return m ? m[1] + "–" + m[2] : "22:00–06:00";
  }
  function startLabel(win) { return DATA.fmtDate(win.start.slice(0, 10), lang) + " · " + DATA.fmtTime(win.start.slice(11, 16), lang); }

  /* Only replace a section's HTML when it really changed, so focus, open accordions and
     "Copied!" feedback survive unrelated renders. */
  function setHtml(el, h) { if (el && el._last !== h) { el.innerHTML = h; el._last = h; } }
  function body(id) { return sectionEls[id].querySelector("[data-body]"); }
  function setBody(id, h) { setHtml(body(id), h); }

  /* ---------------------------------------------------------------- static build */
  function sectionShell(id, eyebrow, title, sub, open) {
    return '<section class="ark-reservation-section" data-sec="' + id + '" data-accordion data-open="' + (open ? "true" : "false") + '">' +
      '<button type="button" class="section-trigger ark-focusable" aria-expanded="' + (open ? "true" : "false") + '" aria-controls="fd-panel-' + id + '">' +
      '<div class="section-head"><div class="section-head__text"><span class="section-eyebrow ark-t-mono-11uc">' + esc(eyebrow) + '</span>' +
      '<h3 class="section-title ark-t-display-20">' + esc(title) + '</h3><p class="section-subtitle ark-t-display-14">' + esc(sub) + '</p></div>' +
      '<span class="chevron" aria-hidden="true"><img class="ark-reservation-icon" src="assets/chevron.svg" width="20" height="20" alt=""></span></div></button>' +
      '<div class="section-panel" id="fd-panel-' + id + '"' + (open ? "" : " inert") + '><div class="section-panel__inner"><div class="section-panel__pad" data-body></div></div></div></section>';
  }
  /* Collapsed panels are inert, so Tab skips the controls inside them. */
  function setOpen(sec, open) {
    sec.setAttribute("data-open", String(open));
    var b = sec.querySelector(".section-trigger"); if (b) b.setAttribute("aria-expanded", String(open));
    var p = sec.querySelector(".section-panel"); if (p) p.inert = !open;
  }

  function build() {
    $("#fd-sections").innerHTML = "";
    sectionEls = {};
    [
      ["access", t("access"), t("accessTitle"), t("accessSub"), true],
      ["parking", t("parking"), t("parking"), t("parkingSub"), false],
      ["upgrade", t("upgrade"), t("upgradeTitle"), t("upgradeSub"), false],
      ["things", t("essentials"), t("thingsTitle"), t("thingsSub"), false],
      ["promises", t("promises"), t("promisesTitle"), t("promisesSub"), true],
      ["reservation", t("reservation"), t("resTitle"), t("resSub"), false],
      ["payment", t("payment"), t("payTitle"), t("paySub"), false],
      ["help", t("support"), t("helpTitle"), t("helpSub"), true]
    ].forEach(function (d) {
      var wrap = document.createElement("div");
      wrap.innerHTML = sectionShell(d[0], d[1], d[2], d[3], d[4]);
      sectionEls[d[0]] = wrap.firstChild;
    });
    fillStatic();
    $("#fd-visual").innerHTML = mapSvg();
    $("#fd-initials").textContent = (ctx.guest.firstName[0] + ctx.guest.lastName[0]).toUpperCase();
    document.documentElement.lang = lang;
    document.querySelectorAll("[data-lang]").forEach(function (b) { b.setAttribute("aria-pressed", String(b.getAttribute("data-lang") === lang)); });
    $("#fd-input").placeholder = t("inputPh");
    $("#fd-chat-sub").textContent = t("chatSub");
    $("#fd-chat-foot").innerHTML = esc(t("chatFootAi")) + ' · <button type="button" class="fd-foot-human" data-act="talk-human">' + esc(t("talkHuman")) + "</button>";
    $("#fd-footer-links").innerHTML = ["terms", "privacy", "contact"].map(function (k) { return '<li><button type="button" data-act="toast" data-msg="' + esc(t("linkDemo")) + '">' + esc(t(k)) + "</button></li>"; }).join("");
    $("#fd-msgs").innerHTML = '<div class="fd-intro"><span class="fd-mono">' + esc(t("intro")) + "</span>" + esc(t("introText")) + "</div>";
    $("#fd-picker").innerHTML = '<p class="fd-mono subtle">' + esc(t("photos")) + '</p><div class="grid"><button type="button" class="ph" data-photo="boiler" aria-label="' + esc(t("photoBoiler")) + '">' + PHOTOS.boiler + '</button><button type="button" class="ph" data-photo="fritzbox" aria-label="' + esc(t("photoRouter")) + '">' + PHOTOS.fritzbox + '</button></div><label>' + esc(t("upload")) + '<input type="file" accept="image/*" id="fd-file" hidden></label>';
    $("#fd-chips")._last = null;
    renderedMsgs = {}; lastOrder = "";
    built = true;
  }

  function mapSvg() {
    var street = (ctx.address.street || "").toUpperCase();
    return '<div class="ark-card-carousel"><div class="ark-card-carousel__track"><div class="ark-card-carousel__slide">' +
      '<svg class="slide-art" viewBox="0 0 1200 600" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><rect width="1200" height="600" fill="#ecece8"/><g fill="#e2e2dc"><rect x="40" y="30" width="230" height="150" rx="4"/><rect x="300" y="30" width="190" height="150" rx="4"/><rect x="520" y="30" width="250" height="110" rx="4"/><rect x="800" y="30" width="170" height="150" rx="4"/><rect x="1000" y="30" width="170" height="150" rx="4"/><rect x="40" y="215" width="160" height="160" rx="4"/><rect x="230" y="215" width="260" height="160" rx="4"/><rect x="520" y="175" width="250" height="200" rx="4"/><rect x="800" y="215" width="370" height="160" rx="4"/><rect x="40" y="410" width="300" height="160" rx="4"/><rect x="520" y="410" width="250" height="160" rx="4"/><rect x="800" y="410" width="190" height="160" rx="4"/></g><path d="M0 195 H1200 M0 392 H1200 M505 0 V600 M785 0 V600" stroke="#fff" stroke-width="16"/><path d="M-20 120 C 200 140, 380 60, 640 110 S 1000 90, 1220 150" stroke="#cfe0ee" stroke-width="22" fill="none"/><text x="560" y="188" font-family="ui-sans-serif, system-ui" font-size="15" fill="#8f8f88" letter-spacing="1">' + esc(street) + '</text><g transform="translate(645 300)"><circle r="38" fill="#ddf299" opacity="0.45"/><circle r="16" fill="#121212"/><circle r="6" fill="#ddf299"/></g></svg>' +
      '<span class="map-attribution ark-t-mono-11uc">© OpenStreetMap contributors © CARTO</span>' +
      '<div class="map-content"><a class="ark-btn ark-btn-on-image ark-btn-lg ark-btn-pill ark-focusable map-cta" href="https://www.google.com/maps/search/?api=1&query=' + ctx.address.geoLocation.lat + "," + ctx.address.geoLocation.lng + '" target="_blank" rel="noopener">' + esc(t("openMaps")) + "</a></div></div></div></div>";
  }

  function fillStatic() {
    var r = ctx.r;
    var garage = (r.pricing.extras || []).some(function (e) { return /garage/i.test(e.name); });
    sectionEls.parking._skip = !garage;

    var payBadge = r.paymentState === "paid" ? t("paid") : r.paymentState === "partially_paid" ? t("partly") : t("pending");
    var eta = r.guest.trip.estimatedArrivalTime;
    var channel = { airbnbOfficial: "Airbnb", bookingcom: "Booking.com", expedia: "Expedia", homeaway: "Vrbo" }[r.channelName] || r.channelName;
    setBody("reservation",
      '<div class="label-icon mt-4">' + icon("person") + '<span class="lbl">' + esc(ctx.guest.fullName) + "</span></div>" +
      '<div class="label-icon mt-4">' + icon("guests") + '<span class="lbl">' + esc(composition()) + "</span></div>" +
      (eta ? '<div class="label-icon mt-4">' + icon("eta") + '<span class="lbl">ETA: ' + esc(eta) + "</span></div>" : "") +
      '<div class="label-icon mt-4">' + icon("id") + '<span class="lbl ark-t-display-16"><strong>' + esc(t("resId")) + ": </strong>" + esc(r.resourceId) + "</span></div>" +
      '<div class="mt-4" style="display:flex;column-gap:0.5rem;align-items:center"><div class="label-icon">' + icon("payment") + '<span class="lbl ark-t-display-16"><strong>' + esc(t("payment")) + ': </strong></span></div><span class="status-badge">' + esc(payBadge) + "</span></div>" +
      '<div class="label-icon mt-4">' + icon("calendar") + '<span class="lbl">' + esc(r.channelName === "direct" ? t("bookedDirect") : t("bookedVia") + " " + channel) + "</span></div>");

    var open = Math.max(0, r.totalPrice - (r.totalPaid || 0));
    setBody("payment",
      '<div style="display:flex;flex-direction:column"><span class="ark-t-mono-12uc total-label">' + esc(t("total")) + '</span><span class="ark-t-mono-32 total-value">' + esc(DATA.eur(r.totalPrice, lang)) + "</span></div>" +
      '<div class="paid-line"><span class="ark-t-mono-12uc subtle">' + esc(t("paid")) + '</span><span class="amt">' + esc(DATA.eur(r.totalPaid || 0, lang)) + "</span></div>" +
      (open > 0.01 ? '<button type="button" class="ark-btn ark-btn-primary ark-btn-pill ark-btn-full ark-focusable mt-5" data-act="toast" data-msg="' + esc(t("toastPay")) + '">' + esc(t("payRest")) + " · " + esc(DATA.eur(open, lang)) + "</button>" : ""));

    setBody("help", '<div class="help-grid">' + helpBtn("open-chat", t("msgDesk"), t("msgDeskD")) + helpBtn("call", t("callDesk"), t("callDeskD")) + helpBtn("report", t("report"), t("reportD")) + "</div>");
  }
  function helpBtn(act, title, d) {
    return '<button type="button" class="ark-btn ark-btn-outline ark-btn-lg ark-focusable ark-reservation-help-action" data-act="' + act + '"><span style="min-width:0;flex:1"><span class="t">' + esc(title) + '</span><span class="d">' + esc(d) + '</span></span><svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="m8 5 5 5-5 5"/></svg></button>';
  }

  /* ---------------------------------------------------------------- dynamic sections */
  function stepList(rows) {
    return '<ol class="fd-trk mt-5">' + rows.map(function (r, i) {
      return '<li class="is-next"><span class="fd-st"></span><span class="tm">' + (i + 1) + '</span><span class="tx">' + r[0] + (r[1] ? "<small>" + esc(r[1]) + "</small>" : "") + "</span></li>";
    }).join("") + "</ol>";
  }

  function fillAccess(st) {
    var win = DATA.stayWindow(ctx, st), h = "";
    if (win.phase === "cancelled") {
      setBody("access", '<p class="ark-t-display-16">' + esc(t("accessCancelled")) + '.</p><p class="ark-t-display-14 subtle mt-3">' + esc(t("accessCancelledSub")) + "</p>");
      return;
    }
    if (win.phase === "after") {
      setBody("access", '<p class="ark-t-display-16">' + esc(t("accessEnded")) + " <strong>" + esc(DATA.fmtDate(ctx.r.departureDate, lang) + " · " + DATA.fmtTime(win.endTime, lang)) + '</strong>.</p><p class="ark-t-display-14 subtle mt-3">' + esc(t("accessEndedSub")) + "</p>");
      return;
    }
    var during = win.phase === "during";
    var personal = !!(ctx.personalCode && ctx.codes.length);
    if (personal) {
      h += during
        ? '<div class="fd-code"><small class="fd-mono">' + esc(t("yourCode")) + "</small>" + esc(ctx.personalCode) + "</div>"
        : '<p class="ark-t-display-16">' + esc(t("codeFrom")) + " <strong>" + esc(startLabel(win)) + "</strong>.</p>";
      h += stepList(ctx.steps.filter(function (s) { return !s.lock || s.lock.classification !== "backup"; }).map(function (s) {
        return [esc(s.name), (s.accessMethods[0] || {}).instructions || s.description || ""];
      }));
      if (ctx.steps.some(function (s) { return s.lock && s.lock.classification === "backup"; })) h += '<p class="ark-t-display-14 subtle mt-5">' + esc(t("backupHint")) + "</p>";
    } else {
      var rows = [], bc = buildingCodeNow(st);
      var visibleSteps = (ctx.steps || []).filter(function (s) { return !s.lock || s.lock.classification !== "backup"; });
      if (ctx.isKiosk || ctx.pickupCode) {
        if (during && ctx.pickupCode) {
          h += '<div class="fd-code"><small class="fd-mono">' + esc(t("pickupCode")) + "</small>" + esc(ctx.pickupCode) + "</div>";
        } else if (!during) {
          h += '<p class="ark-t-display-16">' + esc(t("codesFrom")) + " <strong>" + esc(startLabel(win)) + "</strong>.</p>";
        }
        visibleSteps.forEach(function (s) {
          var instr = (s.accessMethods && s.accessMethods[0] && s.accessMethods[0].instructions) || s.description || "";
          var title = esc(s.name) + (during && ctx.pickupCode && /key|pickup|kiosk|schlüssel/i.test(s.name) ? " · <strong>" + esc(ctx.pickupCode) + "</strong>" : "");
          rows.push([title, instr]);
        });
        if (!rows.length) {
          rows.push([esc(t("pickupCode")) + (during && ctx.pickupCode ? " · <strong>" + esc(ctx.pickupCode) + "</strong>" : ""), ctx.kioskNote || t("kioskHours")]);
        }
        rows.push([esc(ctx.unit.profile.locationInBuilding), ""]);
        h += stepList(rows);
        h += '<p class="ark-t-display-14 subtle mt-5">' + esc(t("kioskHours")) + "</p>";
      } else {
        if (bc) rows.push([esc(t("buildingDoor")) + (during ? " · <strong>" + esc(bc) + "</strong>" : ""), bc.indexOf("#") >= 0 ? t("keypadBells") : t("keypadBellsHash")]);
        if (ctx.keyBoxNo) rows.push([esc(t("keyBox")) + " " + esc(ctx.keyBoxNo) + (during && ctx.keyBoxCode ? " · <strong>" + esc(ctx.keyBoxCode) + "</strong>" : ""), t("keyBoxWhere")]);
        if (!rows.length && visibleSteps.length) {
          visibleSteps.forEach(function (s) {
            rows.push([esc(s.name), (s.accessMethods && s.accessMethods[0] && s.accessMethods[0].instructions) || s.description || ""]);
          });
        }
        rows.push([esc(ctx.unit.profile.locationInBuilding), ""]);
        if (!during) h += '<p class="ark-t-display-16">' + esc(t("codesFrom")) + " <strong>" + esc(startLabel(win)) + "</strong>.</p>";
        h += stepList(rows);
      }
    }
    h += '<button type="button" class="ark-btn ark-btn-outline ark-btn-pill ark-btn-full ark-focusable mt-5" data-act="toast" data-msg="' + esc(t("toastSms")) + '">' + esc(t("share")) + "</button>";
    setBody("access", h);
  }

  function fillParking(st) {
    if (sectionEls.parking._skip) return;
    var r = ctx.r;
    setBody("parking", '<article><div class="parking-row"><p class="addr">' + esc(st.garageNote || ctx.garage || "Garage space no. 17") + '</p><p class="dates">' + esc(DATA.fmtDate(r.arrivalDate, lang) + " – " + DATA.fmtDate(r.departureDate, lang)) + "</p></div></article>");
  }

  function fillThings(st) {
    var f = ctx.facts, win = DATA.stayWindow(ctx, st), h = '<div class="divided">';
    h += '<div><p class="ark-t-mono-11uc subtle">' + esc(t("wifi")) + "</p>";
    if (win.phase === "during") {
      h += '<div class="stack-25"><div class="label-icon">' + icon("wifi") + '<span class="lbl">' + esc(t("wifiName")) + ": " + esc(f.wifi.ssid) + "</span></div>" +
        '<div class="label-icon" style="column-gap:0.5rem"><div class="label-icon">' + icon("lock") + '<span class="lbl">' + esc(t("wifiPw")) + ": " + esc(f.wifi.password) + '</span></div><button type="button" class="copy-btn ark-focusable" data-copy="' + esc(f.wifi.password) + '" aria-label="Copy WiFi password"><img src="assets/copy.svg" alt=""></button></div>' +
        '<p class="ark-t-display-14 subtle">' + esc(t("router")) + ": " + esc(f.wifi.router) + "</p></div>";
    } else {
      var wifiBlockedMsg = win.phase === "cancelled" ? t("wifiCancelled") : win.phase === "before" ? t("wifiBefore") + " (" + startLabel(win) + ")." : t("wifiAfter");
      h += '<p class="ark-t-display-14 subtle mt-3">' + esc(wifiBlockedMsg) + "</p>";
    }
    h += "</div>";
    var eq = f.equipment.filter(function (e) { return !/smoke/i.test(e.name) || e.status !== "operational"; });
    if (eq.length) {
      h += '<div><p class="ark-t-mono-11uc subtle">' + esc(t("inFlat")) + '</p><div class="stack-25">' + eq.map(function (e) {
        var bad = e.status !== "operational";
        return '<div class="fd-eq' + (bad ? " is-bad" : "") + '"><span>' + esc(e.name) + '</span><span class="lbl ark-t-display-14">' + esc(bad ? t("outOfOrder") + (e.note ? " · " + e.note.split(".")[0] : "") : e.onDemand ? t("onRequest") : t("works")) + "</span></div>";
      }).join("") + "</div></div>";
    }
    h += '<div><p class="ark-t-mono-11uc subtle">' + esc(t("arrDep")) + '</p><div class="stack-25">' +
      '<div class="label-icon">' + icon("arrival") + '<span class="lbl">' + esc(t("arrivalAt")) + " " + esc(DATA.fmtTime(ctx.r.checkInTime, lang)) + "</span></div>" +
      '<div class="label-icon">' + icon("departure") + '<span class="lbl">' + esc(t("departureAt")) + " " + esc(DATA.fmtTime(win.endTime, lang)) + "</span></div></div></div>";
    h += '<div><p class="ark-t-mono-11uc subtle">' + esc(t("during")) + '</p><div class="stack-25">' +
      '<div class="label-icon">' + icon("pets") + '<span class="lbl">' + esc(ctx.unit.maxPetsAllowed > 0 ? t("petsYes") : t("petsNo")) + "</span></div>" +
      '<div class="label-icon">' + icon("smoking") + '<span class="lbl">' + esc(t("smoking")) + "</span></div>" +
      '<div class="label-icon">' + icon("party") + '<span class="lbl">' + esc(t("parties")) + " · " + esc(t("quiet")) + " " + esc(quietHours()) + "</span></div></div></div>";
    h += "</div>";
    setBody("things", h);
  }

  function fillUpgrade(st) {
    var r = ctx.r;
    var sameDayNext = ctx.next && ctx.next.arrivalDate === r.departureDate;
    var sameDayPrev = ctx.prev && ctx.prev.departureDate === r.arrivalDate;
    var late = st.checkoutTime ? { price: t("lateBooked", { t: st.checkoutTime }), tag: t("booked").toUpperCase() }
      : { price: sameDayNext ? t("lateLimited") : t("lateFree", { p: eur(30) }), tag: null };
    var early = sameDayPrev ? t("earlyLimited") : t("earlyFree", { p: eur(30) });
    function svc(ic, name, price, right) {
      return '<div class="service"><div><div class="service__title">' + icon(ic) + '<span class="service__name">' + esc(name) + '</span></div><p class="service__price">' + esc(price) + "</p></div>" + right + "</div>";
    }
    function askBtn(q) { return '<button type="button" class="fd-btn fd-btn--outline" data-ask="' + esc(q) + '">' + esc(t("ask")) + "</button>"; }
    setBody("upgrade", '<div class="services">' +
      svc("clock-late", t("late"), late.price, late.tag ? '<div class="booked-tag">' + esc(late.tag) + "</div>" : askBtn(lang === "de" ? "Können wir später auschecken?" : "Can I check out later?")) +
      svc("arrival", t("early"), early, askBtn(lang === "de" ? "Können wir früher einchecken?" : "Can we check in earlier?")) +
      svc("towel", t("towels"), eur(15) + " " + t("perSet"), '<div class="qty"><button type="button" data-act="towel-minus" aria-label="−1"' + (ui.towels ? "" : " disabled") + '>−</button><output aria-live="polite">' + ui.towels + '</output><button type="button" data-act="towel-plus" aria-label="+1"' + (ui.towels >= 5 ? " disabled" : "") + ">+</button></div>") +
      svc("cleaning", t("express"), eur(45), '<button type="button" class="checkbox ark-focusable" role="checkbox" aria-checked="' + ui.express + '" aria-label="' + esc(t("express")) + '" data-act="express"></button>') +
      "</div>");
  }

  function fillPromises(st) {
    var p = st.promises || [];
    sectionEls.promises._skip = !p.length;
    setBody("promises", p.length ? '<ul class="fd-promises">' + p.map(promiseRow).join("") + "</ul>" : "");
  }
  function promiseRow(p) {
    var badge = p.state === "kept" ? '<span class="fd-badge fd-badge--ok">' + esc(t("kept")) + "</span>" : p.state === "late" ? '<span class="fd-badge fd-badge--urgent">' + esc(t("late2")) + "</span>" : '<span class="fd-badge fd-badge--high">' + esc(p.due) + "</span>";
    return "<li><span>" + esc(p.text) + "<small>" + esc(p.owner) + (p.state !== "open" ? " · " + esc(p.due) : "") + "</small></span>" + badge + "</li>";
  }

  /* ---------------------------------------------------------------- now region
   * Design rule: everything at the top of the page uses ONE card layout, always in this order:
   *   topic + status · title · (one big value) · steps with times · note · next step + time · at most one button.
   * Between problems only the words change, never the layout. Lifeline and the phone call are the
   * only screens that look different, because a lockout at night and a call really need the whole screen. */
  function badge(text, tone) { return { text: text, tone: tone }; }
  function sevBadge(c) {
    if (c.status === "confirmed") return badge(t("resolvedOk"), "ok");
    if (c.status === "resolved") return badge(t("fixedConfirm"), "lime");
    return badge(t(c.severity === "urgent" ? "urgent" : c.severity === "high" ? "high" : "medium"), c.severity === "urgent" ? "urgent" : "high");
  }
  function trk(rows) {
    return '<ol class="fd-trk">' + rows.map(function (r) {
      return '<li class="is-' + r.state + '"><span class="fd-st fd-st--' + r.state + '"></span><span class="tm">' + esc(r.at || "") + '</span><span class="tx">' + esc(r.label) + (r.sub ? "<small>" + esc(r.sub) + "</small>" : "") + "</span></li>";
    }).join("") + "</ol>";
  }
  /* Escape all HTML in dynamic notes/holds, permitting only a fixed allowlist of leading bold labels. */
  function safeHoldHtml(raw) {
    var s = String(raw == null ? "" : raw);
    var m = s.match(/^<b>(Plan B on hold:|Plan B active:|For today:|Ready for you:|Before you leave:|Für Sie vorbereitet:|Vor dem Gehen:|Plan B:)<\s*\/b>\s*/);
    if (m) return "<b>" + esc(m[1]) + "</b> " + esc(s.slice(m[0].length));
    return esc(s);
  }
  /* The one card. Dynamic fields are always escaped to prevent HTML injection. */
  function card(c, compact) {
    var h = '<article class="fd-card' + (c.alert ? " fd-card--alert" : "") + (compact ? " fd-card--inline" : "") + '"' + (c.id ? ' data-card="' + esc(c.id) + '"' : "") + ">";
    h += '<div class="fd-card__head"><span class="fd-eyebrow fd-mono"><span class="fd-dot"></span>' + esc(c.topic) + "</span>" + (c.badge ? '<span class="fd-badge fd-badge--' + c.badge.tone + '">' + esc(c.badge.text) + "</span>" : "") + "</div>";
    h += '<h3 class="fd-card__title">' + esc(c.title) + "</h3>";
    if (c.value) h += '<div class="fd-code">' + (c.valueLabel ? '<small class="fd-mono">' + esc(c.valueLabel) + "</small>" : "") + esc(c.value) + "</div>";
    if (c.steps && c.steps.length) h += trk(c.steps);
    if (c.note) h += '<div class="fd-hold">' + safeHoldHtml(c.note) + "</div>";
    if (c.next || c.action) h += '<div class="fd-next">' + (c.next ? '<span class="fd-mono">' + esc(c.next) + "</span>" : "") + (c.action ? '<button type="button" class="fd-btn' + (c.action.lime ? " fd-btn--lime" : "") + '" ' + c.action.attrs + ">" + esc(c.action.label) + "</button>" : "") + "</div>";
    return h + "</article>";
  }
  function msgAction() { return { label: t("messageUs"), attrs: 'data-act="open-chat"' }; }
  function firstSentence(s) { var m = String(s).match(/^.*?[.!?](\s|$)/); return m ? m[0].trim() : s; }

  function caseCard(c, compact) {
    var done = c.status === "confirmed";
    var action = null;
    if (!compact && !done) {
      var confirmAct = Array.isArray(c.guestActions) && c.guestActions.find(function (a) { return a && a.id === "confirm_fix"; });
      if (confirmAct) {
        action = {
          label: confirmAct.label || t("confirmFixed"),
          attrs: 'data-act="confirm-fix" data-inc="' + esc(c.incidentId || c.id) + '"',
          lime: true
        };
      } else {
        action = msgAction();
      }
    }
    return card({ id: "case-" + c.id, topic: c.area, badge: sevBadge(c), title: c.title, steps: c.steps, note: c.hold,
      next: compact ? t("livePage") : done ? t("closedNote") : c.nextUpdate ? t("nextUpdate") + " " + c.nextUpdate : "",
      action: action }, compact);
  }
  function arrivalCard(a) {
    return card({ id: "arrival", topic: t("checkin"), badge: badge(t("offline"), "high"), title: a.welcome ? t("welcome") : t("arrivalTitle"),
      value: a.kind === "keybox" ? null : a.code, valueLabel: t("yourCode"), steps: a.doors,
      next: a.welcome ? "" : t("planBHint"), action: a.welcome ? null : msgAction() });
  }
  function readinessCard(r, st) {
    if (r.kind === "late") {
      return card({ id: "ready", topic: t("checkin"), badge: badge(t("ready"), "lime"), title: r.title,
        steps: ctx.steps.filter(function (s) { return !s.lock || s.lock.classification !== "backup"; }).map(function (s) { return { state: "next", at: "", label: s.name, sub: firstSentence((s.accessMethods[0] || {}).instructions || s.description || "") }; }),
        note: esc(r.text), next: t("codeFrom") + " " + startLabel(DATA.stayWindow(ctx, st)), action: msgAction() });
    }
    return card({ id: "ready", topic: t("checkin"), badge: badge(t("live"), "high"), title: r.title,
      steps: r.stages.map(function (s, i) { return { state: i < r.idx ? "done" : i === r.idx ? "now" : "next", at: "", label: s }; }),
      note: r.items ? "<b>" + esc(t("readyFor")) + "</b> " + r.items.map(esc).join(" · ") : null, next: r.text, action: msgAction() });
  }
  function checkoutCard(co, st) {
    var pending = st.pendingChoice && st.pendingChoice.id === co.choiceId;
    var chosen = co.options.find(function (o) { return o.state === "chosen"; });
    var pick = co.options.find(function (o) { return o.state === "pick"; });
    return card({ id: "checkout", topic: t("checkoutCard"), badge: badge(t("livePlan"), "high"),
      title: chosen ? t("checkoutAt", { t: chosen.label }) : t("checkoutQ"),
      steps: co.options.map(function (o) { return { state: o.state === "chosen" ? "done" : o.state === "no" ? "bad" : (o === pick && !chosen) ? "now" : "next", at: "", label: o.label, sub: o.sub }; }),
      note: "<b>" + esc(t("beforeLeave")) + ":</b> " + co.checklist.map(esc).join(" · "),
      next: pending ? t("otherTimes") : "",
      action: pending && pick ? { label: t("chooseX", { x: pick.label }), attrs: 'data-choose="' + esc(pick.id) + '"', lime: true } : msgAction() });
  }
  function bannerCard(b) { return card({ topic: t("headsUp"), badge: badge(t("new"), "lime"), title: b.title, note: esc(b.text) }); }
  function offerCard(o) {
    return card({ id: "offer", topic: t("refund"), badge: badge(t("onItsWay"), "ok"), title: o.amount,
      steps: [{ state: "done", at: o.at || "", label: t("refundApproved") }, { state: "now", at: "", label: t("refundOnWay") }, { state: "next", at: "", label: t("refundOnCard") }],
      action: msgAction() });
  }
  function lifelineCard() {
    return card({ id: "lifeline", alert: true, topic: "Lifeline", badge: badge(t("stillOutside"), "urgent"), title: t("stillOutsideText"),
      action: { label: t("openLifeline"), attrs: 'data-act="open-lifeline"', lime: true } });
  }

  function renderNow(st) {
    var h = "";
    // Order: what the guest is doing right now, then what they should know, then what's finished.
    if (st.lifeline && st.lifeline.hidden) h += lifelineCard();
    if (st.arrival) h += arrivalCard(st.arrival);
    if (st.readiness) h += readinessCard(st.readiness, st);
    st.cases.filter(function (c) { return c.status !== "confirmed"; }).forEach(function (c) { h += caseCard(c); });
    if (st.checkout) h += checkoutCard(st.checkout, st);
    if (st.offer) h += offerCard(st.offer);
    (st.banners || []).forEach(function (b) { h += bannerCard(b); });
    st.cases.filter(function (c) { return c.status === "confirmed"; }).forEach(function (c) { h += caseCard(c); });
    setHtml($("#fd-now"), h);
  }

  /* ---------------------------------------------------------------- header + sections
   * One header for every guest and every moment, and Arbio's own section order, always.
   * Only the cards above change; nothing below moves. */
  function renderHero(st) {
    var addr = ctx.address.fullAddress;
    setHtml($("#fd-hero"), '<header class="fd-hero-compact"><span class="ark-eyebrow ark-t-mono-12uc" style="align-self:flex-start">' + esc(st.eyebrow || t("yourStay")) + '</span><h1 class="balance">' + esc(ctx.name) + '</h1>' +
      '<div class="address-row"><p class="addr">' + esc(addr) + " · " + esc(ctx.unit.profile.locationInBuilding) + '</p><button type="button" class="copy-btn ark-focusable" data-copy="' + esc(addr) + '" aria-label="Copy address"><img src="assets/copy.svg" alt=""></button></div></header>');
    var win = DATA.stayWindow(ctx, st);
    setHtml($("#fd-dates"), '<div class="ark-reservation-date"><dt class="ark-t-mono-12uc muted">' + esc(t("checkin")) + '</dt><dd class="ark-t-display-24 date-value balance">' + esc(DATA.fmtDate(ctx.r.arrivalDate, lang)) + '</dd><dd class="ark-t-mono-12uc date-time">' + esc(DATA.fmtTime(ctx.r.checkInTime, lang)) + "</dd></div>" +
      '<div class="ark-reservation-date"><dt class="ark-t-mono-12uc muted">' + esc(t("checkout")) + '</dt><dd class="ark-t-display-24 date-value balance">' + esc(DATA.fmtDate(ctx.r.departureDate, lang)) + '</dd><dd class="ark-t-mono-12uc date-time">' + esc(DATA.fmtTime(win.endTime, lang)) + "</dd></div>");
  }

  var ORDER = ["access", "promises", "parking", "upgrade", "things", "reservation", "payment", "help"];
  function renderSections() {
    var order = ORDER.filter(function (id) { return !sectionEls[id]._skip; });
    var key = order.join(",");
    if (key === lastOrder) return;
    var wrap = $("#fd-sections");
    order.forEach(function (id) { wrap.appendChild(sectionEls[id]); });
    Object.keys(sectionEls).forEach(function (id) { if (order.indexOf(id) < 0 && sectionEls[id].parentNode) sectionEls[id].parentNode.removeChild(sectionEls[id]); });
    lastOrder = key;
  }

  /* ---------------------------------------------------------------- chat */
  function msgSig(m, st) { return m.id + ":" + (m.card && m.card.chosen ? m.card.chosen : "") + ":" + (st.pendingChoice ? st.pendingChoice.id : "") + ":" + (m.card && m.card.type === "tracker" ? JSON.stringify(st.cases) : ""); }
  function msgHtml(m, st, prev) {
    var h = "";
    if (!prev || prev.day !== m.day) h += '<div class="fd-day">' + esc(DATA.fmtDate(m.day, lang)) + "</div>";
    if (m.sys) h += '<div class="fd-sys">' + esc(m.sys) + "</div>";
    if (m.from === "system") return h + '<div class="fd-sys">' + esc(m.text) + "</div>";
    if (m.photo) h += '<div class="fd-msg fd-msg--g fd-msg--photo">' + photoHtml(m.photo) + "</div>";
    if (m.text) {
      var cls = m.from === "guest" ? "fd-msg--g" : m.from === "human" ? "fd-msg--h" : "fd-msg--a";
      var who = m.from === "human" ? '<span class="who">' + esc(m.who) + "</span>" : (m.from === "agent" && (!prev || prev.from !== "agent")) ? '<span class="who">' + esc(t("frontDeskAi")) + "</span>" : "";
      var nx = typeof m.nx === "string" && m.nx ? '<span class="nx">' + esc(m.nx) + "</span>" : "";
      h += '<div class="fd-msg ' + cls + '">' + who + esc(m.text) + nx + '<span class="ts">' + esc(m.at) + "</span></div>";
    }
    if (m.card) h += cardHtml(m.card, st);
    return h;
  }
  function cardHtml(c, st) {
    if (c.type === "choice") {
      var live = st.pendingChoice && st.pendingChoice.id === c.id && !c.chosen;
      return '<div class="fd-inline">' + c.options.map(function (o) {
        return '<button type="button" class="fd-opt" ' + (live ? 'data-choose="' + esc(o.id) + '"' : "disabled") + ' aria-pressed="' + (c.chosen === o.id) + '"><b>' + esc(o.label) + "</b>" + (o.sub ? "<small>" + esc(o.sub) + "</small>" : "") + "</button>";
      }).join("") + (c.heldUntil ? '<div class="fd-next fd-mono"><span>' + (c.chosen ? "✓" : esc(t("heldUntil")) + " " + esc(c.heldUntil)) + "</span></div>" : "") + "</div>";
    }
    if (c.type === "tracker") {
      var k = st.cases.find(function (x) { return x.id === c.caseId; });
      return k ? caseCard(k, true) : "";
    }
    if (c.type === "howto") return '<div class="fd-inline"><div class="fd-howto">' + PHOTOS[c.photo] + "<span>" + esc(t("howto")) + "</span></div></div>";
    return "";
  }

  function renderChat(st) {
    var box = $("#fd-msgs");
    var atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 80;
    var changed = false;
    st.chat.forEach(function (m, i) {
      var sig = msgSig(m, st);
      if (renderedMsgs[m.id] && renderedMsgs[m.id].sig === sig) return;
      var node = document.createElement("div");
      node.style.display = "contents";
      node.innerHTML = msgHtml(m, st, st.chat[i - 1]);
      if (renderedMsgs[m.id]) box.replaceChild(node, renderedMsgs[m.id].node); else box.insertBefore(node, $("#fd-typing-row", box));
      renderedMsgs[m.id] = { sig: sig, node: node };
      changed = true;
    });
    var typing = $("#fd-typing-row", box);
    if (st.typing || st.typingAdhoc > 0) {
      if (!typing) { typing = document.createElement("div"); typing.id = "fd-typing-row"; typing.className = "fd-typing"; typing.setAttribute("aria-label", t("typing")); typing.innerHTML = "<i></i><i></i><i></i>"; box.appendChild(typing); changed = true; }
    } else if (typing) { typing.remove(); }
    if (changed && (atBottom || chatOpen)) requestAnimationFrame(function () { box.scrollTop = box.scrollHeight; });

    var ch = "";
    if (st.waiting === "guest" && st.chips.length) {
      ch = st.chips.map(function (c, i) {
        var ic = c.photo ? '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M3 6.5h3l1.3-2h5.4l1.3 2h3v9H3z"/><circle cx="10" cy="11" r="2.8"/></svg>' : c.call ? '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M4.5 3.5h3l1.5 4-2 1.2a9 9 0 0 0 4.3 4.3l1.2-2 4 1.5v3a1.5 1.5 0 0 1-1.6 1.5A14 14 0 0 1 3 5.1 1.5 1.5 0 0 1 4.5 3.5Z"/></svg>' : "";
        return '<button type="button" class="fd-chip" data-chip="' + i + '">' + ic + esc(c.label) + "</button>";
      }).join("");
    } else if (!st.waiting || st.waiting === "world" || st.done) {
      ch = t("defaults").map(function (d) { return '<button type="button" class="fd-chip fd-chip--ghost" data-ask="' + esc(d) + '">' + esc(d) + "</button>"; }).join("");
    }
    setHtml($("#fd-chips"), ch);
  }

  function lifelineOpen(st) { return !!(st.lifeline && !st.lifeline.hidden); }

  function renderFab(st) {
    var unread = st.notif && !chatOpen;
    var waitingOnGuest = st.waiting === "guest" && !chatOpen && st.chat.length > 0 && !(st.chips[0] && st.chips[0].call);
    $("#fd-unread").hidden = !(unread || waitingOnGuest);
    $("#fd-fab-t").textContent = waitingOnGuest ? t("fabReply") : t("fab");
    $("#fd-fab-s").textContent = t("fabSub");
    $("#fd-fab").hidden = chatOpen || !!st.call || lifelineOpen(st);
  }

  function renderNotif(st) {
    var el = $("#fd-notif");
    if (st.notif && !chatOpen && st.notif.id !== lastNotifId) {
      lastNotifId = st.notif.id;
      el.innerHTML = '<span class="av">A</span><div><b>' + esc(st.notif.who) + "<span>" + esc(t("now")) + "</span></b><p>" + esc(st.notif.text) + "</p></div>";
      el.setAttribute("data-show", "true");
      clearTimeout(notifTimer);
      notifTimer = setTimeout(function () { el.setAttribute("data-show", "false"); }, 5200);
    }
    if (chatOpen || lifelineOpen(st)) el.setAttribute("data-show", "false");
  }

  function renderLifeline(st) {
    var el = $("#fd-lifeline");
    if (!lifelineOpen(st)) { el.hidden = true; el._last = null; return; }
    var L = st.lifeline;
    var hasVerifiedCode = !!(L.code && L.backupCodeVerified !== false);
    var bodySteps = hasVerifiedCode
      ? '<ol class="fd-steps"><li><span>' + esc(t("life1")) + "</span></li><li><span>" + esc(t("life2")) + '<span class="fd-keycode"><span>' + (L.shown ? esc(L.code) : "●●●●") + "</span>" + (L.shown ? "" : '<button type="button" class="fd-btn fd-btn--lime" data-act="show-code">' + esc(t("showCode")) + "</button>") + "</span></span></li><li><span>" + esc(t("life3")) + "</span></li></ol>"
      : '<p class="ark-t-display-16" style="margin:1rem 0">' + esc(L.instructions || t("lifePending")) + "</p>";
    setHtml(el, '<div class="top"><span class="ark-eyebrow ark-t-mono-12uc">' + esc(t("lifeEyebrow")) + '</span><button type="button" class="fd-icon-btn" style="color:inherit" data-act="hide-lifeline" aria-label="' + esc(t("back")) + '"><svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6"><path d="m5 5 10 10M15 5 5 15"/></svg></button></div>' +
      "<h2>" + esc(t("lifeTitle")) + "</h2>" + (st.arrival ? trk(st.arrival.doors) : "") +
      bodySteps +
      '<p class="fd-mono note">' + esc(t("lifeSms")) + "</p>" +
      '<div class="btns">' +
        (hasVerifiedCode ? '<button type="button" class="fd-btn fd-btn--lime fd-btn--full" data-act="im-in">' + esc(t("imIn")) + '</button>' : "") +
        '<button type="button" class="fd-btn ' + (hasVerifiedCode ? "fd-btn--outline" : "fd-btn--lime") + ' fd-btn--full" data-act="call-me">' + esc(t("callMe")) + "</button></div>");
    el.hidden = false;
  }

  function callStatus(st) {
    if (!st.call) return "";
    var secs = Math.max(0, Math.round((Date.now() - st.call.started) / 1000));
    return st.call.status === "ringing" ? t("connecting") : st.call.status === "ended" ? t("callEnded") : "AI · " + Math.floor(secs / 60) + ":" + String(secs % 60).padStart(2, "0");
  }
  function renderCall(st) {
    var el = $("#fd-call");
    if (!st.call) { el.hidden = true; el._last = null; clearInterval(callTick); callTick = null; return; }
    var lines = st.call.lines.slice(-6).map(function (l) { return '<p class="' + (l.who === "guest" ? "g" : "a") + '"><span>' + esc(l.who === "guest" ? ctx.guest.firstName : "Front Desk") + "</span>" + esc(l.text) + "</p>"; }).join("");
    var bars = [8, 16, 24, 12, 20, 9, 22, 14, 7, 18, 11].map(function (h, i) { return '<i style="height:' + h + "px;animation-delay:-" + (i * 0.1) + 's"></i>'; }).join("");
    el.setAttribute("data-status", st.call.status);
    setHtml(el, '<div class="who"><span class="av">A</span><b>Arbio Front Desk</b><span class="fd-mono" id="fd-call-status">' + esc(callStatus(st)) + '</span></div><div class="fd-wave" aria-hidden="true">' + bars + '</div><div class="fd-transcript">' + lines + '</div><p class="fd-mono ai-note">' + esc(t("aiNoteCall")) + '</p><div class="btns"><button type="button" class="cbtn" data-act="speaker" aria-pressed="' + !!st.call.speaker + '">' + esc(t("speaker")) + '</button><button type="button" class="cbtn cbtn--end" data-act="end-call"' + (st.call.status === "ended" ? " disabled" : "") + ">" + esc(t("end")) + "</button></div>");
    var s = $("#fd-call-status"); if (s) s.textContent = callStatus(st);
    el.hidden = false;
    if (!callTick) callTick = setInterval(function () { var cs = E.state(); var n = $("#fd-call-status"); if (n && cs && cs.call) n.textContent = callStatus(cs); }, 1000);
  }

  /* ---------------------------------------------------------------- main render */
  function render(st) {
    if (!built || !st) return;
    renderNow(st);
    renderHero(st);
    fillAccess(st); fillParking(st); fillThings(st); fillUpgrade(st); fillPromises(st);
    renderSections();
    renderChat(st);
    if (st.wantPage) { st.wantPage = false; if (chatOpen) closeChat(); window.scrollTo(0, 0); }
    if (st.wantChat) {
      st.wantChat = false;
      if (!chatOpen && !st.call && !lifelineOpen(st)) openChat();
    }
    renderFab(st);
    renderNotif(st);
    renderLifeline(st);
    renderCall(st);
    if (devNext) devNext.textContent = st.done ? "Restart ↺" : "Next ▸";
  }

  function openChat() {
    chatOpen = true;
    var s = $("#fd-sheet"); s.setAttribute("data-open", "true"); s.setAttribute("aria-hidden", "false");
    E.setChatOpen(true);
    setTimeout(function () { var b = $("#fd-msgs"); b.scrollTop = b.scrollHeight; }, 60);
  }
  function closeChat() {
    chatOpen = false;
    var s = $("#fd-sheet"); s.setAttribute("data-open", "false"); s.setAttribute("aria-hidden", "true");
    $("#fd-picker").hidden = true;
    if (E.state()) E.setChatOpen(false);
  }

  /* ---------------------------------------------------------------- events */
  document.addEventListener("click", function (e) {
    var el = e.target.closest("[data-act],[data-chip],[data-choose],[data-ask],[data-photo],[data-copy],[data-lang],[data-theme-option],.section-trigger");
    if (!el) return;
    var st = E.state();
    if (el.classList.contains("section-trigger")) { var sec = el.parentNode; setOpen(sec, sec.getAttribute("data-open") !== "true"); return; }
    if (el.hasAttribute("data-lang")) { setLang(el.getAttribute("data-lang")); return; }
    if (el.hasAttribute("data-theme-option")) { setTheme(el.getAttribute("data-theme-option"), true); return; }
    if (el.hasAttribute("data-copy")) { var v = el.getAttribute("data-copy"); try { navigator.clipboard.writeText(v).catch(function () {}); } catch (x) {} el.setAttribute("data-copied", "true"); setTimeout(function () { el.removeAttribute("data-copied"); }, 1400); return; }
    if (el.hasAttribute("data-chip")) { if (st.chips[Number(el.getAttribute("data-chip"))]) E.guestSend(); return; }
    if (el.hasAttribute("data-choose")) { E.choose(el.getAttribute("data-choose")); return; }
    if (el.hasAttribute("data-ask")) { if (!chatOpen) openChat(); E.freeText(el.getAttribute("data-ask")); return; }
    if (el.hasAttribute("data-photo")) { $("#fd-picker").hidden = true; E.guestPhoto(el.getAttribute("data-photo")); return; }
    var act = el.getAttribute("data-act");
    if (act === "open-chat") openChat();
    else if (act === "close-chat") closeChat();
    else if (act === "attach") { var p = $("#fd-picker"); p.hidden = !p.hidden; }
    else if (act === "report") { openChat(); E.freeText(t("reportMsg")); }
    else if (act === "talk-human") { if (!chatOpen) openChat(); E.freeText(t("talkHuman")); }
    else if (act === "confirm-fix") {
      var incId = el.getAttribute("data-inc");
      var rsvId = ctx && ctx.r ? ctx.r.resourceId : null;
      if (window.FDL3 && window.FDL3.isOnline() && incId) {
        el.disabled = true;
        window.FDL3.sendAction({
          kind: "confirm_fix",
          incidentId: incId,
          reservationResourceId: rsvId || undefined,
          actor: ctx && ctx.guest ? ctx.guest.fullName : "Guest"
        }).then(function (r) {
          el.disabled = false;
          if (r && (r.ok || r.closed || r.syncedToLayer3)) {
            toast(lang === "de" ? "Danke für Ihre Bestätigung! Fall geschlossen." : "Thanks for confirming! Case closed.");
            if (rsvId) {
              window.FDL3.fetchGuestView(rsvId).then(function (gv) {
                if (gv && scenario && scenario.rsv === rsvId) E.applyLayer3GuestView(gv, true);
              });
            }
          } else {
            toast((r && (r.error || r.note)) || (lang === "de" ? "Bestätigung noch nicht möglich." : "Could not close yet — our team is checking."));
          }
        });
      } else {
        toast(lang === "de" ? "Danke für Ihre Bestätigung!" : "Thanks for confirming!");
      }
    }
    else if (act === "call") {
      if (st.waiting === "guest" && st.chips[0] && st.chips[0].call) { closeChat(); E.guestSend(); }
      else toast(t("callDemo"));
    }
    else if (act === "end-call") E.endCall();
    else if (act === "speaker") E.toggleSpeaker();
    else if (act === "show-code") { E.setLifeline({ shown: true }); E.log("guest_action", "Guest revealed the backup key box code on the page"); }
    else if (act === "open-lifeline") { if (chatOpen) closeChat(); E.setLifeline({ hidden: false }); }
    else if (act === "hide-lifeline") E.setLifeline({ hidden: true });
    else if (act === "im-in") {
      if (st.waiting === "guest" && st.chips[0] && !st.chips[0].call && !st.chips[0].photo) E.guestSend();
      else E.setLifeline({ hidden: true });
    }
    else if (act === "call-me") { E.log("page_on_call", "Guest asked for a call · Marek (night phone) calls within 2 min"); toast(t("marekCalls")); }
    else if (act === "towel-plus" || act === "towel-minus") {
      ui.towels = Math.max(0, Math.min(5, ui.towels + (act === "towel-plus" ? 1 : -1)));
      E.log("add_extra", "Towel change · " + ui.towels + " set(s) · " + eur(15 * ui.towels));
      toast(t(act === "towel-plus" ? "towelsAdded" : "towelsRemoved", { n: ui.towels }));
    }
    else if (act === "express") {
      ui.express = !ui.express;
      E.log("add_extra", "Express cleaning · " + (ui.express ? "added" : "removed"));
      toast(t(ui.express ? "expressOn" : "expressOff"));
    }
    else if (act === "toast") toast(el.getAttribute("data-msg") || "Done");
  });

  $("#fd-composer").addEventListener("submit", function (e) {
    e.preventDefault();
    var input = $("#fd-input"), v = input.value.trim();
    if (!v) return;
    input.value = "";
    E.freeText(v);
  });
  $("#fd-input").addEventListener("keydown", function (e) { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); $("#fd-composer").requestSubmit(); } });
  document.addEventListener("change", function (e) {
    if (e.target.id !== "fd-file" || !e.target.files[0]) return;
    var fr = new FileReader();
    fr.onload = function () { $("#fd-picker").hidden = true; E.guestPhoto({ dataUrl: fr.result }); };
    fr.readAsDataURL(e.target.files[0]);
  });

  /* Keys: Escape closes the chat; inside the demo phone, the stage's shortcuts still work. */
  var STAGE_KEYS = [" ", "ArrowRight", "a", "A", "r", "R", "1", "2", "3", "4", "5", "6"];
  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape" && chatOpen) { closeChat(); return; }
    if (!inFrame || STAGE_KEYS.indexOf(e.key) < 0) return;
    if (e.target.closest && e.target.closest("input, textarea, select, button, a, [contenteditable]")) return;
    try { if (window.parent.FDStage) { e.preventDefault(); window.parent.FDStage.key(e.key); } } catch (x) {}
  });

  function setLang(l) { lang = l; build(); render(E.state()); }
  function setTheme(mode, fromUser) {
    var dark = mode === "dark" || (mode === "system" && window.matchMedia("(prefers-color-scheme: dark)").matches);
    document.documentElement.setAttribute("data-theme", dark ? "dark" : "light");
    try { localStorage.setItem("fd-theme", mode); } catch (e) {}
    document.querySelectorAll("[data-theme-option]").forEach(function (b) { b.setAttribute("aria-pressed", String(b.getAttribute("data-theme-option") === (dark ? "dark" : "light"))); });
    if (fromUser) themeListeners.forEach(function (f) { try { f(dark ? "dark" : "light"); } catch (x) {} });
  }

  /* ---------------------------------------------------------------- boot + public API */
  E.on(render);
  function loadScenario(id) {
    scenario = window.FDScenarios.byId(id) || window.FDScenarios.list[0];
    ctx = DATA.stay(scenario.rsv);
    lang = scenario.lang || (ctx.lang === "de" ? "de" : "en");
    ui = { towels: 0, express: false };
    if (chatOpen) closeChat();
    chatOpen = false;
    lastNotifId = 0;
    clearTimeout(notifTimer);
    $("#fd-notif").setAttribute("data-show", "false");
    // Clear everything the last scenario rendered, so nothing carries over.
    ["#fd-now", "#fd-hero", "#fd-dates", "#fd-lifeline", "#fd-call"].forEach(function (s) { var n = $(s); n.innerHTML = ""; n._last = null; });
    build();
    window.scrollTo(0, 0);
    E.load(scenario, ctx);
    document.title = ctx.name + " · Arbio";
    if (devSelect) devSelect.value = scenario.id;
  }

  function loadLiveReservation(rsvId) {
    ctx = DATA.stay(rsvId);
    lang = ctx.lang === "de" ? "de" : "en";
    scenario = {
      id: "live-" + rsvId,
      situation: "LIVE",
      guest: ctx.guest.fullName,
      title: "Live Stay · " + ctx.name,
      blurb: "Live Layer 1 + Layer 3 + Gemini interactive mode",
      rsv: rsvId,
      day: "2026-11-28",
      start: "10:00",
      battery: 0.86,
      isLiveMode: true,
      steps: [],
      setup: function (st) {
        st.eyebrow = lang === "de" ? "Ihr Aufenthalt · Live" : "Your stay · Live";
      }
    };
    ui = { towels: 0, express: false };
    if (chatOpen) closeChat();
    chatOpen = false;
    lastNotifId = 0;
    clearTimeout(notifTimer);
    $("#fd-notif").setAttribute("data-show", "false");
    ["#fd-now", "#fd-hero", "#fd-dates", "#fd-lifeline", "#fd-call"].forEach(function (s) { var n = $(s); n.innerHTML = ""; n._last = null; });
    build();
    window.scrollTo(0, 0);
    E.load(scenario, ctx);
    document.title = ctx.name + " · Arbio";
    if (window.FDL3) {
      window.FDL3.fetchGuestView(rsvId).then(function (gv) {
        if (gv && scenario && scenario.rsv === rsvId) E.applyLayer3GuestView(gv, true);
      });
    }
  }

  if (window.FDL3) {
    window.FDL3.onEvent(function (ev) {
      if (ev && ev.type === "snapshot_reset") {
        if (scenario && scenario.isLiveMode && ctx && ctx.r) {
          loadLiveReservation(ctx.r.resourceId);
        }
        return;
      }
      if (ev && ev.type === "approval_decided" && scenario && !scenario.isLiveMode) {
        var cur = E.current(), st = E.state(), p = ev.payload || {};
        var isApproved = p.decision === "approved" || (p.approval && (p.approval.status === "executed" || p.approval.status === "approved"));
        var decidedBy = p.decidedBy || (p.approval && p.approval.decidedBy) || "Ops";
        if (st && st.waiting === "world" && cur && cur.l2 && cur.l2.kind === "approval" && isApproved) {
          var matchesRsv = p.incident && Array.isArray(p.incident.affectedReservationIds) && ctx && ctx.r && p.incident.affectedReservationIds.indexOf(ctx.r.resourceId) >= 0;
          if (matchesRsv) {
            E.log("approval", "Approved in Layer 3 by " + decidedBy + " · " + cur.l2.title);
            E.next();
          }
        }
        return;
      }
      if (scenario && scenario.isLiveMode && ctx && ctx.r) {
        var rsvId = ctx.r.resourceId;
        window.FDL3.fetchGuestView(rsvId).then(function (gv) {
          if (gv && scenario && scenario.isLiveMode && scenario.rsv === rsvId) {
            E.applyLayer3GuestView(gv, true);
          }
        });
      }
    });
  }

  if (inFrame) document.documentElement.classList.add("fd-framed");
  var devNext = null, devSelect = null;
  var ready = DATA.load().then(function () {
    $("#fd-loading").hidden = true;
    var q = new URLSearchParams(location.search);
    var liveRsv = q.get("mode") === "live" ? (q.get("rsv") || "rsv-7d4f21c4d58c") : null;
    if (!inFrame && !liveRsv) devBar();
    if (liveRsv) loadLiveReservation(liveRsv);
    else if (!inFrame || q.get("s")) loadScenario(q.get("s") || "anna");
    return true;
  }).catch(function (err) {
    $("#fd-loading").textContent = String(err.message || err);
    throw err;
  });

  /* A small control strip for testing the page on its own (not part of the product). */
  function devBar() {
    var bar = document.createElement("div");
    bar.className = "fd-dev";
    bar.innerHTML = '<span>Demo</span><select aria-label="Scenario">' + window.FDScenarios.list.map(function (s) { return '<option value="' + s.id + '">' + s.situation + " · " + s.guest + "</option>"; }).join("") + '</select><button type="button">Next ▸</button>';
    devSelect = bar.querySelector("select");
    devNext = bar.querySelector("button");
    devSelect.addEventListener("change", function (e) { loadScenario(e.target.value); });
    devNext.addEventListener("click", function () { var st = E.state(); if (st && st.done) loadScenario(scenario.id); else E.next(); });
    document.body.appendChild(bar);
    document.documentElement.classList.add("fd-has-dev");
  }

  window.FD = { ready: ready, loadScenario: loadScenario, loadLiveReservation: loadLiveReservation, setTheme: setTheme, setLang: setLang, engine: E, openChat: openChat, closeChat: closeChat,
    onTheme: function (f) { themeListeners.push(f); }, theme: function () { return document.documentElement.getAttribute("data-theme"); } };
})();
