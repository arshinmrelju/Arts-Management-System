// Shared Firestore read cache for the Arts Management System.
// Reduces Firestore read quota usage by caching getDoc/getDocs results in
// sessionStorage (default) or localStorage (persist: true), with TTL,
// in-flight request deduplication and stale fallback when offline/errors.
import { getDoc, getDocs, onSnapshot, Timestamp } from "https://www.gstatic.com/firebasejs/12.7.0/firebase-firestore.js";

const PREFIX = "ams_cache_v1:";
const DEFAULT_DOC_TTL = 5 * 60 * 1000;
const DEFAULT_QUERY_TTL = 60 * 1000;

const memoryStore = new Map();
const inflight = new Map();

// ---------------------------------------------------------------------------
// Lightweight daily Firestore read usage tracker (for the Developer Console).
// Counts only requests that go through this cache helper on this browser.
// Stored in localStorage under a single day-stamped key.
// ---------------------------------------------------------------------------
const USAGE_KEY = "firebase_usage_v1";

function usageDayKey() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function emptyUsage() {
  return { day: usageDayKey(), reads: 0, cacheHits: 0, requests: 0, queries: 0, snapshots: 0 };
}

function readUsageState() {
  try {
    const parsed = JSON.parse(localStorage.getItem(USAGE_KEY) || "null");
    if (!parsed || parsed.day !== usageDayKey()) return emptyUsage();
    return {
      day: parsed.day,
      reads: Number(parsed.reads) || 0,
      cacheHits: Number(parsed.cacheHits) || 0,
      requests: Number(parsed.requests) || 0,
      queries: Number(parsed.queries) || 0,
      snapshots: Number(parsed.snapshots) || 0
    };
  } catch (e) {
    return emptyUsage();
  }
}

function trackUsage(patch) {
  try {
    const state = readUsageState();
    Object.keys(patch).forEach(k => { state[k] = (state[k] || 0) + patch[k]; });
    state.updatedAt = Date.now();
    localStorage.setItem(USAGE_KEY, JSON.stringify(state));
    try {
      window.dispatchEvent(new CustomEvent("firebase-usage-updated", { detail: state }));
    } catch (e) { /* ignore */ }
  } catch (e) { /* storage unavailable: ignore */ }
}

function safeStorage(persist) {
  try {
    const s = persist ? window.localStorage : window.sessionStorage;
    const probe = "__ams_cache_probe__";
    s.setItem(probe, "1");
    s.removeItem(probe);
    return s;
  } catch (e) {
    return null;
  }
}

function storageGet(store, key) {
  if (!store) return null;
  try {
    return store.getItem(key);
  } catch (e) {
    return null;
  }
}

function storageSet(store, key, value) {
  if (!store) return false;
  try {
    store.setItem(key, value);
    return true;
  } catch (e) {
    // Quota exceeded or private mode: drop the oldest cache entry and retry once.
    try {
      const keys = [];
      for (let i = 0; i < store.length; i++) {
        const k = store.key(i);
        if (k && k.startsWith(PREFIX)) keys.push(k);
      }
      if (keys.length) {
        store.removeItem(keys[0]);
        store.setItem(key, value);
        return true;
      }
    } catch (e2) { /* ignore */ }
    return false;
  }
}

function storageRemove(store, key) {
  if (!store) return;
  try { store.removeItem(key); } catch (e) { /* ignore */ }
}

function encodeValue(value) {
  if (value === null || value === undefined) return value;
  if (typeof value === "object") {
    if (typeof value.toMillis === "function") return { __ts: value.toMillis() };
    if (value instanceof Date) return { __date: value.getTime() };
    if (Array.isArray(value)) return value.map(encodeValue);
    if (typeof value.path === "string") return { __ref: value.path };
  }
  return value;
}

function replacer(key, value) {
  if (value && typeof value === "object") {
    if (
      value instanceof Timestamp ||
      (typeof value.toMillis === "function" &&
        typeof value.seconds === "number" &&
        typeof value.nanoseconds === "number")
    ) {
      return { __amsTs: [value.seconds, value.nanoseconds] };
    }
    if (value instanceof Date) {
      return { __amsDate: value.getTime() };
    }
  }
  return value;
}

