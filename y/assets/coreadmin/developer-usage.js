// Developer Console — Firebase Usage section
// Shows client-observed Firestore read traffic, live collection counts with an
// estimated storage footprint, and Spark/Blaze quota & billing guardrails.
import { getApps, initializeApp } from "https://www.gstatic.com/firebasejs/12.7.0/firebase-app.js";
import { getFirestore, collection, getCountFromServer } from "https://www.gstatic.com/firebasejs/12.7.0/firebase-firestore.js";
import { firebaseConfig } from "../core/firebase-config.js";

const app = getApps().length ? getApps()[0] : initializeApp(firebaseConfig);
const db = getFirestore(app);
const PROJECT_ID = (app.options && app.options.projectId) || firebaseConfig.projectId || "unionartsprc";

const USAGE_KEY = "firebase_usage_v1";
const FREE_READS = 50000;
const FREE_WRITES = 20000;
const FREE_DELETES = 20000;
const FREE_STORAGE_BYTES = 1024 * 1024 * 1024; // 1 GiB
const BYTES_PER_DOC = 512; // same estimate used by Core Admin

const COLLECTIONS = [
  ["registrations", "Registrations"],
  ["pending_registrations", "Pending registrations"],
  ["score_logs", "Score logs"],
  ["leaderboard", "Leaderboard"],
  ["program_dates", "Program dates"],
  ["visitor_logs", "Visitor logs"],
  ["complaints", "Complaints"],
  ["appeals", "Appeals"],
  ["pending_results", "Pending results"],
  ["chest_series_configs", "Chest series configs"],
  ["whitelisted_emails", "Whitelisted emails"],
  ["admin_users", "Admin users"],
  ["project_payments", "Project payments"],
  ["academic_transitions", "Academic transitions"],
  ["registration_links", "Registration links"],
  ["settings", "Settings"],
  ["system_config", "System config"],
  ["admin_settings", "Admin settings"],
  ["app_config", "App config"]
];

const $ = (id) => document.getElementById(id);
let countsLoaded = false;
let countsLoading = false;
let refreshing = false;

function todayKey() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function readLocalUsage() {
  const fallback = { day: todayKey(), reads: 0, cacheHits: 0, requests: 0, queries: 0, snapshots: 0 };
  try {
    const parsed = JSON.parse(localStorage.getItem(USAGE_KEY) || "null");
    if (!parsed || parsed.day !== todayKey()) return fallback;
    return {
      ...fallback,
      reads: Number(parsed.reads) || 0,
      cacheHits: Number(parsed.cacheHits) || 0,
      requests: Number(parsed.requests) || 0,
      queries: Number(parsed.queries) || 0,
      snapshots: Number(parsed.snapshots) || 0
    };
  } catch (e) {
    return fallback;
  }
}

function fmtNum(n) {
  return Number(n || 0).toLocaleString("en-IN");
}

function fmtBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let i = 0;
  while (value >= 1024 && i < units.length - 1) {
    value /= 1024;
    i++;
  }
  const digits = value >= 100 ? 0 : value >= 10 ? 1 : 2;
  return `${value.toFixed(digits)} ${units[i]}`;
}

function setGauge(fillId, pct, tone) {
  const fill = $(fillId);
  if (!fill) return;
  const clamped = Math.max(0, Math.min(100, pct));
  fill.style.width = pct > 0 && clamped < 0.5 ? "0.5%" : `${clamped}%`;
  const cls = "usage-gauge-fill" + (tone ? " " + tone : "");
  fill.className = cls;
}

function pctLabel(pct) {
  if (!Number.isFinite(pct) || pct <= 0) return "0%";
  if (pct < 0.1) return "<0.1%";
  if (pct < 10) return `${pct.toFixed(1)}%`;
  return `${pct.toFixed(0)}%`;
}

function toneFor(pct) {
  if (pct >= 85) return "is-crit";
  if (pct >= 60) return "is-warn";
  return "";
}

function renderLocalUsage() {
  const state = readLocalUsage();
  const reads = state.reads;
  const pct = (reads / FREE_READS) * 100;

  const valueEl = $("usage-reads-value");
  if (valueEl) valueEl.textContent = `${fmtNum(reads)} / ${fmtNum(FREE_READS)}`;
  setGauge("usage-reads-bar", pct, toneFor(pct));

  const pctEl = $("usage-reads-pct");
  if (pctEl) pctEl.textContent = pctLabel(pct);

  const footEl = $("usage-reads-foot");
  if (footEl) {
    if (state.requests === 0) {
      footEl.textContent = "No cached reads observed yet today";
    } else {
      footEl.textContent = `${fmtNum(state.cacheHits)} served from cache · ${fmtNum(state.queries)} network queries · ${fmtNum(state.snapshots)} snapshots`;
    }
  }

  const cacheEl = $("usage-cache-rate");
  if (cacheEl) {
    const rate = state.requests > 0 ? Math.round((state.cacheHits / state.requests) * 100) : 0;
    cacheEl.textContent = state.requests > 0 ? `${rate}% CACHED` : "NO TRAFFIC YET";
  }
}

