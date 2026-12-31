// DATI: prodotti (articoli), ordini clienti, carichi di produzione
function oggiISO() {
  const d = new Date();
  return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
}
function spostaGiorni(iso, n) {
  const d = new Date(iso + "T12:00:00");
  d.setDate(d.getDate() + n);
  return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
}
function giorniA(iso) {
  if (!iso) return null;
  return Math.round((new Date(iso + "T00:00:00") - new Date(oggiISO() + "T00:00:00")) / 86400000);
}
function formattaData(iso) {
  if (!iso) return "";
  const [y, m, d] = iso.split("-");
  return d + "/" + m + "/" + y;
}

// Pezzi per scatola (minimo 1)
function perScatola(a) { return Math.max(1, Math.floor(Number(a.perScatola)) || 1); }
const scatoleTesto = (sc) => sc + (sc === 1 ? " scatola" : " scatole");
const numOppureNull = (v) => (v == null || v === "" ? null : Number(v));

// ---- I due magazzini ----
// Ogni prodotto sta in uno solo. Un prodotto senza "tipo" (creato prima della divisione) è una monoporzione
const TIPI = {
  monoporzioni: { nome: "Monoporzioni", icona: "❄️", temp: "-18 °C", corriere: "Corriere refrigerato", cartello: "CATENA DEL FREDDO: TENERE A -18 °C", colore: [31, 78, 121] },
  lievitati: { nome: "Lievitati", icona: "🥐", temp: "temperatura ambiente", corriere: "Corriere normale", cartello: "TEMPERATURA AMBIENTE", colore: [140, 84, 20] }
};
const tipoDi = (a) => (a?.tipo === "lievitati" ? "lievitati" : "monoporzioni");
const nomeTipo = (t) => TIPI[t].nome + " (" + TIPI[t].temp + ")";
// Divide le righe di un ordine per magazzino: [["monoporzioni", { id: pezzi }], ["lievitati", { ... }]], senza i vuoti
function dividiRighe(righe, articoli) {
  const r = { monoporzioni: {}, lievitati: {} };
  Object.entries(righe || {}).forEach(([id, q]) => { if (Number(q) > 0) r[tipoDi(articoli.find((a) => a.id === id))][id] = q; });
  return Object.entries(r).filter(([, x]) => Object.keys(x).length);
}

// Pezzi prenotati dai clienti (ordini non ancora evasi)
function calcolaPrenotati(ordini) {
  const p = {};
  ordini.filter((o) => o.stato === "prenotato").forEach((o) => {
    Object.entries(o.righe || {}).forEach(([id, q]) => { p[id] = (p[id] || 0) + (Number(q) || 0); });
  });
  return p;
}

// Un prodotto va in produzione quando i disponibili (giacenza - prenotati) scendono alla scorta minima,
// quando mancano pezzi per gli ordini, oppure quando il laboratorio ha detto che deve ancora finirlo.
function statoArticolo(a, prenotati) {
  const disp = (Number(a.quantita) || 0) - (prenotati || 0);
  const min = numOppureNull(a.scortaMinima), ob = numOppureNull(a.scortaObiettivo);
  const obiettivo = Math.max(ob ?? 0, min === null ? 0 : min + 1); // "produci fino a", o almeno sopra la scorta minima
  const sotto = min !== null && disp <= min;
  const daProdurre = sotto || disp < 0 || (!!a.inProduzione && disp < obiettivo);
  return {
    disponibili: disp, esaurito: disp <= 0, sotto, obiettivo, daProdurre,
    scatole: daProdurre ? Math.ceil((obiettivo - disp) / perScatola(a)) : 0
  };
}

// Primo giorno in cui la giacenza non basta per gli ordini (null = basta per tutti)
function dataMancanza(a, ordini) {
  let q = Number(a.quantita) || 0;
  const l = ordini.filter((o) => o.stato === "prenotato" && Number(o.righe?.[a.id]) > 0)
    .sort((x, y) => (x.dataRitiro || "").localeCompare(y.dataRitiro || ""));
  for (const o of l) { q -= Number(o.righe[a.id]); if (q < 0) return o.dataRitiro; }
  return null;
}

function ascoltaQuery(query, cb) {
  return query.onSnapshot((s) => cb(s.docs.map((d) => ({ id: d.id, ...d.data() })), null), (err) => cb([], err));
}
function ascolta(coll, campo, cb) { return ascoltaQuery(db.collection(coll).orderBy(campo), cb); }

