# Linee guida di progetto — Armony

@../AGENTS.md

Behavioral guidelines to reduce common LLM coding mistakes. Merge with project-specific instructions as needed.

**Tradeoff:** These guidelines bias toward caution over speed. For trivial tasks, use judgment.

## 0. Il progetto in breve

Armony è un client web per Navidrome con Jam peer-to-peer, download yt-dlp,
offline e statistiche. **Prima di qualsiasi cosa leggi `LEGGIMI.md` e
`DECISIONS.md`** (§5b). `LEGGIMI.md` è il
manuale utente, ma anche l'unica descrizione completa delle funzioni. Se il
codice lo contraddice, fermati e segnalalo.

```
docker-compose.yml   navidrome (4533) · armony (8080, rete host) · turn (profilo opzionale); porte variabili da .env
installa.sh          installatore testuale: sceglie porte libere e le scrive in .env (il compose non si tocca)
server/app.py        Flask + waitress, un solo file. Docstring in testa = mappa delle rotte
client/              HTML + JS puro, nessun bundler, nessuna compilazione
  armony.js          Parte 1: utilità, API Subsonic, viste · Parte 2: database locale, …
  jam.js             Jam: segnalazione cifrata, WebRTC, orologio condiviso, codice di sicurezza
  sw.js              solo la shell dell'app; /rest /api /share non passano dal service worker
deploy/              aggiornamento eseguito dall'host (systemd .path → armony-update.sh)
app/                 app Android: Capacitor impacchetta client/ (build-web.mjs → www/); plugin di
                     riproduzione in app/android/app/src/main/java/…/ArmonyMedia*.java. Qui npm sì, in client/ no
.github/workflows/   android.yml: APK firmato a ogni tag, allegato alla release
docs/FEDERAZIONE.md  progetto (non ancora implementato) dei collegamenti fra server
docs/EVOLUZIONE.md   analisi delle funzioni, client web/PC/Android e ordine dei lavori
VERSION · .env       versione dell'app (= tag vX.Y.Z) · segreti, fuori da git
musica/ video/ data/ dati dell'utente (root, montati nei container): non toccarli
```

### Vincoli che dal codice non si vedono

- **Il repo GitHub è pubblico.** Mai segreti in file tracciati: vanno in
  `.env` (con la voce corrispondente in `.env.example`). Ogni server Armony si
  aggiorna dai tag `vX.Y.Z`: **un tag è un rilascio a tutti i server**. Non
  creare né pushare tag senza richiesta esplicita; quando lo fai, usa sempre
  `git tag -s vX.Y.Z -m "Armony X.Y.Z"` (firma SSH `armony-rilasci`) e `VERSION`
  deve contenere lo stesso numero (senza `v`), altrimenti l'updater rifiuta.
  `deploy/pre-commit` blocca `.env` e le cartelle dati: in un clone nuovo si
  attiva con `git config core.hooksPath deploy`. Push via SSH (`pushurl`).
- **Questa macchina è il server di sviluppo** («Sviluppo»): dal 2026-10-12 la
  produzione è sul mini PC di casa (`https://armony-net.ddns.net`), che si
  aggiorna dai tag come tutti gli altri. Qui `armony-app` si può ricreare, ma
  accanto girano altri container non nostri: niente `down` o pulizie generali
  senza chiedere. `data/navidrome/navidrome.db` è il DB di sviluppo.
- **Il client è montato in sola lettura** nel container: una modifica a
  `client/` è live al ricaricamento della pagina. Una modifica a `server/`
  richiede `docker compose up -d --build armony` (il contesto di build è la
  root: `.dockerignore` lascia entrare solo `server/` e `VERSION`).
- **Senza bundler e senza dipendenze npm, di proposito.** Non proporre
  React, Vite, TypeScript o un framework CSS. Gli script si caricano in ordine
  (`armony.js` poi `jam.js`, poi `boot()`) e condividono lo scope globale.
