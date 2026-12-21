// Logica pura (senza API di Chrome), così si può testare anche con Node.
//
// Configurazione ricevuta dal server:
// {
//   finestra_minuti: 10,
//   giorni_esclusi: ["2026-12-24"],
//   versione_minima: "1.0.0",
//   avvisi: [
//     { id, tipo: "ricorrente", titolo, messaggio, attivo, persistente,
//       orari: ["11:10"], giorni: [1,2,3,4,5], dal: "2026-01-01"|null, al: null, salta_festivi: true },
//     { id, tipo: "singolo", titolo, messaggio, attivo, persistente,
//       quando: "2026-12-16T15:00:00.000Z", scadenza: "2026-12-16T19:00:00.000Z" }
//   ]
// }

export function localDate(d) {
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function atTime(day, hhmm) {
  const [h, m] = hhmm.split(":").map(Number);
  const t = new Date(day);
  t.setHours(h, m, 0, 0);
  return t;
}

// Un avviso ricorrente vale in quel giorno?
function recurringValidOn(cfg, a, d) {
  const date = localDate(d);
  if (!a.attivo) return false;
  if (!(a.giorni || []).includes(d.getDay())) return false;
  if (a.dal && date < a.dal) return false;
  if (a.al && date > a.al) return false;
  if (a.salta_festivi !== false && (cfg.giorni_esclusi || []).includes(date)) return false;
  return true;
}

// Avvisi da mostrare adesso, non ancora mostrati.
export function dueAlerts(cfg, now, shown = {}) {
  if (!cfg) return [];
  const windowMs = (cfg.finestra_minuti || 10) * 60 * 1000;
  const out = [];

  for (const a of cfg.avvisi || []) {
    if (!a.attivo) continue;

    if (a.tipo === "ricorrente") {
      if (!recurringValidOn(cfg, a, now)) continue;
      const date = localDate(now);
      for (const orario of a.orari || []) {
        const key = `r:${a.id}:${date}:${orario}`;
        const delta = now - atTime(now, orario);
        if (delta >= 0 && delta < windowMs && !shown[key]) {
          out.push({ key, alertId: a.id, title: a.titolo, message: a.messaggio, persistent: a.persistente });
        }
      }
    } else if (a.tipo === "singolo") {
      const key = `s:${a.id}`;
      const start = Date.parse(a.quando);
      const end = a.scadenza ? Date.parse(a.scadenza) : start + windowMs;
      const t = now.getTime();
      if (t >= start && t < end && !shown[key]) {
        out.push({ key, alertId: a.id, title: a.titolo, message: a.messaggio, persistent: a.persistente });
      }
    }
  }
  return out;
}

// Prossime occorrenze (per la pagina dell'estensione e la console). Cerca nei prossimi `days` giorni.
export function upcoming(cfg, now, limit = 5, days = 14) {
  if (!cfg) return [];
  const out = [];
  for (const a of cfg.avvisi || []) {
    if (!a.attivo) continue;
    if (a.tipo === "singolo") {
      const t = new Date(a.quando);
      if (t > now) out.push({ when: t, title: a.titolo, id: a.id });
      continue;
    }
    for (let i = 0; i < days; i++) {
      const day = new Date(now);
      day.setDate(day.getDate() + i);
      if (!recurringValidOn(cfg, a, day)) continue;
      for (const o of a.orari || []) {
        const t = atTime(day, o);
        if (t > now) out.push({ when: t, title: a.titolo, id: a.id });
      }
    }
  }
  return out.sort((x, y) => x.when - y.when).slice(0, limit);
}

// Confronto di versioni "1.2.3": negativo se a < b, 0 se uguali, positivo se a > b.
export function compareVersions(a, b) {
  const pa = String(a).split(".").map(Number);
  const pb = String(b).split(".").map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const diff = (pa[i] || 0) - (pb[i] || 0);
    if (diff) return diff;
  }
  return 0;
}

// Rimuove le chiavi "già mostrato" vecchie. Gli avvisi singoli restano finché esistono sul server.
export function pruneShown(shown, cfg, now, keepDays = 3) {
  const limit = now.getTime() - keepDays * 24 * 3600 * 1000;
  const singleIds = new Set((cfg?.avvisi || []).filter((a) => a.tipo === "singolo").map((a) => `s:${a.id}`));
  return Object.fromEntries(
    Object.entries(shown).filter(([k, ts]) => (k.startsWith("s:") ? singleIds.has(k) || ts > limit : ts > limit))
  );
}
