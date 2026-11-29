/* Sous · Layer 2 copilot for Guest Communication (the technician demo)
 *
 * Lena's Shift Board on Saturday 28 Nov from 10:00: cases sorted by consequence, a brief, the plan
 * ("The Move"), drafts written from the plan, a pre-send check, the promise ledger, live call mode,
 * live Layer 3 incidents & pending approvals, the 15:00 handover and teach-back.
 *
 * Two worlds (top bar):
 *   Today             the auto-reply plus a person, as in the data pack
 *   With Front Desk   Layer 1 handles most cases alone; Sous keeps approvals (A2), handovers (A3),
 *                     promises, and a live lane wired to the visitor demo over FDBus + Layer 3 SSE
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
  var SEV = { urgent: "Urgent", high: "High", medium: "Medium", low: "Low" };
  var SNAP = "2026-11-28T10:00";

  var C = window.SousCases, P = C.P, DATA = window.FDData, BUS = window.FDBus;
  var Q = new URLSearchParams(location.search);
  var EMBED = Q.get("embed") === "1";
  var D = null;

  function actorName() { return S && S.agent === "Tomás" ? "Tomás Ribeiro" : "Lena Hartmann"; }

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
    c.threads = c.threadDefs.map(function (td) { return { title: td.title, rsv: td.rsv || null, msgs: td.email ? emailMsgs(td.email, td.flags) : convMsgs(td.rsv, td.flags) }; });
  }

  /* ---------- state ---------- */
  var S = null;
  function reset(keepLive) {
    var keep = (S && keepLive !== false) ? {
      live: S.live, liveSrc: S.liveSrc, liveSeen: S.liveSeen, mode: S.mode, modeTouched: S.modeTouched,
      replied: S.replied, approving: S.approving, approvedAt: S.approvedAt, lastNeed: S.lastNeed,
      liveLogLen: S.liveLogLen, hoDraft: S.hoDraft, l3: S.l3
    } : { l3: S ? S.l3 : null };
    S = {
      cases: C.make(), T: 600, sort: "sous", sel: "top7", sent: {}, sentAt: {}, on: {}, confirmed: {}, soft: {}, applied: {}, removed: {},
      promises: C.BASE_PROMISES.map(function (p) { return Object.assign({}, p); }), chases: 0, avoided: 0, newMsg: {}, flash: {},
      call: null, comp: "band", teach: false, rule: null, agent: "Lena", tab: "board", pending: {}, tour: null,
      mode: keep.mode || "today", modeTouched: !!keep.modeTouched,
      live: keep.live || null, liveSrc: keep.liveSrc || null, liveSeen: keep.liveSeen || 0, liveLogLen: keep.liveLogLen || 0,
      replied: keep.replied || {}, approving: keep.approving || {}, approvedAt: keep.approvedAt || {}, lastNeed: keep.lastNeed || null, hoDraft: keep.hoDraft || {},
      rejectForm: null, l3Drafts: {}, l3Targets: {}, l3Busy: {},
      l3: keep.l3 || { snapshot: null, teachback: [], error: null, lastSync: null },
      _prevText: {}, _nextText: {}
    };
    Object.keys(S.cases).forEach(function (k) {
      var c = S.cases[k]; buildThreads(c);
      S.on[c.id] = {}; c.move.forEach(function (a) { if (!a.dis) S.on[c.id][a.id] = a.on !== false; });
    });
  }

  /* ---------- Layer 3 live snapshot helpers ---------- */
  function l3Incidents() {
    return (S && S.l3 && S.l3.snapshot && Array.isArray(S.l3.snapshot.incidents)) ? S.l3.snapshot.incidents : [];
  }
  function l3Conflicts() {
    return (S && S.l3 && S.l3.snapshot && Array.isArray(S.l3.snapshot.conflicts)) ? S.l3.snapshot.conflicts : [];
  }
  function l3OpenIncidents() {
    return l3Incidents().filter(function (i) { return i.status !== "closed"; });
  }
  function l3PendingApprovals() {
    var out = [];
    l3Incidents().forEach(function (inc) {
      (inc.approvals || []).forEach(function (a) {
        if (a.status === "pending") out.push({ approval: a, incident: inc });
      });
    });
    return out;
  }
  function matchL3Incident(rsvId, domain) {
    var list = l3Incidents();
    if (rsvId && domain) {
      var exact = list.find(function (i) { return i.status !== "closed" && i.domain === domain && (i.affectedReservationIds || []).indexOf(rsvId) >= 0; });
      if (exact) return exact;
    }
    if (rsvId) {
      var byRsv = list.find(function (i) { return i.status !== "closed" && (i.affectedReservationIds || []).indexOf(rsvId) >= 0; }) ||
        list.find(function (i) { return (i.affectedReservationIds || []).indexOf(rsvId) >= 0; });
      if (byRsv) return byRsv;
    }
    if (domain) {
      return list.find(function (i) { return i.status !== "closed" && i.domain === domain; }) || null;
    }
    return null;
  }
  function isL3ApprovedForCase(cid) {
    var c = S && S.cases[cid];
    if (!c) return false;
    var rsv = c.threadDefs && c.threadDefs[0] && c.threadDefs[0].rsv;
    var inc = matchL3Incident(rsv, c.domain);
    if (!inc || !inc.approvals || !inc.approvals.length) return false;
    return inc.approvals.some(function (a) { return a.status === "approved" || a.status === "executed"; });
  }
  function findCaseByRsv(rsvId) {
    if (!rsvId || !S || !S.cases) return null;
    var keys = Object.keys(S.cases);
    for (var i = 0; i < keys.length; i++) {
      var c = S.cases[keys[i]];
      if ((c.threadDefs || []).some(function (td) { return td.rsv === rsvId; })) return c.id;
    }
    return null;
  }
  function isStaticCaseRsv(rsvId) {
    return !!findCaseByRsv(rsvId);
  }
  function resolveDraftRsv(c, d, idx) {
    var defs = c.threadDefs || [];
    var first = String(d.to || "").split(" ")[0].toLowerCase();
    if (first) {
      var hit = defs.find(function (td) { return td.rsv && String(td.title || "").toLowerCase().indexOf(first) >= 0; });
      if (hit) return hit.rsv;
    }
    if (defs[idx] && defs[idx].rsv) return defs[idx].rsv;
    var any = defs.find(function (td) { return !!td.rsv; });
    return any ? any.rsv : null;
  }

  function syncFromL3() {
    if (!window.FDL3 || !window.FDL3.isOnline()) return Promise.resolve(null);
    return Promise.all([window.FDL3.fetchSnapshot(), window.FDL3.fetchTeachBack()]).then(function (res) {
      if (!S) return null;
      var snap = res[0], tb = res[1];
      if (snap) {
        S.l3.snapshot = snap;
        S.l3.error = null;
        S.l3.lastSync = Date.now();
        // Sync resolved KB conflicts into Sous check states
        (snap.conflicts || []).forEach(function (cf) {
          if (!cf.resolved) return;
          var knId = cf.conflictingSourceId || (cf.proposedKnowledgePatch && cf.proposedKnowledgePatch.knowledgeResourceId);
          Object.keys(S.cases).forEach(function (cid) {
            var c = S.cases[cid];
            (c.checks || []).forEach(function (k) {
              if (k.key && ((k.conflictId && k.conflictId === cf.id) || (k.kbId && k.kbId === knId))) {
                S.applied[cid + ":" + k.key] = true;
              }
            });
          });
        });
      }
      if (Array.isArray(tb)) S.l3.teachback = tb;
      render();
      return snap;
    }).catch(function (err) {
      if (S) {
        S.l3.error = String((err && err.message) || err || "Layer 3 sync error");
        render();
      }
      return null;
    });
  }

  /* ---------- derived values ---------- */
  function top7Vars() {
    var c = S.cases.top7, two = S.on.top7.mirela, start = c.vars.cleanStart, ready = start + (two ? 90 : 180), slow = start + 180;
    return { until: hm(c.vars.until), cleanStart: hm(start), ready: hm(ready), readySlow: hm(slow), update: hm(Math.min(ready - 30, 720)) };
  }
  function compAmount() { return S.comp === "band" ? "one night, 121 €" : S.comp === "plus" ? "one night plus 30 € for the broken promise, 151 € in total" : "40 % of your stay, 234 €"; }
  function compValueEur() { return S.comp === "band" ? 121 : S.comp === "plus" ? 151 : 234; }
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
    var list = c.checks.map(function (k) {
      var id = c.id + ":" + k.key;
      if (k.kind === "compcheck") {
        var l3Approved = isL3ApprovedForCase("owen");
        var approved = l3Approved || !!S.confirmed["owen:comp_approve"];
        if (S.comp === "ask") {
          if (l3Approved) return { st: "warn", t: "40 % (234 €) was explicitly approved in Layer 3 despite review-threat policy." };
          return {
            st: "block", blocking: true,
            t: "40 % (234 €) exceeds the 100 € policy limit and follows a review threat. Hard-blocked from sending until explicitly approved in Layer 3 (or switch back to 121 € band).",
            fx: [{ l: "Switch to 121 € band", a: "compband", id: "owen:band" }]
          };
        }
        if (compValueEur() > 100 && !approved) {
          return {
            st: "block", blocking: true,
            t: compValueEur() + " € exceeds the 100 € auto-limit. Blocked from sending until approved.",
            fx: [{ l: "Approve " + compValueEur() + " € (weekend fallback)", a: "confirm", id: "owen:comp_approve" }]
          };
        }
        return { st: "ok", t: "Compensation approved (" + compAmount() + ") · consistent with precedents (Nina: 1 night for a day of broken wifi)." };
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
      return { st: k.st, kind: k.kind, t: fill(k.t, v) };
    }).filter(Boolean);

    // Guard against unverified backup codes ever leaking into Daniel's draft text
    if (c.id === "daniel") {
      var txt = c.drafts.map(function (d) { return sentencesOf(c, d).map(function (s) { return s.t; }).join(" "); }).join(" ");
      if (/\b(2580|1937)\b/.test(txt)) {
        list.unshift({ st: "block", blocking: true, t: "Draft contains unverified backup code (2580/1937). Hard-blocked until physically verified." });
      }
    }
    return list;
  }

  /* ---------- time and events ---------- */
  function covered(cid) { var c = S.cases[cid]; return S.mode === "fd" && c && c.fd && c.fd.tier !== "A3" && !(c.fd.tier === "A2" && !c.fd.l1); }
  function advanceTo(target) {
    if (target <= S.T) return;
    var evs = C.EVENTS.filter(function (e) { return e.at > S.T && e.at <= target; });
    S.T = target;
    evs.forEach(runEvent);
    if (window.FDL3 && window.FDL3.isOnline()) {
      var targetIso = "2026-11-28T" + hm(target) + ":00+01:00";
      window.FDL3.advanceClock(targetIso).then(function () { syncFromL3(); });
    }
    render();
  }
  function runEvent(e) {
    // Only skip guest chasers covered by Front Desk; never silently drop world/partner patch events!
    if (e.kind === "chase" && e.c && covered(e.c)) return;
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
    } else if (e.kind === "patch" && PATCH[e.fn]) PATCH[e.fn]();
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
      var call = c.move.find(function (a) { return a.id === "call"; }); if (call) { call.t = "Kowalczyk today 16:00 · approved by Sophie"; call.done = true; }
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
    penthouseBooked: function () {
      var c = S.cases.arjun;
      c.banner = { k: "update", title: "14:20 · New Airbnb booking: Hofgarten Penthouse (Top 12) 29 Nov – 2 Dec", text: "Top 12 is now taken. Hofgarten Family 7 (1–6 Dec) is the only same-building option left — holding Family 7 + Top 3 gap nights is now critical." };
      c.score = Math.max(c.score, 76); S.flash.arjun = true;
      toast("14:20 · Availability changed", "Hofgarten Penthouse booked 29 Nov–2 Dec. Hold Family 7 (1–6 Dec) for Laura's upgrade.");
    },
    sarahDelay: function () {
      var c = S.cases.sarah;
      c.threads[0].msgs.push({ t: "16:10", who: "guest", text: "There is a new notice in the staircase that the heating will only work again on Monday. Is that true? We leave tomorrow but this is not OK.", isNew: true });
      c.banner = { k: "broke", title: "16:10 · Staircase notice: Front building heating delayed until Monday", text: "HV Brandl work slipped past 16:00 (weekend emergency line: 030 23125 299). Affects Sarah (leaving Sun) AND Daniel (arriving Studio 11 at 23:30)." };
      c.brief.diff = "Planned work slipped to Monday (staircase notice 16:10). HV Brandl weekend emergency line: 030 23125 299 (kne-354d3eb61abf). Also impacts Daniel arriving in Studio 11 tonight.";
      c.drafts = [{ to: "Sarah Whitfield", lang: "EN", s: [
        { t: "Hi Sarah, it's Tomás. We just saw the staircase notice and are calling the building management's weekend emergency line right now to verify.", src: ["staircase notice 16:10", "kne-354d3eb61abf"] },
        { t: "If the front building stays without heat and hot water tonight, we'll arrange an electric heater or cover a hotel for your last night plus a refund for today.", req: "gesture", p: { o: "Tomás", d: "17:00", key: "delay_opt", c: true } },
        { t: "I'll update you with a confirmed plan by 17:00.", p: { o: "Tomás", d: "17:00", key: "upd_delay", c: true } }
      ] }];
      S.sent.sarah = false; c.score = 94; S.newMsg.sarah = (S.newMsg.sarah || 0) + 1; S.flash.sarah = true;
      toast("16:10 · S04 Heating delayed to Monday", "Sarah saw a staircase notice — impacts Sarah & Daniel (Studio 11).");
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
    var c = S.cases[cid];
    if (!c) return;
    var ch = checksOf(c);
    var blocker = ch.find(function (k) { return k.blocking; });
    if (blocker) {
      toast("Send blocked · approval required", blocker.t);
      return;
    }

    var promised = 0;
    var syncCalls = [];
    var actor = actorName();

    c.drafts.forEach(function (d, idx) {
      var ss = sentencesOf(c, d);
      var text = ss.map(function (s) { return s.t; }).join(" ");
      var first = d.to.split(" ")[0];
      var th = c.threads.find(function (t) { return t.title.indexOf(first) === 0; }) || c.threads[0];
      th.msgs.push({ t: hm(S.T), who: "agent", name: actor, text: text, isSent: true });
      var draftPromises = [];
      ss.forEach(function (s) {
        if (!s.p) return;
        promised++;
        var pItem = { text: s.en || s.t, owner: s.p.o, due: s.p.d };
        draftPromises.push(pItem);
        S.promises.push({ id: cid + ":" + s.p.key + ":" + S.T, g: first, o: s.p.o, text: pItem.text, made: hm(S.T), due: s.p.d, st: s.p.c ? "ok" : "unconfirmed", c: cid });
      });

      var draftRsv = resolveDraftRsv(c, d, idx);
      if (window.FDL3 && window.FDL3.isOnline() && draftRsv) {
        // Match the guest's OWN incident (never mix Laura's & Arjun's or Daniel's lock & S04 heating!)
        var draftDomain = (cid === "arjun" && draftRsv === "rsv-0a334b7e3d49") ? "guest_request" : c.domain;
        var matchedInc = matchL3Incident(draftRsv, draftDomain);
        syncCalls.push(window.FDL3.sendAction({
          kind: "send_plan",
          actor: actor,
          caseId: cid,
          incidentId: matchedInc ? matchedInc.id : undefined,
          reservationResourceId: draftRsv,
          targetReservationIds: [draftRsv],
          messageBody: text,
          promises: draftPromises
        }));
      }
    });

    // If KB fix move item is checked on henrik or carlos and not yet patched, dispatch parameterized patch_kb too
    if (window.FDL3 && window.FDL3.isOnline()) {
      (c.checks || []).forEach(function (k) {
        var checkId = cid + ":" + k.key;
        if (k.kbId && !S.applied[checkId]) {
          var moveOn = (cid === "henrik" && S.on.henrik && S.on.henrik.kb) || (cid === "carlos" && S.on.carlos && S.on.carlos.doorcode);
          if (moveOn) {
            syncCalls.push(window.FDL3.sendAction({
              kind: "patch_kb",
              actor: actor,
              caseId: cid,
              conflictId: k.conflictId || undefined,
              knowledgeResourceId: k.kbId,
              unitResourceId: k.unitId || c.unitId || undefined
            }).then(function (r) {
              if (r && r.syncedToLayer3) S.applied[checkId] = true;
              return r;
            }));
          }
        }
      });
    }

    var actions = c.move.filter(function (a) { return !a.dis && S.on[cid][a.id]; }).length;
    S.promises.forEach(function (p) { if (p.c === cid && p.st === "notime") p.st = "replaced"; if (p.c === cid && p.st === "overdue") p.st = "kept late"; });
    S.sent[cid] = true; S.sentAt[cid] = S.T; S.newMsg[cid] = 0;

    if (syncCalls.length) {
      Promise.all(syncCalls).then(function (results) {
        var syncedCount = results.filter(function (r) { return r && r.syncedToLayer3; }).length;
        var errItem = results.find(function (r) { return r && r.error; });
        if (syncedCount > 0 && !errItem) {
          toast("Sent & synced to Layer 3 · " + hm(S.T), promised + " promise" + (promised === 1 ? "" : "s") + " tracked · " + syncedCount + " guest thread" + (syncedCount === 1 ? "" : "s") + " synced · " + actions + " action" + (actions === 1 ? "" : "s"));
        } else if (errItem) {
          toast("Sent locally · Layer 3 sync warning", errItem.error);
        } else {
          toast("Sent · " + hm(S.T), promised + " promise" + (promised === 1 ? "" : "s") + " tracked locally (no matching open L3 incident).");
        }
        syncFromL3();
      });
    } else {
      toast("Sent · " + hm(S.T), promised + " promise" + (promised === 1 ? "" : "s") + " tracked · " + actions + " action" + (actions === 1 ? "" : "s") + " queued (Layer 3 offline)");
    }

    if (S.tour == null) { var next = visibleQueue().find(function (x) { return x.id !== cid; }); if (next) S.sel = next.id; }
    render();
  }

  function fixAction(a, id) {
    var parts = String(id || "").split(":");
    var cid = parts[0], key = parts[1];
    var c = S.cases[cid];
    var k = c && (c.checks || []).find(function (x) { return x.key === key; });
    var actor = actorName();

    if (a === "compband") {
      S.comp = "band"; S.teach = false;
      toast("Switched to 121 € band", "Policy-band compensation selected (1 night). Approve to send.");
      render();
      return;
    }

    if (a === "confirm") {
      if (id === "owen:comp_approve" && S.comp === "ask") {
        toast("Approval blocked", "40 % (234 €) review-threat ask must be explicitly approved in Layer 3.");
        return;
      }
      S.pending[id] = true; render();
      var rsv = c && c.threadDefs && c.threadDefs[0] && c.threadDefs[0].rsv;
      var matchedInc = c ? matchL3Incident(rsv, c.domain) : null;
      var pendingApr = matchedInc && (matchedInc.approvals || []).find(function (ap) { return ap.status === "pending"; });
      var approver = (k && k.who) ? k.who : (id === "owen:comp_approve" ? actor : "Sophie Wendt");

      if (window.FDL3 && window.FDL3.isOnline() && pendingApr) {
        window.FDL3.sendAction({
          kind: "approve",
          actor: approver === "Sophie" ? "Sophie Wendt" : approver,
          caseId: cid,
          incidentId: matchedInc.id,
          approvalId: pendingApr.id,
          reservationResourceId: rsv || undefined
        }).then(function (r) {
          S.pending[id] = false;
          if (r && r.syncedToLayer3) {
            S.confirmed[id] = true;
            toast("Confirmed & synced to Layer 3", "Approval executed in Layer 3 Ops Brain.");
            syncFromL3();
          } else {
            toast("Layer 3 approval failed", (r && (r.error || r.note)) || "Could not approve in Layer 3.");
          }
          render();
        });
        return;
      }
      setTimeout(function () {
        S.pending[id] = false; S.confirmed[id] = true;
        toast("Confirmed", "Reply received. The promise is now backed.");
        render();
      }, reduced ? 50 : 900);
      return;
    }

    if (a === "soften") S.soft[id] = true;

    if (a === "apply") {
      if (k && (k.kbId || k.conflictId || /kbfix$/i.test(key))) {
        var kbId = k.kbId || undefined;
        var conflictId = k.conflictId || undefined;
        var unitId = k.unitId || (c && c.unitId) || undefined;
        if (!conflictId && kbId) {
          var liveCf = l3Conflicts().find(function (cf) {
            return !cf.resolved && (cf.conflictingSourceId === kbId || (cf.proposedKnowledgePatch && cf.proposedKnowledgePatch.knowledgeResourceId === kbId));
          });
          if (liveCf) conflictId = liveCf.id;
        }
        if (window.FDL3 && window.FDL3.isOnline()) {
          window.FDL3.sendAction({
            kind: "patch_kb",
            actor: actor,
            caseId: cid,
            conflictId: conflictId,
            knowledgeResourceId: kbId,
            unitResourceId: unitId
          }).then(function (r) {
            if (r && r.syncedToLayer3) {
              S.applied[id] = true;
              toast("Layer 3 KB Self-Healed", "Patched " + (kbId || conflictId || "knowledge entry") + " in SQLite + Vector Store.");
              syncFromL3();
            } else if (r && r.ok && !r.syncedToLayer3) {
              S.applied[id] = true;
              toast("Already patched in Layer 3", r.note || "No unresolved conflict remaining for " + (kbId || "this entry") + ".");
            } else {
              toast("Layer 3 KB patch failed", (r && r.error) || "Could not patch KB in Layer 3.");
            }
            render();
          });
          return;
        }
        S.applied[id] = true;
        toast("Knowledge fix applied locally", "Layer 3 offline — applied in local Sous view.");
        render();
        return;
      }

      S.applied[id] = true;
      var firstRsv = c && c.threadDefs && c.threadDefs[0] && c.threadDefs[0].rsv;
      if (window.FDL3 && window.FDL3.isOnline() && firstRsv) {
        window.FDL3.sendAction({
          kind: "tool_event",
          actor: actor,
          caseId: cid,
          reservationResourceId: firstRsv,
          toolName: key || "apply_fix",
          detail: k ? fill(k.okT || k.t, vars(c)) : ("Applied " + id)
        }).then(function (r) {
          if (r && r.syncedToLayer3) {
            toast("Synced to Layer 3", k ? fill(k.okT, vars(c)) : "Action recorded in Layer 3.");
            syncFromL3();
          } else if (r && r.error) {
            toast("Applied locally · L3 sync warning", r.error);
          }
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
      var h = hs[j], hSeq = h.seq != null ? h.seq : h.i;
      var key = L.scenarioId + ":" + h.i + ":" + hSeq;
      if (S.replied[key]) continue;
      var answered = (L.chat || []).some(function (m) {
        if (m.from !== "human") return false;
        if (m.seq != null && h.seq != null) return m.seq > h.seq;
        return (m.day + m.at) > (h.day + h.at);
      });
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
    if (L.isLiveMode) return "Live · listening";
    if (L.done) return "Scenario complete";
    if (L.waiting === "guest") return "Waiting for the guest";
    return "Front Desk is handling it";
  }
  function onSnapshot(m) {
    var L = m.data;
    if (S.live && S.live.scenarioId === L.scenarioId && L.log.length < S.liveLogLen) { S.replied = {}; S.approving = {}; S.rejectForm = null; }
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
    if (!L.pending) Object.keys(S.approving).forEach(function (k) { if (S.approving[k] && !S.approvedAt[k]) S.approvedAt[k] = L.clock.time; });
    render();
  }
  function matchPendingApprovalForGuest(rsvId, approvalKey) {
    if (!rsvId) return null;
    var candidates = l3OpenIncidents().filter(function (inc) {
      return (inc.affectedReservationIds || []).indexOf(rsvId) >= 0 &&
        (inc.approvals || []).some(function (a) { return a.status === "pending"; });
    });
    if (!candidates.length) return null;
    var k = String(approvalKey || "").toLowerCase();
    var preferredDomain = /anna|callout|hotel|heat|boiler/.test(k) ? "heating"
      : /owen|refund|comp/.test(k) ? "compensation_claim"
      : /daniel|batt|lock|access/.test(k) ? "access"
      : /chloe|pest|bug/.test(k) ? "pests"
      : /moreau|mould/.test(k) ? "mould_health"
      : /julia|pet|cancel/.test(k) ? "pet_policy"
      : null;
    var chosen = (preferredDomain && candidates.find(function (inc) { return inc.domain === preferredDomain; })) || candidates[0];
    var pendingApr = (chosen.approvals || []).find(function (a) { return a.status === "pending"; });
    return pendingApr ? { incident: chosen, approval: pendingApr } : null;
  }
  function deriveDomainFromLive(L, h) {
    var txt = ((h && h.detail) || "") + " " + ((L && L.cases && L.cases[0] && (L.cases[0].area + " " + L.cases[0].title)) || "");
    var t = txt.toLowerCase();
    if (/lock|keypad|door|battery|access|backup|lifeline/.test(t)) return "access";
    if (/heat|boiler|f\.?28|hot water|cold/.test(t)) return "heating";
    if (/refund|compensat|gesture/.test(t)) return "compensation_claim";
    if (/wifi|wi-fi|internet|router|fiber|fibre/.test(t)) return "wifi";
    if (/wash|appliance|leak|sink|clean/.test(t)) return "appliance";
    if (/mould|mold|asthma/.test(t)) return "mould_health";
    if (/pest|bed bug|bite/.test(t)) return "pests";
    if (/smoke|detector|alarm/.test(t)) return "safety_smoke_detector";
    if (/exten|stay change|extra night/.test(t)) return "extension";
    if (/pet|dog|hund/.test(t)) return "pet_policy";
    return null;
  }
  function approveLive() {
    var L = S.live; if (!L || !L.pending) return;
    var who = String(L.pending.approver || "").split(" · ")[0] || "Lena Hartmann";
    var pKey = L.pending.key, pTitle = L.pending.title;
    S.approving[pKey] = { title: pTitle, sc: L.scenarioId };
    S.rejectForm = null;
    BUS.post("sous.approve", { key: pKey, who: who, to: S.liveSrc });
    if (window.FDL3 && window.FDL3.isOnline()) {
      var match = matchPendingApprovalForGuest(L.rsv, pKey);
      window.FDL3.sendAction({
        kind: "approve",
        actor: who,
        approvalId: match ? match.approval.id : undefined,
        approvalKey: pKey,
        incidentId: match ? match.incident.id : undefined,
        reservationResourceId: L.rsv
      }).then(function (r) {
        if (r && r.syncedToLayer3) {
          toast("Approved in one click · L3 synced", pTitle + " · Front Desk tells " + L.guest.split(" ")[0] + " right away.");
          syncFromL3();
        } else {
          toast("Approved in Front Desk", pTitle + (r && (r.note || r.error) ? " · L3: " + (r.note || r.error) : ""));
        }
      });
    } else {
      toast("Approved in one click", pTitle + " · Front Desk tells " + L.guest.split(" ")[0] + " right away.");
    }
    render();
  }
  function rejectLive() {
    var L = S.live; if (!L || !L.pending) return;
    var input = $("#liveRejectReason");
    var reason = input ? input.value.trim() : "";
    if (reason.length < 3) {
      toast("Reason required", "Enter at least 3 characters explaining why you declined.");
      if (input) input.focus();
      return;
    }
    var who = String(L.pending.approver || "").split(" · ")[0] || actorName();
    var pKey = L.pending.key, pTitle = L.pending.title;
    S.rejectForm = null;
    BUS.post("sous.reject", { key: pKey, who: who, reason: reason, to: S.liveSrc });
    if (window.FDL3 && window.FDL3.isOnline()) {
      var match = matchPendingApprovalForGuest(L.rsv, pKey);
      window.FDL3.sendAction({
        kind: "reject",
        actor: who,
        approvalId: match ? match.approval.id : undefined,
        approvalKey: pKey,
        incidentId: match ? match.incident.id : undefined,
        reservationResourceId: L.rsv,
        overrideReason: reason
      }).then(function (r) {
        if (r && r.syncedToLayer3) {
          toast("Declined · L3 synced", pTitle + " (" + reason + ")");
          syncFromL3();
        } else {
          toast("Declined in Front Desk", reason + (r && (r.error || r.note) ? " · L3: " + (r.error || r.note) : ""));
        }
      });
    } else {
      toast("Declined", pTitle + " (" + reason + ")");
    }
    render();
  }
  function replyLive() {
    var L = S.live, h = openLiveHandover(L); if (!L || !h) return;
    var box = $("#hoText"); var text = box ? box.value.trim() : "";
    if (!text) return;
    if (L.rsv === "rsv-198d6c3f0eda" && /\b(2580|1937)\b/.test(text)) {
      toast("Send blocked · unverified code", "Backup key codes (2580 / 1937) are blocked until physically verified.");
      return;
    }
    S.replied[h.key] = true;
    var who = actorName();
    BUS.post("sous.reply", { text: text, who: who, to: S.liveSrc });
    if (window.FDL3 && window.FDL3.isOnline()) {
      var liveDomain = deriveDomainFromLive(L, h);
      var matchedInc = matchL3Incident(L.rsv, liveDomain) || matchL3Incident(L.rsv, null);
      window.FDL3.sendAction({
        kind: "send_plan",
        actor: who,
        incidentId: matchedInc ? matchedInc.id : undefined,
        reservationResourceId: L.rsv,
        targetReservationIds: L.rsv ? [L.rsv] : undefined,
        messageBody: text
      }).then(function (r) {
        if (r && r.syncedToLayer3) {
          toast("Sent to the guest's phone · L3 synced", "Your reply appears in " + L.guest.split(" ")[0] + "'s chat, signed with your name.");
          syncFromL3();
        } else {
          toast("Sent to the guest's phone", (r && (r.error || r.note)) || "Delivered via Front Desk.");
        }
      });
    } else {
      toast("Sent to the guest's phone", "Your reply appears in " + L.guest.split(" ")[0] + "'s Front Desk chat, signed with your name.");
    }
    render();
  }

  function decideL3Approval(approvalId, incidentId, decision, defaultActor) {
    var reason = undefined;
    if (decision === "rejected") {
      var inp = $("#l3RejectReason-" + approvalId);
      reason = inp ? inp.value.trim() : "";
      if (reason.length < 3) {
        toast("Reason required", "Enter an override reason of at least 3 characters to decline.");
        if (inp) inp.focus();
        return;
      }
    }
    if (!window.FDL3 || !window.FDL3.isOnline()) {
      toast("Layer 3 offline", "Cannot sync approval decision while Layer 3 is disconnected.");
      return;
    }
    S.l3Busy[approvalId] = true;
    render();
    var inc = l3Incidents().find(function (i) { return i.id === incidentId; });
    var rsvId = inc && inc.affectedReservationIds && inc.affectedReservationIds[0];
    window.FDL3.sendAction({
      kind: decision === "approved" ? "approve" : "reject",
      actor: defaultActor || actorName(),
      approvalId: approvalId,
      incidentId: incidentId,
      reservationResourceId: rsvId || undefined,
      overrideReason: reason
    }).then(function (r) {
      delete S.l3Busy[approvalId];
      if (S.rejectForm === "l3:" + approvalId) S.rejectForm = null;
      if (r && r.syncedToLayer3) {
        toast(decision === "approved" ? "Layer 3 Approved" : "Layer 3 Declined", "Decision recorded on incident " + incidentId + ".");
        syncFromL3();
      } else {
        toast("Layer 3 decision failed", (r && (r.error || r.note)) || "Could not update approval in Layer 3.");
        render();
      }
    });
  }

  function sendL3Reply(incId) {
    var inc = l3Incidents().find(function (i) { return i.id === incId; });
    if (!inc) return;
    var box = $("#l3ReplyText");
    var text = box ? box.value.trim() : "";
    if (!text) return;
    var sel = $("#l3TargetRsv");
    var targetRsv = sel ? sel.value : ((inc.affectedReservationIds || [])[0] || "");
    if (!targetRsv) {
      toast("Select a guest", "Choose a target reservation before sending.");
      return;
    }
    if (targetRsv === "rsv-198d6c3f0eda" && /\b(2580|1937)\b/.test(text)) {
      toast("Send blocked · unverified code", "Conflicting backup key codes (2580 / 1937) are blocked until physically verified.");
      return;
    }
    if (!window.FDL3 || !window.FDL3.isOnline()) {
      toast("Layer 3 offline", "Cannot dispatch guest update while Layer 3 is offline.");
      return;
    }
    window.FDL3.sendAction({
      kind: "send_plan",
      actor: actorName(),
      incidentId: inc.id,
      reservationResourceId: targetRsv,
      targetReservationIds: [targetRsv],
      messageBody: text
    }).then(function (r) {
      if (r && r.syncedToLayer3) {
        S.l3Drafts[inc.id] = "";
        toast("Guest update sent · L3 synced", "Delivered strictly to reservation " + targetRsv + ".");
        syncFromL3();
      } else {
        toast("Layer 3 send failed", (r && (r.error || r.note)) || "Could not send guest update.");
      }
    });
  }

  function handoverDraft(L, h) {
    var first = L.guest.split(" ")[0], me = S.agent === "Lena" ? "Lena" : "Tomás";
    var lg = String(L.lang || "en").toLowerCase().slice(0, 2);
    if (lg === "de") return "Hallo " + first + ", hier ist " + me + " aus dem Gäste-Team von Arbio. Ich habe Ihr Gespräch mit unserer Rezeption gelesen, Sie müssen nichts wiederholen. Ich kümmere mich jetzt persönlich darum und melde mich innerhalb von 15 Minuten mit einer Lösung.";
    if (lg === "it") return "Ciao " + first + ", sono " + me + " del team ospiti di Arbio. Ho letto tutta la conversazione con la nostra reception, quindi non dovete ripetere nulla. Me ne occupo personalmente e vi aggiorno entro 15 minuti con una soluzione.";
    if (lg === "es") return "Hola " + first + ", soy " + me + " del equipo de atención de Arbio. He leído toda su conversación con recepción, así que no necesita repetir nada. Me encargo personalmente y le respondo en menos de 15 minutos.";
    if (lg === "fr") return "Bonjour " + first + ", c'est " + me + " de l'équipe voyageurs d'Arbio. J'ai lu toute votre conversation avec la réception, vous n'avez rien à répéter. Je prends le relais personnellement et je reviens vers vous sous 15 minutes.";
    if (lg === "pl") return "Cześć " + first + ", tu " + me + " z zespołu obsługi gości Arbio. Przeczytałem całą rozmowę z recepcją, więc nie musisz niczego powtarzać. Zajmuję się tym osobiście i wrócę z rozwiązaniem w ciągu 15 minut.";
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
  function l3SectionHtml() {
    if (!window.FDL3 || !window.FDL3.isOnline()) return "";
    var openIncs = l3OpenIncidents();
    var pend = l3PendingApprovals();
    // Prioritize incidents with pending approvals or dynamic incidents not in the static 12
    var sorted = openIncs.slice().sort(function (a, b) {
      var apA = (a.approvals || []).some(function (x) { return x.status === "pending"; }) ? 1 : 0;
      var apB = (b.approvals || []).some(function (x) { return x.status === "pending"; }) ? 1 : 0;
      if (apA !== apB) return apB - apA;
      var dynA = (a.affectedReservationIds || []).some(function (r) { return !isStaticCaseRsv(r); }) ? 1 : 0;
      var dynB = (b.affectedReservationIds || []).some(function (r) { return !isStaticCaseRsv(r); }) ? 1 : 0;
      if (dynA !== dynB) return dynB - dynA;
      var rank = { urgent: 3, high: 2, medium: 1, low: 0 };
      return (rank[b.severity] || 0) - (rank[a.severity] || 0);
    });
    var h = '<div class="sec"><span>Layer 3 Live · ' + pend.length + ' approval' + (pend.length === 1 ? "" : "s") + '</span><span>' + sorted.length + "</span></div>";
    if (S.l3.error) h += '<div class="empty">Layer 3 sync warning: ' + esc(S.l3.error) + "</div>";
    if (!sorted.length) {
      h += '<div class="empty">No open Layer 3 incidents.</div>';
      return h;
    }
    sorted.forEach(function (inc) {
      var pCount = (inc.approvals || []).filter(function (a) { return a.status === "pending"; }).length;
      var isDyn = !(inc.affectedReservationIds || []).some(isStaticCaseRsv);
      var selKey = "l3:" + inc.id;
      h += '<button class="row' + (pCount ? " needs" : "") + '" data-sel="' + esc(selKey) + '" aria-current="' + (S.sel === selKey) + '">' +
        '<span class="nm">' + esc(inc.title) + '</span>' +
        '<span class="pill ' + esc(inc.severity || "medium") + '">' + esc(SEV[inc.severity] || inc.severity || "Open") + "</span>" +
        '<span class="sub">' + esc(inc.guestSafeStatus || inc.domain) + "</span>" +
        '<span class="meta">' +
          (pCount ? '<span class="pill lime">A2 · ' + pCount + ' pending</span>' : "") +
          (isDyn ? '<span class="pill prom">live</span>' : "") +
          '<span class="tag">' + esc(inc.domain) + ' · ' + ((inc.tickets || []).length) + ' ticket' + ((inc.tickets || []).length === 1 ? "" : "s") + "</span>" +
        "</span></button>";
    });
    return h;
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
      h += l3SectionHtml();
      h += '<div class="sec"><span>Front Desk waits on you · A2</span><span>' + g.a2.length + "</span></div>";
      g.a2.forEach(function (c, i) { h += fdRowHtml(c, "A2 · approve", "lime", i); });
      h += '<div class="sec"><span>Handed to a person · A3</span><span>' + g.a3.length + "</span></div>";
      g.a3.forEach(function (c, i) { h += fdRowHtml(c, "A3 · yours", "ink", i); });
      h += promisesHtml();
      h += '<div class="sec"><span>Front Desk handled alone</span><span>' + g.handled.length + "</span></div>";
      g.handled.forEach(function (c) {
        var isLive = S.live && (C.L1_TO_CASE[S.live.scenarioId] === c.id || findCaseByRsv(S.live.rsv) === c.id);
        h += '<button class="row dim" data-fd="' + c.id + '" aria-current="' + (S.sel === c.id) + '"><span class="nm">' + esc(c.name) + '</span><span class="pill ' + (c.fd.tier === "A2" ? "warn" : "ok") + '">' + c.fd.tier + '</span><span class="sub">' + esc(c.fd.note) + '</span><span class="meta"><span class="tag">' + (c.fd.l1 ? (isLive ? "● playing in the visitor demo" : "▶ play it in the visitor demo") : "done by Front Desk") + "</span></span></button>";
      });
      h += waitingHtml();
    } else {
      var all = boardList();
      var now = all.filter(function (c) { return c.section === "now" && !S.sent[c.id]; });
      var hid = all.filter(function (c) { return c.section === "hidden" && !S.sent[c.id]; });
      h += l3SectionHtml();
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

  /* ---------- Layer 3 live incident views ---------- */
  function selectedL3Incident() {
    if (!S || typeof S.sel !== "string" || S.sel.indexOf("l3:") !== 0) return null;
    var id = S.sel.slice(3);
    return l3Incidents().find(function (i) { return i.id === id; }) || null;
  }
  function rsvLabel(rsvId) {
    var r = D && D.rsvById && D.rsvById[rsvId];
    return r ? (r.guest.fullName + " (" + rsvId + ")") : rsvId;
  }
  function l3ConvHtml(inc) {
    var h = '<div class="case-head"><h1>' + esc(inc.title) + '</h1><div class="meta">' +
      '<span class="pill ' + esc(inc.severity || "medium") + '">' + esc(SEV[inc.severity] || inc.severity) + '</span>' +
      '<span>' + esc(inc.domain) + '</span><span>scope: ' + esc(inc.primaryScopeType) + '</span><span>status: ' + esc(inc.status) + '</span>' +
      '<span>Layer 3 Live Ops Brain</span></div></div>';
    if (inc.guestSafeStatus) {
      h += '<div class="banner update"><b>Guest-safe status</b><p>' + esc(inc.guestSafeStatus) + "</p></div>";
    }
    if (inc.internalSummary) {
      h += '<div class="banner"><b>Internal Ops Summary</b><p>' + esc(inc.internalSummary) + "</p></div>";
    }
    var rsvs = inc.affectedReservationIds || [];
    if (rsvs.length) {
      rsvs.forEach(function (rsvId) {
        var msgs = convMsgs(rsvId, {});
        h += '<div class="thread"><h3>' + esc(rsvLabel(rsvId)) + "</h3>";
        if (!msgs.length) h += '<div class="empty">Live reservation thread (no snapshot messages before 10:00).</div>';
        msgs.forEach(function (m) {
          if (m.d) h += '<div class="daysep">' + esc(m.d) + "</div>";
          var cls = m.who === "bot" ? "bot" : m.who === "agent" ? "agent" : "guest";
          var who = m.who === "bot" ? (m.name || "Auto-reply") : m.who === "agent" ? m.name : (m.name || "Guest");
          h += '<div class="msg ' + cls + '"><span class="who">' + esc(who) + ' · <span class="mono">' + esc(m.t) + '</span></span><div class="bubble">' + esc(m.text) + "</div></div>";
        });
        h += "</div>";
      });
    }
    var syncs = (inc.outboundSyncs || []).filter(function (x) { return (x.system || x.targetSystem) === "conduit_messaging"; });
    if (syncs.length) {
      h += '<div class="thread"><h3>Outbound guest messages (Layer 3 Conduit)</h3>';
      syncs.forEach(function (sy) {
        var p = sy.payload || {};
        h += '<div class="msg human"><span class="who">' + esc(p.sentBy || "Arbio Team") + ' · <span class="mono">' + esc(String(sy.createdAt || "").slice(11, 16)) + '</span></span><div class="bubble">' + esc(p.body || p.messageBody || sy.summary || "Guest notified") + "</div></div>";
      });
      h += "</div>";
    }
    return h;
  }
  function l3SousHtml(inc) {
    var h = '<div class="sous"><div class="col-head"><h2>Sous · Layer 3 Live</h2><span style="font-size:12px;color:var(--ink-3)">' + esc(inc.id) + "</span></div>";
    var approvals = inc.approvals || [];
    h += '<div class="blk"><h3>Layer 3 Approvals<span class="r">' + approvals.filter(function (a) { return a.status === "pending"; }).length + " pending</span></h3>";
    if (!approvals.length) {
      h += '<p style="margin:0;font-size:13px;color:var(--ink-3)">No approval gates on this incident.</p>';
    } else {
      approvals.forEach(function (ap) {
        var busy = !!S.l3Busy[ap.id];
        var showRej = S.rejectForm === "l3:" + ap.id;
        var rationale = ap.reason || ap.rationale || "";
        var pp = ap.proposedPayload || {};
        var costEur = ap.estimatedCostEur != null ? ap.estimatedCostEur : (pp.amountEur != null ? pp.amountEur : (pp.estimatedCostEur != null ? pp.estimatedCostEur : pp.requestedEur));
        h += '<div class="need" style="margin-bottom:8px">' +
          '<span class="k"><span class="pill ' + (ap.status === "pending" ? "lime" : ap.status === "rejected" ? "urgent" : "ok") + '">' + esc(ap.status) + '</span> ' + esc(ap.actionType || "approval") + "</span>" +
          "<h4>" + esc(ap.title || ap.summary || ap.actionType) + "</h4>" +
          (rationale ? "<p>" + esc(rationale) + "</p>" : "") +
          '<div class="l3-meta"><span>Team: ' + esc(ap.requiredTeam || "ops") + "</span>" + (costEur != null ? '<span class="pill ink">€' + esc(costEur) + "</span>" : "") + "</div>";
        if (ap.status === "pending") {
          if (showRej) {
            h += '<div class="reject-box"><label for="l3RejectReason-' + esc(ap.id) + '">Override reason (min 3 characters)</label>' +
              '<input type="text" id="l3RejectReason-' + esc(ap.id) + '" placeholder="e.g. Outside policy band / alternative arranged" />' +
              '<div class="row2"><button class="btn small danger" data-l3-reject-confirm="' + esc(ap.id) + '" data-inc="' + esc(inc.id) + '"' + (busy ? " disabled" : "") + '>Confirm Decline</button>' +
              '<button class="btn small" data-reject-cancel="1">Cancel</button></div></div>';
          } else {
            h += '<div class="row2">' +
              '<button class="btn primary small" data-l3-approve="' + esc(ap.id) + '" data-inc="' + esc(inc.id) + '"' + (busy ? " disabled" : "") + '>' + (busy ? "Syncing…" : "Approve in Layer 3") + "</button>" +
              '<button class="btn danger small" data-l3-reject-open="' + esc(ap.id) + '"' + (busy ? " disabled" : "") + ">Decline…</button></div>";
          }
        } else if (ap.decidedBy) {
          h += '<div class="sent-note">' + (ap.status === "rejected" ? I.block : I.ok) + " " + esc(ap.status) + " by " + esc(ap.decidedBy) + (ap.overrideReason ? " · " + esc(ap.overrideReason) : "") + "</div>";
        }
        h += "</div>";
      });
    }
    h += "</div>";

    var tickets = inc.tickets || [];
    h += '<div class="blk"><h3>Layer 3 Tickets<span class="r">' + tickets.length + "</span></h3>";
    if (!tickets.length) h += '<p style="margin:0;font-size:13px;color:var(--ink-3)">No tickets yet.</p>';
    tickets.forEach(function (tk) {
      h += '<div class="l3-tkt"><div class="hd"><b>' + esc(tk.title) + '</b><span class="pill ' + (tk.status === "done" ? "ok" : tk.status === "blocked" ? "urgent" : "warn") + '">' + esc(tk.status) + "</span></div>" +
        '<div class="l3-meta"><span>' + esc(tk.assignedPerson || tk.ownerTeam || tk.assignedTeam || "Unassigned") + "</span>" + (tk.dueAt ? "<span>due " + esc(String(tk.dueAt).slice(11, 16)) + "</span>" : "") + "</div></div>";
    });
    h += "</div>";

    var rsvs = inc.affectedReservationIds || [];
    if (rsvs.length) {
      var curTarget = S.l3Targets[inc.id] && rsvs.indexOf(S.l3Targets[inc.id]) >= 0 ? S.l3Targets[inc.id] : rsvs[0];
      var curDraft = S.l3Drafts[inc.id] || "";
      h += '<div class="blk"><h3>Send single-guest update<span class="r">never mixes guests</span></h3><div class="need">' +
        '<label for="l3TargetRsv" style="font-size:12px;color:var(--ink-2)">Target guest reservation</label>' +
        '<select id="l3TargetRsv" data-l3-target="' + esc(inc.id) + '">' + rsvs.map(function (r) { return '<option value="' + esc(r) + '"' + (r === curTarget ? " selected" : "") + ">" + esc(rsvLabel(r)) + "</option>"; }).join("") + "</select>" +
        '<textarea id="l3ReplyText" data-l3-draft="' + esc(inc.id) + '" placeholder="Write a guest-safe update for this guest only…">' + esc(curDraft) + "</textarea>" +
        '<div class="row2"><button class="btn primary small" data-l3-send="' + esc(inc.id) + '">Send update via Layer 3</button><span class="tag">Signed ' + esc(actorName()) + "</span></div></div></div>";
    }
    return h + "</div>";
  }

  /* ---------- conversation column ---------- */
  function renderConv() {
    var col = $("#colConv"), sc = col.scrollTop;
    if (S.sel === "live") { col.innerHTML = S.live ? liveConvHtml(S.live) : '<div class="empty">The visitor demo is not open.</div>'; col.scrollTop = col.scrollHeight; return; }
    var l3Inc = selectedL3Incident();
    if (l3Inc) { col.innerHTML = l3ConvHtml(l3Inc); col.scrollTop = sc; return; }
    var c = S.cases[S.sel];
    if (!c) { col.innerHTML = '<div class="empty">Select a case from the Shift Board.</div>'; return; }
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
    if (need && need.k === "approval") h += '<div class="banner call"><b>Front Desk is waiting for an approval</b><p>' + esc(L.pending.title) + ". The guest was told: “" + esc(L.pending.told) + "”. Approve or decline in the Sous panel.</p></div>";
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
    if (!items.length) h += '<div class="empty">' + (L.isLiveMode ? "Nothing yet. Send a message on the guest's phone." : "Nothing yet. Press Next in the visitor demo.") + "</div>";
    return h + "</div>";
  }

  /* ---------- Sous panel ---------- */
  function renderSous() {
    var col = $("#colSous"), sc = col.scrollTop;
    if (S.sel === "live") { col.innerHTML = S.live ? liveSousHtml(S.live) : '<div class="empty">The visitor demo is not open.</div>'; col.scrollTop = sc; return; }
    var l3Inc = selectedL3Incident();
    if (l3Inc) { col.innerHTML = l3SousHtml(l3Inc); col.scrollTop = sc; return; }
    var c = S.cases[S.sel];
    if (!c) { col.innerHTML = '<div class="empty">Select a case from the Shift Board.</div>'; return; }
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
    if (c.id === "owen" && (S.rule || (S.l3.teachback && S.l3.teachback.length))) {
      h += '<div class="blk"><h3>Teach-back rules<span class="r">' + (S.l3.teachback ? S.l3.teachback.length : 0) + " in Layer 3</span></h3>";
      if (S.rule) h += '<div class="rule" style="margin-bottom:6px"><b>Rule candidate saved</b><br>' + esc(S.rule) + "</div>";
      (S.l3.teachback || []).slice(0, 4).forEach(function (tb) {
        h += '<div class="rule" style="margin-bottom:6px"><b>' + esc(tb.title || tb.reason || "Playbook rule") + '</b> · ' + esc(tb.agent || tb.actor || "Ops") + "<br>" + esc(tb.proposedRule || tb.rule || "") + "</div>";
      });
      h += "</div>";
    }
    var blockers = ch.filter(function (k) { return k.blocking; }).length;
    var warns = ch.filter(function (k) { return k.st === "warn"; }).length;
    if (!S.sent[c.id]) {
      var btnLabel = blockers
        ? "Blocked · approval required"
        : warns
          ? "Send with " + warns + " warning" + (warns > 1 ? "s" : "")
          : "Send " + (c.drafts.length > 1 ? c.drafts.length + " messages" : "");
      h += '<div class="sendbar"><span class="hint"><kbd>J</kbd>/<kbd>K</kbd> next case · <kbd>Ctrl</kbd>+<kbd>Enter</kbd> send</span><button class="btn primary" data-send="' + c.id + '"' + (blockers ? " disabled" : "") + ">" + esc(btnLabel) + "</button></div>";
    }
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
      '<p style="margin:0 0 8px;font-size:12px;color:var(--ink-2)">Habitability, 1 night plus half a day waiting, no vulnerable guests → about 1 night. Amounts above 100 € require approval; 40 % review-threat asks are hard-blocked.</p>' +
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
      var showReject = S.rejectForm === "live:" + p.key;
      h += '<div class="need"><span class="k"><span class="pill lime">A2</span> One-click approval · Front Desk is holding</span><h4>' + esc(p.title) + '</h4><span class="row2"><span class="pill ink">' + esc(p.amount || "") + '</span><span class="tag">Approver: ' + esc(p.approver) + "</span></span>" +
        "<p>" + esc(p.detail) + "</p>" + (p.key === "owen-refund" ? precedentsHtml() : "") +
        '<div class="told">The guest was told: <b>“' + esc(p.told) + "”</b></div>";
      if (showReject) {
        h += '<div class="reject-box"><label for="liveRejectReason">Override reason (min 3 characters)</label>' +
          '<input type="text" id="liveRejectReason" placeholder="e.g. Above policy cap / arrange alternative" />' +
          '<div class="row2"><button class="btn small danger" data-live="reject-confirm">Confirm Decline</button><button class="btn small" data-reject-cancel="1">Cancel</button></div></div>';
      } else {
        h += '<div class="row2">' + (S.approving[p.key] ? '<span class="tag">Sending…</span>' : '<button class="btn primary" data-live="approve">Approve' + (first && first !== "Lena" ? " as " + esc(first) + " (on call)" : "") + '</button><button class="btn danger" data-live="reject-open">Decline…</button>') + '<span class="tag">Front Desk tells the guest at once</span></div>';
      }
      h += "</div>";
    } else if (need && need.k === "reply") {
      var hnd = openLiveHandover(L), last = L.chat.filter(function (m) { return m.from === "guest"; }).slice(-1)[0];
      if (S.hoDraft[hnd.key] == null) S.hoDraft[hnd.key] = handoverDraft(L, hnd);
      h += '<div class="need reply"><span class="k"><span class="pill urgent">A3</span> Handover · ' + esc(hnd.at) + "</span><h4>" + esc(L.guest.split(" ")[0]) + " wants a person</h4><p>" + esc(hnd.detail) + "</p>" +
        (last ? '<div class="quote">“' + esc(last.text || "[photo]") + "”</div>" : "") +
        '<label for="hoText" style="font-size:12px;color:var(--ink-2)">Your reply · drafted by Sous from the whole chat</label><textarea id="hoText">' + esc(S.hoDraft[hnd.key]) + '</textarea>' +
        '<div class="row2"><button class="btn primary" data-live="reply">Send to ' + esc(L.guest.split(" ")[0]) + "'s phone</button><span class=\"tag\">Signed " + esc(actorName()) + "</span></div></div>";
    } else {
      var approved = Object.keys(S.approvedAt).filter(function (k) { return S.approvedAt[k] && S.approving[k] && S.approving[k].sc === L.scenarioId; });
      h += '<p style="margin:0;color:var(--ink-2);font-size:13px">Nothing needs you right now. Front Desk is handling it' + (L.choice ? ", and the guest is choosing between " + L.choice.options.map(function (o) { return esc(o.label); }).join(", ") : "") + ".</p>";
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
    var cid = C.L1_TO_CASE[L.scenarioId] || findCaseByRsv(L.rsv);
    if (cid && S.cases[cid]) h += briefHtml(S.cases[cid], "Sous brief · history Front Desk used");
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
    var pendL3 = l3PendingApprovals().length;
    var agentTxt = S.agent === "Lena" ? "<strong>Lena Hartmann</strong> · early shift 07–15" : "<strong>Tomás Ribeiro</strong> · late shift 15–23";
    var stops = C.STOPS.slice(1).map(function (m) { return '<button class="chip-btn" data-go="' + m + '"' + (m <= S.T ? " disabled" : "") + ">" + hm(m) + "</button>"; }).join("");
    var conn = liveConnected();
    var link = conn ? '<a class="linkst on" href="index.html" target="arbio-visitor"><i></i>Visitor demo live · ' + esc(S.live.guest.split(" ")[0]) + " · " + esc(S.live.clock.time) + "</a>"
      : '<a class="linkst" href="index.html" target="arbio-visitor"><i></i>Visitor demo not open · open ↗</a>';
    $("#top").innerHTML =
      '<div class="brand"><b>Sous</b><span class="lime">Layer 2</span><span class="sub">Guest Communication copilot · wired to L1 + L3</span></div>' +
      (EMBED ? "" : '<nav class="demos" aria-label="Demos"><a href="/" target="_top">Unified Stage (L1+L2+L3)</a><a href="index.html" target="arbio-visitor">Visitor demo ↗</a><a href="sous.html" aria-current="page">Technician demo</a><a href="live.html">Side by side</a></nav>') +
      '<div class="shift">Sat 28 Nov · ' + agentTxt + "</div>" +
      '<div class="clock" aria-label="Replay clock"><span class="now" aria-live="polite">' + hm(S.T) + '</span><span style="font-size:12px;color:var(--ink-3)">jump to</span>' + stops + '<button class="chip-btn" data-reset="1" title="Back to 10:00">reset</button></div>' +
      '<div class="world" role="group" aria-label="World"><button data-mode="today" aria-pressed="' + (S.mode === "today") + '">Today</button><button data-mode="fd" aria-pressed="' + (S.mode === "fd") + '">With Front Desk</button></div>' +
      link +
      (window.FDL3 && window.FDL3.isOnline() ? '<span class="linkst on" title="Connected to Layer 3 Express + SQLite + Vector Store + Gemini"><i></i>L3 Ops Brain · ' + pendL3 + ' approval' + (pendL3 === 1 ? "" : "s") + "</span>" : "") +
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
    { t: "Owen: a promise from 12 Nov that nobody tracked. Pick a different amount than Sous suggests, and Sous asks why. High-risk 40 % review-threat payouts are hard-blocked until approved.", run: function () { S.sel = "owen"; S.tab = "sous"; }, hl: "#blkComp" },
    { t: "Now switch the world to 'With Front Desk'. Layer 1 answers most guests alone. What's left for Lena is approvals, handovers and promises. Live Layer 3 incidents and approvals sync in real time.", run: function () { S.mode = "fd"; S.modeTouched = true; S.sel = S.live ? "live" : "moreau"; S.tab = "board"; }, hl: "#colBoard" }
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
    if (typeof S.sel === "string" && S.sel.indexOf("l3:") === 0 && !selectedL3Incident()) S.sel = "top7";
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
    if (d.sel) { S.sel = d.sel; S.rejectForm = null; if (d.sel !== "live" && d.sel.indexOf("l3:") !== 0) S.newMsg[d.sel] = 0; if (window.innerWidth <= 900) S.tab = "sous"; render(); return; }
    if (d.fd) { var c = S.cases[d.fd]; if (c.fd.l1 && liveConnected()) loadInVisitor(c.fd.l1); else { S.sel = d.fd; if (c.fd.l1) loadInVisitor(c.fd.l1); } if (window.innerWidth <= 900) S.tab = "sous"; render(); return; }
    if (d.l1) { loadInVisitor(d.l1); render(); return; }
    if (d.sort) { S.sort = d.sort; render(); return; }
    if (d.mode) { S.mode = d.mode; S.modeTouched = true; if (S.mode === "fd" && S.live) S.sel = "live"; else if (S.sel === "live" && S.mode === "today") S.sel = "top7"; render(); return; }
    if (d.tab) { S.tab = d.tab; render(); return; }
    if (d.go) { S.call = null; advanceTo(+d.go); return; }
    if (d.reset) {
      closeOverlay();
      var tour = S.tour;
      reset(true);
      S.tour = tour;
      if (window.FDL3 && window.FDL3.isOnline()) {
        window.FDL3.resetClock().then(function () { syncFromL3(); });
      }
      render();
      if (tour != null) tourGo(0);
      return;
    }
    if (d.send) { send(d.send); return; }
    if (d.fx) { fixAction(d.fx, d.id); return; }
    if (d.live === "approve") { approveLive(); return; }
    if (d.live === "reject-open") { if (S.live && S.live.pending) { S.rejectForm = "live:" + S.live.pending.key; render(); var inp = $("#liveRejectReason"); if (inp) inp.focus(); } return; }
    if (d.live === "reject-confirm") { rejectLive(); return; }
    if (d.live === "reply") { replyLive(); return; }
    if (d.rejectCancel) { S.rejectForm = null; render(); return; }
    if (d.l3Approve) { decideL3Approval(d.l3Approve, d.inc, "approved", actorName()); return; }
    if (d.l3RejectOpen) { S.rejectForm = "l3:" + d.l3RejectOpen; render(); var ri = $("#l3RejectReason-" + d.l3RejectOpen); if (ri) ri.focus(); return; }
    if (d.l3RejectConfirm) { decideL3Approval(d.l3RejectConfirm, d.inc, "rejected", actorName()); return; }
    if (d.l3Send) { sendL3Reply(d.l3Send); return; }
    if (d.comp) { S.comp = d.comp; S.teach = d.comp !== "band"; render(); var te = $("#teach"); if (te) te.scrollIntoView({ block: "nearest", behavior: reduced ? "auto" : "smooth" }); return; }
    if (d.why) {
      S.teach = false;
      if (d.why === "We broke a promise to this guest") S.rule = "Playbook: heat and water · compensation. When we broke a promise to the guest, add goodwill on top of the precedent band. Seen 1× (Lena). Sent to the Playbook inbox for the team lead.";
      else if (d.why === "The guest asked for more") S.rule = "Noted as a disagreement: the rule says a review threat doesn't change the amount. The team lead sees this case with your reason.";
      else S.rule = "Saved with the case: '" + d.why + "'. Reasons that repeat across agents become rule candidates.";
      var activeCase = S.cases[S.sel];
      var activeRsv = (activeCase && activeCase.threadDefs && activeCase.threadDefs[0] && activeCase.threadDefs[0].rsv) || undefined;
      if (window.FDL3 && window.FDL3.isOnline()) {
        window.FDL3.sendAction({
          kind: "teach_back",
          actor: actorName(),
          caseId: S.sel,
          reservationResourceId: activeRsv,
          overrideReason: d.why,
          detail: "Compensation override: 121 € → " + (S.comp === "plus" ? "151 €" : "234 €"),
          proposedRule: S.rule
        }).then(function (r) {
          if (r && r.syncedToLayer3) {
            toast("Teach-back saved to Layer 3", "Persisted to SQLite Playbook rules and broadcast live.");
            syncFromL3();
          } else {
            toast("Teach-back sync warning", (r && (r.error || r.note)) || "Saved locally only.");
          }
        });
      } else {
        toast("Teach-back saved locally", "Layer 3 offline — rule candidate saved in this session.");
      }
      render(); return;
    }
    if (d.call) {
      if (d.call === "start") { S.call = { idx: 0, approved: false, asking: false }; S.tab = "sous"; render(); playCall(); return; }
      if (d.call === "skip") { S.call.idx = C.CALL.length; render(); return; }
      if (d.call === "approve") {
        S.call.asking = true; render();
        var annaInc = matchL3Incident("rsv-3eeb36b503f1", "heating");
        var annaApr = annaInc && (annaInc.approvals || []).find(function (a) { return a.status === "pending"; });
        if (window.FDL3 && window.FDL3.isOnline() && annaApr) {
          window.FDL3.sendAction({
            kind: "approve",
            actor: "Sophie Wendt",
            caseId: "anna",
            approvalId: annaApr.id,
            approvalKey: "anna-callout",
            incidentId: annaInc.id,
            reservationResourceId: "rsv-3eeb36b503f1"
          }).then(function (r) {
            if (!S.call) return;
            S.call.asking = false;
            if (r && r.syncedToLayer3) {
              S.call.approved = true;
              toast("Approved · 11:44 · L3 synced", "Sophie approved the weekend call-out in Layer 3.");
              syncFromL3();
            } else {
              toast("Approval failed", (r && (r.error || r.note)) || "Could not execute Sophie's approval in Layer 3.");
            }
            render();
          });
          return;
        }
        setTimeout(function () { if (!S.call) return; S.call.asking = false; S.call.approved = true; toast("Approved · 11:44", "Sophie approved the weekend call-out from her phone."); render(); }, reduced ? 50 : 900);
        return;
      }
      if (d.call === "end") {
        PATCH.callDone();
        if (window.FDL3 && window.FDL3.isOnline()) {
          window.FDL3.sendAction({
            kind: "tool_event",
            actor: actorName(),
            caseId: "anna",
            reservationResourceId: "rsv-3eeb36b503f1",
            toolName: "book_technician",
            detail: "Kowalczyk booked today 16:00 (180 EUR weekend call-out + hours, approved by Sophie Wendt)."
          }).then(function (r) {
            toast(r && r.syncedToLayer3 ? "Call logged · L3 synced" : "Call logged", "Summary saved to case. Draft to Anna updated.");
            syncFromL3();
          });
        } else {
          toast("Call logged", "Summary saved to the case. Draft to Anna updated.");
        }
        render(); return;
      }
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
    if (t.dataset && t.dataset.act && S.sel !== "live" && S.sel.indexOf("l3:") !== 0) { S.on[S.sel][t.dataset.act] = t.checked; render(); }
    if (t.dataset && t.dataset.l3Target) { S.l3Targets[t.dataset.l3Target] = t.value; }
  });
  document.addEventListener("input", function (ev) {
    if (ev.target.id === "hoText" && S.live) { var h = openLiveHandover(S.live); if (h) S.hoDraft[h.key] = ev.target.value; }
    if (ev.target.dataset && ev.target.dataset.l3Draft) { S.l3Drafts[ev.target.dataset.l3Draft] = ev.target.value; }
  });
  var callTimer = null;
  function playCall() {
    clearTimeout(callTimer);
    if (reduced) { S.call.idx = C.CALL.length; render(); return; }
    var step = function () { if (!S.call || S.call.idx >= C.CALL.length) return; S.call.idx++; render(); callTimer = setTimeout(step, 1700); };
    callTimer = setTimeout(step, 400);
  }
  document.addEventListener("keydown", function (ev) {
    if (ev.target.closest && ev.target.closest("textarea, input, select")) return;
    if (ev.key === "Escape" && $("#overlay").innerHTML) { closeOverlay(); return; }
    if (!S || S.sort !== "sous") return;
    var list = visibleQueue();
    if (!list.length) return;
    var i = list.findIndex(function (c) { return c.id === S.sel; });
    if (ev.key === "j" || ev.key === "J") { S.sel = (list[i + 1] || list[0]).id; render(); }
    if (ev.key === "k" || ev.key === "K") { S.sel = (list[i - 1] || list[list.length - 1]).id; render(); }
    if (ev.key === "Enter" && (ev.ctrlKey || ev.metaKey) && S.sel !== "live" && S.sel.indexOf("l3:") !== 0 && !S.sent[S.sel] && !S.call) send(S.sel);
  });

  /* ---------- boot ---------- */
  if (EMBED) $("#app").classList.add("embed");
  DATA.load().then(function (d) {
    D = d;
    reset(false);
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
      window.FDL3.ready.then(function (ok) {
        if (ok) syncFromL3();
        else render();
      });
      window.FDL3.onEvent(function (ev) {
        if (!S || !ev) return;
        if (ev.type === "snapshot_reset") {
          reset(false);
          toast("Layer 3 Reset", "Clock and live Ops Brain returned to Sat 28 Nov 10:00.");
          syncFromL3();
          return;
        }
        if (ev.type === "approval_decided") toast("Layer 3 Sync", "An approval decision was executed in Layer 3 Ops Brain.");
        else if (ev.type === "conflict_resolved") toast("Layer 3 Sync", "Stale knowledge entry patched in SQLite + Vector Store.");
        else if (ev.type === "teachback_created") toast("Layer 3 Sync", "New Playbook teach-back rule saved.");
        syncFromL3();
      });
    }
  }).catch(function (err) {
    $("#colBoard").innerHTML = '<div class="sous-loading">' + esc(err.message || err) + "</div>";
  });
})();
