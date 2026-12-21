import { DEFAULT_SERVER_URL, SYNC_EVERY_MINUTES } from "./settings.js";
import { dueAlerts, compareVersions, localDate, pruneShown } from "./schedule.js";

const ICON = "icons/icon128.png";

// ---------- allarmi ----------

async function ensureAlarms() {
  if (!(await chrome.alarms.get("tick"))) {
    chrome.alarms.create("tick", { periodInMinutes: 1, delayInMinutes: 0.1 });
  }
  if (!(await chrome.alarms.get("sync"))) {
    chrome.alarms.create("sync", { periodInMinutes: SYNC_EVERY_MINUTES, delayInMinutes: 0.05 });
  }
}

chrome.runtime.onInstalled.addListener(() => { ensureAlarms(); sync().then(tick); });
chrome.runtime.onStartup.addListener(() => { ensureAlarms(); sync().then(tick); });
ensureAlarms();

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === "sync") sync().then(tick);
  if (alarm.name === "tick") tick();
});

// ---------- sincronizzazione con il server ----------

async function serverUrl() {
  const { serverUrl } = await chrome.storage.local.get("serverUrl");
  return (serverUrl || DEFAULT_SERVER_URL).replace(/\/+$/, "");
}

async function sync() {
  const base = await serverUrl();
  try {
    const r = await fetch(`${base}/api/config`, {
      cache: "no-store",
      signal: AbortSignal.timeout(8000),
    });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const config = await r.json();
    if (!Array.isArray(config.avvisi)) throw new Error("risposta non valida");
    await chrome.storage.local.set({ config, lastSync: { ok: true, at: Date.now() } });
    return { ok: true };
  } catch (err) {
    // Si continua a usare l'ultima configurazione salvata.
    const { lastSync } = await chrome.storage.local.get("lastSync");
    const error = String(err.message || err);
    await chrome.storage.local.set({
      lastSync: { ...(lastSync || {}), ok: false, errorAt: Date.now(), error },
    });
    return { ok: false, error };
  }
}

// ---------- controllo ogni minuto ----------

let ticking = false;

async function tick() {
  if (ticking) return; // evita doppie notifiche se sync e tick arrivano insieme
  ticking = true;
  try {
    const { config, shown = {}, versionWarned } = await chrome.storage.local.get([
      "config",
      "shown",
      "versionWarned",
    ]);
    if (!config) return;

    const now = new Date();
    const items = dueAlerts(config, now, shown);

    for (const item of items) {
      shown[item.key] = Date.now();
      await chrome.storage.local.set({ shown });
      await notify(item.key, item.title, item.message, item.persistent);
    }
    if (items.length) {
      await chrome.storage.local.set({ shown: pruneShown(shown, config, now) });
    }

    // Avviso di aggiornamento, al massimo una volta al giorno
    const mine = chrome.runtime.getManifest().version;
    const today = localDate(now);
    if (config.versione_minima && compareVersions(mine, config.versione_minima) < 0 && versionWarned !== today) {
      await chrome.storage.local.set({ versionWarned: today });
      await notify(
        "versione",
        "Aggiorna Desktop Alerts",
        `Hai la versione ${mine}, è richiesta la ${config.versione_minima}. Chiedi all'IT la nuova versione.`,
        false
      );
    }
  } finally {
    ticking = false;
  }
}

function notify(id, title, message, persistent) {
  return chrome.notifications.create(`${id}:${Date.now()}`, {
    type: "basic",
    iconUrl: ICON,
    title: title || "Avviso",
    message: message || "",
    priority: 2,
    requireInteraction: Boolean(persistent),
  });
}

chrome.notifications.onClicked.addListener((id) => chrome.notifications.clear(id));

// ---------- messaggi dalla pagina dell'estensione ----------

chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  if (msg?.type === "sync") {
    sync().then(async (res) => { await tick(); reply(res); });
    return true;
  }
  if (msg?.type === "test") {
    notify("test", "Desktop Alerts", "Notifica di prova: se la vedi, è tutto a posto.", false)
      .then(() => reply({ ok: true }));
    return true;
  }
});

chrome.action.onClicked.addListener(() => chrome.runtime.openOptionsPage());
