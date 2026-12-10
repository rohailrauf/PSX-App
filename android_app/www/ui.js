window.UI_OK = true;
/* ui.js — multi-market presentation layer (v3.0).
   Supports PSX Equities (console.js), Crypto (crypto.js), and Commodities (commodities.js). */
const CFG = {
  riskPct: 1.5,
  maxPerStock: 20,
  sch: { pre: 9 * 60, open: 9 * 60 + 32, fri1End: 12 * 60 + 30, fri2Start: 14 * 60 + 30, close: 15 * 60 + 30, post: 16 * 60 },
};
const UI = {
  tab: "psx",
  view: "auto",
  chip: "all",
  q: "",
  sortK: "score",
  sortD: -1,
  tags: {},
  notes: {},
  settings: { riskPct: 1.5, maxPerStock: 20, capPkr: 1000000, capUsd: 10000 },
};
const LS_KEY = "psx_ui";
function saveUI() {
  const o = JSON.stringify(UI);
  try { localStorage.setItem(LS_KEY, o); } catch (e) {}
  try { if (typeof chrome !== "undefined" && chrome.storage && chrome.storage.local) chrome.storage.local.set({ [LS_KEY]: JSON.parse(o) }); } catch (e) {}
}
function loadUI() {
  try {
    const o = JSON.parse(localStorage.getItem(LS_KEY) || "null");
    if (o) Object.assign(UI, o, { settings: { ...UI.settings, ...(o.settings || {}) } });
  } catch (e) {}
  try {
    if (typeof chrome !== "undefined" && chrome.storage && chrome.storage.local) {
      chrome.storage.local.get(LS_KEY, (v) => {
        if (v && v[LS_KEY]) Object.assign(UI, v[LS_KEY], { settings: { ...UI.settings, ...(v[LS_KEY].settings || {}) } });
      });
    }
  } catch (e) {}
}

/* ---------- formatting ---------- */
const nf = (d) => (x) => (x == null || isNaN(x) ? "–" : x.toLocaleString("en-PK", { minimumFractionDigits: d, maximumFractionDigits: d }));
const n0 = nf(0), n1 = nf(1), n2 = nf(2);
const fmtPx = (x) => (x == null || isNaN(x) ? "–" : Math.abs(x) < 0.01 ? x.toPrecision(4) : Math.abs(x) < 1 ? x.toFixed(4) : n2(x));
const esc2 = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const pctTxt = (x, d = 1) => (x == null || isNaN(x) ? "–" : (x > 0 ? "+" : "") + x.toFixed(d) + "%");
const sgnCls = (x) => (x == null || isNaN(x) ? "" : x >= 0 ? "up" : "dn");

/* ---------- PSX session (PKT) ---------- */
function sessionState(d = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Karachi", weekday: "short", hour: "2-digit", minute: "2-digit", hour12: false }).formatToParts(d).map((x) => [x.type, x.value]));
  const m = +p.hour * 60 + +p.minute, S = CFG.sch;
  if (p.weekday === "Sat" || p.weekday === "Sun") return { label: "Closed (weekend)", live: false };
  if (m < S.pre) return { label: "Closed", live: false };
  if (m < S.open) return { label: "Pre-Open", live: false };
  if (p.weekday === "Fri") {
    if (m < S.fri1End) return { label: "Continuous Open (Fri session 1)", live: true };
    if (m < S.fri2Start) return { label: "Jumma break", live: false };
    if (m < S.close) return { label: "Continuous Open (Fri session 2)", live: true };
  } else if (m < S.close) return { label: "Continuous Open", live: true };
  if (m < S.post) return { label: "Post-Close", live: false };
  return { label: "Closed", live: false };
}

/* ---------- PSX sectors ---------- */
const SECTORS = {
  "0801": "Automobile Assembler", "0802": "Automobile Parts", "0803": "Cable & Electrical",
  "0804": "Cement", "0805": "Chemical", "0806": "Close-End Mutual Fund",
  "0807": "Commercial Banks", "0808": "Engineering", "0809": "Fertilizer",
  "0810": "Food & Personal Care", "0811": "Glass & Ceramics", "0812": "Insurance",
  "0813": "Inv. Banks / Securities", "0814": "Jute", "0815": "Leasing Companies",
  "0816": "Leather & Tanneries", "0818": "Miscellaneous", "0819": "Modarabas",
  "0820": "Oil & Gas Exploration", "0821": "Oil & Gas Marketing", "0822": "Paper & Board",
  "0823": "Pharmaceuticals", "0824": "Power Generation", "0825": "Refinery",
  "0826": "Sugar & Allied", "0827": "Synthetic & Rayon", "0828": "Technology & Comm.",
  "0829": "Textile Composite", "0830": "Textile Spinning", "0831": "Textile Weaving",
  "0832": "Tobacco", "0833": "Transport", "0834": "Vanaspati & Allied",
  "0835": "Woollen", "0836": "Real Estate Inv. Trust", "0837": "Exchange Traded Funds",
  "0838": "Property",
};
const sectorName = (c) => (c ? (SECTORS[c] ? SECTORS[c] + " (" + c + ")" : "Code " + c) : "");
const isBuy = (r) => /^BUY/.test(r.call);
const isWatch = (r) => /^WATCH/.test(r.call);
const isSell = (r) => /EXIT|REDUCE|AVOID/.test(r.call) || (r.plan && /SELL/.test(r.plan.short));

function derive(r) {
  const L = r.lvl || {};
  const rr = L.E && L.E > L.stop ? (L.target - L.E) / (L.E - L.stop) : null;
  const band = r.bbu - r.bbl;
  const pctb = band > 0 ? (r.price - r.bbl) / band : null;
  const sg = r.bbm && r.bbu > r.bbm ? (r.bbu - r.bbm) / 2 : null;
  const sec = UI.tab === "psx" ? sectorName((FUND[r.sym] || {}).sector) : (r.sector || "");
  return { rr, pctb, dmid: r.bbm ? (r.price / r.bbm - 1) * 100 : null, z: sg ? (r.price - r.bbm) / sg : null, sector: sec, tag: UI.tags[r.sym] || "" };
}

/* ---------- active dataset helpers ---------- */
function activeRows() {
  if (UI.tab === "crypto") return (window.CryptoMarket && window.CryptoMarket.rows) || [];
  if (UI.tab === "commodities") return (window.CommoditiesMarket && window.CommoditiesMarket.rows) || [];
  return typeof rows !== "undefined" ? rows : [];
}

