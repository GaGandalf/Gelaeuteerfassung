// ===== Gesamtgeläuteanalyse: Oktaven aller Glocken aus dem Einläuten =====
// Beim Einläuten kommt eine Glocke nach der anderen dazu. Für jeden Einsatz wird das Spektrum danach
// mit dem davor verglichen; was neu dazukommt, gehört zur neuen Glocke. Ihre Oktave wird an der
// typischen Teiltonreihe erkannt (Unteroktave ≈ ¼, Terz ≈ 0.6, Duodezime ≈ 1.5, Doppeloktave ≈ 2 × Oktave).
// Reine Rechnung ohne Oberfläche (läuft auch in Node für Tests).
const VG = (() => {
  const FMIN = 90, FMAX = 3400; // Bereich, in dem Oktaven gesucht werden
  const HOP = 0.5; // Zeitraster der Einsatzsuche [s]

  // Auf ca. 8 kHz herunterrechnen (Tiefpass, dann jeden q-ten Wert): spart Rechenzeit, Oktaven liegen weit darunter
  function decimate(x, sr) {
    const q = Math.max(1, Math.round(sr / 8000));
    if (q === 1) return { x: Float32Array.from(x), sr };
    const sr2 = sr / q, L = 8 * q + 1, M = (L - 1) / 2, fc = (0.42 * sr2) / sr;
    const h = new Float32Array(L);
    let sum = 0;
    for (let j = 0; j < L; j++) {
      const t = j - M, s = t === 0 ? 2 * fc : Math.sin(2 * Math.PI * fc * t) / (Math.PI * t);
      h[j] = s * (0.54 - 0.46 * Math.cos((2 * Math.PI * j) / (L - 1))); sum += h[j];
    }
    for (let j = 0; j < L; j++) h[j] /= sum;
    const n = Math.floor(x.length / q), y = new Float32Array(n);
    for (let m = 0; m < n; m++) {
      const c = m * q - M; let v = 0;
      if (c >= 0 && c + L <= x.length) for (let j = 0; j < L; j++) v += h[j] * x[c + j];
      else for (let j = 0; j < L; j++) { const i = c + j; if (i >= 0 && i < x.length) v += h[j] * x[i]; }
      y[m] = v;
    }
    return { x: y, sr: sr2 };
  }

  const hann = (N) => { const w = new Float64Array(N); for (let i = 0; i < N; i++) w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (N - 1)); return w; };

  // Leistungsspektrum eines Fensters ab Position s (Werte ausserhalb = 0)
  function power(x, s, N, win, re, im) {
    for (let i = 0; i < N; i++) { const k = s + i; re[i] = k >= 0 && k < x.length ? x[k] * win[i] : 0; im[i] = 0; }
    Spectrum.fft(re, im);
    const p = new Float64Array(N / 2 + 1);
    for (let k = 0; k <= N / 2; k++) p[k] = re[k] * re[k] + im[k] * im[k];
    return p;
  }
  // Höchstwert in ±r Bins (gleitend): verbreiterte Spitzen schwingender Glocken abdecken
  function maxFilter(a, r) {
    const n = a.length, out = new Float32Array(n);
    for (let i = 0; i < n; i++) { let m = -Infinity; for (let j = Math.max(0, i - r); j <= Math.min(n - 1, i + r); j++) if (a[j] > m) m = a[j]; out[i] = m; }
    return out;
  }
  // Grundrauschen: Median je Block, dazwischen linear
  function floorOf(db, k0, k1, block = 128) {
    const out = new Float32Array(db.length).fill(-300), mids = [], meds = [];
    for (let a = k0; a < k1; a += block) {
      const v = Array.from(db.subarray(a, Math.min(k1, a + block))).sort((p, q) => p - q);
      mids.push(a + block / 2); meds.push(v[v.length >> 1]);
    }
    for (let k = k0; k < k1; k++) {
      let j = 0; while (j < mids.length - 2 && mids[j + 1] < k) j++;
      const t = mids.length > 1 ? Math.max(0, Math.min(1, (k - mids[j]) / (mids[j + 1] - mids[j]))) : 0;
      out[k] = mids.length > 1 ? meds[j] * (1 - t) + meds[j + 1] * t : meds[0];
    }
    return out;
  }

  // Vorbereitung: herunterrechnen und Spektrogramm für die Einsatzsuche
  function prepare(samples, sr) {
    const d = decimate(samples, sr);
    const N = 16384, hop = Math.round(HOP * d.sr), win = hann(N), re = new Float64Array(N), im = new Float64Array(N);
    const df = d.sr / N, k0 = Math.ceil(FMIN / df), k1 = Math.floor(FMAX / df), nb = k1 - k0;
    const frames = [], times = [];
    for (let s = 0; s + N <= d.x.length; s += hop) {
      const p = power(d.x, s, N, win, re, im), db = new Float32Array(nb);
      for (let k = 0; k < nb; k++) db[k] = 10 * Math.log10(p[k0 + k] + 1e-20);
      frames.push(maxFilter(db, 2)); times.push((s + N / 2) / d.sr);
    }
    return { x: d.x, sr: d.sr, dur: d.x.length / d.sr, frames, times, df, k0, N };
  }

  // Auswertung erst ab t0 (Sekunden): Teil davor weglassen; Zeiten im Ergebnis sind relativ zu t0
  function trim(P, t0) {
    if (!(t0 > 0)) return P;
    const hop = Math.round(HOP * P.sr), s0 = Math.round(t0 * P.sr), j0 = Math.ceil(s0 / hop);
    return {
      ...P, x: P.x.subarray(s0), dur: Math.max(0, P.dur - t0),
      frames: P.frames.slice(j0), times: P.times.slice(j0).map((t) => t - t0),
    };
  }

  // Neuheit je Zeitpunkt: Anteil der Frequenzen, die danach deutlich lauter sind als in den 8 s davor
  function novelty(P) {
    const { frames } = P, T = frames.length, nb = frames[0] ? frames[0].length : 0;
    const B = Math.round(8 / HOP), A = Math.round(6 / HOP), nov = new Float32Array(T);
    const before = new Float32Array(nb), tmp = new Float32Array(A);
    for (let j = 2; j + A <= T; j++) {
      before.fill(-Infinity);
      for (let i = Math.max(0, j - B); i < j; i++) { const f = frames[i]; for (let k = 0; k < nb; k++) if (f[k] > before[k]) before[k] = f[k]; }
      let cnt = 0;
      for (let k = 0; k < nb; k++) {
        for (let i = 0; i < A; i++) tmp[i] = frames[j + i][k];
        tmp.sort();
        // gewichtet: neue Teiltöne steigen um 20–40 dB, eine lauter werdende Glocke nur wenig
        cnt += Math.min(30, Math.max(0, tmp[Math.floor(A * 0.8)] - before[k] - 14));
      }
      nov[j] = cnt / nb;
    }
    return nov;
  }

  // Klingt schon am Anfang eine Glocke? (deutliche Spitzen statt nur Rauschen)
  function bellAtStart(P) {
    const f = P.frames[Math.min(P.frames.length - 1, Math.round(1 / HOP))];
    if (!f) return false;
    const v = Array.from(f).sort((a, b) => a - b);
    return v[v.length - 1] - v[v.length >> 1] > 30;
  }

  // Genau `count` Einsätze finden (Zeitpunkte in s, aufsteigend)
  function findOnsets(P, count) {
    const nov = novelty(P), t = P.times, win = Math.round(4 / HOP);
    const W = P.N / P.sr;
    const peaks = [];
    for (let j = 0; j < nov.length; j++) {
      if (nov[j] < 0.01) continue;
      let isMax = true;
      for (let i = Math.max(0, j - win); i <= Math.min(nov.length - 1, j + win); i++) if (nov[i] > nov[j] || (nov[i] === nov[j] && i < j)) { isMax = false; break; }
      // Das Fenster reicht W/2 nach vorn: der Einsatz liegt etwas nach dem Höchstwert der Neuheit
      if (isMax) peaks.push({ t: Math.min(P.dur, t[j] + W / 2 - HOP / 2), v: nov[j] });
    }
    const start = bellAtStart(P);
    let pick = [];
    if (start) pick.push({ t: 0, v: Infinity });
    for (const p of [...peaks].sort((a, b) => b.v - a.v)) {
      if (pick.length >= count) break;
      if (pick.some((q) => Math.abs(q.t - p.t) < 3)) continue;
      pick.push(p);
    }
    pick = pick.slice(0, count).sort((a, b) => a.t - b.t);
    // Zu wenige deutliche Einsätze: Rest gleichmässig auffüllen, damit man die Marken verschieben kann
    while (pick.length < count) {
      const ts = [0, ...pick.map((p) => p.t), P.dur];
      let gi = 0; for (let i = 1; i < ts.length - 1; i++) if (ts[i + 1] - ts[i] > ts[gi + 1] - ts[gi]) gi = i;
      pick.push({ t: (ts[gi] + ts[gi + 1]) / 2, v: 0, guess: true }); pick.sort((a, b) => a.t - b.t);
    }
    return { onsets: pick.map((p) => Math.round(p.t * 10) / 10), guessed: pick.map((p) => !!p.guess), nov: Array.from(nov), times: t, start };
  }

  // Gemitteltes Leistungsspektrum eines Abschnitts (absolute Werte, nicht normiert)
  const N2 = 32768;
  function segSpec(P, a, b) {
    const N = N2, win = hann(N), re = new Float64Array(N), im = new Float64Array(N);
    const s0 = Math.max(0, Math.round(a * P.sr)), s1 = Math.min(P.x.length, Math.round(b * P.sr));
    const acc = new Float64Array(N / 2 + 1);
    let n = 0;
    if (s1 - s0 <= N) { const p = power(P.x, s0, N, win, re, im); for (let k = 0; k < acc.length; k++) acc[k] = p[k] * (N / Math.max(1, s1 - s0)); n = 1; }
    else for (let s = s0; s + N <= s1; s += Math.round(P.sr)) { const p = power(P.x, s, N, win, re, im); for (let k = 0; k < acc.length; k++) acc[k] += p[k]; n++; }
    for (let k = 0; k < acc.length; k++) acc[k] /= n;
    return acc;
  }

  // Für jeden Einsatz: was ist neu dazugekommen? Kandidaten für die Oktave mit Bewertung
  // groups[i] = Anzahl Glocken, die beim i-ten Einsatz einsetzen (meist 1)
  function analyzeSteps(P, onsets, groups) {
    const df = P.sr / N2, k0 = Math.ceil(FMIN / df), k1 = Math.min(Math.floor(FMAX * 2.1 / df), N2 / 2 - 1);
    const r = Math.max(2, Math.round(1.5 / df)); // ±1.5 Hz (Pendeln der Glocke verbreitert die Spitzen)
    const seg = (i) => {
      const on = onsets[i], next = i + 1 < onsets.length ? onsets[i + 1] : P.dur;
      let a = on + 3, b = next - 0.5;
      if (b - a < 2.5) a = Math.max(on + 0.5, b - 2.5);
      return [a, Math.max(a + 0.5, b)];
    };
    const dbOf = (p) => { const d = new Float32Array(p.length); for (let k = 0; k < p.length; k++) d[k] = 10 * Math.log10(p[k] + 1e-20); return d; };
    const steps = [];
    let prevP = null, prevDb = null;
    // Vor dem ersten Einsatz: Grundgeräusch (falls genug Vorlauf)
    if (onsets[0] > 1.5) { prevP = segSpec(P, 0, onsets[0] - 0.3); prevDb = dbOf(prevP); }
    for (let i = 0; i < onsets.length; i++) {
      const [a, b] = seg(i);
      const pw = segSpec(P, a, b), db = dbOf(pw), fl = floorOf(db, k0, k1);
      const ref = prevDb ? maxFilter(prevDb, r) : fl;
      const gain = new Float32Array(db.length).fill(-60);
      for (let k = k0; k < k1; k++) gain[k] = Math.min(db[k] - ref[k], db[k] - fl[k]);
      // Neue Spitzen
      const peaks = [];
      for (let k = k0 + r; k < k1 - r; k++) {
        const g = gain[k];
        if (g < 8 || db[k] - fl[k] < 15) continue;
        let isMax = true; for (let j = k - r; j <= k + r; j++) if (gain[j] > g || (gain[j] === g && j < k)) { isMax = false; break; }
        if (!isMax) continue;
        peaks.push({ f: k * df, gain: g, k });
      }
      // Nahe Doppelspitzen (Pendeln der Glocke) zu einer zusammenfassen: die stärkere behalten
      peaks.sort((p, q) => q.gain - p.gain);
      const merged = [];
      for (const p of peaks) if (!merged.some((m) => Math.abs(m.f - p.f) < m.f * 0.006)) merged.push(p);
      // Frequenz: Schwerpunkt der hinzugekommenen Leistung um die Spitze (gleicht das Verschmieren aus)
      for (const p of merged) {
        const rr = Math.round(Math.max(2, p.f * 0.005) / df);
        let sw = 0, sf = 0;
        for (let j = Math.max(k0, p.k - rr); j <= Math.min(k1, p.k + rr); j++) { const w = Math.max(0, pw[j] - (prevP ? prevP[j] : 0)); sw += w; sf += w * j * df; }
        if (sw > 0) p.f = sf / sw;
      }
      const gainAt = (f, tol) => {
        let m = 0; const ka = Math.max(k0, Math.floor((f * (1 - tol)) / df)), kb = Math.min(k1 - 1, Math.ceil((f * (1 + tol)) / df));
        for (let k = ka; k <= kb; k++) if (gain[k] > m) m = gain[k];
        return Math.min(m, 30);
      };
      const cands = merged.filter((p) => p.f >= FMIN && p.f <= FMAX).map((p) => {
        const ev = [[0.25, 0.045], [0.6, 0.025], [1.5, 0.025], [2, 0.02]].map(([q, tol]) => gainAt(p.f * q, tol));
        return { f: Math.round(p.f * 100) / 100, gain: Math.round(p.gain * 10) / 10, score: Math.round((Math.min(p.gain, 40) + 0.5 * ev.reduce((s, v) => s + v, 0)) * 10) / 10, ev };
      }).sort((x, y) => y.score - x.score);
      // Oktaven wählen: die besten, die nicht Teiltöne voneinander sind
      const need = groups ? groups[i] || 1 : 1, chosen = [];
      for (const c of cands) {
        if (chosen.length >= need) break;
        if (chosen.some((o) => [0.25, 0.5, 0.6, 0.75, 1, 1.5, 2, 4, 1 / 0.6, 4 / 3].some((q) => Math.abs(c.f / o.f - q) < 0.02 * q))) continue;
        chosen.push(c);
      }
      // Anzeige: Zuwachs-Spektrum, höchster Wert = 0 dB
      const show = new Float32Array(Math.ceil(FMAX * 1.25 / df));
      let mx = -Infinity; for (let k = k0; k < show.length; k++) if (gain[k] > mx) mx = gain[k];
      for (let k = 0; k < show.length; k++) show[k] = k < k0 ? -90 : Math.max(-90, gain[k] - mx);
      const second = cands.find((c) => !chosen.includes(c));
      steps.push({
        t: onsets[i], seg: [Math.round(a * 10) / 10, Math.round(b * 10) / 10], chosen, cands: cands.slice(0, 12),
        unsure: !chosen.length || chosen.some((c) => c.gain < 15) || need > 1 || (second && chosen.length === 1 && second.score > chosen[0].score * 0.9),
        spec: { db: show, df, sr: P.sr, N: N2, frames: 1 },
      });
      prevP = pw; prevDb = db;
    }
    return steps;
  }

  // ----- Läuteplan -----
  // plan: { total, ring: [Glockennummern 1…], order: 'klein'|'gross'|'eigen'|'frei', seq: [[Nr, …], …] }
  // Ergebnis: Gruppen je Einsatz (Glockennummern) oder null bei 'frei' (Zuordnung nach Tonhöhe)
  function groupsOf(plan) {
    const ring = [...(plan.ring || [])].sort((a, b) => a - b);
    if (plan.order === 'klein') return ring.slice().reverse().map((n) => [n]);
    if (plan.order === 'gross') return ring.map((n) => [n]);
    if (plan.order === 'eigen') return (plan.seq || []).filter((g) => g.length);
    return null;
  }
  function stepCount(plan) { const g = groupsOf(plan); return g ? g.length : (plan.ring || []).length; }
  // Prüft einen eigenen Plan: jede läutende Glocke genau einmal
  function planProblem(plan) {
    const ring = plan.ring || [];
    if (ring.length < 1) return 'Mindestens eine läutende Glocke wählen.';
    if (plan.order !== 'eigen') return '';
    const inSeq = (plan.seq || []).flat();
    const missing = ring.filter((n) => !inSeq.includes(n));
    if (missing.length) return `Reihenfolge unvollständig: ${missing.length === 1 ? 'Glocke' : 'Glocken'} ${missing.join(', ')} fehlt noch.`;
    return '';
  }

  // Oktaven den Glocken zuordnen; Warnungen, wenn Tonhöhe und Nummer (1 = grösste) nicht zusammenpassen
  function assign(plan, steps) {
    const groups = groupsOf(plan), res = {};
    if (groups) {
      steps.forEach((s, i) => {
        const nos = [...(groups[i] || [])].sort((a, b) => a - b);
        const fs = s.chosen.map((c) => c.f).sort((a, b) => a - b);
        nos.forEach((n, j) => { if (fs[j]) res[n] = { f: fs[j], step: i, unsure: s.unsure }; });
      });
    } else {
      const ring = [...plan.ring].sort((a, b) => a - b);
      const list = steps.map((s, i) => ({ f: s.chosen[0] && s.chosen[0].f, step: i, unsure: s.unsure })).filter((x) => x.f).sort((a, b) => a.f - b.f);
      list.forEach((x, j) => { if (ring[j]) res[ring[j]] = x; });
    }
    const warnings = [];
    const nos = Object.keys(res).map(Number).sort((a, b) => a - b);
    const tol = Math.pow(2, 0.3 / 12); // knapp ⅓ Halbton: gleich gestimmte Glocken nicht beanstanden
    for (let i = 0; i + 1 < nos.length; i++) {
      const a = nos[i], b = nos[i + 1];
      if (res[a].f > res[b].f * tol) warnings.push({ a, b, text: `Glocke ${a} klingt höher als Glocke ${b} – Reihenfolge oder Einsatzmarke prüfen.` });
    }
    steps.forEach((s, i) => { if (!s.chosen.length) warnings.push({ step: i, text: `Beim ${i + 1}. Einsatz keine neue Glocke gefunden – Marke prüfen.` }); });
    return { bells: res, warnings };
  }

  return { prepare, trim, findOnsets, analyzeSteps, groupsOf, stepCount, planProblem, assign, FMIN, FMAX };
})();
if (typeof window !== 'undefined') window.VG = VG;
