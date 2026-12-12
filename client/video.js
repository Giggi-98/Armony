/* Armony - sezione Video (#/video, #/video/<percorso>) e lettore video integrato (VPlayer, restyling Nocturne Pro).
 *
 * - Conserva lo stesso singolo elemento <video> spostato nel DOM da VPlayer.dock() (DECISIONS.md 2026-10-11)
 * - Posizione sincronizzata sul server (/api/gusti/vpos) fra tutti i dispositivi dell'utente
 * - Modalità Cinema/Theater (T), Ambilight su #glow, sottotitoli sidecar .vtt/.srt (C), capitoli ffprobe,
 *   velocità 0.5×–2×, loop, Picture-in-Picture (P), coda video automatica, scorciatoie isolate su #/video
 *   e doppio tap ±10s su telefono. */
'use strict';

const vMini = p => `${S.dl.url.replace(/\/+$/, '')}/api/videos-mini?p=${encodeURIComponent(p)}&${authQ(dlSrv(), S.dl.token)}`;
const vHash = p => '#/video/' + encodeURIComponent(p);
const vSubUrl = p => `${S.dl.url.replace(/\/+$/, '')}/api/gusti/vsub?p=${encodeURIComponent(p)}&${authQ(dlSrv(), S.dl.token)}`;

// Posizioni video sincronizzate (localStorage + /api/gusti/vpos sul server)
const VPos = {
  _synced: false,
  all() { return store.get('vpos', {}); },
  get(p) { return this.all()[p] || null; },
  async sync() {
    if (this._synced || !srv()?.me?.caps?.includes('gusti') || !srv()?.session) return;
    this._synced = true;
    try {
      const r = await dlApi('/api/gusti/vpos');
      const m = this.all(), srvM = r?.pos || {};
      let changed = false;
      for (const [k, v] of Object.entries(srvM)) {
        if (!m[k] || (v[2] || 0) > (m[k][2] || 0)) { m[k] = v; changed = true; }
      }
      if (changed) store.set('vpos', m);
    } catch {}
  },
  set(p, t, d) {
    const m = this.all();
    if (!d || t < 10 || t > d * .95) delete m[p]; else m[p] = [Math.round(t), Math.round(d), Date.now()];
    const keys = Object.keys(m).sort((a, b) => m[b][2] - m[a][2]); keys.slice(100).forEach(k => delete m[k]);
    store.set('vpos', m);
    if (srv()?.me?.caps?.includes('gusti') && srv()?.session) {
      dlApi('/api/gusti/vpos', { method: 'PUT', body: JSON.stringify({ path: p, pos: t, dur: d }) }).catch(() => {});
    }
  }
};

const Videos = {
  list: null, at: 0,
  async load(force) {
    await VPos.sync();
    if (force || !this.list || Date.now() - this.at > 30000) { this.list = await dlApi('/api/videos'); this.at = Date.now(); }
    return this.list;
  },
  by(p) { return (this.list || []).find(x => x.path === p); }
};

