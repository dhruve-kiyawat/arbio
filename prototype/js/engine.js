/* Arbio Front Desk prototype · replay engine (the simulated back end)
 *
 * A scenario is a list of steps on Saturday's clock. The engine runs them in order and
 * pauses in three places:
 *   - waiting "guest":  the guest has to write, tap a chip, send a photo or call (the director's Next does it for them)
 *   - waiting "world":  something happens in the world (a device event, a technician note, time passes)
 *   - waiting "choice": the guest has to pick one of the options on a Choice Card
 * Agent steps run on their own, after a short "typing" delay, because the front desk answers in seconds.
 *
 * Step fields: at, day, guest{text,label,photo,photoLabel,match,auto}, call{lang,lines}, world{label,text},
 * agent{text,nx,final,card}, human{who,text}, calls[[tool,detail]], apply(state,ctx,flags),
 * choice{id,options[{id,label,sub,reply}],heldUntil,branches{id:[steps]},default}, when(flags,state).
 *
 * Rules that keep the guest's words honest:
 *   - Typed text only advances a scripted guest step when it matches that step (guest.match).
 *     Anything else gets its own answer from the brain, and the script keeps waiting.
 *   - A photo only advances a photo step when it is the photo that step needs.
 *   - Every timer belongs to one loaded scenario. Loading or restarting cancels all of them.
 */
