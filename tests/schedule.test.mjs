import assert from "node:assert/strict";
import * as S from "../extension/schedule.js";
const pausa = { id:"pausa", tipo:"ricorrente", titolo:"Pausa", messaggio:"m", attivo:true, persistente:true,
  orari:["11:10","16:00"], giorni:[1,2,3,4,5], dal:null, al:null, salta_festivi:true };
const corso = { id:"c", tipo:"ricorrente", titolo:"Corso", messaggio:"m", attivo:true, orari:["09:00"], giorni:[3],
  dal:"2026-12-16", al:"2026-12-23", salta_festivi:false };
const sing = { id:"s1", tipo:"singolo", titolo:"Server giù", messaggio:"m", attivo:true,
  quando:new Date("2026-12-16T15:00").toISOString(), scadenza:new Date("2026-12-16T17:00").toISOString() };
const cfg = { finestra_minuti:10, giorni_esclusi:["2026-12-24","2026-12-23"], avvisi:[pausa, corso, sing] };
const d = (s) => new Date(s);
const keys = (now, shown) => S.dueAlerts(cfg, d(now), shown).map(x=>x.key);
// ricorrente
assert.deepEqual(keys("2026-12-16T11:09:59"), []);
assert.deepEqual(keys("2026-12-16T11:10"), ["r:pausa:2026-12-16:11:10"]);
assert.deepEqual(keys("2026-12-16T11:19:59"), ["r:pausa:2026-12-16:11:10"]);
assert.deepEqual(keys("2026-12-16T11:20"), []);
assert.deepEqual(keys("2026-12-16T11:12", {"r:pausa:2026-12-16:11:10":1}), []);
assert.deepEqual(keys("2026-12-19T11:10"), []);                 // sabato
assert.deepEqual(keys("2026-12-24T11:10"), []);                 // festività
// periodo dal/al + non salta festivi
assert.deepEqual(keys("2026-12-16T09:01"), ["r:c:2026-12-16:09:00"]);
assert.deepEqual(keys("2026-12-23T09:01"), ["r:c:2026-12-23:09:00"]); // 23 è festivo ma salta_festivi=false
assert.deepEqual(keys("2026-12-30T09:01"), []);                 // oltre "al"
assert.deepEqual(keys("2026-12-09T09:01"), []);                 // prima di "dal"
// singolo
assert.deepEqual(keys("2026-12-16T14:59"), []);
assert.deepEqual(keys("2026-12-16T15:00"), ["s:s1"]);
assert.deepEqual(keys("2026-12-16T16:45"), ["s:s1"]);           // PC acceso tardi, non ancora scaduto
assert.deepEqual(keys("2026-12-16T16:45", {"s:s1":1}), []);
assert.deepEqual(keys("2026-12-16T17:00"), []);
// disattivo
assert.equal(S.dueAlerts({...cfg, avvisi:[{...pausa, attivo:false}]}, d("2026-12-16T11:10")).length, 0);
// upcoming
const up = S.upcoming(cfg, d("2026-12-16T10:00"), 4).map(x=>[x.when.toTimeString().slice(0,5), x.title]);
assert.deepEqual(up, [["11:10","Pausa"],["15:00","Server giù"],["16:00","Pausa"],["11:10","Pausa"]]);
// prune
const pr = S.pruneShown({"s:s1":1, "s:old":1, "r:pausa:2026-12-01:11:10":1, "r:pausa:2026-12-16:11:10":Date.parse("2026-12-16T11:10")}, cfg, d("2026-12-16T12:00"));
assert.deepEqual(Object.keys(pr).sort(), ["r:pausa:2026-12-16:11:10","s:s1"]);
assert.ok(S.compareVersions("1.0.0","1.0.1")<0 && S.compareVersions("1.10","1.9")>0);
console.log("schedule OK");