- **Sicurezza della Jam.** Il segreto della stanza vive nel frammento `#` del
  link e non deve mai arrivare al server; il server inoltra solo blob cifrati.
  Qualsiasi modifica che faccia passare in chiaro dal server un dato della Jam,
  o che tocchi `safetyCode`/ECDH/AES-GCM in `jam.js`, va segnalata prima di
  scriverla. Le funzioni crittografiche esistono solo in contesto sicuro
  (`SUBTLE`): verifica sempre anche il ramo senza HTTPS.
- **Accesso e permessi**: la tupla `RULES` in `app.py` dice quale permesso
  serve per ogni prefisso di rotta (`user`, `download`, `upload`, `admin`). Una
  rotta nuova che non sia pubblica va aggiunta lì, altrimenti è aperta a tutti.
  Le sessioni nascono da `/api/login` con token + sale Subsonic verificati su
  Navidrome; `ARMONY_TOKEN` è solo l'accesso di emergenza dell'amministratore.
  Il client non conserva mai la password (`tok`/`salt` nei server salvati).
- **Livello di API**: `API_LEVEL` e `CAPS` in `app.py`. Le app native avranno
  versioni diverse dal server: se cambi una rotta in modo incompatibile, alza
  `API_LEVEL`; se aggiungi una funzione, aggiungi la capacità a `CAPS`.
- **Stato persistente**: `server/db.py` (SQLite, `data/armony/armony.db`).
  Migrazioni numerate e append-only: mai modificare una già rilasciata.
- **Larghezza telefono**: la barra di navigazione in alto scorre in
  orizzontale solo grazie a `min-width:0` su `nav` e `minmax(0,1fr)` su
  `.app`. Senza, 12 icone allargano tutta la pagina oltre lo schermo.
- **Multicast** solo con `network_mode: host` su Linux; il resto dell'app deve
  funzionare anche con `ARMONY_MULTICAST=0`.
- **App Android**: il client deve funzionare anche servito da sé stesso
  (`NATIVE`): mai `location.origin` per l'indirizzo del server. Ciò che è solo
  dell'app (`NativeMedia`, `AppUpdate`, tasto indietro) è spento fuori dall'app.
  La chiave di firma è in `data/android/` (fuori da git): senza di lei gli
  aggiornamenti dell'APK non si installano. Non c'è un emulatore su questa
  macchina: il codice nativo si collauda sul telefono.
- **Riproduzione su più dispositivi** (`Live` in `armony.js`, `/api/live`):
  `currentTrack`, `isPlaying`, `playPos`, `playDur` e i comandi `ctl*` hanno
  tre casi: ospite della Jam, telecomando di un altro dispositivo
  (`Live.remote()`), riproduzione locale. Una funzione nuova che legge o
  comanda la riproduzione deve passare da lì, non da `Engine` direttamente.
  Ogni dispositivo collegato occupa un thread di waitress (sono 96).
- **Lingua**: interfaccia, commenti e messaggi sono in italiano. Mantienilo.

## 1. Think Before Coding

**Don't assume. Don't hide confusion. Surface tradeoffs.**

Before implementing:
- State your assumptions explicitly. If uncertain, ask.
- If multiple interpretations exist, present them - don't pick silently.
- If a simpler approach exists, say so. Push back when warranted.
- If something is unclear, stop. Name what's confusing. Ask.

## 2. Simplicity First

**Minimum code that solves the problem. Nothing speculative.**

- No features beyond what was asked.
- No abstractions for single-use code.
- No "flexibility" or "configurability" that wasn't requested.
- No error handling for impossible scenarios.
- If you write 200 lines and it could be 50, rewrite it.

Ask yourself: "Would a senior engineer say this is overcomplicated?" If yes, simplify.

## 3. Surgical Changes

**Touch only what you must. Clean up only your own mess.**

When editing existing code:
- Don't "improve" adjacent code, comments, or formatting.
- Don't refactor things that aren't broken.
- Match existing style, even if you'd do it differently. Qui lo stile è
  compatto: funzioni brevi su una riga, helper `$`, `$$`, `esc`, `store`,
  `emit`. Usa `esc()` per ogni testo interpolato in HTML.
