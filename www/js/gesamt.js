// ===== Gesamtgeläut: Läuteplan, Aufnahme des Einläutens, Einsätze, Oktaven übernehmen =====
// Gespeichert wird in state.g.gesamt:
//   plan: { total, ring: [Nr], order: 'klein'|'gross'|'eigen'|'frei', seq: [[Nr, …], …] }
//   ana:  { file, dur, date, sig, onsets: [s], steps: [{ t, seg, chosen: [{f,gain,score}], unsure, spek }], fix: { Nr: Hz } }
//   applied: true, sobald die Oktaven in die Glocken übernommen wurden
const GE = (() => {
  const MAX_BELLS = 16;
  let cur = null; // Aufnahme dieser Sitzung: { g, samples, sr, name, P }
  let ac = null, src = null, detailStep = -1, detailBell = null;
  const audioCtx = () => (ac = ac || new (window.AudioContext || window.webkitAudioContext)());
  const tone = (f) => { const i = nearestIdx(f, a1()); return i === null ? '' : tn(DATA.tones[i]); };
  const fmtT = (s) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`;

  function ge() {
    const g = state.g;
    if (!g.gesamt) {
      const total = Math.min(MAX_BELLS, Math.max(2, g.bells.length));
      g.gesamt = { plan: { total, ring: Array.from({ length: total }, (_, i) => i + 1), order: 'klein', seq: [] } };
    }
    return g.gesamt;
  }
  const plan = () => ge().plan;
  const audio = () => (cur && cur.g === state.g ? cur : null);
  const sigOf = (p) => JSON.stringify(VG.groupsOf(p) || ['frei', [...p.ring].sort((a, b) => a - b)]);
  const changed = () => { ge().applied = false; setDirty(true); renderMotiv(); };

  // ----- Läuteplan -----
  function renderPlan() {
    const p = plan();
    $('ge_total').textContent = p.total;
    $('ge_minus').disabled = p.total <= 2; $('ge_plus').disabled = p.total >= MAX_BELLS;
    const name = (n) => { const b = state.g.bells[n - 1]; return b && b.name ? b.name : ''; };
    $('ge_ring').innerHTML = Array.from({ length: p.total }, (_, i) => i + 1).map((n) =>
      `<button type="button" class="chip" data-n="${n}" aria-pressed="${p.ring.includes(n)}" title="${esc(name(n) || 'Glocke ' + n)}">${n}</button>`).join('');
    [...$('ge_order').children].forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.order === p.order)));
    $('ge_seqRow').hidden = p.order !== 'eigen';
    if (p.order === 'eigen') {
      const inSeq = p.seq.flat();
      $('ge_seq').innerHTML = p.seq.length
        ? p.seq.map((g, i) => `<span class="seq-step"><small>${i + 1}.</small>${g.map((n) => `<b>${n}</b>`).join('<i>+</i>')}</span>`).join('<span class="seq-arr">→</span>')
        : '<span class="dim small">Noch keine Reihenfolge – unten die Glocke antippen, die zuerst einsetzt.</span>';
      const rest = p.ring.filter((n) => !inSeq.includes(n)).sort((a, b) => a - b);
      $('ge_seqPick').innerHTML = rest.length ? rest.map((n) => `<button type="button" class="chip" data-n="${n}">${n}</button>`).join('') : '<span class="okmsg small">alle eingeteilt</span>';
      $('ge_together').disabled = !p.seq.length || !rest.length;
      $('ge_seqBack').disabled = $('ge_seqReset').disabled = !p.seq.length;
    }
    const prob = VG.planProblem(p), sum = $('ge_planSum');
    if (prob) { sum.innerHTML = `<span class="err">${esc(prob)}</span>`; return; }
    const groups = VG.groupsOf(p), n = VG.stepCount(p);
    sum.innerHTML = groups
      ? `<b>${n} ${n === 1 ? 'Einsatz' : 'Einsätze'}:</b> ${groups.map((g) => g.join('+')).join(' → ')}`
      : `<b>${n} Einsätze</b> in unbekannter Reihenfolge – die Glocken werden nach Tonhöhe nummeriert (1 = tiefste).`;
  }
  function planChanged() {
    renderPlan(); setDirty(true);
    if (VG.planProblem(plan())) { renderResult(); renderMotiv(); return; }
    const a = audio(), ana = ge().ana;
    if (a) { detect(); return; }
    renderResult(); changed();
    if (ana && ana.sig !== sigOf(plan())) toast('Läuteplan geändert – für eine neue Auswertung die Aufnahme erneut laden.');
  }
  $('ge_minus').onclick = () => { const p = plan(); if (p.total <= 2) return; p.total--; p.ring = p.ring.filter((n) => n <= p.total); p.seq = p.seq.map((g) => g.filter((n) => n <= p.total)).filter((g) => g.length); planChanged(); };
  $('ge_plus').onclick = () => { const p = plan(); if (p.total >= MAX_BELLS) return; p.total++; p.ring.push(p.total); planChanged(); };
  $('ge_ring').addEventListener('click', (e) => {
    const n = +e.target.closest('.chip')?.dataset.n; if (!n) return;
    const p = plan();
    if (p.ring.includes(n)) { p.ring = p.ring.filter((x) => x !== n); p.seq = p.seq.map((g) => g.filter((x) => x !== n)).filter((g) => g.length); }
    else p.ring = [...p.ring, n].sort((a, b) => a - b);
    planChanged();
  });
  $('ge_order').addEventListener('click', (e) => {
    const o = e.target.closest('button')?.dataset.order; if (!o || o === plan().order) return;
    plan().order = o; planChanged();
  });
  $('ge_seqPick').addEventListener('click', (e) => {
    const n = +e.target.closest('.chip')?.dataset.n; if (!n) return;
    const p = plan();
    if ($('ge_together').checked && p.seq.length) p.seq[p.seq.length - 1].push(n); else p.seq.push([n]);
    $('ge_together').checked = false;
    planChanged();
  });
  $('ge_seqBack').onclick = () => { const p = plan(), last = p.seq[p.seq.length - 1]; if (!last) return; last.pop(); if (!last.length) p.seq.pop(); planChanged(); };
  $('ge_seqReset').onclick = () => { plan().seq = []; planChanged(); };

  // ----- Wellenform mit verschiebbaren Einsatzmarken -----
  const wave = (() => {
    const canvas = $('ge_wave'), ctx = canvas.getContext('2d');
    let data = null, sr = 8000, W = 0, H = 0, dpr = 1, env = null, marks = [], labels = [], segs = [], drag = -1, dragX = 0, start = 0;
    const GRIP = 20; // Höhe des Griffs „Beginn“ am unteren Rand
    const START = -2; // drag-Wert für den Beginn-Griff
    const css = (n) => getComputedStyle(canvas).getPropertyValue(n).trim();
    const dur = () => (data ? data.length / sr : 1);
    const xOf = (t) => (t / dur()) * W, tOf = (x) => Math.max(0, Math.min(dur(), (x / W) * dur()));
    function resize() { dpr = devicePixelRatio || 1; const r = canvas.getBoundingClientRect(); W = r.width; H = r.height; canvas.width = W * dpr; canvas.height = H * dpr; env = null; draw(); }
    function envelope() {
      const cols = Math.max(1, Math.floor(W)), per = data.length / cols, mx = new Float32Array(cols);
      for (let c = 0; c < cols; c++) {
        let hi = 0; const a = Math.floor(c * per), b = Math.min(data.length, Math.floor((c + 1) * per));
        for (let i = a; i < b; i += Math.max(1, Math.floor((b - a) / 300))) { const v = Math.abs(data[i]); if (v > hi) hi = v; }
        mx[c] = hi;
      }
      let peak = 1e-9; for (const v of mx) peak = Math.max(peak, v);
      return { mx, peak };
    }
    function draw() {
      if (!W) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H);
      if (!data) return;
      env = env || envelope();
      const top = 18, mid = top + (H - top) / 2, amp = (H - top) / 2 - 2;
      ctx.fillStyle = css('--sel');
      for (const [a, b] of segs) ctx.fillRect(xOf(a), top, Math.max(1, xOf(b) - xOf(a)), H - top);
      ctx.fillStyle = css('--wave');
      for (let c = 0; c < env.mx.length; c++) { const h = (env.mx[c] / env.peak) * amp; ctx.fillRect(c, mid - h, 1, Math.max(1, 2 * h)); }
      ctx.fillStyle = css('--muted'); ctx.font = '10px ' + css('--f-mono'); ctx.textBaseline = 'bottom';
      const d = dur(), step = [5, 10, 15, 30, 60, 120].find((v) => (d / v) * 46 <= W) || 300;
      for (let t = step; t < d; t += step) { const x = xOf(t); ctx.fillRect(x, H - 4, 1, 4); ctx.fillText(t + ' s', x + 2, H - 4); }
      // Beginn der Auswertung: Teil davor abgedunkelt, Griff unten
      const sx = Math.round(drag === START ? dragX : xOf(start)) + 0.5;
      ctx.fillStyle = css('--bg'); ctx.globalAlpha = .85; ctx.fillRect(0, top, sx, H - top); ctx.globalAlpha = 1;
      ctx.strokeStyle = css('--ink'); ctx.lineWidth = drag === START ? 2 : 1.5; ctx.setLineDash([4, 3]);
      ctx.beginPath(); ctx.moveTo(sx, top); ctx.lineTo(sx, H); ctx.stroke(); ctx.setLineDash([]);
      ctx.font = '600 11px ' + css('--f-mono'); ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
      const gt = '▸ Beginn', gw = ctx.measureText(gt).width + 12, gx = Math.min(W - gw, Math.max(0, sx - 1));
      ctx.fillStyle = css('--ink'); ctx.fillRect(gx, H - GRIP, gw, GRIP);
      ctx.fillStyle = css('--bg'); ctx.fillText(gt, gx + 6, H - GRIP / 2);
      ctx.font = '600 11px ' + css('--f-mono'); ctx.textBaseline = 'top';
      let lastR = -Infinity;
      marks.forEach((t, i) => {
        const x = Math.round(drag === i ? dragX : xOf(t)) + 0.5;
        ctx.strokeStyle = css('--hl'); ctx.lineWidth = drag === i ? 2 : 1.5;
        ctx.beginPath(); ctx.moveTo(x, top); ctx.lineTo(x, H); ctx.stroke();
        // Lange Beschriftung nur, wenn sie bis zur nächsten Marke Platz hat; sonst nur die Nummer
        const next = i + 1 < marks.length ? xOf(marks[i + 1]) : W + 40;
        let txt = labels[i] || String(i + 1), w = ctx.measureText(txt).width + 10;
        if (x + w > next - 4 || x - w / 2 < lastR) { txt = String(i + 1); w = ctx.measureText(txt).width + 10; }
        const bx = Math.min(W - w, Math.max(lastR + 2, Math.max(0, x - (txt.length > 2 ? 0 : w / 2))));
        lastR = bx + w;
        ctx.fillStyle = css('--hl'); ctx.fillRect(bx, 0, w, 16);
        ctx.fillStyle = '#111'; ctx.textAlign = 'left'; ctx.fillText(txt, bx + 5, 2);
      });
    }
    const localX = (e) => e.clientX - canvas.getBoundingClientRect().left;
    const localY = (e) => e.clientY - canvas.getBoundingClientRect().top;
    const nearStart = (x, y) => y >= H - GRIP - 4 && x >= xOf(start) - 16 && x <= xOf(start) + 80;
    const near = (x, y) => {
      if (y !== undefined && nearStart(x, y)) return START;
      let best = -1, bd = 22; marks.forEach((t, i) => { const d = Math.abs(xOf(t) - x); if (d < bd) { bd = d; best = i; } });
      if (best < 0 && y !== undefined && Math.abs(xOf(start) - x) < 14) return START;
      return best;
    };
    canvas.addEventListener('pointerdown', (e) => {
      if (!data) return;
      const i = near(localX(e), localY(e)); if (i === -1) return;
      try { canvas.setPointerCapture(e.pointerId); } catch {}
      drag = i; dragX = localX(e); draw(); e.preventDefault();
    });
    canvas.addEventListener('pointermove', (e) => {
      if (drag !== -1) { dragX = Math.max(0, Math.min(W, localX(e))); draw(); $('ge_waveInfo').textContent = drag === START ? `Beginn: ${tOf(dragX).toFixed(1)} s` : `Einsatz ${drag + 1}: ${tOf(dragX).toFixed(1)} s`; return; }
      if (data) canvas.style.cursor = near(localX(e), localY(e)) !== -1 ? 'ew-resize' : '';
    });
    const end = (e, cancel) => {
      if (drag === -1) return;
      const i = drag; drag = -1;
      if (cancel) { draw(); return; }
      if (i === START) {
        const t = Math.round(Math.max(0, Math.min(dur() - 6, tOf(dragX))) * 10) / 10;
        if (t !== start) { start = t; draw(); onStart(t); } else draw();
        return;
      }
      // Reihenfolge der Einsätze bleibt erhalten: zwischen den Nachbarn (mind. 1 s Abstand)
      const lo = i > 0 ? marks[i - 1] + 1 : start, hi = i + 1 < marks.length ? marks[i + 1] - 1 : dur() - 1;
      const t = Math.round(Math.max(lo, Math.min(hi, tOf(dragX))) * 10) / 10;
      if (t !== marks[i]) { marks[i] = t; draw(); onMove(marks.slice()); } else draw();
    };
    canvas.addEventListener('pointerup', (e) => end(e, false));
    canvas.addEventListener('pointercancel', (e) => end(e, true));
    new ResizeObserver(resize).observe(canvas);
    return {
      set(d, rate) { data = d; sr = rate; env = null; draw(); },
      setMarks(m, l, s) { marks = m.slice(); labels = l || []; segs = s || []; draw(); },
      setStart(t) { start = t || 0; draw(); },
    };
  })();

  // ----- Datei / Aufnahme auswerten -----
  function busy(on) { $('ge_busy').hidden = !on; }
  function use(samples, sr, name) {
    cur = { g: state.g, samples, sr, name, P: null, start: 0 };
    wave.setStart(0); renderStart();
    $('ge_waveBox').hidden = false; $('ge_play').hidden = false;
    $('ge_info').innerHTML = `<strong>${esc(name)}</strong> · ${fmtT(samples.length / sr)}`;
    wave.setMarks([], [], []);
    busy(true);
    setTimeout(() => {
      try {
        cur.P = VG.prepare(samples, sr);
        wave.set(cur.P.x, cur.P.sr);
      } catch (e) { busy(false); $('ge_info').innerHTML = '<span class="err">Die Auswertung ist fehlgeschlagen.</span>'; return; }
      detect();
    }, 40);
  }
  // Einsätze suchen (Anzahl aus dem Läuteplan) und auswerten
  function detect() {
    const a = audio(); if (!a || !a.P) return;
    if (VG.planProblem(plan())) { renderResult(); return; }
    busy(true);
    setTimeout(() => {
      const st = a.start || 0, O = VG.findOnsets(VG.trim(a.P, st), VG.stepCount(plan()));
      evaluate(O.onsets.map((t) => Math.round((t + st) * 10) / 10), O.guessed.some(Boolean));
    }, 30);
  }
  function evaluate(onsets, guessed) {
    const a = audio(); if (!a || !a.P) return;
    busy(true);
    setTimeout(() => {
      const groups = VG.groupsOf(plan());
      const st = a.start || 0, r1 = (t) => Math.round((t + st) * 10) / 10;
      const steps = VG.analyzeSteps(VG.trim(a.P, st), onsets.map((t) => Math.max(0, t - st)), groups ? groups.map((g) => g.length) : null);
      ge().ana = {
        file: a.name, dur: Math.round(a.P.dur * 10) / 10, date: Date.now(), sig: sigOf(plan()), start: st, onsets, fix: {},
        steps: steps.map((s) => ({ t: r1(s.t), seg: s.seg.map(r1), chosen: s.chosen.map(({ f, gain, score }) => ({ f, gain, score })), unsure: s.unsure, spek: Spectrum.pack(s.spec, {}, VG.FMAX * 1.15) })),
      };
      busy(false); detailStep = -1;
      changed(); renderResult();
      if (guessed) toast('Nicht alle Einsätze waren deutlich – bitte die Marken prüfen.');
    }, 30);
  }
  function onMove(onsets) { evaluate(onsets, false); }
  // Beginn der Auswertung ändern: Einsätze neu suchen
  function onStart(t) { const a = audio(); if (!a) return; a.start = t; renderStart(); detect(); }
  function renderStart() {
    const a = audio(), st = a ? a.start || 0 : 0;
    $('ge_start').value = st ? st.toFixed(1) : '0';
    $('ge_startReset').disabled = !st;
  }
  $('ge_start').addEventListener('change', (e) => {
    const a = audio(); if (!a || !a.P) return;
    let t = Math.round(Math.max(0, Math.min(a.P.dur - 6, parseFloat(String(e.target.value).replace(',', '.')) || 0)) * 10) / 10;
    wave.setStart(t); onStart(t);
  });
  $('ge_startReset').onclick = () => { wave.setStart(0); onStart(0); };

  async function load(file) {
    $('ge_info').innerHTML = `<strong>${esc(file.name)}</strong> wird gelesen …`;
    try {
      const au = await audioCtx().decodeAudioData((await file.arrayBuffer()).slice(0));
      const n = au.length, ch = au.numberOfChannels, mono = new Float32Array(n);
      for (let c = 0; c < ch; c++) { const d = au.getChannelData(c); for (let i = 0; i < n; i++) mono[i] += d[i] / ch; }
      if (n < au.sampleRate * 5) { $('ge_info').innerHTML = `<span class="err">„${esc(file.name)}“ ist zu kurz für ein Einläuten.</span>`; return; }
      use(mono, au.sampleRate, file.name);
    } catch {
      $('ge_info').innerHTML = `<span class="err">„${esc(file.name)}“ konnte nicht gelesen werden.</span> Dieses Format unterstützt das Gerät nicht. Bitte als WAV oder MP3 speichern und erneut laden.`;
    }
  }
  $('ge_file').addEventListener('change', (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) load(f); });
  const drop = $('ge_drop');
  ['dragenter', 'dragover'].forEach((t) => drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.add('over'); }));
  ['dragleave', 'drop'].forEach((t) => drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.remove('over'); }));
  drop.addEventListener('drop', (e) => { const f = e.dataTransfer.files[0]; if (f) load(f); });

  function stopPlay() { if (src) { try { src.stop(); } catch {} src = null; } $('ge_play').textContent = '▶ Abspielen'; }
  $('ge_play').onclick = () => {
    if (src) return stopPlay();
    const a = audio(); if (!a) return;
    const c = audioCtx(), buf = c.createBuffer(1, a.samples.length, a.sr); buf.copyToChannel(a.samples, 0);
    const node = c.createBufferSource(); node.buffer = buf; node.connect(c.destination);
    node.onended = () => { if (src === node) stopPlay(); };
    c.resume(); node.start(); src = node; $('ge_play').textContent = '■ Stopp';
  };

  // ----- Ergebnis -----
  // Zuordnung Glocke → Oktave (mit von Hand gewählten Spitzen)
  function result() {
    const g = ge(), ana = g.ana;
    if (!ana || VG.planProblem(g.plan)) return null;
    const stale = ana.sig !== sigOf(g.plan);
    const A = VG.assign(g.plan, ana.steps);
    for (const [n, f] of Object.entries(ana.fix || {})) if (A.bells[n]) A.bells[n] = { ...A.bells[n], f, fixed: true, unsure: false };
    // Warnungen nach Übersteuerung von Hand neu prüfen
    const B = VG.assign({ ...g.plan, order: 'eigen', seq: Object.keys(A.bells).map((n) => [+n]) }, Object.keys(A.bells).map((n) => ({ chosen: [{ f: A.bells[n].f }] })));
    const warnings = [...B.warnings, ...A.warnings.filter((w) => w.step !== undefined)];
    return { bells: A.bells, warnings, stale };
  }
  function renderResult() {
    const ana = ge().ana, R = result();
    $('ge_resSec').hidden = !ana;
    const a = audio();
    if (a && a.P && ana) {
      const groups = VG.groupsOf(plan());
      const labels = ana.steps.map((s, i) => groups && groups[i] ? `${i + 1}: Gl. ${groups[i].join('+')}` : `${i + 1}`);
      wave.setMarks(ana.onsets, labels, ana.steps.map((s) => s.seg));
      $('ge_waveInfo').textContent = '';
    }
    if (!ana) { $('ge_detail').hidden = true; return; }
    if (!a) $('ge_info').innerHTML = `Gespeichert: <strong>${esc(ana.file || 'Aufnahme')}</strong>${ana.start ? ` · ausgewertet ab ${ana.start.toFixed(1)} s` : ''} · Einsätze bei ${ana.onsets.map((t) => t.toFixed(1)).join(', ')} s. Um Marken zu verschieben, die Aufnahme erneut laden.`;
    const warn = [];
    if (!R) warn.push('Läuteplan unvollständig – siehe oben.');
    else {
      if (R.stale) warn.push(a ? 'Läuteplan geändert – wird neu ausgewertet.' : 'Der Läuteplan passt nicht mehr zu dieser Auswertung. Für eine neue Auswertung die Aufnahme erneut laden.');
      R.warnings.forEach((w) => warn.push(w.text));
    }
    $('ge_warn').innerHTML = warn.map((t) => `<p>⚠ ${esc(t)}</p>`).join('');
    const rows = [];
    if (R) {
      const byStep = new Map();
      for (const [n, v] of Object.entries(R.bells)) { if (!byStep.has(v.step)) byStep.set(v.step, []); byStep.get(v.step).push({ n: +n, ...v }); }
      ana.steps.forEach((s, i) => {
        const list = (byStep.get(i) || []).sort((x, y) => x.n - y.n);
        if (!list.length) list.push({ n: null });
        list.forEach((v, j) => {
          const bad = R.warnings.some((w) => w.a === v.n || w.b === v.n);
          const b = v.n ? state.g.bells[v.n - 1] : null;
          rows.push(`<tr data-step="${i}" data-n="${v.n || ''}" class="${detailStep === i && (detailBell === v.n) ? 'on' : ''}${bad ? ' bad' : ''}">
            <td>${j === 0 ? `${i + 1}.` : ''}</td><td class="n">${j === 0 ? s.t.toFixed(1) + ' s' : ''}</td>
            <td>${v.n ? `<b>Glocke ${v.n}</b>${b && b.name ? ` <small class="dim">${esc(b.name)}</small>` : ''}` : '<span class="dim">—</span>'}</td>
            <td class="n num">${v.f ? v.f.toFixed(1) : '—'}</td><td class="ton">${v.f ? tone(v.f) : ''}</td>
            <td>${v.fixed ? '<span class="tag">von Hand</span>' : v.unsure ? '<span class="tag warn">unsicher</span>' : ''}</td></tr>`);
        });
      });
    }
    $('ge_rows').innerHTML = rows.join('');
    $('ge_apply').disabled = !R || R.stale || !Object.keys(R.bells).length;
    $('ge_applied').textContent = ge().applied ? 'Übernommen.' : R && !R.stale ? 'Noch nicht übernommen.' : '';
    $('ge_applied').className = 'status' + (ge().applied ? ' ok' : '');
    renderDetail();
  }

  // Zuwachs-Spektrum eines Einsatzes; eine andere Spitze als Oktave wählen
  let pinned = null;
  const chart = SpectrumChart($('ge_chart'), {
    log: true, fmin: 80, fmax: 4000, range: 60, labels: 8,
    onPin(c) { pinned = c; $('ge_pin').textContent = c.f.toFixed(1) + ' Hz'; $('ge_pinT').textContent = tone(c.f); $('ge_take').disabled = !detailBell; },
  });
  function renderDetail() {
    const ana = ge().ana, s = ana && ana.steps[detailStep];
    $('ge_detail').hidden = !s;
    if (!s) return;
    $('ge_detTitle').innerHTML = `<b>${detailStep + 1}. Einsatz</b> · ${s.t.toFixed(1)} s${detailBell ? ` · Glocke ${detailBell}` : ''}`;
    const { spec, peaks } = Spectrum.unpack(s.spek);
    chart.set({ a1: a1() }); chart.setData(spec, peaks);
    const R = result(), v = R && detailBell && R.bells[detailBell];
    pinned = null; $('ge_take').disabled = true;
    if (v) { const p = peaks.reduce((best, q) => (Math.abs(q.f - v.f) < Math.abs((best ? best.f : 1e9) - v.f) ? q : best), null); if (p) chart.pin({ f: p.f, db: p.db }); }
    $('ge_pin').textContent = v ? v.f.toFixed(1) + ' Hz' : '—'; $('ge_pinT').textContent = v ? tone(v.f) : '';
    $('ge_take').textContent = detailBell ? `Als Oktave von Glocke ${detailBell} übernehmen` : 'Als Oktave übernehmen';
    requestAnimationFrame(() => chart.draw());
  }
  $('ge_rows').addEventListener('click', (e) => {
    const tr = e.target.closest('tr[data-step]'); if (!tr) return;
    detailStep = +tr.dataset.step; detailBell = tr.dataset.n ? +tr.dataset.n : null;
    [...$('ge_rows').rows].forEach((r) => r.classList.toggle('on', r === tr));
    renderDetail();
    $('ge_detail').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  });
  $('ge_take').onclick = () => {
    if (!pinned || !detailBell) return;
    const ana = ge().ana; ana.fix = ana.fix || {};
    ana.fix[detailBell] = Math.round(pinned.f * 100) / 100;
    changed(); renderResult();
    toast(`Glocke ${detailBell}: ${pinned.f.toFixed(1)} Hz als Oktave gewählt.`);
  };

  // In die Glocken übernehmen (fehlende Glocken werden angelegt)
  $('ge_apply').onclick = () => {
    const R = result(); if (!R || R.stale) return;
    const total = plan().total;
    while (state.g.bells.length < total) state.g.bells.push(newBell());
    const nos = Object.keys(R.bells).map(Number).sort((a, b) => a - b);
    for (const n of nos) state.g.bells[n - 1].f.oktave = R.bells[n].f.toFixed(1);
    ge().applied = true;
    setDirty(true); renderBell(); renderResult();
    toast(`Oktaven für ${nos.length === 1 ? 'Glocke' : 'Glocken'} ${nos.join(', ')} übernommen.`);
  };

  // Vorschau für die Motiverkennung: { Glockenindex (0-basiert): Hz } oder null
  function preview() {
    if (!gesamtMode() || !state.g.gesamt || state.g.gesamt.applied || !state.g.gesamt.ana) return null;
    const R = result(); if (!R || R.stale) return null;
    const out = {}; for (const [n, v] of Object.entries(R.bells)) out[n - 1] = v.f;
    return Object.keys(out).length ? out : null;
  }

  // ----- Aufnahme mit dem Mikrofon -----
  const RC = { h: null, last: null, ledT: 0 };
  const pctDb = (db) => (db === -Infinity ? 0 : Math.max(0, Math.min(100, ((db + 60) / 60) * 100)));
  $('ge_recOpen').hidden = !Recorder.supported();
  function level(l) {
    $('ge_rTime').textContent = fmtT(l.seconds);
    const f = $('ge_rFill'); f.style.width = pctDb(l.db) + '%';
    f.className = 'fill' + (l.clip || l.db > -1 ? ' clip' : l.db > -6 ? ' hot' : '');
    $('ge_rHold').style.left = `calc(${pctDb(l.holdDb)}% - 1px)`;
    if (l.clip) { $('ge_rLed').classList.add('on'); clearTimeout(RC.ledT); RC.ledT = setTimeout(() => $('ge_rLed').classList.remove('on'), 1200); }
  }
  async function closeMic() {
    if (RC.h) { const h = RC.h; RC.h = null; if (h.recording) await h.stop(); else await h.close(); }
    $('ge_rBtn').classList.remove('on'); $('ge_rBtnTxt').textContent = 'Aufnahme starten'; $('ge_rFill').style.width = '0';
  }
  async function startRec() {
    try {
      RC.h = await Recorder.open({ sampleRate: 48000, maxSeconds: +$('ge_rMax').value, preroll: 1, laut: $('ge_rLoud').checked, onLevel: level, onAutoStop: () => stopRec() });
    } catch (e) {
      const msg = e && (e.name === 'NotAllowedError' || e.name === 'SecurityError') ? 'Der Zugriff auf das Mikrofon wurde nicht erlaubt. Bitte in den Browser- bzw. App-Einstellungen freigeben.' : 'Das Mikrofon konnte nicht geöffnet werden.';
      $('ge_rStatus').innerHTML = `<span class="err">${msg}</span>`; return;
    }
    RC.h.record();
    $('ge_rBtn').classList.add('on'); $('ge_rBtnTxt').textContent = 'Aufnahme beenden'; $('ge_rAfter').hidden = true;
    $('ge_rStatus').innerHTML = `Nimmt auf (<b>${esc(RC.h.label)}</b>) – beenden, wenn alle Glocken einige Sekunden zusammen läuten.`;
  }
  async function stopRec() {
    if (!RC.h || !RC.h.recording) return;
    const h = RC.h; RC.h = null;
    const r = await h.stop();
    $('ge_rBtn').classList.remove('on'); $('ge_rBtnTxt').textContent = 'Neue Aufnahme'; $('ge_rFill').style.width = '0';
    if (!r || r.samples.length < r.sr * 5) { $('ge_rStatus').textContent = 'Die Aufnahme war zu kurz.'; return; }
    const d = new Date(), pad = (n) => String(n).padStart(2, '0');
    const name = `Aufnahme_Gesamtgelaeut_${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}-${pad(d.getMinutes())}`;
    RC.last = { ...r, name };
    $('ge_rAfter').hidden = false;
    $('ge_rStatus').innerHTML = `Aufgenommen: <b>${fmtT(r.samples.length / r.sr)}</b> · wird ausgewertet …`;
    use(r.samples, r.sr, name);
  }
  $('ge_rBtn').onclick = () => (RC.h && RC.h.recording ? stopRec() : startRec());
  $('ge_recOpen').onclick = () => { const box = $('ge_rec'); box.hidden = !box.hidden; $('ge_recOpen').setAttribute('aria-expanded', String(!box.hidden)); if (box.hidden) closeMic(); };
  $('ge_rClose').onclick = () => { closeMic(); $('ge_rec').hidden = true; $('ge_recOpen').setAttribute('aria-expanded', 'false'); };
  $('ge_rSave').onclick = () => { if (RC.last) offerFile(RC.last.name + '.wav', Recorder.wav(RC.last.samples, RC.last.sr, 16)); };

  // Beim Wechsel des Geläuts oder der Erfassungsart
  function show() {
    ge();
    stopPlay();
    const a = audio();
    $('ge_waveBox').hidden = !a; $('ge_play').hidden = !a;
    if (a) { wave.set(a.P ? a.P.x : a.samples, a.P ? a.P.sr : a.sr); wave.setStart(a.start); renderStart(); $('ge_info').innerHTML = `<strong>${esc(a.name)}</strong> · ${fmtT(a.samples.length / a.sr)}`; }
    else $('ge_info').innerHTML = 'Aufnahme des Einläutens (WAV, MP3, M4A, auch Video) hierher ziehen oder wählen. Die Datei wird nur auf diesem Gerät ausgewertet.';
    detailStep = -1; detailBell = null;
    renderPlan(); renderResult();
  }
  $('gA1').addEventListener('change', () => { if (gesamtMode()) renderResult(); });
  return { show, preview };
})();
window.GE = GE;
