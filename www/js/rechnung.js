// ===== Berechnungskern (entspricht Factsheet "Töne_Rippe") =====
// Reine Rechenfunktionen ohne Bezug zur Oberfläche. DATA kommt aus daten.js.
// ref = Abstand des Referenztons zum Nominal in 1/16-Halbtönen (Tabelle läuft absteigend).
const PARTIALS = [
  { key: 'unterton', label: 'Unterton', ref: +192 },
  { key: 'nominal', label: 'Nominal', ref: 0, computed: true },
  { key: 'prime', label: 'Prime', ref: 0 },
  { key: 'terz', label: 'Terz', ref: -50 },
  { key: 'quinte', label: 'Quinte', ref: -112 },
  { key: 'oktave', label: 'Oktave', ref: -192 },
  { key: 'dezime', label: 'Dezime', ref: -256 },
  { key: 'undezime', label: 'Undezime', ref: -272, note: 'gleiche 16tel wie Schlagton' },
  { key: 'duodezime', label: 'Duodezime', ref: -304 },
  { key: 'doppeloktave', label: 'Doppeloktave', ref: -384 },
];

// Rippenklassen nach RS (Rippenstärke); obere Grenze jeweils ausschliesslich
const RIPPEN_KLASSEN = [
  { bis: -6, name: 'Sehr leichte Rippe', kurz: 'sehr leicht' },
  { bis: 0, name: 'Leichte Rippe', kurz: 'leicht' },
  { bis: 6, name: 'Mittlere Rippe', kurz: 'mittel' },
  { bis: 12, name: 'Schwere Rippe', kurz: 'schwer' },
  { bis: Infinity, name: 'Sehr schwere Rippe', kurz: 'sehr schwer' },
];
function ripKlasseIdx(rs) { return rs === null ? -1 : RIPPEN_KLASSEN.findIndex((k) => rs < k.bis); }