function getCols() {
  const rp = UI.settings.riskPct || 1.5;
  if (UI.tab === "crypto") {
    return [
      { h: "#", k: null }, { h: "Symbol", k: "sym" }, { h: "Category", k: "sector" },
      { h: "24h Vol ($m)", k: "tv", r: 1 }, { h: "Price ($)", k: "price", r: 1 }, { h: "24h %", k: "day", r: 1 },
      { h: "RSI", k: "rsi", r: 1 }, { h: "ADX", k: "adx", r: 1, t: "ADX(14) trend strength. ≥20 required for breakouts, ≥18 for pullbacks." },
      { h: "BB %B", k: "pctb", r: 1 }, { h: "BB z (σ)", k: "dmid", r: 1 },
      { h: "Corr BTC", k: "corr", r: 1 }, { h: "RS vs BTC %", k: "rs", r: 1 },
      { h: "Score", k: "score", r: 1 }, { h: "Setup", k: "type" }, { h: "Call", k: "call" }, { h: "Plan", k: "planShort" },
      { h: "Vol × 20d", k: "vr", r: 1 }, { h: "Win prob", k: "wr", r: 1 }, { h: "Edge (R)", k: "ev", r: 1 }, { h: "Trades", k: "n", r: 1 },
      { h: "Entry ($)", k: null, r: 1 }, { h: "Stop ($)", k: null, r: 1 }, { h: "Target ($)", k: null, r: 1 },
      { h: "R:R", k: "rr", r: 1 }, { h: `Units (${rp}% risk)`, k: null, r: 1 },
      { h: "Funding 8h", k: "funding", r: 1, t: "Binance perpetual 8h funding rate." },
    ];
  }
  if (UI.tab === "commodities") {
    return [
      { h: "#", k: null }, { h: "Symbol", k: "sym" }, { h: "Commodity", k: "name" }, { h: "Category", k: "sector" },
      { h: "Price ($)", k: "price", r: 1 }, { h: "Day %", k: "day", r: 1 },
      { h: "RSI", k: "rsi", r: 1 }, { h: "ADX", k: "adx", r: 1 },
      { h: "BB %B", k: "pctb", r: 1 }, { h: "BB z (σ)", k: "dmid", r: 1 },
      { h: "Corr Idx", k: "corr", r: 1 }, { h: "RS vs Idx %", k: "rs", r: 1 },
      { h: "Score", k: "score", r: 1 }, { h: "Setup", k: "type" }, { h: "Call", k: "call" }, { h: "Plan", k: "planShort" },
      { h: "Win prob", k: "wr", r: 1 }, { h: "Edge (R)", k: "ev", r: 1 }, { h: "Trades", k: "n", r: 1 },
      { h: "Entry ($)", k: null, r: 1 }, { h: "Stop ($)", k: null, r: 1 }, { h: "Target ($)", k: null, r: 1 },
      { h: "R:R", k: "rr", r: 1 }, { h: `Units (${rp}% risk)`, k: null, r: 1 },
    ];
  }
  return [
    { h: "#", k: null }, { h: "Symbol", k: "sym" }, { h: "Sector", k: "sector" }, { h: "Mkt cap (PKR bn)", k: "mc", r: 1 },
    { h: "Price", k: "price", r: 1 }, { h: "Day %", k: "day", r: 1 },
    { h: "RSI", k: "rsi", r: 1 }, { h: "ADX", k: "adx", r: 1, t: "ADX(14) trend strength. ≥20 required for breakouts, ≥18 for pullbacks." },
    { h: "BB %B", k: "pctb", r: 1, t: "0 = lower band, 0.5 = middle, 1 = upper band." },
    { h: "BB z (σ from mid)", k: "dmid", r: 1, t: "Standard deviations from 20-day mean." },
    { h: "Corr idx", k: "corr", r: 1 }, { h: "RS vs idx %", k: "rs", r: 1 },
    { h: "Score", k: "score", r: 1 }, { h: "Setup", k: "type" }, { h: "Call", k: "call" }, { h: "Plan", k: "planShort" },
    { h: "Vol × 20d", k: "vr", r: 1 }, { h: "Traded PKR m (20d avg)", k: "tv", r: 1 },
    { h: "Win prob", k: "wr", r: 1 }, { h: "Edge (R)", k: "ev", r: 1 }, { h: "Trades", k: "n", r: 1 },
    { h: "Entry", k: null, r: 1 }, { h: "Stop", k: null, r: 1 }, { h: "Target", k: null, r: 1 },
    { h: "R:R", k: "rr", r: 1 }, { h: `Shares (${rp}% risk)`, k: null, r: 1 }, { h: "News", k: null },
  ];
}

const sortVal = (r, k, D) => {
  if (k === "planShort") return r.plan ? r.plan.short : "";
  if (k === "sector") return D.sector;
  if (k === "rr") return D.rr;
  if (k === "pctb") return D.pctb;
  if (k === "dmid") return D.z;
  return r[k];
};

function getChipDefs() {
  const base = [
    ["all", "All"], ["buy", "Buy / Watch"], ["sell", "Exit / Sell"],
    ["edge", "Positive edge"], ["oversold", "RSI < 30"], ["score60", "Score ≥ 60"],
  ];
  if (UI.tab === "crypto") return [...base, ["l1", "Layer 1"], ["defi", "L2 / DeFi"], ["ai", "AI / Meme"], ["watch", "Watchlist"]];
  if (UI.tab === "commodities") return [...base, ["metals", "Metals"], ["energy", "Energy"], ["ag", "Agriculture"], ["watch", "Watchlist"]];
  return [...base, ["held", "Holdings"], ["watch", "Watchlist"]];
}

function visible() {
  const all = activeRows();
  const cap = +$("#cap").value || 0;
  let a = all.filter((r) => !(UI.tags[r.sym] === "Ignored"));
  const chips = {
    all: () => true,
    buy: (r) => isBuy(r) || isWatch(r),
    sell: (r) => isSell(r),
    edge: (r) => r.ev > 0,
    oversold: (r) => r.rsi < 30,
    score60: (r) => r.score >= 60,
    held: (r) => !!r.held,
    watch: (r) => UI.tags[r.sym] === "Watchlist",
    l1: (r) => r.sector === "Layer 1",
    defi: (r) => r.sector === "DeFi" || r.sector === "Layer 2",
    ai: (r) => r.sector === "AI" || r.sector === "Meme",
    metals: (r) => r.sector === "Metals",
    energy: (r) => r.sector === "Energy",
    ag: (r) => r.sector === "Agriculture",
  };
  a = a.filter(chips[UI.chip] || chips.all);
  const q = UI.q.trim().toUpperCase();
  if (q) a = a.filter((r) => r.sym.includes(q) || (r.name && r.name.toUpperCase().includes(q)));
  const idx = all.filter((r) => !r.extra).slice().sort((x, y) => (y.mc || y.tv || 0) - (x.mc || x.tv || 0)).map((r) => r.sym);
  a = a.map((r) => ({ r, D: derive(r), rank: idx.indexOf(r.sym) + 1 }));
  a.sort((x, y) => {
    const u = sortVal(x.r, UI.sortK, x.D), v = sortVal(y.r, UI.sortK, y.D);
    if (u == null) return 1;
    if (v == null) return -1;
    return (typeof u === "string" ? u.localeCompare(v) : u - v) * UI.sortD;
  });
  return { items: a, cap };
}

