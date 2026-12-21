// Desktop Alerts - server di configurazione centralizzata.
// Nessuna dipendenza esterna: solo moduli standard di Node.js.

const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { pathToFileURL } = require("node:url");
const chat = require("./chat");
const { createScheduler } = require("./scheduler");

const PORT = Number(process.env.PORT || 8080);
const DATA_DIR = process.env.DATA_DIR || "/data";
const CONFIG_FILE = path.join(DATA_DIR, "config.json");
const ADMIN_USER = process.env.ADMIN_USER || "admin";
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || "";
const PUBLIC_DIR = path.join(__dirname, "public");
// Prefisso facoltativo del percorso, es. "/app-widget-alert" → console su /app-widget-alert/admin
const BASE_PATH = ("/" + (process.env.BASE_PATH || "").trim().replace(/^\/+|\/+$/g, "")).replace(/^\/$/, "");
const CHAT_KEY = {
  b64: process.env.GOOGLE_CHAT_KEY_B64 || "",
  file: process.env.GOOGLE_CHAT_KEY_FILE || "",
};

// Gli avvisi "una volta" scaduti da più di N giorni vengono eliminati.
const KEEP_EXPIRED_DAYS = 7;

const DEFAULT_CONFIG = {
  finestra_minuti: 10, // se il PC si accende in ritardo, mostra comunque entro N minuti
  giorni_esclusi: [], // festività / chiusure, AAAA-MM-GG
  versione_minima: "1.0.0",
  chat_spazi: [], // [{ id, nome }] spazi di Google Chat in cui il bot è stato aggiunto
  avvisi: [
    {
      id: "pausa",
      tipo: "ricorrente",
      titolo: "Pausa",
      messaggio: "☕ È ora della pausa!",
      attivo: true,
      persistente: true,
      orari: ["11:10", "16:00"],
      giorni: [1, 2, 3, 4, 5], // 0 = domenica ... 6 = sabato
      dal: null,
      al: null,
      salta_festivi: true,
      canali: { estensione: false, chat: true },
      spazi: [], // vuoto = tutti gli spazi configurati
      cancella_dopo_minuti: 15,
    },
  ],
};

// Avvisi creati prima dei canali: valori predefiniti.
function normalizeAlert(a) {
  return {
    ...a,
    canali: a.canali || { estensione: true, chat: false },
    spazi: a.spazi || [],
    cancella_dopo_minuti: a.cancella_dopo_minuti ?? 15,
  };
}

// ---------- persistenza ----------

function loadConfig() {
  try {
    const raw = JSON.parse(fs.readFileSync(CONFIG_FILE, "utf8"));
    const cfg = { ...structuredClone(DEFAULT_CONFIG), ...raw };
    cfg.avvisi = cfg.avvisi.map(normalizeAlert);
    return cfg;
  } catch {
    return structuredClone(DEFAULT_CONFIG);
  }
}

function saveConfig(cfg) {
  const limit = Date.now() - KEEP_EXPIRED_DAYS * 24 * 3600 * 1000;
  cfg.avvisi = cfg.avvisi.filter((a) => a.tipo !== "singolo" || Date.parse(a.scadenza) > limit);
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmp = CONFIG_FILE + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(cfg, null, 2));
  fs.renameSync(tmp, CONFIG_FILE);
}

// Versione inviata alle estensioni: solo avvisi attivi, non scaduti e destinati all'estensione.
function publicConfig(cfg) {
  const now = Date.now();
  const { chat_spazi, ...rest } = cfg;
  return {
    ...rest,
    avvisi: cfg.avvisi
      .filter((a) => a.attivo && a.canali?.estensione && (a.tipo !== "singolo" || Date.parse(a.scadenza) > now))
      .map(({ spazi, cancella_dopo_minuti, canali, ...a }) => a),
  };
}

// ---------- validazione ----------

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const VERSION_RE = /^\d+(\.\d+){0,3}$/;