function toneFreq(i, a1) { return a1 * Math.pow(2, ((DATA.anchor - i) * 6.25) / 1200); }
function validIdx(i) { return Number.isInteger(i) && i >= 0 && i < DATA.tones.length; }
function nearestIdx(f, a1) {
  if (!(f > 0)) return null;
  // Tabelle absteigend; erster Treffer des Minimums wie MATCH(MIN(ABS(...)))
  let best = null, bd = Infinity;
  for (let i = 0; i < DATA.tones.length; i++) {
    const d = Math.abs(toneFreq(i, a1) - f);
    if (d < bd) { bd = d; best = i; }
  }
  return best;
}
function baseTone(name) {
  if (!name) return '';
  return name.split(';')[0].trim().split(' ')[0];
}
function num(v) {
  if (v === null || v === undefined) return null;
  const s = String(v).trim().replace(/[’'\s]/g, '').replace(',', '.');
  if (s === '') return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

function computeBell(bell, a1) {
  const f = bell.f || {};
  const rows = {};
  for (const p of PARTIALS) {
    if (p.computed) continue;
    const fm = num(f[p.key]);
    const idx = nearestIdx(fm, a1);
    rows[p.key] = { measured: fm, idx, bezug: idx === null ? null : toneFreq(idx, a1), ton: idx === null ? '' : DATA.tones[idx] };
  }
  // Nominal = Oktave-Ton eine Oktave tiefer (Excel D12)
  const okt = rows.oktave.idx;
  const nIdx = okt === null ? null : okt + 192;
  const nOk = nIdx !== null && validIdx(nIdx);
  rows.nominal = { measured: nOk ? toneFreq(nIdx, a1) : null, idx: nOk ? nIdx : null, bezug: null, ton: nOk ? DATA.tones[nIdx] : '' };
  for (const p of PARTIALS) {
    const r = rows[p.key];
    const ri = nOk ? nIdx + p.ref : null;
    r.refIdx = ri !== null && validIdx(ri) ? ri : null;
    r.refTon = r.refIdx === null ? '' : DATA.tones[r.refIdx];
    r.refHz = r.refIdx === null ? null : toneFreq(r.refIdx, a1);
    // Abweichung in 1/16-Halbtönen (positiv = höher als Referenz)
    r.dev = (r.idx !== null && r.refIdx !== null && !p.computed) ? r.refIdx - r.idx : null;
  }
  // Rippe: RS = D · f(Nominal) · I / 3875 − 100
  const D = num(bell.durchmesser);
  const fN = rows.nominal.measured;
  const I = num(bell.korrektur) ?? 1;
  const rs = D && fN ? (D * fN * I) / 3875 - 100 : null;
  // Automatischer Schlagton für die Rippe; folgt einer Sonderauswahl ±1 Halbton (window.nomShift, app.js)
  const h = nOk && typeof window !== 'undefined' && window.nomShift ? window.nomShift(bell, nIdx) : 0;
  const autoSchlag = baseTone(h ? toneShift(nIdx, h) : rows.nominal.ton);
  const schlagton = bell.schlagton || (DATA.rip.tones.includes(autoSchlag) ? autoSchlag : '');
  let ripKg = null, ripGroup = null, ripD = null;
  if (rs !== null && schlagton && DATA.rip.kg[schlagton]) {
    let g = -1;
    DATA.rip.rs.forEach((v, k) => { if (v <= rs) g = k; });
    // Excel: INDEX(Rippentabelle[], …, MATCH(RS; C3:AN3; 1)) – die Tabelle beginnt bei Spalte B,
    // der MATCH-Bereich bei C. Dadurch liefert Excel das kg der Spalte links vom Treffer
    // (= Gewicht der vorherigen Rippengruppe). Das wird hier 1:1 nachgebildet.
    if (g >= 1) {
      ripGroup = g - 1;
      const kg = DATA.rip.kg[schlagton][g - 1];
      ripD = DATA.rip.d[schlagton][g - 1];
      if (kg !== null && kg !== undefined) ripKg = Math.ceil(kg / 100) * 100;
    }
  }
  const mittel = D && fN ? 11.42 * Math.pow(D / 1000, 11 / 3) * Math.pow(fN, 2 / 3) : null;
  const range = mittel === null ? null : [
    { label: '+11 %', v: mittel * 1.11 }, { label: '+3.5 %', v: mittel * 1.035 }, { label: 'Mittel', v: mittel },
    { label: '−3.5 %', v: mittel * 0.965 }, { label: '−11 %', v: mittel * 0.89 },
  ];
  const klasse = rs === null ? null : RIPPEN_KLASSEN[ripKlasseIdx(rs)].name;
  return { rows, rs, schlagton, autoSchlag, ripKg, ripGroup, ripD, range, klasse, I };
}

// ===== Einheitliche Schreibweise (Kreuz- oder b-Namen) je Geläut =====
// Quintenzirkel als Linie: q = 0 → c, 1 → g, … 7 → cis; −1 → f, −2 → b, … −7 → ces.
// Ein Fenster aus 12 aufeinanderfolgenden q [k, k+11] gibt jedem Halbton genau einen Namen.
const SW = (() => {
  const LET = ['f', 'c', 'g', 'd', 'a', 'e', 'h'], NAT = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, h: 11 };
  const FLAT = { c: 'ces', d: 'des', e: 'es', f: 'fes', g: 'ges', a: 'as', h: 'b' };
  const COMMON = new Set(['cis', 'es', 'fis', 'as', 'b']);
  const mod = (a, n) => ((a % n) + n) % n;
  const info = (q) => {
    const l = LET[mod(q + 1, 7)], acc = Math.floor((q + 1) / 7);
    const name = acc === 0 ? l : acc === 1 ? l + 'is' : acc === -1 ? FLAT[l] : null;
    return { q, name, acc, pc: mod(7 * q, 12), lpc: NAT[l] };
  };
  const ALL = []; for (let q = -8; q <= 12; q++) ALL.push(info(q));
  const BY_NAME = Object.fromEntries(ALL.map((x) => [x.name, x]));
  const qIn = (pc, k) => ALL.find((x) => x.pc === pc && x.q >= k && x.q <= k + 11);
  // Namen für einen Halbton, die eine Bezugsglocke tragen darf (ohne fes/his); wide: auch fes/his (Sonderauswahl)
  const choices = (pc, wide = false) => ALL.filter((x) => x.pc === pc && (wide || (x.q >= -7 && x.q <= 11)));
  // Fenster, das q enthält und möglichst nahe am Fenster k0 des Geläuts liegt (Sonderauswahl einer Glocke)
  const windowNear = (q, k0) => Math.min(Math.max(k0 ?? -4, q - 11), q);
  // Bestes Fenster für die Halbtöne der Glocken; ref = q der massgebenden Glocke (oder null)
  function windowFor(pcs, ref = null) {
    let best = null;
    for (let k = -7; k <= 0; k++) {
      if (ref !== null && (ref < k || ref > k + 11)) continue;
      const qs = pcs.map((pc) => qIn(pc, k));
      const score = [
        pcs.length ? Math.max(...qs.map((x) => x.q)) - Math.min(...qs.map((x) => x.q)) : 0,
        qs.reduce((a, x) => a + Math.abs(x.acc), 0),
        -qs.filter((x) => COMMON.has(x.name)).length,
        Math.abs(k + 4),
      ];
      const d = best ? score.findIndex((v, i) => v !== best.score[i]) : 0;
      if (!best || (d >= 0 && score[d] < best.score[d])) best = { k, score };
    }
    return best ? best.k : null;
  }
  // Ein Tonname im Datenformat (z. B. 'ais4', 'B1', 'H') in der Schreibweise des Fensters k
  function token(tok, k) {
    const m = tok.match(/^([A-Za-z]+)(\d?)$/); if (!m) return tok;
    const up = m[1][0] !== m[1][0].toLowerCase(), x = BY_NAME[m[1].toLowerCase()];
    if (!x || (!up && m[2] === '')) return tok;
    const o = up ? 2 - Number(m[2] || 0) : Number(m[2]) + 3;           // Oktave (c' = 4)
    const abs = 12 * o + x.lpc + x.acc, y = qIn(x.pc, k);
    const o2 = Math.round((abs - y.lpc - y.acc) / 12);
    if (o2 >= 3) return y.name + (o2 - 3);
    const n = y.name[0].toUpperCase() + y.name.slice(1);
    return n + (o2 === 2 ? '' : String(2 - o2));
  }
  function spell(name, k) {
    if (k === null || k === undefined) return name;
    return String(name).replace(/([A-Za-z]+\d?)(?:\/[A-Za-z]+\d?)?/g, (all, a) => token(a, k));
  }
  return { windowFor, windowNear, spell, choices, qOf: (pc, k) => qIn(pc, k).q, pcOf: (s) => mod(9 + s, 12), cur: null };
})();

// Anzeige der Tonnamen mit Oktavstrichen: gis0/as0 → gis°/as°, g1 → g', g2 → g'', A1 → A₁
// Doppelnamen werden nach der aktuellen Schreibweise (SW.cur) vereinheitlicht.
function tn(name) { return name ? tnK(name, SW.cur) : ''; }
// Ton mit Abweichung in 1/16-Halbtönen: 'f1 +3' → { t: "f'", d: '+3' }; Grenzfälle ('c5 -8 ; h4 +8') → erster Teil
function toneParts(name, k = SW.cur) {
  if (!name) return { t: '', d: '' };
  const first = name.split(';')[0].trim(), m = first.match(/^(\S+)(?:\s+([+-]\d+))?$/);
  if (!m) return { t: tnK(first, k), d: '' };
  const d = m[2] ? Number(m[2]) : 0;
  return { t: tnK(m[1], k), d: d > 0 ? '+' + d : d < 0 ? '-' + Math.abs(d) : '±0' };
}
// Ton eines Tabellenindex, um h Halbtöne umbenannt; die Abweichung (1/16) wird angepasst: 'c5 -8' mit h = −1 → 'h4 +8'
function toneShift(idx, h) {
  if (!h || idx === null || idx === undefined) return DATA.tones[idx] || '';
  const p = DATA.anchor - idx, s = Math.round(p / 16) + h, d = p - 16 * s, j = DATA.anchor - 16 * s;
  if (j < 0 || j >= DATA.tones.length) return DATA.tones[idx];
  const base = baseTone(DATA.tones[j]);
  return d ? `${base} ${d > 0 ? '+' : ''}${d}` : base;
}
function toneLabel(name, k = SW.cur) { const p = toneParts(name, k); return p.d ? `${p.t} ${p.d}` : p.t; }
function tnK(name, k) {
  if (!name) return '';
  return SW.spell(String(name), k).replace(/([A-Za-z]+)(\d)/g, (m, n, d) => {
    if (n[0] === n[0].toUpperCase()) return n + (d === '1' ? '₁' : d === '2' ? '₂' : d === '0' ? '' : d);
    return n + (d === '0' ? '°' : "'".repeat(Number(d)));
  });
}

