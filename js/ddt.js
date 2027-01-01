// PREZZI E DDT: prezzi per cliente, totale degli ordini, documenti di trasporto e riepilogo del mese.
// I prezzi stanno nella raccolta "prezzi" (stesso id del cliente) e non dentro "clienti" o "ordini",
// perché quelle le leggono anche autista e laboratorio.
const CAUSALI = ["Vendita", "Trasferimento tra sedi", "Omaggio", "Campione gratuito", "Reso"];
const TRASPORTO = { mittente: "Mittente", vettore: "Vettore (corriere)", destinatario: "Destinatario" };
const daFatturare = (d) => d.stato !== "annullato" && d.causale === "Vendita";

// "2,50" diventa 2.5. Vuoto = null, scritto male = NaN
function leggiPrezzo(testo) {
  const t = String(testo ?? "").replace(/[€\s]/g, "");
  if (!t) return null;
  return /^\d{1,6}([.,]\d{1,4})?$/.test(t) ? Number(t.replace(",", ".")) : NaN;
}
const euro = (n, max = 2) => "€ " + Number(n).toLocaleString("it-IT", { minimumFractionDigits: 2, maximumFractionDigits: max });
const euroPrezzo = (n) => (n == null ? "" : euro(n, 4)); // il prezzo a pezzo può avere fino a 4 decimali
const importoRiga = (r) => (r.prezzo == null ? null : Math.round(Number((r.pz * r.prezzo * 100).toFixed(4))) / 100);
// Totale IVA esclusa. completo = false se a qualche riga manca il prezzo
function totaleRigheDdt(righe) {
  const imp = righe.map(importoRiga);
  return { totale: Math.round(imp.reduce((s, x) => s + (x || 0) * 100, 0)) / 100, completo: imp.every((x) => x !== null) };
}
const pezziTipo = (righe, t) => righe.filter((r) => r.tipo === t).reduce((s, r) => s + r.pz, 0);
const nomeDdt = (d) => "DDT n. " + d.numero + " del " + formattaData(d.data);

// Partita IVA italiana: 11 cifre, l'ultima è di controllo
function pivaValida(p) {
  if (!/^\d{11}$/.test(p)) return false;
  const s = [...p].reduce((t, c, i) => { let n = Number(c); if (i % 2) { n *= 2; if (n > 9) n -= 9; } return t + n; }, 0);
  return s % 10 === 0;
}
const pulisciPiva = (t) => t.toUpperCase().replace(/[\s.]/g, "").replace(/^IT(?=\d)/, "");
// Restituisce il messaggio d'errore, oppure "". Le partite IVA estere iniziano con la sigla del Paese
function controllaFiscali(piva, cf) {
  if (piva && !/^[A-Z]{2}[A-Z0-9]{2,13}$/.test(piva) && !pivaValida(piva)) return "La partita IVA non è giusta: controlla le 11 cifre.";
  if (cf && !/^[A-Z0-9]{16}$/.test(cf) && !/^\d{11}$/.test(cf)) return "Il codice fiscale non è giusto: servono 16 caratteri, oppure 11 cifre per una società.";
  return "";
}

// ---- Salvataggi ----
const idDdt = (anno, numero) => anno + "-" + numero;
const rifContatore = (anno) => db.collection("contatori").doc("ddt-" + anno);
async function ddtDiOrdine(id) {
  const s = await db.collection("ddt").where("ordineId", "==", id).get();
  return s.docs.map((x) => ({ id: x.id, ...x.data() })).find((x) => x.stato !== "annullato") || null;
}
const righeDelDdt = (d) => Object.fromEntries(d.righe.map((r) => [r.id, r.pz]));
const stesseRighe = (a, b) => !differenzeRighe(a, b).length;

// Numero e DDT si salvano insieme: due persone nello stesso momento non possono prendere lo stesso numero
async function salvaDdt(ordine, dati, riprova = true) {
  const data = oggiISO(), anno = data.slice(0, 4);
  let creato = null;
  try { await db.runTransaction(async (t) => {
    const cont = await t.get(rifContatore(anno)), ord = await t.get(db.collection("ordini").doc(ordine.id));
    if (!ord.exists || !stesseRighe(ord.data().righe, ordine.righe)) throw new Error("l'ordine è cambiato nel frattempo: chiudilo e riaprilo.");
    const gia = await ddtDiOrdine(ordine.id);
    if (gia) throw new Error("questo ordine ha già il " + nomeDdt(gia) + ".");
    const numero = (cont.exists ? Number(cont.data().ultimo) : 0) + 1, ref = db.collection("ddt").doc(idDdt(anno, numero));
    if ((await t.get(ref)).exists) throw new Error("il numero " + numero + " è già usato: l'admin deve controllare la numerazione.");
    creato = { ...dati, numero, anno, data, ordineId: ordine.id, stato: "emesso" };
    t.set(rifContatore(anno), { ultimo: numero, aggiornatoIl: FV.serverTimestamp(), aggiornatoDa: currentUser.uid });
    t.set(ref, { ...creato, creatoIl: FV.serverTimestamp(), creatoDa: currentUser.uid });
    registra(t, "ddt", "DDT creato", "n. " + numero + " · " + dati.cliente.nome + " · " + dati.righe.map((r) => r.pz + "× " + r.nome).join(", "), ordine.id);
    creato.id = ref.id;
  }); } catch (e) {
    // Il numero è stato preso da un altro operatore mentre si salvava: si rifà con quello dopo
    if (e.code === "permission-denied" && riprova) return salvaDdt(ordine, dati, false);
    throw e;
  }
  return creato;
}
async function annullaDdt(d) {
  const batch = db.batch();
  batch.update(db.collection("ddt").doc(d.id), { stato: "annullato", annullatoIl: FV.serverTimestamp(), annullatoDa: currentUser.uid });
  registra(batch, "ddt", "DDT annullato", "n. " + d.numero + " del " + formattaData(d.data) + " · " + d.cliente.nome, d.ordineId);
  await batch.commit();
}
async function aggiornaPrezziDdt(d, righe) {
  const batch = db.batch(), scritto = (r) => euro(totaleRigheDdt(r).totale);
  batch.update(db.collection("ddt").doc(d.id), { righe });
  registra(batch, "ddt", "Prezzi del DDT aggiornati", "n. " + d.numero + " · " + d.cliente.nome + " · totale: " + scritto(d.righe) + " → " + scritto(righe), d.ordineId);
  await batch.commit();
}
async function salvaNumerazione(anno, prossimo) {
  const usati = (await db.collection("ddt").where("anno", "==", anno).get()).docs.map((x) => Number(x.data().numero));
  const massimo = Math.max(0, ...usati);
  if (prossimo <= massimo) throw new Error("in MonoArt c'è già il DDT n. " + massimo + ": il prossimo deve essere almeno " + (massimo + 1) + ".");
  const batch = db.batch();
  batch.set(rifContatore(anno), { ultimo: prossimo - 1, aggiornatoIl: FV.serverTimestamp(), aggiornatoDa: currentUser.uid });
  registra(batch, "ddt", "Numerazione DDT impostata", "anno " + anno + " · il prossimo è il n. " + prossimo);
  await batch.commit();
}

