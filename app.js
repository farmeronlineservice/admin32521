/* Farmer ID Pro Admin v5.2 */
(function () {
  "use strict";
  let auth, db;
  let allUsers = {}, allTokenReqs = {}, allDists = {}, allLogs = {}, allPass = {}, allExpenses = {}, settings = {};
  let incomeChart = null;
  const pageState = { ret: 1, tok: 1, log: 1, pass: 1, inact: 1, wallet: 1 };
  const PAGE = { ret: 10, tok: 10, log: 10, pass: 10, inact: 10, wallet: 10 };
  let _loadAllAt = 0;
  const LOAD_ALL_MIN_MS = 60000; // don't re-download full trees more than once/min

  function dayStartMs(d) {
    const x = d instanceof Date ? new Date(d) : new Date(d);
    x.setHours(0, 0, 0, 0);
    return x.getTime();
  }
  function dayEndMs(d) {
    const x = d instanceof Date ? new Date(d) : new Date(d);
    x.setHours(23, 59, 59, 999);
    return x.getTime();
  }
  function todayISO() {
    const d = new Date();
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  }
  function initLogDates() {
    const t = todayISO();
    const f = $("logFrom");
    const to = $("logTo");
    if (f && !f.value) f.value = t;
    if (to && !to.value) to.value = t;
  }
  async function loadLogsByDate() {
    initLogDates();
    const from = ($("logFrom") && $("logFrom").value) || todayISO();
    const to = ($("logTo") && $("logTo").value) || todayISO();
    const btn = $("btnLogGenerate");
    if (btn) { btn.disabled = true; btn.textContent = "Loading…"; }
    try {
      if (!db) initFirebase();
      const snap = await db.ref("usage_logs").once("value");
      const raw = snap.val() || {};
      const fromTs = new Date(from + "T00:00:00").getTime();
      const toTs = new Date(to + "T23:59:59.999").getTime();
      const filtered = {};
      let totalRaw = 0;
      Object.entries(raw).forEach(([k, v]) => {
        if (!v) return;
        totalRaw++;
        const ts = Number(v.timestamp) || Number(v.createdAt) || 0;
        if (ts >= fromTs && ts <= toTs) filtered[k] = Object.assign({}, v, { timestamp: ts });
      });
      allLogs = filtered;
      window._logsLoadedOnce = true;
      pageState.log = 1;
      renderLogs();
      if ($("logHint")) $("logHint").textContent = "Showing " + Object.keys(filtered).length + " / " + totalRaw + " logs · " + from + " → " + to;
    } catch (e) {
      console.error(e);
      alert("Logs load fail: " + (e.message || e));
      if ($("logHint")) $("logHint").textContent = "Error: " + (e.message || e);
    }
    if (btn) { btn.disabled = false; btn.textContent = "Generate"; }
  }

  function renderLogs() {
    const tbody = $("logTable");
    if (!tbody) return;
    const q = (($("logSearch") && $("logSearch").value) || "").toLowerCase().trim();
    const sort = ($("logSort") && $("logSort").value) || "new";
    const logPs = parseInt(($("logPageSize") && $("logPageSize").value) || PAGE.log, 10) || PAGE.log || 10;
    PAGE.log = logPs;
    let list = Object.entries(allLogs || {}).map(([k, v]) => ({
      id: k,
      ...(v || {}),
      timestamp: Number((v && (v.timestamp || v.createdAt)) || 0)
    })).filter((x) => x.timestamp || x.userName || x.farmerId || x.name);
    if (q) {
      list = list.filter((x) => {
        const hay = [
          x.userName, x.userMobile, x.name, x.farmerId, x.cscUserId,
          x.village, x.taluka, x.district, x.state, x.pincode || x.pin
        ].map((s) => String(s || "").toLowerCase()).join(" ");
        return hay.includes(q);
      });
    }
    list.sort((a, b) => sort === "old" ? (a.timestamp || 0) - (b.timestamp || 0) : (b.timestamp || 0) - (a.timestamp || 0));
    const total = list.length;
    renderPager("logPager", pageState.log || 1, total, PAGE.log, (np) => { pageState.log = np; renderLogs(); });
    const pages = Math.max(1, Math.ceil(total / PAGE.log) || 1);
    pageState.log = Math.min(pageState.log || 1, pages);
    list = list.slice(((pageState.log || 1) - 1) * PAGE.log, (pageState.log || 1) * PAGE.log);
    tbody.innerHTML = "";
    list.forEach((x) => {
      const place = [x.village, x.taluka, x.district, x.state, x.pincode || x.pin].filter(Boolean).join(", ");
      const tr = document.createElement("tr");
      tr.innerHTML = `<td class="muted">${fmtDate(x.timestamp)}</td>
        <td>${esc(x.userName || "—")} <span class="muted">${esc(x.userMobile || "")}</span></td>
        <td>${esc(x.name || "—")} <code>${esc(x.farmerId || "")}</code></td>
        <td><code>${esc(x.cscUserId || "—")}</code></td>
        <td class="muted">${esc(place)}</td>
        <td>${x.tokensLeft ?? "—"}</td>
        <td>${x.costCharged ?? "—"}</td>
        <td><button class="btn btn-sm btn-danger" data-lid="${esc(x.id)}">Del</button></td>`;
      tbody.appendChild(tr);
    });
    if (!list.length) {
      tbody.innerHTML = '<tr><td colspan="8" class="muted">No logs — date select karke Generate dabayein</td></tr>';
    }
    tbody.onclick = async (e) => {
      const b = e.target.closest("button[data-lid]");
      if (!b || !confirm("Delete this log?")) return;
      try {
        await fbSet("usage_logs/" + b.dataset.lid, null);
        if (allLogs && allLogs[b.dataset.lid]) delete allLogs[b.dataset.lid];
        renderLogs();
        toast("Log deleted");
      } catch (err) {
        alert(err.message || err);
      }
    };
  }

  const $ = (id) => document.getElementById(id);
  const setText = (id, val) => { const el = $(id); if (el) el.textContent = val; };
  const show = (el, on) => { if (el) el.classList.toggle("hidden", !on); };
  const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const fmtDate = (t) => (t ? new Date(t).toLocaleString("en-IN") : "—");
  const daysAgo = (t) => (!t ? 9999 : Math.floor((Date.now() - t) / 86400000));

  function initFirebase() {
    if (!window.FIREBASE_CONFIG || !window.FIREBASE_CONFIG.apiKey) throw new Error("firebase-config missing");
    if (!firebase.apps.length) firebase.initializeApp(window.FIREBASE_CONFIG);
    auth = firebase.auth();
    db = firebase.database();
  }
  async function fbGet(path) {
    const s = await db.ref(path).once("value");
    return s.val();
  }
  async function safeGet(path) {
    try { return await fbGet(path); } catch (e) { console.warn(path, e); return null; }
  }
  async function fbSet(path, data) { await db.ref(path).set(data); return true; }
  async function fbUpdate(path, data) { await db.ref(path).update(data); return true; }

  function renderPager(elId, page, total, perPage, onPage) {
    const el = $(elId);
    if (!el) return;
    const pages = Math.max(1, Math.ceil(total / perPage));
    const p = Math.min(Math.max(1, page), pages);
    el.innerHTML = `<span>Total: <b>${total}</b> · Page ${p}/${pages}</span>
      <button class="btn btn-sm" data-p="prev" ${p <= 1 ? "disabled" : ""}>Prev</button>
      <button class="btn btn-sm" data-p="next" ${p >= pages ? "disabled" : ""}>Next</button>`;
    el.onclick = (e) => {
      const b = e.target.closest("button[data-p]");
      if (!b || b.disabled) return;
      onPage(b.dataset.p === "next" ? p + 1 : p - 1);
    };
  }

  // Auth — Firebase Auth + DB admin fallback (quota / no Auth user)
  async function enterAdminPanel(meta) {
    try {
      sessionStorage.setItem("adminPanelSession", JSON.stringify({
        id: (meta && meta.id) || "admin",
        name: (meta && meta.name) || "Admin",
        at: Date.now(),
        mode: (meta && meta.mode) || "auth"
      }));
    } catch (e) {}
    show($("loginPage"), false);
    show($("app"), true);
    try { await loadAll(true); } catch (e) { console.error(e); }
  }

  async function tryDbAdminLogin(emailOrId, pass) {
    const raw = String(emailOrId || "").trim();
    const passStr = String(pass || "");
    if (!raw || !passStr) return null;
    const candidates = [];
    if (raw.includes("@")) {
      candidates.push(raw.split("@")[0]);
      candidates.push(raw);
    } else {
      candidates.push(raw);
    }
    candidates.push("admin");
    const seen = new Set();
    for (const id of candidates) {
      const key = String(id || "").trim();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      let adm = null;
      try { adm = await safeGet("admins/" + key); } catch (e) {}
      if (adm && String(adm.password) === passStr) {
        return { id: key, name: adm.name || key, mode: "db" };
      }
    }
    // bootstrap default
    if ((raw === "admin" || raw.toLowerCase() === "admin" || raw.startsWith("admin@")) && passStr === "admin123") {
      try {
        await fbSet("admins/admin", { id: "admin", name: "Super Admin", password: "admin123", role: "admin", createdAt: Date.now() });
      } catch (e) {}
      return { id: "admin", name: "Super Admin", mode: "db" };
    }
    // scan all admins
    try {
      const all = await safeGet("admins") || {};
      for (const [k, v] of Object.entries(all)) {
        if (v && String(v.password) === passStr) {
          const idMatch = !raw.includes("@") && (k === raw || String(v.email || "") === raw);
          const emailMatch = raw.includes("@") && (String(v.email || "") === raw || k === raw.split("@")[0]);
          if (idMatch || emailMatch || String(v.password) === passStr) {
            // if password matches and id/email roughly matches OR only one admin
            if (k === raw || String(v.email || "") === raw || raw === "admin" || Object.keys(all).length === 1) {
              return { id: k, name: v.name || k, mode: "db" };
            }
          }
        }
      }
      // last: password match only for key admin
      if (all.admin && String(all.admin.password) === passStr) {
        return { id: "admin", name: all.admin.name || "Admin", mode: "db" };
      }
    } catch (e) {}
    return null;
  }

  $("btnLogin").onclick = async () => {
    const err = $("loginError");
    show(err, false);
    const email = (($("loginEmail") && $("loginEmail").value) || "").trim();
    const pass = ($("loginPass") && $("loginPass").value) || "";
    if (!email || !pass) {
      if (err) { err.textContent = "Email/ID aur Password likhein"; show(err, true); }
      return;
    }
    try {
      initFirebase();
    } catch (e) {
      if (err) { err.textContent = e.message || String(e); show(err, true); }
      return;
    }

    // 1) Try Firebase Auth (may hit quota)
    let authOk = false;
    try {
      await auth.signInWithEmailAndPassword(email, pass);
      authOk = true;
    } catch (e1) {
      const msg = (e1 && e1.message) || String(e1);
      const code = (e1 && e1.code) || "";
      // 2) Fallback DB admin — avoids auth/quota-exceeded
      try {
        const meta = await tryDbAdminLogin(email, pass);
        if (meta) {
          await enterAdminPanel(meta);
          return;
        }
      } catch (e2) { console.warn(e2); }
      if (err) {
        err.textContent = (code === "auth/quota-exceeded" || /quota/i.test(msg))
          ? "Firebase Auth quota full. DB admin password se try karein (admins node) ya baad me login karein.\n" + msg
          : msg;
        show(err, true);
      }
      return;
    }
    if (authOk) {
      // onAuthStateChanged will open panel; also force enter
      await enterAdminPanel({ id: email, name: email, mode: "auth" });
    }
  };

  if ($("loginPass")) $("loginPass").onkeydown = (e) => { if (e.key === "Enter") $("btnLogin").click(); };
  if ($("loginEmail")) $("loginEmail").onkeydown = (e) => { if (e.key === "Enter") $("btnLogin").click(); };

  $("btnLogout").onclick = async () => {
    try { sessionStorage.removeItem("adminPanelSession"); } catch (e) {}
    try { await auth.signOut(); } catch (e) {}
    show($("app"), false);
    show($("loginPage"), true);
  };

  // Restore session / auth state
  try {
    initFirebase();
    auth.onAuthStateChanged(async (user) => {
      if (user) {
        show($("loginPage"), false);
        show($("app"), true);
        try { await loadAll(false); } catch (e) {}
        return;
      }
      // No Firebase user — allow DB session for a day
      try {
        const raw = sessionStorage.getItem("adminPanelSession");
        if (raw) {
          const s = JSON.parse(raw);
          if (s && s.at && Date.now() - s.at < 24 * 3600 * 1000) {
            show($("loginPage"), false);
            show($("app"), true);
            try { await loadAll(false); } catch (e) {}
            return;
          }
        }
      } catch (e) {}
      show($("app"), false);
      show($("loginPage"), true);
    });
  } catch (e) {
    console.warn("auth init", e);
    // Offline / config — still try session
    try {
      const raw = sessionStorage.getItem("adminPanelSession");
      if (raw) {
        show($("loginPage"), false);
        show($("app"), true);
        initFirebase();
        loadAll(true);
      }
    } catch (e2) {}
  }

  document.querySelectorAll(".nav").forEach((btn) => {
    btn.onclick = () => {
      document.querySelectorAll(".nav").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      document.querySelectorAll(".tab").forEach((t) => t.classList.add("hidden"));
      show($("tab-" + btn.dataset.tab), true);
      setText("pageTitle", (btn.textContent || "").replace(/^\S+\s/, ""));
      const app = $("app");
      if (app) app.classList.remove("sidebar-open");
      refreshTab(btn.dataset.tab);
    };
  });
  $("btnRefresh").onclick = () => loadAll(true);
  if ($("btnMenu")) $("btnMenu").onclick = () => $("app") && $("app").classList.toggle("sidebar-open");
  if ($("btnSideToggle")) {
    $("btnSideToggle").onclick = () => {
      const app = $("app");
      if (!app) return;
      if (window.innerWidth <= 800) app.classList.toggle("sidebar-open");
      else app.classList.toggle("sidebar-collapsed");
    };
  }
  if ($("pendingNavBadge")) {
    $("pendingNavBadge").onclick = () => {
      const btn = document.querySelector('.nav[data-tab="tokens"]');
      if (btn) btn.click();
    };
  }
  if ($("tempNavBadge")) {
    $("tempNavBadge").onclick = () => {
      const btn = document.querySelector('.nav[data-tab="tokens"]');
      if (btn) btn.click();
      setTimeout(() => { if ($("tokFilter")) { $("tokFilter").value = "temp_approved"; renderTokens(); } }, 100);
    };
  }
  if ($("passNavBadge")) {
    $("passNavBadge").onclick = () => {
      const btn = document.querySelector('.nav[data-tab="passreq"]');
      if (btn) btn.click();
    };
  }


  let _lastSoundAt = 0;
  function updatePendingNav() {
    let pend = 0, temp = 0, userPend = 0, passPend = 0;
    Object.values(allTokenReqs || {}).forEach((r) => {
      if (!r) return;
      if (r.status === "pending") pend++;
      if (r.status === "temp_approved") temp++;
    });
    Object.values(allUsers || {}).forEach((u) => {
      if (u && u.status === "pending") userPend++;
    });
    Object.values(allPass || {}).forEach((p) => {
      if (p && (p.status || "pending") === "pending") passPend++;
    });
    const n = pend + userPend;
    const badge = $("pendingNavBadge");
    if (badge) {
      if (n > 0) {
        badge.style.display = "inline-block";
        badge.textContent = n + " Pending";
        badge.className = "badge err";
      } else badge.style.display = "none";
    }
    const tb = $("tempNavBadge");
    if (tb) {
      if (temp > 0) {
        tb.style.display = "inline-block";
        tb.textContent = temp + " Temp";
      } else tb.style.display = "none";
    }
    const pb = $("passNavBadge");
    if (pb) {
      if (passPend > 0) {
        pb.style.display = "inline-block";
        pb.textContent = passPend + " Pass";
      } else pb.style.display = "none";
    }
    // sound (token / retailer / password pending)
    const soundOn = settings.pendingSoundEnabled !== false;
    if ((pend + temp + userPend + passPend) > 0 && soundOn && Date.now() - _lastSoundAt > 8000) {
      const audio = $("pendingAudio");
      if (audio) {
        try {
          audio.currentTime = 0;
          audio.play().catch(() => {});
          _lastSoundAt = Date.now();
        } catch (e) {}
      }
    }
  }

  function refreshTab(tab) {
    if (tab === "dashboard") { try { renderDashboard(); } catch (e) { console.error(e); } }
    if (tab === "retailers") { try { renderRetailers(); } catch (e) { console.error(e); } }
    if (tab === "pending") { try { renderPending(); } catch (e) { console.error(e); } }
    if (tab === "tokens") { try { renderTokens(); } catch (e) { console.error(e); } }
    if (tab === "distributors") { try { renderDists(); } catch (e) { console.error(e); } }
    if (tab === "logs") {
      try { initLogDates(); } catch (e) {}
      if (window._logsLoadedOnce) renderLogs();
      else {
        allLogs = {};
        renderLogs();
        if ($("logHint")) $("logHint").textContent = "Date select karke Generate dabayein (default = aaj).";
      }
    }
    if (tab === "passreq") { try { renderPass(); } catch (e) { console.error(e); } }
    if (tab === "wallet") { try { renderWallet(); } catch (e) { console.error(e); } }
    if (tab === "adduser" || tab === "retailers" || tab === "distributors") fillDistSelects();
    if (tab === "settings") { try { fillSettings(); } catch (e) { console.error(e); } }
  }

  async function loadAll(force) {
    try {
      // Bandwidth guard: skip full re-download if recent (unless force / Refresh)
      if (!force && _loadAllAt && Date.now() - _loadAllAt < LOAD_ALL_MIN_MS && Object.keys(allUsers || {}).length) {
        const tab = (document.querySelector(".nav.active") || {}).dataset
          ? document.querySelector(".nav.active").dataset.tab
          : "dashboard";
        if (tab === "dashboard") { try { renderDashboard(); } catch (e) { console.error(e); } }
        else if (tab === "retailers") { try { renderRetailers(); } catch (e) { console.error(e); } }
        else if (tab === "tokens") { try { renderTokens(); } catch (e) { console.error(e); } }
        else if (tab === "logs") renderLogs();
        else if (tab === "passreq") { try { renderPass(); } catch (e) { console.error(e); } }
        else if (tab === "wallet") { try { renderWallet(); } catch (e) { console.error(e); } }
        else if (tab === "settings") { try { fillSettings(); } catch (e) { console.error(e); } }
        return;
      }
      const tab = (document.querySelector(".nav.active") || {}).dataset
        ? document.querySelector(".nav.active").dataset.tab
        : "dashboard";
      const needLogs = false; // logs only via Generate button
      const [u, tq, d, p, s, e, inc, l] = await Promise.all([
        safeGet("users"), safeGet("token_requests"), safeGet("distributors"),
        safeGet("password_requests"), safeGet("settings"),
        safeGet("portal_expenses"), safeGet("admin_income"),
        needLogs ? safeGet("usage_logs") : Promise.resolve(allLogs)
      ]);
      _loadAllAt = Date.now();
      allUsers = u || {}; allTokenReqs = tq || {}; allDists = d || {};
      // Maintain tiny pending counter for extension badge (avoids full-tree scans)
      try {
        let pc = 0;
        Object.values(allTokenReqs || {}).forEach((r) => {
          if (r && (r.status === "pending" || r.status === "temp_approved")) pc++;
        });
        Object.values(allUsers || {}).forEach((x) => { if (x && x.status === "pending") pc++; });
        Object.values(allPass || {}).forEach((x) => { if (x && (x.status || "pending") === "pending") pc++; });
        fbSet("meta/pendingCount", pc).catch(() => {});
      } catch (e) {}
      allPass = p || {}; settings = s || {};
      allExpenses = e || {}; window._adminIncome = inc || {};
      if (needLogs) allLogs = l || {};
      setText("dbStatus", "DB Connected");
      const st = $("dbStatus"); if (st) st.className = "badge ok";
      updatePendingNav();
      const active = document.querySelector(".nav.active");
      refreshTab(active ? active.dataset.tab : "dashboard");
    } catch (e) {
      setText("dbStatus", "Error: " + (e.message || e));
      const st = $("dbStatus"); if (st) st.className = "badge err";
    }
  }

  function inactiveDays() { return Math.max(1, parseInt(settings.inactiveDays, 10) || 7); }
  function startOfDay(ts) { const d = new Date(ts); d.setHours(0, 0, 0, 0); return d.getTime(); }
  function incomeEntries() {
    const list = [];
    Object.values(allTokenReqs || {}).forEach((r) => {
      if (!r || r.status !== "approved") return;
      list.push({ amount: Number(r.totalAmount) || 0, ts: r.finalApprovedAt || r.approvedAt || r.createdAt || 0, type: "sale", note: (r.userName || "") + " UTR " + (r.utr || "") });
    });
    Object.values(window._adminIncome || {}).forEach((x) => {
      if (!x) return;
      list.push({ amount: Number(x.amount) || 0, ts: x.timestamp || 0, type: x.type || "manual", note: x.userId || "" });
    });
    return list;
  }
  function sumInRange(list, from, to) {
    return list.filter((x) => x.ts >= from && x.ts < to).reduce((s, x) => s + (x.amount || 0), 0);
  }
  function totalExpense() {
    return Object.values(allExpenses || {}).reduce((s, x) => s + (Number(x.amount) || 0), 0);
  }

  function waNeverMsg(u) {
    return `Namaste ${u.name || ""} ji\n\nAapki Farmer ID Generator ID active hai\n\nAapne abhi tak ek bhi card generate nahi kiya hai.\n\nYadi koi pareshani / problem hai to is number par message karein.\nHum help karenge.\n\nDhanyavad!`;
  }
  function waInactiveMsg(u, day) {
    return `Namaste ${u.name || ""} ji\n\nAapki Farmer ID Generator ID active hai\n\nLekin aap ${day} din se inactive hain (last login / work nahi dikha).\n\nKripya active ho jaiye aur cards generate karna shuru karein.\n\nKoi problem ho to is number par message karein — hum help karenge.\n\nDhanyavad!`;
  }

  function renderDashboard() {
    const users = Object.values(allUsers || {}).filter(Boolean);
    const reqs = Object.values(allTokenReqs || {}).filter(Boolean);
    const idays = inactiveDays();
    const inactiveList = users.filter((u) => u.status === "active" && daysAgo(u.lastSeenAt || u.lastUsed) >= idays);
    const now = Date.now();
    const day0 = startOfDay(now);
    const d = new Date();
    const month0 = new Date(d.getFullYear(), d.getMonth(), 1).getTime();
    const year0 = new Date(d.getFullYear(), 0, 1).getTime();
    const inc = incomeEntries();
    const today = sumInRange(inc, day0, day0 + 86400000);
    const month = sumInRange(inc, month0, now + 1);
    const year = sumInRange(inc, year0, now + 1);
    const exp = totalExpense();
    const gross = inc.reduce((s, x) => s + (x.amount || 0), 0);
    setText("sToday", "₹" + today);
    setText("sMonth", "₹" + month);
    setText("sYear", "₹" + year);
    setText("sExpense", "₹" + exp);
    setText("sProfit", "₹" + (gross - exp));
    setText("sTokPend", String(reqs.filter((r) => (r.status || "pending") === "pending").length));
    // Token usage counts from usage_logs
    // Token use: prefer cached usage_logs; else sum users.totalUsed (no extra download)
    let uToday = 0, uMonth = 0, uYear = 0;
    const logs = allLogs || {};
    const logKeys = Object.keys(logs);
    if (logKeys.length) {
      Object.values(logs).forEach((x) => {
        const ts = x && x.timestamp;
        if (!ts) return;
        if (ts >= day0) uToday++;
        if (ts >= month0) uMonth++;
        if (ts >= year0) uYear++;
      });
    } else {
      // fallback without downloading logs
      uYear = users.reduce((s, u) => s + (Number(u.totalUsed) || 0), 0);
      uMonth = "—";
      uToday = "—";
    }
    setText("sUseToday", String(uToday));
    setText("sUseMonth", String(uMonth));
    setText("sUseYear", String(uYear));
    if ($("pendingSummary")) {
      $("pendingSummary").innerHTML = `Token pending: <b>${reqs.filter((r) => (r.status || "pending") === "pending").length}</b> · Temp: <b>${reqs.filter((r) => r.status === "temp_approved").length}</b> · Users: <b>${users.filter((u) => u.status === "pending").length}</b>`;
    }
    const top = users.slice().sort((a, b) => (b.totalUsed || 0) - (a.totalUsed || 0)).slice(0, 8);
    if ($("topRetailers")) {
      $("topRetailers").innerHTML = top.length ? "<ol style='margin-left:18px'>" + top.map((u) => `<li><b>${esc(u.name)}</b> — ${u.totalUsed || 0}</li>`).join("") + "</ol>" : "—";
    }
    const months = {};
    inc.forEach((r) => {
      if (!r.ts) return;
      const dt = new Date(r.ts);
      const key = dt.getFullYear() + "-" + String(dt.getMonth() + 1).padStart(2, "0");
      months[key] = (months[key] || 0) + (r.amount || 0);
    });
    const labels = Object.keys(months).sort().slice(-6);
    const data = labels.map((k) => months[k]);
    const ctx = $("chartIncome");
    if (ctx && typeof Chart !== "undefined") {
      if (incomeChart) incomeChart.destroy();
      incomeChart = new Chart(ctx, {
        type: "line",
        data: { labels, datasets: [{ data, borderColor: "#34d399", backgroundColor: "rgba(52,211,153,.12)", fill: true, tension: 0.3, pointRadius: 2 }] },
        options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false } }, scales: { x: { ticks: { color: "#94a3b8", font: { size: 10 } }, grid: { display: false } }, y: { ticks: { color: "#94a3b8", font: { size: 10 } }, grid: { color: "#334155" } } } }
      });
    }
    // expenses mini
    const et = $("expTable");
    if (et) {
      et.innerHTML = "";
      Object.entries(allExpenses || {}).sort((a, b) => String(b[1].date || "").localeCompare(String(a[1].date || ""))).slice(0, 20).forEach(([id, x]) => {
        const tr = document.createElement("tr");
        tr.innerHTML = `<td>${esc(x.date)}</td><td>${esc(x.title)}</td><td>₹${x.amount}</td><td><button class="btn btn-sm btn-danger" data-eid="${esc(id)}">Del</button></td>`;
        et.appendChild(tr);
      });
      et.onclick = async (e) => {
        const b = e.target.closest("button[data-eid]");
        if (!b || !confirm("Delete?")) return;
        await fbSet("portal_expenses/" + b.dataset.eid, null);
        await loadAll(true);
      };
    }
    // inactive 10/page
    const sorted = inactiveList.sort((a, b) => (a.lastSeenAt || 0) - (b.lastSeenAt || 0));
    const total = sorted.length;
    const per = PAGE.inact;
    renderPager("inactPager", pageState.inact, total, per, (np) => { pageState.inact = np; renderDashboard(); });
    const pages = Math.max(1, Math.ceil(total / per));
    pageState.inact = Math.min(pageState.inact, pages);
    const slice = sorted.slice((pageState.inact - 1) * per, pageState.inact * per);
    const tb = $("inactiveTable");
    if (!tb) return;
    tb.innerHTML = "";
    slice.forEach((u) => {
      const used = u.totalUsed || 0;
      const day = daysAgo(u.lastSeenAt || u.lastUsed);
      const kind = used === 0 ? "Never used" : "Inactive " + day + "d";
      const msg = used === 0 ? waNeverMsg(u) : waInactiveMsg(u, day);
      const mob = String(u.mobile || "").replace(/\D/g, "").slice(-10);
      const tr = document.createElement("tr");
      tr.innerHTML = `<td>${esc(u.name)}</td><td>${esc(u.mobile)}</td><td>${esc(u.lastVersion || "—")}</td>
        <td>${fmtDate(u.lastSeenAt || u.lastUsed)}</td><td>${used}</td><td>${kind}</td>
        <td><a class="btn btn-sm" target="_blank" href="https://wa.me/91${mob}?text=${encodeURIComponent(msg)}">WA</a></td>`;
      tb.appendChild(tr);
    });
    if (!slice.length) tb.innerHTML = '<tr><td colspan="7" class="muted">None</td></tr>';
  }

  function distName(id) {
    return id && allDists[id] ? (allDists[id].name || allDists[id].mobile) : "—";
  }

  function statusPill(st) {
    const s = st || "";
    if (s === "active") return '<span class="pill pill-ok">active</span>';
    if (s === "temp_approved") return '<span class="pill pill-temp">temp_approved</span>';
    if (s === "pending") return '<span class="pill pill-pend">pending</span>';
    if (s === "blocked") return '<span class="pill pill-bad">blocked</span>';
    if (s === "converted_distributor") return '<span class="pill">converted_dist</span>';
    return '<span class="pill">' + esc(s || "—") + "</span>";
  }
  function roleLabel(u) {
    if (!u) return "retailer";
    if (u.role === "dist_retailer" || u.role === "both") return "dist_retailer";
    if (u.status === "converted_distributor" || u.role === "distributor") return "distributor";
    return u.role || "retailer";
  }
  function renderRetailers() {
    // version filter options
    const verSel = $("retVersionFilter");
    if (verSel) {
      const cur = verSel.value;
      const versions = new Set();
      Object.values(allUsers || {}).forEach((u) => {
        if (u && u.lastVersion) versions.add(String(u.lastVersion));
      });
      const opts = ['<option value="">All versions</option>'].concat(
        Array.from(versions).sort().map((v) => '<option value="' + esc(v) + '">' + esc(v) + "</option>")
      );
      verSel.innerHTML = opts.join("");
      if (cur) verSel.value = cur;
    }
    const q = (($("retSearch") && $("retSearch").value) || "").toLowerCase();
    const st = ($("retStatus") && $("retStatus").value) || "";
    const roleF = ($("retRoleFilter") && $("retRoleFilter").value) || "";
    const tokF = ($("retTokFilter") && $("retTokFilter").value) || "";
    const autoPayF = ($("retAutoPayFilter") && $("retAutoPayFilter").value) || "";
    const verF = ($("retVersionFilter") && $("retVersionFilter").value) || "";
    const sort = ($("retSort") && $("retSort").value) || "new";
    const retPs = parseInt(($("retPageSize") && $("retPageSize").value) || PAGE.ret, 10) || PAGE.ret;
    PAGE.ret = retPs;
    let list = Object.entries(allUsers || {}).filter(([, u]) => u);
    if (st) list = list.filter(([, u]) => u.status === st);
    if (roleF === "retailer") list = list.filter(([, u]) => (u.role || "retailer") === "retailer" && u.status !== "converted_distributor");
    if (roleF === "distributor") list = list.filter(([, u]) => u.role === "distributor" || u.status === "converted_distributor");
    if (roleF === "dist_retailer") list = list.filter(([, u]) => u.role === "dist_retailer" || u.role === "both");
    if (tokF === "zero") list = list.filter(([, u]) => !(u.tokens > 0));
    if (tokF === "never") list = list.filter(([, u]) => !(u.totalUsed > 0));
    if (tokF === "has") list = list.filter(([, u]) => (u.tokens || 0) > 0);
    if (autoPayF === "on") list = list.filter(([, u]) => u.autoApprovePayments !== false);
    if (autoPayF === "off") list = list.filter(([, u]) => u.autoApprovePayments === false);
    if (verF) list = list.filter(([, u]) => String(u.lastVersion || "") === verF);
    if (q) list = list.filter(([, u]) => (u.name || "").toLowerCase().includes(q) || String(u.mobile || "").includes(q) || (u.address || "").toLowerCase().includes(q));
    list.sort((a, b) => {
      const A = a[1], B = b[1];
      if (sort === "name") return (A.name || "").localeCompare(B.name || "");
      if (sort === "tokens") return (B.tokens || 0) - (A.tokens || 0);
      if (sort === "used") return (B.totalUsed || 0) - (A.totalUsed || 0);
      if (sort === "old") return (A.createdAt || 0) - (B.createdAt || 0);
      return (B.createdAt || 0) - (A.createdAt || 0);
    });
    const total = list.length;
    const per = PAGE.ret;
    renderPager("retPager", pageState.ret, total, per, (np) => { pageState.ret = np; renderRetailers(); });
    const pages = Math.max(1, Math.ceil(total / per));
    pageState.ret = Math.min(pageState.ret, pages);
    list = list.slice((pageState.ret - 1) * per, pageState.ret * per);
    const tbody = $("retTable");
    if (!tbody) return;
    tbody.innerHTML = "";
    list.forEach(([uid, u]) => {
      const rate = u.tokenCost != null && u.tokenCost !== "" ? u.tokenCost : "def";
      const pill = u.status === "active" ? "pill-ok" : u.status === "blocked" ? "pill-bad" : u.status === "temp_approved" ? "pill-temp" : u.status === "pending" ? "pill-pend" : "pill-pend";
      const tr = document.createElement("tr");
      if (!(u.totalUsed > 0)) tr.className = "row-never";
      else if (!(u.tokens > 0)) tr.className = "row-zero";
      tr.innerHTML = `<td><input type="checkbox" class="ret-cb" data-id="${esc(uid)}"></td>
        <td><b>${esc(u.name)}</b></td><td>${esc(u.mobile)}</td>
        <td class="muted">${esc((u.address || "").slice(0, 24))}</td><td><b>${u.tokens || 0}</b></td><td>${rate}</td>
        <td><span class="pill ${pill}">${esc(u.status || "—")}</span></td>
        <td>${esc(roleLabel(u))}</td>
        <td><code>${esc(u.lastVersion || "—")}</code></td>
        <td>${esc(distName(u.distributorId))}</td>
        <td class="muted">${fmtDate(u.lastSeenAt || u.lastUsed)}</td><td>${u.totalUsed || 0}</td>
        <td><div class="dd"><button type="button" class="dd-btn" data-dd="1">⋮</button>
          <div class="dd-menu">
            <button type="button" data-a="edit" data-id="${esc(uid)}">Edit</button>
            <button type="button" data-a="setRole" data-id="${esc(uid)}">Change Role</button>
            <button type="button" data-a="makeDist" data-id="${esc(uid)}">Make Dist</button>
            <button type="button" data-a="tok" data-id="${esc(uid)}">Credit tokens</button>
            <button type="button" data-a="deb" data-id="${esc(uid)}">Debit tokens</button>
            <button type="button" data-a="pass" data-id="${esc(uid)}">Show password</button>
            <button type="button" data-a="wa" data-id="${esc(uid)}">WA password</button>
            <button type="button" data-a="stmt" data-id="${esc(uid)}">Statement</button>
            <button type="button" data-a="rate" data-id="${esc(uid)}">Rate</button>
            <button type="button" data-a="refill" data-id="${esc(uid)}">${u.walletRefillDisabled ? "Refill ON" : "Refill OFF"}</button>
            <button type="button" data-a="autopay" data-id="${esc(uid)}">${u.autoApprovePayments === false ? "Auto Pay ON" : "Auto Pay OFF"}</button>
            <button type="button" data-a="block" data-id="${esc(uid)}">${u.status === "blocked" ? "Unblock" : "Block"}</button>
            ${(u.status === "temp_approved" || u.status === "pending") ? `<button type="button" data-a="final" data-id="${esc(uid)}">Final Approve</button>` : ""}
            <button type="button" data-a="del" data-id="${esc(uid)}">Delete</button>
          </div></div></td>`;
      tbody.appendChild(tr);
    });
    if (!list.length) tbody.innerHTML = '<tr><td colspan="13" class="muted">No data</td></tr>';
    tbody.onclick = retailerActions;
  }


  let _actState = null;
  function openActionModal(title, sub, bodyHtml, onOk, afterOpen) {
    _actState = { onOk };
    const m = $("modalAction");
    if (!m) { return Promise.resolve(null); }
    if ($("actTitle")) $("actTitle").textContent = title || "Action";
    if ($("actSub")) $("actSub").textContent = sub || "";
    if ($("actBody")) $("actBody").innerHTML = bodyHtml || "";
    m.classList.remove("hidden");
    const p = new Promise((resolve) => {
      _actState.resolve = resolve;
      _actState.onOk = onOk;
    });
    try { if (typeof afterOpen === "function") setTimeout(afterOpen, 0); } catch (e) {}
    return p;
  }
  function isRealEmail(email) {
    const e = String(email || "").trim().toLowerCase();
    if (!e || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) return false;
    if (/@retailer\.farmerid\.app$/i.test(e) || /@dist\.farmerid\.app$/i.test(e)) return false;
    return true;
  }
  async function adminAuthSignIn(email, password) {
    const key = (window.FIREBASE_CONFIG && window.FIREBASE_CONFIG.apiKey) || "";
    const res = await fetch("https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=" + key, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password, returnSecureToken: true })
    });
    const j = await res.json();
    if (!res.ok) throw new Error((j.error && j.error.message) || "Auth sign-in fail");
    return j;
  }
  async function adminAuthUpdateEmail(idToken, newEmail) {
    const key = (window.FIREBASE_CONFIG && window.FIREBASE_CONFIG.apiKey) || "";
    // Prefer verify-and-change (Firebase may block direct email change)
    const vres = await fetch("https://identitytoolkit.googleapis.com/v1/accounts:sendOobCode?key=" + key, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ requestType: "VERIFY_AND_CHANGE_EMAIL", idToken, newEmail })
    });
    const vj = await vres.json();
    if (vres.ok) return { needVerify: true, email: newEmail };
    // fallback direct
    const res = await fetch("https://identitytoolkit.googleapis.com/v1/accounts:update?key=" + key, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ idToken, email: newEmail, returnSecureToken: true })
    });
    const j = await res.json();
    if (!res.ok) throw new Error((vj.error && vj.error.message) || (j.error && j.error.message) || "Auth email update fail");
    return j;
  }
  async function adminAuthSignUp(email, password) {
    const key = (window.FIREBASE_CONFIG && window.FIREBASE_CONFIG.apiKey) || "";
    const res = await fetch("https://identitytoolkit.googleapis.com/v1/accounts:signUp?key=" + key, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password, returnSecureToken: true })
    });
    const j = await res.json();
    if (!res.ok) {
      if (j.error && String(j.error.message || "").includes("EMAIL_EXISTS")) return adminAuthSignIn(email, password);
      throw new Error((j.error && j.error.message) || "Auth signup fail");
    }
    return j;
  }
  async function adminSyncAuthEmail(user, newEmail) {
    if (!isRealEmail(newEmail)) throw new Error("Valid email required");
    const pass = user.password || "";
    if (!pass) throw new Error("Password missing on user");
    const mobile = String(user.mobile || "").replace(/\D/g, "").slice(-10);
    const tries = [];
    if (user.authEmail) tries.push(String(user.authEmail).toLowerCase());
    if (user.email && isRealEmail(user.email) && String(user.email).toLowerCase() !== newEmail) tries.push(String(user.email).toLowerCase());
    if (mobile) tries.push(mobile + "@retailer.farmerid.app");
    const seen = new Set();
    let lastErr = null;
    // Delete orphan Auth account on newEmail if different UID exists with old email
    try {
      const dup = await adminAuthSignIn(newEmail, pass);
      let hasOld = false;
      for (const mail of tries) {
        if (!mail || seen.has(mail) || mail === newEmail) continue;
        try {
          const oldA = await adminAuthSignIn(mail, pass);
          if (oldA && oldA.localId && dup.localId && oldA.localId !== dup.localId) { hasOld = true; break; }
        } catch (e) {}
      }
      if (hasOld && dup.idToken) {
        const key = (window.FIREBASE_CONFIG && window.FIREBASE_CONFIG.apiKey) || "";
        await fetch("https://identitytoolkit.googleapis.com/v1/accounts:delete?key=" + key, {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ idToken: dup.idToken })
        });
      } else if (dup && dup.localId && !hasOld) {
        return { ok: true, localId: dup.localId, reused: true };
      }
    } catch (e) {}
    seen.clear();
    for (const mail of tries) {
      if (!mail || seen.has(mail) || mail === newEmail) continue;
      seen.add(mail);
      try {
        const auth = await adminAuthSignIn(mail, pass);
        if (String(auth.email || mail).toLowerCase() === newEmail) return { ok: true, localId: auth.localId };
        const up = await adminAuthUpdateEmail(auth.idToken, newEmail);
        if (up && up.needVerify) return { ok: true, needVerify: true, localId: auth.localId, email: newEmail };
        return { ok: true, localId: (up && up.localId) || auth.localId };
      } catch (e) { lastErr = e; }
    }
    throw new Error((lastErr && lastErr.message) || "Auth email UPDATE fail — naya UID create nahi kiya");
  }
  function exportCsv(filename, csvText) {
    try {
      const blob = new Blob([csvText], { type: "text/csv;charset=utf-8" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = filename || "export.csv";
      document.body.appendChild(a);
      a.click();
      setTimeout(() => { try { URL.revokeObjectURL(a.href); a.remove(); } catch (e) {} }, 500);
    } catch (e) {
      alert("Export fail: " + (e.message || e));
    }
  }
  function toast(msg) {
    try {
      let el = $("adminToast");
      if (!el) {
        el = document.createElement("div");
        el.id = "adminToast";
        el.style.cssText = "position:fixed;bottom:18px;right:18px;z-index:9999;background:#064e3b;color:#6ee7b7;padding:10px 14px;border-radius:10px;font-size:13px;box-shadow:0 8px 24px rgba(0,0,0,.35);max-width:320px";
        document.body.appendChild(el);
      }
      el.textContent = String(msg || "");
      el.style.display = "block";
      clearTimeout(toast._t);
      toast._t = setTimeout(() => { el.style.display = "none"; }, 2500);
    } catch (e) { try { console.log(msg); } catch (e2) {} }
  }
  function fillDistSelects(selected) {
    const opts = ['<option value="">— No distributor —</option>'];
    Object.entries(allDists || {}).forEach(([did, d]) => {
      if (!d) return;
      const label = (d.name || did) + " (" + (d.mobile || "") + ")";
      const sel = selected && selected === did ? " selected" : "";
      opts.push('<option value="' + esc(did) + '"' + sel + ">" + esc(label) + "</option>");
    });
    const html = opts.join("");
    ["edDist", "arDist", "mapDist"].forEach((id) => {
      const el = $(id);
      if (!el) return;
      const prev = el.tagName === "SELECT" ? el.value : (selected || "");
      if (el.tagName === "SELECT") {
        el.innerHTML = html;
        if (selected) el.value = selected;
        else if (prev) el.value = prev;
      }
    });
  }
  function closeActionModal(result) {
    const m = $("modalAction");
    if (m) m.classList.add("hidden");
    const st = _actState;
    _actState = null;
    if (st && st.resolve) st.resolve(result);
  }
  function bindActionModalOnce() {
    if (bindActionModalOnce._done) return;
    bindActionModalOnce._done = true;
    if ($("btnActCancel")) $("btnActCancel").onclick = () => closeActionModal(null);
    if ($("btnActOk")) $("btnActOk").onclick = async () => {
      try {
        if (_actState && typeof _actState.onOk === "function") {
          const r = await _actState.onOk();
          if (r === false) return; // validation failed, keep open
          closeActionModal(r);
        } else closeActionModal(true);
      } catch (e) {
        alert(e.message || String(e));
      }
    };
    if ($("modalAction")) {
      $("modalAction").addEventListener("click", (e) => {
        if (e.target && e.target.id === "modalAction") closeActionModal(null);
      });
    }
  }
  bindActionModalOnce();
  document.addEventListener("click", (e) => {
    if (e.target.closest && e.target.closest(".dd")) return;
    document.querySelectorAll(".dd.open").forEach((x) => x.classList.remove("open"));
  }); // dd-global-close


  async function retailerActions(e) {
    // 3-dot menu toggle
    const ddBtn = e.target.closest(".dd-btn");
    if (ddBtn) {
      e.preventDefault();
      e.stopPropagation();
      const dd = ddBtn.closest(".dd");
      document.querySelectorAll(".dd.open").forEach((x) => { if (x !== dd) x.classList.remove("open"); });
      if (dd) dd.classList.toggle("open");
      return;
    }
    const b = e.target.closest("button[data-a]");
    if (!b) return;
    // close menus
    document.querySelectorAll(".dd.open").forEach((x) => x.classList.remove("open"));
    const id = b.dataset.id;
    const u = allUsers[id];
    if (!u) return;
    const a = b.dataset.a;
    if (a === "final") {
      if (!confirm("Final approve this retailer?")) return;
      const free = parseInt(prompt("Free tokens on final approve (extra)?", "0") || "0", 10) || 0;
      const tokens = (u.tokens || 0) + free;
      const hist = Array.isArray(u.tokenHistory) ? u.tokenHistory.slice() : [];
      if (free > 0) hist.push({ type: "credit", amount: free, reason: "Final approve bonus", timestamp: Date.now(), balanceAfter: tokens });
      await fbUpdate("users/" + id, {
        status: "active", tokens, freeTokens: (u.freeTokens || 0) + free,
        approvedAt: Date.now(), finalApprovedAt: Date.now(), awaitingFinalApprove: false, tokenHistory: hist
      });
      await loadAll(true);
      return;
    }
    if (a === "edit") {
      $("edId").value = id;
      $("edName").value = u.name || "";
      if ($("edEmail")) $("edEmail").value = u.email || u.authEmail || "";
      $("edMobile").value = u.mobile || "";
      $("edPass").value = u.password || "";
      $("edAddr").value = u.address || "";
      $("edRate").value = u.tokenCost != null ? u.tokenCost : "";
      fillDistSelects(u.distributorId || "");
      if ($("edDist")) $("edDist").value = u.distributorId || "";
      $("edStatus").value = u.status || "active";
      if ($("edRole")) $("edRole").value = roleLabel(u);
      $("edRefillOff").checked = !!u.walletRefillDisabled;
      $("modalEdit").classList.remove("hidden");
      return;
    }
    if (a === "tok") {
      const body = `
        <label>Credit tokens</label>
        <input type="number" id="rwQty" value="10" min="1">
        <label>Rate ₹ / token (income)</label>
        <input type="number" id="rwRate" value="10" min="0">
        <p class="muted" style="font-size:12px">Current tokens: ${u.tokens || 0}</p>`;
      await openActionModal("Credit retailer tokens", (u.name || "") + " · " + (u.mobile || ""), body, async () => {
        const qty = parseInt(($("rwQty") && $("rwQty").value) || "0", 10);
        if (!qty) { alert("Qty"); return false; }
        const r = parseFloat(($("rwRate") && $("rwRate").value) || "0") || 0;
        const tokens = (u.tokens || 0) + qty;
        const h = Array.isArray(u.tokenHistory) ? u.tokenHistory.slice() : [];
        h.push({ type: "credit", amount: qty, reason: "Admin @₹" + r, timestamp: Date.now(), balanceAfter: tokens });
        await fbUpdate("users/" + id, { tokens, tokenHistory: h });
        if (r > 0) await fbSet("admin_income/inc_" + Date.now(), { amount: qty * r, type: "manual_credit", userId: id, qty, rate: r, timestamp: Date.now() });
        toast("Credited");
        await loadAll(true);
        return true;
      });
      return;
    }
    if (a === "deb") {
      const body = `
        <label>Debit tokens</label>
        <input type="number" id="rwQty" value="1" min="1">
        <label>Refund ₹ from income (0=skip)</label>
        <input type="number" id="rwRefund" value="0" min="0">
        <p class="muted" style="font-size:12px">Current tokens: ${u.tokens || 0}</p>`;
      await openActionModal("Debit retailer tokens", (u.name || "") + " · " + (u.mobile || ""), body, async () => {
        const qty = parseInt(($("rwQty") && $("rwQty").value) || "0", 10);
        if (!qty || (u.tokens || 0) < qty) { alert("Invalid / insufficient"); return false; }
        const rf = parseFloat(($("rwRefund") && $("rwRefund").value) || "0") || 0;
        const tokens = (u.tokens || 0) - qty;
        const h = Array.isArray(u.tokenHistory) ? u.tokenHistory.slice() : [];
        h.push({ type: "debit", amount: qty, reason: "Admin debit", timestamp: Date.now(), balanceAfter: tokens });
        await fbUpdate("users/" + id, { tokens, tokenHistory: h });
        if (rf > 0) await fbSet("admin_income/inc_" + Date.now(), { amount: -rf, type: "manual_debit_refund", userId: id, qty, timestamp: Date.now() });
        toast("Debited");
        await loadAll(true);
        return true;
      });
      return;
    }
    if (a === "setRole") {
      const cur = roleLabel(u);
      const body = `
        <label>Role</label>
        <select id="rolePick">
          <option value="retailer">Retailer</option>
          <option value="dist_retailer">Dist+Retailer</option>
          <option value="distributor">Distributor only</option>
        </select>
        <p class="muted" style="font-size:12px">Current: ${esc(cur)}</p>`;
      await openActionModal("Change role", (u.name || "") + " · " + (u.mobile || ""), body, async () => {
        const role = ($("rolePick") && $("rolePick").value) || "retailer";
        if (role === "dist_retailer") await convertRetailerToDistributor(id, "dual");
        else if (role === "distributor") await convertRetailerToDistributor(id, "dist_only");
        else {
          await fbUpdate("users/" + id, { role: "retailer", status: u.status === "converted_distributor" ? "active" : (u.status || "active") });
          toast("Role: retailer");
          await loadAll(true);
        }
        return true;
      });
      if ($("rolePick")) $("rolePick").value = (cur === "dist_retailer" || cur === "distributor") ? cur : "retailer";
      return;
    }
    if (a === "makeDist") {
      await convertRetailerToDistributor(id, "dual");
      return;
    }
    if (a === "pass") {
      alert("Password: " + (u.password || "(empty)"));
      return;
    }
    if (a === "wa") {
      const mob = String(u.mobile || "").replace(/\D/g, "").slice(-10);
      const msg = "Namaste " + (u.name || "") + " ji\nMobile: " + (u.mobile || "") + "\nPassword: " + (u.password || "");
      if (mob) window.open("https://wa.me/91" + mob + "?text=" + encodeURIComponent(msg), "_blank");
      return;
    }
    if (a === "stmt") {
      const h = Array.isArray(u.tokenHistory) ? u.tokenHistory : [];
      const rows = h.slice().reverse().map((x) => {
        const when = x.timestamp ? new Date(x.timestamp).toLocaleString() : "";
        return "<tr><td>" + esc(when) + "</td><td>" + esc(x.type) + "</td><td>" + (x.amount || 0) + "</td><td>" + esc(x.reason || "") + "</td><td>" + (x.balanceAfter != null ? x.balanceAfter : "") + "</td></tr>";
      }).join("");
      if ($("stmtBody")) $("stmtBody").innerHTML = "<p><b>" + esc(u.name) + "</b> · " + esc(u.mobile) + " · tokens " + (u.tokens || 0) + "</p><table><thead><tr><th>When</th><th>Type</th><th>Qty</th><th>Reason</th><th>Bal</th></tr></thead><tbody>" + (rows || "<tr><td colspan=5>Empty</td></tr>") + "</tbody></table>";
      if ($("modalStmt")) $("modalStmt").classList.remove("hidden");
      return;
    }
    if (a === "rate") {
      const body = `<label>Token rate (blank = default)</label><input id="rwRateSet" value="${u.tokenCost != null ? u.tokenCost : ""}">`;
      await openActionModal("Retailer rate", u.name || id, body, async () => {
        const n = ($("rwRateSet") && $("rwRateSet").value);
        await fbUpdate("users/" + id, { tokenCost: String(n).trim() === "" ? null : parseInt(n, 10) });
        toast("Rate updated");
        await loadAll(true);
        return true;
      });
      return;
    }
    if (a === "refill") {
      await fbUpdate("users/" + id, { walletRefillDisabled: !u.walletRefillDisabled });
      await loadAll(true);
      return;
    }
    if (a === "autopay") {
      await fbUpdate("users/" + id, { autoApprovePayments: u.autoApprovePayments === false ? true : false });
      await loadAll(true);
      return;
    }
    if (a === "block") {
      await fbUpdate("users/" + id, { status: u.status === "blocked" ? "active" : "blocked" });
      await loadAll(true);
      return;
    }
    if (a === "del") {
      if (!confirm("Delete retailer " + (u.name || id) + "?")) return;
      await fbSet("users/" + id, null);
      await loadAll(true);
      return;
    }
  }

  ["retSearch", "retStatus", "retRoleFilter", "retTokFilter", "retAutoPayFilter", "retVersionFilter", "retSort", "retPageSize"].forEach((id) => {
    if ($(id)) $(id).oninput = $(id).onchange = () => { pageState.ret = 1; renderRetailers(); };
  });

  function renderPending() {
    const tbody = $("pendTable");
    if (!tbody) return;
    tbody.innerHTML = "";
    Object.entries(allUsers || {}).filter(([, u]) => u && u.status === "pending")
      .sort((a, b) => (b[1].createdAt || 0) - (a[1].createdAt || 0)).forEach(([uid, u]) => {
        const tr = document.createElement("tr");
        tr.innerHTML = `<td>${esc(u.name)}</td><td>${esc(u.mobile)}</td><td class="muted">${esc((u.address || "").slice(0, 30))}</td>
          <td>${fmtDate(u.createdAt)}</td>
          <td><button class="btn btn-sm btn-primary" data-a="ok" data-id="${esc(uid)}">Approve+WA</button>
          <button class="btn btn-sm btn-warn" data-a="temp" data-id="${esc(uid)}">Temp</button>
          <button class="btn btn-sm btn-danger" data-a="del" data-id="${esc(uid)}">Del</button></td>`;
        tbody.appendChild(tr);
      });
    tbody.onclick = async (e) => {
      const b = e.target.closest("button");
      if (!b) return;
      const id = b.dataset.id;
      const u = allUsers[id];
      if (b.dataset.a === "temp") {
        let n = parseInt(settings.freeTokensOnTempApprove, 10);
        if (!Number.isFinite(n)) n = 1;
        n = Math.max(0, n);
        const cur = allUsers[id] || {};
        const hist = Array.isArray(cur.tokenHistory) ? cur.tokenHistory.slice() : [];
        if (n > 0) hist.push({ type: "credit", amount: n, reason: "Free tokens on TEMP approve", timestamp: Date.now(), balanceAfter: n });
        await fbUpdate("users/" + id, { status: "temp_approved", tokens: n, freeTokens: n, tempApprovedAt: Date.now(), awaitingFinalApprove: true, tokenHistory: hist });
        await loadAll(true);
        return;
      }
      if (b.dataset.a === "ok") {
        const free = parseInt(prompt("Free tokens?", "2") || "2", 10) || 0;
        await fbUpdate("users/" + id, { status: "active", tokens: free, freeTokens: free, approvedAt: Date.now(), finalApprovedAt: Date.now(), awaitingFinalApprove: false });
        const tmpl = settings.approveMessage || `Namaste {name} ji\nAapka Farmer ID Generator account ready hai\nLogin Mobile: {mobile}\nPassword: {password}\nTokens: {tokens}\nInstall Guide Group:\n{group}\nUsage Guide Video:\n{video}\n\nDhanyavad!`;
        const msg = tmpl.replace(/\{name\}/g, u.name || "").replace(/\{mobile\}/g, u.mobile || "").replace(/\{password\}/g, u.password || "").replace(/\{tokens\}/g, String(free)).replace(/\{group\}/g, settings.waGroupLink || "").replace(/\{video\}/g, settings.videoGuideLink || "");
        const mob = String(u.mobile || "").replace(/\D/g, "").slice(-10);
        if (mob) window.open("https://wa.me/91" + mob + "?text=" + encodeURIComponent(msg), "_blank");
      } else if (confirm("Delete?")) await fbSet("users/" + id, null);
      await loadAll(true);
    };
  }

  async function creditUser(userId, qty, reason) {
    const user = allUsers[userId];
    if (!user) throw new Error("User missing");
    const tokens = (user.tokens || 0) + qty;
    const history = Array.isArray(user.tokenHistory) ? user.tokenHistory.slice() : [];
    history.push({ type: qty >= 0 ? "credit" : "debit", amount: Math.abs(qty), reason, timestamp: Date.now(), balanceAfter: tokens });
    await fbUpdate("users/" + userId, { tokens, tokenHistory: history });
  }


  function renderPass() {
    const tbody = $("passTable");
    if (!tbody) return;
    let list = Object.entries(allPass || {}).map(([id, p]) => ({ id, ...(p || {}) }));
    // newest first
    list.sort((a, b) => (b.createdAt || b.timestamp || 0) - (a.createdAt || a.timestamp || 0));
    const filt = ($("passFilter") && $("passFilter").value) || "";
    if (filt) list = list.filter((p) => (p.status || "pending") === filt);
    const total = list.length;
    const per = PAGE.pass || 20;
    renderPager("passPager", pageState.pass, total, per, (np) => { pageState.pass = np; renderPass(); });
    const pages = Math.max(1, Math.ceil(total / per) || 1);
    pageState.pass = Math.min(pageState.pass || 1, pages);
    list = list.slice(((pageState.pass || 1) - 1) * per, (pageState.pass || 1) * per);
    tbody.innerHTML = "";
    list.forEach((p) => {
      const st = p.status || "pending";
      const via = p.via || (st === "email_sent" ? "email" : "—");
      const pill = st === "approved" || st === "done" ? "pill-ok" : st === "rejected" ? "pill-bad" : "pill-pend";
      const viaNote = via;
      const name = p.userName || p.name || (allUsers[p.userId] && allUsers[p.userId].name) || "—";
      const mobile = p.userMobile || p.mobile || (allUsers[p.userId] && allUsers[p.userId].mobile) || "—";
      const hint = p.hint || p.oldHint || p.note || "—";
      const np = p.newPassword || p.password || "";
      const tr = document.createElement("tr");
      const email = p.email || (allUsers[p.userId] && (allUsers[p.userId].email || allUsers[p.userId].authEmail)) || "—";
      tr.innerHTML = `<td class="muted">${fmtDate(p.createdAt || p.timestamp)}</td>
        <td>${esc(name)}</td><td>${esc(mobile)}</td>
        <td class="muted" title="${esc(email)}">${esc(String(email).slice(0, 28))}</td>
        <td class="muted">${esc(viaNote)}</td>
        <td class="muted">${esc(String(hint).slice(0, 28))}</td>
        <td><span class="pill ${pill}">${esc(st)}</span></td>
        <td>
          ${st === "pending" ? `<button class="btn btn-sm btn-primary" data-a="set" data-id="${esc(p.id)}">Set Pass</button>
          <button class="btn btn-sm btn-danger" data-a="rej" data-id="${esc(p.id)}">Reject</button>` : ""}
          ${st === "email_sent" ? `<span class="muted">Mail sent</span> ` : ""}
          ${st !== "pending" ? `<button class="btn btn-sm btn-danger" data-a="del" data-id="${esc(p.id)}">Del</button>` : `<button class="btn btn-sm" data-a="del" data-id="${esc(p.id)}">Del</button>`}
        </td>`;
      tbody.appendChild(tr);
    });
    if (!list.length) tbody.innerHTML = '<tr><td colspan="8" class="muted">No password requests (history empty)</td></tr>';
    tbody.onclick = async (e) => {
      const b = e.target.closest("button[data-a]");
      if (!b) return;
      const id = b.dataset.id;
      const p = allPass[id];
      if (!p && b.dataset.a !== "del") return;
      if (b.dataset.a === "rej") {
        if (!confirm("Reject this password request?")) return;
        await fbUpdate("password_requests/" + id, { status: "rejected", rejectedAt: Date.now() });
        toast("Password request rejected");
        await loadAll(true);
        return;
      }
      if (b.dataset.a === "del") {
        if (!confirm("Delete request?")) return;
        await fbSet("password_requests/" + id, null);
        toast("Deleted");
        await loadAll(true);
        return;
      }
      if (b.dataset.a === "set") {
        const uid = p.userId || ("u_" + String(p.userMobile || p.mobile || "").replace(/\D/g, "").slice(-10));
        const cur = (allUsers[uid] && allUsers[uid].password) || p.newPassword || "";
        const body = `
          <label>New password for retailer</label>
          <input id="pwNew" value="${esc(p.newPassword || cur || "")}">
          <p class="muted" style="font-size:12px">${esc(p.userName || "")} · ${esc(p.userMobile || p.mobile || "")}</p>`;
        await openActionModal("Set password", "Password request", body, async () => {
          const np = (($("pwNew") && $("pwNew").value) || "").trim();
          if (!np) { alert("Password required"); return false; }
          if (allUsers[uid]) await fbUpdate("users/" + uid, { password: np });
          else if (p.userId) await fbUpdate("users/" + p.userId, { password: np });
          await fbUpdate("password_requests/" + id, { status: "approved", newPassword: np, approvedAt: Date.now() });
          toast("Password set");
          await loadAll(true);
          return true;
        });
      }
    };
  }

  function renderTokens() {
    const filt = ($("tokFilter") && $("tokFilter").value) || "";
    const tokFrom = ($("tokFrom") && $("tokFrom").value) || "";
    const tokTo = ($("tokTo") && $("tokTo").value) || "";
    const tokPs = parseInt(($("tokPageSize") && $("tokPageSize").value) || PAGE.tok, 10) || PAGE.tok;
    PAGE.tok = tokPs;
    let list = Object.entries(allTokenReqs || {}).filter(([, r]) => r);
    if (filt) list = list.filter(([, r]) => (r.status || "pending") === filt);
    if (tokFrom) {
      const fromMs = dayStartMs(tokFrom);
      list = list.filter(([, r]) => (r.createdAt || 0) >= fromMs);
    }
    if (tokTo) {
      const toMs = dayEndMs(tokTo);
      list = list.filter(([, r]) => (r.createdAt || 0) <= toMs);
    }
    list.sort((a, b) => (b[1].createdAt || 0) - (a[1].createdAt || 0));

    // Summary cards (all statuses unless filtered by date)
    try {
      const now = new Date();
      const t0 = dayStartMs(now);
      const y = new Date(now); y.setDate(y.getDate() - 1);
      const y0 = dayStartMs(y), y1 = dayEndMs(y);
      const m0 = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
      let todayQ = 0, yestQ = 0, monthQ = 0, todayAmt = 0;
      Object.values(allTokenReqs || {}).forEach((r) => {
        if (!r) return;
        const st = r.status || "pending";
        if (st === "rejected") return;
        const ts = r.createdAt || 0;
        const q = parseInt(r.amount, 10) || 0;
        const amt = Number(r.totalAmount) || 0;
        if (ts >= t0) { todayQ += q; todayAmt += amt; }
        if (ts >= y0 && ts <= y1) yestQ += q;
        if (ts >= m0) monthQ += q;
      });
      setText("tokTodayQty", String(todayQ));
      setText("tokYestQty", String(yestQ));
      setText("tokMonthQty", String(monthQ));
      setText("tokTodayAmt", "₹" + todayAmt);
    } catch (e) {}

    const total = list.length;
    renderPager("tokPager", pageState.tok, total, PAGE.tok, (np) => { pageState.tok = np; renderTokens(); });
    const pages = Math.max(1, Math.ceil(total / PAGE.tok));
    pageState.tok = Math.min(pageState.tok, pages);
    list = list.slice((pageState.tok - 1) * PAGE.tok, pageState.tok * PAGE.tok);
    const tbody = $("tokTable");
    if (!tbody) return;
    tbody.innerHTML = "";
    list.forEach(([rid, r]) => {
      const st = r.status || "pending";
      const pill = st === "approved" ? "pill-ok" : st === "temp_approved" ? "pill-temp" : st === "rejected" ? "pill-bad" : "pill-pend";
      const tr = document.createElement("tr");
      tr.innerHTML = `<td class="muted">${fmtDate(r.createdAt)}</td><td>${esc(r.userName)}</td><td>${esc(r.userMobile)}</td>
        <td><b>${r.amount || 0}</b></td><td>₹${r.totalAmount || 0}</td><td><code>${esc(r.utr || "—")}</code></td>
        <td><span class="pill ${pill}">${esc(st)}</span></td>
        <td>
          <button class="btn btn-sm" data-a="edit" data-id="${esc(rid)}">Edit</button>
          ${st === "pending" || st === "temp_approved" ? `<button class="btn btn-sm btn-primary" data-a="final" data-id="${esc(rid)}">Final</button>` : ""}
          ${st === "pending" ? `<button class="btn btn-sm btn-warn" data-a="temp" data-id="${esc(rid)}">Temp</button>` : ""}
          <button class="btn btn-sm btn-danger" data-a="rej" data-id="${esc(rid)}">Reject</button>
        </td>`;
      tbody.appendChild(tr);
    });
    tbody.onclick = async (e) => {
      const b = e.target.closest("button[data-a]");
      if (!b) return;
      const rid = b.dataset.id;
      const r = allTokenReqs[rid];
      if (!r) return;
      if (b.dataset.a === "edit") {
        $("teId").value = rid;
        $("teQty").value = r.amount || 0;
        $("teAmt").value = r.totalAmount || 0;
        $("teUtr").value = r.utr || "";
        $("teStatus").value = r.status || "pending";
        $("modalTokEdit").classList.remove("hidden");
        return;
      }
      if (b.dataset.a === "temp" && (r.status || "pending") === "pending") {
        await creditUser(r.userId, parseInt(r.amount, 10) || 0, "Temp approve");
        await fbUpdate("token_requests/" + rid, { status: "temp_approved", tempApprovedAt: Date.now() });
      } else if (b.dataset.a === "final") {
        if ((r.status || "pending") === "pending") await creditUser(r.userId, parseInt(r.amount, 10) || 0, "Final");
        await fbUpdate("token_requests/" + rid, { status: "approved", finalApprovedAt: Date.now(), approvedAt: Date.now() });
      } else if (b.dataset.a === "rej") {
        if (r.status === "temp_approved" || r.status === "approved") await creditUser(r.userId, -(parseInt(r.amount, 10) || 0), "Reject clawback");
        await fbUpdate("token_requests/" + rid, { status: "rejected", rejectedAt: Date.now() });
      }
      await loadAll(true);
    };
  }
  if ($("tokFilter")) $("tokFilter").onchange = () => { pageState.tok = 1; renderTokens(); };
  if ($("tokFrom")) $("tokFrom").onchange = () => { pageState.tok = 1; renderTokens(); };
  if ($("tokTo")) $("tokTo").onchange = () => { pageState.tok = 1; renderTokens(); };
  if ($("tokPageSize")) $("tokPageSize").onchange = () => { pageState.tok = 1; renderTokens(); };
  if ($("btnTokDateClear")) $("btnTokDateClear").onclick = () => {
    if ($("tokFrom")) $("tokFrom").value = "";
    if ($("tokTo")) $("tokTo").value = "";
    pageState.tok = 1; renderTokens();
  };


  async function convertRetailerToDistributor(uid, mode) {
    // mode: "dual" (default, show in BOTH lists) | "dist_only"
    const u = allUsers[uid];
    if (!u) return alert("Retailer not found");
    mode = mode || "dual";
    const msg = mode === "dual"
      ? ((u.name || uid) + " ko Dist+Retailer banayein?\nRetailer list + Distributor list dono me dikhega.\nSame password se Distributor panel login.")
      : ((u.name || uid) + " ko sirf Distributor banayein?");
    if (!confirm(msg)) return;
    const mob = String(u.mobile || "").replace(/\D/g, "").slice(-10);
    if (mob.length < 10) return alert("Invalid mobile");
    const pass = String(u.password != null ? u.password : mob);
    const did = "d_" + mob;
    const every = (settings && settings.distCommissionEvery) || 3;
    const give = (settings && settings.distCommissionGive) != null ? settings.distCommissionGive : 1;
    const existing = allDists[did];

    const distPayload = {
      name: u.name || "",
      mobile: mob,
      password: pass,
      tokens: existing && existing.tokens != null ? existing.tokens : (mode === "dual" ? 0 : (u.tokens || 0)),
      totalCommission: (existing && existing.totalCommission) || 0,
      status: "active",
      createdAt: (existing && existing.createdAt) || Date.now(),
      tokenHistory: (existing && Array.isArray(existing.tokenHistory)) ? existing.tokenHistory : [],
      commissionEvery: (existing && existing.commissionEvery) || every,
      commissionGive: (existing && existing.commissionGive != null) ? existing.commissionGive : give,
      convertedFrom: uid,
      linkedUserId: uid
    };
    await fbSet("distributors/" + did, distPayload);

    if (mode === "dual") {
      // Keep ACTIVE in retailer list
      await fbUpdate("users/" + uid, {
        role: "dist_retailer",
        status: (u.status === "blocked") ? "blocked" : "active",
        distributorId: did,
        password: pass,
        mobile: mob
      });
      toast("Dist+Retailer: dono list me + same password login");
    } else {
      await fbUpdate("users/" + uid, {
        status: "converted_distributor",
        role: "distributor",
        distributorId: null,
        tokens: 0,
        password: pass,
        mobile: mob
      });
      toast("Distributor only: " + did);
    }
    await loadAll(true);
  }


  function renderWallet() {
    try {
      const inc = incomeEntries();
      const earnTotal = inc.reduce((s, x) => s + (Number(x.amount) || 0), 0);
      const expTotal = totalExpense();
      setText("wEarn", "₹" + Math.round(earnTotal));
      setText("wExp", "₹" + Math.round(expTotal));
      setText("wNet", "₹" + Math.round(earnTotal - expTotal));

      let list = inc.slice().sort((a, b) => (b.ts || 0) - (a.ts || 0));
      const total = list.length;
      const per = PAGE.wallet || 20;
      PAGE.wallet = per;
      renderPager("walletPager", pageState.wallet || 1, total, per, (np) => { pageState.wallet = np; renderWallet(); });
      const pages = Math.max(1, Math.ceil(total / per) || 1);
      pageState.wallet = Math.min(pageState.wallet || 1, pages);
      list = list.slice(((pageState.wallet || 1) - 1) * per, (pageState.wallet || 1) * per);
      const et = $("earnTable");
      if (et) {
        et.innerHTML = "";
        list.forEach((x) => {
          const tr = document.createElement("tr");
          tr.innerHTML = `<td class="muted">${fmtDate(x.ts)}</td><td>${esc(x.type || "")}</td><td><b>₹${Number(x.amount) || 0}</b></td><td class="muted">${esc(x.note || "")}</td>`;
          et.appendChild(tr);
        });
        if (!list.length) et.innerHTML = '<tr><td colspan="4" class="muted">No earnings</td></tr>';
      }

      const eht = $("expHistTable");
      if (eht) {
        eht.innerHTML = "";
        Object.entries(allExpenses || {})
          .map(([id, x]) => ({ id, ...(x || {}) }))
          .sort((a, b) => String(b.date || "").localeCompare(String(a.date || "")))
          .forEach((x) => {
            const tr = document.createElement("tr");
            tr.innerHTML = `<td>${esc(x.date || fmtDate(x.timestamp))}</td><td>${esc(x.title || "")}</td><td>₹${x.amount || 0}</td>
              <td><button class="btn btn-sm btn-danger" data-eid="${esc(x.id)}">Del</button></td>`;
            eht.appendChild(tr);
          });
        if (!eht.children.length) eht.innerHTML = '<tr><td colspan="4" class="muted">No expenses</td></tr>';
        eht.onclick = async (e) => {
          const b = e.target.closest("button[data-eid]");
          if (!b || !confirm("Delete expense?")) return;
          await fbSet("portal_expenses/" + b.dataset.eid, null);
          await loadAll(true);
        };
      }
    } catch (e) {
      console.error("renderWallet", e);
      alert("Wallet render error: " + (e.message || e));
    }
  }

  function setv(id, val) {
    const el = $(id);
    if (!el) return;
    if (el.tagName === "SELECT" || el.tagName === "INPUT" || el.tagName === "TEXTAREA") el.value = val == null ? "" : String(val);
  }

  function fillSettings() {
    try {
      const s = settings || {};
      setv("setAutoPay", s.autoApproveEnabled ? "1" : "0");
      setv("setAutoRet", s.autoTempApproveRetailer ? "1" : "0");
      setv("setFreeTempTok", s.freeTokensOnTempApprove != null ? s.freeTokensOnTempApprove : 1);
      setv("setTokenCost", s.tokenCost != null ? s.tokenCost : 1);
      setv("setPpoTokenCost", s.ppoTokenCost != null ? s.ppoTokenCost : (s.tokenCost != null ? s.tokenCost : 1));
      setv("setRationTokenCost", s.rationTokenCost != null ? s.rationTokenCost : (s.tokenCost != null ? s.tokenCost : 1));
      setv("setFreeGen", s.freeGenerateEnabled ? "1" : "0");
      setv("setInactiveDays", s.inactiveDays != null ? s.inactiveDays : 7);
      setv("setSound", s.pendingSoundEnabled === false ? "0" : "1");
      setv("setDistEvery", s.distCommissionEvery != null ? s.distCommissionEvery : 3);
      setv("setDistGive", s.distCommissionGive != null ? s.distCommissionGive : 1);
      setv("setWa", s.whatsappNumber || "");
      setv("setWaGroup", s.whatsappGroupLink || s.waGroup || "");
      setv("setVideo", s.usageGuideVideo || s.videoGuide || "");
      setv("setBuyMsg", s.buyMessage || "");
      setv("setApproveMsg", s.approveMessage || "");
      setv("setUpi", s.upiLink || "");
      setv("setMinTokenQty", s.minTokenQty != null ? s.minTokenQty : 1);
      setv("rate1", s.rate1 != null ? s.rate1 : 20);
      setv("rate2", s.rate2 != null ? s.rate2 : 15);
      setv("rate3", s.rate3 != null ? s.rate3 : 10);
      setv("rzpEn", s.razorpayEnabled ? "1" : "0");
      setv("rzpKey", s.razorpayKeyId || "");
      setv("setManualPay", s.manualPayEnabled === false ? "0" : "1");
      setv("setMoreEn", s.moreServiceEnabled ? "1" : "0");
      setv("setMoreUrl", s.moreServiceUrl || "");
    } catch (e) {
      console.error("fillSettings", e);
    }
  }

  function renderDists() {
    const tbody = $("distTable");
    if (!tbody) return;
    tbody.innerHTML = "";
    Object.entries(allDists || {}).forEach(([did, d]) => {
      if (!d) return;
      const count = Object.values(allUsers || {}).filter((u) => u && u.distributorId === did).length;
      const every = d.commissionEvery != null ? d.commissionEvery : ((settings && settings.distCommissionEvery) || 3);
      const give = d.commissionGive != null ? d.commissionGive : ((settings && settings.distCommissionGive) != null ? settings.distCommissionGive : 1);
      const tr = document.createElement("tr");
      tr.innerHTML = `<td>${esc(d.name)}</td><td>${esc(d.mobile)}</td><td><b>${d.tokens || 0}</b></td>
        <td>${d.totalCommission || 0}</td><td>${count}</td>
        <td class="muted">Every <b>${every}</b> → <b>${give}</b></td>
        <td>${esc(d.status || "active")}</td>
        <td>
          <button class="btn btn-sm" data-a="add" data-id="${esc(did)}">+Tok</button>
          <button class="btn btn-sm" data-a="sub" data-id="${esc(did)}">−Tok</button>
          <button class="btn btn-sm" data-a="comm" data-id="${esc(did)}">Comm</button>
          <button class="btn btn-sm" data-a="rets" data-id="${esc(did)}">Retailers</button>
          <button class="btn btn-sm" data-a="map" data-id="${esc(did)}">+ Map Retailer</button>
          <button class="btn btn-sm" data-a="pass" data-id="${esc(did)}">Pass</button>
          <button class="btn btn-sm" data-a="toRet" data-id="${esc(did)}">→ Retailer</button>
          <button class="btn btn-sm btn-danger" data-a="block" data-id="${esc(did)}">${d.status === "blocked" ? "Unblock" : "Block"}</button>
        </td>`;
      tbody.appendChild(tr);
    });
    tbody.onclick = async (e) => {
      const b = e.target.closest("button[data-a]");
      if (!b) return;
      const id = b.dataset.id;
      const d = allDists[id];
      if (!d) return;
      const act = b.dataset.a;

      if (act === "rets") {
        const rets = Object.entries(allUsers || {})
          .filter(([, u]) => u && u.distributorId === id)
          .map(([uid, u]) => ({ uid, name: u.name || "", mobile: u.mobile || "", tokens: u.tokens || 0, status: u.status || "", used: u.totalUsed || 0 }))
          .sort((a, b2) => (a.name || "").localeCompare(b2.name || ""));
        const body = `
          <input id="distRetSearch" placeholder="Search name / mobile..." style="width:100%;margin-bottom:8px">
          <div class="act-list" id="distRetList"></div>
          <p class="muted" style="font-size:12px;margin-top:8px">Total under this distributor: <b>${rets.length}</b></p>`;
        function paint(q) {
          const list = $("distRetList"); if (!list) return;
          const qq = String(q || "").toLowerCase();
          list.innerHTML = "";
          rets.filter((r) => !qq || (r.name + " " + r.mobile).toLowerCase().includes(qq)).forEach((r) => {
            const div = document.createElement("div");
            div.style.cssText = "padding:10px 12px;border-bottom:1px solid var(--line,#334155)";
            div.innerHTML = "<b>" + esc(r.name) + "</b> · " + esc(r.mobile) + " · tok <b>" + r.tokens + "</b> · used " + r.used + " · " + esc(r.status);
            list.appendChild(div);
          });
          if (!list.children.length) list.innerHTML = "<div class='muted' style='padding:12px'>No retailers mapped</div>";
        }
        await openActionModal("Retailers under distributor", d.name || id, body, async () => true, () => {
          paint("");
          if ($("distRetSearch")) $("distRetSearch").oninput = () => paint($("distRetSearch").value);
        });
        return;
      }
      if (act === "map") {
        const choices = Object.entries(allUsers || {})
          .filter(([, u]) => u && u.status !== "converted_distributor")
          .map(([uid, u]) => ({
            uid,
            name: u.name || "",
            mobile: String(u.mobile || ""),
            dist: u.distributorId ? distName(u.distributorId) : "—",
            tokens: u.tokens || 0
          }))
          .sort((a, b2) => (a.name || "").localeCompare(b2.name || ""));
        if (!choices.length) return alert("Koi retailer nahi");
        let selectedUid = "";
        const body = `
          <label>Search name / mobile</label>
          <input id="mapSearch" placeholder="Type name or mobile..." autocomplete="off" style="width:100%;margin-bottom:8px">
          <div class="act-list" id="mapList"></div>
          <p class="muted" id="mapSel" style="margin-top:8px;font-size:12px">Select a retailer from list</p>`;
        function renderList(q) {
          const list = $("mapList"); if (!list) return;
          const qq = String(q || "").toLowerCase().replace(/\s+/g, "");
          list.innerHTML = "";
          const filtered = choices.filter((c) => {
            if (!qq) return true;
            const hay = (c.name + " " + c.mobile + " " + c.uid).toLowerCase().replace(/\s+/g, "");
            return hay.includes(qq) || c.mobile.includes(qq);
          });
          filtered.slice(0, 300).forEach((c) => {
            const btn = document.createElement("button");
            btn.type = "button";
            btn.innerHTML = "<b>" + esc(c.name || "—") + "</b> · " + esc(c.mobile) + " · tok " + c.tokens + " · dist: " + esc(c.dist);
            btn.addEventListener("click", () => {
              selectedUid = c.uid;
              list.querySelectorAll("button").forEach((x) => x.classList.remove("active"));
              btn.classList.add("active");
              if ($("mapSel")) $("mapSel").textContent = "Selected: " + (c.name || "") + " (" + c.mobile + ")";
            });
            list.appendChild(btn);
          });
          if (!filtered.length) list.innerHTML = "<div class='muted' style='padding:12px'>No match</div>";
        }
        await openActionModal(
          "Map retailer under distributor",
          (d.name || id) + " · search & select",
          body,
          async () => {
            if (!selectedUid) { alert("Retailer select karein"); return false; }
            await fbUpdate("users/" + selectedUid, { distributorId: id });
            toast("Retailer mapped");
            await loadAll(true);
            return true;
          },
          () => {
            renderList("");
            const inp = $("mapSearch");
            if (inp) {
              inp.focus();
              inp.oninput = () => renderList(inp.value);
            }
          }
        );
        return;
      }

      if (act === "comm") {
        const every0 = d.commissionEvery != null ? d.commissionEvery : ((settings && settings.distCommissionEvery) || 3);
        const give0 = d.commissionGive != null ? d.commissionGive : ((settings && settings.distCommissionGive) != null ? settings.distCommissionGive : 1);
        const body = `
          <label>Every N uses</label>
          <input type="number" id="commEvery" value="${every0}" min="1">
          <label>Give tokens</label>
          <input type="number" id="commGive" value="${give0}" min="0">`;
        await openActionModal("Distributor commission", d.name || id, body, async () => {
          const every = parseInt(($("commEvery") && $("commEvery").value) || "0", 10);
          const give = parseInt(($("commGive") && $("commGive").value) || "0", 10);
          if (!every || every < 1) { alert("Every N invalid"); return false; }
          if (isNaN(give) || give < 0) { alert("Give invalid"); return false; }
          await fbUpdate("distributors/" + id, { commissionEvery: every, commissionGive: give });
          toast("Commission saved");
          await loadAll(true);
          return true;
        });
        return;
      }

      if (act === "add") {
        const body = `
          <label>Add tokens</label>
          <input type="number" id="dwQty" value="10" min="1">
          <label>Amount ₹ (income, 0=skip)</label>
          <input type="number" id="dwRate" value="0" min="0">`;
        await openActionModal("Add distributor tokens", d.name || id, body, async () => {
          const qty = parseInt(($("dwQty") && $("dwQty").value) || "0", 10);
          if (!qty) { alert("Qty"); return false; }
          const rate = parseFloat(($("dwRate") && $("dwRate").value) || "0") || 0;
          const tokens = (d.tokens || 0) + qty;
          const h = Array.isArray(d.tokenHistory) ? d.tokenHistory.slice() : [];
          h.push({ type: "credit", amount: qty, reason: "Admin add", rate, timestamp: Date.now(), balanceAfter: tokens });
          await fbUpdate("distributors/" + id, { tokens, tokenHistory: h.slice(-50) });
          if (rate > 0) await fbSet("admin_income/inc_" + Date.now(), { amount: rate, type: "dist_topup", userId: id, timestamp: Date.now() });
          toast("Tokens added");
          await loadAll(true);
          return true;
        });
        return;
      }

      if (act === "sub") {
        const body = `
          <label>Debit tokens</label>
          <input type="number" id="dwQty" value="1" min="1">
          <p class="muted" style="font-size:12px">Current: ${d.tokens || 0}</p>`;
        await openActionModal("Debit distributor tokens", d.name || id, body, async () => {
          const qty = parseInt(($("dwQty") && $("dwQty").value) || "0", 10);
          if (!qty || (d.tokens || 0) < qty) { alert("Invalid / insufficient"); return false; }
          const tokens = (d.tokens || 0) - qty;
          const h = Array.isArray(d.tokenHistory) ? d.tokenHistory.slice() : [];
          h.push({ type: "debit", amount: qty, reason: "Admin debit", timestamp: Date.now(), balanceAfter: tokens });
          await fbUpdate("distributors/" + id, { tokens, tokenHistory: h.slice(-50) });
          toast("Tokens debited");
          await loadAll(true);
          return true;
        });
        return;
      }

      if (act === "pass") {
        const body = `<label>New password</label><input id="dwPass" value="${esc(d.password || "")}">`;
        await openActionModal("Distributor password", d.name || id, body, async () => {
          const np = ($("dwPass") && $("dwPass").value) || "";
          if (!String(np)) { alert("Password"); return false; }
          await fbUpdate("distributors/" + id, { password: String(np), mobile: String(d.mobile || "").replace(/\D/g, "").slice(-10) });
          const link = d.linkedUserId || ("u_" + String(d.mobile || "").replace(/\D/g, "").slice(-10));
          try { await fbUpdate("users/" + link, { password: String(np) }); } catch (e) {}
          toast("Password updated");
          await loadAll(true);
          return true;
        });
        return;
      }

      if (act === "toRet") {
        if (!confirm("Distributor ko Retailer-only banayein?")) return;
        const mob = String(d.mobile || "").replace(/\D/g, "").slice(-10);
        const uid = d.linkedUserId || ("u_" + mob);
        if (allUsers[uid]) {
          await fbUpdate("users/" + uid, { status: "active", role: "retailer", password: d.password || (allUsers[uid].password || mob) });
        } else {
          await fbSet("users/" + uid, {
            name: d.name || "", mobile: mob, password: d.password || mob, tokens: d.tokens || 0,
            status: "active", role: "retailer", createdAt: Date.now(), approvedAt: Date.now(),
            tokenHistory: [], totalUsed: 0, generatedFarmerIds: {}
          });
        }
        await fbSet("distributors/" + id, null);
        toast("Converted to retailer");
        await loadAll(true);
        return;
      }

      if (act === "block") {
        await fbUpdate("distributors/" + id, { status: d.status === "blocked" ? "active" : "blocked" });
        await loadAll(true);
      }
    };
  }



  // --- Bulk delete selected retailers ---
  if ($("btnBulkDelete")) $("btnBulkDelete").onclick = async () => {
    const ids = selectedRetailerIds();
    if (!ids.length) return alert("Pehle retailers select karein");
    if (!confirm("PERMANENT delete " + ids.length + " retailers?")) return;
    for (const id of ids) {
      try { await fbSet("users/" + id, null); } catch (e) {}
    }
    alert("Deleted " + ids.length);
    await loadAll(true);
  };

  // --- Retailer CSV template + import ---
  if ($("btnRetTemplate")) $("btnRetTemplate").onclick = () => {
    const csv = "name,mobile,password,address,tokens\nRam Kumar,9876543210,123456,Jaipur Rajasthan,0\nSita Devi,9876543211,123456,Kota Rajasthan,0\n";
    exportCsv("retailer-import-template.csv", csv);
  };
  if ($("retImportFile")) $("retImportFile").onchange = async (ev) => {
    const file = ev.target.files && ev.target.files[0];
    if (!file) return;
    const text = await file.text();
    const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    if (lines.length < 2) return alert("Empty file");
    const headers = lines[0].split(",").map((h) => h.trim().toLowerCase().replace(/"/g, ""));
    let ok = 0, fail = 0;
    for (let i = 1; i < lines.length; i++) {
      const cols = lines[i].match(/("([^"]|"")*"|[^,]*)/g) || lines[i].split(",");
      const cells = cols.map((c) => String(c || "").replace(/^"|"$/g, "").replace(/""/g, '"').trim());
      const obj = {};
      headers.forEach((h, j) => { obj[h] = cells[j] || ""; });
      const mobile = String(obj.mobile || "").replace(/\D/g, "");
      if (mobile.length < 10) { fail++; continue; }
      const id = "u_" + mobile;
      const exists = await safeGet("users/" + id);
      if (exists) { fail++; continue; }
      const tokens = parseInt(obj.tokens, 10) || 0;
      await fbSet("users/" + id, {
        name: obj.name || mobile, mobile, password: obj.password || "123456",
        address: obj.address || "", tokens, freeTokens: 0, status: "temp_approved",
        createdAt: Date.now(), tempApprovedAt: Date.now(), awaitingFinalApprove: true,
        role: "retailer", totalUsed: 0, generatedFarmerIds: {}, tokenHistory: []
      });
      ok++;
    }
    alert("Imported: " + ok + " | Skipped: " + fail);
    ev.target.value = "";
    await loadAll(true);
  };
  if ($("btnExportDb")) $("btnExportDb").onclick = async () => {
    const data = { _exportedAt: Date.now() };
    for (const p of ["users", "token_requests", "distributors", "usage_logs", "password_requests", "settings", "portal_expenses", "admin_income", "device_bindings"]) {
      data[p] = await safeGet(p);
    }
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "farmer-id-db-export.json";
    a.click();
  };

  // logs: loadLogsByDate() defined at top




  function exportTokenReqs() {
    let list = Object.entries(allTokenReqs || {}).map(([id, r]) => ({ id, ...(r || {}) }));
    const filt = ($("tokFilter") && $("tokFilter").value) || "";
    const tokFrom = ($("tokFrom") && $("tokFrom").value) || "";
    const tokTo = ($("tokTo") && $("tokTo").value) || "";
    if (filt) list = list.filter((r) => (r.status || "pending") === filt);
    if (tokFrom) {
      const fromMs = dayStartMs(tokFrom);
      list = list.filter((r) => (r.createdAt || 0) >= fromMs);
    }
    if (tokTo) {
      const toMs = dayEndMs(tokTo);
      list = list.filter((r) => (r.createdAt || 0) <= toMs);
    }
    list.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    const header = ["id", "date", "name", "mobile", "qty", "amount", "utr", "status", "userId"];
    const rows = list.map((r) => [
      r.id,
      r.createdAt ? new Date(r.createdAt).toISOString() : "",
      r.userName || "",
      r.userMobile || "",
      r.amount || 0,
      r.totalAmount || 0,
      r.utr || "",
      r.status || "pending",
      r.userId || ""
    ]);
    const csv = [header].concat(rows).map((row) => row.map((c) => {
      const s = String(c ?? "");
      return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    }).join(",")).join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "token-requests-" + (tokFrom || "all") + "-to-" + (tokTo || "all") + ".csv";
    a.click();
    toast("Exported " + list.length + " token requests");
  }

  // --- Modal Save / Close / Logs Generate ---
  
  if ($("btnSaveAuto")) $("btnSaveAuto").onclick = async () => {
    try {
      await fbUpdate("settings", {
        autoApproveEnabled: $("setAutoPay") && $("setAutoPay").value === "1",
        autoTempApproveRetailer: $("setAutoRet") && $("setAutoRet").value === "1",
        freeTokensOnTempApprove: parseInt(($("setFreeTempTok") && $("setFreeTempTok").value) || "1", 10) || 0,
        tokenCost: parseInt(($("setTokenCost") && $("setTokenCost").value) || "1", 10) || 0,
        ppoTokenCost: parseInt(($("setPpoTokenCost") && $("setPpoTokenCost").value) || "1", 10) || 0,
        rationTokenCost: parseInt(($("setRationTokenCost") && $("setRationTokenCost").value) || "1", 10) || 0,
        freeGenerateEnabled: $("setFreeGen") && $("setFreeGen").value === "1",
        inactiveDays: parseInt(($("setInactiveDays") && $("setInactiveDays").value) || "7", 10) || 7,
        pendingSoundEnabled: !($("setSound") && $("setSound").value === "0")
      });
      toast("Auto / Tokens saved");
      await loadAll(true);
    } catch (e) { alert(e.message || e); }
  };
  if ($("btnSaveDistComm")) $("btnSaveDistComm").onclick = async () => {
    await fbUpdate("settings", {
      distCommissionEvery: parseInt(($("setDistEvery") && $("setDistEvery").value) || "3", 10) || 3,
      distCommissionGive: parseInt(($("setDistGive") && $("setDistGive").value) || "1", 10) || 0
    });
    toast("Distributor commission defaults saved");
    await loadAll(true);
  };
  if ($("btnSaveSupport")) $("btnSaveSupport").onclick = async () => {
    await fbUpdate("settings", {
      whatsappNumber: ($("setWa") && $("setWa").value) || "",
      whatsappGroupLink: ($("setWaGroup") && $("setWaGroup").value) || "",
      usageGuideVideo: ($("setVideo") && $("setVideo").value) || "",
      buyMessage: ($("setBuyMsg") && $("setBuyMsg").value) || "",
      approveMessage: ($("setApproveMsg") && $("setApproveMsg").value) || "",
      upiLink: ($("setUpi") && $("setUpi").value) || ""
    });
    toast("Support settings saved");
    await loadAll(true);
  };
  if ($("btnSaveRates")) $("btnSaveRates").onclick = async () => {
    await fbUpdate("settings", {
      minTokenQty: parseInt(($("setMinTokenQty") && $("setMinTokenQty").value) || "1", 10) || 1,
      rate1: parseFloat(($("rate1") && $("rate1").value) || "20") || 20,
      rate2: parseFloat(($("rate2") && $("rate2").value) || "15") || 15,
      rate3: parseFloat(($("rate3") && $("rate3").value) || "10") || 10,
      razorpayEnabled: $("rzpEn") && $("rzpEn").value === "1",
      razorpayKeyId: ($("rzpKey") && $("rzpKey").value) || "",
      manualPayEnabled: !($("setManualPay") && $("setManualPay").value === "0"),
      moreServiceEnabled: $("setMoreEn") && $("setMoreEn").value === "1",
      moreServiceUrl: ($("setMoreUrl") && $("setMoreUrl").value) || ""
    });
    toast("Rates / Razorpay saved");
    await loadAll(true);
  };
  if ($("btnAddExp")) $("btnAddExp").onclick = async () => {
    const title = ($("expTitle") && $("expTitle").value) || prompt("Expense title:") || "";
    const amount = parseFloat(($("expAmt") && $("expAmt").value) || prompt("Amount:") || "0") || 0;
    const date = ($("expDate") && $("expDate").value) || new Date().toISOString().slice(0, 10);
    if (!title || !amount) return alert("Title + amount required");
    await fbSet("portal_expenses/exp_" + Date.now(), { title, amount, date, timestamp: Date.now() });
    toast("Expense added");
    await loadAll(true);
  };
  if ($("btnAddDist") && !$("btnAddDist")._bound) {
    $("btnAddDist")._bound = true;
    $("btnAddDist").onclick = async () => {
      const name = (($("dName") && $("dName").value) || "").trim();
      const mobile = (($("dMobile") && $("dMobile").value) || "").replace(/\D/g, "").slice(-10);
      const password = ($("dPass") && $("dPass").value) || mobile;
      if (!name || mobile.length < 10) return alert("Name + 10 digit mobile");
      const id = "d_" + mobile;
      if (allDists[id]) return alert("Already exists");
      await fbSet("distributors/" + id, {
        name, mobile, password, tokens: 0, totalCommission: 0, status: "active",
        createdAt: Date.now(), tokenHistory: [],
        commissionEvery: (settings && settings.distCommissionEvery) || 3,
        commissionGive: (settings && settings.distCommissionGive) != null ? settings.distCommissionGive : 1
      });
      toast("Distributor created");
      await loadAll(true);
    };
  }
  if ($("btnAddRet") && !$("btnAddRet")._bound) {
    $("btnAddRet")._bound = true;
    $("btnAddRet").onclick = async () => {
      const name = (($("arName") && $("arName").value) || "").trim();
      const mobile = (($("arMobile") && $("arMobile").value) || "").replace(/\D/g, "").slice(-10);
      const password = ($("arPass") && $("arPass").value) || "123456";
      if (!name || mobile.length < 10) return alert("Name + mobile");
      const uid = "u_" + mobile;
      if (allUsers[uid]) return alert("Exists");
      const tokens = parseInt(($("arTokens") && $("arTokens").value) || "0", 10) || 0;
      const rate = (($("arRate") && $("arRate").value) || "").trim();
      await fbSet("users/" + uid, {
        name, mobile, password, address: (($("arAddr") && $("arAddr").value) || "").trim(),
        tokens, status: "active", createdAt: Date.now(), approvedAt: Date.now(),
        distributorId: ($("arDist") && $("arDist").value) || null,
        tokenCost: rate === "" ? null : parseInt(rate, 10),
        role: "retailer", totalUsed: 0, generatedFarmerIds: {}, tokenHistory: []
      });
      toast("Retailer created");
      await loadAll(true);
    };
  }
  if ($("btnMap") && !$("btnMap")._bound) {
    $("btnMap")._bound = true;
    $("btnMap").onclick = async () => {
      const mobile = (($("mapRetMobile") && $("mapRetMobile").value) || "").replace(/\D/g, "").slice(-10);
      const dist = ($("mapDist") && $("mapDist").value) || null;
      if (mobile.length < 10) return alert("Retailer mobile");
      const uid = "u_" + mobile;
      if (!allUsers[uid]) return alert("Retailer not found");
      await fbUpdate("users/" + uid, { distributorId: dist });
      toast("Mapped");
      await loadAll(true);
    };
  }



  if ($("btnExportRet")) $("btnExportRet").onclick = () => {
    const list = Object.entries(allUsers || {}).map(([id, u]) => ({ id, ...(u || {}) }));
    const header = ["id","name","mobile","email","status","tokens","totalUsed","role","distributorId","address","tokenCost","createdAt"];
    const rows = list.map((u) => [
      u.id, u.name||"", u.mobile||"", u.email||u.authEmail||"", u.status||"",
      u.tokens||0, u.totalUsed||0, u.role||"retailer", u.distributorId||"",
      u.address||"", u.tokenCost??"", u.createdAt ? new Date(u.createdAt).toISOString() : ""
    ]);
    const csv = [header].concat(rows).map((row) => row.map((c) => {
      const s = String(c ?? "");
      return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    }).join(",")).join("\n");
    exportCsv("retailers-export.csv", csv);
    toast("Exported " + list.length + " retailers");
  };

  if ($("btnLogGenerate")) $("btnLogGenerate").onclick = () => loadLogsByDate();
  if ($("logSearch")) $("logSearch").oninput = () => { pageState.log = 1; if (window._logsLoadedOnce) renderLogs(); };
  if ($("logSort")) $("logSort").onchange = () => { pageState.log = 1; if (window._logsLoadedOnce) renderLogs(); };
  if ($("logPageSize")) $("logPageSize").onchange = () => { pageState.log = 1; if (window._logsLoadedOnce) renderLogs(); };
  if ($("btnExportLogs")) $("btnExportLogs").onclick = () => {
    const list = Object.entries(allLogs || {}).map(([id, v]) => ({ id, ...(v || {}) }));
    if (!list.length) return alert("Pehle Generate karke logs load karein");
    const header = ["id","time","userName","userMobile","farmerName","farmerId","cscUserId","village","taluka","district","state","pincode","tokensLeft","costCharged"];
    const rows = list.map((x) => [x.id, x.timestamp||x.createdAt||"", x.userName||"", x.userMobile||"", x.name||"", x.farmerId||"", x.cscUserId||"", x.village||"", x.taluka||"", x.district||"", x.state||"", x.pincode||x.pin||"", x.tokensLeft??"", x.costCharged??""]);
    const csv = [header].concat(rows).map((row) => row.map((c) => { const s=String(c??""); return /[",\n]/.test(s) ? '"'+s.replace(/"/g,'""')+'"' : s; }).join(",")).join("\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    a.download = "usage-logs-export.csv";
    a.click();
    toast("Exported " + list.length + " logs");
  };
  if ($("btnClearLogs")) $("btnClearLogs").onclick = async () => {
    if (!confirm("Delete ALL usage logs from database?")) return;
    await fbSet("usage_logs", null);
    allLogs = {};
    window._logsLoadedOnce = false;
    renderLogs();
    if ($("logHint")) $("logHint").textContent = "All logs deleted";
    toast("All logs cleared");
  };
  if ($("btnExportUsers2")) $("btnExportUsers2").onclick = () => {
    const list = Object.entries(allUsers || {}).map(([id, u]) => ({ id, ...(u || {}) }));
    const header = ["id","name","mobile","status","tokens","totalUsed","distributorId","role","address"];
    const rows = list.map((u) => [u.id, u.name||"", u.mobile||"", u.status||"", u.tokens||0, u.totalUsed||0, u.distributorId||"", u.role||"", u.address||""]);
    const csv = [header].concat(rows).map((row) => row.map((c) => { const s=String(c??""); return /[",\n]/.test(s) ? '"'+s.replace(/"/g,'""')+'"' : s; }).join(",")).join("\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    a.download = "users-export.csv";
    a.click();
  };
  if ($("btnExportTok")) $("btnExportTok").onclick = () => exportTokenReqs();
  if ($("passFilter")) $("passFilter").onchange = () => { pageState.pass = 1; renderPass(); };
  if ($("btnCloseEdit")) $("btnCloseEdit").onclick = () => { if ($("modalEdit")) $("modalEdit").classList.add("hidden"); };
  if ($("btnCloseStmt")) $("btnCloseStmt").onclick = () => { if ($("modalStmt")) $("modalStmt").classList.add("hidden"); };
  if ($("btnCloseTokEdit")) $("btnCloseTokEdit").onclick = () => { if ($("modalTokEdit")) $("modalTokEdit").classList.add("hidden"); };
  if ($("btnPrintStmt")) $("btnPrintStmt").onclick = () => {
    try {
      const w = window.open("", "_blank");
      w.document.write("<html><head><title>Statement</title></head><body>" + (($("stmtBody") && $("stmtBody").innerHTML) || "") + "</body></html>");
      w.document.close();
      w.focus();
      w.print();
    } catch (e) { alert(e.message || e); }
  };
  if ($("btnSaveEdit")) $("btnSaveEdit").onclick = async () => {
    try {
      const uid = ($("edId") && $("edId").value) || "";
      if (!uid) return alert("No user id");
      const rateRaw = ($("edRate") && $("edRate").value) || "";
      const role = ($("edRole") && $("edRole").value) || "retailer";
      const patch = {
        name: (($("edName") && $("edName").value) || "").trim(),
        mobile: (($("edMobile") && $("edMobile").value) || "").replace(/\D/g, "").slice(-10),
        email: (($("edEmail") && $("edEmail").value) || "").trim().toLowerCase(),
        password: ($("edPass") && $("edPass").value) || "",
        address: (($("edAddr") && $("edAddr").value) || "").trim(),
        tokenCost: String(rateRaw).trim() === "" ? null : parseInt(rateRaw, 10),
        distributorId: ($("edDist") && $("edDist").value) || null,
        status: ($("edStatus") && $("edStatus").value) || "active",
        walletRefillDisabled: !!($("edRefillOff") && $("edRefillOff").checked),
        role: role === "dist_retailer" || role === "distributor" ? role : "retailer"
      };
      if (patch.email && isRealEmail(patch.email)) {
        patch.authEmail = patch.email;
        patch.emailUpdatedAt = Date.now();
        try {
          const u0 = allUsers[uid] || {};
          const sr = await adminSyncAuthEmail({ ...u0, password: patch.password || u0.password, mobile: patch.mobile || u0.mobile, email: u0.email, authEmail: u0.authEmail, authUid: u0.authUid }, patch.email);
          if (sr && sr.needVerify) {
            patch.pendingEmail = patch.email;
            patch.emailUpdateStatus = "pending_verify";
            toast("Verify mail bheji — retailer email link click karega");
          } else {
            patch.emailVerifiedForReset = true;
            patch.authEmailSyncError = null;
            patch.pendingEmail = null;
            patch.emailUpdateStatus = "done";
            if (sr && sr.localId) patch.authUid = sr.localId;
            toast("Auth Identifier UPDATE OK");
          }
        } catch (e) {
          patch.authEmailSyncError = String(e.message || e);
          alert("DB save hoga lekin Auth Identifier fail: " + (e.message || e));
        }
      }
      await fbUpdate("users/" + uid, patch);
      if (role === "dist_retailer") {
        await convertRetailerToDistributor(uid, "dual");
      } else if (role === "distributor") {
        await convertRetailerToDistributor(uid, "dist_only");
      }
      if ($("modalEdit")) $("modalEdit").classList.add("hidden");
      toast("Retailer saved");
      await loadAll(true);
    } catch (e) {
      alert(e.message || String(e));
    }
  };
  if ($("btnSaveTokEdit")) $("btnSaveTokEdit").onclick = async () => {
    try {
      const rid = ($("teId") && $("teId").value) || "";
      if (!rid) return;
      await fbUpdate("token_requests/" + rid, {
        amount: parseInt(($("teQty") && $("teQty").value) || "0", 10) || 0,
        totalAmount: parseFloat(($("teAmt") && $("teAmt").value) || "0") || 0,
        utr: (($("teUtr") && $("teUtr").value) || "").trim(),
        status: ($("teStatus") && $("teStatus").value) || "pending"
      });
      if ($("modalTokEdit")) $("modalTokEdit").classList.add("hidden");
      toast("Token request saved");
      await loadAll(true);
    } catch (e) { alert(e.message || e); }
  };
  // Close modals on backdrop click
  ["modalEdit", "modalStmt", "modalTokEdit"].forEach((mid) => {
    const m = $(mid);
    if (!m || m._backdropBound) return;
    m._backdropBound = true;
    m.addEventListener("click", (e) => { if (e.target === m) m.classList.add("hidden"); });
  });


})();
