import { initializeApp } from "https://www.gstatic.com/firebasejs/12.7.0/firebase-app.js";
import { getFirestore, doc, setDoc, updateDoc, serverTimestamp, collection, query, orderBy, limit } from "https://www.gstatic.com/firebasejs/12.7.0/firebase-firestore.js";
import { getAuth, onAuthStateChanged, signInWithPopup, GoogleAuthProvider } from "https://www.gstatic.com/firebasejs/12.7.0/firebase-auth.js";
import { firebaseConfig } from "../core/firebase-config.js";
import { handleEmailAuth, handleForgotPassword, handleGoogleAuth } from "../core/portal-auth-helper.js";
import { cachedGetDoc, watchCachedDoc, watchCachedQuery, invalidateDoc, invalidateCollection } from "../core/cache.js";

const app = initializeApp(firebaseConfig);
const db = getFirestore(app);
const auth = getAuth(app);
window.auth = auth;

const ADMIN_EMAILS = [
    "collageunionprc@gmail.com",
    "artsfest@prc.ac.in"
];

onAuthStateChanged(auth, async (user) => {
    const authGuard = document.getElementById('auth-guard');
    const authLogin = document.getElementById('auth-login');
    const authUnauthorized = document.getElementById('auth-unauthorized');
    const content = document.getElementById('developer-content');

    if (!user) {
        authGuard.classList.remove('hidden');
        authLogin.classList.remove('hidden');
        authUnauthorized.classList.add('hidden');
        content.classList.add('hidden');
        return;
    }

    const userEmail = (user.email || "").toLowerCase().trim();
    let isAuthorized = ADMIN_EMAILS.some(email => email.toLowerCase().trim() === userEmail);

    if (!isAuthorized) {
        try {
            const adminDoc = await cachedGetDoc(doc(db, "admin_users", userEmail), { ttl: 0, persist: false, force: true, noStale: true });
            if (adminDoc.exists()) {
                const role = adminDoc.data().role;
                if (role === "Main" || role === "Admin") isAuthorized = true;
            }
        } catch (err) { console.error("Auth check error:", err); }
    }

    if (isAuthorized) {
        authGuard.classList.add('hidden');
        content.classList.remove('hidden');
        fetchMaintenanceState();
        startLatencyMonitor();
        startUptimeCounter();
        initComplaints();
    } else {
        authGuard.classList.remove('hidden');
        authLogin.classList.add('hidden');
        authUnauthorized.classList.remove('hidden');
        content.classList.add('hidden');
        document.getElementById('auth-error-msg').innerHTML = `The account <strong>${userEmail}</strong> is not authorized for the Central Archives.`;
    }
});

// Auth Event Handlers
const emailAuthForm = document.getElementById('email-auth-form');
if (emailAuthForm) {
    emailAuthForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const email = document.getElementById('auth-email-input')?.value.trim();
        const password = document.getElementById('auth-password-input')?.value;
        const status = document.getElementById('login-status');
        await handleEmailAuth(auth, email, password, status);
    });
}

const forgotLink = document.getElementById('forgot-password-link');
if (forgotLink) {
    forgotLink.addEventListener('click', async (e) => {
        e.preventDefault();
        const email = document.getElementById('auth-email-input')?.value.trim();
        const status = document.getElementById('login-status');
        await handleForgotPassword(auth, email, status);
    });
}

const googleBtn = document.getElementById('google-login-btn');
if (googleBtn) {
    googleBtn.onclick = async () => {
        const provider = new GoogleAuthProvider();
        const status = document.getElementById('login-status');
        await handleGoogleAuth(auth, provider, status);
    };
}

// Uptime Counter
function startUptimeCounter() {
    const uptimeElem = document.getElementById('system-uptime');
    let seconds = 15735; // Initial mock uptime
    setInterval(() => {
        seconds++;
        const h = Math.floor(seconds / 3600).toString().padStart(2, '0');
        const m = Math.floor((seconds % 3600) / 60).toString().padStart(2, '0');
        const s = (seconds % 60).toString().padStart(2, '0');
        uptimeElem.textContent = `UPTIME: ${h}:${m}:${s}`;
    }, 1000);
}

