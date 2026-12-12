/* Armony — Fase 7 calibrata su ShadeTube (StatsPage, WorldMap, YearReview 1080×1920, Orbital Jam):
 * - Grafico 12 mesi con mese di picco in --accent + Heatmap 7×24 (Lun-Dom × 00-23) + serie più lunga
 * - Mappa del Mondo degli Artisti in proiezione Equal Earth (client/vendor/world-equal-earth.json, 238 paesi)
 *   con nomi italiani nativi (Intl.DisplayNames) e cache paesi MusicBrainz (/api/gusti/mappa)
 * - Wrapped Story interattiva a 5 slide con esportazione PNG 1080×1920 (saveFile / Web Share)
 * - Jam Orbitale: avatar dei partecipanti in orbita attorno al vinile nella stanza Jam E2EE
 */

const StatsPro = (() => {
  const MONTHS = ['Gen', 'Feb', 'Mar', 'Apr', 'Mag', 'Giu', 'Lug', 'Ago', 'Set', 'Ott', 'Nov', 'Dic'];
  const DAYS = ['Lun', 'Mar', 'Mer', 'Gio', 'Ven', 'Sab', 'Dom'];
  const regNames = typeof Intl !== 'undefined' && Intl.DisplayNames ? new Intl.DisplayNames(['it'], { type: 'region' }) : null;
  const countryName = code => { try { return regNames?.of(code) || code; } catch { return code; } };
  let atlasCache = null;

  async function loadAtlas() {
    if (atlasCache) return atlasCache;
    const r = await fetch('vendor/world-equal-earth.json');
    if (!r.ok) throw new Error('Atlante non trovato');
    atlasCache = await r.json();
    return atlasCache;
  }

  function computeMetrics(all, h) {
    const now = new Date();
    // 12 mesi mobili (dal più vecchio al corrente, come ShadeTube YearReview.h)
    const months = [];
    for (let i = 11; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      months.push({ y: d.getFullYear(), m: d.getMonth(), label: MONTHS[d.getMonth()], mins: 0, plays: 0 });
    }
    const mKey = (y, m) => `${y}-${m}`;
    const mMap = new Map(months.map(x => [mKey(x.y, x.m), x]));
    all.forEach(x => {
      const d = new Date(x.ts);
      const slot = mMap.get(mKey(d.getFullYear(), d.getMonth()));
      if (slot) { slot.mins += (x.duration || 180) / 60; slot.plays++; }
    });
    const peakM = months.reduce((best, cur, i) => cur.mins > (months[best]?.mins || 0) ? i : best, 0);

    // Heatmap 7×24 (0 = Lunedì .. 6 = Domenica)
    const heat = Array.from({ length: 7 }, () => Array(24).fill(0));
    const dayparts = [0, 0, 0, 0]; // Notte 0-6, Mattina 6-12, Pomeriggio 12-18, Sera 18-24
    const byDay = new Map();
    h.forEach(x => {
      const d = new Date(x.ts);
      const wd = (d.getDay() + 6) % 7, hr = d.getHours();
      heat[wd][hr]++;
      dayparts[Math.floor(hr / 6)]++;
      const dk = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      byDay.set(dk, (byDay.get(dk) || 0) + 1);
    });
    const maxHeat = Math.max(1, ...heat.flat());

    // Serie consecutiva più lunga (longest streak)
    const uniqDays = [...byDay.keys()].sort();
    let bestStreak = 0, curStreak = 0, prevMs = 0;
    uniqDays.forEach(dk => {
      const ms = Date.parse(dk + 'T00:00:00Z');
      if (prevMs && Math.round((ms - prevMs) / 86400000) === 1) curStreak++;
      else curStreak = 1;
      prevMs = ms;
      if (curStreak > bestStreak) bestStreak = curStreak;
    });
    const busiest = [...byDay.entries()].sort((a, b) => b[1] - a[1])[0] || null;
    const topPart = ['Notte (00–06)', 'Mattina (06–12)', 'Pomeriggio (12–18)', 'Sera (18–24)'][dayparts.indexOf(Math.max(...dayparts))];

    return { months, peakM, heat, maxHeat, bestStreak, activeDays: uniqDays.length, busiest, topPart };
  }

  // ==================== 1. DASHBOARD NOCTURNE + MAPPA EQUAL EARTH ====================
  async function enhanceStats(all, h, artists, songs, period) {
    if (!h.length) return;
    const m = computeMetrics(all, h);
    const maxM = Math.max(1, ...m.months.map(x => x.mins));

    // Aggiunge bottone Wrapped Story interattiva nella barra superiore
    const wrapBtn = $('#view [data-act="wrapped"]');
    if (wrapBtn && !$('#btnStory')) {
      const b = document.createElement('button');
      b.id = 'btnStory'; b.type = 'button'; b.className = 'btn primary';
      b.innerHTML = `${ic('play', true)} Wrapped Story`;
      b.onclick = () => openWrapped(all, h, artists, songs, period);
      wrapBtn.insertAdjacentElement('beforebegin', b);
    }

    // Blocco Nocturne: Grafico 12 Mesi + Heatmap 7×24 + Mappa del Mondo Artisti
    const anchor = $('#view .grid2');
    if (!anchor || $('#statsProBlk')) return;
    const blk = document.createElement('div');
    blk.id = 'statsProBlk'; blk.className = 'stack'; blk.style.marginBottom = 'var(--s6)';
    blk.innerHTML = `
      <div class="grid2">
        <div class="panel">
          <div class="row between" style="margin-bottom:10px">
            <div><span class="mono-label">Andamento 12 mesi</span><h3 style="margin:2px 0 0">Minuti per mese</h3></div>
            <span class="tag ok">Picco: ${esc(m.months[m.peakM]?.label || '')} (${Math.round(m.months[m.peakM]?.mins || 0)} min)</span>
          </div>
          <div class="mchart">${m.months.map((x, i) => `<div class="mbar${i === m.peakM && x.mins > 0 ? ' peak' : ''}" title="${esc(x.label)} ${x.y}: ${Math.round(x.mins)} min (${x.plays} ascolti)">
            <span class="mbar-v"><i style="height:${Math.max(x.mins ? 6 : 0, Math.round(x.mins / maxM * 100))}%"></i></span>
            <small>${esc(x.label)}</small>
          </div>`).join('')}</div>
        </div>

        <div class="panel">
          <div class="row between" style="margin-bottom:10px">
            <div><span class="mono-label">Ritmo settimanale</span><h3 style="margin:2px 0 0">Mappa 7×24</h3></div>
            <span class="tag">${esc(m.topPart)} · record ${m.bestStreak} gg</span>
          </div>
          <div class="hmap" role="img" aria-label="Frequenza ascolti per giorno e ora">
            ${m.heat.map((row, wd) => `<div class="hmap-r"><span class="hmap-d">${DAYS[wd]}</span>${row.map((v, hr) => {
              const lv = !v ? 0 : Math.min(4, Math.ceil((v / m.maxHeat) * 4));
              return `<i class="hm-${lv}" title="${DAYS[wd]} ${String(hr).padStart(2, '0')}:00 — ${v} ascolti"></i>`;
            }).join('')}</div>`).join('')}
            <div class="hmap-x"><span></span>${Array.from({ length: 24 }, (_, i) => `<span>${i % 6 === 0 ? i : ''}</span>`).join('')}</div>
          </div>
        </div>
      </div>

      <div class="panel" id="wmapPanel">
        <div class="row between" style="margin-bottom:10px">
          <div><span class="mono-label">Equal Earth · MusicBrainz</span><h3 style="margin:2px 0 0">Mappa del mondo degli artisti</h3></div>
          <span id="wmapStat" class="tag">Caricamento mappa…</span>
        </div>
        <div id="wmapBox" class="wmap-box"></div>
        <div id="wmapLegend" class="wmap-leg"></div>
      </div>`;
    anchor.insertAdjacentElement('beforebegin', blk);

    // Carica atlante Equal Earth + paesi artisti dal server
    renderWorldMap(artists.slice(0, 50));
  }

  async function renderWorldMap(artists) {
    const box = $('#wmapBox'), st = $('#wmapStat'), leg = $('#wmapLegend');
    if (!box || !artists.length) return;
    let atlas;
    try { atlas = await loadAtlas(); } catch { if (st) st.textContent = 'Mappa non disponibile'; return; }
    if (!box.isConnected) return;

    const byCountry = new Map();
    const paint = () => {
      if (!box.isConnected) return;
      const maxP = Math.max(1, ...[...byCountry.values()].map(c => c.plays));
      const paths = atlas.countries.map(c => {
        const info = c.c ? byCountry.get(c.c) : null;
        const lv = info ? Math.min(4, Math.max(1, Math.ceil((info.plays / maxP) * 4))) : 0;
        const tip = info ? `${countryName(c.c)}: ${info.plays} ascolti (${info.artists.slice(0, 3).join(', ')})` : (c.c ? countryName(c.c) : '');
        if (!c.d) {
          return info ? `<circle cx="${c.x}" cy="${c.y}" r="4.5" class="wm-c wm-${lv}" data-cc="${c.c}"><title>${esc(tip)}</title></circle>` : '';
        }
        return `<path d="${c.d}" class="wm-c wm-${lv}" data-cc="${c.c}">${tip ? `<title>${esc(tip)}</title>` : ''}</path>`;
      }).join('');
      box.innerHTML = `<svg viewBox="0 0 ${atlas.w} ${atlas.h}" class="wmap-svg" role="img" aria-label="Mappa del mondo degli artisti">${paths}</svg>`;
      const topC = [...byCountry.entries()].sort((a, b) => b[1].plays - a[1].plays);
      if (st) st.textContent = `${topC.length} ${topC.length === 1 ? 'paese' : 'paesi'} scoperti`;
      if (leg) leg.innerHTML = topC.slice(0, 8).map(([code, info]) => `<span class="tag">${esc(countryName(code))} <b>${info.plays}</b></span>`).join('') || '<small style="color:var(--muted)">Risolvo i paesi dei tuoi artisti da MusicBrainz…</small>';
    };

    paint();
    if (!srv()?.me?.caps?.includes('gusti') || !srv()?.session) {
      if (st) st.textContent = 'Aggiorna server per i paesi';
      return;
    }
    const cleanArtists = artists.map(e => ({ name: (e.x.artist || '').split(/[,;&]| feat\.?| ft\.?/i)[0].trim(), plays: e.n })).filter(a => a.name.length >= 2);
    let tries = 0;
    const loadBatch = async () => {
      if (++tries > 15) return;
      try {
        const r = await dlApi('/api/gusti/mappa', { method: 'POST', body: JSON.stringify({ artists: cleanArtists.map(a => a.name), resolve: true }) });
        if (!box.isConnected) return;
        byCountry.clear();
        const cmap = r?.countries || {};
        cleanArtists.forEach(a => {
          const code = cmap[a.name]; if (!code) return;
          const e = byCountry.get(code) || { plays: 0, artists: [] };
          e.plays += a.plays;
          if (!e.artists.includes(a.name)) e.artists.push(a.name);
          byCountry.set(code, e);
        });
        paint();
        if (r?.pending > 0 && box.isConnected) setTimeout(loadBatch, 2200);
      } catch {}
    };
    loadBatch();
  }

  // ==================== 2. WRAPPED STORY INTERATTIVA + EXPORT 1080×1920 PNG ====================
  function openWrapped(all, h, artists, songs, period) {
    const m = computeMetrics(all, h);
    const mins = Math.round(h.reduce((s, x) => s + (x.duration || 0), 0) / 60);
    const periodLabel = { '7': 'Ultimi 7 giorni', '30': 'Ultimi 30 giorni', year: `Il tuo ${new Date().getFullYear()}`, all: 'Tutta la tua storia' }[period] || 'Il tuo riepilogo';
    const topA = artists.slice(0, 5), topS = songs.slice(0, 5);
    const slides = [
      {
        kicker: `ARMONY WRAPPED · ${periodLabel.toUpperCase()}`,
        big: `${mins.toLocaleString('it-IT')} min`,
        title: 'di musica ascoltata',
        body: `${h.length.toLocaleString('it-IT')} ascolti distribuiti su ${m.activeDays} giorni attivi · serie record di ${m.bestStreak} giorni consecutivi.`,
        extra: m.busiest ? `Giorno record: ${m.busiest[0]} (${m.busiest[1]} ascolti)` : ''
      },
      {
        kicker: 'IL TUO ARTISTA #1',
        big: topA[0]?.x.artist || '—',
        title: topA[0] ? `${topA[0].n} ascolti (${Math.round(topA[0].n / Math.max(1, h.length) * 100)}% del totale)` : '',
        list: topA.map((e, i) => [i + 1, e.x.artist, `${e.n} ascolti`])
      },
      {
        kicker: 'I TUOI BRANI PIÙ AMATI',
        big: topS[0]?.x.title || '—',
        title: topS[0]?.x.artist || '',
        list: topS.map((e, i) => [i + 1, `${e.x.title} — ${e.x.artist}`, `${e.n}×`])
      },
      {
        kicker: 'IL TUO RITMO',
        big: m.topPart,
        title: `Mese di picco: ${m.months[m.peakM]?.label || '—'}`,
        body: `In ${m.months[m.peakM]?.label || 'questo periodo'} hai raggiunto ${Math.round(m.months[m.peakM]?.mins || 0)} minuti di musica.`,
        extra: `${artists.length} artisti diversi · ${songs.length} brani unici`
      },
      {
        kicker: 'CARTOLINA PRONTA · 1080×1920',
        big: 'Condividi il tuo Wrapped',
        title: periodLabel,
        summary: true
      }
    ];

    let idx = 0;
    const d = $('#dlg'); d.className = 'sheet wrdlg';
    const paint = () => {
      const s = slides[idx];
      d.innerHTML = `<div class="wr-stage">
        <div class="wr-bars">${slides.map((_, i) => `<span class="${i < idx ? 'done' : i === idx ? 'cur' : ''}"></span>`).join('')}</div>
        <div class="wr-head"><span class="mono-label">${esc(s.kicker)}</span><button type="button" class="icon-btn" id="wrClose" aria-label="Chiudi">${ic('close')}</button></div>
        <div class="wr-body">
          <h2>${esc(s.big)}</h2>
          ${s.title ? `<p class="wr-sub">${esc(s.title)}</p>` : ''}
          ${s.body ? `<p class="wr-p">${esc(s.body)}</p>` : ''}
          ${s.extra ? `<p class="wr-pill">${esc(s.extra)}</p>` : ''}
          ${s.list ? `<ol class="wr-list">${s.list.map(([n, t, v]) => `<li><span class="wr-n">0${n}</span><span class="grow">${esc(t)}</span><small>${esc(v)}</small></li>`).join('')}</ol>` : ''}
          ${s.summary ? `<div class="wr-cardprev">
            <div><span class="mono-label">Minuti</span><b>${mins.toLocaleString('it-IT')}</b></div>
            <div><span class="mono-label">Artista #1</span><b>${esc(topA[0]?.x.artist || '—')}</b></div>
            <div><span class="mono-label">Brano #1</span><b>${esc(topS[0]?.x.title || '—')}</b></div>
            <div><span class="mono-label">Serie</span><b>${m.bestStreak} gg</b></div>
          </div>
          <div class="row" style="justify-content:center;margin-top:16px">
            <button type="button" class="btn primary" id="wrExport">${ic('down')} Esporta Story PNG (1080×1920)</button>
          </div>` : ''}
        </div>
        <div class="wr-nav">
          <button type="button" class="btn sm" id="wrPrev"${idx === 0 ? ' disabled' : ''}>← Indietro</button>
          <span class="mono-label">${idx + 1} / ${slides.length}</span>
          <button type="button" class="btn sm primary" id="wrNext">${idx === slides.length - 1 ? 'Chiudi' : 'Avanti →'}</button>
        </div>
      </div>`;
      $('#wrClose').onclick = () => d.close();
      $('#wrPrev').onclick = () => { if (idx > 0) { idx--; paint(); } };
      $('#wrNext').onclick = () => { if (idx < slides.length - 1) { idx++; paint(); } else d.close(); };
      $('#wrExport')?.addEventListener('click', () => exportStoryPng({ periodLabel, mins, plays: h.length, streak: m.bestStreak, topPart: m.topPart, topA, topS }));
    };
    const onKey = e => {
      if (!d.open) return;
      if (e.key === 'ArrowRight' || e.key === ' ') { e.preventDefault(); if (idx < slides.length - 1) { idx++; paint(); } }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); if (idx > 0) { idx--; paint(); } }
    };
    window.addEventListener('keydown', onKey);
    d.addEventListener('close', () => window.removeEventListener('keydown', onKey), { once: true });
    paint(); closeOutside(d); d.showModal();
  }

  async function exportStoryPng(data) {
    const cv = document.createElement('canvas'); cv.width = 1080; cv.height = 1920;
    const g = cv.getContext('2d');
    const cs = getComputedStyle(document.documentElement);
    const bg = cs.getPropertyValue('--bg').trim() || '#0a0a0c';
    const surf = cs.getPropertyValue('--surface').trim() || '#141418';
    const ink = cs.getPropertyValue('--ink').trim() || '#f4f4f6';
    const mut = cs.getPropertyValue('--muted').trim() || '#9a9aa6';
    const acc = cs.getPropertyValue('--accent').trim() || '#ddff47';

    // Sfondo Nocturne con bagliore radiale
    g.fillStyle = bg; g.fillRect(0, 0, 1080, 1920);
    const grd = g.createRadialGradient(240, 320, 40, 240, 320, 920);
    grd.addColorStop(0, acc + '38'); grd.addColorStop(1, 'transparent');
    g.fillStyle = grd; g.fillRect(0, 0, 1080, 1920);

    // Intestazione
    g.fillStyle = acc; g.font = '700 28px "JetBrains Mono", monospace';
    g.fillText(`ARMONY WRAPPED · ${data.periodLabel.toUpperCase()}`, 84, 150);
    g.fillStyle = ink; g.font = '800 118px "Bricolage Grotesque", sans-serif';
    g.fillText(`${data.mins.toLocaleString('it-IT')} min`, 84, 290);
    g.fillStyle = mut; g.font = '500 38px sans-serif';
    g.fillText(`${data.plays.toLocaleString('it-IT')} ascolti · serie ${data.streak} giorni · ${data.topPart}`, 84, 355);

    // Card Top Artisti
    const drawCard = (y, title, rows) => {
      g.fillStyle = surf; g.beginPath(); g.roundRect(72, y, 936, 540, 28); g.fill();
      g.strokeStyle = 'rgba(255,255,255,0.08)'; g.lineWidth = 2; g.stroke();
      g.fillStyle = acc; g.font = '700 26px "JetBrains Mono", monospace';
      g.fillText(title, 114, y + 72);
      rows.slice(0, 5).forEach(([label, val], i) => {
        const ry = y + 150 + i * 80;
        g.fillStyle = acc; g.font = '700 32px "JetBrains Mono", monospace';
        g.fillText(`0${i + 1}`, 114, ry);
        g.fillStyle = ink; g.font = '600 36px sans-serif';
        const txt = label.length > 28 ? label.slice(0, 27) + '…' : label;
        g.fillText(txt, 192, ry);
        g.fillStyle = mut; g.font = '600 28px "JetBrains Mono", monospace';
        g.textAlign = 'right'; g.fillText(val, 964, ry); g.textAlign = 'left';
      });
    };
    drawCard(440, 'TOP ARTISTI', data.topA.map(e => [e.x.artist, `${e.n}×`]));
    drawCard(1030, 'TOP BRANI', data.topS.map(e => [e.x.title, `${e.n}×`]));

    // Footer
    g.fillStyle = ink; g.font = '800 44px "Bricolage Grotesque", sans-serif';
    g.fillText('armony', 84, 1790);
    g.fillStyle = mut; g.font = '500 26px "JetBrains Mono", monospace';
    g.textAlign = 'right'; g.fillText(new Date().toLocaleDateString('it-IT'), 996, 1790); g.textAlign = 'left';

    cv.toBlob(async blob => {
      if (!blob) return;
      await saveFile(`armony-wrapped-${new Date().getFullYear()}.png`, blob, 'image/png');
      toast('Story PNG 1080×1920 esportata!');
    }, 'image/png');
  }

  // ==================== 3. JAM ORBITALE (Avatar orbitanti in Jam E2EE) ====================
  function renderOrbitalJam(container) {
    if (!container || typeof Jam === 'undefined' || !Jam.role) return;
    let stage = container.querySelector('.oj-stage');
    if (!stage) {
      stage = document.createElement('div');
      stage.className = 'oj-stage';
      container.prepend(stage);
    }
    const t = currentTrack();
    const peers = Jam.role === 'host'
      ? [{ name: Jam.name(), host: true }, ...[...Jam.peers.values()].map(p => ({ name: p.name, host: false }))]
      : (Jam.st?.peers || [{ name: Jam.name(), host: false }]);
    const n = Math.max(1, peers.length);
    const cov = t?.coverArt ? coverUrl(t.coverArt, 180, t.serverId) : '';
    const dots = peers.slice(0, 12).map((p, i) => {
      const ang = (i / n) * Math.PI * 2 - Math.PI / 2;
      const x = 50 + Math.cos(ang) * 40;
      const y = 50 + Math.sin(ang) * 40;
      const init = (p.name || '?').slice(0, 2).toUpperCase();
      return `<div class="oj-peer${p.host ? ' host' : ''}" style="left:${x.toFixed(1)}%;top:${y.toFixed(1)}%" title="${esc(p.name)}">
        <span>${esc(init)}</span><small>${esc(p.name)}</small></div>`;
    }).join('');
    stage.classList.toggle('playing', isPlaying());
    stage.innerHTML = `<div class="oj-ring"></div><div class="oj-ring r2"></div>
      <div class="oj-core">${cov ? `<img src="${esc(cov)}" alt="">` : ic('jam')}</div>
      <div class="oj-orbit">${dots}</div>
      <div class="oj-cap"><b>${esc(t ? t.title : 'Stanza Jam cifrata E2EE')}</b><small>${esc(t ? t.artist : 'In attesa del primo brano')} · ${n} ${n === 1 ? 'persona' : 'persone'}</small></div>`;
  }

  return { enhanceStats, openWrapped, renderOrbitalJam };
})();