function validateSettings(input) {
  const errors = [];
  const out = {};

  const win = Number(input.finestra_minuti);
  if (!Number.isInteger(win) || win < 1 || win > 120) errors.push("tolleranza: intero tra 1 e 120");
  else out.finestra_minuti = win;

  if (!Array.isArray(input.giorni_esclusi) || !input.giorni_esclusi.every((d) => DATE_RE.test(d)))
    errors.push("giorni esclusi: date AAAA-MM-GG");
  else out.giorni_esclusi = [...new Set(input.giorni_esclusi)].sort();

  if (!VERSION_RE.test(String(input.versione_minima || ""))) errors.push("versione minima: formato 1.0.0");
  else out.versione_minima = String(input.versione_minima);

  const spazi = input.chat_spazi ?? [];
  if (!Array.isArray(spazi) || spazi.length > 20) errors.push("spazi Chat: al massimo 20");
  else {
    out.chat_spazi = [];
    for (const s of spazi) {
      const id = chat.normalizeSpace(s?.id);
      const nome = String(s?.nome ?? "").trim().slice(0, 60);
      if (!id) errors.push(`spazio "${nome || s?.id}": ID o indirizzo non valido`);
      else if (!nome) errors.push(`spazio ${id}: manca il nome`);
      else if (!out.chat_spazi.some((x) => x.id === id)) out.chat_spazi.push({ id, nome });
    }
  }

  return { errors, value: out };
}

function validateAlert(input) {
  const errors = [];
  const out = {};

  out.titolo = String(input.titolo ?? "").trim().slice(0, 100);
  out.messaggio = String(input.messaggio ?? "").trim().slice(0, 300);
  if (!out.titolo) errors.push("titolo obbligatorio");
  if (!out.messaggio) errors.push("messaggio obbligatorio");
  out.attivo = input.attivo !== false;
  out.persistente = Boolean(input.persistente);

  out.canali = {
    estensione: Boolean(input.canali?.estensione),
    chat: Boolean(input.canali?.chat),
  };
  if (!out.canali.estensione && !out.canali.chat) errors.push("scegli almeno un canale");
  out.spazi = Array.isArray(input.spazi) ? [...new Set(input.spazi.map(chat.normalizeSpace).filter(Boolean))] : [];
  const min = Number(input.cancella_dopo_minuti ?? 15);
  if (!Number.isInteger(min) || min < 0 || min > 1440) errors.push("cancella dopo: minuti tra 0 e 1440");
  else out.cancella_dopo_minuti = min;

  if (input.tipo === "ricorrente") {
    out.tipo = "ricorrente";
    if (!Array.isArray(input.orari) || !input.orari.length || !input.orari.every((t) => TIME_RE.test(t)))
      errors.push("almeno un orario HH:MM");
    else out.orari = [...new Set(input.orari)].sort();

    if (
      !Array.isArray(input.giorni) ||
      !input.giorni.length ||
      !input.giorni.every((d) => Number.isInteger(d) && d >= 0 && d <= 6)
    )
      errors.push("almeno un giorno della settimana");
    else out.giorni = [...new Set(input.giorni)].sort();

    out.dal = input.dal || null;
    out.al = input.al || null;
    if (out.dal && !DATE_RE.test(out.dal)) errors.push("dal: data AAAA-MM-GG");
    if (out.al && !DATE_RE.test(out.al)) errors.push("al: data AAAA-MM-GG");
    if (out.dal && out.al && out.al < out.dal) errors.push("la data di fine è prima di quella di inizio");
    out.salta_festivi = input.salta_festivi !== false;
  } else if (input.tipo === "singolo") {
    out.tipo = "singolo";
    const quando = input.quando ? Date.parse(input.quando) : Date.now();
    if (Number.isNaN(quando)) errors.push("data e ora non valide");
    let scadenza;
    if (input.scadenza) scadenza = Date.parse(input.scadenza);
    else {
      const ore = Number(input.durata_ore ?? 4);
      if (!(ore > 0 && ore <= 24 * 30)) errors.push("durata: tra 0 e 720 ore");
      scadenza = quando + ore * 3600 * 1000;
    }
    if (Number.isNaN(scadenza) || scadenza <= quando) errors.push("la scadenza deve essere dopo l'invio");
    if (!errors.length) {
      out.quando = new Date(quando).toISOString();
      out.scadenza = new Date(scadenza).toISOString();
    }
  } else {
    errors.push("tipo: 'ricorrente' o 'singolo'");
  }

  return { errors, value: out };
}

