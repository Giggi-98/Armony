/* Armony — Visualizzatore Full-Screen 4-Modi (Spettro, Anello, Onda, Aurora) per Desktop e Mobile (tasto V) */
const Viz = (() => {
  const MODES = [['bars', 'Spettro'], ['ring', 'Anello'], ['wave', 'Onda'], ['aurora', 'Aurora']];
  let el = null, cv = null, g = null, raf = 0, idleT = 0, open = false;
  let mode = () => P.vizMode || 'ring';
  let showLyr = () => P.vizLyr !== false;
  let coverImg = null, coverUrlCur = '', pal = [[221, 255, 71], [124, 224, 255], [255, 92, 58]];
  let peaks = new Float32Array(72), smoothBands = new Float32Array(72), smoothWave = new Float32Array(128), trails = [], rings = [], motes = [];
  let freqBuf = null, timeBuf = null, lastBeat = 0, bassSmooth = 0, lyrData = null;

  function initMotes() {
    motes = Array.from({ length: 56 }, () => ({
      x: Math.random(), y: Math.random(), r: 1 + Math.random() * 2.2,
      vy: .015 + Math.random() * .035, ph: Math.random() * 6.28, c: Math.floor(Math.random() * 3)
    }));
  }
  initMotes();

  function loadCover(t) {
    const u = t?.coverArt && srv(t.serverId) ? coverUrl(t.coverArt, 512, t.serverId) : '';
    if (u === coverUrlCur) return;
    coverUrlCur = u; coverImg = null;
    if (!u) return;
    const im = new Image(); im.crossOrigin = 'anonymous';
    im.onload = () => { if (coverUrlCur === u) coverImg = im; };
    im.src = u;
    if (typeof Glow !== 'undefined') {
      Glow.colors(u).then(c => {
        if (!c || coverUrlCur !== u) return;
        const ac = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim();
        const m = ac.match(/^#([0-9a-f]{6})$/i);
        const acRgb = m ? [0, 2, 4].map(i => parseInt(m[1].slice(i, i + 2), 16)) : [221, 255, 71];
        pal = [c.c1 || acRgb, c.c2 || acRgb, acRgb];
      });
    }
  }

  async function syncTrack() {
    if (!open) return;
    const t = currentTrack();
    loadCover(t);
    lyrData = null;
    if ($('#vzTitle')) $('#vzTitle').textContent = t ? t.title : 'Niente in riproduzione';
    if ($('#vzSub')) $('#vzSub').textContent = t ? [t.artist, t.album].filter(Boolean).join(' · ') : '';
    if (t && showLyr() && typeof Lyrics !== 'undefined') {
      const l = await Lyrics.get(t);
      if (open && sameTrack(currentTrack(), t)) lyrData = l;
    }
  }

  function sampleAudio(now) {
    const N = 72;
    if (Engine.ctx?.state === 'suspended' && !Engine.el.paused) Engine.ctx.resume().catch(() => { });
    const here = Engine.analyser && !Live.remote() && Jam.mode !== 'broadcast' && !Engine.el.paused;
    const raw = new Float32Array(N), wave = new Float32Array(128);
    let bass = 0, mid = 0, high = 0, hasSignal = false;
    if (here) {
      if (!freqBuf || freqBuf.length !== Engine.analyser.frequencyBinCount) {
        freqBuf = new Uint8Array(Engine.analyser.frequencyBinCount);
        timeBuf = new Uint8Array(Engine.analyser.fftSize);
      }
      Engine.analyser.getByteFrequencyData(freqBuf);
      Engine.analyser.getByteTimeDomainData(timeBuf);
      // Bande logaritmiche reali (28 Hz -> 14 kHz): media di tutti i bin FFT dentro ogni banda (niente picchi casuali)
      const sr = Engine.ctx?.sampleRate || 48000;
      const binHz = sr / (Engine.analyser.fftSize || 2048);
      const minF = 28, maxF = Math.min(14000, sr * 0.45);
      for (let i = 0; i < N; i++) {
        const f0 = minF * Math.pow(maxF / minF, i / N);
        const f1 = minF * Math.pow(maxF / minF, (i + 1) / N);
        const b0 = Math.max(1, Math.floor(f0 / binHz));
        const b1 = Math.min(freqBuf.length - 1, Math.max(b0, Math.ceil(f1 / binHz)));
        let sum = 0;
        for (let b = b0; b <= b1; b++) sum += freqBuf[b];
        const v = (sum / (b1 - b0 + 1)) / 255;
        if (v > 0.01) hasSignal = true;
        raw[i] = v;
      }
      if (hasSignal) {
        // Sottocampionamento lineare dell'onda reale con leggero smoothing
        for (let i = 0; i < 128; i++) {
          const s = (timeBuf[Math.floor(i / 128 * timeBuf.length)] - 128) / 128;
          smoothWave[i] += (s - smoothWave[i]) * 0.45;
          wave[i] = smoothWave[i];
        }
      }
    }
    if (!hasSignal && isPlaying()) {
      // Solo quando audio non è analizzabile localmente (telecomando / compat): onda calma e coerente
      const ph = playPos() * 1.8;
      for (let i = 0; i < N; i++) {
        const bell = Math.exp(-Math.pow((i - 18) / 22, 2)) * 0.55 + 0.12;
        raw[i] = Math.max(0, Math.min(1, bell * (0.35 + 0.22 * Math.sin(ph - i * 0.12) ** 2)));
      }
      for (let i = 0; i < 128; i++) {
        const env = Math.sin((i / 127) * Math.PI);
        wave[i] = env * 0.22 * Math.sin((i / 128) * Math.PI * 4 - ph * 2.4);
      }
    }
    // Smoothing temporale asimmetrico (attacco veloce sul beat, rilascio morbido) + filtro spaziale 3-tap
    const bands = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      const target = raw[i];
      const alpha = target > smoothBands[i] ? 0.42 : 0.14;
      smoothBands[i] += (target - smoothBands[i]) * alpha;
    }
    for (let i = 0; i < N; i++) {
      const prev = smoothBands[Math.max(0, i - 1)];
      const next = smoothBands[Math.min(N - 1, i + 1)];
      bands[i] = prev * 0.2 + smoothBands[i] * 0.6 + next * 0.2;
    }
    for (let i = 0; i < 12; i++) bass += bands[i]; bass /= 12;
    for (let i = 12; i < 38; i++) mid += bands[i]; mid /= 26;
    for (let i = 38; i < N; i++) high += bands[i]; high /= (N - 38);
    return { bands, wave, bass, mid, high };
  }

  function paint(now) {
    if (!open || !g || !cv) { raf = 0; return; }
    const dpr = Math.min(devicePixelRatio || 1, 2);
    const w = cv.clientWidth || innerWidth, h = cv.clientHeight || innerHeight;
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) {
      cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
    }
    g.setTransform(dpr, 0, 0, dpr, 0, 0);

    const playing = isPlaying(), reduce = calm();
    const { bands, wave, bass, mid, high } = sampleAudio(now);
    bassSmooth += (bass - bassSmooth) * .25;
    if (playing && !reduce && bass > .52 && bass - bassSmooth > .07 && now - lastBeat > 280) {
      lastBeat = now;
      rings.push({ r: 0, a: .65 });
      if (rings.length > 5) rings.shift();
    }

    // Sfondo graduato dai colori della copertina (nocturne scuro sempre leggibile)
    const [c1, c2, c3] = pal;
    const bg = g.createLinearGradient(0, 0, w, h);
    bg.addColorStop(0, `rgb(${Math.round(c1[0] * .24)} ${Math.round(c1[1] * .24)} ${Math.round(c1[2] * .24)})`);
    bg.addColorStop(.55, '#0c0b0a');
    bg.addColorStop(1, `rgb(${Math.round(c2[0] * .22)} ${Math.round(c2[1] * .22)} ${Math.round(c2[2] * .22)})`);
    g.fillStyle = bg; g.fillRect(0, 0, w, h);

    // Due bagliori morbidi lenti
    const d1 = reduce ? 0 : Math.sin(now * .00025) * w * .06;
    const g1 = g.createRadialGradient(w * .28 + d1, h * .34, 0, w * .28 + d1, h * .34, Math.max(w, h) * .55);
    g1.addColorStop(0, `rgba(${c1[0]},${c1[1]},${c1[2]},${.16 + bassSmooth * .12})`);
    g1.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = g1; g.fillRect(0, 0, w, h);

    const ac = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#ddff47';
    const m = mode();

    if (m === 'bars') {
      const N = bands.length, padX = Math.max(24, w * .08), usable = w - padX * 2;
      const bw = Math.max(2, usable / N - 3), step = usable / N, base = h * .64, maxH = h * .38;
      for (let i = 0; i < N; i++) {
        const v = bands[i];
        peaks[i] = Math.max(v, peaks[i] - (reduce ? .03 : .009));
        const bh = Math.max(2, v * maxH), x = padX + i * step;
        g.fillStyle = ac; g.globalAlpha = .45 + v * .55;
        g.beginPath(); g.roundRect(x, base - bh, bw, bh, 2); g.fill();
        // Riflesso tenue sotto la baseline
        g.globalAlpha = .12 + v * .12;
        g.fillRect(x, base + 4, bw, bh * .28);
        // Peak hold
        g.globalAlpha = .9;
        g.fillRect(x, base - peaks[i] * maxH - 4, bw, 2);
      }
      g.globalAlpha = 1;
    } else if (m === 'ring') {
      const cx = w / 2, cy = h * .47, baseR = Math.min(w, h) * .17;
      const pulse = reduce ? 1 : 1 + bassSmooth * .045;
      const R = baseR * pulse;
      // Anelli espansivi sul beat
      for (let i = rings.length - 1; i >= 0; i--) {
        const rg = rings[i]; rg.r += 2.6; rg.a *= .965;
        if (rg.a < .02) { rings.splice(i, 1); continue; }
        g.strokeStyle = ac; g.globalAlpha = rg.a; g.lineWidth = 1.5;
        g.beginPath(); g.arc(cx, cy, R + rg.r, 0, Math.PI * 2); g.stroke();
      }
      // Spettro radiale specchiato attorno alla copertina
      const N = bands.length;
      g.strokeStyle = ac; g.lineCap = 'round'; g.lineWidth = Math.max(2.5, Math.min(4.5, baseR / 36));
      for (let i = 0; i < N; i++) {
        const v = bands[Math.floor(Math.abs(i - N / 2) / (N / 2) * (N * .85))];
        const ang = (i / N) * Math.PI * 2 - Math.PI / 2;
        const r1 = R + 10, r2 = r1 + 5 + v * (baseR * .62);
        g.globalAlpha = .32 + v * .68;
        g.beginPath();
        g.moveTo(cx + Math.cos(ang) * r1, cy + Math.sin(ang) * r1);
        g.lineTo(cx + Math.cos(ang) * r2, cy + Math.sin(ang) * r2);
        g.stroke();
      }
      g.globalAlpha = 1;
      // Copertina circolare al centro
      g.save();
      g.beginPath(); g.arc(cx, cy, R, 0, Math.PI * 2); g.clip();
      if (coverImg) g.drawImage(coverImg, cx - R, cy - R, R * 2, R * 2);
      else { g.fillStyle = '#1d1a16'; g.fillRect(cx - R, cy - R, R * 2, R * 2); }
      g.restore();
      g.strokeStyle = 'rgba(255,255,255,.16)'; g.lineWidth = 1.5;
      g.beginPath(); g.arc(cx, cy, R, 0, Math.PI * 2); g.stroke();
    } else if (m === 'wave') {
      trails.unshift(new Float32Array(wave));
      if (trails.length > 5) trails.pop();
      const padX = w * .06, usable = w - padX * 2, cy = h * .48, amp = h * .22;
      for (let ti = trails.length - 1; ti >= 0; ti--) {
        const arrW = trails[ti];
        g.strokeStyle = ac; g.lineWidth = ti === 0 ? 3 : 1.5;
        g.globalAlpha = ti === 0 ? .95 : (.32 / ti);
        g.beginPath();
        for (let i = 0; i < arrW.length; i++) {
          const t = i / (arrW.length - 1), env = Math.sin(t * Math.PI);
          const x = padX + t * usable, y = cy + arrW[i] * amp * env;
          i === 0 ? g.moveTo(x, y) : g.lineTo(x, y);
        }
        g.stroke();
      }
      g.globalAlpha = 1;
    } else if (m === 'aurora') {
      const energies = [bass, mid, high];
      for (let c = 0; c < 3; c++) {
        const col = pal[c % pal.length], en = energies[c], ph = now * (.00035 + c * .00012);
        const y0 = h * (.22 + c * .14), bandH = h * (.34 + en * .22);
        const gr = g.createLinearGradient(0, y0, 0, y0 + bandH);
        gr.addColorStop(0, 'rgba(0,0,0,0)');
        gr.addColorStop(.45, `rgba(${col[0]},${col[1]},${col[2]},${.14 + en * .32})`);
        gr.addColorStop(1, 'rgba(0,0,0,0)');
        g.fillStyle = gr;
        g.beginPath(); g.moveTo(0, y0 + bandH);
        for (let x = 0; x <= w; x += 24) {
          const y = y0 + Math.sin(x * .0045 + ph + c * 2) * (28 + en * 46) + Math.cos(x * .009 - ph * 1.3) * 16;
          g.lineTo(x, y);
        }
        g.lineTo(w, y0 + bandH); g.closePath(); g.fill();
      }
      for (const mt of motes) {
        if (playing && !reduce) {
          mt.y -= mt.vy * (.0025 + high * .008);
          if (mt.y < -.04) { mt.y = 1.04; mt.x = Math.random(); }
        }
        const col = pal[mt.c % pal.length];
        g.fillStyle = `rgb(${col[0]},${col[1]},${col[2]})`;
        g.globalAlpha = .22 + .5 * Math.abs(Math.sin(now * .0015 + mt.ph));
        g.beginPath(); g.arc(mt.x * w, mt.y * h, mt.r, 0, Math.PI * 2); g.fill();
      }
      g.globalAlpha = 1;
    }

    // Aggiorna progresso e riga testo live
    const d = playDur(), p = playPos();
    if ($('#vzBar')) $('#vzBar').style.width = (d ? Math.min(100, p / d * 100) : 0) + '%';
    if ($('#vzTime')) $('#vzTime').textContent = `${fmt(p)} / ${fmt(d)}`;
    const lEl = $('#vzLyr');
    if (lEl) {
      if (showLyr() && lyrData?.synced && currentTrack()) {
        const idx = lyrIndex(lyrData, currentTrack());
        lEl.textContent = idx >= 0 ? (lyrData.lines[idx]?.v || '') : '';
        lEl.hidden = !lEl.textContent;
      } else lEl.hidden = true;
    }

    if (playing && !document.hidden) {
      raf = requestAnimationFrame(paint);
    } else {
      raf = 0;
    }
  }

  function kick() {
    if (!open || document.hidden) return;
    if (!raf) raf = requestAnimationFrame(paint);
  }

  function showHud() {
    if (!el) return;
    el.classList.remove('idle');
    clearTimeout(idleT);
    idleT = setTimeout(() => open && el?.classList.add('idle'), 2600);
  }

  function setMode(m) {
    P.vizMode = m; savePrefs();
    el?.querySelectorAll('[data-vm]').forEach(b => b.classList.toggle('on', b.dataset.vm === m));
    if ($('#vzModeLbl')) $('#vzModeLbl').textContent = MODES.find(x => x[0] === m)?.[1] || m;
    trails = []; rings = [];
    kick();
  }

  function mount() {
    if (el) return;
    el = document.createElement('div');
    el.id = 'vizOverlay'; el.className = 'viz-ov'; el.hidden = true;
    el.innerHTML = `<canvas id="vzCv"></canvas>
      <div class="vz-top">
        <div class="vz-head">
          <span class="mono-label">VISUALIZZATORE · <span id="vzModeLbl"></span></span>
          <div class="vz-acts">
            <button type="button" class="icon-btn" id="vzLyrBtn" title="Mostra/nascondi testo (L)" aria-label="Testo">${ic('lyrics')}</button>
            <button type="button" class="icon-btn desk-only" id="vzFsBtn" title="Schermo intero (F)" aria-label="Schermo intero">${ic('expand')}</button>
            <button type="button" class="icon-btn" id="vzCloseBtn" title="Chiudi (Esc)" aria-label="Chiudi">${ic('close')}</button>
          </div>
        </div>
        <div class="vz-modes">
          ${MODES.map(([k, l]) => `<button type="button" class="vz-chip" data-vm="${k}">${l}</button>`).join('')}
        </div>
      </div>
      <div class="vz-bot">
        <p class="vz-lyr" id="vzLyr" hidden></p>
        <b id="vzTitle"></b>
        <small id="vzSub"></small>
        <div class="vz-prog"><div class="vz-track"><i id="vzBar"></i></div><span class="mono-num" id="vzTime">0:00 / 0:00</span></div>
        <div class="vz-ctl mobile-only">
          <button type="button" class="icon-btn" id="vzPrev" aria-label="Precedente">${ic('prev')}</button>
          <button type="button" class="vz-pp" id="vzPlay" aria-label="Riproduci o pausa">${ic('play', true)}</button>
          <button type="button" class="icon-btn" id="vzNext" aria-label="Successivo">${ic('next')}</button>
        </div>
      </div>`;
    document.body.appendChild(el);
    cv = $('#vzCv'); g = cv.getContext('2d');
    el.querySelectorAll('[data-vm]').forEach(b => b.onclick = () => setMode(b.dataset.vm));
    $('#vzPrev')?.addEventListener('click', () => { ctlPrev(); showHud(); });
    $('#vzNext')?.addEventListener('click', () => { ctlNext(false); showHud(); });
    $('#vzPlay')?.addEventListener('click', () => { ctlToggle(); const pp = $('#vzPlay'); if (pp) pp.innerHTML = isPlaying() ? ic('pause') : ic('play', true); showHud(); });
    $('#vzLyrBtn').onclick = () => {
      P.vizLyr = !showLyr(); savePrefs();
      $('#vzLyrBtn').classList.toggle('on', showLyr());
      if (showLyr()) syncTrack();
      kick();
    };
    $('#vzFsBtn').onclick = () => { document.fullscreenElement ? document.exitFullscreen?.() : el.requestFullscreen?.().catch(() => { }); };
    $('#vzCloseBtn').onclick = close;
    el.addEventListener('pointermove', showHud);
    el.addEventListener('pointerdown', showHud);
    el.addEventListener('dblclick', e => { if (e.target === cv) $('#vzFsBtn').click(); });
    Bus.addEventListener('track', () => { syncTrack(); kick(); });
    Bus.addEventListener('play', kick);
    Bus.addEventListener('pause', () => { if (open && !raf) raf = requestAnimationFrame(paint); });
    document.addEventListener('visibilitychange', () => { if (open && !document.hidden) kick(); });
    addEventListener('keydown', e => {
      if (!open) return;
      if (e.key === 'Escape') { e.preventDefault(); close(); }
      else if (['1', '2', '3', '4'].includes(e.key)) { e.preventDefault(); setMode(MODES[+e.key - 1][0]); }
      else if (e.key.toLowerCase() === 'l') { e.preventDefault(); $('#vzLyrBtn').click(); }
      else if (e.key.toLowerCase() === 'f') { e.preventDefault(); $('#vzFsBtn').click(); }
    });
  }

  function show() {
    mount();
    open = true; el.hidden = false;
    setMode(mode());
    $('#vzLyrBtn').classList.toggle('on', showLyr());
    syncTrack(); showHud(); kick();
  }
  function close() {
    open = false;
    if (document.fullscreenElement === el) document.exitFullscreen?.();
    if (el) el.hidden = true;
    if (raf) { cancelAnimationFrame(raf); raf = 0; }
  }
  function toggle() { open ? close() : show(); }

  return { open: show, close, toggle, isOpen: () => open, setMode };
})();