// Ogni ruolo legge solo gli ordini che gli servono
function ascoltaOrdini(cb) {
  let q = db.collection("ordini");
  if (haRuolo("laboratorio")) q = q.where("stato", "==", "prenotato");
  else if (haRuolo("autista")) q = q.where("dataRitiro", ">=", spostaGiorni(oggiISO(), -30));
  return ascoltaQuery(q, cb);
}

// ---- Registro attività ----
// Ogni operazione scrive la sua riga nello stesso salvataggio: o riescono entrambe, o nessuna.
// Le regole di Firebase vietano a tutti di modificare le righe; l'admin può eliminare solo quelle più vecchie di 12 mesi.
let nomeProdotto = () => "(prodotto)"; // collegata da app.js
function registra(w, tipo, azione, testo, rif) {
  w.set(db.collection("registro").doc(), {
    quando: FV.serverTimestamp(), uid: currentUser.uid, nome: currentUserData.nome || currentUser.email || "", ruolo: currentUserData.ruolo,
    tipo, azione, testo: String(testo || "").slice(0, 2000), rif: rif || ""
  });
}
const elencoRighe = (righe) => Object.entries(righe || {}).filter(([, q]) => Number(q) > 0).map(([id, q]) => q + "× " + nomeProdotto(id)).join(", ");
const descriviOrdine = (o) => [o.cliente, formattaData(o.dataRitiro), elencoRighe(o.righe)].filter(Boolean).join(" · ");
// "Data: 23/12/2026 → 24/12/2026" per ogni campo cambiato. campi: { chiave: "Etichetta" }
function differenze(prima, dopo, campi) {
  const testo = (k, v) => (v === true ? "sì" : v === false ? "no" : v == null || v === "" ? "vuoto" : k === "dataRitiro" ? formattaData(v) : String(v));
  return Object.entries(campi).map(([k, n]) => [n, testo(k, prima[k]), testo(k, dopo[k])]).filter(([, a, b]) => a !== b).map(([n, a, b]) => n + ": " + a + " → " + b);
}
function differenzeRighe(prima, dopo) {
  return [...new Set([...Object.keys(prima || {}), ...Object.keys(dopo || {})])]
    .map((id) => [id, Number(prima?.[id]) || 0, Number(dopo?.[id]) || 0]).filter(([, a, b]) => a !== b)
    .map(([id, a, b]) => nomeProdotto(id) + ": " + a + " → " + b + " pz");
}
const CAMPI_ORDINE = { cliente: "Cliente", telefono: "Telefono", dataRitiro: "Data", modalita: "Tipo", indirizzo: "Indirizzo", corriere: "Corriere", tracking: "Numero di spedizione", pedanaCm: "Pedana vuota (cm)", da: "Non prima delle", a: "Entro le", priorita: "Urgente", note: "Note" };
const CAMPI_ARTICOLO = { nome: "Nome", tipo: "Magazzino", codice: "Codice", perScatola: "Pezzi per scatola", quantita: "Giacenza", scortaMinima: "Scorta minima (pz)", scortaObiettivo: "Produci fino a (pz)", note: "Note" };

// Le tre strade di un ordine. "stato" resta prenotato/ritirato per tutte
const MODALITA = {
  consegna: { nome: "Consegna", icona: "🚚", fatto: "Consegnato", tasto: "✅ Segna come consegnato (scala il magazzino)" },
  spedizione: { nome: "Spedizione", icona: "📦", fatto: "Spedito", tasto: "📦 Segna come spedito (scala il magazzino)" },
  ritiro: { nome: "Ritiro", icona: "🛍️", fatto: "Ritirato", tasto: "✅ Segna come ritirato (scala il magazzino)" }
};
const modalitaDi = (o) => MODALITA[o.modalita] || MODALITA.ritiro;
const testoSpedizione = (o) => (o.modalita === "spedizione" ? [o.corriere, o.tracking ? "n. " + o.tracking : ""].filter(Boolean).join(" · ") : "");

