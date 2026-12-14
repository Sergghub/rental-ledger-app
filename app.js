/* Rental Ledger web app (phone and desktop browsers). Reads and writes your private GitHub
   repository directly — the same files as the desktop app. The access token stays on this device only. */
(function () {
  "use strict";
  const RL = window.RL;
  const APP_VERSION = "2.0.18";
  const SHELL_VERSION = (document.querySelector('meta[name="rl-version"]') || {}).content || "";
  const CFG_KEY = "rl.cfg", TOKEN_KEY = "rl.token";
  const TESSERACT_URL = "https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js";
  const TESSERACT_SRI = "sha384-GJqSu7vueQ9qN0E9yLPb3Wtpd7OrgK8KmYzC8T1IysG1bcvxvIO4qtYR/D3A991F";
  const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const fmt = { format: (v) => RL.moneyText(v) };   // 2.0.17: the shared money formatter ($12,345.67, -$1,200.00)
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const today = () => RL.localISODate();
  const $ = (id) => document.getElementById(id);
  const val = (id) => (($(id) || {}).value || "").trim();
  const isWide = () => window.matchMedia("(min-width: 900px)").matches;
  const MORE_TABS = new Set(["renters", "leases", "mileage", "deposits", "recurring", "utilities", "checks", "settings", "properties", "scan", "export"]);
  const DESKTOP_NAV = [
    ["home", "🏠", "Home"], ["activity", "🧾", "Activity"], ["add", "+", "Add"], ["rent", "🗓️", "Rent roll"],
    ["---", "", "Records"],
    ["properties", "🏘️", "Properties"], ["leases", "📄", "Leases"], ["renters", "👥", "Renters"], ["recurring", "🔁", "Recurring"], ["utilities", "🧾", "Utility invoices"], ["deposits", "🔐", "Deposits"], ["mileage", "🚗", "Mileage & office"],
    ["scan", "📷", "Scan receipts"], ["checks", "✅", "Data checks"],
    ["---2", "", "Files"],
    ["export", "📦", "Export & tax"], ["settings", "⚙️", "Settings"],
  ];
  function loadScript(src) {
    return new Promise((res, rej) => {
      if ([...document.scripts].some((s) => (s.getAttribute("src") || "").split("?")[0] === src)) return res();
      const el = document.createElement("script");
      el.src = src;
      el.onload = () => res();
      el.onerror = () => rej(new Error("Couldn't load " + src + ". Check your connection and try again."));
      document.head.appendChild(el);
    });
  }
  async function loadExcelJS() { if (!window.ExcelJS) await loadScript("exceljs.min.js"); return window.ExcelJS; }
  async function loadJSZip() { if (!window.JSZip) await loadScript("jszip.min.js"); return window.JSZip; }
  async function loadPdfjs() {
    if (!window.pdfjsLib) {
      await loadScript("pdf.min.js");
      window.pdfjsLib.GlobalWorkerOptions.workerSrc = "pdf.worker.min.js";
    }
    return window.pdfjsLib;
  }
  function downloadBytes(name, bytes, type) {
    const url = URL.createObjectURL(new Blob([bytes], { type: type || "application/octet-stream" }));
    const a = document.createElement("a"); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }
  const isPdfFile = (f) => f && (f.type === "application/pdf" || /\.pdf$/i.test(f.name || ""));
  const asUint8 = (b) => (RL.asUint8 ? RL.asUint8(b) : (b instanceof Uint8Array ? b : new Uint8Array(b || [])));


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
  if (window.RL_TEST_TRANSPORT) window.__rlAddReceiptFiles = (...a) => addReceiptFiles(...a);
  async function connect() {
    const token = getToken();
    if (!token) { S.status = "setup"; render(); return; }
    S.ledger = new RL.GitHubLedger({ ...S.cfg, token, device: "web app" }, transport());
    await reload();
  }
  async function reload(quiet) {
    if (!S.ledger) return connect();
    S.status = "loading"; if (!quiet) render();
    try {
      S.data = await S.ledger.load();
      S.status = "ready"; S.error = null; S.errorKind = "";
      const names = RL.propertyNames(S.data);
      if (S.prop && !names.includes(S.prop)) S.prop = "";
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
  const props = () => (S.data ? RL.propertyNames(S.data) : []);
  const defaultProp = () => S.cfg.defaultProperty && props().includes(S.cfg.defaultProperty) ? S.cfg.defaultProperty : (props()[0] || "");
  const options = (arr, sel) => arr.map((v) => `<option value="${esc(v)}"${v === sel ? " selected" : ""}>${esc(v)}</option>`).join("");
  const propOptions = (sel) => {
    const list = props().slice();
    if (sel && !list.includes(sel)) list.push(sel);
    list.sort();
    return `<option value=""${!sel ? " selected" : ""}>— No property —</option>` + options(list, sel);
  };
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
  function missingPropsBanner() {
    const missing = S.data ? RL.propertiesMissingDetails(S.data) : [];
    if (!missing.length) return "";
    const buttons = missing.map((n) => `<button class="linkbtn" data-action="add-missing-property" data-name="${esc(n)}">Add ${esc(n)}</button>`).join(" · ");
    const who = missing.length === 1
      ? `<b>${esc(missing[0])}</b> appears in your ledger but isn't in your property list yet.`
      : `${missing.length} properties appear in your ledger but aren't in your property list yet (${esc(missing.join(", "))}).`;
    return `<div class="banner">${who} Add ${missing.length === 1 ? "it" : "them"} on the Properties page to unlock depreciation, cash-on-cash and estimates. ${buttons}</div>`;
  }
  function filters(withProp) {
    return `<div class="filters"><select data-change="year" aria-label="Year">${years().map((y) => `<option${y === S.year ? " selected" : ""}>${y}</option>`).join("")}</select>
      ${withProp && props().length ? `<select data-change="prop" aria-label="Property"><option value="">All properties</option>${options(props(), S.prop)}</select>` : ""}</div>`;
  }

  /* ---------------------------------------------------------------- views */
  function setupView() {
    return `<div class="card">
      <h2>Connect to your ledger</h2>
      <p class="muted">Rental Ledger keeps your books in your <b>private</b> GitHub repository, the same one the desktop app uses. Paste the access token you made for this app. It's saved only in this browser and is sent only to GitHub.</p>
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
        ${["auth", "notfound", "public"].includes(S.errorKind) ? `<button class="btn secondary" data-action="goto" data-tab="settings">Open Settings</button>` : ""}`;
    }
    return "";
  }

  function monthYearLabel(ym) {
    const y = Number(String(ym).slice(0, 4)), m = Number(String(ym).slice(5, 7));
    if (!y || !m) return String(ym || "");
    return new Date(y, m - 1, 1).toLocaleString("en-US", { month: "long", year: "numeric" });
  }
  function chartSVG(months) {
    const W = 360, H = 170, pl = 40, pb = 20, pt = 8;
    const max = Math.max(1, ...months.flatMap((m) => [m.income, m.expenses]));
    const y = (v) => pt + (1 - v / max) * (H - pt - pb);
    const gw = (W - pl) / 12, bw = Math.max(3, gw / 2 - 2);
    const green = getComputedStyle(document.documentElement).getPropertyValue("--green").trim();
    const red = getComputedStyle(document.documentElement).getPropertyValue("--red").trim();
    let s = `<div class="chart-wrap" data-chart="cashflow"><svg class="chart" viewBox="0 0 ${W} ${H}" role="group" aria-label="Monthly income and expenses">`;
    for (let i = 0; i <= 2; i++) {
      const v = max * i / 2, yy = y(v);
      s += `<line x1="${pl}" x2="${W}" y1="${yy}" y2="${yy}" stroke="currentColor" stroke-opacity=".12"/><text x="${pl - 4}" y="${yy + 3}" font-size="9" text-anchor="end" fill="currentColor" opacity=".6">${esc(RL.moneyText(v).replace(/\.00$/, ""))}</text>`;
    }
    months.forEach((m, i) => {
      const x = pl + i * gw + 1;
      const label = monthYearLabel(m.month);
      const incTip = `${label}, Income, ${fmt.format(m.income)}`;
      const expTip = `${label}, Expenses, ${fmt.format(m.expenses)}`;
      const colTip = `${label}. Income ${fmt.format(m.income)}, expenses ${fmt.format(m.expenses)}, net ${fmt.format(m.net)}`;
      s += `<g class="chart-col" data-month="${esc(m.month)}" data-label="${esc(label)}" data-income="${m.income}" data-expenses="${m.expenses}" data-net="${m.net}" tabindex="0" aria-label="${esc(colTip)}">`;
      s += `<rect class="chart-hit" x="${(x - 1).toFixed(2)}" y="${pt}" width="${(gw - 2).toFixed(2)}" height="${H - pt - pb}" fill="transparent"/>`;
      s += `<rect class="chart-bar" data-series="Income" data-amount="${m.income}" x="${x}" y="${y(m.income)}" width="${bw}" height="${Math.max(0.5, H - pb - y(m.income))}" rx="2" fill="${green}" aria-label="${esc(incTip)}"><title>${esc(incTip)}</title></rect>`;
      s += `<rect class="chart-bar" data-series="Expenses" data-amount="${m.expenses}" x="${x + bw + 1}" y="${y(m.expenses)}" width="${bw}" height="${Math.max(0.5, H - pb - y(m.expenses))}" rx="2" fill="${red}" aria-label="${esc(expTip)}"><title>${esc(expTip)}</title></rect>`;
      s += `</g>`;
      s += `<text x="${x + bw}" y="${H - 6}" font-size="9" text-anchor="middle" fill="currentColor" opacity=".6">${MONTHS[i][0]}</text>`;
    });
    return s + `</svg><div class="chart-tooltip" hidden role="tooltip"></div></div><div class="legend"><span><i style="background:${green}"></i>Income</span><span><i style="background:${red}"></i>Expenses</span></div>`;
  }
  /* ---------------------------------------------------------------- P&L expense grouping (2.0.11, shared core RL.expenseLineGroups) */
  const PNL_GROUPS_KEY = "rl.pnlGroups";
  function pnlGroupState() {
    try {
      const g = JSON.parse(localStorage.getItem(PNL_GROUPS_KEY) || "{}") || {};
      return { expanded: Array.isArray(g.expanded) ? g.expanded : [], all: !!g.all };
    } catch (e) { return { expanded: [], all: false }; }
  }
  function pnlGroupOpen(key) {
    const st = pnlGroupState();
    return st.all || st.expanded.includes(key);
  }
  function savePnlGroups(st) {
    try { localStorage.setItem(PNL_GROUPS_KEY, JSON.stringify({ expanded: [...new Set(st.expanded)], all: !!st.all })); } catch (e) { /* private mode */ }
  }
  function pnlGroupButtonsHTML(expByCat) {
    const groups = RL.expenseLineGroups(expByCat).groups.filter((g) => g.expandable);
    if (!groups.length) return "";
    return `<span class="stmt-group-btns no-print"><button type="button" class="linkbtn" data-action="pnl-expand-all">Expand all</button><span aria-hidden="true">·</span><button type="button" class="linkbtn" data-action="pnl-collapse-all">Collapse all</button></span>`;
  }
  function pnlExpenseGroupsHTML(expByCat, r, note) {
    const { groups } = RL.expenseLineGroups(expByCat);
    return groups.map((g) => {
      if (!g.expandable) {
        const it = g.items[0];
        const n = [it.category !== g.label ? it.category : "", note(it.category)].filter(Boolean).join(" · ");
        return r(`E${g.line} ${g.label}`, g.amount, n);
      }
      const open = pnlGroupOpen(g.key);
      const id = `pnl-group-${g.key}`;
      return `<div class="stmt-group${open ? " open" : ""}">
        <button type="button" class="r stmt-group-head" data-action="pnl-toggle-group" data-key="${esc(g.key)}" aria-expanded="${open}" aria-controls="${id}">
          <span><span class="chev" aria-hidden="true">${open ? "▾" : "▸"}</span><span class="cb-line">E${esc(g.line)}</span>${esc(g.label)}<span class="note stmt-group-count">${g.items.length} categories</span></span><span>${fmt.format(g.amount)}</span>
        </button>
        <div class="stmt-group-body" id="${id}"${open ? "" : " hidden"}>
          ${g.items.map((it) => `<div class="r stmt-sub"><span>${esc(it.category)}${note(it.category) ? `<span class="note">${esc(note(it.category))}</span>` : ""}</span><span>${fmt.format(it.amount)}</span></div>`).join("")}
        </div>
      </div>`;
    }).join("");
  }

  function statementHTML(p) {
    const r = (label, v, note) => `<div class="r"><span>${esc(label)}${note ? `<span class="note">${esc(note)}</span>` : ""}</span><span>${fmt.format(v)}</span></div>`;
    const cats = [...RL.EXPENSE_CATEGORIES.filter((c) => p.expensesByCategory[c]), ...Object.keys(p.expensesByCategory).filter((c) => !RL.EXPENSE_CATEGORIES.includes(c))];
    const note = (c) => c === RL.MILEAGE_LABEL ? `${p.mileage.miles} business miles${p.mileage.missingRate ? ` · ${p.mileage.missingRate} trip(s) need a rate` : ""}` : c === RL.HOME_OFFICE_LABEL ? p.homeOffice.detail : "";
    return `<div class="stmt">
      <div class="sec">Income</div>
      ${Object.keys(p.incomeByType).length ? Object.entries(p.incomeByType).map(([k, v]) => r(k, v, k === RL.DEPOSIT_KEPT_LABEL ? "Deposits you kept this year" : "")).join("") : `<p class="muted">No income in ${p.year}.</p>`}
      <div class="r tot"><span>Total income</span><span class="pos">${fmt.format(p.totalIncome)}</span></div>
      <div class="sec stmt-exp-head"><span>Expenses</span>${pnlGroupButtonsHTML(p.expensesByCategory)}</div>
      ${cats.length ? pnlExpenseGroupsHTML(p.expensesByCategory, r, note) : `<p class="muted">No expenses in ${p.year}.</p>`}
      <div class="r tot"><span>Total expenses</span><span class="neg">${fmt.format(p.totalExpenses)}</span></div>
      <div class="r tot" style="font-size:1.05rem"><span>Net income</span><span class="${p.net >= 0 ? "pos" : "neg"}">${fmt.format(p.net)}</span></div>
      ${r(`Security deposits held at end of ${p.year} (liability, not income)`, p.depositsHeld)}
      ${p.property ? `<p class="muted">Home office shows in the All properties view only.</p>` : ""}
    </div>`;
  }
  function estimatesHTML() {
    const e = RL.propertyEstimates(S.data, S.year, S.prop || null);
    if (!e.rows.length) return "";
    return `<div class="card"><h2>Estimates · ${S.year}</h2>
      ${e.rows.map((r) => `<div class="r" style="display:flex;justify-content:space-between;padding:6px 0;border-bottom:1px dashed var(--line);font-size:.92rem;gap:10px"><span>${esc(r.name)}<span class="note">27.5-year straight-line · mid-month convention</span></span><span>${fmt.format(r.depreciation)}</span></div>`).join("")}
      <div class="r tot" style="display:flex;justify-content:space-between;font-weight:800;padding:6px 0"><span>Total estimated depreciation</span><span>${fmt.format(e.totalDepreciation)}</span></div>
      <div class="r" style="display:flex;justify-content:space-between;padding:6px 0;font-size:.92rem"><span>Est. property tax (Prop 13, ${S.data.taxRatePercent}%)</span><span>${fmt.format(e.totalPropertyTax)}</span></div>
      <p class="muted">These estimates are not booked as expenses until you record them (depreciation is included in the tax package's Schedule E line 18). Confirm final figures with your tax professional and county assessor.</p>
    </div>`;
  }
  /* ---------------------------------------------------------------- market value (2.0.7) */
  const pct = (v) => `${Number(v).toFixed(1)}%`;
  function sparklineSVG(history, label) {
    const pts = (history || []).filter((h) => isFinite(Number(h.amount)));
    if (pts.length < 2) return "";
    const W = 160, H = 36, pad = 3;
    const vals = pts.map((h) => Number(h.amount));
    const lo = Math.min(...vals), hi = Math.max(...vals), span = hi - lo || 1;
    const xy = pts.map((h, i) => [pad + (i / (pts.length - 1)) * (W - 2 * pad), H - pad - ((Number(h.amount) - lo) / span) * (H - 2 * pad)]);
    const d = xy.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`).join(" ");
    const last = xy[xy.length - 1];
    const desc = `${label}: ${pts.map((h) => `${h.date} ${fmt.format(h.amount)}`).join(", ")}`;
    return `<svg class="sparkline" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="${esc(desc)}"><title>${esc(desc)}</title>
      <path d="${d}" fill="none" stroke="var(--accent, #2563eb)" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>
      <circle cx="${last[0].toFixed(1)}" cy="${last[1].toFixed(1)}" r="3" fill="var(--accent, #2563eb)"/></svg>`;
  }
  // Rows for one property's market metrics. A metric whose inputs are missing is left out.
  function marketRowsHTML(m) {
    const rows = [];
    rows.push(`<div class="r"><span>Market value${m.asOf ? ` <span class="note">as of ${esc(m.asOf)}${m.source ? ` · ${esc(m.source)}` : ""}</span>` : ""}</span><span><b>${fmt.format(m.marketValue)}</b></span></div>`);
    if (m.gain != null) rows.push(`<div class="r"><span>Change since purchase</span><span class="${m.gain < 0 ? "neg" : "pos"}">${m.gain >= 0 ? "+" : "−"}${fmt.format(Math.abs(m.gain))} (${m.gainPercent >= 0 ? "+" : "−"}${pct(Math.abs(m.gainPercent))})</span></div>`);
    if (m.equity != null) rows.push(`<div class="r"><span>Equity <span class="note">market value − mortgage balance</span></span><span>${fmt.format(m.equity)}</span></div>`);
    if (m.loanToValue != null) rows.push(`<div class="r"><span>Loan-to-value</span><span>${pct(m.loanToValue)}</span></div>`);
    if (m.returnOnEquity != null) rows.push(`<div class="r"><span>Return on equity · ${S.year} <span class="note">net cash flow ÷ equity</span></span><span>${pct(m.returnOnEquity)}</span></div>`);
    return rows.join("");
  }
  function marketHintHTML(m) {
    if (m.mortgageBalance == null) return `<p class="muted">Add the mortgage balance under Properties to see equity, loan-to-value and return on equity.</p>`;
    return "";
  }
  function historyListHTML(history) {
    const h = (history || []).slice(-5).reverse();
    if (h.length < 2) return "";
    return `<details class="mv-history"><summary>Past values (${history.length})</summary>${h.map((x) => `<div class="r"><span>${esc(x.date)}${x.source ? ` <span class="note">${esc(x.source)}</span>` : ""}</span><span>${fmt.format(x.amount)}</span></div>`).join("")}</details>`;
  }
  // Home KPI / market-tile callouts (2.0.8). Texts match how core.js actually computes each figure.
  function filterScope(prop) { return prop || "all properties"; }
  function kpiInfoBtn(label) {
    return `<button type="button" class="kpi-info" tabindex="-1" aria-label="About ${esc(label)}"><span aria-hidden="true">i</span></button>`;
  }
  function kpiHelpHTML(tag, className, key, label, inner, title, body, fact) {
    const id = "kpi-desc-" + key;
    const desc = [title, body, fact].filter(Boolean).join(" ");
    return `<${tag} class="${className} kpi-help" tabindex="0" data-kpi="${esc(key)}" data-help-title="${esc(title)}" data-help-body="${esc(body)}" data-help-fact="${esc(fact || "")}" aria-describedby="${id}">
      ${inner}
      <span id="${id}" class="vh kpi-desc">${esc(desc)}</span>
    </${tag}>`;
  }
  function kpiTileHTML(key, label, valueHTML, valueClass, title, body, fact) {
    const inner = `<div class="l">${esc(label)} ${kpiInfoBtn(label)}</div><div class="v ${valueClass || ""}">${valueHTML}</div>`;
    return kpiHelpHTML("div", "kpi", key, label, inner, title, body, fact);
  }
  function incomeHelp(p) {
    const body = `Income recorded in ${p.year} for ${filterScope(p.property)}. It includes rent and other income you entered, plus any security deposits you kept this year. Held security deposits are a liability and are not included.`;
    const bits = [];
    if (p.depositsKept) bits.push(`Includes ${fmt.format(p.depositsKept)} of deposits kept.`);
    if (p.depositsHeld) bits.push(`Held at year-end: ${fmt.format(p.depositsHeld)} (not included).`);
    return { title: "Income", body, fact: bits.join(" ") };
  }
  function expensesHelp(p) {
    const body = `Expenses recorded in ${p.year} for ${filterScope(p.property)}. Standard mileage is included here. The home-office deduction is included only when you are viewing all properties. The 27.5-year depreciation estimate is not included until you record it as an expense.`;
    const bits = [];
    if (p.mileage && p.mileage.deduction) bits.push(`Includes mileage ${fmt.format(p.mileage.deduction)}.`);
    if (p.homeOffice && p.homeOffice.amount) bits.push(`Includes home office ${fmt.format(p.homeOffice.amount)}.`);
    return { title: "Expenses", body, fact: bits.join(" ") };
  }
  function netHelp(p) {
    const body = `Profit and loss for ${p.year} for ${filterScope(p.property)}: income minus expenses. Kept deposits, mileage and (on all properties) home office are included. Held deposits are left out, and estimated depreciation is not in this net until you record it.`;
    return { title: "Net (P&L)", body, fact: `Income ${fmt.format(p.totalIncome)} − Expenses ${fmt.format(p.totalExpenses)}.` };
  }
  function cocHelp(coc) {
    const body = `Annual pre-tax cash flow divided by the cash you invested (down payment, closing and rehab), for ${S.year} and ${filterScope(S.prop)}. Cash flow is income including kept deposits, minus cash expenses — mileage, home office and depreciation are left out. If a monthly mortgage payment is entered, it is subtracted for each month of the year up to this month (for a single property, in place of Mortgage interest, so principal is counted too).`;
    const fact = coc.cashOnCash == null
      ? "Add cash invested under Properties to see the percentage."
      : `Net cash flow ${fmt.format(coc.netCashFlow)} ÷ cash invested ${fmt.format(coc.cashInvested)}${coc.debtService ? `, after ${fmt.format(coc.debtService)} of mortgage payments` : ""}.`;
    return { title: "Cash-on-cash", body, fact };
  }
  function marketValueHelp(m) {
    const body = `The market value you entered for ${m.name} under Properties (for example from Zillow, Redfin or Realtor.com). It is your estimate and is not booked in the P&L or tax package.`;
    const fact = [m.asOf ? `As of ${m.asOf}` : "", m.source || ""].filter(Boolean).join(" · ");
    return { title: "Market value", body, fact };
  }
  function gainHelp(m) {
    const price = r2safe(m.marketValue - m.gain);
    const body = `How much the market value of ${m.name} has changed since you bought it: current market value minus the purchase price.`;
    return { title: "Since purchase", body, fact: `${fmt.format(m.marketValue)} − purchase ${fmt.format(price)}.` };
  }
  function equityHelp(m) {
    const body = `What's left after the loan on ${m.name}: the market value minus the mortgage balance you entered under Properties.`;
    return { title: "Equity", body, fact: `${fmt.format(m.marketValue)} − mortgage ${fmt.format(m.mortgageBalance)}.` };
  }
  function ltvHelp(m) {
    const body = `How much of ${m.name} is still financed: the mortgage balance divided by the market value.`;
    return { title: "Loan-to-value", body, fact: `${fmt.format(m.mortgageBalance)} owed ÷ ${fmt.format(m.marketValue)}.` };
  }
  function roeHelp(m) {
    const body = `The ${S.year} pre-tax cash return on the equity in ${m.name}: the same net cash flow used for cash-on-cash, divided by equity. Mileage, home office and depreciation are left out of that cash flow; mortgage payments are subtracted when entered.`;
    return { title: "Return on equity", body, fact: `Net cash flow ${fmt.format(m.netCashFlow)} ÷ equity ${fmt.format(m.equity)}.` };
  }
  const r2safe = (x) => Math.round((Number(x) + 1e-9) * 100) / 100;
  // Home: one row of tiles per property. Tiles whose inputs are missing are left out.
  function marketTilesHTML(m) {
    const slug = String(m.name || "prop").toLowerCase().replace(/[^a-z0-9]+/g, "-");
    const tile = (key, l, v, sub, cls, help) => {
      const inner = `<div class="l">${esc(l)} ${kpiInfoBtn(l)}</div><div class="v ${cls || ""}">${v}</div>${sub ? `<div class="s">${sub}</div>` : ""}`;
      return kpiHelpHTML("div", "mv-tile", `${key}-${slug}`, l, inner, help.title, help.body, help.fact);
    };
    const tiles = [tile("mv", "Market value", fmt.format(m.marketValue), m.asOf ? `as of ${esc(m.asOf)}${m.source ? ` · ${esc(m.source)}` : ""}` : esc(m.source), "", marketValueHelp(m))];
    if (m.gain != null) tiles.push(tile("gain", "Since purchase", `${m.gain >= 0 ? "+" : "−"}${fmt.format(Math.abs(m.gain))}`, `${m.gainPercent >= 0 ? "+" : "−"}${pct(Math.abs(m.gainPercent))}`, m.gain < 0 ? "neg" : "pos", gainHelp(m)));
    if (m.equity != null) tiles.push(tile("equity", "Equity", fmt.format(m.equity), "value − mortgage balance", "", equityHelp(m)));
    if (m.loanToValue != null) tiles.push(tile("ltv", "Loan-to-value", pct(m.loanToValue), `${fmt.format(m.mortgageBalance)} owed`, "", ltvHelp(m)));
    if (m.returnOnEquity != null) tiles.push(tile("roe", "Return on equity", pct(m.returnOnEquity), `${S.year} net cash flow ÷ equity`, m.returnOnEquity < 0 ? "neg" : "", roeHelp(m)));
    return `<div class="mv-tiles">${tiles.join("")}</div>`;
  }
  function marketHomeHTML() {
    const list = RL.marketOverview(S.data, S.year, S.prop || null);
    if (!list.length) return "";
    return `<div class="card market-card"><h2>Market value &amp; equity</h2>
      ${list.map((m) => `<div class="mv-prop">
        <div class="row" style="align-items:center;gap:10px"><b style="flex:1">${esc(m.name)}</b>${sparklineSVG(m.history, `${m.name} market value`)}</div>
        ${marketTilesHTML(m)}${marketHintHTML(m)}</div>`).join("")}
      <p class="muted">Market values are the estimates you enter under Properties (e.g. Zillow, Redfin, Realtor.com); they are not booked in the P&amp;L or tax package.</p>
    </div>`;
  }
  /* ---------------------------------------------------------------- Category breakdown chart (2.0.10) */
  const pctText = (v) => (v == null ? "" : `${Number(v).toFixed(1)}%`);
  function categoryBarsHTML(rows, kind, emptyText) {
    if (!rows.length) return `<p class="muted">${emptyText}</p>`;
    const max = Math.max(...rows.map((r) => r.amount), 0.01);
    return `<div class="bars cat-bars">${rows.map((r) => {
      const tip = `${r.label}, ${fmt.format(r.amount)}, ${pctText(r.percent)} of ${kind === "income" ? "income" : "expenses"}`;
      return `<button type="button" class="b cat-bar" data-key="${esc(r.key)}" data-label="${esc(r.label)}" data-amount="${r.amount}" data-percent="${r.percent == null ? "" : r.percent}" data-kind="${kind}" title="${esc(tip)}" aria-label="${esc(tip)}. Open in Activity.">
        <span class="cb-name">${kind === "expense" && r.line ? `<span class="cb-line">E${esc(r.line)}</span>` : ""}${esc(r.label)}</span>
        <span class="cb-val"><span class="cb-amt">${fmt.format(r.amount)}</span><span class="cb-pct">${pctText(r.percent)}</span></span>
        <span class="track"><span class="fill${kind === "income" ? " income" : ""}" style="width:${(r.amount / max * 100).toFixed(1)}%"></span></span></button>`;
    }).join("")}</div>`;
  }
  function categoryChartHTML() {
    const b = RL.categoryBreakdown(S.data, S.year, S.prop || null);
    const scope = `${esc(S.prop || "All properties")} · ${S.year}`;
    return `<div class="card cat-card"><h2>Expenses by Schedule E category</h2>
      <p class="muted cb-sub">${scope} · total ${fmt.format(b.totalExpenses)} (same as the Expenses tile)</p>
      ${categoryBarsHTML(b.expenses, "expense", `No expenses in ${S.year}.`)}
      ${b.income.length ? `<details class="income-breakdown"><summary>Income by type · total ${fmt.format(b.totalIncome)}</summary>
        ${categoryBarsHTML(b.income, "income", "")}</details>` : ""}
      <p class="muted cb-foot">Hover or focus a bar for details; tap it once for details and again to see those entries in Activity.</p>
    </div>`;
  }
  function categoryFilterChipHTML() {
    const f = S.catFilter;
    if (!f) return "";
    return `<div class="chips cat-filter-row"><span class="chip on cat-filter">${f.kind === "income" ? "Income type" : "Category"}: ${esc(f.label)}<button type="button" class="chip-x" data-action="clear-cat-filter" aria-label="Clear category filter">✕</button></span></div>`;
  }
  function rowMatchesCatFilter(r) {
    const f = S.catFilter;
    if (!f) return true;
    if (f.kind === "expense") return r.kind === "expense" && f.categories.includes(r.category || "");
    return r.kind === "income" && f.categories.includes(r.type || "");
  }
  function estimateMatchesCatFilter(e) {
    const f = S.catFilter;
    if (!f) return true;
    if (e.estimate === "deposit") return f.kind === "income" && f.categories.includes(RL.DEPOSIT_KEPT_LABEL);
    return f.kind === "expense" && f.categories.includes(e.label);
  }

  function homeView() {
    const p = RL.pnl(S.data, S.year, S.prop || null);
    const flow = RL.cashFlowByMonth(S.data, S.year, S.prop || null);
    const coc = S.prop ? RL.cashOnCash(S.data, S.year, S.prop) : RL.cashOnCashAll(S.data, S.year);
    const n = checksCount();
    return `${filters(true)}
      ${n ? `<button class="banner" style="width:100%;text-align:left;border:none;font:inherit;color:inherit" data-action="goto" data-tab="checks">⚠️ <b>${n} thing${n === 1 ? "" : "s"} to check</b> — possible duplicates, missing property, or deposits recorded as income. Tap to review.</button>` : ""}
      ${dueBannerHTML(false)}
      ${utilityBannerHTML(3)}
      ${leaseEndingBannerHTML(3, true)}
      ${missingPropsBanner()}
      <div class="kpis">
        ${(() => { const h = incomeHelp(p); return kpiTileHTML("income", "Income", fmt.format(p.totalIncome), "pos", h.title, h.body, h.fact); })()}
        ${(() => { const h = expensesHelp(p); return kpiTileHTML("expenses", "Expenses", fmt.format(p.totalExpenses), "neg", h.title, h.body, h.fact); })()}
        ${(() => { const h = netHelp(p); return kpiTileHTML("net", "Net (P&L)", fmt.format(p.net), "", h.title, h.body, h.fact); })()}
        ${(() => { const h = cocHelp(coc); return kpiTileHTML("coc", "Cash-on-cash", coc.cashOnCash == null ? `<span class="muted" style="font-size:.8rem">Add cash invested under Properties</span>` : coc.cashOnCash.toFixed(1) + "%", "", h.title, h.body, h.fact); })()}
      </div>
      <div class="card"><h2>Monthly cash flow · ${S.year}</h2>${chartSVG(flow)}
        <p class="muted">Cash only. Net cash flow ${fmt.format(coc.netCashFlow)}${coc.debtService ? ` after ${fmt.format(coc.debtService)} of mortgage payments` : ""}.</p></div>
      ${marketHomeHTML()}
      <div class="home-grid">
        <div class="card"><h2>P&amp;L · ${esc(S.prop || "All properties")} · ${S.year}</h2>${statementHTML(p)}</div>
        <div>${estimatesHTML()}
          ${categoryChartHTML()}
        </div>
      </div>
      <div class="toolbar">
        <button class="btn secondary" data-action="goto" data-tab="export">Tax package, Excel &amp; backup</button>
      </div>`;
  }

  /* ---------------------------------------------------------------- Activity by month (2.0.9) */
  const ACTIVITY_VIEW_KEY = "rl.activityView";
  function activityViewMode() {
    if (S.activityView) return S.activityView;
    let v = "";
    try { v = localStorage.getItem(ACTIVITY_VIEW_KEY) || ""; } catch (e) { v = ""; }
    S.activityView = v === "list" ? "list" : "month";
    return S.activityView;
  }
  function activityRows() {
    const q = S.search.toLowerCase();
    let rows = [
      ...(S.kind !== "income" ? S.data.expenses.map((r) => ({ ...r, kind: "expense" })) : []),
      ...(S.kind !== "expense" ? S.data.income.map((r) => ({ ...r, kind: "income" })) : []),
    ];
    if (S.prop) rows = rows.filter((r) => r.property === S.prop);
    if (S.catFilter) rows = rows.filter(rowMatchesCatFilter);
    if (q) rows = rows.filter((r) => [r.date, r.vendor, r.type, r.category, r.property, r.notes, r.amount.toFixed(2), String(r.amount)].join(" ").toLowerCase().includes(q));
    else rows = rows.filter((r) => r.date.startsWith(String(S.year)));
    rows.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
    return rows;
  }
  function activityItemHTML(r) {
    return `<button class="item" data-action="edit-tx" data-kind="${r.kind}" data-id="${esc(r.id)}">
        <div class="main"><div class="t">${esc(r.kind === "expense" ? (r.vendor || r.category) : r.type)}${r.attachments && r.attachments.length ? " 📎" : ""}</div>
        <div class="s">${esc([r.date.slice(5), r.kind === "expense" ? r.category : (r.period && r.period !== r.date.slice(0, 7) ? `for ${r.period}` : ""), r.property || "No property", r.notes].filter(Boolean).join(" · "))}</div></div>
        <div class="amt ${r.kind === "expense" ? "neg" : "pos"}">${r.kind === "expense" ? "−" : "+"}${fmt.format(r.amount)}</div></button>`;
  }
  function activityTableRowsHTML(rows) {
    return rows.map((r) => `<tr data-action="edit-tx" data-kind="${r.kind}" data-id="${esc(r.id)}">
        <td class="muted">${esc(r.date)}</td>
        <td><b>${esc(r.kind === "expense" ? (r.vendor || r.category) : r.type)}</b>${r.attachments && r.attachments.length ? " 📎" : ""}</td>
        <td>${esc(r.kind === "expense" ? r.category : (r.period && r.period !== r.date.slice(0, 7) ? "for " + r.period : ""))}</td>
        <td>${esc(r.property || "—")}</td>
        <td class="muted">${esc(r.notes || "")}</td>
        <td class="num ${r.kind === "expense" ? "neg" : "pos"}">${r.kind === "expense" ? "−" : "+"}${fmt.format(r.amount)}</td>
      </tr>`).join("");
  }
  function activityToggleHTML(mode) {
    return `<div class="seg" role="group" aria-label="Activity view">${[["month", "By month"], ["list", "List"]].map(([k, l]) =>
      `<button type="button" class="seg-btn${mode === k ? " on" : ""}" data-action="activity-view" data-view="${k}" aria-pressed="${mode === k}">${l}</button>`).join("")}</div>`;
  }
  const signedMoney = (v) => `${v < 0 ? "−" : ""}${fmt.format(Math.abs(v))}`;
  function monthHeaderHTML(g, open, panelId) {
    const est = g.estimates || [];
    const NOTE = { deposit: "kept deposits", mileage: "mileage", homeOffice: "home office" };
    const note = est.length ? `<span class="mh-note">includes ${[...new Set(est.map((e) => NOTE[e.estimate] || e.estimate))].join(", ")}</span>` : "";
    return `<button type="button" class="month-head" data-action="toggle-month" data-month="${g.month}" aria-expanded="${open}" aria-controls="${panelId}">
      <span class="mh-title"><span class="chev" aria-hidden="true">${open ? "▾" : "▸"}</span><span class="mh-name">${esc(g.label)}</span><span class="mh-count">${g.rows.length || !est.length ? `${g.rows.length} ${g.rows.length === 1 ? "entry" : "entries"}` : "estimates only"}</span></span>
      <span class="mh-totals">
        <span class="mh-t"><span class="mh-l">Income</span><span class="mh-v pos">${fmt.format(g.income)}</span></span>
        <span class="mh-t"><span class="mh-l">Expenses</span><span class="mh-v neg">${fmt.format(g.expenses)}</span></span>
        <span class="mh-t"><span class="mh-l">Net</span><span class="mh-v ${g.net < 0 ? "neg" : "pos"}">${signedMoney(g.net)}</span></span>
      </span>${note}</button>`;
  }
  function estimateRowsHTML(est) {
    if (!est.length) return "";
    return `<div class="est-rows">${est.map((e) => `<div class="est-row"><span>${esc(e.label)}<span class="note">${esc([e.date.slice(5), e.detail, e.property || ""].filter(Boolean).join(" · "))}</span></span><span class="amt ${e.kind === "expense" ? "neg" : "pos"}">${e.kind === "expense" ? "−" : "+"}${fmt.format(e.amount)}</span></div>`).join("")}</div>`;
  }
  function activityMonthsHTML(rows, estimates) {
    const groups = RL.activityMonths(rows, estimates);
    const byMonth = new Map();
    for (const e of estimates) {
      const ym = e.date.slice(0, 7);
      if (!byMonth.has(ym)) byMonth.set(ym, []);
      byMonth.get(ym).push(e);
    }
    const current = RL.localISODate().slice(0, 7);
    S.monthOpen = S.monthOpen || {};
    return `<div class="month-groups">${groups.map((g) => {
      g.estimates = byMonth.get(g.month) || [];
      const open = g.month in S.monthOpen ? S.monthOpen[g.month] : g.month === current;
      const panelId = `month-${g.month}`;
      return `<section class="month-group${open ? " open" : ""}">
        ${monthHeaderHTML(g, open, panelId)}
        <div class="month-body" id="${panelId}"${open ? "" : " hidden"}>
          ${g.rows.length ? `<div class="wide-only month-table"><table class="data"><thead><tr><th>Date</th><th>Payee / type</th><th>Category</th><th>Property</th><th>Notes</th><th class="num">Amount</th></tr></thead><tbody>${activityTableRowsHTML(g.rows)}</tbody></table></div>
          <div class="phone-only list">${g.rows.map(activityItemHTML).join("")}</div>` : ""}
          ${estimateRowsHTML(g.estimates)}
          ${!g.rows.length && !g.estimates.length ? `<p class="muted" style="padding:10px 14px">No entries.</p>` : ""}
        </div></section>`;
    }).join("")}</div>`;
  }
  function activityView() {
    const q = S.search.toLowerCase();
    const rows = activityRows();
    const shown = rows.slice(0, 300);
    const mode = activityViewMode();
    let html = "", month = "";
    for (const r of shown) {
      const m = r.date.slice(0, 7);
      if (m !== month) { if (month) html += "</div>"; month = m; html += `<div class="group">${MONTHS[Number(m.slice(5)) - 1]} ${m.slice(0, 4)}</div><div class="list">`; }
      html += activityItemHTML(r);
    }
    if (month) html += "</div>";
    let body;
    const estimates = mode === "month" || S.catFilter
      ? RL.monthEstimateItems(S.data, { prop: S.prop, kind: S.kind, search: S.search, year: S.year }).filter(estimateMatchesCatFilter)
      : [];
    if (!rows.length && !estimates.length) body = `<div class="center muted">${S.catFilter ? "No entries for this category." : "Nothing here yet."}</div>`;
    else if (mode === "month") body = activityMonthsHTML(rows, estimates);
    else body = activityTable(shown) + `<div class="phone-only">${html}</div>`
      + (estimates.length ? `<div class="card est-card"><div class="muted" style="font-size:.8rem">Included in the Home totals (not transactions)</div>${estimateRowsHTML(estimates)}</div>` : "");
    return `${dueBannerHTML(false)}<input type="search" id="search" placeholder="Search vendor, notes, amount…" value="${esc(S.search)}" data-input="search" autocomplete="off">
      <div class="activity-bar">
        <div class="chips">${[["all", "All"], ["expense", "Expenses"], ["income", "Income"]].map(([k, l]) => `<button class="chip${S.kind === k ? " on" : ""}" data-action="kind" data-kind="${k}">${l}</button>`).join("")}</div>
        ${activityToggleHTML(mode)}
      </div>
      ${q ? `<p class="muted">${rows.length} match${rows.length === 1 ? "" : "es"} in all years.</p>` : filters(true)}
      ${categoryFilterChipHTML()}
      ${body}
      ${mode === "list" && rows.length > shown.length ? `<p class="muted">Showing the newest 300. Search to narrow it down.</p>` : ""}
      ${mode === "month" && rows.length ? `<p class="muted month-foot">Month totals use the same rules as Home: income includes security deposits you kept, and expenses include standard mileage${S.prop ? "" : " and the home-office deduction (shown in December)"}. Those estimates are listed in italics inside the month.</p>` : ""}`;
  }

  const STATUS_LABEL = { paid: "Paid", late: "Late", partial: "Part", unpaid: "Unpaid", due: "Due", none: "" };
  /* ---------------------------------------------------------------- Recurring (2.0.13) */
  const FREQ_WORD = { monthly: "month", quarterly: "quarter", annual: "year" };
  function dueItems() { return S.data ? RL.dueRecurring(S.data, today()) : []; }
  function dueSummary(items) {
    const t = RL.dueTotals(items);
    const parts = [];
    if (t.expenses) parts.push(`${fmt.format(t.expenses)} expenses`);
    if (t.income) parts.push(`${fmt.format(t.income)} income`);
    return parts.join(" · ");
  }
  function niceDate(iso) {
    if (!iso) return "";
    const [y, m, d] = iso.split("-").map(Number);
    return `${MONTHS[m - 1]} ${d}, ${y}`;
  }
  function dueBannerHTML(inRecurring) {
    const items = dueItems();
    if (!items.length) return "";
    return `<div class="banner rec-banner" data-testid="due-banner"><div class="rec-banner-text">🔁 <b>${items.length} recurring ${items.length === 1 ? "entry" : "entries"} due</b>${dueSummary(items) ? ` · ${dueSummary(items)}` : ""}</div>
      <div class="rec-banner-actions"><button class="btn small" data-save data-action="post-due">Post all due</button>${inRecurring ? "" : `<button class="btn small secondary" data-action="goto" data-tab="recurring">Review</button>`}</div></div>`;
  }
  function dueListHTML(items) {
    if (!items.length) return "";
    return `<div class="group">Due now (${items.length})</div><div class="list" data-testid="due-list">${items.map((i) => `<div class="item rec-item">
      <div class="main"><div class="t">${esc(i.vendor || i.category)}</div><div class="s">${esc([niceDate(i.date), i.kind === "income" ? "Income" : "Expense", i.property || "no property"].join(" · "))}</div></div>
      <div class="amt ${i.kind === "income" ? "pos" : ""}">${fmt.format(i.amount)}</div>
      <div class="rec-actions"><button class="btn small" data-save data-action="post-one" data-key="${esc(i.key)}">Post</button><button class="btn small secondary" data-action="skip-one" data-key="${esc(i.key)}">Skip</button></div></div>`).join("")}</div>`;
  }
  function recurringRowHTML(t) {
    const next = t.active ? RL.nextDueDate(t, S.data) : "";
    const freq = RL.FREQUENCY_LABEL[t.frequency];
    const nextText = !t.active ? "" : next ? (next <= today() ? `due ${niceDate(next)}` : `next ${niceDate(next)}`) : "ended";
    return `<div class="item rec-item${t.active ? "" : " paused"}" data-testid="recurring-row">
      <button class="rec-main" data-action="edit-recurring" data-id="${esc(t.id)}"><div class="t">${esc(t.vendor || t.category)}${t.active ? "" : ` <span class="pill-mini">Paused</span>`}</div>
        <div class="s">${esc([freq, `day ${t.day_of_month}`, t.property || "no property", nextText].filter(Boolean).join(" · "))}</div></button>
      <div class="amt ${t.kind === "income" ? "pos" : ""}">${fmt.format(t.amount)}</div>
      <button class="btn small secondary" data-action="toggle-recurring" data-id="${esc(t.id)}">${t.active ? "Pause" : "Resume"}</button></div>`;
  }
  function recurringView() {
    const list = (S.data.recurring || []).filter((t) => !S.prop || t.property === S.prop);
    const income = list.filter((t) => t.kind === "income"), expense = list.filter((t) => t.kind !== "income");
    const sorted = (a) => a.slice().sort((x, y) => (x.vendor || x.category).localeCompare(y.vendor || y.category));
    return `${back()}${dueBannerHTML(true)}${dueListHTML(dueItems().filter((i) => !S.prop || i.property === S.prop))}
      <p class="muted">Rent, HOA, mortgage, insurance and other entries that repeat. When one comes due you choose to post it, so nothing is added without you.</p>
      <button class="btn" data-action="new-recurring">+ Add recurring entry</button>
      ${list.length ? `${expense.length ? `<div class="group">Expenses (${expense.length})</div><div class="list">${sorted(expense).map(recurringRowHTML).join("")}</div>` : ""}
        ${income.length ? `<div class="group">Income (${income.length})</div><div class="list">${sorted(income).map(recurringRowHTML).join("")}</div>` : ""}`
        : `<p class="center muted">No recurring entries yet. Add one here, or turn on “Make recurring” when you save an expense or income.</p>`}`;
  }
  function recurringForm(rec) {
    const isNew = !rec;
    const r = rec || { kind: "expense", property: defaultProp(), category: "Other", frequency: "monthly", start_date: today(), active: true };
    openSheet({
      title: isNew ? "New recurring entry" : "Edit recurring entry",
      body: () => `
        <label class="f">Type<select id="rc-kind" ${isNew ? "" : "disabled"}><option value="expense"${r.kind !== "income" ? " selected" : ""}>Expense</option><option value="income"${r.kind === "income" ? " selected" : ""}>Income</option></select></label>
        <label class="f">Amount<input id="rc-amount" class="amount-input" inputmode="decimal" placeholder="$0.00" value="${r.amount ? esc(RL.moneyInputText(r.amount)) : ""}"></label>
        <label class="f"><span id="rc-vendor-label">${r.kind === "income" ? "Payer / description" : "Vendor"}</span><input id="rc-vendor" list="vendor-list" autocomplete="off" value="${esc(r.vendor || "")}" placeholder="${r.kind === "income" ? "e.g. J. Rivera" : "e.g. State Farm, HOA"}"></label>
        <datalist id="vendor-list">${vendors().map((v) => `<option value="${esc(v)}">`).join("")}</datalist>
        <label class="f"><span id="rc-cat-label">${r.kind === "income" ? "Income type" : "Category"}</span><select id="rc-category">${options(r.kind === "income" ? RL.INCOME_TYPES : RL.EXPENSE_CATEGORIES, r.category)}</select></label>
        <label class="f">Property<select id="rc-property">${propOptions(r.property)}</select></label>
        <label class="f">Notes<input id="rc-notes" value="${esc(r.notes || "")}"></label>
        <label class="f">Repeats<select id="rc-frequency">${RL.RECURRING_FREQUENCIES.map((f) => `<option value="${f}"${r.frequency === f ? " selected" : ""}>${RL.FREQUENCY_LABEL[f]}</option>`).join("")}</select></label>
        <div class="row" style="align-items:flex-end">
          <label class="f" style="flex:1">Day of month<input id="rc-day" type="number" min="1" max="31" inputmode="numeric" value="${esc(r.day_of_month || "")}" placeholder="${(r.start_date || today()).slice(8, 10)}"></label>
          <label class="f" style="flex:2">Starts<input id="rc-start" type="date" value="${esc(r.start_date)}"></label></div>
        <label class="f">Ends (optional)<input id="rc-end" type="date" value="${esc(r.end_date || "")}"></label>
        <label class="check"><input type="checkbox" id="rc-active"${r.active !== false ? " checked" : ""}> Active (uncheck to pause)</label>
        <p class="muted">Day 29–31 uses the last day of shorter months. Any date from the start up to today that isn't in your ledger yet will show as due.</p>
        <button class="btn" data-save data-action="save-recurring" data-id="${esc(r.id || "")}">${isNew ? "Save" : "Save changes"}</button>
        ${isNew ? "" : `<button class="btn danger" data-action="delete-recurring" data-id="${esc(r.id)}">Delete</button>`}`,
      after: () => {
        const k = $("rc-kind");
        k.addEventListener("change", () => {
          const inc = k.value === "income";
          $("rc-vendor-label").textContent = inc ? "Payer / description" : "Vendor";
          $("rc-cat-label").textContent = inc ? "Income type" : "Category";
          $("rc-category").innerHTML = options(inc ? RL.INCOME_TYPES : RL.EXPENSE_CATEGORIES, inc ? "Rent" : "Other");
        });
        if (isNew) setTimeout(() => { const a = $("rc-amount"); if (a && !a.value) a.focus(); }, 50);
      },
    });
  }
  async function saveRecurring(id) {
    const old = id ? (S.data.recurring || []).find((t) => t.id === id) : null;
    let t;
    try {
      t = RL.cleanRecurring({ ...(old || {}), id: id || RL.newId(), kind: $("rc-kind").value, amount: val("rc-amount").replace(/[$,\s]/g, ""),
        vendor: val("rc-vendor"), category: val("rc-category"), property: val("rc-property"), notes: val("rc-notes"),
        frequency: val("rc-frequency"), day_of_month: val("rc-day"), start_date: val("rc-start"), end_date: val("rc-end"), active: $("rc-active").checked });
    } catch (e) { alert(e.message); return; }
    const data = clone();
    data.recurring = old ? data.recurring.map((x) => (x.id === id ? t : x)) : [...(data.recurring || []), t];
    if (await commit(data, [], "Recurring entry saved")) { closeSheet(); render(); }
  }
  async function deleteRecurring(id) {
    if (!confirm("Delete this recurring entry? Entries it already posted stay in your ledger.")) return;
    const data = clone();
    data.recurring = (data.recurring || []).filter((t) => t.id !== id);
    if (await commit(data, [], "Recurring entry deleted")) { closeSheet(); render(); }
  }
  async function toggleRecurring(id) {
    const data = clone();
    data.recurring = (data.recurring || []).map((t) => (t.id === id ? { ...t, active: !t.active } : t));
    const t = data.recurring.find((x) => x.id === id);
    await commit(data, [], t && t.active ? "Resumed" : "Paused") && render();
  }
  async function postDue(keys) {
    const r = RL.postRecurring(clone(), today(), keys);
    if (!r.posted.length) { toast("Nothing is due."); render(); return; }
    const total = r.posted.reduce((s, i) => s + (i.kind === "income" ? i.amount : -i.amount), 0);
    if (await commit(r.data, [], `Posted ${r.posted.length} recurring ${r.posted.length === 1 ? "entry" : "entries"}${total ? ` (net ${signedMoney(total)})` : ""}`)) render();
  }
  async function skipDue(key) {
    const r = RL.skipRecurring(clone(), today(), [key]);
    if (!r.skipped.length) { render(); return; }
    if (await commit(r.data, [], "Skipped")) render();
  }
  // "Make recurring" on the add/edit form
  function makeRecurringHTML(r) {
    const d = (r.date || today());
    return `<label class="check"><input type="checkbox" id="tx-recur" data-testid="make-recurring"> Make recurring</label>
      <div id="recur-opts" class="recur-opts" style="display:none">
        <label class="f">Repeats<select id="tx-rfreq">${RL.RECURRING_FREQUENCIES.map((f) => `<option value="${f}">${RL.FREQUENCY_LABEL[f]}</option>`).join("")}</select></label>
        <div class="row"><label class="f" style="flex:1">Day of month<input id="tx-rday" type="number" min="1" max="31" inputmode="numeric" value="${Number(d.slice(8, 10)) || ""}"></label>
          <label class="f" style="flex:2">Ends (optional)<input id="tx-rend" type="date"></label></div>
        <div id="catchup-wrap" style="display:none">
          <label class="check"><input type="checkbox" id="tx-catchup" data-testid="catch-up" checked> Also post due entries through today</label>
          <p class="muted" id="catchup-hint" data-testid="catch-up-hint" style="margin:4px 0 0"></p></div>
        <p class="muted">This entry counts as the first one. The next shows up as due on its date.</p></div>`;
  }
  // Live hint for "Also post due entries through today": shown only when the entry's date leaves earlier periods due.
  let catchUpKind = "expense";
  function catchUpItemsFromForm() {
    const cb = $("tx-recur");
    if (!cb || !cb.checked) return [];
    const kind = catchUpKind;
    const date = val("tx-date");
    const amount = Number(val("tx-amount").replace(/[$,\s]/g, ""));
    if (!date) return [];
    const rec = { date, amount, property: val("tx-property"), notes: val("tx-notes") };
    if (kind === "expense") { rec.vendor = val("tx-vendor"); rec.category = val("tx-category"); } else { rec.type = val("tx-type"); }
    const day = Math.trunc(Number(val("tx-rday")));
    const opts = { frequency: val("tx-rfreq"), end_date: val("tx-rend") };
    if (day >= 1 && day <= 31) opts.day_of_month = day;
    const editingId = (S.sheet && !S.sheet.isNew && S.sheet.rec && S.sheet.rec.id) || "";
    return RL.previewRecurringCatchUp(S.data, kind, rec, opts, today(), editingId);
  }
  function shortDate(iso, withYear) {
    const [y, m, d] = iso.split("-").map(Number);
    return `${MONTHS[m - 1]} ${d}${withYear ? ", " + y : ""}`;
  }
  function catchUpHintText(items) {
    if (!items.length) return "";
    const a = items[0].date, b = items[items.length - 1].date;
    const span = items.length === 1 ? niceDate(a) : `${shortDate(a, a.slice(0, 4) !== b.slice(0, 4))} – ${shortDate(b, a.slice(0, 4) !== b.slice(0, 4))}`;
    const total = items.reduce((s, i) => s + i.amount, 0);
    return `${items.length} ${items.length === 1 ? "entry" : "entries"}: ${span}${items.length > 1 ? ` (${fmt.format(total)})` : ""}`;
  }
  function updateCatchUp() {
    const wrap = $("catchup-wrap"); if (!wrap) return;
    const items = catchUpItemsFromForm();
    wrap.style.display = items.length ? "" : "none";
    $("catchup-hint").textContent = items.length ? catchUpHintText(items) + (items.length === 1 ? "" : ". Saving adds them to your ledger.") : "";
  }
  function wireMakeRecurring() {
    const cb = $("tx-recur"); if (!cb) return;
    catchUpKind = (S.sheet && S.sheet.kind) || "expense";
    const day = $("tx-rday"), date = $("tx-date");
    let dayTouched = false;
    cb.addEventListener("change", () => { $("recur-opts").style.display = cb.checked ? "" : "none"; updateCatchUp(); });
    day.addEventListener("input", () => { dayTouched = true; updateCatchUp(); });
    date.addEventListener("change", () => { if (!dayTouched && date.value) day.value = Number(date.value.slice(8, 10)); updateCatchUp(); });
    ["tx-rfreq", "tx-rend"].forEach((id) => $(id).addEventListener("change", updateCatchUp));
    ["tx-amount", "tx-vendor", "tx-property", "tx-category", "tx-type", "tx-notes"].forEach((id) => { const el = $(id); if (el) { el.addEventListener("input", updateCatchUp); el.addEventListener("change", updateCatchUp); } });
  }
  function recurringOptionsFromForm(kind, rec) {
    if (!$("tx-recur") || !$("tx-recur").checked) return { ok: true, template: null };
    const day = Math.trunc(Number(val("tx-rday")));
    if (!(day >= 1 && day <= 31)) return { ok: false, error: "Day of month must be between 1 and 31." };
    const end = val("tx-rend");
    if (end && end < rec.date) return { ok: false, error: "The end date is before this entry's date." };
    const catchUp = !!($("tx-catchup") && $("tx-catchup").checked && $("catchup-wrap") && $("catchup-wrap").style.display !== "none");
    try { return { ok: true, catchUp, opts: { frequency: val("tx-rfreq"), day_of_month: day, end_date: end } }; }
    catch (e) { return { ok: false, error: e.message }; }
  }

  function rentView() {
    const roll = RL.rentRoll(S.data, S.year).filter((r) => !S.prop || r.lease.property === S.prop);
    let expected = 0, paid = 0;
    roll.forEach((r) => r.cells.forEach((c) => { expected += c.expected; paid += c.paid; }));
    return `${filters(true)}
      ${roll.length ? roll.map((r) => `<div class="card">
        <div class="row"><div style="flex:1"><b>${esc(r.lease.tenants || "Tenant")}</b><div class="muted">${esc(r.lease.property)}${leaseAddr(r.lease.property)} · ${fmt.format(r.lease.rent)}/mo · due day ${r.lease.dueDay}</div></div>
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
    const itemTab = (tab, icon, t, s) => `<button class="item" data-action="goto" data-tab="${tab}"><span style="font-size:1.4rem">${icon}</span><div class="main"><div class="t">${t}</div><div class="s">${s}</div></div><span class="muted">›</span></button>`;
    return `<div class="list" style="margin-top:12px">
      ${itemTab("properties", "🏘️", "Properties", "Purchase details, depreciation and mortgage")}
      ${itemTab("mileage", "🚗", "Mileage &amp; home office", "Trips, IRS rates and the home-office deduction")}
      ${itemTab("leases", "📄", "Leases", "Dates, renters and rent; ending-soon reminders")}
      ${itemTab("renters", "👥", "Renters", "Names, emails, phones and mailing addresses")}
      ${itemTab("recurring", "🔁", `Recurring${dueItems().length ? ` <span class="badge">${dueItems().length}</span>` : ""}`, "Rent, HOA, mortgage, insurance and other repeats")}
      ${itemTab("utilities", "🧾", "Utility invoices", "Monthly electric, gas &amp; water bills over the allowance")}
      ${itemTab("deposits", "🔐", "Security deposits", "Held, refunded or kept")}
      ${itemTab("scan", "📷", "Scan receipts", "Photos or PDFs, reviewed before saving")}
      ${itemTab("checks", "✅", `Data checks${n ? ` <span class="badge">${n}</span>` : ""}`, "Duplicates and missing property")}
      ${itemTab("export", "📦", "Export &amp; tax package", "Tax package, Excel workbook, full backup")}
      ${itemTab("settings", "⚙️", "Settings", "GitHub connection, token, default property")}
    </div>`;
  }
  const back = () => isWide() ? "" : `<button class="linkbtn" data-action="goto" data-tab="more" style="padding-left:0">‹ More</button>`;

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
        <div class="amt">${t.deduction == null ? "set rate" : fmt.format(t.deduction)}</div></button>`).join("")}</div>` : `<p class="center muted">No trips in ${S.year}.</p>`}
      ${homeOfficeHTML()}`;
  }

  function depositsView() {
    const rows = S.data.deposits.filter((d) => !S.prop || d.property === S.prop).sort((a, b) => (a.received < b.received ? 1 : -1));
    const cands = RL.depositCandidates(S.data);
    return `${back()}${filters(true)}
      <div class="kpis"><div class="kpi"><div class="l">Held now (liability)</div><div class="v">${fmt.format(RL.depositsHeld(S.data, S.prop || null))}</div></div>
      <div class="kpi"><div class="l">Kept in ${S.year} (income)</div><div class="v pos">${fmt.format(RL.depositsKeptInYear(S.data, S.year, S.prop || null))}</div></div></div>
      ${cands.length ? `<div class="banner">${cands.length} income row${cands.length === 1 ? "" : "s"} mention "deposit". <button class="linkbtn" data-action="goto" data-tab="checks">Review</button></div>` : ""}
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
      ${(() => { const missing = RL.propertiesMissingDetails(S.data); return missing.length ? `<div class="group">Used in the ledger, not yet in your property list (${missing.length})</div>
      <div class="list">${missing.map((n) => `<div class="item"><div class="main"><div class="t">${esc(n)}</div><div class="s">Add it to unlock depreciation and cash-on-cash</div></div><button class="btn small" data-action="add-missing-property" data-name="${esc(n)}">Add</button></div>`).join("")}</div>` : ""; })()}
      <div class="group">Income that looks like a security deposit (${cands.length})</div>
      ${cands.length ? `<div class="list">${cands.map((r) => `<div class="item"><div class="main"><div class="t">${esc(r.type)} · ${fmt.format(r.amount)}</div><div class="s">${esc([r.date, r.property, r.notes].join(" · "))}</div></div><button class="btn small" data-action="convert-deposit" data-id="${esc(r.id)}">Move to deposits</button></div>`).join("")}</div>` : `<p class="muted">None.</p>`}
      ${receiptCheckHTML()}`;
  }
  function receiptCheckHTML() {
    const rc = S.receiptCheck;
    const attachName = (p) => (p || "").split("/").pop() || p;
    let body = `<p class="muted">Checks whether each attached receipt is actually in GitHub (without opening it). This uses a light request per file.</p>
      <button class="btn secondary" data-action="check-receipts"${rc && rc.running ? " disabled" : ""}>${rc && rc.running ? "Checking…" : "Check receipts on GitHub"}</button>`;
    if (rc && rc.running) return `<div class="group">Receipts on GitHub</div>${body}<p class="muted">Checking…</p>`;
    if (rc && rc.error) return `<div class="group">Receipts on GitHub</div>${body}<p class="banner bad">${esc(rc.error)}</p>`;
    if (!rc) return `<div class="group">Receipts on GitHub</div>${body}`;
    const miss = rc.missing || [], empty = rc.empty || [], invalid = rc.invalid || [];
    body += `<p class="muted" style="margin-top:8px">Checked ${rc.checked} file${rc.checked === 1 ? "" : "s"}.</p>`;
    if (!miss.length && !empty.length && !invalid.length) body += `<p class="muted">Every attached receipt is in GitHub and looks like a real PDF or photo.</p>`;
    const fileList = (arr) => `<div class="list">${arr.map((p) => `<div class="item"><div class="main"><div class="t">${esc(attachName(p))}</div><div class="s">${esc(p)}</div></div></div>`).join("")}</div>`;
    if (empty.length) body += `<div class="group">0 bytes in GitHub (${empty.length})</div>
      <p class="muted">Nothing was stored for these (a previous web upload could empty a PDF after previewing it). Re-attach the original file here. If you still have a good copy in Documents\\Rental Ledger\\receipts, open the desktop app and click Re-upload receipts.</p>
      ${fileList(empty)}`;
    if (invalid.length) body += `<div class="group">Unreadable in GitHub (${invalid.length})</div>
      <p class="muted">These files have data but aren't a readable PDF or photo (for example, a PDF missing the %PDF header). They were likely damaged when uploaded from the web app. Re-attach the original file here. If a good copy is in Documents\\Rental Ledger\\receipts, open the desktop app and click Re-upload receipts to replace the damaged file.</p>
      ${fileList(invalid)}`;
    if (miss.length) body += `<div class="group">Not in GitHub (${miss.length})</div>
      <p class="muted">These may only be on your PC. If they're in Documents\\Rental Ledger\\receipts, open the desktop app and click Re-upload receipts, or attach them again here.</p>
      ${fileList(miss)}`;
    return `<div class="group">Receipts on GitHub</div>${body}`;
  }
  async function checkReceiptsOnGitHub() {
    if (!S.ledger || !S.data) return;
    S.receiptCheck = { running: true };
    render();
    try {
      const paths = [...new Set((S.data.expenses || []).flatMap((r) => (r.attachments || []).map((a) => a.path)).filter(Boolean))];
      const missing = [], empty = [], invalid = [];
      for (const path of paths) {
        const st = await S.ledger.receiptStat(path);
        if (!st.exists) { missing.push(path); continue; }
        if (!st.size) { empty.push(path); continue; }
        let bytes;
        try { bytes = await S.ledger.receiptBytes(path); }
        catch (e) { invalid.push(path); continue; }
        if (!RL.receiptLooksValid(path, bytes).ok) invalid.push(path);
      }
      S.receiptCheck = { running: false, missing, empty, invalid, checked: paths.length };
    } catch (e) {
      S.receiptCheck = { running: false, error: e.message };
    }
    render();
  }

  function settingsView() {
    const hasToken = !!getToken();
    return `${back()}
      <div class="card"><h2>GitHub</h2>
        <label class="f">Owner<input id="cfg-owner" autocapitalize="off" autocorrect="off" value="${esc(S.cfg.owner)}"></label>
        <label class="f">Data repository (private)<input id="cfg-repo" autocapitalize="off" autocorrect="off" value="${esc(S.cfg.repo)}"></label>
        <label class="f">Branch (optional)<input id="cfg-branch" autocapitalize="off" autocorrect="off" placeholder="Leave blank" value="${esc(S.cfg.branch)}"></label>
        <label class="f">Access token<input id="cfg-token" type="password" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="${hasToken ? "Saved on this device — leave blank to keep it" : "github_pat_…"}"></label>
        <button class="btn" data-action="connect">Save &amp; reload</button>
        ${hasToken ? `<button class="btn danger" data-action="forget-token">Remove the token from this browser</button>` : ""}
        <p class="muted" style="margin-top:10px">The token is kept only in this browser's storage for this app and is sent only to api.github.com. It is never put in any repository. Each browser (and your iPhone) needs the token pasted once — you can reuse the same token.</p>
      </div>
      <div class="card"><h2>New entries</h2>
        <label class="f">Default property<select id="cfg-prop">${propOptions(S.cfg.defaultProperty)}</select></label>
        <button class="btn secondary" data-action="save-prefs">Save</button>
      </div>
      ${S.data ? ratesEditorHTML() : ""}
      <p class="muted" style="text-align:center">Rental Ledger ${APP_VERSION} · ${S.data ? `${S.data.expenses.length + S.data.income.length} transactions loaded` : ""}</p>`;
  }

  // 2.0.18: the property address an invoice will carry: the snapshot when editing, else the property's current address
  const utPropAddr = (u, edit) => (edit && edit.property === u.property ? (edit.property_address || "") : RL.propertyAddress(S.data, u.property));
  const leaseAddr = (name) => { const a = RL.propertyAddress(S.data, name); return a ? `, ${RL.addressLine(a)}` : ""; };
  function propertiesView() {
    const year = S.year;
    const e = RL.propertyEstimates(S.data, year);
    const rows = S.data.properties;
    return `${back()}
      ${missingPropsBanner()}
      <p class="muted">Purchase price and date drive the 27.5-year mid-month depreciation estimate and a San Diego (Prop 13) property-tax estimate. Cash invested is used for cash-on-cash return. Entries keep their property name if you rename or delete a property.</p>
      <div class="card"><h2>County tax rate</h2>
        <label class="f">Rate % (e.g. 1.17 for San Diego)<input id="tax-rate" inputmode="decimal" value="${esc(S.data.taxRatePercent)}"></label>
        <button class="btn secondary" data-action="save-tax-rate">Save tax rate</button>
      </div>
      <button class="btn" data-action="new-property">+ Add a property</button>
      ${rows.length ? `<div class="${isWide() ? "prop-grid" : ""}">${rows.map((p) => {
        const est = e.rows.find((r) => r.name === p.name) || { depreciation: 0, propertyTax: 0, basis: 0 };
        return `<div class="card">
          <div class="row"><div style="flex:1"><b>${esc(p.name)}</b>${p.address ? `<div class="muted prop-address" data-testid="prop-address-text">${esc(p.address).replace(/\n/g, "<br>")}</div>` : ""}<div class="muted">${p.purchaseDate ? "Purchased " + p.purchaseDate : "No purchase date"} · ${p.purchasePrice ? fmt.format(p.purchasePrice) : "no price"}</div></div>
            <button class="linkbtn" data-action="edit-property" data-id="${esc(p.id)}">Edit</button></div>
          <div class="stmt">
            <div class="r"><span>Depreciable basis${p.landValue === "" || p.landValue == null ? ` (land ${RL.DEFAULT_LAND_PERCENT}%)` : ""}</span><span>${fmt.format(est.basis)}</span></div>
            <div class="r"><span>${year} depreciation</span><span>${fmt.format(est.depreciation)}</span></div>
            <div class="r"><span>${year} est. property tax</span><span>${fmt.format(est.propertyTax)}</span></div>
            ${p.cashInvested ? `<div class="r"><span>Cash invested</span><span>${fmt.format(p.cashInvested)}</span></div>` : ""}
            ${p.mortgagePayment ? `<div class="r"><span>Monthly mortgage payment</span><span>${fmt.format(p.mortgagePayment)}</span></div>` : ""}
          </div>
          ${(() => {
            const m = RL.marketMetrics(S.data, year, p.name);
            if (!m) return `<p class="muted">No market value yet — tap Edit to add one.</p>`;
            return `<div class="row" style="align-items:center;gap:10px;margin-top:8px"><b style="flex:1">Market value</b>${sparklineSVG(m.history, `${p.name} market value`)}</div>
              <div class="stmt">${marketRowsHTML(m)}</div>${historyListHTML(m.history)}`;
          })()}
        </div>`;
      }).join("")}</div>
      <div class="card"><div class="r tot" style="display:flex;justify-content:space-between;font-weight:800"><span>Total estimated depreciation · ${year}</span><span>${fmt.format(e.totalDepreciation)}</span></div></div>`
        : `<div class="card muted">No properties yet. Add one to see depreciation and property-tax estimates.</div>`}`;
  }
  function utilityPropFieldsHTML(r) {
    const st = RL.utilitySettings(r);
    return `<h3 class="form-sub">Utility billing <span class="muted" style="font-weight:400">(monthly invoice for the tenant)</span></h3>
      <label class="check"><input type="checkbox" id="prop-ut-on"${st.enabled ? " checked" : ""}> Bill this property's utilities monthly (reminder after month-end)</label>
      <div class="form-grid">
        <label class="f">Monthly allowance ($)<input id="prop-ut-allow" inputmode="decimal" value="${esc(RL.moneyInputText(st.allowance))}"></label>
      </div>
      <div class="muted" style="margin-top:6px">Bill types included by default</div>
      <div class="ut-types">${RL.UTILITY_TYPES.map((t) => `<label class="check"><input type="checkbox" data-ut-prop-type="${t}"${st.includedTypes.includes(t) ? " checked" : ""}> ${esc(RL.UTILITY_TYPE_LABEL[t])}</label>`).join("")}</div>`;
  }
  function utilityPropFieldsFromForm(existing) {
    const on = !!($("prop-ut-on") && $("prop-ut-on").checked);
    const hadKeys = ["utility_billing_enabled", "utility_allowance", "utility_included_types"].some((k) => existing[k] !== undefined);
    if (!on && !hadKeys) return {};
    const raw = val("prop-ut-allow").replace(/[$,\s]/g, "");
    const allowance = raw === "" ? RL.DEFAULT_UTILITY_ALLOWANCE : Number(raw);
    if (!isFinite(allowance) || allowance < 0) throw new Error("Enter a utility allowance of zero or more.");
    return { utility_billing_enabled: on, utility_allowance: allowance,
      utility_included_types: [...document.querySelectorAll("[data-ut-prop-type]")].filter((c) => c.checked).map((c) => c.dataset.utPropType) };
  }
  function propertyForm(rec) {
    const r = rec || { name: "", purchaseDate: "", purchasePrice: "", landValue: "", cashInvested: "", mortgagePayment: "", mortgageBalance: "", mortgageRate: "" };
    const money = (v) => (v === "" || v == null ? "" : Number(v));
    openSheet({
      title: rec ? "Edit property" : "New property",
      body: () => `<div class="form-grid">
        <label class="f">Property<input id="prop-name" value="${esc(r.name || "")}" placeholder="123 Main St"></label>
        <label class="f" style="grid-column:1/-1">Street address (optional)<textarea id="prop-address" data-testid="prop-address" rows="2" placeholder="Street&#10;City, ST ZIP">${esc(r.address || "")}</textarea></label>
        <label class="f">Purchase date<input id="prop-date" type="date" value="${esc(r.purchaseDate || "")}"></label>
        <label class="f">Purchase price<input id="prop-price" inputmode="decimal" value="${r.purchasePrice ? esc(RL.moneyInputText(r.purchasePrice)) : ""}"></label>
        <label class="f">Land value (optional)<input id="prop-land" inputmode="decimal" placeholder="Defaults to ${RL.DEFAULT_LAND_PERCENT}% of price" value="${r.landValue === "" || r.landValue == null ? "" : esc(RL.moneyInputText(r.landValue))}"></label>
        <label class="f">Cash invested<input id="prop-cash" inputmode="decimal" placeholder="Down payment + closing + rehab" value="${r.cashInvested === "" || r.cashInvested == null ? "" : esc(RL.moneyInputText(r.cashInvested))}"></label>
        <label class="f">Monthly mortgage payment<input id="prop-mpay" inputmode="decimal" value="${r.mortgagePayment === "" || r.mortgagePayment == null ? "" : esc(RL.moneyInputText(r.mortgagePayment))}"></label>
        <label class="f">Mortgage balance<input id="prop-mbal" inputmode="decimal" value="${r.mortgageBalance === "" || r.mortgageBalance == null ? "" : esc(RL.moneyInputText(r.mortgageBalance))}"></label>
        <label class="f">Mortgage rate %<input id="prop-mrate" inputmode="decimal" value="${r.mortgageRate === "" || r.mortgageRate == null ? "" : r.mortgageRate}"></label>
      </div>
      <h3 class="form-sub">Market value <span class="muted" style="font-weight:400">(optional — your estimate; earlier values are kept in the history)</span></h3>
      <div class="form-grid">
        <label class="f">Market value<input id="prop-mv" inputmode="decimal" placeholder="e.g. 925000" value="${r.marketValue === "" || r.marketValue == null ? "" : esc(RL.moneyInputText(r.marketValue))}"></label>
        <label class="f">As of<input id="prop-mv-date" type="date" value="${esc(r.marketValueDate || "")}"></label>
        <label class="f">Source / note<input id="prop-mv-source" list="mv-sources" maxlength="80" placeholder="Zillow, Redfin, Realtor, Manual…" value="${esc(r.marketValueSource || "")}"></label>
      </div>
      <datalist id="mv-sources"><option value="Zillow"><option value="Redfin"><option value="Realtor.com"><option value="Manual"><option value="Appraisal"></datalist>
      ${historyListHTML(r.marketValueHistory)}
      ${utilityPropFieldsHTML(r)}
      <button class="btn" data-action="save-property" data-id="${esc(r.id || "")}">${rec ? "Save property" : "Add property"}</button>
      ${rec ? `<button class="btn danger" data-action="delete-property" data-id="${esc(r.id)}">Delete property</button>` : ""}`,
    });
  }
  async function saveProperty(id) {
    const name = val("prop-name"), purchaseDate = val("prop-date"), purchasePrice = Number(RL.amountInput(val("prop-price")));
    if (!name || !purchaseDate || !(purchasePrice > 0)) { alert("Enter a name, purchase date and a price above zero."); return; }
    const num = (id) => { const v = RL.amountInput(val(id)); return v === "" ? "" : Number(v); };
    const marketValue = RL.amountInput(val("prop-mv"));
    let marketValueDate = val("prop-mv-date");
    if (marketValue && !marketValueDate) marketValueDate = RL.localISODate();
    // Use the history from the latest loaded copy (after a conflict reload too) so no past value is lost.
    const existing = id ? (S.data.properties.find((p) => p.id === id) || {}) : {};
    try {
      const rec = RL.cleanProperty({ ...existing, ...utilityPropFieldsFromForm(existing), id: id || undefined, name, purchaseDate, purchasePrice, landValue: num("prop-land"),
        cashInvested: num("prop-cash"), mortgagePayment: num("prop-mpay"), mortgageBalance: num("prop-mbal"), mortgageRate: num("prop-mrate"),
        marketValue, marketValueDate, marketValueSource: val("prop-mv-source"),
        marketValueHistory: existing.marketValueHistory || [], address: $("prop-address") ? $("prop-address").value : (existing.address || "") });
      const data = clone();
      if (id) data.properties = data.properties.map((p) => (p.id === id ? rec : p));
      else data.properties = [...data.properties, rec];
      if (await commit(data, [], `Property saved — ${rec.name}`)) { closeSheet(); render(); }
    } catch (e) { alert(e.message); }
  }
  async function deleteProperty(id) {
    const p = S.data.properties.find((x) => x.id === id);
    if (!confirm(`Delete the property ${p ? p.name : ""}? Its income and expense entries are kept.`)) return;
    const data = clone();
    data.properties = data.properties.filter((x) => x.id !== id);
    if (await commit(data, [], "Property deleted")) { closeSheet(); if (S.prop === (p && p.name)) S.prop = ""; render(); }
  }
  async function saveTaxRate() {
    const n = Number(val("tax-rate"));
    if (!isFinite(n) || n < 0) { alert("Enter a tax rate, e.g. 1.17."); return; }
    const data = clone(); data.taxRatePercent = n;
    if (await commit(data, [], "Tax rate saved")) render();
  }

  function homeOfficeHTML() {
    const h = ((S.data.taxSettings || {}).homeOffice || {})[String(S.year)] || { method: "simplified", officeSqft: "", homeSqft: "" };
    const actual = [["mortgageInterestOrRent", "Mortgage interest or rent"], ["utilities", "Utilities"], ["insurance", "Insurance"],
      ["repairs", "Repairs & maintenance"], ["depreciation", "Depreciation (home)"], ["other", "Other"]];
    const ded = RL.homeOfficeDeduction(S.data, S.year);
    return `<div class="card"><h2>Home office · ${S.year}</h2>
      <p class="muted">The deduction appears on the all-properties P&amp;L and in the tax package. It isn't tied to one rental.</p>
      ${ded.amount ? `<p><b>${fmt.format(ded.amount)}</b> <span class="muted">${esc(ded.detail)}</span></p>` : ""}
      <label class="f">Method<select id="ho-method">${[["simplified", "Simplified ($5 / sq ft, max 300)"], ["actual", "Actual expenses × business-use %"]].map(([k, l]) => `<option value="${k}" ${h.method === k ? "selected" : ""}>${l}</option>`).join("")}</select></label>
      <div class="form-grid">
        <label class="f">Office square feet<input id="ho-office" inputmode="decimal" value="${h.officeSqft || ""}"></label>
        <label class="f" id="ho-home-wrap">Home square feet (actual method)<input id="ho-home" inputmode="decimal" value="${h.homeSqft || ""}"></label>
      </div>
      <div id="ho-actual" class="form-grid" style="margin-top:8px">${actual.map(([k, l]) => `<label class="f">${l}<input id="ho-${k}" inputmode="decimal" value="${h[k] ? esc(RL.moneyInputText(h[k])) : ""}"></label>`).join("")}</div>
      <label class="f">Notes<input id="ho-notes" value="${esc(h.notes || "")}"></label>
      <div class="toolbar"><button class="btn" data-action="save-home-office">Save home office</button>
        <button class="btn secondary" data-action="clear-home-office">Clear this year</button></div>
    </div>`;
  }
  function syncHomeOfficeForm() {
    const m = $("ho-method"); if (!m) return;
    const actual = m.value === "actual";
    const a = $("ho-actual"), w = $("ho-home-wrap");
    if (a) a.style.display = actual ? "" : "none";
    if (w) w.style.display = actual ? "" : "none";
  }
  async function saveHomeOffice(clear) {
    const ts = JSON.parse(JSON.stringify(S.data.taxSettings || RL.defaultTaxSettings()));
    if (clear) {
      delete ts.homeOffice[String(S.year)];
    } else {
      const rec = { method: val("ho-method") || "simplified", officeSqft: val("ho-office") || 0, homeSqft: val("ho-home") || 0, notes: val("ho-notes") };
      RL.HOME_OFFICE_ACTUAL_KEYS.forEach((k) => { rec[k] = RL.amountInput(val("ho-" + k)) || 0; });
      ts.homeOffice[String(S.year)] = rec;
    }
    try {
      const data = clone(); data.taxSettings = RL.cleanTaxSettings(ts);
      if (await commit(data, [], clear ? "Home office cleared" : "Home office saved")) render();
    } catch (e) { alert(e.message); }
  }

  function ratesEditorHTML() {
    const rates = (S.data.taxSettings || {}).mileageRates || [];
    return `<div class="card"><h2>IRS mileage rates</h2>
      <p class="muted">A rate applies from its date through the end of that calendar year, or until the next rate in the same year. Amounts are dollars per mile, e.g. 0.725.</p>
      <div id="rates-list">${rates.map((r, i) => `<div class="row" style="margin:6px 0"><input type="date" data-rate-from="${i}" value="${esc(r.from)}"><input inputmode="decimal" data-rate-val="${i}" value="${r.rate === "" || r.rate == null ? "" : r.rate}" placeholder="0.725" style="flex:1"><button class="linkbtn" data-action="del-rate" data-idx="${i}">✕</button></div>`).join("")}</div>
      <div class="toolbar"><button class="btn secondary" data-action="add-rate">+ Add a rate</button>
        <button class="btn" data-action="save-rates">Save rates</button></div>
    </div>`;
  }
  async function saveRates() {
    const froms = [...document.querySelectorAll("[data-rate-from]")];
    const vals = [...document.querySelectorAll("[data-rate-val]")];
    const raw = froms.map((el, i) => ({ from: el.value, rate: (vals[i] && vals[i].value) || "" }));
    try {
      const data = clone();
      data.taxSettings = RL.cleanTaxSettings({ ...(data.taxSettings || {}), mileageRates: raw });
      if (await commit(data, [], "Mileage rates saved")) render();
    } catch (e) { alert(e.message); }
  }
  function addRateRow() {
    const list = $("rates-list"); if (!list) return;
    const i = list.children.length;
    const div = document.createElement("div");
    div.className = "row"; div.style.margin = "6px 0";
    div.innerHTML = `<input type="date" data-rate-from="${i}" value="${S.year}-01-01"><input inputmode="decimal" data-rate-val="${i}" placeholder="0.725" style="flex:1"><button class="linkbtn" data-action="del-rate" data-idx="${i}">✕</button>`;
    list.appendChild(div);
  }

  function exportView() {
    const y = S.year;
    return `${back()}
      <div class="card"><h2>Tax package · ${y}</h2>
        <p class="muted">A zip for your tax preparer: a Schedule E-style summary per property (Excel + PDF), every ${y} transaction, deposits, the mileage log, depreciation and property-tax estimates, and receipts sorted by property / category / date with an index.</p>
        <button class="btn" data-action="export-tax">Download ${y} tax package (.zip)</button>
      </div>
      <div class="card"><h2>Excel workbook</h2>
        <p class="muted">Download the full ledger as an Excel file — every line item on a Transactions sheet plus a P&amp;L. Edit amounts, dates or categories in Excel, then upload the same file to sync your changes back. The ID column is how rows are matched — keep it intact, and leave it blank on rows you add in Excel.</p>
        <div class="toolbar">
          <button class="btn" data-action="export-workbook">Download workbook (.xlsx)</button>
          <button class="btn secondary" data-action="export-pnl">P&amp;L only (.xlsx)</button>
          <button class="btn secondary" data-action="export-year-xlsx">This year's transactions (.xlsx)</button>
        </div>
        <div class="toolbar">
          <label class="btn secondary" style="text-align:center">Upload workbook to sync back<input class="vh" type="file" accept=".xlsx,.xls" data-file="workbook"></label>
        </div>
        <label class="check"><input type="checkbox" id="replace-mode"><span>Treat the uploaded workbook as the complete ledger — entries deleted from Excel will also be removed here. Leave unchecked to only add and update.</span></label>
        <p class="muted" id="import-result"></p>
      </div>
      <div class="card"><h2>Full backup</h2>
        <p class="muted">This app doesn't keep a copy of your ledger on this device. Download a zip of every ledger file plus receipts from GitHub whenever you want a local backup.</p>
        <button class="btn secondary" data-action="export-backup">Download full backup (.zip)</button>
      </div>`;
  }

  let scanItems = [];
  function scanView() {
    let inner = "";
    if (!scanItems.length) {
      inner = `<div class="scan-drop" data-action="scan-trigger">📷 Snap or upload receipts<div class="muted" style="font-weight:400;margin-top:6px">Select one or many photos or PDFs. Amount, vendor, date and category are filled in for you to review. Nothing is saved until you tap Save.</div></div>`;
    } else {
      const ready = scanItems.filter((it) => it.status === "done").length;
      const reading = scanItems.filter((it) => it.status === "reading").length;
      inner = scanItems.map((it, idx) => {
        if (it.status === "reading") return `<div class="scan-item"><div class="ph"></div><div class="body"><p class="muted">Reading receipt…</p></div><button class="linkbtn" data-action="scan-remove" data-idx="${idx}">✕</button></div>`;
        if (it.status === "error") return `<div class="scan-item">${it.preview ? `<img src="${it.preview}" alt="">` : `<div class="ph"></div>`}<div class="body"><p style="color:var(--red)">${esc(it.error)}</p></div><button class="linkbtn" data-action="scan-remove" data-idx="${idx}">✕</button></div>`;
        const d = it.draft;
        return `<div class="scan-item">${it.preview ? `<img src="${it.preview}" alt="">` : `<div class="ph"></div>`}
          <div class="body form-grid">
            <label class="f">Date<input type="date" data-scan="${idx}" data-field="date" value="${esc(d.date)}"></label>
            <label class="f">Amount<input inputmode="decimal" data-scan="${idx}" data-field="amount" value="${esc(RL.moneyInputText(d.amount))}"></label>
            <label class="f">Vendor<input data-scan="${idx}" data-field="vendor" value="${esc(d.vendor)}"></label>
            <label class="f">Category<select data-scan="${idx}" data-field="category">${RL.EXPENSE_CATEGORIES.map((c) => `<option ${c === d.category ? "selected" : ""}>${esc(c)}</option>`).join("")}</select></label>
            <label class="f">Property<select data-scan="${idx}" data-field="property">${propOptions(d.property)}</select></label>
            <label class="f">Notes<input data-scan="${idx}" data-field="notes" value="${esc(d.notes)}"></label>
            ${it.meta ? `<p class="muted span-2">${esc(it.meta)}</p>` : ""}
          </div>
          <button class="linkbtn" data-action="scan-remove" data-idx="${idx}">✕</button></div>`;
      }).join("");
      inner += `<div class="toolbar"><button class="btn secondary" data-action="scan-trigger">Add more receipts</button>
        <button class="btn" data-action="scan-save" ${ready ? "" : "disabled"}>Save ${ready} expense${ready === 1 ? "" : "s"}</button></div>`;
      if (reading) inner += `<p class="muted">Reading ${reading} receipt${reading > 1 ? "s" : ""}…</p>`;
    }
    return `${back()}
      <p class="muted">For a PDF, the text layer is used when it has any; otherwise the pages can be read like photos (optional). Check every field before saving.</p>
      ${inner}
      <input id="scan-file-input" class="vh" type="file" accept="image/*,application/pdf,.pdf" capture="environment" multiple>`;
  }

  function activityTable(rows) {
    return `<div class="wide-only card" style="padding:0;overflow:auto"><table class="data">
      <thead><tr><th>Date</th><th>Payee / type</th><th>Category</th><th>Property</th><th>Notes</th><th class="num">Amount</th></tr></thead>
      <tbody>${activityTableRowsHTML(rows)}</tbody></table></div>`;
  }


  /* ---------------------------------------------------------------- sheets (forms) */
  function openSheet(sheet) { closeReceiptViewer(); S.sheet = sheet; renderSheet(); }
  function closeSheet() { closeReceiptViewer(); S.sheet = null; pending = []; renderSheet(); }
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
        <label class="f">Amount<input id="tx-amount" class="amount-input" inputmode="decimal" placeholder="$0.00" value="${r.amount ? esc(RL.moneyInputText(r.amount)) : ""}"></label>
        <label class="f">Date<input id="tx-date" type="date" value="${esc(r.date)}"></label>
        ${kind === "expense" ? `
          <label class="f">Vendor<input id="tx-vendor" list="vendor-list" autocomplete="off" value="${esc(r.vendor || "")}"></label>
          <datalist id="vendor-list">${vendors().map((v) => `<option value="${esc(v)}">`).join("")}</datalist>
          <label class="f">Category <span id="cat-hint" style="text-transform:none;font-weight:400"></span><select id="tx-category">${options(RL.EXPENSE_CATEGORIES, r.category)}</select></label>`
        : `<label class="f">Type<select id="tx-type">${options(RL.INCOME_TYPES, r.type)}</select></label>
          <label class="f" id="period-wrap">Rent for month<input id="tx-period" type="month" value="${esc(r.period || (r.date || today()).slice(0, 7))}"></label>`}
        <label class="f">Property<select id="tx-property">${propOptions(r.property)}</select></label>
        <label class="f">Notes<input id="tx-notes" value="${esc(r.notes || "")}"></label>
        ${makeRecurringHTML(r)}
        ${kind === "expense" ? `<label class="f">Receipt</label>
          <div class="receipt-drop" id="receipt-drop">
          <div class="thumbs" id="thumbs">${thumbsHTML(r)}</div>
          <div class="camrow"><label>📷 Take photo<input class="vh" type="file" accept="image/*" capture="environment" data-file="receipt"></label>
            <label>🖼️ Choose photo<input class="vh" type="file" accept="image/*,application/pdf,.pdf" multiple data-file="receipt"></label>
            <label>📄 PDF<input class="vh" type="file" accept="application/pdf,.pdf" multiple data-file="receipt"></label></div>
          <p class="muted wide-only receipt-drop-hint">Or drag and drop photos or PDFs here</p>
          </div>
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
        wireMakeRecurring();
        const t = $("tx-type");
        if (t) { const sync = () => { $("period-wrap").style.display = t.value === "Rent" ? "" : "none"; }; t.addEventListener("change", sync); sync(); }
        if (isNew) setTimeout(() => { const a = $("tx-amount"); if (a && !a.value) a.focus(); }, 50);
      },
      kind, rec: r, isNew,
    });
  }
  function thumbsHTML(r) {
    const saved = (r.attachments || []).filter((a) => !(S.sheet && S.sheet.removed && S.sheet.removed.includes(a.path)));
    return saved.map((a) => {
      const label = a.name || (a.path || "").split("/").pop() || "receipt";
      return `<button type="button" class="thumb" data-action="view-receipt" data-path="${esc(a.path)}"><span class="lbl">📎 ${esc(label)}</span><span class="x" data-action="remove-att" data-path="${esc(a.path)}">✕</span></button>`;
    }).join("") +
      pending.map((p, i) => `<button type="button" class="thumb" data-action="view-pending" data-idx="${i}">${p.url ? `<img src="${p.url}" alt="">` : `<span class="lbl">${esc(p.name || "file")}</span>`}${p.ext === "pdf" ? `<span class="lbl">PDF</span>` : ""}<span class="x" data-action="remove-pending" data-idx="${i}">✕</span></button>`).join("");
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
      if (!blob || !blob.size) throw new Error("That photo couldn't be compressed. Try another image, or attach a PDF.");
      const bytes = new Uint8Array(await blob.arrayBuffer());
      if (!bytes.length || !RL.looksLikeImage(bytes)) throw new Error("The compressed photo was empty or unreadable. Try another image.");
      return { bytes, url: URL.createObjectURL(blob), canvas: c };
    } finally { URL.revokeObjectURL(url); }
  }
  async function renderPdfPreview(bytes) {
    const pdfjs = await loadPdfjs();
    // Copy first: pdf.js may transfer/detach the ArrayBuffer, which would empty the bytes we upload.
    const pdf = await pdfjs.getDocument({ data: asUint8(bytes).slice() }).promise;
    let text = "";
    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i);
      const tc = await page.getTextContent();
      text += tc.items.map((it) => it.str).join(" ") + "\n";
    }
    const page = await pdf.getPage(1);
    const unscaled = page.getViewport({ scale: 1 });
    const scale = Math.min(2, 1600 / Math.max(unscaled.width, unscaled.height));
    const viewport = page.getViewport({ scale });
    const c = document.createElement("canvas");
    c.width = Math.round(viewport.width); c.height = Math.round(viewport.height);
    const ctx = c.getContext("2d"); ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, c.width, c.height);
    await page.render({ canvasContext: ctx, viewport }).promise;
    return { text, canvas: c, url: c.toDataURL("image/jpeg", 0.72), pages: pdf.numPages };
  }
  function applyParsedDraft(d, force) {
    if (!d) return [];
    const filled = [];
    if (d.amount && (force || !val("tx-amount"))) { const a = $("tx-amount"); if (a) { a.value = RL.moneyInputText(d.amount); filled.push("amount"); } }
    if (d.date) { const a = $("tx-date"); if (a) { a.value = d.date; filled.push("date"); } }
    if (d.vendor && (force || !val("tx-vendor"))) { const a = $("tx-vendor"); if (a) { a.value = d.vendor; filled.push("vendor"); } }
    if (d.vendor && d.categoryReason && d.categoryReason !== "none") { const a = $("tx-category"); if (a) { a.value = d.category; filled.push("category"); } }
    return filled;
  }
  async function addReceiptFile(file) {
    if (!file) return;
    try {
      if (isPdfFile(file)) {
        const source = new Uint8Array(await file.arrayBuffer());
        const bytes = source.slice(); // keep a copy: preview uses pdf.js, which may detach source
        const preview = await renderPdfPreview(source);
        if (!bytes.length) throw new Error("The PDF was empty after reading it. Please try attaching it again.");
        const substantial = preview.text.replace(/\s+/g, " ").trim().length >= 30;
        const method = substantial ? "pdf-text" : "pdf-ocr";
        pending.push({ bytes, url: preview.url, canvas: preview.canvas, ext: "pdf", name: file.name, pdfText: preview.text, method });
        refreshThumbs();
        toast(`PDF ready (${Math.round(bytes.length / 1024)} KB). It uploads when you save.`);
        const st = $("ocr-status");
        if (substantial) {
          const d = RL.parseReceipt(preview.text, vendors(), S.data.rules, today());
          const filled = applyParsedDraft(d, false);
          if (st) st.textContent = (filled.length ? `Read from the PDF's text and filled in ${filled.join(", ")}. Please check them.` : "Read the PDF's text but couldn't find the details. Please type them in.") + (preview.pages > 1 ? ` (${preview.pages} pages)` : "");
        } else if (st) st.textContent = "This PDF has little or no text layer. You can tap Read the receipt to scan the page, or type the details in.";
      } else {
        const out = await compressImage(file);
        pending.push({ ...out, ext: "jpg", name: file.name });
        refreshThumbs();
        toast(`Photo ready (${Math.round(out.bytes.length / 1024)} KB). It uploads when you save.`);
      }
    } catch (e) { toast(e.message || "Couldn't read that file.", true); }
  }

  async function addReceiptFiles(files) {
    const list = [...(files || [])].filter(Boolean);
    for (const f of list) {
      const ok = isPdfFile(f) || (f.type || "").startsWith("image/") || /\.(jpe?g|png|gif|webp|heic|heif)$/i.test(f.name || "");
      if (!ok) { toast(`Skipped ${f.name || "a file"} — drop a photo or PDF.`, true); continue; }
      await addReceiptFile(f);
    }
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
      if (d.amount && !val("tx-amount")) { $("tx-amount").value = RL.moneyInputText(d.amount); filled.push("amount"); }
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
    let data = clone();
    const old = id ? (kind === "expense" ? data.expenses : data.income).find((r) => r.id === id) : null;
    const rec = { ...(old || {}), id: id || RL.newId(), date, amount, property: val("tx-property"), notes: val("tx-notes") };
    let receipts = [];
    if (kind === "expense") {
      rec.vendor = val("tx-vendor"); rec.category = val("tx-category");
      const removed = (S.sheet && S.sheet.removed) || [];
      receipts = pending.map((p) => ({ path: RL.receiptPathFor(date, p.name || rec.vendor || "receipt", undefined, p.ext || "jpg"), bytes: p.bytes }));
      rec.attachments = [...(rec.attachments || []).filter((a) => !removed.includes(a.path)), ...receipts.map((r) => ({ path: r.path }))];
      if (!old) rec.source = "phone";
    } else {
      rec.type = val("tx-type");
      rec.period = rec.type === "Rent" ? val("tx-period") : "";
    }
    const recur = recurringOptionsFromForm(kind, rec);
    if (!recur.ok) { alert(recur.error); return; }
    const warnings = RL.checkEntry(S.data, kind, rec, id || "");
    if (warnings.length && !confirm(warnings.join("\n\n") + "\n\nSave anyway?")) return;
    if (kind === "expense") data.expenses = old ? data.expenses.map((r) => (r.id === id ? rec : r)) : [rec, ...data.expenses];
    else data.income = old ? data.income.map((r) => (r.id === id ? rec : r)) : [rec, ...data.income];
    let template = null, posted = [];
    if (recur.opts) {
      const r = RL.addRecurringFromTransaction(data, kind, rec, recur.opts, today(), recur.catchUp);
      data = r.data; template = r.template; posted = r.posted;
    }
    const what = `${kind === "expense" ? "Expense" : "Income"} saved — ${fmt.format(amount)}`;
    const extra = posted.length ? ` Also posted ${posted.length} due ${posted.length === 1 ? "entry" : "entries"} through today.` : "";
    if (await commit(data, receipts, template ? `${what}. It will repeat ${RL.FREQUENCY_LABEL[template.frequency].toLowerCase()}.${extra}` : what)) { closeSheet(); render(); }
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
        ${owed > 0 ? `<label class="f">Amount received<input id="pay-amount" class="amount-input" inputmode="decimal" value="${esc(RL.moneyInputText(owed))}"></label>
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
  /* ---- renters and leases (2.0.16) ---- */
  const rContact = (r) => [r.email, RL.phoneDisplay(r.phone)].filter(Boolean).join(" · ");
  // 2.0.17: phone fields show the standard format "+1 619 555-1234"; on blur the typed value is formatted, and a value
  // that can't be read stays as typed with a gentle hint (saving is never blocked).
  const phoneHintHTML = (id) => `<div class="muted phone-hint" id="${id}-hint" data-testid="phone-hint" hidden>${esc(RL.PHONE_HINT)}</div>`;
  function phoneBlur(el) {
    if (!el || !/^(rn-phone|lf-rn-phone)$/.test(el.id || "")) return;
    const r = RL.formatPhone(el.value);
    if (r.ok) el.value = r.text;
    const hint = $(el.id + "-hint");
    if (hint) hint.hidden = r.ok || !el.value.trim();
  }
  const renterRows = () => [...(S.data.renters || [])].sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()) || (a.id < b.id ? -1 : 1));
  function leaseEndingBannerHTML(limit, withLink) {
    return RL.leasesEndingSoon(S.data, today()).filter((r) => !S.prop || r.lease.property === S.prop).slice(0, limit || 3).map((r) => `<div class="banner rec-banner" data-testid="lease-banner">
      <div class="rec-banner-text">📄 <b>Lease ending ${r.daysLeft === 0 ? "today" : `in ${r.daysLeft} day${r.daysLeft === 1 ? "" : "s"}`}</b> · ${esc(r.names || "Tenant")} · ${esc(r.lease.property)} · ends ${esc(niceDate(r.lease.end))}</div>
      ${withLink ? `<div class="rec-banner-actions"><button class="btn small secondary" data-action="goto" data-tab="leases">View leases</button></div>` : ""}</div>`).join("");
  }
  function rentersView() {
    const rows = renterRows();
    return `${back()}
      <button class="btn" data-action="new-renter" data-testid="new-renter">+ Add renter</button>
      ${rows.length ? `<div class="list" style="margin-top:12px" data-testid="renter-list">${rows.map((r) => {
        const ls = RL.leasesForRenter(S.data, r.id);
        return `<button class="item" data-action="edit-renter" data-id="${esc(r.id)}" data-testid="renter-row"><div class="main"><div class="t">${esc(r.name)}</div>
          <div class="s">${esc([rContact(r), ls.length ? `${ls.length} lease${ls.length === 1 ? "" : "s"}` : "no lease yet"].filter(Boolean).join(" · "))}</div></div><span class="muted">›</span></button>`;
      }).join("")}</div>` : `<p class="center muted">No renters yet. Add the people on your leases once; pick them on a lease and their details fill in on utility invoices.</p>`}`;
  }
  function renterLeasesHTML(id) {
    const ls = RL.leasesForRenter(S.data, id);
    if (!ls.length) return "";
    return `<p class="muted" data-testid="renter-leases">On ${ls.length} lease${ls.length === 1 ? "" : "s"}: ${esc(ls.map((l) => `${l.property} (${l.start} → ${l.end || "month-to-month"})`).join("; "))}</p>`;
  }
  function renterForm(rec) {
    const r = rec || { name: "", email: "", phone: "", address: "", notes: "" };
    openSheet({
      title: rec ? "Edit renter" : "New renter",
      body: () => `<label class="f">Name<input id="rn-name" autocomplete="off" value="${esc(r.name)}" placeholder="Jane Doe"></label>
        <label class="f">Email<input id="rn-email" type="email" autocomplete="off" value="${esc(r.email)}" placeholder="jane@example.com"></label>
        <label class="f">Phone<input id="rn-phone" type="tel" autocomplete="off" value="${esc(RL.phoneDisplay(r.phone))}" placeholder="+1 555 555-0100"></label>
        ${phoneHintHTML("rn-phone")}
        <label class="f">Mailing address<textarea id="rn-address" rows="3" placeholder="Street&#10;City, ST ZIP">${esc(r.address)}</textarea></label>
        <label class="f">Notes<textarea id="rn-notes" rows="2">${esc(r.notes)}</textarea></label>
        ${rec ? renterLeasesHTML(rec.id) : ""}
        <button class="btn" data-save data-action="save-record">${rec ? "Save changes" : "Save"}</button>
        ${rec ? `<button class="btn danger" data-action="delete-record">Delete</button>` : ""}`,
      save: async () => {
        const out = { ...(rec || {}), id: rec ? rec.id : RL.newId(), name: val("rn-name"), email: val("rn-email"), phone: RL.phoneDisplay(val("rn-phone")), address: val("rn-address"), notes: val("rn-notes") };
        try { RL.cleanRenter(out); } catch (e) { alert(e.message); return; }
        const data = clone();
        data.renters = rec ? data.renters.map((x) => (x.id === out.id ? out : x)) : [...(data.renters || []), out];
        if (await commit(data, [], "Renter saved")) { closeSheet(); render(); }
      },
      del: () => deleteRenterFlow(rec.id),
    });
  }
  async function deleteRenterFlow(id) {
    const r = (S.data.renters || []).find((x) => x.id === id);
    if (!r) return;
    const ls = RL.leasesForRenter(S.data, id);
    const msg = ls.length
      ? `${r.name} is on ${ls.length} lease${ls.length === 1 ? "" : "s"}:\n${ls.map((l) => `• ${l.property} (${l.start} → ${l.end || "month-to-month"})`).join("\n")}\n\nDeleting removes them from ${ls.length === 1 ? "that lease" : "those leases"} (the lease and past invoices are kept). Delete this renter?`
      : `Delete ${r.name}?`;
    if (!confirm(msg)) return;
    if (await commit(RL.deleteRenter(clone(), id), [], "Renter deleted")) { closeSheet(); render(); }
  }
  function leasesView() {
    const rows = RL.leaseRows(S.data, today()).filter((r) => !S.prop || r.lease.property === S.prop);
    return `${back()}${filters(true)}
      ${leaseEndingBannerHTML(10, false)}
      <button class="btn" data-action="new-lease" data-testid="new-lease">+ Add lease</button>
      ${rows.length ? `<div class="list" style="margin-top:12px" data-testid="lease-list">${rows.map((r) => `<button class="item" data-action="edit-lease" data-id="${esc(r.lease.id)}" data-testid="lease-row">
        <div class="main"><div class="t">${esc(r.names || "Tenant")} <span class="pill-mini ls-${r.status}">${RL.LEASE_STATUS_LABEL[r.status]}</span></div>
        <div class="s">${esc([r.lease.property + leaseAddr(r.lease.property), `${niceDate(r.lease.start)} → ${r.lease.end ? niceDate(r.lease.end) : "month-to-month"}`, `${fmt.format(r.lease.rent)}/mo`, r.linked ? "" : "no renters linked"].filter(Boolean).join(" · "))}</div></div><span class="muted">›</span></button>`).join("")}</div>`
        : `<p class="center muted">No leases yet. Add one to track rent and fill in invoices.</p>`}`;
  }
  // The lease form keeps a draft so adding/removing renters can re-draw the sheet without losing what was typed.
  let LD = null;
  const ldRenters = () => [...(S.data.renters || []), ...LD.created];
  function ldSync() {
    const d = LD, g = (id, k) => { if ($(id)) d[k] = $(id).value; };
    g("lf-property", "property"); g("lf-start", "start"); g("lf-end", "end"); g("lf-rent", "rent"); g("lf-dueDay", "dueDay"); g("lf-depositId", "depositId"); g("lf-tenants", "tenants");
    if ($("lf-rn-name")) d.newR = { name: $("lf-rn-name").value, email: $("lf-rn-email").value, phone: RL.phoneDisplay($("lf-rn-phone").value), address: $("lf-rn-address").value };
  }
  function ldRedraw() {
    const sc = document.querySelector(".sheet"), top = sc ? sc.scrollTop : 0;
    renderSheet();
    const sc2 = document.querySelector(".sheet"); if (sc2) sc2.scrollTop = top;
  }
  function leaseFormBody() {
    const d = LD, all = ldRenters(), by = new Map(all.map((r) => [r.id, r]));
    const picked = d.renterIds.map((i) => by.get(i)).filter(Boolean), avail = all.filter((r) => !d.renterIds.includes(r.id));
    return `<label class="f">Property<select id="lf-property">${[["", "— No property —"], ...props().map((p) => [p, p])].map(([v, l]) => `<option value="${esc(v)}"${v === d.property ? " selected" : ""}>${esc(l)}</option>`).join("")}</select></label>
      <label class="f">Lease start<input id="lf-start" type="date" value="${esc(d.start)}"></label>
      <label class="f">Lease end (blank = month-to-month)<input id="lf-end" type="date" value="${esc(d.end)}"></label>
      <label class="f">Monthly rent<input id="lf-rent" inputmode="decimal" value="${esc(RL.moneyInputText(d.rent))}"></label>
      <label class="f">Rent due day<input id="lf-dueDay" type="number" inputmode="numeric" value="${esc(d.dueDay)}"></label>
      <label class="f">Security deposit<select id="lf-depositId"><option value="">—</option>${S.data.deposits.map((x) => `<option value="${esc(x.id)}"${x.id === d.depositId ? " selected" : ""}>${esc(`${x.tenant || "Deposit"} · ${fmt.format(x.amount)} (${x.status})`)}</option>`).join("")}</select></label>
      <div class="lf-renters" data-testid="lease-renters"><div class="lbl">Renters on this lease</div>
        ${picked.length ? picked.map((r, i) => `<div class="lf-r" data-testid="lease-renter"><div class="main"><b>${esc(r.name)}</b>${i === 0 ? ` <span class="pill-mini ut-sent">Primary</span>` : ""}<div class="muted">${esc(rContact(r))}</div></div>
          ${i > 0 ? `<button type="button" class="linkbtn" data-action="lf-primary" data-id="${esc(r.id)}">Make primary</button>` : ""}<button type="button" class="linkbtn" data-action="lf-remove" data-id="${esc(r.id)}">Remove</button></div>`).join("")
          : `<p class="muted">No renters linked yet. Pick people below, or type the names in the free-text field.</p>`}
        ${avail.length ? `<div class="lf-add"><select id="lf-pick" data-testid="lf-pick"><option value="">Add an existing renter…</option>${avail.map((r) => `<option value="${esc(r.id)}">${esc(r.name)}</option>`).join("")}</select><button type="button" class="btn small secondary" data-action="lf-add-existing">Add</button></div>` : ""}
        ${d.adding ? `<div class="lf-new" data-testid="lf-new"><div class="lbl">New renter</div>
          <label class="f">Name<input id="lf-rn-name" autocomplete="off" value="${esc(d.newR.name)}"></label>
          <label class="f">Email<input id="lf-rn-email" type="email" autocomplete="off" value="${esc(d.newR.email)}"></label>
          <label class="f">Phone<input id="lf-rn-phone" type="tel" autocomplete="off" value="${esc(RL.phoneDisplay(d.newR.phone))}" placeholder="+1 555 555-0100"></label>
          ${phoneHintHTML("lf-rn-phone")}
          <label class="f">Mailing address<textarea id="lf-rn-address" rows="2">${esc(d.newR.address)}</textarea></label>
          <button type="button" class="btn small" data-action="lf-create" data-testid="lf-create">Add renter to lease</button> <button type="button" class="btn small secondary" data-action="lf-cancel-new">Cancel</button></div>`
          : `<button type="button" class="btn small secondary" data-action="lf-new-renter" data-testid="lf-new-renter">+ New renter</button>`}
      </div>
      ${picked.length ? `<p class="muted" data-testid="lease-tenants-preview">Shown as: <b>${esc(RL.joinNames(picked.map((r) => r.name)))}</b> (filled in for older apps)</p>`
        : `<label class="f">Tenant name(s), free text<input id="lf-tenants" value="${esc(d.tenants)}" placeholder="Jane Doe &amp; John Doe"></label>`}
      <button class="btn" data-save data-action="save-record">${d.id ? "Save changes" : "Save"}</button>
      ${d.id ? `<button class="btn danger" data-action="delete-record">Delete</button>` : ""}`;
  }
  function leaseForm(rec) {
    const r = rec || { property: defaultProp(), dueDay: 1, start: today().slice(0, 8) + "01", end: "", rent: "", depositId: "", tenants: "", renterIds: [] };
    LD = { id: rec ? rec.id : null, base: rec || null, property: r.property || "", start: r.start || "", end: r.end || "", rent: r.rent === "" || r.rent == null ? "" : String(r.rent),
      dueDay: String(r.dueDay || 1), depositId: r.depositId || "", tenants: r.tenants || "", renterIds: [...(r.renterIds || [])], created: [], adding: false, newR: { name: "", email: "", phone: "", address: "" } };
    openSheet({ title: rec ? "Edit lease" : "New lease", body: leaseFormBody, save: saveLease, del: () => deleteRow("leases", rec.id, "lease") });
  }
  async function saveLease() {
    ldSync();
    const d = LD, names = RL.joinNames(d.renterIds.map((i) => (ldRenters().find((r) => r.id === i) || {}).name).filter(Boolean));
    const out = { ...(d.base || {}), id: d.id || RL.newId(), property: d.property, start: d.start, end: d.end, rent: RL.amountInput(d.rent), dueDay: d.dueDay, depositId: d.depositId,
      renterIds: d.renterIds, tenants: names || d.tenants.trim() };
    let clean;
    try { clean = RL.cleanLease(out); } catch (e) { alert(e.message); return; }
    const data = clone();
    data.renters = [...(data.renters || []), ...d.created.filter((r) => d.renterIds.includes(r.id))];
    data.leases = d.base ? data.leases.map((x) => (x.id === clean.id ? clean : x)) : [clean, ...data.leases];
    if (clean.depositId) data.deposits = data.deposits.map((x) => (x.id === clean.depositId ? { ...x, leaseId: clean.id } : x));
    if (await commit(data, [], "Lease saved")) { closeSheet(); render(); }
  }
  function leaseDraftAction(a, el) {
    ldSync();
    const d = LD;
    if (a === "lf-new-renter") d.adding = true;
    else if (a === "lf-cancel-new") d.adding = false;
    else if (a === "lf-add-existing") { const v = $("lf-pick") ? $("lf-pick").value : ""; if (v && !d.renterIds.includes(v)) d.renterIds.push(v); }
    else if (a === "lf-remove") d.renterIds = d.renterIds.filter((i) => i !== el.dataset.id);
    else if (a === "lf-primary") d.renterIds = [el.dataset.id, ...d.renterIds.filter((i) => i !== el.dataset.id)];
    else if (a === "lf-create") {
      let r;
      ldSync();
      try { r = RL.cleanRenter({ ...d.newR, phone: RL.phoneDisplay(d.newR.phone), id: RL.newId() }); } catch (e) { alert(e.message); return; }
      d.created.push(r); d.renterIds.push(r.id); d.adding = false; d.newR = { name: "", email: "", phone: "", address: "" };
    }
    ldRedraw();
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
  let receiptPreviewUrl = null;
  function revokeReceiptPreview() {
    if (receiptPreviewUrl) { URL.revokeObjectURL(receiptPreviewUrl); receiptPreviewUrl = null; }
  }
  function mimeForReceipt(path) {
    if (/\.pdf$/i.test(path)) return "application/pdf";
    if (/\.png$/i.test(path)) return "image/png";
    if (/\.webp$/i.test(path)) return "image/webp";
    if (/\.gif$/i.test(path)) return "image/gif";
    return "image/jpeg";
  }
  function looksLikePdf(bytes) {
    return RL.looksLikePdf(bytes);
  }
  function ensureViewerStyles() {
    if ($("rl-receipt-viewer-css")) return;
    const s = document.createElement("style");
    s.id = "rl-receipt-viewer-css";
    s.textContent = ".rcpt-view-back{position:fixed;inset:0;background:rgba(0,0,0,.55);z-index:40;display:flex;align-items:center;justify-content:center;padding:16px}"
      + ".rcpt-view-sheet{background:var(--bg);width:min(840px,96vw);max-height:92vh;overflow:auto;border-radius:16px;padding:8px 18px 18px;-webkit-overflow-scrolling:touch}"
      + ".rcpt-view-sheet .pdf-page{width:100%;height:auto;display:block;margin:0 0 12px;background:#fff;border-radius:8px}"
      + ".receipt-drop{border:2px dashed transparent;border-radius:16px;padding:4px;transition:border-color .15s,background .15s}"
      + "@media (min-width:900px){.receipt-drop{border-color:var(--line);padding:12px}.receipt-drop.dragover{border-color:var(--green);background:rgba(30,122,78,.1)}.receipt-drop-hint{display:block;margin:8px 0 0;text-align:center}}";
    document.head.appendChild(s);
  }
  function closeReceiptViewer() {
    revokeReceiptPreview();
    const root = $("receipt-viewer-root");
    if (root) root.innerHTML = "";
  }
  function openReceiptViewer(title) {
    ensureViewerStyles();
    revokeReceiptPreview();
    let root = $("receipt-viewer-root");
    if (!root) { root = document.createElement("div"); root.id = "receipt-viewer-root"; document.body.appendChild(root); }
    root.innerHTML = `<div class="rcpt-view-back" data-action="close-receipt-viewer" id="rcpt-view-back">
      <div class="rcpt-view-sheet" role="dialog" aria-modal="true" aria-labelledby="rcpt-view-title">
        <div class="sheet-head"><button type="button" class="linkbtn" data-action="close-receipt-viewer">Close</button>
          <h2 id="rcpt-view-title">${esc(title || "Receipt")}</h2><span style="width:56px"></span></div>
        <p class="muted" id="rcpt-view-status"><span class="spinner"></span> Loading…</p>
        <div id="rcpt-view-body"></div>
        <p class="toolbar" id="rcpt-view-actions"></p>
      </div>
    </div>`;
  }
  async function renderPdfPages(bytes, host) {
    const pdfjs = await loadPdfjs();
    const pdf = await pdfjs.getDocument({ data: bytes.slice() }).promise;
    host.innerHTML = "";
    const width = Math.max(280, Math.min(800, host.clientWidth || (host.parentElement && host.parentElement.clientWidth) || 700));
    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i);
      const unscaled = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: Math.min(2, width / unscaled.width) });
      const c = document.createElement("canvas");
      c.className = "pdf-page";
      c.width = Math.round(viewport.width);
      c.height = Math.round(viewport.height);
      c.setAttribute("data-page", String(i));
      host.appendChild(c);
      await page.render({ canvasContext: c.getContext("2d"), viewport }).promise;
    }
    return pdf.numPages;
  }
  // In-app viewer (pdf.js canvases / <img>). Does not replace the transaction form.
  async function viewReceipt(path, knownBytes) {
    const name = String(path || "receipt").split("/").pop();
    openReceiptViewer(name);
    try {
      const bytes = knownBytes || await S.ledger.receiptBytes(path);
      const type = mimeForReceipt(path || name);
      if (!bytes || !bytes.length) throw new Error("The receipt file is empty.");
      const url = URL.createObjectURL(new Blob([bytes], { type }));
      receiptPreviewUrl = url;
      const status = $("rcpt-view-status"), body = $("rcpt-view-body"), actions = $("rcpt-view-actions");
      if (!status || !body) return;
      status.textContent = name;
      if (actions) actions.innerHTML = `<a class="btn secondary" href="${url}" download="${esc(name)}">Download</a>
        <button type="button" class="btn secondary" data-action="receipt-open-tab">Open in new tab</button>`;
      if (type === "application/pdf") {
        if (!looksLikePdf(bytes)) {
          body.innerHTML = `<p class="muted">This file doesn't look like a readable PDF. You can still download it and try opening it on this computer.</p>`;
        } else {
          body.innerHTML = `<div id="rcpt-pages"><p class="muted">Reading PDF…</p></div>`;
          const host = $("rcpt-pages");
          const pages = await renderPdfPages(bytes, host || body);
          if ($("rcpt-view-status") && $("rcpt-pages")) $("rcpt-view-status").textContent = name + (pages > 1 ? ` · ${pages} pages` : "");
        }
      } else {
        body.innerHTML = `<img class="full" id="rcpt-img" src="${url}" alt="receipt">`;
      }
    } catch (e) {
      const status = $("rcpt-view-status");
      if (status) status.textContent = e.message || "Couldn't open that receipt.";
    }
  }
  function viewPending(idx) {
    const rec = pending[idx];
    if (!rec || !rec.bytes) return;
    const hasExt = /\.[A-Za-z0-9]{1,5}$/.test(rec.name || "");
    const path = hasExt ? rec.name : `${rec.name || "receipt"}.${rec.ext || "jpg"}`;
    viewReceipt(path, rec.bytes);
  }
  function openReceiptInTab() {
    const pages = [...document.querySelectorAll("#rcpt-pages canvas")];
    if (pages.length) {
      const imgs = pages.map((c) => `<img src="${c.toDataURL("image/jpeg", 0.88)}" style="width:100%;display:block;margin:0 0 8px">`).join("");
      const title = ($("rcpt-view-title") || {}).textContent || "Receipt";
      const u = URL.createObjectURL(new Blob([`<!doctype html><title>${esc(title)}</title><body style="margin:0;background:#222">${imgs}</body>`], { type: "text/html" }));
      window.open(u, "_blank", "noopener");
      setTimeout(() => URL.revokeObjectURL(u), 60000);
      return;
    }
    if (receiptPreviewUrl) window.open(receiptPreviewUrl, "_blank", "noopener");
  }

  async function withLibs() {
    const [ExcelJS, JSZip] = await Promise.all([loadExcelJS(), loadJSZip()]);
    return { ExcelJS, JSZip };
  }
  async function receiptMapFor(data, year) {
    const y = String(year);
    const paths = (data.expenses || []).filter((r) => !year || r.date.startsWith(y)).flatMap((r) => (r.attachments || []).map((a) => a.path));
    toast("Downloading receipts from GitHub…");
    return S.ledger.receiptMap(paths);
  }
  async function exportTaxPackage() {
    try {
      showSaving(true);
      const libs = await withLibs();
      const receipts = await receiptMapFor(S.data, S.year);
      const bytes = await RL.buildTaxPackage(S.data, S.year, receipts, libs);
      downloadBytes(`rental-ledger-tax-package-${S.year}.zip`, bytes, "application/zip");
      toast(`Tax package for ${S.year} downloaded.`);
    } catch (e) { alert(e.message || "Couldn't build the tax package."); }
    finally { showSaving(false); }
  }
  async function makeWorkbook(kind) {
    const ExcelJS = await loadExcelJS();
    const wb = new ExcelJS.Workbook();
    wb.creator = "Rental Ledger";
    const money = '"$"#,##0.00;[Red]-"$"#,##0.00';
    const year = S.year, prop = S.prop || "";
    if (kind !== "pnl") {
      const ws = wb.addWorksheet("Transactions");
      const cols = kind === "year"
        ? ["Type", "Date", "Property", "Vendor/Source", "Category", "Amount", "Notes"]
        : ["ID", "Type", "Date", "Property", "Vendor or Source", "Category", "Amount", "Notes"];
      ws.addRow(cols);
      const inc = S.data.income.filter((r) => kind !== "year" || r.date.startsWith(String(year)));
      const exp = S.data.expenses.filter((r) => kind !== "year" || r.date.startsWith(String(year)));
      const rows = [
        ...exp.map((r) => kind === "year"
          ? ["Expense", r.date, r.property, r.vendor, r.category, r.amount, r.notes]
          : [r.id, "Expense", r.date, r.property, r.vendor, r.category, r.amount, r.notes]),
        ...inc.map((r) => kind === "year"
          ? ["Income", r.date, r.property, r.type, "", r.amount, r.notes]
          : [r.id, "Income", r.date, r.property, "", r.type, r.amount, r.notes]),
      ].sort((a, b) => (a[kind === "year" ? 1 : 2] < b[kind === "year" ? 1 : 2] ? 1 : -1));
      rows.forEach((r) => ws.addRow(r));
      const amtCol = kind === "year" ? 6 : 7;
      ws.getColumn(amtCol).numFmt = money;
      ws.columns.forEach((c, i) => { c.width = [14, 10, 12, 18, 22, 24, 12, 30][i] || 14; });
    }
    if (kind !== "year") {
      const p = RL.pnl(S.data, year, prop || null);
      const est = RL.propertyEstimates(S.data, year, prop || null);
      const ws = wb.addWorksheet("P&L Summary");
      ws.addRow([`Profit & Loss — ${year} — ${prop || "All properties"}`]);
      ws.getCell("A1").font = { bold: true, size: 14 };
      ws.addRow([]);
      ws.addRow(["Income", "Amount"]);
      Object.entries(p.incomeByType).sort((a, b) => a[0].localeCompare(b[0])).forEach(([k, v]) => ws.addRow([k, v]));
      ws.addRow(["Total income", p.totalIncome]);
      ws.addRow([]);
      ws.addRow(["Expenses", "Amount"]);
      Object.entries(p.expensesByCategory).forEach(([k, v]) => ws.addRow([k, v]));
      ws.addRow(["Total expenses", p.totalExpenses]);
      ws.addRow(["Net income", p.net]);
      ws.addRow([]);
      ws.addRow(["Est. depreciation (27.5-yr straight-line)", est.totalDepreciation]);
      ws.addRow(["Est. property tax", est.totalPropertyTax]);
      ws.getColumn(2).numFmt = money;
    }
    const buf = await wb.xlsx.writeBuffer();
    return buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  }
  async function exportWorkbook() {
    try { downloadBytes("rental-ledger.xlsx", await makeWorkbook("full"), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"); toast("Workbook downloaded."); }
    catch (e) { alert(e.message || "Couldn't build the workbook."); }
  }
  async function exportPnl() {
    try { downloadBytes(`pnl-${S.year}.xlsx`, await makeWorkbook("pnl"), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"); toast("P&L downloaded."); }
    catch (e) { alert(e.message || "Couldn't build the P&L."); }
  }
  async function exportYearXlsx() {
    try { downloadBytes(`transactions-${S.year}.xlsx`, await makeWorkbook("year"), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"); toast("Transactions downloaded."); }
    catch (e) { alert(e.message || "Couldn't build the spreadsheet."); }
  }
  async function importWorkbookFile(file) {
    if (!file) return;
    const result = $("import-result");
    try {
      if (result) result.textContent = "Reading the workbook…";
      const ExcelJS = await loadExcelJS();
      const bytes = new Uint8Array(await file.arrayBuffer());
      const replace = !!($("replace-mode") && $("replace-mode").checked);
      const res = await RL.importWorkbook(S.data, bytes, replace, ExcelJS);
      const missing = RL.propertiesMissingDetails(res.next);
      const msg = `From Excel: ${res.added} added, ${res.updated} updated` + (replace ? `, ${res.removed} removed` : "")
        + (res.skipped ? `, ${res.skipped} row${res.skipped > 1 ? "s" : ""} skipped (missing date/amount or unknown type)` : "") + "."
        + (missing.length ? ` ${missing.join(", ")} appear in the workbook but aren't in your property list yet. Add ${missing.length === 1 ? "it" : "them"} on the Properties page (nothing was added automatically).` : "");
      if (!(res.added + res.updated + res.removed)) { if (result) result.textContent = msg; toast(msg); return; }
      if (!confirm(msg + "\n\nSave these changes to GitHub?")) { if (result) result.textContent = "Upload cancelled."; return; }
      if (await commit(res.next, [], "Ledger updated from Excel")) {
        if (result) result.textContent = msg + " Saved to GitHub.";
        render();
        const el = $("import-result"); if (el) el.textContent = msg + " Saved to GitHub.";
      }
    } catch (e) {
      const m = e.message || "Couldn't read that workbook. Make sure it's an .xlsx file with a Transactions sheet.";
      if (result) result.textContent = m; else alert(m);
    }
  }
  async function exportBackup() {
    try {
      showSaving(true);
      const JSZip = await loadJSZip();
      toast("Downloading every file and receipt from GitHub…");
      const paths = await S.ledger.walkReceipts();
      const receipts = await S.ledger.receiptMap(paths);
      const entries = RL.backupEntries(S.ledger.texts, Object.entries(receipts).map(([path, bytes]) => ({ path, bytes })));
      const bytes = await RL.zipEntries(entries, JSZip);
      downloadBytes(`rental-ledger-backup-${today()}.zip`, bytes, "application/zip");
      toast("Backup downloaded.");
    } catch (e) { alert(e.message || "Couldn't build the backup."); }
    finally { showSaving(false); }
  }

  const SCAN_METHODS = { "pdf-text": "Read from the PDF's text", "pdf-ocr": "Read from the scanned PDF pages", "ocr": "Read from the photo" };
  function handleScanFiles(fileList) {
    if (!fileList || !fileList.length) return;
    Array.from(fileList).forEach((file) => {
      const item = { file, status: "reading", preview: "", draft: null, meta: "", error: "", pending: null };
      scanItems.push(item);
      processScanItem(item);
    });
    render();
  }
  async function processScanItem(item) {
    try {
      const file = item.file;
      if (isPdfFile(file)) {
        const source = new Uint8Array(await file.arrayBuffer());
        const bytes = source.slice();
        const preview = await renderPdfPreview(source);
        if (!bytes.length) throw new Error("The PDF was empty after reading it. Please try attaching it again.");
        item.preview = preview.url;
        item.pending = { bytes, url: preview.url, canvas: preview.canvas, ext: "pdf", name: file.name };
        const substantial = preview.text.replace(/\s+/g, " ").trim().length >= 30;
        let d = {};
        if (substantial) {
          d = RL.parseReceipt(preview.text, vendors(), S.data.rules, today());
          item.meta = `${SCAN_METHODS["pdf-text"]}.`;
        } else {
          item.meta = "This PDF has little or no text layer. Please type the details (the desktop app can rescan it later).";
        }
        item.draft = scanDraft(d);
        item.status = "done";
      } else {
        const out = await compressImage(file);
        item.preview = out.url;
        item.pending = { ...out, ext: "jpg", name: file.name };
        item.draft = scanDraft({});
        item.meta = "Photo attached. You can add it and type the details, or open it later. Optional text reading is on the Add form.";
        item.status = "done";
        // Best-effort OCR of the last photo is skipped here to keep batch add snappy; user can use Add > Read the receipt.
      }
    } catch (e) {
      item.status = "error";
      item.error = (e && e.message) || (isPdfFile(item.file)
        ? "Couldn't read that PDF. Make sure it isn't password-protected."
        : "Couldn't read this receipt.");
    }
    if (S.tab === "scan") render();
  }
  function scanDraft(d) {
    return {
      date: d.date && /^\d{4}-\d{2}-\d{2}$/.test(d.date) ? d.date : today(),
      amount: d.amount ? Number(d.amount).toFixed(2) : "",
      vendor: d.vendor || "",
      category: RL.EXPENSE_CATEGORIES.includes(d.category) ? d.category : "Other",
      property: S.cfg.defaultProperty || (S.data.properties[0] && S.data.properties[0].name) || "",
      notes: "",
    };
  }
  async function saveScanItems() {
    const ready = scanItems.filter((it) => it.status === "done");
    const valid = ready.filter((it) => it.draft.date && Number(RL.amountInput(it.draft.amount)) > 0);
    if (valid.length < ready.length) { alert("Each receipt needs a date and an amount above zero before it can be saved."); return; }
    if (!valid.length) return;
    const data = clone();
    const receipts = [];
    for (const it of valid) {
      const rec = { id: RL.newId(), date: it.draft.date, amount: Number(RL.amountInput(it.draft.amount)), vendor: it.draft.vendor,
        category: it.draft.category, property: it.draft.property, notes: it.draft.notes, source: "phone", attachments: [] };
      if (it.pending) {
        const path = RL.receiptPathFor(rec.date, it.pending.name || rec.vendor || "receipt", rec.id, it.pending.ext || "jpg");
        rec.attachments = [{ path }];
        receipts.push({ path, bytes: it.pending.bytes });
      }
      data.expenses = [rec, ...data.expenses];
    }
    if (await commit(data, receipts, `${valid.length} expense${valid.length === 1 ? "" : "s"} saved`)) {
      scanItems = scanItems.filter((it) => it.status !== "done");
      render();
    }
  }


  /* ---------------------------------------------------------------- utility invoices (2.0.14) */
  const UT_TYPE_OPTIONS = RL.UTILITY_BILL_TYPES;
  /* ---- gas / electric split (2.0.15) ---- */
  const utSplitOf = (u, b) => (u.splits && u.splits[b.id]) || null;
  function utBills(u) {
    const bills = RL.utilityBills(S.data, u.property, u.month, u.types);
    for (const b of bills) {
      if (!RL.isSplittable(b)) continue;
      const d = utSplitOf(u, b);
      if (d && d.applied && RL.checkSplit(b.amount, d.gas, d.electric).ok) {
        b.split = { gas: Number(RL.amountInput(d.gas)), electric: Number(RL.amountInput(d.electric)), ...(d.cca ? { cca: true } : {}) };
        b.defaultParts = { gas: b.category !== "Telecom" && RL.utilitySettings(S.data.properties.find((p) => p.name === u.property)).includedTypes.includes("gas"),
          electric: b.category !== "Telecom" && RL.utilitySettings(S.data.properties.find((p) => p.name === u.property)).includedTypes.includes("electric") };
      } else { delete b.split; delete b.defaultParts; }
    }
    return bills;
  }
  function utInitSplits(u) {
    u.splits = {}; u.splitInfo = {};
    for (const b of RL.utilityBills(S.data, u.property, u.month, u.types)) {
      const saved = (S.data.utilitySplits || {})[b.id];
      if (RL.isSplittable(b) && saved && RL.checkSplit(b.amount, saved.gas, saved.electric).ok) {
        u.splits[b.id] = { gas: String(saved.gas), electric: String(saved.electric), cca: !!saved.cca, source: saved.source || "manual", applied: true };
      }
    }
  }
  const utSplitPayload = (u) => {
    const out = {};
    for (const [id, d] of Object.entries(u.splits || {})) out[id] = d.applied ? { gas: Number(RL.amountInput(d.gas)), electric: Number(RL.amountInput(d.electric)), ...(d.cca ? { cca: true } : {}), source: d.source || "manual" } : null;
    return out;
  };
  // the keys a bill stands for in the included list
  const utKeys = (b) => (b.split ? RL.SPLIT_PARTS.map((p) => RL.partKey(b.id, p)) : [b.id]);
  function utDefaultKeysFor(b) { return b.split ? RL.SPLIT_PARTS.filter((p) => b.defaultParts[p]).map((p) => RL.partKey(b.id, p)) : (b.defaultInclude ? [b.id] : []); }
  function utSyncIncluded(u, before, after) {
    // keep the user's ticks when a bill gains or loses its split
    for (const b of after) {
      const a = before.find((x) => x.id === b.id);
      if (!a || !!a.split === !!b.split) continue;
      const wasOn = utKeys(a).some((k) => u.included.includes(k));
      u.included = u.included.filter((k) => !utKeys(a).includes(k) && !utKeys(b).includes(k));
      if (wasOn) u.included.push(...(b.split ? RL.SPLIT_PARTS.map((p) => RL.partKey(b.id, p)) : [b.id]));
      else if (!a.split && b.split) { /* was unticked: stays unticked */ }
    }
  }
  function utSplitPanelHTML(b, u) {
    if (!RL.isSplittable(b)) return "";
    const d = utSplitOf(u, b) || { gas: "", electric: "", applied: false };
    const info = (u.splitInfo || {})[b.id];
    const chk = RL.checkSplit(b.amount, d.gas, d.electric);
    const hasPdf = (b.attachments || []).some((a) => /\.pdf$/i.test(a.path || a.name || ""));
    const hasAny = (b.attachments || []).length > 0;
    const status = d.applied && chk.ok ? `<span class="ut-ok" data-testid="ut-split-ok">Split saved with the invoice: Gas ${fmt.format(Number(RL.amountInput(d.gas)))} · Electric ${fmt.format(Number(RL.amountInput(d.electric)))}</span>`
      : (d.gas !== "" || d.electric !== "") && !chk.ok ? `<span class="ut-bad" data-testid="ut-split-bad">${esc(chk.message)}</span>` : "";
    let choice = "";
    if (info && info.choice) {
      const c = info.choice;
      choice = `<div class="banner ut-choice" data-testid="ut-split-choice"><div>${esc(c.message)}</div><div class="rec-banner-actions" style="margin-top:6px">
        <button type="button" class="btn small" data-action="ut-split-choice" data-id="${esc(b.id)}" data-use="bill">Use the bill's amounts (${fmt.format(c.sum)})</button>
        <button type="button" class="btn small secondary" data-action="ut-split-choice" data-id="${esc(b.id)}" data-use="expense">Fit to this expense (${fmt.format(c.bill)})</button></div></div>`;
    } else if (info && info.message) {
      choice = `<p class="${info.warn ? "ut-bad" : "muted"}" data-testid="ut-split-msg" style="margin:6px 0 0">${esc(info.message)}</p>`;
    }
    return `<div class="ut-split" data-testid="ut-split">
      <div class="ut-split-title">Split gas and electric <span class="muted">(bill ${fmt.format(b.amount)})</span></div>
      <div class="ut-split-fields">
        <label class="f">Gas ($)<input inputmode="decimal" data-ut-split="gas" data-id="${esc(b.id)}" value="${esc(RL.moneyInputText(d.gas))}" placeholder="0.00"></label>
        <label class="f">Electric ($)<input inputmode="decimal" data-ut-split="electric" data-id="${esc(b.id)}" value="${esc(RL.moneyInputText(d.electric))}" placeholder="bill − gas"></label>
      </div>
      <div class="ut-split-actions">
        ${hasAny ? `<button type="button" class="btn small secondary" data-action="ut-read-bill" data-id="${esc(b.id)}">${hasPdf ? "Read from attached bill" : "Read from attached receipt"}</button>` : ""}
        ${d.applied ? `<button type="button" class="btn small secondary" data-action="ut-unsplit" data-id="${esc(b.id)}">Remove split</button>` : ""}
      </div>
      ${status ? `<div style="margin-top:4px">${status}</div>` : ""}
      ${choice}
      ${!d.applied && !(info && info.message) ? `<p class="muted" style="margin:6px 0 0">Enter the Gas amount from your bill's Summary of Current Charges; Electric is filled in as bill − gas.</p>` : ""}
    </div>`;
  }
  function utPartRowsHTML(b, u) {
    return `<div class="ut-parts" data-testid="ut-parts">${RL.SPLIT_PARTS.map((p) => { const k = RL.partKey(b.id, p), on = u.included.includes(k);
      return `<label class="ut-chk ut-part${on ? "" : " off"}"><input type="checkbox" data-ut-bill="${esc(k)}"${on ? " checked" : ""} aria-label="Include ${p} of ${esc(b.vendor)}"><span class="ut-bill-main"><b>${p === "gas" ? "Gas" : "Electric"}</b></span><span class="amt">${fmt.format(b.split[p])}</span></label>`; }).join("")}</div>`;
  }
  function utGroupsHTML(lines, includedTypes) {
    const groups = RL.utilityGroups({ items: lines });
    if (!groups.length) return "";
    return `<div class="ut-groups" data-testid="ut-groups">${groups.map((g) => `<div class="ut-group"><div class="r hd"><span>${esc(g.label)}</span><span>${fmt.format(g.subtotal)}</span></div>
      ${g.lines.map((l) => `<div class="r ln"><span>${esc(l.detail)}</span><span>${fmt.format(l.amount)}</span></div>`).join("")}</div>`).join("")}</div>`;
  }
  function utDupHTML(u, lines) {
    return RL.utilityDuplicateWarnings(S.data, u.property, u.month, lines).map((w) => `<p class="banner ut-dup" data-testid="ut-dup">${esc(w)}</p>`).join("");
  }
  // Typing in a split field: the other part is filled as bill − typed (auto-balance).
  function utSplitInput(t) {
    const u = S.util;
    if (!u) return;
    const id = t.dataset.id, part = t.dataset.utSplit;
    const b = RL.utilityBills(S.data, u.property, u.month, u.types).find((x) => x.id === id);
    if (!b) return;
    const before = utBills(u);
    const d = u.splits[id] || (u.splits[id] = { gas: "", electric: "", applied: false, source: "manual" });
    const bal = RL.balanceSplit(b.amount, part, t.value);
    d[part] = t.value;
    const other = part === "gas" ? "electric" : "gas";
    d[other] = t.value === "" ? "" : String(bal[other]);
    d.source = "manual";
    const chk = RL.checkSplit(b.amount, d.gas, d.electric);
    d.applied = chk.ok;
    utSyncIncluded(u, before, utBills(u));
    const oe = document.querySelector(`[data-ut-split="${other}"][data-id="${CSS.escape(id)}"]`);
    if (oe) oe.value = d[other];
    utRefreshSplitArea(u, id);
  }
  // Re-render everything except the split inputs themselves, so typing keeps focus.
  function utRefreshSplitArea(u, id) {
    const y = window.scrollY;
    const keep = document.activeElement;
    const sel = keep && keep.dataset && keep.dataset.utSplit ? { id: keep.dataset.id, part: keep.dataset.utSplit, pos: keep.selectionStart } : null;
    render();
    if (sel) { const el = document.querySelector(`[data-ut-split="${sel.part}"][data-id="${CSS.escape(sel.id)}"]`); if (el) { el.focus(); try { el.setSelectionRange(sel.pos, sel.pos); } catch (e) { /* number inputs */ } } }
    window.scrollTo(0, y);
  }
  function utApplySplit(u, id, gas, electric, extra) {
    const before = utBills(u);
    u.splits[id] = { gas: String(gas), electric: String(electric), applied: true, source: "receipt", ...(extra || {}) };
    utSyncIncluded(u, before, utBills(u));
  }
  function utUnsplit(id) {
    const u = S.util;
    const before = utBills(u);
    u.splits[id] = { gas: "", electric: "", applied: false };
    if (u.splitInfo) delete u.splitInfo[id];
    utSyncIncluded(u, before, utBills(u));
    render();
  }
  function utChoice(id, use) {
    const u = S.util;
    const info = u.splitInfo[id];
    if (!info || !info.choice) return;
    const c = info.choice;
    if (use === "bill") utApplySplit(u, id, c.gas, c.electric, { cca: c.cca });
    else { const g = Math.min(c.gas, c.bill); utApplySplit(u, id, g, RL.balanceSplit(c.bill, "gas", g).electric, { cca: c.cca }); }   // keep Gas from the bill, Electric = expense − gas
    // "use the bill's amounts" can leave a split that doesn't add up to the expense: then it stays unapplied and shows the mismatch
    const b = RL.utilityBills(S.data, u.property, u.month, u.types).find((x) => x.id === id);
    const d = u.splits[id];
    d.applied = RL.checkSplit(b.amount, d.gas, d.electric).ok;
    u.splitInfo[id] = { message: d.applied ? "Split filled in from the bill." : RL.checkSplit(b.amount, d.gas, d.electric).message + " Adjust the amounts so they add up to the expense.", warn: !d.applied };
    render();
  }
  async function utPdfText(bytes) {
    const pdfjs = await loadPdfjs();
    const pdf = await pdfjs.getDocument({ data: asUint8(bytes).slice() }).promise;
    let text = "";
    for (let i = 1; i <= Math.min(pdf.numPages, 4); i++) {
      const tc = await (await pdf.getPage(i)).getTextContent();
      text += tc.items.map((it) => it.str).join(" ") + "\n";
    }
    return text;
  }
  async function utOcrCanvas(source) {
    const T = await loadTesseract();
    const worker = await T.createWorker("eng", 1);
    try { return (await worker.recognize(source)).data.text; } finally { await worker.terminate(); }
  }
  // Read the attached bill: PDF text layer first, then OCR of the rendered page / photo.
  async function utReadBillText(bytes) {
    if (RL.looksLikePdf(bytes)) {
      let text = "";
      try { text = await utPdfText(bytes); } catch (e) { text = ""; }
      if (RL.parseUtilitySummary(text).found || text.replace(/\s+/g, "").length >= 25) return { text, method: "pdf-text" };
      try {
        const pdfjs = await loadPdfjs();
        const pdf = await pdfjs.getDocument({ data: asUint8(bytes).slice() }).promise;
        const page = await pdf.getPage(1);
        const vp = page.getViewport({ scale: 2 });
        const c = document.createElement("canvas"); c.width = vp.width; c.height = vp.height;
        await page.render({ canvasContext: c.getContext("2d"), viewport: vp }).promise;
        return { text: await utOcrCanvas(c), method: "pdf-ocr" };
      } catch (e) { return { text, method: "none" }; }
    }
    try {
      const url = URL.createObjectURL(new Blob([bytes]));
      try { return { text: await utOcrCanvas(url), method: "ocr" }; } finally { URL.revokeObjectURL(url); }
    } catch (e) { return { text: "", method: "none" }; }
  }
  async function utReadBill(id) {
    const u = S.util;
    const b = RL.utilityBills(S.data, u.property, u.month, u.types).find((x) => x.id === id);
    if (!b) return;
    u.splitInfo = u.splitInfo || {};
    const atts = (b.attachments || []).filter((a) => a.path);
    if (!atts.length) { u.splitInfo[id] = { message: "No receipt is attached to this bill. Enter the Gas amount from your bill's Summary of Current Charges.", warn: true }; render(); return; }
    u.splitInfo[id] = { message: "Reading the attached bill…" }; render();
    let summary = null, lastErr = "";
    for (const a of atts) {
      try {
        const bytes = await S.ledger.receiptBytes(a.path);
        const r = await utReadBillText(bytes);
        const sm = RL.parseUtilitySummary(r.text);
        if (sm.found) { summary = sm; break; }
      } catch (e) { lastErr = e.message || ""; }
    }
    if (S.util !== u) return;
    if (!summary) {
      u.splitInfo[id] = { message: `Couldn't find the Summary of Current Charges on the attached bill${lastErr ? ` (${lastErr})` : ""}. Enter the Gas amount from your bill's Summary of Current Charges.`, warn: true };
      render(); return;
    }
    const res = RL.splitFromSummary(summary, b.amount);
    if (res.status === "match") {
      utApplySplit(u, id, res.gas, res.electric, { cca: res.cca });
      u.splitInfo[id] = { message: res.message };
    } else {
      u.splitInfo[id] = { choice: res };
    }
    render();
  }
  const utMonthStart = () => {
    let y = Number(today().slice(0, 4)), m = Number(today().slice(5, 7)) - 1;
    if (m < 1) { m = 12; y -= 1; }
    return `${y}-${String(m).padStart(2, "0")}`;
  };
  function utNew(property, month, inv) {
    const prop = (S.data.properties || []).find((p) => p.name === property);
    const st = RL.utilitySettings(prop);
    const bills = RL.utilityBills(S.data, property, month);
    const t = today();
    return { property, month, types: {}, included: inv ? utIncludedFromInvoice(inv) : null,
      tenant: inv ? inv.tenant : RL.utilityTenant(S.data, property, month), allowance: String(inv ? inv.allowance : st.allowance),
      invoiceDate: inv ? inv.invoice_date : t, dueDate: inv ? inv.due_date : RL.addDaysISO(t, RL.DEFAULT_INVOICE_DUE_DAYS), dueTouched: !!inv,
      notes: inv ? inv.notes : st.notes, landlord: inv && inv.landlord ? inv.landlord : ((S.data.taxSettings && S.data.taxSettings.landlord) || ""),
      editingId: inv ? inv.id : "", splits: null, splitInfo: {} };
  }
  function utIncludedFromInvoice(inv) {
    return inv.items.map((i) => (i.part ? RL.partKey(i.id, i.part) : i.id));
  }
  function utReady(u) {
    if (!u) return u;
    if (!u.splits) utInitSplits(u);
    if (!u.included) u.included = RL.utilityDefaultIds(utBills(u));
    return u;
  }
  function utEnsure() {
    const names = props();
    if (S.util && names.includes(S.util.property)) return utReady(S.util);
    const billing = (S.data.properties || []).find((p) => RL.utilitySettings(p).enabled);
    const property = (billing && billing.name) || defaultProp() || names[0] || "";
    S.util = property ? utNew(property, utMonthStart()) : null;
    return utReady(S.util);
  }
  const utTypesText = (types) => { const l = RL.UTILITY_TYPES.filter((t) => types.includes(t)).map((t) => RL.UTILITY_TYPE_LABEL[t].toLowerCase()); return l.length ? l[0][0].toUpperCase() + l.join(", ").slice(1) : "No"; };
  function utilityBannerHTML(limit) {
    const items = RL.utilityReminders(S.data, today());
    if (!items.length) return "";
    return items.slice(0, limit || 3).map((r) => `<div class="banner rec-banner" data-testid="util-banner"><div class="rec-banner-text">🧾 <b>${esc(r.label)}</b> · ${esc(r.property)} · ${r.bills} bill${r.bills === 1 ? "" : "s"}, ${fmt.format(r.total)}</div>
      <div class="rec-banner-actions"><button class="btn small" data-action="ut-start" data-property="${esc(r.property)}" data-month="${r.month}">Create invoice</button></div></div>`).join("");
  }
  // Who the invoice is addressed to: every renter on the active lease (primary first), with their contact details.
  function utBillToHTML(u) {
    const bt = RL.utilityBillTo(S.data, u.property, u.month);
    if (!bt.lease) return `<p class="muted" data-testid="ut-billto">No lease covers ${esc(RL.monthLabel(u.month))} for this property, so type the tenant above.</p>`;
    if (!bt.linked) return `<p class="muted" data-testid="ut-billto">No renters are linked to this lease, so its tenant text is used. Link renters under More ▸ Leases to add their email, phone and address to the invoice.</p>`;
    return `<div class="ut-billto" data-testid="ut-billto"><div class="lbl">Bill to (from the lease)</div>${bt.bill_to.map((r, i) => `<div class="ut-bt-r" data-testid="ut-billto-renter"><b>${esc(r.name)}</b>${i === 0 && bt.bill_to.length > 1 ? " (primary)" : ""}
      <div class="muted">${esc([r.email, RL.phoneDisplay(r.phone)].filter(Boolean).join(" · "))}${r.address ? `<br>${esc(r.address).replace(/\n/g, "<br>")}` : ""}</div></div>`).join("")}</div>`;
  }
  function utStatusPill(s) { return `<span class="pill-mini ut-${s}">${esc(RL.UTILITY_STATUS_LABEL[s] || s)}</span>`; }
  function utBillRow(b, u) {
    if (b.split) {
      const anyOn = RL.SPLIT_PARTS.some((p) => u.included.includes(RL.partKey(b.id, p)));
      return `<div class="ut-bill ut-splitbill${anyOn ? "" : " off"}" data-testid="ut-bill">
      <div class="ut-chk"><span class="ut-bill-main"><b>${esc(b.vendor || "(no vendor)")}</b><span class="s">${esc(niceDate(b.date))} · ${esc(b.category)} · split into gas and electric</span></span></div>
      <select class="ut-type" data-ut-type="${esc(b.id)}" aria-label="Type of ${esc(b.vendor)}">${UT_TYPE_OPTIONS.map((t) => `<option value="${t}"${b.type === t ? " selected" : ""}>${esc(RL.utilityTypeLabel(t))}</option>`).join("")}</select>
      <span class="amt">${fmt.format(b.amount)}</span>
      ${utPartRowsHTML(b, u)}${utSplitPanelHTML(b, u)}</div>`;
    }
    const on = u.included.includes(b.id);
    return `<div class="ut-bill${on ? "" : " off"}" data-testid="ut-bill">
      <label class="ut-chk"><input type="checkbox" data-ut-bill="${esc(b.id)}"${on ? " checked" : ""} aria-label="Include ${esc(b.vendor)}"><span class="ut-bill-main"><b>${esc(b.vendor || "(no vendor)")}</b><span class="s">${esc(niceDate(b.date))} · ${esc(b.category)}</span></span></label>
      <select class="ut-type" data-ut-type="${esc(b.id)}" aria-label="Type of ${esc(b.vendor)}">${UT_TYPE_OPTIONS.map((t) => `<option value="${t}"${b.type === t ? " selected" : ""}>${esc(RL.utilityTypeLabel(t))}</option>`).join("")}</select>
      <span class="amt">${fmt.format(b.amount)}</span>${utSplitPanelHTML(b, u)}</div>`;
  }
  function utilityInvoiceListHTML() {
    const list = (S.data.utilityInvoices || []).filter((i) => !S.prop || i.property === S.prop).slice().sort((a, b) => b.month.localeCompare(a.month) || b.number.localeCompare(a.number));
    if (!list.length) return `<p class="center muted">No utility invoices yet. Build one above.</p>`;
    const months = [...new Set(list.map((i) => i.month))];
    return months.map((m) => `<div class="group">${esc(RL.monthLabel(m))}</div><div class="list">${list.filter((i) => i.month === m).map((i) => `<button class="item ut-inv" data-action="ut-open" data-id="${esc(i.id)}" data-testid="ut-invoice">
      <div class="main"><div class="t">${esc(i.number)} ${utStatusPill(i.status)}</div><div class="s">${esc([i.property + (i.property_address ? `, ${RL.addressLine(i.property_address)}` : ""), i.tenant || "no tenant", `due ${niceDate(i.due_date)}`].join(" · "))}</div></div>
      <div class="amt">${fmt.format(i.amount_due)}</div></button>`).join("")}</div>`).join("");
  }
  function utilitiesView() {
    const u = utEnsure();
    if (!u) return `${back()}<div class="card muted">Add a property first (Properties), then come back to build a utility invoice.</div>`;
    const bills = utBills(u);
    const totals = RL.utilityTotals(bills, u.included, u.allowance === "" ? 0 : u.allowance);
    const lines = RL.utilityLines(bills, u.included);
    const prop = S.data.properties.find((p) => p.name === u.property);
    const st = RL.utilitySettings(prop);
    const existing = RL.liveInvoice(S.data, u.property, u.month);
    const edit = u.editingId ? S.data.utilityInvoices.find((i) => i.id === u.editingId) : null;
    const propAddr = utPropAddr(u, edit);
    const number = edit ? edit.number : RL.utilityInvoiceNumber(u.property, u.month, S.data.utilityInvoices || []);
    return `${back()}${utilityBannerHTML(3)}
      <div class="card" data-testid="ut-builder"><h2>${edit ? `Edit invoice ${esc(edit.number)}` : "New utility invoice"}</h2>
        <div class="form-grid">
          <label class="f">Property<select id="ut-property" data-ut="property">${options(props(), u.property)}</select></label>
          <label class="f">Billing month<input id="ut-month" type="month" data-ut="month" value="${esc(u.month)}"></label>
        </div>
        ${propAddr ? `<p class="muted" data-testid="ut-prop-address" style="margin:6px 0 0">Property: ${esc(u.property)}, ${esc(RL.addressLine(propAddr)).replace(/\n/g, ", ")}</p>` : ""}
        ${st.enabled ? "" : `<p class="muted">Utility billing is off for this property, so you won't get month-end reminders. Turn it on under Properties → Edit.</p>`}
        ${existing && !edit ? `<p class="banner">An invoice for ${esc(RL.monthLabel(u.month))} already exists (${esc(existing.number)}, ${esc(RL.UTILITY_STATUS_LABEL[existing.status])}). Open it below to edit it; creating another makes a second invoice.</p>` : ""}
        <div class="group">${esc(RL.monthLabel(u.month))} bills (${bills.length})</div>
        ${bills.length ? `<div class="ut-bills">${bills.map((b) => utBillRow(b, u)).join("")}</div>
          <p class="muted">Ticked bills are on the invoice. ${esc(utTypesText(st.includedTypes))} are ticked by default; trash, other and Telecom bills are listed unticked. Change a bill's type and it is remembered for that vendor.</p>`
          : `<p class="muted">No Utilities or Telecom expenses for this property in ${esc(RL.monthLabel(u.month))}.</p>`}
        ${utDupHTML(u, lines)}
        ${utGroupsHTML(lines)}
        <div class="stmt ut-totals" data-testid="ut-totals">
          <div class="r"><span>${esc(RL.invoiceSubtotalLabel({ items: lines, included_types: st.includedTypes }))}</span><span data-testid="ut-subtotal">${fmt.format(totals.subtotal)}</span></div>
          <div class="r"><span>Monthly utility allowance</span><span>${fmt.format(-totals.allowance)}</span></div>
          <div class="r tot"><span>Amount due</span><span data-testid="ut-due">${fmt.format(totals.due)}</span></div>
          ${totals.unused ? `<div class="r muted"><span>Unused allowance (doesn't carry over)</span><span>${fmt.format(totals.unused)}</span></div>` : ""}
        </div>
        <div class="form-grid">
          <label class="f">Tenant<input id="ut-tenant" data-ut="tenant" value="${esc(u.tenant)}" placeholder="From the active lease"></label>
          <label class="f">Allowance ($)<input id="ut-allowance" data-ut="allowance" inputmode="decimal" value="${esc(RL.moneyInputText(u.allowance))}"></label>
          <label class="f">Invoice number<input id="ut-number" value="${esc(number)}" readonly></label>
          <label class="f">Invoice date<input id="ut-invdate" type="date" data-ut="invoiceDate" value="${esc(u.invoiceDate)}"></label>
          <label class="f">Due date<input id="ut-duedate" type="date" data-ut="dueDate" value="${esc(u.dueDate)}"></label>
        </div>
        ${utBillToHTML(u)}
        <label class="f">From (your name and address)<textarea id="ut-landlord" data-ut-text="landlord" rows="3" placeholder="Your name&#10;Street address&#10;City, ST ZIP">${esc(RL.formatPhoneLines(u.landlord))}</textarea></label>
        <label class="f">Notes / payment instructions<textarea id="ut-notes" data-ut-text="notes" rows="3" placeholder="e.g. Zelle to you@example.com">${esc(u.notes)}</textarea></label>
        <button class="btn" data-save data-action="ut-generate" data-mode="pdf">${edit ? "Save changes &amp; download PDF" : "Create invoice &amp; download PDF"}</button>
        <button class="btn secondary" data-save data-action="ut-generate" data-mode="zip">Save &amp; download ZIP with receipts</button>
        <button class="btn secondary" data-save data-action="ut-generate" data-mode="save">Save invoice only</button>
        ${edit ? `<button class="btn secondary" data-action="ut-new">Cancel editing</button>` : ""}
      </div>
      <h2 class="ut-h">Invoices</h2>${utilityInvoiceListHTML()}`;
  }
  function utFromDom() {
    const u = S.util;
    if (!u) return;
    [["ut-tenant", "tenant"], ["ut-allowance", "allowance"]].forEach(([id, k]) => { if ($(id)) u[k] = k === "allowance" ? RL.amountInput($(id).value) : $(id).value; });
    if ($("ut-notes")) u.notes = $("ut-notes").value;
    if ($("ut-landlord")) u.landlord = $("ut-landlord").value;
  }
  function utChange(t) {
    const u = S.util;
    if (!u) return;
    utFromDom();
    if (t.dataset.ut === "property" || t.dataset.ut === "month") {
      const month = t.dataset.ut === "month" ? (t.value || u.month) : u.month;
      const property = t.dataset.ut === "property" ? t.value : u.property;
      const keep = { landlord: u.landlord, invoiceDate: u.invoiceDate, dueDate: u.dueDate, dueTouched: u.dueTouched };
      S.util = utReady({ ...utNew(property, month), landlord: keep.landlord });
      if (property === u.property) Object.assign(S.util, { invoiceDate: keep.invoiceDate, dueDate: keep.dueDate, dueTouched: keep.dueTouched, notes: u.notes });
    } else if (t.dataset.ut === "invoiceDate") {
      u.invoiceDate = t.value || u.invoiceDate;
      if (!u.dueTouched && t.value) u.dueDate = RL.addDaysISO(t.value, RL.DEFAULT_INVOICE_DUE_DAYS);
    } else if (t.dataset.ut === "dueDate") { u.dueDate = t.value; u.dueTouched = true; }
    else if (t.dataset.utBill) {
      u.included = t.checked ? [...new Set([...u.included, t.dataset.utBill])] : u.included.filter((x) => x !== t.dataset.utBill);
    } else if (t.dataset.utType) {
      u.types[t.dataset.utType] = t.value;
      const b = RL.utilityBills(S.data, u.property, u.month, u.types).find((x) => x.id === t.dataset.utType);
      const on = b && b.category !== "Telecom" && RL.utilityIncludedByDefault(t.value, RL.utilitySettings(S.data.properties.find((p) => p.name === u.property)).includedTypes);
      const id = t.dataset.utType;
      u.included = u.included.filter((x) => x !== id && x !== RL.partKey(id, "gas") && x !== RL.partKey(id, "electric"));
      const nb = utBills(u).find((x) => x.id === id);
      if (on && nb) u.included.push(...utDefaultKeysFor(nb).length || !nb.split ? utDefaultKeysFor(nb) : RL.SPLIT_PARTS.map((p) => RL.partKey(id, p)));
    }
    const y = window.scrollY;
    render();
    window.scrollTo(0, y);
  }
  function utStart(property, month, inv) {
    S.tab = "utilities"; S.page = "";
    S.util = utReady(utNew(property, month, inv || null));
    closeSheet();
    render();
    window.scrollTo(0, 0);
  }
  async function utDownload(inv, mode) {
    const name = RL.invoiceFileName(inv);
    const pdf = RL.utilityInvoicePdf(inv);
    if (mode === "zip") {
      const JSZip = await loadJSZip();
      const paths = RL.invoiceReceiptPaths(S.data, inv);
      const map = paths.length ? await S.ledger.receiptMap(paths) : {};
      const entries = [{ name: `${name}.pdf`, bytes: pdf }];
      Object.entries(map).forEach(([p, bytes]) => entries.push({ name: `receipts/${p.split("/").pop()}`, bytes }));
      downloadBytes(`${name}.zip`, await RL.zipEntries(entries, JSZip), "application/zip");
      const missing = paths.length - Object.keys(map).length;
      toast(`ZIP downloaded${paths.length ? ` with ${Object.keys(map).length} receipt${Object.keys(map).length === 1 ? "" : "s"}` : ""}${missing ? ` (${missing} not found on GitHub)` : ""}.`);
    } else if (mode === "pdf") {
      downloadBytes(`${name}.pdf`, pdf, "application/pdf");
    }
  }
  async function utGenerate(mode) {
    utFromDom();
    const u = S.util;
    if (!u) return;
    const existing = RL.liveInvoice(S.data, u.property, u.month);
    if (!u.editingId && existing && !confirm(`An invoice for ${u.property} in ${RL.monthLabel(u.month)} already exists (${existing.number}, ${RL.UTILITY_STATUS_LABEL[existing.status]}).\n\nCreate another one anyway? (To change the existing invoice, cancel and open it from the list, then choose Edit.)`)) return;
    let r;
    try {
      r = RL.generateUtilityInvoice(clone(), { id: u.editingId || undefined, property: u.property, month: u.month, includedIds: u.included, typeChoices: u.types,
        tenant: u.tenant, invoiceDate: u.invoiceDate, dueDate: u.dueDate, notes: u.notes, allowance: u.allowance, landlord: u.landlord, splits: utSplitPayload(u),
        billTo: (() => { const bt = RL.utilityBillTo(S.data, u.property, u.month); return bt.linked ? bt.bill_to : []; })() });
    } catch (e) { alert(e.message); return; }
    if (!(await commit(r.data, [], `Invoice ${r.invoice.number} saved`))) return;
    S.util.editingId = r.invoice.id; S.util.types = {}; S.util.splits = null; utReady(S.util);
    render();
    try { await utDownload(r.invoice, mode); } catch (e) { alert(e.message || "Couldn't build the download."); }
  }
  function utOpen(id) {
    const inv = (S.data.utilityInvoices || []).find((i) => i.id === id);
    if (!inv) return;
    openSheet({ title: inv.number,
      body: () => `<div class="card" data-testid="ut-detail"><div class="row"><b style="flex:1">${esc(inv.property)} · ${esc(RL.monthLabel(inv.month))}</b>${utStatusPill(inv.status)}</div>
        ${inv.property_address ? `<div class="muted" data-testid="ut-detail-address">Property: ${esc(inv.property)}${esc(", " + RL.addressLine(inv.property_address))}</div>` : ""}
        <div class="muted">${esc(inv.tenant || "No tenant")} · invoice ${esc(niceDate(inv.invoice_date))} · due ${esc(niceDate(inv.due_date))}${inv.status === "paid" ? ` · paid ${esc(niceDate(inv.paid_date))}` : ""}</div>
        ${utGroupsHTML(inv.items)}
        <div class="stmt">
          <div class="r"><span>${esc(RL.invoiceSubtotalLabel(inv))}</span><span>${fmt.format(inv.total)}</span></div>
          <div class="r"><span>Allowance</span><span>${fmt.format(-inv.allowance)}</span></div>
          <div class="r tot"><span>Amount due</span><span>${fmt.format(inv.amount_due)}</span></div></div></div>
        <button class="btn" data-action="ut-dl" data-mode="pdf" data-id="${esc(id)}">Download PDF</button>
        <button class="btn secondary" data-action="ut-dl" data-mode="zip" data-id="${esc(id)}">Download ZIP with receipts</button>
        ${inv.status === "draft" ? `<button class="btn secondary" data-save data-action="ut-sent" data-id="${esc(id)}">Mark sent</button>` : ""}
        ${inv.status === "draft" || inv.status === "sent" ? `<button class="btn secondary" data-action="ut-paid-form" data-id="${esc(id)}">Mark paid…</button>` : ""}
        ${inv.status === "paid" ? `<button class="btn secondary" data-save data-action="ut-unpay" data-id="${esc(id)}">Unmark paid</button>` : ""}
        ${inv.status !== "paid" && inv.status !== "void" ? `<button class="btn secondary" data-action="ut-edit" data-id="${esc(id)}">Edit</button>` : ""}
        ${inv.status !== "void" ? `<button class="btn danger" data-save data-action="ut-void" data-id="${esc(id)}">Void invoice</button>` : ""}` });
  }
  function utPaidForm(id) {
    const inv = S.data.utilityInvoices.find((i) => i.id === id);
    if (!inv) return;
    openSheet({ title: `Mark ${inv.number} paid`,
      body: () => `<label class="f">Date paid<input id="ut-paid-date" type="date" value="${esc(today())}"></label>
        <p class="muted">${inv.amount_due > 0 ? `This adds ${fmt.format(inv.amount_due)} to your income as “${RL.UTILITY_INCOME_TYPE}” for ${esc(inv.property)}.` : "Nothing is due on this invoice, so no income is added."}</p>
        <button class="btn" data-save data-action="ut-paid-save" data-id="${esc(id)}">Mark paid</button>` });
  }
  async function utApply(fn, msg) {
    let data;
    try { data = fn(clone()); } catch (e) { alert(e.message); return; }
    if (await commit(data, [], msg)) { closeSheet(); render(); }
  }
  function utRemoveIncomeAsk(inv) {
    const row = inv.income_id ? (S.data.income || []).find((r) => r.id === inv.income_id) : null;
    return row ? confirm(`Also remove the ${fmt.format(row.amount)} income row dated ${row.date}?\n\nOK = remove it, Cancel = keep it.`) : false;
  }
  const utInv = (id) => (S.data.utilityInvoices || []).find((i) => i.id === id);
  async function utAction(a, id) {
    const inv = utInv(id);
    if (!inv) return;
    if (a === "ut-sent") await utApply((d) => RL.markInvoiceSent(d, id), "Marked sent");
    else if (a === "ut-paid-save") { const date = val("ut-paid-date") || today(); await utApply((d) => RL.markInvoicePaid(d, id, date), "Marked paid — income added"); }
    else if (a === "ut-unpay") {
      if (!confirm(`Unmark ${inv.number} as paid?`)) return;
      const rm = utRemoveIncomeAsk(inv);
      await utApply((d) => RL.unmarkInvoicePaid(d, id, rm), rm ? "Unmarked paid — income removed" : "Unmarked paid");
    } else if (a === "ut-void") {
      if (!confirm(`Void ${inv.number}? It stays in the list as void.`)) return;
      const rm = utRemoveIncomeAsk(inv);
      await utApply((d) => RL.voidInvoice(d, id, rm), rm ? "Voided — income removed" : "Invoice voided");
    }
  }

  /* ---------------------------------------------------------------- main render */
  const TABS = [["home", "🏠", "Home"], ["activity", "🧾", "Activity"], ["add", "+", "Add"], ["rent", "🗓️", "Rent"], ["more", "☰", "More"]];
  const TITLES = { home: "Rental Ledger", activity: "Activity", rent: "Rent roll", properties: "Properties",
    renters: "Renters", leases: "Leases", deposits: "Deposits", recurring: "Recurring", utilities: "Utility invoices", mileage: "Mileage & office", scan: "Scan receipts", checks: "Data checks",
    export: "Export & tax", settings: "Settings", more: "More" };
  function phoneTabOn(k) {
    if (k === "more") return S.tab === "more" || MORE_TABS.has(S.tab);
    return S.tab === k;
  }
  function navHTML() {
    if (S.status === "setup") return "";
    if (isWide()) {
      return `<nav class="tabs">${`<div class="brand">Rental Ledger</div>`}${DESKTOP_NAV.map(([k, ic, l]) => {
        if (k.startsWith("---")) return `<div class="nav-section">${l}</div>`;
        const on = (k === "add" ? false : S.tab === k);
        const badge = k === "checks" && S.data && checksCount() ? `<span class="badge">${checksCount()}</span>` : (k === "recurring" && S.data && dueItems().length ? `<span class="badge">${dueItems().length}</span>` : "");
        return `<button class="${k === "add" ? "add" : ""}${on ? " on" : ""}" data-action="tab" data-tab="${k}"><span class="ic">${ic}</span>${l}${badge}</button>`;
      }).join("")}</nav>`;
    }
    return `<nav class="tabs">${TABS.map(([k, ic, l]) => `<button class="${k === "add" ? "add" : ""}${phoneTabOn(k) ? " on" : ""}" data-action="tab" data-tab="${k}"><span class="ic">${ic}</span>${l}</button>`).join("")}</nav>`;
  }
  function pageBody() {
    const ready = S.status === "ready" && S.data;
    if (S.status === "setup") return setupView();
    if (!ready && S.tab !== "settings") return statusView();
    if (S.tab === "settings") return settingsView();
    if (!ready) return statusView();
    if (S.tab === "home") return homeView();
    if (S.tab === "activity") return activityView();
    if (S.tab === "rent") return rentView();
    if (S.tab === "properties") return propertiesView();
    if (S.tab === "deposits") return depositsView();
    if (S.tab === "renters") return rentersView();
    if (S.tab === "leases") return leasesView();
    if (S.tab === "recurring") return recurringView();
    if (S.tab === "utilities") return utilitiesView();
    if (S.tab === "mileage") return mileageView();
    if (S.tab === "scan") return scanView();
    if (S.tab === "checks") return checksView();
    if (S.tab === "export") return exportView();
    return moreView();
  }
  function versionMismatchBanner() {
    if (SHELL_VERSION === APP_VERSION) return "";
    return `<div class="banner bad" data-testid="version-mismatch">This page is a mix of old and new files (page ${esc(SHELL_VERSION || "unknown")}, app ${esc(APP_VERSION)}). Hard-refresh with Ctrl+Shift+R, or wait a minute for the site to update, then reload.</div>`;
  }
  function render() {
    hideKpiHelp();
    const ready = S.status === "ready" && S.data;
    const title = TITLES[S.tab] || "Rental Ledger";
    const pill = !navigator.onLine ? `<span class="pill bad">Offline</span>` : S.status === "loading" ? `<span class="pill"><span class="spinner"></span></span>` : S.status === "ready" ? `<span class="pill ok">Live from GitHub</span>` : S.status === "error" ? `<span class="pill bad">Not loaded</span>` : "";
    const active = document.activeElement && document.activeElement.id === "search";
    $("app").innerHTML = `<header class="top"><h1>${esc(title)}</h1>${pill}${S.status !== "setup" ? `<button class="iconbtn" data-action="reload" aria-label="Reload from GitHub">⟳</button>` : ""}</header>
      <main>${versionMismatchBanner()}${!navigator.onLine && ready ? `<div class="banner bad">You're offline. You're looking at what was loaded earlier; you can't save until you're back online.</div>` : ""}${pageBody()}</main>
      ${navHTML()}`;
    if (active) { const s = $("search"); s.focus(); s.setSelectionRange(s.value.length, s.value.length); }
    syncHomeOfficeForm();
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
      if (!confirm("Remove the GitHub token from this browser? You'll need to paste it again to use the app.")) return;
      localStorage.removeItem(TOKEN_KEY); S.ledger = null; S.data = null; S.status = "setup"; render(); toast("Token removed from this browser");
    } else if (a === "save-prefs") { S.cfg.defaultProperty = val("cfg-prop"); saveCfg(S.cfg); toast("Saved on this device"); }
    else if (a === "kind") { S.kind = el.dataset.kind; render(); }
    else if (a === "clear-cat-filter") { S.catFilter = null; render(); }
    else if (a === "pnl-toggle-group") {
      const key = el.dataset.key;
      const st = pnlGroupState();
      const open = el.getAttribute("aria-expanded") === "true";
      let expanded = st.expanded.filter((k) => k !== key);
      if (st.all && open) expanded = [...document.querySelectorAll('.stmt-group-head[aria-expanded="true"]')].map((b) => b.dataset.key).filter((k) => k !== key);
      else if (!open) expanded.push(key);
      savePnlGroups({ expanded, all: false });
      render();
      return;
    }
    else if (a === "pnl-expand-all") { savePnlGroups({ expanded: [], all: true }); render(); return; }
    else if (a === "pnl-collapse-all") { savePnlGroups({ expanded: [], all: false }); render(); return; }
    else if (a === "activity-view") {
      S.activityView = el.dataset.view === "list" ? "list" : "month";
      try { localStorage.setItem(ACTIVITY_VIEW_KEY, S.activityView); } catch (e) { /* private mode */ }
      render();
    }
    else if (a === "toggle-month") {
      const m = el.dataset.month;
      S.monthOpen = S.monthOpen || {};
      const open = el.getAttribute("aria-expanded") === "true";
      S.monthOpen[m] = !open;
      render();
    }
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
    else if (a === "view-pending") viewPending(Number(el.dataset.idx));
    else if (a === "close-receipt-viewer") { if (el.id === "rcpt-view-back" && e.target !== el) return; closeReceiptViewer(); }
    else if (a === "receipt-open-tab") openReceiptInTab();
    else if (a === "ocr") runOCR();
    else if (a === "rent-cell") rentCell(el.dataset.lease, el.dataset.month);
    else if (a === "save-payment") savePayment(el.dataset.lease, el.dataset.month);
    else if (a === "new-recurring") recurringForm(null);
    else if (a === "edit-recurring") recurringForm(S.data.recurring.find((t) => t.id === el.dataset.id));
    else if (a === "save-recurring") saveRecurring(el.dataset.id);
    else if (a === "delete-recurring") deleteRecurring(el.dataset.id);
    else if (a === "toggle-recurring") toggleRecurring(el.dataset.id);
    else if (a === "ut-start") utStart(el.dataset.property, el.dataset.month);
    else if (a === "ut-generate") utGenerate(el.dataset.mode);
    else if (a === "ut-read-bill") utReadBill(el.dataset.id);
    else if (a === "ut-unsplit") utUnsplit(el.dataset.id);
    else if (a === "ut-split-choice") utChoice(el.dataset.id, el.dataset.use);
    else if (a === "ut-new") { S.util = null; render(); }
    else if (a === "ut-open") utOpen(el.dataset.id);
    else if (a === "ut-edit") { const inv = utInv(el.dataset.id); if (inv) utStart(inv.property, inv.month, inv); }
    else if (a === "ut-dl") { const inv = utInv(el.dataset.id); if (inv) utDownload(inv, el.dataset.mode).catch((err) => alert(err.message || "Couldn't build the download.")); }
    else if (a === "ut-paid-form") utPaidForm(el.dataset.id);
    else if (["ut-sent", "ut-paid-save", "ut-unpay", "ut-void"].includes(a)) utAction(a, el.dataset.id);
    else if (a === "post-due") postDue(null);
    else if (a === "post-one") postDue([el.dataset.key]);
    else if (a === "skip-one") skipDue(el.dataset.key);
    else if (a === "new-lease") leaseForm(null);
    else if (a === "edit-lease") leaseForm(S.data.leases.find((l) => l.id === el.dataset.id));
    else if (a === "new-trip") tripForm(null);
    else if (a === "edit-trip") tripForm(S.data.trips.find((t) => t.id === el.dataset.id));
    else if (a === "new-deposit") depositForm(null);
    else if (a === "edit-deposit") depositForm(S.data.deposits.find((d) => d.id === el.dataset.id));
    else if (a === "save-record") S.sheet.save();
    else if (a === "new-renter") renterForm(null);
    else if (a === "edit-renter") renterForm((S.data.renters || []).find((r) => r.id === el.dataset.id));
    else if (a.startsWith("lf-")) leaseDraftAction(a, el);
    else if (a === "delete-record") S.sheet.del();
    else if (a === "convert-deposit") convertDeposit(el.dataset.id);
    else if (a === "new-property") propertyForm(null);
    else if (a === "edit-property") propertyForm(S.data.properties.find((p) => p.id === el.dataset.id));
    else if (a === "save-property") saveProperty(el.dataset.id);
    else if (a === "delete-property") deleteProperty(el.dataset.id);
    else if (a === "save-tax-rate") saveTaxRate();
    else if (a === "save-home-office") saveHomeOffice(false);
    else if (a === "clear-home-office") { if (confirm("Clear the home-office deduction for this year?")) saveHomeOffice(true); }
    else if (a === "add-rate") addRateRow();
    else if (a === "del-rate") el.closest(".row").remove();
    else if (a === "save-rates") saveRates();
    else if (a === "export-tax") exportTaxPackage();
    else if (a === "export-workbook") exportWorkbook();
    else if (a === "export-pnl") exportPnl();
    else if (a === "export-year-xlsx") exportYearXlsx();
    else if (a === "export-backup") exportBackup();
    else if (a === "scan-trigger") $("scan-file-input") && $("scan-file-input").click();
    else if (a === "scan-remove") { scanItems.splice(Number(el.dataset.idx), 1); render(); }
    else if (a === "scan-save") saveScanItems();
    else if (a === "check-receipts") checkReceiptsOnGitHub();
    else if (a === "add-missing-property") {
      S.tab = "properties"; S.page = "";
      window.scrollTo(0, 0);
      render();
      propertyForm({ name: el.dataset.name || "" });
    }
  });
  document.addEventListener("change", (e) => {
    const t = e.target;
    if (t.dataset.change === "year") { S.year = Number(t.value); render(); }
    else if (t.dataset.change === "prop") { S.prop = t.value; render(); }
    else if (t.dataset.file === "receipt" || t.dataset.file === "receipts") { addReceiptFiles(t.files); t.value = ""; }
    else if (t.dataset.file === "workbook") { importWorkbookFile(t.files[0]); t.value = ""; }
    else if (t.id === "scan-file-input") { handleScanFiles(t.files); t.value = ""; }
    else if (t.id === "ho-method") syncHomeOfficeForm();
    else if (t.dataset.ut || t.dataset.utBill || t.dataset.utType) utChange(t);
  });
  document.addEventListener("input", (e) => {
    if (e.target.dataset.input === "search") { S.search = e.target.value; render(); }
    else if (e.target.dataset.utText && S.util) S.util[e.target.dataset.utText] = e.target.value;
    else if (e.target.dataset.utSplit && S.util) utSplitInput(e.target);
    else if (e.target.dataset.scan != null && e.target.dataset.field) {
      const it = scanItems[Number(e.target.dataset.scan)];
      if (it && it.draft) it.draft[e.target.dataset.field] = e.target.value;
    }
  });
  window.addEventListener("resize", () => { if (S._wide !== isWide()) { S._wide = isWide(); render(); } });
  window.addEventListener("online", () => { render(); if (S.status === "error" && S.errorKind === "offline") reload(); });
  window.addEventListener("offline", render);
  document.addEventListener("visibilitychange", () => {
    // Coming back to the app: get the latest from GitHub (unless a form is open).
    if (document.visibilityState === "visible" && S.status === "ready" && !S.sheet && !S.saving) reload(true);
  });

  function receiptDropZone(e) { return e.target && e.target.closest && e.target.closest("#receipt-drop"); }
  document.addEventListener("dragover", (e) => {
    const z = receiptDropZone(e);
    if (!z || !isWide()) return;
    e.preventDefault();
    z.classList.add("dragover");
  });
  document.addEventListener("dragleave", (e) => {
    const z = receiptDropZone(e);
    if (!z) return;
    if (z.contains(e.relatedTarget)) return;
    z.classList.remove("dragover");
  });
  document.addEventListener("drop", (e) => {
    const z = receiptDropZone(e);
    if (!z) return;
    e.preventDefault();
    z.classList.remove("dragover");
    if (!isWide()) return;
    const files = e.dataTransfer && e.dataTransfer.files;
    if (files && files.length) addReceiptFiles(files);
  });

  /* ---------------------------------------------------------------- Home KPI callouts (2.0.8) */
  let kpiHelpTile = null;
  function kpiCalloutEl() {
    let tip = $("kpi-callout");
    if (!tip) {
      tip = document.createElement("div");
      tip.id = "kpi-callout";
      tip.className = "kpi-callout chart-tooltip";
      tip.hidden = true;
      tip.setAttribute("role", "tooltip");
      tip.setAttribute("aria-hidden", "true");
      tip.innerHTML = `<div class="kpi-arrow" aria-hidden="true"></div><div class="tip-h"></div><div class="tip-body"></div><div class="tip-row on"></div>`;
      document.body.appendChild(tip);
    }
    return tip;
  }
  function hideKpiHelp() {
    const tip = $("kpi-callout");
    if (tip) tip.hidden = true;
    document.querySelectorAll(".kpi-help.is-hover").forEach((el) => el.classList.remove("is-hover"));
    kpiHelpTile = null;
  }
  function positionKpiCallout(tile, tip) {
    tip.hidden = false;
    tip.style.left = "0px";
    tip.style.top = "0px";
    const pad = 8, gap = 10;
    const br = tile.getBoundingClientRect();
    const tr = tip.getBoundingClientRect();
    const vw = window.innerWidth, vh = window.innerHeight;
    const main = document.querySelector("main");
    const minLeft = Math.max(pad, main ? main.getBoundingClientRect().left : pad);
    const spaceBelow = vh - br.bottom - pad, spaceAbove = br.top - pad;
    const placeBelow = spaceBelow >= tr.height + gap || spaceBelow >= spaceAbove;
    let top = placeBelow ? br.bottom + gap : br.top - tr.height - gap;
    let left = br.left + br.width / 2 - tr.width / 2;
    left = Math.max(minLeft, Math.min(left, vw - tr.width - pad));
    top = Math.max(pad, Math.min(top, vh - tr.height - pad));
    tip.style.left = left + "px";
    tip.style.top = top + "px";
    tip.dataset.place = placeBelow ? "below" : "above";
    const arrow = tip.querySelector(".kpi-arrow");
    if (arrow) {
      const ax = br.left + br.width / 2 - left;
      arrow.style.left = Math.max(14, Math.min(ax, tr.width - 14)) + "px";
    }
  }
  function showKpiHelp(tile) {
    if (!tile) return;
    hideChartTips();
    document.querySelectorAll(".kpi-help.is-hover").forEach((el) => { if (el !== tile) el.classList.remove("is-hover"); });
    tile.classList.add("is-hover");
    kpiHelpTile = tile;
    const tip = kpiCalloutEl();
    const title = tile.dataset.helpTitle || "About this figure";
    const body = tile.dataset.helpBody || "";
    const fact = tile.dataset.helpFact || "";
    tip.querySelector(".tip-h").textContent = title;
    tip.querySelector(".tip-body").textContent = body;
    const row = tip.querySelector(".tip-row");
    row.innerHTML = fact ? fact.split(/(?<=\.)\s+/).filter(Boolean).map((s) => esc(s)).join("<br>") : "";
    row.hidden = !fact;
    positionKpiCallout(tile, tip);
  }
  function kpiHelpTarget(el) { return el && el.closest && el.closest(".kpi-help"); }

  function positionChartTip(host, tip, anchor, clientX, clientY) {
    tip.hidden = false;
    const hr = host.getBoundingClientRect();
    const tr = tip.getBoundingClientRect();
    let left, top;
    if (anchor) {
      const br = anchor.getBoundingClientRect();
      left = br.left + br.width / 2 - hr.left - tr.width / 2;
      top = br.top - hr.top - tr.height - 8;
      if (top < 4) top = br.bottom - hr.top + 8;
    } else {
      left = (clientX != null ? clientX - hr.left : hr.width / 2) - tr.width / 2;
      top = (clientY != null ? clientY - hr.top : 12) - tr.height - 8;
      if (top < 4) top = 8;
    }
    left = Math.max(4, Math.min(left, hr.width - tr.width - 4));
    top = Math.max(4, Math.min(top, hr.height - tr.height - 4));
    tip.style.left = left + "px";
    tip.style.top = top + "px";
  }
  function hideChartTips(exceptHost) {
    document.querySelectorAll(".chart-wrap, .bars, .cat-card").forEach((host) => {
      if (host === exceptHost) return;
      const tip = [...host.children].find((c) => c.classList && c.classList.contains("chart-tooltip")) || (host.classList.contains("bars") ? host.querySelector(".chart-tooltip") : null);
      if (tip) tip.hidden = true;
      host.querySelectorAll(".is-hover").forEach((el) => el.classList.remove("is-hover"));
    });
  }
  function showCashFlowTip(col, bar, ev) {
    const host = col.closest(".chart-wrap");
    if (!host) return;
    hideKpiHelp();
    hideChartTips(host);
    host.querySelectorAll(".is-hover").forEach((el) => el.classList.remove("is-hover"));
    col.classList.add("is-hover");
    if (bar) bar.classList.add("is-hover");
    const tip = host.querySelector(".chart-tooltip");
    if (!tip) return;
    const series = (bar && bar.dataset.series) || "";
    const rows = [["Income", Number(col.dataset.income)], ["Expenses", Number(col.dataset.expenses)], ["Net", Number(col.dataset.net)]];
    tip.innerHTML = `<div class="tip-h">${esc(col.dataset.label || "")}</div>` +
      rows.map(([n, v]) => `<div class="tip-row${n === series ? " on" : ""}"><span>${esc(n)}</span><span>${fmt.format(v)}</span></div>`).join("");
    const anchor = bar || col.querySelector(".chart-bar");
    positionChartTip(host, tip, anchor, ev && ev.clientX, ev && ev.clientY);
  }
  function showCategoryTip(row, ev) {
    const host = row.closest(".cat-card") || row.closest(".bars");
    if (!host) return;
    hideKpiHelp();
    hideChartTips(host);
    host.querySelectorAll(".is-hover").forEach((el) => el.classList.remove("is-hover"));
    row.classList.add("is-hover");
    let tip = [...host.children].find((c) => c.classList && c.classList.contains("chart-tooltip"));
    if (!tip) {
      tip = document.createElement("div");
      tip.className = "chart-tooltip";
      tip.hidden = true;
      tip.setAttribute("role", "tooltip");
      host.appendChild(tip);
    }
    const amount = Number(row.dataset.amount);
    const kind = row.dataset.kind === "income" ? "Income" : "Expenses";
    const pctv = row.dataset.percent;
    tip.innerHTML = `<div class="tip-h">${esc(row.dataset.label || "")}</div><div class="tip-row on"><span>${kind}</span><span>${fmt.format(amount)}</span></div>`
      + (pctv !== undefined && pctv !== "" ? `<div class="tip-row"><span>Share of ${kind.toLowerCase()}</span><span>${Number(pctv).toFixed(1)}%</span></div>` : "")
      + (row.classList.contains("cat-bar") ? `<div class="tip-hint">${tipIsTouch ? "Tap again" : "Click"} to see these entries in Activity</div>` : "");
    if (host.classList.contains("cat-card")) positionFloatingTip(tip, row);
    else positionChartTip(host, tip, row, ev && ev.clientX, ev && ev.clientY);
  }
  // Category chart: float the tooltip above the bar (below if there is no room), kept inside the viewport,
  // so it never covers the neighbouring bars' amounts.
  function positionFloatingTip(tip, anchor) {
    tip.hidden = false;
    tip.classList.add("floating");
    const pad = 8, gap = 8;
    const br = anchor.getBoundingClientRect();
    const tr = tip.getBoundingClientRect();
    const vw = window.innerWidth, vh = window.innerHeight;
    const below = br.top - gap - tr.height < pad;
    let top = below ? br.bottom + gap : br.top - gap - tr.height;
    let left = br.left + br.width / 2 - tr.width / 2;
    left = Math.max(pad, Math.min(left, vw - tr.width - pad));
    top = Math.max(pad, Math.min(top, vh - tr.height - pad));
    tip.style.left = left + "px";
    tip.style.top = top + "px";
  }
  let tipIsTouch = false;
  function chartTarget(el) {
    const col = el && el.closest && el.closest(".chart-col");
    if (col) return { kind: "cash", col, bar: el.closest(".chart-bar") };
    const row = el && el.closest && el.closest(".bars .b");
    if (row) return { kind: "cat", row };
    return null;
  }
  document.addEventListener("pointerover", (e) => {
    if (e.pointerType === "touch") return;
    const t = chartTarget(e.target);
    if (t) {
      if (t.kind === "cash") showCashFlowTip(t.col, t.bar, e);
      else showCategoryTip(t.row, e);
      return;
    }
    const kpi = kpiHelpTarget(e.target);
    if (kpi) showKpiHelp(kpi);
  });
  document.addEventListener("pointermove", (e) => {
    if (e.pointerType === "touch") return;
    const t = chartTarget(e.target);
    if (!t) return;
    if (t.kind === "cash") showCashFlowTip(t.col, t.bar, e);
    else showCategoryTip(t.row, e);
  });
  document.addEventListener("pointerout", (e) => {
    if (e.pointerType === "touch") return;
    const kpi = kpiHelpTarget(e.target);
    if (kpi) {
      const next = e.relatedTarget;
      if (next && kpi.contains(next)) return;
      hideKpiHelp();
    }
    const host = e.target.closest && e.target.closest(".chart-wrap, .bars");
    if (!host) return;
    const next = e.relatedTarget;
    if (next && host.contains(next) && chartTarget(next)) return;
    const tip = host.querySelector(".chart-tooltip");
    if (tip) tip.hidden = true;
    host.querySelectorAll(".is-hover").forEach((el) => el.classList.remove("is-hover"));
  });
  function drillToActivity(bar) {
    const info = RL.breakdownCategories(bar.dataset.key);
    if (!info) return;
    S.catFilter = { key: bar.dataset.key, kind: info.kind, label: info.label, categories: info.categories };
    S.kind = "all";
    S.search = "";
    S.tab = "activity"; S.page = "";
    hideChartTips();
    window.scrollTo(0, 0);
    render();
  }
  let lastTouchBar = null;
  document.addEventListener("click", (e) => {
    const bar = e.target.closest && e.target.closest(".cat-bar");
    if (!bar) return;
    if (e.detail === 0) { drillToActivity(bar); return; }       // keyboard Enter / Space
    if (lastTouchBar === bar) { lastTouchBar = null; drillToActivity(bar); return; }  // second tap
    if (bar.dataset.touchTip === "1") { bar.dataset.touchTip = ""; lastTouchBar = bar; return; }  // first tap: tooltip only
    drillToActivity(bar);                                          // mouse click
  });
  document.addEventListener("pointerdown", (e) => {
    const cb = e.target.closest && e.target.closest(".cat-bar");
    if (e.pointerType === "touch" && cb) { tipIsTouch = true; if (lastTouchBar !== cb) cb.dataset.touchTip = "1"; }
    else if (cb) tipIsTouch = false;
    else lastTouchBar = null;
    const t = chartTarget(e.target);
    if (t) {
      if (t.kind === "cash") showCashFlowTip(t.col, t.bar, e);
      else showCategoryTip(t.row, e);
      return;
    }
    const kpi = kpiHelpTarget(e.target);
    if (kpi) { hideChartTips(); showKpiHelp(kpi); return; }
    hideChartTips();
    hideKpiHelp();
  });
  document.addEventListener("focusin", (e) => {
    const t = chartTarget(e.target);
    if (t) {
      if (t.kind === "cash") showCashFlowTip(t.col, t.bar, e);
      else showCategoryTip(t.row, e);
      return;
    }
    const kpi = kpiHelpTarget(e.target);
    if (kpi) showKpiHelp(kpi);
  });
  document.addEventListener("focusout", (e) => {
    phoneBlur(e.target);
    const kpi = kpiHelpTarget(e.target);
    if (kpi) {
      const next = e.relatedTarget;
      if (next && kpi.contains(next)) return;
      // Keep the callout if focus is moving to nothing but a pointer is still over the tile (hover).
      if (next && kpiHelpTarget(next)) return;
      hideKpiHelp();
    }
    const host = e.target.closest && e.target.closest(".chart-wrap, .bars");
    if (!host) return;
    const next = e.relatedTarget;
    if (next && host.contains(next) && chartTarget(next)) return;
    const tip = host.querySelector(".chart-tooltip");
    if (tip) tip.hidden = true;
    host.querySelectorAll(".is-hover").forEach((el) => el.classList.remove("is-hover"));
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && $("rcpt-view-back")) { e.preventDefault(); closeReceiptViewer(); }
    else if (e.key === "Escape") { hideKpiHelp(); hideChartTips(); }
  });
  window.addEventListener("scroll", () => { if (kpiHelpTile && document.body.contains(kpiHelpTile)) positionKpiCallout(kpiHelpTile, kpiCalloutEl()); else hideKpiHelp(); }, true);
  window.addEventListener("resize", () => { if (kpiHelpTile && document.body.contains(kpiHelpTile)) positionKpiCallout(kpiHelpTile, kpiCalloutEl()); else hideKpiHelp(); });
  ensureViewerStyles();
  if ("serviceWorker" in navigator && location.protocol === "https:") {
    navigator.serviceWorker.register("sw.js", { updateViaCache: "none" }).catch(() => {});
  }
  connect();
})();