const VPlayer = {
  el: null, v: null, cur: null, saved: 0, queue: [], autoNext: true, theater: false, ambilight: true,
  _ambT: null, _ambCv: null, _keysWired: false,
  init() {
    if (this.el) return;
    const el = this.el = document.createElement('div'); el.id = 'vdock'; el.className = 'vdock'; el.hidden = true;
    el.innerHTML = `<div class="vd-media"><video playsinline controls crossorigin="anonymous" preload="metadata"></video><div class="vd-flash" id="vdFlash" hidden></div></div>
      <div class="vd-bar"><button class="vd-t" data-vd="open"><b></b><small>Video</small></button>
        <button class="icon-btn" data-vd="open" aria-label="Apri il video in grande" title="Apri in grande">${ic('chevr')}</button>
        <button class="icon-btn" data-vd="close" aria-label="Chiudi il video" title="Chiudi">${ic('close')}</button></div>`;
    document.body.append(el);
    const v = this.v = el.querySelector('video');
    v.addEventListener('timeupdate', () => { if (Date.now() - this.saved > 5000) this.save(); });
    v.addEventListener('pause', () => { this.save(); this.stopAmb(); });
    v.addEventListener('play', () => {
      if (isPlaying() && !Live.remote()) ctlToggle();
      this.startAmb();
    });
    v.addEventListener('ended', () => {
      this.stopAmb();
      if (this.cur) VPos.set(this.cur.path, 0, 0);
      if (this.autoNext && !v.loop && this.queue.length && location.hash.startsWith('#/video/')) {
        const nxt = this.queue.shift();
        if (nxt) { toast(`Prossimo video: ${nxt.name}`); location.hash = vHash(nxt.path); }
      }
    });
    Bus.addEventListener('play', () => { if (!v.paused) v.pause(); });
    el.addEventListener('click', e => {
      const b = e.target.closest('[data-vd]'); if (!b) return;
      if (b.dataset.vd === 'close') this.close(); else if (this.cur) location.hash = vHash(this.cur.path);
    });
    // Doppio tap ±10s su telefono
    let lastTap = 0, lastSide = 0;
    el.querySelector('.vd-media').addEventListener('touchend', e => {
      if (this.el.classList.contains('mini')) return;
      const now = Date.now(), r = v.getBoundingClientRect();
      const x = e.changedTouches?.[0]?.clientX || 0;
      const side = x < r.left + r.width * .4 ? -1 : x > r.left + r.width * .6 ? 1 : 0;
      if (side && side === lastSide && now - lastTap < 340) {
        e.preventDefault();
        v.currentTime = Math.max(0, Math.min(v.duration || 0, v.currentTime + side * 10));
        this.flash(side < 0 ? '−10s' : '+10s');
        lastTap = 0;
      } else { lastTap = now; lastSide = side; }
    }, { passive: false });

    if (!this._keysWired) {
      this._keysWired = true;
      window.addEventListener('keydown', e => {
        if (!location.hash.startsWith('#/video/') || !this.cur) return;
        if (e.target.closest('input,textarea,select,[contenteditable]') || e.ctrlKey || e.metaKey || e.altKey) return;
        const k = e.key.toLowerCase();
        if (k === ' ' || k === 'k') { e.preventDefault(); v.paused ? v.play().catch(() => {}) : v.pause(); }
        else if (k === 'j') { e.preventDefault(); v.currentTime = Math.max(0, v.currentTime - 10); this.flash('−10s'); }
        else if (k === 'l') { e.preventDefault(); v.currentTime = Math.min(v.duration || 0, v.currentTime + 10); this.flash('+10s'); }
        else if (k === 'arrowleft') { e.preventDefault(); v.currentTime = Math.max(0, v.currentTime - 5); this.flash('−5s'); }
        else if (k === 'arrowright') { e.preventDefault(); v.currentTime = Math.min(v.duration || 0, v.currentTime + 5); this.flash('+5s'); }
        else if (k === 'm') { e.preventDefault(); v.muted = !v.muted; this.flash(v.muted ? 'Muto' : 'Audio'); }
        else if (k === 'f') { e.preventDefault(); document.fullscreenElement ? document.exitFullscreen?.() : v.requestFullscreen?.(); }
        else if (k === 't') { e.preventDefault(); this.toggleTheater(); }
        else if (k === 'p') { e.preventDefault(); if (document.pictureInPictureElement) document.exitPictureInPicture?.(); else v.requestPictureInPicture?.().catch(() => {}); }
        else if (k === 'c') { e.preventDefault(); this.toggleSubs(); }
      });
    }
  },
  flash(txt) {
    const f = $('#vdFlash'); if (!f) return;
    f.textContent = txt; f.hidden = false;
    clearTimeout(this._flT); this._flT = setTimeout(() => { f.hidden = true; }, 650);
  },
  toggleTheater() {
    this.theater = !this.theater;
    $('.vpage')?.classList.toggle('theater', this.theater);
    $('#vTheat')?.classList.toggle('on', this.theater);
  },
  toggleSubs() {
    const tracks = this.v?.textTracks;
    if (!tracks || !tracks.length) return toast('Nessun sottotitolo disponibile per questo video.');
    const on = tracks[0].mode === 'showing';
    for (let i = 0; i < tracks.length; i++) tracks[i].mode = (i === 0 && !on) ? 'showing' : 'disabled';
    $('#vSubBtn')?.classList.toggle('on', !on);
    toast(on ? 'Sottotitoli spenti.' : 'Sottotitoli attivi.');
  },
  startAmb() {
    this.stopAmb();
    if (!this.ambilight || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    if (!this._ambCv) { this._ambCv = document.createElement('canvas'); this._ambCv.width = 16; this._ambCv.height = 9; }
    const g = this._ambCv.getContext('2d', { willReadFrequently: true });
    this._ambT = setInterval(() => {
      if (!this.v || this.v.paused || this.el.classList.contains('mini') || !location.hash.startsWith('#/video/')) return;
      try {
        g.drawImage(this.v, 0, 0, 16, 9);
        const d = g.getImageData(0, 0, 16, 9).data;
        let r = 0, gr = 0, b = 0, n = 0;
        for (let i = 0; i < d.length; i += 4) { r += d[i]; gr += d[i + 1]; b += d[i + 2]; n++; }
        const c = `rgb(${Math.round(r / n)} ${Math.round(gr / n)} ${Math.round(b / n)} / .32)`;
        document.documentElement.style.setProperty('--g1', c);
        if ($('#glow')) $('#glow').style.opacity = '1';
      } catch {}
    }, 1200);
  },
  stopAmb() { clearInterval(this._ambT); this._ambT = null; },
  save() { this.saved = Date.now(); if (this.cur && this.v.duration) VPos.set(this.cur.path, this.v.currentTime, this.v.duration); },
  play(x) {
    this.init();
    if (this.cur?.path !== x.path) {
      this.save(); this.cur = x;
      this.v.querySelectorAll('track').forEach(t => t.remove());
      this.v.src = videoUrl(x.path);
      const at = VPos.get(x.path); if (at) this.v.currentTime = at[0];
      this.el.querySelector('.vd-t b').textContent = x.name;
    }
    this.el.hidden = false; this.v.play().catch(() => {});
  },
  slot(box) { this.init(); box.append(this.el); this.el.classList.remove('mini'); this.el.hidden = !this.cur; },
  dock() {
    this.stopAmb();
    if (!this.el || this.el.parentElement === document.body) return;
    document.body.append(this.el); this.el.classList.add('mini');
    this.el.hidden = !this.cur || (this.v.paused && !this.v.currentTime);
  },
  close() {
    this.stopAmb(); this.save(); this.cur = null; this.v.pause(); this.v.removeAttribute('src'); this.v.load(); this.el.hidden = true;
  }
};

const vCard = x => {
  const at = VPos.get(x.path), p = at ? Math.min(100, at[0] / at[1] * 100) : 0;
  return `<div class="vcard" data-vp="${esc(x.path)}" role="button" tabindex="0">
    <div class="vthumb"><img loading="lazy" decoding="async" src="${esc(vMini(x.path))}" alt="" onerror="this.remove()">${ic('film')}
      ${x.duration ? `<span class="vdur">${fmt(x.duration)}</span>` : ''}${p ? `<i class="vprog" style="--p:${p.toFixed(1)}%"></i>` : ''}</div>
    <span class="vtxt"><b>${esc(x.name)}</b><small>${esc(x.folder === '.' ? 'Video' : x.folder)} · ${bytes(x.size)} · ${ago(x.mtime * 1000)}</small></span>
    <button class="icon-btn vmore" data-vmore="${esc(x.path)}" aria-label="Altre azioni per ${esc(x.name)}">${ic('more')}</button></div>`;
};
function vMenu(p, at) {
  const x = Videos.by(p); if (!x) return;
  ctxMenuOrPick(at, [
    ['play', 'Guarda', () => location.hash = vHash(p)],
    ['down', 'Scarica sul dispositivo', () => { const a = document.createElement('a'); a.href = videoUrl(p, true); if (NATIVE) a.target = '_blank'; a.click(); }],
    ['trash', 'Elimina dal server', async () => {
      if (!confirm(`Eliminare «${x.name}» dal server?`)) return;
      try { await dlApi('/api/videos/' + p.split('/').map(encodeURIComponent).join('/'), { method: 'DELETE' }); } catch (e) { return toast(e.message); }
      if (VPlayer.cur?.path === p) VPlayer.close();
      VPos.set(p, 0, 0); await Videos.load(true); toast('Video eliminato.');
      location.hash.startsWith(vHash(p)) ? location.hash = '#/video' : route();
    }, 'danger']], x.name);
}
function vWire(box) {
  box.onclick = e => {
    const m = e.target.closest('[data-vmore]'); if (m) { e.stopPropagation(); const r = m.getBoundingClientRect(); return vMenu(m.dataset.vmore, [r.left, r.bottom + 4]); }
    const c = e.target.closest('[data-vp]'); if (c) location.hash = vHash(c.dataset.vp);
  };
  box.onkeydown = e => { const c = e.target.closest('[data-vp]'); if (c && e.target === c && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); location.hash = vHash(c.dataset.vp); } };
  box.oncontextmenu = e => { const c = e.target.closest('[data-vp]'); if (c && matchMedia('(pointer:fine)').matches) { e.preventDefault(); vMenu(c.dataset.vp, [e.clientX, e.clientY]); } };
}

