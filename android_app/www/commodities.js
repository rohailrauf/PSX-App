(function (root) {
  "use strict";

  const ENG = root.Engine;
  const SM = 1.5, TM = 2.5, HOLD = 10, IS = 0.5, COST = 0.002, K = 15;
  const COMM_CFG = { minTV: 0, currencyLabel: "USD", SM, TM, HOLD, IS, COST, requireVolume: false, adxMinBrk: 20, adxMinPb: 18 };

  const UNIVERSE = [
    { sym: "GC=F", name: "Gold", cat: "Metals", unit: "oz" },
    { sym: "SI=F", name: "Silver", cat: "Metals", unit: "oz" },
    { sym: "PL=F", name: "Platinum", cat: "Metals", unit: "oz" },
    { sym: "PA=F", name: "Palladium", cat: "Metals", unit: "oz" },
    { sym: "HG=F", name: "Copper", cat: "Metals", unit: "lb" },
    { sym: "CL=F", name: "WTI Crude Oil", cat: "Energy", unit: "bbl" },
    { sym: "BZ=F", name: "Brent Crude Oil", cat: "Energy", unit: "bbl" },
    { sym: "NG=F", name: "Natural Gas", cat: "Energy", unit: "mmBtu" },
    { sym: "RB=F", name: "RBOB Gasoline", cat: "Energy", unit: "gal" },
    { sym: "HO=F", name: "Heating Oil", cat: "Energy", unit: "gal" },
    { sym: "ZW=F", name: "Wheat", cat: "Agriculture", unit: "bu" },
    { sym: "ZC=F", name: "Corn", cat: "Agriculture", unit: "bu" },
    { sym: "ZS=F", name: "Soybeans", cat: "Agriculture", unit: "bu" },
    { sym: "CT=F", name: "Cotton", cat: "Agriculture", unit: "lb" },
    { sym: "SB=F", name: "Sugar #11", cat: "Agriculture", unit: "lb" },
    { sym: "KC=F", name: "Coffee", cat: "Agriculture", unit: "lb" },
    { sym: "CC=F", name: "Cocoa", cat: "Agriculture", unit: "mt" },
  ];

  const state = {
    rows: [],
    regime: null,
    commIdx: null,
    fxUsdPkr: null,
    dxy: null,
    raw: [],
    lastRef: 0,
    busy: false,
    status: "Click Scan now or switch to Commodities tab to load Yahoo Finance futures.",
    diag: [],
    onUpdate: null,
    UNIVERSE,
  };

  const notify = () => { if (typeof state.onUpdate === "function") state.onUpdate(state); };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const dkey = (ms) => {
    const d = new Date(ms);
    return d.getUTCFullYear() + "-" + String(d.getUTCMonth() + 1).padStart(2, "0") + "-" + String(d.getUTCDate()).padStart(2, "0");
  };
  const rd = (x) => (x < 1 ? Math.round(x * 1e4) / 1e4 : Math.round(x * 100) / 100);

  async function fetchYahooChart(sym) {
    const hosts = ["query1.finance.yahoo.com", "query2.finance.yahoo.com"];
    let lastErr;
    for (const host of hosts) {
      for (let attempt = 0; attempt < 3; attempt++) {
        const ctl = new AbortController();
        const to = setTimeout(() => ctl.abort(), 15000);
        try {
          const url = `https://${host}/v8/finance/chart/${encodeURIComponent(sym)}?range=2y&interval=1d`;
          const r = await fetch(url, { signal: ctl.signal, headers: { "User-Agent": "Mozilla/5.0" } });
          if (r.status === 429 && attempt < 2) {
            clearTimeout(to);
            await sleep(1500 * (attempt + 1));
            continue;
          }
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          const j = await r.json();
          const res = j && j.chart && j.chart.result && j.chart.result[0];
          if (!res || !res.timestamp || !res.indicators || !res.indicators.quote || !res.indicators.quote[0]) {
            throw new Error("empty chart payload");
          }
          const ts = res.timestamp;
          const q = res.indicators.quote[0];
          const mp = new Map();
          for (let i = 0; i < ts.length; i++) {
            const cl = q.close[i];
            if (cl == null || !(cl > 0)) continue;
            const d = dkey(ts[i] * 1000);
            mp.set(d, {
              c: cl,
              o: q.open[i] > 0 ? q.open[i] : cl,
              h: q.high[i] > 0 ? q.high[i] : cl,
              l: q.low[i] > 0 ? q.low[i] : cl,
              v: q.volume[i] > 0 ? q.volume[i] : 0,
            });
          }
          const arr = [...mp.entries()].sort((a, b) => a[0].localeCompare(b[0]));
          const meta = res.meta || {};
          return {
            t: arr.map((x) => x[0]),
            o: arr.map((x) => x[1].o),
            h: arr.map((x) => x[1].h),
            l: arr.map((x) => x[1].l),
            c: arr.map((x) => x[1].c),
            v: arr.map((x) => x[1].v),
            livePx: meta.regularMarketPrice > 0 ? meta.regularMarketPrice : arr[arr.length - 1][1].c,
            prevClose: meta.chartPreviousClose > 0 ? meta.chartPreviousClose : (arr.length > 1 ? arr[arr.length - 2][1].c : null),
          };
        } catch (e) {
          lastErr = e;
          break;
        } finally {
          clearTimeout(to);
        }
      }
    }
    throw lastErr || new Error("Yahoo fetch failed");
  }

  function buildCommodityIndex(loaded, dxyData) {
    const cnt = new Map();
    loaded.forEach((s) => s.D.t.forEach((d) => cnt.set(d, (cnt.get(d) || 0) + 1)));
    const need = Math.max(3, Math.floor(loaded.length * 0.5));
    const dates = [...cnt].filter((x) => x[1] >= need).map((x) => x[0]).sort();
    const maps = loaded.map((s) => new Map(s.D.t.map((d, i) => [d, s.D.c[i]])));
    const last = loaded.map(() => null);
    let lvl = 100;
    const L = [];
    dates.forEach((d) => {
      let n = 0, r = 0;
      loaded.forEach((s, j) => {
        const c = maps[j].get(d);
        if (c != null) {
          if (last[j] != null) {
            const x = c / last[j] - 1;
            if (Math.abs(x) < 0.2) { n++; r += x; }
          }
          last[j] = c;
        }
      });
      lvl *= 1 + (n ? r / n : 0);
      L.push(lvl);
    });

    const n = L.length;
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

    const ab50 = loaded.filter((s) => { const m = ENG.smaA(s.D.c, 50); const x = m[s.D.c.length - 1]; return x && s.D.c[s.D.c.length - 1] > x; }).length;
    const ab200 = loaded.filter((s) => { const m = ENG.smaA(s.D.c, 200); const x = m[s.D.c.length - 1]; return x && s.D.c[s.D.c.length - 1] > x; }).length;

    let dxyInfo = null;
    if (dxyData && dxyData.c.length >= 50) {
      const dc = dxyData.c, dn = dc.length;
      const dxy50 = ENG.mean(dc.slice(-50));
      dxyInfo = {
        px: dxyData.livePx || dc[dn - 1],
        above50: (dxyData.livePx || dc[dn - 1]) > dxy50,
        chg20d: (dc[dn - 1] / dc[dn - 21] - 1) * 100,
      };
    }

    return {
      dates, L, R, reg,
      rmap: new Map(dates.map((d, i) => [d, R[i]])),
      state: reg.get(dates[n - 1]) || "NEUTRAL",
      r20: n > 21 ? L[n - 1] / L[n - 21] - 1 : 0,
      r63: n > 64 ? L[n - 1] / L[n - 64] - 1 : 0,
      breadth50: ab50 / (loaded.length || 1),
      breadth200: ab200 / (loaded.length || 1),
      dxy: dxyInfo,
      dr: dr[n - 1],
      regMean: { BULL: ENG.mean(rm.BULL), NEUTRAL: ENG.mean(rm.NEUTRAL), WEAK: ENG.mean(rm.WEAK) },
    };
  }

  function levelsComm(P, px, prim, last) {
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

    const ixState = state.commIdx ? state.commIdx.state : "NEUTRAL";
    const rgMean = (state.commIdx && state.commIdx.regMean[ixState]) || 0;

    const SCEN = [
      ["History repeats", "Past setup win rate (WEAK-filtered, shrunk toward pool)", 0.30],
      ["Random walk", "Neutral drift with historical daily volatility & intraday wicks", 0.15],
      ["Momentum continues", "Recent 20-day drift continues at half strength", 0.20],
      ["Macro-led", "Commodity follows broad commodity index regime drift × beta", 0.20],
      ["Mean reversion", "Pullback toward 20-day Bollinger middle band", 0.15],
    ];

    const out = state.raw.map((a) => {
      const P = a.P, i = P.n - 1, last = P.c[i];
      const px = a.livePx > 0 ? a.livePx : last;
      const pc = (k) => (i - k >= 0 ? last / P.c[i - k] - 1 : 0);
      const prim = a.today || (a.todayI ? "IDAY" : null);
      const st = prim ? ENG.shrinkStats(a.bt[prim], pool[prim], true, K) : ENG.shrinkStats([...a.bt.BRK, ...a.bt.PB], [...pool.BRK, ...pool.PB], true, K);

      const r20 = pc(20) / 20, mid = P.s20[i], beta = ENG.clamp(a.beta ?? 1, 0.3, 1.5);
      const mcOpts = { SM, TM, HOLD, COST, NP: 600 };
      const s = [
        { win: st.wr, ev: st.ev, drop: 0 },
        ENG.simulateMC(P, a.sym, px, () => 0, mcOpts),
        ENG.simulateMC(P, a.sym, px, () => ENG.clamp(0.5 * r20, -0.015, 0.015), mcOpts),
        ENG.simulateMC(P, a.sym, px, () => ENG.clamp(beta * rgMean, -0.015, 0.015), mcOpts),
        ENG.simulateMC(P, a.sym, px, (p) => ENG.clamp(0.08 * (mid - p) / p, -0.015, 0.015), mcOpts),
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
      const rs = pc(63) - (state.commIdx ? state.commIdx.r63 : 0);

      const edgeOK = prim && (prim === "IDAY" ? st.ev > 0.05 && st.n >= 20 && pw >= 0.5 : pw >= T.p && ev > T.e && st.n >= T.n);
      let call = "–", size = 0;
      if (edgeOK) {
        if (a.dq && (!a.dq.ok || a.dq.stale)) {
          call = "BLOCKED: stale data";
        } else {
          size = ixState === "BULL" ? 1 : ixState === "NEUTRAL" ? 0.7 : 0.4;
          call = ixState === "WEAK" ? "BUY (macro weak)" : ixState === "NEUTRAL" ? "BUY (reduced)" : "BUY";
        }
      }
      if (/^BUY/.test(call) && sc.s[4].win < 0.4) { call = "WATCH: conflicting scenarios"; size = 0; }
      if (call === "–" && prim) call = "WATCH: weak edge";

      const lvl = levelsComm(P, px, prim, last);
      const why = []; let wk = 0;
      const addW = (pts, txt) => { wk += pts; why.push(txt); };
      if (px < P.s50[i]) addW(2, "price below 50-day SMA");
      if (px < P.s20[i]) addW(1, "price below 20-day SMA");
      if (P.s20[i] < P.s50[i]) addW(1, "20-day SMA below 50-day SMA");
      const chand = P.h22[i] - 3 * P.atr[i];
      if (px < chand) addW(2, "price below chandelier trailing stop");
      if (a.bear) addW(3, "breakdown below 20-day low");
      if (P.rsi[i] < 40) addW(1, "RSI(14) below 40");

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
          text: `BUY up to ${bp}% ($${Math.round(amt).toLocaleString()}): ${units.toFixed(2)} ${a.unit} at $${lvl.lo}–$${lvl.hi}. Stop $${lvl.stop} risks $${Math.round(rk).toLocaleString()} (${((rk / capUsd) * 100).toFixed(2)}%). Target $${lvl.target}.`,
        };
      } else if (/WATCH/.test(call)) {
        plan = { short: "WAIT", tone: "", text: lvl.kind === "watch" ? `Wait for close > $${lvl.brk.lo} or pullback $${lvl.pb.lo}–$${lvl.pb.hi}.` : "Wait for setup alignment." };
      }

      const dayChg = a.prevClose ? (px / a.prevClose - 1) * 100 : (last / P.c[i - 1] - 1) * 100;
      const pkrTola = a.sym === "GC=F" && state.fxUsdPkr ? Math.round(px * 0.375 * state.fxUsdPkr) : null;

      return {
        sym: a.sym, name: a.name, sector: a.cat, unit: a.unit, a, lvl,
        vr: P.va[i] > 0 ? P.v[i] / P.va[i] : null,
        tv: P.va[i] > 0 ? P.va[i] : null,
        dq: a.dq,
        price: px, last, day: dayChg,
        r1: pc(21), r3: pc(63), r6: pc(126),
        rsi: P.rsi[i], adx: P.adx[i], pdi: P.pdi[i], mdi: P.mdi[i],
        s20: P.s20[i], s50: P.s50[i], s200: P.s200[i], atr: P.atr[i],
        bbl: P.bbl[i], bbm: P.s20[i], bbu: P.bbu[i],
        corr: a.corr, beta: a.beta, rs,
        type: a.today ? (a.todayI ? "SWING+INTRA" : "SWING") : a.todayI ? "INTRADAY" : "–",
        prim, n: st.n, wr: pw, ev, drop: sc.drop, sc: { ...sc, labels: SCEN }, st,
        call, buyish, size, plan, chand, weak: wk, whyWeak: why,
        pkrTola, star: buyish && size > 0,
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
    state.status = "Loading Yahoo Finance commodities & macro benchmarks (DXY, USD/PKR)…";
    notify();

    try {
      let dxyData = null;
      const [dxyRes, fxRes] = await Promise.allSettled([fetchYahooChart("DX-Y.NYB"), fetchYahooChart("PKR=X")]);
      if (dxyRes.status === "fulfilled") dxyData = dxyRes.value;
      else state.diag.push(`DXY failed: ${dxyRes.reason.message}`);
      if (fxRes.status === "fulfilled") state.fxUsdPkr = fxRes.value.livePx;
      else state.diag.push(`USD/PKR failed: ${fxRes.reason.message}`);

      const q = UNIVERSE.slice();
      const loaded = [];
      let done = 0;
      await Promise.all([0, 1].map(async () => {
        while (q.length) {
          const item = q.shift();
          try {
            const D = await fetchYahooChart(item.sym);
            loaded.push({ ...item, D });
          } catch (e) {
            state.diag.push(`${item.sym} (${item.name}) failed: ${e.message}`);
          }
          state.status = `Loaded ${++done}/${UNIVERSE.length} commodities…`;
          notify();
          await sleep(350);
        }
      }));

      if (loaded.length < 3) throw new Error("Too few commodities loaded from Yahoo Finance");
      state.commIdx = buildCommodityIndex(loaded, dxyData);
      state.dxy = state.commIdx.dxy;

      state.raw = [];
      loaded.forEach((item) => {
        try {
          const dq = ENG.dataQualityCheck(item.D, { minBars: 220, maxStaleDays: 10, checkVolume: false });
          if (item.D.c.length < 220) return;
          const P = ENG.prepSeries(item.D, state.commIdx.reg);
          const n = P.n, sr = [], xr = [];
          for (let i = Math.max(1, n - 120); i < n; i++) {
            const r = state.commIdx.rmap.get(P.t[i]);
            if (r != null) { sr.push(P.c[i] / P.c[i - 1] - 1); xr.push(r); }
          }
          const ms = ENG.mean(sr), mx = ENG.mean(xr);
          let cv = 0, vx = 0, vs = 0;
          sr.forEach((s, i) => { cv += (s - ms) * (xr[i] - mx); vx += (xr[i] - mx) ** 2; vs += (s - ms) ** 2; });

          state.raw.push({
            sym: item.sym,
            name: item.name,
            cat: item.cat,
            unit: item.unit,
            livePx: item.D.livePx,
            prevClose: item.D.prevClose,
            dq,
            P,
            bt: ENG.backtestGeneric(P, COMM_CFG),
            today: ENG.setup(P, n - 1, COMM_CFG),
            todayI: ENG.iday(P, n - 1, COMM_CFG),
            bear: ENG.bearish(P, n - 1, COMM_CFG),
            corr: vx && vs ? cv / Math.sqrt(vx * vs) : null,
            beta: vx ? cv / vx : null,
          });
        } catch (e) {
          state.diag.push(`analyse ${item.sym}: ${e.message}`);
        }
      });

      state.rows = computeRows(filterMode, capUsd, riskPct, maxPct);
      state.lastRef = Date.now();
      state.status = `Updated ${new Date().toLocaleTimeString()} · ${state.rows.length} commodities · Macro: ${state.commIdx.state}${state.fxUsdPkr ? ` · USD/PKR ${state.fxUsdPkr.toFixed(1)}` : ""} · ${state.rows.filter((r) => r.star).length} BUY calls`;
    } catch (e) {
      state.status = `Commodities scan failed: ${e.message}`;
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
  state.refreshLive = scan;
  state.recompute = recompute;
  root.CommoditiesMarket = state;
})(typeof window !== "undefined" ? window : globalThis);
