import { DEFAULT_SERVER_URL } from "./settings.js";
import { upcoming } from "./schedule.js";

const $ = (id) => document.getElementById(id);

function fmtDateTime(ts) {
  return new Date(ts).toLocaleString("it-IT", { dateStyle: "short", timeStyle: "short" });
}

function row(a, b, cls = "") {
  const tr = document.createElement("tr");
  const td1 = document.createElement("td");
  const td2 = document.createElement("td");
  td1.textContent = a;
  td2.textContent = b;
  if (cls) tr.className = cls;
  tr.append(td1, td2);
  return tr;
}

async function render() {
  const { config, lastSync, serverUrl } = await chrome.storage.local.get(["config", "lastSync", "serverUrl"]);

  $("url").value = serverUrl || DEFAULT_SERVER_URL;
  $("ver").textContent = `Versione ${chrome.runtime.getManifest().version}`;

  const t = $("next");
  t.innerHTML = "";
  if (!config) {
    t.append(row("—", "Configurazione non ancora ricevuta dal server."));
  } else {
    const items = upcoming(config, new Date(), 5);
    if (!items.length) t.append(row("—", "Nessun avviso in programma."));
    for (const i of items) {
      t.append(row(
        i.when.toLocaleString("it-IT", { weekday: "short", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }),
        i.title
      ));
    }
  }

  const s = $("status");
  if (!lastSync) {
    s.textContent = "Mai sincronizzato";
    s.className = "";
  } else if (lastSync.ok) {
    s.textContent = `Collegato · ultimo aggiornamento ${fmtDateTime(lastSync.at)}`;
    s.className = "ok";
  } else {
    s.textContent =
      `Server non raggiungibile (${lastSync.error})` +
      (lastSync.at ? ` · uso la configurazione del ${fmtDateTime(lastSync.at)}` : "");
    s.className = "err";
  }
}

$("syncBtn").onclick = async () => {
  $("status").textContent = "Aggiornamento…";
  await chrome.runtime.sendMessage({ type: "sync" });
  render();
};

$("testBtn").onclick = () => chrome.runtime.sendMessage({ type: "test" });

$("saveBtn").onclick = async () => {
  const v = $("url").value.trim().replace(/\/+$/, "");
  if (!/^https?:\/\/[^/\s]+(\/[^\s]*)?$/.test(v)) {
    $("urlMsg").textContent = "Formato atteso: http://indirizzo:porta oppure http://indirizzo:porta/percorso";
    return;
  }
  await chrome.storage.local.set({ serverUrl: v });
  $("urlMsg").textContent = "Salvato, verifico il collegamento…";
  await chrome.runtime.sendMessage({ type: "sync" });
  $("urlMsg").textContent = "";
  render();
};

$("resetBtn").onclick = async () => {
  await chrome.storage.local.remove("serverUrl");
  await chrome.runtime.sendMessage({ type: "sync" });
  render();
};

chrome.storage.onChanged.addListener(render);
render();