// ---- Pallet per il corriere ----
// Il corriere ritira fino a 180 cm, pedana compresa
const PALLET = { base: "120×80", altezzaMax: 180, pedana: 15 };
// Come si impila ogni magazzino su 120x80 (cm). Monoporzioni: strati da 8 scatole 40x30x11.
// Lievitati: le scatole 24x24x17 vanno dentro scatoloni 120x80 alti 80, quindi uno "strato" è uno scatolone
const SCATOLE = {
  monoporzioni: { misure: "40×30×11", altezza: 11, perStrato: 8, strato: ["strato", "strati"] },
  lievitati: { misure: "24×24×17", altezza: 80, perStrato: 48, maxStrati: 2, strato: ["scatolone", "scatoloni"] }
};
const cm = (n) => String(Math.round(n * 10) / 10).replace(".", ",") + " cm";
const pedanaDi = (o) => (o?.pedanaCm == null ? PALLET.pedana : Number(o.pedanaCm));

// Scatole di un ordine: ogni prodotto si arrotonda a scatole intere
function scatoleOrdine(righe, articoli) {
  return Object.entries(righe || {}).reduce((t, [id, q]) => {
    const a = articoli.find((x) => x.id === id);
    return t + (Number(q) > 0 ? Math.ceil(Number(q) / perScatola(a || {})) : 0);
  }, 0);
}
// Riempie un pallet fino all'altezza massima, poi passa al successivo. altezza = strati + pedana
function calcolaPallet(scatole, pedana, tipo) {
  const { altezza, perStrato, maxStrati: limite = Infinity } = SCATOLE[tipo];
  const maxStrati = Math.max(1, Math.min(limite, Math.floor((PALLET.altezzaMax - pedana) / altezza))), out = [];
  for (let resto = scatole; resto > 0;) {
    const n = Math.min(resto, maxStrati * perStrato), strati = Math.ceil(n / perStrato);
    out.push({ scatole: n, strati, altezza: strati * altezza + pedana });
    resto -= n;
  }
  return out;
}
// I due magazzini non viaggiano insieme: ognuno ha i suoi pallet, numerati a parte
const palletPerTipo = (righe, articoli, pedana) => dividiRighe(righe, articoli).flatMap(([tipo, r]) =>
  calcolaPallet(scatoleOrdine(r, articoli), pedana, tipo).map((p, i, l) => ({ ...p, tipo, num: i + 1, di: l.length })));
const testoPallet = (l) => (l.length ? l.length + " pallet " + PALLET.base + ", " + (l.length > 1 ? "altezze " : "altezza ") + l.map((p) => cm(p.altezza)).join(" + ") : "");

// ---- Prodotti ----
// prima: il prodotto com'era all'apertura della scheda. Si salva solo la differenza, così un carico
// o una consegna registrati nel frattempo non vanno persi.
async function salvaArticolo(id, dati, prima) {
  const ts = FV.serverTimestamp(), batch = db.batch();
  const base = { ...dati, aggiornatoIl: ts, aggiornatoDa: currentUser.uid };
  const ref = id ? db.collection("articoli").doc(id) : db.collection("articoli").doc();
  if (id) {
    delete base.quantita;
    const diff = dati.quantita - (Number(prima.quantita) || 0);
    if (diff) base.quantita = FV.increment(diff);
    const cambi = differenze({ ...prima, tipo: tipoDi(prima) }, dati, CAMPI_ARTICOLO);
    if ((prima.foto || null) !== dati.foto) cambi.push("Foto cambiata");
    batch.update(ref, base);
    registra(batch, "magazzino", "Prodotto modificato", dati.nome + " · " + (cambi.join("; ") || "nessun cambiamento"), id);
  } else {
    batch.set(ref, { ...base, creatoIl: ts });
    registra(batch, "magazzino", "Prodotto creato", dati.nome + " · " + TIPI[tipoDi(dati)].nome + " · giacenza " + dati.quantita + " pz", ref.id);
  }
  await batch.commit();
}
// Sposta più prodotti nell'altro magazzino. Le giacenze non cambiano
async function spostaArticoli(lista, tipo) {
  const batch = db.batch(), nomi = lista.map((a) => a.nome).join(", ");
  lista.forEach((a) => batch.update(db.collection("articoli").doc(a.id), { tipo, aggiornatoIl: FV.serverTimestamp(), aggiornatoDa: currentUser.uid }));
  registra(batch, "magazzino", "Prodotti spostati in " + TIPI[tipo].nome, lista.length + ": " + nomi);
  await batch.commit();
}
async function eliminaArticolo(a) {
  const batch = db.batch();
  batch.delete(db.collection("articoli").doc(a.id));
  registra(batch, "magazzino", "Prodotto eliminato", a.nome + " · giacenza " + (Number(a.quantita) || 0) + " pz", a.id);
  await batch.commit();
}

