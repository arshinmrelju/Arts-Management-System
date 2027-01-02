/* PWA registration + custom install experience for PRC Arts OS */
(function () {
  "use strict";

  const SW_URL = "/sw.js";
  const DISMISS_KEY_PREFIX = "ams_pwa_install_dismissed_v1";
  const DISMISS_DAYS = 7;

  // One installable app per manifest. The manifest key is read from the
  // page's <link rel="manifest"> so student department routes can pick their
  // own app identity without duplicating pwa.js.
  const APP_META = {
    "manifest.webmanifest": { key: "home", label: "Arts OS", name: "PRC Arts", icon: "/assets/pwa/icon-192.png" },
    "student.webmanifest": { key: "student", label: "PRC Register", name: "PRC Register", icon: "/assets/pwa/apps/student-192.png" },
    "student-english.webmanifest": { key: "student-english", label: "PRC English", name: "PRC English", icon: "/assets/pwa/apps/student-192.png" },
    "student-economics.webmanifest": { key: "student-economics", label: "PRC Economics", name: "PRC Economics", icon: "/assets/pwa/apps/student-192.png" },
    "student-history.webmanifest": { key: "student-history", label: "PRC History", name: "PRC History", icon: "/assets/pwa/apps/student-192.png" },
    "student-microbiology.webmanifest": { key: "student-microbiology", label: "PRC Microbiology", name: "PRC Microbiology", icon: "/assets/pwa/apps/student-192.png" },
    "student-tourism.webmanifest": { key: "student-tourism", label: "PRC Tourism", name: "PRC Tourism", icon: "/assets/pwa/apps/student-192.png" },
    "student-journalism.webmanifest": { key: "student-journalism", label: "PRC Journalism", name: "PRC Journalism", icon: "/assets/pwa/apps/student-192.png" },
    "student-biochemistry.webmanifest": { key: "student-biochemistry", label: "PRC Biochem", name: "PRC Biochem", icon: "/assets/pwa/apps/student-192.png" },
    "student-commerce.webmanifest": { key: "student-commerce", label: "PRC Commerce", name: "PRC Commerce", icon: "/assets/pwa/apps/student-192.png" },
    "admin.webmanifest": { key: "admin", label: "PRC Admin", name: "PRC Admin", icon: "/assets/pwa/apps/admin-192.png" },
    "coreadmin.webmanifest": { key: "coreadmin", label: "PRC Command", name: "PRC Command", icon: "/assets/pwa/apps/coreadmin-192.png" },
    "stagemanager.webmanifest": { key: "stagemanager", label: "PRC Stage", name: "PRC Stage", icon: "/assets/pwa/apps/stagemanager-192.png" },
    "developer.webmanifest": { key: "developer", label: "PRC Dev", name: "PRC Dev", icon: "/assets/pwa/apps/developer-192.png" },
    "leaderboard.webmanifest": { key: "leaderboard", label: "Leaderboard", name: "Leaderboard", icon: "/assets/pwa/apps/leaderboard-192.png" },
    "appeal.webmanifest": { key: "appeal", label: "PRC Appeal", name: "PRC Appeal", icon: "/assets/pwa/apps/appeal-192.png" },
    "certificate.webmanifest": { key: "certificate", label: "Certificates", name: "Certificates", icon: "/assets/pwa/apps/certificate-192.png" }
  };
  const FALLBACK_APP_META = APP_META["manifest.webmanifest"];

  function getManifestFile() {
    const link = document.querySelector('link[rel="manifest"]');
    if (!link) return "";
    try {
      const url = new URL(link.getAttribute("href") || link.href, window.location.href);
      return (url.pathname.split("/").pop() || "").toLowerCase();
    } catch (e) {
      return "";
    }
  }

  function getAppMeta() {
    return APP_META[getManifestFile()] || FALLBACK_APP_META;
  }

  function getDismissKey() {
    const meta = getAppMeta();
    return meta.key === "home" ? DISMISS_KEY_PREFIX : `${DISMISS_KEY_PREFIX}:${meta.key}`;
  }

  let deferredPrompt = null;
  let installUi = null;
  let installModal = null;
  let shown = false;

  const isStandalone = () => {
    try {
      return (
        window.matchMedia("(display-mode: standalone)").matches ||
        window.matchMedia("(display-mode: fullscreen)").matches ||
        window.matchMedia("(display-mode: minimal-ui)").matches ||
        window.navigator.standalone === true
      );
    } catch (e) {
      return false;
    }
  };

  const isIOS = () => {
    const ua = navigator.userAgent || "";
    return /iPad|iPhone|iPod/i.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  };

  const isChromium = () => /Chrome|Chromium|Edg|OPR|SamsungBrowser/i.test(navigator.userAgent || "");

  const isDismissed = () => {
    try {
      const raw = localStorage.getItem(getDismissKey());
      if (!raw) return false;
      const dismissedAt = Number(raw);
      if (!Number.isFinite(dismissedAt)) return false;
      return Date.now() - dismissedAt < DISMISS_DAYS * 24 * 60 * 60 * 1000;
    } catch (e) {
      return false;
    }
  };

  const rememberDismiss = () => {
    try {
      localStorage.setItem(getDismissKey(), String(Date.now()));
    } catch (e) {
      /* ignore storage errors */
    }
  };

  const SPLASH_SESSION_KEY = "ams_pwa_splash_seen_v1";
  const SPLASH_MIN_MS = 650;
  const SPLASH_SETTLE_MS = 120;
  const SPLASH_MAX_MS = 2200;
  const SPLASH_FADE_MS = 520;

  const PTR_THRESHOLD = 64;
  const PTR_MAX = 112;
  const PTR_START_SLOP = 6;
  const PTR_REFRESH_HOLD = 72;

  let ptrEl = null;
  let ptrLabel = null;
  let ptrInit = false;
  let ptrTracking = false;
  let ptrDragging = false;
  let ptrRefreshing = false;
  let ptrStartX = 0;
  let ptrStartY = 0;
  let ptrDistance = 0;

  const downloadIconSvg =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v12"/><path d="m7 10 5 5 5-5"/><path d="M5 21h14"/></svg>';
  const closeIconSvg =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>';

  function buildSplash() {
    const meta = getAppMeta();
    const splash = document.createElement("div");
    splash.id = "pwa-splash";
    splash.className = "pwa-splash";
    splash.setAttribute("role", "status");
    splash.setAttribute("aria-live", "polite");
    splash.setAttribute("aria-label", "Opening " + meta.name);
    splash.innerHTML =
      '<div class="pwa-splash-content">' +
      '<img class="pwa-splash-crest" src="/assets/Pazhassiraja_College_Pulpally_Logo.png" alt="">' +
      '<div class="pwa-splash-title">' + meta.name + '</div>' +
      '<div class="pwa-splash-sub">Pazhassiraja College Pulpally</div>' +
      '<div class="pwa-splash-bar" aria-hidden="true"><span></span></div>' +
      '<div class="pwa-splash-partners">' +
      '<div class="pwa-splash-partner">' +
      '<img class="pwa-splash-partner-logo pwa-splash-partner-logo--jy" src="/assets/JY%20Logos/yellow.png" alt="">' +
      '<span class="pwa-splash-partner-text"><small>Managed by</small><strong>Jesus Youth PRC</strong></span>' +
      "</div>" +
      '<span class="pwa-splash-partner-divider" aria-hidden="true"></span>' +
      '<div class="pwa-splash-partner">' +
      '<img class="pwa-splash-partner-logo pwa-splash-partner-logo--tech" src="/assets/techsiah-icon-mark.png" alt="">' +
      '<span class="pwa-splash-partner-text"><small>Powered by</small><strong>Techsiah</strong></span>' +
      "</div>" +
      "</div>" +
      "</div>" +
      '<div class="pwa-splash-footer">College Union PRC</div>';
    return splash;
  }

  function maybeShowSplash() {
    if (!document.body) return;

    try {
      if (sessionStorage.getItem(SPLASH_SESSION_KEY) === "1") return;
      sessionStorage.setItem(SPLASH_SESSION_KEY, "1");
    } catch (e) {
      /* sessionStorage unavailable: still show the splash once */
    }

    const splash = buildSplash();
    document.documentElement.classList.add("pwa-splashing");
    document.body.appendChild(splash);

    const shownAt = Date.now();
    let dismissed = false;

    const cleanup = () => {
      document.documentElement.classList.remove("pwa-splashing");
      if (splash.parentNode) splash.parentNode.removeChild(splash);
      document.removeEventListener("keydown", onKeyDown);
    };

    const dismiss = () => {
      if (dismissed) return;
      dismissed = true;
      splash.classList.add("pwa-splash--hide");
      window.setTimeout(cleanup, SPLASH_FADE_MS);
    };

    const onKeyDown = (event) => {
      if (event.key === "Escape" || event.key === "Enter" || event.key === " ") dismiss();
    };

    splash.addEventListener("click", dismiss, { once: true });
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("pagehide", cleanup, { once: true });

    const afterReady = () => {
      const remaining = Math.max(0, SPLASH_MIN_MS - (Date.now() - shownAt));
      window.setTimeout(dismiss, remaining + SPLASH_SETTLE_MS);
    };

    // Dismiss once the document is parsed and has painted, instead of waiting for
    // every remote asset (fonts, CDNs, images) to finish loading.
    const onReady = () => {
      window.requestAnimationFrame(() => {
        window.requestAnimationFrame(afterReady);
      });
    };

    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", onReady, { once: true });
    } else {
      onReady();
    }

    window.setTimeout(dismiss, SPLASH_MAX_MS);
  }

  function buildPtrIndicator() {
    if (ptrEl) return ptrEl;
    if (!document.body) return null;

    const el = document.createElement("div");
    el.id = "pwa-ptr";
    el.className = "pwa-ptr";
    el.setAttribute("role", "status");
    el.setAttribute("aria-live", "polite");
    el.innerHTML =
      '<span class="pwa-ptr-icon" aria-hidden="true">' +
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">' +
      '<path d="M21 12a9 9 0 1 1-2.64-6.36"/>' +
      '<path d="M21 3v6h-6"/>' +
      "</svg>" +
      "</span>" +
      '<span class="pwa-ptr-label">Pull to refresh</span>';
    el.style.setProperty("--ptr-pull", "0px");
    el.style.setProperty("--ptr-rotate", "0deg");
    document.body.appendChild(el);
    ptrEl = el;
    ptrLabel = el.querySelector(".pwa-ptr-label");
    return el;
  }

  function setPtrDistance(distance) {
    ptrDistance = distance;
    if (!ptrEl) return;
    const progress = Math.min(1, distance / PTR_THRESHOLD);
    ptrEl.style.setProperty("--ptr-pull", distance + "px");
    ptrEl.style.setProperty("--ptr-rotate", Math.round(progress * 200) + "deg");
  }

  function setPtrLabel(text) {
    if (ptrLabel && ptrLabel.textContent !== text) ptrLabel.textContent = text;
  }

  function resetPtr() {
    ptrTracking = false;
    ptrDragging = false;
    ptrRefreshing = false;
    if (!ptrEl) return;
    ptrEl.classList.remove(
      "pwa-ptr--dragging",
      "pwa-ptr--visible",
      "pwa-ptr--armed",
      "pwa-ptr--refreshing"
    );
    setPtrDistance(0);
    setPtrLabel("Pull to refresh");
  }

  function isEditableTarget(target) {
    if (!(target instanceof Element)) return false;
    return !!target.closest(
      "input, textarea, select, [contenteditable=''], [contenteditable='true']"
    );
  }

  function hasScrollableAncestor(target) {
    let node = target instanceof Element ? target : null;
    while (node && node !== document.body && node !== document.documentElement) {
      const style = window.getComputedStyle(node);
      if (
        (style.overflowY === "auto" || style.overflowY === "scroll") &&
        node.scrollHeight > node.clientHeight + 1
      ) {
        return true;
      }
      node = node.parentElement;
    }
    return false;
  }

  function pageAtTop() {
    const scrollTop = Math.max(
      window.scrollY || 0,
      document.documentElement.scrollTop || 0,
      document.body ? document.body.scrollTop || 0 : 0
    );
    return scrollTop <= 0;
  }

  function onPtrTouchStart(event) {
    if (!isStandalone() || ptrRefreshing || !document.body) return;
    if (document.documentElement.classList.contains("pwa-splashing")) return;
    if (event.touches.length !== 1) return;
    if (!pageAtTop()) return;

    const target = event.target;
    if (isEditableTarget(target) || hasScrollableAncestor(target)) return;

    const touch = event.touches[0];
    ptrTracking = true;
    ptrDragging = false;
    ptrStartX = touch.clientX;
    ptrStartY = touch.clientY;
    ptrDistance = 0;
  }

  function onPtrTouchMove(event) {
    if (!ptrTracking) return;
    if (event.touches.length !== 1) {
      if (ptrDragging) resetPtr();
      else ptrTracking = false;
      return;
    }

    const touch = event.touches[0];
    const dx = touch.clientX - ptrStartX;
    const dy = touch.clientY - ptrStartY;

    if (!ptrDragging) {
      if (Math.abs(dx) > Math.abs(dy) && Math.abs(dx) > 8) {
        ptrTracking = false;
        return;
      }
      if (dy < PTR_START_SLOP) {
        if (dy < 0) ptrTracking = false;
        return;
      }
      if (!pageAtTop()) {
        ptrTracking = false;
        return;
      }
      ptrDragging = true;
      const el = buildPtrIndicator();
      if (!el) {
        resetPtr();
        return;
      }
      el.classList.add("pwa-ptr--dragging", "pwa-ptr--visible");
    }

    if (dy <= 0 || !pageAtTop()) {
      resetPtr();
      return;
    }

    if (event.cancelable) event.preventDefault();

    const raw = Math.max(0, dy - PTR_START_SLOP);
    const distance = Math.min(PTR_MAX, PTR_MAX * (1 - Math.exp(-raw / 110)));
    setPtrDistance(distance);

    const armed = distance >= PTR_THRESHOLD;
    if (ptrEl) ptrEl.classList.toggle("pwa-ptr--armed", armed);
    setPtrLabel(armed ? "Release to refresh" : "Pull to refresh");
  }

  function startPtrRefresh() {
    const el = buildPtrIndicator();
    if (!el) return;
    ptrRefreshing = true;
    el.classList.remove("pwa-ptr--dragging", "pwa-ptr--armed");
    el.classList.add("pwa-ptr--visible", "pwa-ptr--refreshing");
    setPtrDistance(PTR_REFRESH_HOLD);
    setPtrLabel("Refreshing…");

    if (navigator.onLine === false) {
      setPtrLabel("No connection");
      window.setTimeout(resetPtr, 1200);
      return;
    }

    let reloaded = false;
    const reload = () => {
      if (reloaded) return;
      reloaded = true;
      window.location.reload();
    };

    const hardTimeout = window.setTimeout(reload, 800);

    try {
      if (navigator.serviceWorker && navigator.serviceWorker.getRegistration) {
        navigator.serviceWorker
          .getRegistration()
          .then((registration) => (registration ? registration.update() : null))
          .catch(() => {})
          .then(() => {
            window.clearTimeout(hardTimeout);
            window.setTimeout(reload, 240);
          });
      }
    } catch (error) {
      /* fall back to the hard-timeout reload */
    }
  }

  function finishPtr(cancelled) {
    if (!ptrTracking) return;
    const wasDragging = ptrDragging;
    ptrTracking = false;
    ptrDragging = false;
    if (!wasDragging) return;

    if (cancelled || ptrDistance < PTR_THRESHOLD) {
      if (ptrEl) {
        ptrEl.classList.remove(
          "pwa-ptr--dragging",
          "pwa-ptr--visible",
          "pwa-ptr--armed"
        );
      }
      setPtrDistance(0);
      setPtrLabel("Pull to refresh");
      return;
    }

    startPtrRefresh();
  }

  function onPtrTouchEnd(event) {
    if (!ptrTracking) return;
    const wasDragging = ptrDragging;
    if (wasDragging && event.cancelable) event.preventDefault();
    finishPtr(false);
  }

  function onPtrTouchCancel() {
    finishPtr(true);
  }

  function setupPtr() {
    if (ptrInit || !isStandalone()) return;
    if (!("ontouchstart" in window || navigator.maxTouchPoints > 0)) return;
    ptrInit = true;
    document.documentElement.classList.add("pwa-ptr-enabled");
    document.addEventListener("touchstart", onPtrTouchStart, { passive: true });
    document.addEventListener("touchmove", onPtrTouchMove, { passive: false });
    document.addEventListener("touchend", onPtrTouchEnd, { passive: false });
    document.addEventListener("touchcancel", onPtrTouchCancel, { passive: true });
  }

  function buildInstallUi() {
    if (installUi) return installUi;
    if (!document.body) return null;

    const meta = getAppMeta();
    const wrap = document.createElement("div");
    wrap.id = "pwa-install-wrap";
    wrap.className = "pwa-install-wrap";
    wrap.hidden = true;
    wrap.innerHTML =
      '<button type="button" class="pwa-install-btn" id="pwa-install-btn" aria-label="Install ' + meta.label + ' app">' +
      '<span class="pwa-install-icon">' + downloadIconSvg + "</span>" +
      '<span class="pwa-install-text"><strong>Install ' + meta.label + '</strong><small>Add ' + meta.label + ' to your device</small></span>' +
      "</button>" +
      '<button type="button" class="pwa-install-close" id="pwa-install-close" aria-label="Dismiss install prompt">' +
      closeIconSvg +
      "</button>";

    document.body.appendChild(wrap);

    wrap.querySelector("#pwa-install-btn").addEventListener("click", onInstallClick);
    wrap.querySelector("#pwa-install-close").addEventListener("click", () => {
      rememberDismiss();
      hideInstallUi();
    });

    installUi = wrap;
    return wrap;
  }

  function buildInstallModal() {
    if (installModal) return installModal;
    if (!document.body) return null;

    const meta = getAppMeta();
    const backdrop = document.createElement("div");
    backdrop.id = "pwa-install-modal";
    backdrop.className = "pwa-modal-backdrop";
    backdrop.hidden = true;
    backdrop.innerHTML =
      '<div class="pwa-modal" role="dialog" aria-modal="true" aria-labelledby="pwa-modal-title">' +
      '<button type="button" class="pwa-modal-close" id="pwa-modal-close" aria-label="Close install instructions">' +
      closeIconSvg +
      "</button>" +
      '<div class="pwa-modal-icon"><img src="' + meta.icon + '" alt="' + meta.label + ' app icon"></div>' +
      '<h2 id="pwa-modal-title">Install ' + meta.label + '</h2>' +
      '<p id="pwa-modal-instructions"></p>' +
      '<button type="button" class="pwa-modal-dismiss" id="pwa-modal-dismiss">Got it</button>' +
      "</div>";

    document.body.appendChild(backdrop);

    const close = () => {
      backdrop.hidden = true;
    };

    backdrop.querySelector("#pwa-modal-close").addEventListener("click", close);
    backdrop.querySelector("#pwa-modal-dismiss").addEventListener("click", close);
    backdrop.addEventListener("click", (event) => {
      if (event.target === backdrop) close();
    });
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && !backdrop.hidden) close();
    });

    installModal = backdrop;
    return backdrop;
  }

  function openInstructions() {
    const modal = buildInstallModal();
    if (!modal) return;

    const instructions = modal.querySelector("#pwa-modal-instructions");
    if (isIOS()) {
      instructions.innerHTML =
        "<strong>On iPhone or iPad:</strong> tap the <strong>Share</strong> button in Safari, " +
        "then choose <strong>Add to Home Screen</strong> and tap <strong>Add</strong>.";
    } else {
      instructions.innerHTML =
        "Open your browser menu (<strong>&#8942;</strong> or <strong>&#8943;</strong>) and choose " +
        "<strong>Install app</strong> or <strong>Add to Home screen</strong>.";
    }

    modal.hidden = false;
    const dismiss = modal.querySelector("#pwa-modal-dismiss");
    if (dismiss) dismiss.focus();
  }

  async function onInstallClick() {
    if (!deferredPrompt) {
      openInstructions();
      return;
    }

    const promptEvent = deferredPrompt;
    deferredPrompt = null;
    hideInstallUi();

    try {
      promptEvent.prompt();
      await promptEvent.userChoice;
    } catch (error) {
      openInstructions();
    }
  }

  function showInstallUi() {
    if (isStandalone() || isDismissed() || shown) return;
    const wrap = buildInstallUi();
    if (!wrap) return;
    wrap.hidden = false;
    shown = true;
  }

  function hideInstallUi() {
    if (installUi) installUi.hidden = true;
    shown = false;
  }

  function setupInstallUi() {
    if (document.body && document.querySelector(".app-tabbar")) {
      document.body.classList.add("pwa-has-tabbar");
    }

    buildInstallUi();
    buildInstallModal();

    if (deferredPrompt) {
      showInstallUi();
    } else if (!isStandalone() && !isDismissed() && (isIOS() || isChromium())) {
      window.setTimeout(showInstallUi, isIOS() ? 1200 : 2200);
    }
  }

  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    deferredPrompt = event;
    setupInstallUi();
    showInstallUi();
  });

  window.addEventListener("appinstalled", () => {
    deferredPrompt = null;
    hideInstallUi();
  });

  if (document.body) {
    maybeShowSplash();
  } else {
    document.addEventListener("DOMContentLoaded", maybeShowSplash, { once: true });
  }

  const setupPageUi = () => {
    setupInstallUi();
    setupPtr();
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", setupPageUi, { once: true });
  } else {
    setupPageUi();
  }

  if ("serviceWorker" in navigator) {
    const registerServiceWorker = () => {
      navigator.serviceWorker.register(SW_URL, { scope: "/" }).catch((error) => {
        console.warn("PWA service worker registration failed:", error);
      });
    };

    if (document.readyState === "complete") {
      registerServiceWorker();
    } else {
      window.addEventListener("load", registerServiceWorker, { once: true });
    }
  }
})();