// ---- Finestre ----
// Finestra con un modulo. leggi(el) restituisce i dati, oppure una scritta con l'errore. Annulla = null
function finestraModulo(titolo, corpo, si, leggi, avvia) {
  return new Promise((ok) => {
    const o = document.createElement("div");
    o.className = "overlay dialogo";
    o.innerHTML = `<form class="modale" role="dialog" aria-modal="true" novalidate><h2></h2>${corpo}<p class="errore-msg" role="alert"></p>
      <div class="modale-azioni"><button type="button" class="btn btn-secondario">Annulla</button><button type="submit" class="btn btn-primario"></button></div></form>`;
    const el = (id) => o.querySelector("#" + id), f = o.querySelector("form");
    o.querySelector("h2").textContent = titolo;
    f.setAttribute("aria-label", titolo);
    o.querySelector("[type=submit]").textContent = si;
    o.querySelector("[type=button]").addEventListener("click", () => { o.remove(); ok(null); });
    f.addEventListener("submit", (e) => {
      e.preventDefault();
      const r = leggi(el);
      if (typeof r === "string") { o.querySelector(".errore-msg").textContent = r; return; }
      o.remove(); ok(r);
    });
    document.body.append(o);
    avvia?.(el);
  });
}
function chiediNumero(anno, prossimo) {
  return finestraModulo("Numerazione DDT " + anno, `<p class="testo-secondario" style="margin-bottom:12px">Scrivi il numero del prossimo DDT. Se quest'anno ne hai già fatti con un altro programma, metti il numero dopo l'ultimo. Da qui in poi fai i DDT solo in MonoArt: con due programmi i numeri si accavallano.</p>
    <div class="campo"><label for="num-prossimo">Prossimo DDT, numero</label><input type="number" id="num-prossimo" min="1" step="1" inputmode="numeric" /></div>`, "Salva", (el) => {
    const n = Number(el("num-prossimo").value);
    return Number.isInteger(n) && n > 0 && n < 1000000 ? n : "Scrivi un numero intero, da 1 in su.";
  }, (el) => { el("num-prossimo").value = prossimo; el("num-prossimo").select(); });
}
const scelte = (l) => l.map(([v, n]) => `<option value="${v}">${n}</option>`).join("");
function chiediTrasporto(p, titolo) {
  return finestraModulo(titolo, `
    <div class="riga-due"><div class="campo"><label for="tr-data">Inizio trasporto</label><input type="date" id="tr-data" min="${oggiISO()}" /></div>
      <div class="campo"><label for="tr-ora">Ora (facoltativa)</label><input type="time" id="tr-ora" /></div></div>
    <div class="campo"><label for="tr-causale">Causale</label><select id="tr-causale">${scelte(CAUSALI.map((c) => [c, c]))}</select></div>
    <div class="campo"><label for="tr-chi">Trasporto a cura di</label><select id="tr-chi">${scelte(Object.entries(TRASPORTO))}</select></div>
    <div class="campo" id="tr-campo-vettore"><label for="tr-vettore">Corriere: nome, indirizzo e partita IVA</label><textarea id="tr-vettore" rows="2" maxlength="250"></textarea></div>
    <div class="riga-due"><div class="campo"><label for="tr-colli">Numero colli</label><input type="number" id="tr-colli" min="1" step="1" inputmode="numeric" /></div>
      <div class="campo"><label for="tr-peso">Peso (facoltativo)</label><input type="text" id="tr-peso" placeholder="Es. 12 kg" /></div></div>
    <div class="campo"><label for="tr-aspetto">Aspetto dei beni</label><input type="text" id="tr-aspetto" /></div>
    <div class="campo"><label for="tr-note">Note sul DDT (facoltative)</label><textarea id="tr-note" rows="2" maxlength="400"></textarea></div>
    <label class="spunta"><input type="checkbox" id="tr-prezzi" /> Stampa i prezzi sul DDT</label>`, "Crea il DDT", (el) => {
    const v = (id) => el(id).value.trim(), chi = v("tr-chi"), colli = Number(v("tr-colli"));
    if (!v("tr-data")) return "Scrivi il giorno in cui parte la merce.";
    if (v("tr-data") < oggiISO()) return "Il DDT si fa prima della partenza: la data non può essere passata.";
    if (chi === "vettore" && !v("tr-vettore")) return "Scrivi il corriere.";
    if (!Number.isInteger(colli) || colli < 1) return "Scrivi il numero dei colli.";
    return { dataTrasporto: v("tr-data"), ora: v("tr-ora"), causale: v("tr-causale"), trasporto: chi, vettore: chi === "vettore" ? v("tr-vettore") : "", colli, peso: v("tr-peso"), aspetto: v("tr-aspetto"), note: v("tr-note"), conPrezzi: el("tr-prezzi").checked };
  }, (el) => {
    Object.entries(p).forEach(([k, v]) => { el("tr-" + k).value = v; });
    const mostra = () => el("tr-campo-vettore").classList.toggle("nascosto", el("tr-chi").value !== "vettore");
    el("tr-chi").addEventListener("change", mostra);
    mostra();
  });
}