// ---------- utilità HTTP ----------

function send(res, status, body, headers = {}) {
  const isJson = typeof body !== "string" && !Buffer.isBuffer(body);
  res.writeHead(status, {
    "Content-Type": isJson ? "application/json; charset=utf-8" : "text/plain; charset=utf-8",
    "Cache-Control": "no-store",
    ...headers,
  });
  res.end(isJson ? JSON.stringify(body) : body);
}

function readBody(req, limit = 64 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (c) => {
      size += c.length;
      if (size > limit) {
        reject(new Error("richiesta troppo grande"));
        req.destroy();
      } else chunks.push(c);
    });
    req.on("end", () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}"));
      } catch {
        reject(new Error("JSON non valido"));
      }
    });
    req.on("error", reject);
  });
}

function safeEqual(a, b) {
  const ha = crypto.createHash("sha256").update(a).digest();
  const hb = crypto.createHash("sha256").update(b).digest();
  return crypto.timingSafeEqual(ha, hb);
}

function isAdmin(req) {
  if (!ADMIN_PASSWORD) return false;
  const h = req.headers.authorization || "";
  if (!h.startsWith("Basic ")) return false;
  const [user, ...rest] = Buffer.from(h.slice(6), "base64").toString("utf8").split(":");
  return safeEqual(user, ADMIN_USER) && safeEqual(rest.join(":"), ADMIN_PASSWORD);
}

function requireAdmin(req, res) {
  if (isAdmin(req)) return true;
  send(res, 401, "Autenticazione richiesta", {
    "WWW-Authenticate": 'Basic realm="Desktop Alerts", charset="UTF-8"',
  });
  return false;
}

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
};

// schedule.js è condiviso con l'estensione: nel container viene copiato in public/,
// in sviluppo si legge direttamente dalla cartella dell'estensione.
const SCHEDULE_JS = [
  path.join(PUBLIC_DIR, "schedule.js"),
  path.join(__dirname, "..", "extension", "schedule.js"),
].find((f) => fs.existsSync(f));

const STATIC = {
  "/schedule.js": { file: SCHEDULE_JS, type: "text/javascript; charset=utf-8" },
};

function knownSpaces(cfg, ids) {
  const known = new Set((cfg.chat_spazi || []).map((x) => x.id));
  return (ids || []).filter((id) => known.has(id));
}

// ---------- router ----------

function redirect(res, location) {
  res.writeHead(302, { Location: location });
  res.end();
}