async function vVideo(id) {
  if (!S.dl.url || !can('download')) { view.innerHTML = '<h1>Video</h1><div class="empty"><h3>Video non disponibili</h3><p>Servono un server Armony e il permesso di scaricare.</p></div>'; return; }
  const n = Scene.nav;
  let list; try { list = await Videos.load(); } catch (e) { view.innerHTML = `<h1>Video</h1><div class="empty"><h3>Il server non risponde</h3><p>${esc(e.message)}</p></div>`; return; }
  if (stale(n)) return;
  return id ? vVideoPage(decodeURIComponent(id), list) : vVideoList(list);
}

function vVideoList(list) {
  if (!list.length) {
    view.innerHTML = `<h1>Video</h1><div class="empty"><h3>Ancora nessun video</h3><p>In Scarica scegli «Video» e incolla un link: il video arriva qui, con anteprima e durata, e lo guardi da qualsiasi dispositivo.</p><a class="btn primary" href="#/scarica">${ic('down')} Scarica un video</a></div>`;
    return;
  }
  const o = { by: 'recent', dir: '', q: '', ...JSON.parse(sessionStorage.getItem('armony:vord') || '{}') };
  const folders = [...new Set(list.map(x => x.folder))].sort((a, b) => a.localeCompare(b, 'it'));
  const pos = VPos.all(), cont = list.filter(x => pos[x.path]).sort((a, b) => pos[b.path][2] - pos[a.path][2]);
  const SORT = [['recent', 'Recenti'], ['name', 'Nome'], ['duration', 'Durata']];
  view.innerHTML = `<div class="lhead"><h1>Video</h1></div>
    <div class="ordbar"><label class="ordq">${ic('search')}<input type="search" id="vQ" placeholder="Cerca nei video" aria-label="Cerca nei video" autocomplete="off" value="${esc(o.q)}"></label>
      <button class="ordby" id="vOrd"><span>${esc(SORT.find(s => s[0] === o.by)[1])}</span>${ic('sliders')}</button></div>
    ${folders.length > 1 ? `<div class="lpills vchips" role="navigation" aria-label="Cartelle">${[['', 'Tutti', list.length], ...folders.map(f => [f, f === '.' ? 'Senza cartella' : f, list.filter(x => x.folder === f).length])]
      .map(([f, l, c]) => `<a href="#/video" data-vf="${esc(f)}" class="${f === o.dir ? 'on' : ''}">${esc(l)} <small>${c}</small></a>`).join('')}</div>` : ''}
    <div id="vCont"></div><div id="vAll"></div>`;
  const paint = () => {
    const Q = cleanTxt(o.q), cmp = { recent: (a, b) => b.mtime - a.mtime, name: (a, b) => a.name.localeCompare(b.name, 'it'), duration: (a, b) => b.duration - a.duration }[o.by];
    const l = list.filter(x => (!o.dir || x.folder === o.dir) && (!Q || cleanTxt(`${x.name} ${x.folder}`).includes(Q))).sort(cmp);
    $('#vCont').innerHTML = cont.length && !Q && !o.dir ? `<h2>Continua a guardare</h2><div class="vgrid strip">${cont.slice(0, 12).map(vCard).join('')}</div>` : '';
    const tot = l.reduce((s, x) => s + (x.duration || 0), 0);
    $('#vAll').innerHTML = `<h2>${o.dir ? esc(o.dir === '.' ? 'Senza cartella' : o.dir) : Q ? 'Risultati' : 'Tutti i video'} <small class="vcount">${l.length} video${tot ? ' · ' + fmtLong(tot) : ''}</small></h2>
      ${l.length ? `<div class="vgrid">${l.map(vCard).join('')}</div>` : `<p class="sub">Nessun video con «${esc(o.q)}».</p>`}`;
    sessionStorage.setItem('armony:vord', JSON.stringify(o));
  };
  paint(); vWire(view);
  $('#vQ').oninput = e => { o.q = e.target.value; paint(); };
  $('#vOrd').onclick = e => { e.stopPropagation(); const r = e.currentTarget.getBoundingClientRect(); ctxMenuOrPick([r.left, r.bottom + 4], SORT.map(([v, l]) => [v === o.by ? 'check' : 'more', l, () => { o.by = v; $('#vOrd span').textContent = l; paint(); }]), 'Ordina per'); };
  view.querySelectorAll('[data-vf]').forEach(a => a.onclick = e => { e.preventDefault(); e.stopPropagation(); o.dir = a.dataset.vf; view.querySelectorAll('[data-vf]').forEach(b => b.classList.toggle('on', b === a)); paint(); });
}

