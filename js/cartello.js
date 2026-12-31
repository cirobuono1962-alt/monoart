// CARTELLO DEL PALLET: un foglio A4 per ogni pallet, con mittente, destinatario e FRAGILE
const CAMPI_MITTENTE = { nome: "Nome", via: "Via", cap: "CAP", citta: "Città", prov: "Provincia", telefono: "Telefono", piva: "Partita IVA" };
const leggiImpostazione = async (id) => { const d = await db.collection("impostazioni").doc(id).get(); return d.exists ? d.data() : null; };

async function salvaMittente(dati, prima) {
  const batch = db.batch();
  batch.set(db.collection("impostazioni").doc("mittente"), dati);
  registra(batch, "ordini", "Dati di MonoArt modificati", differenze(prima || {}, dati, CAMPI_MITTENTE).join("; ") || "nessun cambiamento", "mittente");
  await batch.commit();
}

// Finestra con i dati del mittente. Annulla = null
function chiediMittente(m) {
  return new Promise((ok) => {
    const o = document.createElement("div");
    o.className = "overlay dialogo";
    const campo = (k, nome, altro) => `<div class="campo"><label for="mit-${k}">${nome}</label><input id="mit-${k}" autocomplete="off" ${altro} /></div>`;
    o.innerHTML = `<form class="modale" role="dialog" aria-modal="true" aria-label="Dati di MonoArt">
      <h2>Dati di MonoArt (mittente)</h2><p class="testo-secondario">Questi dati escono sui cartelli dei pallet e sui DDT. La partita IVA esce solo sui DDT, dove è obbligatoria.</p>
      ${campo("nome", "Nome o ragione sociale", "required")}${campo("via", "Via e numero", "required")}
      <div class="riga-due">${campo("cap", "CAP", 'required inputmode="numeric" maxlength="5"')}${campo("prov", "Provincia (sigla)", 'required maxlength="2"')}</div>
      ${campo("citta", "Città", "required")}${campo("telefono", "Telefono", 'type="tel"')}
      ${campo("piva", "Partita IVA", 'inputmode="numeric"')}<p class="errore-msg" role="alert"></p>
      <div class="modale-azioni"><button type="button" class="btn btn-secondario">Annulla</button><button type="submit" class="btn btn-primario">Salva</button></div></form>`;
    const el = (k) => o.querySelector("#mit-" + k), chiavi = Object.keys(CAMPI_MITTENTE);
    chiavi.forEach((k) => { el(k).value = m?.[k] || ""; });
    o.querySelector("[type=button]").addEventListener("click", () => { o.remove(); ok(null); });
    o.querySelector("form").addEventListener("submit", (e) => {
      e.preventDefault();
      const r = Object.fromEntries(chiavi.map((k) => [k, el(k).value.trim()]));
      r.prov = r.prov.toUpperCase();
      r.piva = pulisciPiva(r.piva);
      const errore = controllaFiscali(r.piva, "");
      if (errore) { o.querySelector(".errore-msg").textContent = errore; return; }
      o.remove(); ok(r);
    });
    document.body.append(o);
    el("nome").focus();
  });
}

// "Via Roma 1, 35100 Padova (PD)" diventa due righe: via, poi CAP e città
function righeIndirizzo(testo) {
  const i = testo.lastIndexOf(",");
  return (i < 0 ? [testo] : [testo.slice(0, i), testo.slice(i + 1)]).map((x) => x.trim()).filter(Boolean);
}
// I caratteri dei PDF coprono solo l'alfabeto occidentale
const testoPdf = (t) => String(t || "").replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, "-").normalize("NFC").replace(/[^\x20-\x7e\xa0-\xff€]/g, (c) => c.normalize("NFD").replace(/[^\x20-\x7e]/g, "")).trim();

// Scrive il testo più grande che entra in larghezza e in altezza, andando a capo se serve
function scriviGrande(doc, testo, x, y, largo, alto, max, min) {
  const t = testoPdf(testo);
  if (!t) return y;
  const mm = (pt) => pt * 0.3528 * 1.12;
  let pt = max, righe;
  for (; ; pt -= 1) {
    doc.setFontSize(pt);
    righe = doc.splitTextToSize(t, largo);
    // non spezza le parole a metà finché si può rimpicciolire
    if (pt <= min || (righe.length * mm(pt) <= alto && t.split(/\s+/).every((p) => doc.getTextWidth(p) <= largo))) break;
  }
  righe = righe.slice(0, Math.max(1, Math.floor(alto / mm(pt))));
  righe.forEach((r, i) => doc.text(r, x, y + mm(pt) * (i + 0.8)));
  return y + righe.length * mm(pt);
}

