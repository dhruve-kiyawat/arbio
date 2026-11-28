/* Arbio Front Desk prototype · data layer
 * Loads the data pack, resolves the city › property › building › unit inheritance,
 * and builds one "stay context" per reservation, with a small truth layer:
 * every fact keeps its sources, newer unit data beats older knowledge entries,
 * and real conflicts are reported instead of guessed.
 */
window.FDData = (function () {
  "use strict";

  var BASE = "../arbio-bbh-2026/data/";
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

  var BLOCKED_LIFECYCLES = { cancelled: true, no_show: true, expired: true };
  var UNPAID_STATES = { awaiting_charge: true, payment_invalid: true, charge_failed: true, unpaid: true };

  function isBlockedLifecycle(r) {
    return !!(r && BLOCKED_LIFECYCLES[r.lifecycleState]);
  }

  function isUnpaidBlocked(r) {
    if (!r) return false;
    // Corporate-invoiced reservations are settled post-stay by design.
    if (r.operationalData && r.operationalData.invoiceTo) return false;
    var paid = Number(r.totalPaid || 0);
    // Explicitly failed / invalid / unpaid states with zero paid always block access.
    if ((r.paymentState === "payment_invalid" || r.paymentState === "charge_failed" || r.paymentState === "unpaid") && paid <= 0) {
      return true;
    }
    // Confirmed / booked reservations awaiting initial charge with zero paid have not cleared payment yet.
    // Preserves pre_checkin (e.g. arrival-day pre-authorized stays) and partially_paid stays (paid > 0).
    if ((r.lifecycleState === "confirmed" || r.lifecycleState === "booked") && UNPAID_STATES[r.paymentState] && paid <= 0) {
      return true;
    }
    return false;
  }

  function parseCheckinMessage(body) {
    if (!body) return {};
    var out = {};
    var m = body.match(/Building door code: (\S+)/); if (m) out.buildingCode = m[1];
    m = body.match(/box ([\d.]+), code (\d+)/); if (m) { out.keyBoxNo = m[1]; out.keyBoxCode = m[2]; }
    m = body.match(/personal code for all doors: (\d+)/); if (m) out.personalCode = m[1];
    m = body.match(/Garage: ([^\n]+)/); if (m) out.garage = m[1];
    m = body.match(/pickup code ([A-Za-z0-9]+)/i); if (m) out.pickupCode = m[1];
    m = body.match(/Keys:\s*([^\n]+)/i);
    if (m) {
      out.keyPickup = m[1].trim();
      var loc = m[1].match(/^(.+?)(?:,\s*pickup code\b|\.|$)/i);
      if (loc) out.keyPointLocation = loc[1].trim();
      var hrs = m[1].match(/Open\s+([^.\n]+)/i);
      if (hrs) out.keyPointHours = hrs[1].trim();
    }
    return out;
  }

  function fourDigitCodes(text) {
    var out = [];
    String(text || "").replace(/code (\d{4})\b/gi, function (_, c) { out.push(c); });
    return out;
  }

  function findBuildingCodeRotation(ctx) {
    var street = ctx.address && ctx.address.street;
    if (!street || !D || !D.emails) return null;
    var streetLow = street.toLowerCase();
    for (var i = 0; i < D.emails.length; i++) {
      var em = D.emails[i];
      var text = (em.subject || "") + "\n" + (em.body || "");
      if (text.toLowerCase().indexOf(streetLow) < 0) continue;
      var codeM = text.match(/neue[rn]?\s+(?:tür)?code[:\s]+([0-9]+#?)/i);
      var dateM = text.match(/ab(?:\s+dem)?\s+(\d{2})\.(\d{2})\.(\d{4})/i);
      if (codeM && dateM) {
        return {
          fromDate: dateM[3] + "-" + dateM[2] + "-" + dateM[1],
          newCode: codeM[1],
          oldCode: ctx.buildingCode || null,
          source: "email " + em.id,
          subject: em.subject
        };
      }
    }
    return null;
  }

  function buildingCodeForDate(ctx, day) {
    if (!ctx) return null;
    var rot = ctx.facts && ctx.facts.buildingCodeRotation;
    if (rot && day && day >= rot.fromDate && rot.newCode) return rot.newCode;
    return ctx.buildingCode || null;
  }

  /* ---- truth layer ---- */
  function truth(ctx) {
    var facts = {};
    var u = ctx.unit;

    // Wifi: the unit record is the source of truth; knowledge entries naming another network are stale.
    var wifi = (u.profile && u.profile.wifiDetails) || {};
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

    // Technical / utility facts from unit profile.
    var tech = (u.profile && u.profile.technical) || {};
    facts.technical = {
      heating: tech.heating || null,
      boiler: tech.boiler || null,
      water: tech.water || null,
      waterShutoff: tech.water || null,
      electrical: tech.electrical || null,
      source: "unit " + u.resourceId
    };
    facts.waterShutoff = tech.water || null;
    facts.electrical = tech.electrical || null;
    facts.heating = tech.heating || null;
    facts.boiler = tech.boiler || null;

    // Parking, building door code rotation, access summary, overlaps, steps & knowledge.
    var garageBooked = ((ctx.r.pricing && ctx.r.pricing.extras) || []).some(function (e) { return /garage|park/i.test(e.name); });
    facts.parking = {
      booked: garageBooked,
      note: ctx.garage || null,
      property: ctx.parking || null,
      instructions: (ctx.parking && ctx.parking.instructions) || null,
      included: !!(ctx.parking && ctx.parking.parkingIncluded),
      numberOfSpaces: (ctx.parking && ctx.parking.numberOfSpaces) || 0
    };
    facts.buildingCodeRotation = findBuildingCodeRotation(ctx);
    facts.access = {
      type: ctx.accessType,
      hasPrimaryKeyBox: ctx.hasPrimaryKeyBox,
      personalCode: ctx.personalCode,
      buildingCode: ctx.buildingCode,
      keyBoxNo: ctx.keyBoxNo,
      keyBoxCode: ctx.keyBoxCode,
      pickupCode: ctx.pickupCode,
      keyPointCode: ctx.keyPointCode,
      keyPointLocation: ctx.keyPointLocation,
      keyPointHours: ctx.keyPointHours,
      keyPointSundayClosed: ctx.keyPointSundayClosed,
      keyPointHandover: ctx.keyPointHandover,
      checkInSteps: ctx.steps
    };
    facts.overlaps = (ctx.overlaps || []).map(function (o) {
      return {
        resourceId: o.resourceId,
        guestName: (o.guest && o.guest.fullName) || null,
        arrivalDate: o.arrivalDate,
        departureDate: o.departureDate,
        channelName: o.channelName || null,
        lifecycleState: o.lifecycleState
      };
    });
    facts.checkInSteps = ctx.steps;
    facts.knowledge = ctx.knowledge;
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

    var ids = [unit.resourceId, building && building.resourceId, property.resourceId, city.resourceId].filter(Boolean);
    var knowledge = D.knowledge.filter(function (k) {
      return k.status === "published" && k.aiEligible && k.links.some(function (l) { return ids.indexOf(l.resourceId) >= 0; });
    });

    // KeyPoint / Trafik locker metadata from check-in message with fallback to checkInSteps / knowledge.
    var lockerStep = steps.find(function (s) {
      return (s.lock && s.lock.storageType === "locker") || (s.accessMethods || []).some(function (am) { return am.type === "key_locker"; });
    });
    var lockerMethod = lockerStep && (lockerStep.accessMethods || []).find(function (am) { return am.type === "key_locker"; });
    var handoverMethod = lockerStep && (lockerStep.accessMethods || []).find(function (am) { return am.type === "handover"; });
    var keyPointCode = parsed.pickupCode || null;
    var keyPointLocation = parsed.keyPointLocation || null;
    if (!keyPointLocation && lockerMethod && lockerMethod.instructions) {
      var locM = lockerMethod.instructions.match(/inside the ([^.]+)/i);
      keyPointLocation = locM ? "KeyPoint locker in the " + locM[1].trim() : lockerMethod.instructions.split(".")[0].trim();
    }
    var keyPointHours = parsed.keyPointHours || null;
    if (!keyPointHours && lockerMethod && lockerMethod.instructions) {
      var hrsM = lockerMethod.instructions.match(/open ([^.]+)/i);
      if (hrsM) keyPointHours = hrsM[1].trim();
    }
    var keyPointSundayClosed = !!(lockerStep || keyPointCode) && /sun(?:day)?\s*closed/i.test(
      (keyPointHours || "") + " " + ((lockerMethod && lockerMethod.instructions) || "") + " " +
      knowledge.filter(function (k) { return (k.latestRevision.tags || []).indexOf("access") >= 0; })
        .map(function (k) { return (k.latestRevision && k.latestRevision.bodyMarkdown) || ""; }).join(" ")
    );
    var keyPointHandover = (handoverMethod && handoverMethod.instructions) || null;

    var hasPrimaryKeyBox = !!(parsed.keyBoxNo || steps.some(function (s) {
      return s.lock && s.lock.storageType === "keybox" && s.lock.classification === "primary";
    }));
    var accessType = (codes.length || parsed.personalCode || steps.some(function (s) {
      return s.lock && s.lock.type === "smart_lock" && s.lock.classification === "primary";
    })) ? "smart_lock" : (lockerStep || keyPointCode) ? "key_locker" : hasPrimaryKeyBox ? "key_box" : "other";

    var unitStays = D.reservations.filter(function (x) {
      return x.unitResourceId === unit.resourceId && !BLOCKED_LIFECYCLES[x.lifecycleState];
    }).sort(function (a, b) {
      return a.arrivalDate < b.arrivalDate ? -1 : a.arrivalDate > b.arrivalDate ? 1 : (a.resourceId < b.resourceId ? -1 : 1);
    });
    var next = unitStays.find(function (x) { return x.arrivalDate >= r.departureDate && x.resourceId !== rsvId; });
    var prev = unitStays.filter(function (x) { return x.departureDate <= r.arrivalDate && x.resourceId !== rsvId; }).pop();
    var overlaps = BLOCKED_LIFECYCLES[r.lifecycleState] ? [] : unitStays.filter(function (x) {
      return x.resourceId !== rsvId && x.arrivalDate < r.departureDate && x.departureDate > r.arrivalDate;
    });

    var cleaning = D.cleaning_and_repairs.filter(function (j) { return j.unitResourceId === unit.resourceId; });
    var departureCleaning = cleaning.find(function (j) { return j.reservationResourceId === rsvId && j.department === "housekeeping"; });

    var ctx = {
      r: r, guest: r.guest, unit: unit, building: building, property: property, city: city,
      name: unit.profile.name, address: property.profile.address,
      steps: steps, checkInSteps: steps, codes: codes, locks: locks,
      accessType: accessType, hasPrimaryKeyBox: hasPrimaryKeyBox,
      personalCode: (codes[0] && codes[0].code) || parsed.personalCode || null,
      codeValidFrom: codes[0] && codes[0].validFrom, codeValidUntil: codes[0] && codes[0].validUntil,
      buildingCode: parsed.buildingCode || null, keyBoxNo: parsed.keyBoxNo || null, keyBoxCode: parsed.keyBoxCode || null, garage: parsed.garage || null,
      pickupCode: keyPointCode, keyPointCode: keyPointCode, keyPointLocation: keyPointLocation,
      keyPointHours: keyPointHours, keyPointSundayClosed: keyPointSundayClosed, keyPointHandover: keyPointHandover,
      keyPickup: parsed.keyPickup || null,
      houseRules: property.houseRules || {},
      parking: (property.accessInfo || {}).parking || null,
      knowledge: knowledge, cleaning: cleaning, departureCleaning: departureCleaning,
      next: next || null, prev: prev || null,
      overlaps: overlaps, hasOverlap: overlaps.length > 0,
      conversation: conv || null,
      lang: r.guest.preferredLanguage || "en"
    };
    ctx.facts = truth(ctx);
    return ctx;
  }

  /* ---- the stay window: one rule for the page and the chat ----
   * Access details (codes, wifi) exist only while an active, paid stay runs: from the code's
   * start (or check-in) up to (exclusive of) effective check-out. Blocked lifecycle states
   * (cancelled, no_show, expired) and unpaid confirmed/failed reservations NEVER enter "during"
   * (even when state.earlyAccess is true). An approved late check-out moves the end
   * (state.checkoutTime), and earlyAccess may open access early on valid stays only. */
  function stayWindow(ctx, st) {
    var r = ctx.r;
    var start = ctx.codeValidFrom ? ctx.codeValidFrom.slice(0, 16) : r.arrivalDate + "T" + r.checkInTime;
    var endTime = (st && st.checkoutTime) || ctx.houseRules.checkOutTime || r.checkOutTime;
    var end = r.departureDate + "T" + endTime;

    if (isBlockedLifecycle(r)) {
      return {
        start: start, end: end, endTime: endTime,
        phase: r.lifecycleState === "cancelled" ? "cancelled" : "blocked",
        blocked: true,
        reason: r.lifecycleState
      };
    }
    if (isUnpaidBlocked(r)) {
      return {
        start: start, end: end, endTime: endTime,
        phase: "payment_required",
        blocked: true,
        reason: "unpaid",
        paymentState: r.paymentState
      };
    }

    var now = (st && st.clock && st.clock.day && st.clock.time) ? st.clock.day + "T" + st.clock.time : null;
    var phase = !now ? "during" : now >= end ? "after" : (now < start && !(st && st.earlyAccess)) ? "before" : "during";
    return { start: start, end: end, endTime: endTime, phase: phase, blocked: false, reason: null };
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

  return {
    load: load, stay: stay, stayWindow: stayWindow,
    buildingCodeForDate: buildingCodeForDate,
    isBlockedLifecycle: isBlockedLifecycle, isUnpaidBlocked: isUnpaidBlocked,
    data: function () { return D; }, fmtDate: fmtDate, fmtTime: fmtTime, nights: nights, eur: eur
  };
})();
