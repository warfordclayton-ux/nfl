// Weekly learning step for the TD Board.
// Refits the model's six weights, a scale per position and a final calibration from graded weeks.
// Recent weeks count more (half-life HALF weeks); every value is pulled toward the hand-set defaults,
// so one odd week can only nudge the model.
const W0 = { vol: 0.15, rz: 0.55, form: 0.30, def: 0.6, tot: 1.0, sch: 1.0 };
const KEYS = Object.keys(W0), POS = ['qb', 'rb', 'wr', 'te'];
const LIM = { vol: [0, 1.5], rz: [0, 1.5], form: [0, 1.5], def: [0, 1.5], tot: [0, 1.5], sch: [0, 2] };
const OPT = { HALF: 4, PW: 20, PK: 20, PC: 20, ITERS: 500 };   // chosen by testing each week 6-16 on weeks it had not seen
const lamOf = (f, pos, w, k) => {
  let z = f.b + Math.log(k[pos]); for (const j of KEYS) z += w[j] * f[j];
  return Math.max(0.02, Math.min(2, Math.exp(z) * (1 + 0.15 * f.fun * Math.min(1, w.def + 0.2))));
};
const bce = (q, y) => { q = Math.min(0.995, Math.max(0.002, q)); return -(y ? Math.log(q) : Math.log(1 - q)); };
function fitWeights(rows, o = OPT) {
  const th = [...KEYS.map(j => W0[j]), 0, 0, 0, 0];   // weights, then log scale per position
  const m = th.map(() => 0), v = th.map(() => 0), lr = 0.01;
  const W = rows.reduce((s, r) => s + r.wt, 0) || 1;
  for (let it = 1; it <= o.ITERS; it++) {
    const g = th.map(() => 0), w = Object.fromEntries(KEYS.map((j, i) => [j, th[i]]));
    for (const r of rows) {
      const zk = th[KEYS.length + POS.indexOf(r.pos)], lam = lamOf(r.f, r.pos, w, { [r.pos]: Math.exp(zk) });
      if (lam <= 0.02 || lam >= 2) continue;
      const q = 1 - Math.exp(-lam), dl = r.y ? -Math.exp(-lam) / Math.max(q, 1e-4) : 1, c = r.wt * dl * lam / W;
      KEYS.forEach((j, i) => { g[i] += c * r.f[j]; });
      g[KEYS.length + POS.indexOf(r.pos)] += c;
    }
    KEYS.forEach((j, i) => { g[i] += 2 * o.PW * (th[i] - W0[j]) / W; });   // pull toward the defaults
    for (let i = 0; i < 4; i++) g[KEYS.length + i] += 2 * o.PK * th[KEYS.length + i] / W;
    for (let i = 0; i < th.length; i++) { m[i] = 0.9 * m[i] + 0.1 * g[i]; v[i] = 0.999 * v[i] + 0.001 * g[i] * g[i];
      th[i] -= lr * (m[i] / (1 - 0.9 ** it)) / (Math.sqrt(v[i] / (1 - 0.999 ** it)) + 1e-8); }
    KEYS.forEach((j, i) => { th[i] = Math.max(LIM[j][0], Math.min(LIM[j][1], th[i])); });
    for (let i = 0; i < 4; i++) th[KEYS.length + i] = Math.max(-0.4, Math.min(0.4, th[KEYS.length + i]));
  }
  return { w: Object.fromEntries(KEYS.map((j, i) => [j, +th[i].toFixed(3)])), k: Object.fromEntries(POS.map((p, i) => [p, +Math.exp(th[KEYS.length + i]).toFixed(3)])) };
}
const lg = p => { p = Math.min(0.999, Math.max(0.001, p)); return Math.log(p / (1 - p)); }, sg = z => 1 / (1 + Math.exp(-z));
function fitCal(rows, prior = OPT.PC) {   // logistic recalibration, pulled toward "no change"
  let a = 0, b = 1;
  for (let it = 0; it < 60; it++) {
    let ga = 0, gb = 0, haa = 0, hab = 0, hbb = 0;
    for (const r of rows) { const x = lg(r.q), q = sg(a + b * x), e = q - r.y, s = q * (1 - q);
      ga += r.wt * e; gb += r.wt * e * x; haa += r.wt * s; hab += r.wt * s * x; hbb += r.wt * s * x * x; }
    ga += prior * a; gb += prior * (b - 1); haa += prior; hbb += prior;
    const det = haa * hbb - hab * hab, da = (hbb * ga - hab * gb) / det, db = (haa * gb - hab * ga) / det;
    a -= da; b -= db; if (Math.abs(da) + Math.abs(db) < 1e-8) break;
  }
  return [+a.toFixed(4), +b.toFixed(4)];
}
// rows: {w, pos, y, f}. Learns from weeks before `upTo` (all weeks if omitted).
function learn(rows, upTo, o = OPT) {
  const last = upTo ? upTo - 1 : Math.max(...rows.map(r => r.w));
  const tr = rows.filter(r => r.w <= last).map(r => ({ ...r, wt: 0.5 ** ((last - r.w) / o.HALF) }));
  const t = fitWeights(tr, o);
  for (const r of tr) r.q = 1 - Math.exp(-lamOf(r.f, r.pos, t.w, t.k));
  t.cal = fitCal(tr, o.PC);
  t.through = last; t.n = tr.length;
  return t;
}
const predict = (t, r) => sg(t.cal[0] + t.cal[1] * lg(1 - Math.exp(-lamOf(r.f, r.pos, t.w, t.k))));
const score = (rows, f) => { let L = 0, B = 0; for (const r of rows) { const q = f(r); L += bce(q, r.y); B += (q - r.y) ** 2; } return { ll: L / rows.length, brier: B / rows.length, n: rows.length }; };
module.exports = { learn, predict, score, lamOf, W0, OPT };