function disegnaBicchiere(doc, x, y) {
  doc.setFillColor(255, 255, 255);
  doc.lines([[2, 10], [2, 5, 5, 6, 7, 6], [2, 0, 5, -1, 7, -6], [2, -10]], x, y, [1, 1], "F", true); // coppa
  doc.rect(x + 8.1, y + 15, 1.8, 12, "F");
  doc.rect(x + 2.5, y + 26, 13, 2.2, "F");
  doc.setDrawColor(176, 0, 32); doc.setLineWidth(0.9);
  doc.lines([[-2.2, 4], [3, 2.2], [-2.4, 4.6]], x + 10.5, y - 0.2); // crepa
}

// dati: { cliente, telefono, indirizzo, pallet: [{ scatole, altezza, tipo, num, di, corriere, tracking }] }
function creaCartelli(JsPDF, dati, mittente) {
  const doc = new JsPDF({ orientation: "landscape", format: "a4" });
  const etichetta = (t, x, y) => { doc.setFont("helvetica", "bold"); doc.setFontSize(13); doc.setTextColor(90); doc.text(t, x, y); doc.setTextColor(0); };
  dati.pallet.forEach((p, i) => {
    if (i) doc.addPage();
    // FRAGILE
    doc.setFillColor(176, 0, 32); doc.rect(10, 10, 277, 42, "F");
    doc.setFont("helvetica", "bold"); doc.setFontSize(104); doc.setTextColor(255);
    doc.text("FRAGILE", 148.5, 44, { align: "center" });
    disegnaBicchiere(doc, 22, 17); disegnaBicchiere(doc, 257, 17);
    // Temperatura: il corriere deve capire subito se serve il freddo
    doc.setFillColor(...TIPI[p.tipo].colore); doc.rect(10, 54, 277, 15, "F");
    doc.setFontSize(32); doc.text(TIPI[p.tipo].cartello, 148.5, 65.5, { align: "center" });
    // Destinatario
    doc.setDrawColor(0); doc.setLineWidth(1.2); doc.rect(10, 72, 277, 75);
    etichetta("DESTINATARIO", 16, 79);
    let y = scriviGrande(doc, dati.cliente, 16, 81, 265, 22, 48, 18) + 1;
    doc.setFont("helvetica", "normal");
    const [via, ...citta] = righeIndirizzo(dati.indirizzo);
    y = scriviGrande(doc, via, 16, y, 265, 14, 32, 14) + 1;
    doc.setFont("helvetica", "bold");
    y = scriviGrande(doc, citta.join(" "), 16, y, 265, 15, 36, 16) + 1;
    doc.setFont("helvetica", "normal");
    if (dati.telefono) scriviGrande(doc, "Tel. " + dati.telefono, 16, y, 265, 9, 20, 13);
    // Mittente
    doc.setLineWidth(0.6); doc.rect(10, 150, 152, 50);
    etichetta("MITTENTE", 16, 158);
    y = scriviGrande(doc, mittente.nome, 16, 161, 140, 13, 26, 13) + 1;
    doc.setFont("helvetica", "normal");
    y = scriviGrande(doc, mittente.via, 16, y, 140, 8, 18, 11);
    y = scriviGrande(doc, mittente.cap + " " + mittente.citta + " (" + mittente.prov + ")", 16, y, 140, 8, 18, 11);
    if (mittente.telefono) scriviGrande(doc, "Tel. " + mittente.telefono, 16, y, 140, 7, 16, 11);
    // Pallet
    doc.rect(166, 150, 121, 50);
    doc.setFont("helvetica", "bold");
    y = scriviGrande(doc, "PALLET " + p.num + " di " + p.di, 172, 153, 109, 17, 42, 20) + 2;
    doc.setFont("helvetica", "normal");
    y = scriviGrande(doc, p.scatole + (p.scatole === 1 ? " scatola" : " scatole") + " - altezza " + cm(p.altezza), 172, y, 109, 9, 20, 11) + 1;
    scriviGrande(doc, [TIPI[p.tipo].nome, p.corriere, p.tracking ? "n. " + p.tracking : ""].filter(Boolean).join(" - "), 172, y, 109, 14, 18, 10);
  });
  return doc;
}