window.FDEngine = (function () {
  "use strict";

  var listeners = [], speakers = [];
  var state, sc, ctx, queue = [], msgSeq = 0, eventSeq = 0;
  var stepTimer = null, autoTimer = null, adhoc = [], gen = 0, activeCall = null;
  var flags = { prevention: false, autoplay: false, audio: false, speed: 1 };

  function blank() {
    return {
      scenarioId: null, clock: { day: "", time: "" }, moment: "stay", eyebrow: null,
      cases: [], arrival: null, readiness: null, checkout: null, promises: [], banners: [],
      offers: {}, chat: [], typing: false, typingAdhoc: 0, chips: [], lifeline: null, call: null, notif: null,
      log: [], events: [], waiting: null, nextLabel: "", done: false, pendingChoice: null, choices: {},
      checkoutTime: null, earlyAccess: false, garageNote: null,
      metrics: { agentMsgs: 0, withNext: 0, chasers: 0, firstReplyMs: [] },
      lastGuestAt: 0, chatOpen: false
    };
  }

  function emit() { listeners.forEach(function (f) { try { f(state); } catch (e) { console.error(e); } }); }
  function speak(line) { speakers.forEach(function (f) { try { f(line); } catch (e) {} }); }

  /* ---- timers: every callback is tied to the scenario load that created it ---- */
  function clearAll() {
    clearTimeout(stepTimer); clearTimeout(autoTimer);
    adhoc.forEach(clearTimeout); adhoc = [];
    activeCall = null;
  }
  function stepLater(fn, ms) {
    var g = gen;
    clearTimeout(stepTimer);
    stepTimer = setTimeout(function () { if (g === gen) fn(); }, ms);
  }
  function later(fn, ms) {
    var g = gen;
    var id = setTimeout(function () {
      var i = adhoc.indexOf(id); if (i >= 0) adhoc.splice(i, 1);
      if (g === gen) fn();
    }, ms);
    adhoc.push(id);
  }

  function delayFor(text) {
    var n = (text || "").length;
    return Math.min(1700, 650 + n * 4) / flags.speed;
  }

  function labelFor(st) {
    var t = (st.day ? window.FDData.fmtDate(st.day) + " · " : "") + (st.at || "");
    if (st.world) return t + " · " + st.world.label;
    if (st.call) return t + " · Guest calls the front desk";
    if (st.guest) return t + " · Guest: " + (st.guest.label || st.guest.text).slice(0, 60);
    return t;
  }

  function load(scenario, context) {
    clearAll();
    gen++;
    eventSeq = 0;
    sc = scenario; ctx = context; state = blank();
    state.scenarioId = sc.id;
    state.clock = { day: sc.day, time: sc.start };
    queue = sc.steps.map(clone);
    if (sc.setup) sc.setup(state, ctx, flags);
    pump();
  }

  function clone(st) {
    var c = {};
    for (var k in st) if (Object.prototype.hasOwnProperty.call(st, k)) c[k] = st[k];
    return c;
  }

  function scheduleAuto() {
    clearTimeout(autoTimer);
    if (!flags.autoplay || !state || !state.waiting) return;
    var g = gen, wait = state.waiting === "world" ? 2600 : 2200;
    autoTimer = setTimeout(function () { if (g === gen) next(); }, wait / flags.speed);
  }

  function pump() {
    clearTimeout(stepTimer);
    while (queue.length) {
      var st = queue[0];
      if (st.when && !st.when(flags, state)) { queue.shift(); continue; }
      if (st.world && !st._go) { return pause("world", st); }
      if (st.call && !st._go) { state.chips = [{ label: st.call.label || "Call the front desk", call: true }]; return pause("guest", st); }
      if (st.guest && !st.guest.auto && !st._go) { state.chips = [{ label: st.guest.label || st.guest.text, photo: st.guest.photo }]; return pause("guest", st); }
      if (st.call && st._go && !st._called) { st._called = true; runCall(st); return; }
      if ((st.agent || st.human) && !st._typed) {
        st._typed = true;
        state.typing = st.human ? st.human.who : true;
        state.waiting = null; state.nextLabel = "Front desk is typing…";
        emit();
        stepLater(function () { state.typing = false; exec(queue.shift()); afterExec(); }, st.delay != null ? st.delay / flags.speed : delayFor((st.agent || st.human).text));
        return;
      }
      exec(queue.shift());
      if (afterExecPaused()) return;
    }
    if (sc && sc.isLiveMode) {
      state.waiting = null; state.done = false; state.nextLabel = "Live · listening";
    } else {
      state.waiting = null; state.done = true; state.nextLabel = "End of scenario";
    }
    emit();
  }

  function afterExec() { if (!afterExecPaused()) pump(); }
  function afterExecPaused() {
    if (state.pendingChoice) {
      state.waiting = "choice";
      state.nextLabel = "Guest picks: " + (optionById(state.pendingChoice, state.pendingChoice.default) || state.pendingChoice.options[0]).label;
      emit(); scheduleAuto();
      return true;
    }
    return false;
  }

  function pause(kind, st) {
    state.waiting = kind;
    state.nextLabel = labelFor(st);
    if (kind === "guest" && st.openChat !== false && state.chat.length > 0 && !state.chatOpen) state.wantChat = true;
    emit(); scheduleAuto();
  }

  function stamp(st) {
    if (st.day) state.clock.day = st.day;
    if (st.at) state.clock.time = st.at;
  }

  function log(tool, detail, kind) {
    state.log.push({ seq: ++eventSeq, day: state.clock.day, at: state.clock.time, tool: tool, detail: detail, kind: kind || "call" });
  }

  function pushMsg(m) {
    m.id = ++msgSeq; m.seq = ++eventSeq; m.at = state.clock.time; m.day = state.clock.day;
    state.chat.push(m);
    if (m.from !== "guest" && !state.chatOpen) {
      state.notif = { id: m.id, who: m.from === "human" ? m.who : "Arbio Front Desk", text: m.text };
    }
    return m;
  }

  function noteGuest() { state.lastGuestAt = Date.now(); }
  function noteReply() {
    if (state.lastGuestAt) { state.metrics.firstReplyMs.push(Date.now() - state.lastGuestAt); state.lastGuestAt = 0; }
  }
  function countAgent(nx, final, hasChoice) {
    state.metrics.agentMsgs++;
    if ((typeof nx === "string" && nx) || final || hasChoice) state.metrics.withNext++;
  }

  function exec(st) {
    stamp(st);
    if (st.world) {
      state.events.push({ day: state.clock.day, at: state.clock.time, label: st.world.label, text: st.world.text || "" });
      log("event", st.world.text || st.world.label, "event");
    }
    if (st.guest) {
      state.chips = [];
      pushMsg({ from: "guest", text: st._text || st.guest.text, photo: st._text ? null : (st.guest.photo || null), channel: st.guest.channel || null });
      noteGuest();
      if (st.guest.chaser) state.metrics.chasers++;
    }
    if (st.agent) {
      var m = pushMsg({ from: "agent", text: st.agent.text, nx: st.agent.nx || null, final: !!st.agent.final, card: st.agent.card || null, sys: st.sys || null });
      countAgent(st.agent.nx, st.agent.final, !!st.choice);
      noteReply();
      if (st.choice) { m.card = { type: "choice", id: st.choice.id, options: st.choice.options, heldUntil: st.choice.heldUntil, chosen: null }; }
    }
    if (st.human) {
      pushMsg({ from: "human", who: st.human.who, text: st.human.text, nx: st.human.nx || null });
    }
    if (st.sys && !st.agent) pushMsg({ from: "system", text: st.sys });
    if (st.calls) st.calls.forEach(function (c) { log(c[0], c[1], c[2]); });
    if (st.apply) st.apply(state, ctx, flags);
    if (st.choice) state.pendingChoice = st.choice;
    state.waiting = null;
    emit();
  }

  /* ---- the voice call ---- */
  function runCall(st) {
    var c = st.call;
    stamp(st);
    state.chips = [];
    state.call = { status: "ringing", lines: [], lang: c.lang || "en-GB", title: c.title || "Arbio Front Desk", started: Date.now(), speaker: false };
    state.waiting = null; state.nextLabel = "Call in progress…";
    if (c.calls) c.calls.forEach(function (x) { log(x[0], x[1], x[2]); });
    emit();
    var i = 0;
    activeCall = { finish: finish };
    function finish(early) {
      activeCall = null;
      if (early) log("call_ended", "Guest ended the call · summary still sent by SMS");
      state.call.status = "ended"; emit();
      stepLater(function () { state.call = null; queue.shift(); emit(); pump(); }, 1400 / flags.speed);
    }
    function step() {
      if (!activeCall) return;
      if (i >= c.lines.length) { stepLater(function () { finish(false); }, 900 / flags.speed); return; }
      var line = c.lines[i++];
      state.call.status = "live";
      state.call.lines.push(line);
      if (line.who === "agent") speak({ text: line.text, lang: c.lang || "en-GB" });
      if (line.calls) line.calls.forEach(function (x) { log(x[0], x[1], x[2]); });
      emit();
      var wait = line.who === "agent" ? Math.max(1800, line.text.length * 55) : Math.max(1300, line.text.length * 40);
      stepLater(step, wait / flags.speed);
    }
    stepLater(step, 1100 / flags.speed);
  }
  function endCall() { if (activeCall && state.call && state.call.status !== "ended") { clearTimeout(stepTimer); activeCall.finish(true); } }
  function toggleSpeaker() { if (state.call) { state.call.speaker = !state.call.speaker; emit(); } }

  function optionById(ch, id) { return ch.options.find(function (o) { return o.id === id; }); }

  /* ---- inputs ---- */
  function next() {
    clearTimeout(autoTimer);
    if (!state) return;
    if (state.waiting === "world") { queue[0]._go = true; pump(); }
    else if (state.waiting === "guest") { guestSend(); }
    else if (state.waiting === "choice") { choose(state.pendingChoice.default || state.pendingChoice.options[0].id); }
  }

  /* Sends the scripted guest step. Text, when given, replaces the scripted words (and its photo). */
  function guestSend(text) {
    if (!state || state.waiting !== "guest") return false;
    var st = queue[0];
    st._go = true;
    if (text && st.guest) st._text = text;
    if (st.guest && st.openChat !== false && !state.chatOpen) state.wantChat = true;
    state.chips = [];
    pump();
    return true;
  }

  function choose(optId) {
    var ch = state.pendingChoice;
    if (!ch) return;
    var opt = optionById(ch, optId);
    if (!opt) return;
    state.chat.forEach(function (m) { if (m.card && m.card.type === "choice" && m.card.id === ch.id) m.card.chosen = optId; });
    state.pendingChoice = null;
    state.choices[ch.id] = optId;
    pushMsg({ from: "guest", text: opt.reply || opt.label });
    noteGuest();
    var branch = ((ch.branches || {})[optId] || []).map(clone);
    queue = branch.concat(queue);
    pump();
  }

  function pendingGuestStep() {
    var st = queue[0];
    return state.waiting === "guest" && st && st.guest && !st._go ? st : null;
  }

  /* An answer that is not part of the script: shown after a short typing delay, never touching
     what the script waits for. */
  function replyLater(ans) {
    state.typingAdhoc++;
    emit();
    later(function () {
      state.typingAdhoc = Math.max(0, state.typingAdhoc - 1);
      var nx = typeof ans.nx === "string" ? ans.nx : null;
      pushMsg({ from: "agent", text: ans.text, nx: nx, final: !!ans.final, card: ans.card || null });
      countAgent(nx, ans.final, false);
      noteReply();
      (ans.calls || []).forEach(function (c) { log(c[0], c[1], c[2]); });
      if (ans.apply) ans.apply(state, ctx);
      emit();
    }, delayFor(ans.text));
  }

  /* Free text from the guest. It only advances the script when it matches the step the script
     is waiting for; anything else hits live Layer 3 + Gemini (/api/l1/chat) with FDBrain fallback. */
  function freeText(text) {
    if (!state) return false;
    var st = pendingGuestStep();
    if (st && !st.guest.photo && st.guest.match && st.guest.match.test(text)) return guestSend(text);
    pushMsg({ from: "guest", text: text });
    noteGuest();
    var B = window.FDBrain;
    var L3 = window.FDL3;
    if (L3 && ctx && ctx.r && ctx.r.resourceId && (L3.isOnline() || (sc && sc.isLiveMode))) {
      var g = gen;
      state.typingAdhoc++;
      emit();
      L3.chat(ctx.r.resourceId, text).then(function (ans) {
        if (g !== gen) return;
        state.typingAdhoc = Math.max(0, state.typingAdhoc - 1);
        var nx = typeof ans.nx === "string" ? ans.nx : null;
        pushMsg({ from: "agent", text: ans.text, nx: nx, final: !!ans.final });
        countAgent(nx, ans.final, false);
        noteReply();
        (ans.calls || []).forEach(function (c) { log(c[0], c[1], c[2]); });
        if (ans.guestView && sc && sc.isLiveMode) applyLayer3GuestView(ans.guestView, true);
        emit();
      }).catch(function () {
        if (g !== gen) return;
        state.typingAdhoc = Math.max(0, state.typingAdhoc - 1);
        replyLater(B.answer(text, ctx, state) || B.fallback(text, ctx, state));
      });
      return true;
    }
    replyLater(B.answer(text, ctx, state) || B.fallback(text, ctx, state));
    return true;
  }

  /* Hydrate live Layer 3 GuestCaseView cards, promises, equipment, wifi & outbound guest messages onto the Stay page. */
  function applyLayer3GuestView(gv, replaceAll) {
    if (!state || !gv) return;
    if (gv.clock && sc && sc.isLiveMode) {
      var mDay = gv.clock.slice(0, 10), mTime = gv.clock.slice(11, 16);
      if (mDay) state.clock.day = mDay;
      if (mTime) state.clock.time = mTime;
    }
    if (ctx && ctx.facts) {
      if (Array.isArray(gv.liveEquipment) && gv.liveEquipment.length) {
        gv.liveEquipment.forEach(function (le) {
          var existing = ctx.facts.equipment.find(function (e) { return e.name.toLowerCase() === String(le.name || "").toLowerCase(); });
          if (existing) {
            if (le.status) existing.status = le.status;
            if (le.note != null) existing.note = le.note;
          } else if (le.name) {
            ctx.facts.equipment.push({ name: le.name, status: le.status || "operational", note: le.note || null, location: null, onDemand: false });
          }
        });
      }
      if (gv.verifiedWifi && gv.verifiedWifi.ssid && gv.verifiedWifi.password) {
        ctx.facts.wifi.ssid = gv.verifiedWifi.ssid;
        ctx.facts.wifi.password = gv.verifiedWifi.password;
        if (gv.verifiedWifi.routerLocation) ctx.facts.wifi.router = gv.verifiedWifi.routerLocation;
      }
    }
    if (replaceAll) {
      state.cases = gv.cases || [];
      state.promises = gv.promises || [];
      state.banners = gv.banners || [];
    } else if (gv.cases && gv.cases.length) {
      gv.cases.forEach(function (c) {
        var idx = state.cases.findIndex(function (x) { return x.id === c.id || x.incidentId === c.incidentId; });
        if (idx >= 0) state.cases[idx] = c;
        else state.cases.push(c);
      });
      if (gv.promises && gv.promises.length) {
        gv.promises.forEach(function (p) {
          if (!state.promises.some(function (x) { return x.text === p.text; })) state.promises.push(p);
        });
      }
    }
    // Hydrate Live-Mode Lifeline state from /api/guest-view/:id without exposing unverified codes.
    if (sc && sc.isLiveMode) {
      if (gv.lifeline && gv.lifeline.active) {
        var prevL = state.lifeline || {};
        state.lifeline = {
          hidden: prevL.hidden != null ? prevL.hidden : false,
          shown: !!prevL.shown,
          active: true,
          lockedOut: !!gv.lifeline.lockedOut,
          backupCodeVerified: !!gv.lifeline.backupCodeVerified,
          code: (gv.lifeline.backupCodeVerified && gv.lifeline.code) ? gv.lifeline.code : null,
          instructions: gv.lifeline.instructions || null,
          nightPhone: gv.lifeline.nightPhone || null
        };
      } else if (replaceAll) {
        state.lifeline = null;
      }
    }
    // Surface Layer 3 outbound guest updates ("2. Tell Guest" / Conduit syncs) in Live Mode chat.
    var outbound = gv.outboundMessages || gv.guestMessages || gv.notifications || [];
    if (sc && sc.isLiveMode && Array.isArray(outbound) && outbound.length) {
      if (!state._seenL3Msgs) state._seenL3Msgs = {};
      outbound.forEach(function (om) {
        var key = om.id || om.syncId || ((om.at || om.createdAt || "") + ":" + String(om.body || om.text || "").slice(0, 60));
        if (!key || state._seenL3Msgs[key]) return;
        state._seenL3Msgs[key] = true;
        var txt = om.body || om.text;
        if (txt && !state.chat.some(function (m) { return m.from === "human" && m.text === txt; })) {
          pushMsg({ from: "human", who: om.sentBy || om.who || "Arbio Team", text: txt, nx: om.nx || null });
        }
      });
    }
    emit();
  }

  /* A photo from the guest. It only continues the script when it is the photo the step asked for. */
  function guestPhoto(photo) {
    if (!state) return false;
    var st = pendingGuestStep();
    if (st && st.guest.photo && photo === st.guest.photo) return guestSend();
    pushMsg({ from: "guest", text: "", photo: photo });
    noteGuest();
    var B = window.FDBrain;
    var L3 = window.FDL3;
    if (L3 && L3.isOnline() && sc && sc.isLiveMode && ctx && ctx.r && ctx.r.resourceId) {
      var g = gen;
      state.typingAdhoc++;
      emit();
      L3.chat(ctx.r.resourceId, "Guest uploaded a photo for diagnosis.", photo).then(function (ans) {
        if (g !== gen) return;
        state.typingAdhoc = Math.max(0, state.typingAdhoc - 1);
        var nx = typeof ans.nx === "string" ? ans.nx : null;
        pushMsg({ from: "agent", text: ans.text, nx: nx, final: !!ans.final });
        countAgent(nx, ans.final, false);
        noteReply();
        (ans.calls || []).forEach(function (c) { log(c[0], c[1], c[2]); });
        if (ans.guestView) applyLayer3GuestView(ans.guestView, true);
        emit();
      }).catch(function () {
        if (g !== gen) return;
        state.typingAdhoc = Math.max(0, state.typingAdhoc - 1);
        replyLater(B.photoAck(photo, ctx, state));
      });
      return true;
    }
    replyLater(st && st.guest.photo ? B.wrongPhoto(photo, st.guest, ctx, state) : B.photoAck(photo, ctx, state));
    return true;
  }

  function plusMinutes(hhmm, mins) {
    var p = (hhmm || "10:00").split(":").map(Number), t = p[0] * 60 + p[1] + mins;
    return String(Math.floor(t / 60) % 24).padStart(2, "0") + ":" + String(t % 60).padStart(2, "0");
  }

  function setChatOpen(open) { if (!state) return; state.chatOpen = open; if (open) { state.notif = null; state.wantChat = false; } emit(); }
  function setLifeline(p) { if (state && state.lifeline) { Object.assign(state.lifeline, p); emit(); } }
  function dismissNotif() { if (state) { state.notif = null; emit(); } }
  function setFlag(k, v) { flags[k] = v; if (k === "autoplay") scheduleAuto(); }
  function patch(fn) { fn(state); emit(); }

  return {
    load: load, next: next, guestSend: guestSend, choose: choose, freeText: freeText, guestPhoto: guestPhoto,
    endCall: endCall, toggleSpeaker: toggleSpeaker, setLifeline: setLifeline,
    setChatOpen: setChatOpen, dismissNotif: dismissNotif, setFlag: setFlag, flags: flags, patch: patch, log: function (t, d, k) { log(t, d, k); emit(); },
    applyLayer3GuestView: applyLayer3GuestView,
    state: function () { return state; }, ctx: function () { return ctx; }, scenario: function () { return sc; },
    // Layer 2 link: the step the engine waits on, and a message from a person (Sous) into the guest chat.
    current: function () { return queue[0] || null; },
    say: function (m) { if (!state) return; pushMsg(m); if (m.from !== "guest") noteReply(); emit(); },
    upcoming: function () { return queue.filter(function (s) { return (s.world || s.guest || s.call) && !(s.when && !s.when(flags, state)); }).map(labelFor); },
    on: function (f) { listeners.push(f); }, onSpeak: function (f) { speakers.push(f); },
    plusMinutes: plusMinutes
  };
})();
