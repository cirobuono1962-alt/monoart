// COPIA DI SICUREZZA (solo admin): un file zip con
// - monoart.xlsx: i dati da leggere in Excel
// - dati-completi.json: tutto, foto comprese, per poter ricostruire l'archivio
const RACCOLTE_COPIA = ["articoli", "ordini", "clienti", "produzioni", "utenti", "registro", "impostazioni"];
// Leggibili solo dopo aver pubblicato le regole dei DDT: prima di allora sono vuote
const RACCOLTE_DDT = ["prezzi", "ddt", "contatori"];

async function leggiTuttiIDati() {
  const tutte = await Promise.all(RACCOLTE_COPIA.map((c) => db.collection(c).get({ source: "server" })));
  const dati = {};
  tutte.forEach((s, i) => { dati[RACCOLTE_COPIA[i]] = s.docs.map((d) => ({ id: d.id, ...d.data() })); });
  await Promise.all(RACCOLTE_DDT.map(async (c) => {
    try { dati[c] = (await db.collection(c).get({ source: "server" })).docs.map((d) => ({ id: d.id, ...d.data() })); }
    catch (e) { if (e.code !== "permission-denied") throw e; dati[c] = []; }
  }));
  dati.impostazioni.forEach((x) => { delete x.chiave; }); // la chiave Google non deve girare nei file
  return dati;
}

// Gli orari di Firebase diventano { "$orario": "2026-12-24T12:00:00.000Z" }
const testoCompleto = (dati) => JSON.stringify({ app: "MonoArt", versione: 1, creataIl: new Date().toISOString(), dati },
  // this[k] è il valore originale: v è già passato dal toJSON di Firebase
  function (k, v) { const o = this[k]; return typeof o?.toMillis === "function" ? { $orario: new Date(o.toMillis()).toISOString() } : v; }, 1);

