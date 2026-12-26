// MODALITÀ PROVA: imita in memoria la parte di Firebase usata dall'app, con dati inventati.
// Non viene usata quando js/firebase-config.js è compilato.
function creaFirebaseProva() {
  const dati = {}, ascoltatori = new Set();
  let n = 0;
  const nuovoId = () => "prova" + (++n);
  const coll = (c) => (dati[c] = dati[c] || new Map());
  const risolvi = (v, prima) => (v && v.__op === "inc" ? (Number(prima) || 0) + v.n : v && v.__op === "ts" ? { ms: Date.now(), toMillis() { return this.ms; } } : v);
  const applica = (vecchio, nuovo) => {
    const r = { ...vecchio };
    Object.entries(nuovo).forEach(([k, v]) => { r[k] = risolvi(v, vecchio[k]); });
    return r;
  };
  const avvisaTutti = () => setTimeout(() => ascoltatori.forEach((f) => f()), 0);
  const scrivi = {
    set: (r, d, o) => coll(r.c).set(r.id, applica(o?.merge ? coll(r.c).get(r.id) || {} : {}, d)),
    update: (r, d) => { if (!coll(r.c).has(r.id)) throw new Error("documento non trovato"); coll(r.c).set(r.id, applica(coll(r.c).get(r.id), d)); },
    delete: (r) => coll(r.c).delete(r.id)
  };
  const istantanea = (c, id) => { const d = coll(c).get(id); return { id, exists: !!d, data: () => d && { ...d } }; };
  const ascoltatore = (leggi, cb) => {
    const f = () => { if (ascoltatori.has(f)) cb(leggi()); };
    ascoltatori.add(f); setTimeout(f, 0);
    return () => ascoltatori.delete(f);
  };
  const doc = (c, id) => {
    const r = { c, id };
    return Object.assign(r, {
      get: async () => istantanea(c, id),
      set: async (d, o) => { scrivi.set(r, d, o); avvisaTutti(); },
      update: async (d) => { scrivi.update(r, d); avvisaTutti(); },
      delete: async () => { scrivi.delete(r); avvisaTutti(); },
      onSnapshot: (cb) => ascoltatore(() => istantanea(c, id), cb)
    });
  };
  const val = (x) => (x && x.toMillis ? x.toMillis() : x);
  const query = (c, passi) => ({
    where: (k, op, v) => query(c, [...passi, (l) => l.filter((d) => { const x = val(d.data()[k]); return op === "==" ? x === v : op === "<" ? x < v : x >= v; })]),
    orderBy: (k, dir) => query(c, [...passi, (l) => l.filter((d) => d.data()[k] !== undefined).sort((a, b) => {
      const x = val(a.data()[k]), y = val(b.data()[k]);
      return (x < y ? -1 : x > y ? 1 : 0) * (dir === "desc" ? -1 : 1);
    })]),
    get: async () => ({ docs: passi.reduce((l, f) => f(l), [...coll(c).keys()].map((id) => istantanea(c, id))) }),
    limit: (q) => query(c, [...passi, (l) => l.slice(0, q)]),
    onSnapshot: (cb) => ascoltatore(() => ({ docs: passi.reduce((l, f) => f(l), [...coll(c).keys()].map((id) => istantanea(c, id))) }), cb)
  });
  const collection = (c) => ({
    ...query(c, []),
    doc: (id) => doc(c, id || nuovoId()),
    add: async (d) => { const r = doc(c, nuovoId()); await r.set(d); return r; }
  });
  const batch = () => {
    const op = [], b = {};
    ["set", "update", "delete"].forEach((k) => { b[k] = (...a) => { op.push([k, a]); }; });
    b.commit = async () => {
      op.forEach(([k, [r]]) => { if (k === "update" && !coll(r.c).has(r.id)) throw new Error("documento non trovato"); });
      op.forEach(([k, a]) => scrivi[k](...a)); avvisaTutti();
    };
    return b;
  };
  const firestore = () => ({
    collection, batch,
    runTransaction: async (f) => { const b = batch(); await f({ ...b, get: (r) => r.get() }); await b.commit(); }
  });
  firestore.FieldValue = { increment: (q) => ({ __op: "inc", n: q }), serverTimestamp: () => ({ __op: "ts" }) };

  let cbAuth = null;
  const entra = (uid) => cbAuth({ uid, email: uid + "@esempio.it", updatePassword: async () => {} });
  const authProva = {
    onAuthStateChanged: (cb) => { cbAuth = cb; entra("admin"); },
    signOut: async () => cbAuth(null),
    signInWithEmailAndPassword: async () => { entra("admin"); return {}; },
    sendPasswordResetEmail: async () => {},
    entra
  };

  // ---- Dati inventati ----
  const oggi = oggiISO(), domani = spostaGiorni(oggi, 1), dopo = spostaGiorni(oggi, 2);
  const metti = (c, id, d) => coll(c).set(id, d);
  Object.entries({ admin: "Admin", segreteria: "Segreteria", laboratorio: "Laboratorio", autista: "Autista" })
    .forEach(([ruolo, nome]) => metti("utenti", ruolo, { nome, email: ruolo + "@esempio.it", ruolo, attivo: true }));
  // nome, pezzi per scatola, giacenza, scorta minima e "produci fino a" in scatole
  [["Cheesecake", 9, 30, 1, 4], ["Foresta nera", 9, 45, 2, 5], ["Limone", 9, 63, 2, 6], ["Pistacchio", 8, 22, 2, 6],
    ["Pomodoro", 9, 60, 2, 6], ["Sigaro", 10, 34, 2, 6], ["Tiramisù", 9, 81, 2, 7], ["Tre cioccolati", 8, 40, 2, 5],
    ["Croissant", 12, 60, 2, 6, "lievitati"], ["Panettone", 6, 15, 2, 5, "lievitati"], ["Veneziana", 10, 40, 1, 4, "lievitati"]]
    .forEach(([nome, p, q, min, ob, tipo], i) => metti("articoli", "p" + i, { nome, ...(tipo ? { tipo } : {}), codice: "MA" + String(i + 1).padStart(2, "0"), perScatola: p, quantita: q, scortaMinima: min * p, scortaObiettivo: ob * p, foto: null, note: "" }));
  coll("articoli").get("p3").etichetta = { titolo: "PISTACCHIO (ESEMPIO)", ingredienti: "Crema di esempio [LATTE intero, Zucchero, Tuorlo d'UOVO], Pasta di PISTACCHI, Colorante [E102^]", avvertenza: "Può influire negativamente sull'attività e l'attenzione dei bambini",
    tracce: "Arachidi", imballaggio: "", conservazione: "Conservare a -18°C.", quantita: "80g", durata: "90", unita: "giorni", kj: "1000", kcal: "240", grassi: "10", saturi: "5", carboidrati: "30", zuccheri: "20", proteine: "4", sale: "0,2", ditta: "DITTA DI ESEMPIO", indirizzo: "Via Esempio 1 - 00000 - Città (XX)", controllata: true };
  [["Punto vendita MonoArt", "puntovendita", "Via Roma 1", 45.4064, 11.8768, "07:30", "09:30"], ["Bar Centrale", "cliente", "Via Venezia 40", 45.4133, 11.9002, "", ""],
    ["Ristorante Al Ponte", "cliente", "Via Chiesanuova 80", 45.4152, 11.8402, "09:00", "12:00"], ["Hotel Aurora", "cliente", "Via Guizza 120", 45.3712, 11.8815, "", ""]]
    .forEach(([nome, tipo, via, lat, lon, da, a], i) => metti("clienti", "c" + i, { nome, tipo, via, citta: "Padova", cap: "35100", prov: "PD", telefono: "", note: "", da, a, sosta: null, lat, lon }));
  const ordine = (c, data, righe, altro) => metti("ordini", nuovoId(), {
    cliente: coll("clienti").get(c).nome, clienteId: c, telefono: "", dataRitiro: data, modalita: "consegna", indirizzo: coll("clienti").get(c).via + ", 35100 Padova (PD)",
    altroIndirizzo: false, note: "", da: "", a: "", priorita: false, stato: "prenotato", righe, ...altro
  });
  ordine("c0", oggi, { p6: 18, p3: 8, p5: 10 });
  ordine("c1", oggi, { p4: 9, p2: 9 });
  ordine("c3", oggi, { p6: 9, p7: 8 }, { priorita: true });
  ordine("c2", domani, { p0: 12, p1: 9, p8: 12 });
  ordine("c0", dopo, { p3: 16, p6: 18, p2: 9 });
  const ruoliProva = { segreteria: "Segreteria", laboratorio: "Laboratorio", autista: "Autista" };
  [["segreteria", "ordini", "Ordine caricato", "Punto vendita MonoArt · " + formattaData(dopo) + " · 16× Pistacchio, 18× Tiramisù, 9× Limone", 95], ["laboratorio", "produzione", "Produzione caricata", "45× Tiramisù, 20× Sigaro", 50], ["autista", "consegne", "Giro calcolato", formattaData(oggi) + " · 3 tappe · partenza 07:00", 20]]
    .forEach(([uid, tipo, azione, testo, minuti]) => { const ms = Date.now() - minuti * 60000; metti("registro", nuovoId(), { uid, nome: ruoliProva[uid], ruolo: uid, tipo, azione, testo, rif: "", quando: { toMillis: () => ms } }); });
  // Due righe con più di 12 mesi, per provare la pulizia del registro
  [["Ordine caricato", "Bar Centrale · 9× Limone", 500], ["Consegnato", "Bar Centrale · 9× Limone", 499]]
    .forEach(([azione, testo, giorni]) => { const ms = Date.now() - giorni * 86400000; metti("registro", nuovoId(), { uid: "segreteria", nome: "Segreteria", ruolo: "segreteria", tipo: "ordini", azione, testo, rif: "", quando: { toMillis: () => ms } }); });
  metti("impostazioni", "giro", { partenza: { via: "Via Savelli 10", citta: "Padova", cap: "35129", prov: "PD", lat: 45.4075, lon: 11.9210 }, ora: "07:00", sosta: 5, margine: 15, rientro: true, appMaps: true, chiave: "" });
  return { auth: () => authProva, firestore };
}
