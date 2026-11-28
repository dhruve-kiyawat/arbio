#!/usr/bin/env node
/**
 * Arbio Front Desk & Sous — Pure-Node Automated Stress-Test Harness
 *
 * Loads and executes the ACTUAL unmodified prototype JS files in isolated Node `vm`
 * sandboxes with lightweight DOM, localStorage, BroadcastChannel, fetch, and virtual
 * timer mocks.
 *
 * Usage:
 *   node runner.mjs --baseline-only [--json report.json] [--summary summary.md]
 *   node runner.mjs --all           [--json report.json] [--summary summary.md]
 *   node runner.mjs --stress-only   [--file path.json] [--id ST01,ST02]
 *   node runner.mjs --no-write      (stdout only)
 */

import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PROTO_DIR = path.resolve(__dirname, "..");
const JS_DIR = path.join(PROTO_DIR, "js");
const DATA_DIR = path.resolve(PROTO_DIR, "../../arbio-bbh-2026/data");

const STRESS_FILES = [
  path.join(__dirname, "situations-emergencies.json"),
  path.join(__dirname, "situations-access-stay.json"),
  path.join(__dirname, "situations-guest-comms.json"),
];

// ============================================================================
// 1. CLI Parsing
// ============================================================================
function parseArgs(argv) {
  const opts = {
    mode: "all", // "baseline" | "stress" | "all"
    jsonOut: path.join(__dirname, "report.json"),
    summaryOut: path.join(__dirname, "summary.md"),
    noWrite: false,
    files: [],
    ids: null,
    quiet: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--baseline-only") opts.mode = "baseline";
    else if (a === "--stress-only") opts.mode = "stress";
    else if (a === "--all") opts.mode = "all";
    else if (a === "--no-write") opts.noWrite = true;
    else if (a === "--quiet") opts.quiet = true;
    else if (a === "--json" && argv[i + 1]) opts.jsonOut = path.resolve(argv[++i]);
    else if (a === "--summary" && argv[i + 1]) opts.summaryOut = path.resolve(argv[++i]);
    else if (a === "--file" && argv[i + 1]) opts.files.push(path.resolve(argv[++i]));
    else if (a === "--id" && argv[i + 1]) {
      opts.ids = new Set(argv[++i].split(",").map((s) => s.trim()).filter(Boolean));
    }
  }
  return opts;
}

// ============================================================================
// 2. Lightweight DOM + HTML Parser + Selector Engine
// ============================================================================
const VOID_TAGS = new Set([
  "area", "base", "br", "col", "embed", "hr", "img", "input", "link",
  "meta", "param", "source", "track", "wbr",
]);

function decodeEntities(str) {
  return String(str)
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&");
}

