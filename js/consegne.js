// CONSEGNE: archivio clienti, giro del giorno, tempi e distanze di Google Maps
function ascoltaDoc(coll, id, cb) {
  return db.collection(coll).doc(id).onSnapshot((d) => cb(d.exists ? d.data() : null, null), (err) => cb(null, err));
}

// ---- Archivio clienti ----
const CAMPI_CLIENTE = { nome: "Nome", tipo: "Tipo", telefono: "Telefono", via: "Via", citta: "Città", cap: "CAP", prov: "Provincia", da: "Riceve dalle", a: "Fino alle", sosta: "Minuti di sosta", lat: "Latitudine", lon: "Longitudine", note: "Note", ragione: "Ragione sociale", piva: "Partita IVA", cf: "Codice fiscale", sede: "Sede legale" };
// prezzi: { monoporzioni, lievitati } a pezzo, oppure null se non sono cambiati. Stanno in una raccolta a parte, che autista e laboratorio non leggono
async function salvaCliente(prima, dati, prezzi, primaPrezzi) {
  const ts = FV.serverTimestamp(), batch = db.batch(), coll = db.collection("clienti");
  const ref = prima ? coll.doc(prima.id) : coll.doc();
  const base = { ...dati, aggiornatoIl: ts, aggiornatoDa: currentUser.uid };
  if (prima) {
    batch.update(ref, base);
    registra(batch, "clienti", "Cliente modificato", dati.nome + " · " + (differenze({ tipo: "cliente", ...prima }, dati, CAMPI_CLIENTE).join("; ") || "nessun cambiamento"), ref.id);
  } else {
    batch.set(ref, { ...base, creatoIl: ts });
    registra(batch, "clienti", "Cliente creato", dati.nome + " · " + indirizzoTesto(dati), ref.id);
  }
  if (prezzi) {
    const scritti = (p) => ({ monoporzioni: euroPrezzo(p?.monoporzioni), lievitati: euroPrezzo(p?.lievitati) });
    batch.set(db.collection("prezzi").doc(ref.id), { ...prezzi, aggiornatoIl: ts, aggiornatoDa: currentUser.uid });
    registra(batch, "clienti", "Prezzi del cliente modificati", dati.nome + " · " + differenze(scritti(primaPrezzi), scritti(prezzi), { monoporzioni: "Monoporzioni", lievitati: "Lievitati" }).join("; "), ref.id);
  }
  await batch.commit();
  return { id: ref.id, ...dati };
}
async function eliminaCliente(c, conPrezzi) {
  const batch = db.batch();
  if (conPrezzi) batch.delete(db.collection("prezzi").doc(c.id));
  batch.delete(db.collection("clienti").doc(c.id));
  registra(batch, "clienti", "Cliente eliminato", c.nome + " · " + indirizzoTesto(c), c.id);
  await batch.commit();
}
const importaClienti = (lista) => importa("clienti", lista, "clienti", "Clienti importati");

async function salvaGiro(data, giro) {
  const batch = db.batch();
  batch.set(db.collection("giri").doc(data), { ...giro, data, calcolatoIl: FV.serverTimestamp(), calcolatoDa: currentUser.uid });
  registra(batch, "consegne", "Giro calcolato", formattaData(data) + " · " + giro.tappe.length + " tappe · partenza " + giro.ora, data);
  await batch.commit();
}
async function salvaImpostazioni(dati, prima) {
  const piatto = (x) => ({ ...x, partenza: indirizzoTesto(x?.partenza || {}) });
  const cambi = differenze(piatto(prima), piatto(dati), { partenza: "Partenza", ora: "Orario", sosta: "Sosta", margine: "Margine", rientro: "Rientro", appMaps: "App Maps" });
  if ((prima?.chiave || "") !== dati.chiave) cambi.push("Chiave Google cambiata"); // la chiave non si scrive nel registro
  const batch = db.batch();
  batch.set(db.collection("impostazioni").doc("giro"), dati);
  registra(batch, "consegne", "Impostazioni del giro modificate", cambi.join("; ") || "nessun cambiamento", "giro");
  await batch.commit();
}

function meseCorrente() { return oggiISO().slice(0, 7); }
async function contaCalcoli(n) {
  await db.collection("consumi").doc(meseCorrente()).set({ calcoli: FV.increment(n) }, { merge: true });
}

// ---- Google Maps: tempi e distanze stradali ----
let chiaveCaricata = null;
let erroreChiave = false;
window.gm_authFailure = () => { erroreChiave = true; };

function caricaGoogle(chiave) {
  if (chiaveCaricata === chiave && window.google?.maps?.importLibrary) return Promise.resolve();
  if (chiaveCaricata) return Promise.reject(new Error("La chiave Google è cambiata: chiudi e riapri l'app."));
  return new Promise((ok, ko) => {
    const s = document.createElement("script");
    const t = setTimeout(() => { s.remove(); ko(new Error("Google Maps non risponde. Controlla la connessione.")); }, 20000);
    window.__mapsPronto = () => { clearTimeout(t); chiaveCaricata = chiave; ok(); };
    s.onerror = () => { clearTimeout(t); s.remove(); ko(new Error("Google Maps non raggiungibile. Controlla la connessione.")); };
    s.src = "https://maps.googleapis.com/maps/api/js?key=" + encodeURIComponent(chiave) + "&v=quarterly&language=it&region=IT&loading=async&callback=__mapsPronto";
    document.head.appendChild(s);
  });
}

// Google accetta al massimo 25 partenze x 25 arrivi per richiesta: oltre, si divide in blocchi
const BLOCCO = 25;
async function matriceGoogle(nodi, chiave) {
  await caricaGoogle(chiave);
  const { RouteMatrix } = await google.maps.importLibrary("routes");
  const punti = nodi.map((c) => (haCoord(c) ? { lat: c.lat, lng: c.lon } : posGoogle(c)));
  const n = nodi.length;
  const s = nodi.map(() => Array(n).fill(null)), m = nodi.map(() => Array(n).fill(null));
  for (let i = 0; i < n; i += BLOCCO) for (let j = 0; j < n; j += BLOCCO) {
    const o = punti.slice(i, i + BLOCCO), d = punti.slice(j, j + BLOCCO);
    let ris;
    try {
      ris = await RouteMatrix.computeRouteMatrix({
        origins: o, destinations: d, travelMode: "DRIVING", routingPreference: "TRAFFIC_UNAWARE",
        region: "it", fields: ["durationMillis", "distanceMeters", "condition"]
      });
    } catch (e) {
      throw new Error(erroreChiave ? "Google rifiuta la chiave. Controlla la chiave e il sito autorizzato." : "Google ha risposto: " + (e.message || e));
    }
    await contaCalcoli(o.length * d.length).catch(() => {});
    ris.matrix.rows.forEach((r, a) => r.items.forEach((x, b) => {
      if (i + a === j + b) { s[i + a][j + b] = 0; m[i + a][j + b] = 0; return; }
      if (x.error || x.condition === "ROUTE_NOT_FOUND" || x.durationMillis == null) return;
      s[i + a][j + b] = Math.round(Number(x.durationMillis) / 1000);
      m[i + a][j + b] = Number(x.distanceMeters) || 0;
    }));
  }
  return { s, m };
}

