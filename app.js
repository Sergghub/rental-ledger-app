/* Rental Ledger for iPhone: a home-screen web app. Reads and writes your private GitHub repository
   directly (same files as the desktop app). The access token stays on this phone only. */
(function () {
  "use strict";
  const RL = window.RL;
  const APP_VERSION = "1.0.0";
  const CFG_KEY = "rl.cfg", TOKEN_KEY = "rl.token";
  const TESSERACT_URL = "https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js";
  const TESSERACT_SRI = "sha384-GJqSu7vueQ9qN0E9yLPb3Wtpd7OrgK8KmYzC8T1IysG1bcvxvIO4qtYR/D3A991F";
  const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const fmt = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const today = () => RL.localISODate();
  const $ = (id) => document.getElementById(id);
  const val = (id) => (($(id) || {}).value || "").trim();

  function loadCfg() {
    let c = {};
    try { c = JSON.parse(localStorage.getItem(CFG_KEY) || "{}"); } catch (e) { c = {}; }
    return { owner: c.owner || "Sergghub", repo: c.repo || "rental-ledger-data", branch: c.branch || "", defaultProperty: c.defaultProperty || "" };
  }
  const saveCfg = (c) => localStorage.setItem(CFG_KEY, JSON.stringify({ owner: c.owner, repo: c.repo, branch: c.branch, defaultProperty: c.defaultProperty }));
  const getToken = () => localStorage.getItem(TOKEN_KEY) || "";

  const S = {
    cfg: loadCfg(), ledger: null, data: null, status: "idle", error: null, errorKind: "",
    tab: "home", page: "", year: new Date().getFullYear(), prop: "", search: "", kind: "all",
    saving: false, sheet: null,
  };

  /* ---------------------------------------------------------------- loading & saving */
  function transport() { return window.RL_TEST_TRANSPORT || RL.fetchTransport; }
  async function connect() {
    const token = getToken();
    if (!token) { S.status = "setup"; render(); return; }
    S.ledger = new RL.GitHubLedger({ ...S.cfg, token, device: "iPhone" }, transport());
    await reload();
  }
  async function reload(quiet) {
    if (!S.ledger) return connect();
    S.status = "loading"; if (!quiet) render();
    try {
      S.data = await S.ledger.load();
      S.status = "ready"; S.error = null; S.errorKind = "";
      const props = S.data.properties.map((p) => p.name);
      if (S.prop && !props.includes(S.prop)) S.prop = "";
    } catch (e) {
      S.status = "error"; S.error = e.message; S.errorKind = e.kind || "error";
    }
    render();
  }
  // Save the whole ledger (GitHub first; nothing is stored on the phone). Returns true when saved.
  async function commit(next, receipts, okMsg) {
    if (S.saving) return false;
    S.saving = true; showSaving(true);
    try {
      S.data = await S.ledger.save(next, receipts || []);
      S.saving = false; showSaving(false);
      toast(okMsg || "Saved to GitHub");
      return true;
    } catch (e) {
      S.saving = false; showSaving(false);
      if (e.kind === "conflict") {
        S.data = S.ledger.data; render();
        alert(e.message + (S.sheet ? "\n\nYour form is still open: check it and tap Save again to add it to the latest copy." : ""));
      } else alert(e.message);
      return false;
    }
  }
  function showSaving(on) {
    document.querySelectorAll("[data-save]").forEach((b) => { b.disabled = on; if (on) { b.dataset.label = b.textContent; b.innerHTML = '<span class="spinner"></span> Saving to GitHub…'; } else if (b.dataset.label) b.textContent = b.dataset.label; });
  }
  let toastTimer;
  function toast(msg, err) {
    $("toast-root").innerHTML = msg ? `<div class="toast${err ? " err" : ""}" role="status">${esc(msg)}</div>` : "";
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { $("toast-root").innerHTML = ""; }, err ? 6000 : 2200);
  }
  const clone = () => JSON.parse(JSON.stringify({ ...S.data, rules: undefined }));

  /* ---------------------------------------------------------------- helpers */
  const props = () => (S.data ? S.data.properties.map((p) => p.name) : []);
  const defaultProp = () => S.cfg.defaultProperty && props().includes(S.cfg.defaultProperty) ? S.cfg.defaultProperty : (props()[0] || "");
  const options = (arr, sel) => arr.map((v) => `<option value="${esc(v)}"${v === sel ? " selected" : ""}>${esc(v)}</option>`).join("");
  const propOptions = (sel) => `<option value=""${!sel ? " selected" : ""}>— No property —</option>` + options(props(), sel);
  const money = (v, cls) => `<span class="${cls || ""}">${fmt.format(v)}</span>`;
  function years() {
    const ys = new Set([new Date().getFullYear()]);
    if (S.data) [...S.data.expenses, ...S.data.income].forEach((r) => ys.add(Number(r.date.slice(0, 4))));
    return [...ys].sort((a, b) => b - a);
  }
  function vendors() {
    const names = new Map();
    Object.values((S.data && S.data.rules.vendors) || {}).forEach((v) => names.set(v.vendor.toLowerCase(), v.vendor));
    (S.data ? S.data.expenses : []).forEach((r) => { if (r.vendor) names.set(r.vendor.toLowerCase(), r.vendor); });
    return [...names.values()].sort((a, b) => a.localeCompare(b));
  }
  function checksCount() {
    if (!S.data) return 0;
    return RL.findDuplicates(S.data).length + RL.missingProperty(S.data).length + RL.depositCandidates(S.data).length;
  }
  function filters(withProp) {
    return `<div class="filters"><select data-change="year" aria-label="Year">${years().map((y) => `<option${y === S.year ? " selected" : ""}>${y}</option>`).join("")}</select>
      ${withProp && props().length ? `<select data-change="prop" aria-label="Property"><option value="">All properties</option>${options(props(), S.prop)}</select>` : ""}</div>`;
  }

  /* ---------------------------------------------------------------- views */
  function setupView() {
    return `<div class="card">
      <h2>Connect to your ledger</h2>
      <p class="muted">Rental Ledger keeps your books in your <b>private</b> GitHub repository, the same one the desktop app uses. Paste the access token you made for this phone. It's saved only on this iPhone and is sent only to GitHub.</p>
      <label class="f">GitHub owner<input id="cfg-owner" autocapitalize="off" autocorrect="off" value="${esc(S.cfg.owner)}"></label>
      <label class="f">Data repository (private)<input id="cfg-repo" autocapitalize="off" autocorrect="off" value="${esc(S.cfg.repo)}"></label>
      <label class="f">Access token<input id="cfg-token" type="password" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="github_pat_…"></label>
      <button class="btn" data-action="connect">Connect</button>
      <p class="muted" style="margin-top:12px">Use a fine-grained token that can only open <b>${esc(S.cfg.repo)}</b>, with <i>Contents: Read and write</i>. You can remove it any time in Settings.</p>
    </div>`;
  }
  function statusView() {
    if (S.status === "loading" && !S.data) return `<div class="center muted"><span class="spinner"></span> Loading your ledger from GitHub…</div>`;
    if (S.status === "error") {
      return `<div class="banner bad"><b>${S.errorKind === "offline" ? "You're offline" : "Can't open the ledger"}</b><br>${esc(S.error)}</div>
        <button class="btn" data-action="reload">Try again</button>
        ${["auth", "notfound", "public"].includes(S.errorKind) ? `<button class="btn secondary" data-action="goto" data-tab="more" data-page="settings">Open Settings</button>` : ""}`;
    }
    return "";
  }

  function chartSVG(months) {
    const W = 360, H = 170, pl = 40, pb = 20, pt = 8;
    const max = Math.max(1, ...months.flatMap((m) => [m.income, m.expenses]));
    const y = (v) => pt + (1 - v / max) * (H - pt - pb);
    const gw = (W - pl) / 12, bw = Math.max(3, gw / 2 - 2);
    const green = getComputedStyle(document.documentElement).getPropertyValue("--green").trim();
    const red = getComputedStyle(document.documentElement).getPropertyValue("--red").trim();
    let s = `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Monthly income and expenses">`;
    for (let i = 0; i <= 2; i++) {
      const v = max * i / 2, yy = y(v);
      s += `<line x1="${pl}" x2="${W}" y1="${yy}" y2="${yy}" stroke="currentColor" stroke-opacity=".12"/><text x="${pl - 4}" y="${yy + 3}" font-size="9" text-anchor="end" fill="currentColor" opacity=".6">${v >= 1000 ? "$" + (v / 1000).toFixed(1) + "k" : "$" + v.toFixed(0)}</text>`;
    }
    months.forEach((m, i) => {
      const x = pl + i * gw + 1;
      s += `<rect x="${x}" y="${y(m.income)}" width="${bw}" height="${Math.max(0.5, H - pb - y(m.income))}" rx="2" fill="${green}"/>`;
      s += `<rect x="${x + bw + 1}" y="${y(m.expenses)}" width="${bw}" height="${Math.max(0.5, H - pb - y(m.expenses))}" rx="2" fill="${red}"/>`;
      s += `<text x="${x + bw}" y="${H - 6}" font-size="9" text-anchor="middle" fill="currentColor" opacity=".6">${MONTHS[i][0]}</text>`;
    });
    return s + `</svg><div class="legend"><span><i style="background:${green}"></i>Income</span><span><i style="background:${red}"></i>Expenses</span></div>`;
  }
  function statementHTML(p) {
    const r = (label, v, note) => `<div class="r"><span>${esc(label)}${note ? `<span class="note">${esc(note)}</span>` : ""}</span><span>${fmt.format(v)}</span></div>`;
    const cats = [...RL.EXPENSE_CATEGORIES.filter((c) => p.expensesByCategory[c]), ...Object.keys(p.expensesByCategory).filter((c) => !RL.EXPENSE_CATEGORIES.includes(c))];
    const note = (c) => c === RL.MILEAGE_LABEL ? `${p.mileage.miles} business miles${p.mileage.missingRate ? ` · ${p.mileage.missingRate} trip(s) need a rate` : ""}` : c === RL.HOME_OFFICE_LABEL ? p.homeOffice.detail : "";
    return `<div class="stmt">
      <div class="sec">Income</div>
      ${Object.keys(p.incomeByType).length ? Object.entries(p.incomeByType).map(([k, v]) => r(k, v, k === RL.DEPOSIT_KEPT_LABEL ? "Deposits you kept this year" : "")).join("") : `<p class="muted">No income in ${p.year}.</p>`}
      <div class="r tot"><span>Total income</span><span class="pos">${fmt.format(p.totalIncome)}</span></div>
      <div class="sec">Expenses</div>
      ${cats.length ? cats.map((c) => r(c, p.expensesByCategory[c], note(c))).join("") : `<p class="muted">No expenses in ${p.year}.</p>`}
      <div class="r tot"><span>Total expenses</span><span class="neg">${fmt.format(p.totalExpenses)}</span></div>
      <div class="r tot" style="font-size:1.05rem"><span>Net income</span><span class="${p.net >= 0 ? "pos" : "neg"}">${fmt.format(p.net)}</span></div>
      ${r(`Security deposits held at end of ${p.year} (liability, not income)`, p.depositsHeld)}
      ${p.property ? `<p class="muted">Home office shows in the All properties view only.</p>` : ""}
    </div>`;
  }
  function homeView() {
    const p = RL.pnl(S.data, S.year, S.prop || null);
    const flow = RL.cashFlowByMonth(S.data, S.year, S.prop || null);
    const coc = S.prop ? RL.cashOnCash(S.data, S.year, S.prop) : RL.cashOnCashAll(S.data, S.year);
    const n = checksCount();
    const exp = Object.entries(p.expensesByCategory).sort((a, b) => b[1] - a[1]);
    const bmax = Math.max(1, ...exp.map((e) => e[1]));
    return `${filters(true)}
      ${n ? `<button class="banner" style="width:100%;text-align:left;border:none;font:inherit;color:inherit" data-action="goto" data-tab="more" data-page="checks">⚠️ <b>${n} thing${n === 1 ? "" : "s"} to check</b> — possible duplicates, missing property, or deposits recorded as income. Tap to review.</button>` : ""}
      <div class="kpis">
        <div class="kpi"><div class="l">Income</div><div class="v pos">${fmt.format(p.totalIncome)}</div></div>
        <div class="kpi"><div class="l">Expenses</div><div class="v neg">${fmt.format(p.totalExpenses)}</div></div>
        <div class="kpi"><div class="l">Net (P&amp;L)</div><div class="v">${fmt.format(p.net)}</div></div>
        <div class="kpi"><div class="l">Cash-on-cash</div><div class="v">${coc.cashOnCash == null ? `<span class="muted" style="font-size:.8rem">Add cash invested on desktop</span>` : coc.cashOnCash.toFixed(1) + "%"}</div></div>
      </div>
      <div class="card"><h2>Monthly cash flow · ${S.year}</h2>${chartSVG(flow)}
        <p class="muted">Cash only. Net cash flow ${fmt.format(coc.netCashFlow)}${coc.debtService ? ` after ${fmt.format(coc.debtService)} of mortgage payments` : ""}.</p></div>
      <div class="card"><h2>P&amp;L · ${esc(S.prop || "All properties")} · ${S.year}</h2>${statementHTML(p)}</div>
      ${exp.length ? `<div class="card"><h2>Expenses by category</h2><div class="bars">${exp.map(([k, v]) => `<div class="b"><span>${esc(k)}</span><span>${fmt.format(v)}</span><span class="track"><span class="fill" style="width:${(v / bmax * 100).toFixed(1)}%"></span></span></div>`).join("")}</div></div>` : ""}
      <p class="muted" style="text-align:center">Depreciation, property-tax estimates and the tax package are on the desktop app.</p>`;
  }

  function activityView() {
    const q = S.search.toLowerCase();
    let rows = [
      ...(S.kind !== "income" ? S.data.expenses.map((r) => ({ ...r, kind: "expense" })) : []),
      ...(S.kind !== "expense" ? S.data.income.map((r) => ({ ...r, kind: "income" })) : []),
    ];
    if (S.prop) rows = rows.filter((r) => r.property === S.prop);
    if (q) rows = rows.filter((r) => [r.date, r.vendor, r.type, r.category, r.property, r.notes, r.amount.toFixed(2), String(r.amount)].join(" ").toLowerCase().includes(q));
    else rows = rows.filter((r) => r.date.startsWith(String(S.year)));
    rows.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
    const shown = rows.slice(0, 300);
    let html = "", month = "";
    for (const r of shown) {
      const m = r.date.slice(0, 7);
      if (m !== month) { if (month) html += "</div>"; month = m; html += `<div class="group">${MONTHS[Number(m.slice(5)) - 1]} ${m.slice(0, 4)}</div><div class="list">`; }
      html += `<button class="item" data-action="edit-tx" data-kind="${r.kind}" data-id="${esc(r.id)}">
        <div class="main"><div class="t">${esc(r.kind === "expense" ? (r.vendor || r.category) : r.type)}${r.attachments && r.attachments.length ? " 📎" : ""}</div>
        <div class="s">${esc([r.date.slice(5), r.kind === "expense" ? r.category : (r.period && r.period !== r.date.slice(0, 7) ? `for ${r.period}` : ""), r.property || "No property", r.notes].filter(Boolean).join(" · "))}</div></div>
        <div class="amt ${r.kind === "expense" ? "neg" : "pos"}">${r.kind === "expense" ? "−" : "+"}${fmt.format(r.amount)}</div></button>`;
    }
    if (month) html += "</div>";
    return `<input type="search" id="search" placeholder="Search vendor, notes, amount…" value="${esc(S.search)}" data-input="search" autocomplete="off">
      <div class="chips" style="margin-top:8px">${[["all", "All"], ["expense", "Expenses"], ["income", "Income"]].map(([k, l]) => `<button class="chip${S.kind === k ? " on" : ""}" data-action="kind" data-kind="${k}">${l}</button>`).join("")}</div>
      ${q ? `<p class="muted">${rows.length} match${rows.length === 1 ? "" : "es"} in all years.</p>` : filters(true)}
      ${shown.length ? html : `<div class="center muted">Nothing here yet.</div>`}
      ${rows.length > shown.length ? `<p class="muted">Showing the newest 300. Search to narrow it down.</p>` : ""}`;
  }

  const STATUS_LABEL = { paid: "Paid", late: "Late", partial: "Part", unpaid: "Unpaid", due: "Due", none: "" };
  function rentView() {
    const roll = RL.rentRoll(S.data, S.year).filter((r) => !S.prop || r.lease.property === S.prop);
    let expected = 0, paid = 0;
    roll.forEach((r) => r.cells.forEach((c) => { expected += c.expected; paid += c.paid; }));
    return `${filters(true)}
      ${roll.length ? roll.map((r) => `<div class="card">
        <div class="row"><div style="flex:1"><b>${esc(r.lease.tenants || "Tenant")}</b><div class="muted">${esc(r.lease.property)} · ${fmt.format(r.lease.rent)}/mo · due day ${r.lease.dueDay}</div></div>
        <button class="linkbtn" data-action="edit-lease" data-id="${esc(r.lease.id)}">Edit</button></div>
        <div class="rr">${r.cells.map((c, i) => `<button class="m ${c.status}" ${c.status === "none" ? "disabled" : `data-action="rent-cell" data-lease="${esc(r.lease.id)}" data-month="${c.month}"`}>${MONTHS[i]}<small>${STATUS_LABEL[c.status]}</small></button>`).join("")}</div>
      </div>`).join("") : `<div class="card muted">No leases active in ${S.year}. Add one so you can track rent.</div>`}
      ${roll.length ? `<div class="legend">${["paid", "late", "partial", "unpaid", "due"].map((s) => `<span><i class="m ${s}" style="padding:0"></i>${{ paid: "Paid", late: "Paid late", partial: "Partial", unpaid: "Unpaid", due: "Due" }[s]}</span>`).join("")}</div>
      <p class="muted">Tap a month to mark it paid. Collected ${fmt.format(paid)} of ${fmt.format(expected)} scheduled in ${S.year}. "Late" means paid more than ${RL.LATE_GRACE_DAYS} days after the due day.</p>` : ""}
      <button class="btn secondary" data-action="new-lease">+ Add tenant / lease</button>`;
  }

  function moreView() {
    if (S.page === "mileage") return mileageView();
    if (S.page === "deposits") return depositsView();
    if (S.page === "checks") return checksView();
    if (S.page === "settings") return settingsView();
    const n = checksCount();
    const item = (page, icon, t, s) => `<button class="item" data-action="goto" data-tab="more" data-page="${page}"><span style="font-size:1.4rem">${icon}</span><div class="main"><div class="t">${t}</div><div class="s">${s}</div></div><span class="muted">›</span></button>`;
    return `<div class="list" style="margin-top:12px">
      ${item("mileage", "🚗", "Mileage log", "Trips and the IRS mileage deduction")}
      ${item("deposits", "🔐", "Security deposits", "Held, refunded or kept")}
      ${item("checks", "✅", `Data checks${n ? ` <span class="badge">${n}</span>` : ""}`, "Duplicates and missing property")}
      ${item("settings", "⚙️", "Settings", "GitHub connection, token, default property")}
    </div>`;
  }
  const back = () => `<button class="linkbtn" data-action="goto" data-tab="more" data-page="" style="padding-left:0">‹ More</button>`;

  function mileageView() {
    const m = RL.mileageSummary(S.data, S.year, S.prop || null);
    const rates = S.data.taxSettings.mileageRates.filter((r) => r.from.startsWith(String(S.year)));
    return `${back()}${filters(true)}
      <div class="kpis"><div class="kpi"><div class="l">Business miles</div><div class="v">${m.miles.toLocaleString()}</div></div>
      <div class="kpi"><div class="l">Deduction</div><div class="v">${fmt.format(m.deduction)}</div></div></div>
      <p class="muted">IRS rate${rates.length > 1 ? "s" : ""} for ${S.year}: ${rates.length ? rates.map((r) => `${r.rate === "" ? "set rate" : "$" + r.rate + "/mi"} from ${r.from.slice(5)}`).join(", ") : "<b>set rate</b> (add it in the desktop app's Settings)"}.${m.missingRate ? ` ${m.missingRate} trip(s) have no rate yet.` : ""}</p>
      <button class="btn" data-action="new-trip">+ Log a trip</button>
      ${m.trips.length ? `<div class="list" style="margin-top:12px">${[...m.trips].reverse().map((t) => `<button class="item" data-action="edit-trip" data-id="${esc(t.id)}">
        <div class="main"><div class="t">${esc(t.purpose || "Trip")}</div><div class="s">${esc([t.date.slice(5), t.property, [t.from, t.to].filter(Boolean).join(" → "), `${t.totalMiles} mi${t.roundTrip ? " round trip" : ""}`].filter(Boolean).join(" · "))}</div></div>
        <div class="amt">${t.deduction == null ? "set rate" : fmt.format(t.deduction)}</div></button>`).join("")}</div>` : `<p class="center muted">No trips in ${S.year}.</p>`}`;
  }

  function depositsView() {
    const rows = S.data.deposits.filter((d) => !S.prop || d.property === S.prop).sort((a, b) => (a.received < b.received ? 1 : -1));
    const cands = RL.depositCandidates(S.data);
    return `${back()}${filters(true)}
      <div class="kpis"><div class="kpi"><div class="l">Held now (liability)</div><div class="v">${fmt.format(RL.depositsHeld(S.data, S.prop || null))}</div></div>
      <div class="kpi"><div class="l">Kept in ${S.year} (income)</div><div class="v pos">${fmt.format(RL.depositsKeptInYear(S.data, S.year, S.prop || null))}</div></div></div>
      ${cands.length ? `<div class="banner">${cands.length} income row${cands.length === 1 ? "" : "s"} mention "deposit". <button class="linkbtn" data-action="goto" data-tab="more" data-page="checks">Review</button></div>` : ""}
      <button class="btn" data-action="new-deposit">+ Record a deposit</button>
      ${rows.length ? `<div class="list" style="margin-top:12px">${rows.map((d) => `<button class="item" data-action="edit-deposit" data-id="${esc(d.id)}">
        <div class="main"><div class="t">${esc(d.tenant || "Deposit")}</div><div class="s">${esc([d.received, d.property, d.status + (d.status === "partially kept" ? ` (${fmt.format(d.kept)} kept)` : ""), d.resolved ? "on " + d.resolved : ""].filter(Boolean).join(" · "))}</div></div>
        <div class="amt">${fmt.format(d.amount)}</div></button>`).join("")}</div>` : `<p class="center muted">No deposits recorded.</p>`}
      <p class="muted">Held deposits aren't income — they're money you owe back. Kept amounts count as income in the year you keep them.</p>`;
  }

  function checksView() {
    const dups = RL.findDuplicates(S.data), miss = RL.missingProperty(S.data), cands = RL.depositCandidates(S.data);
    const row = (r, kind) => `<button class="item" data-action="edit-tx" data-kind="${kind}" data-id="${esc(r.id)}"><div class="main"><div class="t">${esc(kind === "expense" ? (r.vendor || r.category) : r.type)}</div><div class="s">${esc([r.date, kind, r.property || "no property", r.notes].filter(Boolean).join(" · "))}</div></div><div class="amt">${fmt.format(r.amount)}</div></button>`;
    return `${back()}
      <p class="muted">Worth a second look. Nothing changes unless you edit it. Tap a row to fix or delete it.</p>
      <div class="group">Possible duplicates (${dups.length})</div>
      ${dups.length ? dups.map((g) => `<div class="list">${g.rows.map((r) => row(r, g.kind)).join("")}</div>`).join("") : `<p class="muted">None found.</p>`}
      <div class="group">No property (${miss.length})</div>
      ${miss.length ? `<div class="list">${miss.map((r) => row(r, r.kind)).join("")}</div>` : `<p class="muted">Every row has a property.</p>`}
      <div class="group">Income that looks like a security deposit (${cands.length})</div>
      ${cands.length ? `<div class="list">${cands.map((r) => `<div class="item"><div class="main"><div class="t">${esc(r.type)} · ${fmt.format(r.amount)}</div><div class="s">${esc([r.date, r.property, r.notes].join(" · "))}</div></div><button class="btn small" data-action="convert-deposit" data-id="${esc(r.id)}">Move to deposits</button></div>`).join("")}</div>` : `<p class="muted">None.</p>`}`;
  }

  function settingsView() {
    const hasToken = !!getToken();
    return `${back()}
      <div class="card"><h2>GitHub</h2>
        <label class="f">Owner<input id="cfg-owner" autocapitalize="off" autocorrect="off" value="${esc(S.cfg.owner)}"></label>
        <label class="f">Data repository (private)<input id="cfg-repo" autocapitalize="off" autocorrect="off" value="${esc(S.cfg.repo)}"></label>
        <label class="f">Branch (optional)<input id="cfg-branch" autocapitalize="off" autocorrect="off" placeholder="Leave blank" value="${esc(S.cfg.branch)}"></label>
        <label class="f">Access token<input id="cfg-token" type="password" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="${hasToken ? "Saved on this iPhone — leave blank to keep it" : "github_pat_…"}"></label>
        <button class="btn" data-action="connect">Save &amp; reload</button>
        ${hasToken ? `<button class="btn danger" data-action="forget-token">Remove the token from this iPhone</button>` : ""}
        <p class="muted" style="margin-top:10px">The token is kept only in this iPhone's storage for this app and is sent only to api.github.com. It is never put in any repository.</p>
      </div>
      <div class="card"><h2>New entries</h2>
        <label class="f">Default property<select id="cfg-prop">${propOptions(S.cfg.defaultProperty)}</select></label>
        <button class="btn secondary" data-action="save-prefs">Save</button>
      </div>
      <p class="muted" style="text-align:center">Rental Ledger for iPhone ${APP_VERSION} · ${S.data ? `${S.data.expenses.length + S.data.income.length} transactions loaded` : ""}</p>`;
  }

  /* ---------------------------------------------------------------- sheets (forms) */
  function openSheet(sheet) { S.sheet = sheet; renderSheet(); }
  function closeSheet() { S.sheet = null; pending = []; renderSheet(); }
  function renderSheet() {
    const s = S.sheet;
    if (!s) { $("sheet-root").innerHTML = ""; return; }
    $("sheet-root").innerHTML = `<div class="sheet-back" data-action="sheet-back"><div class="sheet" role="dialog" aria-modal="true">
      <div class="sheet-head"><button class="linkbtn" data-action="close-sheet">Cancel</button><h2>${esc(s.title)}</h2><span style="width:56px"></span></div>
      ${s.body()}</div></div>`;
    if (s.after) s.after();
  }

  // pending receipt photos for the form being edited: [{path, bytes, url}]
  let pending = [];
  function txForm(kind, rec) {
    const isNew = !rec;
    const r = rec || { date: today(), property: defaultProp(), category: "Supplies", type: "Rent" };
    pending = [];
    let catTouched = !isNew;
    openSheet({
      title: isNew ? (kind === "expense" ? "New expense" : "New income") : (kind === "expense" ? "Edit expense" : "Edit income"),
      body: () => `
        ${isNew ? `<div class="seg"><button class="${kind === "expense" ? "on" : ""}" data-action="switch-kind" data-kind="expense">Expense</button><button class="${kind === "income" ? "on" : ""}" data-action="switch-kind" data-kind="income">Income</button></div>` : ""}
        <label class="f">Amount<input id="tx-amount" class="amount-input" inputmode="decimal" placeholder="$0.00" value="${r.amount ? r.amount.toFixed(2) : ""}"></label>
        <label class="f">Date<input id="tx-date" type="date" value="${esc(r.date)}"></label>
        ${kind === "expense" ? `
          <label class="f">Vendor<input id="tx-vendor" list="vendor-list" autocomplete="off" value="${esc(r.vendor || "")}"></label>
          <datalist id="vendor-list">${vendors().map((v) => `<option value="${esc(v)}">`).join("")}</datalist>
          <label class="f">Category <span id="cat-hint" style="text-transform:none;font-weight:400"></span><select id="tx-category">${options(RL.EXPENSE_CATEGORIES, r.category)}</select></label>`
        : `<label class="f">Type<select id="tx-type">${options(RL.INCOME_TYPES, r.type)}</select></label>
          <label class="f" id="period-wrap">Rent for month<input id="tx-period" type="month" value="${esc(r.period || (r.date || today()).slice(0, 7))}"></label>`}
        <label class="f">Property<select id="tx-property">${propOptions(r.property)}</select></label>
        <label class="f">Notes<input id="tx-notes" value="${esc(r.notes || "")}"></label>
        ${kind === "expense" ? `<label class="f">Receipt</label>
          <div class="thumbs" id="thumbs">${thumbsHTML(r)}</div>
          <div class="camrow"><label>📷 Take photo<input class="vh" type="file" accept="image/*" capture="environment" data-file="receipt"></label>
            <label>🖼️ Choose photo<input class="vh" type="file" accept="image/*" data-file="receipt"></label></div>
          <button class="btn secondary" id="ocr-btn" data-action="ocr" style="display:none">🔍 Read the receipt (fills amount, date, vendor)</button>
          <p class="muted" id="ocr-status"></p>` : ""}
        <button class="btn" data-save data-action="save-tx" data-kind="${kind}" data-id="${esc(r.id || "")}">${isNew ? "Save" : "Save changes"}</button>
        ${isNew ? "" : `<button class="btn danger" data-action="delete-tx" data-kind="${kind}" data-id="${esc(r.id)}">Delete</button>`}`,
      after: () => {
        const v = $("tx-vendor"), c = $("tx-category");
        if (v) {
          const suggest = () => {
            if (catTouched || !v.value.trim()) return;
            const [cat, why] = RL.suggestCategory(v.value, "", S.data.rules);
            if (why !== "none") { c.value = cat; $("cat-hint").textContent = why === "learned" ? "· from your past choices" : "· suggested"; }
          };
          v.addEventListener("input", suggest);
          v.addEventListener("change", suggest);
          c.addEventListener("change", () => { catTouched = true; $("cat-hint").textContent = ""; });
        }
        const t = $("tx-type");
        if (t) { const sync = () => { $("period-wrap").style.display = t.value === "Rent" ? "" : "none"; }; t.addEventListener("change", sync); sync(); }
        if (isNew) setTimeout(() => { const a = $("tx-amount"); if (a && !a.value) a.focus(); }, 50);
      },
      kind, rec: r, isNew,
    });
  }
  function thumbsHTML(r) {
    const saved = (r.attachments || []).filter((a) => !(S.sheet && S.sheet.removed && S.sheet.removed.includes(a.path)));
    return saved.map((a) => `<button class="thumb" data-action="view-receipt" data-path="${esc(a.path)}"><span class="lbl">📎 ${esc(a.name)}</span><span class="x" data-action="remove-att" data-path="${esc(a.path)}">✕</span></button>`).join("") +
      pending.map((p, i) => `<div class="thumb"><img src="${p.url}" alt="receipt"><button class="x" data-action="remove-pending" data-idx="${i}">✕</button></div>`).join("");
  }
  function refreshThumbs() {
    const el = $("thumbs");
    if (el && S.sheet) el.innerHTML = thumbsHTML(S.sheet.rec);
    const b = $("ocr-btn");
    if (b) b.style.display = pending.length ? "" : "none";
  }

  async function compressImage(file) {
    const url = URL.createObjectURL(file);
    try {
      const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error("That photo couldn't be read.")); i.src = url; });
      const max = 1600, scale = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement("canvas");
      c.width = Math.round(img.naturalWidth * scale); c.height = Math.round(img.naturalHeight * scale);
      const ctx = c.getContext("2d");
      ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, c.width, c.height);
      ctx.drawImage(img, 0, 0, c.width, c.height);
      const blob = await new Promise((res) => c.toBlob(res, "image/jpeg", 0.72));
      return { bytes: new Uint8Array(await blob.arrayBuffer()), url: URL.createObjectURL(blob), canvas: c };
    } finally { URL.revokeObjectURL(url); }
  }
  async function addReceiptFile(file) {
    if (!file) return;
    try {
      const out = await compressImage(file);
      pending.push(out);
      refreshThumbs();
      toast(`Photo ready (${Math.round(out.bytes.length / 1024)} KB). It uploads when you save.`);
    } catch (e) { toast(e.message, true); }
  }

  let tessPromise = null;
  function loadTesseract() {
    if (window.Tesseract) return Promise.resolve(window.Tesseract);
    if (!tessPromise) {
      tessPromise = new Promise((res, rej) => {
        const s = document.createElement("script");
        s.src = TESSERACT_URL; s.integrity = TESSERACT_SRI; s.crossOrigin = "anonymous";
        s.onload = () => res(window.Tesseract);
        s.onerror = () => { tessPromise = null; rej(new Error("Couldn't download the text reader. Check your connection, or type the details in.")); };
        document.head.appendChild(s);
      });
    }
    return tessPromise;
  }
  async function runOCR() {
    const p = pending[pending.length - 1];
    if (!p) return;
    const st = $("ocr-status");
    const say = (m) => { if (st) st.textContent = m; };
    try {
      say("Downloading the text reader (first time only, about 5 MB)…");
      const T = await loadTesseract();
      const worker = await T.createWorker("eng", 1, { logger: (m) => { if (m.status === "recognizing text") say(`Reading… ${Math.round((m.progress || 0) * 100)}%`); } });
      const { data } = await worker.recognize(p.canvas);
      await worker.terminate();
      const d = RL.parseReceipt(data.text, vendors(), S.data.rules, today());
      const filled = [];
      if (d.amount && !val("tx-amount")) { $("tx-amount").value = d.amount.toFixed(2); filled.push("amount"); }
      if (d.date) { $("tx-date").value = d.date; filled.push("date"); }
      if (d.vendor && !val("tx-vendor")) { $("tx-vendor").value = d.vendor; filled.push("vendor"); }
      if (d.vendor && d.categoryReason !== "none") { $("tx-category").value = d.category; filled.push("category"); }
      say(filled.length ? `Filled in ${filled.join(", ")}. Please check them before saving.` : "Couldn't find the details on this photo. Please type them in (the desktop app can rescan it later).");
    } catch (e) {
      say(e.message || "The text reader didn't work on this phone. Please type the details in.");
    }
  }

  async function saveTx(kind, id) {
    const amount = Number(val("tx-amount").replace(/[$,\s]/g, ""));
    const date = val("tx-date");
    if (!date || !(amount > 0)) { alert("Enter an amount above zero and a date."); return; }
    const data = clone();
    const old = id ? (kind === "expense" ? data.expenses : data.income).find((r) => r.id === id) : null;
    const rec = { ...(old || {}), id: id || RL.newId(), date, amount, property: val("tx-property"), notes: val("tx-notes") };
    let receipts = [];
    if (kind === "expense") {
      rec.vendor = val("tx-vendor"); rec.category = val("tx-category");
      const removed = (S.sheet && S.sheet.removed) || [];
      receipts = pending.map((p) => ({ path: RL.receiptPathFor(date, rec.vendor || "receipt"), bytes: p.bytes }));
      rec.attachments = [...(rec.attachments || []).filter((a) => !removed.includes(a.path)), ...receipts.map((r) => ({ path: r.path }))];
      if (!old) rec.source = "phone";
    } else {
      rec.type = val("tx-type");
      rec.period = rec.type === "Rent" ? val("tx-period") : "";
    }
    const warnings = RL.checkEntry(S.data, kind, rec, id || "");
    if (warnings.length && !confirm(warnings.join("\n\n") + "\n\nSave anyway?")) return;
    if (kind === "expense") data.expenses = old ? data.expenses.map((r) => (r.id === id ? rec : r)) : [rec, ...data.expenses];
    else data.income = old ? data.income.map((r) => (r.id === id ? rec : r)) : [rec, ...data.income];
    if (await commit(data, receipts, `${kind === "expense" ? "Expense" : "Income"} saved — ${fmt.format(amount)}`)) { closeSheet(); render(); }
  }
  async function deleteRow(listKey, id, what) {
    if (!confirm(`Delete this ${what}?`)) return;
    const data = clone();
    data[listKey] = data[listKey].filter((r) => r.id !== id);
    if (listKey === "deposits") data.leases = data.leases.map((l) => (l.depositId === id ? { ...l, depositId: "" } : l));
    if (listKey === "leases") data.deposits = data.deposits.map((d) => (d.leaseId === id ? { ...d, leaseId: "" } : d));
    if (await commit(data, [], "Deleted")) { closeSheet(); render(); }
  }

  function rentCell(leaseId, month) {
    const roll = RL.rentRoll(S.data, Number(month.slice(0, 4)));
    const row = roll.find((r) => r.lease.id === leaseId);
    const cell = row.cells.find((c) => c.month === month);
    const lease = row.lease;
    const mi = Number(month.slice(5)) - 1;
    const owed = Math.max(0, cell.expected - cell.paid);
    const recv = S.data.income.filter((r) => cell.rows.includes(r.id));
    openSheet({
      title: `Rent · ${MONTHS[mi]} ${month.slice(0, 4)}`,
      body: () => `<p class="muted">${esc(lease.tenants || "Tenant")} · ${esc(lease.property)} · due ${esc(cell.due)}</p>
        ${recv.length ? `<div class="list">${recv.map((r) => `<button class="item" data-action="edit-tx" data-kind="income" data-id="${esc(r.id)}"><div class="main"><div class="t">Received ${esc(r.date)}</div><div class="s">${esc(r.notes)}</div></div><div class="amt pos">${fmt.format(r.amount)}</div></button>`).join("")}</div>` : ""}
        ${owed > 0 ? `<label class="f">Amount received<input id="pay-amount" class="amount-input" inputmode="decimal" value="${owed.toFixed(2)}"></label>
          <label class="f">Date received<input id="pay-date" type="date" value="${month < today().slice(0, 7) ? cell.due : today()}"></label>
          <label class="f">Notes<input id="pay-notes" value="${esc(`Rent ${MONTHS[mi]} ${month.slice(0, 4)}${lease.tenants ? " — " + lease.tenants : ""}`)}"></label>
          <button class="btn" data-save data-action="save-payment" data-lease="${esc(leaseId)}" data-month="${month}">Mark paid</button>` : `<p class="banner">Paid in full${cell.status === "late" ? " (late)" : ""}.</p>`}`,
    });
  }
  async function savePayment(leaseId, month) {
    const lease = S.data.leases.find((l) => l.id === leaseId);
    const amount = Number(val("pay-amount").replace(/[$,\s]/g, ""));
    const rec = { id: RL.newId(), date: val("pay-date"), amount, type: "Rent", property: lease.property, notes: val("pay-notes"), period: month };
    if (!rec.date || !(amount > 0)) { alert("Enter the amount and date."); return; }
    const w = RL.checkEntry(S.data, "income", rec, "");
    if (w.length && !confirm(w.join("\n\n") + "\n\nSave anyway?")) return;
    const data = clone();
    data.income = [rec, ...data.income];
    if (await commit(data, [], `Rent recorded — ${fmt.format(amount)}`)) { closeSheet(); render(); }
  }

  // Generic small forms for leases, trips and deposits.
  function recordForm(cfg) {
    const r = cfg.rec || cfg.defaults;
    openSheet({
      title: cfg.title,
      body: () => cfg.fields.map((f) => {
        const v = r[f.key] ?? "";
        if (f.type === "select") return `<label class="f">${f.label}<select id="rf-${f.key}">${f.options().map(([ov, ol]) => `<option value="${esc(ov)}"${String(ov) === String(v) ? " selected" : ""}>${esc(ol)}</option>`).join("")}</select></label>`;
        if (f.type === "check") return `<label class="check"><input type="checkbox" id="rf-${f.key}"${v ? " checked" : ""}> ${f.label}</label>`;
        return `<label class="f">${f.label}<input id="rf-${f.key}" type="${f.type || "text"}"${f.mode ? ` inputmode="${f.mode}"` : ""} value="${esc(v)}" placeholder="${esc(f.placeholder || "")}"></label>`;
      }).join("") + `<button class="btn" data-save data-action="save-record">${cfg.rec ? "Save changes" : "Save"}</button>
        ${cfg.rec ? `<button class="btn danger" data-action="delete-record">Delete</button>` : ""}
        ${cfg.note ? `<p class="muted">${cfg.note}</p>` : ""}`,
      save: async () => {
        const out = { ...(cfg.rec || {}), id: (cfg.rec && cfg.rec.id) || RL.newId() };
        cfg.fields.forEach((f) => { const el = $("rf-" + f.key); out[f.key] = f.type === "check" ? el.checked : el.value.trim(); });
        try { cfg.clean(out); } catch (e) { alert(e.message); return; }
        const data = clone();
        data[cfg.list] = cfg.rec ? data[cfg.list].map((x) => (x.id === out.id ? out : x)) : [out, ...data[cfg.list]];
        if (cfg.link) cfg.link(data, out);
        if (await commit(data, [], cfg.saved)) { closeSheet(); render(); }
      },
      del: () => deleteRow(cfg.list, cfg.rec.id, cfg.what),
    });
  }
  const propField = { key: "property", label: "Property", type: "select", options: () => [["", "— No property —"], ...props().map((p) => [p, p])] };
  function leaseForm(rec) {
    recordForm({ title: rec ? "Edit lease" : "New lease", list: "leases", what: "lease", rec, saved: "Lease saved", clean: RL.cleanLease,
      defaults: { property: defaultProp(), dueDay: 1, start: today().slice(0, 8) + "01" },
      fields: [propField, { key: "tenants", label: "Tenant name(s)" }, { key: "start", label: "Lease start", type: "date" },
        { key: "end", label: "Lease end (blank = month-to-month)", type: "date" }, { key: "rent", label: "Monthly rent", mode: "decimal" },
        { key: "dueDay", label: "Rent due day", type: "number", mode: "numeric" },
        { key: "depositId", label: "Security deposit", type: "select", options: () => [["", "—"], ...S.data.deposits.map((d) => [d.id, `${d.tenant || "Deposit"} · ${fmt.format(d.amount)} (${d.status})`])] }],
      link: (data, l) => { if (l.depositId) data.deposits = data.deposits.map((d) => (d.id === l.depositId ? { ...d, leaseId: l.id } : d)); } });
  }
  function tripForm(rec) {
    recordForm({ title: rec ? "Edit trip" : "Log a trip", list: "trips", what: "trip", rec, saved: "Trip saved", clean: RL.cleanTrip,
      defaults: { date: today(), property: defaultProp(), from: "Home", roundTrip: true },
      fields: [{ key: "date", label: "Date", type: "date" }, propField, { key: "purpose", label: "Purpose", placeholder: "Repair, showing, supplies run" },
        { key: "from", label: "From" }, { key: "to", label: "To" }, { key: "miles", label: "Miles (one way if round trip)", mode: "decimal" },
        { key: "roundTrip", label: "Round trip (miles are doubled)", type: "check" }],
      note: "Uses the IRS standard mileage rate for the trip's date. If you use the mileage rate, don't also enter gas or car repairs." });
  }
  function depositForm(rec) {
    recordForm({ title: rec ? "Edit deposit" : "New deposit", list: "deposits", what: "deposit record", rec, saved: "Deposit saved", clean: RL.cleanDeposit,
      defaults: { received: today(), property: defaultProp(), status: "held" },
      fields: [{ key: "received", label: "Received", type: "date" }, { key: "amount", label: "Amount", mode: "decimal" }, { key: "tenant", label: "Tenant" }, propField,
        { key: "status", label: "Status", type: "select", options: () => RL.DEPOSIT_STATUSES.map((s) => [s, s]) },
        { key: "resolved", label: "Refunded / kept on", type: "date" }, { key: "kept", label: "Kept amount (if partially kept)", mode: "decimal" },
        { key: "deductions", label: "Deductions (what was kept and why)" }, { key: "notes", label: "Notes" }],
      note: "Held deposits are a liability, not income. When you keep some or all of it, the kept amount becomes income." });
  }
  async function convertDeposit(id) {
    const r = S.data.income.find((x) => x.id === id);
    const tenant = prompt(`Move ${fmt.format(r.amount)} (${r.date}) out of income and into security deposits as "held"?\n\nTenant name (optional):`, "");
    if (tenant === null) return;
    const data = RL.convertIncomeToDeposits(clone(), [{ incomeId: id, tenant: tenant.trim(), status: "held" }]);
    if (await commit(data, [], "Moved to deposits")) render();
  }
  async function viewReceipt(path) {
    openSheet({ title: "Receipt", body: () => `<p class="muted" id="rcpt-status"><span class="spinner"></span> Downloading from GitHub…</p><div id="rcpt"></div>` });
    try {
      const bytes = await S.ledger.receiptBytes(path);
      const type = /\.pdf$/i.test(path) ? "application/pdf" : /\.png$/i.test(path) ? "image/png" : "image/jpeg";
      const url = URL.createObjectURL(new Blob([bytes], { type }));
      $("rcpt-status").textContent = path.split("/").pop();
      $("rcpt").innerHTML = type === "application/pdf" ? `<a class="btn" href="${url}" target="_blank" rel="noopener">Open PDF</a>` : `<img class="full" src="${url}" alt="receipt">`;
    } catch (e) { $("rcpt-status").textContent = e.message; }
  }

  /* ---------------------------------------------------------------- main render */
  const TABS = [["home", "🏠", "Home"], ["activity", "🧾", "Activity"], ["add", "+", "Add"], ["rent", "🗓️", "Rent"], ["more", "☰", "More"]];
  function render() {
    const ready = S.status === "ready" && S.data;
    const title = { home: "Rental Ledger", activity: "Activity", rent: "Rent roll", more: { mileage: "Mileage", deposits: "Deposits", checks: "Data checks", settings: "Settings" }[S.page] || "More" }[S.tab] || "Rental Ledger";
    let body;
    if (S.status === "setup") body = setupView();
    else if (!ready && !(S.tab === "more" && S.page === "settings")) body = statusView();
    else if (S.tab === "more" && S.page === "settings") body = settingsView();
    else body = S.tab === "home" ? homeView() : S.tab === "activity" ? activityView() : S.tab === "rent" ? rentView() : moreView();
    const pill = !navigator.onLine ? `<span class="pill bad">Offline</span>` : S.status === "loading" ? `<span class="pill"><span class="spinner"></span></span>` : S.status === "ready" ? `<span class="pill ok">Live from GitHub</span>` : S.status === "error" ? `<span class="pill bad">Not loaded</span>` : "";
    const active = document.activeElement && document.activeElement.id === "search";
    $("app").innerHTML = `<header class="top"><h1>${esc(title)}</h1>${pill}${S.status !== "setup" ? `<button class="iconbtn" data-action="reload" aria-label="Reload from GitHub">⟳</button>` : ""}</header>
      <main>${!navigator.onLine && ready ? `<div class="banner bad">You're offline. You're looking at what was loaded earlier; you can't save until you're back online.</div>` : ""}${body}</main>
      ${S.status === "setup" ? "" : `<nav class="tabs">${TABS.map(([k, ic, l]) => `<button class="${k === "add" ? "add" : ""}${S.tab === k ? " on" : ""}" data-action="tab" data-tab="${k}"><span class="ic">${ic}</span>${l}</button>`).join("")}</nav>`}`;
    if (active) { const s = $("search"); s.focus(); s.setSelectionRange(s.value.length, s.value.length); }
  }

  /* ---------------------------------------------------------------- events */
  document.addEventListener("click", (e) => {
    const el = e.target.closest("[data-action]");
    if (!el) return;
    const a = el.dataset.action;
    if (a === "sheet-back") { if (e.target === el) closeSheet(); return; }
    if (a === "remove-att") {
      e.stopPropagation();
      if (!confirm("Remove this receipt from the expense? (It's removed from GitHub when you save.)")) return;
      S.sheet.removed = [...(S.sheet.removed || []), el.dataset.path];
      refreshThumbs();
      return;
    }
    if (a === "tab") {
      if (el.dataset.tab === "add") { if (S.data) txForm("expense"); return; }
      S.tab = el.dataset.tab; S.page = ""; window.scrollTo(0, 0); render();
    } else if (a === "goto") { S.tab = el.dataset.tab; S.page = el.dataset.page || ""; window.scrollTo(0, 0); render(); }
    else if (a === "reload") reload();
    else if (a === "connect") {
      const token = val("cfg-token");
      S.cfg = { ...S.cfg, owner: val("cfg-owner") || "Sergghub", repo: val("cfg-repo") || "rental-ledger-data", branch: val("cfg-branch") };
      saveCfg(S.cfg);
      if (token) {
        if (!/^(github_pat_|ghp_)[A-Za-z0-9_]{20,}$/.test(token)) { alert("That doesn't look like a GitHub token. It should start with github_pat_."); return; }
        localStorage.setItem(TOKEN_KEY, token);
      }
      if (!getToken()) { alert("Paste your access token first."); return; }
      S.ledger = null; S.tab = "home"; S.page = ""; connect();
    } else if (a === "forget-token") {
      if (!confirm("Remove the GitHub token from this iPhone? You'll need to paste it again to use the app.")) return;
      localStorage.removeItem(TOKEN_KEY); S.ledger = null; S.data = null; S.status = "setup"; render(); toast("Token removed from this iPhone");
    } else if (a === "save-prefs") { S.cfg.defaultProperty = val("cfg-prop"); saveCfg(S.cfg); toast("Saved on this iPhone"); }
    else if (a === "kind") { S.kind = el.dataset.kind; render(); }
    else if (a === "edit-tx") {
      const list = el.dataset.kind === "expense" ? S.data.expenses : S.data.income;
      const r = list.find((x) => x.id === el.dataset.id);
      if (r) txForm(el.dataset.kind, JSON.parse(JSON.stringify(r)));
    } else if (a === "switch-kind") txForm(el.dataset.kind);
    else if (a === "close-sheet") closeSheet();
    else if (a === "save-tx") saveTx(el.dataset.kind, el.dataset.id);
    else if (a === "delete-tx") deleteRow(el.dataset.kind === "expense" ? "expenses" : "income", el.dataset.id, el.dataset.kind);
    else if (a === "remove-pending") { pending.splice(Number(el.dataset.idx), 1); refreshThumbs(); }
    else if (a === "view-receipt") viewReceipt(el.dataset.path);
    else if (a === "ocr") runOCR();
    else if (a === "rent-cell") rentCell(el.dataset.lease, el.dataset.month);
    else if (a === "save-payment") savePayment(el.dataset.lease, el.dataset.month);
    else if (a === "new-lease") leaseForm(null);
    else if (a === "edit-lease") leaseForm(S.data.leases.find((l) => l.id === el.dataset.id));
    else if (a === "new-trip") tripForm(null);
    else if (a === "edit-trip") tripForm(S.data.trips.find((t) => t.id === el.dataset.id));
    else if (a === "new-deposit") depositForm(null);
    else if (a === "edit-deposit") depositForm(S.data.deposits.find((d) => d.id === el.dataset.id));
    else if (a === "save-record") S.sheet.save();
    else if (a === "delete-record") S.sheet.del();
    else if (a === "convert-deposit") convertDeposit(el.dataset.id);
  });
  document.addEventListener("change", (e) => {
    const t = e.target;
    if (t.dataset.change === "year") { S.year = Number(t.value); render(); }
    else if (t.dataset.change === "prop") { S.prop = t.value; render(); }
    else if (t.dataset.file === "receipt") { addReceiptFile(t.files[0]); t.value = ""; }
  });
  document.addEventListener("input", (e) => {
    if (e.target.dataset.input === "search") { S.search = e.target.value; render(); }
  });
  window.addEventListener("online", () => { render(); if (S.status === "error" && S.errorKind === "offline") reload(); });
  window.addEventListener("offline", render);
  document.addEventListener("visibilitychange", () => {
    // Coming back to the app: get the latest from GitHub (unless a form is open).
    if (document.visibilityState === "visible" && S.status === "ready" && !S.sheet && !S.saving) reload(true);
  });

  if ("serviceWorker" in navigator && location.protocol === "https:") navigator.serviceWorker.register("sw.js").catch(() => {});
  connect();
})();
