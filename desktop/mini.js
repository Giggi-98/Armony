'use strict';

const api = window.ARMONY_MINI;
const artImg = document.getElementById('artImg');
const trackTitle = document.getElementById('trackTitle');
const trackArtist = document.getElementById('trackArtist');
const lyrCur = document.getElementById('lyrCur');
const lyrNext = document.getElementById('lyrNext');
const playBtn = document.getElementById('playBtn');
const prevBtn = document.getElementById('prevBtn');
const nextBtn = document.getElementById('nextBtn');
const modeBtn = document.getElementById('modeBtn');
const pinBtn = document.getElementById('pinBtn');
const expandBtn = document.getElementById('expandBtn');
const closeBtn = document.getElementById('closeBtn');
const progWrap = document.getElementById('progWrap');
const progFill = document.getElementById('progFill');

let currentDur = 0;

function paint(data) {
  if (!data) return;
  if (data.mode) {
    document.body.className = 'mode-' + data.mode;
  }
  if (typeof data.alwaysOnTop === 'boolean') {
    pinBtn.classList.toggle('active', data.alwaysOnTop);
  }
  const st = data.player || data;
  if ('title' in st) {
    trackTitle.textContent = st.title || 'Armony';
    trackArtist.textContent = st.artist || (st.title ? '' : 'In attesa di riproduzione…');
    playBtn.textContent = st.playing ? '⏸' : '▶';
    lyrCur.textContent = st.lyricCur || '';
    lyrNext.textContent = st.lyricNext || '';
    if (st.cover && (st.cover.startsWith('http://') || st.cover.startsWith('https://') || st.cover.startsWith('data:'))) {
      if (artImg.src !== st.cover) artImg.src = st.cover;
    } else if (!st.cover) {
      artImg.src = 'assets/icon.png';
    }
    currentDur = Number(st.dur) || 0;
    const pct = currentDur > 0 ? Math.max(0, Math.min(100, (Number(st.pos) || 0) / currentDur * 100)) : 0;
    progFill.style.width = pct.toFixed(2) + '%';
  }
}

playBtn.addEventListener('click', () => api.command('toggle'));
prevBtn.addEventListener('click', () => api.command('prev'));
nextBtn.addEventListener('click', () => api.command('next'));
modeBtn.addEventListener('click', async () => paint(await api.cycleMode()));
pinBtn.addEventListener('click', async () => paint(await api.togglePin()));
expandBtn.addEventListener('click', () => api.showMain());
closeBtn.addEventListener('click', () => api.close());

progWrap.addEventListener('click', e => {
  if (!currentDur) return;
  const rect = progWrap.getBoundingClientRect();
  const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
  api.command('seek', ratio * currentDur);
});

api.onUpdate(paint);
api.getState().then(paint);
