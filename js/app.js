// APP: un solo DOMContentLoaded
document.addEventListener("DOMContentLoaded", () => {
  const $ = (id) => document.getElementById(id);
  let articoli = [], ordini = [], carichi = [], utenti = [], registro = [];
  let quanteReg = 200, fineReg = null;
  let editArt = null, editOrd = null, fotoCorrente = null, editUte = null;
  let magazzino = "monoporzioni"; // quello aperto nella scheda Magazzino
  let bozza = {}; // quantità digitate dal laboratorio: { artId: { v: "3", u: "sc" } }
  let unsubs = [];

  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const prenotati = () => calcolaPrenotati(ordini);
  const nomeArt = (id) => articoli.find((a) => a.id === id)?.nome || "(prodotto eliminato)";
  nomeProdotto = nomeArt;
  const esistenti = () => new Set(articoli.map((a) => a.id));
  // Prodotti di un ordine, divisi per magazzino
  const merce = (righe) => dividiRighe(righe, articoli).map(([t, r]) => TIPI[t].icona + " " + elencoRighe(r)).join(" · ");
  const mercePdf = (righe) => dividiRighe(righe, articoli).map(([t, r]) => nomeTipo(t) + ":\n" + Object.entries(r).map(([id, q]) => q + " x " + nomeArt(id)).join("\n")).join("\n");
  const badgeTipo = (t) => `<span class="badge ${t}">${TIPI[t].icona} ${TIPI[t].nome}</span>`;
  // L'altra metà di un ordine diviso in due spedizioni
  const gemello = (o) => (o?.gruppo ? ordini.find((x) => x.gruppo === o.gruppo && x.id !== o.id) : null);
  const thumb = (a) => (a && a.foto ? `<img class="thumb" src="${esc(a.foto)}" alt="" />` : '<div class="thumb vuoto">📦</div>');
  const intPos = (v) => Math.max(0, Math.floor(Number(v) || 0));

  // Giro consegne e archivio clienti (js/consegne.js)
  const giro = creaConsegne({
    $, esc, merce, mercePdf, esistenti, ordini: () => ordini,
    apriOrdine: (id) => apriOrdine(id), renderOrdini: () => renderOrdini(),
    preparaPdf: () => preparaPdf(), esportaPdf: (d, n) => esportaPdf(d, n)
  });

  // ---------- Login / password ----------
  $("form-login").addEventListener("submit", async (e) => {
    e.preventDefault();
    $("login-errore").textContent = "";
    $("btn-login").disabled = true;
    try { await login($("login-email").value, $("login-password").value); }
    catch (err) { $("login-errore").textContent = err; }
    $("btn-login").disabled = false;
  });
  $("btn-password-dimenticata").addEventListener("click", async () => {
    const m = $("reset-messaggio");
    const email = $("login-email").value.trim();
    if (!email) { m.style.color = "#c0392b"; m.textContent = "Scrivi prima la tua email."; return; }
    try { await inviaResetPassword(email); m.style.color = "#2e7d32"; m.textContent = "Email di reset inviata."; }
    catch (err) { m.style.color = "#c0392b"; m.textContent = err; }
  });
  $("btn-logout").addEventListener("click", logout);
  $("btn-cambia-password").addEventListener("click", async () => {
    const n = await chiediPassword("Nuova password (minimo 6 caratteri)");
    if (!n) return;
    try { await cambiaPassword(n); avvisa("Password cambiata."); } catch (err) { avvisa(err); }
  });

  // ---------- Tab ----------
  function apriTab(nome) {
    document.querySelectorAll(".tab-btn").forEach((x) => x.classList.toggle("attivo", x.dataset.tab === nome));
    document.querySelectorAll(".tab-content").forEach((t) => t.classList.toggle("attivo", t.id === "tab-" + nome));
  }
  document.querySelectorAll(".tab-btn").forEach((b) => b.addEventListener("click", () => apriTab(b.dataset.tab)));

  // ---------- Magazzino ----------
  function renderMagazzino() {
    const p = prenotati();
    const t = $("input-ricerca-art").value.trim().toLowerCase();
    const st = $("select-stato-art").value;
    const miei = articoli.filter((a) => tipoDi(a) === magazzino);
    const altro = magazzino === "lievitati" ? "monoporzioni" : "lievitati";
    document.querySelectorAll("#scelta-magazzino [data-tipo]").forEach((b) => {
      const t = b.dataset.tipo, suoi = articoli.filter((a) => tipoDi(a) === t);
      const sotto = suoi.filter((a) => { const s = statoArticolo(a, p[a.id]); return s.sotto || s.esaurito; }).length;
      b.setAttribute("aria-pressed", t === magazzino);
      b.querySelector("small").textContent = TIPI[t].temp + " · " + suoi.length + (suoi.length === 1 ? " prodotto" : " prodotti") + (sotto ? " · " + sotto + " sotto scorta" : "");
    });
    const pezzi = miei.reduce((n, a) => n + (Number(a.quantita) || 0), 0);
    const trova = (a) => {
      if (t && !((a.nome || "").toLowerCase().includes(t) || (a.codice || "").toLowerCase().includes(t))) return false;
      const s = statoArticolo(a, p[a.id]);
      if (st === "sotto" && !(s.sotto || s.esaurito)) return false;
      if (st === "esaurito" && !s.esaurito) return false;
      return true;
    };
    const l = miei.filter(trova), altrove = t ? articoli.filter((a) => tipoDi(a) === altro && trova(a)).length : 0;
    $("lista-articoli").innerHTML = l.length ? l.map((a) => {
      const s = statoArticolo(a, p[a.id]);
      const cls = s.esaurito ? "esaurito" : s.sotto ? "sotto" : "";
      let b = "";
      if (s.esaurito) b += '<span class="badge">Esaurito</span>';
      else if (s.sotto) b += '<span class="badge warn">Sotto scorta</span>';
      if (s.daProdurre) b += `<span class="badge blu">Da produrre: ${scatoleTesto(s.scatole)}</span>`;
      const min = a.scortaMinima == null || a.scortaMinima === "" ? "" : " · min " + inScatole(a, a.scortaMinima);
      return `<div class="card ${cls}" data-id="${esc(a.id)}">${thumb(a)}
        <div class="info"><div class="titolo">${esc(a.nome)}</div>
        <div class="dettagli">${a.codice ? esc(a.codice) + " · " : ""}${perScatola(a)} pz/scatola${min}</div>
        <div class="dettagli">Reale ${Number(a.quantita) || 0} · Prenotati ${p[a.id] || 0}</div>
        <div class="dettagli">${b}</div></div>
        <div class="qta">${s.disponibili}<small>disponibili</small></div></div>`;
    }).join("") : `<div class="stato-vuoto">${miei.length ? "Nessun prodotto trovato." : "Nessun prodotto in " + TIPI[magazzino].nome + ".<br />Aggiungili con <b>+ Prodotto</b>, oppure spostali dall'altro magazzino con <b>Sposta prodotti</b>."}</div>`;
    $("btn-sposta").classList.toggle("nascosto", !isAdmin() || !articoli.length);
    $("btn-importa-etichette").classList.toggle("nascosto", !isAdmin() || !articoli.length);
    $("btn-copia-foto").classList.toggle("nascosto", MODALITA_PROVA || !isAdmin() || magazzino !== "monoporzioni" || !miei.some((a) => !a.foto));
    $("riepilogo-articoli").textContent = `${pezzi} pezzi in magazzino` + (altrove ? ` · ${altrove} ${altrove === 1 ? "trovato" : "trovati"} in ${TIPI[altro].nome}` : "");
  }
  ["input-ricerca-art", "select-stato-art"].forEach((id) => $(id).addEventListener("input", renderMagazzino));
  $("lista-articoli").addEventListener("click", (e) => { const c = e.target.closest(".card"); if (c) apriArticolo(c.dataset.id); });

  $("scelta-magazzino").addEventListener("click", (e) => { const b = e.target.closest("[data-tipo]"); if (b) { magazzino = b.dataset.tipo; renderMagazzino(); } });

  // Sposta prodotti da un magazzino all'altro
  $("btn-sposta").addEventListener("click", () => {
    const da = articoli.some((a) => tipoDi(a) === magazzino) ? magazzino : magazzino === "lievitati" ? "monoporzioni" : "lievitati";
    $("spo-da").value = da;
    riempiSposta();
    $("modale-sposta").classList.remove("nascosto");
  });
  const versoSposta = () => ($("spo-da").value === "lievitati" ? "monoporzioni" : "lievitati");
  const sceltiSposta = () => [...document.querySelectorAll("#spo-lista input:checked")].map((x) => articoli.find((a) => a.id === x.value)).filter(Boolean);
  function contaSposta() {
    const n = sceltiSposta().length;
    $("btn-salva-sposta").disabled = !n;
    $("btn-salva-sposta").textContent = "Sposta " + (n ? n + " " : "") + "in " + TIPI[versoSposta()].nome;
  }
  function riempiSposta() {
    const l = articoli.filter((a) => tipoDi(a) === $("spo-da").value);
    $("spo-lista").innerHTML = l.map((a) => `<label class="spunta"><input type="checkbox" value="${esc(a.id)}" />${thumb(a)}<span>${esc(a.nome)}</span></label>`).join("") || '<p class="testo-secondario">Nessun prodotto in questo magazzino.</p>';
    contaSposta();
  }
  $("spo-da").addEventListener("change", riempiSposta);
  $("spo-lista").addEventListener("change", contaSposta);
  const chiudiSposta = () => $("modale-sposta").classList.add("nascosto");
  $("btn-annulla-sposta").addEventListener("click", chiudiSposta);
  $("form-sposta").addEventListener("submit", async (e) => {
    e.preventDefault();
    const l = sceltiSposta(), verso = versoSposta();
    if (!isAdmin() || !l.length) return;
    $("btn-salva-sposta").disabled = true;
    try { await spostaArticoli(l, verso); chiudiSposta(); magazzino = verso; renderMagazzino(); }
    catch (err) { avvisa("Errore: " + err.message); contaSposta(); }
  });

  // ---------- Ordini clienti ----------
  function renderOrdini() {
    const st = $("select-stato-ordini").value;
    const t = $("input-ricerca-ordini").value.trim().toLowerCase();
    let l = ordini.filter((o) => (!st || (st === "spedire" ? o.stato === "prenotato" && o.modalita === "spedizione" : o.stato === st)) && (!t || (o.cliente || "").toLowerCase().includes(t)));
    l.sort((a, b) => (a.dataRitiro || "").localeCompare(b.dataRitiro || ""));
    if (st === "ritirato") l.reverse();
    $("lista-ordini").innerHTML = l.length ? l.map((o) => {
      const righe = Object.entries(o.righe || {}).filter(([, q]) => q > 0);
      const pezzi = righe.reduce((s, [, q]) => s + Number(q), 0);
      const g = giorniA(o.dataRitiro);
      let b = "";
      if (o.stato === "ritirato") b = `<span class="badge ok">${modalitaDi(o).fatto}</span>`;
      else if (g < 0) b = '<span class="badge">In ritardo</span>';
      else if (g === 0) b = '<span class="badge warn">Oggi</span>';
      else if (g === 1) b = '<span class="badge warn">Domani</span>';
      const cls = o.stato === "ritirato" ? "" : g < 0 ? "esaurito" : g <= 1 ? "sotto" : "";
      return `<div class="card ${cls}" data-id="${esc(o.id)}">
        <div class="info"><div class="titolo">${esc(o.cliente)}</div>
        <div class="dettagli">${esc(merce(o.righe))}</div>
        <div class="dettagli">${giro.isPuntoVendita(o) ? "🏪 Punto vendita · " : ""}${modalitaDi(o).icona} ${modalitaDi(o).nome} ${formattaData(o.dataRitiro)} ${b}</div>${o.modalita === "ritiro" ? "" : `<div class="dettagli">${esc(giro.indirizzoOrdine(o))}</div>`}${o.modalita === "spedizione" ? `<div class="dettagli">${esc(testoPallet(palletOrdine(o)))}</div>` : ""}${o.modalita === "spedizione" ? `<div class="dettagli">${dividiRighe(o.righe, articoli).map(([t]) => badgeTipo(t)).join("")}${gemello(o) ? "Una delle 2 spedizioni dell'ordine" : ""}</div>` : ""}${testoSpedizione(o) ? `<div class="dettagli">${esc(testoSpedizione(o))}</div>` : ""}</div>
        <div class="qta">${pezzi}<small>pezzi</small></div></div>`;
    }).join("") : '<div class="stato-vuoto">Nessun ordine.</div>';
    const da = ordini.filter((o) => o.stato === "prenotato");
    const pz = Object.values(prenotati()).reduce((s, q) => s + q, 0), sped = da.filter((o) => o.modalita === "spedizione").length;
    $("riepilogo-ordini").textContent = `${da.length} ordini da evadere · ${pz} pezzi prenotati${sped ? " · " + sped + " da spedire" : ""}`;
  }
  ["input-ricerca-ordini", "select-stato-ordini"].forEach((id) => $(id).addEventListener("input", renderOrdini));
  $("lista-ordini").addEventListener("click", (e) => { const c = e.target.closest(".card"); if (c) apriOrdine(c.dataset.id); });

  // Righe con quantità (ordini clienti)
  function riga(a, disp, val) {
    const pz = perScatola(a);
    return `<div class="riga-ordine" data-id="${esc(a.id)}" data-pz="${pz}" data-disp="${disp}" data-reale="${Number(a.quantita) || 0}" data-nome="${esc((a.nome || "").toLowerCase())}">
      ${thumb(a)}<div class="nome">${esc(a.nome)}<small>disponibili: ${disp} pz · ${pz} pz/scatola</small></div>
      <div class="qta-col"><div class="qta-riga"><input type="number" class="qty-input" min="0" step="1" inputmode="numeric" value="${val || ""}" placeholder="0" />
      <select class="unita-sel"><option value="pz">pz</option><option value="sc">scatole</option></select></div>
      <span class="piccolo-pz conv"></span></div></div>`;
  }
  // quantità della riga in pezzi (le scatole vengono moltiplicate per i pezzi per scatola)
  function qtaPezzi(r) {
    const q = intPos(r.querySelector("input").value);
    return r.querySelector(".unita-sel").value === "sc" ? q * Number(r.dataset.pz) : q;
  }
  function filtraRighe(contId, testo) {
    const t = testo.trim().toLowerCase();
    document.querySelectorAll("#" + contId + " .riga-ordine[data-id]").forEach((r) => r.classList.toggle("nascosto", !!t && !r.dataset.nome.includes(t)));
    // Nasconde il titolo di un magazzino senza risultati
    document.querySelectorAll("#" + contId + " .titolo-tipo").forEach((h) => {
      let x = h.nextElementSibling;
      while (x?.classList.contains("nascosto")) x = x.nextElementSibling;
      h.classList.toggle("nascosto", !x || x.classList.contains("titolo-tipo"));
    });
  }
  function totaleRighe(contId, outId) {
    let tot = 0;
    document.querySelectorAll("#" + contId + " .riga-ordine[data-id]").forEach((r) => {
      const q = qtaPezzi(r);
      tot += q;
      r.classList.toggle("eccesso", q > Number(r.dataset.disp));
      r.querySelector(".conv").textContent = r.querySelector(".unita-sel").value === "sc" && q ? "= " + q + " pz" : "";
    });
    $(outId).textContent = "Totale: " + tot + " pezzi";
    aggiornaPallet();
  }

  // Righe di prodotti con il titolo del loro magazzino
  const perMagazzino = (l, disegna) => Object.keys(TIPI).map((t) => {
    const suoi = l.filter((a) => tipoDi(a) === t);
    return suoi.length ? `<h3 class="sezione titolo-tipo ${t}">${TIPI[t].icona} ${nomeTipo(t)}</h3>` + suoi.map(disegna).join("") : "";
  }).join("");
  const palletOrdine = (o) => palletPerTipo(o.righe, articoli, pedanaDi(o));
  const pedanaScritta = () => { const v = Number($("ord-pedana").value); return $("ord-pedana").value !== "" && v >= 0 && v <= 60 ? v : PALLET.pedana; };
  function righeScritte() {
    let righe = editOrd?.righe;
    const campi = [...document.querySelectorAll("#ord-righe .riga-ordine[data-id]")];
    if (campi.length) righe = Object.fromEntries(campi.map((r) => [r.dataset.id, qtaPezzi(r)]));
    return righe;
  }
  function aggiornaPallet() {
    const parti = dividiRighe(righeScritte(), articoli), tipi = parti.map(([t]) => t), spedizione = $("ord-modalita").value === "spedizione";
    const misto = tipi.length > 1;
    $("etichetta-corriere").textContent = tipi.length ? TIPI[tipi[0]].corriere : "Corriere";
    $("ord-misto").classList.toggle("nascosto", !misto || !spedizione);
    $("ord-misto").textContent = !editOrd ? "Le monoporzioni viaggiano a -18 °C, i lievitati con un corriere normale. Quando salvi, l'ordine diventa due spedizioni separate, ognuna con il suo corriere. Quello scritto qui sotto vale per le monoporzioni."
      : editOrd.stato !== "ritirato" ? "Qui ci sono monoporzioni e lievitati, che viaggiano separati. Quando l'admin salva l'ordine, diventa due spedizioni." : "Questo ordine conteneva monoporzioni e lievitati.";
    const l = palletPerTipo(righeScritte(), articoli, pedanaScritta());
    $("ord-pallet").innerHTML = !l.length ? '<p class="testo-secondario">Scrivi le quantità dei prodotti: qui compare l\'altezza del collo.</p>'
      : parti.map(([t]) => {
        const suoi = l.filter((p) => p.tipo === t);
        return `<p class="testo-secondario">${badgeTipo(t)} ${scatoleTesto(suoi.reduce((n, p) => n + p.scatole, 0))} · ${suoi.length} pallet ${PALLET.base} cm</p>` + suoi.map((p) => {
        const ultimo = p.scatole % PALLET.perStrato;
        return `<div class="pallet"><div>${p.di > 1 ? "<b>Pallet " + p.num + "</b> · " : ""}${scatoleTesto(p.scatole)}, ${p.strati} ${p.strati === 1 ? "strato" : "strati"}${ultimo ? " (l'ultimo con " + ultimo + ")" : ""}</div><strong>${cm(p.altezza)}<small>altezza totale</small></strong></div>`;
      }).join("");
    }).join("");
  }
  $("ord-pedana").addEventListener("input", aggiornaPallet);

  // Cartello da stampare: usa quello che si vede nell'ordine in questo momento
  async function cambiaMittente(m) {
    // La prima volta propone il punto di partenza del giro, se c'è
    const nuovo = await chiediMittente(m || { nome: "MonoArt", ...(await leggiImpostazione("giro"))?.partenza });
    if (nuovo) await salvaMittente(nuovo, m);
    return nuovo;
  }
  const erroreCartello = (e) => avvisa(e.code === "permission-denied" ? "Non riesco a leggere il mittente: l'admin deve aggiornare le regole in Firebase." : "Errore: " + e.message);
  $("btn-cartello").addEventListener("click", async () => {
    const v = (id) => $(id).value.trim(), b = $("btn-cartello");
    const dati = { cliente: v("ord-cliente"), telefono: v("ord-telefono"), indirizzo: v("ord-indirizzo"), pallet: palletPerTipo(righeScritte(), articoli, pedanaScritta()) };
    // In un ordine misto il corriere scritto è quello delle monoporzioni
    dati.pallet.forEach((p) => { if (p.tipo === dati.pallet[0].tipo) Object.assign(p, { corriere: v("ord-corriere"), tracking: v("ord-tracking") }); });
    const manca = [[dati.cliente, "il cliente"], [dati.indirizzo, "l'indirizzo di spedizione"], [dati.pallet.length, "le quantità dei prodotti"]].filter(([x]) => !x).map(([, t]) => t);
    if (manca.length) { avvisa("Per il cartello manca: " + manca.join(", ") + "."); return; }
    const giorno = $("ord-data").value || oggiISO();
    b.disabled = true;
    try {
      let m = await leggiImpostazione("mittente");
      if (!m && !isAdmin()) { avvisa("Manca il mittente: l'admin deve scriverlo una volta, con \"Cambia mittente\" sotto il tasto del cartello."); return; }
      if (!m) m = await cambiaMittente(null);
      if (m) await esportaPdf(creaCartelli(await preparaPdf(), dati, m), "cartello-" + (testoPdf(dati.cliente).replace(/[^\wÀ-ÿ]+/g, "-").replace(/^-|-$/g, "") || "pallet") + "-" + giorno + ".pdf");
    } catch (e) { erroreCartello(e); } finally { b.disabled = false; }
  });
  $("btn-mittente").addEventListener("click", async () => {
    try { await cambiaMittente(await leggiImpostazione("mittente")); } catch (e) { erroreCartello(e); }
  });
  function aggiornaModalita() {
    const m = $("ord-modalita").value;
    $("campo-indirizzo").classList.toggle("nascosto", m === "ritiro");
    ["campo-spedizione", "campo-pallet"].forEach((id) => $(id).classList.toggle("nascosto", m !== "spedizione"));
    $("etichetta-indirizzo").textContent = m === "spedizione" ? "Indirizzo di spedizione" : "Indirizzo di consegna";
    $("etichetta-data").textContent = m === "spedizione" ? "Giorno in cui parte" : "Data";
  }
  $("ord-modalita").addEventListener("change", () => { aggiornaModalita(); aggiornaPallet(); });
  $("ord-righe").addEventListener("input", () => totaleRighe("ord-righe", "ord-totale"));
  $("ord-righe").addEventListener("change", () => totaleRighe("ord-righe", "ord-totale"));
  $("ord-cerca").addEventListener("input", () => filtraRighe("ord-righe", $("ord-cerca").value));

  function apriOrdine(id) {
    editOrd = id ? ordini.find((x) => x.id === id) : null;
    const o = editOrd;
    const w = isAdmin(); // la segreteria carica gli ordini nuovi, solo l'admin li modifica
    const ritirato = o?.stato === "ritirato";
    const bloccato = ritirato || (o ? !w : !puoCaricareOrdini());
    const p = prenotati();
    // Una spedizione già divisa contiene solo i prodotti del suo magazzino: gli altri si cambiano nell'altra
    const altra = gemello(o), suoi = dividiRighe(o?.righe, articoli).map(([t]) => t);
    const ordinabili = altra ? articoli.filter((a) => suoi.includes(tipoDi(a))) : articoli;
    $("ord-gemello").classList.toggle("nascosto", !altra);
    $("ord-gemello").innerHTML = altra ? `<p>Questo ordine parte in 2 spedizioni. Qui vedi ${suoi.map((t) => TIPI[t].nome.toLowerCase()).join(" e ")}; l'altra ${altra.stato === "ritirato" ? "è già partita" : "è ancora da spedire"}.</p><button type="button" class="link-btn">Apri l'altra spedizione</button>` : "";
    if (altra) $("ord-gemello").querySelector("button").addEventListener("click", () => apriOrdine(altra.id));
    $("modale-titolo-ordine").textContent = o ? "Ordine di " + o.cliente : "Nuovo ordine cliente";
    $("ord-cliente").value = o?.cliente || "";
    $("ord-telefono").value = o?.telefono || "";
    $("ord-data").value = o?.dataRitiro || "";
    $("ord-modalita").value = o?.modalita || "consegna";
    $("ord-indirizzo").value = o?.indirizzo || "";
    $("ord-corriere").value = o?.corriere || "";
    $("ord-pedana").value = pedanaDi(o);
    $("ord-tracking").value = o?.tracking || "";
    $("ord-cerca").value = "";
    aggiornaModalita();
    $("ord-note").value = o?.note || "";
    $("campo-cerca").classList.toggle("nascosto", bloccato);
    $("ord-righe").innerHTML = bloccato
      ? '<h3 class="sezione">Prodotti</h3>' + dividiRighe(o?.righe, articoli).map(([t, r]) => `<h3 class="sezione titolo-tipo ${t}">${TIPI[t].icona} ${nomeTipo(t)}</h3>` + Object.entries(r).map(([id, q]) => `<div class="riga-ordine letta">${thumb(articoli.find((a) => a.id === id))}<div class="nome">${esc(nomeArt(id))}</div><b>${Number(q)} pz</b></div>`).join("")).join("")
      : articoli.length ? perMagazzino(ordinabili, (a) => {
        const mio = o ? Number(o.righe?.[a.id]) || 0 : 0;
        return riga(a, (Number(a.quantita) || 0) - (p[a.id] || 0) + mio, mio);
      }) : '<div class="stato-vuoto">Non ci sono ancora prodotti nel Magazzino.</div>';
    document.querySelectorAll("#form-ordine input, #form-ordine textarea, #form-ordine select").forEach((x) => { if (x.id !== "ord-cerca") x.disabled = bloccato; });
    $("btn-salva-ordine").classList.toggle("nascosto", bloccato);
    $("btn-mittente").classList.toggle("nascosto", !w);
    const ex = $("ord-azioni-extra");
    ex.innerHTML = "";
    const add = (txt, cls, fn) => {
      const b = document.createElement("button");
      b.type = "button"; b.className = "btn btn-blocco " + cls; b.style.marginTop = "10px"; b.textContent = txt;
      b.addEventListener("click", async () => { b.disabled = true; await fn(); b.disabled = false; }); ex.appendChild(b);
    };
    // Il pacco lo può segnare come spedito anche la segreteria
    if (o?.modalita === "spedizione" && puoCaricareOrdini()) {
      add(ritirato ? "✏️ Cambia corriere o numero di spedizione" : MODALITA.spedizione.tasto, ritirato ? "btn-secondario" : "btn-primario", async () => {
        const sp = await chiediSpedizione($("ord-corriere").value, $("ord-tracking").value, ritirato ? "Salva" : "Segna spedito", TIPI[dividiRighe(o.righe, articoli)[0]?.[0] || "monoporzioni"].corriere);
        if (!sp) return;
        try {
          if (ritirato) await salvaSpedizione(o, sp); else await cambiaStatoOrdine(o, "ritirato", esistenti(), sp);
          chiudiOrdine();
        } catch (e) { avvisa("Errore: " + (e.code === "permission-denied" ? "operazione non permessa. L'ordine è già stato spedito, oppure l'admin deve aggiornare le regole in Firebase." : e.message)); }
      });
    }
    if (o && w) {
      if (!ritirato && o.modalita !== "spedizione") add(modalitaDi(o).tasto, "btn-primario", async () => {
        try { await cambiaStatoOrdine(o, "ritirato", esistenti()); chiudiOrdine(); } catch (e) { avvisa("Errore: " + e.message); }
      });
      if (ritirato) add("↩️ Riporta a prenotato (rimette in magazzino)", "btn-secondario", async () => {
        try { await cambiaStatoOrdine(o, "prenotato", esistenti()); chiudiOrdine(); } catch (e) { avvisa("Errore: " + e.message); }
      });
      add("Elimina ordine", "btn-pericolo", async () => {
        const avv = (altra ? "\nElimini solo questa spedizione, l'altra resta." : "") + (ritirato ? "\nAttenzione: è già evaso, il magazzino NON viene ripristinato." : "");
        if (!await chiedi("Eliminare l'ordine di " + o.cliente + "?" + avv)) return;
        try { await eliminaOrdine(o); chiudiOrdine(); } catch (e) { avvisa("Errore: " + e.message); }
      });
    }
    giro.apriOrdine(o);
    $("ord-storia").innerHTML = "";
    if (o && isAdmin()) storiaDi(o.id).then((l) => {
      if (editOrd === o && l.length) $("ord-storia").innerHTML = '<h3 class="sezione">Chi ha fatto cosa</h3>' + l.map(rigaRegistro).join("");
    }).catch(() => {});
    if (bloccato) {
      $("ord-totale").textContent = "Totale: " + Object.values(o?.righe || {}).reduce((t, q) => t + (Number(q) || 0), 0) + " pezzi";
      aggiornaPallet();
    }
    else totaleRighe("ord-righe", "ord-totale");
    $("modale-ordine").classList.remove("nascosto");
  }
  function chiudiOrdine() { $("modale-ordine").classList.add("nascosto"); }
  $("fab-ordine").addEventListener("click", () => apriOrdine(null));
  $("btn-annulla-ordine").addEventListener("click", chiudiOrdine);
  $("modale-ordine").addEventListener("click", (e) => { if (e.target === $("modale-ordine")) chiudiOrdine(); });

  $("form-ordine").addEventListener("submit", async (e) => {
    e.preventDefault();
    if (editOrd ? !isAdmin() : !puoCaricareOrdini()) return;
    const righe = {};
    const eccesso = [];
    document.querySelectorAll("#ord-righe .riga-ordine").forEach((r) => {
      const q = qtaPezzi(r);
      if (q > 0) { righe[r.dataset.id] = q; if (q > Number(r.dataset.disp)) eccesso.push(nomeArt(r.dataset.id)); }
    });
    if (!Object.keys(righe).length) { avvisa("Inserisci almeno un prodotto."); return; }
    if (eccesso.length && !await chiedi("In magazzino non bastano: " + eccesso.join(", ") + ".\nSalvando l'ordine, i pezzi mancanti vanno al laboratorio da produrre.", "Salva l'ordine", "Torna indietro")) return;
    const extra = giro.datiOrdine();
    if (!extra) return;
    // Con il corriere, monoporzioni e lievitati partono separati
    const parti = $("ord-modalita").value === "spedizione" ? dividiRighe(righe, articoli) : [];
    if (parti.length > 1 && !await chiedi("Monoporzioni e lievitati viaggiano con corrieri diversi.\nSalvo l'ordine come due spedizioni separate, collegate tra loro:\n" + parti.map(([t, r]) => TIPI[t].icona + " " + TIPI[t].nome + ": " + elencoRighe(r)).join("\n"), "Salva 2 spedizioni", "Torna indietro")) return;
    const b = $("btn-salva-ordine");
    b.disabled = true;
    try {
      await salvaOrdine(editOrd?.id || null, {
        cliente: $("ord-cliente").value.trim(),
        telefono: $("ord-telefono").value.trim(),
        dataRitiro: $("ord-data").value,
        modalita: $("ord-modalita").value,
        indirizzo: $("ord-modalita").value === "ritiro" ? "" : $("ord-indirizzo").value.trim(),
        corriere: $("ord-modalita").value === "spedizione" ? $("ord-corriere").value.trim() : "",
        pedanaCm: $("ord-modalita").value === "spedizione" && pedanaScritta() !== PALLET.pedana ? pedanaScritta() : null,
        tracking: $("ord-modalita").value === "spedizione" ? $("ord-tracking").value.trim() : "",
        note: $("ord-note").value.trim(),
        ...extra,
        righe
      }, parti.length > 1 ? parti : null);
      chiudiOrdine();
    } catch (err) { avvisa("Errore nel salvataggio: " + err.message); }
    b.disabled = false;
  });

  // ---------- Prodotto (con foto) ----------
  function comprimiFoto(file, max = 360, qualita = 0.65) {
    return new Promise((res, rej) => {
      const img = new Image();
      const url = URL.createObjectURL(file);
      img.onload = () => {
        const r = Math.min(1, max / Math.max(img.width, img.height));
        const c = document.createElement("canvas");
        c.width = Math.max(1, Math.round(img.width * r));
        c.height = Math.max(1, Math.round(img.height * r));
        c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(url);
        res(c.toDataURL("image/jpeg", qualita));
      };
      img.onerror = () => { URL.revokeObjectURL(url); rej(new Error("Immagine non leggibile")); };
      img.src = url;
    });
  }
  function mostraFoto() {
    const prev = $("art-foto-prev");
    if (fotoCorrente) { prev.src = fotoCorrente; prev.classList.remove("nascosto"); }
    else { prev.removeAttribute("src"); prev.classList.add("nascosto"); }
    $("btn-rimuovi-foto").classList.toggle("nascosto", !fotoCorrente || !isAdmin());
    $("btn-scegli-foto").textContent = fotoCorrente ? "📷 Cambia foto" : "📷 Scegli foto";
    $("btn-scegli-foto").classList.toggle("nascosto", !isAdmin());
  }
  // il campo file viene ricreato ad ogni scelta, così resta sempre utilizzabile
  function collegaFoto(inp) {
    inp.addEventListener("change", async (e) => {
      const f = e.target.files[0];
      if (!f) return;
      try { fotoCorrente = await comprimiFoto(f); mostraFoto(); } catch (err) { avvisa(err.message); }
      const nuovo = inp.cloneNode();
      nuovo.value = "";
      inp.replaceWith(nuovo);
      collegaFoto(nuovo);
    });
  }
  collegaFoto($("art-foto"));
  $("btn-scegli-foto").addEventListener("click", () => $("art-foto").click());
  $("btn-rimuovi-foto").addEventListener("click", () => { fotoCorrente = null; mostraFoto(); });

  // scorte memorizzate in pezzi, mostrate in scatole (+ totale pezzi)
  function scatoleTesto(sc) { return sc + (sc === 1 ? " scatola" : " scatole"); }
  function inScatole(a, pezzi) {
    const pz = perScatola(a), sc = Math.round(Number(pezzi) / pz);
    return scatoleTesto(sc) + " (" + (sc * pz) + " pz)";
  }
  function aggiornaTotaliArt() {
    const pz = Math.max(1, intPos($("art-perscatola").value));
    [["art-scorta", "art-scorta-pz"], ["art-obiettivo", "art-obiettivo-pz"]].forEach(([i, o]) => {
      const v = $(i).value;
      $(o).textContent = v === "" ? "" : "= " + (intPos(v) * pz) + " pezzi";
    });
    const q = intPos($("art-quantita").value);
    $("art-quantita-sc").textContent = q ? "= " + Math.floor(q / pz) + " scatole e " + (q % pz) + " pz" : "";
  }
  ["art-perscatola", "art-scorta", "art-obiettivo", "art-quantita"].forEach((i) => $(i).addEventListener("input", aggiornaTotaliArt));

  function apriArticolo(id) {
    editArt = id ? articoli.find((x) => x.id === id) : null;
    const a = editArt, w = isAdmin();
    $("modale-titolo-articolo").textContent = a ? a.nome : "Nuovo prodotto";
    $("art-nome").value = a?.nome || "";
    $("art-codice").value = a?.codice || "";
    $("art-tipo").value = a ? tipoDi(a) : magazzino;
    $("art-perscatola").value = a ? perScatola(a) : 0;
    $("art-quantita").value = Number(a?.quantita) || 0;
    const pzA = a ? perScatola(a) : 1;
    $("art-scorta").value = a && a.scortaMinima != null && a.scortaMinima !== "" ? Math.round(a.scortaMinima / pzA) : "";
    $("art-obiettivo").value = a && a.scortaObiettivo != null && a.scortaObiettivo !== "" ? Math.round(a.scortaObiettivo / pzA) : "";
    aggiornaTotaliArt();
    $("art-note").value = a?.note || "";
    fotoCorrente = a?.foto || null;
    document.querySelectorAll("#form-articolo input, #form-articolo textarea, #form-articolo select").forEach((x) => (x.disabled = !w));
    $("btn-salva-articolo").classList.toggle("nascosto", !w);
    mostraFoto();
    const ex = $("art-azioni-extra");
    ex.innerHTML = "";
    if (a && isAdmin()) {
      const e = document.createElement("button");
      e.type = "button"; e.className = "btn btn-secondario btn-blocco"; e.style.marginTop = "10px";
      e.textContent = "🏷️ Etichetta" + (!a.etichetta ? ": da compilare" : etichettaPronta(a) ? "" : ": da controllare");
      e.addEventListener("click", () => { chiudiArticolo(); apriEtichetta(a); });
      ex.appendChild(e);
      const d = document.createElement("button");
      d.type = "button"; d.className = "btn btn-pericolo btn-blocco"; d.style.marginTop = "10px"; d.textContent = "Elimina prodotto";
      d.addEventListener("click", async () => {
        if (!await chiedi("Eliminare «" + a.nome + "»?")) return;
        try { await eliminaArticolo(a); chiudiArticolo(); } catch (e) { avvisa("Errore: " + e.message); }
      });
      ex.appendChild(d);
    }
    $("modale-articolo").classList.remove("nascosto");
  }
  function chiudiArticolo() { $("modale-articolo").classList.add("nascosto"); }
  $("btn-nuovo-articolo").addEventListener("click", () => apriArticolo(null));
  $("btn-annulla-articolo").addEventListener("click", chiudiArticolo);
  $("modale-articolo").addEventListener("click", (e) => { if (e.target === $("modale-articolo")) chiudiArticolo(); });

  // ---------- Etichetta del prodotto (solo admin) ----------
  let editEti = null;
  const campiEti = Object.keys(CAMPI_ETICHETTA);
  function apriEtichetta(a) {
    editEti = a;
    // Ditta e indirizzo sono uguali per tutti: propone quelli già scritti altrove
    const altra = articoli.find((x) => x.etichetta?.ditta)?.etichetta;
    const e = a.etichetta || { titolo: a.nome.toUpperCase(), ditta: altra?.ditta, indirizzo: altra?.indirizzo };
    $("titolo-etichetta").textContent = "Etichetta di " + a.nome;
    campiEti.forEach((k) => { $("eti-" + k).value = e[k] || (k === "unita" ? "giorni" : ""); });
    $("eti-controllata").checked = etichettaPronta(a);
    $("modale-etichetta").classList.remove("nascosto");
  }
  const chiudiEtichetta = () => $("modale-etichetta").classList.add("nascosto");
  const etichettaScritta = () => pulisciEtichetta(Object.fromEntries(campiEti.map((k) => [k, $("eti-" + k).value])));
  $("btn-annulla-etichetta").addEventListener("click", chiudiEtichetta);
  // Un testo cambiato va ricontrollato
  $("form-etichetta").addEventListener("input", (e) => { if (e.target.id !== "eti-controllata") $("eti-controllata").checked = false; });
  $("btn-prova-etichetta").addEventListener("click", async () => {
    const e = etichettaScritta(), errore = erroreEtichetta(e), b = $("btn-prova-etichetta");
    if (errore) { avvisa(errore); return; }
    b.disabled = true;
    try {
      const JsPDF = await preparaPdf(), dati = { giorno: oggiISO(), prova: true };
      const pt = disegnaEtichetta(new JsPDF({ format: [LATO_ETICHETTA, LATO_ETICHETTA] }), e, dati);
      if (pt < MINIMO_PT) await avvisa("Il testo è lungo: per farlo entrare i caratteri scendono sotto l'altezza minima di 1,2 mm. Accorcia qualche testo.");
      await esportaPdf(creaEtichette(JsPDF, [{ e, copie: 1, ...dati }]), "prova-etichetta.pdf");
    } catch (err) { avvisa("Errore: " + err.message); }
    b.disabled = false;
  });
  $("form-etichetta").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    if (!isAdmin()) return;
    const e = etichettaScritta(), errore = erroreEtichetta(e), b = $("btn-salva-etichetta");
    if (errore) { avvisa(errore); return; }
    b.disabled = true;
    try { await salvaEtichette([{ a: editEti, e: { ...e, controllata: $("eti-controllata").checked } }], "Etichetta salvata"); chiudiEtichetta(); }
    catch (err) { avvisa("Errore nel salvataggio: " + err.message); }
    b.disabled = false;
  });

  // Carica da file le etichette di uno o più prodotti. Restano da controllare prima che il laboratorio le stampi
  $("btn-importa-etichette").addEventListener("click", () => { $("file-etichette").value = ""; $("file-etichette").click(); });
  $("file-etichette").addEventListener("change", async () => {
    const f = $("file-etichette").files[0];
    if (!f || !isAdmin()) return;
    try {
      let lette;
      try { lette = JSON.parse(await f.text()).etichette; } catch { lette = null; }
      if (!Array.isArray(lette) || !lette.length) { avvisa("Questo file non contiene etichette di MonoArt."); return; }
      const voci = new Map(), problemi = [];
      lette.forEach((x) => {
        const nome = String(x?.prodotto || ""), a = articoli.find((y) => chiaveNome(y.nome) === chiaveNome(nome)), e = pulisciEtichetta(x), errore = erroreEtichetta(e);
        if (!a) problemi.push("• " + (nome || "(senza nome)") + ": in Magazzino non c'è un prodotto con questo nome");
        else if (errore) problemi.push("• " + nome + ": " + errore);
        else voci.set(a.id, { a, e: { ...e, controllata: false } });
      });
      const l = [...voci.values()], no = problemi.length ? "\n\nNon carico:\n" + problemi.join("\n") : "";
      if (!l.length) { avvisa("Non ho caricato nulla." + no); return; }
      if (!await chiedi("Carico le etichette di:\n" + l.map(({ a }) => "• " + a.nome + (a.etichetta ? " (sostituisce quella di adesso)" : "")).join("\n") + no, "Carica")) return;
      await salvaEtichette(l, "Etichetta caricata da file");
      avvisa("Etichette caricate: " + l.length + ".\nOra apri il prodotto, tocca Etichetta, stampa una prova e confrontala con l'originale. Il laboratorio la vede solo dopo la tua spunta.");
    } catch (err) { avvisa("Errore: " + err.message); }
  });

  // ---- Controllo doppioni: stesso nome o stessa foto ----
  const chiaveNome = (s) => (s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "");
  // impronta della foto: 64 bit che descrivono la luminosità (due foto uguali danno impronte uguali o quasi)
  function impronta(src) {
    return new Promise((res) => {
      const img = new Image();
      img.onload = () => {
        const c = document.createElement("canvas"); c.width = 9; c.height = 8;
        const x = c.getContext("2d"); x.drawImage(img, 0, 0, 9, 8);
        const d = x.getImageData(0, 0, 9, 8).data, g = (i) => d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114;
        let bit = "";
        for (let r = 0; r < 8; r++) for (let k = 0; k < 8; k++) { const i = (r * 9 + k) * 4; bit += g(i) > g(i + 4) ? "1" : "0"; }
        res(bit);
      };
      img.onerror = () => res(null);
      img.src = src;
    });
  }
  const distanza = (p, q) => { let n = 0; for (let i = 0; i < 64; i++) if (p[i] !== q[i]) n++; return n; };
  async function trovaDoppione(nome, foto, idEscluso) {
    const k = chiaveNome(nome);
    const altri = articoli.filter((x) => x.id !== idEscluso);
    const perNome = altri.find((x) => chiaveNome(x.nome) === k);
    if (perNome) return { art: perNome, motivo: "nome" };
    if (foto) {
      const mia = await impronta(foto);
      if (mia) for (const x of altri) {
        if (!x.foto) continue;
        if (x.foto === foto) return { art: x, motivo: "foto" };
        const h = x.fotoImpronta || (await impronta(x.foto));
        if (h && distanza(mia, h) <= 3) return { art: x, motivo: "foto" };
      }
    }
    return null;
  }

  $("form-articolo").addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!isAdmin()) return;
    const sc = $("art-scorta").value, ob = $("art-obiettivo").value;
    const pzS = intPos($("art-perscatola").value);
    if (ob !== "" && intPos(ob) <= intPos(sc)) { avvisa("\"Produci fino a\" deve essere più alto della scorta minima."); return; }
    if (pzS < 1) {
      avvisa("Scrivi i pezzi per scatola: è obbligatorio (per esempio 10 per il sigaro, 9 per il pomodoro).");
      $("art-perscatola").focus();
      return;
    }
    const b = $("btn-salva-articolo");
    b.disabled = true;
    try {
      const dop = await trovaDoppione($("art-nome").value, fotoCorrente, editArt?.id || null);
      if (dop) {
        avvisa(dop.motivo === "nome"
          ? "Esiste già un prodotto con questo nome: «" + dop.art.nome + "». Non posso salvarlo due volte."
          : "Questa foto è uguale a quella del prodotto «" + dop.art.nome + "». Sembra lo stesso prodotto: non lo salvo due volte.");
        b.disabled = false;
        return;
      }
      const imp = fotoCorrente ? await impronta(fotoCorrente) : null;
      await salvaArticolo(editArt?.id || null, {
        nome: $("art-nome").value.trim(),
        codice: $("art-codice").value.trim(),
        tipo: $("art-tipo").value,
        perScatola: pzS,
        quantita: Math.floor(Number($("art-quantita").value) || 0),
        scortaMinima: sc === "" ? null : intPos(sc) * pzS,
        scortaObiettivo: ob === "" ? null : intPos(ob) * pzS,
        foto: fotoCorrente || null,
        fotoImpronta: imp,
        note: $("art-note").value.trim()
      }, editArt);
      chiudiArticolo();
    } catch (err) { avvisa("Errore nel salvataggio: " + err.message); }
    b.disabled = false;
  });

  // ---------- Copia foto da Faniart ----------
  $("btn-copia-foto").addEventListener("click", () => {
    $("form-copia-foto").reset(); $("cf-esito").textContent = "";
    $("modale-copia-foto").classList.remove("nascosto");
  });
  $("btn-annulla-copia-foto").addEventListener("click", () => $("modale-copia-foto").classList.add("nascosto"));
  $("form-copia-foto").addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!isAdmin()) return;
    const b = $("btn-avvia-copia-foto"), esito = $("cf-esito");
    b.disabled = true;
    esito.textContent = "Copia in corso, non chiudere l'app...";
    try {
      const daFaniart = new Map();
      (await leggiProdottiFaniart($("cf-email").value.trim(), $("cf-password").value)).forEach((x) => {
        if (/^data:image\//.test(x.foto || "")) daFaniart.set(chiaveNome(x.nome), x.foto);
      });
      const abbinate = [], senza = [];
      for (const a of articoli.filter((x) => !x.foto)) {
        const foto = daFaniart.get(chiaveNome(a.nome));
        if (foto) abbinate.push({ id: a.id, nome: a.nome, foto, impronta: await impronta(foto) });
        else senza.push(a.nome);
      }
      await salvaFotoCopiate(abbinate);
      esito.textContent = (abbinate.length === 1 ? "Copiata 1 foto." : "Copiate " + abbinate.length + " foto.") + (senza.length ? " Restano senza foto, perché in Faniart non c'è: " + senza.join(", ") + "." : "");
    } catch (err) { esito.textContent = "Copia non riuscita: " + err.message; }
    $("cf-password").value = "";
    b.disabled = false;
  });

  // ---------- Importa elenco ----------
  function parseImport(txt) {
    const out = [];
    out.errori = [];
    txt.split(/\r?\n/).forEach((riga, i) => {
      if (!riga.trim()) return;
      const c = riga.includes("\t") ? riga.split("\t") : riga.split(";");
      const nome = (c[0] || "").trim();
      if (!nome) return;
      const pz = parseInt((c[1] || "").trim(), 10);
      const min = parseInt((c[2] || "").trim(), 10);
      const ob = parseInt((c[5] || "").trim(), 10);
      const giac = parseInt((c[3] || "").trim(), 10);
      if (i === 0 && /^(nome|prodotto)/i.test(nome) && isNaN(pz)) return; // riga di intestazione
      if (!(pz > 0)) { out.errori.push(nome); return; }
      out.push({
        nome, tipo: $("imp-tipo").value, codice: (c[4] || "").trim(),
        perScatola: pz,
        scortaMinima: isNaN(min) || min < 0 ? null : min * pz,
        scortaObiettivo: ob > 0 ? ob * pz : null,
        quantita: isNaN(giac) || giac < 0 ? 0 : giac,
        foto: null, note: ""
      });
    });
    return out;
  }
  $("btn-importa").addEventListener("click", () => { $("imp-testo").value = ""; $("imp-esito").textContent = ""; $("imp-tipo").value = magazzino; $("modale-import").classList.remove("nascosto"); });
  $("btn-annulla-import").addEventListener("click", () => $("modale-import").classList.add("nascosto"));
  $("form-import").addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!isAdmin()) return;
    const nomi = new Set(articoli.map((a) => chiaveNome(a.nome)));
    const nuovi = [];
    let saltati = 0;
    const letti = parseImport($("imp-testo").value);
    if (letti.errori.length) {
      $("imp-esito").textContent = "Non importo nulla: mancano i pezzi per scatola per " + letti.errori.length + " prodotti (" + letti.errori.slice(0, 8).join(", ") + (letti.errori.length > 8 ? "..." : "") + "). Correggi e riprova.";
      return;
    }
    letti.forEach((a) => {
      const k = chiaveNome(a.nome);
      if (nomi.has(k)) { saltati++; return; }
      nomi.add(k); nuovi.push(a);
    });
    if (!nuovi.length) { $("imp-esito").textContent = "Nessun prodotto nuovo da importare" + (saltati ? " (" + saltati + " già presenti)." : "."); return; }
    const b = $("btn-salva-import");
    b.disabled = true;
    try {
      await importaArticoli(nuovi);
      $("imp-esito").textContent = "Importati " + nuovi.length + " prodotti in " + TIPI[$("imp-tipo").value].nome + (saltati ? ", saltati " + saltati + " già presenti." : ".");
      $("imp-testo").value = "";
    } catch (err) { avvisa("Errore nell'importazione: " + err.message); }
    b.disabled = false;
  });

  // ---------- Produzione (laboratorio) ----------
  const chiPrima = (x, y) => (x.entro || "9999").localeCompare(y.entro || "9999") || (x.a.nome || "").localeCompare(y.a.nome || "");
  function elencoDaProdurre() {
    const p = prenotati();
    return articoli.map((a) => ({ a, s: statoArticolo(a, p[a.id]), pren: p[a.id] || 0, entro: dataMancanza(a, ordini) })).filter((x) => x.s.daProdurre).sort(chiPrima);
  }
  const pezziBozza = (a) => { const b = bozza[a.id]; return b ? intPos(b.v) * (b.u === "pz" ? 1 : perScatola(a)) : 0; };

  function renderProduzione() {
    const lista = $("lista-produzione");
    if (lista.contains(document.activeElement)) { aggiornaCarico(); return; } // non interrompere chi sta scrivendo
    const da = elencoDaProdurre(), ids = new Set(da.map((x) => x.a.id));
    const t = $("input-ricerca-prod").value.trim().toLowerCase();
    const p = prenotati();
    const altri = articoli.filter((a) => !ids.has(a.id) && ($("chk-tutti-prod").checked || t || pezziBozza(a) > 0))
      .map((a) => ({ a, s: statoArticolo(a, p[a.id]), pren: p[a.id] || 0, entro: null }));
    const l = [...da, ...altri].filter(({ a }) => !t || pezziBozza(a) > 0 || (a.nome || "").toLowerCase().includes(t) || (a.codice || "").toLowerCase().includes(t));
    const sc = da.reduce((n, x) => n + x.s.scatole, 0);
    $("riepilogo-produzione").textContent = da.length ? `${da.length} ${da.length === 1 ? "prodotto" : "prodotti"} da produrre · ${scatoleTesto(sc)}` : "";
    lista.innerHTML = l.length ? perMagazzino(l.map((x) => x.a), (art) => {
      const { a, s, pren, entro } = l.find((x) => x.a === art);
      const pz = perScatola(a), b = bozza[a.id] || { v: "", u: "sc" }, g = giorniA(entro);
      const quando = entro === null ? "" : `<span class="badge">Manca per gli ordini ${g < 0 ? "in ritardo" : g === 0 ? "di oggi" : g === 1 ? "di domani" : "del " + formattaData(entro)}</span>`;
      return `<div class="riga-ordine ${entro !== null ? "urgente" : ""}" data-id="${esc(a.id)}">${thumb(a)}
        <div class="nome">${esc(a.nome)}
        ${s.daProdurre ? `<span class="da-fare">Da fare: ${scatoleTesto(s.scatole)} (${s.scatole * pz} pz)</span>` : ""}
        <small>In magazzino ${Number(a.quantita) || 0} pz · prenotati ${pren} pz · ${pz} pz/scatola</small>${quando}</div>
        <div class="qta-col"><small>Prodotte ora</small><div class="qta-riga"><input type="number" class="qty-input" min="0" step="1" inputmode="numeric" value="${esc(b.v)}" placeholder="0" aria-label="Quantità prodotta di ${esc(a.nome)}" />
        <select class="unita-sel" aria-label="Unità"><option value="sc">scatole</option><option value="pz" ${b.u === "pz" ? "selected" : ""}>pz</option></select></div></div></div>`;
    }) : `<div class="stato-vuoto">${t ? "Nessun prodotto trovato." : "Niente da produrre: il magazzino è sopra la scorta minima. ✅"}</div>`;
    aggiornaCarico();
  }
  function aggiornaCarico() {
    const l = articoli.filter((a) => pezziBozza(a) > 0), pz = l.reduce((n, a) => n + pezziBozza(a), 0);
    const b = $("btn-carica");
    b.disabled = !l.length;
    b.textContent = l.length ? `Carica in magazzino: ${l.length} ${l.length === 1 ? "prodotto" : "prodotti"}, ${pz} pezzi` : "Scrivi le quantità prodotte";
  }
  $("lista-produzione").addEventListener("input", (e) => {
    const r = e.target.closest(".riga-ordine");
    if (!r) return;
    bozza[r.dataset.id] = { v: r.querySelector("input").value, u: r.querySelector("select").value };
    aggiornaCarico();
  });
  $("lista-produzione").addEventListener("focusout", () => setTimeout(renderProduzione, 0));
  $("chk-tutti-prod").addEventListener("change", renderProduzione);
  $("input-ricerca-prod").addEventListener("input", renderProduzione);

  $("btn-carica").addEventListener("click", async () => {
    if (!puoProdurre()) return;
    const righe = {}, elenco = [], parziali = [], p = prenotati();
    articoli.forEach((a) => {
      const pz = pezziBozza(a);
      if (!pz) return;
      const b = bozza[a.id], s = statoArticolo(a, p[a.id]);
      const poi = statoArticolo({ ...a, quantita: (Number(a.quantita) || 0) + pz, inProduzione: false }, p[a.id]);
      const mancano = poi.obiettivo - poi.disponibili;
      righe[a.id] = { pz, p: perScatola(a), n: a.nome, c: a.codice || "", daFinire: false };
      elenco.push("• " + a.nome + ": " + (b.u === "pz" ? pz + " pezzi" : scatoleTesto(intPos(b.v)) + " (" + pz + " pz)"));
      // sopra la scorta minima ma non ancora alla quantità da fare
      if (s.daProdurre && !poi.daProdurre && mancano > 0) parziali.push({ id: a.id, testo: "• " + a.nome + ": " + scatoleTesto(Math.ceil(mancano / perScatola(a))) });
    });
    if (!elenco.length) return;
    if (!await chiedi("Carico in magazzino:\n" + elenco.join("\n"), "Carica")) return;
    if (parziali.length && await chiedi("Per completare la produzione mancano ancora:\n" + parziali.map((x) => x.testo).join("\n") + "\nLi tengo tra i prodotti da produrre?", "Sì, li finisco dopo", "No, basta così")) {
      parziali.forEach((x) => { righe[x.id].daFinire = true; });
    }
    // Svuota subito i campi: chi scrive un nuovo carico mentre questo si salva non perde nulla
    const inviata = bozza, note = $("prod-note").value.trim();
    bozza = {}; $("prod-note").value = "";
    renderProduzione();
    try {
      await registraCarico(righe, note);
      if (conEtichetta(righe).length && await chiedi("Carico salvato. Stampo le etichette delle scatole?", "🖨️ Sì, etichette", "No")) apriStampa({ data: oggiISO(), righe });
    } catch (err) { bozza = { ...inviata, ...bozza }; $("prod-note").value = $("prod-note").value || note; avvisa("Carico non salvato: " + err.message); }
    renderProduzione();
  });

  // ---- Etichette di un carico: una per scatola, con lotto e scadenza dal giorno di produzione ----
  const conEtichetta = (righe) => Object.keys(righe || {}).map((id) => articoli.find((a) => a.id === id)).filter(etichettaPronta);
  let stampa = [];
  function apriStampa(c) {
    stampa = conEtichetta(c.righe);
    const senza = Object.entries(c.righe).filter(([id]) => !stampa.some((a) => a.id === id)).map(([, r]) => r.n);
    $("ste-giorno").value = c.data; $("ste-giorno").max = oggiISO();
    $("ste-righe").innerHTML = stampa.map((a) => {
      const r = c.righe[a.id];
      return `<div class="riga-ordine" data-id="${esc(a.id)}">${thumb(a)}<div class="nome">${esc(a.nome)}<small></small></div>
        <div class="qta-col"><small>Etichette</small><input type="number" class="qty-input" min="0" max="500" step="1" inputmode="numeric" value="${Math.ceil(Number(r.pz) / Math.max(1, Number(r.p) || 1))}" aria-label="Etichette di ${esc(a.nome)}" /></div></div>`;
    }).join("");
    $("ste-senza").classList.toggle("nascosto", !senza.length);
    $("ste-senza").textContent = "Senza etichetta pronta: " + senza.join(", ") + ".";
    aggiornaStampa();
    $("modale-stampa-eti").classList.remove("nascosto");
  }
  function aggiornaStampa() {
    const g = $("ste-giorno").value;
    $("ste-lotto").textContent = g ? "Lotto L " + lottoDi(g) : "Scegli il giorno di produzione.";
    stampa.forEach((a, i) => { $("ste-righe").children[i].querySelector(".nome small").textContent = g ? "scade il " + formattaData(scadenzaDi(g, a.etichetta.durata, a.etichetta.unita)) : ""; });
  }
  $("ste-giorno").addEventListener("input", aggiornaStampa);
  const chiudiStampa = () => $("modale-stampa-eti").classList.add("nascosto");
  $("btn-annulla-stampa-eti").addEventListener("click", chiudiStampa);
  $("form-stampa-eti").addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!puoProdurre()) return;
    const giorno = $("ste-giorno").value, b = $("btn-stampa-eti");
    const voci = stampa.map((a, i) => ({ a, e: a.etichetta, giorno, copie: intPos($("ste-righe").children[i].querySelector("input").value), scadenza: scadenzaDi(giorno, a.etichetta.durata, a.etichetta.unita) })).filter((v) => v.copie);
    if (!voci.length) { avvisa("Scrivi quante etichette stampare."); return; }
    b.disabled = true;
    try {
      const doc = creaEtichette(await preparaPdf(), voci);
      await registraStampa(voci, giorno);
      chiudiStampa();
      await esportaPdf(doc, "etichette-" + lottoDi(giorno) + ".pdf");
    } catch (err) { avvisa("Etichette non preparate: " + err.message); }
    b.disabled = false;
  });

  function renderCarichi() {
    $("lista-carichi").innerHTML = carichi.length ? carichi.map((c) => {
      const righe = Object.values(c.righe || {}), pz = righe.reduce((n, r) => n + Number(r.pz), 0);
      return `<div class="card" data-id="${esc(c.id)}"><div class="info"><div class="titolo">${righe.map((r) => Number(r.pz) + "× " + esc(r.n)).join(", ")}</div>
        <div class="dettagli">${formattaData(c.data)}${c.operatore ? " · " + esc(c.operatore) : ""}${c.note ? " · " + esc(c.note) : ""}</div>${conEtichetta(c.righe).length ? '<button type="button" class="btn btn-secondario btn-piccolo" data-etichette style="margin-top:8px">🏷️ Etichette</button>' : ""}</div>
        <div class="qta">${pz}<small>pezzi</small></div></div>`;
    }).join("") : '<div class="stato-vuoto">Nessun carico registrato.</div>';
  }
  $("lista-carichi").addEventListener("click", async (e) => {
    const card = e.target.closest(".card"), c = card && carichi.find((x) => x.id === card.dataset.id);
    if (!c) return;
    if (e.target.closest("[data-etichette]")) { apriStampa(c); return; }
    if (!isAdmin()) return;
    if (!await chiedi("Annullare questo carico del " + formattaData(c.data) + "?\nI pezzi vengono tolti dal magazzino.", "Annulla il carico", "Lascia com'è")) return;
    try { await annullaCarico(c, esistenti()); } catch (err) { avvisa("Errore: " + err.message); }
  });

  // ---------- Utenti (solo admin) ----------
  function renderUtenti() {
    $("lista-utenti").innerHTML = utenti.map((u) => `<div class="card ${u.attivo === false ? "esaurito" : ""}" data-id="${esc(u.id)}"><div class="info">
      <div class="titolo">${esc(u.nome || u.email)}</div><div class="dettagli">${esc(u.email || "")}</div></div>
      <div><span class="badge ${u.attivo === false ? "" : "blu"}">${u.attivo === false ? "Bloccato" : esc(RUOLI[u.ruolo] || u.ruolo)}</span></div></div>`).join("");
  }
  $("lista-utenti").addEventListener("click", (e) => { const c = e.target.closest(".card"); if (c) apriUtente(c.dataset.id); });
  $("btn-nuovo-utente").addEventListener("click", () => apriUtente(null));
  const chiudiUtente = () => $("modale-utente").classList.add("nascosto");
  $("btn-annulla-utente").addEventListener("click", chiudiUtente);
  function apriUtente(id) {
    const u = editUte = id ? utenti.find((x) => x.id === id) : null, io = u?.id === currentUser.uid;
    $("titolo-utente").textContent = u ? u.nome || u.email : "Nuovo operatore";
    $("ute-nome").value = u?.nome || "";
    $("ute-email").value = u?.email || "";
    $("ute-email-nota").textContent = u ? "Qui si cambia l'email mostrata in elenco. L'email con cui la persona entra si cambia in Firebase > Authentication." : "";
    $("ute-password").value = "";
    $("ute-password").required = !u;
    $("campo-ute-password").classList.toggle("nascosto", !!u);
    $("ute-ruolo").value = u?.ruolo || "segreteria";
    const imposta = (modifica) => { // un operatore esistente si apre in sola lettura; "Modifica" sblocca i campi
      $("ute-nome").disabled = $("ute-email").disabled = !modifica;
      $("ute-ruolo").disabled = !modifica || io; // un admin non può togliersi l'accesso da solo
      $("btn-salva-utente").classList.toggle("nascosto", !modifica);
      $("ute-email-nota").classList.toggle("nascosto", !modifica);
    };
    imposta(!u);
    const ex = $("ute-extra");
    ex.innerHTML = "";
    if (u) {
      const m = document.createElement("button");
      m.type = "button"; m.className = "btn btn-blocco btn-secondario"; m.style.marginTop = "10px"; m.textContent = "✏️ Modifica";
      m.addEventListener("click", () => { imposta(true); m.classList.add("nascosto"); $("ute-nome").focus(); });
      ex.appendChild(m);
    }
    if (u && !io) {
      const b = document.createElement("button");
      b.type = "button"; b.className = "btn btn-blocco " + (u.attivo === false ? "btn-primario" : "btn-pericolo"); b.style.marginTop = "10px";
      b.textContent = u.attivo === false ? "Riattiva l'accesso" : "Blocca l'accesso";
      b.addEventListener("click", async () => {
        try { await modificaOperatore(u, { attivo: u.attivo === false }); chiudiUtente(); } catch (e) { avvisa("Errore: " + e.message); }
      });
      ex.appendChild(b);
    }
    $("modale-utente").classList.remove("nascosto");
  }
  $("form-utente").addEventListener("submit", async (e) => {
    e.preventDefault();
    const b = $("btn-salva-utente"), nome = $("ute-nome").value.trim(), ruolo = $("ute-ruolo").value;
    b.disabled = true;
    try {
      if (editUte) await modificaOperatore(editUte, { nome, ruolo, ...($("ute-email").value.trim() ? { email: $("ute-email").value.trim().toLowerCase() } : {}) });
      else await creaOperatore({ nome, ruolo, email: $("ute-email").value.trim().toLowerCase(), password: $("ute-password").value });
      chiudiUtente();
    } catch (err) { avvisa("Errore: " + err.message); }
    b.disabled = false;
  });

  // ---------- Registro attività (solo admin) ----------
  const nomeUtente = (r) => utenti.find((u) => u.id === r.uid)?.nome || r.nome || "(sconosciuto)";
  function rigaRegistro(r) {
    const t = r.quando?.toMillis ? new Date(r.quando.toMillis()) : null; // null finché il server non risponde
    const ora = t ? t.toLocaleString("it-IT", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "adesso";
    return `<div class="riga-registro"><div><b>${esc(r.azione)}</b><span>${esc(nomeUtente(r))} · ${esc(RUOLI[r.ruolo] || r.ruolo)}</span></div>
      <p>${esc(r.testo)}</p><time>${esc(ora)}</time></div>`;
  }
  function renderRegistro() {
    const sel = $("reg-chi"), scelto = sel.value, tipo = $("reg-tipo").value, giorno = $("reg-giorno").value;
    const chi = new Map(utenti.map((u) => [u.id, u.nome || u.email]));
    registro.forEach((r) => { if (!chi.has(r.uid)) chi.set(r.uid, r.nome); });
    sel.innerHTML = '<option value="">Tutti gli operatori</option>' + [...chi].map(([id, n]) => `<option value="${esc(id)}">${esc(n)}</option>`).join("");
    sel.value = chi.has(scelto) ? scelto : "";
    const l = registro.filter((r) => (!sel.value || r.uid === sel.value) && (!tipo || r.tipo === tipo));
    const altre = !giorno && registro.length >= quanteReg;
    $("riepilogo-registro").textContent = l.length + (l.length === 1 ? " operazione" : " operazioni") + (altre ? " tra le ultime " + registro.length + ". Per un giorno preciso scegli la data." : "");
    $("lista-registro").innerHTML = l.length ? l.map(rigaRegistro).join("") : '<div class="stato-vuoto">Nessuna operazione.</div>';
    $("btn-reg-altre").classList.toggle("nascosto", !altre);
  }
  function apriRegistro() {
    if (fineReg) fineReg();
    fineReg = ascoltaRegistro($("reg-giorno").value, quanteReg, (l, e) => {
      if (e) { $("lista-registro").innerHTML = '<div class="stato-vuoto">Errore: ' + esc(e.message) + "</div>"; return; }
      registro = l; renderRegistro();
    });
  }
  $("reg-giorno").addEventListener("change", apriRegistro);
  ["reg-chi", "reg-tipo"].forEach((id) => $(id).addEventListener("change", renderRegistro));
  $("btn-reg-altre").addEventListener("click", () => { quanteReg += 200; apriRegistro(); });

  // ---------- Copia di sicurezza (solo admin) ----------
  function mostraUltimaCopia(d) {
    const g = d?.quando?.toMillis ? Math.floor((Date.now() - d.quando.toMillis()) / 86400000) : null, el = $("copia-stato");
    el.textContent = !d ? "Nessuna copia scaricata finora." : g === null ? "" : "Ultima copia: " + new Date(d.quando.toMillis()).toLocaleString("it-IT", { dateStyle: "short", timeStyle: "short" }) + (g > 7 ? " (" + g + " giorni fa: è ora di farne un'altra)" : "") + ".";
    el.style.color = !d || g > 7 ? "var(--errore)" : "";
  }
  // Prepara e scarica il file. Restituisce il riepilogo, le righe di registro contenute e il nome del file
  async function scaricaCopia() {
    if (!window.XLSX) await conRetry("https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js");
    if (!window.JSZip) await conRetry("https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js");
    const c = await creaCopiaDati(), url = URL.createObjectURL(c.blob), a = document.createElement("a"), file = "copia-monoart-" + oggiISO() + ".zip";
    a.href = url; a.download = file;
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    const testo = c.prodotti + " prodotti, " + c.ordini + " ordini, " + c.clienti + " clienti, " + c.operazioni + " righe di registro";
    await segnaCopia(testo).catch(() => {});
    return { testo, registro: c.registro, file };
  }
  function copiaImpossibile() {
    if (!MODALITA_PROVA || window.self === window.top) return false;
    avvisa("In questa anteprima i file non si possono scaricare. Nell'app vera il tasto funziona.");
    return true;
  }
  $("btn-copia-dati").addEventListener("click", async () => {
    if (!isAdmin() || copiaImpossibile()) return;
    const b = $("btn-copia-dati");
    b.disabled = true; b.textContent = "Preparo la copia...";
    try {
      const c = await scaricaCopia();
      avvisa("Copia scaricata: " + c.testo + ".\nLa trovi nella cartella Download. Contiene dati dei clienti: conservala in un posto sicuro, meglio se anche su una chiavetta.");
    } catch (err) { avvisa("Copia non riuscita: " + err.message); }
    b.disabled = false; b.textContent = "💾 Scarica una copia dei dati";
  });

  // ---------- Pulizia del registro (solo admin) ----------
  const MAX_PULIZIA = 15000; // il piano gratuito di Firebase permette 20.000 eliminazioni al giorno
  $("btn-pulisci-registro").addEventListener("click", async () => {
    if (!isAdmin() || copiaImpossibile()) return;
    const b = $("btn-pulisci-registro"), scritta = b.textContent, limite = limiteRegistro(), data = limite.toLocaleDateString("it-IT");
    let copiato = false, eliminate = 0;
    b.disabled = true;
    try {
      if (!await ciSonoRigheVecchie(limite)) { await avvisa("Non c'è niente da eliminare: nel registro non ci sono righe scritte prima del " + data + "."); return; }
      if (!await chiedi("Eliminare le righe del registro scritte prima del " + data + "?\nPrima scarico una copia dei dati, poi ti chiedo un'ultima conferma.", "Scarica la copia")) return;
      b.textContent = "Preparo la copia...";
      const c = await scaricaCopia();
      copiato = true;
      // Si eliminano solo righe che sono dentro la copia appena scaricata, dalle più vecchie
      const vecchie = c.registro.filter((r) => r.quando?.toMillis && r.quando.toMillis() < limite.getTime())
        .sort((x, y) => x.quando.toMillis() - y.quando.toMillis()).map((r) => r.id);
      const ids = vecchie.slice(0, MAX_PULIZIA), restano = vecchie.length - ids.length;
      const righe = (n) => n.toLocaleString("it-IT") + (n === 1 ? " riga" : " righe");
      if (!ids.length) { await avvisa("Non c'è più niente da eliminare."); return; }
      if (!await chiedi("Controlla che nella cartella Download ci sia il file " + c.file + ".\n\nSe c'è, elimino " + righe(ids.length) + ". Non si può annullare, e gli ordini più vecchi perderanno la storia \"Chi ha fatto cosa\"."
        + (restano ? "\n\nAltre " + righe(restano) + " si potranno eliminare da domani." : ""), "Il file c'è, elimina")) return;
      b.textContent = "Elimino...";
      await eliminaRigheRegistro(ids, limite, (n) => { eliminate = n; b.textContent = "Eliminate " + n + " di " + ids.length + "..."; });
      await avvisa("Registro pulito: " + righe(eliminate) + (eliminate === 1 ? " eliminata." : " eliminate.") + (restano ? "\nDa domani puoi ripetere per le altre " + righe(restano) + "." : ""));
    } catch (err) {
      await avvisa(!copiato ? "Pulizia non riuscita: " + err.message + "\nNon ho eliminato niente."
        : (eliminate ? "Pulizia interrotta dopo " + eliminate + " righe eliminate: " : "Non ho eliminato niente: ")
          + (err.code === "permission-denied" ? "Firebase non lo permette. Bisogna prima pubblicare le nuove regole (file firestore.rules) in Firebase > Firestore > Regole." : err.message));
    } finally { b.disabled = false; b.textContent = scritta; }
  });

  // ---------- PDF ----------
  function caricaScript(src) {
    return new Promise((res, rej) => {
      const s = document.createElement("script");
      s.src = src; s.onload = res; s.onerror = () => rej(new Error("Caricamento fallito (controlla la connessione)"));
      document.head.appendChild(s);
    });
  }
  async function conRetry(src) {
    for (let i = 0; i < 3; i++) { try { await caricaScript(src); return; } catch (e) { if (i === 2) throw e; } }
  }
  async function preparaPdf() {
    if (!window.jspdf) await conRetry("https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js");
    if (!window.jspdf.jsPDF.API.autoTable) await conRetry("https://cdnjs.cloudflare.com/ajax/libs/jspdf-autotable/3.8.2/jspdf.plugin.autotable.min.js");
    return window.jspdf.jsPDF;
  }
  async function esportaPdf(doc, nome) {
    if (MODALITA_PROVA && window.self !== window.top) { avvisa("Il PDF è pronto, ma in questa anteprima i file non si possono scaricare. Nell'app installata si apre normalmente."); return; }
    // Sul computer il PDF si apre in una scheda con la finestra di stampa; su telefono e tablet si condivide
    if (window.matchMedia("(hover: hover) and (pointer: fine)").matches) {
      doc.setProperties({ title: nome });
      doc.autoPrint();
      const url = URL.createObjectURL(doc.output("blob"));
      if (window.open(url)) return;
      // Chrome ha bloccato la scheda: con un clic diretto la lascia aprire
      if (await chiedi("Il PDF è pronto.", "🖨️ Apri e stampa") && !window.open(url)) doc.save(nome);
      return;
    }
    const blob = doc.output("blob");
    const file = new File([blob], nome, { type: "application/pdf" });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file], title: nome }); return; }
      catch (e) { if (e.name === "AbortError") return; }
    }
    doc.save(nome);
  }
  // Riga di titolo di un magazzino dentro una tabella PDF
  const rigaTipo = (t, colonne) => [{ content: nomeTipo(t), colSpan: colonne, styles: { fontStyle: "bold", halign: "left", fillColor: [227, 237, 247], textColor: 20 } }];
  const testaDx = (indici) => (d) => { if (d.section === "head" && indici.includes(d.column.index)) d.cell.styles.halign = "right"; };

  $("btn-pdf-produzione").addEventListener("click", async () => {
    const l = elencoDaProdurre();
    if (!l.length) { avvisa("Non c'è niente da produrre."); return; }
    const b = $("btn-pdf-produzione");
    b.disabled = true;
    try {
      const JsPDF = await preparaPdf();
      const doc = new JsPDF();
      doc.setFontSize(16);
      doc.text("Da produrre - " + formattaData(oggiISO()), 14, 15);
      let tS = 0, tP = 0;
      const body = Object.keys(TIPI).flatMap((t) => {
        const suoi = l.filter((x) => tipoDi(x.a) === t);
        return suoi.length ? [rigaTipo(t, 7), ...suoi.map(({ a, s, entro }) => {
          const pz = s.scatole * perScatola(a);
          tS += s.scatole; tP += pz;
          return [a.nome, a.codice || "", s.scatole, perScatola(a), pz, entro ? formattaData(entro) : "", ""];
        })] : [];
      });
      body.push(["TOTALE", "", tS, "", tP, "", ""]);
      doc.autoTable({
        startY: 22,
        head: [["Prodotto", "Codice", "Scatole", "Pezzi per scatola", "Pezzi totali", "Serve entro", "Fatto"]],
        body,
        styles: { fontSize: 10 },
        headStyles: { fillColor: [31, 78, 121] },
        columnStyles: { 2: { halign: "right" }, 3: { halign: "right" }, 4: { halign: "right" }, 6: { cellWidth: 16 } },
        didParseCell: (d) => {
          testaDx([2, 3, 4])(d);
          if (d.section === "body" && d.row.index === body.length - 1) d.cell.styles.fontStyle = "bold";
        }
      });
      await esportaPdf(doc, "da-produrre-" + oggiISO() + ".pdf");
    } catch (err) { avvisa("Impossibile creare il PDF: " + err.message); }
    b.disabled = false;
  });

  $("btn-pdf-ordini").addEventListener("click", async () => {
    const l = ordini.filter((o) => o.stato === "prenotato").sort((a, b) => (a.dataRitiro || "").localeCompare(b.dataRitiro || ""));
    if (!l.length) { avvisa("Nessun ordine da evadere."); return; }
    const b = $("btn-pdf-ordini");
    b.disabled = true;
    try {
      const JsPDF = await preparaPdf();
      const doc = new JsPDF({ orientation: "landscape" });
      doc.setFontSize(16);
      doc.text("Ordini clienti da evadere - " + formattaData(oggiISO()), 14, 15);
      const totProd = {};
      let totPezzi = 0;
      const body = l.map((o) => {
        const righe = Object.entries(o.righe || {}).filter(([, q]) => q > 0);
        let pz = 0;
        righe.forEach(([id, q]) => { pz += Number(q); totProd[id] = (totProd[id] || 0) + Number(q); });
        totPezzi += pz;
        const dettagli = [o.modalita === "ritiro" ? "" : giro.indirizzoOrdine(o), o.modalita === "spedizione" ? testoPallet(palletOrdine(o)) : "", testoSpedizione(o), o.note].filter(Boolean).join("\n");
        return [formattaData(o.dataRitiro), modalitaDi(o).nome, o.cliente, o.telefono || "", dettagli, mercePdf(o.righe), pz, ""];
      });
      doc.autoTable({
        startY: 22,
        head: [["Data", "Tipo", "Cliente", "Telefono", "Indirizzo / note", "Prodotti", "Pezzi", "Fatto"]],
        body,
        styles: { fontSize: 9, valign: "top" },
        headStyles: { fillColor: [31, 78, 121] },
        columnStyles: { 6: { halign: "right" }, 7: { cellWidth: 16 } },
        didParseCell: testaDx([6])
      });
      const rig = dividiRighe(totProd, articoli).flatMap(([t, r]) => [rigaTipo(t, 2), ...Object.entries(r).map(([id, q]) => [nomeArt(id), q])]);
      rig.push(["TOTALE", totPezzi]);
      doc.autoTable({
        startY: doc.lastAutoTable.finalY + 10,
        head: [["Da preparare per prodotto", "Pezzi"]],
        body: rig,
        styles: { fontSize: 10 },
        headStyles: { fillColor: [224, 137, 43] },
        tableWidth: 90,
        columnStyles: { 1: { halign: "right" } },
        didParseCell: testaDx([1])
      });
      await esportaPdf(doc, "ordini-" + oggiISO() + ".pdf");
    } catch (err) { avvisa("Impossibile creare il PDF: " + err.message); }
    b.disabled = false;
  });

  $("btn-pdf-magazzino").addEventListener("click", async () => {
    const miei = articoli.filter((a) => tipoDi(a) === magazzino), tipo = magazzino;
    if (!miei.length) { avvisa("Nessun prodotto in " + TIPI[tipo].nome + "."); return; }
    const b = $("btn-pdf-magazzino");
    b.disabled = true;
    try {
      const JsPDF = await preparaPdf();
      const doc = new JsPDF();
      doc.setFontSize(16);
      doc.text("Magazzino " + nomeTipo(tipo) + " - " + formattaData(oggiISO()), 14, 15);
      const p = prenotati();
      let tR = 0, tP = 0, tD = 0, tA = 0;
      const rosse = new Set();
      const body = miei.map((a, i) => {
        const reale = Number(a.quantita) || 0, pren = p[a.id] || 0;
        const s = statoArticolo(a, pren), arr = s.scatole;
        if (s.sotto || s.esaurito) rosse.add(i);
        tR += reale; tP += pren; tD += reale - pren; tA += arr;
        return [i + 1, a.nome, a.codice || "", reale, pren, reale - pren, a.scortaMinima == null || a.scortaMinima === "" ? "" : Math.round(a.scortaMinima / perScatola(a)), arr];
      });
      body.push(["", "TOTALE (" + miei.length + " prodotti)", "", tR, tP, tD, "", tA]);
      doc.autoTable({
        startY: 22,
        head: [["N.", "Prodotto", "Codice", "In magazzino", "Prenotati", "Disponibili", "Scorta min. (scat.)", "Da produrre (scat.)"]],
        body,
        styles: { fontSize: 9 },
        headStyles: { fillColor: [31, 78, 121] },
        columnStyles: { 0: { halign: "right", cellWidth: 10 }, 3: { halign: "right" }, 4: { halign: "right" }, 5: { halign: "right" }, 6: { halign: "right" }, 7: { halign: "right" } },
        didParseCell: (d) => {
          testaDx([0, 3, 4, 5, 6, 7])(d);
          if (d.section === "body" && d.row.index === body.length - 1) d.cell.styles.fontStyle = "bold";
          if (d.section === "body" && rosse.has(d.row.index)) d.cell.styles.textColor = [192, 57, 43];
        }
      });
      doc.setFontSize(9);
      doc.text("In rosso: prodotti sotto la scorta minima.", 14, doc.lastAutoTable.finalY + 8);
      await esportaPdf(doc, "magazzino-" + tipo + "-" + oggiISO() + ".pdf");
    } catch (err) { avvisa("Impossibile creare il PDF: " + err.message); }
    b.disabled = false;
  });

  // ---------- Render complessivo e autenticazione ----------
  function renderTutto() { giro.aggiornaOrdini(); renderMagazzino(); renderOrdini(); renderProduzione(); renderCarichi(); }

  if (MODALITA_PROVA) {
    $("barra-prova").classList.remove("nascosto");
    $("barra-prova").addEventListener("click", (e) => { const b = e.target.closest("[data-ruolo]"); if (b) auth.entra(b.dataset.ruolo); });
  }

  onAuthChange((user, errMsg) => {
    unsubs.forEach((u) => u()); unsubs = [];
    articoli = []; ordini = []; carichi = []; utenti = []; registro = []; bozza = {};
    document.querySelectorAll(".overlay").forEach((o) => (o.classList.contains("dialogo") ? o.remove() : o.classList.add("nascosto")));
    if (!user) {
      $("vista-app").classList.add("nascosto");
      $("vista-login").classList.remove("nascosto");
      if (errMsg) $("login-errore").textContent = errMsg;
      return;
    }
    const ruolo = currentUserData.ruolo, nome = currentUserData.nome || user.email;
    $("login-errore").textContent = "";
    $("login-password").value = "";
    $("vista-login").classList.add("nascosto");
    $("vista-app").classList.remove("nascosto");
    $("nome-utente").textContent = nome === RUOLI[ruolo] ? nome : nome + " · " + RUOLI[ruolo];
    document.querySelectorAll("#barra-prova [data-ruolo]").forEach((b) => b.setAttribute("aria-pressed", b.dataset.ruolo === ruolo));
    // Ogni ruolo vede solo le sue schede
    const mie = [...document.querySelectorAll(".tab-btn")].filter((b) => {
      const si = b.dataset.ruoli.split(" ").includes(ruolo);
      b.classList.toggle("nascosto", !si);
      return si;
    });
    $("tab-bar").classList.toggle("nascosto", mie.length < 2);
    apriTab(mie[0].dataset.tab);
    const err = (box) => (e) => { $(box).innerHTML = '<div class="stato-vuoto">Errore: ' + esc(e.message) + "</div>"; };
    renderTutto();
    unsubs.push(...giro.avvia());
    unsubs.push(ascolta("articoli", "nome", (l, e) => { if (e) return err(ruolo === "laboratorio" ? "lista-produzione" : "lista-articoli")(e); articoli = l; renderTutto(); }));
    unsubs.push(ascoltaOrdini((l, e) => { if (e) return err(ruolo === "autista" ? "lista-giro" : ruolo === "laboratorio" ? "lista-produzione" : "lista-ordini")(e); ordini = l; renderTutto(); }));
    if (puoProdurre()) unsubs.push(ascoltaQuery(db.collection("produzioni").orderBy("creatoIl", "desc").limit(60), (l, e) => { if (e) return err("lista-carichi")(e); carichi = l; renderCarichi(); }));
    if (isAdmin()) unsubs.push(ascolta("utenti", "nome", (l, e) => { if (e) return err("lista-utenti")(e); utenti = l; renderUtenti(); renderRegistro(); }));
    if (isAdmin()) unsubs.push(ascoltaDoc("impostazioni", "copia", (d, e) => { if (!e) mostraUltimaCopia(d); }));
    if (isAdmin()) { $("reg-giorno").value = $("reg-chi").value = $("reg-tipo").value = ""; quanteReg = 200; apriRegistro(); unsubs.push(() => { fineReg?.(); fineReg = null; }); }
  });
});