- If you notice unrelated dead code, mention it - don't delete it.

When your changes create orphans:
- Remove imports/variables/functions that YOUR changes made unused.
- Don't remove pre-existing dead code unless asked.

The test: Every changed line should trace directly to the user's request.

## 4. Goal-Driven Execution

**Define success criteria. Loop until verified.**

Transform tasks into verifiable goals:
- "Add validation" → "Write tests for invalid inputs, then make them pass"
- "Fix the bug" → "Reproduce it (curl, browser, log), then make it disappear"
- "Refactor X" → "Same behaviour before and after, checked the same way"

Le verifiche disponibili:
- tutto, con più server veri: `python3 deploy/collaudo.py` con accesso a Docker (circa 15 minuti, quattro server
  isolati: federazione, canale, collaboratori, mappa, trasferimento, guardiano). **Prima di ogni tag**;
  `--tieni` lascia accesi i server per guardarli, `--pulisci` li toglie;
- server: `python3 -m py_compile server/app.py`, poi `curl` sulle rotte
  (`/api/health` con `X-Token`, `/rest/ping.view` per il proxy),
  `docker logs armony-app`;
- client: `node --check client/*.js`, poi il browser (§6).

For multi-step tasks, state a brief plan:
```
1. [Step] → verify: [check]
2. [Step] → verify: [check]
3. [Step] → verify: [check]
```

Strong success criteria let you loop independently. Weak criteria ("make it work") require constant clarification.

## 5. Documentazione

**Se cambi una funzione visibile all'utente, aggiorna `LEGGIMI.md` nella stessa modifica.**

Va aggiornato quando aggiungi o togli una funzione, una variabile d'ambiente,
una porta, un servizio in `docker-compose.yml` o un passo di installazione.
Non serve per bugfix o ritocchi che non cambiano cosa l'utente può fare.
Tieni il tono del file: italiano semplice, rivolto a chi installa per gli amici.

Se cambi rotte in `app.py`, aggiorna anche la docstring in testa al file. Se
aggiungi un file alla shell del client, aggiungilo a `SHELL` in `sw.js` e
incrementa `V`.

## 5b. Registro decisioni

**Se una scelta ha escluso un'alternativa, va in `DECISIONS.md` nella stessa modifica.**

Leggilo prima di proporre cambi strutturali: molte cose che sembrano debito
(niente bundler, server in un file, rete host) sono scelte con un motivo. Non
riproporre un'alternativa già scartata; se pensi che le condizioni siano
cambiate, dillo citando la voce e il suo «Da rivedere se».

Il registro è append-only: voci nuove in cima, quelle esistenti non si toccano.
Una decisione ribaltata si registra con una voce nuova che cita la vecchia.

## 6. Lavoro di interfaccia

**Una modifica alla UI non è verificata finché non l'hai resa e guardata.**

Il diff pulito non dice se la pagina è giusta: colori sbagliati in un tema,
elementi sovrapposti su schermo da telefono, stati vuoti mai visti. Apri l'app
(`http://localhost:8080`) con Playwright o la skill `claude-in-chrome` e
**fotografa gli stati, non la pagina**: a riposo, con dati, vuota, in errore,
in entrambi i temi e a larghezza telefono (l'app si usa soprattutto da lì).
Per la Jam servono due schede/contesti collegati.

L'app ha già un suo linguaggio visivo (Figtree per tutto, Bricolage solo nel marchio; stili in
`index.html`): conformati. Le skill di design servono come spunto, non per
imporre un altro stile.

### Token e skill di design (da 0.7.0)