// ---- PDF ----
const datiFiscaliPdf = (x) => [x.piva ? "P. IVA " + x.piva : "", x.cf && x.cf !== x.piva ? "C.F. " + x.cf : ""].filter(Boolean).join(" - ");
const indirizzoMittente = (m) => m.via + ", " + m.cap + " " + m.citta + " (" + m.prov + ")";

// Un foglio per il mittente, uno per il destinatario e, con il corriere, uno per il vettore
function creaPdfDdt(JsPDF, d) {
  const doc = new JsPDF(), copie = ["mittente", "destinatario", ...(d.trasporto === "vettore" ? ["vettore"] : [])], T = testoPdf;
  const blu = [31, 78, 121], m = d.mittente, c = d.cliente;
  // Riquadro con titolo e testo; restituisce dove finisce
  const riquadro = (x, y, largo, titolo, righe, altezza) => {
    doc.setFontSize(10);
    const testo = righe.filter(Boolean).flatMap((r, i) => { doc.setFont("helvetica", i ? "normal" : "bold"); return doc.splitTextToSize(T(r), largo - 6).map((s) => [s, i ? "normal" : "bold"]); });
    const h = altezza || 10 + testo.length * 4.8;
    if (!altezza) return { h, disegna: (hh) => riquadro(x, y, largo, titolo, righe, hh) };
    doc.setDrawColor(150); doc.setLineWidth(0.3); doc.rect(x, y, largo, h);
    doc.setFont("helvetica", "bold"); doc.setFontSize(7.5); doc.setTextColor(...blu); doc.text(titolo, x + 3, y + 4.5);
    doc.setTextColor(20); doc.setFontSize(10);
    testo.forEach(([s, stile], i) => { doc.setFont("helvetica", stile); doc.text(s, x + 3, y + 10 + i * 4.8); });
    return y + h;
  };
  // Parte alta del foglio: mittente, numero, destinatario. Restituisce dove comincia la tabella
  const testata = (copia) => {
    doc.setTextColor(20); doc.setFont("helvetica", "bold"); doc.setFontSize(14);
    const nome = doc.splitTextToSize(T(m.nome), 95);
    doc.text(nome, 14, 18);
    doc.setFont("helvetica", "normal"); doc.setFontSize(9);
    let y = 18 + nome.length * 5.6;
    [indirizzoMittente(m), datiFiscaliPdf(m), m.telefono ? "Tel. " + m.telefono : ""].filter(Boolean).forEach((r) => { const s = doc.splitTextToSize(T(r), 95); doc.text(s, 14, y); y += s.length * 4.4; });
    doc.setFont("helvetica", "bold"); doc.setFontSize(13); doc.setTextColor(...blu); doc.text("DOCUMENTO DI TRASPORTO", 196, 18, { align: "right" });
    doc.setFontSize(15); doc.setTextColor(20); doc.text("N. " + d.numero + " del " + formattaData(d.data), 196, 26, { align: "right" });
    doc.setFont("helvetica", "normal"); doc.setFontSize(8.5); doc.text("D.P.R. 472/1996 - Copia per il " + copia, 196, 31.5, { align: "right" });
    if (d.stato === "annullato") { doc.setFont("helvetica", "bold"); doc.setFontSize(18); doc.setTextColor(192, 57, 43); doc.text("ANNULLATO", 196, 40, { align: "right" }); }
    y = Math.max(y, 42) + 2;
    const a = riquadro(14, y, 89, "DESTINATARIO", [c.ragione || c.nome, c.sede, datiFiscaliPdf(c)]);
    const b = riquadro(107, y, 89, "LUOGO DI DESTINAZIONE", [c.nome, d.destinazione, c.telefono ? "Tel. " + c.telefono : ""]);
    const h = Math.max(a.h, b.h);
    a.disegna(h); b.disegna(h);
    return y + h + 6;
  };

  // Parte bassa del foglio: causale, trasporto e firme, sempre ancorati in fondo
  const FONDO = 283, FIRME = 24, NOTA = 6; // NOTA: la riga sotto la tabella ("IVA esclusa", "segue")
  const info = [["Causale del trasporto", d.causale], ["Trasporto a cura di", d.trasporto === "vettore" ? "Vettore" : TRASPORTO[d.trasporto]], ["Inizio trasporto", formattaData(d.dataTrasporto) + (d.ora ? " ore " + d.ora : "")],
    ["Numero colli", d.colli], ["Aspetto dei beni", d.aspetto], ["Peso", d.peso], ["Vettore", d.vettore], ["Note", d.note]].filter(([, v]) => v).map(([k, v]) => [k, String(v).split("\n").map(T).filter(Boolean).join("\n")]);
  const tabellaInfo = (foglio, da, corpo) => { foglio.autoTable({ startY: da, margin: { bottom: 10 }, body: info, theme: "grid", styles: { fontSize: corpo, cellPadding: corpo / 5.4 }, columnStyles: { 0: { cellWidth: 45, fontStyle: "bold" } } }); return foglio.lastAutoTable; };
  const altezza = (t) => t.body.reduce((s, r) => s + r.height, 0);
  const firme = [d.trasporto === "destinatario" ? "FIRMA DEL MITTENTE" : d.trasporto === "vettore" ? "FIRMA DEL VETTORE" : "FIRMA DEL CONDUCENTE", "FIRMA DEL DESTINATARIO"];

  // Merce
  const conPrezzi = d.conPrezzi, tot = totaleRigheDdt(d.righe), colonne = conPrezzi ? 5 : 3, destra = conPrezzi ? [2, 3, 4] : [2];
  const titolo = (t, segue) => [{ content: T(nomeTipo(t)) + (segue ? " - segue" : ""), colSpan: colonne, styles: { fontStyle: "bold", fillColor: [227, 237, 247], textColor: 20 } }];
  const articoli = Object.keys(TIPI).flatMap((t) => d.righe.filter((r) => r.tipo === t)
    .map((r) => ({ tipo: t, riga: [T(r.codice), T(r.nome), r.pz, ...(conPrezzi ? [euroPrezzo(r.prezzo), r.prezzo == null ? "" : euro(importoRiga(r))] : [])] })));
  const totale = ["", "TOTALE PEZZI", d.righe.reduce((s, r) => s + r.pz, 0), ...(conPrezzi ? ["", tot.completo ? euro(tot.totale) : ""] : [])].map((content) => ({ content, styles: { fontStyle: "bold" } }));
  const tabellaMerce = (foglio, da, body) => {
    foglio.autoTable({
      startY: da, margin: { bottom: 5 },
      head: [["Codice", "Descrizione", "Pezzi", ...(conPrezzi ? ["Prezzo", "Importo"] : [])]], body,
      styles: { fontSize: 9.5 }, headStyles: { fillColor: blu },
      columnStyles: { 0: { cellWidth: 24 }, ...Object.fromEntries(destra.map((i) => [i, { halign: "right", cellWidth: 26 }])) },
      didParseCell: (x) => { if (x.section === "head" && destra.includes(x.column.index)) x.cell.styles.halign = "right"; }
    });
    return foglio.lastAutoTable;
  };

  const alto = testata(copie[0]);
  // Note lunghissime: il blocco in fondo si scrive più piccolo, per lasciare posto agli articoli
  let corpo = 9.5, inizioInfo;
  for (; ; corpo -= 0.5) { inizioInfo = FONDO - FIRME - 6 - altezza(tabellaInfo(new JsPDF(), 14, corpo)); if (corpo <= 5 || inizioInfo - alto > 55) break; }
  // Divide gli articoli in fogli, misurando l'altezza vera di ogni riga. Il totale non resta mai solo
  const prova = tabellaMerce(new JsPDF(), 14, [titolo("monoporzioni"), totale, ...articoli.map((x) => x.riga)]), righeH = prova.body.map((r) => r.height);
  const spazio = inizioInfo - 4 - NOTA - alto - prova.head[0].height, fogli = [];
  let foglio = null, usato = 0, tipo = null;
  articoli.forEach((x, i) => {
    const ultimo = i === articoli.length - 1, serve = () => (tipo === x.tipo ? 0 : righeH[0]) + righeH[i + 2] + (ultimo ? righeH[1] : 0);
    const segue = tipo === x.tipo;
    if (!foglio || (usato + serve() > spazio && foglio.length)) { foglio = []; fogli.push(foglio); usato = 0; tipo = null; }
    usato += serve();
    if (tipo !== x.tipo) { foglio.push(titolo(x.tipo, segue)); tipo = x.tipo; }
    foglio.push(x.riga);
  });
  fogli[fogli.length - 1].push(totale);

  copie.forEach((copia, n) => fogli.forEach((body, i) => {
    if (n || i) { doc.addPage(); testata(copia); }
    const fine = tabellaMerce(doc, alto, body).finalY + 5, ultimo = i === fogli.length - 1;
    const nota = ultimo ? (conPrezzi ? "Prezzi e importi IVA esclusa." : "") : "Segue nel foglio " + (i + 2) + " di " + fogli.length + ".";
    doc.setFont("helvetica", "normal"); doc.setFontSize(8.5); doc.setTextColor(20);
    if (nota) doc.text(nota, 196, fine, { align: "right" });
    tabellaInfo(doc, inizioInfo, corpo);
    firme.forEach((f, k) => riquadro(14 + k * 93, FONDO - FIRME, 89, f, [], FIRME));
    doc.setFont("helvetica", "normal"); doc.setFontSize(8); doc.setTextColor(110);
    doc.text("DDT n. " + d.numero + " del " + formattaData(d.data) + " - copia per il " + copia + " - foglio " + (i + 1) + " di " + fogli.length, 105, 290, { align: "center" });
  }));
  return doc;
}