function reviver(key, value) {
  if (value && typeof value === "object") {
    if (Array.isArray(value.__amsTs) && value.__amsTs.length === 2) {
      try {
        return new Timestamp(value.__amsTs[0], value.__amsTs[1]);
      } catch (e) {
        return value;
      }
    }
    if (typeof value.__amsDate === "number") {
      return new Date(value.__amsDate);
    }
  }
  return value;
}

function serialize(value) {
  try {
    return JSON.stringify(value, replacer);
  } catch (e) {
    return null;
  }
}

function deserialize(raw) {
  try {
    return JSON.parse(raw, reviver);
  } catch (e) {
    return null;
  }
}

function readEntry(key, persist) {
  const localKey = PREFIX + key;
  const stores = persist
    ? [safeStorage(true), safeStorage(false)]
    : [safeStorage(false), safeStorage(true)];

  let best = null;
  for (const store of stores) {
    const raw = storageGet(store, localKey);
    if (raw != null) {
      const parsed = deserialize(raw);
      if (parsed && typeof parsed.t === "number" && parsed.v !== undefined) {
        if (!best || parsed.t > best.t) best = { t: parsed.t, v: parsed.v };
      } else {
        storageRemove(store, localKey);
      }
    }
  }
  const mem = memoryStore.get(localKey);
  if (mem && (!best || mem.t > best.t)) best = mem;
  return best;
}

function writeEntry(key, value, persist) {
  const localKey = PREFIX + key;
  const entry = { t: Date.now(), v: value };
  const serialized = serialize(entry);
  if (serialized == null) return;

  const primary = safeStorage(persist);
  const secondary = safeStorage(!persist);
  const ok = storageSet(primary, localKey, serialized);
  if (!ok) storageSet(secondary, localKey, serialized);
  if (!ok) memoryStore.set(localKey, entry);
}

function removeKey(key) {
  const localKey = PREFIX + key;
  [safeStorage(true), safeStorage(false)].forEach(s => storageRemove(s, localKey));
  memoryStore.delete(localKey);
}

function allKeys() {
  const keys = new Set();
  [safeStorage(true), safeStorage(false)].forEach(store => {
    if (!store) return;
    try {
      for (let i = 0; i < store.length; i++) {
        const k = store.key(i);
        if (k && k.startsWith(PREFIX)) keys.add(k.slice(PREFIX.length));
      }
    } catch (e) { /* ignore */ }
  });
  memoryStore.forEach((_, k) => {
    if (k.startsWith(PREFIX)) keys.add(k.slice(PREFIX.length));
  });
  return Array.from(keys);
}

function makeDocSnap(id, data) {
  const exists = data !== null && data !== undefined;
  return {
    id,
    exists: () => exists,
    data: () => (exists ? data : undefined),
    get: (field) => (exists && data ? data[field] : undefined)
  };
}

function makeQuerySnap(docs) {
  const wrapped = docs.map(d => makeDocSnap(d.id, d.data === undefined ? null : d.data));
  return {
    docs: wrapped,
    size: wrapped.length,
    empty: wrapped.length === 0,
    forEach: (cb, thisArg) => wrapped.forEach(cb, thisArg),
    [Symbol.iterator]: () => wrapped[Symbol.iterator]()
  };
}

function docKey(docRef, options) {
  if (options && options.key) return "doc:" + options.key;
  const path = typeof docRef === "string" ? docRef : docRef && docRef.path;
  return "doc:" + path;
}

function fieldPathString(fp) {
  if (!fp) return "";
  if (typeof fp === "string") return fp;
  if (typeof fp.segments !== "undefined") {
    return Array.isArray(fp.segments) ? fp.segments.join(".") : String(fp.segments);
  }
  if (typeof fp.canonicalString === "function") {
    try { return fp.canonicalString(); } catch (e) { /* ignore */ }
  }
  return String(fp);
}

function directionString(dir) {
  if (dir == null) return "";
  if (typeof dir === "string") return dir;
  if (typeof dir === "number") return dir === 1 ? "desc" : "asc";
  if (dir.name) return dir.name;
  if (dir.direction) return String(dir.direction);
  return String(dir);
}

function describeFilter(f) {
  if (!f) return null;
  if (Array.isArray(f.filters)) {
    return {
      composite: String(f.op || ""),
      filters: f.filters.map(describeFilter)
    };
  }
  return {
    field: fieldPathString(f.field),
    op: String(f.op || ""),
    value: encodeValue(f.value)
  };
}

