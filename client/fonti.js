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
        else if (it.ytm?.vid || String(it.id || '').startsWith('ytm:')) q.push(track(it));
      }
      const newIdx = Math.max(0, q.findIndex(x => x.id === first.id));
      setQueue(q, newIdx);
    } catch (e) { toast(e.message || 'Impossibile avviare il brano.'); }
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
          <h1 class="phero-title">${esc(col.title)}</h1>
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
          <h1 class="phero-title">${esc(ar.name)}</h1>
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
    view.innerHTML = `<div class="lhead"><h1>YouTube Music</h1><a class="btn sm" href="#/impostazioni/connessioni">${ic('sliders')} Connessioni</a></div>
      <p class="sub">Sfoglia e ascolta in streaming diretto da YouTube Music sulla stessa utenza e coda (compatibile con «Dove suona», TV di casa ed equalizzatore), oppure salva i brani nella libreria del server.</p>
      <div class="setsearch" style="max-width:640px;margin-bottom:var(--s5)">${ic('search')}<input type="search" id="ymQ" placeholder="Cerca brani, album, artisti o playlist su YouTube Music…" autocomplete="off"></div>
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

  // Vista Playlist Esterne sincronizzate (Spotify + YouTube Music) (#/fonti, #/fonti/<eid>)
  async function vFonti(eid = '') {
    if (!srv()) return noServer();
    if (!spOk()) {
      view.innerHTML = '<h1>Spotify e YouTube</h1><div class="empty"><h3>Non disponibile su questo server</h3><p>Aggiorna il server Armony per sincronizzare playlist Spotify e YouTube Music.</p></div>';
      return;
    }
    const n = Scene.nav;
    if (eid) {
      view.innerHTML = `<div class="sk-page">${SK.row.repeat(8)}</div>`;
      const pl = await dlApi('/api/ext/playlists/' + encodeURIComponent(eid));
      if (stale(n)) return;
      const trs = pl.tracks || [], miss = Math.max(0, pl.total - pl.in_lib);
      view.innerHTML = `<div class="phero">
        <div class="phero-art">${pl.cover ? `<img src="${esc(pl.cover)}" alt="" onerror="this.remove()">` : ic('list')}</div>
        <div class="phero-info"><span class="phero-kind">${pl.svc === 'spotify' ? 'SPOTIFY' : 'YOUTUBE MUSIC'} · ${pl.auto_sync ? 'SYNC AUTOMATICA' : 'IMPORTATA'}</span>
          <h1 class="phero-title">${esc(pl.name)}</h1>
          ${pl.desc ? `<p class="phero-desc">${esc(pl.desc)}</p>` : ''}
          <p class="phero-meta">${pl.total} brani · ${pl.in_lib} in libreria Navidrome · ${miss} in streaming YouTube Music${pl.last_sync ? ' · aggiornata ' + ago(pl.last_sync * 1000) : ''}</p>
        </div></div>
        <div class="actionbar">
          ${trs.length ? `<button class="ab-play" id="exPlay" aria-label="Riproduci">${ic('play', true)}</button>` : ''}
          ${pl.auto_sync || !pl.ext_id.startsWith('zip:') ? `<button class="btn" id="exSync">${ic('repeat')} Sincronizza ora</button>` : ''}
          ${access().download && miss > 0 ? `<button class="btn" id="exDl">${ic('down')} Scarica ${miss} mancanti sul server</button>` : ''}
          <button class="btn danger" id="exDel">${ic('trash')} Rimuovi</button>
        </div>
        <div class="catlist" id="exList">${trs.map((t, i) => `<div class="catrow">
          <span class="mono-num" style="width:26px;text-align:right;color:var(--muted);font-size:.82rem">${String(i + 1).padStart(2, '0')}</span>
          <span class="catart">${t.coverArt ? imgTag(t.coverArt, 80, sid()) : ic('album')}<button class="catprev" data-ep="${i}" aria-label="Ascolta ${esc(t.title)}">${ic('play', true)}</button></span>
          <span class="grow"><b>${esc(t.title)} ${t.navId ? '<span class="tag ok">libreria</span>' : '<span class="tag">streaming YTM</span>'}</b>
            <small>${esc(t.artist)}${t.album ? ' · ' + esc(t.album) : ''}${t.duration ? ' · ' + fmt(t.duration) : ''}</small></span>
          ${!t.navId ? `<button class="icon-btn" data-em="${i}" title="Versione sbagliata?">${ic('repeat')}</button>` : ''}
        </div>`).join('') || '<div class="empty">Playlist vuota.</div>'}</div>`;
      $('#exPlay')?.addEventListener('click', () => playList(trs, 0));
      $('#exList').querySelectorAll('[data-ep]').forEach(b => b.onclick = () => playList(trs, +b.dataset.ep));
      $('#exList').querySelectorAll('[data-em]').forEach(b => b.onclick = () => matchDialog(trs[+b.dataset.em]));
      $('#exSync')?.addEventListener('click', async e => {
        e.currentTarget.disabled = true;
        try { await dlApi(`/api/ext/playlists/${encodeURIComponent(eid)}/sync`, { method: 'POST' }); toast('Playlist sincronizzata.'); vFonti(eid); }
        catch (err) { e.currentTarget.disabled = false; toast(err.message); }
      });
      $('#exDl')?.addEventListener('click', async e => {
        e.currentTarget.disabled = true;
        try { const r = await dlApi(`/api/ext/playlists/${encodeURIComponent(eid)}/scarica`, { method: 'POST' }); toast(`${r.queued} brani messi in coda per il download su Navidrome.`); }
        catch (err) { e.currentTarget.disabled = false; toast(err.message); }
      });
      $('#exDel')?.addEventListener('click', async () => {
        if (!confirm(`Rimuovere la playlist «${pl.name}» dalle fonti sincronizzate?`)) return;
        await dlApi(`/api/ext/playlists/${encodeURIComponent(eid)}`, { method: 'DELETE' });
        toast('Playlist rimossa.'); location.hash = '#/libreria/fonti';
      });
      return;
    }

    view.innerHTML = `<div class="lhead"><h1>Spotify & YouTube</h1><div class="row"><a class="btn sm" href="#/ytm">${ic('ytm')} Esplora YTM</a><a class="btn sm primary" href="#/impostazioni/connessioni">${ic('plus')} Collega o importa</a></div></div><div id="extBox"><div class="sk-page">${SK.row.repeat(4)}</div></div>`;
    await renderExtList($('#extBox'), n);
  }

  async function renderExtList(box, n) {
    if (!box) return;
    if (!spOk()) { box.innerHTML = '<div class="empty">Aggiorna il server per usare le playlist esterne Spotify e YouTube Music.</div>'; return; }
    try {
      const r = await dlApi('/api/ext/playlists');
      if (stale(n) || !box.isConnected) return;
      const pls = r.playlists || [];
      box.innerHTML = `<div class="row" style="margin-bottom:var(--s4)"><a class="btn sm primary" href="#/impostazioni/connessioni">${ic('plus')} Importa da Spotify o YouTube</a><a class="btn sm" href="#/ytm">${ic('ytm')} Sfoglia YouTube Music</a></div>`
        + (pls.length ? `<div class="lcards">${pls.map(p => `<a class="lcard" href="#/fonti/${encodeURIComponent(p.id)}">
          <span class="lcover">${p.cover ? `<img src="${esc(p.cover)}" alt="" loading="lazy" onerror="this.remove()">` : ic(p.svc === 'spotify' ? 'list' : 'ytm')}</span>
          <b>${esc(p.name)}</b>
          <small>${p.svc === 'spotify' ? 'Spotify' : 'YouTube Music'} · ${p.in_lib}/${p.total} in libreria${p.auto_sync ? ' · auto-sync' : ''}</small>
        </a>`).join('')}</div>`
        : '<div class="empty"><h3>Nessuna playlist Spotify o YouTube ancora collegata</h3><p>Carica <code>my_spotify_data.zip</code>, incolla un link di una playlist Spotify o YouTube, oppure collega il tuo account in Impostazioni → Connessioni.</p></div>');
    } catch (e) { box.innerHTML = `<div class="empty"><p>${esc(e.message)}</p></div>`; }
  }

  // OAuth PKCE Spotify: apre vera finestra popup di login Spotify (fallback redirect se popup bloccato)
  async function startSpotifyOAuth(clientId, onDone) {
    const buf = new Uint8Array(32); crypto.getRandomValues(buf);
    const b64u = a => btoa(String.fromCharCode(...a)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    const verifier = b64u(buf);
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
    const challenge = b64u(digest);
    const redirect = location.origin + location.pathname;
    localStorage.setItem('armony:sp_pkce', JSON.stringify({ verifier, redirect, at: Date.now() }));
    const u = new URL('https://accounts.spotify.com/authorize');
    u.search = new URLSearchParams({
      response_type: 'code', client_id: clientId, redirect_uri: redirect,
      scope: 'user-library-read playlist-read-private playlist-read-collaborative',
      code_challenge_method: 'S256', code_challenge: challenge, state: 'sp_pkce'
    });
    const pop = window.open(u.toString(), 'armony_sp_oauth', 'width=520,height=720,noopener=no');
    if (!pop) { location.href = u.toString(); return; }
    const onMsg = async ev => {
      if (ev.origin !== location.origin || ev.data?.type !== 'armony:sp_oauth') return;
      window.removeEventListener('message', onMsg);
      localStorage.removeItem('armony:sp_pkce');
      if (ev.data.error) return toast('Accesso Spotify annullato: ' + ev.data.error);
      try {
        const r = await dlApi('/api/spotify/oauth/token', { method: 'POST', body: JSON.stringify({ code: ev.data.code, verifier, redirect_uri: redirect }) });
        toast(`Account Spotify «${r.name}» collegato!`);
        onDone?.();
      } catch (e) { toast('Collegamento Spotify fallito: ' + e.message); }
    };
    window.addEventListener('message', onMsg);
  }

  async function handleOAuthReturn() {
    const qs = new URLSearchParams(location.search);
    if (qs.get('state') !== 'sp_pkce') return;
    const code = qs.get('code'), err = qs.get('error');
    if (window.opener && window.opener !== window) {
      try { window.opener.postMessage({ type: 'armony:sp_oauth', code, error: err }, location.origin); window.close(); return; } catch {}
    }
    if (!code) return;
    const saved = JSON.parse(localStorage.getItem('armony:sp_pkce') || 'null');
    localStorage.removeItem('armony:sp_pkce');
    history.replaceState(null, '', location.pathname + '#/impostazioni/catalogo');
    if (!saved) return;
    try {
      const r = await dlApi('/api/spotify/oauth/token', { method: 'POST', body: JSON.stringify({ code, verifier: saved.verifier, redirect_uri: saved.redirect }) });
      toast(`Account Spotify «${r.name}» collegato!`);
    } catch (e) { toast('Collegamento Spotify fallito: ' + e.message); }
  }

  // Finestra di accesso guidata Spotify (configurazione Client ID 1-step se manca + finestra login OAuth)
  function openSpotifyLoginDialog(spInfo, onDone) {
    if (spInfo?.available && spInfo.client_id) return startSpotifyOAuth(spInfo.client_id, onDone);
    const redir = location.origin + location.pathname;
    const d = $('#dlg'); d.className = 'sheet';
    d.innerHTML = `<div class="head"><b>Accedi con Spotify</b></div>
      <div class="stack" style="padding:0 16px 16px">
        <p class="small" style="color:var(--muted);margin:0">Per aprire la finestra di login ufficiale Spotify su questo server serve solo il <b>Client ID</b> di un'app gratuita Spotify (nessun segreto richiesto, si imposta una volta sola).</p>
        <div class="panel stack" style="gap:8px">
          <div class="small"><b>1.</b> Apri <a href="https://developer.spotify.com/dashboard" target="_blank" rel="noopener">developer.spotify.com/dashboard</a> → <i>Create app</i></div>
          <div class="small"><b>2.</b> Incolla questo <b>Redirect URI</b> esatto nelle impostazioni dell'app Spotify:</div>
          <div class="row" style="gap:6px"><input type="text" id="spRedir" value="${esc(redir)}" readonly style="flex:1;font-family:var(--mono);font-size:12px"><button type="button" class="btn sm" id="spCopyR">Copia</button></div>
          <div class="small"><b>3.</b> Copia il <b>Client ID</b> e incollalo qui:</div>
          ${spInfo?.can_config
            ? `<div class="row" style="gap:8px"><input type="text" id="spCidIn" placeholder="es. 4a9f1c2e8b…" style="flex:1;font-family:var(--mono)"><button type="button" class="btn primary sm" id="spCidSave">Salva e apri login Spotify</button></div>`
            : '<p class="small" style="color:var(--muted);margin:0">Chiedi all\'amministratore del server di inserire il Client ID qui (oppure usa la sincronizzazione da link pubblico senza login).</p>'}
        </div>
      </div>`;
    $('#spCopyR')?.addEventListener('click', () => { navigator.clipboard?.writeText(redir); toast('Redirect URI copiato.'); });
    $('#spCidSave')?.addEventListener('click', async e => {
      const cid = ($('#spCidIn').value || '').trim(); if (!cid) return;
      e.currentTarget.disabled = true;
      try {
        const r = await dlApi('/api/spotify/oauth/config', { method: 'PUT', body: JSON.stringify({ client_id: cid }) });
        d.close();
        if (r.client_id) startSpotifyOAuth(r.client_id, onDone);
      } catch (err) { e.currentTarget.disabled = false; toast(err.message); }
    });
    closeOutside(d); d.showModal();
  }

  // Finestra di accesso YouTube Music (Tab 1: Login Google google.com/device · Tab 2: Finestra browser music.youtube.com)
  function openYtmLoginDialog(ytAcc, onDone) {
    const SIGNIN_URL = 'https://accounts.google.com/ServiceLogin?service=youtube&passive=true&continue=https%3A%2F%2Fwww.youtube.com%2Fsignin%3Faction_handle_signin%3Dtrue%26app%3Ddesktop%26next%3Dhttps%253A%252F%252Fmusic.youtube.com%252F';
    let pollT = null;
    const stopPoll = () => { clearInterval(pollT); pollT = null; };
    const d = $('#dlg'); d.className = 'sheet';
    const renderTab = mode => {
      stopPoll();
      d.innerHTML = `<div class="head"><b>Accedi con YouTube Music</b></div>
        <div class="stack" style="padding:0 16px 16px">
          <div class="row" style="gap:6px">
            <button type="button" class="btn sm${mode === 'google' ? ' primary' : ''}" data-ytm-tab="google">Finestra login Google</button>
            <button type="button" class="btn sm${mode === 'browser' ? ' primary' : ''}" data-ytm-tab="browser">Accesso browser (256k Max)</button>
          </div>
          ${mode === 'google' ? `
            ${ytAcc?.oauth_available ? `
              <div id="ytmDevBox" class="panel stack">
                <p class="small" style="color:var(--muted);margin:0">Apre la finestra di accesso Google (<code>google.com/device</code>): inserisci il codice e le tue playlist YouTube Music si sincronizzano subito senza toccare cookie.</p>
                <div class="row"><button type="button" class="btn primary" id="ytmDevGo">Apri finestra di login Google</button></div>
              </div>` : `
              <div class="panel stack" style="gap:8px">
                <p class="small" style="color:var(--muted);margin:0">Per abilitare la finestra di login Google (Device OAuth) una volta per tutti gli utenti del server:</p>
                <div class="small"><b>1.</b> In <a href="https://console.cloud.google.com/apis/credentials" target="_blank" rel="noopener">Google Cloud Console</a> abilita <b>YouTube Data API v3</b> e crea un <b>ID client OAuth</b> di tipo <i>TV e dispositivi a input limitato</i>.</div>
                ${ytAcc?.can_config ? `
                  <input type="text" id="gCidIn" placeholder="Google Client ID (…apps.googleusercontent.com)" style="font-family:var(--mono)">
                  <input type="password" id="gSecIn" placeholder="Google Client Secret" style="font-family:var(--mono)">
                  <div class="row"><button type="button" class="btn primary sm" id="gOauthSave">Salva e avvia login Google</button></div>` : '<p class="small" style="color:var(--muted);margin:0">Chiedi all\'amministratore di inserire le credenziali Google OAuth, oppure usa «Accesso browser» qui accanto.</p>'}
              </div>`}
          ` : `
            <div class="panel stack" style="gap:10px">
              <p class="small" style="color:var(--muted);margin:0">Sblocca playlist private, cronologia YouTube Music e qualità Max 256k senza creare app su Google Cloud. I cookie sono cifrati sul server solo per il tuo utente.</p>
              <div class="row"><button type="button" class="btn primary sm" id="ytmOpenWin">1. Apri finestra login YouTube Music</button></div>
              <p class="small" style="color:var(--muted);margin:0"><b>2.</b> Dopo il login nella finestra aperta, apri Strumenti sviluppatore (F12) → Rete → tasto destro su una richiesta di <code>music.youtube.com</code> → <b>Copia come cURL</b> e incolla qui:</p>
              <textarea id="ytmCkIn" rows="3" placeholder="Incolla qui il comando cURL oppure Cookie: SAPISID=…"></textarea>
              <div class="row"><button type="button" class="btn primary sm" id="ytmCkSave">Collega account</button></div>
            </div>`}
        </div>`;

      d.querySelectorAll('[data-ytm-tab]').forEach(b => b.onclick = () => renderTab(b.dataset.ytmTab));
      $('#ytmOpenWin')?.addEventListener('click', () => window.open(SIGNIN_URL, 'armony_ytm_login', 'width=560,height=720'));
      $('#ytmCkSave')?.addEventListener('click', async e => {
        const ck = ($('#ytmCkIn').value || '').trim(); if (!ck) return;
        e.currentTarget.disabled = true;
        try {
          const r = await dlApi('/api/ytm/account', { method: 'POST', body: JSON.stringify({ cookies: ck }) });
          d.close(); toast(`YouTube Music collegato (${r.name}).`); onDone?.();
        } catch (err) { e.currentTarget.disabled = false; toast(err.message); }
      });
      $('#gOauthSave')?.addEventListener('click', async e => {
        const cid = ($('#gCidIn').value || '').trim(), sec = ($('#gSecIn').value || '').trim();
        if (!cid || !sec) return toast('Inserisci sia Client ID che Client Secret.');
        e.currentTarget.disabled = true;
        try {
          await dlApi('/api/ytm/oauth/config', { method: 'PUT', body: JSON.stringify({ client_id: cid, client_secret: sec }) });
          ytAcc = { ...(ytAcc || {}), oauth_available: true };
          renderTab('google');
          $('#ytmDevGo')?.click();
        } catch (err) { e.currentTarget.disabled = false; toast(err.message); }
      });
      $('#ytmDevGo')?.addEventListener('click', async () => {
        const box = $('#ytmDevBox'); box.innerHTML = '<p class="sub">Preparo il codice di accesso Google…</p>';
        try {
          const st = await dlApi('/api/ytm/oauth/start', { method: 'POST' });
          window.open(st.verification_url, 'armony_google_dev', 'width=520,height=680');
          box.innerHTML = `<div class="stack" style="gap:10px;text-align:center">
            <small style="color:var(--muted)">Inserisci questo codice nella finestra Google appena aperta:</small>
            <div style="font:800 1.8rem/1.1 var(--mono);letter-spacing:.14em;padding:12px;border-radius:var(--r-m);background:var(--bg);border:1px solid var(--accent)">${esc(st.user_code)}</div>
            <div class="row" style="justify-content:center">
              <button type="button" class="btn sm" id="ytmCopyCode">Copia codice</button>
              <a class="btn sm primary" href="${esc(st.verification_url)}" target="_blank" rel="noopener">Riapri google.com/device</a>
            </div>
            <small id="ytmPollSt" style="color:var(--muted)">In attesa della tua conferma su Google…</small>
          </div>`;
          $('#ytmCopyCode').onclick = () => { navigator.clipboard?.writeText(st.user_code); toast('Codice copiato.'); };
          pollT = setInterval(async () => {
            try {
              const p = await dlApi('/api/ytm/oauth/poll', { method: 'POST', body: JSON.stringify({ device_code: st.device_code }) });
              if (p.status === 'ok') {
                stopPoll(); d.close();
                toast(`Account YouTube Music «${p.name}» collegato!`);
                onDone?.();
              }
            } catch (err) {
              stopPoll();
              if ($('#ytmPollSt')) $('#ytmPollSt').textContent = err.message;
            }
          }, Math.max(5, st.interval || 5) * 1000);
        } catch (err) { box.innerHTML = `<p class="sub">${esc(err.message)}</p>`; }
      });
    };
    renderTab(ytAcc?.oauth_available ? 'google' : 'google');
    d.addEventListener('close', stopPoll, { once: true });
    closeOutside(d); d.showModal();
  }

  // Pannello Impostazioni → YouTube Music e Spotify (Account Login PRIMO, Link Pubblico SECONDO, ZIP compatto TERZO)
  async function renderConnections(box) {
    if (!box) return;
    box.innerHTML = '<p class="sub">Caricamento stato connessioni…</p>';
    const [ytAcc, spInfo] = await Promise.all([
      ytmOk() ? dlApi('/api/ytm/account').catch(() => null) : null,
      spOk() ? dlApi('/api/spotify/oauth/info').catch(() => null) : null
    ]);
    if (!box.isConnected) return;
    box.innerHTML = `
      <div class="conn-grid">
        <section class="conn-card">
          <div class="conn-head">
            <div><span class="mono-label">Account &amp; Sync</span><h3>Spotify</h3></div>
            <span class="tag${spInfo?.collegato ? ' ok' : ''}">${spInfo?.collegato ? esc(spInfo.name) : 'Non collegato'}</span>
          </div>

          <div class="conn-blk">
            <b>1. Accedi col tuo account Spotify</b>
            <small>Apre la finestra ufficiale di login Spotify per sincronizzare playlist private e «Brani che ti piacciono».</small>
            ${spInfo?.collegato
              ? `<div class="row"><button class="btn sm primary" id="spOauthLib">Scegli playlist da sincronizzare</button><button class="btn sm danger" id="spOauthDel">Scollega</button></div><div id="spOauthRes"></div>`
              : `<div class="row"><button class="btn primary" id="spOauthGo">${ic('user')} Accedi con Spotify</button>${spInfo?.can_config && !spInfo?.available ? '<button class="btn sm" id="spOauthCfg">Configura Client ID</button>' : ''}</div>`}
          </div>

          <div class="conn-blk">
            <b>2. Sincronizza da link pubblico (senza login)</b>
            <small>Incolla qualsiasi playlist o album pubblico Spotify: si aggiorna in automatico ogni giorno.</small>
            <div class="row" style="gap:6px">
              <input type="url" id="spLinkUrl" style="flex:1;min-width:160px" placeholder="https://open.spotify.com/playlist/…">
              <select id="spLinkMode" style="width:auto"><option value="stream">Streaming</option><option value="download">Scarica</option></select>
              <button class="btn sm primary" id="spLinkBtn">${ic('plus')} Aggiungi</button>
            </div>
            <label class="check" style="margin-top:2px"><input type="checkbox" id="spLinkAuto" checked><span>Auto-sync giornaliera</span></label>
          </div>

          <details class="conn-more">
            <summary>3. Importa archivio completo <code>my_spotify_data.zip</code> (anche storico ascolti)</summary>
            <div class="stack" style="margin-top:8px">
              <small style="color:var(--muted)">Da <code>spotify.com/account/privacy</code>: importa preferiti, tutte le playlist e lo storico ascolti nelle Statistiche senza duplicati.</small>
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
            <div><span class="mono-label">Catalogo &amp; Streaming</span><h3>YouTube Music</h3></div>
            <span class="tag${ytAcc?.collegato ? ' ok' : ''}">${ytAcc?.collegato ? esc(ytAcc.name || 'Collegato') : 'Catalogo aperto'}</span>
          </div>

          <div class="conn-blk">
            <b>1. Accedi col tuo account YouTube Music</b>
            <small>Apre la finestra di accesso Google / YouTube Music per importare le tue playlist personali e i Mi piace.</small>
            ${ytAcc?.collegato
              ? `<div class="row"><button class="btn sm primary" id="ytmMyLib">Importa le mie playlist YTM</button><button class="btn sm danger" id="ytmDisc">Scollega</button></div>
                 ${ytAcc.mode === 'cookie' ? `<label class="check"><input type="checkbox" id="ytmHist" ${ytAcc.sync_history ? 'checked' : ''}><span>Sincronizza cronologia ascolti su YouTube Music</span></label>` : ''}
                 <div id="ytmLibRes"></div>`
              : `<div class="row"><button class="btn primary" id="ytmLoginBtn">${ic('ytm')} Accedi con YouTube Music</button></div>`}
          </div>

          <div class="conn-blk">
            <b>2. Segui playlist da link pubblico</b>
            <small>Incolla il link di una playlist YouTube o YouTube Music (compatibile con «Dove suona» e TV di casa, cache ${ytAcc?.cache_mb || 2048} MB).</small>
            <div class="row" style="gap:6px">
              <input type="url" id="ytmPlUrl" style="flex:1;min-width:160px" placeholder="https://music.youtube.com/playlist?list=…">
              <button class="btn sm primary" id="ytmPlAdd">${ic('plus')} Segui</button>
            </div>
          </div>

          <div class="row" style="margin-top:auto;padding-top:6px">
            <a class="btn sm" href="#/ytm">${ic('ytm')} Sfoglia YouTube Music</a>
            <a class="btn sm" href="#/fonti">${ic('list')} Playlist sincronizzate</a>
          </div>
        </section>
      </div>`;

    // Wire Spotify
    $('#spOauthGo')?.addEventListener('click', () => openSpotifyLoginDialog(spInfo, () => renderConnections(box)));
    $('#spOauthCfg')?.addEventListener('click', () => openSpotifyLoginDialog({ ...spInfo, available: false }, () => renderConnections(box)));
    $('#spOauthDel')?.addEventListener('click', async () => { await dlApi('/api/spotify/oauth', { method: 'DELETE' }); toast('Spotify scollegato.'); renderConnections(box); });
    $('#spOauthLib')?.addEventListener('click', async () => {
      const out = $('#spOauthRes'); out.innerHTML = '<p class="sub">Carico le tue playlist Spotify…</p>';
      try {
        const r = await dlApi('/api/spotify/oauth/libreria');
        out.innerHTML = (r.playlists || []).map((p, i) => `<div class="list-item" style="cursor:default">
          <span class="grow"><b>${esc(p.name)}</b><small>${p.count != null ? p.count + ' brani' : 'Preferiti'}</small></span>
          <button class="btn sm" data-spos="${i}">Streaming</button>
          ${access().download ? `<button class="btn sm" data-spod="${i}">Scarica</button>` : ''}</div>`).join('');
        const doSync = async (b, mode) => {
          const p = r.playlists[+b.dataset.spos || +b.dataset.spod]; b.disabled = true;
          try { const res = await dlApi('/api/spotify/oauth/sync', { method: 'POST', body: JSON.stringify({ id: p.id, name: p.name, cover: p.cover, mode }) }); toast(`«${res.name}» sincronizzata (${res.total} brani).`); }
          catch (err) { b.disabled = false; toast(err.message); }
        };
        out.querySelectorAll('[data-spos]').forEach(b => b.onclick = () => doSync(b, 'stream'));
        out.querySelectorAll('[data-spod]').forEach(b => b.onclick = () => doSync(b, 'download'));
      } catch (err) { out.innerHTML = `<p class="sub">${esc(err.message)}</p>`; }
    });

    // Wire Spotify Link & ZIP
    $('#spLinkBtn')?.addEventListener('click', async e => {
      const u = $('#spLinkUrl').value.trim(); if (!u) return;
      e.currentTarget.disabled = true;
      try {
        const r = await dlApi('/api/spotify/link', { method: 'POST', body: JSON.stringify({ url: u, mode: $('#spLinkMode').value, auto_sync: $('#spLinkAuto').checked }) });
        toast(`Playlist «${r.name}» (${r.total} brani) aggiunta.`); $('#spLinkUrl').value = '';
        location.hash = '#/fonti/' + encodeURIComponent(r.id);
      } catch (err) { toast(err.message); }
      e.currentTarget.disabled = false;
    });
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
        toast('Archivio Spotify importato!');
      } catch (err) { out.textContent = err.message; toast(err.message); }
      e.target.value = '';
    });

    // Wire YouTube Music
    $('#ytmLoginBtn')?.addEventListener('click', () => openYtmLoginDialog(ytAcc, () => renderConnections(box)));
    $('#ytmDisc')?.addEventListener('click', async () => { await dlApi('/api/ytm/account', { method: 'DELETE' }); toast('Account YouTube Music scollegato.'); renderConnections(box); });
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

  return { ytmOk, spOk, track, playList, saveToLib, matchDialog, search, vYtm, vFonti, renderExtList, renderConnections, handleOAuthReturn };
})();
