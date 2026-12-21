// Invio programmato degli avvisi su Google Chat, con cancellazione automatica.
// Lo stato (cosa è già stato inviato, cosa va cancellato) è salvato su disco,
// così un riavvio del container non provoca doppioni né messaggi "dimenticati".

const fs = require("node:fs");
const path = require("node:path");

const TICK_MS = Number(process.env.CHAT_TICK_MS || 20000);
const MAX_SEND_ATTEMPTS = 5;
const MAX_DELETE_ATTEMPTS = 10;
const KEEP_DAYS = 3;
const LOG_SIZE = 50;

function createScheduler({ dataDir, loadConfig, schedule, chat }) {
  const STATE_FILE = path.join(dataDir, "chat-state.json");
  let state = load();
  let running = false;

  function load() {
    try {
      const s = JSON.parse(fs.readFileSync(STATE_FILE, "utf8"));
      return { sent: {}, attempts: {}, deletions: [], log: [], ...s };
    } catch {
      return { sent: {}, attempts: {}, deletions: [], log: [] };
    }
  }

  function save() {
    fs.mkdirSync(dataDir, { recursive: true });
    const tmp = STATE_FILE + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify(state, null, 2));
    fs.renameSync(tmp, STATE_FILE);
  }

  function log(entry) {
    state.log.unshift({ at: new Date().toISOString(), ...entry });
    state.log.length = Math.min(state.log.length, LOG_SIZE);
  }

  function spaceName(cfg, id) {
    return (cfg.chat_spazi || []).find((s) => s.id === id)?.nome || id;
  }

  function scheduleDeletion(name, minutes) {
    if (minutes > 0) state.deletions.push({ name, at: Date.now() + minutes * 60000, tries: 0 });
  }

  async function sendDue(cfg, now) {
    const known = new Set((cfg.chat_spazi || []).map((s) => s.id));
    const chatAlerts = (cfg.avvisi || []).filter((a) => a.attivo && a.canali?.chat);
    if (!chatAlerts.length || !known.size) return;

    const items = schedule.dueAlerts({ ...cfg, avvisi: chatAlerts }, now, {});
    for (const item of items) {
      const alert = chatAlerts.find((a) => a.id === item.alertId);
      const targets = (alert.spazi?.length ? alert.spazi : [...known]).filter((id) => known.has(id));

      for (const spaceId of targets) {
        const k = `${item.key}@${spaceId}`;
        if (state.sent[k]) continue;
        try {
          const name = await chat.send(spaceId, chat.format(item.title, item.message));
          state.sent[k] = Date.now();
          delete state.attempts[k];
          scheduleDeletion(name, alert.cancella_dopo_minuti);
          log({ esito: "inviato", titolo: item.title, spazio: spaceName(cfg, spaceId) });
        } catch (e) {
          const n = (state.attempts[k] || 0) + 1;
          state.attempts[k] = n;
          const finale = n >= MAX_SEND_ATTEMPTS;
          if (finale) {
            state.sent[k] = Date.now(); // smette di riprovare
            delete state.attempts[k];
          }
          log({
            esito: finale ? "non inviato" : "errore, riprovo",
            titolo: item.title,
            spazio: spaceName(cfg, spaceId),
            errore: e.message,
          });
        }
      }
    }
  }

  async function deleteDue() {
    const now = Date.now();
    const keep = [];
    for (const d of state.deletions) {
      if (d.at > now) {
        keep.push(d);
        continue;
      }
      try {
        await chat.remove(d.name);
      } catch (e) {
        if (e.status === 404) continue; // già cancellato a mano
        d.tries += 1;
        if (d.tries < MAX_DELETE_ATTEMPTS) keep.push(d);
        else log({ esito: "cancellazione fallita", messaggio: d.name, errore: e.message });
      }
    }
    state.deletions = keep;
  }

  function prune(cfg, now) {
    const limit = now.getTime() - KEEP_DAYS * 24 * 3600 * 1000;
    const singles = new Set((cfg.avvisi || []).filter((a) => a.tipo === "singolo").map((a) => `s:${a.id}`));
    for (const [k, ts] of Object.entries(state.sent)) {
      const base = k.split("@")[0];
      if (ts > limit) continue;
      if (base.startsWith("s:") && singles.has(base)) continue; // un avviso "una volta" esistente non si reinvia
      delete state.sent[k];
    }
  }

  async function tick() {
    if (running || !chat.status().configurato) return;
    running = true;
    try {
      const cfg = loadConfig();
      const now = new Date();
      await sendDue(cfg, now);
      await deleteDue();
      prune(cfg, now);
      save();
    } catch (e) {
      console.error("Errore nello scheduler Chat:", e);
    } finally {
      running = false;
    }
  }

  // Messaggio di prova dalla console: inviato subito, cancellato dopo un minuto.
  async function test(spaceId) {
    const cfg = loadConfig();
    try {
      const name = await chat.send(
        spaceId,
        chat.format("Desktop Alerts", "Messaggio di prova: sparirà tra un minuto.")
      );
      scheduleDeletion(name, 1);
      log({ esito: "prova inviata", spazio: spaceName(cfg, spaceId) });
      save();
      return { ok: true };
    } catch (e) {
      log({ esito: "prova fallita", spazio: spaceName(cfg, spaceId), errore: e.message });
      save();
      return { ok: false, errore: e.message };
    }
  }

  function start() {
    tick();
    return setInterval(tick, TICK_MS);
  }

  return { start, tick, test, getLog: () => state.log, pending: () => state.deletions.length };
}

module.exports = { createScheduler };
