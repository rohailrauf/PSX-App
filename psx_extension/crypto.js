(function (root) {
  "use strict";

  const ENG = root.Engine;
  const SM = 1.5, TM = 2.5, HOLD = 10, IS = 0.5, COST = 0.0015, K = 15, MINTV = 5e6;
  const CRYPTO_CFG = { minTV: MINTV, currencyLabel: "USD", SM, TM, HOLD, IS, COST, requireVolume: true, adxMinBrk: 20, adxMinPb: 18 };
  const DOM_LS = "crypto_dom_hist";

  const DEFAULT_UNIVERSE = [
    { sym: "BTCUSDT", base: "BTC", cat: "Layer 1" },
    { sym: "ETHUSDT", base: "ETH", cat: "Layer 1" },
    { sym: "SOLUSDT", base: "SOL", cat: "Layer 1" },
    { sym: "BNBUSDT", base: "BNB", cat: "Layer 1" },
    { sym: "AVAXUSDT", base: "AVAX", cat: "Layer 1" },
    { sym: "ADAUSDT", base: "ADA", cat: "Layer 1" },
    { sym: "SUIUSDT", base: "SUI", cat: "Layer 1" },
    { sym: "TONUSDT", base: "TON", cat: "Layer 1" },
    { sym: "DOTUSDT", base: "DOT", cat: "Layer 1" },
    { sym: "NEARUSDT", base: "NEAR", cat: "Layer 1" },
    { sym: "APTUSDT", base: "APT", cat: "Layer 1" },
    { sym: "ATOMUSDT", base: "ATOM", cat: "Layer 1" },
    { sym: "LINKUSDT", base: "LINK", cat: "DeFi" },
    { sym: "UNIUSDT", base: "UNI", cat: "DeFi" },
    { sym: "ARBUSDT", base: "ARB", cat: "Layer 2" },
    { sym: "OPUSDT", base: "OP", cat: "Layer 2" },
    { sym: "INJUSDT", base: "INJ", cat: "DeFi" },
    { sym: "XRPUSDT", base: "XRP", cat: "Payments" },
    { sym: "LTCUSDT", base: "LTC", cat: "Payments" },
    { sym: "BCHUSDT", base: "BCH", cat: "Payments" },
    { sym: "TAOUSDT", base: "TAO", cat: "AI" },
    { sym: "FETUSDT", base: "FET", cat: "AI" },
    { sym: "RENDERUSDT", base: "RENDER", cat: "AI" },
    { sym: "DOGEUSDT", base: "DOGE", cat: "Meme" },
    { sym: "PEPEUSDT", base: "PEPE", cat: "Meme" },
  ];

  const state = {
    rows: [],
    regime: null,
    btcIdx: null,
    raw: [],
    live: {},
    funding: {},
    lastRef: 0,
    busy: false,
    status: "Click Scan now or switch to Crypto tab to load Binance data.",
    diag: [],
    onUpdate: null,
    DEFAULT_UNIVERSE,
  };

  const notify = () => { if (typeof state.onUpdate === "function") state.onUpdate(state); };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const dkey = (ms) => {
    const d = new Date(ms);
    return d.getUTCFullYear() + "-" + String(d.getUTCMonth() + 1).padStart(2, "0") + "-" + String(d.getUTCDate()).padStart(2, "0");
  };
  const rd = (x) => (x < 0.01 ? Number(x.toPrecision(4)) : x < 1 ? Math.round(x * 1e4) / 1e4 : Math.round(x * 100) / 100);

  async function fetchJson(url, timeoutMs = 15000) {
    const ctl = new AbortController();
    const to = setTimeout(() => ctl.abort(), timeoutMs);
    try {
      const r = await fetch(url, { signal: ctl.signal });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return await r.json();
    } finally {
      clearTimeout(to);
    }
  }

  async function fetchKlines(sym) {
    const data = await fetchJson(`https://api.binance.com/api/v3/klines?symbol=${sym}&interval=1d&limit=400`);
    if (!Array.isArray(data) || data.length < 30) throw new Error("insufficient klines");
    // Drop the still-open current UTC day candle? Keep completed + latest live close in last bar,
    // or use all bars since Binance returns up to current day.
    const t = [], o = [], h = [], l = [], c = [], v = [];
    data.forEach((k) => {
      const cl = +k[4];
      if (cl > 0) {
        t.push(dkey(+k[0]));
        o.push(+k[1]);
        h.push(+k[2]);
        l.push(+k[3]);
        c.push(cl);
        v.push(+k[5]);
      }
    });
    return { t, o, h, l, c, v };
  }

  async function fetchTickers() {
    const map = {};
    try {
      const list = await fetchJson("https://api.binance.com/api/v3/ticker/24hr");
      const wanted = new Set(DEFAULT_UNIVERSE.map((u) => u.sym));
      list.forEach((x) => {
        if (wanted.has(x.symbol)) {
          map[x.symbol] = {
            px: +x.lastPrice,
            chg: +x.priceChangePercent,
            qvol: +x.quoteVolume,
          };
        }
      });
      state.diag.push(`Binance 24h tickers: ${Object.keys(map).length} pairs`);
    } catch (e) {
      state.diag.push(`Binance 24h tickers failed: ${e.message}`);
    }
    return map;
  }

  async function fetchFunding() {
    const map = {};
    try {
      const list = await fetchJson("https://fapi.binance.com/fapi/v1/premiumIndex");
      const wanted = new Set(DEFAULT_UNIVERSE.map((u) => u.sym));
      list.forEach((x) => {
        if (wanted.has(x.symbol) && x.lastFundingRate != null) {
          const val = +x.lastFundingRate;
          if (Number.isFinite(val)) map[x.symbol] = val;
        }
      });
      state.diag.push(`Binance funding rates: ${Object.keys(map).length} perps`);
    } catch (e) {
      state.diag.push(`Binance funding unavailable: ${e.message}`);
    }
    return map;
  }

  async function updateDominanceHistory() {
    let hist = [];
    try { hist = JSON.parse(localStorage.getItem(DOM_LS) || "[]"); } catch (e) { hist = []; }
    if (!Array.isArray(hist)) hist = [];
    const today = dkey(Date.now());
    const last = hist[hist.length - 1];
    if (!last || last.d !== today) {
      try {
        const g = await fetchJson("https://api.coingecko.com/api/v3/global");
        const dom = g && g.data && g.data.market_cap_percentage && g.data.market_cap_percentage.btc;
        if (Number.isFinite(dom) && dom > 0 && dom <= 100) {
          hist.push({ d: today, v: dom });
          if (hist.length > 180) hist = hist.slice(-180);
          try { localStorage.setItem(DOM_LS, JSON.stringify(hist)); } catch (e) {}
          state.diag.push(`CoinGecko BTC.D: ${dom.toFixed(2)}% (${hist.length}d cached)`);
        }
      } catch (e) {
        state.diag.push(`CoinGecko global unavailable: ${e.message}`);
      }
    } else {
      state.diag.push(`CoinGecko BTC.D cached today: ${last.v.toFixed(2)}% (${hist.length}d)`);
    }
    return hist.map((x) => x.v);
  }

  function buildBtcIndex(D) {
    const n = D.c.length, L = D.c, dates = D.t;
    const R = L.map((x, i) => (i ? x / L[i - 1] - 1 : 0));
    const d50 = ENG.smaA(L, 50), d200 = ENG.smaA(L, 200), dr = ENG.wilderRsi(L, 14);
    const reg = new Map();
    dates.forEach((d, i) => {
      if (d50[i] == null || d200[i] == null || dr[i] == null) { reg.set(d, "NEUTRAL"); return; }
      const pts = (L[i] > d50[i] ? 1 : 0) + (d50[i] > d200[i] ? 1 : 0) + (L[i] > d200[i] ? 1 : 0) + (dr[i] > 50 ? 1 : 0);
      reg.set(d, pts >= 3 ? "BULL" : pts === 2 ? "NEUTRAL" : "WEAK");
    });
    const rm = { BULL: [], NEUTRAL: [], WEAK: [] };
    dates.forEach((d, i) => { if (i > 0) rm[reg.get(dates[i - 1])].push(R[i]); });
    return {
      dates, L, R, reg,
      rmap: new Map(dates.map((d, i) => [d, R[i]])),
      r20: n > 21 ? L[n - 1] / L[n - 21] - 1 : 0,
      r63: n > 64 ? L[n - 1] / L[n - 64] - 1 : 0,
      regMean: { BULL: ENG.mean(rm.BULL), NEUTRAL: ENG.mean(rm.NEUTRAL), WEAK: ENG.mean(rm.WEAK) },
    };
  }

  function levelsCrypto(P, px, prim, last) {
    const i = P.n - 1, at = P.atr[i], up = P.c[i] > P.s50[i] && P.s50[i] > P.s200[i];
    let lo, hi, sm = SM, tm = TM, kind, note = "";
    const mk = () => { const E = rd((lo + hi) / 2); return { kind, note, lo: rd(lo), hi: rd(hi), E, stop: rd(E - sm * at), target: rd(E + tm * at) }; };
    if (prim === "BRK") { lo = last; hi = last + 0.25 * at; kind = "Breakout candle completed: enter inside zone"; if (px > hi + 0.25 * at) note = "Price ran above zone: wait for pullback."; return mk(); }
    if (prim === "PB") { lo = last - 0.25 * at; hi = last + 0.1 * at; kind = "Pullback bounce confirmed: enter inside zone"; if (px > hi + 0.5 * at) note = "Price above zone: wait for dip."; return mk(); }
    if (prim === "IDAY") { lo = last; hi = last + 0.25 * at; sm = tm = IS; kind = "Intraday momentum candidate (½ ATR stop/target)"; return mk(); }
    if (!up) return { kind: "No buy zone: price is not in a long uptrend (needs price > 50DMA > 200DMA)" };
    lo = P.s20[i]; hi = P.s20[i] + 0.5 * at; let st = "dip";
    if (px <= hi) { if (px >= P.s50[i]) { st = "bounce"; lo = px - 0.25 * at; hi = px + 0.1 * at; } else { st = "below50"; lo = P.s50[i]; hi = P.s50[i] + 0.25 * at; } }
    const pb = mk(); pb.state = st; pb.s50 = rd(P.s50[i]);
    lo = P.hh[i]; hi = P.hh[i] + 0.25 * at; const br = mk();
    return { kind: "watch", brk: br, pb, note: "Wait for breakout or pullback trigger." };
  }

  function computeRows(filterMode = "balanced", capUsd = 10000, riskPct = 1.5, maxPct = 20) {
    const thMap = { strict: { p: 0.5, e: 0.1, n: 15 }, balanced: { p: 0.46, e: 0.05, n: 12 }, aggressive: { p: 0.42, e: 0, n: 10 } };
    const T = thMap[filterMode] || thMap.balanced;
    const pool = { BRK: [], PB: [], IDAY: [] };
    state.raw.forEach((a) => { for (const k in pool) pool[k].push(...a.bt[k]); });

    const zone = state.regime ? state.regime.composite.zone : "UNKNOWN";
    const btcRegState = zone === "RISK_ON" ? "BULL" : zone === "RISK_OFF" ? "WEAK" : "NEUTRAL";
    const rgMean = (state.btcIdx && state.btcIdx.regMean[btcRegState]) || 0;

    const SCEN = [
      ["History repeats", "Past setup win rate (WEAK-filtered, shrunk toward pool)", 0.30],
      ["Random walk", "Neutral drift with historical daily volatility & intraday wicks", 0.15],
      ["Momentum continues", "Recent 20-day drift continues at half strength", 0.20],
      ["BTC-led", "Asset follows BTC regime drift × beta", 0.20],
      ["Mean reversion", "Pullback toward 20-day Bollinger middle band", 0.15],
    ];

    const out = state.raw.map((a) => {
      const P = a.P, i = P.n - 1, last = P.c[i];
      const lv = state.live[a.sym];
      const px = lv && lv.px > 0 ? lv.px : last;
      const pc = (k) => (i - k >= 0 ? last / P.c[i - k] - 1 : 0);
      const prim = a.today || (a.todayI ? "IDAY" : null);
      const st = prim ? ENG.shrinkStats(a.bt[prim], pool[prim], true, K) : ENG.shrinkStats([...a.bt.BRK, ...a.bt.PB], [...pool.BRK, ...pool.PB], true, K);

      const r20 = pc(20) / 20, mid = P.s20[i], beta = ENG.clamp(a.beta ?? 1, 0.3, 1.5);
      const mcOpts = { SM, TM, HOLD, COST, NP: 600 };
      const s = [
        { win: st.wr, ev: st.ev, drop: 0 },
        ENG.simulateMC(P, a.sym, px, () => 0, mcOpts),
        ENG.simulateMC(P, a.sym, px, () => ENG.clamp(0.5 * r20, -0.02, 0.02), mcOpts),
        ENG.simulateMC(P, a.sym, px, () => ENG.clamp(beta * rgMean, -0.02, 0.02), mcOpts),
        ENG.simulateMC(P, a.sym, px, (p) => ENG.clamp(0.08 * (mid - p) / p, -0.02, 0.02), mcOpts),
      ];
      const w = SCEN.map((x) => x[2]);
      const sc = {
        s,
        win: s.reduce((t, x, k) => t + x.win * w[k], 0),
        ev: s.reduce((t, x, k) => t + x.ev * w[k], 0),
        drop: s.slice(1).reduce((t, x) => t + x.drop, 0) / 4,
      };
      const pw = prim === "IDAY" ? st.wr : sc.win;
      const ev = prim === "IDAY" ? st.ev : sc.ev;
      const rs = pc(63) - (state.btcIdx ? state.btcIdx.r63 : 0);
      const fund = state.funding[a.sym] ?? null;

      const edgeOK = prim && (prim === "IDAY" ? st.ev > 0.05 && st.n >= 20 && pw >= 0.5 : pw >= T.p && ev > T.e && st.n >= T.n);
      let call = "–", size = 0;
      if (edgeOK) {
        if (a.dq && (!a.dq.ok || a.dq.stale)) {
          call = "BLOCKED: stale/illiquid";
        } else {
          size = zone === "RISK_ON" ? 1 : zone === "RISK_OFF" ? 0.4 : 0.7;
          call = zone === "RISK_OFF" ? "BUY (regime weak)" : zone === "NEUTRAL" ? "BUY (reduced)" : "BUY";
          if (fund != null && fund > 0.0005) { call = "BUY (crowded longs)"; size *= 0.7; }
        }
      }
      if (/^BUY/.test(call) && sc.s[4].win < 0.4) { call = "WATCH: conflicting scenarios"; size = 0; }
      if (call === "–" && prim) call = "WATCH: weak edge";

      const lvl = levelsCrypto(P, px, prim, last);
      const tv = lv && lv.qvol ? lv.qvol / 1e6 : (P.va[i] ? (P.va[i] * P.c[i]) / 1e6 : null);

      const why = []; let wk = 0;
      const addW = (pts, txt) => { wk += pts; why.push(txt); };
      if (px < P.s50[i]) addW(2, "price below 50-day SMA");
      if (px < P.s20[i]) addW(1, "price below 20-day SMA");
      if (P.s20[i] < P.s50[i]) addW(1, "20-day SMA below 50-day SMA");
      const chand = P.h22[i] - 3 * P.atr[i];
      if (px < chand) addW(2, "price below chandelier trailing stop");
      if (a.bear) addW(3, "breakdown below 20-day low on heavy volume");
      if (P.rsi[i] < 40) addW(1, "RSI(14) below 40");
      if (fund != null && fund > 0.0006) addW(1, `euphoric 8h funding (${(fund * 100).toFixed(3)}%)`);

      if (a.bear) call = "AVOID: breakdown";
      else if (call === "–" && px > P.s50[i] && P.s50[i] > P.s200[i]) call = "WATCH: wait for trigger";

      const buyish = /^BUY/.test(call);
      const bp = size >= 1 ? 20 : size >= 0.6 ? 15 : size > 0 ? 10 : 0;
      let plan = { short: "–", tone: "", text: "No setup. Wait for a valid breakout or pullback." };
      if (buyish && bp && lvl.E && lvl.E > lvl.stop) {
        const byRisk = (capUsd * (riskPct / 100)) / (lvl.E - lvl.stop);
        const byCap = (capUsd * (bp / 100)) / lvl.E;
        const units = Math.max(0, Math.min(byRisk, byCap));
        const amt = units * lvl.E;
        const rk = units * (lvl.E - lvl.stop);
        plan = {
          short: `BUY ${bp}%`,
          tone: "up",
          text: `BUY up to ${bp}% ($${Math.round(amt).toLocaleString()}): ${units < 1 ? units.toFixed(4) : units.toFixed(2)} ${a.base} at $${lvl.lo}–$${lvl.hi}. Stop $${lvl.stop} risks $${Math.round(rk).toLocaleString()} (${((rk / capUsd) * 100).toFixed(2)}%). Target $${lvl.target}.`,
        };
      } else if (/WATCH/.test(call)) {
        plan = { short: "WAIT", tone: "", text: lvl.kind === "watch" ? `Wait for close > $${lvl.brk.lo} or pullback $${lvl.pb.lo}–$${lvl.pb.hi}.` : "Wait for setup alignment." };
      }

      return {
        sym: a.sym, base: a.base, sector: a.cat, a, lvl,
        vr: P.va[i] ? P.v[i] / P.va[i] : null,
        tv, mc: tv, dq: a.dq,
        price: px, last,
        day: lv && lv.chg != null ? lv.chg : (last / P.c[i - 1] - 1) * 100,
        r1: pc(21), r3: pc(63), r6: pc(126),
        rsi: P.rsi[i], adx: P.adx[i], pdi: P.pdi[i], mdi: P.mdi[i],
        s20: P.s20[i], s50: P.s50[i], s200: P.s200[i], atr: P.atr[i],
        bbl: P.bbl[i], bbm: P.s20[i], bbu: P.bbu[i],
        corr: a.corr, beta: a.beta, rs,
        type: a.today ? (a.todayI ? "SWING+INTRA" : "SWING") : a.todayI ? "INTRADAY" : "–",
        prim, n: st.n, wr: pw, ev, drop: sc.drop, sc: { ...sc, labels: SCEN }, st,
        call, buyish, size, plan, chand, weak: wk, whyWeak: why,
        funding: fund, star: buyish && size > 0,
      };
    });

    const m = out.map((r) => 0.2 * r.r1 + 0.4 * r.r3 + 0.4 * r.r6);
    const pctRank = (arr, x) => arr.filter((y) => y <= x).length / (arr.length || 1);
    out.forEach((r, k) => {
      const adxPts = r.adx >= 25 ? 5 : r.adx >= 18 ? 2.5 : 0;
      r.score = Math.round(
        20 * pctRank(m, m[k]) +
        (r.price > r.s50 ? 7.5 : 0) +
        (r.price > r.s200 ? 7.5 : 0) +
        30 * ENG.clamp((r.ev + 0.3) / 0.9, 0, 1) +
        (r.prim ? 10 : 0) +
        (r.rsi >= 45 && r.rsi <= 70 ? 5 : 0) +
        adxPts +
        15 * ENG.clamp((r.rs + 0.05) / 0.2, 0, 1)
      );
      r.mom = r.price > r.s50 && r.r3 > 0 && r.score >= 55;
    });
    return out;
  }

  async function scan(filterMode = "balanced", capUsd = 10000, riskPct = 1.5, maxPct = 20) {
    if (state.busy) return;
    state.busy = true;
    state.diag = [];
    state.status = "Loading Binance daily candles, 24h tickers, funding & BTC dominance…";
    notify();

    try {
      const [tickers, funding, domSeries] = await Promise.all([
        fetchTickers(),
        fetchFunding(),
        updateDominanceHistory(),
      ]);
      state.live = tickers;
      state.funding = funding;

      const q = DEFAULT_UNIVERSE.slice();
      const loaded = [];
      let done = 0;
      await Promise.all([0, 1, 2, 3].map(async () => {
        while (q.length) {
          const item = q.shift();
          try {
            const D = await fetchKlines(item.sym);
            loaded.push({ ...item, D });
          } catch (e) {
            state.diag.push(`${item.sym} klines failed: ${e.message}`);
          }
          state.status = `Loaded ${++done}/${DEFAULT_UNIVERSE.length} crypto pairs…`;
          notify();
          await sleep(80);
        }
      }));

      const btcItem = loaded.find((x) => x.base === "BTC");
      if (!btcItem) throw new Error("BTCUSDT failed to load from Binance");
      state.btcIdx = buildBtcIndex(btcItem.D);

      const seriesMap = {};
      loaded.forEach((x) => { seriesMap[x.base] = x.D.c; });
      state.regime = ENG.computeCryptoRegime({
        series: seriesMap,
        dominance_series: domSeries,
        funding,
      });

      state.raw = [];
      loaded.forEach((item) => {
        try {
          const dq = ENG.dataQualityCheck(item.D, { minBars: 220, maxStaleDays: 3, checkVolume: true });
          if (item.D.c.length < 220) return;
          const P = ENG.prepSeries(item.D, state.btcIdx.reg);
          const n = P.n, sr = [], xr = [];
          for (let i = Math.max(1, n - 120); i < n; i++) {
            const r = state.btcIdx.rmap.get(P.t[i]);
            if (r != null) { sr.push(P.c[i] / P.c[i - 1] - 1); xr.push(r); }
          }
          const ms = ENG.mean(sr), mx = ENG.mean(xr);
          let cv = 0, vx = 0, vs = 0;
          sr.forEach((s, i) => { cv += (s - ms) * (xr[i] - mx); vx += (xr[i] - mx) ** 2; vs += (s - ms) ** 2; });

          state.raw.push({
            sym: item.sym,
            base: item.base,
            cat: item.cat,
            dq,
            P,
            bt: ENG.backtestGeneric(P, CRYPTO_CFG),
            today: ENG.setup(P, n - 1, CRYPTO_CFG),
            todayI: ENG.iday(P, n - 1, CRYPTO_CFG),
            bear: ENG.bearish(P, n - 1, CRYPTO_CFG),
            corr: vx && vs ? cv / Math.sqrt(vx * vs) : null,
            beta: vx ? cv / vx : null,
          });
        } catch (e) {
          state.diag.push(`analyse ${item.sym}: ${e.message}`);
        }
      });

      state.rows = computeRows(filterMode, capUsd, riskPct, maxPct);
      state.lastRef = Date.now();
      const comp = state.regime.composite;
      state.status = `Updated ${new Date().toLocaleTimeString()} · ${state.rows.length} pairs · Regime: ${comp.zone} (${comp.score != null ? comp.score.toFixed(1) : "–"}/100) · ${state.rows.filter((r) => r.star).length} BUY calls`;
    } catch (e) {
      state.status = `Crypto scan failed: ${e.message}`;
    } finally {
      state.busy = false;
      notify();
    }
  }

  async function refreshLive(filterMode = "balanced", capUsd = 10000, riskPct = 1.5, maxPct = 20) {
    if (state.busy || !state.raw.length) return;
    state.busy = true;
    try {
      const [tickers, funding] = await Promise.all([fetchTickers(), fetchFunding()]);
      state.live = tickers;
      state.funding = funding;
      state.rows = computeRows(filterMode, capUsd, riskPct, maxPct);
      state.lastRef = Date.now();
      state.status = `Crypto prices refreshed ${new Date().toLocaleTimeString()} · ${Object.keys(tickers).length} pairs`;
    } catch (e) {
      state.status = `Crypto refresh failed: ${e.message}`;
    } finally {
      state.busy = false;
      notify();
    }
  }

  function recompute(filterMode, capUsd, riskPct, maxPct) {
    if (!state.raw.length) return;
    state.rows = computeRows(filterMode, capUsd, riskPct, maxPct);
    notify();
  }

  state.scan = scan;
  state.refreshLive = refreshLive;
  state.recompute = recompute;
  root.CryptoMarket = state;
})(typeof window !== "undefined" ? window : globalThis);
