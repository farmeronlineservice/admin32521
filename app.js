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

  // Auth
  $("btnLogin").onclick = async () => {
    const err = $("loginError");
    show(err, false);
    try {
      initFirebase();
      await auth.signInWithEmailAndPassword($("loginEmail").value.trim(), $("loginPass").value);
    } catch (e) {
      if (err) { err.textContent = e.message || String(e); show(err, true); }
    }
  };
  $("loginPass").onkeydown = (e) => { if (e.key === "Enter") $("btnLogin").click(); };
  $("btnLogout").onclick = async () => { try { await auth.signOut(); } catch (e) {} };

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
    if (tab === "dashboard") renderDashboard();
    if (tab === "retailers") renderRetailers();
    if (tab === "pending") renderPending();
    if (tab === "tokens") renderTokens();
    if (tab === "distributors") renderDists();
    if (tab === "logs") {
      try { initLogDates(); } catch (e) {}
      if (window._logsLoadedOnce) renderLogs();
      else {
        allLogs = {};
        renderLogs();
        if ($("logHint")) $("logHint").textContent = "Date select karke Generate dabayein (default = aaj).";
      }
    }
    if (tab === "passreq") renderPass();
    if (tab === "wallet") renderWallet();
    if (tab === "adduser") fillDistSelects();
    if (tab === "settings") fillSettings();
  }

  async function loadAll(force) {
    try {
      // Bandwidth guard: skip full re-download if recent (unless force / Refresh)
      if (!force && _loadAllAt && Date.now() - _loadAllAt < LOAD_ALL_MIN_MS && Object.keys(allUsers || {}).length) {
        const tab = (document.querySelector(".nav.active") || {}).dataset
          ? document.querySelector(".nav.active").dataset.tab
          : "dashboard";
        if (tab === "dashboard") renderDashboard();
        else if (tab === "retailers") renderRetailers();
        else if (tab === "tokens") renderTokens();
        else if (tab === "logs") renderLogs();
        else if (tab === "passreq") renderPass();
        else if (tab === "wallet") renderWallet();
        else if (tab === "settings") fillSettings();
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

  async function retailerActions(e) {
    const b = e.target.closest("button[data-a]");
    if (!b) return;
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
      $("edMobile").value = u.mobile || "";
      $("edPass").value = u.password || "";
      $("edAddr").value = u.address || "";
      $("edRate").value = u.tokenCost != null ? u.tokenCost : "";
      $("edDist").value = u.distributorId || "";
      $("edStatus").value = u.status || "active";
      if ($("edRole")) $("edRole").value = roleLabel(u);
      $("edRefillOff").checked = !!u.walletRefillDisabled;
      $("modalEdit").classList.remove("hidden");
      return;
    }
    if (a === "tok") {
      const qty = parseInt(prompt("Credit tokens:", "10") || "0", 10);
      if (!qty) return;
      const r = parseFloat(prompt("Rate ₹ / token (income):", "10") || "0") || 0;
      const tokens = (u.tokens || 0) + qty;
      const h = Array.isArray(u.tokenHistory) ? u.tokenHistory.slice() : [];
      h.push({ type: "credit", amount: qty, reason: "Admin @₹" + r, timestamp: Date.now(), balanceAfter: tokens });
      await fbUpdate("users/" + id, { tokens, tokenHistory: h });
      if (r > 0) await fbSet("admin_income/inc_" + Date.now(), { amount: qty * r, type: "manual_credit", userId: id, qty, rate: r, timestamp: Date.now() });
    } else if (a === "deb") {
      const qty = parseInt(prompt("Debit tokens:", "1") || "0", 10);
      if (!qty || (u.tokens || 0) < qty) return alert("Invalid / insufficient");
      const rf = parseFloat(prompt("Refund ₹ from income (0=skip):", "0") || "0") || 0;
      const tokens = (u.tokens || 0) - qty;
      const h = Array.isArray(u.tokenHistory) ? u.tokenHistory.slice() : [];
      h.push({ type: "debit", amount: qty, reason: "Admin refund ₹" + rf, timestamp: Date.now(), balanceAfter: tokens });
      await fbUpdate("users/" + id, { tokens, tokenHistory: h });
      if (rf > 0) await fbSet("admin_income/inc_" + Date.now(), { amount: -rf, type: "refund", userId: id, timestamp: Date.now() });
    } else if (a === "pass") { alert("Password: " + (u.password || "")); return; }
    else if (a === "wa") {
      const mob = String(u.mobile || "").replace(/\D/g, "").slice(-10);
      const msg = `Namaste ${u.name || ""} ji\nMobile: ${u.mobile}\nPassword: ${u.password || ""}\nGroup: ${settings.waGroupLink || ""}`;
      if (mob) window.open("https://wa.me/91" + mob + "?text=" + encodeURIComponent(msg), "_blank");
      return;
    } else if (a === "stmt") { showStatement(id, u); return; }
    else if (a === "rate") {
      const n = prompt("Rate (blank=default):", u.tokenCost != null ? u.tokenCost : "");
      if (n == null) return;
      await fbUpdate("users/" + id, { tokenCost: String(n).trim() === "" ? null : parseInt(n, 10) });
    } else if (a === "refill") await fbUpdate("users/" + id, { walletRefillDisabled: !u.walletRefillDisabled });
    else if (a === "autopay") {
      const currentlyOn = u.autoApprovePayments !== false;
      const next = !currentlyOn;
      await fbUpdate("users/" + id, { autoApprovePayments: next });
      alert(next ? "Wallet Auto-Approve ON" : "Wallet Auto-Approve OFF");
    } else if (a === "block") await fbUpdate("users/" + id, { status: u.status === "blocked" ? "active" : "blocked" });
    else if (a === "del") {
      if (!confirm("Delete retailer permanently?")) return;
      await fbSet("users/" + id, null);
    }
    await loadAll(true);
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
      if (b.dataset.a === "setRole") {
        const uid = b.dataset.id || b.dataset.uid;
        const u = allUsers[uid];
        if (!u) return;
        const cur = roleLabel(u);
        const nr = prompt("Role set karein:\n- retailer\n- dist_retailer  (Dist+Retailer, same password)\n- distributor  (sirf dist)\n\nCurrent: " + cur, cur === "dist_retailer" ? "dist_retailer" : cur);
        if (!nr) return;
        const role = String(nr).trim().toLowerCase().replace(/\s+/g, "_");
        if (role === "dist_retailer" || role === "both" || role === "dist+retailer") {
          await convertRetailerToDistributor(uid, "dual");
        } else if (role === "distributor" || role === "dist_only") {
          await convertRetailerToDistributor(uid, "dist_only");
        } else if (role === "retailer") {
          await fbUpdate("users/" + uid, { role: "retailer", status: u.status === "converted_distributor" ? "active" : (u.status || "active"), distributorId: u.distributorId || null });
          toast("Role set: retailer");
          await loadAll(true);
        } else {
          alert("retailer / dist_retailer / distributor");
        }
        return;
      }
      if (b.dataset.a === "makeDist") {
        await convertRetailerToDistributor(b.dataset.id || b.dataset.uid, "dual");
        return;
      }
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
    // mode: "dual" (Dist+Retailer, default) | "dist_only"
    const u = allUsers[uid];
    if (!u) return alert("Retailer not found");
    mode = mode || "dual";
    const msg = mode === "dual"
      ? ((u.name || uid) + " ko Dist+Retailer banayein?\nSame password se Extension + Distributor panel dono chalenge. Commission bhi milega.")
      : ((u.name || uid) + " ko sirf Distributor banayein?\nRetailer login band ho sakta hai.");
    if (!confirm(msg)) return;
    const mob = String(u.mobile || "").replace(/\D/g, "").slice(-10);
    if (mob.length < 10) return alert("Invalid mobile");
    const did = "d_" + mob;
    const every = (allSettings && allSettings.distCommissionEvery) || 3;
    const give = (allSettings && allSettings.distCommissionGive) != null ? allSettings.distCommissionGive : 1;
    const existing = allDists[did];
    if (existing && mode === "dual") {
      await fbUpdate("distributors/" + did, {
        password: u.password || existing.password || mob,
        linkedUserId: uid,
        name: u.name || existing.name || "",
        status: "active"
      });
      await fbUpdate("users/" + uid, {
        role: "dist_retailer",
        status: u.status === "blocked" ? "blocked" : (u.status === "pending" ? "active" : (u.status || "active")),
        distributorId: did,
        password: u.password || existing.password || mob
      });
      toast("Dist+Retailer linked: " + did);
      await loadAll(true);
      return;
    }
    if (existing && mode === "dist_only") return alert("Is mobile ka distributor already hai");
    await fbSet("distributors/" + did, {
      name: u.name || "", mobile: mob, password: u.password || mob,
      tokens: mode === "dual" ? 0 : (u.tokens || 0),
      totalCommission: 0, status: "active",
      createdAt: Date.now(),
      tokenHistory: [],
      commissionEvery: every, commissionGive: give,
      convertedFrom: uid,
      linkedUserId: uid
    });
    if (mode === "dual") {
      await fbUpdate("users/" + uid, {
        role: "dist_retailer",
        status: (u.status === "pending" || u.status === "temp_approved") ? "active" : (u.status || "active"),
        distributorId: did
      });
      toast("Dist+Retailer ready: same password se dono panel");
    } else {
      await fbUpdate("users/" + uid, { status: "converted_distributor", role: "distributor", distributorId: null, tokens: 0 });
      toast("Distributor only: " + did);
    }
    await loadAll(true);
  }

  function renderDists() {
    const tbody = $("distTable");
    if (!tbody) return;
    tbody.innerHTML = "";
    Object.entries(allDists || {}).forEach(([did, d]) => {
      if (!d) return;
      const count = Object.values(allUsers || {}).filter((u) => u && u.distributorId === did).length;
      const every = d.commissionEvery != null ? d.commissionEvery : ((allSettings && allSettings.distCommissionEvery) || 3);
      const give = d.commissionGive != null ? d.commissionGive : ((allSettings && allSettings.distCommissionGive) != null ? allSettings.distCommissionGive : 1);
      const tr = document.createElement("tr");
      tr.innerHTML = `<td>${esc(d.name)}</td><td>${esc(d.mobile)}</td><td><b>${d.tokens || 0}</b></td>
        <td>${d.totalCommission || 0}</td><td>${count}</td>
        <td class="muted">Every <b>${every}</b> → <b>${give}</b></td>
        <td>${esc(d.status || "active")}</td>
        <td>
          <button class="btn btn-sm" data-a="add" data-id="${esc(did)}">+Tok</button>
          <button class="btn btn-sm" data-a="sub" data-id="${esc(did)}">−Tok</button>
          <button class="btn btn-sm" data-a="comm" data-id="${esc(did)}">Comm</button>
          <button class="btn btn-sm" data-a="pass" data-id="${esc(did)}">Pass</button>
          <button class="btn btn-sm" data-a="toRet" data-id="${esc(did)}">→ Retailer</button>
          <button class="btn btn-sm btn-danger" data-a="block" data-id="${esc(did)}">${d.status === "blocked" ? "Unblock" : "Block"}</button>
        </td>`;
      tbody.appendChild(tr);
    });
    tbody.onclick = async (e) => {
      const b = e.target.closest("button");
      if (!b) return;
      const id = b.dataset.id;
      const d = allDists[id];
      if (!d) return;
      if (b.dataset.a === "add") {
        const qty = parseInt(prompt("Add tokens:", "10") || "0", 10);
        if (!qty) return;
        const rate = parseFloat(prompt("Amount ₹ (optional income note, 0=skip):", "0") || "0") || 0;
        const tokens = (d.tokens || 0) + qty;
        const h = Array.isArray(d.tokenHistory) ? d.tokenHistory.slice() : [];
        h.push({ type: "credit", amount: qty, reason: "Admin add", rate, timestamp: Date.now(), balanceAfter: tokens });
        await fbUpdate("distributors/" + id, { tokens, tokenHistory: h.slice(-50) });
        if (rate > 0) await fbSet("admin_income/inc_" + Date.now(), { amount: rate, type: "dist_topup", userId: id, timestamp: Date.now() });
      } else if (b.dataset.a === "sub") {
        const qty = parseInt(prompt("Debit tokens:", "1") || "0", 10);
        if (!qty || (d.tokens || 0) < qty) return alert("Invalid");
        const tokens = (d.tokens || 0) - qty;
        const h = Array.isArray(d.tokenHistory) ? d.tokenHistory.slice() : [];
        h.push({ type: "debit", amount: qty, reason: "Admin debit", timestamp: Date.now(), balanceAfter: tokens });
        await fbUpdate("distributors/" + id, { tokens, tokenHistory: h.slice(-50) });
      } else if (b.dataset.a === "pass") {
        const np = prompt("New password:", d.password || "");
        if (np == null || !np) return;
        await fbUpdate("distributors/" + id, { password: np });
        alert("Password updated");
      } else if (b.dataset.a === "block") {
        await fbUpdate("distributors/" + id, { status: d.status === "blocked" ? "active" : "blocked" });
      }
      await loadAll(true);
    };
  }

  if ($("btnAddDist")) $("btnAddDist").onclick = async () => {
    const name = $("dName").value.trim();
    const mobile = $("dMobile").value.replace(/\D/g, "").slice(0, 10);
    const password = $("dPass").value;
    if (!name || mobile.length < 10 || !password) return alert("Fill all");
    const id = "d_" + mobile;
    await fbSet("distributors/" + id, { name, mobile, password, tokens: 0, totalCommission: 0, status: "active", createdAt: Date.now(), tokenHistory: [], commissionEvery: (allSettings && allSettings.distCommissionEvery) || 3, commissionGive: (allSettings && allSettings.distCommissionGive) != null ? allSettings.distCommissionGive : 1 });
    alert("Created");
    await loadAll(true);
  };

  function renderLogs() {
    const q = (($("logSearch") && $("logSearch").value) || "").toLowerCase();
    const sort = ($("logSort") && $("logSort").value) || "new";
    const logPs = parseInt(($("logPageSize") && $("logPageSize").value) || PAGE.log, 10) || PAGE.log;
    PAGE.log = logPs;
    let list = Object.entries(allLogs || {}).map(([k, v]) => ({ id: k, ...(v || {}), timestamp: Number((v && v.timestamp) || (v && v.createdAt) || 0) })).filter((x) => x.timestamp);
    if (q) list = list.filter((x) => (x.userName || "").toLowerCase().includes(q) || String(x.userMobile || "").includes(q) || String(x.cscUserId || "").includes(q) || String(x.farmerId || "").includes(q));
    list.sort((a, b) => sort === "old" ? (a.timestamp || 0) - (b.timestamp || 0) : (b.timestamp || 0) - (a.timestamp || 0));
    const total = list.length;
    renderPager("logPager", pageState.log, total, PAGE.log, (np) => { pageState.log = np; renderLogs(); });
    const pages = Math.max(1, Math.ceil(total / PAGE.log));
    pageState.log = Math.min(pageState.log, pages);
    list = list.slice((pageState.log - 1) * PAGE.log, pageState.log * PAGE.log);
    const tbody = $("logTable");
    if (!tbody) return;
    tbody.innerHTML = "";
    list.forEach((x) => {
      const place = [x.village, x.taluka, x.district, x.state, x.pincode || x.pin].filter(Boolean).join(", ");
      const tr = document.createElement("tr");
      tr.innerHTML = `<td class="muted">${fmtDate(x.timestamp)}</td>
        <td>${esc(x.userName)} <span class="muted">${esc(x.userMobile)}</span></td>
        <td>${esc(x.name)} <code>${esc(x.farmerId || "")}</code></td>
        <td><code>${esc(x.cscUserId || "—")}</code></td>
        <td class="muted">${esc(place)}</td><td>${x.tokensLeft ?? "—"}</td><td>${x.costCharged ?? "—"}</td>
        <td><button class="btn btn-sm btn-danger" data-lid="${esc(x.id)}">Del</button></td>`;
      tbody.appendChild(tr);
    });
    if (!list.length) tbody.innerHTML = '<tr><td colspan="8" class="muted">No logs</td></tr>';
    tbody.onclick = async (e) => {
      const b = e.target.closest("button[data-lid]");
      if (!b || !confirm("Delete log?")) return;
      await fbSet("usage_logs/" + b.dataset.lid, null);
      await loadAll(true);
    };
  }
  if ($("logSearch")) $("logSearch").oninput = () => { pageState.log = 1; renderLogs(); };
  if ($("logSort")) $("logSort").onchange = () => { pageState.log = 1; renderLogs(); };
  if ($("logPageSize")) $("logPageSize").onchange = () => { pageState.log = 1; renderLogs(); };
  if ($("btnLogGenerate")) $("btnLogGenerate").onclick = () => loadLogsByDate();
  try { initLogDates(); } catch (e) {}
  if ($("btnClearLogs")) $("btnClearLogs").onclick = async () => {
    if (!confirm("Delete ALL usage logs?")) return;
    await fbSet("usage_logs", null);
    await loadAll(true);
  };

  function renderPass() {
    let list = Object.entries(allPass || {}).sort((a, b) => (b[1].createdAt || 0) - (a[1].createdAt || 0));
    const total = list.length;
    renderPager("passPager", pageState.pass, total, PAGE.pass, (np) => { pageState.pass = np; renderPass(); });
    const pages = Math.max(1, Math.ceil(total / PAGE.pass));
    pageState.pass = Math.min(pageState.pass, pages);
    list = list.slice((pageState.pass - 1) * PAGE.pass, pageState.pass * PAGE.pass);
    const tbody = $("passTable");
    if (!tbody) return;
    tbody.innerHTML = "";
    list.forEach(([id, r]) => {
      if (!r) return;
      const name = r.userName || r.name || "—";
      const mobile = r.userMobile || r.mobile || "";
      const userId = r.userId || (mobile ? ("u_" + String(mobile).replace(/\D/g, "")) : "");
      const hint = r.hint || r.newPasswordHint || "";
      const st = r.status || "pending";
      const savedPass = r.newPassword || "";
      const tr = document.createElement("tr");
      if (st === "pending") tr.style.background = "rgba(124,58,237,0.12)";
      tr.innerHTML = `
        <td>${fmtDate(r.createdAt)}</td>
        <td><b>${esc(name)}</b><div class="muted" style="font-size:11px">${esc(userId)}</div></td>
        <td>${esc(mobile)}</td>
        <td class="muted">${esc(hint || "—")}</td>
        <td>
          <input type="text" data-pass-input="${esc(id)}" value="${esc(savedPass)}"
            placeholder="New password" style="width:110px;padding:4px 6px;border-radius:6px;border:1px solid #334155;background:#0f172a;color:#e2e8f0">
        </td>
        <td><span class="badge ${st === "pending" ? "err" : ""}">${esc(st)}</span></td>
        <td style="white-space:nowrap">
          <button class="btn btn-sm btn-primary" data-act="save" data-id="${esc(id)}" data-uid="${esc(userId)}">Save</button>
          <button class="btn btn-sm" data-act="wa" data-id="${esc(id)}" data-mobile="${esc(mobile)}" data-name="${esc(name)}" style="background:#25D366;color:#fff">WhatsApp</button>
          <button class="btn btn-sm btn-danger" data-act="del" data-id="${esc(id)}">Del</button>
        </td>`;
      tbody.appendChild(tr);
    });
    if (!list.length) tbody.innerHTML = '<tr><td colspan="7" class="muted">No password requests</td></tr>';
    tbody.onclick = async (e) => {
      const b = e.target.closest("button[data-act]");
      if (!b) return;
      const act = b.dataset.act;
      const id = b.dataset.id;
      const row = (allPass || {})[id] || {};
      const mobile = b.dataset.mobile || row.userMobile || row.mobile || "";
      const name = b.dataset.name || row.userName || row.name || "";
      const userId = b.dataset.uid || row.userId || "";
      if (act === "del") {
        if (!confirm("Delete this password request?")) return;
        await fbSet("password_requests/" + id, null);
        await loadAll(true);
        return;
      }
      if (act === "save") {
        const inp = tbody.querySelector('input[data-pass-input="' + id + '"]');
        const newPass = (inp && inp.value || "").trim();
        if (!newPass || newPass.length < 4) {
          alert("New password kam se kam 4 characters ka likhein");
          return;
        }
        if (!userId) {
          alert("User ID missing — request incomplete");
          return;
        }
        const user = (allUsers || {})[userId];
        if (!user) {
          alert("Retailer user nahi mila: " + userId);
          return;
        }
        await fbUpdate("users/" + userId, { password: newPass });
        await fbUpdate("password_requests/" + id, {
          status: "resolved",
          newPassword: newPass,
          resolvedAt: Date.now()
        });
        alert("Password save ho gaya: " + name + " / " + mobile);
        await loadAll(true);
        return;
      }
      if (act === "wa") {
        const inp = tbody.querySelector('input[data-pass-input="' + id + '"]');
        let newPass = (inp && inp.value || "").trim() || row.newPassword || "";
        if (!newPass) {
          newPass = prompt("WhatsApp pe bhejne ke liye naya password likhein:", row.hint || "");
          if (!newPass) return;
          if (inp) inp.value = newPass;
        }
        // Save if not yet resolved
        if (userId && (allUsers || {})[userId]) {
          await fbUpdate("users/" + userId, { password: newPass });
          await fbUpdate("password_requests/" + id, {
            status: "resolved",
            newPassword: newPass,
            resolvedAt: Date.now()
          });
        }
        const mob = String(mobile).replace(/\D/g, "").slice(-10);
        if (mob.length !== 10) {
          alert("Valid mobile nahi hai");
          return;
        }
        const msg = "Namaste " + (name || "") + " ji\n\nAapka Farmer ID Generator password update ho gaya hai.\n\nLogin Mobile: " + mob + "\nPassword: " + newPass + "\n\nDhanyavad!";
        window.open("https://wa.me/91" + mob + "?text=" + encodeURIComponent(msg), "_blank");
        await loadAll(true);
      }
    };
  }

  function renderWallet() {
    const inc = incomeEntries().sort((a, b) => (b.ts || 0) - (a.ts || 0));
    const earn = inc.reduce((s, x) => s + (x.amount > 0 ? x.amount : 0), 0);
    const exp = totalExpense();
    setText("wEarn", "₹" + earn);
    setText("wExp", "₹" + exp);
    setText("wNet", "₹" + (inc.reduce((s, x) => s + x.amount, 0) - exp));
    // pager for earnings (20 / page)
    const totalE = inc.length;
    renderPager("walletPager", pageState.wallet, totalE, PAGE.wallet, (np) => { pageState.wallet = np; renderWallet(); });
    const pages = Math.max(1, Math.ceil(totalE / PAGE.wallet));
    pageState.wallet = Math.min(pageState.wallet, pages);
    const slice = inc.slice((pageState.wallet - 1) * PAGE.wallet, pageState.wallet * PAGE.wallet);
    const et = $("earnTable");
    if (et) {
      et.innerHTML = "";
      slice.forEach((x) => {
        const tr = document.createElement("tr");
        tr.innerHTML = `<td>${fmtDate(x.ts)}</td><td>${esc(x.type)}</td><td style="color:${x.amount < 0 ? "#fca5a5" : "#6ee7b7"}">₹${x.amount}</td><td class="muted">${esc(x.note || "")}</td>`;
        et.appendChild(tr);
      });
      if (!slice.length) et.innerHTML = '<tr><td colspan="4" class="muted">No transactions</td></tr>';
    }
    const xt = $("expHistTable");
    if (xt) {
      xt.innerHTML = "";
      Object.entries(allExpenses || {}).sort((a, b) => String(b[1].date || "").localeCompare(String(a[1].date || ""))).forEach(([id, x]) => {
        const tr = document.createElement("tr");
        tr.innerHTML = `<td>${esc(x.date)}</td><td>${esc(x.title)}</td><td>₹${x.amount}</td>
          <td><button class="btn btn-sm btn-danger" data-eid="${esc(id)}">Del</button></td>`;
        xt.appendChild(tr);
      });
      xt.onclick = async (e) => {
        const b = e.target.closest("button[data-eid]");
        if (!b || !confirm("Delete?")) return;
        await fbSet("portal_expenses/" + b.dataset.eid, null);
        await loadAll(true);
      };
    }
  }

  function fillDistSelects() {
    const opts = '<option value="">—</option>' + Object.entries(allDists || {}).map(([id, d]) => `<option value="${esc(id)}">${esc(d.name)} (${esc(d.mobile)})</option>`).join("");
    if ($("arDist")) $("arDist").innerHTML = opts;
    if ($("mapDist")) $("mapDist").innerHTML = opts;
  }
  if ($("btnAddRet")) $("btnAddRet").onclick = async () => {
    const name = $("arName").value.trim();
    const mobile = $("arMobile").value.replace(/\D/g, "").slice(0, 10);
    if (!name || mobile.length < 10) return alert("Name + mobile");
    const uid = "u_" + mobile;
    const rate = $("arRate").value.trim();
    await fbSet("users/" + uid, {
      name, mobile, password: $("arPass").value || "123456", address: $("arAddr").value.trim(),
      tokens: parseInt($("arTokens").value, 10) || 0, status: "active", createdAt: Date.now(), approvedAt: Date.now(),
      distributorId: $("arDist").value || null, tokenCost: rate === "" ? null : parseInt(rate, 10),
      tokenHistory: [], generatedFarmerIds: {}, totalUsed: 0
    });
    alert("Created"); await loadAll(true);
  };
  if ($("btnMap")) $("btnMap").onclick = async () => {
    const uid = "u_" + $("mapRetMobile").value.replace(/\D/g, "").slice(0, 10);
    if (!allUsers[uid]) return alert("Not found");
    await fbUpdate("users/" + uid, { distributorId: $("mapDist").value || null });
    alert("Mapped"); await loadAll(true);
  };

  function fillSettings() {
    const s = settings || {};
    const setv = (id, v) => { if ($(id)) $(id).value = v; };
    setv("setAutoPay", s.autoApproveEnabled ? "1" : "0");
    setv("setAutoRet", s.autoTempApproveRetailer ? "1" : "0");
    setv("setFreeTempTok", s.freeTokensOnTempApprove != null ? s.freeTokensOnTempApprove : 1);
    setv("setTokenCost", s.tokenCost != null ? s.tokenCost : 1);
    setv("setFreeGen", s.freeGenerateEnabled ? "1" : "0");
    setv("setInactiveDays", s.inactiveDays || 7);
    setv("setSound", s.pendingSoundEnabled === false ? "0" : "1");
    setv("setDistEvery", s.distCommissionEvery != null ? s.distCommissionEvery : 3);
    setv("setDistGive", s.distCommissionGive != null ? s.distCommissionGive : 1);
    setv("setWa", s.whatsappNumber || "");
    setv("setWaGroup", s.waGroupLink || "");
    setv("setVideo", s.videoGuideLink || "");
    setv("setBuyMsg", s.buyMessage || "");
    setv("setApproveMsg", s.approveMessage || `Namaste {name} ji\nAapka Farmer ID Generator account ready hai\nLogin Mobile: {mobile}\nPassword: {password}\nTokens: {tokens}\nInstall Guide Group:\n{group}\nUsage Guide Video:\n{video}\n\nDhanyavad!`);
    setv("setUpi", s.upiLink || "");
    setv("setMinTokenQty", s.minTokenQty != null ? s.minTokenQty : 1);
    setv("rate1", s.rate1to5 != null ? s.rate1to5 : 20);
    setv("rate2", s.rate6to10 != null ? s.rate6to10 : 15);
    setv("rate3", s.rate11plus != null ? s.rate11plus : 10);
    setv("rzpEn", s.razorpayEnabled ? "1" : "0");
    setv("rzpKey", s.razorpayKeyId || "");
    setv("setManualPay", s.manualPaymentEnabled === false ? "0" : "1");
    setv("setMoreEn", s.moreServiceEnabled ? "1" : "0");
    setv("setMoreUrl", s.moreServiceUrl || "");
  }
  if ($("btnSaveAuto")) $("btnSaveAuto").onclick = async () => {
    await fbUpdate("settings", { autoApproveEnabled: $("setAutoPay").value === "1", autoTempApproveRetailer: $("setAutoRet").value === "1", freeTokensOnTempApprove: parseInt(($("setFreeTempTok") && $("setFreeTempTok").value) || "1", 10) || 0, tokenCost: parseInt($("setTokenCost").value, 10) || 0, freeGenerateEnabled: $("setFreeGen").value === "1", inactiveDays: parseInt($("setInactiveDays").value, 10) || 7, pendingSoundEnabled: $("setSound") ? $("setSound").value === "1" : true });
    alert("Saved"); await loadAll(true);
  };
  if ($("btnSaveDistComm")) $("btnSaveDistComm").onclick = async () => {
    await fbUpdate("settings", { distCommissionEvery: parseInt($("setDistEvery").value, 10) || 3, distCommissionGive: parseInt($("setDistGive").value, 10) || 0 });
    alert("Saved"); await loadAll(true);
  };
  if ($("btnSaveSupport")) $("btnSaveSupport").onclick = async () => {
    await fbUpdate("settings", { whatsappNumber: $("setWa").value.trim(), waGroupLink: $("setWaGroup").value.trim(), videoGuideLink: $("setVideo").value.trim(), buyMessage: $("setBuyMsg").value.trim(), approveMessage: $("setApproveMsg").value.trim(), upiLink: $("setUpi").value.trim() });
    alert("Saved"); await loadAll(true);
  };
  if ($("btnSaveRates")) $("btnSaveRates").onclick = async () => {
    const minQ = Math.max(1, parseInt(($("setMinTokenQty") && $("setMinTokenQty").value) || 1, 10) || 1);
      await fbUpdate("settings", { minTokenQty: minQ, rate1to5: parseFloat($("rate1").value) || 20, rate6to10: parseFloat($("rate2").value) || 15, rate11plus: parseFloat($("rate3").value) || 10, razorpayEnabled: $("rzpEn").value === "1", razorpayKeyId: $("rzpKey").value.trim(), manualPaymentEnabled: $("setManualPay") ? $("setManualPay").value === "1" : true, moreServiceEnabled: $("setMoreEn").value === "1", moreServiceUrl: $("setMoreUrl").value.trim() });
    alert("Saved"); await loadAll(true);
  };

  // Delete DB / Migrate
  if ($("btnDeleteDB")) $("btnDeleteDB").onclick = async () => {
    if (($("delConfirm").value || "").trim() !== "DELETE") return alert("Type DELETE");
    if (!confirm("PERMANENT delete all data?")) return;
    const paths = ["users", "token_requests", "distributors", "usage_logs", "password_requests", "settings", "portal_expenses", "admin_income", "admins", "services", "service_requests", "service_categories"];
    for (const p of paths) { try { await fbSet(p, null); } catch (e) { console.warn(p, e); } }
    alert("Deleted");
    await loadAll(true);
  };
  if ($("btnMigrate")) $("btnMigrate").onclick = async () => {
    const url = ($("migUrl").value || "").replace(/\/$/, "");
    if (!url.startsWith("https://")) return alert("Valid target URL");
    if (!confirm("Copy current DB to target?")) return;
    const paths = ["users", "token_requests", "distributors", "usage_logs", "password_requests", "settings", "portal_expenses", "admin_income", "admins"];
    for (const p of paths) {
      const data = await safeGet(p);
      if (data == null) continue;
      const res = await fetch(url + "/" + p + ".json", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) });
      if (!res.ok) console.warn("migrate fail", p, res.status);
    }
    alert("Migrate attempt done. Target rules must allow write.");
  };

  if ($("btnAddExp")) $("btnAddExp").onclick = async () => {
    const title = $("expTitle").value.trim();
    const amount = parseFloat($("expAmount").value) || 0;
    let date = $("expDate").value || new Date().toISOString().slice(0, 10);
    if (!title || !amount) return alert("Title + amount");
    await fbSet("portal_expenses/exp_" + Date.now(), { title, amount, date, createdAt: Date.now() });
    $("expTitle").value = ""; $("expAmount").value = "";
    await loadAll(true);
  };

  function exportCsv(name, rows) {
    try {
      const bom = "\uFEFF"; // Excel UTF-8
      const blob = new Blob([bom + rows], { type: "text/csv;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = name;
      a.style.display = "none";
      document.body.appendChild(a);
      a.click();
      setTimeout(() => { try { document.body.removeChild(a); URL.revokeObjectURL(url); } catch (e) {} }, 500);
    } catch (e) {
      alert("Download fail: " + (e.message || e));
    }
  }
  function downloadUsersCsv() {
    let u = "id,name,mobile,password,tokens,status,address,totalUsed\n";
    Object.entries(allUsers || {}).forEach(([id, x]) => {
      if (!x) return;
      u += [id, x.name, x.mobile, x.password, x.tokens, x.status, x.address, x.totalUsed].map((v) => '"' + String(v ?? "").replace(/"/g, "'") + '"').join(",") + "\n";
    });
    exportCsv("users.csv", u);
  }
  function downloadLogsCsv() {
    let l = "time,retailer,retailerMobile,farmerName,farmerId,cscId,village,taluka,district,state,pincode,mobile,tokensLeft,costCharged,portalUrl,userId,authUid,logId\n";
    Object.entries(allLogs || {}).forEach(([id, x]) => {
      if (!x || !x.timestamp) return;
      l += [new Date(x.timestamp).toISOString(), x.userName, x.userMobile, x.name, x.farmerId, x.cscUserId, x.village, x.taluka, x.district, x.state, x.pincode || x.pin, x.mobile, x.tokensLeft, x.costCharged, x.portalUrl, x.userId, x.authUid, id]
        .map((v) => '"' + String(v == null ? "" : v).replace(/"/g, '""') + '"').join(",") + "\n";
    });
    exportCsv("logs-full.csv", l);
  }
  if ($("btnExportRet")) $("btnExportRet").onclick = downloadUsersCsv;
  if ($("btnExportLogs")) $("btnExportLogs").onclick = downloadLogsCsv;
  if ($("btnExportUsers2")) $("btnExportUsers2").onclick = downloadUsersCsv;
  if ($("btnBackup")) $("btnBackup").onclick = async () => {
    const data = { _exportedAt: Date.now() };
    for (const p of ["users", "token_requests", "distributors", "usage_logs", "password_requests", "settings", "portal_expenses", "admin_income"]) data[p] = await safeGet(p);
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
    a.download = "farmer-id-backup.json";
    a.click();
  };
  if ($("btnExportAll")) $("btnExportAll").onclick = () => { downloadUsersCsv(); downloadLogsCsv(); };
  if ($("btnRestore")) $("btnRestore").onclick = async () => {
    const f = $("restoreFile").files[0];
    if (!f) return alert("JSON file choose karein");
    if (!confirm("RESTORE will OVERWRITE selected nodes. Continue?")) return;
    let data;
    try { data = JSON.parse(await f.text()); } catch (e) { return alert("Invalid JSON"); }
    if (!auth.currentUser) return alert("Admin login required");
    const keys = Object.keys(data).filter((k) => !k.startsWith("_") && data[k] !== undefined);
    let ok = 0, fail = 0;
    for (const k of keys) {
      try {
        // force overwrite: remove then set
        await db.ref(k).set(null);
        await db.ref(k).set(data[k]);
        ok++;
      } catch (e) {
        console.warn("restore fail", k, e);
        fail++;
      }
    }
    alert("Restore done. OK: " + ok + " · Fail: " + fail + (fail ? " (Rules/Auth check)" : ""));
    await loadAll(true);
  };

  function showStatement(id, u) {
    const h = Array.isArray(u.tokenHistory) ? u.tokenHistory.slice() : [];
    h.sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0));
    $("stmtBody").innerHTML = `<p><b>${esc(u.name)}</b> · ${esc(u.mobile)} · Tokens: ${u.tokens || 0}</p>
      <table style="width:100%"><thead><tr><th>Date</th><th>Type</th><th>Qty</th><th>Note</th></tr></thead>
      <tbody>${h.map((x) => `<tr><td>${fmtDate(x.timestamp)}</td><td>${esc(x.type)}</td><td>${x.amount}</td><td>${esc(x.reason || "")}</td></tr>`).join("") || "<tr><td colspan=4>Empty</td></tr>"}</tbody></table>`;
    $("modalStmt").classList.remove("hidden");
  }
  if ($("btnCloseStmt")) $("btnCloseStmt").onclick = () => $("modalStmt").classList.add("hidden");
  if ($("btnPrintStmt")) $("btnPrintStmt").onclick = () => { const w = window.open("", "_blank"); w.document.write($("stmtBody").innerHTML); w.print(); };
  if ($("btnCloseEdit")) $("btnCloseEdit").onclick = () => $("modalEdit").classList.add("hidden");
  if ($("btnSaveEdit")) $("btnSaveEdit").onclick = async () => {
    const id = $("edId").value;
    const rate = $("edRate").value.trim();
    await fbUpdate("users/" + id, {
      name: $("edName").value.trim(), mobile: $("edMobile").value.trim(), password: $("edPass").value,
      address: $("edAddr").value.trim(), tokenCost: rate === "" ? null : parseInt(rate, 10),
      distributorId: $("edDist").value.trim() || null, status: $("edStatus").value, walletRefillDisabled: $("edRefillOff").checked,
        role: ($("edRole") && $("edRole").value) || "retailer"
    });
    $("modalEdit").classList.add("hidden");
    await loadAll(true);
  };
  if ($("btnCloseTokEdit")) $("btnCloseTokEdit").onclick = () => $("modalTokEdit").classList.add("hidden");
  if ($("btnSaveTokEdit")) $("btnSaveTokEdit").onclick = async () => {
    const id = $("teId").value;
    await fbUpdate("token_requests/" + id, {
      amount: parseInt($("teQty").value, 10) || 0,
      totalAmount: parseFloat($("teAmt").value) || 0,
      utr: $("teUtr").value.trim(),
      status: $("teStatus").value
    });
    $("modalTokEdit").classList.add("hidden");
    await loadAll(true);
  };

  document.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-dd]");
    if (btn) {
      e.stopPropagation();
      const dd = btn.closest(".dd");
      document.querySelectorAll(".dd.open").forEach((x) => { if (x !== dd) x.classList.remove("open"); });
      if (dd) dd.classList.toggle("open");
      return;
    }
    if (!e.target.closest(".dd")) document.querySelectorAll(".dd.open").forEach((x) => x.classList.remove("open"));
  });


  function selectedRetailerIds() {
    return Array.from(document.querySelectorAll(".ret-cb:checked")).map((c) => c.dataset.id).filter(Boolean);
  }
  function updateBulkCount() {
    const n = selectedRetailerIds().length;
    if ($("bulkCount")) $("bulkCount").textContent = n ? n + " selected" : "";
  }
  document.addEventListener("change", (e) => {
    if (e.target && (e.target.id === "retSelectAll" || e.target.classList.contains("ret-cb"))) {
      if (e.target.id === "retSelectAll") {
        document.querySelectorAll(".ret-cb").forEach((c) => { c.checked = e.target.checked; });
      }
      updateBulkCount();
    }
  });
  async function bulkUpdate(patch, label) {
    const ids = selectedRetailerIds();
    if (!ids.length) return alert("Pehle retailers select karein");
    if (!confirm(label + " — " + ids.length + " retailers?")) return;
    for (const id of ids) {
      try { await fbUpdate("users/" + id, patch); } catch (e) { console.warn(id, e); }
    }
    alert("Done: " + ids.length);
    await loadAll(true);
  }
  if ($("btnBulkAutoOn")) $("btnBulkAutoOn").onclick = () => bulkUpdate({ autoApprovePayments: true }, "Auto Pay ON");
  if ($("btnBulkAutoOff")) $("btnBulkAutoOff").onclick = () => bulkUpdate({ autoApprovePayments: false }, "Auto Pay OFF");
  if ($("btnBulkRefillOn")) $("btnBulkRefillOn").onclick = () => bulkUpdate({ walletRefillDisabled: false }, "Refill ON");
  if ($("btnBulkRefillOff")) $("btnBulkRefillOff").onclick = () => bulkUpdate({ walletRefillDisabled: true }, "Refill OFF");
  if ($("btnBulkBlock")) $("btnBulkBlock").onclick = () => bulkUpdate({ status: "blocked" }, "Block");
  if ($("btnBulkUnblock")) $("btnBulkUnblock").onclick = () => bulkUpdate({ status: "active" }, "Unblock");
  if ($("btnBulkFinal")) $("btnBulkFinal").onclick = async () => {
    const ids = selectedRetailerIds();
    if (!ids.length) return alert("Pehle retailers select karein");
    if (!confirm("Final Approve " + ids.length + " selected?")) return;
    for (const id of ids) {
      const u = allUsers[id];
      if (!u) continue;
      if (u.status !== "temp_approved" && u.status !== "pending") continue;
      try {
        await fbUpdate("users/" + id, {
          status: "active",
          approvedAt: Date.now(),
          finalApprovedAt: Date.now(),
          awaitingFinalApprove: false
        });
      } catch (e) { console.warn(id, e); }
    }
    alert("Final approve done");
    await loadAll(true);
  };

  try {
    initFirebase();
    auth.onAuthStateChanged(async (user) => {
      if (user) {
        show($("loginPage"), false);
        show($("app"), true);
        setText("adminEmail", (user.email || "") + " · UID: " + (user.uid || ""));
        // Remind if not admin in rules
        try {
          const adm = await safeGet("adminUids/" + user.uid);
          if (adm !== true) {
            console.warn("Add adminUids/" + user.uid + " = true in Firebase Database for full admin access");
            setText("dbStatus", "Set adminUids/" + user.uid + " = true");
            const st = $("dbStatus"); if (st) st.className = "badge err";
          }
        } catch (e) {}
        await loadAll(true);
        try { initLogDates(); } catch (e) {}
        // No auto-refresh — only Refresh button / page reload (saves RTDB downloads)
        if (window._adminPoll) { clearInterval(window._adminPoll); window._adminPoll = null; }
      } else {
        show($("app"), false);
        show($("loginPage"), true);
      }
    });
  } catch (e) {
    const err = $("loginError");
    if (err) { err.textContent = e.message || String(e); show(err, true); }
  }
})();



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


  // freeTokensOnTempApprove in settings save/load if fields exist
  // (settings render elsewhere — patch settings object default)
