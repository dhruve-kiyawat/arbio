/* Arbio prototype · Layer 1 → Layer 2 link
 *
 * Runs inside the guest's Stay page. Publishes a guest-safe snapshot of the running scenario
 * to Sous (cases, promises, chat, tool calls, the approval Front Desk is waiting on) and
 * carries Sous's actions back into the engine:
 *   - sous.approve: the scenario's approval step continues (the step must carry l2.key)
 *   - sous.reject:  logs the rejection reason from Sous without approving
 *   - sous.reply:   a person's message appears in the guest chat, signed with their name
 */
(function () {
  "use strict";
  var E = window.FDEngine, BUS = window.FDBus;
  if (!E || !BUS) return;
  var inFrame = window.parent !== window;
  var timer = null;

  function photoName(p) { return !p ? null : typeof p === "string" ? p : "photo"; }

  function snapshot() {
    var st = E.state(), sc = E.scenario(), ctx = E.ctx();
    if (!st || !sc) return null;
    var cur = E.current();
    var pending = st.waiting === "world" && cur && cur.l2 && cur.l2.kind === "approval" ? cur.l2 : null;
    var handovers = [];
    st.log.forEach(function (r, i) {
      if (r.tool === "handover_to_human") {
        handovers.push({ i: i, seq: r.seq != null ? r.seq : i, day: r.day, at: r.at, detail: r.detail });
      }
    });
    return {
      scenarioId: sc.id, isLiveMode: !!sc.isLiveMode,
      situation: sc.situation, guest: sc.guest, title: sc.title, rsv: sc.rsv,
      unit: ctx ? ctx.name : "", lang: sc.lang || (ctx && ctx.lang) || "en",
      clock: st.clock, waiting: st.waiting, nextLabel: st.nextLabel, done: st.done,
      cases: st.cases, promises: st.promises, events: st.events, log: st.log,
      chat: st.chat.map(function (m) {
        return {
          id: m.id, seq: m.seq != null ? m.seq : m.id,
          from: m.from, who: m.who || null, text: m.text || "",
          at: m.at, day: m.day, nx: m.nx || null, photo: photoName(m.photo),
          card: m.card ? m.card.type : null
        };
      }),
      pending: pending, handovers: handovers,
      choice: st.pendingChoice ? { id: st.pendingChoice.id, heldUntil: st.pendingChoice.heldUntil || null, options: st.pendingChoice.options.map(function (o) { return { id: o.id, label: o.label }; }) } : null,
      metrics: st.metrics
    };
  }

  function publish() {
    clearTimeout(timer);
    timer = setTimeout(function () { var s = snapshot(); if (s) BUS.post("fd.state", s); }, 120);
  }
  E.on(publish);

  BUS.on(function (m) {
    var d = m.data || {};
    if (d.to && d.to !== BUS.id) return;
    if (m.type === "sous.hello") { publish(); return; }
    if (m.type === "sous.approve") {
      var st = E.state(), cur = E.current();
      if (st && st.waiting === "world" && cur && cur.l2 && cur.l2.key === d.key) {
        E.log("approval", "Approved in Sous by " + (d.who || "Guest Communication") + " · one click · " + cur.l2.title);
        E.next();
      }
      return;
    }
    if (m.type === "sous.reject") {
      var stR = E.state(), curR = E.current();
      if (stR && stR.waiting === "world" && curR && curR.l2 && curR.l2.key === d.key) {
        var reason = d.reason || "Declined by operator";
        E.log("approval_rejected", "Declined in Sous by " + (d.who || "Guest Communication") + " · " + reason);
        E.say({
          from: "human",
          who: d.who || "Lena · Arbio",
          text: "We are reviewing an alternative option with our team before confirming this request. We'll update you shortly.",
          nx: "Next update within 15 minutes"
        });
      }
      return;
    }
    if (m.type === "sous.reply" && d.text) {
      E.say({ from: "human", who: d.who || "Lena · Arbio", text: d.text, nx: d.nx || null });
      E.log("human_reply", (d.who || "Lena") + " answered from Sous (Layer 2)");
      return;
    }
    // In the demo stage the stage itself switches scenarios; the page alone does it here.
    if (m.type === "sous.load" && !inFrame && window.FD && d.id) window.FD.loadScenario(d.id);
  });

  if (window.FD && window.FD.ready) window.FD.ready.then(function () { BUS.post("fd.hello", {}); publish(); });
})();