function renderStorage(totalDocs, anySuccess) {
  const valueEl = $("usage-storage-value");
  const footEl = $("usage-storage-foot");
  const pctEl = $("usage-storage-pct");
  const badge = $("usage-total-badge");

  if (!anySuccess) {
    if (valueEl) valueEl.textContent = `— / 1 GiB`;
    if (footEl) footEl.textContent = "Collection counts unavailable";
    if (pctEl) pctEl.textContent = "—";
    if (badge) badge.textContent = "— DOCS";
    setGauge("usage-storage-bar", 0, "");
    return;
  }

  const bytes = totalDocs * BYTES_PER_DOC;
  const pct = (bytes / FREE_STORAGE_BYTES) * 100;
  if (valueEl) valueEl.textContent = `~${fmtBytes(bytes)} / 1 GiB`;
  if (footEl) footEl.textContent = `${fmtNum(totalDocs)} documents · ~0.5 KB per doc estimate`;
  if (pctEl) pctEl.textContent = pctLabel(pct);
  if (badge) badge.textContent = `${fmtNum(totalDocs)} ${totalDocs === 1 ? "DOC" : "DOCS"}`;
  setGauge("usage-storage-bar", pct, toneFor(pct));
}

function renderCollections(rows, anySuccess) {
  const list = $("usage-collections-list");
  if (!list) return;

  if (!anySuccess) {
    list.innerHTML = `
      <div class="usage-collections-empty">
        <i class="fas fa-triangle-exclamation"></i>
        <span>Unable to count collections. Check your connection or Firestore rules.</span>
      </div>`;
    return;
  }

  const sorted = [...rows].sort((a, b) => {
    if (a.count === null && b.count === null) return a.label.localeCompare(b.label);
    if (a.count === null) return 1;
    if (b.count === null) return -1;
    return b.count - a.count;
  });

  list.innerHTML = sorted.map((row) => `
    <div class="usage-collection${row.count === null ? " is-muted" : ""}">
      <span class="usage-collection-name" title="${row.name}">${row.label}</span>
      <strong class="usage-collection-count">${row.count === null ? "—" : fmtNum(row.count)}</strong>
    </div>
  `).join("");
}

function setSyncLabel(text) {
  const el = $("usage-last-sync");
  if (el) el.textContent = text;
}

async function refreshUsageCounts() {
  if (countsLoading) return;
  countsLoading = true;
  refreshing = true;

  const refreshBtn = $("usage-refresh-btn");
  if (refreshBtn) {
    refreshBtn.disabled = true;
    refreshBtn.querySelector("i")?.classList.add("fa-spin");
  }
  setSyncLabel("COUNTING…");
  renderLocalUsage();

  try {
    const results = await Promise.all(COLLECTIONS.map(async ([name, label]) => {
      try {
        const snap = await getCountFromServer(collection(db, name));
        return { name, label, count: snap.data().count };
      } catch (err) {
        console.warn(`Usage count failed for ${name}:`, err);
        return { name, label, count: null };
      }
    }));

    const anySuccess = results.some(r => r.count !== null);
    const totalDocs = results.reduce((sum, r) => sum + (r.count || 0), 0);

    renderCollections(results, anySuccess);
    renderStorage(totalDocs, anySuccess);
    countsLoaded = anySuccess;

    const now = new Date().toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" });
    setSyncLabel(anySuccess ? `SYNCED ${now}` : "SYNC FAILED");
  } catch (err) {
    console.error("Usage refresh failed:", err);
    renderCollections([], false);
    renderStorage(0, false);
    setSyncLabel("SYNC FAILED");
  } finally {
    countsLoading = false;
    refreshing = false;
    if (refreshBtn) {
      refreshBtn.disabled = false;
      refreshBtn.querySelector("i")?.classList.remove("fa-spin");
    }
  }
}

function bindLinks() {
  const usageLink = $("usage-console-usage-link");
  const billingLink = $("usage-console-billing-link");
  const projectEl = $("usage-project-id");
  if (usageLink) usageLink.href = `https://console.firebase.google.com/project/${PROJECT_ID}/usage`;
  if (billingLink) billingLink.href = `https://console.firebase.google.com/project/${PROJECT_ID}/settings/billing`;
  if (projectEl) projectEl.textContent = PROJECT_ID;
  const pill = $("usage-project-pill");
  if (pill) pill.textContent = PROJECT_ID.toUpperCase();
}

function init() {
  bindLinks();
  renderLocalUsage();

  const refreshBtn = $("usage-refresh-btn");
  if (refreshBtn) refreshBtn.addEventListener("click", refreshUsageCounts);

  window.addEventListener("firebase-usage-updated", renderLocalUsage);

  // Expose a refresh hook used by the topbar Refresh control.
  window.refreshUsageSection = async function () {
    renderLocalUsage();
    if (!countsLoading) {
      countsLoaded = false;
      await refreshUsageCounts();
    }
    return true;
  };

  // Only run aggregation queries once the console is actually unlocked.
  const content = $("developer-content");
  const maybeLoad = () => {
    if (!content || content.classList.contains("hidden")) return;
    if (countsLoaded || countsLoading || refreshing) return;
    refreshUsageCounts();
  };

  if (content) {
    const observer = new MutationObserver(maybeLoad);
    observer.observe(content, { attributes: true, attributeFilter: ["class"] });
    maybeLoad();
  }
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", init, { once: true });
} else {
  init();
}
