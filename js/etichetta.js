// ETICHETTA DELLA SCATOLA: 100x100 mm, per la stampante Godex G500 (203 dpi).
// I testi stanno nel campo "etichetta" del prodotto: li scrive l'admin, il laboratorio li stampa soltanto.
// Convenzioni nei testi: MAIUSCOLO = grassetto (allergeni), ^ dopo una sigla = richiamo in alto (coloranti con avvertenza)
const CAMPI_ETICHETTA = {
  titolo: "Nome sull'etichetta", ingredienti: "Ingredienti", avvertenza: "Avvertenza ^", tracce: "Può contenere", imballaggio: "Imballaggio",
  conservazione: "Conservazione", quantita: "Quantità", durata: "Durata", unita: "Unità della durata",
  kj: "kJ", kcal: "kcal", grassi: "Grassi", saturi: "Acidi grassi saturi", carboidrati: "Carboidrati", zuccheri: "Zuccheri", proteine: "Proteine", sale: "Sale",
  ditta: "Ditta", indirizzo: "Indirizzo della ditta"
};
const NUTRIZIONE = ["kj", "kcal", "grassi", "saturi", "carboidrati", "zuccheri", "proteine", "sale"];
const FACOLTATIVI_ETICHETTA = ["avvertenza", "tracce", "imballaggio"];
const LATO_ETICHETTA = 100;

const etichettaPronta = (a) => a?.etichetta?.controllata === true;

// Lascia solo i campi conosciuti, come testo
function pulisciEtichetta(x) {
  const e = Object.fromEntries(Object.keys(CAMPI_ETICHETTA).map((k) => [k, String(x?.[k] ?? "").replace(/\s+/g, " ").trim()]));
  if (e.unita !== "mesi") e.unita = "giorni";
  return e;
}
// Restituisce il primo problema trovato, oppure ""
function erroreEtichetta(e) {
  const manca = Object.keys(CAMPI_ETICHETTA).filter((k) => !e[k] && !FACOLTATIVI_ETICHETTA.includes(k)).map((k) => CAMPI_ETICHETTA[k]);
  if (manca.length) return "Manca: " + manca.join(", ") + ".";
  if (!/^\d{1,4}$/.test(e.durata) || Number(e.durata) < 1) return "La durata deve essere un numero intero, per esempio 90.";
  const numeri = NUTRIZIONE.filter((k) => !/^<?\s?\d+([.,]\d+)?$/.test(e[k]));
  if (numeri.length) return "Scrivi solo il numero in: " + numeri.map((k) => CAMPI_ETICHETTA[k]).join(", ") + ".";
  if (e.ingredienti.includes("^") !== !!e.avvertenza) return e.avvertenza ? "C'è l'avvertenza ma nessun ingrediente ha il segno ^." : "Negli ingredienti c'è il segno ^: scrivi anche l'avvertenza.";
  // Un carattere che il PDF non sa scrivere sparirebbe dall'etichetta senza avvisare
  for (const [k, v] of Object.entries(e)) {
    const strani = [...new Set(v.replace(/[‘’“”–—]/g, "").replace(/[\x20-\x7e\xa0-\xff€]/g, ""))];
    if (strani.length) return "Nel campo «" + CAMPI_ETICHETTA[k] + "» c'è un carattere che non si può stampare: " + strani.join(" ");
  }
  return "";
}

// ---- Lotto e scadenza ----
const lottoDi = (iso) => iso.replace(/-/g, "");
function scadenzaDi(iso, durata, unita) {
  if (unita !== "mesi") return spostaGiorni(iso, Number(durata));
  const [a, m, g] = iso.split("-").map(Number), mese = m - 1 + Number(durata);
  const ultimo = new Date(a, mese + 1, 0, 12).getDate(); // 30 novembre + 3 mesi = 28 febbraio
  const d = new Date(a, mese, Math.min(g, ultimo), 12);
  return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
}

