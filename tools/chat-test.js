// Prova del canale Google Chat per Desktop Alerts.
// Manda un messaggio nello spazio come bot e lo cancella dopo N secondi.
// Nessuna dipendenza: serve solo Node.js 18 o superiore.
//
// Uso:
//   node chat-test.js <chiave.json> <ID-spazio-o-URL> [secondi]
// Esempio:
//   node chat-test.js avvisi-widget.json AAAAxxxxxxx 60

const fs = require("node:fs");
const crypto = require("node:crypto");

const [keyFile, spaceArg, secArg] = process.argv.slice(2);
if (!keyFile || !spaceArg) {
  console.error("Uso: node chat-test.js <chiave.json> <ID-spazio-o-URL> [secondi]");
  process.exit(1);
}

// Accetta sia l'ID sia l'URL copiato dal browser
// (…/space/ID, …/room/ID, …/app/chat/ID, spaces/ID oppure solo ID)
const spaceId = spaceArg.replace(/\?.*$/, "").split(/[/#]/).filter(Boolean).pop();
const seconds = Number(secArg || 60);
const key = JSON.parse(fs.readFileSync(keyFile, "utf8"));

const b64url = (x) => Buffer.from(x).toString("base64url");

async function getToken() {
  const now = Math.floor(Date.now() / 1000);
  const header = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claims = b64url(
    JSON.stringify({
      iss: key.client_email,
      scope: "https://www.googleapis.com/auth/chat.bot",
      aud: key.token_uri || "https://oauth2.googleapis.com/token",
      iat: now,
      exp: now + 3600,
    })
  );
  const signature = crypto
    .createSign("RSA-SHA256")
    .update(`${header}.${claims}`)
    .sign(key.private_key)
    .toString("base64url");

  const r = await fetch(key.token_uri || "https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: `${header}.${claims}.${signature}`,
    }),
  });
  const data = await r.json();
  if (!r.ok) throw new Error(`Token non ottenuto: ${JSON.stringify(data)}`);
  return data.access_token;
}

async function main() {
  console.log(`Account di servizio: ${key.client_email}`);
  console.log(`Spazio: spaces/${spaceId}`);

  const token = await getToken();
  console.log("✓ Autenticazione riuscita");

  const auth = { Authorization: `Bearer ${token}` };
  const r = await fetch(`https://chat.googleapis.com/v1/spaces/${spaceId}/messages`, {
    method: "POST",
    headers: { ...auth, "Content-Type": "application/json" },
    body: JSON.stringify({
      text: `☕ *Pausa* — messaggio di prova, sparirà tra ${seconds} secondi.`,
    }),
  });
  const raw = await r.text();
  if (!r.ok) throw new Error(`Invio fallito (HTTP ${r.status}): ${raw.slice(0, 500)}`);
  const msg = JSON.parse(raw);
  console.log(`✓ Messaggio inviato (${msg.name})`);

  console.log(`  Attendo ${seconds} secondi prima di cancellarlo...`);
  await new Promise((res) => setTimeout(res, seconds * 1000));

  const d = await fetch(`https://chat.googleapis.com/v1/${msg.name}`, { method: "DELETE", headers: auth });
  if (!d.ok) throw new Error(`Cancellazione fallita: ${await d.text()}`);
  console.log("✓ Messaggio cancellato. Il canale Google Chat funziona.");
}

main().catch((e) => {
  console.error("✗", e.message);
  process.exit(1);
});