function describeQuery(q) {
  const iq = q && q._query ? q._query : q;
  const out = {};
  if (iq.collectionGroup) {
    const cg = iq.collectionGroup;
    out.cg = typeof cg === "string" ? cg : (cg.segments ? cg.segments.join("/") : fieldPathString(cg));
  }
  if (iq.path) {
    const p = iq.path;
    out.path = typeof p === "string" ? p : (p.segments ? p.segments.join("/") : fieldPathString(p));
  }
  if (Array.isArray(iq.filters)) {
    out.filters = iq.filters.map(describeFilter);
  } else if (typeof iq.filters === "object" && iq.filters !== null && typeof iq.filters.getFlattenedFilters === "function") {
    out.filters = iq.filters.getFlattenedFilters().map(describeFilter);
  }
  const orderByList = Array.isArray(iq.explicitOrderBy)
    ? iq.explicitOrderBy
    : (Array.isArray(iq.orderBy) ? iq.orderBy : (Array.isArray(iq.orderByConstraints) ? iq.orderByConstraints : null));
  if (orderByList) {
    out.orderBy = orderByList.map(o => [
      fieldPathString(o.field),
      directionString(o.dir !== undefined ? o.dir : o.direction)
    ]);
  }
  if (typeof iq.limit === "number") out.limit = iq.limit;
  if (iq.limitType) out.limitType = String(iq.limitType);
  const start = iq.startAt;
  if (start) out.startAt = encodeValue(start.position || start.values || start);
  const end = iq.endAt;
  if (end) out.endAt = encodeValue(end.position || end.values || end);
  return out;
}

function queryKey(q, options) {
  if (options && options.key) return "q:" + options.key;
  try {
    return "q:" + JSON.stringify(describeQuery(q));
  } catch (e) {
    // Fallback key; caching still works for this query instance but will not be
    // matched by invalidation. Callers can pass an explicit key option.
    return "q:fallback:" + String(q && q.path ? q.path : "query");
  }
}

function parseQueryKeyCollection(key) {
  if (!key.startsWith("q:")) return null;
  try {
    const obj = JSON.parse(key.slice(2));
    return obj.path || obj.cg || null;
  } catch (e) {
    return null;
  }
}

function isFresh(entry, ttl) {
  return entry && (Date.now() - entry.t) <= ttl;
}

export async function cachedGetDoc(docRef, options = {}) {
  const ttl = options.ttl !== undefined ? options.ttl : DEFAULT_DOC_TTL;
  const persist = options.persist !== undefined ? options.persist : true;
  const key = docKey(docRef, options);
  const storeKey = (persist ? "L:" : "S:") + key;

  if (!options.force) {
    const cached = readEntry(key, persist);
    if (isFresh(cached, ttl)) {
      trackUsage({ cacheHits: 1, requests: 1 });
      const payload = cached.v;
      return makeDocSnap(payload.id, payload.exists ? payload.data : null);
    }
  }

  if (!options.force && inflight.has(storeKey)) return inflight.get(storeKey);

  const promise = (async () => {
    try {
      const snap = await getDoc(docRef);
      trackUsage({ reads: 1, requests: 1, queries: 1 });
      const payload = {
        id: snap.id,
        exists: snap.exists(),
        data: snap.exists() ? snap.data() : null
      };
      writeEntry(key, payload, persist);
      return makeDocSnap(payload.id, payload.exists ? payload.data : null);
    } catch (err) {
      const stale = readEntry(key, persist);
      if (stale && !options.noStale) {
        const payload = stale.v;
        return makeDocSnap(payload.id, payload.exists ? payload.data : null);
      }
      throw err;
    } finally {
      if (inflight.get(storeKey) === promise) inflight.delete(storeKey);
    }
  })();

  inflight.set(storeKey, promise);
  return promise;
}

export async function cachedGetDocs(q, options = {}) {
  const ttl = options.ttl !== undefined ? options.ttl : DEFAULT_QUERY_TTL;
  const persist = options.persist !== undefined ? options.persist : false;
  const key = queryKey(q, options);
  const storeKey = (persist ? "L:" : "S:") + key;

  if (!options.force) {
    const cached = readEntry(key, persist);
    if (isFresh(cached, ttl)) {
      trackUsage({ cacheHits: 1, requests: 1 });
      return makeQuerySnap(cached.v);
    }
  }

  if (!options.force && inflight.has(storeKey)) return inflight.get(storeKey);

  const promise = (async () => {
    try {
      const snap = await getDocs(q);
      const docs = [];
      snap.forEach(d => {
        docs.push({ id: d.id, data: d.data() });
      });
      trackUsage({ reads: Math.max(1, docs.length), requests: 1, queries: 1 });
      writeEntry(key, docs, persist);
      return makeQuerySnap(docs);
    } catch (err) {
      const stale = readEntry(key, persist);
      if (stale && !options.noStale) {
        return makeQuerySnap(stale.v);
      }
      throw err;
    } finally {
      if (inflight.get(storeKey) === promise) inflight.delete(storeKey);
    }
  })();

  inflight.set(storeKey, promise);
  return promise;
}

