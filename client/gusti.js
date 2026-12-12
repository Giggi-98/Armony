/* Armony — Fase 6 calibrata su ShadeTube (VideoMode.h, Taste.h, Stations.h, HomeCustomize.h):
 * - VideoMode: video musicale muto sincronizzato al motore audio dentro #/ora (Ctrl+Shift+V)
 * - Daylist: mix per fascia oraria (Mattina / Pomeriggio / Sera / Notte) con motivazioni
 * - Taste: apprendimento locale ascolti/skip/like, Smart Shuffle e «Perché questo brano?» + crediti MusicBrainz
 * - Stations: Custom Radio Builder (fino a 5 seed, cursore Familiare <-> Scoperta, decennio) dentro #/radio
 * - Home: «Personalizza Home» (ordine e visibilità scaffali) e scaffale «Fissati» sincronizzati sul server
 */

const Gusti = (() => {
  const capOk = () => !!srv()?.me?.caps?.includes('gusti') && !!srv()?.session;
  const reasons = new Map();
  let homeLayout = { order: [], hidden: [], pins: [] };
  let homeLoaded = false;

  // ==================== 1. VIDEO MODE SINCRONIZZATO (ShadeTube VideoMode.h) ====================
  const VideoMode = (() => {
    let active = false, vidEl = null, syncIv = null, curKey = '';

    function stop(announce = false) {
      active = false; curKey = '';
      clearInterval(syncIv); syncIv = null;
      if (vidEl) { try { vidEl.pause(); vidEl.removeAttribute('src'); vidEl.load(); } catch {} vidEl.remove(); vidEl = null; }
      $('#bigdisc')?.classList.remove('vm-on');
      $('.np-art')?.classList.remove('vm-on');
      $('#view .now')?.classList.remove('vm-active');
      const btn = $('#nowVidBtn');
      if (btn) { btn.classList.remove('on'); btn.innerHTML = `${ic('film')} Video`; }
      if (announce) toast('Video Mode spento.');
    }

    async function mount(t) {
      if (!active || !t || !location.hash.startsWith('#/ora')) return;
      const isMob = matchMedia('(max-width:860px)').matches;
      const box = isMob ? $('.np-art') : $('#bigdisc'); if (!box) return;
      const k = key(t);
      if (curKey === k && vidEl && box.contains(vidEl)) return;
      curKey = k;
      box.querySelectorAll('.vm-video').forEach(x => x.remove());
      if (!capOk()) { stop(); return toast('Aggiorna il server Armony per usare Video Mode.'); }
      const btn = $('#nowVidBtn');
      if (btn) { btn.classList.add('on'); btn.innerHTML = `${ic('film')} Carico…`; }
      try {
        const qs = new URLSearchParams({ vid: t.ytm?.vid || '', title: t.title || '', artist: t.artist || '' });
        const r = await dlApi('/api/gusti/videomode?' + qs.toString());
        if (!active || curKey !== k || !location.hash.startsWith('#/ora')) return;
        const s = dlSrv() || srv();
        const streamUrl = (r.proxy && s)
          ? absUrl(s.url) + r.proxy + '&' + new URLSearchParams(s.tk ? { k: s.tk } : { token: s.session || '' }).toString()
          : r.url;
        const v = document.createElement('video');
        v.className = 'vm-video'; v.muted = true; v.playsInline = true; v.loop = false; v.preload = 'auto'; v.src = streamUrl;
        box.append(v);
        vidEl = v;
        const sync = () => {
          if (!active || !vidEl || !document.contains(vidEl)) { stop(); return; }
          const pos = playPos(), playing = isPlaying();
          vidEl.playbackRate = P.speed || 1;
          if (Math.abs((vidEl.currentTime || 0) - pos) > 0.45 && isFinite(pos)) {
            try { vidEl.currentTime = pos; } catch {}
          }
          if (playing && vidEl.paused) vidEl.play().catch(() => {});
          else if (!playing && !vidEl.paused) vidEl.pause();
        };
        v.addEventListener('loadeddata', () => {
          if (!active || curKey !== k) return;
          box.classList.add('vm-on');
          $('#view .now')?.classList.add('vm-active');
          if (btn) btn.innerHTML = `${ic('film')} Video attivo`;
          sync();
        }, { once: true });
        v.addEventListener('error', () => {
          if (active && curKey === k) { toast('Video non disponibile per questo brano.'); stop(); }
        }, { once: true });
        clearInterval(syncIv);
        syncIv = setInterval(sync, 400);
      } catch (e) {
        if (active && curKey === k) { toast(e.message || 'Nessun video trovato per questo brano.'); stop(); }
      }
    }

    function toggle(announce = false) {
      const t = currentTrack();
      if (!t || t.web) return toast('Avvia prima un brano per attivare Video Mode.');
      if (active) return stop(announce);
      active = true;
      if (!location.hash.startsWith('#/ora')) location.hash = '#/ora';
      else mount(t);
      if (announce) toast('Video Mode attivo (audio dal motore di Armony).');
    }

    return { toggle, stop, mount, isOn: () => active };
  })();

  // ==================== 2. TASTE MODEL & SMART SHUFFLE & CREDITI ====================
  let lastTrack = null, lastStartPos = 0, lastMaxPos = 0;

  function learn(t, event) {
    if (!t || t.web || !capOk() || (typeof Filtri !== 'undefined' && Filtri.isPrivate())) return;
    dlApi('/api/gusti/taste/learn', {
      method: 'POST',
      body: JSON.stringify({ id: t.id, artist: t.artist || '', genre: t.genre || '', event })
    }).catch(() => {});
  }

  async function smartShuffle() {
    if (Live.remote() || Jam.role === 'guest') return toast('Smart Shuffle è disponibile sulla coda locale.');
    const base = S.index + 1, rest = S.queue.slice(base);
    if (rest.length < 2) return toast('Servono almeno 2 brani in coda per Smart Shuffle.');
    if (!capOk()) return toast('Aggiorna il server Armony per usare Smart Shuffle.');
    try {
      const r = await dlApi('/api/gusti/taste/rerank', {
        method: 'POST',
        body: JSON.stringify({ tracks: rest.map(t => ({ id: t.id, title: t.title, artist: t.artist, genre: t.genre || '' })), discovery: 0.55 })
      });
      const snap = S.queue.slice();
      const ordered = (r.order || []).map(i => rest[i]).filter(Boolean);
      if (!ordered.length) return;
      Object.entries(r.reasons || {}).forEach(([k, v]) => reasons.set(k, v));
      S.queue = [...S.queue.slice(0, base), ...ordered];
      persistQueue(); emit('queue');
      if (location.hash.startsWith('#/coda')) vQueue();
      Palette.toastUndo('Smart Shuffle applicato sui tuoi gusti.', () => {
        S.queue = snap; persistQueue(); emit('queue');
        if (location.hash.startsWith('#/coda')) vQueue();
      });
    } catch (e) { toast(e.message || 'Smart Shuffle non riuscito.'); }
  }

  function reasonFor(t) {
    if (!t) return '';
    return t.reason || reasons.get(t.id) || '';
  }

  async function renderCredits(t, box) {
    if (!box || !t) return;
    const rsn = reasonFor(t);
    let html = rsn ? `<div class="conn-blk" style="margin-bottom:10px"><b>Perché questo brano?</b><small>${esc(rsn)}</small></div>` : '';
    box.innerHTML = html + (capOk() ? '<small style="color:var(--muted)">Cerco crediti MusicBrainz…</small>' : '');
    if (!capOk()) return;
    try {
      const r = await dlApi('/api/gusti/crediti?title=' + encodeURIComponent(t.title || '') + '&artist=' + encodeURIComponent(t.artist || ''));
      const c = r?.credits;
      if (!box.isConnected) return;
      if (!c) { box.innerHTML = html; return; }
      box.innerHTML = html + `<div class="conn-blk"><b>Crediti MusicBrainz</b>
        <small>${c.release ? `Pubblicazione: <b>${esc(c.release)}</b>` : ''}${c.date ? ` (${esc(c.date)})` : ''}${c.country ? ` · ${esc(c.country)}` : ''}</small>
        ${c.isrc ? `<small>ISRC: <code>${esc(c.isrc)}</code></small>` : ''}
        ${c.tags?.length ? `<div class="row" style="gap:4px;margin-top:4px">${c.tags.map(g => `<span class="tag">${esc(g)}</span>`).join('')}</div>` : ''}
      </div>`;
    } catch { if (box.isConnected) box.innerHTML = html; }
  }

  // ==================== 3. DAYLIST & CUSTOMIZE HOME & FISSATI ====================
  async function loadHomeLayout() {
    if (homeLoaded || !capOk()) return homeLayout;
    homeLoaded = true;
    try {
      const r = await dlApi('/api/gusti/home');
      if (r?.data) homeLayout = { order: [], hidden: [], pins: [], ...r.data };
    } catch {}
    return homeLayout;
  }

  async function saveHomeLayout() {
    store.set('homeLayout_v1', homeLayout);
    if (capOk()) dlApi('/api/gusti/home', { method: 'PUT', body: JSON.stringify(homeLayout) }).catch(() => {});
  }

  function pinItem(pin) {
    if (!pin?.href || !pin?.title) return;
    const exists = homeLayout.pins.some(p => p.href === pin.href);
    if (exists) {
      homeLayout.pins = homeLayout.pins.filter(p => p.href !== pin.href);
      toast(`«${pin.title}» rimosso dai Fissati in Home.`);
    } else {
      homeLayout.pins.unshift({ href: pin.href, title: pin.title, sub: pin.sub || '', cover: pin.cover || '' });
      homeLayout.pins = homeLayout.pins.slice(0, 16);
      toast(`«${pin.title}» fissato in Home!`);
    }
    saveHomeLayout();
    if (location.hash === '#/home' || !location.hash) route();
  }

  async function enhanceHome() {
    if (!srv()) return;
    await loadHomeLayout();
    if (!location.hash || location.hash === '#/home') {
      // 1. Scaffale Fissati (se presenti)
      if (homeLayout.pins.length && !$('#hPins')) {
        const pinSec = document.createElement('section');
        pinSec.id = 'hPins'; pinSec.className = 'hsec-blk'; pinSec.dataset.hsec = 'fissati';
        pinSec.innerHTML = `<div class="shelf-head"><h2>Fissati</h2></div>
          <div class="cards shelf">${homeLayout.pins.map(p => `<div class="card">
            <div class="art">${p.cover ? `<img src="${esc(p.cover)}" alt="" loading="lazy">` : ic('star')}</div>
            <a class="card-go" href="${esc(p.href)}"><b>${esc(p.title)}</b></a>
            <small>${esc(p.sub || 'Fissato')}</small></div>`).join('')}</div>`;
        const after = $('#view .quick') || $('#hHero') || $('#view h1');
        after?.insertAdjacentElement('afterend', pinSec);
      }

      // 2. Daylist per fascia oraria
      if (capOk() && !$('#hDaylist')) {
        const dlSec = document.createElement('section');
        dlSec.id = 'hDaylist'; dlSec.className = 'hsec-blk'; dlSec.dataset.hsec = 'daylist';
        const anchor = $('#hPins') || $('#view .quick') || $('#hHero') || $('#view h1');
        anchor?.insertAdjacentElement('afterend', dlSec);
        dlApi('/api/gusti/daylist').then(dl => {
          if (!dlSec.isConnected || !dl?.tracks?.length) return;
          const trs = dl.tracks.map(t => ({ ...t, serverId: t.serverId || S.active }));
          trs.forEach(t => { if (t.reason) reasons.set(t.id, t.reason); });
          const art = trs.find(x => x.coverArt)?.coverArt || '';
          dlSec.innerHTML = `<div class="dl-card">
            <div class="dl-art">${art ? imgTag(art, 200) : ic('radio')}</div>
            <div class="dl-info">
              <span class="mono-label">DAYLIST · ${esc((dl.slot || '').toUpperCase())}</span>
              <h3>${esc(dl.title)}</h3>
              <p>${esc(dl.subtitle)} · ${trs.length} brani</p>
              <div class="row">
                <button type="button" class="btn sm primary" id="dlPlay">${ic('play', true)} Riproduci</button>
                <button type="button" class="btn sm" id="dlOpen">Apri scaletta</button>
              </div>
            </div>
          </div>`;
          $('#dlPlay').onclick = () => { setCtx('Daylist', dl.title); S.queue = trs; playIndex(0); };
          $('#dlOpen').onclick = () => { MixPage.tracks = trs; MixPage.want = false; location.hash = '#/mix'; };
        }).catch(() => {});
      }

      // 3. Applica nascosti su scaffali Home e mostra pulsante «Personalizza Home» nell'intestazione o in fondo
      applyHomeVisibility();
      if (!$('#hCustBtn')) {
        const wrap = document.createElement('div');
        wrap.className = 'row'; wrap.style.cssText = 'justify-content:flex-start;margin-top:var(--s6);padding-top:var(--s4);border-top:1px solid var(--hairline)';
        wrap.innerHTML = `<button type="button" class="btn sm" id="hCustBtn">${ic('sliders')} Personalizza Home</button>`;
        view.append(wrap);
        $('#hCustBtn').onclick = openHomeEditor;
      }
    }
  }

  function homeHeadings() {
    return [...view.querySelectorAll('.shelf-head h2, section.hsec-blk')].map(el => {
      if (el.matches('section.hsec-blk')) return { id: el.dataset.hsec, title: el.dataset.hsec === 'daylist' ? 'Daylist del momento' : 'Fissati', el };
      const title = el.textContent.trim();
      return { id: fold(title).replace(/[^a-z0-9]+/g, '-'), title, el: el.closest('.shelf-head'), next: el.closest('.shelf-head')?.nextElementSibling };
    });
  }

  function applyHomeVisibility() {
    const hid = new Set(homeLayout.hidden || []);
    homeHeadings().forEach(h => {
      const off = hid.has(h.id);
      if (h.el) h.el.hidden = off;
      if (h.next && h.next.classList?.contains('cards')) h.next.hidden = off;
    });
  }

  function openHomeEditor() {
    const secs = homeHeadings();
    const hid = new Set(homeLayout.hidden || []);
    const d = $('#dlg'); d.className = 'sheet';
    const paint = () => {
      d.innerHTML = `<div class="head"><b>Personalizza Home</b><button type="button" class="btn sm" id="heReset">Ripristina</button></div>
        <div class="stack" style="padding:0 16px 16px;max-height:70vh;overflow-y:auto">
          <p class="small" style="color:var(--muted);margin:0">Scegli quali scaffali mostrare nella tua Home (sincronizzato su tutti i dispositivi).</p>
          ${secs.map(s => `<label class="check"><input type="checkbox" data-hvis="${esc(s.id)}" ${!hid.has(s.id) ? 'checked' : ''}><span>${esc(s.title)}</span></label>`).join('')}
          ${homeLayout.pins.length ? `<div class="kcat">Elementi fissati (${homeLayout.pins.length})</div>
            ${homeLayout.pins.map((p, i) => `<div class="list-item" style="cursor:default"><span class="grow"><b>${esc(p.title)}</b><small>${esc(p.sub || '')}</small></span><button type="button" class="btn sm" data-unpin="${i}">Togli</button></div>`).join('')}` : ''}
        </div>`;
      d.querySelectorAll('[data-hvis]').forEach(cb => cb.onchange = () => {
        cb.checked ? hid.delete(cb.dataset.hvis) : hid.add(cb.dataset.hvis);
        homeLayout.hidden = [...hid]; saveHomeLayout(); applyHomeVisibility();
      });
      d.querySelectorAll('[data-unpin]').forEach(b => b.onclick = () => {
        homeLayout.pins.splice(+b.dataset.unpin, 1); saveHomeLayout(); paint();
        if (location.hash === '#/home' || !location.hash) route();
      });
      $('#heReset').onclick = () => { homeLayout.hidden = []; saveHomeLayout(); applyHomeVisibility(); paint(); toast('Home ripristinata.'); };
    };
    paint(); closeOutside(d); d.showModal();
  }

  // ==================== 4. CUSTOM RADIO BUILDER (ShadeTube Stations.h) ====================
  async function renderStationsSection() {
    if (!capOk() || !location.hash.startsWith('#/radio')) return;
    let sec = $('#customStationsSec');
    if (!sec) {
      sec = document.createElement('div');
      sec.id = 'customStationsSec';
      const head = $('#view .st-head, #view .rhead');
      head?.insertAdjacentElement('afterend', sec);
    }
    sec.innerHTML = `<div class="st-sec-head"><h2>Le tue stazioni su misura</h2><button type="button" class="btn sm" id="stNewBtn">${ic('plus')} Crea stazione</button></div><div class="wrgrid" id="stList"><p class="rempty">Caricamento…</p></div>`;
    $('#stNewBtn').onclick = () => openStationBuilder();
    try {
      const r = await dlApi('/api/gusti/stazioni');
      const list = r?.stations || [];
      const box = $('#stList'); if (!box) return;
      if (!list.length) {
        box.innerHTML = '<p class="rempty">Crea una radio su misura combinando fino a 5 artisti, brani o generi e scegliendo quanto scoprire musica nuova.</p>';
        return;
      }
      box.innerHTML = list.map((st, i) => `<div class="wr-card" data-stplay="${i}">
        <span class="wr-logo" style="background:var(--accent-soft);color:var(--accent-text)">${ic('radio')}</span>
        <span class="grow"><b>${esc(st.name)}</b><small>${esc((st.seeds || []).map(s => s.label).join(' · '))}${st.decade ? ' · ' + esc(st.decade) : ''} · ${Math.round((st.discovery ?? 0.5) * 100)}% scoperta</small></span>
        <button type="button" class="icon-btn" data-stedit="${i}" title="Modifica">${ic('pen')}</button>
        <button type="button" class="icon-btn" data-stdel="${i}" title="Elimina">${ic('trash')}</button>
      </div>`).join('');
      box.querySelectorAll('[data-stplay]').forEach(el => el.onclick = async e => {
        if (e.target.closest('button')) return;
        const st = list[+el.dataset.stplay];
        toast(`Preparo «${st.name}»…`);
        try {
          const g = await dlApi(`/api/gusti/stazioni/${encodeURIComponent(st.id)}/genera`, { method: 'POST' });
          const trs = (g.tracks || []).map(t => ({ ...t, serverId: t.serverId || S.active }));
          if (!trs.length) return toast('Nessun brano trovato per questi seed.');
          trs.forEach(t => { if (t.reason) reasons.set(t.id, t.reason); });
          setCtx('Stazione', st.name); S.queue = trs; playIndex(0);
          toast(`In onda: «${st.name}» (${trs.length} brani).`);
        } catch (err) { toast(err.message); }
      });
      box.querySelectorAll('[data-stedit]').forEach(b => b.onclick = e => { e.stopPropagation(); openStationBuilder(list[+b.dataset.stedit]); });
      box.querySelectorAll('[data-stdel]').forEach(b => b.onclick = async e => {
        e.stopPropagation();
        const st = list[+b.dataset.stdel];
        await dlApi('/api/gusti/stazioni/' + encodeURIComponent(st.id), { method: 'DELETE' });
        toast(`Stazione «${st.name}» eliminata.`);
        renderStationsSection();
      });
    } catch {}
  }

  function openStationBuilder(edit = null, firstSeed = null) {
    const seeds = edit?.seeds ? edit.seeds.slice() : (firstSeed ? [firstSeed] : []);
    let disc = edit?.discovery ?? 0.5;
    let decade = edit?.decade || '';
    const d = $('#dlg'); d.className = 'sheet';
    const paint = () => {
      d.innerHTML = `<div class="head"><b>${edit ? 'Modifica stazione' : 'Crea stazione radio su misura'}</b></div>
        <div class="stack" style="padding:0 16px 16px">
          <label class="f">Nome stazione<input type="text" id="sbName" value="${esc(edit?.name || (firstSeed ? 'Radio ' + firstSeed.label : ''))}" placeholder="es. Sera Indie & Elettronica"></label>
          <div class="conn-blk">
            <b>Seed (${seeds.length}/5 — artisti, generi o brani)</b>
            <div class="row" style="gap:6px;flex-wrap:wrap">${seeds.map((s, i) => `<span class="pill">${esc(s.label)} <button type="button" data-rmseed="${i}" style="border:0;background:none;color:inherit;cursor:pointer;padding:0 2px">×</button></span>`).join('') || '<small>Aggiungi almeno 1 seed qui sotto.</small>'}</div>
            ${seeds.length < 5 ? `<div class="row" style="gap:6px"><input type="text" id="sbSeedIn" style="flex:1" placeholder="Scrivi artista, genere o brano…"><button type="button" class="btn sm" id="sbSeedAdd">${ic('plus')} Aggiungi</button></div>` : ''}
          </div>
          <label class="f">Equilibrio: <span id="sbDiscV">${Math.round(disc * 100)}% scoperta (Familiare ↔ Scoperta)</span>
            <input type="range" id="sbDisc" min="0" max="100" value="${Math.round(disc * 100)}"></label>
          <label class="f">Decennio<select id="sbDec">
            ${[['', 'Tutti i decenni'], ['2020s', 'Anni 2020'], ['2010s', 'Anni 2010'], ['2000s', 'Anni 2000'], ['1990s', 'Anni 1990'], ['1980s', 'Anni 1980'], ['1970s', 'Anni 1970']].map(([v, l]) => `<option value="${v}"${decade === v ? ' selected' : ''}>${l}</option>`).join('')}
          </select></label>
          <div class="row" style="justify-content:flex-end">
            <button type="button" class="btn sm" id="sbCancel">Annulla</button>
            <button type="button" class="btn sm primary" id="sbSave">Salva stazione</button>
          </div>
        </div>`;
      d.querySelectorAll('[data-rmseed]').forEach(b => b.onclick = () => { seeds.splice(+b.dataset.rmseed, 1); paint(); });
      const addSeed = () => {
        const v = ($('#sbSeedIn')?.value || '').trim(); if (!v || seeds.length >= 5) return;
        seeds.push({ kind: 'text', label: v }); paint();
      };
      $('#sbSeedAdd')?.addEventListener('click', addSeed);
      $('#sbSeedIn')?.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); addSeed(); } });
      $('#sbDisc').oninput = e => { disc = +e.target.value / 100; $('#sbDiscV').textContent = `${e.target.value}% scoperta (Familiare ↔ Scoperta)`; };
      $('#sbDec').onchange = e => { decade = e.target.value; };
      $('#sbCancel').onclick = () => d.close();
      $('#sbSave').onclick = async () => {
        const name = ($('#sbName').value || '').trim();
        if (!name || !seeds.length) return toast('Inserisci un nome e almeno un seed.');
        try {
          await dlApi('/api/gusti/stazioni', { method: 'POST', body: JSON.stringify({ id: edit?.id || '', name, seeds, discovery: disc, decade }) });
          d.close(); toast(`Stazione «${name}» salvata.`);
          if (location.hash.startsWith('#/radio')) renderStationsSection();
        } catch (err) { toast(err.message); }
      };
    };
    paint(); closeOutside(d); d.showModal();
  }

  // ==================== INIT ====================
  function init() {
    Bus.addEventListener('time', () => {
      const p = playPos();
      if (p > lastMaxPos) lastMaxPos = p;
    });
    Bus.addEventListener('track', e => {
      // Classifica il brano appena terminato o saltato per il TasteModel
      if (lastTrack && lastTrack.duration > 30) {
        const ratio = lastMaxPos / lastTrack.duration;
        if (ratio >= 0.75) learn(lastTrack, 'complete');
        else if (lastMaxPos - lastStartPos < 25 && ratio < 0.25) learn(lastTrack, 'skip');
      }
      lastTrack = e.detail; lastStartPos = playPos(); lastMaxPos = lastStartPos;
      if (VideoMode.isOn()) VideoMode.mount(e.detail);
    });
    Bus.addEventListener('route', () => {
      if (VideoMode.isOn() && !location.hash.startsWith('#/ora')) VideoMode.stop();
    });
  }

  return { init, VideoMode, smartShuffle, reasonFor, renderCredits, enhanceHome, openHomeEditor, pinItem, renderStationsSection, openStationBuilder, learn };
})();