// ---- Salvataggio ----
// Etichette di più prodotti in una volta. voci: [{ a: prodotto, e: etichetta }]
async function salvaEtichette(voci, azione) {
  const batch = db.batch();
  voci.forEach(({ a, e }) => {
    batch.update(db.collection("articoli").doc(a.id), { etichetta: e, aggiornatoIl: FV.serverTimestamp(), aggiornatoDa: currentUser.uid });
    const cambi = Object.keys(CAMPI_ETICHETTA).filter((k) => String(a.etichetta?.[k] ?? "") !== e[k]).map((k) => CAMPI_ETICHETTA[k]);
    registra(batch, "magazzino", azione, a.nome + " · " + (a.etichetta ? "cambiati: " + (cambi.join(", ") || "nessun testo") : "nuova") + " · " + (e.controllata ? "controllata" : "da controllare"), a.id);
  });
  await batch.commit();
}
async function registraStampa(voci, giorno) {
  const batch = db.batch();
  registra(batch, "produzione", "Etichette preparate", "Lotto " + lottoDi(giorno) + " · " + voci.map(({ a, copie, scadenza }) => copie + "× " + a.nome + " (scade " + formattaData(scadenza) + ")").join(", "));
  await batch.commit();
}

// ---- Disegno ----
const altoMm = (pt) => pt * 0.3528;
// I testi lunghi sono un po' stretti, così restano alti: la norma chiede minuscole di almeno 1,2 mm (6,5 punti in Helvetica)
const STRETTO = 0.92, INTERLINEA = 1.08, MINIMO_PT = 6.5;
const scriviStretto = (doc, t, x, y) => { doc.text(t, x, y, { horizontalScale: STRETTO }); };

// Divide il testo in parole; ogni parola è fatta di pezzi { t, b: grassetto, su: in alto }
function paroleEtichetta(testo) {
  const pezzi = [];
  let i = 0;
  for (const m of testo.matchAll(/\p{Lu}{2,}(?![\p{L}\d])(?:\s+\p{Lu}{2,}(?![\p{L}\d]))*/gu)) {
    if (m.index > 0 && /[\p{L}\d]/u.test(testo[m.index - 1])) continue;
    pezzi.push([testo.slice(i, m.index), false], [m[0], true]);
    i = m.index + m[0].length;
  }
  pezzi.push([testo.slice(i), false]);
  const parole = [[]];
  pezzi.forEach(([t, b]) => t.split(/(\s+|\^)/).forEach((x) => {
    if (!x) return;
    if (/^\s+$/.test(x)) parole.push([]);
    else parole[parole.length - 1].push({ t: x, b, su: x === "^" });
  }));
  return parole.filter((p) => p.length);
}

// Impagina le parole (p.i = corsivo) in righe. Con y nullo misura soltanto. Restituisce l'altezza usata
function paragrafo(doc, parole, x, y, largo, pt, giustifica) {
  const passo = altoMm(pt) * INTERLINEA;
  const largoPezzo = (p) => { doc.setFont("helvetica", p.i ? "italic" : p.b ? "bold" : "normal"); doc.setFontSize(pt); return altoMm(doc.getStringUnitWidth(p.t, { doKerning: false }) * pt) * STRETTO; }; // il PDF non avvicina le lettere
  const misura = (parola) => parola.reduce((n, p) => n + largoPezzo(p), 0);
  const spazio = largoPezzo({ t: " " }), righe = [[]];
  let w = 0;
  parole.forEach((parola) => {
    const l = misura(parola), riga = righe[righe.length - 1];
    if (riga.length && w + spazio + l > largo) { righe.push([{ parola, l }]); w = l; }
    else { w += (riga.length ? spazio : 0) + l; riga.push({ parola, l }); }
  });
  if (y !== null) righe.forEach((riga, i) => {
    const pieno = riga.reduce((n, r) => n + r.l, 0);
    const salto = giustifica && i < righe.length - 1 && riga.length > 1 ? (largo - pieno) / (riga.length - 1) : spazio;
    let cx = x;
    riga.forEach(({ parola, l }) => {
      let px = cx;
      parola.forEach((p) => { const w = largoPezzo(p); scriviStretto(doc, p.t, px, y + passo * (i + 0.8) - (p.su ? altoMm(pt) * 0.22 : 0)); px += w; });
      cx += l + salto;
    });
  });
  return righe.length * passo;
}

