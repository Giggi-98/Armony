/* Armony — Theme Studio, accento dinamico da copertina, CoverBackdrop 4-blob, Topbar/Sidebar Rail e controlli Hi-Fi */
const Temi = (() => {
  const SKINS = [
    { id: 'nocturne', name: 'Nocturne', base: 'dark', bg: '#0f0d0b', sf: '#161311', fg: '#f3ede4', ac: '#ddff47', ed: true, rad: 'sharp', note: 'Ossidiana e Volt' },
    { id: 'indigo', name: 'Armony Classico', base: 'dark', bg: '#15172c', sf: '#1e2140', fg: '#f1ece1', ac: '#f4a63c', ed: false, rad: 'soft', note: 'Blu notte e ambra' },
    { id: 'amoled', name: 'AMOLED', base: 'dark', bg: '#000000', sf: '#0b0b0b', fg: '#f4f4f4', ac: '#ddff47', ed: true, rad: 'sharp', note: 'Nero assoluto OLED' },
    { id: 'nord', name: 'Nord', base: 'dark', bg: '#2e3440', sf: '#353c4a', fg: '#eceff4', ac: '#88c0d0', ed: true, rad: 'mid', note: 'Blu artico' },
    { id: 'seppia', name: 'Seppia', base: 'dark', bg: '#1c1712', sf: '#241e17', fg: '#eee2cc', ac: '#e3a857', ed: true, rad: 'sharp', note: 'Carta scura calda' },
    { id: 'grafite', name: 'Grafite', base: 'dark', bg: '#26282c', sf: '#2e3035', fg: '#ffffff', ac: '#ffd166', ed: true, rad: 'mid', note: 'Alto contrasto' },
    { id: 'carta', name: 'Carta', base: 'light', bg: '#f4efe6', sf: '#fbf8f2', fg: '#14110e', ac: '#aed600', ed: true, rad: 'sharp', note: 'Avorio e Volt' },
    { id: 'classico-chiaro', name: 'Armony Chiaro', base: 'light', bg: '#eef0f6', sf: '#ffffff', fg: '#191c38', ac: '#e3962a', ed: false, rad: 'soft', note: 'Chiaro e ambra' },
    { id: 'pastel', name: 'Pastel', base: 'light', bg: '#f5f1fa', sf: '#fbf9fd', fg: '#241f33', ac: '#6a4bc4', ed: true, rad: 'mid', note: 'Lavanda e viola' },
    { id: 'neve', name: 'Neve', base: 'light', bg: '#eceff4', sf: '#f5f7fa', fg: '#232831', ac: '#46699a', ed: true, rad: 'mid', note: 'Chiaro artico' }
  ];
  const ACCENTS = [
    ['#ddff47', 'Volt'], ['#f4a63c', 'Ambra'], ['#ff5c3a', 'Corallo'],
    ['#7ce0ff', 'Ghiaccio'], ['#ff4fa3', 'Fucsia'], ['#88c0d0', 'Artico'], ['#7ce0a6', 'Menta']
  ];
  const mDark = matchMedia('(prefers-color-scheme: dark)');
  const hex2rgb = h => {
    const m = String(h || '').trim().match(/^#?([0-9a-f]{6})$/i);
    return m ? [0, 2, 4].map(i => parseInt(m[1].slice(i, i + 2), 16)) : null;
  };
  const rgb2hex = ([r, g, b]) => '#' + [r, g, b].map(v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
  const lum = ([r, g, b]) => { const f = v => (v /= 255) <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; return .2126 * f(r) + .7152 * f(g) + .0722 * f(b); };
  const contrast = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + .05) / (y + .05); };

  // Deriva accento, testo AA sull'accento e tinta morbida garantendo leggibilità su --bg
  function deriveAccent(hex, bgHex, dark) {
    const rgb = hex2rgb(hex), bg = hex2rgb(bgHex);
    if (!rgb || !bg) return null;
    let [h, s, l] = rgbToHsl(rgb);
    if (dark) { s = Math.max(s, .45); l = Math.min(Math.max(l, .52), .78); }
    else { s = Math.max(s, .45); l = Math.min(Math.max(l, .30), .48); }
    let baseRgb = hslToRgb(h, s, l);
    for (let k = 0; k < 20 && contrast(baseRgb, bg) < 3; k++) {
      l = dark ? Math.min(.88, l + .03) : Math.max(.18, l - .03);
      baseRgb = hslToRgb(h, s, l);
    }
    let tl = l, textRgb = baseRgb;
    for (let k = 0; k < 25 && contrast(textRgb, bg) < 4.5; k++) {
      tl = dark ? Math.min(.92, tl + .03) : Math.max(.14, tl - .03);
      textRgb = hslToRgb(h, s, tl);
    }
    const onAcc = lum(baseRgb) > .35 ? '#0f0d0b' : '#f3ede4';
    return {
      base: rgb2hex(baseRgb),
      text: rgb2hex(textRgb),
      soft: `rgb(${baseRgb.join(' ')} / ${dark ? .15 : .16})`,
      on: onAcc
    };
  }

  let coverAccent = null, coverPal = null, coverTok = 0;
  const coverCache = new Map();

  function isDark() { return P.theme === 'dark' || (P.theme === 'auto' && mDark.matches); }
  function curSkinId() { return isDark() ? (P.skinDark || 'nocturne') : (P.skinLight || 'carta'); }
  function curSkinObj() {
    const id = curSkinId();
    if (id === 'custom' && P.customTheme) return { id: 'custom', name: P.customTheme.name || 'Personalizzato', base: isDark() ? 'dark' : 'light', ed: true, rad: 'sharp', ...P.customTheme };
    return SKINS.find(s => s.id === id) || (isDark() ? SKINS[0] : SKINS[6]);
  }

  function clearInlineAccent() {
    const st = document.documentElement.style;
    ['--accent', '--accent-text', '--accent-soft', '--on-accent'].forEach(k => st.removeProperty(k));
  }
  function clearCustomSkin() {
    const st = document.documentElement.style;
    ['--bg', '--surface', '--surface2', '--ink', '--muted', '--line', '--hairline', '--hairline-s'].forEach(k => st.removeProperty(k));
  }

  function apply() {
    const root = document.documentElement, st = root.style, dark = isDark(), sk = curSkinObj();
    if (P.theme === 'auto') delete root.dataset.theme; else root.dataset.theme = P.theme;
    window.ARMONY_DESKTOP?.setTheme?.(!dark);
    root.dataset.skin = sk.id;
    const fontMode = P.fontMode === 'auto' || !P.fontMode ? (sk.ed ? 'editorial' : 'classic') : P.fontMode;
    root.dataset.font = fontMode;
    const rad = P.radius === 'auto' || !P.radius ? (sk.rad || 'sharp') : P.radius;
    root.dataset.rad = rad;
    root.dataset.density = P.density || 'comfortable';
    root.dataset.grain = P.grain === false ? 'off' : 'on';
    root.dataset.edge = P.edgeLight ? 'on' : 'off';
    root.dataset.knob = P.volKnob === false ? 'off' : 'on';
    root.dataset.dynAccent = P.accentMode === 'cover' ? 'on' : 'off';
    root.dataset.rail = store.get('rail', false) ? 'on' : 'off';
    const sc = Math.max(.85, Math.min(1.3, Number(P.uiScale) || 1));
    st.setProperty('--ui-scale', String(sc));
    const sw = store.get('sideW', 0);
    if (sw >= 190 && sw <= 360 && !store.get('rail', false)) st.setProperty('--side-w', sw + 'px');
    else st.removeProperty('--side-w');

    clearCustomSkin();
    if (sk.id === 'custom' && P.customTheme) {
      const c = P.customTheme, fgRgb = hex2rgb(c.fg) || (dark ? [243, 237, 228] : [20, 17, 14]), bgRgb = hex2rgb(c.bg) || (dark ? [15, 13, 11] : [244, 239, 230]);
      const sf2 = rgb2hex(fgRgb.map((v, i) => Math.round(v * .10 + (hex2rgb(c.sf) || bgRgb)[i] * .90)));
      const mut = rgb2hex(fgRgb.map((v, i) => Math.round(v * .62 + bgRgb[i] * .38)));
      st.setProperty('--bg', c.bg); st.setProperty('--surface', c.sf); st.setProperty('--surface2', sf2);
      st.setProperty('--ink', c.fg); st.setProperty('--muted', mut);
      st.setProperty('--line', `rgb(${fgRgb.join(' ')} / .12)`);
      st.setProperty('--hairline', `rgb(${fgRgb.join(' ')} / .12)`);
      st.setProperty('--hairline-s', `rgb(${fgRgb.join(' ')} / .22)`);
    }

    clearInlineAccent();
    const bgHex = sk.bg || getComputedStyle(root).getPropertyValue('--bg').trim();
    const mode = P.accentMode || 'theme';
    let targetHex = null;
    if (mode === 'fixed' && P.accentColor) targetHex = P.accentColor;
    else if (mode === 'cover' && coverAccent) targetHex = coverAccent;
    else if (sk.id === 'custom' && sk.ac) targetHex = sk.ac;
    if (targetHex) {
      const d = deriveAccent(targetHex, bgHex, dark);
      if (d) {
        st.setProperty('--accent', d.base); st.setProperty('--accent-text', d.text);
        st.setProperty('--accent-soft', d.soft); st.setProperty('--on-accent', d.on);
      }
    }
    const meta = $('#themeColor');
    if (meta) meta.content = getComputedStyle(root).getPropertyValue('--bg').trim();
    if (typeof Wave !== 'undefined' && Wave.g) { Wave.colors(); Wave.draw(); }
    if (typeof paintTheme === 'function') paintTheme();
  }

  // Quantizzazione 16 colori in stile ShadeTube: estrae colore dominante vivace + 4 blob per CoverBackdrop
  function extractCover(url) {
    if (!url) return Promise.resolve(null);
    if (coverCache.has(url)) return coverCache.get(url);
    const p = new Promise(res => {
      const img = new Image(); img.crossOrigin = 'anonymous';
      img.onload = () => {
        try {
          const cv = document.createElement('canvas'); cv.width = cv.height = 36;
          const x = cv.getContext('2d', { willReadFrequently: true });
          x.drawImage(img, 0, 0, 36, 36);
          const d = x.getImageData(0, 0, 36, 36).data;
          const bins = new Map();
          for (let i = 0; i < d.length; i += 4) {
            if (d[i + 3] < 140) continue;
            const qr = d[i] >> 4, qg = d[i + 1] >> 4, qb = d[i + 2] >> 4, k = (qr << 8) | (qg << 4) | qb;
            const b = bins.get(k) || { n: 0, r: 0, g: 0, b: 0 };
            b.n++; b.r += d[i]; b.g += d[i + 1]; b.b += d[i + 2]; bins.set(k, b);
          }
          const top = [...bins.values()].sort((a, b) => b.n - a.n).slice(0, 16).map(b => {
            const rgb = [b.r / b.n, b.g / b.n, b.b / b.n].map(Math.round);
            const [h, s, l] = rgbToHsl(rgb);
            const vivid = s * (1 - Math.abs(l - .52) * 1.3) * Math.sqrt(b.n);
            return { rgb, h, s, l, n: b.n, vivid };
          });
          if (!top.length) return res(null);
          const best = [...top].sort((a, b) => b.vivid - a.vivid)[0];
          const pal = [];
          for (const c of [...top].sort((a, b) => b.vivid - a.vivid)) {
            if (pal.every(p0 => Math.min(Math.abs(p0.h - c.h), 360 - Math.abs(p0.h - c.h)) > 26 || pal.length >= 4)) pal.push(c);
            if (pal.length === 4) break;
          }
          while (pal.length < 4) pal.push(top[pal.length % top.length]);
          res({ accent: best.s > .16 ? rgb2hex(best.rgb) : null, blobs: pal.map(c => c.rgb) });
        } catch { res(null); }
      };
      img.onerror = () => res(null); img.src = url;
    });
    coverCache.set(url, p);
    if (coverCache.size > 60) coverCache.delete(coverCache.keys().next().value);
    return p;
  }

  async function onTrack(t) {
    const tok = ++coverTok;
    const url = t?.coverArt && srv(t.serverId) ? coverUrl(t.coverArt, 160, t.serverId) : '';
    const r = await extractCover(url);
    if (tok !== coverTok) return;
    coverAccent = r?.accent || null;
    coverPal = r?.blobs || null;
    if ((P.accentMode || 'theme') === 'cover') apply();
    Backdrop.set(coverPal);
  }

  // Fluid CoverBackdrop: 4 macchie radiali che derivano a 12 FPS in play, 0 FPS in pausa o reduced-motion
  const Backdrop = {
    cv: null, g: null, pal: null, prev: null, mix: 1, t: 0, timer: 0,
    init() {
      const host = $('#glow'); if (!host || $('#glowCv')) return;
      const cv = document.createElement('canvas'); cv.id = 'glowCv'; cv.width = 120; cv.height = 72;
      host.appendChild(cv); this.cv = cv; this.g = cv.getContext('2d');
      Bus.addEventListener('play', () => this.kick());
      Bus.addEventListener('pause', () => this.kick());
      document.addEventListener('visibilitychange', () => this.kick());
    },
    set(blobs) {
      if (!this.cv) this.init();
      if (!blobs) { this.pal = null; this.cv?.classList.remove('on'); this.stop(); return; }
      this.prev = this.pal || blobs; this.pal = blobs; this.mix = 0;
      this.cv?.classList.add('on'); this.draw(); this.kick();
    },
    stop() { if (this.timer) { clearInterval(this.timer); this.timer = 0; } },
    kick() {
      const active = !!this.pal && !document.hidden && !!document.documentElement.dataset.glow;
      const move = active && !calm() && (isPlaying() || this.mix < 1);
      if (!move) { this.stop(); if (active) this.draw(); return; }
      if (!this.timer) this.timer = setInterval(() => {
        this.t += 84;
        if (this.mix < 1) this.mix = Math.min(1, this.mix + 84 / 1200);
        this.draw();
        if (!isPlaying() && this.mix >= 1) this.stop();
      }, 84);
    },
    draw() {
      const { g, cv, pal, prev, mix } = this; if (!g || !pal) return;
      const w = cv.width, h = cv.height, dark = isDark();
      g.clearRect(0, 0, w, h);
      const pts = [
        [.22 + .10 * Math.sin(this.t * .00022), .28 + .12 * Math.cos(this.t * .00019)],
        [.76 + .11 * Math.cos(this.t * .00017), .24 + .10 * Math.sin(this.t * .00023)],
        [.32 + .12 * Math.sin(this.t * .00015 + 2), .76 + .09 * Math.cos(this.t * .00021)],
        [.72 + .09 * Math.cos(this.t * .00020 + 1), .72 + .11 * Math.sin(this.t * .00016)]
      ];
      const alpha = dark ? .26 : .14;
      for (let i = 0; i < 4; i++) {
        const a = prev ? prev[i] : pal[i], b = pal[i];
        const rgb = [0, 1, 2].map(k => Math.round(a[k] + (b[k] - a[k]) * mix));
        const [px, py] = pts[i], gr = g.createRadialGradient(px * w, py * h, 0, px * w, py * h, w * .56);
        gr.addColorStop(0, `rgb(${rgb.join(' ')} / ${alpha})`);
        gr.addColorStop(1, 'rgb(0 0 0 / 0)');
        g.fillStyle = gr; g.fillRect(0, 0, w, h);
      }
    }
  };

  // Manopola Volume Rotativa Hi-Fi (#volKnob) sincronizzata con #vol, P.volume e Live.volOk()
  const Knob = {
    el: null, muted: 0,
    init() {
      const vol = $('#vol'); if (!vol || $('#volKnob')) return;
      const btn = document.createElement('button');
      btn.id = 'volKnob'; btn.type = 'button'; btn.className = 'vknob';
      btn.setAttribute('role', 'slider'); btn.setAttribute('aria-label', 'Volume (trascina, scorri o clicca per muto)');
      btn.setAttribute('aria-valuemin', '0'); btn.setAttribute('aria-valuemax', '100');
      btn.innerHTML = `<svg viewBox="0 0 36 36" aria-hidden="true">
        <circle class="vk-ring" cx="18" cy="18" r="15"/>
        <path class="vk-arc" id="vkArc" d=""/>
        <line class="vk-needle" id="vkNeedle" x1="18" y1="18" x2="18" y2="6.5"/>
      </svg><span class="vk-tip" id="vkTip">100%</span>`;
      vol.before(btn); this.el = btn;

      const setV = v => {
        v = Math.max(0, Math.min(1, v));
        vol.value = Math.round(v * 100);
        vol.dispatchEvent(new Event('input', { bubbles: true }));
        this.paint(v);
      };
      let y0 = 0, v0 = 0, moved = false;
      btn.addEventListener('pointerdown', e => {
        if (e.button !== 0) return;
        btn.setPointerCapture(e.pointerId); y0 = e.clientY; v0 = (+vol.value || 0) / 100; moved = false;
        btn.classList.add('drag');
      });
      btn.addEventListener('pointermove', e => {
        if (!btn.hasPointerCapture(e.pointerId)) return;
        const dy = y0 - e.clientY; if (Math.abs(dy) > 3) moved = true;
        if (moved) setV(v0 + dy / 110);
      });
      const up = e => {
        if (!btn.hasPointerCapture(e.pointerId)) return;
        btn.releasePointerCapture(e.pointerId); btn.classList.remove('drag');
        if (!moved) {
          const cur = (+vol.value || 0) / 100;
          if (cur > 0) { this.muted = cur; setV(0); } else setV(this.muted || .8);
        }
      };
      btn.addEventListener('pointerup', up); btn.addEventListener('pointercancel', up);
      btn.addEventListener('wheel', e => { e.preventDefault(); setV(((+vol.value || 0) / 100) + (e.deltaY < 0 ? .05 : -.05)); }, { passive: false });
      btn.addEventListener('keydown', e => {
        const cur = (+vol.value || 0) / 100;
        if (e.key === 'ArrowUp' || e.key === 'ArrowRight') { e.preventDefault(); setV(cur + .05); }
        else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') { e.preventDefault(); setV(cur - .05); }
        else if (e.key === 'm' || e.key === 'M') { e.preventDefault(); if (cur > 0) { this.muted = cur; setV(0); } else setV(this.muted || .8); }
      });
      vol.addEventListener('input', () => this.paint((+vol.value || 0) / 100));
      this.paint(P.volume ?? 1);
    },
    paint(v) {
      if (!this.el) return;
      v = Math.max(0, Math.min(1, Number(v) || 0));
      const deg = -135 + v * 270;
      const needle = $('#vkNeedle'), arc = $('#vkArc'), tip = $('#vkTip');
      if (needle) needle.style.transform = `rotate(${deg.toFixed(1)}deg)`;
      if (arc) {
        if (v <= .005) arc.setAttribute('d', '');
        else {
          const a0 = (-225) * Math.PI / 180, a1 = (-225 + v * 270) * Math.PI / 180, r = 15;
          const x0 = 18 + r * Math.cos(a0), y0 = 18 + r * Math.sin(a0), x1 = 18 + r * Math.cos(a1), y1 = 18 + r * Math.sin(a1);
          arc.setAttribute('d', `M${x0.toFixed(2)} ${y0.toFixed(2)} A${r} ${r} 0 ${v * 270 > 180 ? 1 : 0} 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`);
        }
      }
      const pct = Math.round(v * 100);
      if (tip) tip.textContent = pct ? pct + '%' : 'Muto';
      this.el.classList.toggle('muted', pct === 0);
      this.el.setAttribute('aria-valuenow', String(pct));
    }
  };

  // Tooltip timestamp al passaggio del mouse sulla seekbar
  function wireSeekTip() {
    const wrap = $('.wave'), seek = $('#seek'); if (!wrap || !seek || $('#seekTip')) return;
    const tip = document.createElement('span'); tip.id = 'seekTip'; tip.className = 'seek-tip'; wrap.appendChild(tip);
    seek.addEventListener('pointermove', e => {
      if (e.pointerType !== 'mouse') return;
      const d = playDur(); if (!d) return tip.classList.remove('on');
      const r = seek.getBoundingClientRect(), p = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
      tip.textContent = fmt(p * d); tip.style.left = (p * 100) + '%'; tip.classList.add('on');
    });
    seek.addEventListener('pointerleave', () => tip.classList.remove('on'));
  }

  // Frecce ‹ › sugli scaffali desktop (.cards.shelf e .hgrid.shelf)
  function wireShelves(root = $('#view')) {
    if (!root) return;
    root.querySelectorAll('.cards.shelf, .hgrid.shelf').forEach(sh => {
      if (sh.dataset.arrowsWired) return;
      sh.dataset.arrowsWired = '1';
      const head = sh.previousElementSibling;
      if (!head || !head.classList.contains('shelf-head')) return;
      if (head.querySelector('.shelf-arrows')) return;
      const box = document.createElement('span'); box.className = 'shelf-arrows';
      box.innerHTML = `<button type="button" data-dir="-1" aria-label="Scorri indietro"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M15 6l-6 6 6 6"/></svg></button>
        <button type="button" data-dir="1" aria-label="Scorri avanti"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M9 6l6 6-6 6"/></svg></button>`;
      const more = head.querySelector('a');
      if (more) more.before(box); else head.appendChild(box);
      box.onclick = e => {
        const b = e.target.closest('button'); if (!b) return;
        sh.scrollBy({ left: Number(b.dataset.dir) * Math.max(320, sh.clientWidth * .75), behavior: calm() ? 'auto' : 'smooth' });
      };
    });
  }

  function wireChrome() {
    Backdrop.init();
    Knob.init();
    wireSeekTip();

    // Topbar desktop: indietro, avanti, sorgente, ricerca
    $('#tbBack')?.addEventListener('click', () => history.back());
    $('#tbFwd')?.addEventListener('click', () => history.forward());
    $('#tbSrc')?.addEventListener('click', () => typeof ctxDialog === 'function' && ctxDialog());
    $('#tbSearch')?.addEventListener('click', () => {
      if (typeof Palette !== 'undefined') Palette.open();
      else if (location.hash.startsWith('#/cerca')) $('#q')?.focus();
      else { if (typeof searchFocus !== 'undefined') searchFocus = true; location.hash = '#/cerca'; }
    });

    // Sidebar Icon Rail (Ctrl+B) + ridimensionamento
    const toggleRail = () => { store.set('rail', !store.get('rail', false)); apply(); };
    $('#sideFold')?.addEventListener('click', toggleRail);
    const rz = $('#sideResize');
    if (rz) {
      let dragging = false;
      rz.addEventListener('pointerdown', e => {
        if (e.button !== 0 || store.get('rail', false)) return;
        dragging = true; rz.setPointerCapture(e.pointerId); document.body.style.userSelect = 'none';
      });
      rz.addEventListener('pointermove', e => {
        if (!dragging) return;
        const w = Math.max(196, Math.min(360, Math.round(e.clientX)));
        document.documentElement.style.setProperty('--side-w', w + 'px');
        store.set('sideW', w);
      });
      const stopRz = e => {
        if (!dragging) return; dragging = false; document.body.style.userSelect = '';
        try { rz.releasePointerCapture(e.pointerId); } catch {}
      };
      rz.addEventListener('pointerup', stopRz); rz.addEventListener('pointercancel', stopRz);
    }

    // Scorciatoie Ctrl+B (rail) e Ctrl + / - / 0 (scala UI)
    addEventListener('keydown', e => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      if (e.key.toLowerCase() === 'b' && !e.target.closest('input,textarea,select')) { e.preventDefault(); toggleRail(); }
      else if (e.key === '=' || e.key === '+') { e.preventDefault(); P.uiScale = Math.min(1.3, +(((P.uiScale || 1) + .05).toFixed(2))); savePrefs(); apply(); toast(`Scala ${Math.round(P.uiScale * 100)}%`); }
      else if (e.key === '-') { e.preventDefault(); P.uiScale = Math.max(.85, +(((P.uiScale || 1) - .05).toFixed(2))); savePrefs(); apply(); toast(`Scala ${Math.round(P.uiScale * 100)}%`); }
      else if (e.key === '0' && !e.target.closest('input,textarea,select')) { e.preventDefault(); P.uiScale = 1; savePrefs(); apply(); toast('Scala 100%'); }
    });

    mDark.addEventListener?.('change', apply);
    Bus.addEventListener('track', e => onTrack(e.detail));
    // Aggiorna la pillola sorgente nella topbar (in stile ShadeTube: server + YouTube Music)
    const syncSrc = () => {
      const el = $('#tbSrc'); if (!el) return;
      const s = srv(), ytm = typeof Fonti !== 'undefined' && Fonti.ytmOk();
      const q = currentTrack()?.ytm ? 'YouTube Music' : (QUALITIES[activeQuality()]?.short || '');
      const extra = ytm && q !== 'YouTube Music' ? ' · YTM' : '';
      el.innerHTML = `<i></i><span>${esc(s ? s.name : 'Nessun server')}${q ? ' · ' + esc(q) : ''}${extra}</span>`;
    };
    Bus.addEventListener('track', syncSrc);
    new MutationObserver(syncSrc).observe($('#ctxBtn'), { childList: true, subtree: true });
    syncSrc();
  }

  // Theme Studio in Impostazioni → Aspetto (Desktop + Mobile + Android)
  function renderStudio(box) {
    if (!box) return;
    const wire = (s, active, slot) => `<button type="button" class="ts-card${active ? ' on' : ''}" data-slot="${slot}" data-sid="${s.id}">
      <span class="ts-wire" style="--w-bg:${s.bg};--w-sf:${s.sf};--w-fg:${s.fg};--w-ac:${s.ac}">
        <span class="ws"><i></i><i></i><i></i></span>
        <span class="wm"><span class="wm-t"><i></i><i></i></span><span class="wm-p"></span></span>
        <span class="wb"><i></i></span>
      </span>
      <b>${esc(s.name)}</b><small>${esc(s.note || '')}</small>
    </button>`;
    const cust = P.customTheme || { name: 'Il mio tema', bg: '#12100e', sf: '#1a1714', fg: '#f3ede4', ac: '#ddff47' };
    const cr = contrast(hex2rgb(cust.fg) || [243, 237, 228], hex2rgb(cust.bg) || [18, 16, 14]);
    const crCls = cr >= 7 ? 'ok' : cr >= 4.5 ? 'ok' : 'bad';
    const crLbl = cr >= 7 ? `AAA ${cr.toFixed(1)}:1` : cr >= 4.5 ? `AA ${cr.toFixed(1)}:1` : `Basso ${cr.toFixed(1)}:1`;

    const darks = SKINS.filter(s => s.base === 'dark'), lights = SKINS.filter(s => s.base === 'light');
    box.innerHTML = `<div class="panel stack">
      <div class="row between"><div><b>Modalità</b><br><small style="color:var(--muted)">Scegli scuro, chiaro o segui il sistema (puoi impostare un tema diverso per ciascuna modalità).</small></div>
        <div class="seg">${[['auto', 'Sistema'], ['dark', 'Scuro'], ['light', 'Chiaro']].map(([v, l]) => `<label><input type="radio" name="theme" value="${v}" ${P.theme === v ? 'checked' : ''}><span>${l}</span></label>`).join('')}</div>
      </div>

      <p class="mono-label" style="margin:var(--s2) 0 0">Temi scuri</p>
      <div class="ts-grid">${darks.map(s => wire(s, (P.skinDark || 'nocturne') === s.id, 'skinDark')).join('')}
        ${wire({ id: 'custom', name: cust.name || 'Personalizzato', bg: cust.bg, sf: cust.sf, fg: cust.fg, ac: cust.ac, note: 'I tuoi colori' }, (P.skinDark || 'nocturne') === 'custom', 'skinDark')}
      </div>

      <p class="mono-label" style="margin:var(--s3) 0 0">Temi chiari</p>
      <div class="ts-grid">${lights.map(s => wire(s, (P.skinLight || 'carta') === s.id, 'skinLight')).join('')}
        ${wire({ id: 'custom', name: cust.name || 'Personalizzato', bg: cust.bg, sf: cust.sf, fg: cust.fg, ac: cust.ac, note: 'I tuoi colori' }, (P.skinLight || 'carta') === 'custom', 'skinLight')}
      </div>

      <details class="fedopt" style="margin-top:var(--s2)" ${(P.skinDark === 'custom' || P.skinLight === 'custom') ? 'open' : ''}>
        <summary>Editor tema personalizzato <span class="wcag-pill ${crCls}" id="tsWcag" style="margin-left:8px">${crLbl}</span></summary>
        <div class="stack">
          <div class="ts-cust">
            <label class="ts-pick"><input type="color" id="tcBg" value="${esc(cust.bg)}"><span>Sfondo<code>${esc(cust.bg)}</code></span></label>
            <label class="ts-pick"><input type="color" id="tcSf" value="${esc(cust.sf)}"><span>Superficie<code>${esc(cust.sf)}</code></span></label>
            <label class="ts-pick"><input type="color" id="tcFg" value="${esc(cust.fg)}"><span>Testo<code>${esc(cust.fg)}</code></span></label>
            <label class="ts-pick"><input type="color" id="tcAc" value="${esc(cust.ac)}"><span>Accento<code>${esc(cust.ac)}</code></span></label>
          </div>
          <div class="row">
            <button type="button" class="btn sm primary" id="tcUse">Usa questo tema</button>
            <button type="button" class="btn sm" id="tcExp">Esporta JSON</button>
            <button type="button" class="btn sm" id="tcImp">Importa JSON</button>
          </div>
        </div>
      </details>
    </div>

    <div class="panel stack">
      <p class="mono-label" style="margin:0">Colore d'accento</p>
      <div class="seg">${[['theme', 'Del tema'], ['cover', 'Dalla copertina'], ['fixed', 'Fisso']].map(([v, l]) => `<label><input type="radio" name="accentMode" value="${v}" ${(P.accentMode || 'theme') === v ? 'checked' : ''}><span>${l}</span></label>`).join('')}</div>
      <div class="ts-swatches" id="tsSw" ${(P.accentMode || 'theme') === 'fixed' ? '' : 'hidden'}>
        ${ACCENTS.map(([h, n]) => `<button type="button" class="ts-sw${(P.accentColor || '#ddff47').toLowerCase() === h ? ' on' : ''}" data-ac="${h}" style="--sw:${h}" title="${n}" aria-label="${n}"></button>`).join('')}
        <label class="ts-pick" style="padding:3px 8px"><input type="color" id="tsAcPick" value="${esc(P.accentColor || '#ddff47')}"><span><code>${esc(P.accentColor || '#ddff47')}</code></span></label>
      </div>
      <p class="small" style="color:var(--muted);margin:0">«Dalla copertina» estrae il colore più vivo del disco in ascolto e lo sfuma su pulsanti e barra in 600 ms mantenendo il contrasto leggibile.</p>
    </div>

    <div class="panel stack">
      <p class="mono-label" style="margin:0">Geometria, carattere e controlli Hi-Fi</p>
      <div class="grid2">
        <label class="f">Angoli superfici<select id="tsRad">${[['auto', 'Del tema'], ['sharp', 'Architettonici (2 px)'], ['mid', 'Equilibrati (6 px)'], ['soft', 'Morbidi (12 px)']].map(([v, l]) => `<option value="${v}" ${(P.radius || 'auto') === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
        <label class="f">Tipografia<select id="tsFont">${[['auto', 'Del tema'], ['editorial', 'Nocturne (Bricolage + Mono)'], ['classic', 'Armony Classico (Figtree)']].map(([v, l]) => `<option value="${v}" ${(P.fontMode || 'auto') === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
        <label class="f">Densità elenchi<select id="tsDens">${[['comfortable', 'Comoda'], ['compact', 'Compatta']].map(([v, l]) => `<option value="${v}" ${(P.density || 'comfortable') === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
        <label class="f desk-only">Scala interfaccia (<span id="tsScV">${Math.round((P.uiScale || 1) * 100)}%</span>)<input type="range" id="tsSc" min="85" max="130" step="5" value="${Math.round((P.uiScale || 1) * 100)}"></label>
      </div>
      <label class="check"><input type="checkbox" id="tsGrain" ${P.grain !== false ? 'checked' : ''}><span>Grana analogica sottile<small>Micro-texture impercettibile sui fondi scuri per togliere il banding dei gradienti.</small></span></label>
      <label class="check desk-only"><input type="checkbox" id="tsKnob" ${P.volKnob !== false ? 'checked' : ''}><span>Manopola volume rotativa Hi-Fi<small>Trascina su/giù, usa la rotella del mouse o clicca per il muto. Spenta, torna il cursore classico.</small></span></label>
      <label class="check"><input type="checkbox" id="tsWave" ${P.seekWave !== false ? 'checked' : ''}><span>Onda viva sulla barra di avanzamento<small>Spenta, la barra resta una linea dritta minimalista con la testina verticale.</small></span></label>
      <label class="check desk-only"><input type="checkbox" id="tsEdge" ${P.edgeLight ? 'checked' : ''}><span>Luce sul bordo della finestra<small>Un sottile fascio luminoso nell'accento scorre lungo il perimetro mentre la musica suona.</small></span></label>
      ${typeof tabsOf === 'function' ? `<div class="tbset"><span class="grow"><b>Barra in basso (telefono)</b><small>${tabsOf().map(h => NAV.find(n => n[0] === h)?.[1] || h).join(' · ')}</small></span><button type="button" class="btn sm" data-act="tabsedit">Personalizza</button></div>` : ''}
    </div>`;

    // Wire events
    box.querySelectorAll('[name=theme]').forEach(r => r.onchange = () => { P.theme = r.value; savePrefs(); apply(); });
    box.querySelectorAll('.ts-card').forEach(b => b.onclick = () => {
      P[b.dataset.slot] = b.dataset.sid;
      if (b.dataset.slot === 'skinDark' && P.theme === 'light') P.theme = 'dark';
      if (b.dataset.slot === 'skinLight' && P.theme === 'dark') P.theme = 'light';
      savePrefs(); apply(); renderStudio(box);
    });
    const readCust = () => {
      const c = { name: cust.name || 'Personalizzato', bg: $('#tcBg').value, sf: $('#tcSf').value, fg: $('#tcFg').value, ac: $('#tcAc').value };
      P.customTheme = c;
      ['tcBg', 'tcSf', 'tcFg', 'tcAc'].forEach(id => { const el = $('#' + id); if (el) el.nextElementSibling.querySelector('code').textContent = el.value; });
      const ratio = contrast(hex2rgb(c.fg), hex2rgb(c.bg)), w = $('#tsWcag');
      if (w) { w.className = 'wcag-pill ' + (ratio >= 4.5 ? 'ok' : 'bad'); w.textContent = (ratio >= 7 ? 'AAA ' : ratio >= 4.5 ? 'AA ' : 'Basso ') + ratio.toFixed(1) + ':1'; }
      savePrefs(); if (P.skinDark === 'custom' || P.skinLight === 'custom') apply();
    };
    ['tcBg', 'tcSf', 'tcFg', 'tcAc'].forEach(id => $('#' + id)?.addEventListener('input', readCust));
    $('#tcUse')?.addEventListener('click', () => { readCust(); P[isDark() ? 'skinDark' : 'skinLight'] = 'custom'; savePrefs(); apply(); renderStudio(box); toast('Tema personalizzato applicato.'); });
    $('#tcExp')?.addEventListener('click', () => {
      readCust();
      const blob = new Blob([JSON.stringify(P.customTheme, null, 2)], { type: 'application/json' });
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'armony-tema.json'; a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    });
    $('#tcImp')?.addEventListener('click', () => {
      const inp = document.createElement('input'); inp.type = 'file'; inp.accept = '.json,application/json';
      inp.onchange = async () => {
        try {
          const j = JSON.parse(await inp.files[0].text());
          const bg = j.bg || j.keys?.background || j.color?.bg?.base;
          const sf = j.sf || j.keys?.surface || j.color?.bg?.raised;
          const fg = j.fg || j.keys?.text || j.color?.fg?.primary;
          const ac = j.ac || j.keys?.accent || j.color?.accent?.base;
          if (!hex2rgb(bg) || !hex2rgb(fg)) throw new Error('File tema non valido');
          P.customTheme = { name: j.name || 'Importato', bg, sf: hex2rgb(sf) ? sf : bg, fg, ac: hex2rgb(ac) ? ac : '#ddff47' };
          P[isDark() ? 'skinDark' : 'skinLight'] = 'custom';
          savePrefs(); apply(); renderStudio(box); toast(`Tema «${P.customTheme.name}» importato.`);
        } catch (e) { toast(e.message || 'Errore importazione tema.'); }
      };
      inp.click();
    });

    box.querySelectorAll('[name=accentMode]').forEach(r => r.onchange = () => {
      P.accentMode = r.value; savePrefs();
      $('#tsSw').hidden = P.accentMode !== 'fixed';
      if (P.accentMode === 'cover' && currentTrack()) onTrack(currentTrack()); else apply();
    });
    box.querySelectorAll('[data-ac]').forEach(b => b.onclick = () => {
      P.accentColor = b.dataset.ac; savePrefs(); apply();
      box.querySelectorAll('[data-ac]').forEach(x => x.classList.toggle('on', x === b));
      const pk = $('#tsAcPick'); if (pk) { pk.value = P.accentColor; pk.nextElementSibling.querySelector('code').textContent = P.accentColor; }
    });
    $('#tsAcPick')?.addEventListener('input', e => {
      P.accentColor = e.target.value; e.target.nextElementSibling.querySelector('code').textContent = P.accentColor;
      savePrefs(); apply();
    });
    $('#tsRad').onchange = e => { P.radius = e.target.value; savePrefs(); apply(); };
    $('#tsFont').onchange = e => { P.fontMode = e.target.value; savePrefs(); apply(); };
    $('#tsDens').onchange = e => { P.density = e.target.value; savePrefs(); apply(); };
    $('#tsSc')?.addEventListener('input', e => {
      P.uiScale = (+e.target.value) / 100; $('#tsScV').textContent = e.target.value + '%';
      savePrefs(); apply();
    });
    $('#tsGrain').onchange = e => { P.grain = e.target.checked; savePrefs(); apply(); };
    $('#tsKnob')?.addEventListener('change', e => { P.volKnob = e.target.checked; savePrefs(); apply(); });
    $('#tsWave').onchange = e => { P.seekWave = e.target.checked; savePrefs(); Wave.set(isPlaying()); };
    $('#tsEdge')?.addEventListener('change', e => { P.edgeLight = e.target.checked; savePrefs(); apply(); });
    rangeFill($('#tsSc'));
  }

  return { SKINS, ACCENTS, apply, onTrack, Backdrop, Knob, wireChrome, wireShelves, renderStudio, deriveAccent };
})();
try { Temi.apply(); } catch {}
