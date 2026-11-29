/* Arbio Front Desk prototype · data layer
 * Loads the data pack, resolves the city › property › building › unit inheritance,
 * and builds one "stay context" per reservation, with a small truth layer:
 * every fact keeps its sources, newer unit data beats older knowledge entries,
 * and real conflicts are reported instead of guessed.
 */
window.FDData = (function () {
  "use strict";

  var BASE = "/data/";
  var FILES = ["units", "properties", "reservations", "smart_locks", "knowledge", "cleaning_and_repairs", "conversations", "people", "emails"];
  var D = null;

  function load() {
    if (D) return Promise.resolve(D);
    return Promise.all(FILES.map(function (f) {
      return fetch(BASE + f + ".json").then(function (res) {
        if (!res.ok) throw new Error("Could not load " + f + ".json (" + res.status + "). Serve the BIG_BERLIN_HACK folder, not the prototype folder.");
        return res.json();
      });
    })).then(function (all) {
      D = {};
      FILES.forEach(function (f, i) { D[f] = all[i]; });
      D.byPms = {};
      D.properties.concat(D.units).forEach(function (x) { D.byPms[x.pmsId] = x; });
      D.unitById = {};
      D.units.forEach(function (u) { D.unitById[u.resourceId] = u; });
      D.rsvById = {};
      D.reservations.forEach(function (r) { D.rsvById[r.resourceId] = r; });
      return D;
    });
  }

  function chain(unit) {
    var out = { unit: unit };
    var p = unit.parent;
    while (p && D.byPms[p]) {
      var node = D.byPms[p];
      out[node.layer] = node;
      p = node.parent;
    }
    return out;
  }

  function parseCheckinMessage(body) {
    if (!body) return {};
    var out = {};
    var m = body.match(/Building door code: (\S+)/); if (m) out.buildingCode = m[1];
    m = body.match(/box ([\d.]+), code (\d+)/); if (m) { out.keyBoxNo = m[1]; out.keyBoxCode = m[2]; }
    m = body.match(/personal code for all doors: (\d+)/); if (m) out.personalCode = m[1];
    m = body.match(/pickup code (\d+)/i); if (m) out.pickupCode = m[1];
    m = body.match(/Keys:\s*([^\n]+)/i); if (m) out.kioskNote = m[1].trim();
    m = body.match(/Garage: ([^\n]+)/); if (m) out.garage = m[1];
    return out;
  }

  function fourDigitCodes(text) {
    var out = [];
    String(text || "").replace(/code (\d{4})\b/gi, function (_, c) { out.push(c); });
    return out;
  }

  /* ---- truth layer ---- */
  function truth(ctx) {
    var facts = {};
    var u = ctx.unit;

    // Wifi: the unit record is the source of truth; knowledge entries naming another network are stale.
    var wifi = u.profile.wifiDetails || {};
    var stale = ctx.knowledge.filter(function (k) {
      var body = k.latestRevision.bodyMarkdown || "";
      return /wifi|wlan/i.test(body) && wifi.ssid && body.indexOf(wifi.ssid) < 0 && /\*\*[^*]+\*\*/.test(body);
    }).map(function (k) { return { source: k.resourceId, title: k.latestRevision.title, createdAt: k.latestRevision.createdAt }; });
    facts.wifi = { ssid: wifi.ssid, password: wifi.password, router: wifi.routerLocation, note: wifi.instructions, source: "unit " + u.resourceId, stale: stale };

    // Backup key box code: compare the unit note with access knowledge entries.
    var values = [];
    fourDigitCodes((u.operationalInfo || {}).notes).forEach(function (c) { values.push({ value: c, source: "unit note " + u.resourceId }); });
    ctx.knowledge.forEach(function (k) {
      if ((k.latestRevision.tags || []).indexOf("access") < 0) return;
      if (!k.links.some(function (l) { return l.resourceId === u.resourceId; })) return;
      fourDigitCodes(k.latestRevision.bodyMarkdown).forEach(function (c) { values.push({ value: c, source: k.resourceId, date: k.latestRevision.createdAt.slice(0, 10) }); });
    });
    var distinct = values.map(function (v) { return v.value; }).filter(function (v, i, a) { return a.indexOf(v) === i; });
    facts.backupCode = { values: values, conflict: distinct.length > 1, value: distinct.length === 1 ? distinct[0] : null };

    // Equipment with live status.
    facts.equipment = (u.equipmentAndAmenities || []).map(function (a) {
      return { name: a.name, status: a.status, note: a.statusNote, location: a.location, onDemand: a.isOnDemand };
    });
    return facts;
  }

  function stay(rsvId) {
    var r = D.rsvById[rsvId];
    if (!r) throw new Error("Unknown reservation " + rsvId);
    var unit = D.unitById[r.unitResourceId];
    var c = chain(unit);
    var property = c.property, building = c.building, city = c.city;

    var steps = [property, building, unit].reduce(function (acc, node) {
      return acc.concat(((node || {}).accessInfo || {}).checkInSteps || []);
    }, []).sort(function (a, b) { return a.order - b.order; });

    var codes = D.smart_locks.accessCodes.filter(function (a) { return a.reservationResourceId === rsvId; });
    var lockIds = codes.map(function (a) { return a.smartLockResourceId; });
    var locks = D.smart_locks.devices.filter(function (d) { return lockIds.indexOf(d.resourceId) >= 0; });
    var conv = D.conversations.find(function (x) { return x.reservationResourceId === rsvId; });
    var checkinMsg = conv && conv.messages.find(function (m) { return m.sentBy === "Arbio (automatic message)" && /starts on/.test(m.body); });
    var parsed = parseCheckinMessage(checkinMsg && checkinMsg.body);

    var ids = [unit.resourceId, property.resourceId, city.resourceId];
    var knowledge = D.knowledge.filter(function (k) {
      return k.status === "published" && k.aiEligible && k.links.some(function (l) { return ids.indexOf(l.resourceId) >= 0; });
    });

    var unitStays = D.reservations.filter(function (x) {
      return x.unitResourceId === unit.resourceId && x.lifecycleState !== "cancelled";
    }).sort(function (a, b) { return a.arrivalDate < b.arrivalDate ? -1 : 1; });
    var next = unitStays.find(function (x) { return x.arrivalDate >= r.departureDate && x.resourceId !== rsvId; });
    var prev = unitStays.filter(function (x) { return x.departureDate <= r.arrivalDate && x.resourceId !== rsvId; }).pop();

    var cleaning = D.cleaning_and_repairs.filter(function (j) { return j.unitResourceId === unit.resourceId; });
    var departureCleaning = cleaning.find(function (j) { return j.reservationResourceId === rsvId && j.department === "housekeeping"; });

    var isKiosk = !!(parsed.pickupCode || steps.some(function (s) {
      return (s.accessMethods || []).some(function (a) { return a.type === "key_locker" || a.type === "handover"; }) ||
        (s.lock && s.lock.storageType === "locker");
    }));
    var smartLockCompatible = unit.smartLockCompatible !== false && !isKiosk && !!(codes.length || parsed.personalCode || steps.some(function (s) {
      return s.lock && s.lock.type === "smart_lock";
    }));

    var ctx = {
      r: r, guest: r.guest, unit: unit, building: building, property: property, city: city,
      name: unit.profile.name, address: property.profile.address,
      steps: steps, codes: codes, locks: locks,
      personalCode: (codes[0] && codes[0].code) || parsed.personalCode || null,
      codeValidFrom: codes[0] && codes[0].validFrom, codeValidUntil: codes[0] && codes[0].validUntil,
      buildingCode: parsed.buildingCode || null, keyBoxNo: parsed.keyBoxNo || null, keyBoxCode: parsed.keyBoxCode || null,
      pickupCode: parsed.pickupCode || null, kioskNote: parsed.kioskNote || null,
      isKiosk: isKiosk, smartLockCompatible: smartLockCompatible,
      garage: parsed.garage || null,
      houseRules: property.houseRules || {},
      parking: (property.accessInfo || {}).parking || null,
      knowledge: knowledge, cleaning: cleaning, departureCleaning: departureCleaning,
      next: next || null, prev: prev || null,
      conversation: conv || null,
      lang: r.guest.preferredLanguage || "en"
    };
    ctx.facts = truth(ctx);
    return ctx;
  }

  /* ---- the stay window: one rule for the page and the chat ----
   * Access details (codes, wifi) exist only while the stay runs: from the code's start (or check-in)
   * to the effective check-out. Cancelled stays never enter "during". An approved late check-out
   * moves the end (state.checkoutTime), and a scenario may open access early when the flat is ready
   * (state.earlyAccess). */
  function stayWindow(ctx, st) {
    var r = ctx.r;
    var start = ctx.codeValidFrom ? ctx.codeValidFrom.slice(0, 16) : r.arrivalDate + "T" + r.checkInTime;
    var endTime = (st && st.checkoutTime) || ctx.houseRules.checkOutTime || r.checkOutTime;
    var end = r.departureDate + "T" + endTime;
    if (r.lifecycleState === "cancelled") {
      return { start: start, end: end, endTime: endTime, phase: "cancelled" };
    }
    var now = st && st.clock && st.clock.day && st.clock.time ? st.clock.day + "T" + st.clock.time : null;
    var phase;
    if (!now) {
      phase = r.lifecycleState === "completed" ? "after" : "before";
    } else if (now > end) {
      phase = "after";
    } else if (now < start && !(st && st.earlyAccess)) {
      phase = "before";
    } else {
      phase = "during";
    }
    return { start: start, end: end, endTime: endTime, phase: phase };
  }

  /* ---- formatting ---- */
  var DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  var MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  var DOW_DE = ["So", "Mo", "Di", "Mi", "Do", "Fr", "Sa"];
  var MON_DE = ["Jan.", "Feb.", "März", "Apr.", "Mai", "Juni", "Juli", "Aug.", "Sep.", "Okt.", "Nov.", "Dez."];
  function fmtDate(iso, lang) {
    var p = iso.slice(0, 10).split("-").map(Number);
    var d = new Date(Date.UTC(p[0], p[1] - 1, p[2]));
    if (lang === "de") return DOW_DE[d.getUTCDay()] + ", " + p[2] + ". " + MON_DE[p[1] - 1];
    return DOW[d.getUTCDay()] + ", " + MON[p[1] - 1] + " " + p[2];
  }
  function fmtTime(hhmm, lang) {
    if (!hhmm) return "";
    if (lang === "de") return hhmm + " Uhr";
    var h = Number(hhmm.slice(0, 2)), m = hhmm.slice(3, 5);
    var ap = h >= 12 ? "pm" : "am", h12 = h % 12 || 12;
    return h12 + (m === "00" ? "" : ":" + m) + ap;
  }
  function nights(r) {
    return Math.round((Date.parse(r.departureDate) - Date.parse(r.arrivalDate)) / 86400000);
  }
  function eur(n, lang) {
    var s = Number(n).toFixed(2);
    if (lang === "de") return s.replace(".", ",") + " €";
    return "€" + s;
  }

  return { load: load, stay: stay, stayWindow: stayWindow, data: function () { return D; }, fmtDate: fmtDate, fmtTime: fmtTime, nights: nights, eur: eur };
})();
