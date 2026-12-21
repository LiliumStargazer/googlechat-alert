// Client minimo per le API di Google Chat, autenticato come app (account di servizio).
// Nessuna dipendenza: firma del JWT con il modulo crypto di Node.

const fs = require("node:fs");
const crypto = require("node:crypto");

const API_BASE = (process.env.CHAT_API_BASE || "https://chat.googleapis.com").replace(/\/+$/, "");
const SCOPE = "https://www.googleapis.com/auth/chat.bot";

let key = null;
let keyError = null;
let cachedToken = null; // { value, exp }

// La chiave può arrivare in due modi:
//  - GOOGLE_CHAT_KEY_B64: contenuto del file JSON codificato in base64 (comodo con Portainer)
//  - GOOGLE_CHAT_KEY_FILE: percorso di un file JSON montato nel container
function loadKey({ b64, file } = {}) {
  key = null;
  keyError = null;
  if (!b64 && !file) {
    keyError = "chiave non impostata (GOOGLE_CHAT_KEY_B64 o GOOGLE_CHAT_KEY_FILE)";
    return;
  }
  try {
    const raw = b64 ? Buffer.from(b64.trim(), "base64").toString("utf8") : fs.readFileSync(file, "utf8");
    const k = JSON.parse(raw);
    if (!k.client_email || !k.private_key) throw new Error("il file non è una chiave di account di servizio");
    key = k;
  } catch (e) {
    keyError = `chiave non leggibile (${e.message})`;
  }
}

function status() {
  return key ? { configurato: true, account: key.client_email } : { configurato: false, errore: keyError };
}

async function token() {
  if (!key) throw new Error(keyError || "chiave non configurata");
  const now = Math.floor(Date.now() / 1000);
  if (cachedToken && cachedToken.exp - 120 > now) return cachedToken.value;

  const tokenUri = key.token_uri || "https://oauth2.googleapis.com/token";
  const b64 = (x) => Buffer.from(JSON.stringify(x)).toString("base64url");
  const unsigned = `${b64({ alg: "RS256", typ: "JWT" })}.${b64({
    iss: key.client_email,
    scope: SCOPE,
    aud: tokenUri,
    iat: now,
    exp: now + 3600,
  })}`;
  const sig = crypto.createSign("RSA-SHA256").update(unsigned).sign(key.private_key).toString("base64url");

  const r = await fetch(tokenUri, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: `${unsigned}.${sig}`,
    }),
    signal: AbortSignal.timeout(15000),
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok || !data.access_token) {
    throw new Error(`autenticazione Google fallita (HTTP ${r.status}) ${data.error_description || data.error || ""}`.trim());
  }
  cachedToken = { value: data.access_token, exp: now + (data.expires_in || 3600) };
  return cachedToken.value;
}

async function call(method, path, body) {
  const r = await fetch(`${API_BASE}/v1/${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${await token()}`,
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(15000),
  });
  const raw = await r.text();
  if (!r.ok) {
    let msg = raw.slice(0, 300);
    try {
      msg = JSON.parse(raw).error?.message || msg;
    } catch {}
    const err = new Error(`HTTP ${r.status}: ${msg}`);
    err.status = r.status;
    throw err;
  }
  return raw ? JSON.parse(raw) : {};
}

// Accetta ID, "spaces/ID" o l'indirizzo copiato dal browser.
function normalizeSpace(input) {
  const id = String(input || "").trim().replace(/\?.*$/, "").split(/[/#]/).filter(Boolean).pop() || "";
  return /^[\w-]{6,}$/.test(id) ? id : null;
}

// Testo della notifica: titolo in grassetto e messaggio sotto.
function format(title, message) {
  return title ? `*${title}*\n${message}` : message;
}

async function send(spaceId, text) {
  const msg = await call("POST", `spaces/${spaceId}/messages`, { text });
  return msg.name; // spaces/ID/messages/ID
}

async function remove(messageName) {
  await call("DELETE", messageName);
}

module.exports = { loadKey, status, send, remove, normalizeSpace, format };
