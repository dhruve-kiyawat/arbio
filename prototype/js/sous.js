/* Sous · Layer 2 copilot for Guest Communication (the technician demo)
 *
 * Lena's Shift Board on Saturday 28 Nov from 10:00: cases sorted by consequence, a brief, the plan
 * ("The Move"), drafts written from the plan, a pre-send check, the promise ledger, live call mode,
 * the 15:00 handover and teach-back.
 *
 * Two worlds (top bar):
 *   Today             the auto-reply plus a person, as in the data pack
 *   With Front Desk   Layer 1 handles most cases alone; Sous keeps approvals (A2), handovers (A3),
 *                     promises, and a live lane wired to the visitor demo over FDBus
 */
(function () {
  "use strict";

  var $ = function (s, r) { return (r || document).querySelector(s); };
  var esc = function (s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); };
  var strip = function (s) { return String(s == null ? "" : s).replace(/<[^>]*>/g, ""); };
  var hm = function (m) { return String(Math.floor(m / 60)).padStart(2, "0") + ":" + String(m % 60).padStart(2, "0"); };
  var dur = function (m) { return m < 60 ? m + " min" : Math.floor(m / 60) + " h " + String(m % 60).padStart(2, "0") + " min"; };
  var reduced = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  var I = {
    ok: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 8.5l3 3 7-7" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    warn: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2l6.5 11.5h-13z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="M8 6.5v3.2M8 11.6v.1" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
    block: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M4 12L12 4" stroke="currentColor" stroke-width="1.6"/></svg>',
    info: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M8 7.2v4M8 4.8v.1" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
    src: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true" style="width:11px;height:11px"><path d="M4 2h6l3 3v9H4z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></svg>',
    user: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true" style="width:11px;height:11px"><circle cx="8" cy="5.5" r="2.7" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M2.8 14c.6-2.8 2.7-4.2 5.2-4.2s4.6 1.4 5.2 4.2" fill="none" stroke="currentColor" stroke-width="1.5"/></svg>',
    clock: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true" style="width:12px;height:12px"><circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M8 4.5V8l2.4 1.6" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>',
    phone: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M5.2 2.5l1.6 3-1.3 1.2a8 8 0 003.8 3.8l1.2-1.3 3 1.6-.6 2.4c-5.6.4-10.4-4.4-10-10z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></svg>'
  };
  var SEV = { urgent: "Urgent", high: "High", medium: "Medium" };
  var SNAP = "2026-11-28T10:00";

  var C = window.SousCases, P = C.P, DATA = window.FDData, BUS = window.FDBus;
  var Q = new URLSearchParams(location.search);
  var EMBED = Q.get("embed") === "1";
  var D = null;

  /* ---------- threads from the data pack ---------- */
  function convMsgs(rsv, flags) {
    var conv = D.conversations.find(function (x) { return x.reservationResourceId === rsv; });
    if (!conv) return [];
    var out = [], lastDay = "";
    conv.messages.slice().sort(function (a, b) { return a.date < b.date ? -1 : 1; }).forEach(function (m) {
      if (m.sentBy === "Arbio (automatic message)") return;
      if (m.date.slice(0, 16) > SNAP) return;
      var day = m.date.slice(0, 10);
      var who = m.isIncoming ? "guest" : m.sentBy === "Auto-reply" ? "bot" : "agent";
      out.push({ d: day !== lastDay ? DATA.fmtDate(day) : null, t: m.date.slice(11, 16), who: who, name: who === "agent" ? m.sentBy : null, text: m.body, flag: (flags || {})[m.date.slice(0, 16)] || null });
      lastDay = day;
    });
    return out;
  }
  function emailMsgs(id, flags) {
    var e = D.emails.find(function (x) { return x.id === id; });
    if (!e) return [];
    var body = String(e.body || e.bodyText || "").trim();
    return [{ d: DATA.fmtDate(e.receivedAt.slice(0, 10)), t: e.receivedAt.slice(11, 16), who: "guest", name: e.from.name, text: e.subject + "\n\n" + (body.length > 420 ? body.slice(0, 420) + "…" : body), flag: (flags || {})[e.receivedAt.slice(0, 16)] || null }];
  }
  function buildThreads(c) {
    c.threads = c.threadDefs.map(function (td) { return { title: td.title, msgs: td.email ? emailMsgs(td.email, td.flags) : convMsgs(td.rsv, td.flags) }; });
  }

  /* ---------- state ---------- */
  var S = null;
  function reset() {
    var keep = S ? { live: S.live, liveSrc: S.liveSrc, liveSeen: S.liveSeen, mode: S.mode, modeTouched: S.modeTouched, replied: S.replied, approving: S.approving, approvedAt: S.approvedAt, lastNeed: S.lastNeed, liveLogLen: S.liveLogLen, hoDraft: S.hoDraft } : {};
    S = {
      cases: C.make(), T: 600, sort: "sous", sel: "top7", sent: {}, sentAt: {}, on: {}, confirmed: {}, soft: {}, applied: {}, removed: {},
      promises: C.BASE_PROMISES.map(function (p) { return Object.assign({}, p); }), chases: 0, avoided: 0, newMsg: {}, flash: {},
      call: null, comp: "band", teach: false, rule: null, agent: "Lena", tab: "board", pending: {}, tour: null,
      mode: keep.mode || "today", modeTouched: !!keep.modeTouched,
      live: keep.live || null, liveSrc: keep.liveSrc || null, liveSeen: keep.liveSeen || 0, liveLogLen: keep.liveLogLen || 0,
      replied: keep.replied || {}, approving: keep.approving || {}, approvedAt: keep.approvedAt || {}, lastNeed: keep.lastNeed || null, hoDraft: keep.hoDraft || {},
      _prevText: {}, _nextText: {}
    };
    Object.keys(S.cases).forEach(function (k) {
      var c = S.cases[k]; buildThreads(c);
      S.on[c.id] = {}; c.move.forEach(function (a) { if (!a.dis) S.on[c.id][a.id] = a.on !== false; });
    });
  }

  /* ---------- derived values ---------- */
  function top7Vars() {
    var c = S.cases.top7, two = S.on.top7.mirela, start = c.vars.cleanStart, ready = start + (two ? 90 : 180), slow = start + 180;
    return { until: hm(c.vars.until), cleanStart: hm(start), ready: hm(ready), readySlow: hm(slow), update: hm(Math.min(ready - 30, 720)) };
  }
  function compAmount() { return S.comp === "band" ? "one night, 121 €" : S.comp === "plus" ? "one night plus 30 € for the broken promise, 151 € in total" : "40 % of your stay, 234 €"; }
  function vars(c) {
    if (c.id === "top7") return top7Vars();
    if (c.id === "henrik") return c.vars.provider ? { providerText: "The provider confirms a fiber outage in your area (12047), expected to be fixed by 13:00. I'll check in with you at 13:15.", providerDue: "13:15" } : { providerText: "We're checking with the provider, and I'll update you by 10:45.", providerDue: "10:45" };
    if (c.id === "sarah") return { lateOwner: S.applied["sarah:handover"] ? "Tomás" : "Lena" };
    if (c.id === "owen") return { amount: compAmount() };
    if (c.id === "anna") return { owner17: S.applied["anna:owner17"] ? "Tomás" : "Lena" };
    return {};
  }
  var fill = function (s, v) { return String(s || "").replace(/\{(\w+)\}/g, function (m, k) { return v[k] != null ? v[k] : m; }); };

  function sentencesOf(c, d) {
    var v = vars(c), on = S.on[c.id];
    return d.s.map(function (s, i) {
      if (s.key && S.removed[c.id + ":" + s.key]) return null;
      var t = s.t, en = s.en;
      if (s.req && !on[s.req]) { if (!s.alt) return null; t = s.alt; en = s.altEn; }
      var pk = s.p && s.p.key;
      if (pk && S.soft[c.id + ":" + pk] && s.softT) { t = s.softT; en = s.softEn || ""; }
      var p = null;
      if (s.p) p = { o: fill(s.p.o, v), d: fill(s.p.d, v), key: pk, c: !!(s.p.c || S.confirmed[c.id + ":" + pk] || S.soft[c.id + ":" + pk]) };
      return { i: i, t: fill(t, v), en: en ? fill(en, v) : "", src: s.src || [], p: p };
    }).filter(Boolean);
  }
  function checksOf(c) {
    var v = vars(c);
    return c.checks.map(function (k) {
      var id = c.id + ":" + k.key;
      if (k.kind === "compcheck") {
        if (S.comp === "ask") return { st: "warn", t: "40 % is above the band from precedents (about 1 night). The rule says a review threat doesn't change the amount." };
        return { st: "ok", t: "Amount is consistent with precedents (Nina: 1 night for a day of broken wifi)." };
      }
      if (k.kind === "confirm") {
        if (k.key === "mirela" && !S.on.top7.mirela) return null;
        if (S.confirmed[id]) return { st: "ok", t: fill(k.okT, v) };
        if (S.soft[id]) return { st: "ok", t: "Softened to a time window. No unconfirmed time goes out." };
        if (S.pending[id]) return { st: "info", t: "Waiting for " + k.who + " to confirm…" };
        return { st: "warn", t: fill(k.t, v), fx: [{ l: "Ask " + k.who + " to confirm", a: "confirm", id: id }, { l: "Soften the time", a: "soften", id: id }] };
      }
      if (k.kind === "apply") {
        if (S.applied[id]) return { st: "ok", t: fill(k.okT, v) };
        return { st: k.st, t: fill(k.t, v), fx: [{ l: k.fix, a: "apply", id: id }] };
      }
      if (k.kind === "unsourced") {
        if (S.removed[id]) return { st: "ok", t: "Sentence removed." };
        if (S.applied[id]) return { st: "ok", t: k.okT };
        return { st: "warn", t: k.t, fx: [{ l: k.fix, a: "apply", id: id }, { l: k.fix2, a: "remove", id: id }] };
      }
      return { st: k.st, t: fill(k.t, v) };
    }).filter(Boolean);
  }

  /* ---------- time and events ---------- */
  function covered(cid) { var c = S.cases[cid]; return S.mode === "fd" && c && c.fd && c.fd.tier !== "A3" && !(c.fd.tier === "A2" && !c.fd.l1); }
  function advanceTo(target) {
    if (target <= S.T) return;
    var evs = C.EVENTS.filter(function (e) { return e.at > S.T && e.at <= target; });
    S.T = target;
    evs.forEach(runEvent);
    render();
  }
  function runEvent(e) {
    if (e.c && covered(e.c)) return; // Front Desk answers these guests itself.
    if (e.kind === "chase") {
      var sentAt = S.sentAt[e.c];
      var ok = sentAt != null && sentAt <= e.at && (e.after == null || sentAt >= e.after);
      if (ok) { S.avoided++; toast("Chase avoided · " + hm(e.at), S.cases[e.c].name + " already has a plan and a time for the next update."); }
      else {
        S.chases++;
        var c = S.cases[e.c];
        c.threads[e.th].msgs.push({ t: hm(e.at), who: "guest", text: e.text, isNew: true });
        c.score += 4; S.newMsg[e.c] = (S.newMsg[e.c] || 0) + 1; S.flash[e.c] = true;
        S.sent[e.c] = false;
        toast("Guest is chasing · " + hm(e.at), c.name + ': "' + e.text.slice(0, 70) + (e.text.length > 70 ? '…"' : '"'));
      }
    } else if (e.kind === "patch") PATCH[e.fn]();
    else if (e.kind === "handover") { S.agent = "Tomás"; if (S.tour == null) openHandover(); else toast("15:00 · Shift change", "Sous wrote the handover for Tomás. Open it from the top bar."); }
  }
  var PATCH = {
    dario: function () {
      var c = S.cases.top7; c.vars.cleanStart = 720; c.vars.until = 720;
      c.banner = { k: "update", title: "10:20 · Sauber & Co: Dario can start Top 7 only at 12:00", text: "Sous recalculated the day: cleaning starts at 12:00, so the Hoffmann family can stay until 12:00 at no cost. With Mirela the flat is ready at about 13:30." };
      if (S.sent.top7) {
        S.sent.top7 = false;
        c.drafts = [
          { to: "Markus Hoffmann", lang: "DE", s: [{ t: "Gute Nachricht: Sie können sogar bis 12:00 Uhr bleiben, ohne Aufpreis. Ihr Türcode gilt bis dahin.", en: "Good news: you can even stay until 12:00 at no extra cost. Your door code works until then.", src: ["partner update 10:20"], req: "extend" }] },
          { to: "Emma Berger", lang: "DE", s: [{ t: "Kurzes Update: Die Reinigung beginnt erst um 12:00 Uhr. Die Wohnung ist ab ca. {ready} Uhr fertig, ich schreibe Ihnen, sobald sie bereit ist.", en: "Quick update: cleaning only starts at 12:00. The flat will be ready from about {ready}; I'll write as soon as it is.", src: ["partner update 10:20"], p: { o: "Lena", d: "{ready}", key: "upd2", c: true } }] }
        ];
      }
      c.score = 99; S.flash.top7 = true;
      toast("10:20 · Partner update", "Sauber & Co: Dario can start only at 12:00. Sous re-planned Top 7.");
    },
    outage: function () {
      var c = S.cases.henrik; c.vars.provider = 1;
      c.banner = { k: "update", title: "10:50 · Provider status: fiber outage in 12047, fix expected 13:00", text: "It's the line, as Sous said. The next update to Henrik now carries the ETA." };
      c.brief.tried = "Restarted the FRITZ!Box; the Internet light stays off. 10:50: the provider confirms a fiber outage in 12047, expected fix 13:00.";
      if (S.sent.henrik) { S.sent.henrik = false; c.drafts = [{ to: "Henrik Lund", lang: "EN", s: [{ t: "{providerText}", src: ["provider status 10:50"], p: { o: "Lena", d: "13:15", key: "upd2", c: true } }] }]; }
      S.flash.henrik = true;
    },
    callIn: function () {
      var c = S.cases.anna;
      c.banner = { k: "call", title: "11:40 · Haustechnik Kowalczyk is calling back", text: "Open the live call. Sous listens, prompts you, and turns the offer into a card.", callBtn: true };
      c.score = 99; S.flash.anna = true;
      toast("11:40 · Incoming call", "Kowalczyk is calling about Loft 31. Open Anna's case to join with Sous.");
    },
    callDone: function () {
      var c = S.cases.anna;
      c.banner = { k: "update", title: "Call summary · 11:46", text: "Kowalczyk comes today at 16:00 (weekend rate: 180 € call-out + hours). He'll try to bring a spare electrode. Approved by Sophie because the owner wasn't reached. Task sent to Layer 3, verified by the technician's note and Anna's confirmation." };
      var call = c.move.find(function (a) { return a.id === "call"; }); call.t = "Kowalczyk today 16:00 · approved by Sophie"; call.done = true;
      S.sent.anna = false;
      c.drafts = [{ to: "Anna Zielińska", lang: "EN", s: [
        { t: "Hi Anna, good news: our heating technician is coming today at 16:00.", src: ["call 11:40", "approval 11:44"] },
        { t: "Sophie's two extra heaters arrive by 13:00, so the bedroom gets one too.", req: "heaters", p: { o: "Sophie", d: "13:00", key: "heaters", c: false }, softT: "Sophie's two extra heaters arrive early this afternoon." },
        { t: "If he can't fix it today, we'll arrange a warm place for you to sleep tonight.", req: "hotel", p: { o: "Lena", d: "17:00", key: "hotel", c: true } },
        { t: "I'll check in with you after his visit, around 17:00.", p: { o: "{owner17}", d: "17:00", key: "upd3", c: true } }
      ] }];
      c.checks = [
        { key: "heaters", kind: "confirm", st: "warn", t: "'by 13:00' depends on Sophie. She hasn't confirmed yet.", okT: "Sophie confirmed: heaters by 13:00.", who: "Sophie" },
        { key: "owner17", kind: "apply", st: "warn", t: "17:00 is after your shift (ends 15:00). Who owns this promise?", okT: "Assigned to Tomás. It's in the 15:00 handover.", fix: "Assign to Tomás" },
        { kind: "static", st: "ok", t: "Technician time is confirmed (call 11:40), so it may go out." },
        { kind: "static", st: "ok", t: "Doesn't promise the boiler will be fixed today." }
      ];
      S.call = null;
    },
    part: function () {
      var c = S.cases.anna;
      c.banner = { k: "broke", title: "16:45 · Technician note: ignition electrode broken, part arrives Monday. No safe temporary fix.", text: "The plan broke. No fix before Mon 08:00 (about 39 h). Gate: toddler + no fix within 12 h → hotel. Sous drafted it before Anna writes." };
      c.threads[0].msgs.push({ t: "16:45", who: "bot", name: "Technician note · Kowalczyk", text: "Zündelektrode diesmal defekt, Teil kommt Montag. Keine sichere Zwischenlösung." });
      c.move = [
        { id: "hotel2", t: "Book a family hotel room for Saturday and Sunday nights, Arbio pays", owner: "Tomás", ok: 1, gate: "Probably above your limit → Sophie (on call) approves", on: true },
        { id: "mon", t: "Kowalczyk Mon 08:00 with the part · verify before Hannah arrives Tue 15:00", owner: "Sophie → Jonas", ok: 1, due: "Mon 08:00", on: true },
        { id: "comp", t: "Compensation: Guest Experience contacts Anna Monday by 12:00 (tracked commitment)", owner: "Guest Experience", ok: 0, due: "Mon 12:00", on: true },
        { id: "move2", t: "Move the family to another flat", dis: true, why: "No free family flat with working heating in Berlin." }
      ];
      S.on.anna = { hotel2: true, mon: true, comp: true };
      c.drafts = [{ to: "Anna Zielińska", lang: "EN", s: [
        { t: "Hi Anna, it's Tomás. The technician found a broken part that only arrives on Monday, and there's no safe temporary fix. I'm really sorry.", src: ["technician note 16:45"] },
        { t: "We don't want you to spend more nights in the cold, so we're booking a family room in a hotel nearby for tonight and tomorrow, paid by us.", req: "hotel2", p: { o: "Tomás", d: "17:30", key: "hotel2", c: false } },
        { t: "I'll send you the hotel name and address by 17:30.", req: "hotel2", p: { o: "Tomás", d: "17:30", key: "upd4", c: true } },
        { t: "The repair is booked for Monday at 08:00.", req: "mon", src: ["Layer 3 task"] },
        { t: "Our Guest Experience team will contact you about compensation on Monday by 12:00.", req: "comp", p: { o: "Guest Experience", d: "Mon 12:00", key: "comp", c: true } }
      ] }];
      c.checks = [
        { key: "hotel2", kind: "confirm", st: "warn", t: "The hotel is probably above your limit. Sophie (on call) needs to approve.", okT: "Sophie approved the hotel (2 nights).", who: "Sophie" },
        { kind: "static", st: "ok", t: "The compensation promise is tracked: Guest Experience · Mon 12:00. (Owen's lesson.)" },
        { kind: "static", st: "ok", t: "Next update: 17:30." }
      ];
      S.sent.anna = false; c.score = 100; S.flash.anna = true; if (S.sel !== "live") S.sel = "anna";
      toast("16:45 · The plan broke", "Part only on Monday. Sous re-planned Anna's case and drafted the hotel message.");
    }
  };

  /* ---------- actions on Sous cases ---------- */
  function send(cid) {
    var c = S.cases[cid], promised = 0;
    c.drafts.forEach(function (d) {
      var ss = sentencesOf(c, d);
      var text = ss.map(function (s) { return s.t; }).join(" ");
      var first = d.to.split(" ")[0];
      var th = c.threads.find(function (t) { return t.title.indexOf(first) === 0; }) || c.threads[0];
      th.msgs.push({ t: hm(S.T), who: "agent", name: S.agent === "Lena" ? "Lena Hartmann" : "Tomás Ribeiro", text: text, isSent: true });
      ss.forEach(function (s) {
        if (!s.p) return; promised++;
        S.promises.push({ id: cid + ":" + s.p.key + ":" + S.T, g: first, o: s.p.o, text: s.en || s.t, made: hm(S.T), due: s.p.d, st: s.p.c ? "ok" : "unconfirmed", c: cid });
      });
    });
    var actions = c.move.filter(function (a) { return !a.dis && S.on[cid][a.id]; }).length;
    S.promises.forEach(function (p) { if (p.c === cid && p.st === "notime") p.st = "replaced"; if (p.c === cid && p.st === "overdue") p.st = "kept late"; });
    S.sent[cid] = true; S.sentAt[cid] = S.T; S.newMsg[cid] = 0;
    var firstRsv = c.threadDefs && c.threadDefs[0] && c.threadDefs[0].rsv;
    var fullBody = c.drafts.map(function (d) { return sentencesOf(c, d).map(function (s) { return s.t; }).join(" "); }).join("\n\n");
    if (window.FDL3) {
      window.FDL3.sendAction({
        kind: "send_plan",
        actor: S.agent === "Lena" ? "Lena Hartmann" : "Tomás Ribeiro",
        caseId: cid,
        reservationResourceId: firstRsv || undefined,
        messageBody: fullBody
      });
    }
    toast("Sent & synced to Layer 3 · " + hm(S.T), promised + " promise" + (promised === 1 ? "" : "s") + " tracked · " + actions + " action" + (actions === 1 ? "" : "s") + " dispatched to Layer 3 Ops Brain");
    if (S.tour == null) { var next = visibleQueue().find(function (x) { return x.id !== cid; }); if (next) S.sel = next.id; }
    render();
  }
  function fixAction(a, id) {
    if (a === "confirm") {
      S.pending[id] = true; render();
      setTimeout(function () { S.pending[id] = false; S.confirmed[id] = true; toast("Confirmed", "Reply received. The promise is now backed."); render(); }, reduced ? 50 : 1300);
      return;
    }
    if (a === "soften") S.soft[id] = true;
    if (a === "apply") {
      S.applied[id] = true;
      if (window.FDL3 && /:kbfix$/.test(id)) {
        window.FDL3.sendAction({
          kind: "patch_kb",
          actor: S.agent === "Lena" ? "Lena Hartmann" : "Tomás Ribeiro",
          knowledgeResourceId: "kne-4ce8284acf81"
        }).then(function (r) {
          if (r && r.syncedToLayer3) toast("Layer 3 KB Self-Healed", "Outdated Vodafone note patched in SQLite + MongoDB Vector Store.");
        });
      }
    }
    if (a === "remove") S.removed[id] = true;
    render();
  }

  /* ---------- live link (Layer 1 → Sous) ---------- */
  function liveConnected() { return !!(S.live && Date.now() - S.liveSeen < 30000); }
  function openLiveHandover(L) {
    var hs = (L && L.handovers) || [];
    for (var j = hs.length - 1; j >= 0; j--) {
      var h = hs[j], key = L.scenarioId + ":" + h.i + ":" + h.at;
      if (S.replied[key]) continue;
      var answered = L.chat.some(function (m) { return m.from === "human" && (m.day + m.at) >= (h.day + h.at); });
      if (!answered) return Object.assign({ key: key }, h);
    }
    return null;
  }
  function liveNeeds(L) {
    if (!L) return null;
    if (L.pending) return { k: "approval", key: "a:" + L.pending.key, t: "Approve: " + L.pending.title };
    var h = openLiveHandover(L);
    if (h) return { k: "reply", key: "h:" + h.key, t: "Guest asked for a person" };
    return null;
  }
  function liveStatus(L) {
    var n = liveNeeds(L);
    if (n) return n.t;
    if (L.choice) return "Guest is choosing" + (L.choice.heldUntil ? " · options held until " + L.choice.heldUntil : "");
    if (L.done) return "Scenario complete";
    if (L.waiting === "guest") return "Waiting for the guest";
    return "Front Desk is handling it";
  }
  function onSnapshot(m) {
    var L = m.data;
    if (S.live && S.live.scenarioId === L.scenarioId && L.log.length < S.liveLogLen) { S.replied = {}; S.approving = {}; } // restarted
    var firstTime = !S.live;
    S.live = L; S.liveSrc = m.from; S.liveSeen = Date.now(); S.liveLogLen = L.log.length;
    if (firstTime && !S.modeTouched) { S.mode = "fd"; toast("Visitor demo connected", "Sous switched to the world with Front Desk. Approvals and handovers from the guest's phone land here live."); }
    if (firstTime && S.sel !== "live" && S.tour == null) S.sel = "live";
    var need = liveNeeds(L);
    var nk = need ? need.key : null;
    if (nk && nk !== S.lastNeed) {
      toast("Front Desk needs you · " + L.guest, need.t);
      S.flash.live = true;
      if (S.tour == null) S.sel = "live";
    }
    S.lastNeed = nk;
    if (L.pending) { /* still waiting */ } else Object.keys(S.approving).forEach(function (k) { if (S.approving[k] && !S.approvedAt[k]) S.approvedAt[k] = L.clock.time; });
    render();
  }
  function approveLive() {
    var L = S.live; if (!L || !L.pending) return;
    var who = String(L.pending.approver || "").split(" · ")[0] || "Lena Hartmann";
    S.approving[L.pending.key] = { title: L.pending.title, sc: L.scenarioId };
    BUS.post("sous.approve", { key: L.pending.key, who: who, to: S.liveSrc });
    if (window.FDL3) {
      window.FDL3.sendAction({
        kind: "approve",
        actor: who,
        approvalKey: L.pending.key,
        reservationResourceId: L.rsv
      });
    }
    toast("Approved in one click · L3 synced", L.pending.title + " · Front Desk tells " + L.guest.split(" ")[0] + " right away.");
    render();
  }
  function replyLive() {
    var L = S.live, h = openLiveHandover(L); if (!L || !h) return;
    var box = $("#hoText"); var text = box ? box.value.trim() : "";
    if (!text) return;
    S.replied[h.key] = true;
    var who = S.agent === "Lena" ? "Lena Hartmann" : "Tomás Ribeiro";
    BUS.post("sous.reply", { text: text, who: who, to: S.liveSrc });
    if (window.FDL3) {
      window.FDL3.sendAction({
        kind: "send_plan",
        actor: who,
        reservationResourceId: L.rsv,
        messageBody: text
      });
    }
    toast("Sent to the guest's phone · L3 synced", "Your reply appears in " + L.guest.split(" ")[0] + "'s Front Desk chat, signed with your name.");
    render();
  }
  function handoverDraft(L, h) {
    var first = L.guest.split(" ")[0], me = S.agent === "Lena" ? "Lena" : "Tomás";
    if (L.lang === "de") return "Hallo " + first + ", hier ist " + me + " aus dem Gäste-Team von Arbio. Ich habe Ihr Gespräch mit unserer Rezeption gelesen, Sie müssen nichts wiederholen. Ich kümmere mich jetzt persönlich darum und melde mich innerhalb von 15 Minuten mit einer Lösung.";
    var line = /refund/i.test(h.detail) ? "About your refund: I'm checking it now, and you'll have a clear answer from me within 15 minutes." : "I'm taking this over personally. Tell me what would help most right now, and I'll sort it within 15 minutes.";
    return "Hi " + first + ", this is " + me + " from Arbio's guest team. I've read your whole conversation with our Front Desk, so you don't need to repeat anything. " + line;
  }
  function loadInVisitor(l1) {
    if (!l1) return;
    BUS.post("sous.load", { id: l1 });
    if (liveConnected()) { S.sel = "live"; toast("Opening in the visitor demo", "The guest's phone now plays this case. Watch Front Desk handle it."); }
    else toast("Visitor demo not open", "Open the visitor demo (top bar) to watch Front Desk handle this case live.");
  }

  /* ---------- board ---------- */
  function boardList() { return Object.keys(S.cases).map(function (k) { return S.cases[k]; }).sort(function (a, b) { return b.score - a.score; }); }
  function promiseRows() { return S.promises.filter(function (p) { return p.st === "overdue" || p.st === "notime" || p.st === "unconfirmed"; }); }
  function fdGroups() {
    var all = boardList().filter(function (c) { return !S.sent[c.id]; });
    return {
      a2: all.filter(function (c) { return c.fd.tier === "A2" && !c.fd.l1; }),
      a3: all.filter(function (c) { return c.fd.tier === "A3"; }),
      handled: boardList().filter(function (c) { return c.fd.tier !== "A3" && !(c.fd.tier === "A2" && !c.fd.l1); })
    };
  }
  function visibleQueue() {
    var all = boardList().filter(function (c) { return !S.sent[c.id]; });
    if (S.mode !== "fd") return all;
    var g = fdGroups(); return g.a2.concat(g.a3);
  }
  function renderBoard() {
    var col = $("#colBoard"), sc = col.scrollTop;
    var h = '<div class="col-head"><h2>Shift Board</h2><div class="seg" role="group" aria-label="Sort"><button data-sort="sous" aria-pressed="' + (S.sort === "sous") + '">By consequence</button><button data-sort="arrival" aria-pressed="' + (S.sort === "arrival") + '">By arrival</button></div></div>';
    if (S.sort === "arrival") {
      h += '<div class="sec"><span>Inbox · oldest first</span><span>' + C.ARRIVAL.length + "</span></div>";
      C.ARRIVAL.forEach(function (r, i) {
        h += '<button class="row enter" style="animation-delay:' + i * 25 + 'ms" data-sel="' + r.c + '" aria-current="' + (S.sel === r.c) + '"><span class="nm">' + esc(r.n) + '</span><span class="mono" style="color:var(--ink-3);font-size:12px">' + r.t + '</span><span class="sub">' + esc(r.prev) + '</span><span class="meta"><span class="pill lang">' + r.lang + "</span></span></button>";
      });
      h += '<div class="empty">Carlos, Daniel and Rhys are not here: the bot answered them, so they look closed.</div>';
    } else if (S.mode === "fd") {
      var g = fdGroups();
      h += '<div class="sec"><span>Live · visitor demo</span><span>' + (liveConnected() ? "linked" : "not open") + "</span></div>";
      if (S.live) h += liveRowHtml(S.live);
      else h += '<div class="empty">Open the <a href="index.html" target="arbio-visitor">visitor demo</a> next to this window. Whatever Front Desk can\'t decide alone lands here live.</div>';
      h += '<div class="sec"><span>Front Desk waits on you · A2</span><span>' + g.a2.length + "</span></div>";
      g.a2.forEach(function (c, i) { h += fdRowHtml(c, "A2 · approve", "lime", i); });
      h += '<div class="sec"><span>Handed to a person · A3</span><span>' + g.a3.length + "</span></div>";
      g.a3.forEach(function (c, i) { h += fdRowHtml(c, "A3 · yours", "ink", i); });
      h += promisesHtml();
      h += '<div class="sec"><span>Front Desk handled alone</span><span>' + g.handled.length + "</span></div>";
      g.handled.forEach(function (c) {
        var isLive = S.live && C.L1_TO_CASE[S.live.scenarioId] === c.id;
        h += '<button class="row dim" data-fd="' + c.id + '" aria-current="' + (S.sel === c.id) + '"><span class="nm">' + esc(c.name) + '</span><span class="pill ' + (c.fd.tier === "A2" ? "warn" : "ok") + '">' + c.fd.tier + '</span><span class="sub">' + esc(c.fd.note) + '</span><span class="meta"><span class="tag">' + (c.fd.l1 ? (isLive ? "● playing in the visitor demo" : "▶ play it in the visitor demo") : "done by Front Desk") + "</span></span></button>";
      });
      h += waitingHtml();
    } else {
      var all = boardList();
      var now = all.filter(function (c) { return c.section === "now" && !S.sent[c.id]; });
      var hid = all.filter(function (c) { return c.section === "hidden" && !S.sent[c.id]; });
      h += '<div class="sec"><span>Now</span><span>' + now.length + "</span></div>";
      now.forEach(function (c, i) { h += rowHtml(c, i); });
      h += '<div class="sec"><span>Hidden risks · the bot said…</span><span>' + hid.length + "</span></div>";
      hid.forEach(function (c, i) { h += rowHtml(c, i + now.length); });
      if (!hid.length) h += '<div class="empty">No hidden risks open.</div>';
      h += promisesHtml();
      h += waitingHtml();
    }
    col.innerHTML = h;
    col.scrollTop = sc;
  }
  function promisesHtml() {
    var pr = promiseRows();
    var h = '<div class="sec"><span>Promises needing attention</span><span>' + pr.length + "</span></div>";
    pr.forEach(function (p) {
      var pill = p.st === "overdue" ? '<span class="pill urgent">overdue</span>' : p.st === "notime" ? '<span class="pill warn">no time</span>' : '<span class="pill warn">unconfirmed</span>';
      h += '<button class="row" data-sel="' + p.c + '"><span class="nm">' + esc(p.g) + " · " + esc(p.o) + "</span>" + pill + '<span class="sub">"' + esc(p.text) + '"' + (p.due ? " · due " + esc(p.due) : "") + "</span></button>";
    });
    if (!pr.length) h += '<div class="empty">Every promise has an owner, a time and a confirmation.</div>';
    return h;
  }
  function waitingHtml() {
    var done = boardList().filter(function (c) { return S.sent[c.id]; });
    var h = '<div class="sec"><span>Waiting on others</span><span>' + done.length + "</span></div>";
    done.forEach(function (c) {
      var np = S.promises.filter(function (p) { return p.c === c.id && (p.st === "ok" || p.st === "unconfirmed"); }).slice(-1)[0];
      h += '<button class="row" data-sel="' + c.id + '" aria-current="' + (S.sel === c.id) + '"><span class="nm">' + esc(c.name) + '</span><span class="pill ok">' + I.ok + "plan sent</span>" + '<span class="sub">' + (np ? "next: " + esc(np.o) + " · " + esc(np.due) : "ball with the guest") + "</span></button>";
    });
    if (!done.length) h += '<div class="empty">Sent cases move here with the next promise due.</div>';
    return h;
  }
  function rowHtml(c, i) {
    var nw = S.newMsg[c.id] ? '<span class="badge-new">' + S.newMsg[c.id] + " new</span>" : "";
    return '<button class="row' + (S.flash[c.id] ? " flash" : "") + '" data-sel="' + c.id + '" aria-current="' + (S.sel === c.id) + '">' +
      '<span class="nm">' + esc(c.name) + '</span><span class="pill ' + c.sev + '">' + SEV[c.sev] + "</span>" +
      '<span class="sub">' + esc(c.sub) + "</span>" +
      '<span class="meta"><span class="tag dl">' + I.clock + esc(c.next) + '</span><span class="pill lang">' + esc(c.lang) + "</span>" + nw + "</span>" +
      '<span class="meta"><span class="tag">≈ ' + esc(c.effort) + '</span><span class="tag">waiting ' + dur(Math.max(0, S.T - c.since)) + '</span><span class="tag">' + esc(c.tagline) + "</span></span>" +
      '<span class="why">' + c.reasons.map(esc).join("<br>") + "</span></button>";
  }
  function fdRowHtml(c, label, cls) {
    var nw = S.newMsg[c.id] ? '<span class="badge-new">' + S.newMsg[c.id] + " new</span>" : "";
    return '<button class="row' + (S.flash[c.id] ? " flash" : "") + '" data-sel="' + c.id + '" aria-current="' + (S.sel === c.id) + '">' +
      '<span class="nm">' + esc(c.name) + '</span><span class="pill ' + cls + '">' + esc(label) + "</span>" +
      '<span class="sub">' + esc(c.fd.ask || c.sub) + "</span>" +
      '<span class="meta"><span class="tag dl">' + I.clock + "Guest was told: " + esc(c.fd.told || "") + '</span><span class="pill lang">' + esc(c.lang) + "</span>" + nw + "</span>" +
      '<span class="why">' + c.reasons.map(esc).join("<br>") + "</span></button>";
  }
  function liveRowHtml(L) {
    var need = liveNeeds(L);
    return '<button class="row live' + (need ? " needs" : "") + (S.flash.live ? " flash" : "") + '" data-sel="live" aria-current="' + (S.sel === "live") + '">' +
      '<span class="nm">' + esc(L.guest) + '</span><span class="pill ' + (need ? "urgent" : "ok") + '">' + (need ? "Needs you" : "Front Desk") + "</span>" +
      '<span class="sub">' + esc(L.unit) + " · " + esc(L.situation) + " · " + esc(L.title) + "</span>" +
      '<span class="meta"><span class="tag dl">' + I.clock + esc(L.clock.time) + '</span><span class="tag">' + esc(liveStatus(L)) + "</span></span></button>";
  }

  /* ---------- conversation column ---------- */
  function renderConv() {
    var col = $("#colConv"), sc = col.scrollTop;
    if (S.sel === "live") { col.innerHTML = S.live ? liveConvHtml(S.live) : '<div class="empty">The visitor demo is not open.</div>'; col.scrollTop = col.scrollHeight; return; }
    var c = S.cases[S.sel];
    var h = '<div class="case-head"><h1>' + esc(c.title) + '</h1><div class="meta">' + c.meta.map(function (m) { return "<span>" + esc(m) + "</span>"; }).join("") + "</div></div>";
    if (S.mode === "fd" && c.fd && S.sort === "sous") {
      var fdText = c.fd.tier === "A1" ? "With Front Desk this guest is answered without a person: " + c.fd.note + "." : c.fd.tier === "A2" ? "Front Desk asked for your approval: " + (c.fd.ask || c.fd.note) + ". The guest was told: " + (c.fd.told || "an answer soon") + "." : "Front Desk handed this to a person: " + c.fd.ask + ". The guest was told: " + c.fd.told + ".";
      h += '<div class="banner update"><b>With Front Desk · ' + c.fd.tier + "</b><p>" + esc(fdText) + "</p>" + (c.fd.l1 ? '<div><button class="btn small primary" data-l1="' + c.fd.l1 + '">▶ Play it in the visitor demo</button></div>' : "") + "</div>";
    }
    if (c.banner && S.sort === "sous") {
      h += '<div class="banner ' + c.banner.k + '"><b>' + esc(c.banner.title) + "</b><p>" + esc(c.banner.text) + "</p>" +
        (c.banner.callBtn && !S.call ? '<div><button class="btn primary small" data-call="start">' + I.phone + " Join the call with Sous</button></div>" : "") + "</div>";
    }
    if (c.id === "top7" && S.sort === "sous") h += timelineHtml();
    c.threads.forEach(function (th) {
      h += '<div class="thread"><h3>' + esc(th.title) + "</h3>";
      th.msgs.forEach(function (m) {
        if (m.d) h += '<div class="daysep">' + esc(m.d) + "</div>";
        var cls = m.who === "bot" ? "bot" : m.who === "agent" ? "agent" : "guest";
        var who = m.who === "bot" ? (m.name || "Auto-reply") : m.who === "agent" ? m.name : (m.name || "Guest");
        h += '<div class="msg ' + cls + (m.isNew ? " new" : "") + (m.isSent ? " sent" : "") + '"><span class="who">' + esc(who) + ' · <span class="mono">' + esc(m.t) + "</span></span>" +
          '<div class="bubble">' + esc(m.text) + "</div>";
        if (m.flag && S.sort === "sous") h += '<div class="flag ' + m.flag.k + '">' + (m.flag.k === "bad" ? I.block : I.warn) + "<span>" + esc(m.flag.t) + "</span></div>";
        h += "</div>";
      });
      h += "</div>";
    });
    col.innerHTML = h;
    col.scrollTop = sc;
  }
  function timelineHtml() {
    var c = S.cases.top7, v = top7Vars(), a = 8 * 60, b = 16 * 60;
    var pos = function (m) { return ((m - a) / (b - a)) * 100; };
    var start = c.vars.cleanStart, end = start + (S.on.top7.mirela ? 90 : 180);
    var bar = function (cls, x1, x2, label) { return '<div class="tl-bar ' + cls + '" style="left:' + pos(x1) + "%;width:" + (pos(x2) - pos(x1)) + '%">' + esc(label) + "</div>"; };
    var nowL = '<div class="tl-now" style="left:' + pos(Math.min(Math.max(S.T, a), b)) + '%"></div>';
    return '<div class="tl"><div class="tl-title"><span>Top 7 today, on one line</span><span class="mono" style="color:var(--ink-3)">ready ≈ ' + v.ready + "</span></div>" +
      '<div class="tl-row"><span>Hoffmann</span><div class="tl-track">' + bar("ghost", c.vars.until, 13 * 60, "asked: 13:00") + bar("stay", a, c.vars.until, "stays until " + v.until) + nowL + "</div></div>" +
      '<div class="tl-row"><span>Cleaning</span><div class="tl-track">' + bar("clean", start, end, S.on.top7.mirela ? "Dario + Mirela" : "Dario · 3 h") + nowL + "</div></div>" +
      '<div class="tl-row"><span>Berger</span><div class="tl-track">' + bar("ghost", 9 * 60, 10 * 60, "asked 09:00") + bar("arr", end, b, "in from " + hm(end)) + nowL + "</div></div>" +
      '<div class="tl-axis"><span></span><div><span>08</span><span>10</span><span>12</span><span>14</span><span>16</span></div></div></div>';
  }
  function liveConvHtml(L) {
    var h = '<div class="case-head"><h1>' + esc(L.title) + '</h1><div class="meta"><span>' + esc(L.guest) + "</span><span>" + esc(L.unit) + "</span><span>" + esc(L.situation) + '</span><span class="mono">' + esc(DATA.fmtDate(L.clock.day)) + " · " + esc(L.clock.time) + "</span><span>Front Desk AI is answering (Layer 1)</span></div></div>";
    var need = liveNeeds(L);
    if (need && need.k === "approval") h += '<div class="banner call"><b>Front Desk is waiting for an approval</b><p>' + esc(L.pending.title) + ". The guest was told: “" + esc(L.pending.told) + "”. Approve it in the Sous panel.</p></div>";
    else if (need && need.k === "reply") h += '<div class="banner broke"><b>' + esc(L.guest.split(" ")[0]) + " asked for a person</b><p>Front Desk promised a reply from the guest team. Answer in the Sous panel; it appears on the guest's phone, signed with your name.</p></div>";
    var items = [];
    L.chat.forEach(function (m, i) { items.push({ k: "m", day: m.day, at: m.at, o: 1, i: i, m: m }); });
    (L.events || []).forEach(function (e, i) { items.push({ k: "e", day: e.day, at: e.at, o: 0, i: i, e: e }); });
    items.sort(function (a, b) { var x = (a.day || "") + (a.at || ""), y = (b.day || "") + (b.at || ""); return x < y ? -1 : x > y ? 1 : a.o - b.o || a.i - b.i; });
    h += '<div class="thread"><h3>' + esc(L.guest) + " · Arbio Front Desk chat · live</h3>";
    var lastDay = "";
    items.forEach(function (it) {
      if (it.day && it.day !== lastDay) { h += '<div class="daysep">' + esc(DATA.fmtDate(it.day)) + "</div>"; lastDay = it.day; }
      if (it.k === "e") { h += '<div class="evrow"><span class="mono">' + esc(it.at) + "</span><span><b>" + esc(it.e.label) + "</b> · " + esc(it.e.text) + "</span></div>"; return; }
      var m = it.m;
      var cls = m.from === "guest" ? "guest" : m.from === "human" ? "human" : m.from === "system" ? "sys" : "ai";
      var who = m.from === "guest" ? L.guest : m.from === "human" ? m.who : m.from === "system" ? "System" : "Front Desk AI";
      var body = m.photo ? "[photo: " + m.photo + "]" + (m.text ? "\n" + m.text : "") : m.text;
      h += '<div class="msg ' + cls + '"><span class="who">' + esc(who) + ' · <span class="mono">' + esc(m.at) + "</span></span><div class=\"bubble\">" + esc(body) + "</div>" + (m.nx ? '<span class="nx">Next · ' + esc(m.nx) + "</span>" : "") + "</div>";
    });
    if (!items.length) h += '<div class="empty">Nothing yet. Press Next in the visitor demo.</div>';
    return h + "</div>";
  }

  /* ---------- Sous panel ---------- */
  function renderSous() {
    var col = $("#colSous"), sc = col.scrollTop;
    if (S.sel === "live") { col.innerHTML = S.live ? liveSousHtml(S.live) : '<div class="empty">The visitor demo is not open.</div>'; col.scrollTop = sc; return; }
    var c = S.cases[S.sel];
    if (S.sort === "arrival") {
      col.innerHTML = '<div class="col-head"><h2>Reply</h2></div><div class="today"><p style="margin:0">This is the job today: an inbox and a text box. To answer this guest well, Lena opens:</p>' +
        "<ul><li>the reservation</li><li>the unit, building and property</li><li>equipment status</li><li>knowledge entries</li><li>the cleaning plan</li><li>the lock system</li><li>the ops mailbox</li><li>the people list</li></ul>" +
        '<label for="plain" style="font-size:12px">Your reply</label><textarea id="plain" placeholder="Hi, we are checking what is going on and will come back to you."></textarea>' +
        '<button class="btn primary" data-sort="sous">Switch on Sous</button></div>';
      return;
    }
    if (S.call && c.id === "anna") { col.innerHTML = callHtml(); var tr = $(".tr", col); if (tr) tr.scrollTop = tr.scrollHeight; return; }
    var h = '<div class="sous"><div class="col-head"><h2>Sous</h2><span style="font-size:12px;color:var(--ink-3)">case prepared ' + (S.T >= 1005 && c.id === "anna" ? "16:45" : "on handover") + "</span></div>";
    h += briefHtml(c);
    if (c.comp) h += compHtml();
    h += '<div class="blk" id="blkMove"><h3>The Move<span class="r">untick to change the draft</span></h3>';
    var v = vars(c);
    c.move.forEach(function (a) {
      var id = "a-" + c.id + "-" + a.id;
      if (a.dis) { h += '<div class="act dis"><input type="checkbox" disabled id="' + id + '"><label for="' + id + '">' + esc(fill(a.t, v)) + '</label><span class="why2">' + esc(a.why) + "</span></div>"; return; }
      var owner = a.owner ? '<span><i class="dot ' + (a.ok === 1 ? "on" : a.ok === 0 ? "off" : "unk") + '"></i>' + esc(a.owner) + "</span>" : "";
      h += '<div class="act' + (a.done ? " done" : "") + '"><input type="checkbox" id="' + id + '" data-act="' + a.id + '"' + (S.on[c.id][a.id] ? " checked" : "") + (a.done ? " disabled" : "") + '><label for="' + id + '">' + (a.done ? I.ok + " " : "") + esc(fill(a.t, v)) + "</label>" +
        '<span class="who">' + owner + (a.due ? "<span>" + I.clock + esc(a.due) + "</span>" : "") + "</span>" + (a.gate ? '<span class="gate">' + esc(a.gate) + "</span>" : "") + "</div>";
    });
    h += "</div>";
    h += '<div class="blk" id="blkDraft"><h3>Draft<span class="r">written from the plan</span></h3>';
    if (S.sent[c.id]) h += '<div class="sent-note">' + I.ok + " Sent at " + hm(S.sentAt[c.id]) + ". New events will prepare the next update here.</div>";
    else c.drafts.forEach(function (d) {
      var ss = sentencesOf(c, d);
      h += '<div class="draft"><div class="draft-h"><b>To ' + esc(d.to) + '</b><span class="pill lang">' + d.lang + "</span>" + (d.lang !== "EN" ? "<span>English shown below each sentence</span>" : "") + '</div><div class="draft-b">';
      ss.forEach(function (s) {
        var key = c.id + "|" + d.to + "|" + s.i, changed = S._prevText[key] != null && S._prevText[key] !== s.t;
        S._nextText[key] = s.t;
        h += '<div class="s' + (changed ? " changed" : "") + '"><span class="tx">' + esc(s.t) + "</span>" + (d.lang !== "EN" && s.en ? '<span class="en">' + esc(s.en) + "</span>" : "") +
          '<span class="chips">' + s.src.map(function (x) { return '<span class="src" title="Source">' + I.src + esc(x) + "</span>"; }).join("") +
          (s.p ? '<span class="pchip' + (s.p.c ? "" : " unc") + '">' + I.user + esc(s.p.o) + " · " + esc(s.p.d) + (s.p.c ? "" : " · not confirmed") + "</span>" : "") + "</span></div>";
      });
      h += "</div></div>";
    });
    h += "</div>";
    var ch = S.sent[c.id] ? [] : checksOf(c);
    if (!S.sent[c.id]) {
      h += '<div class="blk" id="blkCheck"><h3>Pre-send check</h3>';
      ch.forEach(function (k) {
        var icon = k.st === "ok" ? I.ok : k.st === "warn" ? I.warn : k.st === "block" ? I.block : I.info;
        h += '<div class="check ' + k.st + '">' + icon + "<span>" + esc(k.t) + "</span>" + (k.fx ? '<span class="fx">' + k.fx.map(function (f) { return '<button class="btn small" data-fx="' + f.a + '" data-id="' + f.id + '">' + esc(f.l) + "</button>"; }).join("") + "</span>" : "") + "</div>";
      });
      h += "</div>";
    }
    if (S.rule && c.id === "owen") h += '<div class="blk"><div class="rule"><b>Rule candidate saved</b><br>' + esc(S.rule) + "</div></div>";
    var warns = ch.filter(function (k) { return k.st === "warn"; }).length;
    if (!S.sent[c.id]) h += '<div class="sendbar"><span class="hint"><kbd>J</kbd>/<kbd>K</kbd> next case · <kbd>Ctrl</kbd>+<kbd>Enter</kbd> send</span><button class="btn primary" data-send="' + c.id + '">' + (warns ? "Send with " + warns + " warning" + (warns > 1 ? "s" : "") : "Send " + (c.drafts.length > 1 ? c.drafts.length + " messages" : "")) + "</button></div>";
    h += "</div>";
    col.innerHTML = h;
    col.scrollTop = sc;
  }
  function briefHtml(c, title) {
    var b = c.brief;
    return '<div class="blk brief" id="blkBrief"><h3>' + (title || "Brief") + '<span class="r"><span class="pill ' + c.sev + '">' + SEV[c.sev] + "</span></span></h3>" +
      '<p><span class="lbl">What is going on</span>' + esc(b.what) + "</p>" +
      '<p><span class="lbl">Tried so far</span>' + esc(b.tried) + "</p>" +
      '<p class="diff"><span class="lbl">What is different about this case</span>' + esc(b.diff) + "</p>" +
      '<div class="facts">' + b.facts.map(function (f) { return '<span class="src" tabindex="0" title="' + esc(f.s) + '">' + I.src + esc(f.l) + "</span>"; }).join("") + "</div>" +
      (b.conflict ? '<div class="conflict">' + I.block + "<span><b>Conflict.</b> " + esc(b.conflict) + "</span></div>" : "") +
      '<div class="reach">' + b.reach.map(function (k) { var p = P[k]; return '<span><i class="dot ' + (p.ok === 1 ? "on" : p.ok === 0 ? "off" : "unk") + '"></i>' + esc(p.n) + ' <span style="color:var(--ink-3)">' + esc(p.r) + "</span></span>"; }).join("") + "</div></div>";
  }
  function precedentsHtml() {
    var rows = [["Lucas · dirty on arrival", 20 / 585 * 100, "20 €", ""], ["Lisa · mould, 4 nights", 15, "15 %", ""], ["Nina · wifi, 1 day", 20.7, "1 night", ""], ["Sous band · Owen", 121 / 585 * 100, "121 €", "sug"], ["Owen asks", 40, "234 €", "ask"]];
    return '<div class="prec">' + rows.map(function (r) { return "<span>" + esc(r[0]) + '</span><span class="bar ' + r[3] + '"><i style="width:' + Math.min(100, r[1] * 2) + '%"></i></span><span class="mono" style="text-align:right">' + r[2] + "</span>"; }).join("") + "</div>";
  }
  function compHtml() {
    var h = '<div class="blk" id="blkComp"><h3>Compensation helper<span class="r">share of the stay</span></h3>' + precedentsHtml() +
      '<p style="margin:0 0 8px;font-size:12px;color:var(--ink-2)">Habitability, 1 night plus half a day waiting, no vulnerable guests → about 1 night. Your limit and the weekend approver are open questions for the mentors.</p>' +
      '<div class="opts" role="group" aria-label="Amount">' +
      '<button class="opt" data-comp="band" aria-pressed="' + (S.comp === "band") + '"><b>121 €</b>1 night · Sous</button>' +
      '<button class="opt" data-comp="plus" aria-pressed="' + (S.comp === "plus") + '"><b>151 €</b>1 night + 30 € goodwill</button>' +
      '<button class="opt" data-comp="ask" aria-pressed="' + (S.comp === "ask") + '"><b>234 €</b>40 %, as asked</button></div>';
    if (S.teach) {
      h += '<div class="teach" id="teach"><p><b>You changed 121 € → ' + (S.comp === "plus" ? "151 €" : "234 €") + ". Why?</b> One tap. It teaches the playbook.</p><div class=\"opts\">" +
        ["We broke a promise to this guest", "The guest asked for more", "Faster to settle", "Other reason"].map(function (r) { return '<button class="opt" data-why="' + esc(r) + '">' + esc(r) + "</button>"; }).join("") + "</div></div>";
    }
    return h + "</div>";
  }
  function liveSousHtml(L) {
    var need = liveNeeds(L);
    var h = '<div class="sous"><div class="col-head"><h2>Sous · live</h2><span style="font-size:12px;color:var(--ink-3)">from the visitor demo · ' + esc(L.clock.time) + "</span></div>";
    h += '<div class="blk" id="blkNeed"><h3>Needs you</h3>';
    if (need && need.k === "approval") {
      var p = L.pending, first = String(p.approver || "").split(" ")[0];
      h += '<div class="need"><span class="k"><span class="pill lime">A2</span> One-click approval · Front Desk is holding</span><h4>' + esc(p.title) + '</h4><span class="row2"><span class="pill ink">' + esc(p.amount || "") + '</span><span class="tag">Approver: ' + esc(p.approver) + "</span></span>" +
        "<p>" + esc(p.detail) + "</p>" + (p.key === "owen-refund" ? precedentsHtml() : "") +
        '<div class="told">The guest was told: <b>“' + esc(p.told) + "”</b></div>" +
        '<div class="row2">' + (S.approving[p.key] ? '<span class="tag">Sending…</span>' : '<button class="btn primary" data-live="approve">Approve' + (first && first !== "Lena" ? " as " + esc(first) + " (on call)" : "") + "</button>") + '<span class="tag">Front Desk tells the guest at once</span></div></div>';
    } else if (need && need.k === "reply") {
      var hnd = openLiveHandover(L), last = L.chat.filter(function (m) { return m.from === "guest"; }).slice(-1)[0];
      if (S.hoDraft[hnd.key] == null) S.hoDraft[hnd.key] = handoverDraft(L, hnd);
      h += '<div class="need reply"><span class="k"><span class="pill urgent">A3</span> Handover · ' + esc(hnd.at) + "</span><h4>" + esc(L.guest.split(" ")[0]) + " wants a person</h4><p>" + esc(hnd.detail) + "</p>" +
        (last ? '<div class="quote">“' + esc(last.text || "[photo]") + "”</div>" : "") +
        '<label for="hoText" style="font-size:12px;color:var(--ink-2)">Your reply · drafted by Sous from the whole chat</label><textarea id="hoText">' + esc(S.hoDraft[hnd.key]) + '</textarea>' +
        '<div class="row2"><button class="btn primary" data-live="reply">Send to ' + esc(L.guest.split(" ")[0]) + "'s phone</button><span class=\"tag\">Signed " + (S.agent === "Lena" ? "Lena Hartmann" : "Tomás Ribeiro") + "</span></div></div>";
    } else {
      var approved = Object.keys(S.approvedAt).filter(function (k) { return S.approvedAt[k] && S.approving[k] && S.approving[k].sc === L.scenarioId; });
      h += '<p style="margin:0;color:var(--ink-2);font-size:13px">Nothing needs you right now. Front Desk is handling it' + (L.choice ? ", and the guest is choosing between " + L.choice.options.map(function (o) { return o.label; }).join(", ") : "") + ".</p>";
      approved.forEach(function (k) { h += '<div class="sent-note" style="margin-top:6px">' + I.ok + " Approved at " + esc(S.approvedAt[k]) + ": " + esc(S.approving[k].title) + ". Front Desk told the guest.</div>"; });
      h += '<p style="margin:8px 0 0;font-size:12px;color:var(--ink-3)">Try it: on the phone, type “I want to talk to a person”. It lands here.</p>';
    }
    h += "</div>";
    h += '<div class="blk" id="blkGuest"><h3>What the guest sees<span class="r">Fix Tracker on the phone</span></h3>';
    if (!L.cases.length) h += '<p style="margin:0;font-size:13px;color:var(--ink-3)">No open case on the guest\'s page yet.</p>';
    L.cases.forEach(function (cs) {
      h += '<div class="gs-case"><div class="hd"><b>' + esc(cs.title) + '</b><span class="pill ' + (cs.severity === "urgent" ? "urgent" : cs.severity === "high" ? "high" : "medium") + '">' + esc(cs.severity) + '</span><span class="pill lang">' + esc(cs.status) + "</span></div>" +
        '<ol class="gs-steps">' + (cs.steps || []).map(function (s) { return '<li><i class="st ' + esc(s.state) + '"></i><span class="at">' + esc(s.at || "") + "</span><span>" + esc(s.label) + (s.sub ? "<small>" + esc(s.sub) + "</small>" : "") + "</span></li>"; }).join("") + "</ol>" +
        (cs.hold ? '<div class="gs-foot">' + esc(strip(cs.hold)) + "</div>" : "") + (cs.nextUpdate ? '<div class="gs-foot">Next update by <b>' + esc(cs.nextUpdate) + "</b></div>" : "") + "</div>";
    });
    if (L.promises.length) {
      h += '<div class="plist">' + L.promises.map(function (p) { return '<div><span class="pill ' + (p.state === "kept" ? "ok" : p.state === "late" ? "urgent" : "prom") + '">' + esc(p.state) + "</span><span>" + esc(p.text) + '</span><span class="o">' + esc(p.owner) + " · " + esc(p.due) + "</span></div>"; }).join("") + "</div>";
    }
    h += "</div>";
    var log = L.log.slice(-14);
    h += '<div class="blk" id="blkLog"><h3>What Front Desk did<span class="r">tool calls · data pack IDs</span></h3><div class="fdlog">' +
      (log.length ? log.map(function (r) { var me = /Sous/.test(r.detail); return '<div class="' + (r.kind === "event" ? "ev" : "") + (me ? " me" : "") + '"><span class="t">' + esc(r.at) + '</span><span class="k">' + esc(r.kind === "event" ? "event" : r.tool) + '</span><span class="d">' + esc(r.detail) + "</span></div>"; }).join("") : '<div><span class="t"></span><span class="k">–</span><span class="d">Nothing yet.</span></div>') + "</div></div>";
    var cid = C.L1_TO_CASE[L.scenarioId];
    if (cid) h += briefHtml(S.cases[cid], "Sous brief · history Front Desk used");
    return h + "</div>";
  }
  function callHtml() {
    var st = S.call, shown = C.CALL.slice(0, st.idx);
    var h = '<div class="sous"><div class="col-head"><h2>Live call</h2><span class="live"><i></i>LIVE · ' + hm(700 + Math.floor(st.idx / 2)) + '</span></div><div class="call">' +
      '<div class="call-h">' + I.phone + '<b>Haustechnik Kowalczyk</b><span style="color:var(--ink-3);font-size:12px">matched to: Loft 31 · Anna Zielińska</span></div>' +
      '<div class="tr" aria-live="polite">' + shown.map(function (l) { return '<div class="ln"><b>' + esc(l.who) + "</b>" + esc(l.t) + '<div class="en">' + esc(l.en) + "</div></div>"; }).join("") + (st.idx < C.CALL.length ? '<div class="ln" style="color:var(--ink-3)">…</div>' : "") + "</div>";
    shown.forEach(function (l) {
      if (l.w) h += '<div class="whisper ' + l.w.k + '"><b>' + (l.w.k === "ask" ? "Ask" : l.w.k === "dont" ? "Don't say" : "Say") + "</b><span>" + esc(l.w.t) + "</span></div>";
      if (l.offer) {
        h += '<div class="offer"><b style="font-size:13px">Pulled from the call</b>' +
          '<div class="o"><span class="k">OPTION A</span><span>Today 16:00 · 180 € call-out + hours · probably over the 300 € owner threshold</span></div>' +
          '<div class="o"><span class="k">OPTION B</span><span>Mon 08:00 · normal rate</span></div>' +
          '<div class="o"><span class="k">SOUS</span><span>Take A: toddler, 15 °C. The owner hasn\'t answered, so the fallback approver is Sophie (on call).</span></div>' +
          (st.approved ? '<div class="sent-note">' + I.ok + " Sophie approved at 11:44</div>" : st.asking ? '<div style="font-size:12px;color:var(--ink-3)">Waiting for Sophie…</div>' : '<div><button class="btn primary small" data-call="approve">Ask Sophie to approve option A</button></div>') + "</div>";
      }
    });
    h += '<div style="display:flex;gap:8px;flex-wrap:wrap">' + (st.idx >= C.CALL.length ? '<button class="btn primary" data-call="end">End call and update the plan</button>' : '<button class="btn" data-call="skip">Show the whole call</button>') + "</div></div></div>";
    return h;
  }

  /* ---------- top bar ---------- */
  function renderTop() {
    var waiting, hidden;
    if (S.mode === "fd") { var g = fdGroups(); waiting = g.a2.length + g.a3.length + (liveNeeds(S.live) ? 1 : 0); hidden = 0; }
    else { waiting = boardList().filter(function (c) { return c.section === "now" && !S.sent[c.id]; }).length; hidden = boardList().filter(function (c) { return c.section === "hidden" && !S.sent[c.id]; }).length; }
    var prom = promiseRows().length;
    var agentTxt = S.agent === "Lena" ? "<strong>Lena Hartmann</strong> · early shift 07–15" : "<strong>Tomás Ribeiro</strong> · late shift 15–23";
    var stops = C.STOPS.slice(1).map(function (m) { return '<button class="chip-btn" data-go="' + m + '"' + (m <= S.T ? " disabled" : "") + ">" + hm(m) + "</button>"; }).join("");
    var conn = liveConnected();
    var link = conn ? '<a class="linkst on" href="index.html" target="arbio-visitor"><i></i>Visitor demo live · ' + esc(S.live.guest.split(" ")[0]) + " · " + esc(S.live.clock.time) + "</a>"
      : '<a class="linkst" href="index.html" target="arbio-visitor"><i></i>Visitor demo not open · open ↗</a>';
    $("#top").innerHTML =
      '<div class="brand"><b>Sous</b><span class="lime">Layer 2</span><span class="sub">Guest Communication copilot · wired to L1 + L3</span></div>' +
      (EMBED ? "" : '<nav class="demos" aria-label="Demos"><a href="/">Unified Stage (L1+L2+L3)</a><a href="index.html" target="arbio-visitor">Visitor demo ↗</a><a href="sous.html" aria-current="page">Technician demo</a><a href="live.html">Side by side</a></nav>') +
      '<div class="shift">Sat 28 Nov · ' + agentTxt + "</div>" +
      '<div class="clock" aria-label="Replay clock"><span class="now" aria-live="polite">' + hm(S.T) + '</span><span style="font-size:12px;color:var(--ink-3)">jump to</span>' + stops + '<button class="chip-btn" data-reset="1" title="Back to 10:00">reset</button></div>' +
      '<div class="world" role="group" aria-label="World"><button data-mode="today" aria-pressed="' + (S.mode === "today") + '">Today</button><button data-mode="fd" aria-pressed="' + (S.mode === "fd") + '">With Front Desk</button></div>' +
      link +
      (window.FDL3 && window.FDL3.isOnline() ? '<span class="linkst on" title="Connected to Layer 3 Express + SQLite + MongoDB Vector + Gemini"><i></i>L3 Ops Brain · live</span>' : "") +
      '<div class="stats"><span class="stat"><b>' + waiting + "</b>need a person</span>" +
      (S.mode === "fd" ? "" : '<span class="stat' + (hidden ? " bad" : "") + '"><b>' + hidden + "</b>hidden risks</span>") +
      '<span class="stat' + (prom ? " bad" : " good") + '"><b>' + prom + "</b>promises need care</span>" +
      '<span class="stat good"><b>' + S.avoided + "</b>chases avoided</span>" +
      '<span class="stat' + (S.chases ? " bad" : "") + '"><b>' + S.chases + "</b>chases · without Sous: 10</span></div>" +
      '<div style="display:flex;gap:6px">' + (S.T >= 900 ? '<button class="btn small" data-handover="1">Handover</button>' : "") + '<button class="btn small primary" data-tour="start">Tour</button></div>';
  }

  /* ---------- handover ---------- */
  function openHandover() {
    var open = visibleQueue();
    var laterThanShift = function (due) { var m = /^(\d\d):(\d\d)$/.exec(due || ""); return !m || (+m[1] * 60 + +m[2]) >= 900; };
    var prom = S.promises.filter(function (p) { return p.o === "Lena" && p.st !== "replaced" && p.st !== "kept late" && laterThanShift(p.due); });
    var items = [];
    open.forEach(function (c) { items.push({ g: "Open cases", t: c.name + ": " + (c.banner ? "update ready after " + c.banner.title.split(" · ")[0] : c.next) }); });
    if (S.live && liveNeeds(S.live)) items.push({ g: "Open cases", t: S.live.guest + " (Front Desk): " + liveStatus(S.live) });
    prom.forEach(function (p) { items.push({ g: "Promises Lena made, now yours", t: p.g + ": “" + p.text + "” · due " + (p.due || "no time") }); });
    items.push({ g: "Expected tonight", t: "16:00 Kowalczyk at Loft 31" + (S.cases.anna.move.find(function (a) { return a.done; }) ? " (booked)" : " (not booked yet)") });
    items.push({ g: "Expected tonight", t: "About 23:30 Daniel arrives at Studio 11 · " + (S.confirmed["daniel:batt"] ? "lock batteries changed, backup code verified" : "lock battery 9 %, backup code not verified") });
    items.push({ g: "Expected tonight", t: "Sun 11:00 Mateusz arrives at Stadtbahn Studio · kiosk closed on Sundays" });
    items.push({ g: "Decisions waiting", t: "Loft 31 boiler replacement, 4,380 € · owner decision Monday (Jonas)" });
    items.push({ g: "Decisions waiting", t: "Garden Flat 02 chronic mould · owner meeting Monday" });
    var h = '<div class="modal-bg" role="dialog" aria-modal="true" aria-labelledby="hoTitle"><div class="modal"><div class="modal-h"><h2 id="hoTitle">Handover 15:00 · Lena → Tomás</h2><span style="font-size:12px;color:var(--ink-3)">written by Sous · accept each item to own it</span></div><div class="modal-b">';
    var g = "";
    items.forEach(function (it, i) { if (it.g !== g) { g = it.g; h += "<h4>" + esc(g) + "</h4>"; } h += '<label class="ho"><input type="checkbox" id="ho' + i + '"><span>' + esc(it.t) + "</span></label>"; });
    h += '</div><div class="modal-f"><button class="btn" data-ho="close">Close</button><button class="btn primary" data-ho="accept">Accept all as Tomás</button></div></div></div>';
    $("#overlay").innerHTML = h;
    var first = $("#overlay .btn.primary"); if (first) first.focus();
  }
  function closeOverlay() { $("#overlay").innerHTML = ""; }

  function toast(title, text) {
    var el = document.createElement("div"); el.className = "toast"; el.innerHTML = "<b>" + esc(title) + "</b>" + esc(text);
    $("#toasts").appendChild(el);
    setTimeout(function () { el.remove(); }, 5200);
    while ($("#toasts").children.length > 3) $("#toasts").firstChild.remove();
  }

  /* ---------- tour ---------- */
  var TOUR = [
    { t: "Saturday, 10:00. Lena is alone on shift. This is her inbox today: oldest first, with a text box. To answer one guest she checks eight places.", run: function () { S.mode = "today"; S.sort = "arrival"; S.sel = "top7"; S.tab = "board"; }, hl: "#colBoard" },
    { t: "Sous sorts by consequence instead. It groups guests by flat and surfaces three guests the bot told something wrong. Hover a row to see why it's there.", run: function () { S.sort = "sous"; S.sel = "top7"; S.tab = "board"; }, hl: "#colBoard" },
    { t: "Top 7: two families want the same flat on the same day. Sous puts the day on one line. Untick 'Mirela' in The Move and watch the timeline and the German draft change.", run: function () { S.sel = "top7"; S.tab = "conv"; }, hl: "#colConv" },
    { t: "Anna: the brief shows this boiler failed 17 days ago. Every sentence of the draft comes from the plan. Untick 'Hold a hotel room' and that sentence disappears.", run: function () { S.sel = "anna"; S.tab = "sous"; }, hl: "#blkMove" },
    { t: "Pre-send check: Sophie hasn't confirmed 13:00 yet. Sous doesn't let an unconfirmed promise go out silently. Ask her, soften it, or send with the warning.", run: function () { S.sel = "anna"; S.tab = "sous"; }, hl: "#blkCheck" },
    { t: "11:40: Kowalczyk calls back. Join the call: Sous transcribes it, prompts Lena, and turns the offer into a card with the right approver.", run: function () { S.sel = "anna"; advanceTo(700); S.tab = "conv"; }, hl: "#colConv" },
    { t: "16:45: the part only comes on Monday. Sous re-plans and drafts the hotel message before Anna writes at 17:10. The compensation promise is tracked this time.", run: function () { S.call = null; advanceTo(1005); S.sel = "anna"; S.tab = "sous"; }, hl: "#colSous" },
    { t: "Owen: a promise from 12 Nov that nobody tracked. Pick a different amount than Sous suggests, and Sous asks why. Your answer becomes a playbook rule candidate.", run: function () { S.sel = "owen"; S.tab = "sous"; }, hl: "#blkComp" },
    { t: "Now switch the world to 'With Front Desk'. Layer 1 answers most guests alone. What's left for Lena is approvals, handovers and promises. Open the visitor demo next to this window: its approvals land in the live lane.", run: function () { S.mode = "fd"; S.modeTouched = true; S.sel = S.live ? "live" : "moreau"; S.tab = "board"; }, hl: "#colBoard" }
  ];
  function tourGo(i) {
    if (i < 0 || i >= TOUR.length) { S.tour = null; clearHl(); var b = $("#tourBox"); if (b) b.remove(); render(); return; }
    S.tour = i; TOUR[i].run(); render();
    var box = $("#tourBox");
    if (!box) { box = document.createElement("div"); box.id = "tourBox"; box.className = "tour"; $("#app").appendChild(box); }
    box.innerHTML = '<span class="step">Tour · ' + (i + 1) + " / " + TOUR.length + "</span><p>" + esc(TOUR[i].t) + '</p><div class="nav"><button class="btn small" data-tour="end">End tour</button>' + (i > 0 ? '<button class="btn small" data-tour="prev">Back</button>' : "") + '<button class="btn small primary" data-tour="next">' + (i === TOUR.length - 1 ? "Finish" : "Next") + "</button></div>";
    clearHl(); var el = $(TOUR[i].hl); if (el) { el.classList.add("hl"); el.scrollIntoView({ block: "nearest", behavior: reduced ? "auto" : "smooth" }); }
  }
  function clearHl() { document.querySelectorAll(".hl").forEach(function (e) { e.classList.remove("hl"); }); }

  /* ---------- render ---------- */
  function render() {
    if (!S) return;
    if (S.sel === "live" && !S.live) S.sel = "top7";
    S._nextText = {};
    renderTop(); renderBoard(); renderConv(); renderSous();
    S._prevText = S._nextText;
    S.flash = {};
    ["board", "conv", "sous"].forEach(function (t) {
      var col = t === "board" ? "#colBoard" : t === "conv" ? "#colConv" : "#colSous";
      $(col).classList.toggle("show", S.tab === t);
      var b = document.querySelector('[data-tab="' + t + '"]'); if (b) b.setAttribute("aria-selected", String(S.tab === t));
    });
    if (S.tour != null) { var el = $(TOUR[S.tour].hl); clearHl(); if (el) el.classList.add("hl"); }
  }

  /* ---------- events ---------- */
  document.addEventListener("click", function (ev) {
    var t = ev.target.closest("button, [data-sel], [data-fd]"); if (!t || !S) return;
    var d = t.dataset;
    if (d.sel) { S.sel = d.sel; if (d.sel !== "live") S.newMsg[d.sel] = 0; if (window.innerWidth <= 900) S.tab = "sous"; render(); return; }
    if (d.fd) { var c = S.cases[d.fd]; if (c.fd.l1 && liveConnected()) loadInVisitor(c.fd.l1); else { S.sel = d.fd; if (c.fd.l1) loadInVisitor(c.fd.l1); } if (window.innerWidth <= 900) S.tab = "sous"; render(); return; }
    if (d.l1) { loadInVisitor(d.l1); render(); return; }
    if (d.sort) { S.sort = d.sort; render(); return; }
    if (d.mode) { S.mode = d.mode; S.modeTouched = true; if (S.mode === "fd" && S.live) S.sel = "live"; else if (S.sel === "live" && S.mode === "today") S.sel = "top7"; render(); return; }
    if (d.tab) { S.tab = d.tab; render(); return; }
    if (d.go) { S.call = null; advanceTo(+d.go); return; }
    if (d.reset) { closeOverlay(); var tour = S.tour; reset(); S.tour = tour; render(); if (tour != null) tourGo(0); return; }
    if (d.send) { send(d.send); return; }
    if (d.fx) { fixAction(d.fx, d.id); return; }
    if (d.live === "approve") { approveLive(); return; }
    if (d.live === "reply") { replyLive(); return; }
    if (d.comp) { S.comp = d.comp; S.teach = d.comp !== "band"; render(); var te = $("#teach"); if (te) te.scrollIntoView({ block: "nearest", behavior: reduced ? "auto" : "smooth" }); return; }
    if (d.why) {
      S.teach = false;
      if (d.why === "We broke a promise to this guest") S.rule = "Playbook: heat and water · compensation. When we broke a promise to the guest, add goodwill on top of the precedent band. Seen 1× (Lena). Sent to the Playbook inbox for the team lead.";
      else if (d.why === "The guest asked for more") S.rule = "Noted as a disagreement: the rule says a review threat doesn't change the amount. The team lead sees this case with your reason.";
      else S.rule = "Saved with the case: '" + d.why + "'. Reasons that repeat across agents become rule candidates.";
      if (window.FDL3) {
        window.FDL3.sendAction({
          kind: "teach_back",
          actor: S.agent === "Lena" ? "Lena Hartmann" : "Tomás Ribeiro",
          caseId: S.sel,
          reservationResourceId: "rsv-4008fed7aa7f",
          overrideReason: d.why,
          detail: "Compensation override: 121 € → " + (S.comp === "plus" ? "151 €" : "234 €"),
          proposedRule: S.rule
        });
      }
      toast("Teach-back saved to Layer 3", "Your reason goes to the Playbook inbox. This is how the knowledge in people's heads gets written down.");
      render(); return;
    }
    if (d.call) {
      if (d.call === "start") { S.call = { idx: 0, approved: false, asking: false }; S.tab = "sous"; render(); playCall(); return; }
      if (d.call === "skip") { S.call.idx = C.CALL.length; render(); return; }
      if (d.call === "approve") { S.call.asking = true; render(); setTimeout(function () { if (!S.call) return; S.call.asking = false; S.call.approved = true; toast("Approved · 11:44", "Sophie approved the weekend call-out from her phone."); render(); }, reduced ? 50 : 1200); return; }
      if (d.call === "end") { PATCH.callDone(); toast("Call logged", "Summary saved to the case. Task sent to Layer 3. Draft to Anna updated."); render(); return; }
    }
    if (d.handover) { openHandover(); return; }
    if (d.ho) {
      if (d.ho === "accept") {
        S.promises.forEach(function (p) { if (p.o === "Lena" && p.st !== "replaced" && p.st !== "kept late") p.o = "Tomás"; });
        S.applied["sarah:handover"] = true; S.applied["anna:owner17"] = true;
        toast("Handover accepted", "Tomás now owns every open case and promise from the early shift.");
      }
      closeOverlay(); render(); return;
    }
    if (d.tour) { if (d.tour === "start") tourGo(0); else if (d.tour === "next") tourGo(S.tour + 1); else if (d.tour === "prev") tourGo(S.tour - 1); else tourGo(-1); return; }
  });
  document.addEventListener("change", function (ev) {
    var t = ev.target;
    if (t.dataset && t.dataset.act && S.sel !== "live") { S.on[S.sel][t.dataset.act] = t.checked; render(); }
  });
  document.addEventListener("input", function (ev) {
    if (ev.target.id === "hoText" && S.live) { var h = openLiveHandover(S.live); if (h) S.hoDraft[h.key] = ev.target.value; }
  });
  var callTimer = null;
  function playCall() {
    clearTimeout(callTimer);
    if (reduced) { S.call.idx = C.CALL.length; render(); return; }
    var step = function () { if (!S.call || S.call.idx >= C.CALL.length) return; S.call.idx++; render(); callTimer = setTimeout(step, 1700); };
    callTimer = setTimeout(step, 400);
  }
  document.addEventListener("keydown", function (ev) {
    if (ev.target.closest && ev.target.closest("textarea, input")) return;
    if (ev.key === "Escape" && $("#overlay").innerHTML) { closeOverlay(); return; }
    if (!S || S.sort !== "sous") return;
    var list = visibleQueue(), i = list.findIndex(function (c) { return c.id === S.sel; });
    if (ev.key === "j" || ev.key === "J") { S.sel = (list[i + 1] || list[0]).id; render(); }
    if (ev.key === "k" || ev.key === "K") { S.sel = (list[i - 1] || list[list.length - 1]).id; render(); }
    if (ev.key === "Enter" && (ev.ctrlKey || ev.metaKey) && S.sel !== "live" && !S.sent[S.sel] && !S.call) send(S.sel);
  });

  /* ---------- boot ---------- */
  if (EMBED) $("#app").classList.add("embed");
  DATA.load().then(function (d) {
    D = d;
    reset();
    render();
    if (BUS) {
      BUS.on(function (m) {
        if (!S) return;
        if (m.type === "fd.state") onSnapshot(m);
        else if (m.type === "fd.hello") BUS.post("sous.hello", {});
      });
      BUS.post("sous.hello", {});
      setInterval(function () { BUS.post("sous.hello", {}); if (S.live && !liveConnected()) render(); }, 10000);
    }
    if (window.FDL3) {
      window.FDL3.ready.then(function () { render(); });
      window.FDL3.onEvent(function (ev) {
        if (!S) return;
        if (ev.type === "approval_decided") toast("Layer 3 Sync", "An approval decision was executed in Layer 3 Ops Brain.");
        else if (ev.type === "conflict_resolved") toast("Layer 3 Sync", "Stale knowledge entry patched in SQLite + MongoDB Vector Store.");
        render();
      });
    }
  }).catch(function (err) {
    $("#colBoard").innerHTML = '<div class="sous-loading">' + esc(err.message || err) + "</div>";
  });
})();
