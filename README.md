# Desktop Alerts

Avvisi aziendali gestiti da un'unica console web, **senza eventi in calendario e senza che gli utenti debbano configurare nulla**.

Due tipi di avviso:

- **Ricorrente**: uno o più orari, giorni della settimana, periodo facoltativo (dal/al), con o senza festività.
  *Esempi: pause alle 11:10 e 16:00 dal lunedì al venerdì; promemoria di timbratura alle 17:55.*
- **Una volta**: subito oppure a data e ora precise, con una durata di validità.
  *Esempi: "Il gestionale sarà fermo dalle 13 alle 14"; "Riunione generale alle 15".*

Due canali, scelti per ogni avviso:

- **Google Chat** (consigliato): il bot "Avvisi" scrive negli spazi scelti all'orario giusto e **cancella il messaggio dopo N minuti**, così gli spazi restano puliti. Gli utenti non installano niente.
- **Estensione Chrome** (facoltativa): notifica a schermo sul PC. Va installata su ogni PC.

```
                  ┌──────────────────────────────┐
 Console /admin ─▶│ Server (Docker, in LAN)      │── API Google Chat ──▶ spazi di Chat
                  │ • pianifica e invia          │
                  │ • cancella dopo N minuti     │◀── GET /api/config ── estensione (facoltativa)
                  └──────────────────────────────┘
```

## 1. Avvio del server

Requisiti: Docker con Docker Compose.

```bash
cp .env.example .env              # imposta una password robusta in ADMIN_PASSWORD
mkdir -p secrets
cp /percorso/chiave-scaricata.json secrets/google-chat-key.json
chmod 644 secrets/google-chat-key.json   # deve poterla leggere l'utente del container
docker compose up -d --build
```

- Console: `http://IP-DELLA-MACCHINA:8080/admin` (utente e password da `.env`)
- Log: `docker compose logs -f` — all'avvio deve comparire `Google Chat attivo (avvisi-widget@...)`.

I dati (avvisi, impostazioni, registro invii) stanno nel volume Docker `alerts-data` e sopravvivono a riavvii e aggiornamenti.

> **La chiave JSON è una password.** Non va nel repo (la cartella `secrets/` è esclusa da `.gitignore`), né inviata via email o chat. Se viene esposta: console Google Cloud → account di servizio → Chiavi → elimina la chiave e creane una nuova.

## 2. Google Chat

### Configurazione una tantum su Google Cloud (già fatta per `widget-alert`)

1. Progetto Google Cloud con **Google Chat API** abilitata.
2. **Account di servizio** con chiave JSON (nessun ruolo necessario).
3. **Schermata di consenso OAuth** di tipo *Interno*.
4. Progetto Apps Script collegato al progetto Cloud, con `"chat": {}` nel manifest: serve solo perché il bot si possa aggiungere agli spazi.
5. **Google Chat API → Configurazione**: nome, avatar, funzionalità interattive attive, "Partecipa a spazi e conversazioni di gruppo", connessione Apps Script, Visibilità per chi deve poter aggiungere il bot agli spazi.

### Aggiungere uno spazio

1. In Google Chat: nome dello spazio → **App e integrazioni** → **Aggiungi app** → il bot.
2. In console, sezione **Google Chat**: nome a piacere + indirizzo dello spazio copiato dal browser (va bene anche solo l'ID) → **Prova** → **Salva spazi**.

Il messaggio di prova compare nello spazio e sparisce dopo un minuto.

### Come si comporta

- Gli orari ricorrenti seguono il fuso del server (`TZ: Europe/Rome` in `docker-compose.yml`).
- Ogni avviso parte **una sola volta** per orario e per spazio, anche dopo un riavvio del container.
- Se Google non risponde, il server riprova fino a 5 volte; l'esito è nel riquadro **Ultimi invii** della console.
- Un avviso ricorrente che cade mentre il server è spento viene inviato se il server riparte entro la *tolleranza* (impostazioni generali). Un avviso "una volta" viene inviato se il server riparte prima della sua scadenza.
- "Cancella dopo 0 minuti" = il messaggio resta nello spazio.

### Prova manuale da riga di comando

`tools/chat-test.js` invia un messaggio come bot e lo cancella dopo N secondi (Node 18+, nessuna dipendenza):

```bash
node tools/chat-test.js secrets/google-chat-key.json "INDIRIZZO-O-ID-SPAZIO" 60
```

## 3. Estensione Chrome (facoltativa)

Serve solo per gli avvisi con il canale **Estensione** attivo.

1. In `extension/settings.js` imposta l'indirizzo del server (`DEFAULT_SERVER_URL`).
2. Su ogni PC: copia la cartella `extension` in un percorso stabile, apri `chrome://extensions`, attiva **Modalità sviluppatore**, **Carica estensione non pacchettizzata**.
3. Clic sull'icona: devono comparire **Collegato** e i prossimi avvisi; **Notifica di prova** verifica le notifiche di sistema.

Le estensioni caricate così non si aggiornano da sole: per una nuova versione aumenta `version` nel manifest, sostituisci i file sui PC e imposta la **versione minima** in console (chi è indietro riceve un avviso).

## Sviluppo e test

```bash
cd server
DATA_DIR=./data ADMIN_PASSWORD=prova GOOGLE_CHAT_KEY_FILE=../secrets/google-chat-key.json node server.js
TZ=Europe/Rome node ../tests/schedule.test.mjs      # test della logica degli orari
```

Variabili utili: `CHAT_TICK_MS` (frequenza di controllo, default 20000), `CHAT_API_BASE` (per puntare a un server finto nei test).

## Struttura

```
server/
  server.js          HTTP, console, API, validazione
  scheduler.js       invio programmato su Chat e cancellazione automatica
  chat.js            client minimo delle API di Google Chat (JWT firmato con crypto)
  public/admin.html  console di amministrazione
  Dockerfile
extension/
  schedule.js        logica degli orari (condivisa da server, console ed estensione)
  background.js      estensione: sincronizzazione e notifiche
  settings.js        indirizzo del server  ← da modificare se usi l'estensione
tools/chat-test.js   prova manuale del canale Chat
tests/               test della logica degli orari
docker-compose.yml
.env.example
```

## API

| Metodo | Percorso | Auth | Descrizione |
|---|---|---|---|
| GET | `/api/config` | no | Avvisi per l'estensione (solo canale Estensione) |
| GET | `/api/admin/config` | sì | Configurazione completa + stato e registro di Chat |
| POST | `/api/avvisi` | sì | Crea un avviso |
| PUT | `/api/avvisi/:id` | sì | Modifica un avviso |
| DELETE | `/api/avvisi/:id` | sì | Elimina un avviso |
| PUT | `/api/impostazioni` | sì | Festività, tolleranza, versione minima, spazi Chat |
| POST | `/api/chat/prova` | sì | `{"spazio": "..."}` messaggio di prova (sparisce dopo 1 minuto) |
| GET | `/admin` | sì | Console |
| GET | `/health` | no | Stato del server |

Esempio di avviso:

```json
{ "tipo": "ricorrente", "titolo": "Pausa", "messaggio": "☕ È ora della pausa!",
  "orari": ["11:10", "16:00"], "giorni": [1, 2, 3, 4, 5], "salta_festivi": true,
  "canali": { "chat": true, "estensione": false },
  "spazi": [], "cancella_dopo_minuti": 15 }
```

`spazi` vuoto = tutti gli spazi configurati. Giorni: `0` = domenica … `6` = sabato.