async function handle(req, res) {
  const url = new URL(req.url, "http://localhost");
  let p = url.pathname;

  if (req.method === "OPTIONS") return send(res, 204, "", CORS);
  if (p === "/health" || p === `${BASE_PATH}/health`) return send(res, 200, { ok: true });

  // Gestione del prefisso: tutto vive sotto BASE_PATH
  if (BASE_PATH) {
    if (p === "/" || p === BASE_PATH || p === `${BASE_PATH}/`) return redirect(res, `${BASE_PATH}/admin`);
    if (!p.startsWith(`${BASE_PATH}/`)) return send(res, 404, "Non trovato");
    p = p.slice(BASE_PATH.length);
  }
  if (p === "/admin/") return redirect(res, `${BASE_PATH}/admin`);

  // Endpoint pubblico letto dalle estensioni
  if (p === "/api/config" && req.method === "GET") {
    return send(res, 200, publicConfig(loadConfig()), CORS);
  }

  // --- da qui in poi solo admin ---
  if (!requireAdmin(req, res)) return;

  if (p === "/" || p === "/admin") {
    const html = fs.readFileSync(path.join(PUBLIC_DIR, "admin.html"), "utf8").replaceAll("%BASE%", BASE_PATH);
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
    return res.end(html);
  }

  if (STATIC[p]) {
    res.writeHead(200, { "Content-Type": STATIC[p].type, "Cache-Control": "no-store" });
    return res.end(fs.readFileSync(STATIC[p].file));
  }

  if (p === "/api/admin/config" && req.method === "GET") {
    return send(res, 200, {
      ...loadConfig(),
      stato_chat: { ...chat.status(), log: scheduler.getLog(), da_cancellare: scheduler.pending() },
    });
  }

  let body = {};
  if (["POST", "PUT"].includes(req.method)) {
    try {
      body = await readBody(req);
    } catch (e) {
      return send(res, 400, { errore: e.message });
    }
  }

  if (p === "/api/impostazioni" && req.method === "PUT") {
    const { errors, value } = validateSettings(body);
    if (errors.length) return send(res, 400, { errore: errors.join("; ") });
    const cfg = { ...loadConfig(), ...value };
    saveConfig(cfg);
    return send(res, 200, cfg);
  }

  if (p === "/api/chat/prova" && req.method === "POST") {
    if (!chat.status().configurato) return send(res, 400, { errore: "Chiave di Google Chat non configurata sul server" });
    const id = chat.normalizeSpace(body.spazio);
    if (!id) return send(res, 400, { errore: "ID dello spazio non valido" });
    const r = await scheduler.test(id);
    return send(res, r.ok ? 200 : 502, r);
  }

  if (p === "/api/avvisi" && req.method === "POST") {
    const { errors, value } = validateAlert(body);
    if (errors.length) return send(res, 400, { errore: errors.join("; ") });
    const avviso = { id: crypto.randomUUID(), ...value, creato: new Date().toISOString() };
    const cfg = loadConfig();
    avviso.spazi = knownSpaces(cfg, avviso.spazi);
    cfg.avvisi.push(avviso);
    saveConfig(cfg);
    return send(res, 201, avviso);
  }

  const m = p.match(/^\/api\/avvisi\/([\w-]+)$/);
  if (m) {
    const cfg = loadConfig();
    const idx = cfg.avvisi.findIndex((a) => a.id === m[1]);
    if (idx < 0) return send(res, 404, { errore: "avviso non trovato" });

    if (req.method === "PUT") {
      const { errors, value } = validateAlert(body);
      if (errors.length) return send(res, 400, { errore: errors.join("; ") });
      const old = cfg.avvisi[idx];
      value.spazi = knownSpaces(cfg, value.spazi);
      cfg.avvisi[idx] = { id: old.id, ...value, creato: old.creato, modificato: new Date().toISOString() };
      saveConfig(cfg);
      return send(res, 200, cfg.avvisi[idx]);
    }

    if (req.method === "DELETE") {
      cfg.avvisi.splice(idx, 1);
      saveConfig(cfg);
      return send(res, 200, { ok: true });
    }
  }

  return send(res, 404, "Non trovato");
}

let scheduler;

async function main() {
  if (!ADMIN_PASSWORD) {
    console.warn("ATTENZIONE: ADMIN_PASSWORD non impostata, la console di amministrazione è disabilitata.");
  }

  // Stessa logica degli orari usata dall'estensione
  const schedule = await import(pathToFileURL(SCHEDULE_JS).href);

  chat.loadKey(CHAT_KEY);
  const st = chat.status();
  console.log(st.configurato ? `Google Chat attivo (${st.account})` : `Google Chat disattivato: ${st.errore}`);

  scheduler = createScheduler({ dataDir: DATA_DIR, loadConfig, schedule, chat });
  scheduler.start();

  http
    .createServer((req, res) => {
      handle(req, res).catch((err) => {
        console.error(err);
        if (!res.headersSent) send(res, 500, "Errore interno");
      });
    })
    .listen(PORT, () =>
      console.log(`Desktop Alerts in ascolto sulla porta ${PORT}, console su ${BASE_PATH || ""}/admin`)
    );
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