function commandBar() {
  const all = activeRows();
  const c = { buy: 0, watch: 0, hold: 0, exit: 0 };
  all.forEach((r) => {
    if (r.extra) return;
    if (isBuy(r)) c.buy++;
    else if (isWatch(r)) c.watch++;
    else if (isSell(r)) c.exit++;
    else if (r.held) c.hold++;
  });

  if (UI.tab === "crypto") {
    const cm = window.CryptoMarket || {};
    const comp = cm.regime && cm.regime.composite;
    const z = comp ? comp.zone : "–";
    const sc = comp && comp.score != null ? comp.score.toFixed(1) + "/100" : "–";
    $("#cb_idx").innerHTML = `<b>CRYPTO REGIME</b> ${sc} <span class="tag">${z}</span>`;
    $("#cb_ses").innerHTML = `<span class="up">● 24/7 Market</span>`;
    $("#cb_cnt").innerHTML = `<span class="pill up">BUY ${c.buy}</span><span class="pill">WATCH ${c.watch}</span><span class="pill dn">AVOID ${c.exit}</span>`;
    $("#cb_ref").textContent = cm.lastRef ? `Last refresh ${new Date(cm.lastRef).toLocaleTimeString()}` : "Not scanned yet";
    $("#stale").hidden = true;
    return;
  }

  if (UI.tab === "commodities") {
    const km = window.CommoditiesMarket || {};
    const ix = km.commIdx;
    $("#cb_idx").innerHTML = `<b>COMMODITIES</b> <span class="tag">${ix ? ix.state : "–"}</span> ${km.dxy ? `<span class="muted">DXY ${n2(km.dxy.px)} (${pctTxt(km.dxy.chg20d)} 20d)</span>` : ""}${km.fxUsdPkr ? ` <span class="muted">· USD/PKR ${n1(km.fxUsdPkr)}</span>` : ""}`;
    $("#cb_ses").innerHTML = `<span class="up">● Global Futures</span>`;
    $("#cb_cnt").innerHTML = `<span class="pill up">BUY ${c.buy}</span><span class="pill">WATCH ${c.watch}</span><span class="pill dn">AVOID ${c.exit}</span>`;
    $("#cb_ref").textContent = km.lastRef ? `Last refresh ${new Date(km.lastRef).toLocaleTimeString()}` : "Not scanned yet";
    $("#stale").hidden = true;
    return;
  }

  const d = IX && IX.det, L = IX ? IX.L[IX.L.length - 1] : null, ses = sessionState();
  $("#cb_idx").innerHTML = `<b>KSE-100</b> ${L ? n0(L) : "–"} <span class="${sgnCls(IX && IX.day)}">${IX && IX.day != null ? pctTxt(IX.day, 2) : ""}</span> <span class="tag">${IX ? IX.state : "–"}</span> ${d ? `<span class="muted">daily RSI ${n0(d.dr)} · weekly RSI ${n0(d.wr)}</span>` : ""}`;
  $("#cb_ses").innerHTML = `<span class="${ses.live ? "up" : "muted"}">● ${ses.label}</span>`;
  $("#cb_cnt").innerHTML = `<span class="pill up">BUY ${c.buy}</span><span class="pill">WATCH ${c.watch}</span><span class="pill">HOLD ${c.hold}</span><span class="pill dn">EXIT/SELL ${c.exit}</span>`;
  $("#cb_ref").textContent = lastRef ? `Last refresh ${new Date(lastRef).toLocaleTimeString("en-PK", { timeZone: "Asia/Karachi" })} PKT` : "Not refreshed yet";
  const iv = (+$("#iv").value || 5) * 60e3, stale = lastRef && Date.now() - lastRef > 2 * iv && $("#au").checked;
  $("#stale").hidden = !(stale || (lastRef && !ses.live));
  $("#stale").textContent = stale ? "⚠ Data is older than two refresh intervals. Press Refresh." : "Market is closed or on a break: prices are the last close (end-of-day), not live.";
}

function chipsUI() {
  const defs = getChipDefs();
  if (!defs.some((d) => d[0] === UI.chip)) UI.chip = "all";
  $("#chips").innerHTML = defs.map(([k, t]) => `<button class="chip${UI.chip === k ? " on" : ""}" data-chip="${k}">${t}</button>`).join("");
}

function calcUnits(cap, E, stop, sizeFactor) {
  const rp = UI.settings.riskPct || 1.5;
  const mp = UI.settings.maxPerStock || 20;
  const sd = E - stop;
  if (!(E > 0) || !(sd > 0) || !(cap > 0)) return 0;
  const byRisk = (cap * (rp / 100) * sizeFactor) / sd;
  const byCap = (cap * (mp / 100) * sizeFactor) / E;
  return Math.max(0, Math.min(byRisk, byCap));
}

function isCardView() {
  if (UI.view === "cards") return true;
  if (UI.view === "table") return false;
  return typeof window !== "undefined" && window.innerWidth <= 760;
}

function updateViewToggle() {
  const btn = $("#view_tgl");
  if (!btn) return;
  const cardMode = isCardView();
  btn.textContent = cardMode ? "Table view" : "Card view";
}

function renderCards(items, cap) {
  let regCard = "";
  if (UI.tab === "psx" && IX) {
    const zCls = IX.state === "BULL" ? "up" : IX.state === "WEAK" ? "dn" : "";
    regCard = `<div class="mcard idx" data-s="KSE100" tabindex="0" role="button">
      <div class="mcard-head"><div><div class="mcard-sym">KSE-100</div><div class="mcard-sub">Index · ${IX.det ? IX.det.pts + "/8 checks" : "–"} · RSI ${n0(IX.det && IX.det.dr)}</div></div><span class="pill ${zCls}">MARKET ${IX.state}</span></div>
      <div class="mcard-metrics"><div class="mcard-m"><span class="k">Level</span><span class="v">${n0(IX.L[IX.L.length - 1])}</span></div><div class="mcard-m"><span class="k">Day %</span><span class="v ${sgnCls(IX.day)}">${pctTxt(IX.day)}</span></div><div class="mcard-m"><span class="k">20d %</span><span class="v ${sgnCls(IX.r20)}">${pctTxt(IX.r20 * 100)}</span></div><div class="mcard-m"><span class="k">Breadth</span><span class="v">${n0(IX.breadth * 100)}%</span></div></div>
    </div>`;
  } else if (UI.tab === "crypto" && window.CryptoMarket && window.CryptoMarket.regime) {
    const comp = window.CryptoMarket.regime.composite;
    const zCls = comp.zone === "RISK_ON" ? "up" : comp.zone === "RISK_OFF" ? "dn" : "";
    regCard = `<div class="mcard idx" data-s="CRYPTO_REGIME" tabindex="0" role="button">
      <div class="mcard-head"><div><div class="mcard-sym">CRYPTO REGIME</div><div class="mcard-sub">6-Component Analyzer (tap for breakdown)</div></div><span class="pill ${zCls}">${comp.zone}</span></div>
      <div class="mcard-metrics"><div class="mcard-m"><span class="k">Score</span><span class="v">${comp.score != null ? comp.score.toFixed(1) : "–"}/100</span></div><div class="mcard-m"><span class="k">Active</span><span class="v">${comp.availableCount}/6</span></div></div>
    </div>`;
  } else if (UI.tab === "commodities" && window.CommoditiesMarket && window.CommoditiesMarket.commIdx) {
    const ix = window.CommoditiesMarket.commIdx;
    const zCls = ix.state === "BULL" ? "up" : ix.state === "WEAK" ? "dn" : "";
    regCard = `<div class="mcard idx" data-s="COMM_REGIME" tabindex="0" role="button">
      <div class="mcard-head"><div><div class="mcard-sym">COMMODITIES</div><div class="mcard-sub">Macro Regime (tap for details)</div></div><span class="pill ${zCls}">MACRO ${ix.state}</span></div>
      <div class="mcard-metrics"><div class="mcard-m"><span class="k">20d %</span><span class="v ${sgnCls(ix.r20)}">${pctTxt(ix.r20 * 100)}</span></div><div class="mcard-m"><span class="k">&gt;50DMA</span><span class="v">${n0(ix.breadth50 * 100)}%</span></div></div>
    </div>`;
  }

  const ccy = UI.tab === "psx" ? "" : "$";
  const cardsHtml = items.map(({ r, D }) => {
    const L = r.lvl || {}, buy = isBuy(r), E = buy && L.E ? L.E : null;
    const cc = isBuy(r) ? "up" : isSell(r) ? "dn" : "";
    const sub = UI.tab === "commodities" ? `${esc2(r.name)} · ${esc2(D.sector)}` : (esc2(D.sector) || "–");
    const staleWarn = r.dq && (!r.dq.ok || r.dq.stale) ? ` <span class="badge-warn">!</span>` : "";
    const lvlLine = E ? `<div class="mcard-lvl">Entry <b>${ccy}${fmtPx(E)}</b> · Stop <span class="dn">${ccy}${fmtPx(L.stop)}</span> · Target <span class="up">${ccy}${fmtPx(L.target)}</span></div>` : "";
    return `<div class="mcard ${r.star ? "top" : ""}${r.held ? " held" : ""}" data-s="${r.sym}" tabindex="0" role="button">
      <div class="mcard-head">
        <div><div class="mcard-sym">${r.star ? "⭐ " : ""}${r.held ? "● " : ""}${esc2(r.sym)}${staleWarn}</div><div class="mcard-sub">${sub}</div></div>
        <span class="pill ${cc}">${esc2(r.call)}</span>
      </div>
      <div class="mcard-metrics">
        <div class="mcard-m"><span class="k">Price</span><span class="v">${ccy}${fmtPx(r.price)}</span></div>
        <div class="mcard-m"><span class="k">Day %</span><span class="v ${sgnCls(r.day)}">${pctTxt(r.day)}</span></div>
        <div class="mcard-m"><span class="k">Score</span><span class="v">${r.score}</span></div>
        <div class="mcard-m"><span class="k">RSI / ADX</span><span class="v">${n0(r.rsi)} / ${n0(r.adx)}</span></div>
      </div>
      ${lvlLine}
      <div class="mcard-foot">
        <span>Win <b class="${r.wr >= 0.5 ? "up" : "dn"}">${(r.wr * 100).toFixed(0)}%</b> · Edge <b class="${sgnCls(r.ev)}">${n2(r.ev)}R</b> (${r.n})</span>
        <span>${r.plan && r.plan.short !== "–" ? `<b>${esc2(r.plan.short)}</b>` : r.type !== "–" ? `<span class="tag">${r.type}</span>` : "–"}</span>
      </div>
    </div>`;
  }).join("");

  return regCard + (cardsHtml || `<div class="mcard">No instruments match this filter.</div>`);
}

