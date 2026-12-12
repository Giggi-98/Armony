'use strict';

const api = window.ARMONY_LAUNCHER;
const serverForm = document.getElementById('serverForm');
const urlInput = document.getElementById('urlInput');
const connectBtn = document.getElementById('connectBtn');
const testBtn = document.getElementById('testBtn');
const statusMsg = document.getElementById('statusMsg');
const recentCard = document.getElementById('recentCard');
const recentList = document.getElementById('recentList');
const chkTray = document.getElementById('chkTray');
const chkAutoSync = document.getElementById('chkAutoSync');
const verLine = document.getElementById('verLine');
let pending = false;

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
    openBtn.className = 'btn sm recent-open';
    openBtn.textContent = 'Apri';
    openBtn.setAttribute('aria-label', `Apri ${item.name || item.url}`);
    openBtn.disabled = pending;
    openBtn.addEventListener('click', () => checkServer(item.url, true, item.name));

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'btn sm';
    delBtn.textContent = 'Rimuovi';
    delBtn.setAttribute('aria-label', `Rimuovi ${item.name || item.url}`);
    delBtn.addEventListener('click', async () => {
      const st = await api.removeRecent(item.url);
      renderRecent(st.recentServers);
    });

    li.append(meta, openBtn, delBtn);
    recentList.appendChild(li);
  }
}

function setBusy(busy) {
  pending = busy;
  serverForm.setAttribute('aria-busy', String(busy));
  urlInput.readOnly = busy;
  connectBtn.disabled = testBtn.disabled = busy;
  recentList.querySelectorAll('.recent-open').forEach(button => button.disabled = busy);
}

function setAddressError(invalid) {
  if (invalid) urlInput.setAttribute('aria-invalid', 'true');
  else urlInput.removeAttribute('aria-invalid');
  urlInput.setAttribute('aria-describedby', invalid ? 'urlHint statusMsg' : 'urlHint');
}

async function checkServer(rawUrl, open = false, knownName = '') {
  if (pending) return;
  const url = rawUrl.trim();
  if (!url) {
    setStatus('Inserisci l’indirizzo del server Armony.', 'err');
    setAddressError(true);
    urlInput.focus();
    return;
  }
  const active = document.activeElement;
  setAddressError(false);
  setStatus('Contatto il server Armony…');
  setBusy(true);
  try {
    const info = await api.probeServer(url);
    if (!info.ok) {
      setStatus(info.error || 'Server Armony non raggiungibile.', 'err');
      setAddressError(info.invalidUrl === true);
      return;
    }
    urlInput.value = info.url;
    if (!open) {
      setStatus(`Server raggiungibile · ${info.name || info.url}${info.version ? ` · v${info.version}` : ''}`, 'ok');
      return;
    }
    setStatus('Apertura di Armony…');
    const result = await api.connectServer(info.url, knownName || info.name || '');
    if (!result.ok) setStatus('Impossibile aprire Armony. Riprova.', 'err');
  } catch {
    setStatus('Collegamento interrotto. Riprova.', 'err');
  } finally {
    setBusy(false);
    if (document.activeElement === document.body) (urlInput.hasAttribute('aria-invalid') ? urlInput : active).focus();
  }
}

testBtn.addEventListener('click', () => checkServer(urlInput.value));
serverForm.addEventListener('submit', e => {
  e.preventDefault();
  checkServer(urlInput.value, true);
});
urlInput.addEventListener('input', () => {
  setAddressError(false);
  setStatus('');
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
