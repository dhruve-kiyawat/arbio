/* Arbio Unified 3-Layer Bridge (Layer 1 Front Desk ↔ Layer 2 Sous ↔ Layer 3 Ops Control Plane)
 *
 * Connects the Ark-styled Front Desk (stay.html) and Sous (sous.html) live to the Layer 3
 * Express + SQLite + MongoDB Vector + LangChain/Gemini Control Plane on the same origin:
 *   - GET  /api/guest-view/:rsvId  → real GuestCaseView Fix Trackers, Promises, Building Alerts
 *   - POST /api/l1/chat            → real Grounded Context + Layer 3 Event Ingest + Gemini Reply
 *   - POST /api/l2/actions         → real Sous Approvals, Plan Send, KB Patch, Teach-Back Rules
 *   - GET  /api/stream (SSE)       → real-time Layer 3 push updates back to Layer 1 & Layer 2
 *
 * Degrades gracefully when opened offline without the Layer 3 server.
 */
window.FDL3 = (function () {
  "use strict";

  var online = false;
  var sse = null;
  var listeners = [];

  function checkHealth() {
    return fetch("/api/health")
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (data) {
        online = !!(data && data.ok);
        if (online) connectSse();
        return online;
      })
      .catch(function () { online = false; return false; });
  }

  function connectSse() {
    if (sse || typeof EventSource === "undefined") return;
    try {
      sse = new EventSource("/api/stream");
      var types = [
        "event_processed",
        "approval_decided",
        "incident_updated",
        "incident_closed",
        "ticket_updated",
        "conflict_resolved",
        "snapshot_reset"
      ];
      types.forEach(function (evType) {
        sse.addEventListener(evType, function (ev) {
          var payload = null;
          try { payload = JSON.parse(ev.data); } catch (e) {}
          listeners.forEach(function (fn) {
            try { fn({ type: evType, payload: payload }); } catch (e) {}
          });
        });
      });
    } catch (e) {
      sse = null;
    }
  }

  function postJson(url, body) {
    return fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body || {})
    }).then(function (r) {
      if (!r.ok) throw new Error("HTTP " + r.status);
      return r.json();
    });
  }

  function fetchGuestView(rsvId) {
    return fetch("/api/guest-view/" + encodeURIComponent(rsvId))
      .then(function (r) { return r.ok ? r.json() : null; })
      .catch(function () { return null; });
  }

  function chat(rsvId, text) {
    return postJson("/api/l1/chat", {
      reservationResourceId: rsvId,
      text: text,
      useAi: true
    });
  }

  function sendAction(payload) {
    return postJson("/api/l2/actions", payload).catch(function () { return null; });
  }

  function fetchSnapshot() {
    return fetch("/api/snapshot")
      .then(function (r) { return r.ok ? r.json() : null; })
      .catch(function () { return null; });
  }

  function onEvent(fn) {
    listeners.push(fn);
  }

  var ready = checkHealth();

  return {
    ready: ready,
    isOnline: function () { return online; },
    fetchGuestView: fetchGuestView,
    fetchSnapshot: fetchSnapshot,
    chat: chat,
    sendAction: sendAction,
    onEvent: onEvent
  };
})();