function draw() {
  const cols = getCols();
  $("#hd").innerHTML = cols.map((c) => {
    const on = c.k && UI.sortK === c.k;
    const sortAttr = on ? (UI.sortD < 0 ? 'aria-sort="descending"' : 'aria-sort="ascending"') : (c.k ? 'aria-sort="none"' : "");
    return `<th class="${c.r ? "r" : ""}${c.k ? " sortable" : ""}" ${c.k ? `data-k="${c.k}" tabindex="0"` : ""} ${sortAttr} title="${esc2(c.t || "")}">${c.h}${on ? (UI.sortD < 0 ? " ▼" : " ▲") : ""}</th>`;
  }).join("");

  const all = activeRows();
  commandBar();
  chipsUI();
  updateViewToggle();

  const cardMode = isCardView();
  const cardsEl = $("#cards"), wrapEl = $(".wrap");
  if (cardsEl && wrapEl) {
    cardsEl.hidden = !cardMode;
    wrapEl.hidden = cardMode;
  }

  if (!all.length) {
    if (cardsEl && cardMode) cardsEl.innerHTML = `<div class="mcard">No data loaded yet for this tab. Tap <b>Scan now</b> to fetch market data.</div>`;
    $("#tb").innerHTML = `<tr><td colspan="${cols.length}" class="empty">No data loaded yet for this tab. Click <b>Scan now</b> to fetch market data.</td></tr>`;
    $("#cnt").textContent = "0 instruments";
    if (UI.tab === "psx" && typeof drawPortfolio === "function") drawPortfolio();
    return;
  }

  const { items, cap } = visible();
  if (cardsEl && cardMode) {
    cardsEl.innerHTML = renderCards(items, cap);
  }
  let regimeRow = "";
  if (UI.tab === "psx" && IX) {
    const cells = ["IDX", "<b>KSE-100</b>", "Index", "–", n0(IX.L[IX.L.length - 1]), `<span class="${sgnCls(IX.day)}">${pctTxt(IX.day)}</span>`, n0(IX.det && IX.det.dr), "–", "–", "–", "1.00", "–", IX.det ? IX.det.pts + "/8" : "–", '<span class="tag">INDEX</span>', `<span class="${IX.state === "BULL" ? "up" : IX.state === "WEAK" ? "dn" : ""}"><b>MARKET ${IX.state}</b></span>`];
    regimeRow = `<tr class="idx" data-s="KSE100">${cells.concat(Array(cols.length).fill("–")).slice(0, cols.length).map((c, k) => `<td class="${cols[k] && cols[k].r ? "r" : ""}">${c}</td>`).join("")}</tr>`;
  } else if (UI.tab === "crypto" && window.CryptoMarket && window.CryptoMarket.regime) {
    const comp = window.CryptoMarket.regime.composite;
    const zCls = comp.zone === "RISK_ON" ? "up" : comp.zone === "RISK_OFF" ? "dn" : "";
    const cells = ["REG", "<b>CRYPTO REGIME</b>", "6-Component", "–", "–", "–", "–", "–", "–", "–", "1.00", "–", `<b>${comp.score != null ? comp.score.toFixed(0) : "–"}</b>`, '<span class="tag">REGIME</span>', `<span class="${zCls}"><b>${comp.zone}</b></span>`];
    regimeRow = `<tr class="idx" data-s="CRYPTO_REGIME">${cells.concat(Array(cols.length).fill("–")).slice(0, cols.length).map((c, k) => `<td class="${cols[k] && cols[k].r ? "r" : ""}">${c}</td>`).join("")}</tr>`;
  } else if (UI.tab === "commodities" && window.CommoditiesMarket && window.CommoditiesMarket.commIdx) {
    const ix = window.CommoditiesMarket.commIdx;
    const zCls = ix.state === "BULL" ? "up" : ix.state === "WEAK" ? "dn" : "";
    const cells = ["REG", "<b>COMMODITIES</b>", "Equal-Weight Idx", "Macro", n1(ix.L[ix.L.length - 1]), pctTxt(ix.r20 * 100), n0(ix.dr), "–", "–", "–", "1.00", "–", `${n0(ix.breadth50 * 100)}%`, '<span class="tag">REGIME</span>', `<span class="${zCls}"><b>MACRO ${ix.state}</b></span>`];
    regimeRow = `<tr class="idx" data-s="COMM_REGIME">${cells.concat(Array(cols.length).fill("–")).slice(0, cols.length).map((c, k) => `<td class="${cols[k] && cols[k].r ? "r" : ""}">${c}</td>`).join("")}</tr>`;
  }

  const body = items.map(({ r, D, rank }) => {
    const L = r.lvl || {}, buy = isBuy(r), E = buy && L.E ? L.E : null;
    const units = E && r.size ? calcUnits(cap, E, L.stop, r.size) : 0;
    const shStr = UI.tab === "psx" ? (Math.floor(units) ? Math.floor(units).toLocaleString("en-PK") : "–") : (units > 0 ? (units < 1 ? units.toFixed(4) : units.toFixed(2)) : "–");
    const pl = r.plan || null, cc = isBuy(r) ? "up" : isSell(r) ? "dn" : "";
    const tag = D.tag ? `<span class="tag tg">${esc2(D.tag)}</span>` : "";
    const staleWarn = r.dq && (!r.dq.ok || r.dq.stale) ? ` <span class="badge-warn" title="${esc2(r.dq.issues.join("; "))}">!</span>` : "";

    if (UI.tab === "crypto") {
      const fStr = r.funding == null ? "–" : `${r.funding >= 0 ? "+" : ""}${(r.funding * 100).toFixed(4)}%`;
      const fCls = r.funding != null && r.funding > 0.0005 ? "dn" : r.funding != null && r.funding < -0.0001 ? "up" : "";
      return `<tr data-s="${r.sym}" class="${r.star ? "top" : ""}"><td>${rank}</td><td><b>${r.star ? "⭐ " : ""}${esc2(r.sym)}</b> ${tag}${staleWarn}</td><td class="sec">${esc2(D.sector)}</td>
        <td class="r">${r.tv == null ? "–" : n1(r.tv)}</td><td class="r">${fmtPx(r.price)}</td><td class="r ${sgnCls(r.day)}">${pctTxt(r.day)}</td>
        <td class="r">${n0(r.rsi)}</td><td class="r">${n0(r.adx)}</td><td class="r">${D.pctb == null ? "–" : n2(D.pctb)}</td><td class="r ${D.z == null ? "" : Math.abs(D.z) > 2 ? "dn" : Math.abs(D.z) > 1 ? "wn" : ""}">${D.z == null ? "–" : (D.z > 0 ? "+" : "") + n2(D.z)}</td>
        <td class="r">${n2(r.corr)}</td><td class="r ${sgnCls(r.rs)}">${pctTxt(r.rs * 100)}</td>
        <td class="r"><b>${r.score}</b></td><td>${r.type === "–" ? "–" : `<span class="tag">${r.type}</span>`}</td><td class="${cc}"><b>${esc2(r.call)}</b></td>
        <td class="${pl ? (pl.tone === "up" ? "up" : pl.tone === "dn" ? "dn" : "") : ""}"><b>${pl ? pl.short : "–"}</b></td>
        <td class="r ${r.vr == null ? "" : r.vr >= 1.2 ? "up" : r.vr < 1 ? "dn" : ""}">${r.vr == null ? "–" : r.vr.toFixed(2) + "×"}</td>
        <td class="r ${r.wr >= 0.5 ? "up" : "dn"}">${(r.wr * 100).toFixed(0)}%</td><td class="r ${sgnCls(r.ev)}">${n2(r.ev)}</td><td class="r">${r.n}</td>
        <td class="r">${E ? fmtPx(E) : "–"}</td><td class="r dn2">${E ? fmtPx(L.stop) : "–"}</td><td class="r up2">${E ? fmtPx(L.target) : "–"}</td>
        <td class="r">${D.rr ? D.rr.toFixed(2) + " : 1" : "–"}</td><td class="r">${shStr}</td><td class="r ${fCls}">${fStr}</td></tr>`;
    }

    if (UI.tab === "commodities") {
      return `<tr data-s="${r.sym}" class="${r.star ? "top" : ""}"><td>${rank}</td><td><b>${r.star ? "⭐ " : ""}${esc2(r.sym)}</b> ${tag}${staleWarn}</td><td>${esc2(r.name)}</td><td class="sec">${esc2(D.sector)}</td>
        <td class="r">${fmtPx(r.price)}</td><td class="r ${sgnCls(r.day)}">${pctTxt(r.day)}</td>
        <td class="r">${n0(r.rsi)}</td><td class="r">${n0(r.adx)}</td><td class="r">${D.pctb == null ? "–" : n2(D.pctb)}</td><td class="r ${D.z == null ? "" : Math.abs(D.z) > 2 ? "dn" : Math.abs(D.z) > 1 ? "wn" : ""}">${D.z == null ? "–" : (D.z > 0 ? "+" : "") + n2(D.z)}</td>
        <td class="r">${n2(r.corr)}</td><td class="r ${sgnCls(r.rs)}">${pctTxt(r.rs * 100)}</td>
        <td class="r"><b>${r.score}</b></td><td>${r.type === "–" ? "–" : `<span class="tag">${r.type}</span>`}</td><td class="${cc}"><b>${esc2(r.call)}</b></td>
        <td class="${pl ? (pl.tone === "up" ? "up" : pl.tone === "dn" ? "dn" : "") : ""}"><b>${pl ? pl.short : "–"}</b></td>
        <td class="r ${r.wr >= 0.5 ? "up" : "dn"}">${(r.wr * 100).toFixed(0)}%</td><td class="r ${sgnCls(r.ev)}">${n2(r.ev)}</td><td class="r">${r.n}</td>
        <td class="r">${E ? fmtPx(E) : "–"}</td><td class="r dn2">${E ? fmtPx(L.stop) : "–"}</td><td class="r up2">${E ? fmtPx(L.target) : "–"}</td>
        <td class="r">${D.rr ? D.rr.toFixed(2) + " : 1" : "–"}</td><td class="r">${shStr}</td></tr>`;
    }

    const nw = r.news.neg ? `<span class="dn">⛔ ${r.news.n}</span>` : r.news.evt ? `<span>⚠ ${r.news.n}</span>` : r.news.n ? `<span>${r.news.n}</span>` : "–";
    return `<tr data-s="${r.sym}" class="${r.star ? "top" : ""}${r.held ? " held" : ""}"><td>${rank}</td><td><b>${r.star ? "⭐ " : ""}${r.held ? "● " : ""}${esc2(r.sym)}</b> ${tag}${staleWarn}</td><td class="sec">${esc2(D.sector) || "–"}</td>
      <td class="r">${r.extra ? "–" : n0(r.mc / 1e9)}</td><td class="r">${n2(r.price)}</td><td class="r ${sgnCls(r.day)}">${pctTxt(r.day)}</td><td class="r">${n0(r.rsi)}</td><td class="r">${n0(r.adx)}</td>
      <td class="r">${D.pctb == null ? "–" : n2(D.pctb)}</td><td class="r ${D.z == null ? "" : Math.abs(D.z) > 2 ? "dn" : Math.abs(D.z) > 1 ? "wn" : ""}">${D.z == null ? "–" : (D.z > 0 ? "+" : "") + n2(D.z)}</td><td class="r">${n2(r.corr)}</td><td class="r ${sgnCls(r.rs)}">${pctTxt(r.rs * 100)}</td>
      <td class="r"><b>${r.score}</b></td><td>${r.type === "–" ? "–" : `<span class="tag">${r.type}</span>`}</td><td class="${cc}"><b>${esc2(r.call)}</b></td>
      <td class="${pl ? (pl.tone === "up" ? "up" : pl.tone === "dn" ? "dn" : "") : ""}"><b>${pl ? pl.short : "–"}</b></td>
      <td class="r ${r.vr == null ? "" : r.vr >= 1.2 ? "up" : r.vr < 1 ? "dn" : ""}">${r.vr == null ? "–" : r.vr.toFixed(2) + "×"}</td><td class="r ${r.tv != null && r.tv < MINTV / 1e6 ? "dn" : ""}">${r.tv == null ? "–" : n1(r.tv)}</td><td class="r ${r.wr >= 0.5 ? "up" : "dn"}">${(r.wr * 100).toFixed(0)}%</td><td class="r ${sgnCls(r.ev)}">${n2(r.ev)}</td><td class="r">${r.n}</td>
      <td class="r">${E ? n2(E) : "–"}</td><td class="r dn2">${E ? n2(L.stop) : "–"}</td><td class="r up2">${E ? n2(L.target) : "–"}</td><td class="r">${D.rr ? D.rr.toFixed(2) + " : 1" : "–"}</td><td class="r">${shStr}</td><td>${nw}</td></tr>`;
  }).join("");

  $("#tb").innerHTML = regimeRow + (body || `<tr><td colspan="${cols.length}" class="empty">No instruments match this filter.</td></tr>`);
  $("#cnt").textContent = `Showing ${items.length} of ${all.length} · click a row for details · click a header to sort`;
  if (UI.tab === "psx" && typeof drawPortfolio === "function") drawPortfolio();
}