// Il marchio MonoArt come contorno, così resta netto a ogni misura. Nero su bianco e senza fondo:
// dentro il riquadro pieno le linee sottili sarebbero più strette di un punto della stampante
const MARCHIO = { largo: 853, alto: 779, punti: "151,0 185,64 101,395 0,779 122,779 106,715 98,669 95,638 95,581 97,559 105,515 205,102 207,104 251,273 304,457 315,500 325,550 331,611 330,663 322,728 310,779 488,779 474,735 458,659 454,624 454,586 456,563 467,495 494,375 536,201 569,74 603,215 628,310 629,322 625,335 608,354 561,387 544,403 533,417 526,429 518,450 514,468 513,485 553,453 592,431 628,420 644,419 648,421 655,430 686,571 697,637 696,664 687,708 676,743 659,779 853,779 672,53 673,48 699,0 553,0 498,222 434,468 428,473 424,473 420,470 416,459 294,0" };
function disegnaMarchio(doc, destra, y, alto) {
  const s = alto / MARCHIO.alto, p = MARCHIO.punti.split(" ").map((x) => x.split(",").map(Number));
  doc.lines(p.slice(1).map(([a, b], i) => [a - p[i][0], b - p[i][1]]), destra - MARCHIO.largo * s + p[0][0] * s, y + p[0][1] * s, [s, s], "F", true);
}