// Maintenance Mode Logic
let maintenanceUnsubscribe = null;
let maintenanceActiveState = false;
window.fetchMaintenanceState = async function () {
    const btn = document.getElementById('maintenance-mode-btn');
    const statusMsg = document.getElementById('maintenance-status-msg');
    const badge = document.querySelector('.badge-active');

    try {
        if (maintenanceUnsubscribe) return;
        const configRef = doc(db, "system_config", "maintenance");
        maintenanceUnsubscribe = watchCachedDoc(configRef, (configDoc) => {
            const isActive = configDoc.exists() ? configDoc.data().active === true : false;
            maintenanceActiveState = isActive;

            if (isActive) {
                btn.innerHTML = '<span class="btn-text">OPEN GATE</span>';
                btn.className = 'gate-toggle-btn btn-open';
                statusMsg.textContent = "MAINTENANCE ACTIVE";
                statusMsg.style.color = "#b23a48";
                if (badge) {
                    badge.textContent = "UNLOCKED";
                    badge.className = "badge-active role-public"; // Using an existing role class or just reset
                    badge.style.background = "rgba(178, 58, 72, 0.15)";
                    badge.style.color = "#b23a48";
                    badge.style.borderColor = "rgba(178, 58, 72, 0.3)";
                }
            } else {
                btn.innerHTML = '<span class="btn-text">LOCK GATE</span>';
                btn.className = 'gate-toggle-btn btn-locked';
                statusMsg.textContent = "SYSTEM LIVE";
                statusMsg.style.color = "#0f7a55";
                if (badge) {
                    badge.textContent = "LOCKED";
                    badge.className = "badge-active role-admin";
                    badge.style.background = "rgba(15, 122, 85, 0.15)";
                    badge.style.color = "#0f7a55";
                    badge.style.borderColor = "rgba(15, 122, 85, 0.3)";
                }
            }
        }, (e) => {
            console.error("Error fetching maintenance state:", e);
            maintenanceUnsubscribe = null;
        }, { ttl: 0, persist: false });
    } catch (e) {
        console.error("Error fetching maintenance state:", e);
    }
};

window.toggleMaintenanceMode = async function () {
    const btn = document.getElementById('maintenance-mode-btn');
    btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> SYNCING...';
    btn.disabled = true;

    try {
        const newActive = !maintenanceActiveState;

        await setDoc(doc(db, "system_config", "maintenance"), {
            active: newActive,
            updatedAt: serverTimestamp(),
            updatedBy: auth.currentUser.email
        });
        maintenanceActiveState = newActive;
        invalidateDoc("system_config/maintenance");

        await fetchMaintenanceState();
    } catch (error) {
        console.error("Toggle Error:", error);
        alert("Failed to toggle state: " + error.message);
    } finally {
        btn.disabled = false;
    }
};

// Latency Monitor
function startLatencyMonitor() {
    const latencyElem = document.getElementById('dev-latency');
    // Read a tiny doc once a minute (paused while tab is hidden) to limit quota use.
    setInterval(async () => {
        if (document.visibilityState !== "visible") return;
        const start = Date.now();
        try {
            await cachedGetDoc(doc(db, "system_config", "heartbeat"), { ttl: 0, persist: false });
            const end = Date.now();
            latencyElem.textContent = (end - start) + "ms";
        } catch (e) {
            latencyElem.textContent = "Error";
        }
    }, 60 * 1000);
}

// ==========================================
// SYSTEM COMPLAINTS MANAGEMENT
// ==========================================