/* ---------- Regime modals ---------- */
function showCryptoRegimeModal() {
  const reg = window.CryptoMarket && window.CryptoMarket.regime;
  if (!reg) return;
  const comp = reg.composite;
  const zCls = comp.zone === "RISK_ON" ? "up" : comp.zone === "RISK_OFF" ? "dn" : "";
  const cards = reg.components.map((c) => {
    const ew = comp.effectiveWeights[c.id];
    return `<div class="regime-card"><div><b>${esc2(c.name)}</b> <span class="muted">(${Math.round(c.weight * 100)}%${ew ? ` → eff ${Math.round(ew * 100)}%` : ""})</span></div>
      <div style="font-size:16px;font-weight:700;margin:4px 0" class="${c.data_available ? (c.score >= 60 ? "up" : c.score < 40 ? "dn" : "") : "muted"}">${c.data_available ? c.score.toFixed(0) + " / 100" : "Unavailable"}</div>
      <div class="note">${esc2(c.signal)}</div></div>`;
  }).join("");
  $("#mb").innerHTML = `<h2>Crypto Regime Analyzer — <span class="${zCls}">${comp.zone}</span> <span class="note">${comp.score != null ? comp.score.toFixed(1) + "/100" : "UNKNOWN"}</span></h2>
    <p>${esc2(comp.guidance)}</p>
    <div class="regime-grid">${cards}</div>
    <p class="note">6-component heuristic model (CoinGecko + Binance Spot &amp; Futures public APIs). BTC dominance history accumulates 1 observation per day in browser storage (needs 31 days for Component 3).</p>`;
  $("#md").hidden = false;
}

