/* Armony — Power-User UX calibrata su ShadeTube (Fase 4):
 * - Palette: Command Palette (Ctrl+K), 40+ scorciatoie riconfigurabili + overlay ?, Incolla-link ovunque,
 *            Anteprima 20s (tasto P / menu), toast con «Annulla»
 * - Queues:  Multi-Coda nominata (fino a 10 code), scheda «Ascoltati prima» in #/coda, drag-and-drop su sidebar e coda
 * - Filtri:  Sessione Privata, Snooze 30 giorni cross-catalogo, Blocklist brani/artisti, Explicit & filtro musica AI
 *            sincronizzati per utente su /api/filtri e /api/filtri/ai
 */

const Filtri = (() => {
  const SNOOZE_DAYS = 30;
  const DEF = { snoozed: [], blockedTracks: [], blockedArtists: [], explicit: 'allow', aiMode: 'off' };
  let state = { ...DEF };
  let aiSet = new Set();
  let aiMeta = { count: 0, updated: 0, sources: [] };
  let priv = !!store.get('privSess', false);
  let loaded = false, saveT = null;

  const fold = s => (s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
  const firstArtist = s => fold((s || '').split(/[,;&]| feat\.?| ft\.?/i)[0]);
  const capOk = () => !!srv()?.me?.caps?.includes('filtri');

  function matchTrack(entry, t) {
    if (!entry || !t) return false;
    if (entry.id && t.id && entry.id === t.id) return true;
    const et = fold(entry.title), tt = fold(t.title);
    if (!et || et !== tt) return false;
    const ea = firstArtist(entry.artist), ta = firstArtist(t.artist);
    if (!ea || ea !== ta) return false;
    // Regola esatta di ShadeTube Snooze.h: durata entro ±3s se entrambe note
    const ed = +(entry.duration || 0), td = +(t.duration || 0);
    if (ed > 0 && td > 0 && Math.abs(ed - td) > 3) return false;
    return true;
  }

  function prune() {
    const now = Date.now() / 1000;
    const before = state.snoozed.length;
    state.snoozed = state.snoozed.filter(x => (x.until || 0) > now);
    return state.snoozed.length !== before;
  }

  function saveLocal() { store.set('filtri_v1', state); }
  function persist() {
    prune(); saveLocal();
    clearTimeout(saveT);
    if (!capOk() || !srv()?.session) return;
    saveT = setTimeout(() => {
      srvApi(srv(), '/api/filtri', { method: 'PUT', body: JSON.stringify({ data: state }) }).catch(() => {});
    }, 350);
  }

  async function init() {
    const loc = store.get('filtri_v1', null);
    if (loc && typeof loc === 'object') state = { ...DEF, ...loc };
    prune();
    syncPrivChip();
    if (!capOk() || !srv()?.session) return;
    try {
      const r = await srvApi(srv(), '/api/filtri');
      if (r?.data) { state = { ...DEF, ...r.data }; prune(); saveLocal(); }
      aiMeta.count = r?.aiCount || 0; aiMeta.updated = r?.aiUpdated || 0;
      loaded = true;
      if (state.aiMode !== 'off') loadAiList(false);
      paintBadges();
    } catch {}
  }

  async function loadAiList(force = false) {
    if (!capOk() || !srv()?.session) return;
    try {
      const r = await srvApi(srv(), '/api/filtri/ai' + (force ? '?refresh=1' : ''));
      aiSet = new Set(r?.names || []);
      aiMeta = { count: r?.count || aiSet.size, updated: r?.updated || Date.now() / 1000, sources: r?.sources || [] };
      paintBadges();
      if (force) toast(`Lista artisti AI aggiornata (${aiMeta.count.toLocaleString('it-IT')} voci).`);
    } catch (e) { if (force) toast(e.message || 'Aggiornamento lista AI non riuscito.'); }
  }

  function isPrivate() { return priv; }
  function setPrivate(on) {
    priv = !!on;
    store.set('privSess', priv);
    syncPrivChip();
    if (typeof Presence !== 'undefined' && Presence.on?.() && srv()?.session) {
      if (priv) {
        store.set('privPrevShare', Presence.share);
        if (Presence.share) srvApi(srv(), '/api/live/privacy', { method: 'PUT', body: JSON.stringify({ share: false }) }).then(r => { Presence.share = r.share; }).catch(() => {});
      } else if (store.get('privPrevShare', null) === true) {
        store.set('privPrevShare', null);
        srvApi(srv(), '/api/live/privacy', { method: 'PUT', body: JSON.stringify({ share: true }) }).then(r => { Presence.share = r.share; }).catch(() => {});
      }
    }
    toast(priv ? 'Sessione privata attiva: cronologia, statistiche e presenza sospese.' : 'Sessione privata terminata.');
  }
  function syncPrivChip() {
    const el = $('#privChip');
    if (el) el.hidden = !priv;
  }

  function snoozeUntil(t) {
    if (!t) return 0;
    const now = Date.now() / 1000;
    for (const e of state.snoozed) if ((e.until || 0) > now && matchTrack(e, t)) return e.until;
    return 0;
  }
  function snoozeDaysLeft(t) {
    const u = snoozeUntil(t);
    if (!u) return 0;
    return Math.max(1, Math.ceil((u - Date.now() / 1000) / 86400));
  }
  function isSnoozed(t) { return snoozeUntil(t) > 0; }
  function snooze(t, days = SNOOZE_DAYS) {
    if (!t) return;
    const now = Date.now() / 1000;
    state.snoozed = state.snoozed.filter(e => !matchTrack(e, t));
    state.snoozed.unshift({ id: t.id || '', title: t.title || '', artist: t.artist || '', duration: +(t.duration || 0), at: now, until: now + days * 86400 });
    persist(); paintBadges();
    if (sameTrack(currentTrack(), t)) ctlNext();
    Palette.toastUndo(`«${t.title}» in pausa per ${days} giorni.`, () => unsnooze(t));
  }
  function unsnooze(t) {
    state.snoozed = state.snoozed.filter(e => !matchTrack(e, t));
    persist(); paintBadges();
  }

  function isBlockedTrack(t) { return !!t && state.blockedTracks.some(e => matchTrack(e, t)); }
  function isBlockedArtist(t) {
    if (!t) return false;
    const names = (t.artist || '').split(/[,;&]| feat\.?| ft\.?/i).map(fold).filter(Boolean);
    if (!names.length) return false;
    return state.blockedArtists.some(a => names.includes(fold(a.name)));
  }
  function isExplicit(t) {
    if (!t) return false;
    return !!(t.explicit || t.explicitStatus === 'explicit' || /\bexplicit\b/i.test(t.comment || ''));
  }
  function isAiArtist(t) {
    if (!t || !aiSet.size) return false;
    const names = (t.artist || '').split(/[,;&]| feat\.?| ft\.?/i).map(fold).filter(Boolean);
    return names.some(n => aiSet.has(n));
  }

  function shouldSkip(t) {
    if (!t) return false;
    if (isSnoozed(t) || isBlockedTrack(t) || isBlockedArtist(t)) return true;
    if (state.explicit === 'hide' && isExplicit(t)) return true;
    if (state.aiMode === 'hide' && isAiArtist(t)) return true;
    return false;
  }

  function blockTrack(t) {
    if (!t) return;
    if (!isBlockedTrack(t)) state.blockedTracks.unshift({ id: t.id || '', title: t.title || '', artist: t.artist || '', duration: +(t.duration || 0), at: Date.now() / 1000 });
    persist(); paintBadges();
    if (sameTrack(currentTrack(), t)) ctlNext();
    Palette.toastUndo(`«${t.title}» bloccato.`, () => { unblockTrack(t); });
  }
  function unblockTrack(t) {
    state.blockedTracks = state.blockedTracks.filter(e => !matchTrack(e, t));
    persist(); paintBadges();
  }
  function blockArtist(name, id = '') {
    const k = fold(name); if (!k) return;
    if (!state.blockedArtists.some(a => fold(a.name) === k)) state.blockedArtists.unshift({ id, name: name.trim(), at: Date.now() / 1000 });
    persist(); paintBadges();
    if (isBlockedArtist(currentTrack())) ctlNext();
    Palette.toastUndo(`Artista «${name}» bloccato.`, () => { unblockArtist(name); });
  }
  function unblockArtist(name) {
    const k = fold(name);
    state.blockedArtists = state.blockedArtists.filter(a => fold(a.name) !== k);
    persist(); paintBadges();
  }

  function paintBadges() {
    $$('#view .songs[data-l]').forEach(list => {
      const tracks = Lists.get(+list.dataset.l); if (!tracks) return;
      list.querySelectorAll('.song[data-i]').forEach(row => {
        const t = tracks[+row.dataset.i]; if (!t) return;
        const snz = snoozeDaysLeft(t), blk = isBlockedTrack(t) || isBlockedArtist(t);
        const ai = state.aiMode !== 'off' && isAiArtist(t), exp = state.explicit !== 'allow' && isExplicit(t);
        row.classList.toggle('snoozed', snz > 0);
        row.classList.toggle('blocked', blk);
        row.hidden = (state.aiMode === 'hide' && ai) || (state.explicit === 'hide' && exp);
        const b = row.querySelector('.t b'); if (!b) return;
        b.querySelectorAll('.flt-tag').forEach(x => x.remove());
        if (snz > 0) b.insertAdjacentHTML('beforeend', ` <span class="tag snz flt-tag">IN PAUSA · ${snz} GG</span>`);
        if (blk) b.insertAdjacentHTML('beforeend', ` <span class="tag ai flt-tag">BLOCCATO</span>`);
        if (ai && state.aiMode === 'badge') b.insertAdjacentHTML('beforeend', ` <span class="tag ai flt-tag" title="Artista presente nella lista musica AI">AI</span>`);
        if (exp && state.explicit === 'badge') b.insertAdjacentHTML('beforeend', ` <span class="tag exp flt-tag" title="Contenuto esplicito">E</span>`);
      });
    });
  }

  function renderSettings(box) {
    if (!box) return;
    prune();
    const updTxt = aiMeta.updated ? new Date(aiMeta.updated * 1000).toLocaleDateString('it-IT') : 'mai';
    box.innerHTML = `<div class="panel stack">
      <label class="check"><input type="checkbox" id="fltPriv" ${priv ? 'checked' : ''}><span>Sessione privata<small>Sospende cronologia d'ascolto, statistiche, presenza amici e scrobble finché non la disattivi. Compare una pillola nella barra in alto.</small></span></label>
      <div class="grid2">
        <label class="f">Contenuti espliciti<select id="fltExp">
          <option value="allow"${state.explicit === 'allow' ? ' selected' : ''}>Consenti tutti</option>
          <option value="badge"${state.explicit === 'badge' ? ' selected' : ''}>Mostra badge E</option>
          <option value="hide"${state.explicit === 'hide' ? ' selected' : ''}>Nascondi e salta</option>
        </select></label>
        <label class="f">Filtro musica AI (liste community)<select id="fltAi">
          <option value="off"${state.aiMode === 'off' ? ' selected' : ''}>Spento</option>
          <option value="badge"${state.aiMode === 'badge' ? ' selected' : ''}>Mostra badge AI</option>
          <option value="hide"${state.aiMode === 'hide' ? ' selected' : ''}>Nascondi e salta</option>
        </select></label>
      </div>
      <div class="row between"><small style="color:var(--muted)">Liste AI in cache server (CennoxX + loved.music): <b>${(aiMeta.count || aiSet.size).toLocaleString('it-IT')}</b> artisti · agg. ${esc(updTxt)}</small><button class="btn sm" id="fltAiRef" type="button">Aggiorna lista AI</button></div>
    </div>
    <div class="panel stack">
      <h3 style="margin:0">In pausa 30 giorni (${state.snoozed.length})</h3>
      <p class="small" style="color:var(--muted);margin:0">I brani in pausa vengono saltati in riproduzione automatica, radio e shuffle; un clic diretto li riproduce comunque.</p>
      ${state.snoozed.length ? state.snoozed.map((e, i) => `<div class="list-item" style="cursor:default"><span class="grow"><b>${esc(e.title)}</b><small>${esc(e.artist)} · ancora ${Math.max(1, Math.ceil((e.until - Date.now() / 1000) / 86400))} gg</small></span><button class="btn sm" data-usnz="${i}">Riprendi</button></div>`).join('') : '<p class="small" style="color:var(--muted);margin:0">Nessun brano in pausa.</p>'}
    </div>
    <div class="panel stack">
      <h3 style="margin:0">Lista bloccati (${state.blockedTracks.length} brani · ${state.blockedArtists.length} artisti)</h3>
      ${state.blockedArtists.map((a, i) => `<div class="list-item" style="cursor:default"><span class="grow"><b>${esc(a.name)}</b><small>Artista bloccato</small></span><button class="btn sm" data-ubla="${i}">Sblocca</button></div>`).join('')}
      ${state.blockedTracks.map((t, i) => `<div class="list-item" style="cursor:default"><span class="grow"><b>${esc(t.title)}</b><small>${esc(t.artist)} · brano bloccato</small></span><button class="btn sm" data-ublt="${i}">Sblocca</button></div>`).join('')}
      ${!state.blockedArtists.length && !state.blockedTracks.length ? '<p class="small" style="color:var(--muted);margin:0">Nessun brano o artista bloccato. Puoi bloccarli dal menu ⋯ di qualsiasi brano.</p>' : ''}
    </div>`;

    $('#fltPriv').onchange = e => setPrivate(e.target.checked);
    $('#fltExp').onchange = e => { state.explicit = e.target.value; persist(); paintBadges(); };
    $('#fltAi').onchange = async e => {
      state.aiMode = e.target.value; persist();
      if (state.aiMode !== 'off' && !aiSet.size) await loadAiList(false);
      paintBadges();
    };
    $('#fltAiRef').onclick = async () => { await loadAiList(true); renderSettings(box); };
    box.querySelectorAll('[data-usnz]').forEach(b => b.onclick = () => { state.snoozed.splice(+b.dataset.usnz, 1); persist(); paintBadges(); renderSettings(box); });
    box.querySelectorAll('[data-ubla]').forEach(b => b.onclick = () => { state.blockedArtists.splice(+b.dataset.ubla, 1); persist(); paintBadges(); renderSettings(box); });
    box.querySelectorAll('[data-ublt]').forEach(b => b.onclick = () => { state.blockedTracks.splice(+b.dataset.ublt, 1); persist(); paintBadges(); renderSettings(box); });
  }

  return {
    init, isPrivate, setPrivate, syncPrivChip, isSnoozed, snoozeDaysLeft, snooze, unsnooze,
    isBlockedTrack, isBlockedArtist, blockTrack, unblockTrack, blockArtist, unblockArtist,
    isAiArtist, isExplicit, shouldSkip, paintBadges, renderSettings
  };
})();


const Queues = (() => {
  const MAX = 10;
  let data = { active: 0, seq: 2, list: [{ id: 1, name: 'Principale', queue: [], index: -1, pos: 0, shuffle: false, repeat: 'off', ctx: null }] };
  let tab = 'coda'; // 'coda' | 'prima'

  function load() {
    const saved = store.get('queues_v1', null);
    if (saved && Array.isArray(saved.list) && saved.list.length) {
      data = saved;
      data.active = Math.max(0, Math.min(data.list.length - 1, data.active || 0));
    }
    syncFromLive();
  }
  function save() {
    syncFromLive();
    // limita a 400 brani salvati per coda in localStorage
    const slim = {
      active: data.active, seq: data.seq,
      list: data.list.map(q => ({ ...q, queue: (q.queue || []).slice(0, 400) }))
    };
    store.set('queues_v1', slim);
  }
  function syncFromLive() {
    const cur = data.list[data.active]; if (!cur) return;
    cur.queue = S.queue; cur.index = S.index; cur.pos = Math.floor(Engine.time() || 0);
    cur.shuffle = S.shuffle; cur.repeat = S.repeat; cur.ctx = S.ctx;
  }

  function list() { syncFromLive(); return data.list; }
  function activeIndex() { return data.active; }
  function activeName() { return data.list[data.active]?.name || 'Principale'; }

  function switchTo(idx) {
    if (Jam.role === 'guest') return toast('Nella Jam la coda la gestisce l\'host.');
    if (idx < 0 || idx >= data.list.length || idx === data.active) return;
    syncFromLive();
    data.active = idx;
    const q = data.list[idx];
    S.queue = Array.isArray(q.queue) ? q.queue.slice() : [];
    S.index = typeof q.index === 'number' ? Math.min(q.index, S.queue.length - 1) : -1;
    S.shuffle = !!q.shuffle; S.repeat = q.repeat || 'off'; S.ctx = q.ctx || null;
    store.set('shuffle', S.shuffle); store.set('repeat', S.repeat);
    persistQueue(); paintButtons(); save();
    if (S.index >= 0 && S.queue[S.index]) playIndex(S.index, { startAt: q.pos || 0 });
    else { try { Engine.el.pause(); } catch {} updateNowPlaying(); }
    toast(`Coda attiva: «${q.name}».`);
    if (location.hash.startsWith('#/coda')) vQueue();
  }

  async function promptNew() {
    if (data.list.length >= MAX) return toast(`Massimo ${MAX} code. Eliminane una per crearne un'altra.`);
    const name = await ask('Nuova coda', { placeholder: `Coda ${data.seq}`, value: `Coda ${data.seq}`, ok: 'Crea' });
    if (!name) return;
    syncFromLive();
    const id = data.seq++;
    data.list.push({ id, name, queue: [], index: -1, pos: 0, shuffle: false, repeat: 'off', ctx: null });
    save();
    switchTo(data.list.length - 1);
  }

  async function moveUpcoming() {
    if (data.list.length >= MAX) return toast(`Massimo ${MAX} code.`);
    const up = S.queue.slice(S.index + 1);
    if (!up.length) return toast('Non ci sono brani successivi da spostare.');
    const name = await ask('Sposta i prossimi in una nuova coda', { placeholder: `Coda ${data.seq}`, value: `Coda ${data.seq}`, ok: 'Sposta' });
    if (!name) return;
    const prevQ = S.queue.slice();
    S.queue = S.queue.slice(0, S.index + 1);
    persistQueue();
    const id = data.seq++;
    data.list.push({ id, name, queue: up, index: 0, pos: 0, shuffle: false, repeat: 'off', ctx: null });
    const newIdx = data.list.length - 1;
    save();
    if (location.hash.startsWith('#/coda')) vQueue();
    Palette.toastUndo(`${up.length} brani spostati in «${name}».`, () => {
      S.queue = prevQ; persistQueue();
      data.list = data.list.filter(x => x.id !== id); save();
      if (location.hash.startsWith('#/coda')) vQueue();
    }, 'Passa', () => switchTo(newIdx));
  }

  async function rename(idx) {
    const q = data.list[idx]; if (!q) return;
    const name = await ask('Rinomina coda', { value: q.name, ok: 'Salva' });
    if (!name) return;
    q.name = name; save();
    if (location.hash.startsWith('#/coda')) vQueue();
  }

  function remove(idx) {
    if (data.list.length <= 1 || idx < 0 || idx >= data.list.length) return;
    const removed = data.list[idx];
    const wasActive = idx === data.active;
    data.list.splice(idx, 1);
    if (data.active >= data.list.length) data.active = data.list.length - 1;
    else if (idx < data.active) data.active--;
    if (wasActive) {
      const q = data.list[data.active];
      S.queue = q.queue.slice(); S.index = q.index; persistQueue();
      if (S.index >= 0 && S.queue[S.index]) playIndex(S.index, { startAt: q.pos || 0 });
    }
    save();
    if (location.hash.startsWith('#/coda')) vQueue();
    toast(`Coda «${removed.name}» eliminata.`);
  }

  function enhanceQueueView() {
    if (Live.remote() || Jam.role === 'guest') return;
    syncFromLive();
    const h1 = $('#view h1'); if (!h1) return;
    const bar = document.createElement('div');
    bar.className = 'mq-bar';
    bar.innerHTML = data.list.map((q, i) => `<button type="button" class="mq-chip${i === data.active ? ' on' : ''}" data-mqi="${i}"><span>${esc(q.name)}</span><small>${(q.queue || []).length}</small></button>`).join('')
      + `<button type="button" class="btn sm" id="mqNew">${ic('plus')} Nuova coda</button>`
      + (S.queue.length - Math.max(0, S.index + 1) > 0 ? `<button type="button" class="btn sm" id="mqMove">Sposta prossimi</button>` : '')
      + `<button type="button" class="btn sm" id="mqRen" title="Rinomina coda attiva">Rinomina</button>`
      + (data.list.length > 1 ? `<button type="button" class="btn sm danger" id="mqDel" title="Elimina coda attiva">Elimina</button>` : '');
    const tabs = document.createElement('div');
    tabs.className = 'qtabs';
    tabs.innerHTML = `<button type="button" class="btn sm${tab === 'coda' ? ' primary' : ''}" data-qtab="coda">Coda attuale</button>
      <button type="button" class="btn sm${tab === 'prima' ? ' primary' : ''}" data-qtab="prima">Ascoltati prima</button>`;
    h1.insertAdjacentElement('afterend', tabs);
    tabs.insertAdjacentElement('afterend', bar);

    bar.querySelectorAll('[data-mqi]').forEach(b => b.onclick = () => switchTo(+b.dataset.mqi));
    $('#mqNew').onclick = promptNew;
    $('#mqMove')?.addEventListener('click', moveUpcoming);
    $('#mqRen').onclick = () => rename(data.active);
    $('#mqDel')?.addEventListener('click', () => remove(data.active));
    tabs.querySelectorAll('[data-qtab]').forEach(b => b.onclick = () => {
      tab = b.dataset.qtab;
      if (tab === 'coda') vQueue();
      else renderHistoryTab();
    });
    if (tab === 'prima') renderHistoryTab();
    else wireQueueReorder();
  }

  async function renderHistoryTab() {
    const list = $('#view .songs, #view .empty'); if (!list) return;
    const hist = (await Stats.all()).sort((a, b) => (b.ts || 0) - (a.ts || 0)).slice(0, 120);
    const tracks = hist.map(h => ({
      id: h.id, serverId: h.serverId || S.active, title: h.title, artist: h.artist, artistId: h.artistId,
      album: h.album, albumId: h.albumId, coverArt: h.coverArt, duration: h.duration || 0, genre: h.genre || ''
    }));
    const wrap = document.createElement('div');
    wrap.innerHTML = songList(tracks, { empty: 'Nessun brano ascoltato di recente.' });
    $$('#view .qhead').forEach(x => x.remove());
    list.replaceWith(wrap);
    Filtri.paintBadges();
  }

  // Drag-and-drop riordino dentro #/coda con Undo
  function wireQueueReorder() {
    const box = $('#view .songs.q'); if (!box || !matchMedia('(pointer:fine)').matches) return;
    let from = -1;
    box.querySelectorAll('.song[data-i]').forEach(row => {
      row.draggable = true;
      row.ondragstart = e => { from = +row.dataset.i; e.dataTransfer.setData('text/armony-qi', String(from)); e.dataTransfer.effectAllowed = 'move'; };
      row.ondragover = e => { if (from < 0) return; e.preventDefault(); row.classList.add('drag-over'); };
      row.ondragleave = () => row.classList.remove('drag-over');
      row.ondrop = e => {
        row.classList.remove('drag-over');
        const to = +row.dataset.i;
        if (from < 0 || from === to || to < 0 || to >= S.queue.length) return;
        e.preventDefault();
        const snap = S.queue.slice(), snapI = S.index;
        const [item] = S.queue.splice(from, 1);
        S.queue.splice(to, 0, item);
        if (S.index === from) S.index = to;
        else if (from < S.index && to >= S.index) S.index--;
        else if (from > S.index && to <= S.index) S.index++;
        from = -1;
        persistQueue(); emit('queue'); vQueue();
        Palette.toastUndo(`«${item.title}» spostato in coda.`, () => { S.queue = snap; S.index = snapI; persistQueue(); emit('queue'); vQueue(); });
      };
    });
  }

  return { load, save, list, activeIndex, activeName, switchTo, promptNew, moveUpcoming, rename, remove, enhanceQueueView };
})();


const Palette = (() => {
  const RECENT_MAX = 8;
  // Tabella scorciatoie calibrata su ShadeTube (src/app/Shortcuts.cpp)
  const ACTIONS = [
    // Riproduzione
    { id: 'play-pause', label: 'Riproduci / Pausa', cat: 'Riproduzione', def: 'Space', icon: 'play', run: () => ctlToggle() },
    { id: 'next', label: 'Brano successivo', cat: 'Riproduzione', def: 'Ctrl+ArrowRight', icon: 'next', run: () => ctlNext() },
    { id: 'previous', label: 'Brano precedente', cat: 'Riproduzione', def: 'Ctrl+ArrowLeft', icon: 'prev', run: () => ctlPrev() },
    { id: 'seek-fwd', label: 'Avanti di 5 secondi', cat: 'Riproduzione', def: 'ArrowRight', icon: 'chevr', run: () => ctlSeek(playPos() + 5) },
    { id: 'seek-back', label: 'Indietro di 5 secondi', cat: 'Riproduzione', def: 'ArrowLeft', icon: 'chevl', run: () => ctlSeek(playPos() - 5) },
    { id: 'seek-fwd-long', label: 'Avanti di 15 secondi', cat: 'Riproduzione', def: 'Shift+ArrowRight', icon: 'chevr', run: () => ctlSeek(playPos() + 15) },
    { id: 'seek-back-long', label: 'Indietro di 15 secondi', cat: 'Riproduzione', def: 'Shift+ArrowLeft', icon: 'chevl', run: () => ctlSeek(playPos() - 15) },
    { id: 'vol-up', label: 'Alza volume', cat: 'Riproduzione', def: 'ArrowUp', icon: 'vol', run: () => stepVol(0.05) },
    { id: 'vol-down', label: 'Abbassa volume', cat: 'Riproduzione', def: 'ArrowDown', icon: 'vol', run: () => stepVol(-0.05) },
    { id: 'mute', label: 'Muto / Riattiva audio', cat: 'Riproduzione', def: 'M', icon: 'mute', run: () => toggleMute() },
    { id: 'like', label: 'Preferito (brano in corso)', cat: 'Riproduzione', def: 'Ctrl+L', icon: 'heart', run: () => { const t = currentTrack(); if (t) toggleStar(t); } },
    { id: 'shuffle', label: 'Attiva / disattiva Casuale', cat: 'Riproduzione', def: 'S', icon: 'shuffle', run: () => $('#bShuf')?.click() },
    { id: 'repeat', label: 'Cambia modalità Ripeti', cat: 'Riproduzione', def: 'R', icon: 'repeat', run: () => $('#bRep')?.click() },
    { id: 'speed-up', label: 'Aumenta velocità (+0.1×)', cat: 'Riproduzione', def: 'Ctrl+Shift+.', icon: 'speed', run: () => stepSpeed(0.1) },
    { id: 'speed-down', label: 'Riduci velocità (−0.1×)', cat: 'Riproduzione', def: 'Ctrl+Shift+,', icon: 'speed', run: () => stepSpeed(-0.1) },
    { id: 'speed-reset', label: 'Velocità normale (1×)', cat: 'Riproduzione', def: '', icon: 'speed', run: () => setSpeed(1) },
    { id: 'preview', label: 'Anteprima 20s del brano puntato', cat: 'Riproduzione', def: 'P', icon: 'headphones', run: () => Preview.fromPointer() },
    { id: 'eq', label: 'Apri Equalizzatore', cat: 'Riproduzione', def: '', icon: 'sliders', run: () => eqDialog() },
    { id: 'smart-reorder', label: 'Riordino armonico della coda (Camelot + BPM)', cat: 'Riproduzione', def: '', icon: 'sliders', run: () => typeof AudioPro !== 'undefined' && AudioPro.openSmartReorder() },
    { id: 'smart-shuffle', label: 'Smart Shuffle sui tuoi gusti', cat: 'Riproduzione', def: '', icon: 'shuffle', run: () => typeof Gusti !== 'undefined' && Gusti.smartShuffle() },
    { id: 'video-mode', label: 'Attiva / disattiva Video Mode (in riproduzione)', cat: 'Vista', def: 'Ctrl+Shift+V', icon: 'film', run: () => typeof Gusti !== 'undefined' && Gusti.VideoMode.toggle(true) },
    { id: 'radio-builder', label: 'Crea stazione radio su misura', cat: 'Navigazione', def: '', icon: 'radio', run: () => typeof Gusti !== 'undefined' && Gusti.openStationBuilder() },
    { id: 'customize-home', label: 'Personalizza Home', cat: 'Vista', def: '', icon: 'sliders', run: () => { if (location.hash !== '#/home') location.hash = '#/home'; setTimeout(() => typeof Gusti !== 'undefined' && Gusti.openHomeEditor(), 150); } },
    { id: 'sleep', label: 'Imposta Timer spegnimento', cat: 'Riproduzione', def: '', icon: 'timer', run: () => sleepDialog() },
    { id: 'devices', label: 'Dove suona (dispositivi e TV/casse)', cat: 'Riproduzione', def: 'D', icon: 'speaker', run: () => Live.openSheet() },
    { id: 'private', label: 'Attiva / disattiva Sessione privata', cat: 'Riproduzione', def: 'Ctrl+Shift+P', icon: 'shield', run: () => Filtri.setPrivate(!Filtri.isPrivate()) },
    // Navigazione
    { id: 'palette', label: 'Apri Command Palette', cat: 'Navigazione', def: 'Ctrl+K', inText: true, icon: 'search', run: () => open() },
    { id: 'search', label: 'Cerca (o cerca nelle Impostazioni)', cat: 'Navigazione', def: 'Ctrl+F', icon: 'search', run: () => { if (location.hash.startsWith('#/impostazioni') && $('#setQ')) { $('#setQ').focus(); $('#setQ').select(); } else { searchFocus = true; location.hash = '#/cerca'; setTimeout(() => $('#q')?.focus(), 60); } } },
    { id: 'go-back', label: 'Pagina precedente', cat: 'Navigazione', def: 'Alt+ArrowLeft', icon: 'chevl', run: () => history.back() },
    { id: 'go-forward', label: 'Pagina successiva', cat: 'Navigazione', def: 'Alt+ArrowRight', icon: 'chevr', run: () => history.forward() },
    { id: 'go-home', label: 'Vai a Home', cat: 'Navigazione', def: 'Alt+Home', icon: 'home', run: () => location.hash = '#/home' },
    { id: 'go-library', label: 'Vai a Libreria', cat: 'Navigazione', def: 'G', icon: 'lib', run: () => location.hash = '#/libreria' },
    { id: 'go-liked', label: 'Vai a Preferiti', cat: 'Navigazione', def: '', icon: 'heart', run: () => location.hash = '#/preferiti' },
    { id: 'go-queue', label: 'Vai a Coda', cat: 'Navigazione', def: 'Q', icon: 'queue', run: () => location.hash = '#/coda' },
    { id: 'go-radio', label: 'Vai a Radio', cat: 'Navigazione', def: '', icon: 'radio', run: () => location.hash = '#/radio' },
    { id: 'go-jam', label: 'Vai a Jam', cat: 'Navigazione', def: '', icon: 'jam', run: () => location.hash = '#/jam' },
    { id: 'go-stats', label: 'Vai a Statistiche', cat: 'Navigazione', def: '', icon: 'stats', run: () => location.hash = '#/statistiche' },
    { id: 'go-offline', label: 'Vai a Offline', cat: 'Navigazione', def: '', icon: 'offline', run: () => location.hash = '#/offline' },
    { id: 'go-download', label: 'Vai a Scarica', cat: 'Navigazione', def: '', icon: 'down', run: () => location.hash = '#/scarica' },
    { id: 'go-settings', label: 'Apri Impostazioni', cat: 'Navigazione', def: 'Ctrl+,', icon: 'gear', run: () => location.hash = '#/impostazioni' },
    { id: 'new-queue', label: 'Nuova coda nominata', cat: 'Navigazione', def: '', icon: 'plus', run: () => Queues.promptNew() },
    { id: 'sources', label: 'Cambia server / YouTube Music / Spotify', cat: 'Navigazione', def: '', icon: 'ytm', run: () => ctxDialog() },
    // Vista
    { id: 'now-playing', label: 'Schermata In riproduzione', cat: 'Vista', def: 'N', icon: 'music', run: () => location.hash = '#/ora' },
    { id: 'visualizer', label: 'Visualizzatore a tutto schermo (4 modi)', cat: 'Vista', def: 'V', icon: 'pulse', run: () => typeof Viz !== 'undefined' && Viz.toggle() },
    { id: 'lyrics', label: 'Apri Testo', cat: 'Vista', def: 'L', icon: 'lyrics', run: () => $('#bLyr')?.click() },
    { id: 'lyrics-karaoke', label: 'Testo modalità Karaoke', cat: 'Vista', def: 'Shift+L', icon: 'lyrics', run: () => { P.karaoke = !P.karaoke; savePrefs(); location.hash = '#/testo'; } },
    { id: 'lyrics-earlier', label: 'Anticipa testo (−0,25s)', cat: 'Vista', def: 'Ctrl+Shift+ArrowLeft', icon: 'chevl', run: () => nudgeLyr(-0.25) },
    { id: 'lyrics-later', label: 'Ritarda testo (+0,25s)', cat: 'Vista', def: 'Ctrl+Shift+ArrowRight', icon: 'chevr', run: () => nudgeLyr(0.25) },
    { id: 'mini-pip', label: window.ARMONY_DESKTOP ? 'Apri / chiudi Mini-Player Desktop' : 'Mini-player flottante (Document PiP)', cat: 'Vista', def: 'Ctrl+Shift+M', icon: 'film', run: () => window.ARMONY_DESKTOP ? window.ARMONY_DESKTOP.toggleMini() : (typeof MiniPip !== 'undefined' && MiniPip.open('wide')) },
    { id: 'toggle-sidebar', label: 'Comprimi / espandi barra laterale', cat: 'Vista', def: 'Ctrl+B', icon: 'list', run: () => $('#sideFold')?.click() },
    { id: 'sidebar-more', label: 'Mostra / nascondi «Altro» nella sidebar', cat: 'Vista', def: '', icon: 'chev', run: () => navToggle('altro') },
    { id: 'toggle-theme', label: 'Cambia tema Chiaro / Scuro', cat: 'Vista', def: '', icon: 'moon', run: () => $('#themeBtn')?.click() },
    { id: 'compact-list', label: 'Lista compatta / spaziosa', cat: 'Vista', def: '', icon: 'list', run: () => { P.density = P.density === 'compact' ? 'normal' : 'compact'; savePrefs(); if (typeof Temi !== 'undefined') Temi.apply(); toast(P.density === 'compact' ? 'Densità compatta.' : 'Densità normale.'); } },
    { id: 'cheatsheet', label: 'Mostra tutte le scorciatoie (?)', cat: 'Vista', def: '?', icon: 'info', run: () => showCheatsheet() }
  ];

  let custom = store.get('shortcuts_v1', {});
  let elBack = null, elIn = null, elList = null;
  let items = [], sel = 0, searchT = null, searchSeq = 0;
  let hoveredRow = null;

  function bindingOf(id) {
    const a = ACTIONS.find(x => x.id === id);
    if (!a) return '';
    return id in custom ? custom[id] : a.def;
  }

  function normCombo(e) {
    const parts = [];
    if (e.ctrlKey || e.metaKey) parts.push('Ctrl');
    if (e.altKey) parts.push('Alt');
    if (e.shiftKey && e.key.length > 1 && e.key !== 'Shift') parts.push('Shift');
    else if (e.shiftKey && e.key.length === 1 && (e.ctrlKey || e.metaKey || e.altKey || /^[A-Z]$/.test(e.key))) parts.push('Shift');
    let k = e.key;
    if (k === ' ') k = 'Space';
    else if (k.length === 1) k = k.toUpperCase();
    if (['Control', 'Shift', 'Alt', 'Meta'].includes(k)) return '';
    parts.push(k);
    return parts.join('+');
  }

  function prettyCombo(c) {
    if (!c) return '—';
    return c.replace(/ArrowLeft/g, '←').replace(/ArrowRight/g, '→').replace(/ArrowUp/g, '↑').replace(/ArrowDown/g, '↓').replace(/Space/g, 'Spazio');
  }

  function stepVol(d) {
    P.volume = Math.max(0, Math.min(1, +(P.volume + d).toFixed(2)));
    if ($('#vol')) $('#vol').value = Math.round(P.volume * 100);
    savePrefs(); Engine.applyVolume();
    if (typeof Temi !== 'undefined') Temi.Knob.paint(P.volume);
  }
  function toggleMute() {
    P._muted = P._muted ? (P.volume = P._muted, 0) : (P._muted = P.volume || 1, P.volume = 0, P._muted);
    Engine.applyVolume();
    if ($('#vol')) $('#vol').value = Math.round(P.volume * 100);
    if (typeof Temi !== 'undefined') Temi.Knob.paint(P.volume);
  }
  function stepSpeed(d) { setSpeed(Math.max(0.5, Math.min(2, +((P.speed || 1) + d).toFixed(1)))); }
  function setSpeed(v) { P.speed = v; savePrefs(); if (Engine.el) Engine.el.playbackRate = v; toast(`Velocità ${v}×`); }
  function nudgeLyr(d) {
    const t = currentTrack(); if (!t || typeof LyrTools === 'undefined') return;
    const k = LyrTools.keyOf(t);
    const cur = (LyrTools.getOffset?.(k) || 0) + d;
    LyrTools.saveExtra?.(t, { offset: +cur.toFixed(2) });
    toast(`Sincronia testo: ${cur >= 0 ? '+' : ''}${cur.toFixed(2)}s`);
  }

  // Toast con bottone Annulla (e azione opzionale secondaria)
  function toastUndo(msg, onUndo, extraLabel, onExtra) {
    $$('.toast').forEach(t => t.remove());
    const t = document.createElement('div');
    t.className = 'toast'; t.setAttribute('role', 'status');
    t.innerHTML = `<span>${esc(msg)}</span>${onUndo ? '<button type="button" class="toast-undo" data-u="1">Annulla</button>' : ''}${extraLabel && onExtra ? `<button type="button" class="toast-undo" data-u="2">${esc(extraLabel)}</button>` : ''}`;
    t.querySelector('[data-u="1"]')?.addEventListener('click', () => { t.remove(); onUndo(); });
    t.querySelector('[data-u="2"]')?.addEventListener('click', () => { t.remove(); onExtra(); });
    document.body.append(t);
    clearTimeout(toastTimer); toastTimer = setTimeout(() => t.remove(), 5500);
  }

  // ==================== ANTEPRIMA 20s (Preview.h) ====================
  const Preview = (() => {
    let audio = null, bar = null, timer = null, prevWasPlaying = false, prevPos = 0, curKey = '';

    function ensureBar() {
      if (bar) return bar;
      bar = document.createElement('div');
      bar.className = 'prev-bar'; bar.hidden = true;
      bar.innerHTML = `${ic('headphones')}<b id="pvTitle"></b><small id="pvTime">20s</small><button type="button" class="btn sm" id="pvStop">Ferma</button>`;
      document.body.append(bar);
      bar.querySelector('#pvStop').onclick = stop;
      return bar;
    }

    function stop() {
      clearInterval(timer); timer = null;
      if (audio) { try { audio.pause(); audio.src = ''; } catch {} }
      if (bar) bar.hidden = true;
      curKey = '';
      if (prevWasPlaying && !Live.remote() && Jam.role !== 'guest') {
        try { Engine.el.currentTime = prevPos; Engine.el.play().catch(() => {}); } catch {}
      }
      prevWasPlaying = false;
    }

    async function start(t) {
      if (!t) return;
      if (curKey && curKey === key(t)) return stop();
      stop();
      if (!audio) { audio = new Audio(); audio.preload = 'auto'; }
      const url = t.ytm ? ytmUrl(t.ytm) : (t.preview || (srv(t.serverId) ? streamUrl(t) : ''));
      if (!url) return toast('Anteprima non disponibile per questo brano.');
      if (!Live.remote() && Jam.role !== 'guest' && Engine.el && !Engine.el.paused) {
        prevWasPlaying = true; prevPos = Engine.el.currentTime || 0; Engine.el.pause();
      } else prevWasPlaying = false;
      curKey = key(t);
      const b = ensureBar();
      b.querySelector('#pvTitle').textContent = `${t.title} — ${t.artist}`;
      b.hidden = false;
      audio.volume = Math.max(0.2, P.volume ?? 1);
      audio.src = url;
      const startAt = (t.duration || 0) > 50 && !t.preview ? Math.round(t.duration * 0.3) : 0;
      let left = 20;
      b.querySelector('#pvTime').textContent = `${left}s`;
      audio.onloadedmetadata = () => { if (startAt && audio.duration > startAt + 10) try { audio.currentTime = startAt; } catch {} };
      audio.onended = stop;
      audio.play().catch(() => { stop(); toast('Impossibile avviare l\'anteprima.'); });
      timer = setInterval(() => {
        left--;
        if (left <= 0) stop();
        else if (bar) bar.querySelector('#pvTime').textContent = `${left}s`;
      }, 1000);
    }

    function fromPointer() {
      if (curKey) return stop();
      const row = hoveredRow || document.activeElement?.closest?.('.song[data-i]');
      if (!row) return toast('Passa il mouse su un brano e premi P per l\'anteprima di 20s.');
      const list = row.closest('.songs[data-l]');
      const tracks = list ? Lists.get(+list.dataset.l) : null;
      const t = tracks?.[+row.dataset.i];
      if (t) start(t);
    }

    return { start, stop, fromPointer, active: () => !!curKey };
  })();

  // ==================== COMMAND PALETTE (Ctrl+K) ====================
  function ensureDom() {
    if (elBack) return;
    elBack = document.createElement('div');
    elBack.className = 'cp-back'; elBack.hidden = true;
    elBack.innerHTML = `<div class="cp-box" role="dialog" aria-modal="true" aria-label="Command Palette">
      <div class="cp-top">${ic('search')}<input type="search" id="cpIn" placeholder="Cerca brani, comandi, playlist, dispositivi, code…" autocomplete="off" spellcheck="false"><kbd class="cp-k">Esc</kbd></div>
      <div class="cp-list" id="cpList"></div>
      <div class="cp-foot"><span><kbd>↑↓</kbd>sposta</span><span><kbd>Invio</kbd>apri / suona</span><span><kbd>Alt+Invio</kbd>dopo questo</span><span><kbd>Esc</kbd>chiudi</span></div>
    </div>`;
    document.body.append(elBack);
    elIn = $('#cpIn'); elList = $('#cpList');
    elBack.onclick = e => { if (e.target === elBack) close(); };
    elIn.oninput = () => scheduleQuery();
    elIn.onkeydown = e => {
      if (e.key === 'Escape') { e.preventDefault(); close(); }
      else if (e.key === 'ArrowDown') { e.preventDefault(); moveSel(1); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); moveSel(-1); }
      else if (e.key === 'Enter') { e.preventDefault(); runSel(e.altKey); }
    };
  }

  function remember(it) {
    if (!it?.key) return;
    const rec = store.get('cpRecent', []).filter(x => x.key !== it.key);
    rec.unshift({ key: it.key, title: it.title, sub: it.sub, icon: it.icon, kind: it.kind, ref: it.ref });
    store.set('cpRecent', rec.slice(0, RECENT_MAX));
  }

  function score(q, title, sub) {
    if (!q) return 1;
    const t = fold(title), all = fold(title + ' ' + (sub || ''));
    if (t === q) return 120;
    if (t.startsWith(q)) return 95;
    if (t.includes(q)) return 70;
    if (all.includes(q)) return 45;
    // fuzzy subsequence
    let j = 0;
    for (let i = 0; i < all.length && j < q.length; i++) if (all[i] === q[j]) j++;
    return j === q.length ? 25 : 0;
  }

  function baseItems() {
    const out = [];
    // Comandi
    for (const a of ACTIONS) {
      out.push({ grp: 'Comandi', key: 'act:' + a.id, title: a.label, sub: a.cat, icon: a.icon, hint: prettyCombo(bindingOf(a.id)), run: () => a.run() });
    }
    // Dispositivi / Dove suona
    if (typeof Live !== 'undefined' && Live.devices) {
      for (const [id, name] of Live.devices.entries()) {
        out.push({ grp: 'Dove suona', key: 'dev:' + id, title: name, sub: id === Live.target ? 'In riproduzione qui ora' : 'Sposta o comanda questo dispositivo', icon: 'speaker', run: () => { Live.select?.(id) || Live.openSheet(); } });
      }
    }
    // Code nominate
    Queues.list().forEach((q, i) => {
      out.push({ grp: 'Code', key: 'q:' + q.id, title: `Coda: ${q.name}`, sub: `${(q.queue || []).length} brani${i === Queues.activeIndex() ? ' · attiva' : ''}`, icon: 'queue', run: () => Queues.switchTo(i) });
    });
    // Schede Impostazioni
    if (typeof SET_CARDS !== 'undefined') {
      SET_CARDS.forEach(([cid, title, icon, sum]) => {
        out.push({ grp: 'Impostazioni', key: 'set:' + cid, title: `Impostazioni › ${title}`, sub: sum, icon, run: () => location.hash = '#/impostazioni/' + cid });
      });
    }
    // Playlist in sidebar
    $$('#sidePl a[data-pl]').forEach(a => {
      out.push({ grp: 'Libreria', key: 'pl:' + a.dataset.pl, title: a.title || a.textContent.trim(), sub: 'Playlist', icon: 'list', run: () => location.hash = a.getAttribute('href') });
    });
    return out;
  }

  function scheduleQuery() {
    renderList(buildSyncItems(elIn.value.trim()));
    clearTimeout(searchT);
    const q = elIn.value.trim();
    if (q.length < 2) return;
    const seq = ++searchSeq;
    searchT = setTimeout(async () => {
      const extra = [];
      try {
        if (srv() && !srv().local) {
          const r = await api('search3', { query: q, songCount: 6, albumCount: 3, artistCount: 3 });
          const s = r.searchResult3 || {};
          arr(s.song).map(x => norm(x)).forEach(t => extra.push({
            grp: 'Brani (Libreria)', key: 'tr:' + t.id, title: t.title, sub: `${t.artist}${t.album ? ' · ' + t.album : ''}`,
            img: t.coverArt ? coverUrl(t.coverArt, 80, t.serverId) : '', icon: 'music',
            run: alt => alt ? Q.add([t], true) : setQueue([t], 0)
          }));
          arr(s.album).forEach(a => extra.push({
            grp: 'Album', key: 'al:' + a.id, title: a.name, sub: a.artist || '',
            img: a.coverArt ? coverUrl(a.coverArt, 80) : '', icon: 'album',
            run: () => location.hash = '#/album/' + encodeURIComponent(a.id)
          }));
          arr(s.artist).forEach(a => extra.push({
            grp: 'Artisti', key: 'ar:' + a.id, title: a.name, sub: 'Artista',
            img: a.coverArt ? coverUrl(a.coverArt, 80) : '', round: true, icon: 'artist',
            run: () => location.hash = '#/artista/' + encodeURIComponent(a.id)
          }));
        }
      } catch {}
      try {
        if (typeof Fonti !== 'undefined' && Fonti.ytmOk() && srv()?.session) {
          const y = await srvApi(srv(), '/api/ytm/cerca?q=' + encodeURIComponent(q) + '&tipo=songs');
          (y.items || []).slice(0, 5).forEach(it => {
            const t = Fonti.toTrack(it);
            extra.push({
              grp: 'YouTube Music', key: 'ytm:' + it.id, title: it.title, sub: `${it.artist}${it.album ? ' · ' + it.album : ''}`,
              img: it.cover ? Fonti.coverUrl(it.cover) : '', icon: 'ytm',
              run: alt => alt ? Q.add([t], true) : setQueue([t], 0)
            });
          });
        }
      } catch {}
      if (seq !== searchSeq || elBack.hidden) return;
      renderList([...buildSyncItems(q), ...extra]);
    }, 180);
  }

  function buildSyncItems(raw) {
    const q = fold(raw);
    const all = baseItems();
    if (!q) {
      const recKeys = new Set(store.get('cpRecent', []).map(r => r.key));
      const rec = all.filter(it => recKeys.has(it.key)).map(it => ({ ...it, grp: 'Recenti' }));
      return [...rec.slice(0, 6), ...all.filter(it => it.grp === 'Comandi').slice(0, 12), ...all.filter(it => it.grp === 'Dove suona' || it.grp === 'Code').slice(0, 6)];
    }
    return all.map(it => ({ it, sc: score(q, it.title, it.sub) })).filter(x => x.sc > 0).sort((a, b) => b.sc - a.sc).slice(0, 18).map(x => x.it);
  }

  function renderList(list) {
    items = list; sel = Math.min(sel, Math.max(0, items.length - 1));
    if (!items.length) { elList.innerHTML = '<div class="empty" style="padding:28px">Nessun risultato.</div>'; return; }
    let html = '', lastGrp = '';
    items.forEach((it, i) => {
      if (it.grp !== lastGrp) { lastGrp = it.grp; html += `<div class="cp-grp">${esc(it.grp)}</div>`; }
      const art = it.img ? `<img src="${esc(it.img)}" alt="" loading="lazy">` : ic(it.icon || 'search');
      html += `<button type="button" class="cp-row${i === sel ? ' on' : ''}" data-cpi="${i}">
        <span class="cp-ic${it.round ? ' rnd' : ''}">${art}</span>
        <span class="cp-tx"><b>${esc(it.title)}</b>${it.sub ? `<small>${esc(it.sub)}</small>` : ''}</span>
        ${it.hint && it.hint !== '—' ? `<span class="cp-k">${esc(it.hint)}</span>` : ''}
      </button>`;
    });
    elList.innerHTML = html;
    elList.querySelectorAll('[data-cpi]').forEach(b => b.onclick = e => { sel = +b.dataset.cpi; runSel(e.altKey); });
  }

  function moveSel(d) {
    if (!items.length) return;
    sel = (sel + d + items.length) % items.length;
    elList.querySelectorAll('[data-cpi]').forEach((b, i) => b.classList.toggle('on', i === sel));
    elList.querySelector('.cp-row.on')?.scrollIntoView({ block: 'nearest' });
  }

  function runSel(alt) {
    const it = items[sel]; if (!it) return;
    remember(it);
    close();
    it.run(alt);
  }

  function open() {
    ensureDom();
    elBack.hidden = false;
    elIn.value = ''; sel = 0;
    renderList(buildSyncItems(''));
    requestAnimationFrame(() => elIn.focus());
  }
  function close() { if (elBack) elBack.hidden = true; }

  // ==================== INCOLLA-LINK OVUNQUE (Ctrl+V) ====================
  async function handlePaste(text) {
    const s = (text || '').trim();
    if (!/^https?:\/\//i.test(s)) return false;
    // Link Spotify playlist / album
    if (/open\.spotify\.com\/(playlist|album)\//i.test(s) && typeof Fonti !== 'undefined' && Fonti.spOk()) {
      toast('Sincronizzo link Spotify…');
      try {
        const r = await srvApi(srv(), '/api/spotify/link', { method: 'POST', body: JSON.stringify({ url: s }) });
        toast(`Playlist «${r.name}» aggiunta (${r.count} brani).`);
        location.hash = '#/fonti/' + encodeURIComponent(r.id);
      } catch (e) { toast(e.message || 'Importazione link Spotify non riuscita.'); }
      return true;
    }
    // Link YouTube / YouTube Music video o playlist
    const ym = s.match(/(?:youtube\.com\/watch\?[^#]*v=|youtu\.be\/|music\.youtube\.com\/watch\?[^#]*v=)([A-Za-z0-9_-]{11})/i);
    if (ym && typeof Fonti !== 'undefined' && Fonti.ytmOk()) {
      const vid = ym[1];
      toast('Avvio brano da YouTube Music…');
      try {
        const t = Fonti.toTrack({ id: vid, title: 'YouTube Music', artist: vid, duration: 0, cover: `https://i.ytimg.com/vi/${vid}/hqdefault.jpg` });
        setQueue([t], 0);
      } catch (e) { toast(e.message || 'Errore riproduzione YouTube.'); }
      return true;
    }
    const ypl = s.match(/(?:youtube\.com|music\.youtube\.com)\/playlist\?[^#]*list=([A-Za-z0-9_-]+)/i);
    if (ypl && typeof Fonti !== 'undefined' && Fonti.ytmOk()) {
      location.hash = '#/ytm/playlist/' + encodeURIComponent(ypl[1]);
      return true;
    }
    // Link Jam Armony
    const jm = s.match(/#\/jam\/.+$/);
    if (jm) { location.hash = jm[0]; return true; }
    return false;
  }

  // ==================== IMPOSTAZIONI SCORCIATOIE & OVERLAY ? ====================
  function renderShortcuts(box) {
    if (!box) return;
    const cats = [...new Set(ACTIONS.map(a => a.cat))];
    const globalDesk = window.ARMONY_DESKTOP ? `<div class="panel stack" style="margin-bottom:var(--s4)">
      <div><span class="mono-label">App Desktop</span><h3 style="margin:2px 0 0">Scorciatoie globali di sistema</h3></div>
      <p class="small" style="color:var(--muted);margin:0">Funzionano anche quando Armony è ridotta nel vassoio o stai usando un altro programma.</p>
      <div class="krow"><span class="grow">Riproduci / Pausa</span><span class="cp-k">Play / Pausa</span></div>
      <div class="krow"><span class="grow">Brano successivo / precedente</span><span class="cp-k">Avanti / Indietro</span></div>
      <div class="krow"><span class="grow">Apri o chiudi Mini-Player</span><span class="cp-k">Ctrl + Alt + M</span></div>
      <div class="krow"><span class="grow">Mostra o nascondi Armony</span><span class="cp-k">Ctrl + Alt + A</span></div>
    </div>` : '';
    box.innerHTML = `${globalDesk}<div class="panel stack">
      <div class="row between"><p class="small" style="color:var(--muted);margin:0">Scorciatoie in-app: clicca un tasto per cambiarlo, premi <b>Backspace</b> per svuotarlo o <b>Esc</b> per annullare.</p>
      <div class="row"><button type="button" class="btn sm" id="kHelp">Scheda rapida (?)</button><button type="button" class="btn sm" id="kReset">Ripristina predefiniti</button></div></div>
      ${cats.map(cat => `<div class="kcat">${esc(cat)}</div>${ACTIONS.filter(a => a.cat === cat).map(a => `<div class="krow"><span class="grow">${esc(a.label)}</span><button type="button" class="kbind" data-kid="${esc(a.id)}">${esc(prettyCombo(bindingOf(a.id)))}</button></div>`).join('')}`).join('')}
    </div>`;
    $('#kHelp').onclick = showCheatsheet;
    $('#kReset').onclick = () => { custom = {}; store.set('shortcuts_v1', {}); renderShortcuts(box); toast('Scorciatoie ripristinate.'); };
    box.querySelectorAll('.kbind').forEach(btn => btn.onclick = () => {
      box.querySelectorAll('.kbind.rec').forEach(x => x.classList.remove('rec'));
      btn.classList.add('rec'); btn.textContent = 'Premi un tasto…';
      const id = btn.dataset.kid;
      const onKey = e => {
        e.preventDefault(); e.stopPropagation();
        if (e.key === 'Escape') { cleanup(); renderShortcuts(box); return; }
        if (e.key === 'Backspace' || e.key === 'Delete') { custom[id] = ''; store.set('shortcuts_v1', custom); cleanup(); renderShortcuts(box); return; }
        const combo = normCombo(e); if (!combo) return;
        // libera eventuali conflitti
        ACTIONS.forEach(a => { if (a.id !== id && bindingOf(a.id) === combo) custom[a.id] = ''; });
        custom[id] = combo; store.set('shortcuts_v1', custom);
        cleanup(); renderShortcuts(box); toast(`Scorciatoia aggiornata: ${prettyCombo(combo)}`);
      };
      const cleanup = () => window.removeEventListener('keydown', onKey, true);
      window.addEventListener('keydown', onKey, true);
    });
  }

  function showCheatsheet() {
    const d = $('#dlg'); d.className = 'sheet';
    const cats = [...new Set(ACTIONS.map(a => a.cat))];
    d.innerHTML = `<div class="head"><b>Scorciatoie da tastiera</b><button class="btn sm" id="csEdit">Personalizza</button></div>
      <div style="padding:0 14px 16px;max-height:70vh;overflow-y:auto">
        ${cats.map(cat => `<div class="kcat">${esc(cat)}</div>${ACTIONS.filter(a => a.cat === cat && bindingOf(a.id)).map(a => `<div class="krow"><span class="grow">${esc(a.label)}</span><span class="cp-k">${esc(prettyCombo(bindingOf(a.id)))}</span></div>`).join('')}`).join('')}
      </div>`;
    $('#csEdit').onclick = () => { d.close(); location.hash = '#/impostazioni/tastiera'; };
    closeOutside(d); d.showModal();
  }

  // ==================== DRAG & DROP SU SIDEBAR ====================
  function wireSidebarDrops(box) {
    if (!box || !matchMedia('(pointer:fine)').matches) return;
    box.querySelectorAll('a[data-drop-pl], a[data-drop-liked]').forEach(a => {
      a.ondragover = e => { if (!e.dataTransfer.types.includes('application/x-armony-track')) return; e.preventDefault(); a.classList.add('drop-hot'); };
      a.ondragleave = () => a.classList.remove('drop-hot');
      a.ondrop = async e => {
        a.classList.remove('drop-hot');
        const raw = e.dataTransfer.getData('application/x-armony-track'); if (!raw) return;
        e.preventDefault();
        let t; try { t = JSON.parse(raw); } catch { return; }
        if (a.dataset.dropLiked) {
          if (!t.starred) await toggleStar(t);
          else toast(`«${t.title}» è già nei Preferiti.`);
          return;
        }
        const pid = a.dataset.dropPl;
        if (t.ytm) return toast('Salva prima il brano YouTube in libreria per aggiungerlo a una playlist Navidrome.');
        try {
          await api('updatePlaylist', { playlistId: pid, songIdToAdd: t.id });
          emitSoon('playlists');
          toast(`«${t.title}» aggiunto a «${a.title}».`);
        } catch (err) { toast(err.message || 'Errore aggiunta a playlist.'); }
      };
    });
  }

  function wireTrackDrags() {
    if (!matchMedia('(pointer:fine)').matches) return;
    document.addEventListener('dragstart', e => {
      const row = e.target.closest?.('.songs:not(.q) .song[data-i]');
      if (!row) return;
      const list = row.closest('.songs[data-l]');
      const t = list ? Lists.get(+list.dataset.l)?.[+row.dataset.i] : null;
      if (!t) return;
      e.dataTransfer.setData('application/x-armony-track', JSON.stringify(t));
      e.dataTransfer.effectAllowed = 'copy';
    });
    // Rende trascinabili le righe brano su desktop
    new MutationObserver(() => {
      $$('#view .songs:not(.q) .song[data-i]:not([draggable])').forEach(r => { r.draggable = true; });
      Filtri.paintBadges();
    }).observe(view, { childList: true, subtree: true });
  }

  // ==================== INIT & EVENTI GLOBALI ====================
  function init() {
    Queues.load();
    Filtri.init();
    wireTrackDrags();
    $('#privChip')?.addEventListener('click', () => Filtri.setPrivate(false));
    document.addEventListener('pointerover', e => { hoveredRow = e.target.closest?.('.song[data-i]') || null; });
    document.addEventListener('paste', e => {
      if (e.target.closest('input,textarea,select,[contenteditable]')) return;
      const text = e.clipboardData?.getData('text/plain');
      if (text && /^https?:\/\//i.test(text.trim())) {
        e.preventDefault();
        handlePaste(text);
      }
    });
    // Dispatch globale scorciatoie ShadeTube (fase capture, rispetta #/video e input)
    window.addEventListener('keydown', e => {
      if (e.key === 'Escape' && Preview.active()) { e.preventDefault(); Preview.stop(); return; }
      if (elBack && !elBack.hidden) return;
      if ($('#dlg')?.open || $('#dlg2')?.open) return;
      if (location.hash.startsWith('#/video') && !e.ctrlKey && !e.metaKey) return;
      const inText = !!e.target.closest('input,textarea,select,[contenteditable]');
      const combo = normCombo(e);
      if (!combo) return;
      if (combo === 'Space' && e.target.closest('button, summary')) return;
      // match esatto con la tabella personalizzata
      const act = ACTIONS.find(a => bindingOf(a.id) === combo && (!inText || a.inText));
      if (!act) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      act.run();
    }, true);
    Bus.addEventListener('queue', () => Queues.save());
    Bus.addEventListener('track', () => { Queues.save(); Filtri.paintBadges(); });
  }

  return { init, open, close, Preview, toastUndo, renderShortcuts, showCheatsheet, wireSidebarDrops, handlePaste };
})();