// Importa a blocchi. Ogni blocco lascia la sua riga nel registro
async function importa(coll, lista, tipo, azione) {
  const ts = FV.serverTimestamp();
  for (let i = 0; i < lista.length; i += 400) {
    const batch = db.batch(), blocco = lista.slice(i, i + 400);
    blocco.forEach((x) => batch.set(db.collection(coll).doc(), { ...x, creatoIl: ts, aggiornatoIl: ts, aggiornatoDa: currentUser.uid }));
    registra(batch, tipo, azione, blocco.length + ": " + blocco.map((x) => x.nome).join(", "));
    await batch.commit();
  }
}
const importaArticoli = (lista) => importa("articoli", lista, "magazzino", "Prodotti importati");

// ---- Ordini clienti ----
// Un ordine con corriere che contiene monoporzioni e lievitati diventa due spedizioni collegate (stesso "gruppo"),
// ognuna con il suo corriere, i suoi pallet e la sua partenza. parti: le righe divise per magazzino, oppure null
async function salvaOrdine(id, dati, parti) {
  const ts = FV.serverTimestamp();
  const prima = db.collection("ordini").doc(...(id ? [id] : []));
  const base = { ...dati, ...(parti ? { righe: parti[0][1], gruppo: prima.id } : {}), aggiornatoIl: ts, aggiornatoDa: currentUser.uid };
  const crea = (w, ref, x, nota) => {
    w.set(ref, { ...x, creatoIl: ts, creatoDa: currentUser.uid, stato: "prenotato" });
    registra(w, "ordini", "Ordine caricato", descriviOrdine(x) + nota, ref.id);
  };
  const nota = (i) => (parti ? " · spedizione " + (i + 1) + " di 2, " + TIPI[parti[i][0]].nome : "");
  // Corriere e numero scritti nel modulo valgono per la prima spedizione
  const creaSeconda = (w) => crea(w, db.collection("ordini").doc(), { ...base, righe: parti[1][1], corriere: "", tracking: "" }, nota(1));
  if (!id) {
    const batch = db.batch();
    crea(batch, prima, base, nota(0));
    if (parti) creaSeconda(batch);
    await batch.commit();
    return;
  }
  await db.runTransaction(async (t) => {
    const d = await t.get(prima);
    if (!d.exists || d.data().stato !== "prenotato") throw new Error("l'ordine è stato evaso o eliminato nel frattempo, non è più modificabile.");
    t.update(prima, base);
    const cambi = [...differenze(d.data(), dati, CAMPI_ORDINE), ...differenzeRighe(d.data().righe, base.righe)];
    registra(t, "ordini", "Ordine modificato", dati.cliente + " · " + (cambi.join("; ") || "nessun cambiamento") + nota(0), id);
    if (parti) creaSeconda(t);
  });
}
async function eliminaOrdine(o) {
  const batch = db.batch();
  batch.delete(db.collection("ordini").doc(o.id));
  registra(batch, "ordini", "Ordine eliminato", descriviOrdine(o) + (o.stato === "ritirato" ? " · era già evaso" : ""), o.id);
  await batch.commit();
}

// Evasione: scala la giacenza. Riporta a prenotato: la rimette. I prodotti eliminati vengono saltati.
// spedizione: { corriere, tracking } quando il pacco parte
async function cambiaStatoOrdine(ordine, nuovoStato, esistenti, spedizione) {
  const segno = nuovoStato === "ritirato" ? -1 : 1;
  const batch = db.batch();
  batch.update(db.collection("ordini").doc(ordine.id), {
    stato: nuovoStato,
    ritiratoIl: nuovoStato === "ritirato" ? FV.serverTimestamp() : null,
    aggiornatoDa: currentUser.uid,
    ...(spedizione || {})
  });
  Object.entries(ordine.righe || {}).forEach(([artId, q]) => {
    if (Number(q) > 0 && esistenti.has(artId)) batch.update(db.collection("articoli").doc(artId), { quantita: FV.increment(segno * Number(q)) });
  });
  registra(batch, ordine.modalita === "consegna" ? "consegne" : "ordini", nuovoStato === "ritirato" ? modalitaDi(ordine).fatto : "Riportato a prenotato",
    [descriviOrdine(ordine), testoSpedizione({ ...ordine, ...spedizione })].filter(Boolean).join(" · "), ordine.id);
  await batch.commit();
}