function showCommRegimeModal() {
  const km = window.CommoditiesMarket;
  if (!km || !km.commIdx) return;
  const ix = km.commIdx;
  $("#mb").innerHTML = `<h2>Commodities Macro Regime — <span class="${ix.state === "BULL" ? "up" : ix.state === "WEAK" ? "dn" : ""}">${ix.state}</span></h2>
    <ul>
      <li>Breadth above 50-day SMA: <b>${n0(ix.breadth50 * 100)}%</b></li>
      <li>Breadth above 200-day SMA: <b>${n0(ix.breadth200 * 100)}%</b></li>
      <li>20-day equal-weight index change: <b>${pctTxt(ix.r20 * 100)}</b></li>
      <li>63-day equal-weight index change: <b>${pctTxt(ix.r63 * 100)}</b></li>
      ${km.dxy ? `<li>US Dollar Index (DXY): <b>${n2(km.dxy.px)}</b> (${pctTxt(km.dxy.chg20d)} 20d, ${km.dxy.above50 ? "above 50DMA — commodity headwind" : "below 50DMA — commodity tailwind"})</li>` : ""}
      ${km.fxUsdPkr ? `<li>USD / PKR reference: <b>${n2(km.fxUsdPkr)}</b></li>` : ""}
    </ul>`;
  $("#md").hidden = false;
}

/* ---------- drawer ---------- */
const INTERP = {
  rsi: (v) => (v < 30 ? "oversold" : v < 45 ? "weak" : v <= 70 ? "healthy" : "overbought"),
  pctb: (v) => (v < 0 ? "below lower band" : v < 0.2 ? "near lower band" : v > 1 ? "above upper band" : v > 0.8 ? "near upper band" : "inside bands"),
  corr: (v) => (v > 0.7 ? "follows benchmark closely" : v > 0.4 ? "moves partly with benchmark" : "moves mostly independently"),
  rs: (v) => (v > 0 ? "beating benchmark over 3 months" : "lagging benchmark over 3 months"),
};

function sizer(r) {
  const acc = +(UI.acc || $("#cap").value) || 0, rp = +(UI.riskP || UI.settings.riskPct) || 1.5, L = r.lvl || {}, E = L.E || r.price, stop = L.stop || E * 0.95, tg = L.target || E * 1.1, rps = E - stop;
  if (!(acc > 0)) return "<p class='note'>Enter an account size above.</p>";
  if (rps <= 0) return "<p class='note'>Stop is not below entry.</p>";
  const byRisk = (acc * rp / 100) / rps, byCap = (acc * UI.settings.maxPerStock / 100) / E;
  const sh = UI.tab === "psx" ? Math.max(0, Math.floor(Math.min(byRisk, byCap))) : Math.max(0, Math.min(byRisk, byCap));
  const capital = sh * E, risk = sh * rps, prof = sh * (tg - E);
  const ccy = UI.tab === "psx" ? "PKR" : "$";
  const shDisp = UI.tab === "psx" ? sh.toLocaleString("en-PK") : (sh < 1 ? sh.toFixed(4) : sh.toFixed(2));
  return `<table class="kv"><tr><td>${UI.tab === "psx" ? "Shares" : "Units"}</td><td><b>${shDisp}</b> ${byCap < byRisk ? `<span class="note">(capped at ${UI.settings.maxPerStock}% of account)</span>` : ""}</td></tr>
    <tr><td>Capital required</td><td>${ccy} ${n0(capital)} (${(capital / acc * 100).toFixed(1)}% of account)</td></tr>
    <tr><td>At risk if stop hits</td><td class="dn">${ccy} ${n0(risk)} (${(risk / acc * 100).toFixed(2)}% of account)</td></tr>
    <tr><td>Profit if target hits</td><td class="up">${ccy} ${n0(prof)} (${(prof / acc * 100).toFixed(2)}%)</td></tr></table>`;
}

function checklistHtml(r) {
  const P = r.a.P, i = P.n - 1;
  const cfg = UI.tab === "crypto"
    ? { minTV: 5e6, currencyLabel: "USD", requireVolume: true, adxMinBrk: 20, adxMinPb: 18 }
    : UI.tab === "commodities"
      ? { minTV: 0, currencyLabel: "USD", requireVolume: false, adxMinBrk: 20, adxMinPb: 18 }
      : { minTV: typeof MINTV !== "undefined" ? MINTV : 5e6, currencyLabel: "PKR", requireVolume: true, adxMinBrk: 20, adxMinPb: 18 };
  const ch = window.Engine.setupChecksGeneric(P, i, cfg);
  if (!ch) return "<p class='note'>Not enough history for checks.</p>";
  const block = (name, list) => `<p><b>${name}</b> — ${window.Engine.allPass(list) ? "<span class='up'>all conditions met</span>" : "<span class='dn'>not met</span>"}</p><ul class="ck">${list.map((x) => `<li>${x[1] ? "✅" : "⬜"} ${esc2(x[0])}</li>`).join("")}</ul>`;
  return block("Breakout (BRK)", ch.BRK) + block("Pullback (PB)", ch.PB) + block("Intraday (IDAY)", ch.IDAY);
}

