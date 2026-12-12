/* Armony — Fonti esterne agganciate alla stessa utenza: YouTube Music (catalogo + streaming + account) e sync Spotify */
const Fonti = (() => {
  const cap = c => !!dlSrv()?.me?.caps?.includes(c);
  const ytmOk = () => cap('ytm') && !!dlSrv()?.session;
  const spOk = () => cap('spotifysync') && !!dlSrv()?.session;
  const sid = () => dlSrv()?.id || S.active;

  // Normalizza un brano YouTube Music nello stesso formato usato da coda, Live, Jam e DLNA/Chromecast
  function track(x) {
    const vid = x.ytm?.vid || (String(x.id || '').startsWith('ytm:') ? x.id.slice(4) : '');
    return {
      id: vid ? 'ytm:' + vid : x.id,
      ytm: vid ? { vid } : undefined,
      title: x.title || 'Senza titolo',
      artist: x.artist || '',
      album: x.album || '',
      duration: Number(x.duration) || 0,
      coverArt: vid ? 'ytm|' + vid : (x.coverArt || ''),
      serverId: sid(),
      inLib: x.inLib || x.navId || null
    };
  }

  // Riproduce una lista mista (brani in Navidrome + stream YouTube Music + brani Spotify da risolvere al volo)
  async function playList(rawList, startIdx = 0) {
    const s = dlSrv() || srv(); if (!s) return toast('Nessun server attivo.');
    const cur = rawList[startIdx];
    if (!cur) return;
    // Se il brano cliccato non è in libreria né ha ancora un vid YouTube, lo risolviamo al volo
    const ensureVid = async item => {
      if (item.navId || item.inLib) {
        try {
          const g = await api('getSong', { id: item.navId || item.inLib }, s);
          if (g?.song?.id) return norm(g.song, s.id);
        } catch {}
      }
      if (item.fed) {
        return { id: item.id || ('rete:' + item.fed.r + ':' + item.fed.id), title: item.title || 'Senza titolo', artist: item.artist || '', album: item.album || '', duration: Number(item.duration) || 0, coverArt: item.coverArt || '', serverId: s.id, fed: item.fed };
      }
      if (item.ytm?.vid || String(item.id || '').startsWith('ytm:')) return track(item);
      const r = await dlApi('/api/ytm/resolve', { method: 'POST', body: JSON.stringify({ title: item.title, artist: item.artist, album: item.album, duration: item.duration }) });
      item.id = r.id; item.ytm = r.ytm; item.coverArt = r.coverArt;
      return track(r);
    };
    try {
      toast('Preparo l\'ascolto…', 1500);
      const first = await ensureVid(cur);
      const q = [];
      for (let i = 0; i < rawList.length; i++) {
        if (i === startIdx) { q.push(first); continue; }
        const it = rawList[i];
        if (it.navId || it.inLib) q.push({ id: it.navId || it.inLib, title: it.title, artist: it.artist, album: it.album, duration: it.duration || 0, coverArt: it.coverArt || '', serverId: s.id });
        else if (it.fed) q.push({ id: it.id || ('rete:' + it.fed.r + ':' + it.fed.id), title: it.title, artist: it.artist, album: it.album, duration: it.duration || 0, coverArt: it.coverArt || '', serverId: s.id, fed: it.fed });
        else if (it.ytm?.vid || String(it.id || '').startsWith('ytm:')) q.push(track(it));
      }
      const newIdx = Math.max(0, q.findIndex(x => x.id === first.id));
      setQueue(q, newIdx);
      // Pre-carica subito in background il brano successivo per cambio traccia istantaneo
      const nxt = rawList[startIdx + 1];
      if (nxt && !nxt.navId && !nxt.inLib && !nxt.fed && ytmOk()) {
        const nvid = nxt.ytm?.vid || (String(nxt.id || '').startsWith('ytm:') ? nxt.id.slice(4) : '');
        dlApi('/api/ytm/prefetch', { method: 'POST', body: JSON.stringify(nvid ? { vid: nvid } : { title: nxt.title, artist: nxt.artist, album: nxt.album, duration: nxt.duration }) }).catch(() => {});
      }
    } catch (e) { toast(e.message || 'Impossibile avviare il brano.'); }
  }

  function prefetchNext() {
    if (!ytmOk()) return;
    const nxt = S.queue[S.index + 1];
    if (!nxt || nxt.fed || !nxt.ytm?.vid) return;
    dlApi('/api/ytm/prefetch', { method: 'POST', body: JSON.stringify({ vid: nxt.ytm.vid }) }).catch(() => {});
  }

  async function saveToLib(t, btn) {
    const vid = t.ytm?.vid || (String(t.id || '').startsWith('ytm:') ? t.id.slice(4) : '');
    if (!vid) return;
    if (btn) btn.disabled = true;
    try {
      await dlApi('/api/ytm/salva', { method: 'POST', body: JSON.stringify({ vid, title: t.title, artist: t.artist, album: t.album, duration: t.duration }) });
      toast(`«${t.title}» in coda per essere salvato nella libreria del server.`);
    } catch (e) {
      if (btn) btn.disabled = false;
      toast(e.message || 'Errore durante il salvataggio.');
    }
  }

  // "Versione sbagliata?": sceglie un altro video YouTube per un brano esterno
  function matchDialog(t) {
    const d = $('#dlg'); d.className = 'sheet';
    d.innerHTML = `<div class="head"><span class="grow"><b>Versione sbagliata?</b><small style="display:block;color:var(--muted)">${esc(t.artist)} – ${esc(t.title)}</small></span></div>
      <div class="stack" style="padding:0 14px 14px">
        <label class="f">Incolla link o ID YouTube<input type="text" id="ymUrl" placeholder="https://music.youtube.com/watch?v=…"></label>
        <div class="row"><button class="btn primary" id="ymSave">Usa questo video</button><button class="btn" id="ymFind">Cerca alternative</button></div>
        <div id="ymAlt"></div>
      </div>`;
    const save = async vid => {
      try {
        const r = await dlApi('/api/ytm/match', { method: 'POST', body: JSON.stringify({ title: t.title, artist: t.artist, album: t.album, duration: t.duration, vid }) });
        d.close(); toast('Abbinamento salvato: vale dal prossimo ascolto.');
        t.ytm = { vid: r.vid }; t.id = 'ytm:' + r.vid; t.coverArt = 'ytm|' + r.vid;
      } catch (e) { toast(e.message); }
    };
    $('#ymSave').onclick = () => save($('#ymUrl').value.trim());
    $('#ymFind').onclick = async () => {
      $('#ymAlt').innerHTML = '<p class="sub">Cerco su YouTube Music…</p>';
      try {
        const r = await dlApi('/api/ytm/cerca?filtro=songs&q=' + encodeURIComponent(`${t.artist} ${t.title}`));
        const ls = (r.songs || []).slice(0, 6);
        $('#ymAlt').innerHTML = ls.length ? ls.map((x, i) => `<div class="catrow">
          <span class="catart">${imgTag(x.coverArt, 80, sid())}</span>
          <span class="grow"><b>${esc(x.title)}</b><small>${esc(x.artist)}${x.duration ? ' · ' + fmt(x.duration) : ''}</small></span>
          <button class="btn sm" data-ymp="${i}">Usa</button></div>`).join('') : '<p class="sub">Nessuna alternativa trovata.</p>';
        $('#ymAlt').querySelectorAll('[data-ymp]').forEach(b => b.onclick = () => save(ls[+b.dataset.ymp].ytm.vid));
      } catch (e) { $('#ymAlt').innerHTML = `<p class="sub">${esc(e.message)}</p>`; }
    };
    closeOutside(d); d.showModal();
  }

  // Sezione live "Su YouTube Music (ascolta subito)" dentro la pagina Cerca (#/cerca)
  async function search(v, n, q) {
    if (!ytmOk()) return;
    let r; try { r = await dlApi('/api/ytm/cerca?q=' + encodeURIComponent(v)); } catch { return; }
    const box = $('#ytmRes'); if (!box || q.value.trim() !== v || stale(n)) return;
    const so = (r.songs || []).slice(0, 8), al = (r.albums || []).slice(0, 8), pl = (r.playlists || []).slice(0, 8);
    if (!so.length && !al.length && !pl.length) return;
    const canDl = !!access().download;
    box.innerHTML = `${so.length ? `<div class="hsec"><h2>YouTube Music · ascolta subito</h2><a class="hsec-more" href="#/ytm">Apri YouTube Music</a></div>
      <div class="catlist">${so.map((t, i) => `<div class="catrow">
        <span class="catart">${imgTag(t.coverArt, 96, sid())}<button class="catprev" data-yp="${i}" aria-label="Ascolta ${esc(t.title)}">${ic('play', true)}</button></span>
        <span class="grow"><b>${esc(t.title)}${t.inLib ? ' <span class="tag ok">in libreria</span>' : ''}</b>
          <small>${esc(t.artist)}${t.album ? ' · ' + esc(t.album) : ''}${t.duration ? ' · ' + fmt(t.duration) : ''}</small></span>
        ${canDl && !t.inLib ? `<button class="btn sm" data-ys="${i}" title="Salva nella libreria del server">${ic('down')}<span>Salva</span></button>` : ''}
      </div>`).join('')}</div>` : ''}
      ${al.length ? `<div class="hsec"><h2>Album su YouTube Music</h2></div><div class="lcards shelfish">${al.map(a => `<a class="lcard" href="#/ytm/album/${encodeURIComponent(a.id)}">
        <span class="lcover">${a.coverUrl ? `<img src="${esc(ytmUrl(dlSrv(), 'cover', { u: a.coverUrl }))}" alt="" loading="lazy" onerror="this.remove()">` : ic('album')}</span>
        <b>${esc(a.title)}</b><small>${esc(a.artist || 'Album')}</small></a>`).join('')}</div>` : ''}
      ${pl.length ? `<div class="hsec"><h2>Playlist su YouTube Music</h2></div><div class="lcards shelfish">${pl.map(p => `<a class="lcard" href="#/ytm/playlist/${encodeURIComponent(p.id)}">
        <span class="lcover">${p.coverUrl ? `<img src="${esc(ytmUrl(dlSrv(), 'cover', { u: p.coverUrl }))}" alt="" loading="lazy" onerror="this.remove()">` : ic('list')}</span>
        <b>${esc(p.title)}</b><small>${esc(p.sub || 'Playlist')}</small></a>`).join('')}</div>` : ''}`;
    box.querySelectorAll('[data-yp]').forEach(b => b.onclick = () => playList(so, +b.dataset.yp));
    box.querySelectorAll('[data-ys]').forEach(b => b.onclick = () => saveToLib(so[+b.dataset.ys], b));
  }

  // Vista YouTube Music (#/ytm, #/ytm/album/<id>, #/ytm/playlist/<id>, #/ytm/artista/<id>)
  async function vYtm(rest = '') {
    if (!srv()) return noServer();
    if (!ytmOk()) {
      view.innerHTML = '<h1>YouTube Music</h1><div class="empty"><h3>Non disponibile su questo server</h3><p>Aggiorna il server Armony per usare lo streaming diretto YouTube Music.</p></div>';
      return;
    }
    const n = Scene.nav, [kind, id] = rest ? rest.split('/') : ['', ''];
    const s = dlSrv(), cov = u => u ? `<img src="${esc(ytmUrl(s, 'cover', { u }))}" alt="" loading="lazy" onerror="this.remove()">` : ic('album');

    if (kind === 'album' || kind === 'playlist') {
      view.innerHTML = `<div class="sk-page">${SK.row.repeat(8)}</div>`;
      const col = await dlApi(`/api/ytm/${kind}/${encodeURIComponent(id)}`);
      if (stale(n)) return;
      const trs = col.tracks || [];
      view.innerHTML = `<div class="phero">
        <div class="phero-art">${cov(col.coverUrl)}</div>
        <div class="phero-info"><span class="phero-kind">YOUTUBE MUSIC · ${kind === 'album' ? 'ALBUM' : 'PLAYLIST'}</span>
          <h1 class="phero-title${String(col.title || '').length > 26 ? ' long' : ''}">${esc(col.title)}</h1>
          <p class="phero-meta">${esc(col.sub || '')}${trs.length ? ` · ${trs.length} brani` : ''}</p></div></div>
        <div class="actionbar">
          ${trs.length ? `<button class="ab-play" id="ymPlayAll" aria-label="Riproduci">${ic('play', true)}</button>` : ''}
          ${kind === 'playlist' ? `<button class="btn" id="ymFollow">${ic('plus')} Segui e sincronizza</button>` : ''}
          <a class="btn" href="#/ytm">Torna a YouTube Music</a>
        </div>
        <div class="catlist" id="ymTrList">${trs.map((t, i) => `<div class="catrow">
          <span class="mono-num" style="width:26px;text-align:right;color:var(--muted);font-size:.82rem">${String(i + 1).padStart(2, '0')}</span>
          <span class="catart">${imgTag(t.coverArt, 96, sid())}<button class="catprev" data-yp="${i}" aria-label="Ascolta ${esc(t.title)}">${ic('play', true)}</button></span>
          <span class="grow"><b>${esc(t.title)}${t.inLib ? ' <span class="tag ok">in libreria</span>' : ''}</b><small>${esc(t.artist)}${t.duration ? ' · ' + fmt(t.duration) : ''}</small></span>
          ${access().download && !t.inLib ? `<button class="btn sm" data-ys="${i}">${ic('down')}<span>Salva</span></button>` : ''}
        </div>`).join('') || '<div class="empty">Nessun brano trovato.</div>'}</div>`;
      $('#ymPlayAll')?.addEventListener('click', () => playList(trs, 0));
      $('#ymTrList').querySelectorAll('[data-yp]').forEach(b => b.onclick = () => playList(trs, +b.dataset.yp));
      $('#ymTrList').querySelectorAll('[data-ys]').forEach(b => b.onclick = () => saveToLib(trs[+b.dataset.ys], b));
      $('#ymTrList').addEventListener('contextmenu', e => {
        const row = e.target.closest('.catrow'); if (!row) return;
        const idx = +row.querySelector('[data-yp]')?.dataset.yp;
        const t = trs[idx]; if (!t) return;
        e.preventDefault();
        ctxMenu([e.clientX, e.clientY], [
          ['play', 'Riproduci subito', () => playList(trs, idx)],
          access().download && !t.inLib ? ['down', 'Salva nella libreria del server', () => saveToLib(t)] : null,
          ['repeat', 'Versione sbagliata? (cambia video)', () => matchDialog(t)],
        ].filter(Boolean), `<b>${esc(t.title)}</b><small>${esc(t.artist || '')}</small>`);
      });
      $('#ymFollow')?.addEventListener('click', async e => {
        e.currentTarget.disabled = true;
        try {
          const r = await dlApi('/api/ytm/seguite', { method: 'POST', body: JSON.stringify({ id, mode: 'stream', auto_sync: true }) });
          toast(`Playlist «${r.name}» aggiunta alle tue fonti sincronizzate.`);
          location.hash = '#/fonti/' + encodeURIComponent(r.id);
        } catch (err) { e.currentTarget.disabled = false; toast(err.message); }
      });
      return;
    }

    if (kind === 'artista') {
      view.innerHTML = `<div class="sk-page">${SK.row.repeat(8)}</div>`;
      const ar = await dlApi(`/api/ytm/artista/${encodeURIComponent(id)}`);
      if (stale(n)) return;
      view.innerHTML = `<div class="phero">
        <div class="phero-art" style="border-radius:50%">${cov(ar.coverUrl)}</div>
        <div class="phero-info"><span class="phero-kind">YOUTUBE MUSIC · ARTISTA</span>
          <h1 class="phero-title${String(ar.name || '').length > 26 ? ' long' : ''}">${esc(ar.name)}</h1>
          ${ar.desc ? `<p class="phero-desc">${esc(ar.desc.slice(0, 260))}</p>` : ''}</div></div>
        ${ar.songs?.length ? `<h2>Popolari</h2><div class="catlist" id="ymArS">${ar.songs.map((t, i) => `<div class="catrow">
          <span class="catart">${imgTag(t.coverArt, 96, sid())}<button class="catprev" data-yp="${i}">${ic('play', true)}</button></span>
          <span class="grow"><b>${esc(t.title)}</b><small>${esc(t.album || ar.name)}${t.duration ? ' · ' + fmt(t.duration) : ''}</small></span>
          ${access().download && !t.inLib ? `<button class="btn sm" data-ys="${i}">${ic('down')}<span>Salva</span></button>` : ''}
        </div>`).join('')}</div>` : ''}
        ${ar.albums?.length ? `<h2>Discografia</h2><div class="lcards">${ar.albums.map(a => `<a class="lcard" href="#/ytm/album/${encodeURIComponent(a.id)}">
          <span class="lcover">${cov(a.coverUrl)}</span><b>${esc(a.title)}</b><small>${esc(a.artist || '')}</small></a>`).join('')}</div>` : ''}`;
      $('#ymArS')?.querySelectorAll('[data-yp]').forEach(b => b.onclick = () => playList(ar.songs, +b.dataset.yp));
      $('#ymArS')?.querySelectorAll('[data-ys]').forEach(b => b.onclick = () => saveToLib(ar.songs[+b.dataset.ys], b));
      return;
    }

    // Home + Ricerca YouTube Music
    view.innerHTML = UI.head({
      title: 'YouTube Music',
      sub: 'Sfoglia e ascolta in streaming diretto da YouTube Music sulla stessa utenza e coda, oppure salva i brani nella libreria del server.',
      actions: `<a class="btn sm" href="#/impostazioni/connessioni">${ic('sliders')} Connessioni</a>`
    }) + `<label class="hsearch" style="margin-bottom:var(--s5)">${ic('search')}<input type="search" id="ymQ" placeholder="Cerca brani, album, artisti o playlist su YouTube Music…" autocomplete="off"></label>
      <div id="ymBody"><div class="sk-page">${SK.row.repeat(5)}</div></div>`;
    const body = $('#ymBody'), q = $('#ymQ');
    const loadHome = async () => {
      try {
        const h = await dlApi('/api/ytm/home');
        if (stale(n) || q.value.trim().length >= 2) return;
        body.innerHTML = (h.shelves || []).map(sh => `<h2>${esc(sh.title)}</h2><div class="lcards shelfish">${sh.items.map((it, i) => {
          const href = it.kind === 'album' ? `#/ytm/album/${encodeURIComponent(it.id)}`
            : it.kind === 'playlist' ? `#/ytm/playlist/${encodeURIComponent(it.id)}`
            : it.kind === 'artist' ? `#/ytm/artista/${encodeURIComponent(it.id)}` : '';
          return href ? `<a class="lcard${it.kind === 'artist' ? ' round' : ''}" href="${href}"><span class="lcover">${cov(it.coverUrl)}</span><b>${esc(it.title || it.name)}</b><small>${esc(it.artist || it.sub || '')}</small></a>`
            : `<button class="lcard" data-yplay="${esc(it.ytm?.vid || '')}" data-yt="${esc(it.title)}" data-ya="${esc(it.artist || '')}"><span class="lcover">${cov(it.coverUrl)}</span><b>${esc(it.title)}</b><small>${esc(it.artist || '')}</small></button>`;
        }).join('')}</div>`).join('') || '<div class="empty">Usa la barra qui sopra per cercare su YouTube Music.</div>';
        body.querySelectorAll('[data-yplay]').forEach(b => b.onclick = () => playList([{ id: 'ytm:' + b.dataset.yplay, ytm: { vid: b.dataset.yplay }, title: b.dataset.yt, artist: b.dataset.ya }], 0));
      } catch (e) { body.innerHTML = `<div class="empty"><p>${esc(e.message)}</p></div>`; }
    };
    let tm;
    q.oninput = () => {
      clearTimeout(tm);
      const v = q.value.trim();
      if (v.length < 2) return loadHome();
      tm = setTimeout(async () => {
        body.innerHTML = `<div class="sk-page">${SK.row.repeat(6)}</div>`;
        try {
          const r = await dlApi('/api/ytm/cerca?q=' + encodeURIComponent(v));
          if (stale(n) || q.value.trim() !== v) return;
          const so = r.songs || [], al = r.albums || [], ar = r.artists || [], pl = r.playlists || [];
          body.innerHTML = `${so.length ? `<h2>Brani</h2><div class="catlist" id="ymSr">${so.map((t, i) => `<div class="catrow">
              <span class="catart">${imgTag(t.coverArt, 96, sid())}<button class="catprev" data-yp="${i}">${ic('play', true)}</button></span>
              <span class="grow"><b>${esc(t.title)}${t.inLib ? ' <span class="tag ok">in libreria</span>' : ''}</b><small>${esc(t.artist)}${t.album ? ' · ' + esc(t.album) : ''}${t.duration ? ' · ' + fmt(t.duration) : ''}</small></span>
              ${access().download && !t.inLib ? `<button class="btn sm" data-ys="${i}">${ic('down')}<span>Salva</span></button>` : ''}
            </div>`).join('')}</div>` : ''}
            ${ar.length ? `<h2>Artisti</h2><div class="lcards shelfish">${ar.map(a => `<a class="lcard round" href="#/ytm/artista/${encodeURIComponent(a.id)}"><span class="lcover">${cov(a.coverUrl)}</span><b>${esc(a.name)}</b><small>${esc(a.sub || 'Artista')}</small></a>`).join('')}</div>` : ''}
            ${al.length ? `<h2>Album</h2><div class="lcards shelfish">${al.map(a => `<a class="lcard" href="#/ytm/album/${encodeURIComponent(a.id)}"><span class="lcover">${cov(a.coverUrl)}</span><b>${esc(a.title)}</b><small>${esc(a.artist || '')}</small></a>`).join('')}</div>` : ''}
            ${pl.length ? `<h2>Playlist</h2><div class="lcards shelfish">${pl.map(p => `<a class="lcard" href="#/ytm/playlist/${encodeURIComponent(p.id)}"><span class="lcover">${cov(p.coverUrl)}</span><b>${esc(p.title)}</b><small>${esc(p.sub || '')}</small></a>`).join('')}</div>` : ''}`;
          $('#ymSr')?.querySelectorAll('[data-yp]').forEach(b => b.onclick = () => playList(so, +b.dataset.yp));
          $('#ymSr')?.querySelectorAll('[data-ys]').forEach(b => b.onclick = () => saveToLib(so[+b.dataset.ys], b));
        } catch (e) { body.innerHTML = `<div class="empty"><p>${esc(e.message)}</p></div>`; }
      }, 280);
    };
    loadHome();
  }

  function externalTrackTable(tracks, spotify, canDownload) {
    if (!tracks.length) return '<div class="empty">Playlist vuota.</div>';
    const number = new Intl.NumberFormat('it-IT');
    const compact = new Intl.NumberFormat('it-IT', { notation: 'compact', maximumFractionDigits: 1 });
    return `<table id="exList" class="ext-tracks${canDownload ? ' can-download' : ''}" aria-label="Brani della playlist">
      <thead><tr><th scope="col" class="ext-pos">#</th><th scope="col">Brano</th><th scope="col" class="ext-album">Album</th>${spotify ? '<th scope="col" class="ext-count">Stream Spotify</th>' : ''}<th scope="col" class="ext-duration">Durata</th><th scope="col" class="ext-source">Fonte</th><th scope="col" class="ext-actions"><span class="visually-hidden">Azioni</span></th></tr></thead>
      <tbody>${tracks.map((t, i) => {
        const title = esc(t.title), artist = esc(t.artist || ''), duration = t.duration ? fmt(t.duration) : '';
        const source = t.navId ? 'In libreria' : t.fed ? 'In rete' : t.ytm?.vid ? 'YouTube Music' : 'Da abbinare';
        const global = Number.isSafeInteger(t.spotifyStreams), personal = Number.isSafeInteger(t.spotifyListens);
        const streams = global ? number.format(t.spotifyStreams) : personal ? `${number.format(t.spotifyListens)} tuoi` : '—';
        const listening = personal ? `${number.format(t.spotifyListens)} ascolti tuoi` : '';
        const countLabel = spotify ? (global ? `${streams} stream Spotify` : listening) : '';
        const mobileStreams = spotify ? (global ? `${compact.format(t.spotifyStreams)} stream` : listening) : '';
        const art = t.coverArt ? imgTag(t.coverArt, 80, sid()) : /^https:\/\//i.test(t.coverUrl || '') ? `<img src="${esc(t.coverUrl)}" alt="" loading="lazy" onerror="this.remove()">` : '';
        return `<tr data-ext-index="${i}"><td class="ext-pos">${i + 1}</td>
          <th scope="row" class="ext-track"><button class="ext-track-play" type="button" data-ep="${i}" aria-label="Riproduci ${title}${artist ? ` · ${artist}` : ''}"${countLabel ? ` aria-describedby="ext-count-${i}"` : ''}>
            <span class="ext-cover">${ic('album')}${art}<span>${ic('play', true)}</span></span>
            <span class="ext-track-text"><b title="${title}">${title}</b><small><span class="ext-track-artist">${artist}<span class="ext-track-detail">${duration ? ` · ${duration}` : ''}</span></span>${mobileStreams ? `<span class="ext-track-streams" aria-hidden="true" title="${countLabel}">${mobileStreams}</span>` : ''}</small></span>
            ${countLabel ? `<span id="ext-count-${i}" class="visually-hidden">${countLabel}</span>` : ''}
          </button></th>
          <td class="ext-album" title="${esc(t.album || '')}">${esc(t.album || '—')}</td>
          ${spotify ? `<td class="ext-count"${!global && personal ? ' title="Ascolti personali dallo storico Spotify importato"' : ''}>${streams}</td>` : ''}
          <td class="ext-duration">${duration || '—'}</td><td class="ext-source">${source}</td>
          <td class="ext-actions"><div>${canDownload && !t.navId && t.downloadKey ? `<button class="icon-btn" type="button" data-ed="${i}" aria-label="Scarica ${title} sul server" title="Scarica sul server">${ic('down')}</button>` : ''}${!t.navId ? `<button class="icon-btn" type="button" data-em="${i}" aria-label="Cambia versione di ${title}" title="Cambia versione">${ic('repeat')}</button>` : ''}</div></td>
        </tr>`;
      }).join('')}</tbody></table>`;
  }

  // Vista Playlist Esterne sincronizzate (Spotify + YouTube Music) (#/fonti, #/fonti/<eid>)
  async function vFonti(eid = '', feedback = '') {
    if (!srv()) return noServer();
    if (!spOk()) {
      view.innerHTML = '<h1>Spotify e YouTube</h1><div class="empty"><h3>Non disponibile su questo server</h3><p>Aggiorna il server Armony per sincronizzare playlist Spotify e YouTube Music.</p></div>';
      return;
    }
    const n = Scene.nav;
    if (eid) {
      const endpoint = '/api/ext/playlists/' + encodeURIComponent(eid);
      if (!feedback) view.innerHTML = `<div class="sk-page">${SK.row.repeat(8)}</div>`;
      const pl = await dlApi(endpoint);
      if (stale(n)) return;
      const trs = pl.tracks || [], miss = Math.max(0, pl.total - pl.in_lib);
      const canDownload = !!access().download, spotify = pl.svc === 'spotify', desktop = pl.ext_id.startsWith('desk:');
      view.innerHTML = `<section class="ext-playlist" aria-labelledby="extTitle"><div class="st-head ext-head">
        <div class="phero-art">${ic('list')}${pl.cover ? `<img src="${esc(pl.cover)}" alt="" onerror="this.remove()">` : ''}</div>
        <div class="phero-info"><span class="phero-kind">${spotify ? 'Spotify' : 'YouTube Music'} · ${desktop ? 'Account' : pl.auto_sync ? 'Sync automatica' : 'Importata'}</span>
          <h1 id="extTitle" class="phero-title${String(pl.name || '').length > 26 ? ' long' : ''}">${esc(pl.name)}</h1>
          ${pl.desc ? `<p class="phero-desc">${esc(pl.desc)}</p>` : ''}
          <p class="phero-meta"><b>${pl.total} brani</b> · ${pl.in_lib} in libreria${miss ? ` · ${miss} mancanti sul server` : ''}${pl.last_sync ? ' · aggiornata ' + ago(pl.last_sync * 1000) : ''}</p>
        </div></div>
        <div class="st-toolbar ext-toolbar">
          ${trs.length ? `<button class="btn sm primary" type="button" id="exPlay">${ic('play', true)} Riproduci</button>` : ''}
          ${!pl.ext_id.startsWith('zip:') ? `<button class="btn sm" type="button" id="exSync">${ic('repeat')} Sincronizza ora</button>` : ''}
          ${canDownload && miss > 0 ? `<button class="btn sm" type="button" id="exDl" aria-label="Scarica ${miss} brani mancanti sul server">${ic('down')} Scarica ${miss} mancanti</button>` : ''}
          <button class="icon-btn" type="button" id="exDel" aria-label="Rimuovi la playlist" title="Rimuovi la playlist">${ic('trash')}</button>
        </div>
        <p id="exStatus" class="ext-status" role="status" aria-atomic="true">${esc(feedback)}</p>
        ${externalTrackTable(trs, spotify, canDownload)}</section>`;
      const status = $('#exStatus'), list = $('#exList');
      const enqueue = async (t, btn) => {
        if (t && !t.downloadKey) return;
        if (btn) btn.disabled = true;
        status.textContent = t ? `Accodo «${t.title}»…` : 'Accodo i brani mancanti…';
        try {
          const r = await dlApi(endpoint + '/scarica', { method: 'POST', ...(t ? { body: JSON.stringify({ track_key: t.downloadKey }) } : {}) });
          status.textContent = r.queued === 1 ? 'Un brano aggiunto alla coda del server.'
            : r.queued ? `${r.queued} brani aggiunti alla coda del server.` : 'I brani richiesti sono già in coda o in libreria.';
        } catch (err) { status.textContent = err.message || 'Impossibile accodare il download.'; }
        finally { if (btn) btn.disabled = false; }
      };
      $('#exPlay')?.addEventListener('click', () => playList(trs, 0));
      list?.addEventListener('click', e => {
        const btn = e.target.closest('button'); if (!btn) return;
        if ('ep' in btn.dataset) playList(trs, +btn.dataset.ep);
        if ('em' in btn.dataset) matchDialog(trs[+btn.dataset.em]);
        if ('ed' in btn.dataset) enqueue(trs[+btn.dataset.ed], btn);
      });
      list?.addEventListener('contextmenu', e => {
        const row = e.target.closest('[data-ext-index]'); if (!row) return;
        const idx = +row.dataset.extIndex;
        const t = trs[idx]; if (!t) return;
        e.preventDefault();
        ctxMenu([e.clientX, e.clientY], [
          ['play', 'Riproduci subito', () => playList(trs, idx)],
          canDownload && !t.navId && t.downloadKey ? ['down', 'Scarica sul server', () => enqueue(t)] : null,
          !t.navId ? ['repeat', 'Versione sbagliata? (cambia video)', () => matchDialog(t)] : null,
        ].filter(Boolean), `<b>${esc(t.title)}</b><small>${esc(t.artist || '')}</small>`);
      });
      $('#exSync')?.addEventListener('click', async e => {
        const btn = e.currentTarget;
        if (desktop && !window.ARMONY_DESKTOP?.syncPlaylist) {
          status.textContent = 'Per sincronizzare questa playlist, aprila nell’app Armony Desktop aggiornata.';
          return;
        }
        const hadFocus = document.activeElement === btn;
        btn.disabled = true;
        status.textContent = 'Sincronizzo questa playlist…';
        try {
          if (desktop) {
            const s = dlSrv();
            await window.ARMONY_DESKTOP.syncPlaylist(eid, pl.ext_id.slice(5), { serverUrl: s ? absUrl(s.url) : location.origin, token: s?.session || '' });
          } else await dlApi(endpoint + '/sync', { method: 'POST' });
          emit('playlists');
          if (stale(n)) return;
          try { await vFonti(eid, 'Playlist sincronizzata.'); }
          catch { status.textContent = 'Playlist sincronizzata. Riaprila per aggiornare la vista.'; }
        } catch (err) { status.textContent = err.message || 'Sincronizzazione non riuscita.'; }
        finally {
          btn.disabled = false;
          if (!stale(n) && hadFocus && document.activeElement === document.body) $('#exSync')?.focus({ preventScroll: true });
        }
      });
      $('#exDl')?.addEventListener('click', e => enqueue(null, e.currentTarget));
      $('#exDel')?.addEventListener('click', async () => {
        if (!confirm(`Rimuovere la playlist «${pl.name}» dalle fonti sincronizzate?`)) return;
        await dlApi(endpoint, { method: 'DELETE' });
        emit('playlists');
        toast('Playlist rimossa.'); location.hash = '#/libreria/playlist';
      });
      return;
    }

    view.innerHTML = UI.head({
      title: 'Spotify & YouTube',
      actions: `<a class="btn sm" href="#/ytm">${ic('ytm')} Esplora YTM</a><a class="btn sm primary" href="#/impostazioni/connessioni">${ic('plus')} Collega o importa</a>`
    }) + `<div id="extBox"><div class="sk-page">${SK.row.repeat(4)}</div></div>`;
    await renderExtList($('#extBox'), n, { hideTopActions: true });
  }

  async function renderExtList(box, n, opts = {}) {
    if (!box) return;
    if (!spOk()) { box.innerHTML = '<div class="empty">Aggiorna il server per usare le playlist esterne Spotify e YouTube Music.</div>'; return; }
    try {
      const r = await dlApi('/api/ext/playlists');
      if (stale(n) || !box.isConnected) return;
      const pls = r.playlists || [];
      const topActs = opts.hideTopActions ? '' : `<div class="row" style="margin-bottom:var(--s4)"><a class="btn sm primary" href="#/impostazioni/connessioni">${ic('plus')} Importa da Spotify o YouTube</a><a class="btn sm" href="#/ytm">${ic('ytm')} Sfoglia YouTube Music</a></div>`;
      box.innerHTML = topActs
        + (pls.length ? `<div class="lcards">${pls.map(p => `<a class="lcard" href="#/fonti/${encodeURIComponent(p.id)}">
          <span class="lcover">${p.cover ? `<img src="${esc(p.cover)}" alt="" loading="lazy" onerror="this.remove()">` : ic(p.svc === 'spotify' ? 'list' : 'ytm')}</span>
          <b>${esc(p.name)}</b>
          <small>${p.svc === 'spotify' ? 'Spotify' : 'YouTube Music'} · ${p.in_lib}/${p.total} in libreria${p.auto_sync ? ' · auto-sync' : ''}</small>
        </a>`).join('')}</div>`
        : '<div class="empty"><h3>Nessuna playlist Spotify o YouTube ancora collegata</h3><p>Carica <code>my_spotify_data.zip</code>, incolla un link di una playlist Spotify o YouTube, oppure collega il tuo account in Impostazioni → Connessioni.</p></div>');
    } catch (e) { box.innerHTML = `<div class="empty"><p>${esc(e.message)}</p></div>`; }
  }

  // Ritorno OAuth legacy disattivato: la sincronizzazione account passa dal ponte App Desktop Armony (window.ARMONY_DESKTOP)
  async function handleOAuthReturn() {}

  // Pannello Impostazioni → YouTube e Spotify (Browser: Link pubblico + Catalogo aperto + ZIP · Account via App Desktop)
  async function renderConnections(box) {
    if (!box) return;
    box.innerHTML = '<p class="sub">Caricamento stato connessioni…</p>';
    const [ytAcc, spBr] = await Promise.all([
      ytmOk() ? dlApi('/api/ytm/account').catch(() => null) : null,
      spOk() ? dlApi('/api/spotify/bridge/status').catch(() => null) : null
    ]);
    if (!box.isConnected) return;
    const isDesk = !!window.ARMONY_DESKTOP;
    box.innerHTML = `
      <div class="conn-grid">
        <section class="conn-card">
          <div class="conn-head">
            <div><span class="mono-label">Link pubblici &amp; Sync</span><h3>Spotify</h3></div>
            <span class="tag${spBr?.collegato ? ' ok' : ''}">${spBr?.collegato ? esc(spBr.name) : 'Link pubblici attivi'}</span>
          </div>

          <div class="conn-row">
            <b>1. Sincronizza da link pubblico Spotify</b>
            <small>Incolla qualsiasi playlist o album pubblico Spotify: i brani già su Navidrome partono dal tuo server, i mancanti in streaming YouTube Music (auto-sync ogni 12 ore).</small>
            <div class="conn-form">
              <input type="url" id="spLinkUrl" placeholder="https://open.spotify.com/playlist/…">
              <select id="spLinkMode"><option value="stream">Streaming</option><option value="download">Scarica</option></select>
              <button class="btn sm primary" id="spLinkBtn">${ic('plus')} Aggiungi</button>
            </div>
            <label class="check" style="margin-top:2px"><input type="checkbox" id="spLinkAuto" checked><span>Mantieni sincronizzata automaticamente ogni giorno</span></label>
          </div>

          <div class="conn-row">
            <div class="conn-row-split">
              <div class="conn-txt">
                <b>2. Account Spotify (playlist private e «Brani che ti piacciono»)</b>
                ${spBr?.collegato
                  ? `<small>Collegato tramite App Desktop come <b>${esc(spBr.name)}</b>${spBr.last_sync ? ` · ultimo sync ${ago(spBr.last_sync * 1000)}` : ''} (${spBr.playlists || 0} playlist).</small>`
                  : isDesk
                    ? `<small>Accedi nella finestra integrata dell'App Desktop Armony: sincronizza l'account sul server per tutti i tuoi dispositivi (1 account Spotify per utente, zero Client ID).</small>`
                    : `<small>Per collegare il tuo account Spotify senza Client ID e sincronizzare playlist private e «Brani che ti piacciono» su tutti i dispositivi, accedi dall'<b>App Desktop Armony</b>.</small>`}
              </div>
              <div class="row">
                ${spBr?.collegato
                  ? `${isDesk ? '<button class="btn sm primary" id="spDeskSync">Sincronizza ora</button>' : ''}<button class="btn sm danger" id="spBrDel">Scollega</button>`
                  : isDesk
                    ? `<button class="btn sm primary" id="spDeskLogin">${ic('user')} Accedi con Spotify</button>`
                    : `<a class="btn sm" href="#/impostazioni/info">${ic('down')} Scarica App Desktop</a>`}
              </div>
            </div>
            <div id="spDeskProg" class="small" style="color:var(--muted)"></div>
          </div>

          <details class="conn-more">
            <summary>3. Importa archivio completo <code>my_spotify_data.zip</code> (anche storico ascolti)</summary>
            <div class="stack" style="margin-top:10px">
              <small style="color:var(--muted)">Da <code>spotify.com/account/privacy</code>: importa preferiti, tutte le playlist e lo storico ascolti nelle Statistiche senza doppioni.</small>
              <div class="row">
                <select id="spZipMode" style="width:auto"><option value="stream">Streaming immediato</option><option value="download">Scarica sul server</option></select>
                <input type="file" id="spZipFile" accept=".zip,.json" hidden>
                <button class="btn sm" id="spZipBtn">${ic('up')} Scegli file .zip</button>
              </div>
              <div id="spZipOut" class="small" style="color:var(--muted)"></div>
            </div>
          </details>
        </section>

        <section class="conn-card">
          <div class="conn-head">
            <div><span class="mono-label">Catalogo aperto &amp; Streaming</span><h3>YouTube Music</h3></div>
            <span class="tag${ytAcc?.collegato ? ' ok' : ''}">${ytAcc?.collegato ? esc(ytAcc.name || 'Collegato') : 'Catalogo aperto'}</span>
          </div>

          <div class="conn-row">
            <b>1. Segui playlist da link pubblico YouTube / YTM</b>
            <small>Ascolto diretto in streaming sulla tua utenza (cache ${ytAcc?.cache_mb || 2048} MB, compatibile con «Dove suona» e TV di casa).</small>
            <div class="conn-form">
              <input type="url" id="ytmPlUrl" placeholder="https://music.youtube.com/playlist?list=…">
              <button class="btn sm primary" id="ytmPlAdd">${ic('plus')} Segui</button>
            </div>
          </div>

          <div class="conn-row">
            <div class="conn-row-split">
              <div class="conn-txt">
                <b>2. Account YouTube Music (playlist private, cronologia e 256k Max)</b>
                ${ytAcc?.collegato
                  ? `<small>Collegato come <b>${esc(ytAcc.name || 'Account Google')}</b> · sincronizzato su tutti i tuoi dispositivi.</small>`
                  : isDesk
                    ? `<small>Accedi nella finestra integrata dell'App Desktop Armony: sincronizza l'account sul server per tutti i tuoi dispositivi (zero configurazione).</small>`
                    : `<small>Il catalogo aperto e lo streaming funzionano già qui senza login. Per collegare il tuo account personale (playlist private e 256k Max) su tutti i dispositivi, accedi dall'<b>App Desktop Armony</b>.</small>`}
              </div>
              <div class="row">
                ${ytAcc?.collegato
                  ? `<button class="btn sm primary" id="ytmMyLib">Importa le mie playlist YTM</button><button class="btn sm danger" id="ytmDisc">Scollega</button>`
                  : isDesk
                    ? `<button class="btn sm primary" id="ytmDeskLogin">${ic('ytm')} Accedi con YouTube Music</button>`
                    : `<a class="btn sm" href="#/impostazioni/info">${ic('down')} Scarica App Desktop</a>`}
              </div>
            </div>
            ${ytAcc?.collegato && ytAcc.mode === 'cookie' ? `<label class="check"><input type="checkbox" id="ytmHist" ${ytAcc.sync_history ? 'checked' : ''}><span>Sincronizza cronologia ascolti su YouTube Music</span></label>` : ''}
            <div id="ytmLibRes"></div>
            <div id="ytmDeskProg" class="small" style="color:var(--muted)"></div>
          </div>

          <div class="conn-row" style="padding-bottom:0">
            <div class="row">
              <a class="btn sm" href="#/ytm">${ic('ytm')} Sfoglia YouTube Music</a>
              <a class="btn sm" href="#/fonti">${ic('list')} Playlist sincronizzate</a>
            </div>
          </div>
        </section>
      </div>`;

    // Wire Spotify Link & ZIP & Bridge
    $('#spLinkBtn')?.addEventListener('click', async e => {
      const u = $('#spLinkUrl').value.trim(); if (!u) return;
      e.currentTarget.disabled = true;
      try {
        const r = await dlApi('/api/spotify/link', { method: 'POST', body: JSON.stringify({ url: u, mode: $('#spLinkMode').value, auto_sync: $('#spLinkAuto').checked }) });
        emit('playlists');
        toast(`Playlist «${r.name}» (${r.total} brani) aggiunta alla libreria.`); $('#spLinkUrl').value = '';
        location.hash = '#/fonti/' + encodeURIComponent(r.id);
      } catch (err) { toast(err.message); }
      e.currentTarget.disabled = false;
    });
    const deskCtx = () => { const s = dlSrv(); return { serverUrl: s ? absUrl(s.url) : location.origin, token: s?.session || '' }; };
    $('#spBrDel')?.addEventListener('click', async () => {
      await dlApi('/api/spotify/bridge', { method: 'DELETE' });
      if (window.ARMONY_DESKTOP?.logout) await window.ARMONY_DESKTOP.logout('spotify').catch(() => {});
      toast('Account Spotify scollegato.'); renderConnections(box);
    });
    const runSpDesk = async (action, btn) => {
      if (btn) btn.disabled = true;
      const prog = $('#spDeskProg');
      const off = window.ARMONY_DESKTOP?.onProgress?.(m => { if (prog) prog.textContent = m; });
      try {
        const res = await window.ARMONY_DESKTOP[action]('spotify', deskCtx());
        emit('playlists');
        toast(`Spotify sincronizzato: ${res?.synced || 0} playlist aggiunte alla libreria!`);
        renderConnections(box);
      } catch (e) {
        if (prog) prog.textContent = e.message || 'Operazione annullata.';
        toast(e.message || 'Accesso annullato.');
        if (btn) btn.disabled = false;
      } finally { off?.(); }
    };
    $('#spDeskLogin')?.addEventListener('click', e => runSpDesk('login', e.currentTarget));
    $('#spDeskSync')?.addEventListener('click', e => runSpDesk('sync', e.currentTarget));

    $('#spZipBtn')?.addEventListener('click', () => $('#spZipFile').click());
    $('#spZipFile')?.addEventListener('change', async e => {
      const file = e.target.files?.[0]; if (!file) return;
      const out = $('#spZipOut'); out.textContent = 'Elaboro l\'archivio Spotify sul server…';
      const fd = new FormData(); fd.append('file', file); fd.append('mode', $('#spZipMode').value);
      try {
        const s = dlSrv();
        const r = await fetch(absUrl(s.url) + '/api/spotify/zip', { method: 'POST', headers: { 'X-Token': s.session }, body: fd });
        const j = await r.json();
        if (!r.ok) throw new Error(j.error || `Errore ${r.status}`);
        out.innerHTML = `Importate <b>${j.playlists.length} playlist</b> (${j.liked} preferiti, ${j.albums} album, ${j.artists} artisti)` +
          (j.history_added ? ` e <b>${j.history_added} ascolti storici</b> nelle Statistiche` : '') +
          (j.queued ? ` · ${j.queued} brani messi in download` : '') + '. <a href="#/fonti">Apri le playlist →</a>';
        emit('playlists');
        toast('Archivio Spotify importato!');
      } catch (err) { out.textContent = err.message; toast(err.message); }
      e.target.value = '';
    });

    // Wire YouTube Music
    $('#ytmDeskLogin')?.addEventListener('click', async e => {
      const btn = e.currentTarget; btn.disabled = true;
      const prog = $('#ytmDeskProg');
      const off = window.ARMONY_DESKTOP?.onProgress?.(m => { if (prog) prog.textContent = m; });
      try {
        const res = await window.ARMONY_DESKTOP.login('ytm', deskCtx());
        toast(`YouTube Music collegato come ${res?.name || 'account Google'}!`);
        renderConnections(box);
      } catch (err) {
        if (prog) prog.textContent = err.message || 'Accesso annullato.';
        toast(err.message || 'Accesso annullato.');
        btn.disabled = false;
      } finally { off?.(); }
    });
    $('#ytmDisc')?.addEventListener('click', async () => {
      await dlApi('/api/ytm/account', { method: 'DELETE' });
      if (window.ARMONY_DESKTOP?.logout) await window.ARMONY_DESKTOP.logout('ytm').catch(() => {});
      toast('Account YouTube Music scollegato.'); renderConnections(box);
    });
    $('#ytmHist')?.addEventListener('change', e => dlApi('/api/ytm/account', { method: 'POST', body: JSON.stringify({ sync_history: e.target.checked }) }).catch(err => toast(err.message)));
    $('#ytmPlAdd')?.addEventListener('click', async e => {
      const u = $('#ytmPlUrl').value.trim(); if (!u) return;
      e.currentTarget.disabled = true;
      try {
        const r = await dlApi('/api/ytm/seguite', { method: 'POST', body: JSON.stringify({ url: u, mode: 'stream', auto_sync: true }) });
        toast(`Playlist «${r.name}» (${r.count} brani) sincronizzata.`); $('#ytmPlUrl').value = '';
        location.hash = '#/fonti/' + encodeURIComponent(r.id);
      } catch (err) { toast(err.message); }
      e.currentTarget.disabled = false;
    });
    $('#ytmMyLib')?.addEventListener('click', async () => {
      const out = $('#ytmLibRes'); out.innerHTML = '<p class="sub">Leggo le tue playlist YouTube Music…</p>';
      try {
        const r = await dlApi('/api/ytm/account/libreria');
        out.innerHTML = (r.playlists || []).map((p, i) => `<div class="list-item" style="cursor:default">
          <span class="grow"><b>${esc(p.title)}</b><small>${esc(p.sub || '')}</small></span>
          <button class="btn sm" data-yimp="${i}">Sincronizza</button></div>`).join('') || '<p class="sub">Nessuna playlist trovata.</p>';
        out.querySelectorAll('[data-yimp]').forEach(b => b.onclick = async () => {
          const p = r.playlists[+b.dataset.yimp]; b.disabled = true;
          try { const res = await dlApi('/api/ytm/seguite', { method: 'POST', body: JSON.stringify({ id: p.id, name: p.title, mode: 'stream', auto_sync: true }) }); toast(`«${res.name}» (${res.count} brani) importata.`); }
          catch (err) { b.disabled = false; toast(err.message); }
        });
      } catch (err) { out.innerHTML = `<p class="sub">${esc(err.message)}</p>`; }
    });
  }

  return { ytmOk, spOk, track, playList, prefetchNext, saveToLib, matchDialog, search, vYtm, vFonti, renderExtList, renderConnections, handleOAuthReturn };
})();
