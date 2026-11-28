/* Arbio Front Desk prototype · the "free question" brain
 * Answers anything the guest types outside the scripted scenario, straight from the data pack
 * through the truth layer. It stands in for the Claude agent: same inputs (stay context, live
 * state), same output shape ({ text, nx, final, calls, apply }), so a real model can replace it later.
 *
 * Rules it keeps:
 *   - every answer either resolves the question (final) or names the next step and a time (nx, a string);
 *   - access details (wifi, codes) only inside the stay window, the same rule the page uses;
 *   - danger first, at any hour; never guess, ask or hand over instead.
 * Matching uses whole words, and specific questions are checked before generic ones.
 */
window.FDBrain = (function () {
  "use strict";

  function isGerman(t) { return /\b(ich|wir|und|bitte|danke|ist|wo|wie|kann|können|der|die|das|gibt|hallo|guten|haben|nicht)\b/i.test(t) || /[äöüß]/i.test(t); }
  function L(de, en, g) { return g ? de : en; }
  function plus(state, m) { return window.FDEngine.plusMinutes(state ? state.clock.time : "10:00", m); }

  var RX = {
    detector: /\b(smoke ?(detector|alarm)s?|rauchmelder|feuermelder)\b|\b(piept|piepen|piepst|beeps?|beeping|chirp(s|ing)?)\b/i,
    realFire: /\b(fire|feuer|brennt|burning|flames?|flammen)\b|smell(s|ing)? (of )?(smoke|gas|burning)|riecht nach (rauch|gas)|(there is|there's|es ist) (smoke|rauch)/i,
    danger: /\b(gas|gasgeruch|flood(ing|ed)?|leak(s|ing)?|ambulance|krankenwagen|notfall|emergency|locked in|eingesperrt|carbon monoxide|kohlenmonoxid|unconscious|bewusstlos)\b|(water|wasser).{0,25}(ceiling|decke)/i,
    smoking: /\b(smoke|smoking|rauchen|zigarette\w*|cigarettes?)\b/i,
    access: /\b(wi-?fi|wlan|internet|password|passwort|codes?|pin|keys?|schlüssel|door|doors|tür|türen|backup|key ?box|schlüsselbox)\b/i,
    backup: /\b(backup|ersatz\w*|spare key|key ?box|schlüsselbox)\b/i,
    code: /\b(codes?|pin|türcode|door code)\b/i,
    wifi: /\b(wi-?fi|wlan|internet|password|passwort|network|netzwerk)\b/i,
    netProblem: /\b(down|slow|langsam|offline|drops?|dropping)\b|not (working|work)|doesn'?t work|isn'?t working|no internet|kein internet|geht nicht|funktioniert nicht/i,
    where: /\b(where('?s| is| are| do i find| can i find)?|wo (ist|sind|finde)|find)\b/i,
    remote: /\b(remote|fernbedienung|garage ?remote|toröffner)\b/i,
    fuse: /\b(fuse|fuses|fuse ?box|sicherung(en|skasten)?)\b/i,
    router: /\brouter\b/i,
    address: /\b(address|adresse)\b|how do (i|we) get (there|to)|wie komm(e|en) (ich|wir)|where is the (apartment|flat|building|house)|wo ist die wohnung/i,
    refund: /\b(refund|erstattung|money back|geld zurück|compensation|entschädigung|gutschrift)\b/i,
    checkout: /check[- ]?out|auschecken|abreise\w*|leave later|stay (until|longer)|länger bleiben|später (gehen|auschecken|abreisen)|late check/i,
    checkin: /check[- ]?in|einchecken|\barriv\w*|ankunft|anreise|ankommen|come earlier|früher (kommen|rein|einchecken)/i,
    lateArrival: /\b(late|delay(ed)?|später|verspät\w*|night|nacht)\b/i,
    broken: /\b(broken|kaputt|defekt|defective)\b|not working|doesn'?t work|does not work|isn'?t working|funktioniert nicht|geht nicht/i,
    pets: /\b(pets?|dogs?|cats?|hunde?|katzen?|haustier(e)?)\b/i,
    parking: /\b(park|parking|parken|parkplatz|garage|cars?|autos?)\b/i,
    trash: /\b(trash|garbage|rubbish|bins|müll|abfall|mülltonnen?)\b|\b(the|a|rubbish|trash|recycling) bin\b/i,
    cleaning: /\b(cleaning|cleaner|housekeeping|reinigung|putz\w*|sauber machen)\b/i,
    dirty: /\b(dirty|filthy|stains?|schmutzig|dreckig|flecken?)\b|not clean|nicht sauber/i,
    luggage: /\b(luggage|bags?|suitcases?|gepäck|koffer)\b/i,
    pharmacy: /\b(pharmac(y|ies)|apotheken?|drugstore|chemist|medicine|medikament(e)?)\b/i,
    shops: /\b(sunday|sonntag|shops?|supermarkets?|supermarkt|groceries|einkaufen|späti)\b/i,
    airport: /\b(airport|flughafen)\b/i,
    human: /\b(person|human|mensch|mitarbeiter(in)?|someone|jemand|real person|agent)\b|call me|rufen sie (mich )?an/i,
    thanks: /\b(thanks?|thank you|danke|merci|grazie|gracias)\b/i,
    report: /\b(report|melden)\b/i
  };

  // Longest and most specific names first, so "high chair" is never read as "hair".
  var EQUIP = [
    [/\bhigh ?chairs?\b|\bhochstuhl\b/i, "high chair"],
    [/\bhair ?dryers?\b|\bhairdryer\b|\bf[öo]hn\b/i, "hair dryer"],
    [/\b(travel |baby )?cots?\b|\bcribs?\b|\bbabybett\b|\breisebett\b/i, "cot"],
    [/\bwashing machines?\b|\bwashers?\b|\bwaschmaschine\b/i, "washing machine"],
    [/\bdishwashers?\b|\bspülmaschine\b|\bgeschirrspüler\b/i, "dishwasher"],
    [/\bdryers?\b|\btrockner\b/i, "dryer"],
    [/\bcoffee\b|\bnespresso\b|\bkaffee(maschine)?\b/i, "nespresso"],
    [/\b(electric )?heaters?\b|\bheizlüfter\b|\bheizgerät\b/i, "heater"],
    [/\birons?\b|\bbügeleisen\b/i, "iron"],
    [/\bmonitors?\b|\bbildschirm\b/i, "monitor"],
    [/\bdesks?\b|\bschreibtisch\b/i, "desk"],
    [/\bair ?con(ditioning)?\b|\bklima(anlage)?\b/i, "air conditioning"],
    [/\bdehumidifiers?\b|\bluftentfeuchter\b/i, "dehumidifier"],
    [/\b(bluetooth )?speakers?\b|\blautsprecher\b/i, "speaker"],
    [/\btowels?\b|\bhandtücher\b/i, "towels"]
  ];
  function findEquipment(t, ctx) {
    for (var i = 0; i < EQUIP.length; i++) {
      if (EQUIP[i][0].test(t)) {
        var key = EQUIP[i][1];
        return { key: key, hits: ctx.facts.equipment.filter(function (e) { return e.name.toLowerCase().indexOf(key) >= 0; }) };
      }
    }
    return null;
  }

  // Knowledge entries are written for staff. Strip internal notes before a guest sees a line.
  function sanitize(line) {
    return line
      .replace(/\s*\((?=[^)]*\b(nicht|not|intern\w*|guests?|gäste\w*|don'?t|do not|staff)\b)[^)]*\)/gi, "")
      .replace(/,?\s*siehe\s+\S+\.(at|de|com|org)\S*/gi, "")
      .replace(/[#*]/g, "").replace(/^\s*-\s*/, "").trim();
  }
  function knowledgeLines(ctx, titleRx, lineRx, max) {
    var kn = ctx.knowledge.find(function (x) { return titleRx.test(x.latestRevision.title); });
    if (!kn) return null;
    var lines = kn.latestRevision.bodyMarkdown.split("\n").filter(function (l) { return lineRx.test(l); }).map(sanitize).filter(Boolean)
      .map(function (l) { return /[.!?]$/.test(l) ? l : l + "."; });
    return lines.length ? { kn: kn, text: lines.slice(0, max || 4).join(" ") } : null;
  }

  function answer(text, ctx, state) {
    if (!ctx) return null;
    var t = text.toLowerCase();
    var g = isGerman(text) || (ctx.lang === "de" && !/\b(the|is|are|you|we|my|what|where|can)\b/.test(t));
    var f = ctx.facts, r = ctx.r;
    var win = window.FDData.stayWindow(ctx, state);
    var later = plus(state, 20);

    // 1. Safety first, at any hour. A beeping detector gets one triage question before any alarm.
    if (RX.detector.test(t) && !RX.realFire.test(t)) {
      return { nx: L("Sagen Sie mir, welches von beiden", "Tell me which one it is", g),
        text: L("Kurze Frage zuerst: Riechen Sie Rauch, oder ist es ein lauter Dauerton? Wenn ja, verlassen Sie bitte die Wohnung und rufen Sie " + (ctx.city.city === "Wien" ? "122" : "112") + " an. Wenn es nur alle 40 Sekunden kurz piept, ist der Melder am Ende seiner Lebensdauer, und ich sage Ihnen, wie Sie ihn abnehmen.",
          "Quick question first: do you smell smoke, or is it a loud continuous alarm? If so, please leave the flat and call " + (ctx.city.city === "Wien" ? "122" : "112") + ". If it's a short beep every 40 seconds or so, the detector has reached end of life, and I'll tell you how to take it down.", g),
        calls: [["triage", "Detector beeping · ask: smoke or continuous alarm? before anything else"]] };
    }
    if (RX.realFire.test(t) || RX.danger.test(t)) {
      var num = ctx.city.city === "Wien" ? "144 (Rettung), 122 (Feuerwehr) oder 112" : "112";
      return { nx: L("Unsere Kollegin ruft Sie in 5 Minuten an", "Our on-call colleague calls you within 5 minutes", g),
        text: L("Wenn jemand in Gefahr ist, rufen Sie bitte sofort " + num + " an. Ich alarmiere jetzt unsere Kollegin im Bereitschaftsdienst.",
          "If anyone is in danger, please call " + (ctx.city.city === "Wien" ? "144 (ambulance), 122 (fire) or 112" : "112") + " right now. I'm paging our on-call colleague now.", g),
        calls: [["triage", "Safety words detected · emergency numbers first"], ["page_on_call", "Property Management on call · call the guest within 5 min"]] };
    }

    if (RX.smoking.test(t)) {
      return { final: true, calls: [["resolve_fact", "house rules ← " + ctx.property.resourceId]],
        text: L("Rauchen ist in der Wohnung nicht erlaubt. Draußen vor dem Haus ist es in Ordnung.", "Smoking isn't allowed inside the apartment. Outside the building is fine.", g) };
    }

    // 2. Access details only inside the stay window.
    if (RX.access.test(t) && win.phase !== "during") {
      var calls0 = [["guardrail", "Stay window " + win.start + " → " + win.end + " · now " + win.phase + " · access details withheld"]];
      if (win.phase === "after") return { final: true, calls: calls0, text: L("Ihr Aufenthalt ist vorbei, deshalb kann ich keine Zugangsdaten mehr teilen. Kann ich sonst etwas für Sie tun?", "Your stay has ended, so I can't share access details any more. Is there anything else I can help with?", g) };
      var from = window.FDData.fmtTime(win.start.slice(11, 16), g ? "de" : "en");
      return { final: true, calls: calls0, text: L("Ihre Codes und das WLAN erscheinen auf Ihrer Seite, sobald Ihr Check-in beginnt (ab " + from + "). Wenn die Wohnung früher fertig ist, sage ich Ihnen sofort Bescheid.", "Your codes and the wifi details appear on your page when your check-in starts (from " + from + "). If the flat is ready earlier, I'll tell you straight away.", g) };
    }

    // 3. The backup key only when the guest is locked out.
    if (RX.backup.test(t)) {
      if (state && state.lifeline) {
        return { final: true, apply: function (st) { if (st.lifeline) st.lifeline.hidden = false; },
          calls: [["send_backup_access", "Guest asked in chat · presence already proven by lock events · Lifeline reopened"]],
          text: L("Die Schlüsselbox ist im Fahrradraum, links im Hof. Der Code ist " + state.lifeline.code + ". Ich habe die Anleitung wieder geöffnet. Sagen Sie mir Bescheid, wenn Sie drin sind.", "The key box is in the bike room, on the left side of the courtyard. The code is " + state.lifeline.code + ". I've reopened the steps for you. Tell me when you're in.", g) };
      }
      return { nx: L("Schreiben Sie mir, wenn die Tür nicht aufgeht", "Write to me if your door doesn't open", g), calls: [["guardrail", "Backup code only when the guest is locked out (proven by lock events)"]],
        text: L("Der Ersatzschlüssel ist nur für den Fall, dass Ihre Tür nicht aufgeht. Wenn Sie davorstehen und es klappt nicht, schreiben Sie mir, und ich helfe sofort.", "The backup key is only for when your door doesn't open. If you're standing at the door and it won't open, write to me and I'll help right away.", g) };
    }

    // 4. Codes and wifi during the stay.
    if (RX.code.test(t)) {
      var bc = ctx.buildingCode ? (state && state.clock.day >= "2026-12-01" && ctx.property.resourceId === "prp-2907a8a99479" ? "8124#" : ctx.buildingCode) : null;
      var codeText = ctx.personalCode && ctx.codes.length
        ? L("Ihr persönlicher Code ist " + ctx.personalCode + ". Er öffnet alle Türen.", "Your personal code is " + ctx.personalCode + ". It opens all the doors.", g)
        : L("Haustür: " + bc + ". Schlüsselbox " + ctx.keyBoxNo + " im Fahrradraum: " + ctx.keyBoxCode + ".", "House door: " + bc + ". Key box " + ctx.keyBoxNo + " in the bike room: " + ctx.keyBoxCode + ".", g);
      return { final: true, calls: [["resolve_fact", "access code ← smart_locks / check-in message · inside the stay window"]], text: codeText };
    }
    if (RX.wifi.test(t)) {
      if (RX.netProblem.test(t)) {
        return { nx: L("Schicken Sie mir ein Foto vom Router", "Send me a photo of the router", g), calls: [["get_live_status", "Router in " + ctx.unit.resourceId + ": " + f.wifi.router]],
          text: L("Das tut mir leid. Schicken Sie mir ein Foto vom Router (" + f.wifi.router + "), dann sage ich Ihnen, ob es am Router oder an der Leitung liegt.", "Sorry about that. Send me a photo of the router (" + f.wifi.router.toLowerCase() + ") and I'll tell you whether it's the router or the line.", g) };
      }
      var calls1 = [["resolve_fact", "wifi ← " + f.wifi.source]];
      f.wifi.stale.forEach(function (s) { calls1.push(["truth_layer", s.source + " (\"" + s.title + "\") names another network: stale, ignored and flagged"]); });
      return { final: true, calls: calls1,
        text: L("Das WLAN heißt " + f.wifi.ssid + ", das Passwort ist " + f.wifi.password + ". Der Router steht: " + f.wifi.router + ".",
          "The network is " + f.wifi.ssid + " and the password is " + f.wifi.password + ". The router is here: " + f.wifi.router.toLowerCase() + ".", g) };
    }

    // 5. "Where is …?" — resolve the object before falling back to the address.
    if (RX.where.test(t)) {
      if (RX.remote.test(t)) {
        var gn = (state && state.garageNote) || ctx.garage;
        if (gn) return { final: true, calls: [["resolve_fact", "garage remote ← " + (state && state.garageNote ? "live placement today" : "check-in message")]], text: gn };
      }
      if (RX.fuse.test(t) && ctx.unit.profile.technical.electrical) return { final: true, calls: [["resolve_fact", "fuse box ← unit technical data"]], text: ctx.unit.profile.technical.electrical + "." };
      if (RX.router.test(t)) return { final: true, calls: [["resolve_fact", "router ← unit wifi details"]], text: L("Der Router steht: " + f.wifi.router + ".", "The router is here: " + f.wifi.router.toLowerCase() + ".", g) };
      var eqw = findEquipment(t, ctx);
      if (eqw && eqw.hits.length && eqw.hits[0].location) {
        var e0 = eqw.hits[0];
        return { final: true, calls: [["get_live_status", e0.name + " · " + e0.status + " · " + e0.location]],
          text: L(e0.name + ": " + e0.location + (e0.status !== "operational" ? " (gerade außer Betrieb)" : "") + ".", "The " + e0.name.toLowerCase() + " is here: " + e0.location.toLowerCase() + (e0.status !== "operational" ? " (out of order right now)" : "") + ".", g) };
      }
    }

    if (RX.address.test(t)) {
      return { final: true, calls: [["resolve_fact", "address ← " + ctx.property.resourceId]],
        text: L("Die Adresse ist " + ctx.address.fullAddress + ". " + ctx.unit.profile.locationInBuilding + ".", "The address is " + ctx.address.fullAddress + ". " + ctx.unit.profile.locationInBuilding + ".", g) };
    }

    if (RX.refund.test(t)) {
      if (state && state.offer) return { final: true, text: L("Ihre Erstattung über " + state.offer.amount + " ist unterwegs und in 3–5 Tagen auf Ihrer Karte.", "Your refund of " + state.offer.amount + " is on its way and will be on your card in 3–5 days.", g) };
      return { nx: L("Antwort bis " + later, "Answer by " + later, g), calls: [["handover_to_human", "Refund question · Guest Communication · reply due " + later]],
        text: L("Ich prüfe das mit meiner Kollegin und melde mich bis " + later + " Uhr.", "I'm checking that with a colleague and will get back to you by " + later + ".", g) };
    }

    // 6. Stay changes.
    if (RX.checkout.test(t)) {
      var co = win.endTime;
      var same = ctx.next && ctx.next.arrivalDate === r.departureDate;
      return { nx: same ? L("Antwort bis " + later, "Answer by " + later, g) : L("Sagen Sie Ja, und ich buche es", "Say yes and I'll book it", g),
        calls: [["get_unit_timeline", "Next arrival " + (ctx.next ? ctx.next.arrivalDate : "none") + " · departure cleaning " + (ctx.departureCleaning ? ctx.departureCleaning.scheduledTime : "n/a")]],
        text: L("Check-out ist bis " + co + " Uhr. " + (same ? "Am Abreisetag kommen neue Gäste, deshalb prüfe ich den Putzplan und sage Ihnen bis " + later + " Uhr, wie lange Sie bleiben können." : "Am Abreisetag kommt niemand Neues. Ein später Check-out bis 14:00 ist möglich, für 30 €. Soll ich ihn buchen?"),
          "Check-out is until " + co + ". " + (same ? "New guests arrive that day, so I'm checking the cleaning plan. You'll know by " + later + " how long you can stay." : "Nobody arrives that day, so a late check-out until 2pm is possible for €30. Shall I book it?"), g) };
    }
    if (RX.checkin.test(t)) {
      var late = RX.lateArrival.test(t);
      return { final: true, calls: [["resolve_fact", "check-in time ← reservation " + r.resourceId]],
        text: late ? L("Kein Problem: Der Self Check-in funktioniert zu jeder Uhrzeit. Ihre Seite führt Sie Tür für Tür.", "No problem at all: self check-in works at any hour. Your page guides you door by door.", g)
          : L("Check-in ist ab " + r.checkInTime + " Uhr möglich, mit Self Check-in zu jeder Uhrzeit danach. Ihre Seite führt Sie Tür für Tür.", "Check-in is from " + window.FDData.fmtTime(r.checkInTime) + ", and self check-in works at any hour after that. Your page guides you door by door.", g) };
    }

    // 7. What's in the flat, with its live status.
    var eq = findEquipment(t, ctx);
    if (eq) {
      var calls2 = [["get_live_status", "equipment \"" + eq.key + "\" in " + ctx.unit.resourceId + " → " + (eq.hits.length ? eq.hits.map(function (e) { return e.status; }).join(", ") : "not in this flat")]];
      if (!eq.hits.length) return { nx: L("Antwort bis " + later, "Answer by " + later, g), calls: calls2, text: L("Das gibt es in dieser Wohnung leider nicht. Ich frage unser Team, ob wir es bringen können, und melde mich bis " + later + " Uhr.", "This flat doesn't have one. I'm asking our team whether we can bring one, and you'll have an answer by " + later + ".", g) };
      var lines = eq.hits.map(function (e) {
        if (e.status !== "operational") return L(e.name + " ist gerade außer Betrieb" + (e.note ? ": " + e.note : "") + ".", "The " + e.name.toLowerCase() + " is out of order right now" + (e.note ? ": " + e.note : "") + ".", g);
        return L(e.name + ": ja, funktioniert" + (e.location ? " (" + e.location + ")" : "") + ".", "Yes, there is a " + e.name.toLowerCase() + (e.location ? " (" + e.location.toLowerCase() + ")" : "") + ", and it works.", g);
      });
      var extra = eq.hits.some(function (e) { return e.status !== "operational" && /wash/i.test(e.name); }) ? L(" Der nächste Waschsalon ist ganz in der Nähe, die Kosten übernehmen wir.", " The nearest laundromat is close by, and we'll cover the cost.", g) : "";
      return { final: true, calls: calls2, text: lines.join(" ") + extra };
    }

    if (RX.broken.test(t)) {
      return { nx: L("Einen Termin bis " + later, "A time by " + later, g), calls: [["create_case", "Repair · \"" + text.slice(0, 60) + "\" · " + ctx.unit.resourceId]],
        text: L("Das tut mir leid. Ich habe einen Reparaturfall angelegt. Sie bekommen bis " + later + " Uhr einen Termin. Ein Foto hilft uns, das richtige Teil mitzubringen.", "I'm sorry about that. I've opened a repair case, and you'll have a time by " + later + ". A photo helps us bring the right part.", g) };
    }

    // 8. House rules and the neighbourhood.
    if (RX.pets.test(t)) {
      var ok = ctx.unit.maxPetsAllowed > 0;
      return { final: true, calls: [["resolve_fact", "maxPetsAllowed=" + ctx.unit.maxPetsAllowed + " ← unit · the owner's rule beats the channel listing"]],
        text: ok ? L("Ja, ein Hund ist erlaubt. Die Haustiergebühr zahlen Sie vor der Ankunft per Link.", "Yes, one dog is allowed. You pay the pet fee before arrival with a payment link.", g)
          : L("Leider sind in diesem Haus keine Haustiere erlaubt. Das ist eine Regel der Eigentümerin.", "I'm sorry, pets aren't allowed in this building. That's the owner's rule.", g) };
    }
    if (RX.parking.test(t) || RX.remote.test(t)) {
      var garage = (r.pricing.extras || []).some(function (e) { return /garage/i.test(e.name); });
      var note = (state && state.garageNote) || ctx.garage;
      var p = ctx.parking;
      if (garage || p) return { final: true, calls: [["resolve_fact", "parking ← " + (garage ? "reservation extra" : "property access info")]], text: garage ? note : p.instructions };
      return { nx: L("Antwort bis " + later, "Answer by " + later, g), calls: [["knowledge_gap", "No parking data for " + ctx.property.resourceId + " · task: add the nearest public garage"]],
        text: L("Dazu habe ich noch keine geprüften Infos. Ich schicke Ihnen bis " + later + " Uhr die nächste Garage mit Preisen.", "I don't have verified parking info for this building yet. I'll send you the nearest garage with prices by " + later + ".", g) };
    }
    if (RX.dirty.test(t)) {
      return { nx: L("Eine Uhrzeit für die Reinigung bis " + later, "A time for the cleaner by " + later, g), calls: [["create_case", "Cleanliness · \"" + text.slice(0, 60) + "\" · ask for photos · cleaning partner"]],
        text: L("Das tut mir leid, so sollte es nicht sein. Schicken Sie mir bitte ein Foto, dann schicke ich unser Reinigungsteam vorbei.", "I'm sorry, it shouldn't be like that. Please send me a photo, and I'll send our cleaning team back.", g) };
    }
    if (RX.cleaning.test(t) && !RX.broken.test(t)) {
      var dc = ctx.departureCleaning;
      var when = dc ? window.FDData.fmtDate(dc.scheduledDate, g ? "de" : "en") + " · " + window.FDData.fmtTime(dc.scheduledTime, g ? "de" : "en") : null;
      return { final: true, calls: [["get_unit_timeline", "Departure cleaning " + (dc ? dc.scheduledDate + " " + dc.scheduledTime + " · " + dc.assignees.join(", ") : "none planned")]],
        text: L((when ? "Die Reinigung kommt nach Ihrem Check-out (" + when + "). " : "") + "Eine Zwischenreinigung können Sie auf Ihrer Seite unter Extras buchen.", (when ? "The cleaning comes after your check-out (" + when + "). " : "") + "You can book an express cleaning during your stay under Upgrade on your page.", g) };
    }
    if (RX.trash.test(t)) {
      var gd = ctx.houseRules.garbageDisposal;
      return { final: true, calls: [["resolve_fact", "garbage ← " + ctx.property.resourceId]],
        text: gd ? (((gd.trashLocationInstructions || [])[0] || {}).description || "") + " " + (gd.wasteSeparationInfo || "") : L("Die Mülltonnen sind im Hof.", "The bins are in the courtyard.", g) };
    }
    if (RX.luggage.test(t)) {
      var lg = knowledgeLines(ctx, /luggage|house manual/i, /luggage|locker|bags|storage|hauptbahnhof/i, 3);
      if (lg) return { final: true, calls: [["search_knowledge", lg.kn.resourceId + " · \"" + lg.kn.latestRevision.title + "\""]], text: lg.text };
    }
    if (RX.pharmacy.test(t)) {
      var ph = knowledgeLines(ctx, /sunday|sonntag/i, /pharmac|apothek/i, 2);
      if (ph) return { nx: L("Die nächste offene Apotheke bis " + plus(state, 10), "The nearest open pharmacy by " + plus(state, 10), g), calls: [["search_knowledge", ph.kn.resourceId + " · pharmacy lines only · internal notes removed"], ["lookup", "Emergency pharmacy on duty near " + ctx.address.zipCode]],
        text: ph.text + L(" Ich schicke Ihnen gleich die nächste Apotheke, die gerade Notdienst hat, mit Adresse.", " I'll send you the nearest pharmacy on duty right now, with its address.", g) };
    }
    if (RX.shops.test(t)) {
      var sh = knowledgeLines(ctx, /sunday|sonntag/i, /supermarket|supermärkte|späti|open|offen|billa|spar|station|bahnhof/i, 3);
      if (sh) return { final: true, calls: [["search_knowledge", sh.kn.resourceId + " · internal notes removed"]], text: sh.text };
    }
    if (RX.airport.test(t)) {
      var ap = (ctx.city.nearby || []).find(function (n) { return n.type === "airport"; });
      if (ap) return { final: true, calls: [["resolve_fact", "airport ← city " + ctx.city.resourceId]], text: ap.title + ": " + ap.description };
    }

    // 9. People, thanks, reports.
    if (RX.human.test(t)) {
      return { nx: L("Lena schreibt bis " + later, "Lena writes by " + later, g), calls: [["handover_to_human", "Guest Communication · brief written · reply due " + later]],
        text: L("Gern. Lena aus unserem Gäste-Team übernimmt. Sie hat alles gelesen, Sie müssen nichts wiederholen.", "Of course. Lena from our guest team is taking over. She has read everything, so you don't need to repeat anything.", g) };
    }
    if (RX.report.test(t)) {
      return { nx: L("Erzählen Sie es mir oder schicken Sie ein Foto", "Tell me, or send a photo", g),
        text: L("Was ist passiert? Beschreiben Sie es in einem Satz oder schicken Sie ein Foto, dann kümmere ich mich darum.", "What's wrong? Tell me in a sentence or send a photo, and I'll take it from there.", g) };
    }
    if (RX.thanks.test(t)) return { final: true, text: L("Sehr gern! Ich bin rund um die Uhr hier.", "You're welcome! I'm here around the clock.", g) };

    return null;
  }

  /* Nothing matched: ask, never guess, and offer a person with a time. */
  function fallback(text, ctx, state) {
    var g = isGerman(text) || (ctx && ctx.lang === "de");
    var later = plus(state, 20);
    return { nx: L("Eine Kollegin antwortet bis " + later + ", wenn Sie möchten", "A colleague answers by " + later + " if you'd like", g),
      calls: [["clarify", "Not sure what the guest means · asked, did not guess · brief ready for Guest Communication"]],
      text: L("Ich möchte das richtig verstehen. Können Sie mir etwas mehr erzählen oder ein Foto schicken? Wenn Sie lieber mit einem Menschen sprechen, übernimmt eine Kollegin.", "I want to get this right. Could you tell me a bit more, or send a photo? If you'd rather talk to a person, a colleague takes over.", g) };
  }

  var PHOTO_LABEL = { boiler: { en: "a boiler display", de: "ein Heizungsdisplay" }, fritzbox: { en: "a router", de: "einen Router" } };

  /* The guest sent a photo, but not the one the step needs: say what we see, ask again. */
  function wrongPhoto(photo, step, ctx, state) {
    var g = ctx && ctx.lang === "de";
    var want = step.photoLabel || { en: "the right thing", de: "das Richtige" };
    var wantTxt = g ? want.de : want.en;
    var seen = typeof photo === "string" && PHOTO_LABEL[photo] ? (g ? PHOTO_LABEL[photo].de : PHOTO_LABEL[photo].en) : null;
    return { nx: L("Warte auf ein Foto von " + wantTxt, "Waiting for a photo of " + wantTxt, g),
      calls: [["vision", (seen ? "Photo shows " + (PHOTO_LABEL[photo].en) : "Uploaded photo, not recognised") + " · expected " + want.en + " · not used for a diagnosis"]],
      text: seen
        ? L("Danke! Auf dem Foto sehe ich " + seen + ", nicht " + wantTxt + ". Können Sie mir ein Foto von " + wantTxt + " schicken?", "Thanks! This photo shows " + seen + ", not " + wantTxt + ". Could you send me a photo of " + wantTxt + "?", g)
        : L("Danke, ich habe das Foto zu Ihrem Fall gelegt. Darauf kann ich " + wantTxt + " noch nicht erkennen. Können Sie ein Foto aus der Nähe schicken?", "Thanks, I've added your photo to the case. I can't make out " + wantTxt + " in it yet. Could you send a close-up?", g) };
  }

  /* A photo outside a photo step: attach it and give a next step. */
  function photoAck(photo, ctx, state) {
    var g = ctx && ctx.lang === "de";
    var later = plus(state, 15);
    return { nx: L("Antwort bis " + later, "Answer by " + later, g), calls: [["attach_photo", "Photo added to the conversation · Snap to Solve queue"]],
      text: L("Danke für das Foto. Ich habe es zu Ihrem Fall gelegt, und eine Kollegin schaut es sich mit Ihnen an.", "Thanks for the photo. I've added it to your case, and a colleague will look at it with you.", g) };
  }

  return { answer: answer, fallback: fallback, wrongPhoto: wrongPhoto, photoAck: photoAck };
})();
