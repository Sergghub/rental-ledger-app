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
  const INCOME_TYPES = ["Rent", "Late fees", "Application fees", "Laundry / other services", "Other"];
  const DEFAULT_TAX_RATE = 1.17;
  const HEADERS = ["ID", "Type", "Date", "Property", "Vendor or Source", "Category", "Amount",
    "Notes", "Source", "Receipts", "Period"];
  const PROPERTY_MONEY_FIELDS = ["cashInvested", "mortgageBalance", "mortgageRate", "mortgagePayment"];
  const RECEIPT_SEP = ";";
  const RECEIPTS_DIR = "receipts";

  const LOG = "transactions.csv";
  const PROPS = "properties.json";
  const RULES = "vendor_rules.json";
  const DEPOSITS = "deposits.csv";
  const LEASES = "leases.csv";
  const MILEAGE = "mileage.csv";
  const TAX_SETTINGS = "tax_settings.json";
  // Same order as the desktop: the log goes last.
  const SYNCED_FILES = [PROPS, TAX_SETTINGS, LEASES, DEPOSITS, MILEAGE, RULES, LOG];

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
      return o;
    });
    return pyDumps({ taxRatePercent: taxRate, properties: clean }, true) + "\n";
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
    return raw;
  }
  function fmtCell(kind, v) {
    if (kind === "money" || kind === "omoney") return v === "" || v === null || v === undefined ? "" : fmt2(v);
    if (kind === "bool") return v ? "yes" : "no";
    if (kind === "int") return String(Math.trunc(Number(v || 0)));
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
      rent, dueDay: due, depositId: String(l.depositId || ""), notes: strip(l.notes) };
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
    return { mileageRates: rates, homeOffice: sortedOffices };
  }
  function taxSettingsFromText(text) {
    if (!strip(text)) return defaultTaxSettings();
    let d;
    try { d = JSON.parse(text); } catch (e) { throw new LedgerError(`${TAX_SETTINGS} is not valid JSON.`); }
    return cleanTaxSettings(d);
  }
  const taxSettingsText = (ts) => pyDumps(cleanTaxSettings(ts), true) + "\n";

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
      deposits: parseTable(t(DEPOSITS), DEPOSIT_COLS, DEPOSITS), leases: parseTable(t(LEASES), LEASE_COLS, LEASES),
      trips: parseTable(t(MILEAGE), MILEAGE_COLS, MILEAGE), taxSettings: taxSettingsFromText(t(TAX_SETTINGS)),
      rules: rulesFromText(t(RULES)) };
  }
  function validateFile(name, text) {
    if (name === LOG) recordsFromCsvText(text);
    else if (name === PROPS) propertiesFromText(text);
    else if (name === RULES) rulesFromText(text);
    else if (name === DEPOSITS) parseTable(text, DEPOSIT_COLS, name);
    else if (name === LEASES) parseTable(text, LEASE_COLS, name);
    else if (name === MILEAGE) parseTable(text, MILEAGE_COLS, name);
    else if (name === TAX_SETTINGS) taxSettingsFromText(text);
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
    return { expenses, income, properties: props.properties, taxRatePercent: props.taxRatePercent,
      deposits: unique((data.deposits || []).map(cleanDeposit), "deposits"),
      leases: unique((data.leases || []).map(cleanLease), "leases"),
      trips: unique((data.trips || []).map(cleanTrip), "trips"),
      taxSettings: cleanTaxSettings(data.taxSettings || defaultTaxSettings()) };
  }
  function textsFor(clean) {
    return {
      [LOG]: csvText(clean.expenses, clean.income),
      [PROPS]: propertiesText(clean.properties, clean.taxRatePercent),
      [DEPOSITS]: tableText(clean.deposits, DEPOSIT_COLS, "received"),
      [LEASES]: tableText(clean.leases, LEASE_COLS, "start"),
      [MILEAGE]: tableText(clean.trips, MILEAGE_COLS, "date"),
      [TAX_SETTINGS]: taxSettingsText(clean.taxSettings),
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
      return `Add ${"category" in r ? "expense" : "income"} ${r.date} $${fmt2(r.amount)} (${host})`;
    }
    if (removed.length === 1 && !added.length && !changed.length) return `Delete ${removed[0]} (${host})`;
    if (changed.length === 1 && !added.length && !removed.length) return `Edit ${changed[0]} (${host})`;
    if (added.length || removed.length || changed.length) return `Update ledger: ${added.length} added, ${changed.length} edited, ${removed.length} removed (${host})`;
    return `Update ledger files (${host})`;
  }
  function receiptPathFor(date, name, id) {
    const year = (date || localISODate()).slice(0, 4);
    const stem = (String(name || "receipt").replace(/\.[^.]*$/, "").replace(/[^A-Za-z0-9._ -]+/g, "_").replace(/^[ ._]+|[ ._]+$/g, "").slice(0, 60) || "receipt");
    return `${RECEIPTS_DIR}/${year}/${id || newId()}__${stem.replace(/ /g, "-")}.jpg`;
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
  function bytesToB64(bytes) {
    let s = "";
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(s);
  }
  function b64ToBytes(b64) {
    const s = atob(String(b64 || "").replace(/\s/g, ""));
    const out = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
    return out;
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
      if (r.status === 404) return { exists: false, sha: null, bytes: new Uint8Array(0) };
      this.check(r);
      const d = JSON.parse(fromUtf8(r.body));
      if (!d || (d.type && d.type !== "file")) throw new SyncError(`${rel} on GitHub is not a file.`);
      let bytes;
      if (d.content && (d.encoding || "base64") === "base64") bytes = b64ToBytes(d.content);
      else if (Number(d.size || 0) > 0) {        // files over 1 MB: ask for the raw bytes
        const r2_ = await this.call("GET", url, this.headers(true), undefined, offlineMsg);
        this.check(r2_);
        bytes = r2_.body;
      } else bytes = new Uint8Array(0);
      return { exists: true, sha: String(d.sha || ""), bytes };
    }
    async putFile(rel, bytes, sha, message) {
      const payload = { message, content: bytesToB64(bytes) };
      if (this.cfg.branch) payload.branch = this.cfg.branch;
      if (sha) payload.sha = sha;
      const h = this.headers();
      h["Content-Type"] = "application/json";
      const r = await this.call("PUT", this.url(rel), h, JSON.stringify(payload));
      this.check(r, true);
      return String(((JSON.parse(fromUtf8(r.body)) || {}).content || {}).sha || "");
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
      const clean = prepare(newData);
      const texts = textsFor(clean);
      let rules = learnFromSave(oldData.rules, oldData, clean);
      texts[RULES] = rulesText(rules);
      const changed = SYNCED_FILES.filter((n) => normText(texts[n]) !== normText(this.texts[n]) || !this.shas[n]);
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
        try { await this.putFile(path, rc.bytes, null, `Add receipt ${path.split("/").pop()} (${this.cfg.device})`); } catch (e) {
          if (e.kind !== "conflict") throw e;      // 422: a file with that name exists already (same upload retried)
        }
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

    async receiptBytes(rel) {
      const rf = await this.getFile(safeReceiptPath(rel));
      if (!rf.exists) throw new SyncError("That receipt isn't in the GitHub repository.");
      return rf.bytes;
    }
  }

  const api = {
    EXPENSE_CATEGORIES, INCOME_TYPES, HEADERS, SYNCED_FILES, LOG, PROPS, RULES, DEPOSITS, LEASES, MILEAGE, TAX_SETTINGS,
    DEPOSIT_STATUSES, DEPOSIT_COLS, LEASE_COLS, MILEAGE_COLS, DEFAULT_MILEAGE_RATES, DEPOSIT_KEPT_LABEL, MILEAGE_LABEL,
    HOME_OFFICE_LABEL, LATE_GRACE_DAYS, HOME_OFFICE_ACTUAL_KEYS,
    LedgerError, SyncError, MSG, newId, r2, parseAmount, normalizeDate, normalizePeriod, localISODate, localTimestamp,
    parseCSV, csvText, recordsFromCsvText, propertiesFromText, propertiesText, parseTable, tableText,
    cleanDeposit, cleanLease, cleanTrip, defaultTaxSettings, cleanTaxSettings, taxSettingsFromText, taxSettingsText,
    normVendor, rulesFromText, rulesText, learn, mergeRules, suggestCategory, displayName,
    parseAll, validateFile, prepare, textsFor, learnFromSave, normText, pyDumps,
    depositKeptAmount, depositsHeld, depositsKeptInYear, depositCandidates, convertIncomeToDeposits,
    mileageRateFor, mileageSummary, homeOfficeDeduction, pnl, duplicateKey, findDuplicates, missingProperty, checkEntry,
    rentRoll, cashFlowByMonth, cashOnCash, cashOnCashAll, describe, receiptPathFor,
    GitHubLedger, fetchTransport, bytesToB64, b64ToBytes, parseReceipt, findAmounts, findDate,
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.RL = api;
})(typeof self !== "undefined" ? self : globalThis);
