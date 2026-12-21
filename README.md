# Desktop Alerts (app-googlechat-alert)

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

## 1. Deploy con Portainer

### Preparare la chiave

La chiave JSON dell'account di servizio si passa allo stack come variabile `GOOGLE_CHAT_KEY_B64`, cioè il contenuto del file in base64 su una sola riga:

```bash
base64 -i chiave.json | tr -d '\n'     # macOS
base64 -w0 chiave.json                  # Linux
```

> **La chiave è una password.** Non va nel repo, né inviata via email o chat. Se viene esposta: console Google Cloud → account di servizio → Chiavi → elimina la chiave e creane una nuova, poi aggiorna la variabile dello stack.

### Creare lo stack

1. Portainer → **Stacks** → **Add stack** → nome `app-googlechat-alert` → **Repository**.
2. **Repository URL**: l'indirizzo del repo GitHub. Se il repo è privato attiva **Authentication** con il tuo utente GitHub e un *Personal access token* con permesso di sola lettura sul repo.
3. **Repository reference**: `refs/heads/main` · **Compose path**: `docker-compose.yml`.
4. **Environment variables**:

   | Nome | Valore |
   |---|---|
   | `ADMIN_PASSWORD` | password lunga per la console |
   | `GOOGLE_CHAT_KEY_B64` | la stringa base64 della chiave |
   | `HOST_PORT` | facoltativo, porta sulla macchina (default 8080) |
   | `BASE_PATH` | facoltativo, prefisso del percorso, es. `/app-widget-alert` |

5. **Deploy the stack**. Portainer clona il repo, costruisce l'immagine e avvia il container.
6. Nei log del container deve comparire `Google Chat attivo (avvisi-widget@...)`.

La console è su `http://IP-DELLA-MACCHINA:HOST_PORT/BASE_PATH/admin`, per esempio `http://IP:18080/app-widget-alert/admin` (senza `BASE_PATH`: `http://IP:8080/admin`). Gli utenti non hanno bisogno di raggiungerla: il server parla solo con Google. Limita quindi l'accesso alla porta (firewall, VPN o reverse proxy con HTTPS), perché la console usa HTTP semplice.

### Aggiornare

Dopo un `git push`, nello stack: **Pull and redeploy** (spunta *Re-pull image and redeploy*). Se la tua versione di Portainer lo permette, puoi attivare gli **aggiornamenti automatici** dello stack dal repo. Avvisi, impostazioni e registro restano nel volume `alerts-data`.

### Requisiti della macchina

- Sempre accesa negli orari degli avvisi.
- Uscita HTTPS verso `oauth2.googleapis.com` e `chat.googleapis.com`.
- Orologio sincronizzato (NTP): con l'ora sbagliata l'autenticazione Google fallisce.

### Senza Portainer

```bash
cp .env.example .env     # compila ADMIN_PASSWORD e GOOGLE_CHAT_KEY_B64
docker compose up -d --build
```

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
node tools/chat-test.js chiave.json "INDIRIZZO-O-ID-SPAZIO" 60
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
DATA_DIR=./data ADMIN_PASSWORD=prova GOOGLE_CHAT_KEY_FILE=/percorso/chiave.json node server.js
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