function details(sym) {
  if (sym === "KSE100") { if (typeof indexDetails === "function") return indexDetails(); return; }
  if (sym === "CRYPTO_REGIME") return showCryptoRegimeModal();
  if (sym === "COMM_REGIME") return showCommRegimeModal();

  const r = activeRows().find((x) => x.sym === sym);
  if (!r) return;
  const D = derive(r), L = r.lvl || {}, P = r.a.P, i = P.n - 1;
  const scenLabels = (r.sc && r.sc.labels) || (typeof SCEN !== "undefined" ? SCEN : []);
  const ser = r.sc && r.sc.s ? r.sc.s.map((x, k) => `<tr><td>${scenLabels[k] ? scenLabels[k][0] : k}</td><td>${scenLabels[k] ? scenLabels[k][2] * 100 : 20}%</td><td class="${x.win >= 0.5 ? "up" : "dn"}">${(x.win * 100).toFixed(0)}%</td><td class="${sgnCls(x.ev)}">${n2(x.ev)}</td></tr>`).join("") : "";
  const why = r.whyWeak && r.whyWeak.length ? r.whyWeak.map((t) => `<li>⚠ ${esc2(t)}</li>`).join("") : "<li>No warning signs.</li>";
  const dqHtml = r.dq && r.dq.issues && r.dq.issues.length ? `<p class="badge-warn">Data quality warning: ${esc2(r.dq.issues.join("; "))}</p>` : "";
  const ccy = UI.tab === "psx" ? "PKR " : "$";

  $("#dr-body").innerHTML = `
  <div class="dhead"><h2>${esc2(r.sym)} ${r.name ? `<span class="muted">(${esc2(r.name)})</span>` : ""} <span class="muted">${esc2(D.sector)}</span></h2><span class="pill ${isBuy(r) ? "up" : isSell(r) ? "dn" : ""}">${esc2(r.call)}</span></div>
  ${dqHtml}
  <p class="note">Price ${ccy}${fmtPx(r.price)} (${pctTxt(r.day)} today) · last candle ${P.t[i]} · ADX(14) ${n1(r.adx)} (+DI ${n0(r.pdi)} / -DI ${n0(r.mdi)})${r.pkrTola ? ` · ≈ PKR ${r.pkrTola.toLocaleString("en-PK")}/tola` : ""}</p>
  <h3>Position plan</h3><p><b>${r.plan ? r.plan.short : "–"}</b> ${r.plan ? esc2(r.plan.text) : ""}</p>
  <h3>Trade levels</h3>${L.E ? `<table class="kv"><tr><td>Buy zone</td><td>${fmtPx(L.lo)} – ${fmtPx(L.hi)}</td></tr><tr><td>Entry (mid)</td><td>${fmtPx(L.E)}</td></tr><tr><td>Stop loss</td><td class="dn">${fmtPx(L.stop)}</td></tr><tr><td>Target</td><td class="up">${fmtPx(L.target)}</td></tr><tr><td>R:R</td><td>${D.rr ? D.rr.toFixed(2) + " : 1" : "–"}</td></tr></table>` : `<p>${L.kind === "watch" ? "Watching. Triggers: close above " + fmtPx(L.brk.lo) + " or pullback " + fmtPx(L.pb.lo) + "–" + fmtPx(L.pb.hi) : esc2(L.kind || "No buy zone.")}</p>`}
  <h3>Indicators</h3><table class="kv"><tr><td>Bollinger (20, 2)</td><td>${fmtPx(r.bbl)} / ${fmtPx(r.bbm)} / ${fmtPx(r.bbu)}</td></tr><tr><td>%B / z-score</td><td>${D.pctb == null ? "–" : n2(D.pctb)} / ${D.z == null ? "–" : (D.z > 0 ? "+" : "") + n2(D.z) + "σ"}</td></tr><tr><td>RSI(14) / ADX(14)</td><td>${n0(r.rsi)} (${INTERP.rsi(r.rsi)}) / ${n1(r.adx)}</td></tr><tr><td>Corr / RS (63d)</td><td>${n2(r.corr)} / <span class="${sgnCls(r.rs)}">${pctTxt(r.rs * 100)}</span></td></tr>${r.funding != null ? `<tr><td>Perp 8h Funding</td><td>${(r.funding * 100).toFixed(4)}%</td></tr>` : ""}</table>
  <h3>Edge &amp; Probability (next-open backtest + 600-path MC)</h3><table class="kv"><tr><td>Win prob (10d, after costs)</td><td><b>${(r.wr * 100).toFixed(0)}%</b></td></tr><tr><td>Edge (R)</td><td>${n2(r.ev)}</td></tr><tr><td>Sample trades (non-WEAK)</td><td>${r.n}</td></tr><tr><td>Score</td><td>${r.score} / 100</td></tr></table>
  ${ser ? `<h3>Five scenarios</h3><table class="kv sc"><thead><tr><th>Scenario</th><th>Weight</th><th>Win</th><th>Edge</th></tr></thead><tbody>${ser}</tbody></table>` : ""}
  <h3>Setup checklist</h3>${checklistHtml(r)}<h3>Warning signs</h3><ul>${why}</ul>
  <h3>Position sizing calculator</h3><div class="calc"><label>Account (${UI.tab === "psx" ? "PKR" : "USD"}) <input id="acc" type="number" value="${UI.acc || $("#cap").value}" step="1000"></label><label>Risk (%) <input id="riskP" type="number" value="${UI.riskP || UI.settings.riskPct}" step="0.25"></label></div><div id="szr">${sizer(r)}</div>
  <h3>Tag and notes</h3><label>Tag <select id="tagSel"><option value="">none</option>${["Holding", "Watchlist", "Ignored"].map((t) => `<option ${UI.tags[r.sym] === t ? "selected" : ""}>${t}</option>`).join("")}</select></label>
  <textarea id="noteTa" placeholder="Notes for ${esc2(r.sym)}">${esc2(UI.notes[r.sym] || "")}</textarea>`;
  $("#dr").dataset.sym = r.sym;
  $("#dr").hidden = false;
}

/* ---------- Tab switching ---------- */
function applyTabUI() {
  document.querySelectorAll(".tab-btn").forEach((b) => {
    const on = b.dataset.tab === UI.tab;
    b.classList.toggle("active", on);
    b.setAttribute("aria-selected", on ? "true" : "false");
  });
  const isPsx = UI.tab === "psx";
  $("#cap_lbl").textContent = isPsx ? "Account (PKR)" : "Account (USD)";
  $("#cap").value = isPsx ? (UI.settings.capPkr || 1000000) : (UI.settings.capUsd || 10000);
  $("#pf_btns").style.display = isPsx ? "" : "none";
  $("#pf").style.display = isPsx ? "" : "none";
  if (UI.tab === "crypto" && window.CryptoMarket) {
    $("#st").textContent = window.CryptoMarket.status;
    if (!window.CryptoMarket.rows.length && !window.CryptoMarket.busy) {
      window.CryptoMarket.scan($("#sg").value, +$("#cap").value || 10000, UI.settings.riskPct, UI.settings.maxPerStock);
    }
  } else if (UI.tab === "commodities" && window.CommoditiesMarket) {
    $("#st").textContent = window.CommoditiesMarket.status;
    if (!window.CommoditiesMarket.rows.length && !window.CommoditiesMarket.busy) {
      window.CommoditiesMarket.scan($("#sg").value, +$("#cap").value || 10000, UI.settings.riskPct, UI.settings.maxPerStock);
    }
  }
  draw();
}

