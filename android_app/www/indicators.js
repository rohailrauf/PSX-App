(function (root) {
  "use strict";

  const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
  const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);
  const sum = (a, f) => a.reduce((x, y) => x + f(y), 0);

  function smaA(a, k) {
    const n = a.length, o = Array(n).fill(null);
    if (k <= 0 || n < k) return o;
    let s = 0;
    for (let i = 0; i < n; i++) {
      s += a[i];
      if (i >= k) s -= a[i - k];
      if (i >= k - 1) o[i] = s / k;
    }
    return o;
  }

  function emaA(a, k) {
    const n = a.length, o = Array(n).fill(null);
    if (k <= 0 || n < k) return o;
    const m = 2 / (k + 1);
    let e = 0;
    for (let i = 0; i < k; i++) e += a[i];
    e /= k;
    o[k - 1] = e;
    for (let i = k; i < n; i++) {
      e = a[i] * m + e * (1 - m);
      o[i] = e;
    }
    return o;
  }

  /** True Wilder's smoothed RSI. */
  function wilderRsi(c, period = 14) {
    const n = c.length, o = Array(n).fill(null);
    if (n <= period) return o;
    let g = 0, l = 0;
    for (let i = 1; i <= period; i++) {
      const d = c[i] - c[i - 1];
      if (d > 0) g += d;
      else l -= d;
    }
    let avgG = g / period;
    let avgL = l / period;
    o[period] = avgL === 0 ? (avgG === 0 ? 50 : 100) : 100 - 100 / (1 + avgG / avgL);
    for (let i = period + 1; i < n; i++) {
      const d = c[i] - c[i - 1];
      const cg = d > 0 ? d : 0;
      const cl = d < 0 ? -d : 0;
      avgG = (avgG * (period - 1) + cg) / period;
      avgL = (avgL * (period - 1) + cl) / period;
      o[i] = avgL === 0 ? (avgG === 0 ? 50 : 100) : 100 - 100 / (1 + avgG / avgL);
    }
    return o;
  }

  function trueRangeArr(h, l, c) {
    const n = c.length, tr = Array(n).fill(0);
    for (let i = 0; i < n; i++) {
      tr[i] = i === 0
        ? h[i] - l[i]
        : Math.max(h[i] - l[i], Math.abs(h[i] - c[i - 1]), Math.abs(l[i] - c[i - 1]));
    }
    return tr;
  }

  /** True Wilder's RMA of True Range. */
  function wilderAtr(h, l, c, period = 14) {
    const n = c.length, o = Array(n).fill(null);
    if (n <= period) return o;
    const tr = trueRangeArr(h, l, c);
    let s = 0;
    for (let i = 1; i <= period; i++) s += tr[i];
    let atr = s / period;
    o[period] = atr;
    for (let i = period + 1; i < n; i++) {
      atr = (atr * (period - 1) + tr[i]) / period;
      o[i] = atr;
    }
    return o;
  }

  /** True Wilder's ADX, +DI, -DI. */
  function wilderAdx(h, l, c, period = 14) {
    const n = c.length;
    const adx = Array(n).fill(null);
    const pdi = Array(n).fill(null);
    const mdi = Array(n).fill(null);
    if (n < period * 2 + 1) return { adx, pdi, mdi };

    const tr = trueRangeArr(h, l, c);
    const dmP = Array(n).fill(0);
    const dmM = Array(n).fill(0);
    for (let i = 1; i < n; i++) {
      const up = h[i] - h[i - 1];
      const dn = l[i - 1] - l[i];
      dmP[i] = up > dn && up > 0 ? up : 0;
      dmM[i] = dn > up && dn > 0 ? dn : 0;
    }

    let sTr = 0, sP = 0, sM = 0;
    for (let i = 1; i <= period; i++) {
      sTr += tr[i];
      sP += dmP[i];
      sM += dmM[i];
    }

    const dxArr = Array(n).fill(null);
    for (let i = period; i < n; i++) {
      if (i > period) {
        sTr = sTr - sTr / period + tr[i];
        sP = sP - sP / period + dmP[i];
        sM = sM - sM / period + dmM[i];
      }
      const p = sTr > 0 ? (100 * sP) / sTr : 0;
      const m = sTr > 0 ? (100 * sM) / sTr : 0;
      pdi[i] = p;
      mdi[i] = m;
      const denom = p + m;
      dxArr[i] = denom > 0 ? (100 * Math.abs(p - m)) / denom : 0;
    }

    // Seed ADX at index 2*period - 1
    const adxStart = period * 2 - 1;
    let dxSum = 0;
    for (let i = period; i <= adxStart; i++) dxSum += dxArr[i] || 0;
    let curAdx = dxSum / period;
    adx[adxStart] = curAdx;
    for (let i = adxStart + 1; i < n; i++) {
      curAdx = (curAdx * (period - 1) + (dxArr[i] || 0)) / period;
      adx[i] = curAdx;
    }
    return { adx, pdi, mdi };
  }

  /** Data quality & staleness guard. */
  function dataQualityCheck(D, opts = {}) {
    const minBars = opts.minBars ?? 220;
    const maxStaleDays = opts.maxStaleDays ?? 10;
    const checkVolume = opts.checkVolume !== false;
    const nowMs = opts.nowMs ?? Date.now();
    const issues = [];
    let stale = false, illiquid = false;

    if (!D || !Array.isArray(D.c) || D.c.length < minBars) {
      issues.push(`Short history (${D && D.c ? D.c.length : 0} < ${minBars} bars)`);
      return { ok: false, stale: true, illiquid: false, issues };
    }

    const n = D.c.length;
    const lastDateStr = D.t && D.t[n - 1];
    if (lastDateStr) {
      const lastMs = Date.parse(lastDateStr + "T00:00:00Z");
      if (Number.isFinite(lastMs)) {
        const ageDays = (nowMs - lastMs) / 86400e3;
        if (ageDays > maxStaleDays) {
          stale = true;
          issues.push(`Stale data: last candle ${lastDateStr} (${Math.floor(ageDays)}d ago)`);
        }
      }
    }

    let badOhlc = 0;
    for (let i = Math.max(0, n - 60); i < n; i++) {
      if (!(D.c[i] > 0) || (D.h[i] != null && D.l[i] != null && D.h[i] < D.l[i])) badOhlc++;
    }
    if (badOhlc > 0) issues.push(`${badOhlc} invalid OHLC bars in last 60 sessions`);

    if (checkVolume && Array.isArray(D.v)) {
      const tail = D.v.slice(-20);
      const zeroCount = tail.filter((v) => !(v > 0)).length;
      if (zeroCount / tail.length > 0.25) {
        illiquid = true;
        issues.push(`Zero volume in ${zeroCount}/20 recent sessions`);
      }
    }

    return { ok: issues.length === 0, stale, illiquid, issues };
  }

  function prepSeries(D, regimeMap) {
    const n = D.c.length;
    const { c, o, h, l, v } = D;
    const rsi = wilderRsi(c, 14);
    const atr = wilderAtr(h, l, c, 14);
    const { adx, pdi, mdi } = wilderAdx(h, l, c, 14);

    const hh = Array(n).fill(null), ll = Array(n).fill(null), h22 = Array(n).fill(null);
    for (let i = 22; i < n; i++) {
      let m = -1, q = 1e18, z = -1;
      for (let k = i - 20; k < i; k++) {
        m = Math.max(m, h[k]);
        q = Math.min(q, l[k]);
      }
      for (let k = i - 21; k <= i; k++) z = Math.max(z, h[k]);
      hh[i] = m;
      ll[i] = q;
      h22[i] = z;
    }

    const s20 = smaA(c, 20);
    const sd = Array(n).fill(null);
    for (let i = 19; i < n; i++) {
      let s = 0;
      for (let k = i - 19; k <= i; k++) s += (c[k] - s20[i]) ** 2;
      sd[i] = Math.sqrt(s / 20);
    }

    return {
      n, t: D.t, c, o, h, l, v,
      s20, s50: smaA(c, 50), s200: smaA(c, 200),
      va: smaA(v, 20), atr, rsi, adx, pdi, mdi,
      hh, ll, h22,
      bbu: s20.map((m, i) => (m == null ? null : m + 2 * sd[i])),
      bbl: s20.map((m, i) => (m == null ? null : m - 2 * sd[i])),
      reg: D.t.map((d) => (regimeMap && regimeMap.get(d)) || "NEUTRAL"),
    };
  }

  function setupChecksGeneric(P, i, cfg = {}) {
    const c = P.c[i];
    const req = [P.s200[i], P.atr[i], P.hh[i], P.rsi[i], P.s20[i], P.s50[i]];
    if (req.some((x) => x == null) || i < 1) return null;

    const minTV = cfg.minTV ?? 5e6;
    const ccy = cfg.currencyLabel ?? "PKR";
    const adxMinBrk = cfg.adxMinBrk ?? 20;
    const adxMinPb = cfg.adxMinPb ?? 18;
    const requireVolume = cfg.requireVolume !== false;
    const hasVol = P.va[i] != null && P.va[i] > 0;
    const vr = hasVol ? P.v[i] / P.va[i] : (requireVolume ? 0 : 1.5);
    const tv = hasVol ? P.va[i] * c : 0;
    const liq = minTV <= 0 ? true : (hasVol && tv >= minTV);
    const up = P.s50[i] > P.s200[i];
    const g = P.h[i] - P.l[i];
    const pos = g > 0 ? (c - P.l[i]) / g : 0;
    const adxVal = P.adx && P.adx[i] != null ? P.adx[i] : 25;

    const tvStr = minTV >= 1e6
      ? `${ccy} ${(tv / 1e6).toFixed(1)}m (needs ≥ ${(minTV / 1e6).toFixed(0)}m)`
      : `${ccy} ${Math.round(tv).toLocaleString()} (needs ≥ ${minTV.toLocaleString()})`;
    const liqRow = minTV > 0
      ? [`Liquidity: 20-day avg traded value ${tvStr}`, liq]
      : ["Liquidity: contract volume active", !requireVolume || hasVol];

    return {
      BRK: [
        ["Uptrend: 50-day above 200-day, close above 50-day", up && c > P.s50[i]],
        [`Close at or above the 20-day high ${P.hh[i].toFixed(2)}`, c >= P.hh[i]],
        [hasVol ? `Volume ${vr.toFixed(2)}× the 20-day average (needs ≥ 1.30×)` : "Volume unavailable (ignored)", !requireVolume && !hasVol ? true : vr >= 1.3],
        [`RSI(14) ${P.rsi[i].toFixed(0)} below 78`, P.rsi[i] < 78],
        [`ADX(14) ${adxVal.toFixed(1)} ≥ ${adxMinBrk} (trend strength)`, adxVal >= adxMinBrk],
        liqRow,
      ],
      PB: [
        ["Uptrend: 20-day above 50-day above 200-day", P.s20[i] > P.s50[i] && up],
        ["Close not below the 50-day average", c >= P.s50[i]],
        [`Close within ½ ATR of 20-day avg (limit ${(P.s20[i] + 0.5 * P.atr[i]).toFixed(2)})`, c <= P.s20[i] + 0.5 * P.atr[i]],
        [`RSI(14) ${P.rsi[i].toFixed(0)} between 38 and 58`, P.rsi[i] >= 38 && P.rsi[i] <= 58],
        ["Up day: close above previous close", c > P.c[i - 1]],
        [hasVol ? `Bounce-day volume ${vr.toFixed(2)}× the 20-day average (needs ≥ 1.00×)` : "Volume unavailable (ignored)", !requireVolume && !hasVol ? true : vr >= 1.0],
        [`ADX(14) ${adxVal.toFixed(1)} ≥ ${adxMinPb} (trend strength)`, adxVal >= adxMinPb],
        liqRow,
      ],
      IDAY: [
        [`Strong close: in top 25% of day's range (${(pos * 100).toFixed(0)}%)`, pos >= 0.75],
        [hasVol ? `Volume ${vr.toFixed(2)}× the 20-day average (needs ≥ 1.20×)` : "Volume unavailable (ignored)", !requireVolume && !hasVol ? true : vr >= 1.2],
        ["Close above the 20-day average", c > P.s20[i]],
        [`RSI(14) ${P.rsi[i].toFixed(0)} below 70`, P.rsi[i] < 70],
        ["Up day: close above previous close", c > P.c[i - 1]],
        liqRow,
      ],
    };
  }

  const allPass = (l) => l.every((x) => x[1]);

  function setup(P, i, cfg) {
    const ch = setupChecksGeneric(P, i, cfg);
    if (!ch) return null;
    if (allPass(ch.BRK)) return "BRK";
    if (allPass(ch.PB)) return "PB";
    return null;
  }

  function iday(P, i, cfg) {
    const ch = setupChecksGeneric(P, i, cfg);
    return !!ch && allPass(ch.IDAY);
  }

  function bearish(P, i, cfg = {}) {
    if (P.ll[i] == null || P.s50[i] == null) return false;
    const requireVolume = cfg.requireVolume !== false;
    const hasVol = P.va[i] != null && P.va[i] > 0;
    const volOk = hasVol ? P.v[i] >= 1.2 * P.va[i] : !requireVolume;
    return P.c[i] <= P.ll[i] && volOk && P.c[i] < P.s50[i];
  }

  /** Realistic next-open execution & gap-slippage backtest. */
  function backtestGeneric(P, cfg = {}) {
    const SM = cfg.SM ?? 1.5;
    const TM = cfg.TM ?? 2.5;
    const HOLD = cfg.HOLD ?? 10;
    const IS = cfg.IS ?? 0.5;
    const COST = cfg.COST ?? 0.004;
    const out = { BRK: [], PB: [], IDAY: [] };

    const simSwing = (i) => {
      const nextBar = i + 1;
      if (nextBar >= P.n) return null;
      const e = P.o[nextBar] > 0 ? P.o[nextBar] : P.c[i];
      const a = P.atr[i];
      if (!(a > 0) || !(e > 0)) return null;
      // Do not chase if next-day open gaps > 0.5 ATR above signal close
      if (e > P.c[i] + 0.5 * a) return null;

      const cr = (COST * e) / (SM * a);
      const st = e - SM * a;
      const tg = e + TM * a;
      const endBar = Math.min(i + HOLD, P.n - 1);

      for (let j = nextBar; j <= endBar; j++) {
        if (P.o[j] <= st) {
          const R = (P.o[j] - e) / (SM * a) - cr;
          return { hit: R > 0 ? 1 : 0, R, reg: P.reg[i], exitBar: j };
        }
        if (P.o[j] >= tg) {
          const R = (P.o[j] - e) / (SM * a) - cr;
          return { hit: R > 0 ? 1 : 0, R, reg: P.reg[i], exitBar: j };
        }
        if (P.l[j] <= st) {
          return { hit: 0, R: -1 - cr, reg: P.reg[i], exitBar: j };
        }
        if (P.h[j] >= tg) {
          return { hit: 1, R: TM / SM - cr, reg: P.reg[i], exitBar: j };
        }
      }
      const R = (P.c[endBar] - e) / (SM * a) - cr;
      return { hit: R > 0 ? 1 : 0, R, reg: P.reg[i], exitBar: endBar };
    };

    const simIday = (i) => {
      const j = i + 1;
      if (j >= P.n) return null;
      const e = P.o[j] > 0 ? P.o[j] : P.c[i];
      const a = P.atr[i];
      if (!(a > 0) || !(e > 0)) return null;
      const cr = (COST * e) / (IS * a);
      const st = e - IS * a;
      const tg = e + IS * a;
      if (P.o[j] <= st) {
        const R = (P.o[j] - e) / (IS * a) - cr;
        return { hit: R > 0 ? 1 : 0, R, reg: P.reg[i] };
      }
      if (P.o[j] >= tg) {
        const R = (P.o[j] - e) / (IS * a) - cr;
        return { hit: R > 0 ? 1 : 0, R, reg: P.reg[i] };
      }
      if (P.l[j] <= st) return { hit: 0, R: -1 - cr, reg: P.reg[i] };
      if (P.h[j] >= tg) return { hit: 1, R: 1 - cr, reg: P.reg[i] };
      const R = (P.c[j] - e) / (IS * a) - cr;
      return { hit: R > 0 ? 1 : 0, R, reg: P.reg[i] };
    };

    for (let i = 200; i < P.n - HOLD - 2; i++) {
      if (iday(P, i, cfg)) {
        const resI = simIday(i);
        if (resI) out.IDAY.push(resI);
      }
      const s = setup(P, i, cfg);
      if (s) {
        const resS = simSwing(i);
        if (resS) {
          out[s].push({ hit: resS.hit, R: resS.R, reg: resS.reg });
          i = resS.exitBar;
        }
      }
    }
    return out;
  }

  function shrinkStats(list, pool, excludeWeak = true, K = 15) {
    const flt = (arr) => (excludeWeak ? arr.filter((x) => x.reg !== "WEAK") : arr);
    const L = flt(list);
    const P = flt(pool);
    const useL = L.length ? L : list;
    const useP = P.length ? P : pool;
    const n = useL.length;
    const pn = useP.length || 1;
    const pWr = useP.length ? sum(useP, (x) => x.hit) / pn : 0.45;
    const pEv = useP.length ? sum(useP, (x) => x.R) / pn : 0;
    return {
      n,
      nAll: list.length,
      wr: (sum(useL, (x) => x.hit) + K * pWr) / (n + K),
      ev: (sum(useL, (x) => x.R) + K * pEv) / (n + K),
    };
  }

  function rng(seed) {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /** 600-path bootstrap Monte Carlo with intraday high/low stop & target checks. */
  function simulateMC(P, sym, e, driftFn, opts = {}) {
    const n = P.n;
    const at = P.atr[n - 1];
    if (!(at > 0) || !(e > 0)) return { win: 0.5, ev: 0, drop: 0 };
    const SM = opts.SM ?? 1.5;
    const TM = opts.TM ?? 2.5;
    const HOLD = opts.HOLD ?? 10;
    const COST = opts.COST ?? 0.004;
    const NP = opts.NP ?? 600;

    const bars = [];
    for (let i = Math.max(1, n - 250); i < n; i++) {
      const prev = P.c[i - 1];
      if (!(prev > 0)) continue;
      bars.push({
        ret: P.c[i] / prev - 1,
        loR: P.l[i] / prev - 1,
        hiR: P.h[i] / prev - 1,
      });
    }
    if (!bars.length) return { win: 0.5, ev: 0, drop: 0 };

    const m = mean(bars.map((b) => b.ret));
    const seed = [...String(sym)].reduce((s, ch) => s * 31 + ch.charCodeAt(0), 7) + n;
    const rnd = rng(seed);
    const cr = (COST * e) / (SM * at);
    const st = e - SM * at;
    const tg = e + TM * at;
    let win = 0, ev = 0, drop = 0;

    for (let k = 0; k < NP; k++) {
      let p = e, R = null, dropped = false;
      for (let d = 1; d <= HOLD; d++) {
        const b = bars[Math.floor(rnd() * bars.length)];
        const adj = driftFn(p) - m;
        const pLo = p * (1 + b.loR + adj);
        const pHi = p * (1 + b.hiR + adj);
        const pCl = p * (1 + b.ret + adj);
        if (pLo <= st) {
          R = -1 - cr;
          dropped = true;
          break;
        }
        if (pHi >= tg) {
          R = TM / SM - cr;
          break;
        }
        p = Math.max(1e-9, pCl);
      }
      if (R == null) R = (p - e) / (SM * at) - cr;
      if (R > 0) win++;
      ev += R;
      if (dropped) drop++;
    }
    return { win: win / NP, ev: ev / NP, drop: drop / NP };
  }

  /**
   * 6-Component Crypto Regime Analyzer
   * Exact port of crypto-regime-analyzer/references/crypto_regime_methodology.md
   */
  function computeCryptoRegime(input) {
    const series = (input && input.series) || {};
    const domSeries = (input && input.dominance_series) || [];
    const funding = (input && input.funding) || {};
    const btc = Array.isArray(series.BTC) ? series.BTC.filter((x) => Number.isFinite(x) && x > 0) : [];

    // 1. BTC Trend Structure (25%)
    let c1 = { id: "btc_trend", name: "BTC Trend Structure", weight: 0.25, data_available: false, score: null, signal: "Insufficient BTC history (<220d)" };
    if (btc.length >= 220) {
      const n = btc.length;
      const px = btc[n - 1];
      const d50 = mean(btc.slice(n - 50));
      const d200 = mean(btc.slice(n - 200));
      const d200Prev = mean(btc.slice(n - 220, n - 20));
      let base = 15, label = "bear stack";
      if (Math.abs(px - d50) / d50 < 1e-4 && Math.abs(d50 - d200) / d200 < 1e-4) {
        base = 50; label = "flat";
      } else if (px > d50 && d50 > d200) {
        base = 90; label = "bull stack";
      } else if (px <= d50 && px > d200 && d50 > d200) {
        base = 65; label = "pullback in bull stack";
      } else if (px <= d200 && d50 > d200) {
        base = 55; label = "below MAs, 50>200 intact";
      } else if (px > d50 && d50 <= d200) {
        base = 45; label = "recovery attempt";
      }
      const slopePct = (d200 / d200Prev - 1) * 100;
      const mod = slopePct > 0.2 ? 10 : slopePct < -0.2 ? -10 : 0;
      const gapPct = Math.abs(d50 / d200 - 1) * 100;
      const score = clamp(base + mod, 0, 100);
      c1 = {
        ...c1,
        data_available: true,
        score,
        price: px,
        dma50: d50,
        dma200: d200,
        slope20dPct: slopePct,
        signal: `BTC $${Math.round(px).toLocaleString()} (${label}, 200DMA ${mod > 0 ? "rising" : mod < 0 ? "falling" : "flat"}${gapPct <= 1.5 ? ", imminent 50/200 cross watch" : ""})`,
      };
    }

    // 2. Alt Breadth Participation (20%)
    let c2 = { id: "alt_breadth", name: "Alt Breadth Participation", weight: 0.20, data_available: false, score: null, signal: "Fewer than 5 alts with ≥200d history" };
    const altKeys = Object.keys(series).filter((k) => k !== "BTC");
    const usableAlts = altKeys.map((k) => ({ sym: k, c: (series[k] || []).filter((x) => Number.isFinite(x) && x > 0) })).filter((a) => a.c.length >= 200);
    if (usableAlts.length >= 5) {
      let ab200 = 0, ab50 = 0;
      usableAlts.forEach((a) => {
        const px = a.c[a.c.length - 1];
        if (px > mean(a.c.slice(-200))) ab200++;
        if (px > mean(a.c.slice(-50))) ab50++;
      });
      const pct200 = (ab200 / usableAlts.length) * 100;
      const pct50 = (ab50 / usableAlts.length) * 100;
      let base = pct200 >= 80 ? 95 : pct200 >= 65 ? 80 : pct200 >= 50 ? 65 : pct200 >= 35 ? 45 : pct200 >= 20 ? 25 : 10;
      let mod = 0;
      if (pct50 - pct200 >= 15) mod = 5;
      else if (pct200 - pct50 >= 15) mod = -5;
      const score = clamp(base + mod, 0, 100);
      c2 = {
        ...c2,
        data_available: true,
        score,
        pctAbove200: pct200,
        pctAbove50: pct50,
        usableCount: usableAlts.length,
        signal: `${ab200}/${usableAlts.length} alts (${pct200.toFixed(0)}%) above 200DMA; ${pct50.toFixed(0)}% above 50DMA${mod > 0 ? " (fresh thrust)" : mod < 0 ? " (rolling over)" : ""}`,
      };
    }

    // 3. BTC Dominance Regime (15%)
    let c3 = { id: "btc_dominance", name: "BTC Dominance Regime", weight: 0.15, data_available: false, score: null, signal: `Accumulating dominance history (${domSeries.length}/31 days)` };
    if (domSeries.length >= 31 && c1.data_available) {
      const curDom = domSeries[domSeries.length - 1];
      const prevDom = domSeries[domSeries.length - 31];
      const delta = curDom - prevDom;
      const btcUp = c1.score >= 60;
      const dir = delta > 0.5 ? "rising" : delta < -0.5 ? "falling" : "flat";
      let score = 50, reading = "neutral";
      if (btcUp) {
        if (dir === "falling") { score = 90; reading = "Alt rotation (risk-on)"; }
        else if (dir === "flat") { score = 75; reading = "Constructive BTC-led"; }
        else { score = 65; reading = "BTC-led, alts lagging"; }
        if (curDom <= 40) score -= 5;
      } else {
        if (dir === "rising") { score = 30; reading = "Defensive rotation inside crypto"; }
        else if (dir === "flat") { score = 25; reading = "Risk-off stall"; }
        else { score = 10; reading = "Indiscriminate de-risking"; }
        if (curDom >= 62) score += 5;
      }
      score = clamp(score, 0, 100);
      c3 = {
        ...c3,
        data_available: true,
        score,
        current: curDom,
        delta30d: delta,
        signal: `BTC.D ${curDom.toFixed(1)}% (${delta >= 0 ? "+" : ""}${delta.toFixed(2)}pp 30d) — ${reading}`,
      };
    }

    // 4. Perpetual Funding Regime (15%)
    const fundVals = Object.values(funding).filter((x) => Number.isFinite(x) && x >= -1 && x <= 1);
    let c4 = { id: "funding", name: "Perpetual Funding Regime", weight: 0.15, data_available: false, score: null, signal: "Funding endpoint unavailable" };
    if (fundVals.length >= 2) {
      const avgF = mean(fundVals); // decimal 8h rate (0.0001 = +0.010%)
      const pctF = avgF * 100;
      let score = 75, reading = "Neutral";
      if (pctF <= -0.010) { score = 80; reading = "Washed out (shorts pay)"; }
      else if (pctF < 0) { score = 65; reading = "Skeptical"; }
      else if (pctF <= 0.010) { score = 75; reading = "Neutral baseline"; }
      else if (pctF <= 0.030) { score = 55; reading = "Long leverage building"; }
      else if (pctF <= 0.060) { score = 30; reading = "Crowded longs"; }
      else { score = 10; reading = "Euphoric; liquidation-cascade risk"; }
      c4 = {
        ...c4,
        data_available: true,
        score,
        avgFunding8h: avgF,
        symbolsCount: fundVals.length,
        signal: `Avg 8h funding ${pctF >= 0 ? "+" : ""}${pctF.toFixed(4)}% across ${fundVals.length} perps — ${reading}`,
      };
    }

    // 5. Drawdown & Volatility Position (15%)
    let c5 = { id: "drawdown_vol", name: "Drawdown & Volatility", weight: 0.15, data_available: false, score: null, signal: "Need ≥365d BTC closes" };
    if (btc.length >= 365) {
      const tail365 = btc.slice(-365);
      const hi1y = Math.max(...tail365);
      const px = btc[btc.length - 1];
      const ddPct = (1 - px / hi1y) * 100;
      let base = ddPct <= 10 ? 90 : ddPct <= 20 ? 75 : ddPct <= 35 ? 55 : ddPct <= 50 ? 35 : ddPct <= 65 ? 20 : 10;

      const logVol = (arr) => {
        const rets = [];
        for (let i = 1; i < arr.length; i++) rets.push(Math.log(arr[i] / arr[i - 1]));
        const m = mean(rets);
        const v = mean(rets.map((r) => (r - m) ** 2));
        return Math.sqrt(v * 365) * 100;
      };
      const curVol = logVol(btc.slice(-31));
      const histVols = [];
      for (let end = btc.length - 31; end >= 31 && end >= btc.length - 365; end -= 7) {
        histVols.push(logVol(btc.slice(end - 31, end)));
      }
      const sortedV = histVols.slice().sort((a, b) => a - b);
      const pctile = sortedV.length ? sortedV.filter((v) => v <= curVol).length / sortedV.length : 0.5;
      let mod = pctile <= 1 / 3 ? 10 : pctile >= 2 / 3 ? -10 : 0;
      let score = clamp(base + mod, 0, 100);
      if (ddPct > 65 && pctile >= 2 / 3) score = Math.max(score, 15);
      c5 = {
        ...c5,
        data_available: true,
        score,
        drawdownPct: ddPct,
        vol30dAnn: curVol,
        volPctile: pctile,
        signal: `${ddPct.toFixed(1)}% below 1y high ($${Math.round(hi1y).toLocaleString()}); 30d vol ${curVol.toFixed(0)}% (${(pctile * 100).toFixed(0)}th pctile)`,
      };
    }

    // 6. Momentum Thrust / Washout (10%)
    let c6 = { id: "momentum_breadth", name: "Momentum Thrust / Washout", weight: 0.10, data_available: false, score: null, signal: "Need ≥5 coins with ≥31d closes" };
    const momCoins = Object.keys(series).map((k) => (series[k] || []).filter((x) => Number.isFinite(x) && x > 0)).filter((arr) => arr.length >= 31);
    if (momCoins.length >= 5 && btc.length >= 31) {
      const pos = momCoins.filter((arr) => arr[arr.length - 1] > arr[arr.length - 31]).length;
      const pctPos = (pos / momCoins.length) * 100;
      const score = pctPos >= 85 ? 90 : pctPos >= 65 ? 75 : pctPos >= 45 ? 55 : pctPos >= 25 ? 35 : pctPos >= 10 ? 20 : 35;
      c6 = {
        ...c6,
        data_available: true,
        score,
        pctPositive30d: pctPos,
        signal: `${pos}/${momCoins.length} coins (${pctPos.toFixed(0)}%) positive over 30d${pctPos < 10 ? " (washout contrarian bump)" : ""}`,
      };
    }

    const components = [c1, c2, c3, c4, c5, c6];
    const avail = components.filter((c) => c.data_available);
    const availWeight = avail.reduce((s, c) => s + c.weight, 0);

    let compositeScore = null, zone = "UNKNOWN", guidance = "Insufficient data (<4 components or <65% weight).";
    const effectiveWeights = {};
    if (avail.length >= 4 && availWeight >= 0.65) {
      compositeScore = avail.reduce((s, c) => {
        const ew = c.weight / availWeight;
        effectiveWeights[c.id] = ew;
        return s + c.score * ew;
      }, 0);
      if (compositeScore >= 80) {
        zone = "RISK_ON";
        guidance = "Broad risk-on conditions observed; review risk limits before decisions.";
      } else if (compositeScore >= 40) {
        zone = "NEUTRAL";
        guidance = "Mixed conditions observed; no strong regime conclusion.";
      } else {
        zone = "RISK_OFF";
        guidance = "Defensive market conditions observed; review existing risk controls.";
      }
    }

    return {
      components,
      composite: {
        score: compositeScore,
        zone,
        guidance,
        availableWeight: availWeight,
        availableCount: avail.length,
        effectiveWeights,
      },
    };
  }

  const Engine = {
    clamp, mean, sum,
    smaA, emaA, wilderRsi, wilderAtr, wilderAdx,
    dataQualityCheck, prepSeries, setupChecksGeneric, allPass,
    setup, iday, bearish, backtestGeneric, shrinkStats, simulateMC,
    computeCryptoRegime,
  };

  if (typeof module !== "undefined" && module.exports) module.exports = Engine;
  else root.Engine = Engine;
})(typeof window !== "undefined" ? window : globalThis);
