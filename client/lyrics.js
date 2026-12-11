/* Armony — Lyrics Suite (Karaoke word-by-word, duetti, offset server, Picker, Tap-to-Sync, Romanizzazione, Card PNG) & Document PiP */
const LyrTools = (() => {
  const cap = () => !!dlSrv()?.me?.caps?.includes('testi') && !!dlSrv()?.session;
  const extraCache = new Map();

  // Parser Enhanced LRC (<mm:ss.xx> parola per parola) + duetti (v1:/v2:) + cori (bg:)
  function parseEnhanced(text) {
    let offset = 0; const lines = [];
    for (const raw of String(text || '').split(/\r?\n/)) {
      const om = raw.match(/^\[offset:\s*([+-]?\d+)\]/i);
      if (om) { offset = +om[1] / 1000; continue; }
      const stamps = [...raw.matchAll(/\[(\d+):(\d+(?:[.:]\d+)?)\]/g)];
      if (!stamps.length) continue;
      let rest = raw.replace(/\[[^\]]*\]/g, '').trim(), voice = 0;
      const vm = rest.match(/^(v1|v2|bg)\s*:\s*/i);
      if (vm) { voice = vm[1].toLowerCase() === 'v2' ? 2 : vm[1].toLowerCase() === 'bg' ? 3 : 1; rest = rest.slice(vm[0].length); }
      const wMatches = [...rest.matchAll(/<(\d+):(\d+(?:[.:]\d+)?)>([^<]*)/g)];
      const words = wMatches.length ? wMatches.map(m => ({ t: +m[1] * 60 + parseFloat(m[2].replace(':', '.')) - offset, w: m[3] })) : null;
      const clean = words ? words.map(x => x.w).join('').trim() : rest.replace(/<[^>]*>/g, '').trim();
      stamps.forEach(m => lines.push({ t: +m[1] * 60 + parseFloat(m[2].replace(':', '.')) - offset, v: clean, voice, words }));
    }
    if (lines.length) return { synced: true, enhanced: lines.some(l => l.words), lines: lines.sort((a, b) => a.t - b.t) };
    return { synced: false, enhanced: false, lines: String(text || '').split(/\r?\n/).map(v => ({ t: null, v, voice: 0, words: null })) };
  }

  async function loadExtra(t) {
    if (!t) return null;
    const k = key(t);
    if (extraCache.has(k)) return extraCache.get(k);
    if (!cap()) return null;
    try {
      const r = await dlApi('/api/testi?k=' + encodeURIComponent(k));
      extraCache.set(k, r);
      if (typeof r.offset === 'number') store.set('lyrOff:' + k, r.offset);
      return r;
    } catch { return null; }
  }

  async function saveExtra(t, patch) {
    if (!t) return null;
    const k = key(t);
    if (typeof patch.offset === 'number') store.set('lyrOff:' + k, patch.offset);
    if (!cap()) return { ok: true, localOnly: true };
    const r = await dlApi('/api/testi', { method: 'PUT', body: JSON.stringify({ k, tid: t.id, ...patch }) });
    extraCache.delete(k);
    Lyrics.cache.delete(k);
    return r;
  }

  // Romanizzazione offline in JS puro: Cirillico, Hiragana/Katakana giapponese, Hangul coreano
  const CYR = { а:'a',б:'b',в:'v',г:'g',д:'d',е:'e',ё:'yo',ж:'zh',з:'z',и:'i',й:'y',к:'k',л:'l',м:'m',н:'n',о:'o',п:'p',р:'r',с:'s',т:'t',у:'u',ф:'f',х:'kh',ц:'ts',ч:'ch',ш:'sh',щ:'shch',ъ:'',ы:'y',ь:'',э:'e',ю:'yu',я:'ya',є:'ye',і:'i',ї:'yi',ґ:'g' };
  const KANA = { あ:'a',い:'i',う:'u',え:'e',お:'o',か:'ka',き:'ki',く:'ku',け:'ke',こ:'ko',さ:'sa',し:'shi',す:'su',せ:'se',そ:'so',た:'ta',ち:'chi',つ:'tsu',て:'te',と:'to',な:'na',に:'ni',ぬ:'nu',ね:'ne',の:'no',は:'ha',ひ:'hi',ふ:'fu',へ:'he',ほ:'ho',ま:'ma',み:'mi',む:'mu',め:'me',も:'mo',や:'ya',ゆ:'yu',よ:'yo',ら:'ra',り:'ri',る:'ru',れ:'re',ろ:'ro',わ:'wa',を:'o',ん:'n',が:'ga',ぎ:'gi',ぐ:'gu',げ:'ge',ご:'go',ざ:'za',じ:'ji',ず:'zu',ぜ:'ze',ぞ:'zo',だ:'da',ぢ:'ji',づ:'zu',де:'de',だ:'da',で:'de',ど:'do',ば:'ba',び:'bi',ぶ:'bu',べ:'be',ぼ:'bo',ぱ:'pa',ぴ:'pi',ぷ:'pu',ぺ:'pe',ぽ:'po',ぁ:'a',ぃ:'i',ぅ:'u',ぇ:'e',ぉ:'o',ゃ:'ya',ゅ:'yu',ょ:'yo',ー:'-' };
  const H_INI = ['g','kk','n','d','tt','r','m','b','pp','s','ss','','j','jj','ch','k','t','p','h'];
  const H_MED = ['a','ae','ya','yae','eo','e','yeo','ye','o','wa','wae','oe','yo','u','wo','we','wi','yu','eu','ui','i'];
  const H_FIN = ['','k','k','k','n','n','n','t','l','l','l','l','l','l','l','l','m','p','p','t','t','ng','t','t','k','t','p','t'];
  function needsRom(s) { return /[\u0400-\u04FF\u3040-\u30FF\uAC00-\uD7A3]/.test(s); }
  function romanize(s) {
    if (!needsRom(s)) return '';
    let out = '';
    for (let i = 0; i < s.length; i++) {
      const ch = s[i], code = ch.charCodeAt(0);
      if (code >= 0xAC00 && code <= 0xD7A3) {
        const u = code - 0xAC00;
        out += H_INI[Math.floor(u / 588)] + H_MED[Math.floor((u % 588) / 28)] + H_FIN[u % 28];
      } else if (code >= 0x30A1 && code <= 0x30F6) {
        const h = String.fromCharCode(code - 0x60);
        out += KANA[h] ?? ch;
      } else if (KANA[ch] !== undefined) {
        out += KANA[ch];
      } else if (CYR[ch.toLowerCase()] !== undefined) {
        const r = CYR[ch.toLowerCase()];
        out += ch === ch.toUpperCase() && r ? r[0].toUpperCase() + r.slice(1) : r;
      } else out += ch;
    }
    return out;
  }

  // "Testo sbagliato?" Picker: risultati LRCLIB, carica file .lrc, o spegni testo per questo brano
  async function picker(t, onDone) {
    const d = $('#dlg'); d.className = 'sheet';
    d.innerHTML = `<div class="head"><span class="grow"><b>Scegli un altro testo</b><small style="display:block;color:var(--muted)">${esc(t.artist)} – ${esc(t.title)}</small></span></div>
      <div class="stack" style="padding:0 14px 14px">
        <div class="row"><input type="search" id="lpQ" style="flex:1" value="${esc(`${t.artist} ${t.title}`)}"><button class="btn sm primary" id="lpGo">Cerca</button></div>
        <div class="row">
          <input type="file" id="lpFile" accept=".lrc,.txt" hidden>
          <button class="btn sm" id="lpUp">${ic('up')} Carica file .lrc</button>
          <button class="btn sm" id="lpSync">${ic('clock')} Sincronizza a mano</button>
          <button class="btn sm danger" id="lpOff">Nascondi testo</button>
        </div>
        <div id="lpList"><p class="sub">Cerco su LRCLIB…</p></div>
      </div>`;
    closeOutside(d); d.showModal();
    const applyLrc = async lrc => {
      try {
        const r = await saveExtra(t, { lrc, disabled: false });
        d.close(); toast(r?.saved_disk ? 'Testo salvato (.lrc sul server).' : 'Testo salvato per il tuo utente.');
        onDone?.();
      } catch (e) { toast(e.message); }
    };
    $('#lpUp').onclick = () => $('#lpFile').click();
    $('#lpFile').onchange = async e => { const f = e.target.files?.[0]; if (f) applyLrc(await f.text()); };
    $('#lpSync').onclick = () => { d.close(); setTimeout(() => syncer(t, null, onDone), 200); };
    $('#lpOff').onclick = async () => { await saveExtra(t, { disabled: true }); d.close(); toast('Testo nascosto per questo brano.'); onDone?.(); };
    const run = async () => {
      const box = $('#lpList'); box.innerHTML = '<p class="sub">Cerco su LRCLIB…</p>';
      try {
        const q = $('#lpQ').value.trim();
        const r = cap()
          ? await dlApi('/api/testi/cerca?q=' + encodeURIComponent(q))
          : { items: (await fetch('https://lrclib.net/api/search?q=' + encodeURIComponent(q)).then(x => x.json())).slice(0, 12).map(x => ({ title: x.trackName, artist: x.artistName, album: x.albumName, duration: x.duration, synced: x.syncedLyrics, plain: x.plainLyrics })) };
        const items = r.items || [];
        box.innerHTML = items.length ? items.map((x, i) => `<div class="list-item" style="cursor:default">
          <span class="grow"><b>${esc(x.title)} ${x.synced ? '<span class="tag ok">sincronizzato</span>' : '<span class="tag">semplice</span>'}</b>
            <small>${esc(x.artist)}${x.album ? ' · ' + esc(x.album) : ''}${x.duration ? ' · ' + fmt(x.duration) : ''}</small></span>
          <button class="btn sm primary" data-lpi="${i}">Usa</button></div>`).join('') : '<p class="sub">Nessun risultato trovato.</p>';
        box.querySelectorAll('[data-lpi]').forEach(b => b.onclick = () => { const it = items[+b.dataset.lpi]; applyLrc(it.synced || it.plain || ''); });
      } catch (e) { box.innerHTML = `<p class="sub">${esc(e.message)}</p>`; }
    };
    $('#lpGo').onclick = run; $('#lpQ').onkeydown = e => e.key === 'Enter' && run();
    run();
  }

  // Sincronizzatore Testi Tap-to-Sync (stile ShadeTube site/img/sync.webp)
  function syncer(t, curLyr, onDone) {
    const d = $('#dlg'); d.className = 'sheet syncdlg';
    const initText = curLyr?.lines?.map(l => l.v).join('\n') || '';
    let lines = initText ? initText.split(/\r?\n/).map(v => ({ t: null, v })) : [];
    let cur = 0, tab = lines.length ? 'sync' : 'text';
    const fmtLrc = sec => {
      const m = Math.floor(sec / 60), s = sec - m * 60;
      return `[${String(m).padStart(2, '0')}:${s.toFixed(2).padStart(5, '0')}]`;
    };
    const toLrc = () => lines.filter(l => l.v.trim() || l.t != null).map(l => `${l.t != null ? fmtLrc(l.t) : '[00:00.00]'} ${l.v}`).join('\n');

    const render = () => {
      const done = lines.filter(l => l.t != null).length;
      d.innerHTML = `<div class="head"><span class="grow"><b>Sincronizzatore testi</b><small style="display:block;color:var(--muted)">${esc(t.artist)} – ${esc(t.title)}</small></span>
        <span class="mono-label">${done} / ${lines.length} timbrate</span></div>
        <div class="stack" style="padding:0 14px 14px">
          <div class="seg">${[['text', 'Testo'], ['sync', 'Sincronizza'], ['prev', 'Anteprima']].map(([k, l]) => `<label><input type="radio" name="syTab" value="${k}" ${tab === k ? 'checked' : ''}><span>${l}</span></label>`).join('')}</div>
          ${tab === 'text' ? `<textarea id="syTxt" rows="10" placeholder="Incolla qui le righe del testo, una per riga…">${esc(lines.map(l => l.v).join('\n'))}</textarea>`
            : tab === 'sync' ? `<div class="sy-list" id="syList">${lines.map((l, i) => `<div class="sy-row${i === cur ? ' cur' : ''}${l.t != null ? ' ok' : ''}" data-si="${i}">
                <span class="mono-num sy-t">${l.t != null ? fmtLrc(l.t).slice(1, -1) : '--:--.--'}</span>
                <span class="grow">${esc(l.v) || '♪'}</span>${i === cur ? '<span class="mono-label" style="color:var(--accent-text)">PROSSIMA</span>' : ''}</div>`).join('') || '<p class="sub">Incolla prima il testo nella scheda «Testo».</p>'}</div>
              <div class="row between">
                <div class="row">
                  <button type="button" class="btn sm primary" id="syStamp">${ic('clock')} Timbra (Spazio)</button>
                  <button type="button" class="btn sm" id="syPlay">${ic(isPlaying() ? 'pause' : 'play', true)}</button>
                  <button type="button" class="btn sm" id="syBack">−5 s</button>
                  <button type="button" class="btn sm" id="syUndo">Indietro riga</button>
                </div>
                <div class="row">${[0.5, 0.75, 1].map(sp => `<button type="button" class="btn sm${P.speed === sp ? ' primary' : ''}" data-sp="${sp}">${sp}×</button>`).join('')}</div>
              </div>`
            : `<pre class="hayaml" style="max-height:280px">${esc(toLrc())}</pre>`}
          <div class="row between">
            <button type="button" class="btn sm" id="syExp">Esporta .lrc</button>
            <div class="row"><button type="button" class="btn sm" id="syClose">Chiudi</button>
              <button type="button" class="btn sm primary" id="sySave" ${done ? '' : 'disabled'}>Salva</button></div>
          </div>
        </div>`;

      d.querySelectorAll('[name=syTab]').forEach(r => r.onchange = () => {
        if (tab === 'text') {
          const raw = $('#syTxt').value.split(/\r?\n/);
          lines = raw.map((v, i) => ({ t: lines[i]?.v === v ? lines[i].t : null, v }));
          cur = Math.max(0, lines.findIndex(l => l.t == null));
        }
        tab = r.value; render();
      });
      const stamp = () => {
        if (cur >= lines.length) return;
        lines[cur].t = Math.max(0, playPos());
        cur = Math.min(lines.length, cur + 1);
        render();
        d.querySelector('.sy-row.cur')?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      };
      $('#syStamp')?.addEventListener('click', stamp);
      $('#syPlay')?.addEventListener('click', () => { ctlToggle(); setTimeout(render, 60); });
      $('#syBack')?.addEventListener('click', () => ctlSeek(Math.max(0, playPos() - 5)));
      $('#syUndo')?.addEventListener('click', () => { cur = Math.max(0, cur - 1); if (lines[cur]) lines[cur].t = null; render(); });
      d.querySelectorAll('[data-sp]').forEach(b => b.onclick = () => { P.speed = +b.dataset.sp; Engine.el.playbackRate = P.speed; savePrefs(); render(); });
      d.querySelectorAll('[data-si]').forEach(row => row.onclick = () => { cur = +row.dataset.si; render(); });
      $('#syExp').onclick = () => {
        const bl = new Blob([toLrc()], { type: 'text/plain;charset=utf-8' });
        const a = document.createElement('a'); a.href = URL.createObjectURL(bl); a.download = `${t.artist || 'brano'} - ${t.title || 'testo'}.lrc`; a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 2000);
      };
      $('#syClose').onclick = () => d.close();
      $('#sySave').onclick = async () => {
        try {
          const r = await saveExtra(t, { lrc: toLrc(), disabled: false });
          d.close(); toast(r?.saved_disk ? 'Testo sincronizzato salvato in .lrc sul server!' : 'Testo sincronizzato salvato!');
          onDone?.();
        } catch (e) { toast(e.message); }
      };
      d._onKey = e => {
        if (tab !== 'sync' || e.target.closest('textarea,input')) return;
        if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); stamp(); }
        else if (e.key === 'Backspace') { e.preventDefault(); cur = Math.max(0, cur - 1); if (lines[cur]) lines[cur].t = null; render(); }
      };
    };
    const keyH = e => d._onKey?.(e);
    d.addEventListener('keydown', keyH);
    closeOutside(d);
    const prevClose = d.onclose;
    d.onclose = () => { d.removeEventListener('keydown', keyH); prevClose?.(); };
    d.showModal(); render();
  }

  // Share Lyrics Card PNG 1080px (stile ShadeTube LyricsShare.h)
  async function shareCard(t, lyr, startIdx = 0) {
    const cleanLines = (lyr?.lines || []).map(l => l.v).filter(v => v && v.trim());
    if (!cleanLines.length) return toast('Nessuna riga da condividere.');
    let from = Math.max(0, Math.min(cleanLines.length - 1, startIdx));
    let to = Math.min(cleanLines.length - 1, from + 2);
    let style = 'gradient', ratio = 'square', centered = false;

    const covUrl = t.coverArt && srv(t.serverId) ? coverUrl(t.coverArt, 600, t.serverId) : '';
    let covImg = null, pal = [[46, 52, 64], [15, 13, 11]];
    if (covUrl) {
      covImg = await new Promise(res => { const im = new Image(); im.crossOrigin = 'anonymous'; im.onload = () => res(im); im.onerror = () => res(null); im.src = covUrl; });
      const c = await Glow.colors(covUrl);
      if (c) pal = [c.c1, c.c2];
    }

    const drawCard = (cv, scale = 1) => {
      const dims = { square: [1080, 1080], story: [1080, 1920], wide: [1920, 1080] }[ratio];
      const W = Math.round(dims[0] * scale), H = Math.round(dims[1] * scale);
      cv.width = W; cv.height = H;
      const g = cv.getContext('2d');
      const light = style === 'light';
      if (style === 'blur' && covImg) {
        g.save(); g.filter = `blur(${Math.round(48 * scale)}px) saturate(1.25)`;
        const s = Math.max(W / covImg.width, H / covImg.height) * 1.15;
        g.drawImage(covImg, (W - covImg.width * s) / 2, (H - covImg.height * s) / 2, covImg.width * s, covImg.height * s);
        g.restore();
        g.fillStyle = 'rgba(15,13,11,.52)'; g.fillRect(0, 0, W, H);
      } else if (style === 'gradient') {
        const gr = g.createLinearGradient(0, 0, W, H);
        gr.addColorStop(0, `rgb(${Math.round(pal[0][0] * .45)},${Math.round(pal[0][1] * .45)},${Math.round(pal[0][2] * .45)})`);
        gr.addColorStop(1, `rgb(${Math.round(pal[1][0] * .28)},${Math.round(pal[1][1] * .28)},${Math.round(pal[1][2] * .28)})`);
        g.fillStyle = gr; g.fillRect(0, 0, W, H);
      } else {
        g.fillStyle = light ? '#f4efe6' : '#0f0d0b'; g.fillRect(0, 0, W, H);
      }

      const pad = Math.round(88 * scale), ink = light ? '#14110e' : '#f3ede4', mut = light ? 'rgba(20,17,14,.62)' : 'rgba(243,237,228,.66)';
      // Header copertina + titolo/artista
      const artSz = Math.round(112 * scale);
      if (covImg) {
        g.save(); g.beginPath(); g.roundRect(pad, pad, artSz, artSz, Math.round(8 * scale)); g.clip();
        g.drawImage(covImg, pad, pad, artSz, artSz); g.restore();
      }
      g.fillStyle = ink; g.textAlign = 'left'; g.textBaseline = 'top';
      g.font = `700 ${Math.round(34 * scale)}px "Bricolage Grotesque", system-ui, sans-serif`;
      g.fillText((t.title || '').slice(0, 38), pad + (covImg ? artSz + Math.round(28 * scale) : 0), pad + Math.round(18 * scale));
      g.fillStyle = mut;
      g.font = `500 ${Math.round(25 * scale)}px "Figtree", system-ui, sans-serif`;
      g.fillText((t.artist || '').slice(0, 44), pad + (covImg ? artSz + Math.round(28 * scale) : 0), pad + Math.round(62 * scale));

      // Righe selezionate con wrap pulito
      const sel = cleanLines.slice(from, to + 1);
      const fs = Math.round((sel.length > 4 ? 44 : 54) * scale), lh = Math.round(fs * 1.24);
      g.font = `800 ${fs}px "Bricolage Grotesque", system-ui, sans-serif`;
      g.fillStyle = ink; g.textAlign = centered ? 'center' : 'left';
      const maxW = W - pad * 2, wrapped = [];
      for (const line of sel) {
        let cur = '';
        for (const word of line.split(/\s+/)) {
          const test = cur ? cur + ' ' + word : word;
          if (g.measureText(test).width > maxW && cur) { wrapped.push(cur); cur = word; }
          else cur = test;
        }
        if (cur) wrapped.push(cur);
      }
      const totalH = wrapped.length * lh;
      let y = Math.max(pad + artSz + Math.round(56 * scale), (H - totalH) / 2);
      const x = centered ? W / 2 : pad;
      for (const line of wrapped) { g.fillText(line, x, y); y += lh; }

      // Marchio discreto Armony in fondo
      g.textAlign = 'left'; g.fillStyle = mut;
      g.font = `500 ${Math.round(22 * scale)}px "JetBrains Mono", monospace`;
      g.fillText('ARMONY', pad, H - pad - Math.round(22 * scale));
    };

    const d = $('#dlg'); d.className = 'sheet lshdlg';
    const render = () => {
      d.innerHTML = `<div class="head"><span class="grow"><b>Condividi card del testo</b><small style="display:block;color:var(--muted)">Seleziona da 1 a 6 righe consecutive</small></span></div>
        <div class="lsh-grid">
          <div class="lsh-lines">${cleanLines.map((l, i) => `<button type="button" class="lsh-l${i >= from && i <= to ? ' on' : ''}" data-li="${i}">${esc(l)}</button>`).join('')}</div>
          <div class="stack">
            <canvas id="lshCv" class="lsh-cv"></canvas>
            <div class="row">
              <select id="lshStyle" style="width:auto">${[['gradient', 'Gradiente'], ['blur', 'Sfocato'], ['dark', 'Carta scura'], ['light', 'Carta chiara']].map(([k, l]) => `<option value="${k}" ${style === k ? 'selected' : ''}>${l}</option>`).join('')}</select>
              <select id="lshRatio" style="width:auto">${[['square', 'Quadrato 1:1'], ['story', 'Storia 9:16'], ['wide', 'Largo 16:9']].map(([k, l]) => `<option value="${k}" ${ratio === k ? 'selected' : ''}>${l}</option>`).join('')}</select>
              <label class="check box" style="min-height:36px"><input type="checkbox" id="lshCen" ${centered ? 'checked' : ''}><span>Centrato</span></label>
            </div>
            <div class="row">
              <button type="button" class="btn sm primary" id="lshPng">${ic('down')} Salva PNG</button>
              <button type="button" class="btn sm" id="lshCopy">Copia immagine</button>
            </div>
          </div>
        </div>`;
      drawCard($('#lshCv'), .32);
      d.querySelectorAll('[data-li]').forEach(b => b.onclick = () => {
        const i = +b.dataset.li;
        if (i < from && to - i < 6) from = i;
        else if (i > to && i - from < 6) to = i;
        else { from = i; to = i; }
        render();
      });
      $('#lshStyle').onchange = e => { style = e.target.value; drawCard($('#lshCv'), .32); };
      $('#lshRatio').onchange = e => { ratio = e.target.value; drawCard($('#lshCv'), .32); };
      $('#lshCen').onchange = e => { centered = e.target.checked; drawCard($('#lshCv'), .32); };
      const exportBlob = () => new Promise(res => { const c = document.createElement('canvas'); drawCard(c, 1); c.toBlob(res, 'image/png'); });
      $('#lshPng').onclick = async () => {
        const blob = await exportBlob();
        if (navigator.canShare && navigator.canShare({ files: [new File([blob], 'testo.png', { type: 'image/png' })] })) {
          try { await navigator.share({ files: [new File([blob], 'armony-testo.png', { type: 'image/png' })], title: t.title }); return; } catch {}
        }
        const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `armony-${(t.title || 'testo').replace(/\W+/g, '-').toLowerCase()}.png`; a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 2000);
      };
      $('#lshCopy').onclick = async () => {
        try {
          const blob = await exportBlob();
          await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
          toast('Card copiata negli appunti!');
        } catch { toast('Copia non supportata dal browser: usa «Salva PNG».'); }
      };
    };
    closeOutside(d); d.showModal(); render();
  }

  // Cerca brano da una frase del testo
  function searchByLineDialog() {
    const d = $('#dlg'); d.className = 'sheet';
    d.innerHTML = `<div class="head"><span class="grow"><b>Cerca brano da una frase</b><small style="display:block;color:var(--muted)">Scrivi qualche parola del testo che ricordi</small></span></div>
      <div class="stack" style="padding:0 14px 14px">
        <div class="row"><input type="search" id="slQ" style="flex:1" placeholder="Es. every window hums a different tune…"><button class="btn sm primary" id="slGo">Cerca</button></div>
        <div id="slRes"></div>
      </div>`;
    closeOutside(d); d.showModal();
    setTimeout(() => $('#slQ')?.focus(), 80);
    const go = async () => {
      const q = $('#slQ').value.trim(); if (q.length < 3) return;
      $('#slRes').innerHTML = '<p class="sub">Cerco nei testi…</p>';
      try {
        const r = cap() ? await dlApi('/api/testi/cerca?q=' + encodeURIComponent(q)) : { items: [] };
        const items = r.items || [];
        $('#slRes').innerHTML = items.length ? items.map((x, i) => `<div class="list-item" style="cursor:default">
          <span class="grow"><b>${esc(x.title)}</b><small>${esc(x.artist)}${x.album ? ' · ' + esc(x.album) : ''}</small></span>
          <button class="btn sm primary" data-sli="${i}">Cerca in Armony</button></div>`).join('') : '<p class="sub">Nessun brano trovato con questa frase.</p>';
        $('#slRes').querySelectorAll('[data-sli]').forEach(b => b.onclick = () => {
          const it = items[+b.dataset.sli]; d.close();
          sessionStorage.setItem('armony:q', `${it.artist} ${it.title}`);
          location.hash = '#/cerca';
        });
      } catch (e) { $('#slRes').innerHTML = `<p class="sub">${esc(e.message)}</p>`; }
    };
    $('#slGo').onclick = go; $('#slQ').onkeydown = e => e.key === 'Enter' && go();
  }

  return { cap, parseEnhanced, loadExtra, saveExtra, romanize, needsRom, picker, syncer, shareCard, searchByLineDialog };
})();