/* ---------- CSV ---------- */
function exportCSV() {
  const { items } = visible();
  const cols = ["Symbol", "Category", "Price", "DayPct", "RSI", "ADX", "BBpctB", "Corr", "RS63Pct", "Score", "Setup", "Call", "Plan", "WinProb", "EdgeR", "Trades", "Entry", "Stop", "Target", "RR"];
  const q = (v) => (v == null ? "" : `"${String(v).replace(/"/g, '""')}"`);
  const lines = [cols.join(",")];
  items.forEach(({ r, D }) => {
    const L = r.lvl || {}, E = isBuy(r) && L.E ? L.E : "";
    lines.push([r.sym, D.sector, r.price.toFixed(4), r.day.toFixed(2), r.rsi.toFixed(0), r.adx != null ? r.adx.toFixed(1) : "", D.pctb == null ? "" : D.pctb.toFixed(2), r.corr != null ? r.corr.toFixed(2) : "", (r.rs * 100).toFixed(1), r.score, r.type, r.call, r.plan ? r.plan.short : "", (r.wr * 100).toFixed(0), r.ev.toFixed(2), r.n, E ? E : "", E ? L.stop : "", E ? L.target : "", D.rr ? D.rr.toFixed(2) : ""].map(q).join(","));
  });
  const blob = new Blob(["\ufeff" + lines.join("\n")], { type: "text/csv;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `${UI.tab}_setups_${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
}

/* ---------- methodology + settings ---------- */
function showMethod() { $("#me").hidden = false; }
const SCV = () => ({ ...{ maxPct: 25, tranchePct: 10, dipPct: 5, sellPct: 25, maxLossPct: 3 }, ...(UI.settings.scale || {}) });
function showSettings() {
  $("#sm-body").innerHTML = `<h2>Settings</h2>
    <label>Default risk per trade (%) <input id="sRisk" type="number" step="0.25" value="${UI.settings.riskPct}"></label>
    <label>Max position per asset (% of account) <input id="sMax" type="number" step="5" value="${UI.settings.maxPerStock}"></label>
    <h3>Scale-in / scale-out (PSX holdings)</h3>
    <label>Max total position per stock (% of budget) <input id="scMax" type="number" step="1" value="${SCV().maxPct}"></label>
    <label>Each dip tranche (% of budget) <input id="scTr" type="number" step="1" value="${SCV().tranchePct}"></label>
    <label>Dip needed below cost before adding (%) <input id="scDip" type="number" step="1" value="${SCV().dipPct}"></label>
    <label>Sell into strength (% of position) <input id="scSell" type="number" step="5" value="${SCV().sellPct}"></label>
    <label>Max loss accepted when selling into strength (%) <input id="scLoss" type="number" step="1" value="${SCV().maxLossPct}"></label>
    <button id="sSave">Save</button>`;
  $("#sm").hidden = false;
}

/* ---------- wiring ---------- */
loadUI();
if (window.CryptoMarket) {
  window.CryptoMarket.onUpdate = (st) => {
    if (UI.tab === "crypto") { $("#st").textContent = st.status; draw(); }
  };
}
if (window.CommoditiesMarket) {
  window.CommoditiesMarket.onUpdate = (st) => {
    if (UI.tab === "commodities") { $("#st").textContent = st.status; draw(); }
  };
}

document.addEventListener("input", (e) => {
  const id = e.target.id;
  if (id === "acc" || id === "riskP") {
    if (id === "acc") UI.acc = +e.target.value || 0;
    else UI.riskP = +e.target.value || 1.5;
    saveUI();
    const r = activeRows().find((x) => x.sym === $("#dr").dataset.sym);
    if (r) $("#szr").innerHTML = sizer(r);
  }
  if (id === "noteTa") { UI.notes[$("#dr").dataset.sym] = e.target.value; saveUI(); }
});

document.addEventListener("change", (e) => {
  if (e.target.id === "tagSel") {
    const sym = $("#dr").dataset.sym, v = e.target.value;
    if (v) UI.tags[sym] = v; else delete UI.tags[sym];
    saveUI();
    draw();
  }
  if (e.target.id === "cap") {
    const val = +e.target.value || 0;
    if (UI.tab === "psx") UI.settings.capPkr = val; else UI.settings.capUsd = val;
    saveUI();
    if (UI.tab === "crypto" && window.CryptoMarket) window.CryptoMarket.recompute($("#sg").value, val, UI.settings.riskPct, UI.settings.maxPerStock);
    else if (UI.tab === "commodities" && window.CommoditiesMarket) window.CommoditiesMarket.recompute($("#sg").value, val, UI.settings.riskPct, UI.settings.maxPerStock);
  }
  if (e.target.id === "sg") {
    const cap = +$("#cap").value || 10000;
    if (UI.tab === "crypto" && window.CryptoMarket) window.CryptoMarket.recompute($("#sg").value, cap, UI.settings.riskPct, UI.settings.maxPerStock);
    else if (UI.tab === "commodities" && window.CommoditiesMarket) window.CommoditiesMarket.recompute($("#sg").value, cap, UI.settings.riskPct, UI.settings.maxPerStock);
  }
});

// Capture-phase listener for Scan / Refresh / Tab buttons so non-PSX tabs route cleanly
document.addEventListener("click", (e) => {
  const t = e.target;
  const tabBtn = t.closest && t.closest(".tab-btn");
  if (tabBtn) {
    UI.tab = tabBtn.dataset.tab;
    UI.acc = null;
    saveUI();
    applyTabUI();
    return;
  }
  if (t.id === "go" && UI.tab !== "psx") {
    e.stopImmediatePropagation();
    const cap = +$("#cap").value || 10000;
    if (UI.tab === "crypto" && window.CryptoMarket) window.CryptoMarket.scan($("#sg").value, cap, UI.settings.riskPct, UI.settings.maxPerStock);
    else if (UI.tab === "commodities" && window.CommoditiesMarket) window.CommoditiesMarket.scan($("#sg").value, cap, UI.settings.riskPct, UI.settings.maxPerStock);
    return;
  }
  if (t.id === "rf" && UI.tab !== "psx") {
    e.stopImmediatePropagation();
    const cap = +$("#cap").value || 10000;
    if (UI.tab === "crypto" && window.CryptoMarket) window.CryptoMarket.refreshLive($("#sg").value, cap, UI.settings.riskPct, UI.settings.maxPerStock);
    else if (UI.tab === "commodities" && window.CommoditiesMarket) window.CommoditiesMarket.refreshLive($("#sg").value, cap, UI.settings.riskPct, UI.settings.maxPerStock);
    return;
  }
}, true);

document.addEventListener("click", (e) => {
  const t = e.target;
  const chip = t.closest && t.closest("[data-chip]");
  if (chip) { UI.chip = chip.dataset.chip; saveUI(); draw(); return; }
  const th = t.closest && t.closest("th.sortable");
  if (th) {
    const k = th.dataset.k;
    if (UI.sortK === k) UI.sortD *= -1; else { UI.sortK = k; UI.sortD = -1; }
    saveUI();
    draw();
    return;
  }
  if (t.id === "view_tgl") {
    UI.view = isCardView() ? "table" : "cards";
    saveUI();
    draw();
    return;
  }
  const cardOrRow = t.closest && t.closest(".mcard[data-s]");
  if (cardOrRow) { details(cardOrRow.dataset.s); return; }
  if (t.id === "drx" || t.id === "dr") { $("#dr").hidden = true; return; }
  if (t.id === "csv") { exportCSV(); return; }
  if (t.id === "mtd") { showMethod(); return; }
  if (t.id === "mex") { $("#me").hidden = true; return; }
  if (t.id === "stg") { showSettings(); return; }
  if (t.id === "smx") { $("#sm").hidden = true; return; }
  if (t.id === "sSave") {
    UI.settings.riskPct = +$("#sRisk").value || 1.5;
    UI.settings.maxPerStock = +$("#sMax").value || 20;
    UI.settings.scale = { maxPct: +$("#scMax").value || 25, tranchePct: +$("#scTr").value || 10, dipPct: +$("#scDip").value || 5, sellPct: +$("#scSell").value || 25, maxLossPct: +$("#scLoss").value || 3 };
    saveUI();
    $("#sm").hidden = true;
    const cap = +$("#cap").value || 10000;
    if (UI.tab === "psx" && typeof compute === "function" && ALL.length) { rows = compute(); }
    else if (UI.tab === "crypto" && window.CryptoMarket) window.CryptoMarket.recompute($("#sg").value, cap, UI.settings.riskPct, UI.settings.maxPerStock);
    else if (UI.tab === "commodities" && window.CommoditiesMarket) window.CommoditiesMarket.recompute($("#sg").value, cap, UI.settings.riskPct, UI.settings.maxPerStock);
    draw();
    return;
  }
});

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") { $("#dr").hidden = true; $("#me").hidden = true; $("#sm").hidden = true; $("#md").hidden = true; }
  if (e.key === "Enter" || e.key === " ") {
    const el = e.target;
    if (el && el.matches && el.matches("[data-s]")) { e.preventDefault(); details(el.dataset.s); }
    else if (el && el.matches && el.matches("th.sortable[data-k]")) {
      e.preventDefault();
      const k = el.dataset.k;
      if (UI.sortK === k) UI.sortD *= -1; else { UI.sortK = k; UI.sortD = -1; }
      saveUI();
      draw();
    }
  }
});
$("#q").addEventListener("input", (e) => { UI.q = e.target.value; saveUI(); draw(); });
setInterval(() => { if (activeRows().length) commandBar(); }, 30e3);
applyTabUI();