let complaintsUnsubscribe = null;
function initComplaints() {
    const list = document.getElementById('complaint-list');
    const badge = document.getElementById('complaint-count-badge');
    
    if (!list) return;
    if (complaintsUnsubscribe) complaintsUnsubscribe();

    const q = query(collection(db, "complaints"), orderBy("timestamp", "desc"), limit(50));

    complaintsUnsubscribe = watchCachedQuery(q, (snapshot) => {
        list.innerHTML = '';
        let pendingCount = 0;

        if (snapshot.empty) {
            list.innerHTML = '<div class="log-line">No reports in archives. System stable.</div>';
            badge.textContent = '0 PENDING';
            badge.className = 'badge-active role-public';
            return;
        }

        snapshot.forEach(docSnap => {
            const data = docSnap.data();
            const id = docSnap.id;
            if (data.status === 'pending') pendingCount++;

            const line = document.createElement('div');
            line.className = 'log-line';
            line.style.cursor = 'pointer';
            line.onclick = () => viewComplaintDetails(id, data);

            const timeStr = data.timestamp ? new Date(data.timestamp.toDate()).toLocaleTimeString([], {hour: '2-digit', minute:'2-digit'}) : "---";
            const statusColor = data.status === 'pending' ? '#b23a48' : (data.status === 'resolved' ? '#0f7a55' : '#526b84');
            
            line.innerHTML = `[${timeStr}] <span style="color: ${statusColor};">[${data.status.toUpperCase()}]</span> ${data.subject} <span style="opacity: 0.5;">- ${data.userName}</span>`;
            list.appendChild(line);
        });

        badge.textContent = `${pendingCount} PENDING`;
        badge.className = pendingCount > 0 ? 'badge-active' : 'badge-active role-public';
        if (pendingCount > 0) {
            badge.style.background = "rgba(178, 58, 72, 0.15)";
            badge.style.color = "#b23a48";
        } else {
            badge.style.background = "rgba(15, 122, 85, 0.15)";
            badge.style.color = "#0f7a55";
        }
    }, (error) => {
        console.error("Error fetching complaints:", error);
    }, { ttl: 60 * 1000 });
}

let activeComplaintId = null;

function viewComplaintDetails(id, data) {
    activeComplaintId = id;
    const overlay = document.getElementById('complaint-action-overlay');
    
    document.getElementById('ca-subject').textContent = data.subject || "No Subject";
    document.getElementById('ca-user').textContent = `${data.userName} (${data.userEmail})`;
    document.getElementById('ca-category').textContent = data.category || "General";
    document.getElementById('ca-time').textContent = data.timestamp ? data.timestamp.toDate().toLocaleString() : "Unknown";
    document.getElementById('ca-status').textContent = (data.status || "pending").toUpperCase();
    document.getElementById('ca-description').textContent = data.description || "No description provided.";
    document.getElementById('ca-note').value = data.developerNote || "";

    // Set status color
    const statusElem = document.getElementById('ca-status');
    if (data.status === 'resolved') statusElem.style.color = '#0f7a55';
    else if (data.status === 'pending') statusElem.style.color = '#b23a48';
    else statusElem.style.color = '#526b84';

    overlay.classList.remove('hidden');
}

document.getElementById('ca-resolve-btn').onclick = () => updateComplaintStatus('resolved');
document.getElementById('ca-dismiss-btn').onclick = () => updateComplaintStatus('dismissed');

async function updateComplaintStatus(status) {
    if (!activeComplaintId) return;
    
    const note = document.getElementById('ca-note').value;
    const btn = status === 'resolved' ? document.getElementById('ca-resolve-btn') : document.getElementById('ca-dismiss-btn');
    const originalText = btn.textContent;
    
    btn.disabled = true;
    btn.textContent = 'SYNCING...';

    try {
        await updateDoc(doc(db, "complaints", activeComplaintId), {
            status: status,
            developerNote: note,
            resolvedAt: serverTimestamp(),
            resolvedBy: auth.currentUser.email
        });
        invalidateCollection("complaints");
        initComplaints();
        
        document.getElementById('complaint-action-overlay').classList.add('hidden');
    } catch (err) {
        console.error("Error updating complaint:", err);
        alert("Failed to update: " + err.message);
    } finally {
        btn.disabled = false;
        btn.textContent = originalText;
    }
}