// dati: { giorno: "2026-12-22", prova: true/false }. Restituisce la grandezza usata per gli ingredienti (in punti)
function disegnaEtichetta(doc, e, { giorno, prova }) {
  const t = Object.fromEntries(Object.entries(e).map(([k, v]) => [k, typeof v === "string" ? testoPdf(v) : v]));
  const sx = 3, largo = LATO_ETICHETTA - sx * 2, dx = sx + largo;
  const scrivi = (testo, x, y, pt, stile = "normal", altro) => { doc.setFont("helvetica", stile); doc.setFontSize(pt); doc.text(testo, x, y, { horizontalScale: 1, ...altro }); };
  const linea = (y, spessore = 0.45) => { doc.setLineWidth(spessore); doc.line(sx, y, dx, y); };
  doc.setTextColor(0); doc.setDrawColor(0); doc.setFillColor(0, 0, 0);

  // Titolo e marchio
  let pt = 14;
  doc.setFont("helvetica", "bold"); doc.setFontSize(pt);
  while (pt > 7 && doc.getTextWidth(t.titolo) > largo - 10) doc.setFontSize(--pt);
  doc.text(t.titolo, sx, 7, { horizontalScale: 1 });
  disegnaMarchio(doc, dx, 1.8, 6.6);
  linea(9.3, 0.6);

  // La parte bassa ha altezza fissa: gli ingredienti prendono la grandezza più alta che entra nel resto
  const yBasso = 65.5, semplici = (testo, stile) => testo.split(" ").map((x) => [{ t: x, ...stile }]);
  const parti = [
    { parole: [[{ t: "INGREDIENTI:" }], ...paroleEtichetta(t.ingredienti)], giustifica: true },
    t.avvertenza && { parole: semplici("^" + t.avvertenza, { i: true }) },
    t.tracce && { parole: [...semplici("Può contenere:"), ...semplici(t.tracce, { b: true })] },
    t.imballaggio && { parole: semplici(t.imballaggio, { i: true }), linea: true }
  ].filter(Boolean);
  const blocchi = (p, disegna) => parti.reduce((y, b) => {
    if (b.linea) { y += 0.4; if (disegna) linea(y); y += 0.3; }
    return y + paragrafo(doc, b.parole, sx, disegna ? y : null, largo, p, b.giustifica) + 0.2;
  }, 9.9);
  const entra = (p) => blocchi(p, false) <= yBasso - 0.5;
  let p = 8;
  while (p > 4.5 && !entra(p)) p = Math.round((p - 0.1) * 10) / 10;
  if (!entra(p)) throw new Error("il testo di «" + e.titolo + "» è troppo lungo per l'etichetta 100×100.");
  blocchi(p, true);
  linea(yBasso);

  // Scadenza, conservazione, lotto, quantità
  const largoSx = 54;
  let y = yBasso + 3.8;
  scrivi("da consumare entro", sx, y, 8, "bold");
  const w = doc.getTextWidth("da consumare entro ");
  scrivi(formattaData(scadenzaDi(giorno, e.durata, e.unita)), sx + w, y, 9.5, "bold");
  y += 3.7;
  doc.setFont("helvetica", "italic");
  let pc = 8, righe;
  for (; ; pc -= 0.5) { doc.setFontSize(pc); righe = doc.splitTextToSize(t.conservazione, largoSx); if (righe.length <= 3 || pc <= MINIMO_PT) break; }
  if (righe.length > 4) throw new Error("il testo della conservazione di «" + e.titolo + "» è troppo lungo.");
  righe.forEach((r, i) => scrivi(r, sx, y + i * 3.1, pc, "italic"));
  y = yBasso + 17;
  scrivi("L " + lottoDi(giorno), sx, y, 8);
  scrivi("Quantità", sx, y + 4.6, 10, "bold");
  scrivi(t.quantita, sx, y + 8.6, 10);

  // Valori nutrizionali
  const tx = 59, col = 86.5;
  y = yBasso + 3.4;
  scrivi("VALORI NUTRIZIONALI", tx, y, 6.5, "bold"); scrivi("(100 g)", col + 1, y, 6.5);
  doc.setLineWidth(0.4); doc.line(tx, y + 0.9, dx, y + 0.9);
  [["ENERGIA", t.kj + " kJ"], ["", t.kcal + " kcal", 1], ["GRASSI", t.grassi + " g"], ["  di cui acidi grassi saturi", t.saturi + " g", 1], ["CARBOIDRATI", t.carboidrati + " g"],
    ["  di cui zuccheri", t.zuccheri + " g", 1], ["PROTEINE", t.proteine + " g", 1], ["SALE", t.sale + " g"]].forEach(([n, v, sotto], i) => {
    const yr = y + 3.5 + i * 2.7;
    scrivi(n, tx, yr, 6.5);
    scrivi(v, col + 1, yr, 6.5);
    if (sotto) { doc.setLineWidth(0.2); doc.setLineDashPattern([0.4, 0.4], 0); doc.line(tx, yr + 0.65, dx, yr + 0.65); doc.setLineDashPattern([], 0); }
  });
  doc.setLineWidth(0.4); doc.line(col, yBasso + 0.8, col, y + 23);

  scrivi(t.ditta, 50, 94.8, 8, "bold", { align: "center" });
  scrivi(t.indirizzo, 50, 97.8, 7.5, "normal", { align: "center" });
  if (prova) {
    doc.setLineWidth(0.4); doc.rect(24, yBasso + 14.6, 31, 9);
    scrivi("PROVA", 39.5, yBasso + 18.4, 9, "bold", { align: "center" });
    scrivi("non usare sulle scatole", 39.5, yBasso + 21.9, 7, "normal", { align: "center" });
  }
  return p;
}

// voci: [{ e: etichetta, copie, giorno, prova }]. Una pagina 100x100 per ogni scatola
function creaEtichette(JsPDF, voci) {
  const doc = new JsPDF({ unit: "mm", format: [LATO_ETICHETTA, LATO_ETICHETTA], compress: true });
  let prima = true;
  voci.forEach((v) => {
    for (let i = 0; i < v.copie; i++) {
      if (!prima) doc.addPage([LATO_ETICHETTA, LATO_ETICHETTA]);
      prima = false;
      disegnaEtichetta(doc, v.e, v);
    }
  });
  return doc;
}