function vVideoPage(p, list) {
  const x = list.find(v => v.path === p);
  if (!x) { view.innerHTML = '<h1>Video</h1><div class="empty"><h3>Questo video non c\'è più</h3><p>Forse è stato eliminato dal server.</p><a class="btn" href="#/video">Tutti i video</a></div>'; return; }
  const altri = [...list.filter(v => v.folder === x.folder && v.path !== p), ...list.filter(v => v.folder !== x.folder)].slice(0, 24);
  VPlayer.queue = altri.slice();
  view.innerHTML = `<div class="vpage${VPlayer.theater ? ' theater' : ''}"><div class="vstage" id="vSlot"></div>
    <div class="vinfo"><h1>${esc(x.name)}</h1>
      <p class="sub">${esc(x.folder === '.' ? 'Video' : x.folder)}${x.duration ? ' · ' + fmt(x.duration) : ''} · ${bytes(x.size)} · scaricato ${ago(x.mtime * 1000)}</p>
      <div class="row vtools">
        <a class="btn sm" href="#/video">${ic('chevl')} Tutti i video</a>
        <select id="vSpd" class="btn sm" aria-label="Velocità video" style="width:auto">${[0.5, 0.75, 1, 1.25, 1.5, 2].map(s => `<option value="${s}"${(VPlayer.v?.playbackRate || 1) === s ? ' selected' : ''}>${s}×</option>`).join('')}</select>
        <button class="btn sm${VPlayer.v?.loop ? ' on' : ''}" id="vLoop" title="Ripeti video">${ic('repeat')} Loop</button>
        <button class="btn sm${VPlayer.theater ? ' on' : ''}" id="vTheat" title="Modalità Cinema (T)">Cinema</button>
        <button class="btn sm${VPlayer.ambilight ? ' on' : ''}" id="vAmb" title="Ambilight su sfondo">Ambilight</button>
        <button class="btn sm" id="vPip" title="Picture-in-Picture (P)">PiP</button>
        <button class="btn sm" id="vSubBtn" hidden title="Sottotitoli (C)">CC</button>
        <button class="btn sm${VPlayer.autoNext ? ' on' : ''}" id="vAuto" title="Riproduci automaticamente il prossimo video">Auto-prossimo</button>
        <button class="btn sm" id="vDl">${ic('down')} Scarica</button>
        <button class="btn sm" id="vMore">${ic('more')}</button>
      </div>
      <div id="vChaps" class="vchaps" hidden></div>
    </div>
    ${altri.length ? `<h2>Prossimi video</h2><div class="vgrid">${altri.map(vCard).join('')}</div>` : ''}</div>`;
  VPlayer.play(x); VPlayer.slot($('#vSlot'));
  vWire(view);

  $('#vSpd').onchange = e => { if (VPlayer.v) VPlayer.v.playbackRate = +e.target.value; };
  $('#vLoop').onclick = e => { if (!VPlayer.v) return; VPlayer.v.loop = !VPlayer.v.loop; e.currentTarget.classList.toggle('on', VPlayer.v.loop); };
  $('#vTheat').onclick = () => VPlayer.toggleTheater();
  $('#vAmb').onclick = e => { VPlayer.ambilight = !VPlayer.ambilight; e.currentTarget.classList.toggle('on', VPlayer.ambilight); if (VPlayer.ambilight) VPlayer.startAmb(); else VPlayer.stopAmb(); };
  $('#vPip').onclick = () => { if (document.pictureInPictureElement) document.exitPictureInPicture?.(); else VPlayer.v?.requestPictureInPicture?.().catch(() => toast('PiP non disponibile.')); };
  $('#vAuto').onclick = e => { VPlayer.autoNext = !VPlayer.autoNext; e.currentTarget.classList.toggle('on', VPlayer.autoNext); };
  $('#vSubBtn').onclick = () => VPlayer.toggleSubs();
  $('#vDl').onclick = () => { const a = document.createElement('a'); a.href = videoUrl(p, true); if (NATIVE) a.target = '_blank'; a.click(); };
  $('#vMore').onclick = e => { e.stopPropagation(); const r = e.currentTarget.getBoundingClientRect(); vMenu(p, [r.left, r.bottom + 4]); };

  // Carica capitoli ffprobe e sottotitoli sidecar dal server
  if (srv()?.me?.caps?.includes('gusti') && srv()?.session) {
    dlApi('/api/gusti/vmeta?p=' + encodeURIComponent(p)).then(m => {
      if (VPlayer.cur?.path !== p) return;
      if (m?.chapters?.length && $('#vChaps')) {
        const box = $('#vChaps'); box.hidden = false;
        box.innerHTML = m.chapters.map(c => `<button type="button" class="btn sm" data-ch="${c.start}"><span class="cp-k" style="margin-right:4px">${fmt(c.start)}</span>${esc(c.title)}</button>`).join('');
        box.querySelectorAll('[data-ch]').forEach(b => b.onclick = () => { if (VPlayer.v) { VPlayer.v.currentTime = +b.dataset.ch; VPlayer.v.play().catch(() => {}); } });
      }
      if (m?.subtitles?.length && VPlayer.v) {
        m.subtitles.forEach((s, i) => {
          const tr = document.createElement('track');
          tr.kind = 'subtitles'; tr.label = s.label; tr.src = vSubUrl(s.file);
          if (i === 0) tr.default = false;
          VPlayer.v.append(tr);
        });
        if ($('#vSubBtn')) $('#vSubBtn').hidden = false;
      }
    }).catch(() => {});
  }
}