// Corregge corriere e numero di un pacco già spedito
async function salvaSpedizione(ordine, spedizione) {
  const batch = db.batch();
  batch.update(db.collection("ordini").doc(ordine.id), { ...spedizione, aggiornatoDa: currentUser.uid });
  registra(batch, "ordini", "Spedizione aggiornata", ordine.cliente + " · " + (differenze(ordine, spedizione, { corriere: "Corriere", tracking: "Numero di spedizione" }).join("; ") || "nessun cambiamento"), ordine.id);
  await batch.commit();
}

// ---- Carico della produzione ----
// righe: { artId: { pz: pezzi, p: pezzi per scatola, n: nome, c: codice, daFinire: true/false } }
async function registraCarico(righe, note) {
  const batch = db.batch(), salvate = {};
  Object.entries(righe).forEach(([id, { pz, p, n, c, daFinire }]) => {
    salvate[id] = { pz, p, n, c };
    batch.update(db.collection("articoli").doc(id), { quantita: FV.increment(pz), inProduzione: daFinire });
  });
  const carico = db.collection("produzioni").doc();
  const elenco = (r) => Object.values(r).map((x) => x.pz + "× " + x.n).join(", ");
  registra(batch, "produzione", "Produzione caricata", elenco(righe) + (note ? " · " + note : ""), carico.id);
  batch.set(carico, {
    data: oggiISO(), righe: salvate, note: note || "", operatore: currentUserData.nome || "",
    creatoIl: FV.serverTimestamp(), creatoDa: currentUser.uid
  });
  await batch.commit();
}
async function annullaCarico(c, esistenti) {
  const batch = db.batch();
  batch.delete(db.collection("produzioni").doc(c.id));
  Object.entries(c.righe || {}).forEach(([id, r]) => {
    if (esistenti.has(id)) batch.update(db.collection("articoli").doc(id), { quantita: FV.increment(-Number(r.pz)) });
  });
  registra(batch, "produzione", "Carico annullato", "del " + formattaData(c.data) + (c.operatore ? " di " + c.operatore : "") + " · " + Object.values(c.righe || {}).map((x) => x.pz + "× " + x.n).join(", "), c.id);
  await batch.commit();
}

// ---- Lettura del registro ----
// giorno: solo quel giorno, tutte le righe. Senza giorno: le ultime "quante"
function ascoltaRegistro(giorno, quante, cb) {
  const q = db.collection("registro");
  return ascoltaQuery(giorno
    ? q.where("quando", ">=", new Date(giorno + "T00:00:00")).where("quando", "<", new Date(spostaGiorni(giorno, 1) + "T00:00:00")).orderBy("quando", "desc")
    : q.orderBy("quando", "desc").limit(quante), cb);
}
// Le righe scritte prima di questo giorno si possono eliminare (vedi firestore.rules)
function limiteRegistro() {
  const d = new Date();
  return new Date(d.getFullYear() - 1, d.getMonth(), d.getDate());
}
async function ciSonoRigheVecchie(limite) {
  return (await db.collection("registro").where("quando", "<", limite).limit(1).get()).docs.length > 0;
}
// Elimina a blocchi le righe con questi id. Ogni blocco lascia la sua riga nel registro.
// fatte(n) riceve il totale eliminato dopo ogni blocco
async function eliminaRigheRegistro(ids, limite, fatte) {
  for (let i = 0; i < ids.length; i += 400) {
    const batch = db.batch(), blocco = ids.slice(i, i + 400);
    blocco.forEach((id) => batch.delete(db.collection("registro").doc(id)));
    registra(batch, "dati", "Registro pulito", blocco.length + (blocco.length === 1 ? " riga eliminata, scritta" : " righe eliminate, scritte") + " prima del " + limite.toLocaleDateString("it-IT"), "pulizia");
    await batch.commit();
    fatte(i + blocco.length);
  }
}
async function storiaDi(id) {
  const s = await db.collection("registro").where("rif", "==", id).get();
  return s.docs.map((x) => x.data()).sort((a, b) => a.quando.toMillis() - b.quando.toMillis());
}
