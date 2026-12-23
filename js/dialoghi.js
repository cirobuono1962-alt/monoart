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
