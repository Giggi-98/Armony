'use strict';

const api = window.ARMONY_LAUNCHER;
const urlInput = document.getElementById('urlInput');
const connectBtn = document.getElementById('connectBtn');
const testBtn = document.getElementById('testBtn');
const statusMsg = document.getElementById('statusMsg');
const recentCard = document.getElementById('recentCard');
const recentList = document.getElementById('recentList');
const chkTray = document.getElementById('chkTray');
const chkAutoSync = document.getElementById('chkAutoSync');
const verLine = document.getElementById('verLine');

function setStatus(text, kind = '') {
  statusMsg.textContent = text;
  statusMsg.className = 'status' + (kind ? ' ' + kind : '');
}

function renderRecent(list) {
  recentList.replaceChildren();
  const items = Array.isArray(list) ? list : [];
  recentCard.hidden = items.length === 0;
  for (const item of items) {
    const li = document.createElement('li');
    li.className = 'recent-item';

    const meta = document.createElement('div');
    meta.className = 'recent-meta';
    const title = document.createElement('b');
    title.textContent = item.name || item.url;
    const sub = document.createElement('small');
    sub.textContent = item.url;
    meta.append(title, sub);

    const openBtn = document.createElement('button');
    openBtn.type = 'button';
    openBtn.className = 'btn sm primary';
    openBtn.textContent = 'Apri';
    openBtn.addEventListener('click', () => connect(item.url, item.name || ''));

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'btn sm';
    delBtn.textContent = 'Rimuovi';
    delBtn.addEventListener('click', async () => {
      const st = await api.removeRecent(item.url);
      renderRecent(st.recentServers);
    });

    li.append(meta, openBtn, delBtn);
    recentList.appendChild(li);
  }
}

async function probe(rawUrl) {
  const val = String(rawUrl || '').trim();
  if (!val) {
    setStatus('Inserisci l\'indirizzo del server Armony.', 'err');
    return null;
  }
  setStatus('Contatto il server Armony…');
  connectBtn.disabled = true;
  testBtn.disabled = true;
  try {
    const res = await api.probeServer(val);
    if (!res.ok) {
      setStatus(res.error || 'Server Armony non raggiungibile.', 'err');
      return null;
    }
    urlInput.value = res.url;
    setStatus(`Trovato Armony ${res.version || ''} (${res.name || res.url})`, 'ok');
    return res;
  } finally {
    connectBtn.disabled = false;
    testBtn.disabled = false;
  }
}

async function connect(rawUrl, knownName = '') {
  const info = await probe(rawUrl);
  if (!info) return;
  setStatus('Apertura di Armony…', 'ok');
  await api.connectServer(info.url, knownName || info.name || '');
}

testBtn.addEventListener('click', () => probe(urlInput.value));
connectBtn.addEventListener('click', () => connect(urlInput.value));
urlInput.addEventListener('keydown', e => {
  if (e.key === 'Enter') connect(urlInput.value);
});

chkTray.addEventListener('change', () => api.setPrefs({ closeToTray: chkTray.checked }));
chkAutoSync.addEventListener('change', () => api.setPrefs({ autoSyncSpotify: chkAutoSync.checked }));

(async () => {
  const st = await api.getState();
  if (st.version) {
    verLine.textContent = `Armony Desktop v${st.version} · ponte di sincronizzazione Spotify & YouTube Music`;
  }
  if (st.serverUrl) urlInput.value = st.serverUrl;
  chkTray.checked = Boolean(st.closeToTray);
  chkAutoSync.checked = Boolean(st.autoSyncSpotify);
  renderRecent(st.recentServers);
  urlInput.focus();
})();
