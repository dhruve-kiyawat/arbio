/* Arbio Front Desk prototype · demo stage (director panel)
 * Drives the engine inside the phone's iframe: pick a scenario, advance the world clock,
 * watch the tool calls and the guest-side metrics. Keyboard: Space next · A auto · R restart · 1–6 scenario.
 */
(function () {
  "use strict";
  var Q = new URLSearchParams(location.search);
  if (Q.get("embed") === "1") document.documentElement.classList.add("embed");
  function initPhoneTheme() {
    var q = Q.get("theme");
    if (q === "dark" || q === "light") return q;
    try {
      var a = localStorage.getItem("arbio-theme");
      if (a === "dark" || a === "light") return a;
      var f = localStorage.getItem("fd-theme");
      if (f === "dark" || f === "light") return f;
    } catch (e) {}
    return "light";
  }
  var frame = document.getElementById("stay");
  var FD = null, E = null, SC = null, DATA = null, current = null, logCount = 0, phoneTheme = initPhoneTheme();
  function $(id) { return document.getElementById(id); }
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }

  /* scale the phone to the window height */
  function fit() {
    var d = $("device"), wrap = $("device-wrap");
    var narrow = window.innerWidth <= 1180;
    var avail = narrow ? Math.min(window.innerHeight * 0.95, 900) : window.innerHeight - 40;
    var s = Math.min(1, avail / 868, (wrap.clientWidth || 414) / 414);
    d.style.transform = "scale(" + s + ")";
    wrap.style.height = narrow ? 868 * s + "px" : "";
    d.style.margin = narrow ? (-(868 * (1 - s)) / 2) + "px " + (-(414 * (1 - s)) / 2) + "px" : "";
  }
  window.addEventListener("resize", fit);

  frame.addEventListener("load", function () {
    FD = frame.contentWindow.FD; E = FD.engine; SC = frame.contentWindow.FDScenarios; DATA = frame.contentWindow.FDData;
    FD.ready.then(function () {
      buildScenarios();
      E.on(onState);
      E.onSpeak(speak);
      FD.onTheme(function (mode) { markTheme(mode); syncBar(E.state()); });
      setPhoneTheme(phoneTheme);
      select((location.hash || "").slice(1) || "anna");
      fit();
    });
  });

  function buildScenarios() {
    $("scenarios").innerHTML = SC.list.map(function (s, i) {
      return '<button type="button" class="sc" data-sc="' + s.id + '" aria-pressed="false"><span class="mono">' + (i + 1) + " · " + s.situation + " · " + esc(s.guest) + "</span><b>" + esc(s.title) + "</b><small>" + esc(s.blurb) + "</small></button>";
    }).join("");
  }

  function select(id) {
    current = SC.byId(id) || SC.list[0];
    if (location.hash.slice(1) !== current.id) history.replaceState(null, "", "#" + current.id);
    document.querySelectorAll(".sc").forEach(function (b) { b.setAttribute("aria-pressed", String(b.getAttribute("data-sc") === current.id)); });
    $("t-prev").hidden = !(current.flags && current.flags.indexOf("prevention") >= 0);
    logCount = 0;
    $("log").innerHTML = "";
    if (window.speechSynthesis) window.speechSynthesis.cancel();
    FD.loadScenario(current.id);
  }

  function onState(st) {
    if (!st || !current) return;
    // clock + status bar
    $("clock").textContent = st.clock.time;
    $("clock-day").textContent = DATA.fmtDate(st.clock.day) + " · " + current.situation + " · " + current.guest;
    $("sb-time").textContent = st.clock.time;
    var lvl = st.battery != null ? st.battery : current.battery;
    $("sb-pct").textContent = Math.round(lvl * 100) + "%";
    $("sb-lvl").style.setProperty("--lvl", lvl);
    $("sb-batt").classList.toggle("low", lvl < 0.2);
    syncBar(st);

    // next button
    var btn = $("next");
    if (st.waiting) {
      btn.disabled = false;
      var cur = E.current && E.current();
      var l2 = st.waiting === "world" && cur && cur.l2 && cur.l2.kind === "approval";
      $("next-k").textContent = l2 ? "Waiting for " + String(cur.l2.approver).split(" · ")[0] + " in Sous (technician demo) · or approve here"
        : st.waiting === "world" ? "Next in the world" : st.waiting === "choice" ? "Guest decides (or tap on the phone)" : "Guest's turn (or type on the phone)";
      $("next-l").textContent = st.nextLabel;
    } else {
      btn.disabled = !st.done;
      $("next-k").textContent = st.done ? "Scenario complete" : "Front desk at work";
      $("next-l").textContent = st.done ? "Restart, or pick another scenario" : st.nextLabel || "…";
    }

    // log
    var log = $("log");
    if (st.log.length < logCount) { log.innerHTML = ""; logCount = 0; }
    if (st.log.length > logCount) { var empty = log.querySelector(".empty"); if (empty) empty.remove(); }
    for (var i = logCount; i < st.log.length; i++) {
      var r = st.log[i];
      var row = document.createElement("div");
      row.className = "row" + (r.kind === "event" ? " ev" : "");
      row.innerHTML = r.kind === "event"
        ? '<span class="t">' + esc(r.at) + '</span><span class="d">' + esc(r.detail) + "</span>"
        : '<span class="t">' + esc(r.at) + '</span><span class="k">' + esc(r.tool) + '</span><span class="d">' + esc(r.detail) + "</span>";
      log.appendChild(row);
    }
    if (st.log.length !== logCount) { logCount = st.log.length; log.scrollTop = log.scrollHeight; }
    if (!st.log.length && !log.children.length) log.innerHTML = '<div class="empty">Tool calls and world events appear here as the day plays.</div>';

    // metrics
    $("m-chase").textContent = String(st.metrics.chasers);
    $("m-chase-s").innerHTML = "Chasers from the guest · today's script: <b>" + (current.todayChasers || 0) + "</b>";
    var m = st.metrics;
    $("m-next").textContent = m.agentMsgs ? Math.round(100 * m.withNext / m.agentMsgs) + " %" : "–";
    var fr = m.firstReplyMs;
    $("m-first").textContent = fr.length ? (fr.reduce(function (a, b) { return a + b; }, 0) / fr.length / 1000).toFixed(1) + " s" : "–";

    // upcoming
    var up = E.upcoming().slice(0, 6);
    $("upcoming").innerHTML = up.length ? up.map(function (l) { return "<li>" + esc(l) + "</li>"; }).join("") : '<li style="color:var(--st-muted)">Nothing left in this scenario.</li>';
  }

  /* voice: spoken from the stage window, which has the user's click */
  function speak(line) {
    if (!E.flags.audio || !window.speechSynthesis) return;
    var u = new SpeechSynthesisUtterance(line.text);
    u.lang = line.lang;
    var v = window.speechSynthesis.getVoices().find(function (x) { return x.lang && x.lang.toLowerCase().indexOf(line.lang.slice(0, 2).toLowerCase()) === 0; });
    if (v) u.voice = v;
    u.rate = 1.04;
    window.speechSynthesis.speak(u);
  }

  /* The status bar follows the phone's real theme (set from the stage or inside the phone), and
     flips when Lifeline or the call cover the screen in the inverse colours. */
  function syncBar(st) {
    if (!FD) return;
    var pageDark = FD.theme() === "dark";
    var inverse = !!(st && (st.call || (st.lifeline && !st.lifeline.hidden)));
    var darkBar = pageDark !== inverse;
    $("statusbar").classList.toggle("dark", darkBar);
    $("screen").style.background = darkBar ? "#121212" : "#ffffff";
    $("screen").classList.toggle("darkmode", pageDark);
  }
  function markTheme(mode) {
    phoneTheme = mode;
    document.querySelectorAll("button[data-theme]").forEach(function (b) { b.setAttribute("aria-pressed", String(b.getAttribute("data-theme") === mode)); });
  }
  function setPhoneTheme(mode, fromUser) {
    if (mode !== "dark" && mode !== "light") return;
    phoneTheme = mode;
    if (FD) FD.setTheme(mode, !!fromUser);
    markTheme(mode);
    syncBar(E && E.state());
  }

  window.addEventListener("message", function (ev) {
    if (ev.origin && ev.origin !== location.origin) return;
    var d = ev.data;
    if (d && d.type === "arbio:theme" && (d.theme === "light" || d.theme === "dark")) {
      setPhoneTheme(d.theme, false);
    }
  });

  function toggle(id, flag) {
    var b = $(id), on = b.getAttribute("aria-pressed") !== "true";
    b.setAttribute("aria-pressed", String(on));
    E.setFlag(flag, on);
    return on;
  }

  document.addEventListener("click", function (e) {
    var sc = e.target.closest("[data-sc]");
    if (sc) { select(sc.getAttribute("data-sc")); return; }
    var th = e.target.closest("button[data-theme]");
    if (th) { setPhoneTheme(th.getAttribute("data-theme"), true); return; }
  });
  $("next").addEventListener("click", function () { var st = E.state(); if (st && st.done) select(current.id); else E.next(); });
  $("t-auto").addEventListener("click", function () { toggle("t-auto", "autoplay"); });
  $("t-audio").addEventListener("click", function () { var on = toggle("t-audio", "audio"); if (!on && window.speechSynthesis) window.speechSynthesis.cancel(); });
  $("t-prev").addEventListener("click", function () { toggle("t-prev", "prevention"); select(current.id); });
  $("t-reset").addEventListener("click", function () { select(current.id); });

  function handleKey(key) {
    if (!E || !current) return false;
    if (key === " " || key === "ArrowRight") { $("next").click(); return true; }
    if (key === "a" || key === "A") { $("t-auto").click(); return true; }
    if (key === "r" || key === "R") { select(current.id); return true; }
    if (/^[1-6]$/.test(key) && SC) { select(SC.list[Number(key) - 1].id); return true; }
    return false;
  }
  document.addEventListener("keydown", function (e) {
    if (e.target.closest && e.target.closest("input, textarea, select")) return;
    if ((e.key === " " || e.key === "ArrowRight") && e.target.closest && e.target.closest("button:not(#next)")) return;
    if (handleKey(e.key) && (e.key === " " || e.key === "ArrowRight")) e.preventDefault();
  });
  // Keys pressed inside the phone are forwarded here by stay.js.
  window.FDStage = { key: handleKey, setTheme: function (m) { setPhoneTheme(m, false); } };
  markTheme(phoneTheme);
  window.addEventListener("hashchange", function () { var id = location.hash.slice(1); if (SC && current && id && id !== current.id) select(id); });
  // Sous (the technician demo) can open a scenario here, so both screens show the same guest.
  if (window.FDBus) window.FDBus.on(function (m) { if (m.type === "sous.load" && m.data && m.data.id && SC && SC.byId(m.data.id)) select(m.data.id); });
  fit();
})();