// Quanto fatturare: pezzi divisi per magazzino e per prezzo
function gruppiPrezzo(lista) {
  const g = new Map();
  lista.forEach((d) => d.righe.forEach((r) => {
    const k = r.tipo + "|" + r.prezzo, x = g.get(k) || { tipo: r.tipo, prezzo: r.prezzo, pz: 0, cent: 0 };
    x.pz += r.pz; x.cent += Math.round((importoRiga(r) || 0) * 100); g.set(k, x);
  }));
  return [...g.values()].sort((a, b) => (a.tipo === b.tipo ? (a.prezzo ?? -1) - (b.prezzo ?? -1) : a.tipo === "monoporzioni" ? -1 : 1));
}
const totaleDdt = (lista) => {
  const t = lista.map((d) => totaleRigheDdt(d.righe));
  return { totale: Math.round(t.reduce((s, x) => s + x.totale * 100, 0)) / 100, completo: t.every((x) => x.completo) };
};
// Un foglio per cliente. gruppi: [{ cliente, lista }]
function creaPdfRiepilogo(JsPDF, gruppi, mese) {
  const doc = new JsPDF(), T = testoPdf, dx = (l) => Object.fromEntries(l.map((i) => [i, { halign: "right" }]));
  const testaDx = (l) => (x) => { if (x.section === "head" && l.includes(x.column.index)) x.cell.styles.halign = "right"; };
  const grassetto = (l) => l.map((content) => ({ content, styles: { fontStyle: "bold" } }));
  gruppi.forEach(({ cliente: c, lista }, n) => {
    if (n) doc.addPage();
    doc.setTextColor(20); doc.setFont("helvetica", "bold"); doc.setFontSize(15); doc.text("Riepilogo DDT - " + T(mese), 14, 17);
    doc.setFontSize(12); doc.text(doc.splitTextToSize(T(c.ragione || c.nome), 180), 14, 25);
    doc.setFont("helvetica", "normal"); doc.setFontSize(9.5);
    doc.text(doc.splitTextToSize(T([c.sede, datiFiscaliPdf(c)].filter(Boolean).join(" - ")), 180), 14, 31);
    const vend = lista.filter(daFatturare), altri = lista.filter((d) => !daFatturare(d)), tot = totaleDdt(vend);
    const riga = (d) => [d.numero, formattaData(d.data), formattaData(d.dataTrasporto), pezziTipo(d.righe, "monoporzioni") || "", pezziTipo(d.righe, "lievitati") || "", totaleRigheDdt(d.righe).completo ? euro(totaleRigheDdt(d.righe).totale) : "manca il prezzo"];
    if (vend.length) {
      doc.autoTable({ startY: 39, head: [["DDT n.", "Data", "Consegna", "Monoporzioni", "Lievitati", "Importo"]], body: [...vend.map(riga),
        grassetto(["TOTALE", "", "", vend.reduce((s, d) => s + pezziTipo(d.righe, "monoporzioni"), 0), vend.reduce((s, d) => s + pezziTipo(d.righe, "lievitati"), 0), euro(tot.totale)])],
      styles: { fontSize: 9.5 }, headStyles: { fillColor: [31, 78, 121] }, columnStyles: dx([3, 4, 5]), didParseCell: testaDx([3, 4, 5]) });
      doc.autoTable({ startY: doc.lastAutoTable.finalY + 8, head: [["Da fatturare", "Pezzi", "Prezzo a pezzo", "Importo"]], body: [
        ...gruppiPrezzo(vend).map((g) => [TIPI[g.tipo].nome, g.pz, g.prezzo == null ? "manca" : euroPrezzo(g.prezzo), g.prezzo == null ? "" : euro(g.cent / 100)]),
        grassetto(["TOTALE IVA ESCLUSA", "", "", euro(tot.totale)])], styles: { fontSize: 10 }, headStyles: { fillColor: [224, 137, 43] }, columnStyles: dx([1, 2, 3]), didParseCell: testaDx([1, 2, 3]) });
    }
    let y = vend.length ? doc.lastAutoTable.finalY + 8 : 42;
    if (!tot.completo) { doc.setFont("helvetica", "bold"); doc.setTextColor(192, 57, 43); doc.setFontSize(10); doc.text("Totale non completo: a qualche DDT manca il prezzo.", 14, y); y += 7; }
    if (altri.length) doc.autoTable({ startY: y, head: [["Non da fatturare", "Data", "Motivo"]], body: altri.map((d) => ["DDT n. " + d.numero, formattaData(d.data), d.stato === "annullato" ? "Annullato" : d.causale]), styles: { fontSize: 9 }, headStyles: { fillColor: [110, 110, 110] } });
  });
  return doc;
}