Stili nuovi con i token di `:root` in `index.html`: colori (`--bg`, `--surface`,
`--surface2`, `--ink`, `--muted`, `--accent` che riempie, `--accent-text` come
testo, `--on-accent` sopra l'ambra), spazi `--s1…--s7` (passi di 4 px), raggi
`--r-s…--r-xl`, ombre `--shadow-art`/`--shadow-float`, altezza dei comandi
`--hit`. Ogni `:hover` va dentro `@media (hover:hover) and (pointer:fine)`: sul
tocco resterebbe attaccato. I campi restano a 16 px (sotto, iOS ingrandisce).

Skill installate in `.claude/skills/` (locali, escluse da git), reinstallabili
con `npx -y skills@1.7.0 add <repo> -a claude-code -s <skill> -y --copy` (serve
Node 22: `. /opt/armony-android/env.sh`):

| Fonte | Skill | Vale? |
|---|---|---|
| `emilkowalski/skill` | `mobile-native` | **Sì**: è la lista di controllo del telefono |
| | `emil-design-eng`, `apple-design`, `review-animations`, `improve-animations`, `break-ui` | **Sì**, per rifinitura, movimento e dati peggiori |
| `pbakaus/impeccable` | `impeccable` (`reference/craft-floor.md`, `layout.md`, `polish.md`) | **Sì** come lista di controllo; le direttive che impongono sotto-agenti (`critique.md`) si ignorano: valgono le istruzioni della sessione |
| `microsoft/playwright-cli` | `playwright-cli` | **Sì**; il Playwright usato finora è quello in `/home/gigi/Gest/node_modules` |

**Regola:** rendi, guarda, correggi in un lotto, riguarda una volta, fermati.
Dopo il secondo giro di screenshot il rapporto tempo/difetti trovati crolla.

### Contratto grafico ShadeTube (vincolante per ogni futura aggiunta)

Ogni vista, scheda o componente aggiunto in `client/` deve rispettare la struttura e la scala di `ShadeTube` (`client/temi.css` + `UI.*` in `client/armony.js`):
- **Scala tipografica bloccata**: `h1` di pagina `30–40 px` (`var(--fs-h1)`), `.phero-title` `32–58 px` (con classe `.long` automatica sopra 26 caratteri), `h2` di sezione esattamente `18 px` (`var(--fs-h2)`), `h3` `15 px`, `.mono-label` `10 px` uppercase. Vietati titoli giganti fuori da `.phero-title`.
- **Sidebar 1-a-1 (`Shell.cpp`)**: `NAV_MAIN` contiene solo `Home`, `Cerca`, `Libreria`; tutto il resto sta nel gruppo apribile `Altro` (sezioni secondarie ShadeTube + divisore `Armony` + viste Armony), con la voce attiva visibile sotto `Altro` quando chiuso. `#sidePl` usa righe compatte da `32 px` (le copertine appaiono solo in Icon Rail `:root[data-rail="on"]`). Su desktop `.side-foot` mostra solo `Impostazioni`.
- **Layout anti-caos**: usa `UI.head()`, `UI.secHead()`, `UI.empty()`, `UI.row()` e le classi `.st-head`, `.st-sec-head`, `.st-tabs`, `.st-toolbar`, `.st-row`, `.panel`, `.empty`.
  - **Mai annidare `.panel` dentro `.panel`** (se serve un blocco interno usa `.st-row` separato da `1px solid var(--hairline)`).
  - **Massimo 1 `.btn.primary`** per vista o scheda; le altre azioni restano `.btn` o `.btn.sm` secondari.
  - **Mai affiancare in colonne strette (< 420 px)** campi URL + `<select>` + bottone: usa una colonna singola (`.conn-grid`) con `.conn-form`.
  - **Stati vuoti sobri**: `.empty` compatto (`max-width: 680px`, bordo tratteggiato), mai riquadri pieni vuoti a tutta larghezza.
- **Verifica automatica obbligatoria** dopo ogni modifica UI: esegui `node deploy/ui-check.mjs` (deve uscire con codice `0`, zero `pageerror`, zero overflow o fuori-scala).

---

**These guidelines are working if:** fewer unnecessary changes in diffs, fewer rewrites due to overcomplication, and clarifying questions come before implementation rather than after mistakes.
