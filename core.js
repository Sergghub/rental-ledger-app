/* Rental Ledger mobile — core logic (no DOM). Same file formats and math as the desktop app
   (rental_ledger/store.py, tables.py, rules.py, reports.py, cloudsync.py). Loaded by the app in the
   browser and by the Node tests. */
(function (root) {
  "use strict";

  const EXPENSE_CATEGORIES = [
    "Advertising", "Auto & travel", "Cleaning & maintenance", "Commissions",
    "Insurance", "Legal & professional fees", "Management fees", "Mortgage interest",
    "Other interest", "Household", "Home Improvement/Repairs", "Furniture", "Supplies",
    "Taxes", "Utilities", "Telecom", "Depreciation", "Other",
  ];
  const INCOME_TYPES = ["Rent", "Late fees", "Application fees", "Laundry / other services", "Utility reimbursement", "Other"];
  const DEFAULT_TAX_RATE = 1.17;
  const HEADERS = ["ID", "Type", "Date", "Property", "Vendor or Source", "Category", "Amount",
    "Notes", "Source", "Receipts", "Period"];
  const PROPERTY_MONEY_FIELDS = ["cashInvested", "mortgageBalance", "mortgageRate", "mortgagePayment"];
  // Market value (optional, 2.0.7). Written only when a property has one, so older files round-trip unchanged.
  const MARKET_FIELDS = ["marketValue", "marketValueDate", "marketValueSource", "marketValueHistory"];
  const MARKET_SOURCE_MAX = 80, MARKET_HISTORY_MAX = 120;
  const RECEIPT_SEP = ";";
  const RECEIPTS_DIR = "receipts";

  const LOG = "transactions.csv";
  const PROPS = "properties.json";
  const RULES = "vendor_rules.json";
  const DEPOSITS = "deposits.csv";
  const LEASES = "leases.csv";
  const MILEAGE = "mileage.csv";
  const TAX_SETTINGS = "tax_settings.json";
  const RECURRING = "recurring.json";
  const UTILITY_INVOICES = "utility_invoices.json";
  const RENTERS = "renters.json";
  // Same order as the desktop: the log goes last.
  const SYNCED_FILES = [PROPS, TAX_SETTINGS, RENTERS, LEASES, DEPOSITS, MILEAGE, RECURRING, UTILITY_INVOICES, RULES, LOG];

  const DEPOSIT_STATUSES = ["held", "refunded", "partially kept", "kept"];
  const DEPOSIT_COLS = [
    ["ID", "id", "id"], ["Received", "received", "date"], ["Tenant", "tenant", "str"],
    ["Property", "property", "str"], ["Amount", "amount", "money"], ["Status", "status", "str"],
    ["Resolved", "resolved", "odate"], ["Kept", "kept", "omoney"], ["Deductions", "deductions", "str"],
    ["Notes", "notes", "str"], ["Lease ID", "leaseId", "str"], ["From income ID", "sourceIncomeId", "str"],
  ];
  const LEASE_COLS = [
    ["ID", "id", "id"], ["Property", "property", "str"], ["Tenants", "tenants", "str"],
    ["Start", "start", "date"], ["End", "end", "odate"], ["Monthly rent", "rent", "money"],
    ["Due day", "dueDay", "int"], ["Deposit ID", "depositId", "str"], ["Notes", "notes", "str"],
  ];
  // Optional 10th column (2.0.16): the renter IDs on the lease, primary renter first, separated by ";". Only written when at
  // least one lease has renters, so files from older versions load and save byte-for-byte unchanged.
  const LEASE_RENTER_COL = ["Renter IDs", "renterIds", "ids"];
  const LEASE_COLS_V2016 = [...LEASE_COLS, LEASE_RENTER_COL];
  const leaseCols = (rows) => ((rows || []).some((r) => r.renterIds && r.renterIds.length) ? LEASE_COLS_V2016 : LEASE_COLS);
  const splitIds = (v) => {
    const out = [];
    for (const x of (Array.isArray(v) ? v : String(v == null ? "" : v).split(";"))) { const t = strip(x == null ? "" : x); if (t && !out.includes(t)) out.push(t); }
    return out;
  };
  const MILEAGE_COLS = [
    ["ID", "id", "id"], ["Date", "date", "date"], ["Property", "property", "str"],
    ["Purpose", "purpose", "str"], ["From", "from", "str"], ["To", "to", "str"],
    ["Miles", "miles", "money"], ["Round trip", "roundTrip", "bool"],
  ];
  const DEFAULT_MILEAGE_RATES = [
    { from: "2024-01-01", rate: 0.67 }, { from: "2025-01-01", rate: 0.70 },
    { from: "2026-01-01", rate: 0.725 }, { from: "2026-07-01", rate: 0.76 },
  ];
  const HOME_OFFICE_RATE = 5.0;
  const HOME_OFFICE_MAX_SQFT = 300;
  const HOME_OFFICE_ACTUAL_KEYS = ["mortgageInterestOrRent", "utilities", "insurance", "repairs", "depreciation", "other"];

  const DEPOSIT_KEPT_LABEL = "Security deposits kept";
  const MILEAGE_LABEL = "Auto & travel (standard mileage)";
  const HOME_OFFICE_LABEL = "Home office";
  const LATE_GRACE_DAYS = 5;
  const DEPRECIATION_YEARS = 27.5;
  const DEFAULT_LAND_PERCENT = 20;
  const PROP13_CAP = 0.02;
  const SCHEDULE_E_LINES = [
    ["5", "Advertising", ["Advertising"]],
    ["6", "Auto and travel", ["Auto & travel", "Auto & travel (standard mileage)"]],
    ["7", "Cleaning and maintenance", ["Cleaning & maintenance"]],
    ["8", "Commissions", ["Commissions"]],
    ["9", "Insurance", ["Insurance"]],
    ["10", "Legal and other professional fees", ["Legal & professional fees"]],
    ["11", "Management fees", ["Management fees"]],
    ["12", "Mortgage interest paid to banks, etc.", ["Mortgage interest"]],
    ["13", "Other interest", ["Other interest"]],
    ["14", "Repairs", ["Home Improvement/Repairs"]],
    ["15", "Supplies", ["Supplies"]],
    ["16", "Taxes", ["Taxes"]],
    ["17", "Utilities", ["Utilities", "Telecom"]],
    ["18", "Depreciation expense or depletion", ["Depreciation", "__depreciation_estimate__"]],
    ["19", "Other", ["Household", "Furniture", "Other", "Home office"]],
  ];
  const SCHEDULE_E_NOTE = "Prepared from your Rental Ledger. Line 18 includes the app's 27.5-year depreciation estimate. Furniture and improvements may need to be depreciated instead of expensed. Property tax shown in estimates is not included unless you recorded it as a Taxes expense. Confirm with your tax professional.";
  const BUILTIN_VENDORS = [["home depot", "Home Improvement/Repairs"], ["lowes", "Home Improvement/Repairs"], ["lowe s", "Home Improvement/Repairs"], ["ace hardware", "Home Improvement/Repairs"], ["orchard supply", "Home Improvement/Repairs"], ["ferguson", "Home Improvement/Repairs"], ["sherwin williams", "Home Improvement/Repairs"], ["dunn edwards", "Home Improvement/Repairs"], ["floor decor", "Home Improvement/Repairs"], ["harbor freight", "Supplies"], ["sdg e", "Utilities"], ["sdge", "Utilities"], ["san diego gas", "Utilities"], ["city of san diego", "Utilities"], ["edison", "Utilities"], ["waste management", "Utilities"], ["republic services", "Utilities"], ["edco", "Utilities"], ["at t", "Telecom"], ["verizon", "Telecom"], ["t mobile", "Telecom"], ["comcast", "Telecom"], ["xfinity", "Telecom"], ["cox", "Telecom"], ["spectrum", "Telecom"], ["state farm", "Insurance"], ["allstate", "Insurance"], ["geico", "Insurance"], ["farmers insurance", "Insurance"], ["progressive", "Insurance"], ["usaa", "Insurance"], ["ikea", "Furniture"], ["wayfair", "Furniture"], ["ashley", "Furniture"], ["living spaces", "Furniture"], ["mattress firm", "Furniture"], ["bed bath", "Household"], ["homegoods", "Household"], ["home goods", "Household"], ["costco", "Supplies"], ["target", "Supplies"], ["walmart", "Supplies"], ["amazon", "Supplies"], ["staples", "Supplies"], ["office depot", "Supplies"], ["shell", "Auto & travel"], ["chevron", "Auto & travel"], ["arco", "Auto & travel"], ["mobil", "Auto & travel"], ["76", "Auto & travel"], ["uber", "Auto & travel"], ["lyft", "Auto & travel"], ["zillow", "Advertising"], ["apartments com", "Advertising"], ["craigslist", "Advertising"], ["treasurer tax collector", "Taxes"], ["tax collector", "Taxes"], ["franchise tax", "Taxes"]];
  const KEYWORDS = [[new RegExp("\\bproperty tax|\\btax collector|\\bassessor"), "Taxes"], [new RegExp("\\bmortgage\\b"), "Mortgage interest"], [new RegExp("\\bproperty management|\\bmanagement fee"), "Management fees"], [new RegExp("\\bcommission"), "Commissions"], [new RegExp("\\battorney|\\blaw office|\\blegal\\b|\\bcpa\\b|\\baccounting|\\btax prep"), "Legal & professional fees"], [new RegExp("\\binsurance|\\bpremium\\b|\\bpolicy\\b"), "Insurance"], [new RegExp("\\binternet|\\bwireless|\\bbroadband|\\bcable tv|\\bphone service"), "Telecom"], [new RegExp("\\belectric|\\bgas & electric|\\bwater\\b|\\bsewer|\\btrash|\\brefuse|\\butility|\\butilities"), "Utilities"], [new RegExp("\\bplumb|\\brepair|\\blumber|\\bpaint|\\bhardware|\\bdrywall|\\broofing|\\belectrical|\\bhvac|\\bfaucet|\\bwater heater|\\bcontractor"), "Home Improvement/Repairs"], [new RegExp("\\bclean|\\bjanitor|\\bmaid\\b|\\bcarpet clean|\\bpest|\\blandscap|\\bgardening|\\bpool service"), "Cleaning & maintenance"], [new RegExp("\\bsofa|\\bcouch|\\bmattress|\\bdresser|\\bfurniture|\\btable\\b|\\bchair"), "Furniture"], [new RegExp("\\bfuel|\\bgasoline|\\bunleaded|\\bparking|\\btoll\\b|\\bmileage"), "Auto & travel"], [new RegExp("\\badvertis|\\blisting fee"), "Advertising"], [new RegExp("\\btowel|\\bsheets|\\bcookware|\\bdishes|\\bbedding"), "Household"]];
  const DISPLAY_NAMES = {"sdg e": "SDG&E", "sdge": "SDG&E", "at t": "AT&T", "lowe s": "Lowe's", "lowes": "Lowe's", "t mobile": "T-Mobile", "usaa": "USAA", "edco": "EDCO", "ikea": "IKEA", "arco": "ARCO", "homegoods": "HomeGoods", "apartments com": "Apartments.com"};

  class LedgerError extends Error { constructor(m) { super(m); this.name = "LedgerError"; } }

  /* ---------------------------------------------------------------- small helpers */
  function newId() {
    const a = new Uint8Array(5);
    (root.crypto || globalThis.crypto).getRandomValues(a);
    return Array.from(a, (b) => b.toString(16).padStart(2, "0")).join("");
  }
  const strip = (s) => String(s == null ? "" : s).trim();
  const r2 = (x) => Math.round((Number(x) + 1e-9) * 100) / 100;
  const round = (x, n) => { const f = Math.pow(10, n); return Math.round(Number(x) * f) / f; };
  const fmt2 = (x) => Number(x).toFixed(2);
  function pyFloatStr(v) {
    if (v === "" || v == null) return "";
    const n = Number(v);
    if (!isFinite(n)) return String(v);
    return Number.isInteger(n) ? n.toFixed(1) : String(n);
  }
  const inProp = (rowProp, prop) => !prop || (rowProp || "") === prop;
  const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  function cmpTuple(a, b) { for (let i = 0; i < a.length; i++) { const c = cmp(a[i], b[i]); if (c) return c; } return 0; }
  // Python's " ".join(str(v).splitlines())
  function oneLine(v) {
    const s = String(v == null ? "" : v);
    if (!s) return "";
    const parts = s.split(/\r\n|[\n\r\v\f\x1c\x1d\x1e\x85\u2028\u2029]/);
    if (parts.length > 1 && parts[parts.length - 1] === "") parts.pop();
    return parts.join(" ");
  }

  function parseAmount(v) {
    if (typeof v === "number") return v;
    let s = strip(v).replace(/\$/g, "").replace(/,/g, "");
    const neg = s.startsWith("(") && s.endsWith(")");
    s = s.replace(/^[()]+|[()]+$/g, "");
    if (!s) throw new LedgerError("missing amount");
    if (!/^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(s.trim())) throw new LedgerError("not a number");
    const n = Number(s);
    return neg ? -n : n;
  }

  const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
  const MONTHS_FULL = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
  function isoOk(y, m, d) {
    y = Number(y); m = Number(m); d = Number(d);
    if (!(y >= 1 && m >= 1 && m <= 12 && d >= 1)) return "";
    const dim = new Date(Date.UTC(y, m, 0)).getUTCDate();
    if (d > dim) return "";
    return `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  }
  const yy = (v) => { const n = Number(v); return n <= 68 ? 2000 + n : 1900 + n; };
  function monthNum(name, full) {
    const n = name.toLowerCase();
    const i = (full ? MONTHS_FULL : MONTHS).indexOf(n);
    return i < 0 ? 0 : i + 1;
  }
  // Same accepted formats as the desktop's normalize_date.
  function normalizeDate(v) {
    if (v instanceof Date && !isNaN(v.getTime())) {
      return isoOk(v.getUTCFullYear(), v.getUTCMonth() + 1, v.getUTCDate());
    }
    if (typeof v === "number" && isFinite(v) && v > 20000 && v < 80000) {
      const d = new Date(Date.UTC(1899, 11, 30));
      d.setUTCDate(d.getUTCDate() + Math.trunc(v));
      return d.toISOString().slice(0, 10);
    }
    const s = strip(v);
    if (!s) return "";
    let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (m) return isoOk(m[1], m[2], m[3]);
    const cands = [s];
    if (/^\d/.test(s)) cands.push(s.split(" ")[0]);
    for (const c of cands) {
      let r;
      if ((m = c.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/))) r = isoOk(m[3], m[1], m[2]);
      else if ((m = c.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2})$/))) r = isoOk(yy(m[3]), m[1], m[2]);
      else if ((m = c.match(/^(\d{1,2})-(\d{1,2})-(\d{4})$/))) r = isoOk(m[3], m[1], m[2]);
      else if ((m = c.match(/^(\d{1,2})-(\d{1,2})-(\d{2})$/))) r = isoOk(yy(m[3]), m[1], m[2]);
      else if ((m = c.match(/^(\d{4})\/(\d{1,2})\/(\d{1,2})$/))) r = isoOk(m[1], m[2], m[3]);
      else if ((m = c.match(/^([A-Za-z]+) (\d{1,2}),? (\d{4})$/))) r = isoOk(m[3], monthNum(m[1], m[1].length > 3), m[2]);
      else if ((m = c.match(/^(\d{1,2}) ([A-Za-z]+) (\d{4})$/))) r = isoOk(m[3], monthNum(m[2], m[2].length > 3), m[1]);
      if (r) return r;
    }
    return "";
  }
  function normalizePeriod(v) {
    const s = strip(v);
    const m = s.match(/^(\d{4})-(\d{1,2})/);
    if (m && Number(m[2]) >= 1 && Number(m[2]) <= 12) return `${m[1]}-${String(Number(m[2])).padStart(2, "0")}`;
    const d = normalizeDate(s);
    return d ? d.slice(0, 7) : "";
  }
  function localISODate(d) {
    d = d || new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  }
  function localTimestamp(d) {
    d = d || new Date();
    const p = (n) => String(n).padStart(2, "0");
    return `${localISODate(d)}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
  }

  /* ---------------------------------------------------------------- CSV (Python csv module compatible) */
  function parseCSV(text) {
    text = String(text || "").replace(/^\ufeff/, "");
    const rows = [];
    let row = [], field = "", i = 0, quoted = false, any = false;
    while (i < text.length) {
      const c = text[i];
      if (quoted) {
        if (c === '"') {
          if (text[i + 1] === '"') { field += '"'; i += 2; continue; }
          quoted = false; i++; continue;
        }
        field += c; i++; continue;
      }
      if (c === '"' && field === "") { quoted = true; any = true; i++; continue; }
      if (c === ",") { row.push(field); field = ""; any = true; i++; continue; }
      if (c === "\r" || c === "\n") {
        row.push(field); rows.push(row); row = []; field = ""; any = false;
        if (c === "\r" && text[i + 1] === "\n") i++;
        i++; continue;
      }
      field += c; any = true; i++;
    }
    if (any || field !== "" || row.length) { row.push(field); rows.push(row); }
    return rows;
  }
  // DictReader: header row, then dicts; blank lines are skipped (like Python).
  function dictRows(text) {
    const rows = parseCSV(text);
    if (!rows.length) return { fields: [], rows: [] };
    const fields = rows[0];
    const out = [];
    for (let n = 1; n < rows.length; n++) {
      const r = rows[n];
      if (r.length === 1 && r[0] === "") continue;   // csv.reader yields [] for a blank line
      const d = {};
      fields.forEach((f, i) => { if (f) d[f] = r[i] == null ? "" : r[i]; });
      out.push({ line: n + 1, row: d });
    }
    return { fields, rows: out };
  }
  function csvField(v) {
    const s = String(v);
    return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  const csvLine = (arr) => arr.map(csvField).join(",") + "\n";

  /* ---------------------------------------------------------------- JSON like Python's json.dumps(indent=2) */
  function pyStr(s) {
    let out = '"';
    for (const ch of String(s)) {
      const cp = ch.codePointAt(0);
      if (ch === '"') out += '\\"';
      else if (ch === "\\") out += "\\\\";
      else if (ch === "\n") out += "\\n";
      else if (ch === "\r") out += "\\r";
      else if (ch === "\t") out += "\\t";
      else if (ch === "\b") out += "\\b";
      else if (ch === "\f") out += "\\f";
      else if (cp < 0x20 || cp > 0x7e) {
        if (cp > 0xffff) {
          const v = cp - 0x10000;
          out += "\\u" + (0xd800 + (v >> 10)).toString(16).padStart(4, "0") + "\\u" + (0xdc00 + (v & 0x3ff)).toString(16).padStart(4, "0");
        } else out += "\\u" + cp.toString(16).padStart(4, "0");
      } else out += ch;
    }
    return out + '"';
  }
  function pyFloat(n) {
    if (!isFinite(n)) throw new LedgerError("Not a finite number.");
    return Number.isInteger(n) && Math.abs(n) < 1e16 ? n.toFixed(1) : String(n);
  }
  // floats: write every number as a Python float (properties.json, tax_settings.json) or as an int (vendor_rules.json)
  function pyDumps(v, floats, ind) {
    ind = ind || "";
    const next = ind + "  ";
    if (v === null || v === undefined) return "null";
    if (v === true) return "true";
    if (v === false) return "false";
    if (typeof v === "number") return floats ? pyFloat(v) : String(Math.trunc(v));
    if (typeof v === "string") return pyStr(v);
    if (Array.isArray(v)) {
      if (!v.length) return "[]";
      return "[\n" + v.map((x) => next + pyDumps(x, floats, next)).join(",\n") + "\n" + ind + "]";
    }
    const keys = Object.keys(v);
    if (!keys.length) return "{}";
    return "{\n" + keys.map((k) => next + pyStr(k) + ": " + pyDumps(v[k], floats, next)).join(",\n") + "\n" + ind + "}";
  }

  /* ---------------------------------------------------------------- transactions.csv */
  function receiptName(path) {
    const base = path.replace(/\\/g, "/").split("/").pop();
    return base.includes("__") ? base.slice(base.indexOf("__") + 2) : base;
  }
  function receiptId(path) {
    const base = path.replace(/\\/g, "/").split("/").pop();
    return base.includes("__") ? base.slice(0, base.indexOf("__")) : base;
  }
  function safeReceiptPath(rel) {
    rel = strip(rel).replace(/\\/g, "/");
    const parts = rel.split("/").filter(Boolean);
    if (!parts.length || parts[0] !== RECEIPTS_DIR || parts.some((p) => p === "." || p === "..") || rel.includes(":")) {
      throw new LedgerError(`Receipt path '${rel}' is not inside the receipts folder.`);
    }
    return parts.join("/");
  }
  function recordsFromCsvText(text) {
    const expenses = [], income = [];
    text = String(text || "").replace(/^\ufeff/, "");
    if (!text.trim()) return { expenses, income };
    const { fields, rows } = dictRows(text);
    const missing = ["ID", "Type", "Date", "Amount"].filter((h) => !fields.includes(h));
    if (missing.length) throw new LedgerError("transactions.csv is missing the column(s): " + missing.join(", "));
    const seen = new Set();
    for (const { line: n, row: raw } of rows) {
      const row = {};
      Object.keys(raw).forEach((k) => { row[k] = strip(raw[k]); });
      if (!Object.values(row).some(Boolean)) continue;
      const typ = (row.Type || "").toLowerCase();
      const date = normalizeDate(row.Date);
      let amount;
      try { amount = parseAmount(row.Amount); } catch (e) {
        throw new LedgerError(`transactions.csv row ${n}: the amount '${row.Amount || ""}' is not a number.`);
      }
      if (typ !== "expense" && typ !== "income") throw new LedgerError(`transactions.csv row ${n}: Type must be Expense or Income, not '${row.Type || ""}'.`);
      if (!date) throw new LedgerError(`transactions.csv row ${n}: the date '${row.Date || ""}' is not a date.`);
      const rid = row.ID || newId();
      if (seen.has(rid)) throw new LedgerError(`transactions.csv row ${n}: the ID ${rid} appears twice.`);
      seen.add(rid);
      const cat = row.Category || "";
      const base = { id: rid, date, property: row.Property || "", amount, notes: row.Notes || "" };
      if (typ === "expense") {
        const atts = (row.Receipts || "").split(RECEIPT_SEP).filter((x) => x.trim()).map((p) => {
          let sp;
          try { sp = safeReceiptPath(p); } catch (e) { throw new LedgerError(`transactions.csv row ${n}: ${e.message}`); }
          return { id: receiptId(sp), name: receiptName(sp), path: sp };
        });
        expenses.push({ ...base, vendor: row["Vendor or Source"] || "", category: EXPENSE_CATEGORIES.includes(cat) ? cat : "Other",
          source: row.Source || "", attachments: atts });
      } else {
        income.push({ ...base, type: INCOME_TYPES.includes(cat) ? cat : "Other", period: normalizePeriod(row.Period || "") });
      }
    }
    return { expenses, income };
  }
  function csvText(expenses, income) {
    const rows = [];
    for (const r of expenses) {
      rows.push({ ID: r.id, Type: "Expense", Date: r.date, Property: r.property || "", "Vendor or Source": r.vendor || "",
        Category: r.category || "Other", Amount: fmt2(r.amount), Notes: r.notes || "", Source: r.source || "",
        Receipts: (r.attachments || []).filter((a) => a.path).map((a) => a.path).join(RECEIPT_SEP), Period: "" });
    }
    for (const r of income) {
      rows.push({ ID: r.id, Type: "Income", Date: r.date, Property: r.property || "", "Vendor or Source": "",
        Category: r.type || "Other", Amount: fmt2(r.amount), Notes: r.notes || "", Source: "", Receipts: "", Period: r.period || "" });
    }
    rows.sort((a, b) => cmpTuple([a.Date, a.ID], [b.Date, b.ID]));
    return csvLine(HEADERS) + rows.map((r) => csvLine(HEADERS.map((h) => oneLine(r[h])))).join("");
  }

  /* ---------------------------------------------------------------- properties.json */
  function optFloat(v) { return v === "" || v === null || v === undefined ? "" : parseAmount(v); }
  // Python: " ".join(str(v).split())[:80]
  function marketSource(v) {
    const s = String(v == null ? "" : v).split(/[\s\x1c-\x1f\x85]+/).filter(Boolean).join(" ");
    return Array.from(s).slice(0, MARKET_SOURCE_MAX).join("");
  }
  // Same rules as store.clean_market: the current value is also kept in the history (one entry per
  // date; the current value wins for its date). Bad history entries are dropped, not fatal.
  function cleanMarket(p) {
    let mv = "";
    const raw = p.marketValue;
    if (!(raw === "" || raw === null || raw === undefined)) {
      try { mv = parseAmount(raw); } catch (e) { throw new LedgerError(`The market value for ${strip(p.name) || "a property"} is not a number.`); }
      if (!isFinite(mv)) throw new LedgerError(`The market value for ${strip(p.name) || "a property"} is not a number.`);
      if (mv < 0) throw new LedgerError("A market value can't be negative.");
    }
    const date = normalizeDate(p.marketValueDate) || "";
    const source = marketSource(p.marketValueSource);
    const byDate = new Map();
    for (const h of Array.isArray(p.marketValueHistory) ? p.marketValueHistory : []) {
      if (!h || typeof h !== "object" || Array.isArray(h)) continue;
      const d = normalizeDate(h.date);
      if (!d || h.amount === "" || h.amount === null || h.amount === undefined) continue;
      let a;
      try { a = parseAmount(h.amount); } catch (e) { continue; }
      if (!isFinite(a) || a < 0) continue;
      byDate.set(d, { date: d, amount: a, source: marketSource(h.source) });
    }
    if (mv !== "" && date) byDate.set(date, { date, amount: mv, source });
    const history = [...byDate.keys()].sort().map((k) => byDate.get(k)).slice(-MARKET_HISTORY_MAX);
    return { marketValue: mv, marketValueDate: date, marketValueSource: source, marketValueHistory: history };
  }
  function propertiesFromText(text) {
    if (!strip(text)) return { taxRatePercent: DEFAULT_TAX_RATE, properties: [] };
    let data;
    try { data = JSON.parse(text); } catch (e) { throw new LedgerError("properties.json is not valid JSON."); }
    if (Array.isArray(data)) data = { properties: data };
    const props = [];
    for (const p of data.properties || []) {
      if (!p || typeof p !== "object" || !strip(p.name)) continue;
      const rec = { id: String(p.id || newId()), name: strip(p.name), purchaseDate: normalizeDate(p.purchaseDate) || "",
        purchasePrice: parseAmount(p.purchasePrice || 0), landValue: optFloat(p.landValue) };
      PROPERTY_MONEY_FIELDS.forEach((k) => { rec[k] = optFloat(p[k]); });
      Object.assign(rec, cleanMarket(p), cleanUtilityFields(p));
      if (cleanAddress(p.address)) rec.address = cleanAddress(p.address);
      Object.assign(rec, propertyExtras(p));
      props.push(rec);
    }
    let rate = data.taxRatePercent === undefined ? DEFAULT_TAX_RATE : Number(data.taxRatePercent);
    if (data.taxRatePercent === null || !isFinite(rate) || typeof data.taxRatePercent === "boolean") rate = DEFAULT_TAX_RATE;
    return { taxRatePercent: rate, properties: props };
  }
  function propertiesText(properties, taxRate) {
    const clean = [...properties].sort((a, b) => cmp(a.name.toLowerCase(), b.name.toLowerCase())).map((p) => {
      const o = { id: p.id, name: p.name, purchaseDate: p.purchaseDate || "", purchasePrice: p.purchasePrice ?? 0, landValue: p.landValue ?? "" };
      PROPERTY_MONEY_FIELDS.forEach((k) => { o[k] = p[k] ?? ""; });
      const hist = Array.isArray(p.marketValueHistory) ? p.marketValueHistory : [];
      if (!(p.marketValue === "" || p.marketValue == null) || hist.length) {
        o.marketValue = p.marketValue ?? "";
        o.marketValueDate = p.marketValueDate || "";
        o.marketValueSource = p.marketValueSource || "";
        o.marketValueHistory = hist.map((h) => ({ date: h.date, amount: h.amount, source: h.source || "" }));
      }
      Object.assign(o, cleanUtilityFields(p));
      if (cleanAddress(p.address)) o.address = cleanAddress(p.address);
      Object.assign(o, propertyExtras(p));
      return o;
    });
    return pyDumps({ taxRatePercent: taxRate, properties: clean }, true) + "\n";
  }

  function propertyNames(data) {
    const s = new Set();
    for (const p of (data && data.properties) || []) if (p && p.name) s.add(p.name);
    for (const key of ["expenses", "income", "deposits", "leases", "trips"]) {
      for (const r of (data && data[key]) || []) if (r && r.property) s.add(r.property);
    }
    return [...s].sort();
  }
  function propertiesMissingDetails(data) {
    const known = new Set(((data && data.properties) || []).map((p) => p.name).filter(Boolean));
    return propertyNames(data).filter((n) => !known.has(n));
  }

  /* ---------------------------------------------------------------- deposits / leases / mileage tables */
  function cell(kind, raw, where) {
    raw = strip(raw);
    if (kind === "str" || kind === "id") return raw;
    if (kind === "date" || kind === "odate") {
      const d = normalizeDate(raw);
      if (!d && (kind === "date" || raw)) throw new LedgerError(`${where}: '${raw}' is not a date.`);
      return d;
    }
    if (kind === "money" || kind === "omoney") {
      if (!raw) { if (kind === "money") throw new LedgerError(`${where}: a number is missing.`); return ""; }
      try { return round(parseAmount(raw), 2); } catch (e) { throw new LedgerError(`${where}: '${raw}' is not a number.`); }
    }
    if (kind === "int") {
      if (!raw) return 1;
      const n = Number(raw);
      if (!isFinite(n)) throw new LedgerError(`${where}: '${raw}' is not a whole number.`);
      return Math.trunc(n);
    }
    if (kind === "bool") return ["yes", "y", "true", "1", "x"].includes(raw.toLowerCase());
    if (kind === "ids") return splitIds(raw);
    return raw;
  }
  function fmtCell(kind, v) {
    if (kind === "money" || kind === "omoney") return v === "" || v === null || v === undefined ? "" : fmt2(v);
    if (kind === "bool") return v ? "yes" : "no";
    if (kind === "int") return String(Math.trunc(Number(v || 0)));
    if (kind === "ids") return splitIds(v).join(";");
    return oneLine(v == null ? "" : v);
  }
  function parseTable(text, cols, name) {
    text = String(text || "").replace(/^\ufeff/, "");
    if (!text.trim()) return [];
    const { rows } = dictRows(text);
    const out = [], seen = new Set();
    for (const { line: n, row } of rows) {
      if (!Object.values(row).some((v) => strip(v))) continue;
      const rec = {};
      for (const [header, key, kind] of cols) rec[key] = cell(kind, row[header] || "", `${name} row ${n}, column ${header}`);
      rec.id = rec.id || newId();
      if (seen.has(rec.id)) throw new LedgerError(`${name} row ${n}: the ID ${rec.id} appears twice.`);
      seen.add(rec.id);
      out.push(rec);
    }
    return out;
  }
  function tableText(rows, cols, sortKey) {
    const sorted = [...rows].sort((a, b) => cmpTuple([String(a[sortKey] ?? ""), a.id], [String(b[sortKey] ?? ""), b.id]));
    return csvLine(cols.map((c) => c[0])) + sorted.map((r) => csvLine(cols.map(([, key, kind]) => fmtCell(kind, r[key] ?? "")))).join("");
  }

  function money(v, what, opts) {
    opts = opts || {};
    const required = opts.required !== false, positive = opts.positive !== false, places = opts.places || 2;
    if (v === "" || v === null || v === undefined) {
      if (required) throw new LedgerError(`${what} is missing.`);
      return "";
    }
    let n;
    try { n = round(parseAmount(v), places); } catch (e) { throw new LedgerError(`${what} is not a number.`); }
    if (positive && n < 0) throw new LedgerError(`${what} can't be negative.`);
    return n;
  }
  function cleanDeposit(d) {
    const received = normalizeDate(d.received);
    if (!received) throw new LedgerError("A deposit needs the date it was received.");
    const amount = money(d.amount, "The deposit amount");
    if (!(amount > 0)) throw new LedgerError("The deposit amount must be above zero.");
    const status = strip(d.status || "held").toLowerCase();
    if (!DEPOSIT_STATUSES.includes(status)) throw new LedgerError(`Deposit status must be one of: ${DEPOSIT_STATUSES.join(", ")}.`);
    let kept = money(d.kept, "The kept amount", { required: false });
    if (status === "held" || status === "refunded") kept = status === "refunded" ? 0 : "";
    else if (status === "kept") kept = amount;
    else if (kept === "" || !(kept > 0 && kept <= amount)) {
      throw new LedgerError("For a partially kept deposit, enter the kept amount (more than 0 and not more than the deposit).");
    }
    const resolved = normalizeDate(d.resolved);
    if (status !== "held" && !resolved) throw new LedgerError("Enter the date the deposit was refunded or kept.");
    return { id: String(d.id || newId()), received, tenant: strip(d.tenant), property: strip(d.property), amount, status,
      resolved: status !== "held" ? resolved : "", kept, deductions: strip(d.deductions), notes: strip(d.notes),
      leaseId: String(d.leaseId || ""), sourceIncomeId: String(d.sourceIncomeId || "") };
  }
  function cleanLease(l) {
    const start = normalizeDate(l.start);
    if (!start) throw new LedgerError("A lease needs a start date.");
    const end = normalizeDate(l.end);
    if (end && end < start) throw new LedgerError("The lease end date is before its start date.");
    const rent = money(l.rent, "The monthly rent");
    let due = Math.trunc(Number(l.dueDay || 1));
    if (!isFinite(due)) due = 1;
    if (!(due >= 1 && due <= 31)) throw new LedgerError("The rent due day must be between 1 and 31.");
    if (!strip(l.property)) throw new LedgerError("A lease needs a property.");
    return { id: String(l.id || newId()), property: strip(l.property), tenants: strip(l.tenants), start, end: end || "",
      rent, dueDay: due, depositId: String(l.depositId || ""), notes: strip(l.notes), renterIds: splitIds(l.renterIds) };
  }
  function cleanTrip(t) {
    const date = normalizeDate(t.date);
    if (!date) throw new LedgerError("A trip needs a date.");
    const miles = money(t.miles, "Miles");
    if (!(miles > 0)) throw new LedgerError("Miles must be above zero.");
    return { id: String(t.id || newId()), date, property: strip(t.property), purpose: strip(t.purpose), from: strip(t.from),
      to: strip(t.to), miles, roundTrip: !!t.roundTrip };
  }

  /* ---------------------------------------------------------------- tax_settings.json */
  function defaultTaxSettings() { return { mileageRates: DEFAULT_MILEAGE_RATES.map((r) => ({ ...r })), homeOffice: {} }; }
  function cleanTaxSettings(ts) {
    ts = ts && typeof ts === "object" ? ts : {};
    let raw = ts.mileageRates;
    if (raw === null || raw === undefined) raw = DEFAULT_MILEAGE_RATES;
    const rates = [];
    for (const r of raw) {
      if (!r || typeof r !== "object") continue;
      const f = normalizeDate(r.from);
      if (!f) continue;
      let rate = r.rate;
      rate = rate === "" || rate === null || rate === undefined ? "" : money(rate, `The mileage rate from ${f}`, { places: 4 });
      if (rate !== "" && !(rate > 0 && rate < 5)) throw new LedgerError(`The mileage rate from ${f} should be in dollars per mile, e.g. 0.725.`);
      rates.push({ from: f, rate });
    }
    rates.sort((a, b) => cmp(a.from, b.from));
    const offices = {};
    for (const [year, h] of Object.entries(ts.homeOffice || {})) {
      if (!h || typeof h !== "object" || !/^\d+$/.test(String(year))) continue;
      const rec = { method: h.method === "actual" ? "actual" : "simplified",
        officeSqft: money(h.officeSqft || 0, "Office square feet"), homeSqft: money(h.homeSqft || 0, "Home square feet"),
        notes: strip(h.notes) };
      HOME_OFFICE_ACTUAL_KEYS.forEach((k) => { rec[k] = money(h[k] || 0, `Home office ${k}`); });
      if (rec.officeSqft || HOME_OFFICE_ACTUAL_KEYS.some((k) => rec[k])) offices[String(year)] = rec;
    }
    const sortedOffices = {};
    Object.keys(offices).sort().forEach((k) => { sortedOffices[k] = offices[k]; });
    const out = { mileageRates: rates, homeOffice: sortedOffices };
    if (typeof ts.landlord === "string" && strip(ts.landlord)) out.landlord = strip(ts.landlord).slice(0, 600);   // invoice "From" text (2.0.14)
    return out;
  }
  function taxSettingsFromText(text) {
    if (!strip(text)) return defaultTaxSettings();
    let d;
    try { d = JSON.parse(text); } catch (e) { throw new LedgerError(`${TAX_SETTINGS} is not valid JSON.`); }
    return cleanTaxSettings(d);
  }
  const taxSettingsText = (ts) => pyDumps(cleanTaxSettings(ts), true) + "\n";

  /* ---------------------------------------------------------------- utility invoices (2.0.14)
     utility_invoices.json is a synced, optional file (created once the first invoice is saved). Each property can carry
     optional utility_* fields in properties.json. The landlord "From" text lives in tax_settings.json ("landlord"). */
  const UTILITY_INCOME_TYPE = "Utility reimbursement";
  const DEFAULT_UTILITY_ALLOWANCE = 200;
  const DEFAULT_INVOICE_DUE_DAYS = 15;
  const UTILITY_TYPES = ["electric", "gas", "water", "trash", "other"];
  const UTILITY_TYPE_LABEL = { electric: "Electric", gas: "Gas", water: "Water", trash: "Trash", other: "Other" };
  const DEFAULT_UTILITY_INCLUDED = ["electric", "gas", "water"];
  const UTILITY_BILL_TYPES = ["electric", "gas", "electric+gas", "water", "trash", "other"];
  const UTILITY_STATUSES = ["draft", "sent", "paid", "void"];
  const UTILITY_STATUS_LABEL = { draft: "Draft", sent: "Sent", paid: "Paid", void: "Void" };
  const utilityTypeParts = (t) => String(t || "other").split("+").filter((x) => UTILITY_TYPES.includes(x));
  const utilityTypeLabel = (t) => { const p = utilityTypeParts(t); return (p.length ? p : ["other"]).map((x) => UTILITY_TYPE_LABEL[x]).join(" + "); };
  const utilityCategories = () => { const l = SCHEDULE_E_LINES.find((x) => x[0] === "17"); return l ? l[2] : ["Utilities"]; };   // Schedule E line 17
  const utilityVendorKey = (v) => strip(v).toLowerCase().replace(/\s+/g, " ");
  const PROPERTY_KNOWN = new Set(["id", "name", "purchaseDate", "purchasePrice", "landValue", ...PROPERTY_MONEY_FIELDS, ...MARKET_FIELDS,
    "utility_billing_enabled", "utility_allowance", "utility_included_types", "utility_vendor_types", "utility_notes", "address"]);

  // Optional per-property utility settings: only the keys present in the file are written back.
  function cleanUtilityFields(p) {
    const o = {};
    if (typeof p.utility_billing_enabled === "boolean") o.utility_billing_enabled = p.utility_billing_enabled;
    const raw = p.utility_allowance;
    if ((typeof raw === "number" || typeof raw === "string") && raw !== "") {
      try { const a = parseAmount(raw); if (isFinite(a) && a >= 0) o.utility_allowance = round(a, 2); } catch (e) { /* ignore a bad value */ }
    }
    if (Array.isArray(p.utility_included_types)) o.utility_included_types = UTILITY_TYPES.filter((t) => p.utility_included_types.includes(t));
    const vt = p.utility_vendor_types;
    if (vt && typeof vt === "object" && !Array.isArray(vt)) {
      const m = {};
      Object.keys(vt).map((k) => [utilityVendorKey(k), vt[k]]).filter(([k, v]) => k && UTILITY_BILL_TYPES.includes(v)).sort((a, b) => cmp(a[0], b[0]))
        .forEach(([k, v]) => { m[k] = v; });
      if (Object.keys(m).length) o.utility_vendor_types = m;
    }
    if (typeof p.utility_notes === "string" && strip(p.utility_notes)) o.utility_notes = strip(p.utility_notes).slice(0, 2000);
    return o;
  }
  // Fields this version doesn't know are kept (text/true-false values) so a newer file isn't stripped by a save.
  function propertyExtras(p) {
    const o = {};
    for (const k of Object.keys(p)) {
      if (PROPERTY_KNOWN.has(k) || k === "__proto__") continue;
      if (typeof p[k] === "string" || typeof p[k] === "boolean") o[k] = p[k];
    }
    return o;
  }
  function utilitySettings(p) {
    p = p || {};
    const f = cleanUtilityFields(p);
    return { enabled: f.utility_billing_enabled === true,
      allowance: f.utility_allowance === undefined ? DEFAULT_UTILITY_ALLOWANCE : f.utility_allowance,
      includedTypes: f.utility_included_types === undefined ? [...DEFAULT_UTILITY_INCLUDED] : f.utility_included_types,
      vendorTypes: f.utility_vendor_types || {}, notes: f.utility_notes || "" };
  }

  /* Guess a bill's type from the vendor (then the notes). SDG&E bills one amount for both electric and gas. */
  function classifyText(s) {
    s = ` ${String(s || "").toLowerCase()} `;
    if (/sdg\s*&\s*e|sdg&e|\bsdge\b|san diego gas\s*(&|and)\s*electric/.test(s)) return "electric+gas";
    if (/community power|\bsdcp\b/.test(s)) return "electric";
    if (/water|sewer|public utilities/.test(s)) return "water";
    if (/trash|waste|refuse|garbage|\bedco\b|\brepublic\b/.test(s)) return "trash";
    if (/electric|\bpower\b|\bpg&e\b|\bsce\b/.test(s)) return "electric";
    if (/\bgas\b|propane/.test(s)) return "gas";
    return "other";
  }
  function classifyUtilityBill(vendor, notes) {
    const t = classifyText(vendor);
    return t !== "other" ? t : classifyText(notes);
  }
  const utilityIncludedByDefault = (type, includedTypes) => utilityTypeParts(type).some((t) => (includedTypes || DEFAULT_UTILITY_INCLUDED).includes(t));

  /* The month's candidate bills for one property: expenses in the Utilities category (and Telecom, the other Schedule E
     line 17 category), by transaction date. typeChoices: {expenseId: type} for types picked in the builder. */
  function utilityBills(data, propertyName, month, typeChoices) {
    const prop = (data.properties || []).find((p) => p.name === propertyName);
    const st = utilitySettings(prop);
    const cats = utilityCategories();
    const rows = (data.expenses || []).filter((e) => e.property === propertyName && cats.includes(e.category) && String(e.date || "").startsWith(`${month}-`));
    rows.sort((a, b) => cmpTuple([a.date, a.vendor || "", a.id], [b.date, b.vendor || "", b.id]));
    return rows.map((e) => {
      const auto = classifyUtilityBill(e.vendor, e.notes);
      const saved = st.vendorTypes[utilityVendorKey(e.vendor)];
      const picked = typeChoices && typeChoices[e.id];
      const type = UTILITY_BILL_TYPES.includes(picked) ? picked : (saved || auto);
      const include = e.category !== "Telecom" && utilityIncludedByDefault(type, st.includedTypes);
      return { id: e.id, date: e.date, vendor: e.vendor || "", category: e.category, notes: e.notes || "", amount: r2(e.amount),
        type, autoType: auto, savedType: saved || "", defaultInclude: include, attachments: e.attachments || [] };
    }).map((b) => {
      // a saved split applies while the bill is Electric + Gas and the two parts still add up to the bill amount
      const sp = (data.utilitySplits || {})[b.id];
      if (sp && isSplittable(b) && checkSplit(b.amount, sp.gas, sp.electric).ok) b.split = { ...sp };
      if (b.split) {
        b.telecom = b.category === "Telecom";
        b.defaultParts = { gas: !b.telecom && st.includedTypes.includes("gas"), electric: !b.telecom && st.includedTypes.includes("electric") };
      }
      return b;
    });
  }
  // Telecom is always listed but never ticked until the user ticks it; a bill whose type is changed re-checks by type.
  // A split bill contributes one key per part ("<id>#gas", "<id>#electric").
  const utilityDefaultIds = (bills) => bills.flatMap((b) => (b.split ? SPLIT_PARTS.filter((p) => b.defaultParts[p]).map((p) => partKey(b.id, p))
    : (b.defaultInclude ? [b.id] : [])));
  // The invoice lines that the ticked keys stand for (a split bill gives one line per ticked part).
  function utilityLines(bills, includedIds) {
    const set = new Set(includedIds), out = [];
    for (const b of bills) {
      if (b.split) {
        for (const p of SPLIT_PARTS) if (set.has(partKey(b.id, p))) out.push({ id: b.id, date: b.date, vendor: b.vendor, category: b.category, type: p, amount: r2(b.split[p]), part: p,
          ...(p === "electric" && b.split.cca ? { cca: true } : {}) });
      } else if (set.has(b.id)) out.push({ id: b.id, date: b.date, vendor: b.vendor, category: b.category, type: b.type, amount: b.amount });
    }
    return out;
  }
  function utilityTotals(bills, includedIds, allowance) {
    const subtotal = r2(utilityLines(bills, includedIds).reduce((s, l) => s + l.amount, 0));
    const al = r2(Math.max(0, Number(allowance) || 0));
    return { subtotal, allowance: al, due: r2(Math.max(0, subtotal - al)), unused: r2(Math.max(0, al - subtotal)) };
  }
  const monthName = (month) => `${MONTHS_FULL[Number(month.slice(5, 7)) - 1][0].toUpperCase()}${MONTHS_FULL[Number(month.slice(5, 7)) - 1].slice(1)}`;
  const monthLabel = (month) => `${monthName(month)} ${month.slice(0, 4)}`;
  function addDaysISO(iso, n) {
    const d = new Date(Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10)) + n));
    return `${String(d.getUTCFullYear()).padStart(4, "0")}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
  }
  function propertyInitials(name) {
    const words = strip(name).replace(/\([^)]*\)/g, " ").split(/[^A-Za-z0-9]+/).filter(Boolean);
    if (!words.length) return "P";
    if (words.length === 1) return words[0].slice(0, 3).toUpperCase();
    return words.map((w) => w[0]).join("").toUpperCase().slice(0, 4);
  }
  function utilityInvoiceNumber(propertyName, month, existing) {
    const base = `UT-${propertyInitials(propertyName)}-${month.replace("-", "")}`;
    const used = new Set((existing || []).map((x) => (typeof x === "string" ? x : x.number)));
    if (!used.has(base)) return base;
    for (let i = 2; i < 1000; i++) if (!used.has(`${base}-${i}`)) return `${base}-${i}`;
    return `${base}-${newId().slice(0, 4)}`;
  }
  /* ---------------------------------------------------------------- renters & leases (2.0.16)
     renters.json is the renter directory. A lease lists its renters by ID in the optional "Renter IDs" column of
     leases.csv (primary first); the free-text Tenants column is kept filled from them for older clients. */
  const capText = (v, n) => (typeof v === "string" ? strip(v) : "").slice(0, n);
  /* 2.0.17: phone numbers are shown and saved as "+<country code> <area code> xxx-xxxx", e.g. +1 619 555-1234.
     10 digits -> +1; 11 digits starting with 1 -> +1; a leading + keeps the typed country code. Anything that
     can't be read as a phone number is left exactly as typed (ok: false) and never blocks a save. */
  const PHONE_HINT = "Couldn't read this as a phone number. Example: +1 619 555-1234";
  // Country calling codes, to split "+<code><number>" when the user typed no separator after the code.
  const CC1 = new Set(["1", "7"]);
  const CC2 = new Set(("20 27 30 31 32 33 34 36 39 40 41 43 44 45 46 47 48 49 51 52 53 54 55 56 57 58 60 61 62 63 64 65 66 81 82 84 86 90 91 92 93 94 95 98").split(" "));
  const phoneNational = (d) => {
    if (d.length === 10) return `${d.slice(0, 3)} ${d.slice(3, 6)}-${d.slice(6)}`;
    if (d.length === 7) return `${d.slice(0, 3)}-${d.slice(3)}`;
    if (d.length > 7) return `${d.slice(0, d.length - 7)} ${d.slice(d.length - 7, d.length - 4)}-${d.slice(d.length - 4)}`;
    return d;
  };
  function formatPhone(value) {
    const raw = typeof value === "string" ? value : (value == null ? "" : String(value));
    const s = strip(raw);
    if (!s) return { text: "", ok: true };
    // only digits and the usual separators; letters (extensions, words) are left as typed
    if (!/^\+?[\d\s().\-\/]+$/.test(s) || (s.match(/\+/g) || []).length > 1) return { text: raw, ok: false };
    let digits = s.replace(/\D/g, "");
    let cc;
    if (s.startsWith("+")) {
      if (digits.startsWith("00")) digits = digits.slice(2);
      if (!digits) return { text: raw, ok: false };
      const m = /^\+\s*(\d{1,3})[\s().\-\/]/.exec(s);
      if (digits[0] === "1") cc = "1";
      else if (m && digits.startsWith(m[1])) cc = m[1];
      else if (CC1.has(digits[0])) cc = digits[0];
      else if (CC2.has(digits.slice(0, 2))) cc = digits.slice(0, 2);
      else cc = digits.slice(0, 3);
      const nat = digits.slice(cc.length);
      if (cc === "1") return nat.length === 10 ? { text: `+1 ${phoneNational(nat)}`, ok: true } : { text: raw, ok: false };
      if (nat.length < 4 || nat.length > 12) return { text: raw, ok: false };
      return { text: `+${cc} ${phoneNational(nat)}`, ok: true };
    }
    if (digits.length === 10) return { text: `+1 ${phoneNational(digits)}`, ok: true };
    if (digits.length === 11 && digits[0] === "1") return { text: `+1 ${phoneNational(digits.slice(1))}`, ok: true };
    return { text: raw, ok: false };
  }
  const phoneDisplay = (v) => formatPhone(v).text;
  // The landlord "From" text: a line that starts with an optional label ("Phone:", "Tel.", "Cell", "Mobile") and is
  // otherwise only a phone number gets that number formatted; every other line is untouched.
  function formatPhoneLines(text) {
    if (typeof text !== "string" || !text) return text || "";
    return text.split("\n").map((ln) => {
      const m = /^(\s*(?:(?:phone|tel|telephone|cell|mobile|ph)\.?\s*:?\s*)?)(.*?)(\s*)$/i.exec(ln);
      if (!m || !m[2] || !/\d/.test(m[2])) return ln;
      const r = formatPhone(m[2]);
      return r.ok ? m[1] + r.text + m[3] : ln;
    }).join("\n");
  }
  function cleanRenter(r) {
    if (!r || typeof r !== "object" || Array.isArray(r)) throw new LedgerError("A renter needs a name.");
    const name = capText(r.name, 200);
    if (!name) throw new LedgerError("A renter needs a name.");
    return { id: String(r.id || newId()), name, email: capText(r.email, 200), phone: capText(r.phone, 60),
      address: capText(r.address, 600), notes: capText(r.notes, 2000) };
  }
  function rentersFromText(text) {
    if (!strip(text)) return [];
    let d;
    try { d = JSON.parse(text); } catch (e) { throw new LedgerError(`${RENTERS} is not valid JSON.`); }
    const list = Array.isArray(d) ? d : (d && typeof d === "object" && Array.isArray(d.renters) ? d.renters : []);
    const out = [], seen = new Set();
    for (const raw of list) {      // a hand-edited bad row is skipped rather than blocking the whole ledger
      let r;
      try { r = cleanRenter(raw); } catch (e) { continue; }
      if (seen.has(r.id)) continue;
      seen.add(r.id); out.push(r);
    }
    return out;
  }
  function rentersText(list) {
    return pyDumps({ version: 1, renters: (list || []).map(cleanRenter) }) + "\n";
  }
  // "Jane Doe", "Jane Doe & John Doe", "A, B & C"
  function joinNames(names) {
    names = (names || []).filter(Boolean);
    return names.length <= 2 ? names.join(" & ") : names.slice(0, -1).join(", ") + " & " + names[names.length - 1];
  }
  // The renters on a lease, in the lease's order (primary first). IDs that aren't in the directory are skipped.
  function leaseRenters(lease, renters) {
    const by = new Map((renters || []).map((r) => [r.id, r]));
    return ((lease && lease.renterIds) || []).map((i) => by.get(i)).filter(Boolean);
  }
  const leaseNames = (lease, renters) => { const f = leaseRenters(lease, renters); return f.length ? joinNames(f.map((r) => r.name)) : (lease.tenants || ""); };
  // Keep the free-text Tenants column filled from the linked renters (for older clients and the rent roll).
  const syncLeaseTenants = (leases, renters) => leases.map((l) => { const f = leaseRenters(l, renters); return f.length ? { ...l, tenants: joinNames(f.map((r) => r.name)) } : l; });
  const LEASE_STATUS_LABEL = { active: "Active", upcoming: "Upcoming", ended: "Ended" };
  const LEASE_ENDING_DAYS = 60;
  function leaseStatus(lease, todayIso) {
    if (lease.start > todayIso) return "upcoming";
    if (lease.end && lease.end < todayIso) return "ended";
    return "active";
  }
  const daysBetween = (a, b) => Math.round((Date.UTC(Number(b.slice(0, 4)), Number(b.slice(5, 7)) - 1, Number(b.slice(8, 10))) - Date.UTC(Number(a.slice(0, 4)), Number(a.slice(5, 7)) - 1, Number(a.slice(8, 10)))) / 86400000);
  // Leases for the Leases view: active first, then upcoming, then ended.
  function leaseRows(data, todayIso) {
    const order = { active: 0, upcoming: 1, ended: 2 };
    return (data.leases || []).map((lease) => {
      const status = leaseStatus(lease, todayIso), renters = leaseRenters(lease, data.renters);
      return { lease, status, renters, names: leaseNames(lease, data.renters), linked: renters.length > 0,
        daysLeft: status === "active" && lease.end ? daysBetween(todayIso, lease.end) : null };
    }).sort((a, b) => order[a.status] - order[b.status] || cmp(a.lease.property, b.lease.property) || cmp(b.lease.start, a.lease.start) || cmp(a.lease.id, b.lease.id));
  }
  // Active leases that end within `days` days (default 60), soonest first.
  function leasesEndingSoon(data, todayIso, days) {
    const lim = days == null ? LEASE_ENDING_DAYS : days;
    return leaseRows(data, todayIso).filter((r) => r.daysLeft != null && r.daysLeft <= lim)
      .sort((a, b) => a.daysLeft - b.daysLeft || cmp(a.lease.property, b.lease.property));
  }
  const leasesForRenter = (data, id) => (data.leases || []).filter((l) => (l.renterIds || []).includes(id));
  // Remove a renter and unlink them from every lease. A lease keeps its Tenants text if no renter is left on it.
  function deleteRenter(data, id) {
    const renters = (data.renters || []).filter((r) => r.id !== id);
    const leases = syncLeaseTenants((data.leases || []).map((l) => ((l.renterIds || []).includes(id) ? { ...l, renterIds: l.renterIds.filter((x) => x !== id) } : l)), renters);
    return { ...data, renters, leases };
  }
  function cleanBillTo(v) {
    const out = [];
    for (const x of Array.isArray(v) ? v : []) {
      if (!x || typeof x !== "object") continue;
      const name = capText(x.name, 200);
      if (name) out.push({ name, email: capText(x.email, 200), phone: capText(x.phone, 60), address: capText(x.address, 600) });
    }
    return out.slice(0, 6);
  }

  // The lease in force for that property during the month (latest start wins if two overlap).
  function activeLease(data, propertyName, month) {
    const first = `${month}-01`, last = `${month}-${pad2(daysInMonth(Number(month.slice(0, 4)), Number(month.slice(5, 7))))}`;
    const hits = (data.leases || []).filter((l) => l.property === propertyName && l.start <= last && (!l.end || l.end >= first));
    hits.sort((a, b) => cmp(b.start, a.start));
    return hits[0] || null;
  }
  // Who an invoice is addressed to: every renter on the active lease (primary first, with contact details), or the lease's
  // free-text Tenants when no renters are linked.
  function utilityBillTo(data, propertyName, month) {
    const lease = activeLease(data, propertyName, month);
    if (!lease) return { tenant: "", bill_to: [], lease: null, linked: false };
    const found = leaseRenters(lease, data.renters);
    if (found.length) return { tenant: joinNames(found.map((r) => r.name)), lease, linked: true,
      bill_to: found.map((r) => ({ name: r.name, email: r.email, phone: phoneDisplay(r.phone), address: r.address })) };
    return { tenant: lease.tenants || "", bill_to: [], lease, linked: false };
  }
  const utilityTenant = (data, propertyName, month) => utilityBillTo(data, propertyName, month).tenant;

  function cleanInvoiceItem(i) {
    const date = normalizeDate(i && i.date);
    if (!i || !strip(i.id) || !date) throw new LedgerError("An invoice line needs an expense and a date.");
    const amount = money(i.amount, "An invoice line amount", { positive: false });
    const rec = { id: String(i.id), date, vendor: strip(i.vendor), category: strip(i.category), type: UTILITY_BILL_TYPES.includes(i.type) ? i.type : "other", amount };
    if (SPLIT_PARTS.includes(i.part)) { rec.part = i.part; rec.type = i.part; if (i.part === "electric" && i.cca === true) rec.cca = true; }
    return rec;
  }
  function cleanInvoice(r) {
    r = r || {};
    const month = strip(r.month);
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new LedgerError("An invoice needs a billing month (YYYY-MM).");
    const property = strip(r.property);
    if (!property) throw new LedgerError("An invoice needs a property.");
    const items = (Array.isArray(r.items) ? r.items : []).map(cleanInvoiceItem);
    const total = r2(items.reduce((s, i) => s + i.amount, 0));
    const allowance = money(r.allowance === "" || r.allowance == null ? 0 : r.allowance, "The allowance");
    const status = UTILITY_STATUSES.includes(r.status) ? r.status : "draft";
    const invoiceDate = normalizeDate(r.invoice_date);
    if (!invoiceDate) throw new LedgerError("An invoice needs an invoice date.");
    const included = Array.isArray(r.included_types) ? UTILITY_TYPES.filter((t) => r.included_types.includes(t)) : [...DEFAULT_UTILITY_INCLUDED];
    const out = { id: String(r.id || newId()), number: strip(r.number) || utilityInvoiceNumber(property, month, []), property, tenant: strip(r.tenant), month,
      items, included_types: included, total, allowance, amount_due: r2(Math.max(0, total - allowance)),
      invoice_date: invoiceDate, due_date: normalizeDate(r.due_date) || addDaysISO(invoiceDate, DEFAULT_INVOICE_DUE_DAYS),
      notes: strip(r.notes), landlord: strip(r.landlord).slice(0, 600), status,
      paid_date: status === "paid" ? (normalizeDate(r.paid_date) || "") : "", income_id: String(r.income_id || "") };
    const billTo = cleanBillTo(r.bill_to);
    if (billTo.length) out.bill_to = billTo;       // only when renters were linked: older invoices stay byte-identical
    const pa = cleanAddress(r.property_address);
    if (pa) out.property_address = pa;             // 2.0.18: snapshot of the property's address, only when there is one
    return out;
  }
  function invoicesFromText(text) {
    if (!strip(text)) return [];
    let d;
    try { d = JSON.parse(text); } catch (e) { throw new LedgerError(`${UTILITY_INVOICES} is not valid JSON.`); }
    const list = Array.isArray(d) ? d : (d && typeof d === "object" && Array.isArray(d.invoices) ? d.invoices : []);
    const out = [], seen = new Set();
    for (const raw of list) {     // a hand-edited bad row is skipped rather than blocking the ledger
      let r;
      try { r = cleanInvoice(raw); } catch (e) { continue; }
      if (seen.has(r.id)) continue;
      seen.add(r.id); out.push(r);
    }
    return out;
  }
  function invoicesText(list, splits) {
    const rows = (list || []).map(cleanInvoice);
    const sp = cleanSplits(splits);
    if (Object.keys(sp).length) return pyDumps({ version: 1, invoices: rows, splits: sp }, true).replace(/("version": \d+)\.0\b/g, "$1") + "\n";
    return pyDumps({ version: 1, invoices: rows }, true).replace(/("version": \d+)\.0\b/g, "$1") + "\n";
  }

  const liveInvoice = (data, propertyName, month) => (data.utilityInvoices || []).find((i) => i.property === propertyName && i.month === month && i.status !== "void") || null;

  /* Build or replace one invoice (data is not changed; the new ledger and the invoice come back).
     o: { id?, property, month, bills, includedIds, tenant, invoiceDate, dueDate, notes, allowance, landlord, typeChoices } */
  function generateUtilityInvoice(data, o) {
    const prop = (data.properties || []).find((p) => p.name === o.property);
    if (!prop) throw new LedgerError("Choose a property.");
    if (!/^\d{4}-\d{2}$/.test(o.month || "")) throw new LedgerError("Choose a billing month.");
    const old = o.id ? (data.utilityInvoices || []).find((i) => i.id === o.id) : null;
    if (o.id && !old) throw new LedgerError("That invoice no longer exists.");
    if (old && old.status === "paid") throw new LedgerError("A paid invoice can't be changed. Unmark it as paid first.");
    const bills = o.bills || utilityBills(data, o.property, o.month, o.typeChoices);
    const set = new Set(o.includedIds || []);
    const typed = bills.map((b) => {      // a type picked in the builder wins
      const t = o.typeChoices && o.typeChoices[b.id];
      return UTILITY_BILL_TYPES.includes(t) ? { ...b, type: t } : b;
    });
    // splits typed in the builder (o.splits: { expenseId: { gas, electric, cca?, source? } | null to remove }) win over the saved ones
    const splitMap = { ...(data.utilitySplits || {}) };
    for (const [id, v] of Object.entries(o.splits || {})) { if (v === null) delete splitMap[id]; else Object.assign(splitMap, cleanSplits({ [id]: v })); }
    const withSplits = typed.map((b) => {
      const q = { ...b }; delete q.split; delete q.defaultParts;
      const sp = splitMap[b.id];
      if (sp && isSplittable(q) && checkSplit(q.amount, sp.gas, sp.electric).ok) q.split = { ...sp };
      return q;
    });
    for (const b of withSplits) {       // a split that no longer adds up can't be invoiced by parts
      if (!b.split && isSplittable(b) && splitMap[b.id] && SPLIT_PARTS.some((p) => set.has(partKey(b.id, p)))) {
        throw new LedgerError(`The Gas and Electric amounts for ${b.vendor || "the bill"} must add up to ${moneyText(b.amount)}.`);
      }
    }
    const chosen = utilityLines(withSplits, [...set]);
    if (!chosen.length) throw new LedgerError("Tick at least one bill to invoice.");
    const st = utilitySettings(prop);
    const allowance = o.allowance === "" || o.allowance == null ? st.allowance : money(o.allowance, "The allowance");
    const invoiceDate = normalizeDate(o.invoiceDate) || localISODate();
    const dueDate = normalizeDate(o.dueDate) || addDaysISO(invoiceDate, DEFAULT_INVOICE_DUE_DAYS);
    if (dueDate < invoiceDate) throw new LedgerError("The due date is before the invoice date.");
    const others = (data.utilityInvoices || []).filter((i) => !old || i.id !== old.id);
    const inv = cleanInvoice({
      id: old ? old.id : newId(), number: old ? old.number : utilityInvoiceNumber(o.property, o.month, others),
      property: o.property, tenant: o.tenant, month: o.month,
      bill_to: (Array.isArray(o.billTo !== undefined ? o.billTo : utilityBillTo(data, o.property, o.month).bill_to) ? (o.billTo !== undefined ? o.billTo : utilityBillTo(data, o.property, o.month).bill_to) : [])
        .map((r) => (r && typeof r === "object" ? { ...r, phone: phoneDisplay(r.phone) } : r)),   // 2.0.17: saved in the standard phone format
      items: chosen,
      included_types: st.includedTypes, allowance, invoice_date: invoiceDate, due_date: dueDate, notes: o.notes,
      landlord: formatPhoneLines(o.landlord !== undefined ? o.landlord : ((data.taxSettings && data.taxSettings.landlord) || "")),
      // 2.0.18: a new invoice (or one moved to another property) takes the property's current address; editing keeps the snapshot
      property_address: o.propertyAddress !== undefined ? o.propertyAddress
        : (old && old.property === o.property ? (old.property_address || "") : propertyAddress(data, o.property)),
      status: old ? old.status : "draft", paid_date: "", income_id: old ? old.income_id : "" });
    const next = { ...data, utilityInvoices: old ? data.utilityInvoices.map((i) => (i.id === old.id ? inv : i)) : [...(data.utilityInvoices || []), inv],
      utilitySplits: cleanSplits(splitMap) };
    // remember: invoice notes per property, bill types changed by the user per vendor, the landlord's From text
    const vt = { ...st.vendorTypes };
    for (const b of bills) {
      const picked = o.typeChoices && o.typeChoices[b.id];
      if (!UTILITY_BILL_TYPES.includes(picked) || !strip(b.vendor)) continue;
      const k = utilityVendorKey(b.vendor);
      if (picked === b.autoType) delete vt[k]; else vt[k] = picked;
    }
    next.properties = (data.properties || []).map((p) => {
      if (p.id !== prop.id) return p;
      const q = { ...p, utility_notes: strip(o.notes) };
      if (Object.keys(vt).length || p.utility_vendor_types) q.utility_vendor_types = vt;
      return q;
    });
    if (o.landlord !== undefined) next.taxSettings = { ...(data.taxSettings || defaultTaxSettings()), landlord: strip(formatPhoneLines(o.landlord)) };
    return { data: next, invoice: inv };
  }

  const invoiceIncomeId = (inv) => `ui-${inv.id}`;
  const setInvoice = (data, id, fn) => {
    const inv = (data.utilityInvoices || []).find((i) => i.id === id);
    if (!inv) throw new LedgerError("That invoice no longer exists.");
    return { ...data, utilityInvoices: data.utilityInvoices.map((i) => (i.id === id ? cleanInvoice({ ...i, ...fn(i) }) : i)) };
  };
  function markInvoiceSent(data, id) {
    return setInvoice(data, id, (i) => { if (i.status === "paid" || i.status === "void") throw new LedgerError("Only a draft invoice can be marked sent."); return { status: "sent" }; });
  }
  // Marks paid and posts the reimbursement as income ("ui-<invoice id>", so it can never be posted twice).
  function markInvoicePaid(data, id, paidDate) {
    const paid = normalizeDate(paidDate) || localISODate();
    const inv = (data.utilityInvoices || []).find((i) => i.id === id);
    if (!inv) throw new LedgerError("That invoice no longer exists.");
    if (inv.status === "void") throw new LedgerError("A void invoice can't be marked paid.");
    const incomeId = invoiceIncomeId(inv);
    let income = data.income || [];
    let linked = "";
    if (inv.amount_due > 0) {
      linked = incomeId;
      const row = { id: incomeId, date: paid, amount: inv.amount_due, property: inv.property, notes: `Utility invoice ${inv.number}`,
        type: UTILITY_INCOME_TYPE, period: "" };
      income = income.some((r) => r.id === incomeId) ? income.map((r) => (r.id === incomeId ? { ...r, date: paid, amount: inv.amount_due } : r)) : [...income, row];
    }
    return { ...setInvoice(data, id, () => ({ status: "paid", paid_date: paid, income_id: linked })), income };
  }
  const invoiceHasIncome = (data, inv) => !!inv.income_id && (data.income || []).some((r) => r.id === inv.income_id);
  function unmarkInvoicePaid(data, id, removeIncome) {
    const inv = (data.utilityInvoices || []).find((i) => i.id === id);
    if (!inv) throw new LedgerError("That invoice no longer exists.");
    const out = setInvoice(data, id, () => ({ status: "sent", paid_date: "" }));
    if (removeIncome && inv.income_id) { out.income = (data.income || []).filter((r) => r.id !== inv.income_id); out.utilityInvoices = out.utilityInvoices.map((i) => (i.id === id ? { ...i, income_id: "" } : i)); }
    return out;
  }
  function voidInvoice(data, id, removeIncome) {
    const inv = (data.utilityInvoices || []).find((i) => i.id === id);
    if (!inv) throw new LedgerError("That invoice no longer exists.");
    const out = setInvoice(data, id, () => ({ status: "void", paid_date: "" }));
    if (removeIncome && inv.income_id) { out.income = (data.income || []).filter((r) => r.id !== inv.income_id); out.utilityInvoices = out.utilityInvoices.map((i) => (i.id === id ? { ...i, income_id: "" } : i)); }
    return out;
  }

  /* Gentle reminder: a month that has ended, billing turned on for the property, utility bills recorded, but no invoice yet. */
  function utilityReminders(data, todayIso, lookback) {
    todayIso = todayIso || localISODate();
    let y = Number(todayIso.slice(0, 4)), m = Number(todayIso.slice(5, 7));
    const months = [];
    for (let i = 0; i < (lookback || 2); i++) { m -= 1; if (m < 1) { m = 12; y -= 1; } months.push(`${String(y).padStart(4, "0")}-${pad2(m)}`); }
    const out = [];
    for (const p of data.properties || []) {
      if (!utilitySettings(p).enabled) continue;
      for (const month of months) {
        if (liveInvoice(data, p.name, month)) continue;
        const bills = utilityBills(data, p.name, month).filter((b) => b.defaultInclude);
        if (!bills.length) continue;
        out.push({ property: p.name, month, label: `${monthName(month)} utility invoice not created`, bills: bills.length,
          total: r2(bills.reduce((s, b) => s + b.amount, 0)) });
      }
    }
    return out.sort((a, b) => cmp(b.month, a.month) || cmp(a.property, b.property));
  }
  // Receipt files of the expenses on an invoice (for the optional ZIP).
  function invoiceReceiptPaths(data, inv) {
    const ids = new Set(inv.items.map((i) => i.id));
    const paths = [];
    for (const e of data.expenses || []) if (ids.has(e.id)) for (const a of e.attachments || []) if (a.path && !paths.includes(a.path)) paths.push(a.path);
    return paths;
  }
  const invoiceFileName = (inv) => `Utility-invoice-${inv.number}`.replace(/[^A-Za-z0-9._-]+/g, "-");

  /* Group an invoice's lines by type: Electric (the SDG&E electric part plus any separate San Diego Community Power bills),
     Gas, Water, then Trash / Other / unsplit Electric + Gas. */
  const GROUP_ORDER = ["electric", "gas", "water", "trash", "other", "electric+gas"];
  const GROUP_LABEL = { electric: "Electric", gas: "Gas", water: "Water", trash: "Trash", other: "Other", "electric+gas": "Electric + Gas (not split)" };
  const monShort = (iso) => `${MONTHS_FULL[Number(iso.slice(5, 7)) - 1].slice(0, 3).replace(/^./, (c) => c.toUpperCase())}`;
  function lineDetail(it) {
    const who = it.vendor || "(no vendor)";
    if (it.part === "electric") return `${who} ${monShort(it.date)} bill – ${it.cca ? "electric delivery + CCA generation" : "electric"}`;
    if (it.part === "gas") return `${who} ${monShort(it.date)} bill – gas`;
    return who;
  }
  function utilityGroups(inv) {
    const items = (inv.items || []).map((i) => (typeof i === "object" ? i : null)).filter(Boolean);
    const map = new Map();
    for (const it of items) {
      const key = it.part ? it.part : (GROUP_ORDER.includes(it.type) ? it.type : "other");
      if (!map.has(key)) map.set(key, []);
      map.get(key).push({ ...it, detail: lineDetail(it) });
    }
    return GROUP_ORDER.filter((k) => map.has(k)).map((k) => ({ key: k, label: GROUP_LABEL[k], lines: map.get(k), subtotal: r2(map.get(k).reduce((s, l) => s + l.amount, 0)) }));
  }
  const isSdcpLine = (l) => /community power|\bsdcp\b/i.test(`${l.vendor || ""}`);
  /* Possible double counting: a separate SDCP expense is on the invoice while the SDG&E electric part already includes CCA generation. */
  function utilityDuplicateWarnings(data, propertyName, month, lines) {
    const out = [];
    const sdcp = lines.filter((l) => !l.part && isSdcpLine(l));
    if (!sdcp.length) return out;
    const elec = lines.filter((l) => l.part === "electric");
    const unsplit = lines.filter((l) => !l.part && l.type === "electric+gas");
    if (elec.length) {
      out.push(`Possible duplicate: ${sdcp.map((l) => l.vendor).join(", ")} is billed separately, and the SDG&E electric part ${elec.some((l) => l.cca) ? "includes" : "may include"} CCA generation. Untick one of them if the SDCP charges are already in the SDG&E bill.`);
    } else if (unsplit.length) {
      out.push(`Possible duplicate: ${sdcp.map((l) => l.vendor).join(", ")} is billed separately, and the SDG&E bill may already include CCA generation. Split the SDG&E bill or untick the SDCP bill if it is counted twice.`);
    }
    return out;
  }
  /* -- invoice PDF (one page, Helvetica; text metrics in 1/1000 em) */
  const HELV = [278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,
    1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,
    333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584];
  const HELV_B = [278,333,474,556,556,889,722,238,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,333,333,584,584,584,611,
    975,722,722,722,722,667,611,778,722,278,556,722,611,833,722,778,667,778,722,667,611,722,667,944,667,667,611,333,278,333,584,556,
    333,556,611,556,611,556,333,611,611,278,278,556,278,889,611,611,611,611,389,556,333,611,556,778,556,556,500,389,280,389,584];
  function pdfSafe(s) {
    return String(s == null ? "" : s).replace(/[\u2013\u2014\u2212]/g, "-").replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"')
      .replace(/\u2022/g, "-").replace(/\u2026/g, "...").replace(/[\r\n\t]+/g, " ").replace(/[^\x20-\x7e\u00a0-\u00ff]/g, "?");
  }
  function textWidth(s, size, bold) {
    const tab = bold ? HELV_B : HELV;
    let w = 0;
    for (const ch of pdfSafe(s)) { const c = ch.charCodeAt(0); w += c >= 32 && c <= 126 ? tab[c - 32] : 556; }
    return (w * size) / 1000;
  }
  function fitText(s, size, bold, maxW) {
    s = pdfSafe(s);
    if (textWidth(s, size, bold) <= maxW) return s;
    while (s.length > 1 && textWidth(`${s}...`, size, bold) > maxW) s = s.slice(0, -1);
    return `${s.trimEnd()}...`;
  }
  function wrapText(s, size, bold, maxW) {
    const lines = [];
    for (const para of String(s == null ? "" : s).split(/\r?\n/)) {
      let cur = "";
      for (const word of pdfSafe(para).split(" ")) {
        const t = cur ? `${cur} ${word}` : word;
        if (cur && textWidth(t, size, bold) > maxW) { lines.push(cur); cur = word; } else cur = t;
      }
      lines.push(cur);
    }
    return lines;
  }
  const typeListLabel = (types) => {
    const l = UTILITY_TYPES.filter((t) => types.includes(t)).map((t) => UTILITY_TYPE_LABEL[t].toLowerCase());
    if (!l.length) return "Utilities";
    const s = l.length === 1 ? l[0] : `${l.slice(0, -1).join(", ")} & ${l[l.length - 1]}`;
    return s[0].toUpperCase() + s.slice(1);
  };
  // "Electric, gas & water": the property's included types plus any type the user ticked by hand.
  function invoiceSubtotalLabel(inv) {
    const types = new Set(inv.included_types || DEFAULT_UTILITY_INCLUDED);
    inv.items.forEach((i) => utilityTypeParts(i.type).forEach((t) => types.add(t)));
    return typeListLabel([...types]);
  }
  const dateLabel = (iso) => `${MONTHS_FULL[Number(iso.slice(5, 7)) - 1].slice(0, 3).replace(/^./, (c) => c.toUpperCase())} ${Number(iso.slice(8, 10))}, ${iso.slice(0, 4)}`;
  function utilityInvoicePdf(inv) {
    inv = cleanInvoice(inv);
    const R = 562, L = 50;
    const T = (s, size, bold, x, y) => [pdfSafe(s), size, !!bold, x, y];
    const TR = (s, size, bold, xr, y) => [pdfSafe(s), size, !!bold, xr - textWidth(s, size, bold), y];
    const rule = (y, w, gray, x1, x2) => ({ op: "line", x1: x1 == null ? L : x1, y1: y, x2: x2 == null ? R : x2, y2: y, w, gray: gray || 0 });
    const header = (y) => [{ op: "rect", x: L, y: y - 6, w: R - L, h: 20, gray: 0.93 }, T("Date", 9, true, L + 6, y), T("Bill", 9, true, 118, y),
      T("Category", 9, true, 424, y), TR("Amount", 9, true, R - 6, y)];
    const page = [];
    page.push(TR("INVOICE", 26, true, R, 738));
    const meta = [["Invoice no.", inv.number], ["Invoice date", dateLabel(inv.invoice_date)], ["Due date", dateLabel(inv.due_date)], ["Billing month", monthLabel(inv.month)]];
    meta.forEach(([a, b], i) => { page.push(T(a, 10, false, 372, 712 - i * 16)); page.push(TR(b, 10, true, R, 712 - i * 16)); });
    page.push(T("FROM", 8, true, L, 738));
    const from = strip(inv.landlord) ? wrapText(formatPhoneLines(inv.landlord), 10, false, 280).slice(0, 5) : [""];
    from.forEach((ln, i) => page.push(T(ln, 10, i === 0, L, 724 - i * 13)));
    page.push(T("BILL TO", 8, true, L, 638));
    page.push(T(inv.tenant || "Tenant", 12, true, L, 623));
    // each renter's email and phone, then the mailing address (once if they share it)
    const bt = inv.bill_to || [], multi = bt.length > 1, billLines = [];
    for (const r of bt) { const c = [r.email, phoneDisplay(r.phone)].filter(Boolean).join(", "); if (c) billLines.push(multi ? `${r.name}: ${c}` : c); }
    const addrs = [...new Set(bt.map((r) => strip(r.address).replace(/\s*\n\s*/g, "\n")).filter(Boolean))];
    if (addrs.length === 1) billLines.push(...addrs[0].split("\n"));
    else if (addrs.length > 1) bt.filter((r) => strip(r.address)).forEach((r) => billLines.push(`${r.name}: ${strip(r.address).replace(/\s*\n\s*/g, ", ")}`));
    let by = 623;
    wrapText(billLines.join("\n"), 10, false, 500).slice(0, 8).forEach((ln) => { by -= 14; page.push(T(ln, 10, false, L, by)); });
    const propAddr = addressLine(inv.property_address);
    wrapText(`Property: ${inv.property}${propAddr ? `, ${propAddr}` : ""}`, 10, false, 500).slice(0, 3).forEach((ln) => { by -= 14; page.push(T(ln, 10, false, L, by)); });
    by -= 14; page.push(T(`Utilities for ${monthLabel(inv.month)}`, 10, false, L, by));
    let y = by - 28;
    page.push(...header(y));
    y -= 22;
    const pages = [page];
    let cur = page;
    const groups = utilityGroups(inv);
    for (const g of groups) {
      if (y < 130) { cur = []; pages.push(cur); y = 730; cur.push(...header(y)); y -= 22; }
      // group heading with its subtotal (Electric = SDG&E electric part + separate SDCP bills)
      cur.push({ op: "rect", x: L, y: y - 5, w: R - L, h: 17, gray: 0.965 });
      cur.push(T(g.label, 10, true, L + 6, y));
      cur.push(TR(moneyText(g.subtotal), 10, true, R - 6, y));
      y -= 19;
      for (const it of g.lines) {
        if (y < 96) { cur = []; pages.push(cur); y = 730; cur.push(...header(y)); y -= 22; }
        cur.push(T(dateLabel(it.date), 9.5, false, L + 6, y));
        cur.push(T(fitText(it.detail, 9.5, false, 300), 9.5, false, 118, y));
        cur.push(T(it.category, 9.5, false, 424, y));
        cur.push(TR(moneyText(it.amount), 9.5, false, R - 6, y));
        y -= 15;
      }
      cur.push(rule(y + 8, 0.4, 0.8));
      y -= 6;
    }
    if (y < 215) { cur = []; pages.push(cur); y = 730; }
    y -= 4;
    const row = (label, val, bold, size) => { cur.push(T(label, size || 10, bold, 330, y)); cur.push(TR(val, size || 10, bold, R - 6, y)); y -= 17; };
    row(`Total ${invoiceSubtotalLabel(inv)} (${inv.items.length} line${inv.items.length === 1 ? "" : "s"})`, moneyText(inv.total), false);
    row("Monthly utility allowance", moneyText(-inv.allowance), false);
    cur.push(rule(y + 9, 0.8, 0, 330, R)); y -= 6;
    row("AMOUNT DUE", moneyText(inv.amount_due), true, 14);
    y -= 2;
    cur.push(TR(`Due by ${dateLabel(inv.due_date)}`, 10, false, R - 6, y)); y -= 14;
    if (inv.total < inv.allowance) { cur.push(TR(`Unused allowance of ${moneyText(inv.allowance - inv.total)} does not carry over.`, 8, false, R - 6, y)); y -= 12; }
    if (strip(inv.notes)) {
      y -= 10;
      cur.push(T("NOTES / PAYMENT INSTRUCTIONS", 8, true, L, y)); y -= 14;
      for (const ln of wrapText(inv.notes, 10, false, R - L)) { if (y < 50) break; cur.push(T(ln, 10, false, L, y)); y -= 13; }
    }
    return buildPdf(pages);
  }

  /* ---------------------------------------------------------------- gas / electric split of combined bills (2.0.15)
     An SDG&E bill covers gas and electric in one ledger amount. The split lives in utility_invoices.json ("splits", keyed by
     expense id) so transactions.csv is unchanged. An invoice stores the part ("gas" | "electric") of each split line. */
  const SPLIT_PARTS = ["gas", "electric"];
  const partKey = (id, part) => `${id}#${part}`;
  const isSplittable = (b) => b.type === "electric+gas";
  const fmtMoney = (v) => moneyText(v);

  function cleanSplits(obj) {
    const out = {};
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) return out;
    for (const id of Object.keys(obj).sort()) {
      const s = obj[id];
      if (!id || id === "__proto__" || !s || typeof s !== "object" || Array.isArray(s)) continue;
      const num = (v) => { if (typeof v !== "number" && typeof v !== "string") return null; if (v === "") return null;
        try { const n = parseAmount(v); return isFinite(n) && n >= 0 ? round(n, 2) : null; } catch (e) { return null; } };
      const gas = num(s.gas), electric = num(s.electric);
      if (gas === null || electric === null) continue;
      const rec = { gas, electric };
      if (s.cca === true) rec.cca = true;
      if (typeof s.source === "string" && ["receipt", "manual"].includes(s.source)) rec.source = s.source;
      out[id] = rec;
    }
    return out;
  }
  function splitsFromText(text) {
    if (!strip(text)) return {};
    let d;
    try { d = JSON.parse(text); } catch (e) { throw new LedgerError(`${UTILITY_INVOICES} is not valid JSON.`); }
    return d && typeof d === "object" && !Array.isArray(d) ? cleanSplits(d.splits) : {};
  }
  // Check a split against the bill amount. Returns { ok, gas, electric, sum, diff, message }.
  function checkSplit(amount, gas, electric) {
    const n = (v) => { if (v === "" || v === null || v === undefined) return null; const x = Number(String(v).replace(/[$,\s]/g, "")); return isFinite(x) ? r2(x) : NaN; };
    const g = n(gas), e = n(electric), bill = r2(amount);
    if (g === null || e === null) return { ok: false, gas: g, electric: e, message: "Enter both the Gas and the Electric amount." };
    if (Number.isNaN(g) || Number.isNaN(e)) return { ok: false, gas: g, electric: e, message: "The Gas and Electric amounts must be numbers." };
    if (g < 0 || e < 0) return { ok: false, gas: g, electric: e, message: "The Gas and Electric amounts can't be negative." };
    const sum = r2(g + e), diff = r2(sum - bill);
    if (Math.abs(diff) >= 0.005) return { ok: false, gas: g, electric: e, sum, diff,
      message: `Gas ${fmtMoney(g)} + Electric ${fmtMoney(e)} = ${fmtMoney(sum)}, but the bill is ${fmtMoney(bill)}.` };
    return { ok: true, gas: g, electric: e, sum, diff: 0, message: "" };
  }
  // "Electric = bill − gas": the other part is filled from the one that was typed.
  function balanceSplit(amount, typed, value) {
    const v = Number(String(value).replace(/[$,\s]/g, ""));
    if (value === "" || value === null || value === undefined || !isFinite(v)) return { gas: "", electric: "" };
    const other = r2(r2(amount) - r2(v));
    return typed === "gas" ? { gas: r2(v), electric: other } : { gas: other, electric: r2(v) };
  }

  /* Read the "Summary of Current Charges" of an SDG&E bill from its text. Works on text with or without line breaks. */
  function parseUtilitySummary(text) {
    const t = String(text || "").replace(/\u00a0/g, " ").replace(/[ \t]+/g, " ");
    const amt = "(-?\\$?\\s?\\d[\\d,]*\\.\\d{2})(?!\\d)";
    const num = (s) => { const v = Number(String(s).replace(/[$,\s]/g, "")); return isFinite(v) ? r2(v) : null; };
    const find = (re) => { const m = re.exec(t); return m ? num(m[1]) : null; };
    const gas = find(new RegExp(`(?<![A-Za-z])Gas\\b(?:(?!Electric|Total)[\\s\\S]){0,60}?${amt}`, "i"));
    const delivery = find(new RegExp(`Electric\\s+Delivery\\b[\\s\\S]{0,60}?${amt}`, "i"));
    const cca = find(new RegExp(`CCA\\s+Electric\\s+Generation\\b[\\s\\S]{0,60}?${amt}`, "i"));
    let total = find(new RegExp(`Total\\s+Charges\\s+this\\s+Month\\b[\\s\\S]{0,40}?${amt}`, "i"));
    if (total === null) total = find(new RegExp(`Total\\s+Current\\s+Charges\\b[\\s\\S]{0,40}?${amt}`, "i"));
    const found = gas !== null && (delivery !== null || cca !== null);
    const electric = found ? r2((delivery || 0) + (cca || 0)) : null;
    const sum = found ? r2(gas + electric) : null;
    return { found, gas: found ? gas : null, electric, delivery, cca, total, sum,
      partsMatchTotal: found && total !== null ? Math.abs(sum - total) < 0.005 : null };
  }
  /* Compare what was read with the ledger amount. status: match | total-differs | mismatch | none */
  function splitFromSummary(summary, billAmount) {
    const bill = r2(billAmount);
    if (!summary || !summary.found) return { status: "none", bill, message: "Enter the Gas amount from your bill's Summary of Current Charges." };
    const base = { gas: summary.gas, electric: summary.electric, sum: summary.sum, total: summary.total, bill, cca: summary.cca !== null };
    if (Math.abs(summary.sum - bill) < 0.005) return { ...base, status: "match", message: `Read from the bill: Gas ${fmtMoney(summary.gas)}, Electric ${fmtMoney(summary.electric)}.` };
    if (summary.total !== null && Math.abs(summary.sum - summary.total) < 0.005) {
      return { ...base, status: "total-differs", message: `The bill's parts add up to ${fmtMoney(summary.sum)} (Total Charges this Month), but this expense is ${fmtMoney(bill)}. Choose which amount to use.` };
    }
    return { ...base, status: "mismatch", message: `The bill's parts add up to ${fmtMoney(summary.sum)}${summary.total !== null ? ` and Total Charges this Month is ${fmtMoney(summary.total)}` : ""}, but this expense is ${fmtMoney(bill)}. Check the amounts before using them.` };
  }
  // Scale a split read from the bill to the ledger amount (used when the user chooses the expense amount).
  function fitSplitToBill(gas, electric, billAmount) {
    const bill = r2(billAmount), sum = r2(gas + electric);
    if (!(sum > 0)) return { gas: 0, electric: bill };
    const g = r2(gas * bill / sum);
    return { gas: g, electric: r2(bill - g) };
  }

  /* ---------------------------------------------------------------- recurring.json (2.0.12) */
  const RECURRING_FREQUENCIES = ["monthly", "quarterly", "annual"];
  const FREQUENCY_STEP = { monthly: 1, quarterly: 3, annual: 12 };
  const FREQUENCY_LABEL = { monthly: "Monthly", quarterly: "Quarterly", annual: "Annual" };
  const pad2 = (n) => String(n).padStart(2, "0");
  // Last day of a month (month is 1-12). Leap years count: Feb 2028 has 29 days.
  const daysInMonth = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
  // "Day 31" in a 30-day month (or day 29-31 in February) lands on the month's last day.
  const clampedDate = (y, m, day) => `${String(y).padStart(4, "0")}-${pad2(m)}-${pad2(Math.min(Math.max(1, day), daysInMonth(y, m)))}`;

  function cleanRecurring(t) {
    t = t || {};
    const kind = t.kind === "income" ? "income" : (t.kind === "expense" || t.kind == null || t.kind === "" ? "expense" : null);
    if (!kind) throw new LedgerError("A recurring entry must be an expense or income.");
    const amount = money(t.amount, "The recurring amount");
    if (!(amount > 0)) throw new LedgerError("The recurring amount must be above zero.");
    const frequency = strip(t.frequency || "monthly").toLowerCase();
    if (!RECURRING_FREQUENCIES.includes(frequency)) throw new LedgerError("Frequency must be monthly, quarterly or annual.");
    const start = normalizeDate(t.start_date);
    if (!start) throw new LedgerError("A recurring entry needs a start date.");
    let day = t.day_of_month === "" || t.day_of_month == null ? Number(start.slice(8, 10)) : Math.trunc(Number(t.day_of_month));
    if (!isFinite(day) || !(day >= 1 && day <= 31)) throw new LedgerError("The day of the month must be between 1 and 31.");
    const end = normalizeDate(t.end_date);
    if (end && end < start) throw new LedgerError("The end date is before the start date.");
    const cats = kind === "income" ? INCOME_TYPES : EXPENSE_CATEGORIES;
    const skipped = [...new Set((Array.isArray(t.skipped_dates) ? t.skipped_dates : []).map(normalizeDate).filter(Boolean))].sort();
    const inactive = t.active === false || t.active === "false" || t.active === 0;
    return { id: String(t.id || newId()), kind, property: strip(t.property), category: cats.includes(t.category) ? t.category : "Other",
      vendor: strip(t.vendor), amount, notes: strip(t.notes), frequency, day_of_month: day, start_date: start, end_date: end || "",
      active: !inactive, last_posted_date: normalizeDate(t.last_posted_date) || "", skipped_dates: skipped };
  }
  function recurringFromText(text) {
    if (!strip(text)) return [];
    let d;
    try { d = JSON.parse(text); } catch (e) { throw new LedgerError(`${RECURRING} is not valid JSON.`); }
    const list = Array.isArray(d) ? d : (d && typeof d === "object" && Array.isArray(d.recurring) ? d.recurring : []);
    const out = [], seen = new Set();
    for (const raw of list) {      // a hand-edited bad row is skipped rather than blocking the whole ledger
      let t;
      try { t = cleanRecurring(raw); } catch (e) { continue; }
      if (seen.has(t.id)) continue;
      seen.add(t.id); out.push(t);
    }
    return out;
  }
  function recurringText(list) {
    const rows = (list || []).map(cleanRecurring);
    return pyDumps({ version: 1, recurring: rows }, true).replace(/("(?:version|day_of_month)": \d+)\.0\b/g, "$1") + "\n";
  }

  // Every due date of one template up to and including upToIso (ignores pause/posted/skipped state).
  function recurringDates(t, upToIso, limit) {
    const step = FREQUENCY_STEP[t.frequency] || 1;
    const sy = Number(t.start_date.slice(0, 4)), sm = Number(t.start_date.slice(5, 7));
    const day = Number(t.day_of_month || t.start_date.slice(8, 10));
    const out = [];
    for (let k = 0; k < 1500; k++) {
      const idx = (sm - 1) + k * step;
      const d = clampedDate(sy + Math.floor(idx / 12), (idx % 12) + 1, day);
      if (d > upToIso || (t.end_date && d > t.end_date)) break;
      if (d < t.start_date) continue;
      out.push(d);
      if (limit && out.length >= limit) break;
    }
    return out;
  }
  const recurringTxId = (t, date) => `rc-${t.id}-${date.replace(/-/g, "")}`;
  const recurringMatchKey = (kind, date, property, category, amount) =>
    [kind, date, strip(property), category, Math.round(Number(amount) * 100)].join("|");
  // What is already in the ledger, for the no-double-posting checks.
  function recurringIndex(data) {
    const ids = new Set(), keys = new Set();
    (data.expenses || []).forEach((r) => { ids.add(r.id); keys.add(recurringMatchKey("expense", r.date, r.property, r.category, r.amount)); });
    (data.income || []).forEach((r) => { ids.add(r.id); keys.add(recurringMatchKey("income", r.date, r.property, r.type, r.amount)); });
    return { ids, keys };
  }
  // Is this due date already handled? Posted before, skipped, or a matching transaction exists.
  function recurringCovered(t, date, index) {
    if (t.last_posted_date && date <= t.last_posted_date) return true;
    if ((t.skipped_dates || []).includes(date)) return true;
    if (index.ids.has(recurringTxId(t, date))) return true;
    return index.keys.has(recurringMatchKey(t.kind, date, t.property, t.category, t.amount));
  }
  // The next date this template needs attention: first one not yet posted, skipped or matched.
  // It can be in the past (due now). "" when the template has ended.
  function nextDueDate(t, data, afterIso) {
    const index = recurringIndex(data || {});
    const far = "9999-12-31";
    for (const d of recurringDates(t, far, 1500)) {
      if (afterIso && d <= afterIso) continue;
      if (!recurringCovered(t, d, index)) return d;
    }
    return "";
  }
  // Due entries (on or before today) for active templates, oldest first.
  function dueRecurring(data, todayIso, onlyTemplateId) {
    const index = recurringIndex(data);
    const out = [];
    for (const t of data.recurring || []) {
      if (!t.active || (onlyTemplateId && t.id !== onlyTemplateId)) continue;
      for (const d of recurringDates(t, todayIso)) {
        if (recurringCovered(t, d, index)) continue;
        out.push({ key: `${t.id}:${d}`, templateId: t.id, date: d, kind: t.kind, property: t.property, category: t.category,
          vendor: t.vendor, amount: t.amount, notes: t.notes, txId: recurringTxId(t, d) });
      }
    }
    return out.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.key < b.key ? -1 : 1));
  }
  const dueTotals = (items) => ({ count: items.length,
    expenses: r2(items.filter((i) => i.kind === "expense").reduce((s, i) => s + i.amount, 0)),
    income: r2(items.filter((i) => i.kind === "income").reduce((s, i) => s + i.amount, 0)) });
  function transactionFromDue(item) {
    if (item.kind === "income") {
      return { id: item.txId, date: item.date, amount: item.amount, property: item.property,
        notes: [item.vendor, item.notes].filter(Boolean).join(" — "), type: item.category, period: item.category === "Rent" ? item.date.slice(0, 7) : "" };
    }
    return { id: item.txId, date: item.date, amount: item.amount, property: item.property, notes: item.notes, vendor: item.vendor,
      category: item.category, source: "recurring", attachments: [] };
  }
  // Post due entries (all, or just the keys given). Returns a new ledger and the entries posted. Never double-posts.
  function postRecurring(data, todayIso, keys) {
    const want = keys ? new Set(keys) : null;
    const items = dueRecurring(data, todayIso).filter((i) => !want || want.has(i.key));
    const next = { ...data, expenses: [...(data.expenses || [])], income: [...(data.income || [])] };
    const postedBy = {};
    for (const it of items) {
      (it.kind === "income" ? next.income : next.expenses).unshift(transactionFromDue(it));
      (postedBy[it.templateId] = postedBy[it.templateId] || []).push(it.date);
    }
    const index = recurringIndex(next);
    next.recurring = (data.recurring || []).map((t) => {
      const dates = postedBy[t.id];
      if (!dates) return t;
      // last_posted_date only moves past dates that have nothing older still waiting
      let firstOpen = "";
      for (const d of recurringDates(t, "9999-12-31", 1500)) { if (!recurringCovered(t, d, index)) { firstOpen = d; break; } }
      let last = t.last_posted_date || "";
      // the latest handled date before the first one still waiting (includes entries that were already in the ledger)
      for (const d of recurringDates(t, todayIso)) {
        if (firstOpen && d >= firstOpen) break;
        if (d > last && (dates.includes(d) || index.ids.has(recurringTxId(t, d)))) last = d;
      }
      return { ...t, last_posted_date: last };
    });
    return { data: next, posted: items };
  }
  function skipRecurring(data, todayIso, keys) {
    const want = new Set(keys);
    const items = dueRecurring(data, todayIso).filter((i) => want.has(i.key));
    const by = {};
    items.forEach((i) => { (by[i.templateId] = by[i.templateId] || []).push(i.date); });
    return { data: { ...data, recurring: (data.recurring || []).map((t) => (by[t.id]
      ? { ...t, skipped_dates: [...new Set([...(t.skipped_dates || []), ...by[t.id]])].sort() } : t)) }, skipped: items };
  }
  // "Make recurring" on a transaction form: a template that starts with this entry already counted.
  function recurringFromTransaction(kind, rec, opts) {
    opts = opts || {};
    const date = normalizeDate(rec.date);
    const day = opts.day_of_month ? Math.trunc(Number(opts.day_of_month)) : Number(date.slice(8, 10));
    const t = cleanRecurring({ id: opts.id, kind, property: rec.property, vendor: kind === "expense" ? rec.vendor : "",
      category: kind === "expense" ? rec.category : rec.type, amount: rec.amount, notes: kind === "expense" ? rec.notes : rec.notes,
      frequency: opts.frequency || "monthly", day_of_month: day, start_date: date, end_date: opts.end_date || "", active: true });
    const thisPeriod = clampedDate(Number(date.slice(0, 4)), Number(date.slice(5, 7)), t.day_of_month);
    t.last_posted_date = thisPeriod > date ? thisPeriod : date;
    return t;
  }

  // 2.0.13: "Also post due entries through today". Given a ledger that already holds the transaction being saved,
  // add the template and post only THAT template's due entries up to today. Other templates are untouched.
  // Returns { data, template, posted }.
  function addRecurringFromTransaction(data, kind, rec, opts, todayIso, postThroughToday) {
    const template = recurringFromTransaction(kind, rec, opts);
    const withT = { ...data, recurring: [...(data.recurring || []), template] };
    if (!postThroughToday) return { data: withT, template, posted: [] };
    const keys = dueRecurring(withT, todayIso, template.id).map((i) => i.key);
    if (!keys.length) return { data: withT, template, posted: [] };
    const r = postRecurring(withT, todayIso, keys);
    return { data: r.data, template: r.data.recurring.find((t) => t.id === template.id), posted: r.posted };
  }
  // What "Also post due entries through today" would add, for the live hint on the form (nothing is changed).
  function previewRecurringCatchUp(data, kind, rec, opts, todayIso, editingId) {
    let template;
    try { template = recurringFromTransaction(kind, rec, opts); } catch (e) { return []; }
    const listKey = kind === "income" ? "income" : "expenses";
    const rows = [...(data[listKey] || [])];
    const tx = { id: editingId || rec.id || "catch-up-preview", date: normalizeDate(rec.date), amount: Number(String(rec.amount).replace(/[$,\s]/g, "")) || 0,
      property: strip(rec.property), notes: strip(rec.notes) };
    if (kind === "income") { tx.type = rec.type; } else { tx.vendor = strip(rec.vendor); tx.category = rec.category; }
    const i = editingId ? rows.findIndex((r) => r.id === editingId) : -1;
    if (i >= 0) rows[i] = { ...rows[i], ...tx }; else rows.unshift(tx);
    const probe = { ...data, [listKey]: rows, recurring: [...(data.recurring || []), template] };
    return dueRecurring(probe, todayIso, template.id);
  }

  /* ---------------------------------------------------------------- vendor_rules.json */
  function normVendor(name) {
    let s = String(name || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
    s = s.replace(/\b(inc|llc|co|corp|store|stores|the)\b/g, " ");
    return s.replace(/\s+/g, " ").trim();
  }
  const squash = (s) => normVendor(s).replace(/ /g, "");
  const emptyRules = () => ({ version: 1, vendors: {} });
  function rulesFromText(text) {
    if (!strip(text)) return emptyRules();
    let data;
    try { data = JSON.parse(text); } catch (e) { throw new LedgerError("vendor_rules.json is not valid JSON."); }
    const out = emptyRules();
    const vendors = data && typeof data === "object" && !Array.isArray(data) ? (data.vendors || {}) : {};
    for (const [key, v] of Object.entries(vendors)) {
      if (v && typeof v === "object" && EXPENSE_CATEGORIES.includes(v.category)) {
        const k = normVendor(key) || normVendor(v.vendor || "");
        if (k) out.vendors[k] = { vendor: String(v.vendor || key), category: v.category, count: Math.trunc(Number(v.count || 1)) || 1, updated: String(v.updated || "") };
      }
    }
    return out;
  }
  function rulesText(rules) {
    const vendors = {};
    Object.keys(rules.vendors || {}).sort().forEach((k) => { vendors[k] = rules.vendors[k]; });
    return pyDumps({ version: 1, vendors }, false) + "\n";
  }
  function learn(rules, vendor, category, now) {
    const key = normVendor(vendor);
    if (!key || !EXPENSE_CATEGORIES.includes(category)) return false;
    now = now || localTimestamp();
    rules.vendors = rules.vendors || {};
    const cur = rules.vendors[key];
    if (cur && cur.category === category) {
      cur.count = Math.trunc(Number(cur.count || 1)) + 1;
      cur.updated = now;
      cur.vendor = strip(vendor) || cur.vendor;
      return true;
    }
    rules.vendors[key] = { vendor: strip(vendor), category, count: 1, updated: now };
    return true;
  }
  function mergeRules(local, remote) {
    const out = emptyRules();
    for (const src of [remote, local]) {
      for (const [k, v] of Object.entries((src && src.vendors) || {})) {
        const cur = out.vendors[k];
        if (!cur || String(v.updated || "") >= String(cur.updated || "")) out.vendors[k] = { ...v };
      }
    }
    return out;
  }
  function suggestCategory(vendor, text, rules) {
    const key = normVendor(vendor);
    const vendors = (rules && rules.vendors) || {};
    if (key && vendors[key]) return [vendors[key].category, "learned"];
    if (key) {
      const sk = squash(vendor);
      for (const [k, v] of Object.entries(vendors)) {
        const kk = k.replace(/ /g, "");
        if (kk.length >= 4 && (sk.includes(kk) || kk.includes(sk))) return [v.category, "learned"];
      }
    }
    const hay = " " + normVendor(vendor) + " " + normVendor(String(text || "").slice(0, 200)) + " ";
    const sqVendor = squash(vendor);
    for (const [name, cat] of BUILTIN_VENDORS) {
      if (hay.includes(` ${name} `) || (name.length >= 4 && sqVendor && sqVendor.includes(name.replace(/ /g, "")))) return [cat, "vendor"];
    }
    const low = String(text || "").toLowerCase();
    for (const [re, cat] of KEYWORDS) if (re.test(low)) return [cat, "keyword"];
    return ["Other", "none"];
  }
  function displayName(key) {
    return DISPLAY_NAMES[key] || key.split(" ").filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1)).join(" ");
  }

  /* ---------------------------------------------------------------- whole ledger: parse, validate, write */
  function parseAll(texts) {
    const t = (n) => texts[n] || "";
    const { expenses, income } = recordsFromCsvText(t(LOG));
    const props = propertiesFromText(t(PROPS));
    return { expenses, income, properties: props.properties, taxRatePercent: props.taxRatePercent,
      deposits: parseTable(t(DEPOSITS), DEPOSIT_COLS, DEPOSITS), leases: parseTable(t(LEASES), LEASE_COLS_V2016, LEASES), renters: rentersFromText(t(RENTERS)),
      trips: parseTable(t(MILEAGE), MILEAGE_COLS, MILEAGE), taxSettings: taxSettingsFromText(t(TAX_SETTINGS)),
      recurring: recurringFromText(t(RECURRING)), utilityInvoices: invoicesFromText(t(UTILITY_INVOICES)), utilitySplits: splitsFromText(t(UTILITY_INVOICES)), rules: rulesFromText(t(RULES)) };
  }
  function validateFile(name, text) {
    if (name === LOG) recordsFromCsvText(text);
    else if (name === PROPS) propertiesFromText(text);
    else if (name === RULES) rulesFromText(text);
    else if (name === DEPOSITS) parseTable(text, DEPOSIT_COLS, name);
    else if (name === LEASES) parseTable(text, LEASE_COLS_V2016, name);
    else if (name === RENTERS) rentersFromText(text);
    else if (name === MILEAGE) parseTable(text, MILEAGE_COLS, name);
    else if (name === TAX_SETTINGS) taxSettingsFromText(text);
    else if (name === RECURRING) recurringFromText(text);
    else if (name === UTILITY_INVOICES) invoicesFromText(text);
  }
  function unique(rows, what) {
    const seen = new Set();
    for (const r of rows) { if (seen.has(r.id)) throw new LedgerError(`Two ${what} share the ID ${r.id}.`); seen.add(r.id); }
    return rows;
  }
  // Same rules as the desktop's Store.prepare (attachments must already have their receipts/ path).
  function prepare(data) {
    const expenses = [], income = [], seen = new Set();
    for (const [kind, rows] of [["expense", data.expenses || []], ["income", data.income || []]]) {
      for (const r of rows) {
        const rid = String(r.id || newId());
        if (seen.has(rid)) throw new LedgerError(`Two entries share the ID ${rid}.`);
        seen.add(rid);
        const date = normalizeDate(r.date);
        let amount;
        try { amount = parseAmount(r.amount); } catch (e) { throw new LedgerError("Every entry needs an amount."); }
        if (!date || !(amount > 0)) throw new LedgerError("Every entry needs a date and an amount above zero.");
        const base = { id: rid, date, amount: round(amount, 2), property: strip(r.property), notes: strip(r.notes) };
        if (kind === "expense") {
          const atts = (r.attachments || []).filter((a) => a.path).map((a) => {
            const sp = safeReceiptPath(a.path);
            return { id: receiptId(sp), name: receiptName(sp), path: sp };
          });
          expenses.push({ ...base, vendor: strip(r.vendor), category: EXPENSE_CATEGORIES.includes(r.category) ? r.category : "Other",
            source: String(r.source || ""), attachments: atts });
        } else {
          income.push({ ...base, type: INCOME_TYPES.includes(r.type) ? r.type : "Other", period: normalizePeriod(r.period) });
        }
      }
    }
    const props = propertiesFromText(JSON.stringify({ properties: data.properties || [], taxRatePercent: data.taxRatePercent ?? DEFAULT_TAX_RATE }));
    const renters = unique((data.renters || []).map(cleanRenter), "renters");
    return { expenses, income, properties: props.properties, taxRatePercent: props.taxRatePercent,
      deposits: unique((data.deposits || []).map(cleanDeposit), "deposits"),
      renters,
      leases: syncLeaseTenants(unique((data.leases || []).map(cleanLease), "leases"), renters),
      trips: unique((data.trips || []).map(cleanTrip), "trips"),
      taxSettings: cleanTaxSettings(data.taxSettings || defaultTaxSettings()),
      recurring: unique((data.recurring || []).map(cleanRecurring), "recurring entries"),
      utilityInvoices: unique((data.utilityInvoices || []).map(cleanInvoice), "utility invoices"),
      utilitySplits: cleanSplits(data.utilitySplits) };
  }
  function textsFor(clean) {
    return {
      [LOG]: csvText(clean.expenses, clean.income),
      [PROPS]: propertiesText(clean.properties, clean.taxRatePercent),
      [DEPOSITS]: tableText(clean.deposits, DEPOSIT_COLS, "received"),
      [LEASES]: tableText(clean.leases, leaseCols(clean.leases), "start"),
      [RENTERS]: rentersText(clean.renters),
      [MILEAGE]: tableText(clean.trips, MILEAGE_COLS, "date"),
      [TAX_SETTINGS]: taxSettingsText(clean.taxSettings),
      [RECURRING]: recurringText(clean.recurring),
      [UTILITY_INVOICES]: invoicesText(clean.utilityInvoices, clean.utilitySplits),
    };
  }
  // Learn vendor -> category choices exactly like the desktop's _commit.
  function learnFromSave(rules, oldData, clean, now) {
    const out = JSON.parse(JSON.stringify(rules || emptyRules()));
    const old = {};
    (oldData.expenses || []).forEach((r) => { old[r.id] = r; });
    for (const r of clean.expenses) {
      const o = old[r.id];
      if (r.vendor && (!o || o.vendor !== r.vendor || o.category !== r.category)) learn(out, r.vendor, r.category, now);
    }
    return out;
  }
  const normText = (t) => String(t || "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");

  /* ---------------------------------------------------------------- reports (same math as reports.py) */
  function depositKeptAmount(d) {
    if (d.status === "kept") return Number(d.amount);
    if (d.status === "partially kept") return Number(d.kept || 0);
    return 0;
  }
  const depositsKeptInYear = (data, year, prop) => r2((data.deposits || [])
    .filter((d) => (d.resolved || "").startsWith(String(year)) && inProp(d.property, prop))
    .reduce((s, d) => s + depositKeptAmount(d), 0));
  function depositsHeld(data, prop, asOf) {
    let total = 0;
    for (const d of data.deposits || []) {
      if (!inProp(d.property, prop)) continue;
      if (asOf && d.received > asOf) continue;
      if (d.status === "held" || (asOf && d.resolved && d.resolved > asOf)) total += Number(d.amount);
    }
    return r2(total);
  }
  const DEPOSIT_WORD = /\bdeposit/i;
  function depositCandidates(data) {
    const done = new Set((data.deposits || []).filter((d) => d.sourceIncomeId).map((d) => d.sourceIncomeId));
    return (data.income || []).filter((r) => !done.has(r.id) && (DEPOSIT_WORD.test(r.notes || "") || DEPOSIT_WORD.test(r.type || "")));
  }
  function convertIncomeToDeposits(data, choices) {
    const byId = {};
    (data.income || []).forEach((r) => { byId[r.id] = r; });
    const deposits = [...(data.deposits || [])], remove = new Set();
    for (const c of choices) {
      const r = byId[c.incomeId];
      if (!r) continue;
      deposits.push(cleanDeposit({ received: r.date, tenant: c.tenant || "", property: c.property ?? r.property ?? "",
        amount: r.amount, status: c.status || "held", resolved: c.resolved || "", kept: c.kept ?? "", deductions: c.deductions || "",
        notes: ("Moved from income: " + (r.notes || "")).trim(), leaseId: c.leaseId || "", sourceIncomeId: r.id }));
      remove.add(r.id);
    }
    return { ...data, deposits, income: data.income.filter((r) => !remove.has(r.id)) };
  }

  function mileageRateFor(date, ts) {
    let best = null;
    for (const p of (ts && ts.mileageRates) || []) if (p.from.slice(0, 4) === date.slice(0, 4) && p.from <= date) best = p;
    if (!best || best.rate === "" || best.rate == null) return null;
    return Number(best.rate);
  }
  const tripMiles = (t) => Number(t.miles) * (t.roundTrip ? 2 : 1);
  function mileageSummary(data, year, prop) {
    const trips = (data.trips || []).filter((t) => t.date.startsWith(String(year)) && inProp(t.property, prop))
      .sort((a, b) => cmp(a.date, b.date));
    let total = 0, missing = 0;
    const rows = trips.map((t) => {
      const rate = mileageRateFor(t.date, data.taxSettings);
      const miles = tripMiles(t);
      const ded = rate !== null ? r2(miles * rate) : null;
      if (ded === null) missing++; else total += ded;
      return { ...t, totalMiles: miles, rate, deduction: ded };
    });
    return { trips: rows, miles: r2(rows.reduce((s, r) => s + r.totalMiles, 0)), deduction: r2(total), missingRate: missing };
  }
  function homeOfficeDeduction(data, year) {
    const h = ((data.taxSettings || {}).homeOffice || {})[String(year)];
    if (!h) return { method: "", amount: 0, detail: "" };
    if (h.method === "simplified") {
      const sq = Math.min(Number(h.officeSqft), HOME_OFFICE_MAX_SQFT);
      return { method: "simplified", amount: r2(sq * HOME_OFFICE_RATE), detail: `${sq} sq ft x $5 (simplified, max 300 sq ft)` };
    }
    const total = HOME_OFFICE_ACTUAL_KEYS.reduce((s, k) => s + Number(h[k] || 0), 0);
    let pct = Number(h.homeSqft || 0) > 0 ? Number(h.officeSqft) / Number(h.homeSqft) : 0;
    pct = Math.min(pct, 1);
    return { method: "actual", amount: r2(total * pct), percent: round(pct * 100, 2),
      detail: `${(pct * 100).toFixed(1)}% business use x $${total.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} actual home expenses` };
  }
  function pnl(data, year, prop) {
    const y = String(year);
    const inc = (data.income || []).filter((r) => r.date.startsWith(y) && inProp(r.property, prop));
    const exp = (data.expenses || []).filter((r) => r.date.startsWith(y) && inProp(r.property, prop));
    const incomeBy = {}, expBy = {};
    inc.forEach((r) => { incomeBy[r.type] = (incomeBy[r.type] || 0) + r.amount; });
    const kept = depositsKeptInYear(data, year, prop);
    if (kept) incomeBy[DEPOSIT_KEPT_LABEL] = (incomeBy[DEPOSIT_KEPT_LABEL] || 0) + kept;
    exp.forEach((r) => { expBy[r.category] = (expBy[r.category] || 0) + r.amount; });
    const mil = mileageSummary(data, year, prop);
    if (mil.deduction) expBy[MILEAGE_LABEL] = (expBy[MILEAGE_LABEL] || 0) + mil.deduction;
    const ho = !prop ? homeOfficeDeduction(data, year) : { amount: 0 };
    if (ho.amount) expBy[HOME_OFFICE_LABEL] = (expBy[HOME_OFFICE_LABEL] || 0) + ho.amount;
    const totalIncome = r2(Object.values(incomeBy).reduce((s, v) => s + v, 0));
    const totalExp = r2(Object.values(expBy).reduce((s, v) => s + v, 0));
    const map = (o) => { const out = {}; Object.keys(o).forEach((k) => { out[k] = r2(o[k]); }); return out; };
    return { year: Number(year), property: prop || "", incomeByType: map(incomeBy), expensesByCategory: map(expBy),
      totalIncome, totalExpenses: totalExp, net: r2(totalIncome - totalExp), depositsKept: kept,
      depositsHeld: depositsHeld(data, prop, `${year}-12-31`), mileage: mil, homeOffice: ho };
  }

  /* ---------------------------------------------------------------- Category breakdown (2.0.10) */
  // Expenses grouped by Schedule E line, from the same pnl() categories as the Home Expenses KPI
  // (recorded expenses + standard mileage + home office on all properties). The 27.5-year
  // depreciation estimate is not included, so the total equals the Home Expenses KPI.
  function scheduleEExpenseKey(cat) {
    for (const [num, label, keys] of SCHEDULE_E_LINES) if (keys.includes(cat)) return `E${num}`;
    return "E19";
  }
  function categoryBreakdown(data, year, prop) {
    const p = pnl(data, year, prop);
    const cats = p.expensesByCategory;
    const rows = [];
    const used = new Set();
    for (const [num, label, keys] of SCHEDULE_E_LINES) {
      const ks = keys.filter((k) => k !== "__depreciation_estimate__");
      ks.forEach((k) => used.add(k));
      const amount = r2(ks.reduce((s, k) => s + (Number(cats[k]) || 0), 0));
      if (amount) rows.push({ key: `E${num}`, line: num, label, amount, categories: ks });
    }
    for (const [k, v] of Object.entries(cats)) {
      if (used.has(k) || !v) continue;           // unknown category -> Schedule E line 19 Other
      let other = rows.find((r) => r.key === "E19");
      if (!other) {
        const def = SCHEDULE_E_LINES.find(([num]) => num === "19");
        other = { key: "E19", line: "19", label: def[1], amount: 0, categories: def[2].slice() };
        rows.push(other);
      }
      other.amount = r2(other.amount + v);
      other.categories.push(k);
    }
    const total = r2(rows.reduce((s, r) => s + r.amount, 0));
    rows.forEach((r) => { r.percent = total ? round(r.amount / total * 100, 1) : null; });
    rows.sort((a, b) => (b.amount - a.amount) || cmp(a.label, b.label));
    const income = Object.entries(p.incomeByType).filter(([, v]) => v)
      .map(([label, v]) => ({ key: `I:${label}`, label, amount: r2(v), categories: [label] }));
    const incomeTotal = r2(income.reduce((s, r) => s + r.amount, 0));
    income.forEach((r) => { r.percent = incomeTotal ? round(r.amount / incomeTotal * 100, 1) : null; });
    income.sort((a, b) => (b.amount - a.amount) || cmp(a.label, b.label));
    return { expenses: rows, totalExpenses: total, kpiExpenses: p.totalExpenses,
      income, totalIncome: incomeTotal, kpiIncome: p.totalIncome };
  }
  /* ---------------------------------------------------------------- P&L expense grouping (2.0.11) */
  // Groups the P&L "expenses by category" map under Schedule E lines, using the same line mapping as
  // categoryBreakdown (chart). Lines stay in Schedule E order (5 ... 19). Each group:
  //   { key: "E17", line: "17", label, amount (subtotal), items: [{ category, amount }] }
  // items are the categories that have an amount, in the line's own order, unknown categories last.
  // Group subtotals always add up to the sum of the categories (the P&L Total expenses).
  function expenseLineGroups(expensesByCategory) {
    const cats = expensesByCategory || {};
    const groups = [];
    const used = new Set();
    for (const [num, label, keys] of SCHEDULE_E_LINES) {
      const ks = keys.filter((k) => k !== "__depreciation_estimate__");
      ks.forEach((k) => used.add(k));
      const items = ks.filter((k) => Number(cats[k])).map((k) => ({ category: k, amount: r2(Number(cats[k])) }));
      if (items.length) groups.push({ key: `E${num}`, line: num, label, amount: r2(items.reduce((s, i) => s + i.amount, 0)), items });
    }
    for (const [k, v] of Object.entries(cats)) {
      if (used.has(k) || !Number(v)) continue;     // unknown category -> Schedule E line 19 Other
      let other = groups.find((g) => g.key === "E19");
      if (!other) {
        const def = SCHEDULE_E_LINES.find(([num]) => num === "19");
        other = { key: "E19", line: "19", label: def[1], amount: 0, items: [] };
        groups.push(other);
      }
      other.items.push({ category: k, amount: r2(Number(v)) });
      other.amount = r2(other.amount + Number(v));
    }
    const total = r2(groups.reduce((s, g) => s + g.amount, 0));
    groups.forEach((g) => { g.expandable = g.items.length > 1; });
    return { groups, total };
  }

  // The categories behind a breakdown key (for the Activity category filter).
  function breakdownCategories(key) {
    if (String(key).startsWith("I:")) return { kind: "income", label: key.slice(2), categories: [key.slice(2)] };
    for (const [num, label, keys] of SCHEDULE_E_LINES) {
      if (`E${num}` === key) return { kind: "expense", label, categories: keys.filter((k) => k !== "__depreciation_estimate__") };
    }
    return null;
  }

  /* ---------------------------------------------------------------- Activity by month (2.0.9) */
  // Same components as pnl(): income rows + kept deposits (by resolved date); expense rows + standard
  // mileage (by trip date) + the home-office deduction (all-properties view only, put in December).
  function monthEstimateItems(data, opts) {
    const prop = opts.prop || "";
    const kind = opts.kind || "all";
    const q = String(opts.search || "").toLowerCase();
    const year = opts.year;
    const inScope = (date) => (q ? true : String(date || "").startsWith(String(year)));
    const matches = (parts) => !q || parts.join(" ").toLowerCase().includes(q);
    const out = [];
    if (kind !== "expense") {
      for (const d of data.deposits || []) {
        const amt = depositKeptAmount(d);
        if (!amt || !d.resolved || !inProp(d.property, prop) || !inScope(d.resolved)) continue;
        if (!matches([d.resolved, d.tenant, DEPOSIT_KEPT_LABEL, d.property, d.notes, Number(amt).toFixed(2)])) continue;
        out.push({ estimate: "deposit", kind: "income", date: d.resolved, amount: Number(amt), label: DEPOSIT_KEPT_LABEL,
          detail: d.tenant ? `Deposit from ${d.tenant}` : "", property: d.property || "" });
      }
    }
    if (kind !== "income") {
      const years = new Set((data.trips || []).map((t) => t.date.slice(0, 4)));
      for (const y of years) {
        for (const tr of mileageSummary(data, Number(y), prop || null).trips) {
          if (tr.deduction == null || !inScope(tr.date)) continue;
          if (!matches([tr.date, MILEAGE_LABEL, tr.purpose, tr.property, tr.totalMiles, Number(tr.deduction).toFixed(2)])) continue;
          out.push({ estimate: "mileage", kind: "expense", date: tr.date, amount: Number(tr.deduction), label: MILEAGE_LABEL,
            detail: `${tr.totalMiles} mi${tr.purpose ? " · " + tr.purpose : ""}`, property: tr.property || "" });
        }
      }
      if (!prop) {
        const hoYears = q ? Object.keys((data.taxSettings || {}).homeOffice || {}) : [String(year)];
        for (const y of hoYears) {
          const ho = homeOfficeDeduction(data, Number(y));
          if (!ho.amount) continue;
          const date = `${y}-12-31`;
          if (!matches([date, HOME_OFFICE_LABEL, ho.detail, Number(ho.amount).toFixed(2)])) continue;
          out.push({ estimate: "homeOffice", kind: "expense", date, amount: Number(ho.amount), label: HOME_OFFICE_LABEL,
            detail: ho.detail || "", property: "" });
        }
      }
    }
    return out;
  }
  // rows: the filtered Activity entries ({kind: "income"|"expense", date, amount}).
  // Returns months newest first: { month: "YYYY-MM", label, rows (newest first), income, expenses, net }.
  function activityMonths(rows, estimates) {
    const groups = new Map();
    const get = (ym) => {
      if (!groups.has(ym)) groups.set(ym, { month: ym, rows: [], income: 0, expenses: 0 });
      return groups.get(ym);
    };
    for (const r of rows || []) {
      const ym = String(r.date || "").slice(0, 7);
      if (!/^\d{4}-\d{2}$/.test(ym)) continue;
      const g = get(ym);
      g.rows.push(r);
      if (r.kind === "expense") g.expenses += Number(r.amount) || 0;
      else g.income += Number(r.amount) || 0;
    }
    for (const e of estimates || []) {
      const ym = String(e.date || "").slice(0, 7);
      if (!/^\d{4}-\d{2}$/.test(ym)) continue;
      const g = get(ym);
      if (e.kind === "expense") g.expenses += Number(e.amount) || 0;
      else g.income += Number(e.amount) || 0;
    }
    const names = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
    return [...groups.values()].sort((a, b) => cmp(b.month, a.month)).map((g) => {
      const income = r2(g.income), expenses = r2(g.expenses);
      return { month: g.month, label: `${names[Number(g.month.slice(5)) - 1]} ${g.month.slice(0, 4)}`,
        rows: g.rows.slice().sort((a, b) => cmp(b.date, a.date)), income, expenses, net: r2(income - expenses) };
    });
  }

  const normKey = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  function duplicateKey(kind, r) {
    if (kind === "expense") return ["expense", r.date, fmt2(Number(r.amount)), normKey(r.vendor)];
    return ["income", r.date, fmt2(Number(r.amount)), r.type || ""];
  }
  function findDuplicates(data) {
    const groups = new Map();
    for (const [kind, rows] of [["expense", data.expenses || []], ["income", data.income || []]]) {
      for (const r of rows) {
        const k = JSON.stringify(duplicateKey(kind, r));
        if (!groups.has(k)) groups.set(k, []);
        groups.get(k).push(r);
      }
    }
    const out = [];
    for (const [k, rows] of groups) {
      if (rows.length > 1) {
        const key = JSON.parse(k);
        out.push({ kind: key[0], date: key[1], amount: Number(key[2]), label: key[3], ids: rows.map((r) => r.id), rows });
      }
    }
    return out.sort((a, b) => cmpTuple([a.date, a.kind], [b.date, b.kind]));
  }
  function missingProperty(data) {
    const out = [];
    for (const [kind, rows] of [["expense", data.expenses || []], ["income", data.income || []]]) {
      rows.filter((r) => !strip(r.property)).forEach((r) => out.push({ ...r, kind }));
    }
    return out.sort((a, b) => cmp(a.date, b.date));
  }
  function checkEntry(data, kind, entry, editingId) {
    const warnings = [];
    const key = JSON.stringify(duplicateKey(kind, entry));
    const rows = kind === "expense" ? data.expenses || [] : data.income || [];
    const same = rows.filter((r) => r.id !== (editingId || "") && JSON.stringify(duplicateKey(kind, r)) === key);
    if (same.length) {
      const what = kind === "expense" ? (entry.vendor || "expense") : (entry.type || "income");
      warnings.push(`Possible duplicate: there is already ${kind === "income" ? "an" : "a"} ${kind} of $${Number(entry.amount).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} on ${entry.date} (${what}).`);
    }
    if (!strip(entry.property)) warnings.push(`This ${kind} has no property, so it won't show up in any property's P&L.`);
    return warnings;
  }

  const monthEnd = (y, m) => `${y}-${String(m).padStart(2, "0")}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, "0")}`;
  function leaseActive(lease, y, m) {
    const start = `${y}-${String(m).padStart(2, "0")}-01`;
    return lease.start <= monthEnd(y, m) && (!lease.end || lease.end >= start);
  }
  const rentMonth = (r) => r.period || r.date.slice(0, 7);
  const isoAddDays = (iso, n) => { const d = new Date(iso + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  function rentRoll(data, year, todayIso) {
    const today = todayIso || localISODate();
    const byPm = new Map();
    for (const r of (data.income || []).filter((r) => r.type === "Rent")) {
      const k = (r.property || "") + "\u0000" + rentMonth(r);
      if (!byPm.has(k)) byPm.set(k, []);
      byPm.get(k).push(r);
    }
    const all = data.leases || [];
    const leases = all.filter((l) => [...Array(12).keys()].some((i) => leaseActive(l, year, i + 1)))
      .sort((a, b) => cmpTuple([a.property, a.start], [b.property, b.start]));
    const names = (l) => String(l.tenants || "").split(/[,&/]| and /).map((n) => n.trim().toLowerCase()).filter(Boolean);
    return leases.map((lease) => {
      const cells = [];
      for (let m = 1; m <= 12; m++) {
        const ym = `${year}-${String(m).padStart(2, "0")}`;
        if (!leaseActive(lease, year, m)) { cells.push({ month: ym, status: "none", expected: 0, paid: 0, rows: [] }); continue; }
        let rows = byPm.get(lease.property + "\u0000" + ym) || [];
        const peers = all.filter((l) => l.property === lease.property && leaseActive(l, year, m));
        if (peers.length > 1) {
          const mine = rows.filter((r) => names(lease).some((n) => (r.notes || "").toLowerCase().includes(n)));
          const claimed = new Set();
          peers.filter((p) => p !== lease).forEach((p) => rows.forEach((r) => {
            if (names(p).some((n) => (r.notes || "").toLowerCase().includes(n))) claimed.add(r.id);
          }));
          const unclaimed = rows.filter((r) => !claimed.has(r.id) && !mine.includes(r));
          const idx = peers.map((p) => p.id).indexOf(lease.id);
          unclaimed.forEach((r, i) => { if (i % peers.length === idx) mine.push(r); });
          rows = mine;
        }
        const paid = r2(rows.reduce((s, r) => s + r.amount, 0));
        const expected = Number(lease.rent);
        const dim = new Date(Date.UTC(year, m, 0)).getUTCDate();
        const due = `${ym}-${String(Math.min(Number(lease.dueDay || 1), dim)).padStart(2, "0")}`;
        const graceEnd = isoAddDays(due, LATE_GRACE_DAYS);
        let status;
        if (paid >= expected - 0.005 && expected > 0) {
          const last = rows.map((r) => r.date).sort().pop();
          status = last > graceEnd ? "late" : "paid";
        } else if (paid > 0) status = "partial";
        else if (today > graceEnd) status = "unpaid";
        else status = "due";
        cells.push({ month: ym, status, expected, paid, due, rows: rows.map((r) => r.id) });
      }
      return { lease, cells };
    });
  }

  function cashFlowByMonth(data, year, prop) {
    const out = [];
    for (let m = 1; m <= 12; m++) {
      const ym = `${year}-${String(m).padStart(2, "0")}`;
      let inc = (data.income || []).filter((r) => r.date.startsWith(ym) && inProp(r.property, prop)).reduce((s, r) => s + r.amount, 0);
      inc += (data.deposits || []).filter((d) => (d.resolved || "").startsWith(ym) && inProp(d.property, prop)).reduce((s, d) => s + depositKeptAmount(d), 0);
      const exp = (data.expenses || []).filter((r) => r.date.startsWith(ym) && inProp(r.property, prop) && r.category !== "Depreciation").reduce((s, r) => s + r.amount, 0);
      out.push({ month: ym, income: r2(inc), expenses: r2(exp), net: r2(inc - exp) });
    }
    return out;
  }
  function cashOnCash(data, year, prop, todayIso) {
    const today = todayIso || localISODate();
    const ty = Number(today.slice(0, 4)), tm = Number(today.slice(5, 7));
    const p = (data.properties || []).find((x) => x.name === prop);
    const months = cashFlowByMonth(data, year, prop);
    const inc = months.reduce((s, m) => s + m.income, 0);
    let exp = months.reduce((s, m) => s + m.expenses, 0);
    const payment = p ? Number(p.mortgagePayment || 0) : 0;
    let debt = 0;
    if (payment) {
      exp -= (data.expenses || []).filter((r) => r.date.startsWith(String(year)) && r.property === prop && r.category === "Mortgage interest").reduce((s, r) => s + r.amount, 0);
      let n = year < ty ? 12 : year === ty ? tm : 0;
      if (p && (p.purchaseDate || "").slice(0, 4) === String(year)) n = Math.max(0, n - Number(p.purchaseDate.slice(5, 7)));
      debt = payment * n;
    }
    const net = r2(inc - exp - debt);
    const invested = p ? Number(p.cashInvested || 0) : 0;
    return { netCashFlow: net, cashInvested: invested, debtService: r2(debt), cashOnCash: invested > 0 ? round(net / invested * 100, 2) : null };
  }
  function cashOnCashAll(data, year, todayIso) {
    const parts = (data.properties || []).map((x) => cashOnCash(data, year, x.name, todayIso));
    const inv = parts.reduce((s, c) => s + c.cashInvested, 0);
    const debt = parts.reduce((s, c) => s + c.debtService, 0);
    const net = r2(cashFlowByMonth(data, year, null).reduce((s, m) => s + m.net, 0) - debt);
    return { netCashFlow: net, cashInvested: inv, debtService: r2(debt), cashOnCash: inv > 0 ? round(net / inv * 100, 2) : null };
  }
  function describe(oldData, newData, host) {
    const ids = (d) => { const o = {}; [...(d.expenses || []), ...(d.income || [])].forEach((r) => { o[r.id] = r; }); return o; };
    const o = ids(oldData), n = ids(newData);
    const added = Object.keys(n).filter((i) => !(i in o));
    const removed = Object.keys(o).filter((i) => !(i in n));
    const changed = Object.keys(n).filter((i) => i in o && JSON.stringify(n[i]) !== JSON.stringify(o[i]));
    if (added.length === 1 && !removed.length && !changed.length) {
      const r = n[added[0]];
      return `Add ${"category" in r ? "expense" : "income"} ${r.date} ${moneyText(r.amount)} (${host})`;
    }
    if (removed.length === 1 && !added.length && !changed.length) return `Delete ${removed[0]} (${host})`;
    if (changed.length === 1 && !added.length && !removed.length) return `Edit ${changed[0]} (${host})`;
    if (added.length || removed.length || changed.length) return `Update ledger: ${added.length} added, ${changed.length} edited, ${removed.length} removed (${host})`;
    if (JSON.stringify(oldData.recurring || []) !== JSON.stringify(newData.recurring || [])) return `Update recurring entries (${host})`;
    if (JSON.stringify(oldData.utilityInvoices || []) !== JSON.stringify(newData.utilityInvoices || [])) return `Update utility invoices (${host})`;
    return `Update ledger files (${host})`;
  }
  function receiptPathFor(date, name, id, ext) {
    const year = (date || localISODate()).slice(0, 4);
    const raw = String(name || "receipt");
    const m = raw.match(/\.([A-Za-z0-9]{1,5})$/);
    let e = String(ext || (m ? m[1] : "jpg")).toLowerCase().replace(/[^a-z0-9]/g, "");
    if (!e) e = "jpg";
    const stem = (raw.replace(/\.[^.]*$/, "").replace(/[^A-Za-z0-9._ -]+/g, "_").replace(/^[ ._]+|[ ._]+$/g, "").slice(0, 60) || "receipt");
    return `${RECEIPTS_DIR}/${year}/${id || newId()}__${stem.replace(/ /g, "-")}.${e}`;
  }

  /* 2.0.18: optional street address of a property (multi-line: street, city/state/ZIP). Stored as "address" in
     properties.json only when non-empty, so older files stay byte-identical. */
  function cleanAddress(v) {
    if (typeof v !== "string") return "";
    return v.replace(/\r\n?/g, "\n").split("\n").map((l) => strip(l)).join("\n").replace(/^\n+|\n+$/g, "").slice(0, 300).replace(/\n+$/, "");
  }
  const addressLine = (v) => cleanAddress(v).split("\n").filter(Boolean).join(", ");
  const propertyAddress = (data, name) => { const p = ((data && data.properties) || []).find((x) => x.name === name); return p ? cleanAddress(p.address) : ""; };
  function cleanProperty(p) {
    const name = strip(p && p.name);
    if (!name) throw new LedgerError("A property needs a name.");
    const purchaseDate = normalizeDate(p.purchaseDate) || "";
    let purchasePrice = 0;
    try { purchasePrice = parseAmount(p.purchasePrice || 0); } catch (e) {
      throw new LedgerError("The purchase price is not a number.");
    }
    if (purchasePrice < 0) throw new LedgerError("The purchase price can't be negative.");
    const rec = { id: String(p.id || newId()), name, purchaseDate, purchasePrice, landValue: optFloat(p.landValue) };
    PROPERTY_MONEY_FIELDS.forEach((k) => { rec[k] = optFloat(p[k]); });
    Object.assign(rec, cleanMarket(p), cleanUtilityFields(p));
    if (cleanAddress(p.address)) rec.address = cleanAddress(p.address);
    Object.assign(rec, propertyExtras(p));
    return rec;
  }

  /* ---------------------------------------------------------------- market value (same math as reports.market_metrics) */
  function marketMetrics(data, year, prop, todayIso) {
    const p = (data.properties || []).find((x) => x.name === prop);
    if (!p || p.marketValue === "" || p.marketValue == null) return null;
    const mv = Number(p.marketValue);
    const hasBal = !(p.mortgageBalance === "" || p.mortgageBalance == null);
    const bal = hasBal ? Number(p.mortgageBalance) : null;
    const price = Number(p.purchasePrice || 0);
    const equity = hasBal ? r2(mv - bal) : null;
    const ltv = hasBal && mv > 0 ? round(bal / mv * 100, 2) : null;
    const coc = cashOnCash(data, year, prop, todayIso);
    const roe = equity != null && equity > 0 ? round(coc.netCashFlow / equity * 100, 2) : null;
    return {
      name: p.name, marketValue: mv, asOf: p.marketValueDate || "", source: p.marketValueSource || "",
      history: (p.marketValueHistory || []).map((h) => ({ ...h })),
      gain: price > 0 ? r2(mv - price) : null,
      gainPercent: price > 0 ? round((mv - price) / price * 100, 2) : null,
      mortgageBalance: hasBal ? bal : null,
      equity, loanToValue: ltv, netCashFlow: coc.netCashFlow, returnOnEquity: roe,
    };
  }
  function marketOverview(data, year, prop, todayIso) {
    const names = (data.properties || []).filter((x) => !prop || x.name === prop).map((x) => x.name)
      .sort((a, b) => cmp(a.toLowerCase(), b.toLowerCase()));
    return names.map((n) => marketMetrics(data, year, n, todayIso)).filter(Boolean);
  }

  /* ---------------------------------------------------------------- depreciation / property tax (same math as reports.py) */
  function depreciableBasis(p) {
    const land = (p.landValue === "" || p.landValue == null) ? p.purchasePrice * DEFAULT_LAND_PERCENT / 100 : Number(p.landValue);
    return Math.max(0, Number(p.purchasePrice) - land);
  }
  function depreciationForYear(p, year) {
    const iso = p && p.purchaseDate;
    if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return 0;
    const y = Number(iso.slice(0, 4)), m = Number(iso.slice(5, 7));
    if (year < y) return 0;
    const monthly = depreciableBasis(p) / DEPRECIATION_YEARS / 12;
    const rec = DEPRECIATION_YEARS * 12;
    const through = (yr) => (yr < y ? 0 : Math.min((12 - m + 0.5) + 12 * (yr - y), rec));
    return r2(monthly * (through(year) - through(year - 1)));
  }
  function propertyTaxForYear(p, year, ratePercent) {
    const iso = p && p.purchaseDate;
    if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return 0;
    const y = Number(iso.slice(0, 4));
    if (year < y) return 0;
    return r2(Number(p.purchasePrice) * Math.pow(1 + PROP13_CAP, year - y) * Number(ratePercent) / 100);
  }
  function propertyEstimates(data, year, prop) {
    const props = (data.properties || []).filter((p) => !prop || p.name === prop);
    const rows = props.map((p) => ({
      name: p.name, purchaseDate: p.purchaseDate, purchasePrice: p.purchasePrice,
      basis: r2(depreciableBasis(p)), depreciation: depreciationForYear(p, year),
      propertyTax: propertyTaxForYear(p, year, data.taxRatePercent == null ? DEFAULT_TAX_RATE : data.taxRatePercent),
    }));
    return { rows, totalDepreciation: r2(rows.reduce((s, r) => s + r.depreciation, 0)),
      totalPropertyTax: r2(rows.reduce((s, r) => s + r.propertyTax, 0)) };
  }

  /* ---------------------------------------------------------------- Schedule E + tax package */
  function scheduleE(data, year, prop) {
    const p = pnl(data, year, prop);
    const props = (data.properties || []).filter((x) => !prop || x.name === prop);
    const depEst = r2(props.reduce((s, x) => s + depreciationForYear(x, year), 0));
    const cats = { ...p.expensesByCategory, __depreciation_estimate__: depEst };
    const lines = SCHEDULE_E_LINES.map(([num, label, keys]) => [num, label, r2(keys.reduce((s, k) => s + (cats[k] || 0), 0))]);
    const rents = p.totalIncome;
    const total = r2(lines.reduce((s, r) => s + r[2], 0));
    const rate = data.taxRatePercent == null ? DEFAULT_TAX_RATE : data.taxRatePercent;
    return { pnl: p, rents, lines, totalExpenses: total, net: r2(rents - total), depreciationEstimate: depEst,
      propertyTaxEstimate: r2(props.reduce((s, x) => s + propertyTaxForYear(x, year, rate), 0)) };
  }
  function taxPropertyNames(data, year) {
    const names = new Set((data.properties || []).map((x) => x.name));
    const y = String(year);
    for (const key of ["income", "expenses"]) {
      for (const r of data[key] || []) if (r.date.startsWith(y) && r.property) names.add(r.property);
    }
    for (const d of data.deposits || []) if (d.property) names.add(d.property);
    return [...names].sort();
  }
  function taxSafe(s, n) {
    const t = String(s || "").replace(/[^A-Za-z0-9 ._&-]+/g, "_").replace(/^[ ._]+|[ ._]+$/g, "");
    return (t || "none").slice(0, n == null ? 40 : n);
  }
  function taxCsv(rows, headers) {
    const lines = [headers, ...rows].map((r) => r.map(csvField).join(",") + "\r\n").join("");
    return new TextEncoder().encode("\ufeff" + lines);
  }
  function taxPackageFiles(data, year) {
    const y = String(year);
    const names = taxPropertyNames(data, year);
    const tx = [];
    for (const r of data.expenses || []) {
      if (!r.date.startsWith(y)) continue;
      tx.push([r.id, "Expense", r.date, r.property, r.vendor, r.category, fmt2(r.amount), r.notes || "",
        (r.attachments || []).map((a) => a.path).join("; ")]);
    }
    for (const r of data.income || []) {
      if (!r.date.startsWith(y)) continue;
      tx.push([r.id, "Income", r.date, r.property, "", r.type, fmt2(r.amount), r.notes || "", ""]);
    }
    tx.sort((a, b) => cmpTuple([a[2], a[0]], [b[2], b[0]]));
    const files = {};
    files[`transactions ${year}.csv`] = taxCsv(tx, ["ID", "Type", "Date", "Property", "Vendor", "Category", "Amount", "Notes", "Receipts"]);
    files["deposits.csv"] = taxCsv(
      [...(data.deposits || [])].sort((a, b) => cmp(a.received, b.received)).map((d) =>
        [d.received, d.tenant, d.property, fmt2(d.amount), d.status, d.resolved, fmt2(depositKeptAmount(d)), d.deductions || "", d.notes || ""]),
      ["Received", "Tenant", "Property", "Amount", "Status", "Resolved", "Kept (income)", "Deductions", "Notes"]);
    const mil = mileageSummary(data, year);
    files[`mileage ${year}.csv`] = taxCsv(mil.trips.map((t) =>
      [t.date, t.property, t.purpose, t.from, t.to, pyFloatStr(t.miles), t.roundTrip ? "yes" : "no", pyFloatStr(t.totalMiles),
        t.rate == null ? "set rate" : pyFloatStr(t.rate), t.deduction == null ? "" : fmt2(t.deduction)]),
      ["Date", "Property", "Purpose", "From", "To", "Miles", "Round trip", "Total miles", "IRS rate", "Deduction"]);
    const rate = data.taxRatePercent == null ? DEFAULT_TAX_RATE : data.taxRatePercent;
    files[`estimates ${year}.csv`] = taxCsv((data.properties || []).map((p) =>
      [p.name, p.purchaseDate, fmt2(p.purchasePrice), fmt2(depreciableBasis(p)), fmt2(depreciationForYear(p, year)),
        fmt2(propertyTaxForYear(p, year, rate))]),
      ["Property", "Purchase date", "Purchase price", "Depreciable basis", "Depreciation", "Est. property tax"]);
    return { names, files };
  }
  function taxReceiptPlan(data, year, available) {
    const y = String(year);
    const used = new Set();
    const index = [];
    const copies = [];
    const have = available || {};
    for (const r of [...(data.expenses || [])].sort((a, b) => cmp(a.date, b.date))) {
      if (!r.date.startsWith(y)) continue;
      for (const a of r.attachments || []) {
        const origName = a.name || receiptName(a.path || "");
        let name = `receipts/${taxSafe(r.property || "No property")}/${taxSafe(r.category)}/` +
          `${r.date}_${taxSafe(r.vendor || "unknown", 30)}_${fmt2(r.amount)}_${taxSafe(origName, 50)}`;
        const base = name;
        let n = 2;
        while (used.has(name)) {
          name = base.replace(/(\.[^./]+)?$/, `-${n}$1`);
          n += 1;
        }
        used.add(name);
        const bytes = have[a.path];
        const found = !!(bytes && bytes.length);
        if (found) copies.push({ name, bytes });
        index.push([found ? name : "(missing on this computer)", r.id, r.date, r.property, r.vendor, r.category, fmt2(r.amount), a.path || ""]);
      }
    }
    return { copies, index };
  }

  /* A tiny text-only PDF writer matching rental_ledger/simplepdf.py (Helvetica, US Letter). */
  function latin1Bytes(s) {
    const out = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      out[i] = c > 255 ? 0x3F : c;
    }
    return out;
  }
  function concatBytes(parts) {
    let n = 0;
    for (const p of parts) n += p.length;
    const out = new Uint8Array(n);
    let o = 0;
    for (const p of parts) { out.set(p, o); o += p.length; }
    return out;
  }
  function pdfEscape(s) {
    let t = "";
    for (const ch of String(s)) {
      const c = ch.charCodeAt(0);
      t += c > 255 ? "?" : ch;
    }
    return t.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
  }
  /* 2.0.17: the one money formatter for everything shown (both apps, PDFs, messages): $12,345.67 and -$1,200.00.
     Display only: stored CSV/JSON numbers are unchanged. */
  function moneyText(v) {
    const n = Number(v);
    const x = isFinite(n) ? n : 0;
    const abs = Math.abs(x).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    return x < 0 ? `-$${abs}` : `$${abs}`;
  }
  // Money in an input field: 12,345.67 (no $ sign; the field may show one). Empty stays empty; text that isn't a
  // number is left as typed.
  function moneyInputText(v) {
    if (v === "" || v === null || v === undefined) return "";
    let n;
    try { n = typeof v === "number" ? v : parseAmount(v); } catch (e) { return String(v); }
    if (!isFinite(n)) return String(v);
    return n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  // A typed amount as a plain string for saving/Number(): strips $ , and spaces ("$12,345.67" -> "12345.67").
  const amountInput = (v) => String(v == null ? "" : v).replace(/[$,\s]/g, "");
  function buildPdf(pages) {
    const objs = ["<< /Type /Catalog /Pages 2 0 R >>", null,
      "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
      "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>"];
    const kids = [];
    for (const page of pages) {
      let y = 750;
      const ops = [];
      for (let item of page) {
        if (typeof item === "string") item = [item, 10, false, 50, null];
        if (!Array.isArray(item)) {     // drawing ops (2.0.14): table rules and shaded header bands
          if (item.op === "line") ops.push(`${item.gray || 0} G ${item.w || 0.5} w ${item.x1} ${item.y1} m ${item.x2} ${item.y2} l S 0 G`);
          else if (item.op === "rect") ops.push(`${item.gray} g ${item.x} ${item.y} ${item.w} ${item.h} re f 0 g`);
          continue;
        }
        let [text, size, bold, x, yy] = item;
        if (yy == null) { yy = y; y -= size + 5; }
        ops.push(`BT /${bold ? "F2" : "F1"} ${size} Tf ${x} ${yy} Td (${pdfEscape(text)}) Tj ET`);
      }
      const content = ops.join("\n");
      objs.push(`<< /Length ${latin1Bytes(content).length} >>\nstream\n${content}\nendstream`);
      const cid = objs.length;
      objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] `
        + `/Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${cid} 0 R >>`);
      kids.push(objs.length);
    }
    objs[1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(" ")}] /Count ${kids.length} >>`;
    const parts = [latin1Bytes("%PDF-1.4\n")];
    const offsets = [];
    let len = parts[0].length;
    for (let i = 0; i < objs.length; i++) {
      offsets.push(len);
      const chunk = latin1Bytes(`${i + 1} 0 obj\n${objs[i]}\nendobj\n`);
      parts.push(chunk);
      len += chunk.length;
    }
    const xref = len;
    let xrefStr = `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
    for (const off of offsets) xrefStr += `${String(off).padStart(10, "0")} 00000 n \n`;
    xrefStr += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
    parts.push(latin1Bytes(xrefStr));
    return concatBytes(parts);
  }
  function scheduleEPdf(data, year, names) {
    const pages = [];
    for (const [title, prop] of [["All properties", null], ...names.map((n) => [n, n])]) {
      const se = scheduleE(data, year, prop);
      const page = [[`Schedule E summary ${year} - ${title}`, 16, true, 50, 750]];
      let y = 720;
      const line = (a, b, v, bold) => {
        page.push([a, 10, !!bold, 50, y]);
        page.push([b, 10, !!bold, 80, y]);
        if (v != null) page.push([moneyText(v), 10, !!bold, 430, y]);
        y -= 15;
      };
      line("", "Income", null, true);
      for (const [k, v] of Object.entries(se.pnl.incomeByType).sort((a, b) => cmp(a[0], b[0]))) line("", k, v);
      line("3", "Rents received (total)", se.rents, true);
      y -= 8;
      line("", "Expenses", null, true);
      for (const [num, label, v] of se.lines) line(num, label, v);
      line("20", "Total expenses", se.totalExpenses, true);
      line("21", "Income or (loss)", se.net, true);
      y -= 8;
      line("", "Deposits held at year end (liability, not income)", se.pnl.depositsHeld);
      line("", "Est. property tax (not included above)", se.propertyTaxEstimate);
      y -= 10;
      const words = SCHEDULE_E_NOTE.split(" ");
      let cur = "";
      for (const w of words) {
        if (cur.length + w.length > 95) { page.push([cur, 8, false, 50, y]); y -= 11; cur = ""; }
        cur = (cur + " " + w).trim();
      }
      if (cur) page.push([cur, 8, false, 50, y]);
      pages.push(page);
    }
    return buildPdf(pages);
  }

  async function scheduleEWorkbook(data, year, names, ExcelJS) {
    const wb = new ExcelJS.Workbook();
    const money = '"$"#,##0.00;[Red]-"$"#,##0.00';
    const headGreen = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1E7A4E" } };
    const headRed = { type: "pattern", pattern: "solid", fgColor: { argb: "FFA93B2A" } };
    const whiteBold = { bold: true, color: { argb: "FFFFFFFF" } };
    function sheet(title, prop) {
      const se = scheduleE(data, year, prop);
      const ws = wb.addWorksheet(taxSafe(title, 31));
      ws.getColumn(1).width = 8;
      ws.getColumn(2).width = 44;
      ws.getColumn(3).width = 16;
      ws.addRow([`Schedule E summary ${year} - ${title}`]);
      ws.getCell("A1").font = { bold: true, size: 14 };
      ws.addRow([]);
      const incHead = ws.addRow(["Line", "Income", "Amount"]);
      incHead.eachCell((c) => { c.font = whiteBold; c.fill = headGreen; });
      for (const [k, v] of Object.entries(se.pnl.incomeByType).sort((a, b) => cmp(a[0], b[0]))) ws.addRow(["", k, v]);
      const rents = ws.addRow(["3", "Rents received (total)", se.rents]);
      rents.getCell(2).font = { bold: true };
      ws.addRow([]);
      const expHead = ws.addRow(["Line", "Expenses", "Amount"]);
      expHead.eachCell((c) => { c.font = whiteBold; c.fill = headRed; });
      for (const [num, label, v] of se.lines) ws.addRow([num, label, v]);
      ws.addRow(["20", "Total expenses", se.totalExpenses]);
      ws.addRow(["21", "Income or (loss)", se.net]);
      ws.getRow(ws.rowCount - 1).getCell(2).font = { bold: true };
      ws.getRow(ws.rowCount).getCell(2).font = { bold: true };
      ws.addRow([]);
      ws.addRow(["", "Security deposits held at year end (liability, not income)", se.pnl.depositsHeld]);
      ws.addRow(["", "Est. property tax (not included above)", se.propertyTaxEstimate]);
      if (se.pnl.mileage.missingRate) {
        ws.addRow(["", `${se.pnl.mileage.missingRate} trip(s) have no IRS rate set - not included`, null]);
      }
      ws.addRow([]);
      ws.addRow(["", SCHEDULE_E_NOTE]);
      ws.eachRow((row) => { const c = row.getCell(3); if (typeof c.value === "number") c.numFmt = money; });
    }
    sheet("All properties", null);
    for (const n of names) sheet(n, n);
    // 2.0.17: money columns use a number format with thousands separators (values stay numbers, not text)
    const fmtCols = (ws, cols) => cols.forEach((c) => { ws.getColumn(c).eachCell((cell, rn) => { if (rn > 1 && typeof cell.value === "number") cell.numFmt = money; }); });
    const est = wb.addWorksheet("Estimates");
    est.addRow(["Property", "Purchase date", "Purchase price", "Depreciable basis", `${year} depreciation`, `${year} est. property tax`]);
    const rate = data.taxRatePercent == null ? DEFAULT_TAX_RATE : data.taxRatePercent;
    for (const p of data.properties || []) {
      est.addRow([p.name, p.purchaseDate, p.purchasePrice, r2(depreciableBasis(p)), depreciationForYear(p, year), propertyTaxForYear(p, year, rate)]);
    }
    const dep = wb.addWorksheet("Deposits");
    dep.addRow(["Received", "Tenant", "Property", "Amount", "Status", "Resolved", "Kept (income)", "Deductions"]);
    for (const d of [...(data.deposits || [])].sort((a, b) => cmp(a.received, b.received))) {
      dep.addRow([d.received, d.tenant, d.property, d.amount, d.status, d.resolved, depositKeptAmount(d), d.deductions]);
    }
    const milWs = wb.addWorksheet("Mileage");
    const mil = mileageSummary(data, year);
    milWs.addRow(["Date", "Property", "Purpose", "From", "To", "Miles", "Round trip", "Total miles", "IRS rate", "Deduction"]);
    for (const t of mil.trips) {
      milWs.addRow([t.date, t.property, t.purpose, t.from, t.to, t.miles, t.roundTrip ? "yes" : "no", t.totalMiles,
        t.rate == null ? "set rate" : t.rate, t.deduction]);
    }
    const ho = homeOfficeDeduction(data, year);
    if (ho.amount) {
      milWs.addRow([]);
      milWs.addRow(["Home office", ho.detail, "", "", "", "", "", "", "", ho.amount]);
    }
    fmtCols(est, [3, 4, 5, 6]);
    fmtCols(dep, [4, 7]);
    fmtCols(milWs, [10]);
    const buf = await wb.xlsx.writeBuffer();
    return buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  }
  async function zipEntries(entries, JSZip) {
    const z = new JSZip();
    for (const e of entries) z.file(e.name, e.bytes);
    const buf = await z.generateAsync({ type: "uint8array", compression: "DEFLATE", createFolders: false });
    return buf;
  }
  async function buildTaxPackage(data, year, receiptBytes, libs) {
    const { names, files } = taxPackageFiles(data, year);
    const plan = taxReceiptPlan(data, year, receiptBytes || {});
    files["receipts_index.csv"] = taxCsv(plan.index, ["File in this zip", "Expense ID", "Date", "Property", "Vendor", "Category", "Amount", "Original path"]);
    files[`Schedule E summary ${year}.pdf`] = scheduleEPdf(data, year, names);
    if (libs && libs.ExcelJS) files[`Schedule E summary ${year}.xlsx`] = await scheduleEWorkbook(data, year, names, libs.ExcelJS);
    const entries = Object.keys(files).sort().map((name) => ({ name, bytes: files[name] }));
    // Keep a stable, desktop-like order rather than alphabetical.
    const order = [`Schedule E summary ${year}.xlsx`, `Schedule E summary ${year}.pdf`, `transactions ${year}.csv`,
      "deposits.csv", `mileage ${year}.csv`, `estimates ${year}.csv`, "receipts_index.csv"];
    const ordered = [];
    for (const n of order) if (files[n]) ordered.push({ name: n, bytes: files[n] });
    for (const c of plan.copies) ordered.push(c);
    if (libs && libs.JSZip) return zipEntries(ordered, libs.JSZip);
    return ordered;
  }

  /* ---------------------------------------------------------------- Excel import (same rules as migrate.merge_rows) */
  function excelCellValue(v) {
    if (v == null || v === "") return "";
    if (v instanceof Date) return v;
    if (typeof v === "object") {
      if (v.result != null) return excelCellValue(v.result);
      if (Array.isArray(v.richText)) return v.richText.map((x) => x.text).join("");
      if (v.text != null) return v.text;
      if (v.hyperlink && v.text == null) return v.hyperlink;
    }
    return v;
  }
  function mergeRows(data, rows, replace) {
    const expMap = {};
    const incMap = {};
    for (const r of data.expenses || []) expMap[r.id] = r;
    for (const r of data.income || []) incMap[r.id] = r;
    const seenExp = new Set(), seenInc = new Set();
    let added = 0, updated = 0, skipped = 0;
    for (const row of rows) {
      const typ = strip(row.Type).toLowerCase();
      const date = normalizeDate(row.Date);
      let amount = 0;
      try { amount = parseAmount(row.Amount); } catch (e) { amount = 0; }
      if (!date || !amount || amount <= 0 || (typ !== "expense" && typ !== "income")) { skipped += 1; continue; }
      const rid = strip(row.ID) || newId();
      const prop = strip(row.Property);
      const notes = strip(row.Notes);
      const cat = strip(row.Category);
      if (typ === "expense") {
        const old = expMap[rid] || {};
        const rec = { id: rid, date, property: prop, amount: r2(amount), notes,
          vendor: strip(row["Vendor or Source"] || row["Vendor/Source"] || ""),
          category: EXPENSE_CATEGORIES.includes(cat) ? cat : "Other",
          source: old.source || "excel", attachments: old.attachments || [] };
        if (expMap[rid]) updated += 1; else added += 1;
        expMap[rid] = rec;
        seenExp.add(rid);
      } else {
        const rec = { id: rid, date, property: prop, amount: r2(amount), notes,
          type: INCOME_TYPES.includes(cat) ? cat : "Other",
          period: (incMap[rid] && incMap[rid].period) || "" };
        if (incMap[rid]) updated += 1; else added += 1;
        incMap[rid] = rec;
        seenInc.add(rid);
      }
    }
    let expenses = Object.values(expMap), income = Object.values(incMap);
    let removed = 0;
    if (replace) {
      removed = expenses.length + income.length - seenExp.size - seenInc.size;
      expenses = expenses.filter((r) => seenExp.has(r.id));
      income = income.filter((r) => seenInc.has(r.id));
    }
    return { next: { ...data, expenses, income }, added, updated, skipped, removed };
  }
  async function readWorkbookRows(bytes, ExcelJS) {
    try {
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(bytes);
      const ws = wb.getWorksheet("Transactions") || wb.worksheets[0];
      if (!ws) throw new LedgerError("Couldn't read that workbook. Make sure it's an .xlsx file with a Transactions sheet.");
      const headers = [];
      ws.getRow(1).eachCell({ includeEmpty: false }, (cell, col) => { headers[col] = strip(excelCellValue(cell.value)); });
      if (!headers.includes("Type") || !headers.includes("Amount") || !headers.includes("Date")) {
        throw new LedgerError("The first sheet needs Type, Date and Amount columns (and ideally ID).");
      }
      const out = [];
      ws.eachRow({ includeEmpty: false }, (row, n) => {
        if (n === 1) return;
        const obj = {};
        let any = false;
        headers.forEach((h, col) => {
          if (!h) return;
          const v = excelCellValue(row.getCell(col).value);
          if (v !== "" && v != null) any = true;
          obj[h] = v == null ? "" : v;
        });
        if (any) out.push(obj);
      });
      return out;
    } catch (e) {
      if (e instanceof LedgerError) throw e;
      throw new LedgerError("Couldn't read that workbook. Make sure it's an .xlsx file with a Transactions sheet.");
    }
  }
  async function importWorkbook(data, bytes, replace, ExcelJS) {
    return mergeRows(data, await readWorkbookRows(bytes, ExcelJS), !!replace);
  }

  /* A full backup of the ledger files plus every receipt (for download; nothing is stored on this device). */
  function backupEntries(texts, receipts) {
    const entries = [];
    for (const n of SYNCED_FILES) {
      if (texts[n] == null || ((n === RECURRING || n === UTILITY_INVOICES || n === RENTERS) && !String(texts[n]).trim())) continue;
      entries.push({ name: n, bytes: new TextEncoder().encode(texts[n]) });
    }
    for (const r of receipts || []) if (r && r.path && r.bytes) entries.push({ name: r.path, bytes: r.bytes });
    return entries;
  }


  /* ---------------------------------------------------------------- receipt text -> draft (same heuristics as scan.py) */
  const MAX_PLAUSIBLE = 100000;
  const AMOUNT_RE = /(-?)\$?\s?(\d{1,3}(?:,\d{3})+|\d+)\s?[.,]\s?(\d{2})(?![\d/%])/g;
  const TOTAL_KEYS = [[/\b(amount|balance|total)\s*(due|owed|paid)\b/, 6], [/\bgrand\s*total\b/, 5],
    [/\btotal\s*(amount|charges?|sale|purchase)?\b/, 4], [/\b(amount|balance)\b/, 2]];
  const EXCLUDE_TOTAL = /sub\s*-?\s*total|total\s*(tax|savings?|saved|items?|discount|qty|quantity|points)|\btax(?![a-z])|\bchange\b|\bcash\b|tender|you saved|savings|previous balance|points|\btip\b/i;
  const SKIP_VENDOR = /receipt|invoice|welcome|thank|customer|copy|store\s*#|^\s*#|www\.|\.com\b|https?:|tel\b|phone|cashier|register|order\s*(no|#)|date|time|^\W*$/i;
  function amountMatches(line) {
    const out = [];
    const re = new RegExp(AMOUNT_RE.source, "g");
    let m;
    while ((m = re.exec(line))) {
      const prev = m.index > 0 ? line[m.index - 1] : "";
      if (prev && /[\d/.:-]/.test(prev)) { re.lastIndex = m.index + 1; continue; }   // (?<![\d/.:-])
      out.push(m);
    }
    return out;
  }
  function findAmounts(line) {
    return amountMatches(line).map((m) => { const v = Number(`${m[2].replace(/,/g, "")}.${m[3]}`); return m[1] === "-" ? -v : v; });
  }
  function validReceiptDate(y, m, d, todayIso) {
    if (y < 100) y += 2000;
    const iso = isoOk(y, m, d);
    if (!iso || y < 2000 || iso > isoAddDays(todayIso, 2)) return null;
    return iso;
  }
  function findDate(text, todayIso) {
    const today = todayIso || localISODate();
    const pats = [
      [/\b(20\d{2})[-/.](\d{1,2})[-/.](\d{1,2})\b/g, (g) => [+g[1], +g[2], +g[3]], false],
      [/\b(\d{1,2})[-/.](\d{1,2})[-/.]((?:19|20)\d{2}|\d{2}(?!\d))/g, (g) => [+g[3], +g[1], +g[2]], true],
      [/\b([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})\b/g, (g) => [+g[3], MONTHS.indexOf(g[1].slice(0, 3).toLowerCase()) + 1, +g[2]], false],
      [/\b(\d{1,2})\s+([A-Za-z]{3,9})\.?,?\s+(\d{4})\b/g, (g) => [+g[3], MONTHS.indexOf(g[2].slice(0, 3).toLowerCase()) + 1, +g[1]], false],
    ];
    let best = null;
    for (const [re, conv, swap] of pats) {
      let m;
      while ((m = re.exec(text))) {
        const [y, mo, d] = conv(m);
        let iso = validReceiptDate(y, mo, d, today);
        if (!iso && swap) iso = validReceiptDate(y, d, mo, today);
        if (iso && (!best || m.index < best[0])) best = [m.index, iso];
      }
    }
    return best ? best[1] : "";
  }
  function findTotal(lines) {
    const cands = [];
    lines.forEach((line, i) => {
      const low = line.toLowerCase();
      if (EXCLUDE_TOTAL.test(low)) return;
      for (const [re, prio] of TOTAL_KEYS) {
        if (re.test(low)) {
          let amts = findAmounts(line).map(Math.abs).filter((a) => a > 0 && a < MAX_PLAUSIBLE);
          if (!amts.length) {
            for (const nxt of lines.slice(i + 1, i + 3)) {
              if (EXCLUDE_TOTAL.test(nxt.toLowerCase())) break;
              amts = findAmounts(nxt).map(Math.abs).filter((a) => a > 0 && a < MAX_PLAUSIBLE);
              if (amts.length) break;
            }
          }
          if (amts.length) cands.push([prio, Math.max(...amts), i]);
          break;
        }
      }
    });
    if (cands.length) {
      const top = Math.max(...cands.map((c) => c[0]));
      return Math.max(...cands.filter((c) => c[0] === top).map((c) => c[1]));
    }
    const all = [];
    for (const line of lines) {
      if (/\bchange\b|\bcash\b|tender|you saved|savings/i.test(line)) continue;
      all.push(...findAmounts(line).filter((a) => a > 0 && a < MAX_PLAUSIBLE));
    }
    return all.length ? Math.max(...all) : 0;
  }
  const isAlpha = (c) => /\p{L}/u.test(c);
  function tidyName(s) {
    s = s.replace(/\s{2,}/g, " ").replace(/^[ \-*#:|]+|[ \-*#:|]+$/g, "");
    const upper = s === s.toUpperCase() && s !== s.toLowerCase();
    if (upper && s.length > 3) {
      s = s.split(/\s+/).filter(Boolean).map((w) => (["LLC", "INC", "USA"].includes(w) || ![...w].every(isAlpha)) ? w : w[0] + w.slice(1).toLowerCase()).join(" ");
    }
    return s;
  }
  function findVendor(lines, knownVendors) {
    const top = lines.slice(0, 15);
    const hay = " " + normVendor(top.join(" ")) + " ";
    const sqLines = top.map(squash);
    let best = "";
    for (const v of knownVendors || []) {
      const k = normVendor(v), kk = k.replace(/ /g, "");
      const hit = k.length >= 3 && (hay.includes(` ${k} `) || (kk.length >= 5 && sqLines.some((sl) => sl.includes(kk))));
      if (hit && kk.length > squash(best).length) best = v;
    }
    if (best) return best;
    const head = lines.slice(0, 6);
    for (const [name] of BUILTIN_VENDORS) {
      if (name.length < 4) continue;
      for (const line of head) {
        if ((" " + normVendor(line) + " ").includes(` ${name} `)) return tidyName(line.split("  ")[0]);
        if (squash(line).includes(name.replace(/ /g, ""))) return displayName(name);
      }
    }
    for (const line of lines.slice(0, 8)) {
      const s = line.trim();
      const letters = [...s].filter(isAlpha).length;
      if (letters < 3 || letters < s.length * 0.5) continue;
      if (SKIP_VENDOR.test(s) || /^\d/.test(s) || findAmounts(s).length || findDate(s)) continue;
      return tidyName(s.split("  ")[0]).slice(0, 60);
    }
    return "";
  }
  function parseReceipt(text, knownVendors, rules, todayIso) {
    const lines = String(text || "").split(/\r\n|[\n\r\v\f\x1c\x1d\x1e\x85\u2028\u2029]/).map((l) => l.trim()).filter(Boolean);
    const vendor = findVendor(lines, knownVendors);
    const date = findDate(lines.join("\n"), todayIso);
    const amount = findTotal(lines);
    const [category, reason] = suggestCategory(vendor, text, rules);
    return { vendor, date, amount: amount ? round(amount, 2) : 0, category: EXPENSE_CATEGORIES.includes(category) ? category : "Other", categoryReason: reason };
  }

  /* ---------------------------------------------------------------- GitHub sync (same rules as cloudsync.py) */
  const API = "https://api.github.com";
  class SyncError extends Error { constructor(m, kind) { super(m); this.name = "SyncError"; this.kind = kind || "error"; } }
  const MSG = {
    offline: "You're offline (or GitHub can't be reached). Nothing was saved. Your ledger lives on GitHub, so connect to the internet and try again.",
    offlineLoad: "You're offline (or GitHub can't be reached). Rental Ledger reads your ledger live from GitHub, so it can't show it right now. Connect to the internet and tap Reload.",
    auth: "GitHub didn't accept the access token (it may be wrong, expired, or not allowed to open this repository). Open Settings and paste a new token.",
    conflict: "Your ledger was changed on another device after it was loaded here. Nothing was overwritten: the latest copy has been loaded. Please make your change again.",
    notFound: "I could not find that repository on GitHub. Check the owner and repository name, and that the token can open this private repo.",
    notSeeded: "The repository has no transactions.csv yet. On your PC, open Rental Ledger > Cloud sync and click Upload my ledger first.",
    public: "This repository is PUBLIC. Your ledger and receipts must be in a PRIVATE repository, so the app won't use it. Make it private on GitHub (Settings > General > Danger Zone), then try again.",
  };
  function asUint8(bytes) {
    if (!bytes) return new Uint8Array(0);
    if (bytes instanceof Uint8Array) return bytes;
    if (bytes instanceof ArrayBuffer) return new Uint8Array(bytes);
    if (ArrayBuffer.isView(bytes)) return new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    return new Uint8Array(bytes);
  }
  function bytesToB64(bytes) {
    const u8 = asUint8(bytes);
    let s = "";
    for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
    return btoa(s);
  }
  function b64ToBytes(b64) {
    const s = atob(String(b64 || "").replace(/\s/g, ""));
    const out = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
    return out;
  }
  function looksLikePdf(bytes) {
    const u8 = asUint8(bytes);
    return u8.length >= 5 && u8[0] === 0x25 && u8[1] === 0x50 && u8[2] === 0x44 && u8[3] === 0x46 && u8[4] === 0x2d;
  }
  function looksLikeImage(bytes) {
    const u8 = asUint8(bytes);
    if (u8.length >= 3 && u8[0] === 0xff && u8[1] === 0xd8 && u8[2] === 0xff) return true;
    if (u8.length >= 8 && u8[0] === 0x89 && u8[1] === 0x50 && u8[2] === 0x4e && u8[3] === 0x47 && u8[4] === 0x0d && u8[5] === 0x0a && u8[6] === 0x1a && u8[7] === 0x0a) return true;
    if (u8.length >= 6 && u8[0] === 0x47 && u8[1] === 0x49 && u8[2] === 0x46 && u8[3] === 0x38 && (u8[4] === 0x37 || u8[4] === 0x39) && u8[5] === 0x61) return true;
    if (u8.length >= 2 && u8[0] === 0x42 && u8[1] === 0x4d) return true;
    if (u8.length >= 12 && u8[0] === 0x52 && u8[1] === 0x49 && u8[2] === 0x46 && u8[3] === 0x46
        && u8[8] === 0x57 && u8[9] === 0x45 && u8[10] === 0x42 && u8[11] === 0x50) return true;
    if (u8.length >= 12 && u8[4] === 0x66 && u8[5] === 0x74 && u8[6] === 0x79 && u8[7] === 0x70) {
      const brand = String.fromCharCode(u8[8], u8[9], u8[10], u8[11]).toLowerCase();
      if (/^(heic|heif|mif1|msf1|heix|hevc|hevx|avif)$/.test(brand)) return true;
    }
    return false;
  }
  function receiptLooksValid(path, bytes) {
    const u8 = asUint8(bytes);
    if (!u8.length) return { ok: false, reason: "empty" };
    if (/\.pdf$/i.test(path || "")) return looksLikePdf(u8) ? { ok: true, reason: "pdf" } : { ok: false, reason: "invalid-pdf" };
    if (looksLikeImage(u8) || looksLikePdf(u8)) return { ok: true, reason: looksLikePdf(u8) ? "pdf" : "image" };
    return { ok: false, reason: "invalid-image" };
  }
  const utf8 = (s) => new TextEncoder().encode(s);
  const fromUtf8 = (b) => new TextDecoder("utf-8").decode(b);

  // transport(method, url, headers, bodyText) -> Promise<{status, body: Uint8Array}>; throws TypeError when offline.
  function fetchTransport(method, url, headers, body) {
    return fetch(url, { method, headers, body, cache: "no-store" }).then(async (r) => ({ status: r.status, body: new Uint8Array(await r.arrayBuffer()) }));
  }

  class GitHubLedger {
    constructor(cfg, transport) {
      this.cfg = { owner: strip(cfg.owner), repo: strip(cfg.repo), branch: strip(cfg.branch || ""), token: strip(cfg.token), device: cfg.device || "iPhone" };
      this.transport = transport || fetchTransport;
      this.texts = {};   // name -> text as loaded from GitHub
      this.shas = {};    // name -> sha (null when the file isn't in the repo)
      this.data = null;
    }
    headers(raw) {
      const h = { Accept: raw ? "application/vnd.github.raw+json" : "application/vnd.github+json",
        Authorization: `Bearer ${this.cfg.token}`, "X-GitHub-Api-Version": "2022-11-28" };
      return h;
    }
    url(rel) {
      return `${API}/repos/${encodeURIComponent(this.cfg.owner)}/${encodeURIComponent(this.cfg.repo)}/contents/` +
        rel.split("/").map(encodeURIComponent).join("/");
    }
    async call(method, url, headers, body, offlineMsg) {
      try {
        return await this.transport(method, url, headers, body);
      } catch (e) {
        throw new SyncError(offlineMsg || MSG.offline, "offline");
      }
    }
    check(resp, updating) {
      if (resp.status === 200 || resp.status === 201) return;
      if (resp.status === 401 || resp.status === 403) throw new SyncError(MSG.auth, "auth");
      if (updating && (resp.status === 409 || resp.status === 422)) throw new SyncError(MSG.conflict, "conflict");
      if (resp.status === 404) throw new SyncError(MSG.notFound, "notfound");
      let msg = "";
      try { msg = JSON.parse(fromUtf8(resp.body)).message || ""; } catch (e) { /* ignore */ }
      throw new SyncError(`GitHub returned an unexpected response (${resp.status}). ${msg}`.trim(), "error");
    }
    async repoInfo(offlineMsg) {
      const r = await this.call("GET", `${API}/repos/${encodeURIComponent(this.cfg.owner)}/${encodeURIComponent(this.cfg.repo)}`, this.headers(), undefined, offlineMsg);
      this.check(r);
      return JSON.parse(fromUtf8(r.body));
    }
    async getFile(rel, offlineMsg) {
      let url = this.url(rel);
      if (this.cfg.branch) url += `?ref=${encodeURIComponent(this.cfg.branch)}`;
      const r = await this.call("GET", url, this.headers(), undefined, offlineMsg);
      if (r.status === 404) return { exists: false, sha: null, bytes: new Uint8Array(0), size: 0 };
      this.check(r);
      const d = JSON.parse(fromUtf8(r.body));
      if (Array.isArray(d) || !d || (d.type && d.type !== "file")) throw new SyncError(`${rel} on GitHub is not a file.`);
      const size = Number(d.size || 0);
      const sha = String(d.sha || "");
      let bytes = new Uint8Array(0);
      if (d.content && (d.encoding || "base64") === "base64") bytes = b64ToBytes(d.content);
      // Files over 1 MB come back with content: "" and encoding: "none". Also retry if
      // a raw request in the browser comes back 200 with an empty body (redirect/CORS).
      if (size > 0 && bytes.length !== size) {
        bytes = await this.fetchLargeFile(url, sha, size, offlineMsg);
      }
      return { exists: true, sha, bytes, size };
    }
    looksLikeMetadataJson(bytes) {
      if (!bytes || bytes.length < 2 || bytes[0] !== 0x7b) return false;
      try {
        const d = JSON.parse(fromUtf8(bytes.subarray(0, Math.min(bytes.length, 4000))));
        return !!(d && typeof d === "object" && (d.encoding != null || d.download_url != null || d.git_url != null) && d.sha);
      } catch (e) { return false; }
    }
    async fetchLargeFile(contentsUrl, sha, size, offlineMsg) {
      const tryRaw = async (url, accept) => {
        const h = this.headers();
        h.Accept = accept;
        const r = await this.call("GET", url, h, undefined, offlineMsg);
        if (r.status !== 200 || !r.body || !r.body.length) return null;
        if (this.looksLikeMetadataJson(r.body)) return null;
        return r.body;
      };
      for (const accept of ["application/vnd.github.raw+json", "application/vnd.github.v3.raw", "application/vnd.github.raw"]) {
        const got = await tryRaw(contentsUrl, accept);
        if (got && (!size || got.length === size || got.length > 0)) return got;
      }
      if (sha) {
        const blobUrl = `${API}/repos/${encodeURIComponent(this.cfg.owner)}/${encodeURIComponent(this.cfg.repo)}/git/blobs/${encodeURIComponent(sha)}`;
        for (const accept of ["application/vnd.github.raw+json", "application/vnd.github.raw"]) {
          const got = await tryRaw(blobUrl, accept);
          if (got) return got;
        }
        const meta = await this.call("GET", blobUrl, this.headers(), undefined, offlineMsg);
        if (meta.status === 200) {
          try {
            const b = JSON.parse(fromUtf8(meta.body));
            if (b.content && (b.encoding || "base64") === "base64") {
              const bytes = b64ToBytes(b.content);
              if (bytes.length) return bytes;
            }
          } catch (e) { /* not JSON */ }
        }
      }
      return new Uint8Array(0);
    }
    async receiptStat(rel, offlineMsg) {
      let url = this.url(safeReceiptPath(rel));
      if (this.cfg.branch) url += `?ref=${encodeURIComponent(this.cfg.branch)}`;
      const r = await this.call("GET", url, this.headers(), undefined, offlineMsg);
      if (r.status === 404) return { exists: false, sha: null, size: 0 };
      this.check(r);
      const d = JSON.parse(fromUtf8(r.body));
      if (Array.isArray(d) || !d || (d.type && d.type !== "file")) return { exists: false, sha: null, size: 0 };
      return { exists: true, sha: String(d.sha || ""), size: Number(d.size || 0) };
    }
    async putFile(rel, bytes, sha, message) {
      const u8 = asUint8(bytes);
      const payload = { message, content: bytesToB64(u8) };
      if (this.cfg.branch) payload.branch = this.cfg.branch;
      if (sha) payload.sha = sha;
      const h = this.headers();
      h["Content-Type"] = "application/json";
      const r = await this.call("PUT", this.url(rel), h, JSON.stringify(payload));
      this.check(r, true);
      return String(((JSON.parse(fromUtf8(r.body)) || {}).content || {}).sha || "");
    }
    async putReceipt(rel, bytes, message) {
      const path = safeReceiptPath(rel);
      const u8 = asUint8(bytes);
      if (!u8.length) {
        throw new SyncError("The receipt has no data, so it wasn't uploaded. Attach the original file again.", "empty-upload");
      }
      let sha = null;
      try {
        sha = await this.putFile(path, u8, null, message);
      } catch (e) {
        if (e.kind !== "conflict") throw e;
        const st = await this.receiptStat(path);
        if (st.exists && st.size === u8.length) {
          const check = receiptLooksValid(path, u8);
          if (check.ok) return st.sha || "";
        }
        sha = await this.putFile(path, u8, st && st.sha, message);
      }
      const st = await this.receiptStat(path);
      if (!st.exists || st.size !== u8.length) {
        throw new SyncError(
          `GitHub stored this receipt as ${st.exists ? (st.size + " bytes") : "a missing file"}, but the file is ${u8.length} bytes. It was not added to the log. Attach the original again, or use the desktop app.`,
          "receipt-verify"
        );
      }
      return sha;
    }
    async deleteFile(rel, sha, message) {
      const payload = { message, sha };
      if (this.cfg.branch) payload.branch = this.cfg.branch;
      const h = this.headers();
      h["Content-Type"] = "application/json";
      const r = await this.call("DELETE", this.url(rel), h, JSON.stringify(payload));
      if (r.status !== 404) this.check(r, true);
    }

    // Load everything live from GitHub. Validates every file before using any of them.
    async load() {
      const [info, ...files] = await Promise.all([this.repoInfo(MSG.offlineLoad), ...SYNCED_FILES.map((n) => this.getFile(n, MSG.offlineLoad))]);
      if (info && info.private === false) throw new SyncError(MSG.public, "public");
      const got = {};
      SYNCED_FILES.forEach((n, i) => { got[n] = files[i]; });
      if (!got[LOG].exists) throw new SyncError(MSG.notSeeded, "notseeded");
      const texts = {}, shas = {};
      for (const n of SYNCED_FILES) {
        texts[n] = got[n].exists ? normText(fromUtf8(got[n].bytes).replace(/^\ufeff/, "")) : "";
        shas[n] = got[n].exists ? got[n].sha : null;
        if (got[n].exists) {
          try { validateFile(n, texts[n]); } catch (e) {
            throw new SyncError(`The copy of ${n} on GitHub could not be used: ${e.message}`, "invalid");
          }
        }
      }
      this.texts = texts;
      this.shas = shas;
      this.data = parseAll(texts);
      return this.data;
    }

    async conflict() {
      try { await this.load(); } catch (e) { /* keep the conflict message */ }
      return new SyncError(MSG.conflict, "conflict");
    }

    /* Save a change. newData: the whole ledger (like the desktop window sends). newReceipts: [{path, bytes}].
       Order: check nothing changed on GitHub since loading -> receipts -> each changed file (log last)
       -> remove receipts nobody uses any more. On a stale file: reload the latest and refuse. */
    async save(newData, newReceipts) {
      if (!this.data) throw new SyncError("The ledger isn't loaded yet.");
      const oldData = parseAll(this.texts);   // fresh copy: the caller may have changed this.data in place
      if (newData.recurring === undefined) newData = { ...newData, recurring: oldData.recurring };   // older callers keep the schedule
      if (newData.utilityInvoices === undefined) newData = { ...newData, utilityInvoices: oldData.utilityInvoices };
      if (newData.utilitySplits === undefined) newData = { ...newData, utilitySplits: oldData.utilitySplits };
      if (newData.renters === undefined) newData = { ...newData, renters: oldData.renters };
      const clean = prepare(newData);
      const texts = textsFor(clean);
      // recurring.json is only created once there is something in it (older repos stay untouched)
      if (!clean.recurring.length && !this.shas[RECURRING]) delete texts[RECURRING];
      if (!clean.utilityInvoices.length && !Object.keys(clean.utilitySplits).length && !this.shas[UTILITY_INVOICES]) delete texts[UTILITY_INVOICES];
      if (!clean.renters.length && !this.shas[RENTERS]) delete texts[RENTERS];       // renters.json is only created with the first renter
      let rules = learnFromSave(oldData.rules, oldData, clean);
      texts[RULES] = rulesText(rules);
      const changed = SYNCED_FILES.filter((n) => n in texts && (normText(texts[n]) !== normText(this.texts[n]) || !this.shas[n]));
      const message = describe(oldData, clean, this.cfg.device);
      // 1. pre-flight: is every file we will write still the version we loaded?
      const remote = {};
      await Promise.all(changed.map(async (n) => { remote[n] = await this.getFile(n); }));
      for (const n of changed) {
        const rf = remote[n];
        const stale = rf.exists ? rf.sha !== this.shas[n] : !!this.shas[n];
        if (!stale) continue;
        if (n === RULES && rf.exists) {     // learned rules merge instead of conflicting
          rules = mergeRules(rules, rulesFromText(fromUtf8(rf.bytes)));
          texts[RULES] = rulesText(rules);
          this.shas[RULES] = rf.sha;
          this.texts[RULES] = normText(fromUtf8(rf.bytes));
        } else if (!rf.exists && this.shas[n]) {
          throw new SyncError(`${n} is no longer in the GitHub repository. Open Rental Ledger on your PC and click Upload my ledger to create it again.`, "missing");
        } else {
          throw await this.conflict();
        }
      }
      // 2. receipts first, so the log never points at a file that isn't there
      for (const rc of newReceipts || []) {
        const path = safeReceiptPath(rc.path);
        await this.putReceipt(path, rc.bytes, `Add receipt ${path.split("/").pop()} (${this.cfg.device})`);
      }
      // 3. the ledger files, log last
      for (const n of SYNCED_FILES) {
        if (!changed.includes(n)) continue;
        if (normText(texts[n]) === normText(this.texts[n]) && this.shas[n]) continue;
        let sha;
        try {
          sha = await this.putFile(n, utf8(texts[n]), this.shas[n], message);
        } catch (e) {
          if (e.kind !== "conflict") throw e;
          if (n === RULES) {
            const rf = await this.getFile(n);
            rules = mergeRules(rules, rulesFromText(fromUtf8(rf.bytes)));
            texts[RULES] = rulesText(rules);
            sha = await this.putFile(n, utf8(texts[n]), rf.sha, message);
          } else {
            throw await this.conflict();
          }
        }
        this.shas[n] = sha;
        this.texts[n] = normText(texts[n]);
      }
      const before = new Set(oldData.expenses.flatMap((r) => (r.attachments || []).map((a) => a.path)));
      this.data = parseAll(this.texts);
      // 4. receipts no longer attached to anything (best effort; Git history keeps them)
      const now = new Set(this.data.expenses.flatMap((r) => (r.attachments || []).map((a) => a.path)));
      for (const rel of before) {
        if (now.has(rel)) continue;
        try {
          const rf = await this.getFile(rel);
          if (rf.exists) await this.deleteFile(rel, rf.sha, `Remove receipt ${rel.split("/").pop()} (${this.cfg.device})`);
        } catch (e) { /* ignore */ }
      }
      return this.data;
    }

    async listDir(rel, offlineMsg) {
      let url = rel ? this.url(rel) : `${API}/repos/${encodeURIComponent(this.cfg.owner)}/${encodeURIComponent(this.cfg.repo)}/contents`;
      if (rel && this.cfg.branch) url += `?ref=${encodeURIComponent(this.cfg.branch)}`;
      const r = await this.call("GET", url, this.headers(), undefined, offlineMsg);
      if (r.status === 404) return [];
      this.check(r);
      const d = JSON.parse(fromUtf8(r.body));
      return Array.isArray(d) ? d.map((x) => ({ name: x.name, path: x.path, type: x.type, sha: x.sha, size: x.size })) : [];
    }
    async walkReceipts(offlineMsg) {
      const years = await this.listDir(RECEIPTS_DIR, offlineMsg);
      const out = [];
      for (const y of years) {
        if (y.type === "dir") {
          const files = await this.listDir(y.path, offlineMsg);
          for (const f of files) if (f.type === "file") out.push(f.path);
        } else if (y.type === "file") out.push(y.path);
      }
      return out;
    }
    async receiptMap(paths, offlineMsg) {
      const uniq = [...new Set((paths || []).filter(Boolean))];
      const pairs = await Promise.all(uniq.map(async (p) => {
        try { const rf = await this.getFile(p, offlineMsg); return rf.exists ? [p, rf.bytes] : null; }
        catch (e) { return null; }
      }));
      const map = {};
      for (const p of pairs) if (p) map[p[0]] = p[1];
      return map;
    }
    async receiptBytes(rel) {
      const path = safeReceiptPath(rel);
      const rf = await this.getFile(path);
      if (!rf.exists) {
        throw new SyncError("That receipt isn't in the GitHub repository. It may only be on your PC. If it's in Documents\\Rental Ledger\\receipts, open the desktop app and click Re-upload receipts, or attach the file again here.", "missing-receipt");
      }
      if (!rf.bytes || !rf.bytes.length) {
        if (rf.size > 0) {
          throw new SyncError(`GitHub has this receipt (${Math.max(1, Math.round(rf.size / 1024))} KB) but it couldn't be downloaded. Try again, or open it in the desktop app.`, "receipt-fetch");
        }
        throw new SyncError("This receipt file is 0 bytes in GitHub — nothing was stored. Re-attach the PDF or photo here, or if you still have it in Documents\\Rental Ledger\\receipts, open the desktop app and click Re-upload receipts.", "empty-receipt");
      }
      return rf.bytes;
    }
  }

  const api = {
    UTILITY_INVOICES, UTILITY_INCOME_TYPE, DEFAULT_UTILITY_ALLOWANCE, DEFAULT_INVOICE_DUE_DAYS, UTILITY_TYPES, UTILITY_TYPE_LABEL, DEFAULT_UTILITY_INCLUDED,
    UTILITY_BILL_TYPES, UTILITY_STATUSES, UTILITY_STATUS_LABEL, utilityTypeLabel, utilityTypeParts, utilityCategories, utilitySettings, classifyUtilityBill,
    utilityIncludedByDefault, utilityBills, utilityDefaultIds, utilityTotals, monthLabel, monthName, addDaysISO, propertyInitials, utilityInvoiceNumber,
    activeLease, utilityTenant, utilityBillTo, RENTERS, moneyText, moneyInputText, amountInput, cleanAddress, addressLine, propertyAddress, formatPhone, phoneDisplay, formatPhoneLines, PHONE_HINT, cleanRenter, rentersFromText, rentersText, joinNames, leaseRenters, leaseNames, syncLeaseTenants, LEASE_STATUS_LABEL, LEASE_ENDING_DAYS, leaseStatus, leaseRows, leasesEndingSoon, leasesForRenter, deleteRenter, cleanBillTo, LEASE_COLS_V2016, leaseCols, splitIds, daysBetween, cleanInvoice, invoicesFromText, invoicesText, liveInvoice, generateUtilityInvoice, markInvoiceSent, markInvoicePaid,
    unmarkInvoicePaid, voidInvoice, invoiceHasIncome, utilityReminders, invoiceReceiptPaths, invoiceFileName, utilityInvoicePdf, invoiceSubtotalLabel,
    textWidth, utilityVendorKey, cleanUtilityFields,
    SPLIT_PARTS, partKey, isSplittable, cleanSplits, splitsFromText, checkSplit, balanceSplit, parseUtilitySummary, splitFromSummary, fitSplitToBill,
    utilityLines, utilityGroups, utilityDuplicateWarnings, lineDetail,
    EXPENSE_CATEGORIES, INCOME_TYPES, HEADERS, SYNCED_FILES, LOG, PROPS, RULES, DEPOSITS, LEASES, MILEAGE, TAX_SETTINGS, RECURRING,
    RECURRING_FREQUENCIES, FREQUENCY_LABEL, daysInMonth, clampedDate, cleanRecurring, recurringFromText, recurringText, recurringDates,
    recurringTxId, nextDueDate, dueRecurring, dueTotals, postRecurring, skipRecurring, recurringFromTransaction,
    addRecurringFromTransaction, previewRecurringCatchUp,
    DEPOSIT_STATUSES, DEPOSIT_COLS, LEASE_COLS, MILEAGE_COLS, DEFAULT_MILEAGE_RATES, DEPOSIT_KEPT_LABEL, MILEAGE_LABEL,
    HOME_OFFICE_LABEL, LATE_GRACE_DAYS, HOME_OFFICE_ACTUAL_KEYS,
    LedgerError, SyncError, MSG, newId, r2, parseAmount, normalizeDate, normalizePeriod, localISODate, localTimestamp,
    parseCSV, csvText, recordsFromCsvText, propertiesFromText, propertiesText, parseTable, tableText,
    cleanDeposit, cleanLease, cleanTrip, defaultTaxSettings, cleanTaxSettings, taxSettingsFromText, taxSettingsText,
    normVendor, rulesFromText, rulesText, learn, mergeRules, suggestCategory, displayName,
    parseAll, validateFile, prepare, textsFor, learnFromSave, normText, pyDumps,
    depositKeptAmount, depositsHeld, depositsKeptInYear, depositCandidates, convertIncomeToDeposits,
    mileageRateFor, mileageSummary, homeOfficeDeduction, pnl, categoryBreakdown, expenseLineGroups, breakdownCategories, scheduleEExpenseKey, monthEstimateItems, activityMonths, duplicateKey, findDuplicates, missingProperty, checkEntry,
    rentRoll, cashFlowByMonth, cashOnCash, cashOnCashAll, describe, receiptPathFor,
    GitHubLedger, fetchTransport, bytesToB64, b64ToBytes, asUint8, looksLikePdf, looksLikeImage, receiptLooksValid, parseReceipt, findAmounts, findDate,
    DEFAULT_TAX_RATE, DEFAULT_LAND_PERCENT, DEPRECIATION_YEARS, PROP13_CAP, SCHEDULE_E_LINES, SCHEDULE_E_NOTE,
    cleanProperty, cleanMarket, marketMetrics, marketOverview, MARKET_FIELDS, propertyNames, propertiesMissingDetails, depreciableBasis, depreciationForYear, propertyTaxForYear, propertyEstimates,
    scheduleE, taxPropertyNames, taxSafe, taxCsv, taxPackageFiles, taxReceiptPlan, buildPdf, scheduleEPdf,
    scheduleEWorkbook, zipEntries, buildTaxPackage, mergeRows, readWorkbookRows, importWorkbook,
    excelCellValue, backupEntries,
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.RL = api;
})(typeof self !== "undefined" ? self : globalThis);