function fogliExcel(d) {
  const nomeArt = new Map(d.articoli.map((a) => [a.id, a.nome])), nomeUte = new Map(d.utenti.map((u) => [u.id, u.nome || u.email]));
  const chi = (uid) => nomeUte.get(uid) || "";
  const ora = (t) => (t?.toMillis ? new Date(t.toMillis()).toLocaleString("it-IT") : "");
  const n = (v) => (v == null || v === "" ? "" : Number(v));
  const tempo = (x) => (x?.toMillis ? x.toMillis() : 0);
  const prezzo = new Map(d.prezzi.map((p) => [p.id, p]));
  const pren = calcolaPrenotati(d.ordini);
  const perData = (a, b) => (a.dataRitiro || "").localeCompare(b.dataRitiro || "");
  return {
    Prodotti: [["Prodotto", "Magazzino", "Codice", "Pezzi per scatola", "Giacenza", "Prenotati", "Disponibili", "Scorta minima (pz)", "Produci fino a (pz)", "Note"],
      ...d.articoli.sort((a, b) => (a.nome || "").localeCompare(b.nome || "")).map((a) => [a.nome, TIPI[tipoDi(a)].nome, a.codice || "", perScatola(a), n(a.quantita), pren[a.id] || 0, (Number(a.quantita) || 0) - (pren[a.id] || 0), n(a.scortaMinima), n(a.scortaObiettivo), a.note || ""])],
    Ordini: [["Data", "Cliente", "Telefono", "Tipo", "Indirizzo", "Corriere", "Numero di spedizione", "Stato", "Prodotto", "Pezzi", "Note", "Caricato da"],
      ...d.ordini.sort(perData).flatMap((o) => Object.entries(o.righe || {}).map(([id, q]) => [formattaData(o.dataRitiro), o.cliente || "", o.telefono || "", modalitaDi(o).nome, o.indirizzo || "", o.corriere || "", o.tracking || "", o.stato === "ritirato" ? "Evaso" : "Da evadere", nomeArt.get(id) || "(prodotto eliminato)", n(q), o.note || "", chi(o.creatoDa)]))],
    Clienti: [["Nome", "Tipo", "Via", "CAP", "Città", "Provincia", "Telefono", "Riceve dalle", "Fino alle", "Note", "Ragione sociale", "Partita IVA", "Codice fiscale", "Sede legale", "Prezzo monoporzioni", "Prezzo lievitati"],
      ...d.clienti.sort((a, b) => (a.nome || "").localeCompare(b.nome || "")).map((c) => [c.nome, c.tipo === "puntovendita" ? "Punto vendita" : "Cliente", c.via || "", c.cap || "", c.citta || "", c.prov || "", c.telefono || "", c.da || "", c.a || "", c.note || "", c.ragione || "", c.piva || "", c.cf || "", c.sede || "", n(prezzo.get(c.id)?.monoporzioni), n(prezzo.get(c.id)?.lievitati)])],
    DDT: [["Numero", "Anno", "Data", "Inizio trasporto", "Cliente", "Partita IVA", "Causale", "Stato", "Prodotto", "Magazzino", "Pezzi", "Prezzo", "Importo"],
      ...d.ddt.sort((a, b) => a.anno.localeCompare(b.anno) || a.numero - b.numero).flatMap((x) => x.righe.map((r) => [x.numero, x.anno, formattaData(x.data), formattaData(x.dataTrasporto), x.cliente.nome, x.cliente.piva || "", x.causale, x.stato === "annullato" ? "Annullato" : "Emesso", r.nome, TIPI[r.tipo].nome, r.pz, n(r.prezzo), n(importoRiga(r))]))],
    Produzione: [["Data", "Prodotto", "Pezzi", "Operatore", "Note"],
      ...d.produzioni.sort((a, b) => tempo(a.creatoIl) - tempo(b.creatoIl)).flatMap((c) => Object.values(c.righe || {}).map((r) => [formattaData(c.data), r.n, n(r.pz), chi(c.creatoDa) || c.operatore || "", c.note || ""]))],
    Registro: [["Quando", "Operatore", "Ruolo", "Operazione", "Dettagli"],
      ...d.registro.sort((a, b) => tempo(a.quando) - tempo(b.quando)).map((r) => [ora(r.quando), chi(r.uid) || r.nome || "", RUOLI[r.ruolo] || r.ruolo, r.azione, r.testo])],
    Operatori: [["Nome", "Email", "Ruolo", "Accesso"], ...d.utenti.map((u) => [u.nome || "", u.email || "", RUOLI[u.ruolo] || u.ruolo, u.attivo === false ? "Bloccato" : "Attivo"])]
  };
}

async function creaCopiaDati() {
  const dati = await leggiTuttiIDati();
  const json = testoCompleto(dati);
  const libro = XLSX.utils.book_new();
  Object.entries(fogliExcel(dati)).forEach(([nome, righe]) => {
    const f = XLSX.utils.aoa_to_sheet(righe);
    f["!cols"] = righe[0].map((_, i) => ({ wch: Math.min(60, Math.max(...righe.map((r) => String(r[i] ?? "").length)) + 2) }));
    XLSX.utils.book_append_sheet(libro, f, nome);
  });
  const zip = new JSZip();
  zip.file("monoart.xlsx", XLSX.write(libro, { type: "array", bookType: "xlsx" }));
  zip.file("dati-completi.json", json);
  return { blob: await zip.generateAsync({ type: "blob", compression: "DEFLATE" }), prodotti: dati.articoli.length, ordini: dati.ordini.length, clienti: dati.clienti.length, operazioni: dati.registro.length, registro: dati.registro };
}
async function segnaCopia(testo) {
  const batch = db.batch();
  batch.set(db.collection("impostazioni").doc("copia"), { quando: FV.serverTimestamp(), da: currentUser.uid });
  registra(batch, "dati", "Copia dei dati scaricata", testo, "copia");
  await batch.commit();
}
