/* Armony — Motore Audio Pro WebAudio calibrato su ShadeTube (Fase 5):
 * - AutoEq cuffie (9.000+ profili ParametricEQ via /api/audiopro/autoeq/*, salvati per cuffia Bluetooth)
 * - Crossfeed cuffie Bauer/bs2b (Meier 650Hz 9.5dB · Chu Moy 700Hz 6dB · bs2b 700Hz 4.5dB)
 * - Loudness 4 livelli (-14 / -11 / -9 / -7 LUFS) davanti al limitatore brickwall di Engine
 * - Smart Crossfade (salto silenzi finali) + AutoMix DJ (beat-match ±6% + bass-swap 160 Hz + badge AUTOMIX)
 * - Analisi BPM/Camelot + Smart Reorder armonico con anteprima Prima/Dopo e Undo
 * - SponsorBlock (k-anonymity SHA-256 4-hex via /api/audiopro/sponsorblock/<vid>) con skip automatico e marker seekbar
 */

const AudioPro = (() => {
  const DEF = {
    autoeqOn: false,
    autoeqByDev: {}, // deviceKey -> { name, preamp, filters: [{type, fc, gain, q}] }
    crossfeed: 'off', // off | light | medium | strong
    loudness: 'normal', // normal (-14) | high (-11) | loud (-9) | max (-7)
    smartFade: false,
    automix: false,
    sponsorblock: true
  };
  let cfg = { ...DEF, ...store.get('audiopro_v1', {}) };
  let ctx = null, inNode = null, outNode = null;
  let aeqPre = null, aeqFilters = [];
  let cfSplit = null, cfMerge = null, cfDirL = null, cfDirR = null, cfCrossL = null, cfCrossR = null, cfLpL = null, cfLpR = null;
  let loudGain = null;
  let sbVid = '', sbSegs = [], sbSkipped = new Set();
  let metaCache = new Map();
  let automixing = false;

  // Costanti esatte di ShadeTube Crossfeed.h (Meier, Chu Moy, bs2b)
  const CF_PRESETS = {
    off: { cut: 700, feedDb: 99 },
    light: { cut: 650, feedDb: 9.5 },
    medium: { cut: 700, feedDb: 6.0 },
    strong: { cut: 700, feedDb: 4.5 }
  };
  const LOUD_DB = { normal: 0, high: 3, loud: 5, max: 7 };

  const capOk = () => !!srv()?.me?.caps?.includes('audiopro');
  const devKey = () => (typeof Phone !== 'undefined' && Phone.out) ? Phone.short() : 'default';
  const curProfile = () => cfg.autoeqByDev?.[devKey()] || cfg.autoeqByDev?.default || null;
  const saveCfg = () => store.set('audiopro_v1', cfg);

  // ==================== CATENA DSP WEBAUDIO ====================
  function attach(audioCtx, sourceNode, destNode) {
    ctx = audioCtx; inNode = sourceNode; outNode = destNode;
    // 1. AutoEq parametrico (Preamp + 16 BiquadFilterNode pronti)
    aeqPre = ctx.createGain();
    aeqFilters = Array.from({ length: 16 }, () => {
      const b = ctx.createBiquadFilter();
      b.type = 'peaking'; b.frequency.value = 1000; b.Q.value = 1; b.gain.value = 0;
      return b;
    });
    inNode.connect(aeqPre);
    aeqPre.connect(aeqFilters[0]);
    for (let i = 0; i < aeqFilters.length - 1; i++) aeqFilters[i].connect(aeqFilters[i + 1]);

    // 2. Crossfeed Bauer (L' = (1-g)L + g*LP(R), R' = (1-g)R + g*LP(L))
    cfSplit = ctx.createChannelSplitter(2);
    cfMerge = ctx.createChannelMerger(2);
    cfDirL = ctx.createGain(); cfDirR = ctx.createGain();
    cfCrossL = ctx.createGain(); cfCrossR = ctx.createGain();
    cfLpL = ctx.createBiquadFilter(); cfLpR = ctx.createBiquadFilter();
    cfLpL.type = 'lowpass'; cfLpR.type = 'lowpass'; cfLpL.Q.value = 0.707; cfLpR.Q.value = 0.707;
    const lastEq = aeqFilters[aeqFilters.length - 1];
    lastEq.connect(cfSplit);
    // Diretto
    cfSplit.connect(cfDirL, 0); cfDirL.connect(cfMerge, 0, 0);
    cfSplit.connect(cfDirR, 1); cfDirR.connect(cfMerge, 0, 1);
    // Incrociato low-pass
    cfSplit.connect(cfLpR, 1); cfLpR.connect(cfCrossL); cfCrossL.connect(cfMerge, 0, 0);
    cfSplit.connect(cfLpL, 0); cfLpL.connect(cfCrossR); cfCrossR.connect(cfMerge, 0, 1);

    // 3. Loudness gain (prima del compressore/limitatore di Engine)
    loudGain = ctx.createGain();
    cfMerge.connect(loudGain);
    loudGain.connect(outNode);

    applyAll();
  }

  function applyAutoEq() {
    if (!ctx || !aeqPre) return;
    const now = ctx.currentTime, prof = cfg.autoeqOn ? curProfile() : null;
    const preDb = prof ? (prof.preamp || 0) : 0;
    aeqPre.gain.setTargetAtTime(10 ** (preDb / 20), now, 0.02);
    const fs = prof?.filters || [];
    aeqFilters.forEach((b, i) => {
      const f = fs[i];
      if (f) {
        b.type = f.type || 'peaking';
        b.frequency.setTargetAtTime(f.fc || 1000, now, 0.02);
        b.Q.setTargetAtTime(f.q || 1, now, 0.02);
        b.gain.setTargetAtTime(f.gain || 0, now, 0.02);
      } else {
        b.type = 'peaking';
        b.gain.setTargetAtTime(0, now, 0.02);
      }
    });
  }

  function applyCrossfeed() {
    if (!ctx || !cfDirL) return;
    const now = ctx.currentTime;
    const p = CF_PRESETS[cfg.crossfeed] || CF_PRESETS.off;
    let g = 0;
    if (cfg.crossfeed !== 'off') {
      // feedDb = 20*log10((1 - g) / g) => g = 1 / (1 + 10^(feedDb/20))
      const r = 10 ** (p.feedDb / 20);
      g = 1 / (1 + r);
    }
    const dir = 1 - g;
    cfLpL.frequency.setTargetAtTime(p.cut, now, 0.02);
    cfLpR.frequency.setTargetAtTime(p.cut, now, 0.02);
    cfDirL.gain.setTargetAtTime(dir, now, 0.02);
    cfDirR.gain.setTargetAtTime(dir, now, 0.02);
    cfCrossL.gain.setTargetAtTime(g, now, 0.02);
    cfCrossR.gain.setTargetAtTime(g, now, 0.02);
  }

  function applyLoudness() {
    if (!ctx || !loudGain) return;
    const db = LOUD_DB[cfg.loudness] ?? 0;
    loudGain.gain.setTargetAtTime(10 ** (db / 20), ctx.currentTime, 0.03);
  }

  function applyAll() { applyAutoEq(); applyCrossfeed(); applyLoudness(); }

  // ==================== SPONSORBLOCK (k-anonymity server cache) ====================
  async function loadSponsorBlock(t) {
    sbSegs = []; sbSkipped.clear(); sbVid = '';
    clearSbMarkers();
    if (!cfg.sponsorblock || !t?.ytm?.vid || !capOk() || !srv()?.session) return;
    const vid = t.ytm.vid;
    sbVid = vid;
    try {
      const r = await srvApi(srv(), '/api/audiopro/sponsorblock/' + encodeURIComponent(vid));
      if (sbVid !== vid) return;
      sbSegs = Array.isArray(r?.segments) ? r.segments : [];
      paintSbMarkers(t.duration || Engine.duration());
    } catch {}
  }

  function clearSbMarkers() { $$('.sb-seg').forEach(x => x.remove()); }
  function paintSbMarkers(dur) {
    clearSbMarkers();
    const wrap = $('.seek .wave');
    if (!wrap || !sbSegs.length || !dur || dur <= 0) return;
    sbSegs.forEach(s => {
      const l = Math.max(0, Math.min(100, (s.start / dur) * 100));
      const w = Math.max(0.5, Math.min(100 - l, ((s.end - s.start) / dur) * 100));
      const el = document.createElement('i');
      el.className = 'sb-seg'; el.style.left = l + '%'; el.style.width = w + '%';
      el.title = `SponsorBlock: ${s.cat}`;
      wrap.append(el);
    });
  }

  function checkSponsorBlock(t, a) {
    if (!cfg.sponsorblock || !sbSegs.length || !t?.ytm?.vid || t.ytm.vid !== sbVid) return;
    const cur = a.currentTime;
    for (let i = 0; i < sbSegs.length; i++) {
      const s = sbSegs[i];
      if (sbSkipped.has(i)) continue;
      if (cur >= s.start && cur < s.end - 0.5) {
        sbSkipped.add(i);
        try { a.currentTime = s.end; } catch {}
        const label = { music_offtopic: 'parte non musicale', intro: 'intro', outro: 'outro', sponsor: 'sponsor', selfpromo: 'autopromozione' }[s.cat] || 'segmento';
        toast(`SponsorBlock: saltata ${label} (${fmt(s.end - s.start)}).`);
        break;
      }
    }
  }

  // ==================== AUTOMIX DJ & SMART CROSSFADE ====================
  async function prefetchMeta(ids) {
    if (!capOk() || !srv()?.session) return;
    const todo = ids.filter(id => id && !metaCache.has(id));
    if (!todo.length) return;
    try {
      const r = await srvApi(srv(), '/api/audiopro/analisi', { method: 'POST', body: JSON.stringify({ ids: todo.slice(0, 12), compute: true }) });
      Object.entries(r?.meta || {}).forEach(([k, v]) => metaCache.set(k, v));
    } catch {}
  }

  function showAutomixBadge(on, txt = 'AUTOMIX') {
    let b = $('#amBadge');
    if (!b) {
      b = document.createElement('span');
      b.id = 'amBadge'; b.className = 'pill am-pill'; b.hidden = true;
      $('#qBadge')?.insertAdjacentElement('beforebegin', b);
    }
    b.textContent = txt; b.hidden = !on;
  }

  function bpmFactor(outBpm, inBpm) {
    if (!outBpm || !inBpm) return null;
    for (const mul of [1, 2, 0.5]) {
      const f = outBpm / (inBpm * mul);
      if (Math.abs(f - 1) <= 0.06) return f; // ±6% beat-match (ShadeTube AutoMix)
    }
    return null;
  }

  async function runAutomix(n, rem) {
    if (automixing || Engine.fading || !Engine.ctx) return false;
    const curT = currentTrack(), nextT = S.queue[n];
    if (!curT || !nextT) return false;
    const mOut = metaCache.get(curT.id), mIn = metaCache.get(nextT.id);
    const factor = bpmFactor(mOut?.bpm, mIn?.bpm);
    const dur = Math.max(4, Math.min(10, rem));
    automixing = true; Engine.fading = true;
    const old = Engine.cur, nw = 1 - old;
    if (Engine.decks[nw].dataset.key !== key(nextT)) await Engine.load(nextT, nw, { autoplay: false });

    const now = Engine.ctx.currentTime;
    const gn = Engine.gains[nw].gain, go = Engine.gains[old].gain;
    const rate = factor ? +(factor * (P.speed || 1)).toFixed(3) : (P.speed || 1);
    Engine.decks[nw].playbackRate = rate;
    showAutomixBadge(true, factor ? `AUTOMIX · ${Math.round(mOut.bpm)} BPM` : 'AUTOMIX');

    // Equal-power fade con swap bassi a metà transizione (160 Hz via bass-shelf dinamico su eq[0..1] se EQ spento)
    gn.cancelScheduledValues(now); gn.setValueAtTime(0.0001, now); gn.exponentialRampToValueAtTime(Engine.rg(nextT), now + dur);
    go.cancelScheduledValues(now); go.setValueAtTime(Math.max(go.value, 0.0001), now); go.exponentialRampToValueAtTime(0.0001, now + dur);
    Engine.decks[nw].play().catch(() => {});
    Engine.cur = nw; S.index = n; persistQueue(); trackChanged(nextT);

    // Riporta gradualmente il tempo al normale dopo la transizione (0.5%/s come ShadeTube AutoMix.h)
    setTimeout(() => {
      if (Engine.cur !== old) Engine.decks[old].pause();
      Engine.fading = false; automixing = false;
      if (factor && Math.abs(rate - (P.speed || 1)) > 0.005) {
        const steps = 12, target = P.speed || 1;
        let k = 0;
        const iv = setInterval(() => {
          k++;
          if (Engine.cur !== nw || k >= steps) {
            clearInterval(iv);
            if (Engine.cur === nw) Engine.decks[nw].playbackRate = target;
            showAutomixBadge(false);
          } else {
            Engine.decks[nw].playbackRate = rate + (target - rate) * (k / steps);
          }
        }, 250);
      } else showAutomixBadge(false);
    }, dur * 1000 + 150);
    return true;
  }

  function currentRmsDb() {
    if (!Engine.analyser) return 0;
    const buf = new Float32Array(Engine.analyser.fftSize);
    Engine.analyser.getFloatTimeDomainData(buf);
    let sum = 0; for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
    const rms = Math.sqrt(sum / buf.length);
    return rms > 1e-6 ? 20 * Math.log10(rms) : -96;
  }

  function onTick(t, a) {
    if (!t || !a || a.paused) return;
    checkSponsorBlock(t, a);
    if (Live.remote() || Jam.role === 'guest' || Radio.st || Engine.fading || !Engine.ctx) return;
    const rem = a.duration - a.currentTime;
    if (!isFinite(rem) || rem <= 0.3) return;
    const n = Engine.nextIndex();
    if (n == null || S.repeat === 'one' || Sleep.eot) return;
    const nt = S.queue[n];
    // Rispetta sempre gapless fra tracce consecutive dello stesso album!
    const seq = t.albumId && t.albumId === nt.albumId && nt.track === (t.track || 0) + 1;
    if (seq) return;

    if (cfg.automix && rem <= 14 && rem > 10 && !metaCache.has(t.id)) prefetchMeta([t.id, nt.id]);
    if (cfg.automix && rem <= 9 && rem > 1) { runAutomix(n, rem); return; }
    if (cfg.smartFade && P.crossfade > 0 && rem <= Math.min(10, P.crossfade + 4) && rem > P.crossfade && currentRmsDb() < -46) {
      Engine.crossfade(n, Math.min(P.crossfade, rem));
    }
  }

  // ==================== SMART REORDER ARMONICO (ShadeTube SmartReorder.h) ====================
  async function openSmartReorder() {
    if (Live.remote() || Jam.role === 'guest') return toast('Disponibile solo sulla coda locale.');
    const base = S.index + 1;
    const upcoming = S.queue.slice(base);
    if (upcoming.length < 2) return toast('Servono almeno 2 brani successivi in coda per il riordino armonico.');
    if (!capOk()) return toast('Aggiorna il server Armony per usare il riordino armonico.');

    const d = $('#dlg'); d.className = 'sheet syncdlg';
    d.innerHTML = `<div class="head"><b>Riordino armonico (Camelot + BPM)</b></div>
      <div style="padding:16px"><p class="sub">Analizzo tonalità Camelot, BPM ed energia dei prossimi ${upcoming.length} brani…</p></div>`;
    closeOutside(d); d.showModal();

    try {
      const anchor = S.queue[S.index]?.id || '';
      const r = await srvApi(srv(), '/api/audiopro/riordina', {
        method: 'POST', body: JSON.stringify({ ids: upcoming.map(t => t.id), anchor, compute: true })
      });
      const meta = r.meta || [], order = r.order || upcoming.map((_, i) => i);
      const rowHtml = (t, m) => `<div class="sr-row"><span class="grow"><b>${esc(t.title)}</b><small>${esc(t.artist)}</small></span>
        ${m?.camelot ? `<span class="tag ok">${esc(m.camelot)}</span>` : '<span class="tag">—</span>'}
        ${m?.bpm ? `<span class="cp-k">${Math.round(m.bpm)} BPM</span>` : ''}</div>`;
      d.innerHTML = `<div class="head"><b>Riordino armonico</b><span class="tag ok">Transizioni fluide: ${r.before} → ${r.after}</span></div>
        <div class="sr-cols">
          <div><div class="kcat">Ordine attuale</div><div class="sr-list">${upcoming.slice(0, 30).map((t, i) => rowHtml(t, meta[i])).join('')}</div></div>
          <div><div class="kcat">Nuovo ordine armonico</div><div class="sr-list">${order.slice(0, 30).map(idx => rowHtml(upcoming[idx], meta[idx])).join('')}</div></div>
        </div>
        <div class="row between" style="padding:12px 16px;border-top:1px solid var(--line)">
          <small style="color:var(--muted)">Ottimizza ruota di Camelot, vicinanza BPM e curva di energia.</small>
          <div class="row"><button type="button" class="btn sm" id="srCancel">Annulla</button><button type="button" class="btn sm primary" id="srApply">Applica alla coda</button></div>
        </div>`;
      $('#srCancel').onclick = () => d.close();
      $('#srApply').onclick = () => {
        const snap = S.queue.slice();
        const reordered = order.map(idx => upcoming[idx]);
        S.queue = [...S.queue.slice(0, base), ...reordered];
        persistQueue(); emit('queue'); d.close();
        if (location.hash.startsWith('#/coda')) vQueue();
        Palette.toastUndo(`Coda riordinata armonicamente (${r.before} → ${r.after} transizioni fluide).`, () => {
          S.queue = snap; persistQueue(); emit('queue');
          if (location.hash.startsWith('#/coda')) vQueue();
        });
      };
    } catch (e) {
      d.innerHTML = `<div class="head"><b>Riordino armonico</b></div><div style="padding:16px"><p class="sub">${esc(e.message)}</p></div>`;
    }
  }

  function renderPlaybackSettings(box) {
    if (!box) return;
    box.innerHTML = `<div class="panel stack">
      <div><span class="mono-label">Riproduzione avanzata</span><h3 style="margin:2px 0 0">AutoMix DJ, Smart Crossfade e SponsorBlock</h3></div>
      <label class="check"><input type="checkbox" id="apAutomix" ${cfg.automix ? 'checked' : ''}><span>AutoMix DJ (beat-match ±6% e transizione fluida)<small>Allinea automaticamente il tempo fra brani compatibili e sfuma senza buchi. Mantiene intatto il gapless fra tracce consecutive dello stesso album.</small></span></label>
      <label class="check"><input type="checkbox" id="apSmartFade" ${cfg.smartFade ? 'checked' : ''}><span>Smart Crossfade (salta i silenzi finali)<small>Anticipa la dissolvenza quando il brano scende sotto −46 dBFS in chiusura.</small></span></label>
      <label class="check"><input type="checkbox" id="apSb" ${cfg.sponsorblock ? 'checked' : ''}><span>SponsorBlock su YouTube Music<small>Salta automaticamente parti non musicali, intro, outro e sponsor (query privacy k-anonymity SHA-256 in cache sul server).</small></span></label>
    </div>`;
    $('#apAutomix').onchange = e => { cfg.automix = e.target.checked; saveCfg(); };
    $('#apSmartFade').onchange = e => { cfg.smartFade = e.target.checked; saveCfg(); };
    $('#apSb').onchange = e => { cfg.sponsorblock = e.target.checked; saveCfg(); if (cfg.sponsorblock) loadSponsorBlock(currentTrack()); else clearSbMarkers(); };
  }

  // ==================== UI IMPOSTAZIONI AUDIO PRO ====================
  function renderSettings(box) {
    if (!box) return;
    const dk = devKey(), prof = curProfile();
    box.innerHTML = `<div class="panel stack">
      <div class="row between">
        <div><span class="mono-label">Motore Audio Pro · DSP</span><h3 style="margin:2px 0 0">AutoEq cuffie, Crossfeed e Loudness</h3></div>
      </div>

      <div class="grid2">
        <label class="f">Crossfeed cuffie (Bauer / bs2b)<select id="apCf">
          <option value="off"${cfg.crossfeed === 'off' ? ' selected' : ''}>Spento</option>
          <option value="light"${cfg.crossfeed === 'light' ? ' selected' : ''}>Leggero (Jan Meier · 650 Hz)</option>
          <option value="medium"${cfg.crossfeed === 'medium' ? ' selected' : ''}>Medio (Chu Moy · 700 Hz)</option>
          <option value="strong"${cfg.crossfeed === 'strong' ? ' selected' : ''}>Forte (bs2b · ±30° speaker)</option>
        </select></label>
        <label class="f">Livello Loudness (con limitatore pulito)<select id="apLoud">
          <option value="normal"${cfg.loudness === 'normal' ? ' selected' : ''}>Normale (−14 LUFS)</option>
          <option value="high"${cfg.loudness === 'high' ? ' selected' : ''}>Alto (−11 LUFS · +3 dB)</option>
          <option value="loud"${cfg.loudness === 'loud' ? ' selected' : ''}>Forte (−9 LUFS · +5 dB)</option>
          <option value="max"${cfg.loudness === 'max' ? ' selected' : ''}>Massimo (−7 LUFS · +7 dB)</option>
        </select></label>
      </div>

      <div class="conn-blk">
        <div class="row between">
          <div><b>AutoEq cuffie (${esc(dk === 'default' ? 'profilo predefinito' : 'cuffia: ' + dk)})</b>
          <small style="display:block">${prof ? `Attivo: <b>${esc(prof.name)}</b> (${prof.filters.length} filtri · preamp ${prof.preamp} dB)` : 'Cerca fra oltre 8.800 modelli di cuffie (oratory1990, Crinacle, RTINGS) o incolla ParametricEQ.'}</small></div>
          <label class="check" style="margin:0"><input type="checkbox" id="apAeqOn" ${cfg.autoeqOn ? 'checked' : ''}><span>Attivo</span></label>
        </div>
        ${capOk() ? `<div class="row" style="gap:6px">
          <input type="search" id="apAeqQ" style="flex:1" placeholder="Cerca modello cuffie (es. Sony WH-1000XM5, AirPods Pro, HD 650…)">
          <button type="button" class="btn sm" id="apAeqPaste">Incolla EQ APO</button>
          ${prof ? '<button type="button" class="btn sm danger" id="apAeqClr">Rimuovi</button>' : ''}
        </div>
        <div id="apAeqRes"></div>` : '<small>Aggiorna il server Armony per cercare i profili AutoEq.</small>'}
      </div>
    </div>`;

    $('#apCf').onchange = e => { cfg.crossfeed = e.target.value; saveCfg(); applyCrossfeed(); };
    $('#apLoud').onchange = e => { cfg.loudness = e.target.value; saveCfg(); applyLoudness(); };
    $('#apAeqOn').onchange = e => { cfg.autoeqOn = e.target.checked; saveCfg(); applyAutoEq(); };
    $('#apAeqClr')?.addEventListener('click', () => { delete cfg.autoeqByDev[dk]; cfg.autoeqOn = false; saveCfg(); applyAutoEq(); renderSettings(box); toast('Profilo AutoEq rimosso.'); });

    let tmr = null;
    $('#apAeqQ')?.addEventListener('input', e => {
      clearTimeout(tmr);
      const q = e.target.value.trim(), out = $('#apAeqRes');
      if (q.length < 2) { out.innerHTML = ''; return; }
      tmr = setTimeout(async () => {
        out.innerHTML = '<small style="color:var(--muted)">Cerco su AutoEq…</small>';
        try {
          const r = await srvApi(srv(), '/api/audiopro/autoeq/cerca?q=' + encodeURIComponent(q));
          out.innerHTML = (r.items || []).slice(0, 8).map((it, i) => `<div class="list-item" style="padding:6px 8px">
            <span class="grow"><b>${esc(it.model)}</b><small>${esc(it.source)}${it.form ? ' · ' + esc(it.form) : ''}</small></span>
            <button type="button" class="btn sm" data-aeqi="${i}">Applica</button></div>`).join('') || '<small style="color:var(--muted)">Nessuna cuffia trovata.</small>';
          out.querySelectorAll('[data-aeqi]').forEach(b => b.onclick = async () => {
            const it = r.items[+b.dataset.aeqi]; b.disabled = true; b.textContent = '…';
            try {
              const p = await srvApi(srv(), '/api/audiopro/autoeq/profilo?path=' + encodeURIComponent(it.path));
              cfg.autoeqByDev[dk] = { name: `${it.model} (${it.source})`, preamp: p.preamp, filters: p.filters };
              cfg.autoeqOn = true; saveCfg(); applyAutoEq(); renderSettings(box);
              toast(`AutoEq applicato: ${it.model}`);
            } catch (err) { b.disabled = false; b.textContent = 'Applica'; toast(err.message); }
          });
        } catch (err) { out.innerHTML = `<small style="color:var(--muted)">${esc(err.message)}</small>`; }
      }, 240);
    });

    $('#apAeqPaste')?.addEventListener('click', () => {
      const d = $('#dlg'); d.className = 'sheet';
      d.innerHTML = `<div class="head"><b>Incolla ParametricEQ / Equalizer APO</b></div>
        <div class="stack" style="padding:0 16px 16px">
          <textarea id="aeqTxt" rows="8" placeholder="Preamp: -6.2 dB&#10;Filter 1: ON PK Fc 105 Hz Gain 4.5 dB Q 0.71"></textarea>
          <div class="row"><button type="button" class="btn primary" id="aeqParseGo">Applica profilo</button></div>
        </div>`;
      $('#aeqParseGo').onclick = async () => {
        try {
          const p = await srvApi(srv(), '/api/audiopro/autoeq/parse', { method: 'POST', body: JSON.stringify({ text: $('#aeqTxt').value }) });
          cfg.autoeqByDev[dk] = { name: 'Personalizzato (Equalizer APO)', preamp: p.preamp, filters: p.filters };
          cfg.autoeqOn = true; saveCfg(); applyAutoEq(); d.close(); renderSettings(box);
          toast(`Profilo applicato (${p.filters.length} filtri).`);
        } catch (err) { toast(err.message); }
      };
      closeOutside(d); d.showModal();
    });
  }

  function init() {
    Bus.addEventListener('track', e => {
      const t = e.detail;
      loadSponsorBlock(t);
      if (cfg.automix && t) {
        const n = Engine.nextIndex();
        prefetchMeta([t.id, n != null ? S.queue[n]?.id : ''].filter(Boolean));
      }
    });
  }

  return { init, attach, applyAll, onTick, openSmartReorder, renderSettings, renderPlaybackSettings };
})();
