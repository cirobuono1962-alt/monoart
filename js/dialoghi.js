// DIALOGHI: messaggi e conferme dentro l'app
function dialogo(testo, bottoni, campo) {
  return new Promise((ok) => {
    const o = document.createElement("div");
    o.className = "overlay dialogo";
    o.setAttribute("role", "dialog");
    o.setAttribute("aria-modal", "true");
    const m = document.createElement("div"), p = document.createElement("p"), az = document.createElement("div");
    m.className = "modale"; p.textContent = String(testo); az.className = "modale-azioni";
    m.append(p);
    let inp = null;
    if (campo) { inp = document.createElement("input"); inp.type = campo; inp.className = "campo-dialogo"; inp.autocomplete = "new-password"; m.append(inp); }
    bottoni.forEach(([txt, cls, val]) => {
      const b = document.createElement("button");
      b.type = "button"; b.className = "btn " + cls; b.textContent = txt;
      b.addEventListener("click", () => { o.remove(); ok(inp && val ? inp.value : val); });
      az.append(b);
    });
    m.append(az); o.append(m); document.body.append(o);
    (inp || az.lastChild).focus();
  });
}
const avvisa = (testo) => dialogo(testo, [["OK", "btn-primario", true]]);
const chiedi = (testo, si = "Conferma", no = "Annulla") => dialogo(testo, [[no, "btn-secondario", false], [si, "btn-primario", true]]);
const chiediPassword = (testo) => dialogo(testo, [["Annulla", "btn-secondario", ""], ["Salva", "btn-primario", true]], "password");

// Chiede corriere e numero di spedizione. Annulla = null. etichetta: "Corriere refrigerato", "Corriere normale"
function chiediSpedizione(corriere, tracking, si, etichetta) {
  return new Promise((ok) => {
    const o = document.createElement("div");
    o.className = "overlay dialogo";
    o.innerHTML = `<form class="modale" role="dialog" aria-modal="true" aria-label="Spedizione">
      <div class="campo"><label for="sp-corriere"></label><input type="text" id="sp-corriere" list="elenco-corrieri" required autocomplete="off" /></div>
      <div class="campo"><label for="sp-tracking">Numero di spedizione (se ce l'hai già)</label><input type="text" id="sp-tracking" autocomplete="off" /></div>
      <div class="modale-azioni"><button type="button" class="btn btn-secondario">Annulla</button><button type="submit" class="btn btn-primario"></button></div></form>`;
    const c = o.querySelector("#sp-corriere"), t = o.querySelector("#sp-tracking");
    o.querySelector("[for=sp-corriere]").textContent = etichetta;
    c.value = corriere || ""; t.value = tracking || "";
    o.querySelector("[type=submit]").textContent = si;
    o.querySelector("[type=button]").addEventListener("click", () => { o.remove(); ok(null); });
    o.querySelector("form").addEventListener("submit", (e) => { e.preventDefault(); const r = { corriere: c.value.trim(), tracking: t.value.trim() }; o.remove(); ok(r); });
    document.body.append(o);
    (c.value ? t : c).focus();
  });
}
