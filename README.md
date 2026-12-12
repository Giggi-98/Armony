# Armony

**La musica della vostra compagnia, dai vostri server.**

Armony è un'app musicale in stile Spotify che gira su un server tuo: un Raspberry, un NAS, un vecchio PC. Usa [Navidrome](https://www.navidrome.org) per la libreria e ci aggiunge tutto il resto: ascolto insieme agli amici, download, importazione da Spotify, statistiche, un'app Android che funziona anche senza server, e server di amici collegati fra loro.

[![Ultima versione](https://img.shields.io/github/v/release/Giggi-98/Armony?label=versione&color=f4a63c)](https://github.com/Giggi-98/Armony/releases/latest)

Il manuale completo, in italiano semplice, è [`LEGGIMI.md`](LEGGIMI.md).

---

## Cosa fa

**Ascoltare**
- Web app (si installa come app sul telefono e sul PC), **app Android** e **app Desktop (Windows e Linux)** con System Tray, scorciatoie multimediali globali e **Mini-Player** sempre in primo piano in 3 modalità (Striscia, Quadrato, Ampio con testi sincronizzati).
- Qualità fino all'originale (FLAC), dissolvenza fra i brani e **AutoMix DJ** (±6% beat-match), normalizzazione del volume e **Loudness 4 livelli** fino a −7 LUFS, equalizzatore a 10 bande (anche **automatico**), **AutoEq cuffie** su 8.850 modelli, **Crossfeed** Bauer/bs2b, **Riordino armonico** (Camelot + BPM), **SponsorBlock**, protezione dai gracchi, volume notte, timer.
- Testi sincronizzati come Spotify (anche parola-per-parola e duetti, traslitterazione offline, Tap-to-Sync, Share Card e ricerca da una frase), visualizzatore a 4 modalità a tutto schermo (PC e telefono), mini-player Picture-in-Picture, **Theme Studio** con 10 temi curati, radio da un brano o da un artista, mix pronti e **mix del giorno** sui tuoi artisti preferiti.
- **Cache dei brani** come Spotify: i prossimi della coda arrivano prima che servano e partono subito, anche senza rete. L'app si apre all'istante anche in 5G.
- Sul telefono si usa come Spotify: mini lettore da scorrere, lettore a tutto schermo, menu del profilo, tieni premuto per il menu di un brano, coda con «Prossimi in coda» e brani simili quando finisce.
- Menu, ordinamenti, **Command Palette (`Ctrl+K`)** con oltre 40 scorciatoie riconfigurabili, **Multi-Coda nominata** (fino a 10 code) con drag-and-drop, **Anteprima 20s**, **Sessione privata**, **Pausa 30 giorni**, **Blocklist** e **filtro musica AI**; sul computer, **tasto destro** su brani, album, artisti e playlist per tutte le azioni.

**Più dispositivi, una sola musica**
- Avvii sul telefono e il PC diventa il telecomando, o viceversa; "Dove suona" sposta la musica da un dispositivo all'altro dallo stesso punto. Se un'app si chiude male, si riaggancia da sola.
- Riconosce le cuffie Bluetooth (col nome) e mette in pausa quando le stacchi.
- **TV e casse di casa**: smart TV, casse DLNA, Chromecast e Android TV compaiono in «Dove suona», col volume dal telefono; con il Bluetooth del server anche casse Bluetooth e Alexa; **Tutta la casa** (Snapcast) suona in sincrono in ogni stanza.
- **Sveglia** con il mix del giorno o una playlist su una TV o una cassa, e **Home Assistant** che vede e comanda la musica.
- **Chiavi API** per i programmi del tuo homelab: vedono in tempo reale cosa succede e, se vuoi, comandano (solo da casa o da Tailscale).

**Insieme agli amici**
- **Jam**: ascoltate la stessa musica nello stesso momento, ognuno dal suo telefono; proposte, voti, reazioni. Cifrata da un capo all'altro.
- **Amici dal vivo**: chi sta ascoltando cosa sul server, in tempo reale, e cosa fa (download, playlist, Jam).
- **Jam Radio**: stazioni che girano all'infinito sul server; ti sintonizzi e senti lo stesso punto degli altri, tipo Discord. Anche quelle dei server collegati.
- Gli amici si creano un account da soli con un invito, oppure li crei tu in un attimo: mandi un link o un QR e al primo ingresso scelgono la loro password. Per ognuno decidi cosa può fare (playlist proprie, vedere quelle degli altri, scaricare, caricare, radio…).

- **Bot di Telegram e Discord**: cerca, scarica e comanda la musica da una chat, notifiche lì, canali che raccontano cosa ascolta il gruppo, e musica nel canale vocale di Discord.
- **Playlist collaborative**, «Manda a un amico», il mix di due amici con la vostra affinità.

**La libreria**
- Download da YouTube, SoundCloud e centinaia di siti (yt-dlp), con copertina e metadati; caricamento di file dal dispositivo. La coda va a turno fra gli utenti; un brano già in libreria non entra due volte.
- **YouTube Music e sincronizzazione Spotify** sulla stessa utenza: catalogo e streaming diretto da YouTube Music (anche verso TV/casse e con salvataggio in libreria in un tocco), auto-sync da link pubblici Spotify/YTM, importazione `my_spotify_data.zip` e CSV Exportify, più **accesso integrato senza Client ID tramite App Desktop Armony** che sincronizza playlist private e «Brani che ti piacciono» verso il server per tutti i tuoi dispositivi.
- **Scelta della versione giusta**: il server confronta più candidati e scarta live, cover e audio scadente; nelle informazioni del brano vedi da dove arriva il file e in che formato, e se è sbagliato ne scegli un'altra versione con un tocco.
- **Cerca anche fuori dalla libreria** (con anteprima di 30 secondi), **nuove uscite** dei tuoi artisti, volume uniforme sui brani scaricati, playlist da riordinare trascinando, cronologia degli ascolti.
- **Notifiche**: campanella con importazioni e download finiti, Jam degli amici e dispositivi da approvare, anche come avvisi del telefono o del computer.
- Album completi: le tracce che mancano compaiono al loro posto e si scaricano con un tocco.
- **Radio da internet** pronte per tutti, cercate nel catalogo Radio Browser.
- **Video**: lettore video con modalità **Cinema**, **Ambilight**, sottotitoli `.vtt`/`.srt`, capitoli, posizione sincronizzata fra dispositivi, «Continua a guardare», mini-lettore flottante e **Video Mode** sincronizzato dentro *In riproduzione*.
- **Scoperta e Statistiche**: **Daylist** per fascia oraria, **Smart Shuffle** con «Perché questo brano?», **Stazioni radio su misura**, **Personalizza Home**, grafico 12 mesi, heatmap 7×24, **Mappa del Mondo degli Artisti** (Equal Earth), **Wrapped Story** PNG `1080×1920` e **Jam Orbitale**.
- Cartelle di playlist, come su Spotify.
- Modifica di titoli, artisti e copertine; eliminazione dei brani; statistiche d'ascolto, tue e di tutto il server (quante volte è stato ascoltato ogni brano e da chi), con l'immagine da condividere tua e del gruppo.

**Per chi gestisce il server**
- **Stato del server**: processore, memoria, rete, chi sta ascoltando cosa, dispositivi collegati, coda dei download, con l'andamento dell'ultima ora e del giorno.
- **Registro eventi**: errori e situazioni incerte del server e dei telefoni in un posto solo, da copiare e mandare a chi ripara.
- **Aggiornamenti sicuri**: un tasto, una copia dei database prima di ogni versione (più una ogni notte), ritorno automatico alla versione di prima se la nuova non parte, e solo versioni firmate.
- Pensato per stare su internet: Navidrome raggiungibile solo da Armony, chiavi per dispositivo, limiti ai tentativi di password.

**Server collegati**
- Colleghi il tuo server a quello di un amico (con un codice di sicurezza da confrontare): in Cerca compare "Nella rete" con i loro brani, anche degli amici dei vostri amici. Li ascolti subito o li copi nella tua libreria. La pagina **Rete** mostra la mappa. Per ogni collegamento scegli il verso: vi vedete a vicenda, solo tu offri o solo tu ricevi. Funziona anche per i server dietro NAT, senza porte aperte: si appoggiano a uno raggiungibile e la rete si forma da sola, a maglia o a stella. Non serve nemmeno un indirizzo pubblico: chi non ce l'ha lascia vuoto il campo e incolla l'invito del server raggiungibile. Ti puoi **abbonare** alle playlist pubbliche degli amici: ne hai una copia che resta uguale all'originale.

**App Android**
- Musica a schermo spento, comandi nella notifica, aggiornamenti dall'app stessa.
- Funziona **anche senza server** con la musica del telefono; il server diventa la copia di sicurezza.
- Si scarica con un QR code (Impostazioni → App Android) o da [questo link](https://github.com/Giggi-98/Armony/releases/latest/download/armony.apk), che porta sempre all'ultima versione.

---

## Installa Armony sul tuo dispositivo

| Sistema | Installazione |
|---|---|
| Android | Scarica [l’APK](https://github.com/Giggi-98/Armony/releases/latest/download/armony.apk) e aprilo. |
| Windows 64 bit | Esegui [l’installer](https://github.com/Giggi-98/Armony/releases/latest/download/armony-desktop.exe). La versione portatile è nelle [release](https://github.com/Giggi-98/Armony/releases/latest). |
| Linux x86-64 | Scarica l’[AppImage](https://github.com/Giggi-98/Armony/releases/latest/download/armony-desktop.AppImage), rendila eseguibile e aprila. Su Debian e Ubuntu puoi installare il [pacchetto .deb](https://github.com/Giggi-98/Armony/releases/latest/download/armony-desktop.deb). |
| iPhone e iPad | In Safari apri l’indirizzo HTTPS del server. Seleziona **Condividi → Aggiungi alla schermata Home**, quindi attiva **Apri come app web** quando disponibile. [iPhone](https://support.apple.com/guide/iphone/open-as-web-app-iphea86e5236/ios) · [iPad](https://support.apple.com/en-ca/guide/ipad/ipad8f1f7a29/ipados) |
| macOS Sonoma o successivo | In Safari apri l’indirizzo HTTPS del server e scegli **File → Aggiungi al Dock**. [Guida Apple](https://support.apple.com/en-us/104996) |
| Altri dispositivi | Apri l’indirizzo HTTPS del server nel browser. Se il browser offre **Installa app**, puoi aggiungerla alle tue app. |

Per collegare un’app nativa, inserisci l’indirizzo del tuo server al primo avvio. Il ponte per accedere agli account Spotify e YouTube Music è disponibile nell’app Desktop per Windows e Linux.

## Installa il server

Serve un computer **Linux** sempre acceso (Raspberry Pi 4/5, NAS, vecchio PC, VPS). Su Mac o Windows leggi la nota in fondo.

**Con l'installatore** (Ubuntu/Debian, anche via SSH): fa le domande e poi tutto il resto da solo, Docker compreso; se una porta è occupata ne sceglie un'altra libera.

```sh
curl -fsSL https://raw.githubusercontent.com/Giggi-98/Armony/main/installa.sh -o installa.sh
sudo bash installa.sh
```

Per togliere tutto: `sudo bash installa.sh --disinstalla` (musica e dati restano, a meno che tu non scriva `ELIMINA`).

**A mano:**

```sh
# 1. Docker (se non c'è già), poi esci e rientra dalla sessione
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker $USER

# 2. Armony
git clone https://github.com/Giggi-98/Armony.git armony
cd armony
mkdir -p musica video federati      # prima del primo avvio, così le cartelle sono tue e non di root

# 3. Configurazione: cambia ARMONY_TOKEN e TURN_PASS, e se vuoi ARMONY_NAME (il nome del server)
cp .env.example .env
nano .env

# 4. Avvio
docker compose up -d

# 5. Tasto «Aggiorna» nell'app (una volta sola)
sudo deploy/install-updater.sh
```

6. Crea l'**amministratore di Navidrome** (nome utente e password). Navidrome risponde solo sulla macchina del server, così nessuno lo raggiunge saltando i controlli di Armony: dal tuo computer apri un tunnel con `ssh -L 4533:127.0.0.1:4533 utente@IP-DEL-SERVER` e vai su `http://localhost:4533`.
7. Apri `http://IP-DEL-SERVER:8080`: questa è Armony. Tocca **Aggiungi server** (l'indirizzo è già compilato) ed entra con l'utente appena creato.
8. In Armony: **Impostazioni → Utenti → Registrazione**, inserisci una volta le stesse credenziali dell'amministratore. Servono per far creare un account agli amici con un invito e per collegare il tuo server a quello di altri.
9. Copia la tua musica in `musica/`: Navidrome la trova da solo in pochi minuti (o subito con il tasto di scansione).

Fatto: da qui in avanti gli aggiornamenti arrivano con il tasto **Aggiorna** in Impostazioni.

**Consigliato:** HTTPS. Il modo più semplice è [Tailscale](https://tailscale.com): sul server `tailscale serve --bg 8080` e ottieni un indirizzo `https://…ts.net` con certificato valido (dettagli in [`LEGGIMI.md`](LEGGIMI.md#consiglio-forte-usa-https)). Poi scrivi quell'indirizzo in **Impostazioni → Server musicali → Indirizzo pubblico di questo server**: link, inviti e QR useranno quello. Senza HTTPS Armony funziona, ma perdi la cifratura end-to-end delle Jam, l'installazione come app dal browser e l'offline persistente su alcuni telefoni.

**Mac o Windows (Docker Desktop):** nel `docker-compose.yml` togli `network_mode: host` dal servizio `armony`, aggiungi `ports: ["8080:8080"]`, metti `NAVIDROME_URL: "http://navidrome:4533"` e `ARMONY_MULTICAST: "0"`. Si perde solo la scoperta automatica in casa (multicast).

**Porte:** 8080 (Armony); Navidrome (4533) e il servizio `pot` (4416, aiuta i download da YouTube) ascoltano solo in locale. Si cambiano in `.env` (`ARMONY_PORT`, `NAVIDROME_PORT`, `POT_PORT`, …, vedi `.env.example`). Facoltativo: `docker compose --profile turn up -d` avvia un server TURN per la Jam dietro reti mobili difficili.

---

## Documentazione

| File | Cosa contiene |
|---|---|
| [`LEGGIMI.md`](LEGGIMI.md) | Manuale completo: funzioni, installazione, amici, app Android, manutenzione, problemi frequenti |
| [`DECISIONS.md`](DECISIONS.md) | Perché Armony è fatta così: ogni scelta con le alternative scartate |
| [`docs/FEDERAZIONE.md`](docs/FEDERAZIONE.md) | Come funzionano i server collegati (protocollo, sicurezza) |
| [`docs/EVOLUZIONE.md`](docs/EVOLUZIONE.md) | Cosa c'è in ogni versione e cosa viene dopo |

## Com'è fatta

```
server/       Flask + waitress: proxy verso Navidrome, download, Jam, dispositivi, federazione
client/       HTML e JavaScript puro, senza bundler né dipendenze
app/          app Android (Capacitor) che impacchetta client/; l'APK firmato lo costruisce GitHub a ogni versione
deploy/       aggiornamento dal tasto «Aggiorna» (systemd) e utilità
musica/ video/ federati/ data/    i tuoi dati: restano sul server e fuori da git
```

Ogni versione è un tag `vX.Y.Z`: i server Armony la vedono e si aggiornano con un tasto, l'app Android la propone da sola.

## Una nota sui diritti

Scaricare da YouTube va contro i suoi termini di servizio, e condividere musica protetta fra persone diverse non rientra nella copia privata. Il download e i server collegati sono pensati per musica libera, registrazioni vostre e contenuti che gli autori distribuiscono gratuitamente.
