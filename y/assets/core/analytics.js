import { initializeApp } from "https://www.gstatic.com/firebasejs/12.7.0/firebase-app.js";
import { getFirestore, collection, addDoc, serverTimestamp } from "https://www.gstatic.com/firebasejs/12.7.0/firebase-firestore.js";
import { firebaseConfig } from "/assets/core/firebase-config.js";

// Initialize Firebase for analytics
// We use a specific app name to avoid conflicting with the main app if it's already initialized
const analyticsApp = initializeApp(firebaseConfig, "Analytics_App");
const db = getFirestore(analyticsApp);

const IP_CACHE_KEY = "ams_visitor_ip_v1";
const IP_TTL = 24 * 60 * 60 * 1000;

async function getVisitorIp() {
    try {
        const raw = localStorage.getItem(IP_CACHE_KEY);
        if (raw) {
            const cached = JSON.parse(raw);
            if (cached && cached.v && (Date.now() - cached.t) < IP_TTL) {
                return cached.v;
            }
        }
    } catch (e) { /* ignore storage errors */ }

    try {
        const ipResponse = await fetch('https://api.ipify.org?format=json');
        const ipData = await ipResponse.json();
        const ipAddress = ipData.ip || "Unknown IP";
        try {
            localStorage.setItem(IP_CACHE_KEY, JSON.stringify({ v: ipAddress, t: Date.now() }));
        } catch (e) { /* ignore storage errors */ }
        return ipAddress;
    } catch (e) {
        return "Unknown IP";
    }
}

async function logVisitor() {
    const pageVisited = window.location.pathname.split('/').pop() || 'index.html';
    // Only log once per page per browser session to prevent duplicate writes
    // and unnecessary IP lookups on every navigation.
    const loggedKey = `ams_visitor_logged_v1:${pageVisited}`;

    try {
        if (sessionStorage.getItem(loggedKey)) return;
    } catch (e) { /* ignore storage errors */ }

    try {
        // 1. Fetch IP Address (cached for 24h)
        const ipAddress = await getVisitorIp();

        // 2. Gather Device Info
        const userAgent = navigator.userAgent;
        let deviceName = "Unknown Device";

        if (/windows phone/i.test(userAgent)) { deviceName = "Windows Phone"; }
        else if (/android/i.test(userAgent)) { deviceName = "Android"; }
        else if (/iPad|iPhone|iPod/.test(userAgent) && !window.MSStream) { deviceName = "iOS"; }
        else if (/Macintosh/.test(userAgent)) { deviceName = "Mac OS"; }
        else if (/Windows/.test(userAgent)) { deviceName = "Windows PC"; }
        else if (/Linux/.test(userAgent)) { deviceName = "Linux"; }

        // 3. Save to Firestore
        await addDoc(collection(db, "visitor_logs"), {
            ip: ipAddress,
            device: deviceName,
            userAgent: userAgent,
            page: pageVisited,
            timestamp: serverTimestamp()
        });

        try {
            sessionStorage.setItem(loggedKey, "1");
        } catch (e) { /* ignore storage errors */ }

    } catch (error) {
        // Silently fail - tracking shouldn't break the user experience
        console.warn("Analytics tracking failed:", error.message);
    }
}

// Execute the tracking function once the DOM is loaded
if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', logVisitor);
} else {
    logVisitor();
}