function posizioneAttuale() {
  return new Promise((ok, ko) => {
    if (!navigator.geolocation) { ko(new Error("Questo dispositivo non fornisce la posizione.")); return; }
    navigator.geolocation.getCurrentPosition(
      (p) => ok({ lat: Number(p.coords.latitude.toFixed(6)), lon: Number(p.coords.longitude.toFixed(6)), precisione: Math.round(p.coords.accuracy) }),
      (e) => ko(new Error(e.code === 1 ? "Permesso negato: autorizza la posizione per questo sito nelle impostazioni del telefono." : "Posizione non disponibile, riprova all'aperto.")),
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 }
    );
  });
}

// ============================================================
// Schermate Giro e Clienti. "app" sono le funzioni prestate da app.js
// ============================================================
function creaConsegne(app) {
  const $ = app.$, esc = app.esc;
  const LIMITE_GRATIS = 10000; // calcoli Google gratuiti al mese (Route Matrix Essentials)
  let clienti = [], consegne = [], giri = [], imp = null, calcoliMese = 0;
  let editCli = null, modificaCli = false, tornaOrdine = false;
  let matriceInMemoria = null; // evita di richiedere a Google gli stessi dati
  let oraModificata = false, occupato = false;

  const cliente = (id) => clienti.find((c) => c.id === id);
  // Cliente di una consegna: dall'archivio, oppure con l'indirizzo scritto a mano nell'ordine. null = manca l'indirizzo
  function cli(con) {
    const c = con.clienteId ? cliente(con.clienteId) : null;
    if (c && !con.o.altroIndirizzo) return c;
    if (!con.o.indirizzo) return null;
    return { nome: con.o.cliente, telefono: con.o.telefono || "", via: con.o.indirizzo, note: c?.note || "", da: c?.da || "", a: c?.a || "", sosta: c?.sosta ?? null };
  }
  const nomeCli = (c) => cliente(c.clienteId)?.nome || c.clienteNome || "";
  const numero = (v) => (v === "" || v == null ? null : Number(v));
  function chiudi(nome) { $("modale-" + nome).classList.add("nascosto"); }

  // ---------- Dati di una tappa ----------
  function fascia(con) {
    const c = cli(con) || {};
    // se l'ordine ha un orario suo, vale quello; altrimenti quello del cliente
    const sua = con.da || con.a;
    return { da: (sua ? con.da : c.da) || "", a: (sua ? con.a : c.a) || "" };
  }
  function testoFascia(f) {
    if (f.da && f.a) return "dalle " + f.da + " alle " + f.a;
    if (f.da) return "dalle " + f.da;
    if (f.a) return "entro le " + f.a;
    return "";
  }
  function datiTappa(con) {
    const c = cli(con) || {}, f = fascia(con);
    return { da: oraASec(f.da), a: oraASec(f.a), priorita: !!con.priorita, sosta: (c.sosta ?? imp?.sosta ?? 5) * 60 };
  }
  // Se la firma cambia, il giro calcolato non è più valido
  function firmaTappa(con) { return JSON.stringify([posGoogle(cli(con) || {}), datiTappa(con)]); }
  function firmaImp() { return JSON.stringify([posGoogle(imp?.partenza || {}), imp?.margine, imp?.rientro]); }

  const dataGiro = () => $("giro-data").value || oggiISO();
  const delGiorno = (d) => consegne.filter((c) => c.data === d);
  const giroDi = (d) => giri.find((g) => g.id === d);

  function statoGiro(d) {
    const daFare = delGiorno(d).filter((c) => c.stato !== "consegnata" && cli(c));
    const g = giroDi(d);
    if (!g) return { g: null, daFare, tappe: [], fuori: daFare, daRicalcolare: daFare.length > 0 };
    const tappe = [];
    let cambiato = g.firmaImp !== firmaImp();
    g.tappe.forEach((t) => {
      const con = consegne.find((c) => c.id === t.id);
      if (con?.stato === "consegnata" && con.data === d) return;
      if (!con || con.data !== d || !cli(con)) { cambiato = true; return; }
      if (t.firma !== firmaTappa(con)) cambiato = true;
      tappe.push({ ...t, con });
    });
    const dentro = new Set(tappe.map((t) => t.id));
    const fuori = daFare.filter((c) => !dentro.has(c.id));
    if ($("giro-ora").value && oraModificata && g.origine.tipo === "sede") cambiato = true;
    return { g, daFare, tappe, fuori, daRicalcolare: daFare.length > 0 && (cambiato || fuori.length > 0) };
  }

  // Giorno vuoto: le consegne da fare nei 7 giorni successivi. Un clic apre il giorno
  function anteprimaConsegne(d) {
    const fine = spostaGiorni(d, 7), giorni = {};
    consegne.filter((c) => c.stato !== "consegnata" && c.data > d && c.data <= fine).forEach((c) => (giorni[c.data] ||= []).push(c));
    const date = Object.keys(giorni).sort();
    if (!date.length) return '<p class="testo-secondario" style="text-align:center">Nessuna consegna nemmeno nei 7 giorni successivi.</p>';
    return '<h3 class="sezione">Prossime consegne</h3>' + date.map((g) => {
      const nome = new Date(g + "T12:00:00").toLocaleDateString("it-IT", { weekday: "long", day: "numeric", month: "long" }), n = giorni[g].length;
      return `<button type="button" class="card giorno" data-giorno="${g}"><span class="info"><span class="titolo">${nome[0].toUpperCase() + nome.slice(1)}${g === spostaGiorni(oggiISO(), 1) ? " (domani)" : g === oggiISO() ? " (oggi)" : ""}</span>${giorni[g].map((c) => {
        const x = cli(c), f = testoFascia(fascia(c));
        return `<span class="fermata"><b>${esc(nomeCli(c))}</b>${c.priorita ? ' <span class="badge warn">Urgente</span>' : ""}<small>${x ? esc(indirizzoTesto(x)) : "Manca l'indirizzo"}${f ? " · riceve " + f : ""}</small><small>📦 ${esc(c.merce)}</small></span>`;
      }).join("")}</span><span class="qta">${n}<small>${n === 1 ? "consegna" : "consegne"}</small></span></button>`;
    }).join("");
  }

  // ---------- Giro ----------
  function renderGiro() {
    const d = dataGiro(), s = statoGiro(d), w = puoConsegnare();
    if (!oraModificata) $("giro-ora").value = (s.g?.origine.tipo === "sede" && s.g.ora) || imp?.ora || "09:00";

    const avv = [];
    if (!imp?.partenza?.via) avv.push(["", isAdmin() ? "Per iniziare, scrivi il punto di partenza in <b>⚙️ Impostazioni del giro</b>." : "Manca il punto di partenza: chiedi all'amministratore di inserirlo."]);
    else if (!imp.chiave) avv.push(["", "Manca la chiave di Google Maps" + (isAdmin() ? " (<b>⚙️ Impostazioni del giro</b>)" : "") + ". Senza chiave il giro si può solo stimare in linea d'aria, e solo per i clienti con la posizione esatta."]);
    const arretrate = consegne.filter((c) => c.stato !== "consegnata" && c.data < oggiISO());
    if (arretrate.length && d === oggiISO()) avv.push(["rosso", `${arretrate.length === 1 ? "C'è 1 consegna non fatta" : "Ci sono " + arretrate.length + " consegne non fatte"} dei giorni scorsi. ${isAdmin() ? "Aprile in Ordini clienti per cambiare la data." : "Avvisa l'amministratore, che può cambiare la data."}`]);
    if (s.g && s.daRicalcolare) avv.push(["", s.fuori.length ? "Ci sono consegne nuove che non sono ancora nel giro: ricalcolalo." : "Qualcosa è cambiato dopo il calcolo: ordine e orari vanno ricalcolati."]);
    if (s.g && !s.daRicalcolare && s.tappe.some((t) => t.ritardo > 60)) avv.push(["rosso", "Non è possibile rispettare tutti gli orari: le tappe in ritardo sono segnate in rosso. Prova a partire prima."]);
    if (s.g?.stima && s.tappe.length) avv.push(["", "Tempi e distanze sono una <b>stima in linea d'aria</b>, non calcolati da Google sulle strade."]);
    const lontane = s.tappe.filter((t) => t.lontana);
    if (lontane.length) avv.push(["rosso", "Controlla l'indirizzo di <b>" + lontane.map((t) => esc(nomeCli(t.con))).join(", ") + "</b>: risulta a più di 100 km dalla partenza, Google potrebbe averlo interpretato male."]);
    $("giro-avvisi").innerHTML = avv.map(([c, t]) => `<div class="avviso ${c}">${t}</div>`).join("");

    const b = $("btn-calcola");
    b.classList.toggle("nascosto", !w || !s.daFare.length);
    b.disabled = $("btn-da-qui").disabled = occupato;
    b.className = b.className.replace(/btn-(accento|ok)/, s.daRicalcolare ? "btn-accento" : "btn-ok");
    b.textContent = occupato ? "Calcolo in corso..." : !s.g ? "🧭 Calcola il giro migliore" : s.daRicalcolare ? "🧭 Ricalcola il giro" : "✅ Giro calcolato (tocca per rifarlo)";
    $("btn-da-qui").classList.toggle("nascosto", !w || !s.daFare.length || d !== oggiISO());

    // Totali e link: solo se il giro corrisponde alle consegne attuali
    const valido = s.g && s.tappe.length && !s.daRicalcolare;
    const iniziato = valido && s.tappe.length < s.g.tappe.length;
    $("giro-totali").innerHTML = valido && !iniziato ? `<div class="totali"><div>${km(s.g.metri)}<small>in totale</small></div><div>${durata(s.g.guida)}<small>di guida</small></div><div>${secAOra(s.g.fine)}<small>${imp?.rientro ? "rientro" : "fine giro"}</small></div></div>${s.g.stima ? "" : '<div class="aiuto" style="margin:-6px 0 12px">Tempi e distanze: Google Maps</div>'}` : "";
    if (valido) {
      const punti = s.tappe.map((t, i) => ({ pos: posGoogle(cli(t.con)), n: i + 1 }));
      if (imp?.rientro) punti.push({ pos: posGoogle(imp.partenza), n: null });
      const origine = iniziato || s.g.origine.tipo !== "sede" ? null : posGoogle(imp.partenza);
      const link = linkGiro(origine, punti, imp?.appMaps === false ? 4 : 9);
      const nome = (l) => l.da == null ? "rientro" : l.a == null ? (l.da === s.tappe.length ? "tappa " + l.da : "tappe " + l.da + "-" + s.tappe.length) + " e rientro" : l.da === l.a ? "tappa " + l.da : "tappe " + l.da + "-" + l.a;
      $("giro-link").innerHTML = link.map((l) => `<a class="btn btn-primario btn-blocco" target="_blank" rel="noopener" href="${esc(l.url)}">🗺️ Apri in Google Maps${link.length > 1 ? ": " + nome(l) : ""}</a>`).join("")
        + '<button id="btn-pdf-giro" class="btn btn-secondario btn-blocco">🖨️ PDF del giro</button>';
    } else $("giro-link").innerHTML = "";

    let h = "";
    s.tappe.forEach((t, i) => {
      const c = cli(t.con), f = testoFascia(fascia(t.con)), tardi = !s.daRicalcolare && t.ritardo > 60;
      let bd = "";
      if (t.con.priorita) bd += '<span class="badge warn">Urgente</span>';
      if (tardi) bd += `<span class="badge">In ritardo di ${durata(t.ritardo)}</span>`;
      if (!s.daRicalcolare && t.attesa > 60) bd += `<span class="badge warn">Attesa ${durata(t.attesa)}</span>`;
      h += `<div class="tappa ${tardi ? "tardi" : ""}" data-id="${esc(t.id)}">
        <div class="testa"><div class="num">${i + 1}</div>
          <div class="info" data-az="apri"><div class="titolo">${esc(c.nome)}</div>
            <div class="dettagli">${esc(indirizzoTesto(c))}</div>
            ${t.con.merce ? `<div class="dettagli">📦 ${esc(t.con.merce)}</div>` : ""}
            ${c.note || t.con.note ? `<div class="dettagli">📝 ${esc([c.note, t.con.note].filter(Boolean).join(" · "))}</div>` : ""}
            ${s.daRicalcolare ? "" : `<div class="dettagli">🚗 ${km(t.metri)} · ${durata(t.sec)}${f ? " · riceve " + f : ""}</div>`}
            ${bd ? `<div class="dettagli">${bd}</div>` : ""}</div>
          <div class="ora">${s.daRicalcolare ? "--:--" : secAOra(t.arrivo) + "<small>arrivo</small>"}</div></div>
        <div class="azioni">
          <a class="btn btn-primario" target="_blank" rel="noopener" href="${esc(linkNaviga(c))}">🧭 Naviga</a>
          ${w ? `<button class="btn btn-ok" data-az="fatta">✅ Consegnata</button>
          <button class="btn btn-secondario" data-az="su" aria-label="Sposta prima" ${i === 0 || s.daRicalcolare || occupato ? "disabled" : ""}>▲</button>
          <button class="btn btn-secondario" data-az="giu" aria-label="Sposta dopo" ${i === s.tappe.length - 1 || s.daRicalcolare || occupato ? "disabled" : ""}>▼</button>` : ""}
        </div></div>`;
    });
    if (s.fuori.length) {
      h += `<h3 class="sezione">${s.g ? "Non ancora nel giro" : "Da consegnare"} (${s.fuori.length})</h3>` + s.fuori.map((c) => cardConsegna(c)).join("");
    }
    const orfane = delGiorno(d).filter((c) => c.stato !== "consegnata" && !cli(c));
    if (orfane.length) h += '<h3 class="sezione">Manca l\'indirizzo: apri l\'ordine e scrivilo</h3>' + orfane.map((c) => cardConsegna(c)).join("");
    const fatte = delGiorno(d).filter((c) => c.stato === "consegnata");
    $("lista-giro").innerHTML = h || `<div class="stato-vuoto">${fatte.length ? "Tutte le consegne del giorno sono fatte. 🎉" : "Nessuna consegna per questo giorno.<br />Compaiono qui gli ordini clienti con &quot;Consegna&quot;."}</div>` + anteprimaConsegne(d);
    $("giro-fatte").innerHTML = fatte.length ? `<h3 class="sezione">Consegnate (${fatte.length})</h3><div class="lista">${fatte.map((c) => cardConsegna(c)).join("")}</div>` : "";
  }

  $("giro-data").addEventListener("change", () => { oraModificata = false; renderGiro(); });
  $("giro-ora").addEventListener("change", () => { oraModificata = true; renderGiro(); });

  async function ottieniMatrice(nodi) {
    const firma = JSON.stringify(nodi.map(posGoogle));
    if (matriceInMemoria?.firma === firma) return matriceInMemoria;
    let mat, stima = false;
    if (imp.chiave) {
      const n = nodi.length ** 2;
      if (calcoliMese + n > LIMITE_GRATIS && !await chiedi(`Questo mese sono già stati usati ${calcoliMese} calcoli Google su ${LIMITE_GRATIS} gratuiti. Questo giro ne richiede ${n}: la parte oltre il limite è a pagamento (circa 5 dollari ogni 1000). Continuare?`)) return null;
      mat = await matriceGoogle(nodi, imp.chiave);
    } else {
      const senza = nodi.filter((c) => !haCoord(c));
      if (senza.length) throw new Error("Senza la chiave di Google Maps servono le posizioni esatte. Mancano: " + senza.map((c) => c.nome || "punto di partenza").join(", ") + ".\n\nInserisci la chiave in Impostazioni del giro.");
      mat = matriceStimata(nodi); stima = true;
    }
    matriceInMemoria = { firma, mat, stima };
    return matriceInMemoria;
  }

  // da: "sede" o { lat, lon }. ordineFisso: elenco di id (spostamento a mano) oppure null
  async function calcola(da, ordineFisso) {
    const d = dataGiro();
    if (!imp?.partenza?.via) { avvisa("Scrivi prima il punto di partenza in Impostazioni del giro."); return; }
    const lista = statoGiro(d).daFare;
    if (!lista.length) return;
    if (lista.length > 49) { avvisa("Massimo 49 consegne per giro: dividile su più giorni."); return; }

    const adesso = new Date(), oraSec = adesso.getHours() * 3600 + adesso.getMinutes() * 60;
    let inizio = oraASec($("giro-ora").value || imp.ora), origine = { tipo: "sede" };
    if (da !== "sede") {
      origine = { tipo: "gps", lat: da.lat, lon: da.lon };
      if (!ordineFisso) inizio = oraSec; else inizio = oraASec(giroDi(d).ora);
    } else if (!ordineFisso && d === oggiISO() && inizio < oraSec) {
      if (!await chiedi("L'orario di partenza è già passato. Calcolo il giro partendo adesso (" + secAOra(oraSec) + ")?")) return;
      inizio = oraSec;
    }

    occupato = true; renderGiro();
    try {
      // Il rientro va sempre alla sede: se parto dal GPS aggiungo la sede come nodo in più
      const cliGiro = lista.map((c) => cli(c));
      const nodi = [da === "sede" ? imp.partenza : { ...da, nome: "posizione attuale" }, ...cliGiro];
      const conSede = da !== "sede" && imp.rientro;
      if (conSede) nodi.push(imp.partenza);
      const r = await ottieniMatrice(nodi);
      if (!r) return;

      const irr = lista.filter((_, i) => r.mat.s[0][i + 1] == null);
      if (irr.length) throw new Error("Google non trova la strada per: " + irr.map(nomeCli).join(", ") + ".\n\nControlla l'indirizzo o inserisci la posizione esatta nella scheda del cliente.");
      const buco = r.mat.s.some((x) => x.some((v) => v == null));
      if (buco) throw new Error("Google non ha trovato la strada tra alcune tappe. Controlla che gli indirizzi (anche quello di partenza) siano completi di città.");

      const f = 1 + (imp.margine || 0) / 100;
      const mat = { s: r.mat.s.map((x) => x.map((v) => Math.round(v * f))), m: r.mat.m.map((x) => [...x]) };
      if (conSede) { // il ritorno "al nodo 0" diventa il ritorno alla sede
        const k = nodi.length - 1;
        for (let i = 1; i < k; i++) { mat.s[i][0] = mat.s[i][k]; mat.m[i][0] = mat.m[i][k]; }
      }
      const tappe = lista.map(datiTappa), opz = { inizio, rientro: !!imp.rientro };
      const ordine = ordineFisso ? ordineFisso.map((id) => lista.findIndex((c) => c.id === id)) : ottimizzaGiro(tappe, mat, opz);
      const o = calcolaOrari(ordine, tappe, mat, opz);
      await salvaGiro(d, {
        ora: secAOra(inizio), origine, stima: r.stima, firmaImp: firmaImp(),
        metri: o.metri, guida: o.guida, fine: o.fine,
        tappe: o.righe.map((x) => ({
          id: lista[x.i].id, firma: firmaTappa(lista[x.i]), arrivo: x.arrivo, sec: x.sec, metri: x.metri, attesa: x.attesa, ritardo: x.ritardo,
          lontana: mat.m[0][x.i + 1] > 100000
        }))
      });
      oraModificata = false;
    } catch (e) { avvisa(e.message || e); }
    finally { occupato = false; renderGiro(); }
  }
  $("btn-calcola").addEventListener("click", () => calcola("sede", null));
  $("btn-da-qui").addEventListener("click", async () => {
    const b = $("btn-da-qui");
    b.disabled = true;
    try { const p = await posizioneAttuale(); await calcola({ lat: p.lat, lon: p.lon }, null); }
    catch (e) { avvisa(e.message); }
    b.disabled = false;
  });

  async function sposta(id, passo) {
    const d = dataGiro(), s = statoGiro(d), ids = s.tappe.map((t) => t.id), i = ids.indexOf(id), j = i + passo;
    if (i < 0 || j < 0 || j >= ids.length) return;
    if (s.tappe.length < s.g.tappe.length && !await chiedi("Il giro è già iniziato: gli orari verranno ricalcolati dal punto di partenza. Se vuoi orari precisi usa \"Ricalcola da dove sono adesso\". Continuare?")) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    await calcola(s.g.origine.tipo === "sede" ? "sede" : { lat: s.g.origine.lat, lon: s.g.origine.lon }, ids);
  }

  $("tab-giro").addEventListener("click", async (e) => {
    if (e.target.closest("#btn-pdf-giro")) { pdfGiro(); return; }
    const giorno = e.target.closest("[data-giorno]");
    if (giorno) { $("giro-data").value = giorno.dataset.giorno; oraModificata = false; renderGiro(); window.scrollTo(0, 0); return; }
    const card = e.target.closest(".card");
    if (card) { app.apriOrdine(card.dataset.id); return; }
    const t = e.target.closest(".tappa"), az = e.target.closest("[data-az]")?.dataset.az;
    if (!t || !az) return;
    if (az === "apri") app.apriOrdine(t.dataset.id);
    else if (az === "su") sposta(t.dataset.id, -1);
    else if (az === "giu") sposta(t.dataset.id, 1);
    else if (az === "fatta") {
      const b = e.target.closest("button"), con = consegne.find((x) => x.id === t.dataset.id);
      if (!con || b.disabled) return;
      if (!await chiedi("Consegnato a " + nomeCli(con) + "?\n" + con.merce, "Sì, consegnato")) return;
      b.disabled = true; // evita di scalare due volte il magazzino
      try { await cambiaStatoOrdine(con.o, "ritirato", app.esistenti()); } catch (err) { avvisa("Errore: " + err.message); b.disabled = false; }
    }
  });

  // ---------- PDF del giro ----------
  async function pdfGiro() {
    const b = $("btn-pdf-giro"), d = dataGiro(), s = statoGiro(d);
    b.disabled = true;
    try {
      const JsPDF = await app.preparaPdf();
      const doc = new JsPDF();
      doc.setFontSize(16);
      doc.text("Giro consegne del " + formattaData(d), 14, 15);
      doc.setFontSize(10);
      doc.text(s.tappe.length + " consegne - partenza " + s.g.ora + (imp?.rientro ? " - rientro " : " - fine giro ") + secAOra(s.g.fine) + (s.g.stima ? " - tempi stimati" : " - tempi e distanze: Google Maps"), 14, 22);
      const righe = s.tappe.map((t, i) => {
        const c = cli(t.con), f = testoFascia(fascia(t.con));
        return [i + 1, secAOra(t.arrivo), c.nome + (c.telefono ? "\n" + c.telefono : ""), indirizzoTesto(c) + (f ? "\nRiceve " + f : ""), [t.con.mercePdf, c.note, t.con.note].filter(Boolean).join("\n"), ""];
      });
      // Ultima riga: a che ora si torna alla sede
      if (imp?.rientro) righe.push(["", secAOra(s.g.fine), "Rientro in sede", indirizzoTesto(imp.partenza), "", ""].map((content) => ({ content, styles: { fontStyle: "bold", fillColor: [221, 232, 243] } })));
      doc.autoTable({
        startY: 27,
        head: [["N.", "Arrivo", "Cliente", "Indirizzo", "Merce e note", "Fatto"]],
        body: righe,
        styles: { fontSize: 9, valign: "middle" },
        headStyles: { fillColor: [31, 78, 121] },
        columnStyles: { 0: { cellWidth: 10 }, 1: { cellWidth: 16, fontStyle: "bold" }, 5: { cellWidth: 14 } }
      });
      await app.esportaPdf(doc, "giro-" + d + ".pdf");
    } catch (e) { avvisa("Impossibile creare il PDF: " + e.message); }
    b.disabled = false;
  }

  function cardConsegna(c) {
    const cl = cli(c), g = giorniA(c.data), fatta = c.stato === "consegnata", f = testoFascia(fascia(c));
    let b = "";
    if (fatta) b = '<span class="badge ok">Consegnata</span>';
    else if (g < 0) b = '<span class="badge">Non fatta</span>';
    if (!fatta && c.priorita) b += '<span class="badge warn">Urgente</span>';
    return `<div class="card ${fatta ? "" : g < 0 ? "esaurito" : g <= 1 ? "sotto" : ""}" data-id="${esc(c.id)}"><div class="info">
      <div class="titolo">${esc(nomeCli(c))}</div>
      ${cl ? `<div class="dettagli">${esc(indirizzoTesto(cl))}</div>` : ""}
      ${c.merce ? `<div class="dettagli">📦 ${esc(c.merce)}</div>` : ""}
      <div class="dettagli">${f ? "riceve " + f + " " : ""}${b}</div></div></div>`;
  }
  function bottoneExtra(box, txt, cls, fn) {
    const b = document.createElement("button");
    b.type = "button"; b.className = "btn btn-blocco " + cls; b.style.marginTop = "10px"; b.textContent = txt;
    b.addEventListener("click", async () => {
      b.disabled = true;
      try { await fn(); } catch (e) { avvisa("Errore: " + e.message); }
      b.disabled = false;
    });
    box.appendChild(b);
  }

  // ---------- Cliente e consegna dentro l'ordine ----------
  let collegato = null; // cliente d'archivio scelto per l'ordine aperto
  function collega(c) {
    collegato = c || null;
    if (c) {
      $("ord-cliente").value = c.nome;
      $("ord-telefono").value = c.telefono || "";
      $("ord-indirizzo").value = indirizzoTesto(c);
    }
    aggiornaCollegato();
  }
  function aggiornaCollegato() {
    chiudiTenda();
    const v = $("btn-ord-archivio"), consegna = $("ord-modalita").value === "consegna", conIndirizzo = $("ord-modalita").value !== "ritiro";
    v.classList.toggle("nascosto", !!collegato || !puoCaricareOrdini() || !conIndirizzo || $("ord-cliente").disabled);
    $("ord-collegato").textContent = collegato ? "👤 Cliente in archivio" : "";
    $("campo-consegna").classList.toggle("nascosto", !consegna);
    app.clienteScelto();
  }
  $("ord-modalita").addEventListener("change", aggiornaCollegato);
  // Tendina: tutti i clienti in archivio, filtrati mentre si scrive
  const tenda = $("ord-suggerimenti");
  const chiudiTenda = () => { tenda.innerHTML = ""; $("ord-cliente").setAttribute("aria-expanded", "false"); };
  function apriTenda() {
    if ($("ord-cliente").disabled) return;
    const t = collegato ? "" : $("ord-cliente").value.trim().toLowerCase(); // cliente già scelto: mostra tutti per cambiarlo
    const l = clienti.filter((c) => (c.nome + " " + indirizzoTesto(c)).toLowerCase().includes(t)).sort((a, b) => a.nome.localeCompare(b.nome));
    tenda.innerHTML = '<div class="tenda">' + '<button type="button" class="sugg nuovo">+ Nuovo cliente</button>'
      + l.map((c) => `<button type="button" class="sugg" data-id="${esc(c.id)}"><b>${c.tipo === "puntovendita" ? "🏪 " : ""}${esc(c.nome)}</b><br />${esc(indirizzoTesto(c))}</button>`).join("")
      + (l.length ? "" : `<p class="aiuto">${clienti.length ? "Nessun cliente con questo nome." : "Nessun cliente in archivio."}</p>`) + "</div>";
    $("ord-cliente").setAttribute("aria-expanded", "true");
  }
  ["focus", "click"].forEach((ev) => $("ord-cliente").addEventListener(ev, () => { if (!tenda.innerHTML) apriTenda(); }));
  $("ord-cliente").addEventListener("input", () => { collegato = null; aggiornaCollegato(); apriTenda(); });
  $("ord-cliente").addEventListener("keydown", (e) => { if (e.key === "Escape") chiudiTenda(); });
  document.addEventListener("pointerdown", (e) => { if (!e.target.closest("#campo-cliente")) chiudiTenda(); });
  document.addEventListener("focusin", (e) => { if (!e.target.closest("#campo-cliente")) chiudiTenda(); });
  tenda.addEventListener("click", (e) => {
    const b = e.target.closest(".sugg");
    if (!b) return;
    if (b.dataset.id) { collega(cliente(b.dataset.id)); return; }
    const nome = collegato ? "" : $("ord-cliente").value.trim();
    chiudiTenda();
    tornaOrdine = true;
    $("modale-ordine").classList.add("nascosto");
    apriCliente(null);
    $("cli-nome").value = nome;
    if (nome) $("cli-telefono").value = $("ord-telefono").value.trim();
  });
  $("btn-ord-archivio").addEventListener("click", () => {
    tornaOrdine = true;
    $("modale-ordine").classList.add("nascosto");
    apriCliente(null);
    $("cli-nome").value = $("ord-cliente").value.trim();
    $("cli-telefono").value = $("ord-telefono").value.trim();
    $("cli-via").value = $("ord-indirizzo").value.trim();
  });

  // Chiamata da app.js quando si apre un ordine
  function apriOrdine(o) {
    collegato = (o?.clienteId && cliente(o.clienteId)) || null;
    if (collegato && !o.altroIndirizzo && o.modalita !== "ritiro" && o.stato !== "ritirato") $("ord-indirizzo").value = indirizzoTesto(collegato);
    $("ord-da").value = o?.da || "";
    $("ord-a").value = o?.a || "";
    $("ord-prio").checked = !!o?.priorita;
    aggiornaCollegato();
  }
  // Chiamata da app.js al salvataggio: null = dati non validi
  function datiOrdine() {
    const consegna = $("ord-modalita").value === "consegna", da = $("ord-da").value, a = $("ord-a").value, ind = $("ord-indirizzo").value.trim();
    const conIndirizzo = $("ord-modalita").value !== "ritiro";
    if (conIndirizzo && !ind) { avvisa("Scrivi l'indirizzo di " + (consegna ? "consegna" : "spedizione") + "."); return null; }
    if (consegna && da && a && da >= a) { avvisa("L'orario \"Entro le\" deve essere dopo \"Non prima delle\"."); return null; }
    return {
      clienteId: collegato?.id || null,
      altroIndirizzo: !!(conIndirizzo && collegato && ind !== indirizzoTesto(collegato)),
      da: consegna ? da : "", a: consegna ? a : "", priorita: consegna && $("ord-prio").checked
    };
  }
  // Indirizzo aggiornato di un ordine (per elenco e PDF)
  function indirizzoOrdine(o) {
    const c = o.clienteId && !o.altroIndirizzo && o.stato !== "ritirato" ? cliente(o.clienteId) : null;
    return c ? indirizzoTesto(c) : o.indirizzo || "";
  }

  // ---------- Clienti ----------
  function renderClienti() {
    const t = $("input-ricerca-cli").value.trim().toLowerCase();
    const l = clienti.filter((c) => !t || (c.nome + " " + indirizzoTesto(c)).toLowerCase().includes(t)).sort((a, b) => a.nome.localeCompare(b.nome));
    $("lista-cli").innerHTML = l.length ? l.map((c) => {
      const f = testoFascia({ da: c.da, a: c.a });
      return `<div class="card" data-id="${esc(c.id)}"><div class="info"><div class="titolo">${c.tipo === "puntovendita" ? "🏪 " : ""}${esc(c.nome)}</div>
        <div class="dettagli">${esc(indirizzoTesto(c))}</div>
        <div class="dettagli">${c.telefono ? "📞 " + esc(c.telefono) + " " : ""}${f ? "· riceve " + f + " " : ""}${haCoord(c) ? '<span class="badge ok">Posizione esatta</span>' : ""}</div></div></div>`;
    }).join("") : `<div class="stato-vuoto">${clienti.length ? "Nessun cliente trovato." : "Nessun cliente. Aggiungili uno alla volta o con Importa elenco."}</div>`;
    $("riepilogo-cli").textContent = clienti.length + " clienti";
  }
  $("input-ricerca-cli").addEventListener("input", renderClienti);
  $("lista-cli").addEventListener("click", (e) => { const c = e.target.closest(".card"); if (c) apriCliente(c.dataset.id); });

  const campiIndirizzo = () => ({ via: $("cli-via").value.trim(), cap: $("cli-cap").value.trim(), citta: $("cli-citta").value.trim(), prov: $("cli-prov").value.trim().toUpperCase() });
  const AIUTO_POS = $("cli-pos-esito").textContent;

  // Un cliente esistente si apre in sola lettura; "Modifica" sblocca i campi
  function apriCliente(id, modifica = !id) {
    const c = editCli = id ? cliente(id) : null;
    if (id && !c) { chiudi("cliente"); avvisa("Questo cliente non c'è più: è stato eliminato."); return; }
    const w = modificaCli = modifica && (isAdmin() || (!id && puoCaricareOrdini())); // la segreteria aggiunge, solo l'admin modifica
    $("titolo-cliente").textContent = c ? c.nome : "Nuovo cliente";
    $("cli-tipo").value = c?.tipo || "cliente";
    ["nome", "telefono", "via", "citta", "cap", "prov", "da", "a", "note", "ragione", "piva", "cf", "sede"].forEach((k) => { $("cli-" + k).value = c?.[k] || ""; });
    $("cli-sosta").value = c?.sosta ?? "";
    $("cli-pos").value = haCoord(c) ? c.lat + ", " + c.lon : "";
    $("cli-pos-esito").textContent = AIUTO_POS;
    document.querySelectorAll("#form-cliente input, #form-cliente textarea, #form-cliente select").forEach((x) => { x.disabled = !w; });
    // Prezzi: li scrive solo l'admin, e solo quando le regole nuove sono pubblicate
    const p = id ? app.prezziCliente(id) : null;
    $("cli-prezzi").classList.toggle("nascosto", !isAdmin());
    $("cli-prezzi-nota").textContent = app.prezziAttivi() ? "A pezzo singolo, IVA esclusa. Vale per tutti i prodotti di quel magazzino. Li vedono solo admin e segreteria." : app.avvisoRegole();
    Object.keys(TIPI).forEach((t) => {
      const x = $("cli-prezzo-" + t);
      x.value = p?.[t] == null ? "" : euroPrezzo(p[t]).replace("€ ", "");
      if (!app.prezziAttivi()) x.disabled = true;
    });
    ["btn-salva-cliente", "btn-qui"].forEach((x) => $(x).classList.toggle("nascosto", !w));
    $("btn-annulla-cliente").textContent = c && w ? "Annulla" : "Chiudi";
    const ex = $("cli-extra");
    ex.innerHTML = "";
    if (c && isAdmin() && !w) bottoneExtra(ex, "✏️ Modifica", "btn-secondario", () => {
      apriCliente(c.id, true);
      $("modale-cliente").querySelector(".modale").scrollTop = 0;
    });
    if (c && w) bottoneExtra(ex, "Elimina cliente", "btn-pericolo", async () => {
      if (!await chiedi("Eliminare " + c.nome + " dall'archivio? I suoi ordini restano.")) return;
      await eliminaCliente(c, !!app.prezziCliente(c.id)); chiudi("cliente");
    });
    $("modale-cliente").classList.remove("nascosto");
  }
  function chiudiCliente(nuovo) {
    chiudi("cliente");
    if (!tornaOrdine) return;
    tornaOrdine = false;
    $("modale-ordine").classList.remove("nascosto");
    if (nuovo) collega(nuovo);
  }
  $("btn-nuovo-cliente").addEventListener("click", () => apriCliente(null));
  // Annulla scarta le modifiche e torna alla scheda in sola lettura
  $("btn-annulla-cliente").addEventListener("click", () => { if (editCli && modificaCli) apriCliente(editCli.id); else chiudiCliente(null); });
  $("btn-verifica").addEventListener("click", () => {
    const c = campiIndirizzo(), p = leggiPosizione($("cli-pos").value);
    if (!p && (!c.via || !c.citta)) { avvisa("Scrivi prima via e città."); return; }
    window.open(linkCerca({ ...c, ...(p || {}) }), "_blank");
  });
  $("btn-qui").addEventListener("click", async () => {
    const b = $("btn-qui"), c = editCli, stessa = () => modificaCli && editCli === c; // la scheda può cambiare mentre si aspetta il GPS
    b.disabled = true;
    $("cli-pos-esito").textContent = "Cerco la posizione...";
    try {
      const p = await posizioneAttuale();
      if (!stessa()) { b.disabled = false; return; }
      $("cli-pos").value = p.lat + ", " + p.lon;
      $("cli-pos-esito").textContent = "Posizione presa (precisione circa " + p.precisione + " m). Tocca Salva." + (p.precisione > 50 ? " È poco precisa: meglio riprovare all'aperto." : "");
    } catch (e) { if (stessa()) $("cli-pos-esito").textContent = e.message; }
    b.disabled = false;
  });
  $("form-cliente").addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!modificaCli) return;
    const testo = $("cli-pos").value.trim();
    let p = leggiPosizione(testo);
    if (testo && !p) { avvisa("La posizione esatta non è leggibile. Servono due numeri, per esempio 45.40641, 11.87676. I link brevi di Google Maps non vanno bene."); return; }
    const ind = campiIndirizzo(), da = $("cli-da").value, a = $("cli-a").value;
    if (da && a && da >= a) { avvisa("L'orario \"Fino alle\" deve essere dopo \"Riceve dalle\"."); return; }
    if (editCli && p && haCoord(editCli) && p.lat === editCli.lat && p.lon === editCli.lon && indirizzoTesto(ind) !== indirizzoTesto(editCli)
      && await chiedi("Hai cambiato l'indirizzo ma la posizione esatta è ancora quella vecchia. La cancello?")) p = null;
    const piva = pulisciPiva($("cli-piva").value), cf = pulisciPiva($("cli-cf").value), errore = controllaFiscali(piva, cf);
    if (errore) { avvisa(errore); return; }
    let prezzi = null;
    const primaPrezzi = editCli ? app.prezziCliente(editCli.id) : null;
    if (isAdmin() && app.prezziAttivi()) {
      const p = Object.fromEntries(Object.keys(TIPI).map((t) => [t, leggiPrezzo($("cli-prezzo-" + t).value)]));
      if (Object.values(p).some(Number.isNaN)) { avvisa("Il prezzo non è leggibile. Scrivilo così: 2,50"); return; }
      if (Object.keys(p).some((t) => p[t] !== (primaPrezzi?.[t] ?? null))) prezzi = p;
    }
    $("btn-salva-cliente").disabled = true;
    try {
      const salvato = await salvaCliente(editCli, {
        nome: $("cli-nome").value.trim(), tipo: $("cli-tipo").value, telefono: $("cli-telefono").value.trim(), ...ind, da, a,
        sosta: numero($("cli-sosta").value), lat: p?.lat ?? null, lon: p?.lon ?? null, note: $("cli-note").value.trim(),
        ragione: $("cli-ragione").value.trim(), piva, cf, sede: $("cli-sede").value.trim()
      }, prezzi, primaPrezzi);
      chiudiCliente(salvato);
    } catch (err) { avvisa("Errore: " + err.message); }
    $("btn-salva-cliente").disabled = false;
  });

  // ---------- Importa ----------
  $("btn-importa-cli").addEventListener("click", () => { $("ic-testo").value = ""; $("ic-esito").textContent = ""; $("modale-import-cli").classList.remove("nascosto"); });
  $("btn-annulla-import-cli").addEventListener("click", () => chiudi("import-cli"));
  $("form-import-cli").addEventListener("submit", async (e) => {
    e.preventDefault();
    const chiaveCli = (nome, via) => (nome + "|" + via).toLowerCase().replace(/\s+/g, " ");
    const gia = new Set(clienti.map((c) => chiaveCli(c.nome, c.via || "")));
    const nuovi = [], errate = [];
    let doppi = 0;
    $("ic-testo").value.split(/\r?\n/).forEach((r, i) => {
      if (!r.trim()) return;
      const x = r.split(r.includes("\t") ? "\t" : ";").map((v) => v.trim());
      if (i === 0 && /^(nome|cliente)$/i.test(x[0])) return;
      const [nome, via, cap, citta, prov, telefono, ...note] = x;
      if (!nome || !via || !citta) { errate.push(i + 1); return; }
      const k = chiaveCli(nome, via);
      if (gia.has(k)) { doppi++; return; }
      gia.add(k);
      // Excel toglie lo zero iniziale dai CAP
      nuovi.push({ nome, tipo: "cliente", via, cap: /^\d{4}$/.test(cap) ? "0" + cap : cap, citta, prov: (prov || "").toUpperCase(), telefono: telefono || "", note: note.join("; "), da: "", a: "", sosta: null, lat: null, lon: null });
    });
    $("btn-salva-import-cli").disabled = true;
    try {
      await importaClienti(nuovi);
      $("ic-esito").textContent = `Importati ${nuovi.length}` + (doppi ? ` · già presenti ${doppi}` : "") + (errate.length ? ` · righe incomplete: ${errate.join(", ")}` : "");
    } catch (err) { $("ic-esito").textContent = "Errore: " + err.message; }
    $("btn-salva-import-cli").disabled = false;
  });

  // ---------- Impostazioni ----------
  function riempiImpostazioni() {
    const p = imp?.partenza || {};
    ["via", "citta", "cap", "prov"].forEach((k) => { $("gi-" + k).value = p[k] || ""; });
    if (imp) {
      $("gi-ora").value = imp.ora; $("gi-sosta").value = imp.sosta; $("gi-margine").value = imp.margine;
      $("gi-rientro").checked = imp.rientro; $("gi-app").checked = imp.appMaps; $("gi-chiave").value = imp.chiave || "";
    }
    document.querySelectorAll("#form-giro-imp input").forEach((x) => { x.disabled = !isAdmin(); });
    $("btn-salva-giro-imp").classList.toggle("nascosto", !isAdmin());
  }
  function renderConsumo() {
    $("gi-consumo").textContent = `Calcoli usati questo mese: ${calcoliMese} su ${LIMITE_GRATIS} gratuiti. Un giro con 10 consegne ne usa 121, con 20 ne usa 441.`;
  }
  $("form-giro-imp").addEventListener("submit", async (e) => {
    e.preventDefault();
    $("btn-salva-giro-imp").disabled = true;
    try {
      const partenza = { via: $("gi-via").value.trim(), citta: $("gi-citta").value.trim(), cap: $("gi-cap").value.trim(), prov: $("gi-prov").value.trim().toUpperCase() };
      if (imp?.partenza && indirizzoTesto(partenza) === indirizzoTesto(imp.partenza) && haCoord(imp.partenza)) { partenza.lat = imp.partenza.lat; partenza.lon = imp.partenza.lon; }
      await salvaImpostazioni({
        partenza, ora: $("gi-ora").value, sosta: numero($("gi-sosta").value) ?? 5, margine: numero($("gi-margine").value) ?? 15,
        rientro: $("gi-rientro").checked, appMaps: $("gi-app").checked, chiave: $("gi-chiave").value.trim()
      }, imp);
      chiudi("giro-imp");
    } catch (err) { avvisa("Errore: " + err.message); }
    $("btn-salva-giro-imp").disabled = false;
  });

  // ---------- Collegamento con app.js ----------
  $("btn-giro-imp").addEventListener("click", () => { riempiImpostazioni(); $("modale-giro-imp").classList.remove("nascosto"); });
  $("btn-annulla-giro-imp").addEventListener("click", () => chiudi("giro-imp"));

  function aggiornaOrdini() {
    consegne = app.ordini().filter((o) => o.modalita === "consegna").map((o) => ({
      id: o.id, o, clienteId: o.clienteId, clienteNome: o.cliente, data: o.dataRitiro, note: o.note || "",
      stato: o.stato === "ritirato" ? "consegnata" : "da_fare", da: o.da || "", a: o.a || "", priorita: !!o.priorita,
      merce: app.merce(o.righe), mercePdf: app.mercePdf(o.righe)
    }));
    renderGiro();
  }
  function avvia() {
    $("giro-data").value = oggiISO();
    const w = puoConsegnare(), subs = [];
    clienti = []; giri = []; imp = null; calcoliMese = 0; oraModificata = false;
    ["btn-giro-imp"].forEach((id) => $(id).classList.toggle("nascosto", !isAdmin()));
    if (haRuolo("laboratorio")) return subs;
    const err = (box, e) => { $(box).innerHTML = '<div class="stato-vuoto">Errore: ' + esc(e.message) + "<br />Hai pubblicato le nuove regole in Firebase?</div>"; };
    subs.push(ascolta("clienti", "nome", (l, e) => { if (e) return err("lista-cli", e); clienti = l; renderClienti(); renderGiro(); app.renderOrdini(); }));
    if (!w) return subs;
    subs.push(ascolta("giri", "data", (l, e) => {
      if (e) return err("lista-giro", e);
      giri = l; renderGiro();
      // I giri passati non servono più (e i dati di Google non vanno conservati): restano gli ordini
      if (w) l.filter((g) => g.id < oggiISO()).forEach((g) => db.collection("giri").doc(g.id).delete().catch(() => {}));
    }));
    subs.push(ascoltaDoc("impostazioni", "giro", (d, e) => { if (e) return; imp = d; renderGiro(); }));
    subs.push(ascoltaDoc("consumi", meseCorrente(), (d, e) => { if (e) return; calcoliMese = d?.calcoli || 0; renderConsumo(); }));
    return subs;
  }

  const isPuntoVendita = (o) => !!o.clienteId && cliente(o.clienteId)?.tipo === "puntovendita";

  return { isPuntoVendita, cliente, clienteOrdine: () => collegato, avvia, aggiornaOrdini, apriOrdine, datiOrdine, indirizzoOrdine };
}
