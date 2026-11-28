/* Arbio prototype · demo bus between Layer 1 (the guest's phone) and Layer 2 (Sous)
 *
 * Same-origin pages talk over one BroadcastChannel, so the visitor demo and the technician demo
 * stay in sync whether they run in two windows, two tabs or side by side on live.html.
 * Falls back to localStorage events where BroadcastChannel is missing.
 *
 * Messages are { type, data, from, t }:
 *   fd.hello / fd.state        Layer 1 announces itself and publishes a snapshot of the guest's case
 *   sous.hello                 Sous asks the current snapshot
 *   sous.approve {key, who}    one-click approval of an A2 request Front Desk is waiting on
 *   sous.reply {text, who}     a person answers the guest after a handover (shows in the guest chat)
 *   sous.load {id}             open a Front Desk scenario in the visitor demo
 */
window.FDBus = (function () {
  "use strict";
  var NAME = "arbio-demo-bus";
  var id = Math.random().toString(36).slice(2, 9);
  var subs = [];
  var ch = null;
  try { if ("BroadcastChannel" in window) ch = new BroadcastChannel(NAME); } catch (e) { ch = null; }

  function deliver(msg) {
    if (!msg || msg.from === id) return;
    subs.forEach(function (f) { try { f(msg); } catch (e) { console.error(e); } });
  }
  if (ch) ch.onmessage = function (e) { deliver(e.data); };
  else window.addEventListener("storage", function (e) {
    if (e.key !== NAME || !e.newValue) return;
    try { deliver(JSON.parse(e.newValue)); } catch (x) {}
  });

  function post(type, data) {
    var msg = { type: type, data: data || {}, from: id, t: Date.now() };
    try {
      if (ch) ch.postMessage(JSON.parse(JSON.stringify(msg)));
      else localStorage.setItem(NAME, JSON.stringify(msg));
    } catch (e) { console.warn("bus post failed", e); }
  }

  return { id: id, post: post, on: function (f) { subs.push(f); } };
})();