/* ================= Document Picture-in-Picture Mini-Player (3 modalità: Striscia, Quadrato, Largo) ================= */
const MiniPip = (() => {
  let win = null, mode = 'wide', tickT = 0;
  const ok = () => 'documentPictureInPicture' in window;
  const DIMS = { strip: [380, 78], square: [250, 250], wide: [500, 180] };

  async function paint() {
    if (!win || win.closed) return;
    const t = currentTrack(), playing = isPlaying(), doc = win.document;
    const cov = t?.coverArt && srv(t.serverId) ? coverUrl(t.coverArt, 300, t.serverId) : '';
    const img = doc.getElementById('mpArt');
    if (img) { if (cov) { img.src = cov; img.hidden = false; } else img.hidden = true; }
    doc.getElementById('mpT').textContent = t ? t.title : 'Niente in riproduzione';
    doc.getElementById('mpA').textContent = t ? t.artist : '';
    doc.getElementById('mpPlay').textContent = playing ? '❚❚' : '▶';
    const d = playDur(), p = playPos();
    doc.getElementById('mpBar').style.width = (d ? Math.min(100, p / d * 100) : 0) + '%';
    const lBox = doc.getElementById('mpLyr');
    if (lBox && mode === 'wide' && t) {
      const lyr = Lyrics.cache.get(key(t));
      if (lyr?.synced) {
        const idx = lyrIndex(lyr, t);
        lBox.innerHTML = `<b>${esc(lyr.lines[idx]?.v || '')}</b><span>${esc(lyr.lines[idx + 1]?.v || '')}</span>`;
      } else lBox.innerHTML = '';
    }
  }

  async function open(m = mode) {
    if (!ok()) return toast('Mini-lettore flottante non supportato da questo browser.');
    mode = m;
    if (win && !win.closed) { win.close(); win = null; }
    const [width, height] = DIMS[mode] || DIMS.wide;
    try {
      win = await window.documentPictureInPicture.requestWindow({ width, height });
    } catch { return; }
    const cs = getComputedStyle(document.documentElement), g = k => cs.getPropertyValue(k).trim();
    win.document.head.innerHTML = `<title>Armony</title><style>
      *{box-sizing:border-box;margin:0}
      body{background:${g('--bg')};color:${g('--ink')};font:600 13px/1.25 system-ui,sans-serif;height:100vh;overflow:hidden;user-select:none;display:flex;flex-direction:column}
      .wrap{flex:1;display:flex;align-items:center;gap:12px;padding:10px 12px;position:relative;min-height:0}
      .art{width:54px;height:54px;border-radius:4px;object-fit:cover;background:${g('--surface2')};flex:none}
      .meta{flex:1;min-width:0}
      .meta b,.meta small{display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
      .meta small{color:${g('--muted')};font-weight:400;margin-top:2px}
      .ctrl{display:flex;align-items:center;gap:6px}
      button{border:1px solid ${g('--line')};background:${g('--surface')};color:${g('--ink')};width:30px;height:30px;border-radius:50%;cursor:pointer;font-size:12px}
      #mpPlay{background:${g('--accent')};color:${g('--on-accent')};border-color:transparent;width:36px;height:36px;font-size:13px}
      .modes{position:absolute;top:6px;right:8px;display:flex;gap:4px}
      .modes button{width:auto;height:20px;padding:0 6px;border-radius:99px;font-size:10px;opacity:.75}
      .lyr{padding:0 12px 8px;font-size:12px;line-height:1.35;min-height:36px}
      .lyr b{display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
      .lyr span{display:block;color:${g('--muted')};font-weight:400;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
      .bar{height:3px;background:${g('--surface2')}}
      .bar i{display:block;height:100%;background:${g('--accent')};width:0}
      body.square .art{position:absolute;inset:0;width:100%;height:100%;border-radius:0}
      body.square .wrap{align-items:flex-end;background:linear-gradient(transparent 30%,rgba(0,0,0,.78))}
      body.square .meta,body.square .ctrl{position:relative;z-index:2;color:#fff}
      body.square .lyr{display:none}
      body.strip .lyr{display:none}
      body.wide .art{width:88px;height:88px}
    </style>`;
    win.document.body.className = mode;
    win.document.body.innerHTML = `<div class="wrap">
      <img id="mpArt" class="art" alt="">
      <div class="meta"><b id="mpT"></b><small id="mpA"></small></div>
      <div class="ctrl">
        <button id="mpPrev" title="Precedente">⏮</button>
        <button id="mpPlay" title="Play/Pausa">▶</button>
        <button id="mpNext" title="Successivo">⏭</button>
      </div>
      <div class="modes">
        <button data-m="strip" title="Striscia">▬</button>
        <button data-m="square" title="Quadrato">■</button>
        <button data-m="wide" title="Largo con testi">▤</button>
      </div>
    </div>
    <div class="lyr" id="mpLyr"></div>
    <div class="bar"><i id="mpBar"></i></div>`;
    win.document.getElementById('mpPlay').onclick = () => ctlToggle();
    win.document.getElementById('mpPrev').onclick = () => ctlPrev();
    win.document.getElementById('mpNext').onclick = () => ctlNext(false);
    win.document.querySelectorAll('[data-m]').forEach(b => b.onclick = () => open(b.dataset.m));
    clearInterval(tickT);
    tickT = setInterval(paint, 500);
    win.addEventListener('pagehide', () => { clearInterval(tickT); win = null; });
    paint();
  }

  return { ok, open, isOpen: () => !!(win && !win.closed) };
})();
