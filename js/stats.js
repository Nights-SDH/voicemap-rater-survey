/* 통계 함수 모음. 브라우저(관리자 페이지)와 Node(검증)에서 함께 쓴다.
   외부 라이브러리 없음. n이 작은 연구(참가자 8~12명, 평가자 3~8명)를 가정한다. */
(function (root) {
  "use strict";

  function mean(a) { return a.length ? a.reduce((s, x) => s + x, 0) / a.length : NaN; }
  function sortNum(a) { return a.slice().sort((x, y) => x - y); }
  function median(a) {
    if (!a.length) return NaN;
    const s = sortNum(a), m = Math.floor(s.length / 2);
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  }
  function quantile(a, q) {
    if (!a.length) return NaN;
    const s = sortNum(a), pos = (s.length - 1) * q, lo = Math.floor(pos), hi = Math.ceil(pos);
    return s[lo] + (s[hi] - s[lo]) * (pos - lo);
  }
  function sd(a) {
    if (a.length < 2) return NaN;
    const m = mean(a);
    return Math.sqrt(a.reduce((s, x) => s + (x - m) * (x - m), 0) / (a.length - 1));
  }

  /* 평균 순위(동점은 중간 순위) */
  function midranks(vals) {
    const idx = vals.map((v, i) => [v, i]).sort((a, b) => a[0] - b[0]);
    const r = new Array(vals.length);
    let i = 0;
    while (i < idx.length) {
      let j = i;
      while (j + 1 < idx.length && Math.abs(idx[j + 1][0] - idx[i][0]) < 1e-12) j++;
      const rank = (i + j) / 2 + 1;
      for (let k = i; k <= j; k++) r[idx[k][1]] = rank;
      i = j + 1;
    }
    return r;
  }

  /* 정확 Wilcoxon 부호순위 검정(양측). 차이 0은 버리고(Wilcoxon 방식), 동점은 중간 순위.
     모든 부호 조합(2^n)을 직접 세므로 동점이 있어도 조건부 정확 p값이다. n ≤ 20. */
  function wilcoxonExact(diffs) {
    const d = diffs.filter((x) => Number.isFinite(x));
    const nz = d.filter((x) => Math.abs(x) > 1e-12);
    const n = nz.length;
    const out = { n_pairs: d.length, n_used: n, n_zero: d.length - n, ties: false, W_plus: NaN, W_minus: NaN, p: NaN, r_rb: NaN };
    if (n === 0) { out.p = 1; out.r_rb = 0; out.W_plus = 0; out.W_minus = 0; return out; }
    if (n > 20) throw new Error("n > 20: 정확 검정 범위를 넘습니다");
    const ranks = midranks(nz.map(Math.abs));
    out.ties = new Set(ranks).size !== ranks.length;
    let wp = 0;
    nz.forEach((x, i) => { if (x > 0) wp += ranks[i]; });
    const total = ranks.reduce((s, x) => s + x, 0);
    const center = total / 2, obsDev = Math.abs(wp - center);
    let count = 0;
    const N = 1 << n;
    for (let m = 0; m < N; m++) {
      let s = 0;
      for (let i = 0; i < n; i++) if (m & (1 << i)) s += ranks[i];
      if (Math.abs(s - center) >= obsDev - 1e-9) count++;
    }
    out.W_plus = wp;
    out.W_minus = total - wp;
    out.p = Math.min(1, count / N);
    out.r_rb = (wp - (total - wp)) / total; // matched-pairs rank-biserial (Kerby 2014)
    out.p_min = n ? 2 / N : NaN; // 모든 쌍이 같은 방향일 때 가능한 최소 p
    return out;
  }

  /* Hodges–Lehmann 추정값(Walsh 평균의 중앙값)과 정확 신뢰구간.
     동점이 없을 때의 부호순위 분포(1..n)로 임계값을 정한다. 동점이 있으면 근사로 표시. */
  function hodgesLehmann(diffs, conf) {
    conf = conf || 0.95;
    const d = diffs.filter((x) => Number.isFinite(x));
    const n = d.length;
    if (!n) return { est: NaN, lo: NaN, hi: NaN, conf };
    const w = [];
    for (let i = 0; i < n; i++) for (let j = i; j < n; j++) w.push((d[i] + d[j]) / 2);
    w.sort((a, b) => a - b);
    const M = w.length; // n(n+1)/2
    // 1..n 순위의 부호순위 통계량 분포
    const maxS = (n * (n + 1)) / 2;
    let dist = new Array(maxS + 1).fill(0);
    dist[0] = 1;
    for (let k = 1; k <= n; k++) {
      const nd = dist.slice();
      for (let s = k; s <= maxS; s++) nd[s] += dist[s - k];
      dist = nd;
    }
    const tot = Math.pow(2, n), alpha = 1 - conf;
    // 가장 큰 c: P(S <= c) <= alpha/2
    let cum = 0, c = -1;
    for (let s = 0; s <= maxS; s++) {
      cum += dist[s];
      if (cum / tot <= alpha / 2) c = s; else break;
    }
    const est = median(w);
    if (c < 0) return { est, lo: NaN, hi: NaN, conf, note: "n이 작아 이 신뢰수준의 구간을 만들 수 없음" };
    const achieved = 1 - 2 * (function () { let x = 0; for (let s = 0; s <= c; s++) x += dist[s]; return x / tot; })();
    return { est, lo: w[c], hi: w[M - 1 - c], conf, achieved_conf: achieved };
  }

  /* 이항 분포 */
  function logChoose(n, k) {
    let s = 0;
    for (let i = 1; i <= k; i++) s += Math.log(n - k + i) - Math.log(i);
    return s;
  }
  function binomPmf(k, n, p) {
    if (p <= 0) return k === 0 ? 1 : 0;
    if (p >= 1) return k === n ? 1 : 0;
    return Math.exp(logChoose(n, k) + k * Math.log(p) + (n - k) * Math.log(1 - p));
  }
  function binomCdf(k, n, p) { let s = 0; for (let i = 0; i <= k; i++) s += binomPmf(i, n, p); return Math.min(1, s); }

  /* 정확 이항 검정(양측, 확률이 관측값 이하인 결과를 모두 더하는 방식 = R binom.test, scipy binomtest) */
  function binomTest(k, n, p0) {
    p0 = p0 == null ? 0.5 : p0;
    if (!n) return NaN;
    const pk = binomPmf(k, n, p0);
    let s = 0;
    for (let i = 0; i <= n; i++) { const pi = binomPmf(i, n, p0); if (pi <= pk * (1 + 1e-7)) s += pi; }
    return Math.min(1, s);
  }

  /* Clopper–Pearson 정확 신뢰구간 */
  function clopperPearson(k, n, conf) {
    conf = conf || 0.95;
    const a = (1 - conf) / 2;
    if (!n) return [NaN, NaN];
    function solve(f) { let lo = 0, hi = 1; for (let it = 0; it < 80; it++) { const mid = (lo + hi) / 2; if (f(mid)) hi = mid; else lo = mid; } return (lo + hi) / 2; }
    const lower = k === 0 ? 0 : solve((p) => 1 - binomCdf(k - 1, n, p) >= a); // P(X>=k) 가 a가 되는 p
    const upper = k === n ? 1 : solve((p) => binomCdf(k, n, p) <= a);       // P(X<=k) 가 a가 되는 p
    return [lower, upper];
  }

  /* ICC: 2원 무선효과, 절대 일치 (Shrout & Fleiss 1979의 ICC(2,1), ICC(2,k); McGraw & Wong 1996의 ICC(A,1), ICC(A,k)).
     matrix[i][j] = 대상 i(클립)에 대한 평가자 j의 점수. 빈칸이 있는 행은 버린다. */
  function icc2(matrix) {
    const rows = matrix.filter((r) => r.every((x) => Number.isFinite(x)));
    const n = rows.length, k = rows.length ? rows[0].length : 0;
    if (n < 2 || k < 2) return { n, k, icc1: NaN, icck: NaN };
    const grand = mean(rows.flat());
    const rowM = rows.map(mean);
    const colM = [];
    for (let j = 0; j < k; j++) colM.push(mean(rows.map((r) => r[j])));
    let ssr = 0, ssc = 0, sst = 0;
    rowM.forEach((m) => { ssr += k * (m - grand) ** 2; });
    colM.forEach((m) => { ssc += n * (m - grand) ** 2; });
    rows.forEach((r) => r.forEach((x) => { sst += (x - grand) ** 2; }));
    const sse = sst - ssr - ssc;
    const msr = ssr / (n - 1), msc = ssc / (k - 1), mse = sse / ((n - 1) * (k - 1));
    const icc1 = (msr - mse) / (msr + (k - 1) * mse + (k * (msc - mse)) / n);
    const icck = (msr - mse) / (msr + (msc - mse) / n);
    return { n, k, icc1, icck, msr, msc, mse };
  }

  /* Koo & Li (2016) 해석 구간 */
  function iccLabel(v) {
    if (!Number.isFinite(v)) return "계산 불가";
    if (v < 0.5) return "낮음(poor)";
    if (v < 0.75) return "보통(moderate)";
    if (v < 0.9) return "좋음(good)";
    return "매우 좋음(excellent)";
  }

  function shuffle(a, rnd) {
    rnd = rnd || Math.random;
    const b = a.slice();
    for (let i = b.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [b[i], b[j]] = [b[j], b[i]]; }
    return b;
  }

  const api = { mean, median, quantile, sd, midranks, wilcoxonExact, hodgesLehmann, binomPmf, binomCdf, binomTest, clopperPearson, icc2, iccLabel, shuffle };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.VMStats = api;
})(typeof window !== "undefined" ? window : globalThis);