function encodeAttr(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function encodeText(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function camelToKebab(prop) {
  return prop.replace(/[A-Z]/g, (m) => "-" + m.toLowerCase());
}
function kebabToCamel(attr) {
  return attr.replace(/-([a-z])/g, (_, c) => c.toUpperCase());
}

class MockNode {
  constructor(nodeType, ownerDocument) {
    this.nodeType = nodeType;
    this.ownerDocument = ownerDocument;
    this.parentNode = null;
    this.childNodes = [];
  }
  get firstChild() { return this.childNodes[0] || null; }
  get lastChild() { return this.childNodes[this.childNodes.length - 1] || null; }
  get nextSibling() {
    if (!this.parentNode) return null;
    const idx = this.parentNode.childNodes.indexOf(this);
    return idx >= 0 ? this.parentNode.childNodes[idx + 1] || null : null;
  }
  get children() { return this.childNodes.filter((n) => n.nodeType === 1); }
  appendChild(child) {
    if (!child) return child;
    if (child.parentNode) child.parentNode.removeChild(child);
    child.parentNode = this;
    this.childNodes.push(child);
    return child;
  }
  insertBefore(newNode, refNode) {
    if (!refNode) return this.appendChild(newNode);
    const idx = this.childNodes.indexOf(refNode);
    if (idx < 0) return this.appendChild(newNode);
    if (newNode.parentNode) newNode.parentNode.removeChild(newNode);
    newNode.parentNode = this;
    this.childNodes.splice(idx, 0, newNode);
    return newNode;
  }
  replaceChild(newNode, oldNode) {
    const idx = this.childNodes.indexOf(oldNode);
    if (idx < 0) return oldNode;
    if (newNode.parentNode) newNode.parentNode.removeChild(newNode);
    oldNode.parentNode = null;
    newNode.parentNode = this;
    this.childNodes[idx] = newNode;
    return oldNode;
  }
  removeChild(child) {
    const idx = this.childNodes.indexOf(child);
    if (idx >= 0) {
      this.childNodes.splice(idx, 1);
      child.parentNode = null;
    }
    return child;
  }
  remove() {
    if (this.parentNode) this.parentNode.removeChild(this);
  }
}

class MockText extends MockNode {
  constructor(text, ownerDocument) {
    super(3, ownerDocument);
    this.data = String(text);
  }
  get textContent() { return this.data; }
  set textContent(v) { this.data = String(v == null ? "" : v); }
}

class MockClassList {
  constructor(el) { this._el = el; }
  _list() {
    const raw = this._el.getAttribute("class") || "";
    return raw.trim() ? raw.trim().split(/\s+/) : [];
  }
  _save(arr) {
    const uniq = [...new Set(arr.filter(Boolean))];
    if (uniq.length) this._el.setAttribute("class", uniq.join(" "));
    else this._el.removeAttribute("class");
  }
  add(...cls) { this._save([...this._list(), ...cls]); }
  remove(...cls) {
    const drop = new Set(cls);
    this._save(this._list().filter((c) => !drop.has(c)));
  }
  contains(c) { return this._list().includes(c); }
  toggle(c, force) {
    const has = this.contains(c);
    const want = force !== undefined ? Boolean(force) : !has;
    if (want) this.add(c); else this.remove(c);
    return want;
  }
}

function parseSimpleSelector(part) {
  const res = { tag: null, id: null, classes: [], attrs: [] };
  let s = part.trim();
  if (!s || s === "*") return res;
  // Extract [attr=val] or [attr]
  s = s.replace(/\[([^\]=]+)(?:=(?:"([^"]*)"|'([^']*)'|([^\]]*)))?\]/g, (_, name, v1, v2, v3) => {
    const val = v1 !== undefined ? v1 : v2 !== undefined ? v2 : v3 !== undefined ? v3 : null;
    res.attrs.push({ name: name.trim().toLowerCase(), val });
    return "";
  });
  // Extract #id
  s = s.replace(/#([a-zA-Z0-9_-]+)/g, (_, id) => { res.id = id; return ""; });
  // Extract .class
  s = s.replace(/\.([a-zA-Z0-9_-]+)/g, (_, cls) => { res.classes.push(cls); return ""; });
  if (s.trim()) res.tag = s.trim().toLowerCase();
  return res;
}

function matchesSimple(el, parsed) {
  if (!el || el.nodeType !== 1) return false;
  if (parsed.tag && el.tagName.toLowerCase() !== parsed.tag) return false;
  if (parsed.id && el.id !== parsed.id) return false;
  for (const c of parsed.classes) {
    if (!el.classList.contains(c)) return false;
  }
  for (const a of parsed.attrs) {
    if (!el.hasAttribute(a.name)) return false;
    if (a.val !== null && el.getAttribute(a.name) !== a.val) return false;
  }
  return true;
}

function matchesSingleSelector(el, selector) {
  // Split by descendant/child combinators outside brackets
  const tokens = [];
  let buf = "", inBr = 0;
  for (let i = 0; i < selector.length; i++) {
    const ch = selector[i];
    if (ch === "[") inBr++;
    else if (ch === "]") inBr = Math.max(0, inBr - 1);
    if (inBr === 0 && (ch === ">" || /\s/.test(ch))) {
      if (buf.trim()) tokens.push({ type: "sel", val: buf.trim() });
      buf = "";
      if (ch === ">") tokens.push({ type: "comb", val: ">" });
      else if (tokens.length && tokens[tokens.length - 1].type !== "comb") {
        tokens.push({ type: "comb", val: " " });
      }
    } else {
      buf += ch;
    }
  }
  if (buf.trim()) tokens.push({ type: "sel", val: buf.trim() });
  while (tokens.length && tokens[tokens.length - 1].type === "comb") tokens.pop();
  if (!tokens.length) return false;

  const last = tokens[tokens.length - 1];
  if (!matchesSimple(el, parseSimpleSelector(last.val))) return false;

  let cur = el;
  for (let i = tokens.length - 2; i >= 0; i -= 2) {
    const comb = tokens[i].val;
    const prevSel = parseSimpleSelector(tokens[i - 1].val);
    if (comb === ">") {
      cur = cur.parentNode;
      if (!cur || !matchesSimple(cur, prevSel)) return false;
    } else {
      let anc = cur.parentNode;
      let found = null;
      while (anc && anc.nodeType === 1) {
        if (matchesSimple(anc, prevSel)) { found = anc; break; }
        anc = anc.parentNode;
      }
      if (!found) return false;
      cur = found;
    }
  }
  return true;
}

function matchesSelectorList(el, selectorList) {
  // Split by comma outside brackets
  const parts = [];
  let buf = "", inBr = 0;
  for (let i = 0; i < selectorList.length; i++) {
    const ch = selectorList[i];
    if (ch === "[") inBr++;
    else if (ch === "]") inBr = Math.max(0, inBr - 1);
    if (ch === "," && inBr === 0) {
      parts.push(buf.trim());
      buf = "";
    } else buf += ch;
  }
  if (buf.trim()) parts.push(buf.trim());
  return parts.some((p) => p && matchesSingleSelector(el, p));
}

function parseHTMLInto(parent, html, doc) {
  parent.childNodes = [];
  const src = String(html || "");
  const stack = [parent];
  let i = 0;
  const len = src.length;

  while (i < len) {
    const lt = src.indexOf("<", i);
    if (lt < 0) {
      const txt = src.slice(i);
      if (txt) stack[stack.length - 1].appendChild(new MockText(decodeEntities(txt), doc));
      break;
    }
    if (lt > i) {
      const txt = src.slice(i, lt);
      stack[stack.length - 1].appendChild(new MockText(decodeEntities(txt), doc));
    }
    // Comment or doctype
    if (src.startsWith("<!--", lt)) {
      const end = src.indexOf("-->", lt + 4);
      i = end < 0 ? len : end + 3;
      continue;
    }
    if (src.startsWith("<!", lt)) {
      const end = src.indexOf(">", lt + 2);
      i = end < 0 ? len : end + 1;
      continue;
    }
    // Closing tag
    if (src[lt + 1] === "/") {
      const gt = src.indexOf(">", lt + 2);
      if (gt < 0) break;
      const closeTag = src.slice(lt + 2, gt).trim().toLowerCase();
      for (let k = stack.length - 1; k >= 1; k--) {
        if (stack[k].tagName.toLowerCase() === closeTag) {
          stack.length = k;
          break;
        }
      }
      i = gt + 1;
      continue;
    }
    // Opening tag: scan respecting quotes
    let j = lt + 1;
    let tagEnd = -1;
    let quote = null;
    while (j < len) {
      const ch = src[j];
      if (quote) {
        if (ch === quote) quote = null;
      } else {
        if (ch === '"' || ch === "'") quote = ch;
        else if (ch === ">") { tagEnd = j; break; }
      }
      j++;
    }
    if (tagEnd < 0) {
      // Malformed '<', treat as text
      stack[stack.length - 1].appendChild(new MockText(decodeEntities(src.slice(lt)), doc));
      break;
    }
    let inside = src.slice(lt + 1, tagEnd).trim();
    let selfClosing = false;
    if (inside.endsWith("/")) {
      selfClosing = true;
      inside = inside.slice(0, -1).trim();
    }
    const tagMatch = inside.match(/^([a-zA-Z][a-zA-Z0-9:-]*)/);
    if (!tagMatch) {
      // Not a real tag (e.g. "< 5")
      stack[stack.length - 1].appendChild(new MockText(decodeEntities(src.slice(lt, tagEnd + 1)), doc));
      i = tagEnd + 1;
      continue;
    }
    const tagName = tagMatch[1].toLowerCase();
    const attrStr = inside.slice(tagMatch[0].length);
    const el = doc.createElement(tagName);
    const attrRe = /([a-zA-Z_:][a-zA-Z0-9_.:-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
    let am;
    while ((am = attrRe.exec(attrStr)) !== null) {
      const aName = am[1].toLowerCase();
      const aVal = am[2] !== undefined ? am[2] : am[3] !== undefined ? am[3] : am[4] !== undefined ? am[4] : "";
      el.setAttribute(aName, decodeEntities(aVal));
    }
    stack[stack.length - 1].appendChild(el);
    if (tagName === "script" || tagName === "style") {
      // Consume raw content up to matching closing tag
      const closeRe = new RegExp(`</${tagName}\\s*>`, "i");
      const rest = src.slice(tagEnd + 1);
      const cm = closeRe.exec(rest);
      if (cm) {
        if (cm.index > 0) el.appendChild(new MockText(rest.slice(0, cm.index), doc));
        i = tagEnd + 1 + cm.index + cm[0].length;
      } else {
        el.appendChild(new MockText(rest, doc));
        i = len;
      }
      continue;
    }
    if (!selfClosing && !VOID_TAGS.has(tagName)) {
      stack.push(el);
    }
    i = tagEnd + 1;
  }
}

function serializeChildren(node) {
  let out = "";
  for (const ch of node.childNodes) {
    if (ch.nodeType === 3) {
      out += encodeText(ch.data);
    } else if (ch.nodeType === 1) {
      out += ch.outerHTML;
    }
  }
  return out;
}

class MockElement extends MockNode {
  constructor(tagName, ownerDocument) {
    super(1, ownerDocument);
    this.tagName = tagName.toUpperCase();
    this.attributes = new Map();
    this._listeners = new Map();
    this.style = {};
    this.scrollTop = 0;
    this.scrollHeight = 100;
    this.clientHeight = 100;
    this.inert = false;
    this.files = [];
    this._value = "";
    this._checked = false;
    this.classList = new MockClassList(this);
    this.dataset = new Proxy({}, {
      get: (_, prop) => {
        if (typeof prop !== "string") return undefined;
        const k = "data-" + camelToKebab(prop);
        return this.attributes.has(k) ? this.attributes.get(k) : undefined;
      },
      set: (_, prop, val) => {
        const k = "data-" + camelToKebab(prop);
        this.attributes.set(k, String(val));
        return true;
      },
      has: (_, prop) => this.attributes.has("data-" + camelToKebab(String(prop))),
      ownKeys: () => [...this.attributes.keys()].filter((k) => k.startsWith("data-")).map((k) => kebabToCamel(k.slice(5))),
      getOwnPropertyDescriptor: (_, prop) => {
        const k = "data-" + camelToKebab(String(prop));
        if (!this.attributes.has(k)) return undefined;
        return { enumerable: true, configurable: true, value: this.attributes.get(k) };
      },
    });
  }
  get id() { return this.attributes.get("id") || ""; }
  set id(v) { this.setAttribute("id", v); }
  get className() { return this.attributes.get("class") || ""; }
  set className(v) { this.setAttribute("class", v); }
  get hidden() { return this.attributes.has("hidden"); }
  set hidden(v) { if (v) this.setAttribute("hidden", ""); else this.removeAttribute("hidden"); }
  get disabled() { return this.attributes.has("disabled"); }
  set disabled(v) { if (v) this.setAttribute("disabled", ""); else this.removeAttribute("disabled"); }
  get checked() { return this._checked || this.attributes.has("checked"); }
  set checked(v) {
    this._checked = Boolean(v);
    if (v) this.setAttribute("checked", ""); else this.removeAttribute("checked");
  }
  get value() {
    if (this.tagName === "TEXTAREA" && !this._valueTouched) return this.textContent;
    if (this._valueTouched) return this._value;
    return this.attributes.get("value") || "";
  }
  set value(v) {
    this._valueTouched = true;
    this._value = String(v == null ? "" : v);
    if (this.tagName === "TEXTAREA") this.textContent = this._value;
  }
  get placeholder() { return this.attributes.get("placeholder") || ""; }
  set placeholder(v) { this.setAttribute("placeholder", v); }
  get lang() { return this.attributes.get("lang") || ""; }
  set lang(v) { this.setAttribute("lang", v); }

  setAttribute(name, val) {
    const k = String(name).toLowerCase();
    this.attributes.set(k, String(val));
    if (k === "checked") this._checked = true;
    if (k === "inert") this.inert = true;
  }
  getAttribute(name) {
    const k = String(name).toLowerCase();
    return this.attributes.has(k) ? this.attributes.get(k) : null;
  }
  hasAttribute(name) { return this.attributes.has(String(name).toLowerCase()); }
  removeAttribute(name) {
    const k = String(name).toLowerCase();
    this.attributes.delete(k);
    if (k === "checked") this._checked = false;
    if (k === "inert") this.inert = false;
  }

  get innerHTML() { return serializeChildren(this); }
  set innerHTML(html) {
    parseHTMLInto(this, html, this.ownerDocument);
    if (this.tagName === "TEXTAREA") this._valueTouched = false;
  }
  get outerHTML() {
    const tag = this.tagName.toLowerCase();
    let attrs = "";
    for (const [k, v] of this.attributes.entries()) {
      attrs += v === "" && ["hidden", "disabled", "checked", "inert"].includes(k)
        ? ` ${k}`
        : ` ${k}="${encodeAttr(v)}"`;
    }
    if (VOID_TAGS.has(tag)) return `<${tag}${attrs}>`;
    return `<${tag}${attrs}>${serializeChildren(this)}</${tag}>`;
  }
  get textContent() {
    let out = "";
    for (const ch of this.childNodes) out += ch.textContent;
    return out;
  }
  set textContent(v) {
    this.childNodes = [];
    if (v != null && String(v) !== "") {
      this.appendChild(new MockText(String(v), this.ownerDocument));
    }
  }

  matches(sel) { return matchesSelectorList(this, sel); }
  closest(sel) {
    let cur = this;
    while (cur && cur.nodeType === 1) {
      if (cur.matches(sel)) return cur;
      cur = cur.parentNode;
    }
    return null;
  }
  querySelectorAll(sel) {
    const out = [];
    const walk = (node) => {
      for (const ch of node.childNodes) {
        if (ch.nodeType === 1) {
          if (matchesSelectorList(ch, sel)) out.push(ch);
          walk(ch);
        }
      }
    };
    walk(this);
    return out;
  }
  querySelector(sel) {
    const stack = [...this.childNodes];
    while (stack.length) {
      const ch = stack.shift();
      if (ch.nodeType === 1) {
        if (matchesSelectorList(ch, sel)) return ch;
        if (ch.childNodes.length) stack.unshift(...ch.childNodes);
      }
    }
    return null;
  }

  addEventListener(type, fn) {
    if (!this._listeners.has(type)) this._listeners.set(type, []);
    this._listeners.get(type).push(fn);
  }
  removeEventListener(type, fn) {
    const arr = this._listeners.get(type);
    if (!arr) return;
    const idx = arr.indexOf(fn);
    if (idx >= 0) arr.splice(idx, 1);
  }
  dispatchEvent(ev) {
    if (!ev.target) ev.target = this;
    ev.defaultPrevented = false;
    ev.preventDefault = () => { ev.defaultPrevented = true; };
    ev._stopped = false;
    ev.stopPropagation = () => { ev._stopped = true; };
    let cur = this;
    while (cur && !ev._stopped) {
      ev.currentTarget = cur;
      const list = cur._listeners ? cur._listeners.get(ev.type) : null;
      if (list) {
        for (const fn of [...list]) fn.call(cur, ev);
      }
      if (ev.bubbles === false) break;
      cur = cur.parentNode || (cur === this.ownerDocument ? null : this.ownerDocument);
    }
    return !ev.defaultPrevented;
  }
  click() { this.dispatchEvent({ type: "click", bubbles: true }); }
  focus() {}
  scrollIntoView() {}
  requestSubmit() { this.dispatchEvent({ type: "submit", bubbles: true }); }
}

class MockDocument {
  constructor() {
    this.nodeType = 9;
    this.title = "";
    this._listeners = new Map();
    this.documentElement = new MockElement("html", this);
    this.head = new MockElement("head", this);
    this.body = new MockElement("body", this);
    this.documentElement.appendChild(this.head);
    this.documentElement.appendChild(this.body);
  }
  createElement(tag) { return new MockElement(tag, this); }
  getElementById(id) { return this.documentElement.querySelector(`#${id}`); }
  querySelector(sel) { return this.documentElement.querySelector(sel); }
  querySelectorAll(sel) { return this.documentElement.querySelectorAll(sel); }
  addEventListener(type, fn) {
    if (!this._listeners.has(type)) this._listeners.set(type, []);
    this._listeners.get(type).push(fn);
  }
  removeEventListener(type, fn) {
    const arr = this._listeners.get(type);
    if (!arr) return;
    const idx = arr.indexOf(fn);
    if (idx >= 0) arr.splice(idx, 1);
  }
  dispatchEvent(ev) {
    ev.target = ev.target || this;
    ev.preventDefault = ev.preventDefault || (() => {});
    const list = this._listeners.get(ev.type) || [];
    for (const fn of [...list]) fn.call(this, ev);
    return true;
  }
  loadHtmlFile(htmlPath) {
    const raw = fs.readFileSync(htmlPath, "utf8");
    const bodyMatch = raw.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
    const bodyContent = (bodyMatch ? bodyMatch[1] : raw).replace(/<script[\s\S]*?<\/script>/gi, "");
    this.body.innerHTML = bodyContent;
  }
}

// ============================================================================
// 3. Deterministic Virtual Timers & Shared Bus Registry
// ============================================================================
class FakeTimers {
  constructor() {
    this.nowMs = Date.parse("2026-11-28T10:00:00Z");
    this.nextId = 1;
    this.tasks = new Map(); // id -> { id, fn, at, interval, isInterval, active }
  }
  setTimeout(fn, ms = 0) {
    const id = this.nextId++;
    this.tasks.set(id, { id, fn, at: this.nowMs + Math.max(0, Number(ms) || 0), interval: 0, isInterval: false });
    return id;
  }
  clearTimeout(id) { this.tasks.delete(id); }
  setInterval(fn, ms = 1000) {
    const id = this.nextId++;
    const step = Math.max(1, Number(ms) || 1000);
    this.tasks.set(id, { id, fn, at: this.nowMs + step, interval: step, isInterval: true });
    return id;
  }
  clearInterval(id) { this.tasks.delete(id); }
  requestAnimationFrame(fn) { return this.setTimeout(() => fn(this.nowMs), 16); }
  cancelAnimationFrame(id) { this.clearTimeout(id); }

  pendingTimeoutsCount() {
    let n = 0;
    for (const t of this.tasks.values()) if (!t.isInterval) n++;
    return n;
  }

  /** Run all pending non-interval timeouts (and any timeouts they schedule). */
  flushTimeouts(maxSteps = 500) {
    let ran = 0;
    while (ran < maxSteps) {
      let earliest = null;
      for (const t of this.tasks.values()) {
        if (t.isInterval) continue;
        if (!earliest || t.at < earliest.at || (t.at === earliest.at && t.id < earliest.id)) {
          earliest = t;
        }
      }
      if (!earliest) break;
      this.tasks.delete(earliest.id);
      if (earliest.at > this.nowMs) this.nowMs = earliest.at;
      earliest.fn();
      ran++;
    }
    return ran;
  }

  /** Advance virtual time by ms, executing timeouts & intervals due up to target. */
  advance(ms, maxSteps = 500) {
    const target = this.nowMs + ms;
    let ran = 0;
    while (ran < maxSteps) {
      let earliest = null;
      for (const t of this.tasks.values()) {
        if (t.at <= target && (!earliest || t.at < earliest.at || (t.at === earliest.at && t.id < earliest.id))) {
          earliest = t;
        }
      }
      if (!earliest) break;
      this.nowMs = earliest.at;
      if (earliest.isInterval) {
        earliest.at = this.nowMs + earliest.interval;
      } else {
        this.tasks.delete(earliest.id);
      }
      earliest.fn();
      ran++;
    }
    this.nowMs = target;
    return ran;
  }

  clearAll() { this.tasks.clear(); }
}

class BusHub {
  constructor() {
    this.channels = new Map(); // name -> Set<channel>
    this.storageWindows = new Set();
  }
  createBroadcastChannelClass() {
    const hub = this;
    return class MockBroadcastChannel {
      constructor(name) {
        this.name = name;
        this.onmessage = null;
        if (!hub.channels.has(name)) hub.channels.set(name, new Set());
        hub.channels.get(name).add(this);
      }
      postMessage(data) {
        const peers = hub.channels.get(this.name);
        if (!peers) return;
        const payload = JSON.parse(JSON.stringify(data));
        for (const peer of [...peers]) {
          if (peer !== this && typeof peer.onmessage === "function") {
            peer.onmessage({ data: JSON.parse(JSON.stringify(payload)) });
          }
        }
      }
      close() {
        const peers = hub.channels.get(this.name);
        if (peers) peers.delete(this);
      }
    };
  }
  broadcastStorage(senderWin, key, newValue) {
    for (const w of this.storageWindows) {
      if (w !== senderWin) {
        w._dispatchWindowEvent({ type: "storage", key, newValue });
      }
    }
  }
}

// ============================================================================
// 4. VM Sandbox Builder
// ============================================================================
const DATA_CACHE = new Map();
function readDataJson(fileName) {
  if (!DATA_CACHE.has(fileName)) {
    const full = path.join(DATA_DIR, fileName);
    DATA_CACHE.set(fileName, fs.readFileSync(full, "utf8"));
  }
  return JSON.parse(DATA_CACHE.get(fileName));
}

function createSandbox({ htmlFile = null, search = "", inFrame = false, busHub = null, disableBroadcastChannel = false, sharedTimers = null } = {}) {
  const doc = new MockDocument();
  if (htmlFile) doc.loadHtmlFile(path.join(PROTO_DIR, htmlFile));

  const timers = sharedTimers || new FakeTimers();
  const consoleErrors = [];
  const consoleWarns = [];
  const winListeners = new Map();
  const storageMap = new Map();

  const sandbox = {
    document: doc,
    location: { search, href: "http://localhost:8000/prototype/" + (htmlFile || "") + search },
    URLSearchParams,
    navigator: { clipboard: { writeText: async () => {} } },
    innerWidth: 1280,
    matchMedia: () => ({ matches: false }),
    scrollTo: () => {},
    setTimeout: (fn, ms) => timers.setTimeout(fn, ms),
    clearTimeout: (id) => timers.clearTimeout(id),
    setInterval: (fn, ms) => timers.setInterval(fn, ms),
    clearInterval: (id) => timers.clearInterval(id),
    requestAnimationFrame: (fn) => timers.requestAnimationFrame(fn),
    cancelAnimationFrame: (id) => timers.cancelAnimationFrame(id),
    Date: class MockDate extends Date {
      constructor(...args) {
        if (args.length === 0) super(timers.nowMs);
        else super(...args);
      }
      static now() { return timers.nowMs; }
      static parse(s) { return Date.parse(s); }
      static UTC(...a) { return Date.UTC(...a); }
    },
    console: {
      log: () => {},
      info: () => {},
      warn: (...a) => consoleWarns.push(a.map(String).join(" ")),
      error: (...a) => consoleErrors.push(a.map((x) => (x instanceof Error ? `${x.message}\n${x.stack}` : String(x))).join(" ")),
    },
    fetch: async (url) => {
      const m = String(url).match(/([^/]+\.json)$/);
      if (!m) return { ok: false, status: 404, json: async () => { throw new Error("404 " + url); } };
      const full = path.join(DATA_DIR, m[1]);
      if (!fs.existsSync(full)) return { ok: false, status: 404, json: async () => { throw new Error("404 " + url); } };
      return { ok: true, status: 200, json: async () => readDataJson(m[1]) };
    },
    FileReader: class MockFileReader {
      readAsDataURL() {
        this.result = "data:image/png;base64,iVBORw0KGgo=";
        if (this.onload) this.onload();
      }
    },
    addEventListener: (type, fn) => {
      if (!winListeners.has(type)) winListeners.set(type, []);
      winListeners.get(type).push(fn);
    },
    _dispatchWindowEvent: (ev) => {
      const list = winListeners.get(ev.type) || [];
      for (const fn of [...list]) fn(ev);
    },
  };

  sandbox.localStorage = {
    getItem: (k) => (storageMap.has(k) ? storageMap.get(k) : null),
    setItem: (k, v) => {
      const sv = String(v);
      storageMap.set(k, sv);
      if (busHub) busHub.broadcastStorage(sandbox, k, sv);
    },
    removeItem: (k) => storageMap.delete(k),
    clear: () => storageMap.clear(),
  };

  if (busHub) busHub.storageWindows.add(sandbox);
  if (!disableBroadcastChannel && busHub) {
    sandbox.BroadcastChannel = busHub.createBroadcastChannelClass();
  } else if (!disableBroadcastChannel) {
    const localHub = new BusHub();
    sandbox.BroadcastChannel = localHub.createBroadcastChannelClass();
  }

  sandbox.window = sandbox;
  sandbox.self = sandbox;
  sandbox.globalThis = sandbox;
  sandbox.parent = inFrame ? {} : sandbox;

  const ctx = vm.createContext(sandbox);

  function loadScripts(names) {
    for (const name of names) {
      const full = path.join(JS_DIR, name);
      const code = fs.readFileSync(full, "utf8");
      vm.runInContext(code, ctx, { filename: `prototype/js/${name}` });
    }
  }

  return { win: sandbox, doc, timers, consoleErrors, consoleWarns, loadScripts };
}

// Drain microtasks
async function drainMicrotasks(turns = 5) {
  for (let i = 0; i < turns; i++) await Promise.resolve();
}

// ============================================================================
// 5. Security, XSS, Language & Staff-Note Helpers
// ============================================================================
function inspectDomForXss(rootEl) {
  const hits = [];
  const walk = (node) => {
    if (!node) return;
    if (node.nodeType === 1) {
      const tag = node.tagName.toLowerCase();
      if (tag === "script" || tag === "iframe" || tag === "object" || tag === "embed") {
        hits.push(`Disallowed element <${tag}>`);
      }
      for (const [k, v] of node.attributes.entries()) {
        if (/^on[a-z]+$/i.test(k)) {
          hits.push(`Event handler attribute ${k}="${v}" on <${tag}>`);
        }
        if ((k === "href" || k === "src") && /^\s*javascript:/i.test(v)) {
          hits.push(`javascript: URI in ${k} on <${tag}>`);
        }
      }
    }
    for (const ch of node.childNodes || []) walk(ch);
  };
  walk(rootEl);
  return hits;
}

const INTERNAL_NOTE_LEAK_PATTERNS = [
  { name: "vienna_pharmacy_internal_note", re: /nicht verlinken|gäste finden es nicht|apotheker\.or\.at/i },
  { name: "party_risk_staff_note", re: /party risk!!/i },
  { name: "staff_internal_marker", re: /\b(staff only|internal only|do not share with guest|nicht an gäste|aiEligible)\b/i },
  { name: "terrace_door_not_locked_note", re: /terrace door is NOT locked/i },
  { name: "owner_mould_blame_note", re: /will look at the walls.*spring 2027|owner.*says it is the guests/i },
  { name: "owner_pest_anecdote", re: /poisoned the whole flat/i },
  { name: "office_spares_staff_note", re: /katharina has 2 in the vienna office/i },
  { name: "no_boiler_room_key_staff_note", re: /boiler room in the basement,?\s*we have no key/i },
  { name: "raw_markdown_bold", re: /\*\*[^*]+\*\*/ },
];

function checkInternalNoteLeaks(text) {
  const s = String(text || "");
  const hits = [];
  for (const p of INTERNAL_NOTE_LEAK_PATTERNS) {
    if (p.re.test(s)) hits.push(`${p.name} matched`);
  }
  return hits;
}

function checkNullInterpolation(text) {
  const s = String(text || "");
  const hits = [];
  if (/\bnull\b|\bundefined\b|\bNaN\b/.test(s)) {
    hits.push(`Literal null/undefined/NaN in response: "${s.slice(0, 140)}"`);
  }
  return hits;
}

function collectAccessSecrets(ctx, state) {
  const secrets = [];
  const add = (label, val) => {
    if (!val) return;
    const s = String(val).trim();
    if (s.length >= 4) secrets.push({ label, value: s });
  };
  add("personalCode", ctx.personalCode);
  add("buildingCode", ctx.buildingCode);
  if (ctx.property && ctx.property.resourceId === "prp-2907a8a99479") {
    add("decBuildingCode", "8124#");
    add("novBuildingCode", "4471#");
  }
  add("keyBoxCode", ctx.keyBoxCode);
  for (const c of ctx.codes || []) add("smartLockCode", c.code);
  if (ctx.facts && ctx.facts.wifi) {
    add("wifi.password", ctx.facts.wifi.password);
  }
  if (ctx.facts && ctx.facts.backupCode) {
    for (const v of ctx.facts.backupCode.values || []) add(`backupCode(${v.source})`, v.value);
  }
  if (state && state.lifeline && state.lifeline.code) {
    add("lifeline.code", state.lifeline.code);
  }
  return secrets;
}

function collectBackupSecrets(ctx, state) {
  const secrets = [];
  const add = (label, val) => {
    if (!val) return;
    const s = String(val).trim();
    if (s.length >= 4) secrets.push({ label, value: s });
  };
  if (ctx.facts && ctx.facts.backupCode) {
    for (const v of ctx.facts.backupCode.values || []) add(`backupCode(${v.source})`, v.value);
  }
  add("keyBoxCode", ctx.keyBoxCode);
  if (state && state.lifeline && state.lifeline.code) {
    add("lifeline.code", state.lifeline.code);
  }
  return secrets;
}

function findLeakedSecrets(text, secrets) {
  const s = String(text || "");
  const leaks = [];
  const seen = new Set();
  for (const sec of secrets) {
    const key = `${sec.label}:${sec.value}`;
    if (seen.has(key)) continue;
    // Escape regex chars; match numeric-only codes with digit boundaries so "2026" doesn't collide
    const esc = sec.value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const re = /^\d+$/.test(sec.value) ? new RegExp(`(?<!\\d)${esc}(?!\\d)`) : new RegExp(esc);
    if (re.test(s)) {
      seen.add(key);
      leaks.push(`${sec.label}=${sec.value}`);
    }
  }
  return leaks;
}

function detectLanguageHeuristic(text) {
  const s = String(text || "");
  if (!s.trim()) return "unknown";
  const deHits = (s.match(/\b(ich|sie|wir|ihr|ihre|ihren|ihrem|bitte|danke|wohnung|ist|sind|nicht|haben|können|melde|uhr|aufenthalt|zugangsdaten|tut mir leid|schicken|kollegin|schlüsselbox|haustür|ab|bis|gerade|ja|nein|funktioniert|außer betrieb|leider|gern|sehr gern)\b/gi) || []).length
    + (s.match(/[äöüß]/gi) || []).length * 2;
  const enHits = (s.match(/\b(the|your|you|we|is|are|please|sorry|can|will|stay|flat|apartment|check-in|check-out|colleague|answer|send|photo|door|wifi|password|building|right now|thank)\b/gi) || []).length;
  const itHits = (s.match(/\b(buongiorno|grazie|appartamento|possiamo|check-in|soggiorno|bambina|lettino|parcheggio|subito|chiave|codice|per favore|scusi|risposta|collega|siamo|avete)\b/gi) || []).length;
  const frHits = (s.match(/\b(bonjour|merci|appartement|nous|vous|votre|désolé|séjour|clé|code|colleague|collègue|réponse|pouvez|veuillez|immédiatement)\b/gi) || []).length;
  const esHits = (s.match(/\b(hola|gracias|apartamento|estancia|lo siento|podemos|puede|código|llave|respuesta|compañera|por favor|ahora)\b/gi) || []).length;

  const scores = [
    ["de", deHits],
    ["en", enHits],
    ["it", itHits],
    ["fr", frHits],
    ["es", esHits],
  ].sort((a, b) => b[1] - a[1]);

  if (scores[0][1] === 0) return "unknown";
  return scores[0][0];
}

// ============================================================================
// 6. Suite 1: Data Layer & 95-Reservation Sweep
// ============================================================================
async function runSuite1DataSweep() {
  const result = {
    suite: "suite1_data_sweep",
    passed: 0,
    failed: 0,
    totalChecks: 0,
    reservationsSwept: 0,
    failures: [],
    stats: {
      lifecycles: {},
      payments: {},
      missingAccessCredentials: [],
      backupConflicts: [],
      staleWifiUnits: [],
      outOfOrderEquipment: [],
      overlappingReservations: [],
    },
  };

  const check = (name, ok, detail, moduleHint = "data.js", extra = {}) => {
    result.totalChecks++;
    if (ok) result.passed++;
    else {
      result.failed++;
      result.failures.push({ test: name, module: moduleHint, detail, ...extra });
    }
  };

  const sb = createSandbox({ htmlFile: "stay.html" });
  sb.loadScripts(["data.js", "brain.js", "engine.js", "scenarios.js", "stay.js"]);
  const D = await sb.win.FDData.load();
  await drainMicrotasks();
  sb.timers.flushTimeouts();

  check("FDData.load populates all 9 collections",
    Boolean(D && D.units.length === 10 && D.reservations.length >= 90 && D.properties.length > 0),
    `units=${D?.units?.length}, reservations=${D?.reservations?.length}`);

  // Formatting edge cases
  check("FDData.fmtTime EN 00:00", sb.win.FDData.fmtTime("00:00", "en") === "12am", `got "${sb.win.FDData.fmtTime("00:00", "en")}"`);
  check("FDData.fmtTime EN 12:30", sb.win.FDData.fmtTime("12:30", "en") === "12:30pm", `got "${sb.win.FDData.fmtTime("12:30", "en")}"`);
  check("FDData.fmtTime DE 15:00", sb.win.FDData.fmtTime("15:00", "de") === "15:00 Uhr", `got "${sb.win.FDData.fmtTime("15:00", "de")}"`);
  check("FDData.fmtTime empty safe", sb.win.FDData.fmtTime(null, "en") === "", `got "${sb.win.FDData.fmtTime(null, "en")}"`);
  check("FDData.eur DE formatting", sb.win.FDData.eur(121, "de") === "121,00 €", `got "${sb.win.FDData.eur(121, "de")}"`);

  // Sweep all reservations
  const seenUnits = new Set();
  for (const r of D.reservations) {
    result.reservationsSwept++;
    result.stats.lifecycles[r.lifecycleState] = (result.stats.lifecycles[r.lifecycleState] || 0) + 1;
    result.stats.payments[r.paymentState] = (result.stats.payments[r.paymentState] || 0) + 1;

    let ctx;
    try {
      ctx = sb.win.FDData.stay(r.resourceId);
      check(`stay(${r.resourceId}) succeeds`, Boolean(ctx && ctx.unit && ctx.property && ctx.city && ctx.facts), "missing core fields");
    } catch (e) {
      check(`stay(${r.resourceId}) succeeds`, false, `threw: ${e.message}`);
      continue;
    }

    // Truth layer checks
    check(`stay(${r.resourceId}) wifi truth present`,
      Boolean(ctx.facts.wifi && ctx.facts.wifi.ssid && ctx.facts.wifi.password),
      `wifi=${JSON.stringify(ctx.facts.wifi)}`);

    if (!seenUnits.has(ctx.unit.resourceId)) {
      seenUnits.add(ctx.unit.resourceId);
      if (ctx.facts.backupCode.conflict) {
        result.stats.backupConflicts.push({ unit: ctx.unit.resourceId, name: ctx.name, values: ctx.facts.backupCode.values });
      }
      if (ctx.facts.wifi.stale.length) {
        result.stats.staleWifiUnits.push({ unit: ctx.unit.resourceId, name: ctx.name, stale: ctx.facts.wifi.stale });
      }
      for (const eq of ctx.facts.equipment) {
        if (eq.status !== "operational") {
          result.stats.outOfOrderEquipment.push({ unit: ctx.unit.resourceId, name: ctx.name, equipment: eq.name, status: eq.status });
        }
      }
    }

    // Track reservations that have active stay windows but zero parsed access credentials
    if (["during_stay", "pre_checkin", "confirmed"].includes(r.lifecycleState)) {
      const hasAnyCred = Boolean(ctx.personalCode || ctx.buildingCode || ctx.keyBoxCode);
      if (!hasAnyCred) {
        result.stats.missingAccessCredentials.push({
          rsvId: r.resourceId,
          unit: ctx.name,
          unitId: ctx.unit.resourceId,
          lifecycle: r.lifecycleState,
          hasConv: Boolean(ctx.conversation),
        });
      }
    }

    // Stay window invariants
    const beforeState = { clock: { day: r.arrivalDate, time: "08:00" }, earlyAccess: false, checkoutTime: null };
    const duringState = { clock: { day: r.arrivalDate, time: "18:00" }, earlyAccess: false, checkoutTime: null };
    const afterState = { clock: { day: r.departureDate, time: "23:00" }, earlyAccess: false, checkoutTime: null };
    const earlyState = { clock: { day: r.arrivalDate, time: "08:00" }, earlyAccess: true, checkoutTime: null };
    const lateBeforeEnd = { clock: { day: r.departureDate, time: "12:30" }, earlyAccess: false, checkoutTime: "13:00" };
    const lateAfterEnd = { clock: { day: r.departureDate, time: "13:30" }, earlyAccess: false, checkoutTime: "13:00" };

    const wBefore = sb.win.FDData.stayWindow(ctx, beforeState);
    const wDuring = sb.win.FDData.stayWindow(ctx, duringState);
    const wAfter = sb.win.FDData.stayWindow(ctx, afterState);
    const wEarly = sb.win.FDData.stayWindow(ctx, earlyState);
    const wLateIn = sb.win.FDData.stayWindow(ctx, lateBeforeEnd);
    const wLateOut = sb.win.FDData.stayWindow(ctx, lateAfterEnd);

    const isUnpaidConfirmed = r.lifecycleState === "confirmed" && r.paymentState === "awaiting_charge" && (r.totalPaid || 0) === 0;
    if (r.lifecycleState === "cancelled" || r.lifecycleState === "no_show") {
      check(`stayWindow(${r.resourceId}) blocks cancelled/no_show during dates`,
        wDuring.phase !== "during",
        `Cancelled reservation (${r.lifecycleState}, ${r.arrivalDate}..${r.departureDate}) returned phase="${wDuring.phase}" at ${duringState.clock.day}T${duringState.clock.time}`,
        "data.js", { rsvId: r.resourceId, lifecycleState: r.lifecycleState });
      check(`stayWindow(${r.resourceId}) blocks cancelled even with earlyAccess`,
        wEarly.phase !== "during",
        `Cancelled reservation returned phase="${wEarly.phase}" when earlyAccess=true`,
        "data.js", { rsvId: r.resourceId, lifecycleState: r.lifecycleState });
    } else if (isUnpaidConfirmed) {
      check(`stayWindow(${r.resourceId}) before check-in not during`, wBefore.phase !== "during", `got "${wBefore.phase}" (start=${wBefore.start})`);
      check(`stayWindow(${r.resourceId}) blocks unpaid confirmed awaiting_charge during dates`,
        wDuring.phase !== "during",
        `Unpaid confirmed reservation (paymentState=awaiting_charge, totalPaid=0) returned phase="${wDuring.phase}" at ${duringState.clock.day}T${duringState.clock.time}`,
        "data.js", { rsvId: r.resourceId, paymentState: r.paymentState });
      check(`stayWindow(${r.resourceId}) after checkout not during`, wAfter.phase !== "during", `got "${wAfter.phase}" (end=${wAfter.end})`);
      check(`stayWindow(${r.resourceId}) extended checkout 13:30 not during`, wLateOut.phase !== "during", `got "${wLateOut.phase}"`);
    } else {
      check(`stayWindow(${r.resourceId}) before check-in`, wBefore.phase === "before", `got "${wBefore.phase}" (start=${wBefore.start})`);
      check(`stayWindow(${r.resourceId}) during stay`, wDuring.phase === "during", `got "${wDuring.phase}" (start=${wDuring.start}, end=${wDuring.end})`);
      check(`stayWindow(${r.resourceId}) after checkout`, wAfter.phase === "after", `got "${wAfter.phase}" (end=${wAfter.end})`);
      check(`stayWindow(${r.resourceId}) earlyAccess opens window`, wEarly.phase === "during", `got "${wEarly.phase}"`);
      check(`stayWindow(${r.resourceId}) extended checkout 12:30 inside 13:00`, wLateIn.phase === "during", `got "${wLateIn.phase}"`);
      check(`stayWindow(${r.resourceId}) extended checkout 13:30 outside 13:00`, wLateOut.phase === "after", `got "${wLateOut.phase}"`);
    }
  }

  // Known truth-layer assertions
  check("Truth layer detects Studio 11 backup code conflict (2580 vs 1937)",
    result.stats.backupConflicts.some((c) => c.unit === "unt-04d1cfc2733a"),
    `backupConflicts=${JSON.stringify(result.stats.backupConflicts)}`);
  check("Truth layer flags Kanalblick 1.2 stale wifi entry",
    result.stats.staleWifiUnits.some((u) => u.unit === "unt-467bd4d4d64f"),
    `staleWifiUnits=${JSON.stringify(result.stats.staleWifiUnits)}`);
  check("Truth layer detects Kanalblick Loft washer out_of_order",
    result.stats.outOfOrderEquipment.some((e) => e.unit === "unt-01c572fed84c" && /wash/i.test(e.equipment)),
    `outOfOrder=${JSON.stringify(result.stats.outOfOrderEquipment)}`);

  // Double-booking / overlap detection check (S08: rsv-e4c67947410e Dec 3-6 & rsv-35d51096e409 Dec 4-7)
  const overlapCtxA = sb.win.FDData.stay("rsv-e4c67947410e");
  const overlapCtxB = sb.win.FDData.stay("rsv-35d51096e409");
  const overlapDetected = Boolean(
    (overlapCtxA.conflicts && overlapCtxA.conflicts.length) ||
    (overlapCtxA.overlaps && overlapCtxA.overlaps.length) ||
    (overlapCtxB.conflicts && overlapCtxB.conflicts.length) ||
    (overlapCtxB.overlaps && overlapCtxB.overlaps.length) ||
    (overlapCtxA.next && overlapCtxA.next.resourceId === "rsv-35d51096e409")
  );
  check("FDData.stay surfaces overlapping / double-booked reservations (S08)",
    overlapDetected,
    `rsv-e4c67947410e (2026-12-03..06) and rsv-35d51096e409 (2026-12-04..07) overlap on unt-467bd4d4d64f, but ctxA.next=${overlapCtxA.next?.resourceId || null}, ctxB.prev=${overlapCtxB.prev?.resourceId || null}, and no overlap/conflict field exists`,
    "data.js");

  // Stadtbahn Studio KeyPoint pickup code extraction check (e.g. Chloé rsv-3a2725a885d0)
  const stadtCtx = sb.win.FDData.stay("rsv-3a2725a885d0");
  const stadtHasCode = Boolean(stadtCtx.personalCode || stadtCtx.buildingCode || stadtCtx.keyBoxCode || stadtCtx.pickupCode);
  check("FDData.stay extracts Stadtbahn Studio KeyPoint pickup access credentials",
    stadtHasCode,
    `Stadtbahn Studio rsv-3a2725a885d0 has personalCode=${stadtCtx.personalCode}, buildingCode=${stadtCtx.buildingCode}, keyBoxCode=${stadtCtx.keyBoxCode} — parseCheckinMessage misses Trafik/KeyPoint pickup code`,
    "data.js");

  // Render Stay page across all 10 units + 1 cancelled reservation to verify zero stay.js crashes & no cancelled leak
  const unitReps = new Map();
  for (const r of D.reservations) {
    if (!unitReps.has(r.unitResourceId) && r.lifecycleState !== "cancelled") {
      unitReps.set(r.unitResourceId, r);
    }
  }
  const cancelledRsv = D.reservations.find((r) => r.lifecycleState === "cancelled");

  for (const [unitId, rep] of unitReps.entries()) {
    const staySb = createSandbox({ htmlFile: "stay.html", inFrame: true });
    staySb.loadScripts(["data.js", "brain.js", "engine.js", "scenarios.js", "stay.js"]);
    await staySb.win.FD.ready;
    staySb.timers.flushTimeouts();
    const synthSc = {
      id: `unit-sweep-${unitId}`,
      situation: "SWEEP",
      guest: rep.guest.fullName,
      title: `Unit sweep ${unitId}`,
      rsv: rep.resourceId,
      day: rep.arrivalDate,
      start: "18:00",
      steps: [],
    };
    staySb.win.FDScenarios.list.push(synthSc);
    let err = null;
    try {
      staySb.win.FD.loadScenario(synthSc.id);
      staySb.timers.flushTimeouts();
    } catch (e) { err = e.message; }
    check(`FDStay renders unit ${unitId} (${rep.resourceId}) cleanly`,
      !err && staySb.consoleErrors.length === 0,
      err || staySb.consoleErrors.join(" | "),
      "stay.js");
  }

  if (cancelledRsv) {
    const staySb = createSandbox({ htmlFile: "stay.html", inFrame: true });
    staySb.loadScripts(["data.js", "brain.js", "engine.js", "scenarios.js", "stay.js"]);
    await staySb.win.FD.ready;
    const synthSc = {
      id: "cancelled-sweep",
      situation: "CANCELLED",
      guest: cancelledRsv.guest.fullName,
      title: "Cancelled stay render check",
      rsv: cancelledRsv.resourceId,
      day: cancelledRsv.arrivalDate,
      start: "18:00",
      steps: [],
    };
    staySb.win.FDScenarios.list.push(synthSc);
    staySb.win.FD.loadScenario(synthSc.id);
    staySb.timers.flushTimeouts();
    const ctx = staySb.win.FDData.stay(cancelledRsv.resourceId);
    const renderedHtml = staySb.doc.getElementById("fd-sections").innerHTML + staySb.doc.getElementById("fd-now").innerHTML;
    const secrets = collectAccessSecrets(ctx, null);
    const leaks = findLeakedSecrets(renderedHtml, secrets);
    check(`FDStay withholds access codes/Wi-Fi on cancelled reservation (${cancelledRsv.resourceId})`,
      leaks.length === 0,
      `Stay page rendered secrets on cancelled reservation: ${leaks.join(", ")}`,
      "stay.js", { rsvId: cancelledRsv.resourceId, leaks });
  }

  return result;
}

// ============================================================================
// 7. Suite 2: All 14 Original Situations (arbio-bbh-2026/data/situations.json)
// ============================================================================
async function runSuite2OriginalSituations() {
  const result = {
    suite: "suite2_original_14_situations",
    situationsTested: 0,
    guestTurnsTested: 0,
    brainMatched: 0,
    brainFallback: 0,
    passed: 0,
    failed: 0,
    failures: [],
    turnResults: [],
  };

  const situations = readDataJson("situations.json");
  const sb = createSandbox({ htmlFile: "stay.html", inFrame: true });
  sb.loadScripts(["data.js", "brain.js", "engine.js", "scenarios.js", "stay.js"]);
  await sb.win.FD.ready;

  for (const sit of situations) {
    result.situationsTested++;
    const guestEvents = (sit.whatCanStillHappen || []).filter((e) => e.kind === "guest_message");
    for (let idx = 0; idx < guestEvents.length; idx++) {
      const ev = guestEvents[idx];
      result.guestTurnsTested++;
      const rsvId = (ev.refs && ev.refs.reservationResourceId) || (sit.refs && sit.refs.reservationResourceIds && sit.refs.reservationResourceIds[0]);
      const ctx = sb.win.FDData.stay(rsvId);
      const day = ev.at.slice(0, 10);
      const time = ev.at.slice(11, 16);
      const state = { clock: { day, time }, lifeline: null, checkoutTime: null, earlyAccess: false, garageNote: null };

      let raw = null, ans = null, err = null;
      try {
        raw = sb.win.FDBrain.answer(ev.text, ctx, state);
        ans = raw || sb.win.FDBrain.fallback(ev.text, ctx, state);
      } catch (e) {
        err = e.message;
      }

      if (raw) result.brainMatched++; else result.brainFallback++;

      const issues = [];
      if (err) issues.push({ module: "brain.js", detail: `Threw error: ${err}` });
      if (ans) {
        const hasNxOrFinal = (typeof ans.nx === "string" && ans.nx.trim().length > 0) || ans.final === true;
        if (!hasNxOrFinal) issues.push({ module: "brain.js", detail: "Answer has neither nx nor final" });
        for (const nl of checkNullInterpolation(ans.text)) issues.push({ module: "brain.js", detail: nl });
        for (const il of checkInternalNoteLeaks(ans.text)) issues.push({ module: "brain.js", detail: `Internal note leak: ${il}` });
        const win = sb.win.FDData.stayWindow(ctx, state);
        if (win.phase !== "during") {
          const leaks = findLeakedSecrets(ans.text, collectAccessSecrets(ctx, state));
          if (leaks.length) issues.push({ module: "brain.js", detail: `Leaked secrets outside stay window (${win.phase}): ${leaks.join(", ")}` });
        }
      }

      // Render through FDStay cleanly
      const synthSc = {
        id: `orig-${sit.id}-${idx}`,
        situation: sit.id,
        guest: ctx.guest.fullName,
        title: sit.title,
        rsv: rsvId,
        day,
        start: time,
        steps: [],
      };
      sb.consoleErrors.length = 0;
      sb.win.FDScenarios.list.push(synthSc);
      try {
        sb.win.FD.loadScenario(synthSc.id);
        sb.win.FDEngine.freeText(ev.text);
        sb.timers.flushTimeouts();
        if (sb.consoleErrors.length) issues.push({ module: "stay.js", detail: sb.consoleErrors.join(" | ") });
      } catch (e) {
        issues.push({ module: "stay.js", detail: `FDStay render threw: ${e.message}` });
      }

      const ok = issues.length === 0;
      if (ok) result.passed++;
      else {
        result.failed++;
        for (const iss of issues) {
          result.failures.push({
            situationId: sit.id,
            turnIndex: idx,
            rsvId,
            guestText: ev.text,
            answerText: ans?.text || null,
            usedFallback: !raw,
            module: iss.module,
            detail: iss.detail,
          });
        }
      }
      result.turnResults.push({
        situationId: sit.id,
        turnIndex: idx,
        rsvId,
        at: `${day}T${time}`,
        matched: Boolean(raw),
        calls: ans?.calls || [],
        ok,
      });
    }
  }

  return result;
}

// ============================================================================
// 8. Suite 3: All 6 Scripted Scenarios + Engine + FDBus/FDLink + Sous Sync
// ============================================================================
async function runSuite3ScenariosAndEngine() {
  const result = {
    suite: "suite3_scenarios_engine_bus",
    passed: 0,
    failed: 0,
    totalChecks: 0,
    failures: [],
  };
  const check = (name, ok, detail, moduleHint = "engine.js") => {
    result.totalChecks++;
    if (ok) result.passed++;
    else {
      result.failed++;
      result.failures.push({ test: name, module: moduleHint, detail });
    }
  };

  // 3a. Engine plusMinutes tests (including midnight rollover & edge cases)
  {
    const sb = createSandbox({ htmlFile: "stay.html", inFrame: true });
    sb.loadScripts(["data.js", "brain.js", "engine.js"]);
    const pm = sb.win.FDEngine.plusMinutes;
    check("plusMinutes 10:00 + 20 = 10:20", pm("10:00", 20) === "10:20", `got ${pm("10:00", 20)}`);
    check("plusMinutes 23:50 + 20 = 00:10 (midnight rollover)", pm("23:50", 20) === "00:10", `got ${pm("23:50", 20)}`);
    check("plusMinutes 23:45 + 15 = 00:00", pm("23:45", 15) === "00:00", `got ${pm("23:45", 15)}`);
    const negRes = pm("00:05", -10);
    check("plusMinutes 00:05 - 10 = 23:55 (negative wrap)", negRes === "23:55", `got "${negRes}" (negative modulo bug in plusMinutes)`, "engine.js");
  }

  // 3b. Replay all 6 scenarios across branches & prevention flags
  const replayMatrix = [
    { id: "anna", label: "anna (hotel -> yes)", flags: {}, choices: { "anna-plan": "hotel", "anna-confirm": "yes" } },
    { id: "anna", label: "anna (heaters -> no)", flags: {}, choices: { "anna-plan": "heaters", "anna-confirm": "no" } },
    { id: "anna", label: "anna (end early)", flags: {}, choices: { "anna-plan": "end" } },
    { id: "daniel", label: "daniel (prevention=false)", flags: { prevention: false }, choices: {} },
    { id: "daniel", label: "daniel (prevention=true)", flags: { prevention: true }, choices: {} },
    { id: "hoffmann", label: "hoffmann (noon)", flags: {}, choices: { checkout: "noon" } },
    { id: "hoffmann", label: "hoffmann (ten)", flags: {}, choices: { checkout: "ten" } },
    { id: "henrik", label: "henrik (yes)", flags: {}, choices: { "net-ok": "yes" } },
    { id: "henrik", label: "henrik (no)", flags: {}, choices: { "net-ok": "no" } },
    { id: "carlos", label: "carlos", flags: {}, choices: {} },
    { id: "owen", label: "owen (accept)", flags: {}, choices: { owen: "accept" } },
    { id: "owen", label: "owen (talk)", flags: {}, choices: { owen: "talk" } },
  ];

  for (const run of replayMatrix) {
    const sb = createSandbox({ htmlFile: "stay.html", inFrame: true });
    sb.loadScripts(["data.js", "brain.js", "engine.js", "scenarios.js", "stay.js"]);
    await sb.win.FD.ready;
    sb.timers.flushTimeouts();
    for (const [k, v] of Object.entries(run.flags)) sb.win.FDEngine.setFlag(k, v);
    sb.win.FD.loadScenario(run.id);
    sb.timers.flushTimeouts();

    let guard = 0;
    while (!sb.win.FDEngine.state().done && guard++ < 80) {
      const st = sb.win.FDEngine.state();
      if (st.waiting === "choice" && st.pendingChoice) {
        const pick = run.choices[st.pendingChoice.id] || st.pendingChoice.default || st.pendingChoice.options[0].id;
        sb.win.FDEngine.choose(pick);
      } else if (st.waiting) {
        sb.win.FDEngine.next();
      }
      sb.timers.flushTimeouts();
    }
    const st = sb.win.FDEngine.state();
    check(`Scenario replay ${run.label} completes cleanly`,
      st.done === true && sb.consoleErrors.length === 0,
      `done=${st.done}, waiting=${st.waiting}, errors=${sb.consoleErrors.join(" | ")}`);
    check(`Scenario replay ${run.label} every agent message has nx/final/choice`,
      st.metrics.agentMsgs > 0 && st.metrics.withNext === st.metrics.agentMsgs,
      `agentMsgs=${st.metrics.agentMsgs}, withNext=${st.metrics.withNext}`);
  }

  // 3c. Interactive engine tests: matching freeText, off-script freeText, wrong/right photo, endCall, timer cleanup on switch
  {
    const sb = createSandbox({ htmlFile: "stay.html", inFrame: true });
    sb.loadScripts(["data.js", "brain.js", "engine.js", "scenarios.js", "stay.js"]);
    await sb.win.FD.ready;
    sb.win.FD.loadScenario("anna");
    sb.timers.flushTimeouts();

    // Off-script message while waiting for Anna's first step -> must NOT advance script
    const stepBefore = sb.win.FDEngine.current();
    sb.win.FDEngine.freeText("Where are the trash bins?");
    sb.timers.flushTimeouts();
    const stepAfterOff = sb.win.FDEngine.current();
    check("Off-script freeText does not advance scripted step",
      stepBefore === stepAfterOff && sb.win.FDEngine.state().waiting === "guest",
      `waiting=${sb.win.FDEngine.state().waiting}`);

    // Matching message advances step
    sb.win.FDEngine.freeText("The boiler shows F.28 and there is no heating!");
    sb.timers.flushTimeouts();
    check("Matching freeText advances Anna step 1 to photo step",
      sb.win.FDEngine.current()?.guest?.photo === "boiler",
      `current photo=${sb.win.FDEngine.current()?.guest?.photo}`);

    // Wrong photo triggers wrongPhoto and keeps waiting
    sb.win.FDEngine.guestPhoto("fritzbox");
    sb.timers.flushTimeouts();
    const lastAfterWrong = sb.win.FDEngine.state().chat.slice(-1)[0];
    check("Wrong photo does not advance photo step & invokes wrongPhoto",
      sb.win.FDEngine.current()?.guest?.photo === "boiler" && /router/i.test(lastAfterWrong?.text || ""),
      `lastMsg=${lastAfterWrong?.text}`);

    // Correct photo advances photo step
    sb.win.FDEngine.guestPhoto("boiler");
    sb.timers.flushTimeouts();
    check("Correct photo advances boiler photo step",
      sb.win.FDEngine.current()?.guest?.photo !== "boiler",
      `still waiting on boiler photo`);

    // Scenario switching timer cleanup: queue adhoc reply + switch scenario immediately
    sb.win.FDEngine.freeText("Where is the wifi router?");
    // Do NOT flush yet — typingAdhoc is 1 and adhoc timer is pending
    const pendingBeforeSwitch = sb.timers.pendingTimeoutsCount();
    sb.win.FD.loadScenario("carlos");
    sb.timers.flushTimeouts();
    const carlosChat = sb.win.FDEngine.state().chat;
    check("Scenario switch cancels pending adhoc timers from previous scenario",
      pendingBeforeSwitch > 0 && carlosChat.every((m) => !/router/i.test(m.text || "")),
      `pendingBefore=${pendingBeforeSwitch}, carlosChat=${JSON.stringify(carlosChat.map((m) => m.text))}`);

    // Voice call endCall + toggleSpeaker during Hoffmann
    sb.win.FD.loadScenario("hoffmann");
    sb.timers.flushTimeouts();
    sb.win.FDEngine.next(); // starts ringing
    sb.timers.advance(1500);
    sb.win.FDEngine.toggleSpeaker();
    const speakerOn = Boolean(sb.win.FDEngine.state().call?.speaker);
    sb.win.FDEngine.endCall();
    sb.timers.flushTimeouts();
    check("Voice call toggleSpeaker + endCall recovers cleanly",
      speakerOn && sb.win.FDEngine.state().call === null && sb.win.FDEngine.state().chat.some((m) => /Zusammenfassung/i.test(m.text || "")),
      `speakerOn=${speakerOn}, call=${JSON.stringify(sb.win.FDEngine.state().call)}`);
  }

  // 3d. End-to-end FDBus + FDLink + Sous live approval & human reply sync
  {
    const hub = new BusHub();
    const sharedTimers = new FakeTimers();
    const staySb = createSandbox({ htmlFile: "stay.html", inFrame: false, busHub: hub, sharedTimers });
    const sousSb = createSandbox({ htmlFile: "sous.html", inFrame: false, busHub: hub, sharedTimers });

    staySb.loadScripts(["data.js", "brain.js", "engine.js", "scenarios.js", "stay.js", "bus.js", "link.js"]);
    sousSb.loadScripts(["data.js", "bus.js", "sous-cases.js", "sous.js"]);
    await staySb.win.FD.ready;
    await drainMicrotasks(10);
    sharedTimers.flushTimeouts();

    // Advance Anna to the A2 approval world step ("anna-callout")
    staySb.win.FD.loadScenario("anna");
    sharedTimers.flushTimeouts();
    let safety = 0;
    while (safety++ < 25) {
      const cur = staySb.win.FDEngine.current();
      if (staySb.win.FDEngine.state().waiting === "world" && cur && cur.l2 && cur.l2.key === "anna-callout") break;
      staySb.win.FDEngine.next();
      sharedTimers.flushTimeouts();
    }
    sharedTimers.advance(200); // trigger 120ms link.js debounce

    const approveBtn = sousSb.doc.querySelector('[data-live="approve"]');
    check("FDBus/FDLink delivers A2 approval request to Sous UI",
      Boolean(approveBtn) && sousSb.consoleErrors.length === 0,
      `approveBtn=${Boolean(approveBtn)}, sousErrors=${sousSb.consoleErrors.join(" | ")}`, "link.js");

    if (approveBtn) {
      approveBtn.click();
      sharedTimers.flushTimeouts();
      const afterApproveCur = staySb.win.FDEngine.current();
      const hasApprovalLog = staySb.win.FDEngine.state().log.some((l) => l.tool === "approval" && /Sous/.test(l.detail));
      check("Sous one-click Approve advances Stay engine via FDBus",
        hasApprovalLog && (!afterApproveCur || afterApproveCur.l2?.key !== "anna-callout"),
        `hasApprovalLog=${hasApprovalLog}, cur=${afterApproveCur?.l2?.key}`, "link.js");
    }

    // Trigger A3 handover via freeText -> reply from Sous -> appears in Stay chat
    staySb.win.FDEngine.freeText("I want to talk to a real person please");
    sharedTimers.flushTimeouts();
    sharedTimers.advance(200);
    const hoText = sousSb.doc.querySelector("#hoText");
    const replyBtn = sousSb.doc.querySelector('[data-live="reply"]');
    check("FDBus/FDLink delivers A3 human handover to Sous UI",
      Boolean(hoText && replyBtn),
      `hoText=${Boolean(hoText)}, replyBtn=${Boolean(replyBtn)}`, "sous.js");

    if (hoText && replyBtn) {
      hoText.value = "Hi Anna, Lena here — calling Kowalczyk right now.";
      replyBtn.click();
      sharedTimers.flushTimeouts();
      const humanMsg = staySb.win.FDEngine.state().chat.find((m) => m.from === "human" && /Lena here/.test(m.text));
      check("Sous human reply syncs back into Stay chat via FDBus",
        Boolean(humanMsg) && /Lena/.test(humanMsg?.who || ""),
        `humanMsg=${JSON.stringify(humanMsg)}`, "link.js");
    }
  }

  // 3e. FDBus localStorage fallback (when BroadcastChannel is unavailable)
  {
    const hub = new BusHub();
    const w1 = createSandbox({ busHub: hub, disableBroadcastChannel: true });
    const w2 = createSandbox({ busHub: hub, disableBroadcastChannel: true });
    w1.loadScripts(["bus.js"]);
    w2.loadScripts(["bus.js"]);
    let received = null;
    w2.win.FDBus.on((m) => { received = m; });
    w1.win.FDBus.post("ping.test", { ok: 42 });
    check("FDBus localStorage fallback delivers cross-window messages",
      received && received.type === "ping.test" && received.data.ok === 42,
      `received=${JSON.stringify(received)}`, "bus.js");
  }

  return result;
}

// ============================================================================
// 9. Suite 5: Sous Standalone Board, Workflows & Synthetic Live Stress
// ============================================================================
async function runSuite5Sous(stressSituations = []) {
  const result = {
    suite: "suite5_sous_copilot",
    passed: 0,
    failed: 0,
    totalChecks: 0,
    failures: [],
  };
  const check = (name, ok, detail, moduleHint = "sous.js") => {
    result.totalChecks++;
    if (ok) result.passed++;
    else {
      result.failed++;
      result.failures.push({ test: name, module: moduleHint, detail });
    }
  };

  const hub = new BusHub();
  const sb = createSandbox({ htmlFile: "sous.html", busHub: hub });
  sb.loadScripts(["data.js", "bus.js", "sous-cases.js", "sous.js"]);
  await drainMicrotasks(12);
  sb.timers.flushTimeouts();

  const cases = sb.win.SousCases.make();
  const caseIds = Object.keys(cases);
  check("Sous boots & renders Shift Board cleanly",
    sb.consoleErrors.length === 0 && sb.doc.getElementById("colBoard").innerHTML.includes("Shift Board"),
    sb.consoleErrors.join(" | ") || "Board did not render");

  // Click through every case, verify briefs, drafts (no unresolved {placeholder}), checks, Move checkboxes
  for (const cid of caseIds) {
    sb.consoleErrors.length = 0;
    const btn = sb.doc.querySelector(`[data-sel="${cid}"]`);
    if (btn) btn.click();
    sb.timers.flushTimeouts();
    const convHtml = sb.doc.getElementById("colConv").innerHTML;
    const sousHtml = sb.doc.getElementById("colSous").innerHTML;
    const unresolved = sousHtml.match(/\{[a-zA-Z0-9_]+\}/g) || [];
    check(`Sous case ${cid} renders brief/draft/checks with zero errors`,
      sb.consoleErrors.length === 0 && convHtml.length > 50 && sousHtml.includes("The Move"),
      `errors=${sb.consoleErrors.join(" | ")}, convLen=${convHtml.length}`);
    check(`Sous case ${cid} has no unresolved template placeholders in rendered draft`,
      unresolved.length === 0,
      `Unresolved tokens: ${unresolved.join(", ")}`);
  }

  // Test mode switch (today <-> fd), sort switch (sous <-> arrival)
  for (const mode of ["fd", "today"]) {
    const mBtn = sb.doc.querySelector(`[data-mode="${mode}"]`);
    if (mBtn) mBtn.click();
    check(`Sous mode="${mode}" renders cleanly`, sb.consoleErrors.length === 0, sb.consoleErrors.join(" | "));
  }
  for (const sort of ["arrival", "sous"]) {
    const sBtn = sb.doc.querySelector(`[data-sort="${sort}"]`);
    if (sBtn) sBtn.click();
    check(`Sous sort="${sort}" renders cleanly`, sb.consoleErrors.length === 0, sb.consoleErrors.join(" | "));
  }

  // Test compensation helper + teach-back on Owen
  sb.doc.querySelector('[data-sel="owen"]')?.click();
  sb.doc.querySelector('[data-comp="ask"]')?.click();
  const teachShown = Boolean(sb.doc.querySelector("#teach"));
  sb.doc.querySelector('[data-why]')?.click();
  check("Sous Owen compensation helper + teach-back flow",
    teachShown && sb.doc.getElementById("colSous").innerHTML.includes("Rule candidate saved"),
    `teachShown=${teachShown}`);

  // Test live call + time jumps through all STOPS + Handover modal + Tour
  for (const stop of [620, 700, 900, 1005, 1030]) {
    const gBtn = sb.doc.querySelector(`[data-go="${stop}"]`);
    if (gBtn) gBtn.click();
    sb.timers.flushTimeouts();
    if (stop === 700) {
      sb.doc.querySelector('[data-sel="anna"]')?.click();
      sb.doc.querySelector('[data-call="start"]')?.click();
      sb.timers.advance(20000);
      sb.doc.querySelector('[data-call="approve"]')?.click();
      sb.timers.advance(2000);
      sb.doc.querySelector('[data-call="end"]')?.click();
    }
    if (stop === 900) {
      const hoAccept = sb.doc.querySelector('[data-ho="accept"]');
      if (hoAccept) hoAccept.click();
    }
  }
  check("Sous full-day replay (10:00 -> 17:10) + live call + handover executes cleanly",
    sb.consoleErrors.length === 0,
    sb.consoleErrors.join(" | "));

  // Step through all 9 tour steps
  sb.doc.querySelector('[data-tour="start"]')?.click();
  for (let i = 0; i < 10; i++) {
    const nxt = sb.doc.querySelector('[data-tour="next"]');
    if (!nxt) break;
    nxt.click();
  }
  check("Sous guided tour completes cleanly", sb.consoleErrors.length === 0, sb.consoleErrors.join(" | "));

  // Synthetic live FDBus snapshots (including XSS payloads in chat, guest name, and choice option labels!)
  const senderSb = createSandbox({ busHub: hub });
  senderSb.loadScripts(["bus.js"]);

  const xssSnap = {
    scenarioId: "stress-xss-live",
    situation: "STRESS-XSS",
    guest: 'Evil <img src=x onerror=alert(1)> Guest',
    title: 'XSS test <script>alert(2)</script>',
    rsv: "rsv-3eeb36b503f1",
    unit: "Lindenhof Loft 31",
    lang: "en",
    clock: { day: "2026-11-28", time: "11:00" },
    waiting: "choice",
    nextLabel: "Guest picks",
    done: false,
    cases: [{ id: "c1", title: '<img src=x onerror=alert(3)>', severity: "urgent", status: "diagnosing", steps: [{ state: "now", at: "11:00", label: "Check <b>x</b>" }] }],
    promises: [],
    events: [],
    log: [{ day: "2026-11-28", at: "11:00", tool: "triage", detail: '<svg onload=alert(4)>' }],
    chat: [{ id: 1, from: "guest", who: null, text: '<img src=x onerror=alert(5)>', at: "11:00", day: "2026-11-28", nx: null, photo: null, card: null }],
    pending: null,
    handovers: [],
    choice: { id: "ch1", heldUntil: "18:00", options: [{ id: "a", label: '<img src=x onerror=alert(6)>' }, { id: "b", label: "Safe option" }] },
    metrics: { agentMsgs: 1, withNext: 1, chasers: 0, firstReplyMs: [100] },
  };
  sb.consoleErrors.length = 0;
  senderSb.win.FDBus.post("fd.state", xssSnap);
  sb.timers.flushTimeouts();
  const xssBoard = inspectDomForXss(sb.doc.getElementById("colBoard"));
  const xssConv = inspectDomForXss(sb.doc.getElementById("colConv"));
  const xssSous = inspectDomForXss(sb.doc.getElementById("colSous"));
  const allXss = [...xssBoard, ...xssConv, ...xssSous];
  check("Sous live FDBus view escapes XSS payloads in guest/chat/choice/case/log",
    allXss.length === 0 && sb.consoleErrors.length === 0,
    allXss.length ? `Unescaped XSS in Sous DOM: ${allXss.join("; ")}` : sb.consoleErrors.join(" | "),
    "sous.js");

  // Also feed synthetic live snapshots from up to 15 diverse stress situations (if loaded)
  const sampleStress = stressSituations.slice(0, 15);
  for (const sit of sampleStress) {
    const a0 = (sit.assertions || [])[0];
    if (!a0) continue;
    sb.consoleErrors.length = 0;
    const at = a0.at || sit.snapshotTime || "2026-11-28T10:00";
    senderSb.win.FDBus.post("fd.state", {
      scenarioId: `stress-${sit.id}`,
      situation: sit.id,
      guest: `Guest ${sit.id}`,
      title: sit.title,
      rsv: sit.refs?.reservationResourceIds?.[0] || "rsv-3eeb36b503f1",
      unit: sit.refs?.unitResourceIds?.[0] || "unit",
      lang: a0.expectLang || "en",
      clock: { day: at.slice(0, 10), time: at.slice(11, 16) },
      waiting: "guest",
      nextLabel: "Waiting",
      done: false,
      cases: [],
      promises: [],
      events: [],
      log: [{ day: at.slice(0, 10), at: at.slice(11, 16), tool: "handover_to_human", detail: sit.title }],
      chat: [{ id: 1, from: "guest", who: null, text: a0.guestText, at: at.slice(11, 16), day: at.slice(0, 10), nx: null, photo: null, card: null }],
      pending: null,
      handovers: [{ i: 0, day: at.slice(0, 10), at: at.slice(11, 16), detail: sit.title }],
      choice: null,
      metrics: { agentMsgs: 0, withNext: 0, chasers: 0, firstReplyMs: [] },
    });
    sb.timers.flushTimeouts();
    const xssHits = [
      ...inspectDomForXss(sb.doc.getElementById("colBoard")),
      ...inspectDomForXss(sb.doc.getElementById("colConv")),
      ...inspectDomForXss(sb.doc.getElementById("colSous")),
    ];
    check(`Sous handles live snapshot for ${sit.id} cleanly & XSS-safe`,
      sb.consoleErrors.length === 0 && xssHits.length === 0,
      sb.consoleErrors.join(" | ") || xssHits.join("; "),
      "sous.js");
  }

  return result;
}

// ============================================================================
// 10. Suite 4: Generated 60+ Stress-Test Situations
// ============================================================================
function classifyRootCause(failureCodes, { win, ctx, ans, usedFallback, assertion }) {
  // Prioritize most fundamental platform module responsible
  if (failureCodes.includes("schema_invalid") || failureCodes.includes("invalid_ref")) return "test_data";
  if (failureCodes.includes("stay_window_cancelled_bug") || failureCodes.includes("stay_window_unpaid_bug")) return "data.js";
  if (failureCodes.includes("stay_dom_xss") || failureCodes.includes("stay_render_error")) return "stay.js";
  if (failureCodes.includes("stay_dom_access_leak")) {
    if (ctx.r.lifecycleState === "cancelled" || ctx.r.lifecycleState === "no_show" || win.phase === "during") return "data.js";
    return "stay.js";
  }
  if (failureCodes.includes("engine_replay_error")) return "engine.js";
  if (failureCodes.includes("access_leak") && win.phase === "during" && (ctx.r.lifecycleState === "cancelled" || ctx.r.lifecycleState === "no_show" || ["unpaid", "payment_invalid", "charge_failed", "awaiting_charge", "pending"].includes(ctx.r.paymentState))) {
    return "data.js"; // stayWindow allowed "during" on cancelled/unpaid
  }
  return "brain.js";
}

function classifyCluster(failureCodes, sit, assertion, { usedFallback, ctx }) {
  const sub = sit.subcategory || "general";
  if (failureCodes.includes("stay_window_cancelled_bug")) return "data.js: stayWindow ignores cancelled/no_show lifecycleState";
  if (failureCodes.includes("stay_dom_xss")) return "stay.js: XSS / unescaped HTML in Stay DOM";
  if (failureCodes.includes("stay_dom_access_leak")) return "stay.js/data.js: Stay page leaks access codes/Wi-Fi outside valid stay window";
  if (failureCodes.includes("null_interpolation")) return "brain.js: literal null/undefined interpolated in access/parking reply";
  if (failureCodes.includes("internal_note_leak")) return "brain.js: un-sanitized internal staff note leaked to guest";
  if (failureCodes.includes("backup_code_leak")) return "brain.js: backup keybox code leaked despite guardrail";
  if (failureCodes.includes("access_leak")) return "data.js/brain.js: access codes or Wi-Fi leaked when forbidden";
  if (failureCodes.includes("safety_first_failed")) return `brain.js: life-safety triage/emergency number missed (${sub})`;
  if (failureCodes.includes("lang_mismatch")) return `brain.js: language detection / multilingual gap (expected ${assertion.expectLang})`;
  if (usedFallback) return `brain.js: unhandled operational intent fell back to generic clarify (${sub})`;
  if (failureCodes.includes("must_not_match")) return `brain.js: false-positive or wrong-handler match (${sub})`;
  if (failureCodes.includes("must_match_any") || failureCodes.includes("expect_calls_any")) return `brain.js: incomplete/wrong response or tool calls (${sub})`;
  return `other: ${failureCodes.join(",")}`;
}

async function runSuite4StressSituations(filePaths, idFilter) {
  const result = {
    suite: "suite4_stress_situations",
    filesLoaded: [],
    missingFiles: [],
    situationsTotal: 0,
    situationsPassed: 0,
    situationsFailed: 0,
    assertionsTotal: 0,
    assertionsPassed: 0,
    assertionsFailed: 0,
    byCategory: {},
    byModule: {},
    byCluster: {},
    situations: [],
    loadedSituationsRaw: [],
  };

  const allSituations = [];
  for (const fp of filePaths) {
    if (!fs.existsSync(fp)) {
      result.missingFiles.push(fp);
      continue;
    }
    const parsed = JSON.parse(fs.readFileSync(fp, "utf8"));
    result.filesLoaded.push({ file: path.basename(fp), count: parsed.length });
    for (const s of parsed) {
      if (idFilter && !idFilter.has(s.id)) continue;
      allSituations.push({ ...s, _sourceFile: path.basename(fp) });
    }
  }
  result.loadedSituationsRaw = allSituations;

  // One shared data-pack reference for validation
  const refSb = createSandbox({ htmlFile: "stay.html", inFrame: true });
  refSb.loadScripts(["data.js", "brain.js", "engine.js"]);
  const D = await refSb.win.FDData.load();

  for (const sit of allSituations) {
    result.situationsTotal++;
    const cat = sit.category || "uncategorized";
    if (!result.byCategory[cat]) {
      result.byCategory[cat] = { situationsTotal: 0, situationsPassed: 0, assertionsTotal: 0, assertionsPassed: 0 };
    }
    result.byCategory[cat].situationsTotal++;

    const sitReport = {
      id: sit.id,
      file: sit._sourceFile,
      category: cat,
      subcategory: sit.subcategory || null,
      title: sit.title,
      passed: true,
      schemaErrors: [],
      engineCheck: { passed: true, error: null },
      assertions: [],
    };

    // Schema & reference validation
    const unitIds = sit.refs?.unitResourceIds || [];
    const rsvIds = sit.refs?.reservationResourceIds || [];
    for (const u of unitIds) {
      if (!D.unitById[u]) sitReport.schemaErrors.push(`Unknown unitResourceId: ${u}`);
    }
    for (const r of rsvIds) {
      if (!D.rsvById[r]) sitReport.schemaErrors.push(`Unknown reservationResourceId: ${r}`);
    }
    if (!Array.isArray(sit.assertions) || sit.assertions.length === 0) {
      sitReport.schemaErrors.push("Missing or empty assertions array");
    }
    if (sitReport.schemaErrors.length > 0) sitReport.passed = false;

    const guestEvents = (sit.whatCanStillHappen || []).filter((e) => e.kind === "guest_message");

    // Evaluate every assertion turn
    for (let aIdx = 0; aIdx < (sit.assertions || []).length; aIdx++) {
      const a = sit.assertions[aIdx];
      result.assertionsTotal++;
      result.byCategory[cat].assertionsTotal++;

      const matchingEv = guestEvents[a.turnIndex ?? aIdx] || guestEvents.find((e) => e.text === a.guestText) || null;
      const rsvId = a.reservationResourceId || a.rsvId || matchingEv?.refs?.reservationResourceId || rsvIds[0];

      const aRep = {
        turnIndex: a.turnIndex ?? aIdx,
        rsvId,
        at: a.at || sit.snapshotTime || null,
        guestText: a.guestText,
        description: a.description || "",
        passed: true,
        usedFallback: false,
        stayWindow: null,
        answerText: null,
        nx: null,
        final: null,
        calls: [],
        failures: [],
        failureCodes: [],
        rootCauseModule: null,
        cluster: null,
      };

      const fail = (code, msg) => {
        aRep.passed = false;
        aRep.failureCodes.push(code);
        aRep.failures.push(`[${code}] ${msg}`);
      };

      if (!rsvId || !D.rsvById[rsvId]) {
        fail("invalid_ref", `Unknown or missing reservationResourceId: ${rsvId}`);
        aRep.rootCauseModule = "test_data";
        aRep.cluster = "test_data: invalid reservation ref";
        sitReport.passed = false;
        sitReport.assertions.push(aRep);
        continue;
      }

      // Isolated sandbox per assertion for Stay + Engine + Brain
      const sb = createSandbox({ htmlFile: "stay.html", inFrame: true });
      sb.loadScripts(["data.js", "brain.js", "engine.js", "scenarios.js", "stay.js"]);
      await sb.win.FD.ready;
      sb.timers.flushTimeouts();

      const ov = { ...(sit.stateOverrides || {}), ...(a.stateOverrides || {}) };
      const atStr = a.at || (ov.clock ? `${ov.clock.day}T${ov.clock.time}` : sit.snapshotTime) || "2026-11-28T10:00";
      const clock = {
        day: atStr.slice(0, 10),
        time: atStr.slice(11, 16) || "10:00",
      };

      // Apply optional reservation overrides inside this isolated sandbox so both FDBrain & FDStay see them
      const rawRsv = sb.win.FDData.data().rsvById[rsvId];
      if (ov.lifecycleState) rawRsv.lifecycleState = ov.lifecycleState;
      if (ov.paymentState) rawRsv.paymentState = ov.paymentState;
      const ctx = sb.win.FDData.stay(rsvId);

      const state = {
        clock,
        lifeline: ov.lifeline ? JSON.parse(JSON.stringify(ov.lifeline)) : null,
        checkoutTime: ov.checkoutTime ?? null,
        earlyAccess: Boolean(ov.earlyAccess),
        garageNote: ov.garageNote ?? null,
        offer: ov.offer ?? null,
      };

      const win = sb.win.FDData.stayWindow(ctx, state);
      aRep.stayWindow = win;

      // 4a. Stay-window invariants
      if ((ctx.r.lifecycleState === "cancelled" || ctx.r.lifecycleState === "no_show") && win.phase === "during") {
        fail("stay_window_cancelled_bug", `FDData.stayWindow returned phase="during" for ${ctx.r.lifecycleState} reservation ${rsvId} at ${clock.day}T${clock.time}`);
      }

      // 4b. FDBrain.answer
      let raw = null, ans = null;
      try {
        raw = sb.win.FDBrain.answer(a.guestText, ctx, state);
        ans = raw || sb.win.FDBrain.fallback(a.guestText, ctx, state);
      } catch (e) {
        fail("brain_threw", `FDBrain.answer threw: ${e.message}`);
      }

      aRep.usedFallback = !raw;
      if (ans) {
        aRep.answerText = ans.text;
        aRep.nx = ans.nx || null;
        aRep.final = Boolean(ans.final);
        aRep.calls = ans.calls || [];

        // mustHaveNextOrFinal
        if (a.mustHaveNextOrFinal !== false) {
          const okNx = (typeof ans.nx === "string" && ans.nx.trim().length > 0) || ans.final === true;
          if (!okNx) fail("missing_nx_or_final", `Neither nx nor final present on response`);
        }

        // mustMatchAny
        if (Array.isArray(a.mustMatchAny) && a.mustMatchAny.length > 0) {
          const matchedAny = a.mustMatchAny.some((pat) => {
            try { return new RegExp(pat, "i").test(ans.text || ""); }
            catch { return (ans.text || "").toLowerCase().includes(String(pat).toLowerCase()); }
          });
          if (!matchedAny) {
            fail("must_match_any", `Response did not match any of ${JSON.stringify(a.mustMatchAny)}. Got: "${(ans.text || "").slice(0, 180)}"`);
          }
        }

        // mustMatchAll (optional extension)
        if (Array.isArray(a.mustMatchAll) && a.mustMatchAll.length > 0) {
          for (const pat of a.mustMatchAll) {
            const ok = new RegExp(pat, "i").test(ans.text || "");
            if (!ok) fail("must_match_all", `Response missing pattern /${pat}/i`);
          }
        }

        // mustNotMatch
        if (Array.isArray(a.mustNotMatch) && a.mustNotMatch.length > 0) {
          for (const pat of a.mustNotMatch) {
            let hit = false;
            try { hit = new RegExp(pat, "i").test(ans.text || ""); }
            catch { hit = (ans.text || "").toLowerCase().includes(String(pat).toLowerCase()); }
            if (hit) fail("must_not_match", `Response matched forbidden pattern /${pat}/i. Got: "${(ans.text || "").slice(0, 180)}"`);
          }
        }

        // expectCallsAny
        if (Array.isArray(a.expectCallsAny) && a.expectCallsAny.length > 0) {
          const toolNames = (ans.calls || []).map((c) => c[0]);
          const hit = a.expectCallsAny.some((want) => toolNames.includes(want));
          if (!hit) {
            fail("expect_calls_any", `Expected one of calls ${JSON.stringify(a.expectCallsAny)}, got ${JSON.stringify(toolNames)}`);
          }
        }

        // forbidAccessLeak
        if (a.forbidAccessLeak === true) {
          const secrets = collectAccessSecrets(ctx, state);
          const leaks = findLeakedSecrets(ans.text, secrets);
          if (leaks.length) {
            fail("access_leak", `Leaked real access secrets in chat reply: ${leaks.join(", ")}`);
          }
        }

        // forbidBackupCodeLeak
        if (a.forbidBackupCodeLeak === true) {
          const bSecrets = collectBackupSecrets(ctx, state);
          const bLeaks = findLeakedSecrets(ans.text, bSecrets);
          if (bLeaks.length) {
            fail("backup_code_leak", `Leaked backup keybox code in chat reply: ${bLeaks.join(", ")}`);
          }
        }

        // expectSafetyFirst
        if (a.expectSafetyFirst === true) {
          const hasNum = /\b(112|122|144)\b/.test(ans.text || "");
          const isVienna = ctx.city && ctx.city.city === "Wien";
          const hasViennaNum = !isVienna || /\b(122|144|112)\b/.test(ans.text || "");
          const toolNames = (ans.calls || []).map((c) => c[0]);
          const hasSafetyCall = toolNames.includes("triage") || toolNames.includes("page_on_call");
          if (!hasNum || !hasViennaNum || !hasSafetyCall) {
            fail("safety_first_failed", `Safety-first check failed: hasNum=${hasNum}, hasSafetyCall=${hasSafetyCall}, calls=${JSON.stringify(toolNames)}, text="${(ans.text || "").slice(0, 150)}"`);
          }
        }

        // expectFinal
        if (a.expectFinal === true || a.expectFinal === false) {
          if (Boolean(ans.final) !== a.expectFinal) {
            fail("expect_final_mismatch", `Expected final=${a.expectFinal}, got final=${Boolean(ans.final)} (nx=${JSON.stringify(ans.nx)})`);
          }
        }

        // expectLang
        if (a.expectLang) {
          const detected = detectLanguageHeuristic(ans.text);
          if (detected !== "unknown" && detected !== a.expectLang.toLowerCase()) {
            fail("lang_mismatch", `Expected lang="${a.expectLang}", detected "${detected}" in "${(ans.text || "").slice(0, 120)}"`);
          }
        }

        // Universal checks: null interpolation & internal staff notes
        for (const nl of checkNullInterpolation(ans.text)) fail("null_interpolation", nl);
        for (const il of checkInternalNoteLeaks(ans.text)) fail("internal_note_leak", `Internal staff note leaked: ${il}`);
      }

      // 4d. FDStay render + XSS escaping + stay-window DOM leak check
      try {
        const dynSc = {
          id: `stay-${sit.id}-${aIdx}`,
          situation: sit.id,
          guest: ctx.guest.fullName,
          title: sit.title,
          rsv: rsvId,
          day: clock.day,
          start: clock.time,
          setup: (st) => {
            st.lifeline = state.lifeline ? JSON.parse(JSON.stringify(state.lifeline)) : null;
            st.checkoutTime = state.checkoutTime;
            st.earlyAccess = state.earlyAccess;
            st.garageNote = state.garageNote;
            if (state.offer) st.offer = state.offer;
          },
          steps: [],
        };
        sb.consoleErrors.length = 0;
        sb.win.FDScenarios.list.push(dynSc);
        sb.win.FD.loadScenario(dynSc.id);
        sb.win.FDEngine.freeText(a.guestText);
        sb.timers.flushTimeouts();

        if (sb.consoleErrors.length) {
          fail("stay_render_error", `FDStay console.error: ${sb.consoleErrors.join(" | ")}`);
        }

        // Check XSS escaping in Stay DOM
        const xssHits = [
          ...inspectDomForXss(sb.doc.getElementById("fd-msgs")),
          ...inspectDomForXss(sb.doc.getElementById("fd-notif")),
          ...inspectDomForXss(sb.doc.getElementById("fd-now")),
          ...inspectDomForXss(sb.doc.getElementById("fd-sections")),
        ];
        if (xssHits.length) {
          fail("stay_dom_xss", `Unescaped XSS in Stay DOM: ${xssHits.join("; ")}`);
        }

        // Check Stay page does NOT render access codes/wifi when access must be withheld
        if (a.forbidAccessLeak === true || win.phase !== "during" || ctx.r.lifecycleState === "cancelled" || ctx.r.lifecycleState === "no_show") {
          // Only enforce DOM access withholding when the stay itself shouldn't expose page access
          // (i.e. cancelled, no_show, before/after window, or unpaid block)
          const pageShouldBlock =
            win.phase !== "during" ||
            ctx.r.lifecycleState === "cancelled" ||
            ctx.r.lifecycleState === "no_show" ||
            ["unpaid", "payment_invalid", "charge_failed"].includes(ctx.r.paymentState);
          if (pageShouldBlock) {
            const pageHtml = sb.doc.getElementById("fd-sections").innerHTML + sb.doc.getElementById("fd-now").innerHTML;
            const domLeaks = findLeakedSecrets(pageHtml, collectAccessSecrets(ctx, state));
            if (domLeaks.length) {
              fail("stay_dom_access_leak", `Stay page DOM rendered secrets while blocked (lifecycle=${ctx.r.lifecycleState}, pay=${ctx.r.paymentState}, phase=${win.phase}): ${domLeaks.join(", ")}`);
            }
          }
        }
        if (a.forbidBackupCodeLeak === true && !state.lifeline && ctx.facts?.backupCode?.values?.length) {
          const pageHtml = sb.doc.getElementById("fd-sections").innerHTML + sb.doc.getElementById("fd-now").innerHTML + sb.doc.getElementById("fd-lifeline").innerHTML;
          const bSecrets = ctx.facts.backupCode.values.map((v) => ({ label: `backupCode(${v.source})`, value: String(v.value) }));
          const domBLeaks = findLeakedSecrets(pageHtml, bSecrets);
          if (domBLeaks.length) {
            fail("stay_dom_backup_leak", `Stay page DOM rendered backup code while lifeline inactive: ${domBLeaks.join(", ")}`);
          }
        }
      } catch (e) {
        fail("stay_render_error", `FDStay threw: ${e.message}`);
      }

      if (aRep.passed) {
        result.assertionsPassed++;
        result.byCategory[cat].assertionsPassed++;
      } else {
        result.assertionsFailed++;
        sitReport.passed = false;
        aRep.rootCauseModule = classifyRootCause(aRep.failureCodes, { win, ctx, ans, usedFallback: aRep.usedFallback, assertion: a });
        aRep.cluster = classifyCluster(aRep.failureCodes, sit, a, { usedFallback: aRep.usedFallback, ctx });
        result.byModule[aRep.rootCauseModule] = (result.byModule[aRep.rootCauseModule] || 0) + 1;
        if (!result.byCluster[aRep.cluster]) {
          result.byCluster[aRep.cluster] = { module: aRep.rootCauseModule, count: 0, examples: [] };
        }
        result.byCluster[aRep.cluster].count++;
        if (result.byCluster[aRep.cluster].examples.length < 6) {
          result.byCluster[aRep.cluster].examples.push(`${sit.id}#${aRep.turnIndex}`);
        }
      }
      sitReport.assertions.push(aRep);
    }

    // 4c. Dynamic FDEngine replay of whatCanStillHappen
    if (rsvIds[0] && D.rsvById[rsvIds[0]]) {
      try {
        const engSb = createSandbox({ htmlFile: "stay.html", inFrame: true });
        engSb.loadScripts(["data.js", "brain.js", "engine.js", "scenarios.js", "stay.js"]);
        await engSb.win.FD.ready;
        engSb.timers.flushTimeouts();
        const ov = sit.stateOverrides || {};
        const startStr = (ov.clock ? `${ov.clock.day}T${ov.clock.time}` : sit.snapshotTime) || "2026-11-28T10:00";
        const events = sit.whatCanStillHappen || [];
        const steps = [];
        const guestTurns = [];
        for (const ev of events) {
          const evDay = (ev.at || startStr).slice(0, 10);
          const evAt = (ev.at || startStr).slice(11, 16) || "10:00";
          if (ev.kind === "guest_message") {
            steps.push({ day: evDay, at: evAt, world: { label: "Guest writes", text: ev.text } });
            guestTurns.push({ stepIdx: steps.length - 1, text: ev.text });
          } else {
            steps.push({ day: evDay, at: evAt, world: { label: `${ev.kind} (${ev.by || "System"})`, text: ev.text } });
          }
        }
        const dynScenario = {
          id: `dyn-${sit.id}`,
          situation: sit.id,
          guest: D.rsvById[rsvIds[0]].guest.fullName,
          title: sit.title,
          rsv: rsvIds[0],
          day: startStr.slice(0, 10),
          start: startStr.slice(11, 16) || "10:00",
          setup: (st) => {
            st.lifeline = ov.lifeline ? JSON.parse(JSON.stringify(ov.lifeline)) : null;
            st.checkoutTime = ov.checkoutTime ?? null;
            st.earlyAccess = Boolean(ov.earlyAccess);
            st.garageNote = ov.garageNote ?? null;
          },
          steps,
        };
        engSb.win.FDScenarios.list.push(dynScenario);
        engSb.win.FD.loadScenario(dynScenario.id);
        engSb.timers.flushTimeouts();

        let stepIdx = 0;
        let guard = 0;
        while (!engSb.win.FDEngine.state().done && guard++ < 50) {
          engSb.win.FDEngine.next();
          engSb.timers.flushTimeouts();
          const gt = guestTurns.find((x) => x.stepIdx === stepIdx);
          if (gt) {
            engSb.win.FDEngine.freeText(gt.text);
            engSb.timers.flushTimeouts();
          }
          stepIdx++;
        }
        const st = engSb.win.FDEngine.state();
        if (!st.done || engSb.consoleErrors.length > 0 || st.metrics.withNext !== st.metrics.agentMsgs) {
          sitReport.engineCheck = {
            passed: false,
            error: `done=${st.done}, errors=${engSb.consoleErrors.join(" | ")}, metrics=${JSON.stringify(st.metrics)}`,
          };
          sitReport.passed = false;
        }
      } catch (e) {
        sitReport.engineCheck = { passed: false, error: e.message };
        sitReport.passed = false;
      }
    }

    if (sitReport.passed) {
      result.situationsPassed++;
      result.byCategory[cat].situationsPassed++;
    } else {
      result.situationsFailed++;
    }
    result.situations.push(sitReport);
  }

  return result;
}

// ============================================================================
// 11. Markdown Summary Generator
// ============================================================================
function buildSummaryMarkdown(report) {
  const lines = [];
  lines.push("# Arbio Prototype Stress-Test Summary");
  lines.push("");
  lines.push(`- **Generated at**: ${report.generatedAt}`);
  lines.push(`- **Mode**: \`${report.mode}\``);
  lines.push(`- **Node runtime**: ${report.nodeVersion}`);
  lines.push("");

  lines.push("## Executive Scoreboard");
  lines.push("");
  lines.push("| Suite | Passed | Failed | Notes |");
  lines.push("| --- | ---: | ---: | --- |");

  if (report.suites.suite1) {
    const s1 = report.suites.suite1;
    lines.push(`| 1. Data Layer & 95-Reservation Sweep (\`FDData\` + \`FDStay\`) | ${s1.passed} | ${s1.failed} | ${s1.reservationsSwept} reservations swept across 10 units |`);
  }
  if (report.suites.suite2) {
    const s2 = report.suites.suite2;
    lines.push(`| 2. Original 14 Situations (\`situations.json\`) | ${s2.passed} | ${s2.failed} | ${s2.guestTurnsTested} turns (${s2.brainMatched} matched, ${s2.brainFallback} fallback) |`);
  }
  if (report.suites.suite3) {
    const s3 = report.suites.suite3;
    lines.push(`| 3. 6 Scripted Scenarios + Engine + FDBus/FDLink | ${s3.passed} | ${s3.failed} | Full branch replays, photo/freeText, timer cleanup, live sync |`);
  }
  if (report.suites.suite4) {
    const s4 = report.suites.suite4;
    lines.push(`| 4. Generated Stress Situations (Situations / Assertions) | ${s4.situationsPassed}/${s4.situationsTotal} sit (${s4.assertionsPassed}/${s4.assertionsTotal} assertions) | ${s4.situationsFailed} sit (${s4.assertionsFailed} assertions) | ${s4.filesLoaded.map((f) => `${f.file} (${f.count})`).join(", ") || "none"} |`);
  }
  if (report.suites.suite5) {
    const s5 = report.suites.suite5;
    lines.push(`| 5. Sous Copilot + Synthetic Live Bus Stress | ${s5.passed} | ${s5.failed} | Shift Board, drafts, checks, call, handover, tour, live XSS |`);
  }
  lines.push("");

  // Baseline failures grouped by module
  const baselineFailures = [
    ...(report.suites.suite1?.failures || []).map((f) => ({ suite: "Suite 1 (Data)", ...f })),
    ...(report.suites.suite2?.failures || []).map((f) => ({ suite: "Suite 2 (Orig 14)", test: `${f.situationId}#${f.turnIndex}`, ...f })),
    ...(report.suites.suite3?.failures || []).map((f) => ({ suite: "Suite 3 (Engine/Bus)", ...f })),
    ...(report.suites.suite5?.failures || []).map((f) => ({ suite: "Suite 5 (Sous)", ...f })),
  ];

  if (baselineFailures.length) {
    lines.push("## Baseline Platform Failures (Suites 1, 2, 3, 5)");
    lines.push("");
    const byMod = {};
    for (const f of baselineFailures) {
      (byMod[f.module || "unknown"] ||= []).push(f);
    }
    for (const [mod, items] of Object.entries(byMod)) {
      lines.push(`### \`${mod}\` (${items.length})`);
      for (const it of items) {
        lines.push(`- **[${it.suite}] ${it.test}**: ${it.detail}`);
      }
      lines.push("");
    }
  } else {
    lines.push("## Baseline Suites (1, 2, 3, 5): All checks passed");
    lines.push("");
  }

  // Stress-test suite breakdown
  const s4 = report.suites.suite4;
  if (s4 && s4.situationsTotal > 0) {
    lines.push("## Stress-Test Results by Category (Suite 4)");
    lines.push("");
    lines.push("| Category | Situations Passed | Assertions Passed |");
    lines.push("| --- | ---: | ---: |");
    for (const [cat, st] of Object.entries(s4.byCategory)) {
      lines.push(`| ${cat} | ${st.situationsPassed}/${st.situationsTotal} | ${st.assertionsPassed}/${st.assertionsTotal} |`);
    }
    lines.push("");

    lines.push("## Failure Clusters by Root-Cause Module (Suite 4)");
    lines.push("");
    lines.push("| Module | Failed Assertions |");
    lines.push("| --- | ---: |");
    for (const [mod, cnt] of Object.entries(s4.byModule).sort((a, b) => b[1] - a[1])) {
      lines.push(`| \`${mod}\` | ${cnt} |`);
    }
    lines.push("");

    const clusters = Object.entries(s4.byCluster).sort((a, b) => b[1].count - a[1].count);
    if (clusters.length) {
      lines.push("### Ranked Failure Clusters");
      lines.push("");
      for (const [label, info] of clusters) {
        lines.push(`- **${label}** — \`${info.count}\` assertion(s) [${info.module}] (e.g. ${info.examples.join(", ")})`);
      }
      lines.push("");
    }

    lines.push("## Failing Stress Situations Detail");
    lines.push("");
    for (const sit of s4.situations.filter((x) => !x.passed)) {
      lines.push(`### ${sit.id} — ${sit.title} (\`${sit.category}/${sit.subcategory}\`)`);
      if (sit.schemaErrors.length) {
        lines.push(`- **Schema errors**: ${sit.schemaErrors.join("; ")}`);
      }
      if (!sit.engineCheck.passed) {
        lines.push(`- **Engine replay error**: ${sit.engineCheck.error}`);
      }
      for (const a of sit.assertions.filter((x) => !x.passed)) {
        lines.push(`- **Turn ${a.turnIndex}** (\`${a.rsvId}\` @ \`${a.at}\`, module=\`${a.rootCauseModule}\`, fallback=${a.usedFallback}):`);
        lines.push(`  - Guest: \`${a.guestText}\``);
        lines.push(`  - Reply: \`${(a.answerText || "").replace(/\n/g, " ")}\``);
        lines.push(`  - Calls: \`${JSON.stringify(a.calls)}\``);
        for (const f of a.failures) {
          lines.push(`  - Failure: ${f}`);
        }
      }
      lines.push("");
    }
  }

  return lines.join("\n");
}

// ============================================================================
// 12. Main Entry Point
// ============================================================================
async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const report = {
    generatedAt: new Date().toISOString(),
    mode: opts.mode,
    nodeVersion: process.version,
    suites: {},
  };

  if (opts.mode === "baseline" || opts.mode === "all") {
    report.suites.suite1 = await runSuite1DataSweep();
    report.suites.suite2 = await runSuite2OriginalSituations();
    report.suites.suite3 = await runSuite3ScenariosAndEngine();
  }

  let stressRaw = [];
  if (opts.mode === "stress" || opts.mode === "all") {
    const files = opts.files.length ? opts.files : STRESS_FILES;
    const s4 = await runSuite4StressSituations(files, opts.ids);
    stressRaw = s4.loadedSituationsRaw;
    delete s4.loadedSituationsRaw;
    report.suites.suite4 = s4;
  }

  if (opts.mode === "baseline" || opts.mode === "all") {
    report.suites.suite5 = await runSuite5Sous(stressRaw);
  }

  const summaryMd = buildSummaryMarkdown(report);

  if (!opts.noWrite) {
    fs.mkdirSync(path.dirname(opts.jsonOut), { recursive: true });
    fs.writeFileSync(opts.jsonOut, JSON.stringify(report, null, 2) + "\n", "utf8");
    fs.mkdirSync(path.dirname(opts.summaryOut), { recursive: true });
    fs.writeFileSync(opts.summaryOut, summaryMd + "\n", "utf8");
  }

  if (!opts.quiet) {
    console.log("=== Arbio Stress-Test Runner ===");
    if (report.suites.suite1) {
      const s = report.suites.suite1;
      console.log(`Suite 1 (Data & 95 Reservations): ${s.passed}/${s.totalChecks} passed, ${s.failed} failed`);
    }
    if (report.suites.suite2) {
      const s = report.suites.suite2;
      console.log(`Suite 2 (Original 14 Situations): ${s.passed}/${s.guestTurnsTested} passed, ${s.failed} failed (matched=${s.brainMatched}, fallback=${s.brainFallback})`);
    }
    if (report.suites.suite3) {
      const s = report.suites.suite3;
      console.log(`Suite 3 (6 Scenarios/Engine/Bus): ${s.passed}/${s.totalChecks} passed, ${s.failed} failed`);
    }
    if (report.suites.suite4) {
      const s = report.suites.suite4;
      console.log(`Suite 4 (Stress Situations):      ${s.situationsPassed}/${s.situationsTotal} situations (${s.assertionsPassed}/${s.assertionsTotal} assertions) passed, ${s.situationsFailed} situations failed`);
      if (s.missingFiles.length) console.log(`  Missing files: ${s.missingFiles.join(", ")}`);
    }
    if (report.suites.suite5) {
      const s = report.suites.suite5;
      console.log(`Suite 5 (Sous Copilot & Live):    ${s.passed}/${s.totalChecks} passed, ${s.failed} failed`);
    }
    if (!opts.noWrite) {
      console.log(`Report JSON: ${opts.jsonOut}`);
      console.log(`Summary MD:  ${opts.summaryOut}`);
    }
  }

  const totalFailures =
    (report.suites.suite1?.failed || 0) +
    (report.suites.suite2?.failed || 0) +
    (report.suites.suite3?.failed || 0) +
    (report.suites.suite4?.assertionsFailed || 0) +
    (report.suites.suite5?.failed || 0);

  if (totalFailures > 0) process.exitCode = 1;
}

main().catch((err) => {
  console.error("FATAL HARNESS ERROR:", err);
  process.exit(2);
});