// ============================================================
// Schermate. "app" sono le funzioni prestate da app.js
// ============================================================
function creaSchedaDdt(app) {
  const $ = app.$, esc = app.esc;
  const AVVISO_REGOLE = "Per usare prezzi e DDT l'admin deve prima pubblicare le nuove regole in Firebase (file firestore.rules), poi chiudere e riaprire l'app.";
  let attivo = false, prezzi = {}, ddt = [], dal = null, fine = null, aperto = null;

  const inizioLettura = () => [spostaGiorni(oggiISO(), -60).slice(0, 7) + "-01", ($("ddt-mese").value || oggiISO().slice(0, 7)) + "-01"].sort()[0];
  const diOrdine = (id) => ddt.find((d) => d.ordineId === id && d.stato !== "annullato") || null;
  const prezziDi = (id) => (attivo && prezzi[id]) || null;

  // Righe di un ordine con il prezzo del cliente
  const righeConPrezzo = (righe, p) => dividiRighe(righe, app.articoli()).flatMap(([tipo, r]) => Object.entries(r).map(([id, q]) => {
    const a = app.articoli().find((x) => x.id === id);
    return { id, nome: a?.nome || "(prodotto eliminato)", codice: a?.codice || "", tipo, pz: Number(q), prezzo: p?.[tipo] ?? null };
  }));
  // Totale di un ordine: con il DDT valgono i prezzi scritti lì, altrimenti quelli di oggi del cliente
  function totaleOrdine(o) {
    if (!attivo || !puoCaricareOrdini()) return null;
    const d = diOrdine(o.id), righe = d && stesseRighe(righeDelDdt(d), o.righe) ? d.righe : righeConPrezzo(o.righe, prezziDi(o.clienteId)), t = totaleRigheDdt(righe);
    return righe.length && t.completo ? t.totale : null;
  }

  // ---------- Dentro l'ordine ----------
  function mostraTotale(righe, o) {
    const box = $("ord-prezzi"), c = app.clienteOrdine(), pieno = Object.values(righe || {}).some((q) => Number(q) > 0);
    box.classList.toggle("nascosto", !attivo || !puoCaricareOrdini() || !pieno);
    if (!attivo || !pieno) return;
    const d = o && diOrdine(o.id), uguale = d && stesseRighe(righeDelDdt(d), righe);
    if (!uguale && !c) { box.innerHTML = '<p class="testo-secondario">Per vedere il totale scegli un cliente dell\'archivio.</p>'; return; }
    const l = uguale ? d.righe : righeConPrezzo(righe, prezziDi(c.id)), t = totaleRigheDdt(l), g = gruppiPrezzo([{ righe: l }]);
    const manca = [...new Set(l.filter((r) => r.prezzo == null).map((r) => TIPI[r.tipo].nome.toLowerCase()))];
    box.innerHTML = g.map((x) => `<div class="riga-prezzo"><span>${TIPI[x.tipo].icona} ${x.pz} pz ${x.prezzo == null ? "" : "× " + euroPrezzo(x.prezzo)}</span><span>${x.prezzo == null ? "manca il prezzo" : euro(x.cent / 100)}</span></div>`).join("")
      + (t.completo ? `<div class="riga-prezzo totale"><span>Totale IVA esclusa</span><span>${euro(t.totale)}</span></div>` : `<p class="aiuto">Manca il prezzo di ${manca.join(" e ")}: ${isAdmin() ? "scrivilo nella scheda del cliente." : "lo scrive l'admin nella scheda del cliente."}</p>`);
  }
  // Tasto del DDT nell'ordine aperto
  async function apriOrdine(o) {
    const box = $("ord-ddt");
    box.innerHTML = "";
    if (!o || !attivo || !puoCaricareOrdini()) return;
    let d = diOrdine(o.id);
    if (!d && (o.dataRitiro || "") < inizioLettura()) { try { d = await ddtDiOrdine(o.id); } catch { return; } }
    if (app.ordineAperto() !== o) return;
    box.innerHTML = (d && !stesseRighe(o.righe, righeDelDdt(d)) ? `<div class="avviso rosso">I prodotti dell'ordine sono cambiati dopo il DDT n. ${d.numero}. ${isAdmin() ? "Apri il DDT, annullalo e fanne uno nuovo." : "Avvisa l'admin: il DDT va annullato e rifatto."}</div>` : "")
      + `<button type="button" class="btn btn-blocco btn-secondario">${d ? "📄 Apri il " + nomeDdt(d) : "📄 Crea il DDT"}</button>`;
    const b = box.querySelector("button");
    b.addEventListener("click", async () => {
      if (d) { apriDdt(d); return; }
      b.disabled = true;
      try { await crea(o); } catch (e) { avvisa("DDT non creato: " + (e.code === "permission-denied" ? AVVISO_REGOLE : e.message)); }
      b.disabled = false;
    });
  }

  async function crea(o) {
    if (app.ordineModificato()) { avvisa("Hai cambiato le quantità: salva prima l'ordine, poi crea il DDT."); return; }
    const c = app.cliente(o.clienteId), chi = isAdmin() ? "" : " Chiedi all'admin.";
    if (!c) { avvisa("Per il DDT serve un cliente dell'archivio, con la partita IVA: collega l'ordine al cliente." + chi); return; }
    if (!c.piva && !c.cf) { avvisa("Nella scheda di " + c.nome + " manca la partita IVA o il codice fiscale: sul DDT è obbligatorio." + (chi || " Aprila da Clienti e tocca Modifica.")); return; }
    let m = await leggiImpostazione("mittente");
    if (!m?.piva) {
      if (!isAdmin()) { avvisa("Mancano i dati di MonoArt con la partita IVA: l'admin li scrive nella scheda DDT, con \"Dati di MonoArt\"."); return; }
      await avvisa("Prima servono i dati di MonoArt con la partita IVA. Si scrivono una volta sola.");
      m = await app.cambiaMittente(m);
      if (!m) return;
      if (!m.piva) { avvisa("Senza la partita IVA di MonoArt il DDT non si può fare."); return; }
    }
    if (!await numerazionePronta()) return;
    const righe = righeConPrezzo(o.righe, prezziDi(c.id)), scatole = scatoleOrdine(o.righe, app.articoli());
    const pallet = o.modalita === "spedizione" ? palletPerTipo(o.righe, app.articoli(), pedanaDi(o)).length : 0;
    const vettore = ddt.find((d) => d.vettore && o.corriere && d.vettore.toLowerCase().startsWith(o.corriere.toLowerCase()))?.vettore || o.corriere || "";
    const scelto = await chiediTrasporto({
      data: o.dataRitiro > oggiISO() ? o.dataRitiro : oggiISO(), causale: "Vendita",
      chi: { consegna: "mittente", spedizione: "vettore" }[o.modalita] || "destinatario", vettore,
      colli: pallet || scatole, aspetto: pallet ? "Scatole su pallet (" + scatoleTesto(scatole) + ")" : "Scatole"
    }, "DDT per " + c.nome);
    if (!scelto) return;
    if (scelto.causale === "Vendita" && !totaleRigheDdt(righe).completo && !await chiedi("A questo cliente manca il prezzo, quindi il DDT resta senza importo nel riepilogo del mese.\nL'admin può aggiungerlo dopo, dal DDT.", "Crea lo stesso")) return;
    const sede = c.sede || indirizzoTesto(c);
    const d = await salvaDdt(o, {
      ...scelto, righe, clienteId: c.id, mittente: m, destinazione: o.modalita === "ritiro" ? indirizzoTesto(c) : app.indirizzoOrdine(o) || sede,
      cliente: { nome: c.nome, ragione: c.ragione || "", piva: c.piva || "", cf: c.cf || "", sede, telefono: o.telefono || c.telefono || "" }
    });
    if (app.ordineAperto() === o) apriOrdine(o);
    apriDdt(d);
  }
  // Vero se si può numerare. La prima volta l'admin dice da dove si parte, poi ogni anno ricomincia da 1
  async function numerazionePronta() {
    const anno = oggiISO().slice(0, 4);
    if ((await rifContatore(anno).get()).exists || (await rifContatore(String(anno - 1)).get()).exists) return true;
    if (!isAdmin()) { avvisa("L'admin deve prima scegliere il numero di partenza: scheda DDT, tasto Numerazione."); return false; }
    const n = await chiediNumero(anno, 1);
    if (n) await salvaNumerazione(anno, n);
    return !!n;
  }

  // ---------- Scheda di un DDT ----------
  const chiudiDdt = () => { aperto = null; $("modale-ddt").classList.add("nascosto"); };
  function apriDdt(d) {
    aperto = d;
    const t = totaleRigheDdt(d.righe), annullato = d.stato === "annullato";
    $("ddt-titolo").textContent = nomeDdt(d);
    const voci = [["Destinatario", d.cliente.ragione || d.cliente.nome], ["Destinazione", d.destinazione], ["Causale", d.causale], ["Inizio trasporto", formattaData(d.dataTrasporto) + (d.ora ? " ore " + d.ora : "")], ["Trasporto", d.vettore || TRASPORTO[d.trasporto]], ["Colli", d.colli], ["Note", d.note]];
    $("ddt-corpo").innerHTML = (annullato ? '<div class="avviso rosso">DDT annullato: non conta nel riepilogo.</div>' : "")
      + `<dl class="voci">${voci.filter(([, v]) => v).map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`).join("")}</dl>`
      + d.righe.map((r) => `<div class="riga-prezzo"><span>${TIPI[r.tipo].icona} ${esc(r.nome)}<small>${r.pz} pz${r.prezzo == null ? "" : " × " + euroPrezzo(r.prezzo)}</small></span><span>${r.prezzo == null ? "manca il prezzo" : euro(importoRiga(r))}</span></div>`).join("")
      + (t.completo ? `<div class="riga-prezzo totale"><span>Totale IVA esclusa</span><span>${euro(t.totale)}</span></div>` : "")
      + `<label class="spunta" style="margin-top:14px"><input type="checkbox" id="ddt-con-prezzi" ${d.conPrezzi ? "checked" : ""} /> Stampa i prezzi</label>`;
    const ex = $("ddt-azioni");
    ex.innerHTML = "";
    const add = (txt, cls, fn) => {
      const b = document.createElement("button");
      b.type = "button"; b.className = "btn btn-blocco " + cls; b.style.marginTop = "10px"; b.textContent = txt;
      b.addEventListener("click", async () => { b.disabled = true; try { await fn(); } catch (e) { avvisa("Errore: " + e.message); } b.disabled = false; });
      ex.append(b);
    };
    add("🖨️ Stampa il DDT (PDF)", "btn-primario", async () => app.esportaPdf(creaPdfDdt(await app.preparaPdf(), { ...d, conPrezzi: $("ddt-con-prezzi").checked }), "ddt-" + d.numero + "-" + d.anno + ".pdf"));
    if (!isAdmin() || annullato) { $("modale-ddt").classList.remove("nascosto"); return; }
    const p = prezziDi(d.clienteId), nuove = d.righe.map((r) => ({ ...r, prezzo: p?.[r.tipo] ?? r.prezzo }));
    if (nuove.some((r, i) => r.prezzo !== d.righe[i].prezzo)) add("€ Usa i prezzi attuali del cliente", "btn-secondario", async () => {
      if (!await chiedi("Il totale passa da " + (t.completo ? euro(t.totale) : "non completo") + " a " + euro(totaleRigheDdt(nuove).totale) + ".\nFallo solo se questo DDT non è ancora stato fatturato.", "Cambia i prezzi")) return;
      await aggiornaPrezziDdt(d, nuove);
      apriDdt({ ...d, righe: nuove });
    });
    add("Annulla il DDT", "btn-pericolo", async () => {
      if (!await chiedi("Annullare il " + nomeDdt(d) + "?\nIl numero resta usato e non si può tornare indietro. Per l'ordine potrai fare un DDT nuovo.", "Annulla il DDT", "Lascia com'è")) return;
      await annullaDdt(d); chiudiDdt();
    });
    $("modale-ddt").classList.remove("nascosto");
  }
  $("btn-chiudi-ddt").addEventListener("click", chiudiDdt);

  // ---------- Riepilogo del mese ----------
  const mese = () => $("ddt-mese").value || oggiISO().slice(0, 7);
  const nomeMese = () => new Date(mese() + "-15T12:00:00").toLocaleDateString("it-IT", { month: "long", year: "numeric" });
  // DDT del mese divisi per cliente. Conta il giorno della partenza, come per la fattura differita
  function gruppi(cliente) {
    const g = new Map();
    ddt.filter((d) => d.dataTrasporto.startsWith(mese()) && (!cliente || d.clienteId === cliente)).sort((a, b) => a.anno.localeCompare(b.anno) || a.numero - b.numero)
      .forEach((d) => { if (!g.has(d.clienteId)) g.set(d.clienteId, { id: d.clienteId, lista: [] }); const x = g.get(d.clienteId); x.lista.push(d); x.cliente = d.cliente; });
    return [...g.values()].sort((a, b) => a.cliente.nome.localeCompare(b.cliente.nome));
  }
  function render() {
    if (!puoCaricareOrdini()) return;
    $("ddt-comandi").classList.toggle("nascosto", !attivo);
    ["btn-ddt-numeri", "btn-ddt-mittente"].forEach((id) => $(id).classList.toggle("nascosto", !isAdmin()));
    if (!attivo) { $("ddt-riepilogo").textContent = ""; $("lista-ddt").innerHTML = `<div class="stato-vuoto">${AVVISO_REGOLE}</div>`; return; }
    const sel = $("ddt-cliente"), tutti = gruppi(""), scelto = sel.value;
    sel.innerHTML = '<option value="">Tutti i clienti</option>' + tutti.map((g) => `<option value="${esc(g.id)}">${esc(g.cliente.nome)}</option>`).join("");
    sel.value = tutti.some((g) => g.id === scelto) ? scelto : "";
    const l = gruppi(sel.value), vend = l.flatMap((g) => g.lista).filter(daFatturare), t = totaleDdt(vend);
    $("btn-pdf-riepilogo").disabled = !l.length;
    $("ddt-riepilogo").textContent = vend.length ? `${vend.length} DDT da fatturare · ${euro(t.totale)} IVA esclusa${t.completo ? "" : " (manca qualche prezzo)"}` : "";
    $("lista-ddt").innerHTML = l.length ? l.map((g) => {
      const tg = totaleDdt(g.lista.filter(daFatturare));
      return `<h3 class="sezione testa-cliente"><span>${esc(g.cliente.nome)}</span><span>${euro(tg.totale)}</span></h3>` + (tg.completo ? "" : '<p class="aiuto">Il totale non è completo: manca qualche prezzo.</p>') + g.lista.map((d) => {
        const x = totaleRigheDdt(d.righe), pz = ["monoporzioni", "lievitati"].map((k) => [k, pezziTipo(d.righe, k)]).filter(([, n]) => n).map(([k, n]) => TIPI[k].icona + " " + n + " pz").join(" · ");
        const b = d.stato === "annullato" ? '<span class="badge">Annullato</span>' : (d.causale !== "Vendita" ? `<span class="badge blu">${esc(d.causale)}</span>` : "") + (x.completo ? "" : '<span class="badge warn">Manca il prezzo</span>');
        return `<div class="card ${d.stato === "annullato" ? "esaurito" : ""}" data-id="${esc(d.id)}"><div class="info"><div class="titolo">${nomeDdt(d)}</div>
          <div class="dettagli">Consegna ${formattaData(d.dataTrasporto)} · ${pz}</div>${b ? `<div class="dettagli">${b}</div>` : ""}</div><div class="qta">${x.completo && d.stato !== "annullato" ? euro(x.totale) : ""}</div></div>`;
      }).join("");
    }).join("") : `<div class="stato-vuoto">Nessun DDT per ${nomeMese()}.<br />Si creano aprendo un ordine, con <b>Crea il DDT</b>.</div>`;
  }
  $("lista-ddt").addEventListener("click", (e) => { const c = e.target.closest(".card"), d = c && ddt.find((x) => x.id === c.dataset.id); if (d) apriDdt(d); });
  $("ddt-cliente").addEventListener("change", render);
  $("ddt-mese").addEventListener("change", () => { if (attivo && inizioLettura() < dal) ascoltaDdt(); render(); });
  $("btn-pdf-riepilogo").addEventListener("click", async () => {
    const b = $("btn-pdf-riepilogo"), l = gruppi($("ddt-cliente").value);
    b.disabled = true;
    try { await app.esportaPdf(creaPdfRiepilogo(await app.preparaPdf(), l, nomeMese()), "riepilogo-ddt-" + mese() + ".pdf"); } catch (e) { avvisa("Impossibile creare il PDF: " + e.message); }
    b.disabled = false;
  });
  $("btn-ddt-numeri").addEventListener("click", async () => {
    try {
      const anno = oggiISO().slice(0, 4), c = await rifContatore(anno).get(), n = await chiediNumero(anno, c.exists ? Number(c.data().ultimo) + 1 : 1);
      if (n) { await salvaNumerazione(anno, n); avvisa("Fatto: il prossimo DDT del " + anno + " sarà il n. " + n + "."); }
    } catch (e) { avvisa("Numerazione non cambiata: " + e.message); }
  });
  $("btn-ddt-mittente").addEventListener("click", async () => { try { await app.cambiaMittente(await leggiImpostazione("mittente")); } catch (e) { avvisa("Errore: " + e.message); } });

  // ---------- Collegamento con app.js ----------
  function ascoltaDdt() {
    fine?.();
    dal = inizioLettura();
    fine = ascoltaQuery(db.collection("ddt").where("dataTrasporto", ">=", dal), (l, e) => {
      if (e) { $("lista-ddt").innerHTML = `<div class="stato-vuoto">Errore: ${esc(e.message)}</div>`; return; }
      ddt = l; render(); app.cambiato();
    });
  }
  function avvia() {
    attivo = false; prezzi = {}; ddt = []; aperto = null;
    $("ddt-mese").value = oggiISO().slice(0, 7);
    $("ddt-cliente").value = "";
    if (!puoCaricareOrdini()) return [];
    render();
    // Finché le regole nuove non sono pubblicate Firebase rifiuta la lettura: il resto dell'app continua come prima
    const stop = ascoltaQuery(db.collection("prezzi"), (l, e) => {
      const prima = attivo;
      attivo = !e;
      prezzi = Object.fromEntries(l.map((x) => [x.id, x]));
      if (attivo && !prima) ascoltaDdt();
      render(); app.cambiato();
    });
    return [stop, () => { fine?.(); fine = null; }];
  }
  return { avvia, apriOrdine, mostraTotale, totaleOrdine, diOrdine, attivo: () => attivo, prezziCliente: prezziDi, avvisoRegole: AVVISO_REGOLE };
}
