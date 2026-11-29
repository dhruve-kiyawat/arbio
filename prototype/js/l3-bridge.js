/* Arbio Unified 3-Layer Bridge (Layer 1 Front Desk ↔ Layer 2 Sous ↔ Layer 3 Ops Control Plane)
 *
 * Connects the Ark-styled Front Desk (stay.html) and Sous (sous.html) live to the Layer 3
 * Express + SQLite + MongoDB Vector + LangChain/Gemini Control Plane on the same origin:
 *   - GET  /api/guest-view/:rsvId  → real GuestCaseView Fix Trackers, Promises, Building Alerts
 *   - POST /api/l1/chat            → real Grounded Context + Layer 3 Event Ingest + Gemini Reply
 *   - POST /api/l2/actions         → real Sous Approvals, Plan Send, KB Patch, Teach-Back Rules
 *   - GET  /api/snapshot           → live Layer 3 incidents, approvals, conflicts, clock
 *   - GET  /api/teachback          → persisted Sous teach-back rule candidates
 *   - GET  /api/stream (SSE)       → real-time Layer 3 push updates back to Layer 1 & Layer 2
 *
 * Degrades gracefully when opened offline without the Layer 3 server.
 */
window.FDL3 = (function () {
  "use strict";

  var online = false;
  var sse = null;
  var listeners = [];

  function notify(evType, payload) {
    listeners.forEach(function (fn) {
      try { fn({ type: evType, payload: payload }); } catch (e) {}
    });
  }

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
      sse.onopen = function () {
        var was = online;
        online = true;
        if (!was) notify("connection_changed", { online: true });
      };
      sse.onerror = function () {
        if (sse && sse.readyState === EventSource.CLOSED) {
          online = false;
          sse = null;
          notify("connection_changed", { online: false });
        }
      };
      var types = [
        "event_processed",
        "approval_decided",
        "incident_updated",
        "incident_closed",
        "ticket_updated",
        "conflict_resolved",
        "teachback_created",
        "clock_advanced",
        "snapshot_reset"
      ];
      types.forEach(function (evType) {
        sse.addEventListener(evType, function (ev) {
          var payload = null;
          try { payload = JSON.parse(ev.data); } catch (e) {}
          notify(evType, payload);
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
      return r.text().then(function (txt) {
        var data = null;
        try { data = txt ? JSON.parse(txt) : null; } catch (e) {}
        if (!r.ok) {
          var err = new Error((data && data.error) || ("HTTP " + r.status));
          err.status = r.status;
          err.data = data;
          throw err;
        }
        return data;
      });
    });
  }

  function getJson(url) {
    return fetch(url)
      .then(function (r) {
        if (!r.ok) return null;
        return r.json();
      })
      .catch(function () { return null; });
  }

  function fetchGuestView(rsvId) {
    return getJson("/api/guest-view/" + encodeURIComponent(rsvId));
  }

  function fetchContext(rsvId) {
    return getJson("/api/context/" + encodeURIComponent(rsvId));
  }

  function fetchSnapshot() {
    return getJson("/api/snapshot");
  }

  function fetchTeachBack() {
    return getJson("/api/teachback").then(function (list) {
      return Array.isArray(list) ? list : [];
    });
  }

  function chat(rsvId, text, photo) {
    var payload = {
      reservationResourceId: rsvId,
      text: text,
      useAi: true
    };
    if (photo) {
      payload.photo = typeof photo === "string" ? photo : (photo.dataUrl ? String(photo.dataUrl).slice(0, 64000) : "photo");
    }
    return postJson("/api/l1/chat", payload);
  }

  function sendAction(payload) {
    return postJson("/api/l2/actions", payload).catch(function (err) {
      return {
        ok: false,
        syncedToLayer3: false,
        status: err && err.status ? err.status : 0,
        error: (err && err.message) || "Layer 3 unavailable"
      };
    });
  }

  function advanceClock(targetTimeIso, situationFilter) {
    var body = { targetTimeIso: targetTimeIso };
    if (situationFilter) body.situationFilter = situationFilter;
    return postJson("/api/clock/advance", body).catch(function (err) {
      return { ok: false, error: (err && err.message) || "Clock advance failed" };
    });
  }

  function resetClock() {
    return postJson("/api/clock/reset", {}).catch(function (err) {
      return { ok: false, error: (err && err.message) || "Clock reset failed" };
    });
  }

  function onEvent(fn) {
    listeners.push(fn);
  }

  var ready = checkHealth();

  return {
    ready: ready,
    checkHealth: checkHealth,
    isOnline: function () { return online; },
    fetchGuestView: fetchGuestView,
    fetchContext: fetchContext,
    fetchSnapshot: fetchSnapshot,
    fetchTeachBack: fetchTeachBack,
    chat: chat,
    sendAction: sendAction,
    advanceClock: advanceClock,
    resetClock: resetClock,
    onEvent: onEvent
  };
})();