export function invalidateDoc(path) {
  const p = typeof path === "string" ? path : path && path.path;
  if (!p) return;
  removeKey("doc:" + p);
}

export function invalidateQuery(key) {
  if (!key) return;
  removeKey(key.startsWith("doc:") || key.startsWith("q:") ? key : "q:" + key);
}

// Invalidate every cached doc/query that touches the given collection name.
export function invalidateCollection(name) {
  if (!name) return;
  allKeys().forEach(key => {
    const bare = key.replace(/^[LS]:/, "");
    if (bare.startsWith("doc:" + name + "/")) {
      removeKey(key);
      return;
    }
    if (bare.startsWith("q:")) {
      const coll = parseQueryKeyCollection(bare);
      if (coll === name || (coll && (coll === name || coll.split("/").includes(name)))) {
        removeKey(key);
      } else if (!coll && bare.includes(name)) {
        removeKey(key);
      }
    }
  });
}

export function invalidateAll() {
  allKeys().forEach(removeKey);
}

// Real-time watcher backed by Firestore onSnapshot.
// Emits a fresh cached value immediately (when available) for instant paint,
// then stays subscribed for live updates and keeps the shared cache warm.
export function watchCachedDoc(docRef, onNext, onError, options = {}) {
  let active = true;
  const ttl = options.ttl !== undefined ? options.ttl : DEFAULT_DOC_TTL;
  const persist = options.persist !== undefined ? options.persist : true;
  const key = docKey(docRef, options);

  if (ttl > 0) {
    const cached = readEntry(key, persist);
    if (isFresh(cached, ttl)) {
      const payload = cached.v;
      queueMicrotask(() => {
        if (!active) return;
        try {
          onNext(makeDocSnap(payload.id, payload.exists ? payload.data : null));
        } catch (e) {
          console.error("watchCachedDoc cached callback error:", e);
        }
      });
    }
  }

  let unsub = null;
  try {
    unsub = onSnapshot(docRef, (snap) => {
      if (!active) return;
      trackUsage({ reads: 1, snapshots: 1 });
      const payload = {
        id: snap.id,
        exists: snap.exists(),
        data: snap.exists() ? snap.data() : null
      };
      writeEntry(key, payload, persist);
      onNext(makeDocSnap(payload.id, payload.exists ? payload.data : null));
    }, (err) => {
      if (!active) return;
      if (onError) onError(err);
    });
  } catch (err) {
    if (onError) onError(err);
  }

  return () => {
    active = false;
    if (unsub) unsub();
  };
}

// Real-time query watcher backed by Firestore onSnapshot.
export function watchCachedQuery(q, onNext, onError, options = {}) {
  let active = true;
  const ttl = options.ttl !== undefined ? options.ttl : DEFAULT_QUERY_TTL;
  const persist = options.persist !== undefined ? options.persist : false;
  const key = queryKey(q, options);

  if (ttl > 0) {
    const cached = readEntry(key, persist);
    if (isFresh(cached, ttl)) {
      queueMicrotask(() => {
        if (!active) return;
        try {
          onNext(makeQuerySnap(cached.v));
        } catch (e) {
          console.error("watchCachedQuery cached callback error:", e);
        }
      });
    }
  }

  let unsub = null;
  try {
    unsub = onSnapshot(q, (snap) => {
      if (!active) return;
      const docs = [];
      snap.forEach((d) => {
        docs.push({ id: d.id, data: d.data() });
      });
      trackUsage({ reads: Math.max(1, docs.length), snapshots: 1 });
      writeEntry(key, docs, persist);
      onNext(makeQuerySnap(docs));
    }, (err) => {
      if (!active) return;
      if (onError) onError(err);
    });
  } catch (err) {
    if (onError) onError(err);
  }

  return () => {
    active = false;
    if (unsub) unsub();
  };
}
