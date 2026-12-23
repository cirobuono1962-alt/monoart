// PERCORSO: ordine ottimale delle consegne, orari previsti, link di Google Maps

// ---- Orari (in secondi dalla mezzanotte) ----
function oraASec(hm) {
  if (!hm) return null;
  const [h, m] = hm.split(":").map(Number);
  return h * 3600 + m * 60;
}
function secAOra(s) {
  const m = Math.round(s / 60);
  return String(Math.floor(m / 60) % 24).padStart(2, "0") + ":" + String(m % 60).padStart(2, "0");
}
function durata(s) {
  const m = Math.round(s / 60);
  return m < 60 ? m + " min" : Math.floor(m / 60) + " h " + String(m % 60).padStart(2, "0");
}
function km(metri) { return (metri / 1000).toFixed(1).replace(".", ",") + " km"; }

// ---- Posizioni ----
function indirizzoTesto(c) {
  const citta = [c.cap, c.citta, c.prov ? "(" + c.prov + ")" : ""].filter(Boolean).join(" ");
  return [c.via, citta].filter(Boolean).join(", ");
}
function haCoord(c) { return Number.isFinite(c?.lat) && Number.isFinite(c?.lon); }
// Per Google: coordinate se le abbiamo, altrimenti l'indirizzo scritto
function posGoogle(c) { return haCoord(c) ? c.lat + "," + c.lon : indirizzoTesto(c) + ", Italia"; }

// Legge "40.7012, 14.4870" oppure un link lungo di Google Maps
function leggiPosizione(testo) {
  let t = String(testo || "").trim();
  if (!t) return null;
  try { t = decodeURIComponent(t); } catch (e) { /* testo normale */ }
  const m = t.match(/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/)
    || t.match(/[?&](?:q|query|destination|ll)=(-?\d+\.\d+),\s*(-?\d+\.\d+)/)
    || t.match(/@(-?\d+\.\d+),(-?\d+\.\d+)/)
    || t.match(/^\(?(-?\d+\.\d+)\s*[,; ]\s*(-?\d+\.\d+)\)?$/);
  if (!m) return null;
  const lat = Number(m[1]), lon = Number(m[2]);
  return Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? { lat, lon } : null;
}

function metriInLinea(a, b) {
  const r = Math.PI / 180;
  const x = Math.sin((b.lat - a.lat) * r / 2) ** 2
    + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin((b.lon - a.lon) * r / 2) ** 2;
  return 12742000 * Math.asin(Math.sqrt(x));
}
// Stima senza Google: linea d'aria + 35%, a 35 km/h di media
function matriceStimata(nodi) {
  const m = nodi.map((a) => nodi.map((b) => Math.round(metriInLinea(a, b) * 1.35)));
  return { m, s: m.map((r) => r.map((d) => Math.round(d / (35 / 3.6)))) };
}

// ---- Calcolo orari di un ordine già deciso ----
// mat: { s: secondi, m: metri }, nodo 0 = partenza, nodo i+1 = tappe[i]
// tappe: [{ da, a, sosta, priorita }] (secondi; da/a possono essere null)
function calcolaOrari(ordine, tappe, mat, opz) {
  let t = opz.inizio, prev = 0, guida = 0, metri = 0, ritardoTot = 0, fuoriPriorita = 0, normaliViste = 0;
  const righe = [];
  for (const i of ordine) {
    const n = i + 1, p = tappe[i];
    const sec = mat.s[prev][n], mt = mat.m[prev][n];
    t += sec; guida += sec; metri += mt;
    const attesa = p.da != null && t < p.da ? p.da - t : 0;
    const arrivo = t;
    t += attesa;
    const ritardo = p.a != null && t > p.a ? t - p.a : 0;
    ritardoTot += ritardo;
    if (p.priorita) fuoriPriorita += normaliViste; else normaliViste++;
    righe.push({ i, sec, metri: mt, arrivo, attesa, ritardo });
    t += p.sosta;
    prev = n;
  }
  if (opz.rientro && ordine.length) { t += mat.s[prev][0]; guida += mat.s[prev][0]; metri += mat.m[prev][0]; }
  return {
    righe, fine: t, guida, metri, ritardoTot,
    // prima le urgenti, poi nessun ritardo, poi meno tempo (e, a parità, meno km)
    costo: fuoriPriorita * 1e7 + ritardoTot * 1000 + (t - opz.inizio) + metri * 0.02
  };
}

// ---- Ordine migliore ----
function ottimizzaGiro(tappe, mat, opz) {
  const n = tappe.length;
  const costo = (o) => calcolaOrari(o, tappe, mat, opz).costo;
  if (n <= 1) return tappe.map((_, i) => i);

  // Fino a 7 tappe: prova tutte le combinazioni
  if (n <= 7) {
    let best = null, bc = Infinity;
    const perm = (fatti, resto) => {
      if (!resto.length) { const c = costo(fatti); if (c < bc) { bc = c; best = fatti; } return; }
      resto.forEach((x, k) => perm([...fatti, x], resto.filter((_, j) => j !== k)));
    };
    perm([], tappe.map((_, i) => i));
    return best;
  }

  const vicino = (primo) => {
    const resto = new Set(tappe.map((_, i) => i)), o = [primo];
    resto.delete(primo);
    while (resto.size) {
      const u = o[o.length - 1] + 1;
      let b = null;
      resto.forEach((x) => { if (b === null || mat.s[u][x + 1] < mat.s[u][b + 1]) b = x; });
      o.push(b); resto.delete(b);
    }
    return o;
  };
  const migliora = (o) => {
    let c = costo(o), cambiato = true;
    while (cambiato) {
      cambiato = false;
      // inverte un tratto
      for (let i = 0; i < n - 1; i++) for (let j = i + 1; j < n; j++) {
        const p = [...o.slice(0, i), ...o.slice(i, j + 1).reverse(), ...o.slice(j + 1)];
        const k = costo(p);
        if (k < c - 1e-6) { o = p; c = k; cambiato = true; }
      }
      // sposta 1, 2 o 3 tappe vicine in un altro punto
      for (let len = 1; len <= 3; len++) for (let i = 0; i + len <= n; i++) {
        const seg = o.slice(i, i + len), senza = [...o.slice(0, i), ...o.slice(i + len)];
        let bp = null;
        for (let j = 0; j <= senza.length; j++) for (const s of len > 1 ? [seg, [...seg].reverse()] : [seg]) {
          const p = [...senza.slice(0, j), ...s, ...senza.slice(j)];
          const k = costo(p);
          if (k < c - 1e-6) { c = k; bp = p; }
        }
        if (bp) { o = bp; cambiato = true; }
      }
    }
    return { o, c };
  };

  const dalPiuVicino = tappe.map((_, i) => i).sort((x, y) => mat.s[0][x + 1] - mat.s[0][y + 1]);
  const partenze = dalPiuVicino.slice(0, 5).concat(dalPiuVicino.slice(-3)).map(vicino);
  partenze.push(tappe.map((_, i) => i).sort((x, y) => (tappe[x].a ?? 1e9) - (tappe[y].a ?? 1e9)));
  // altre partenze casuali (ripetibili) per non fermarsi a una soluzione solo discreta
  let seme = 7;
  const caso = () => (seme = (seme * 16807) % 2147483647) / 2147483647;
  for (let r = 0; r < (n <= 20 ? 40 : 4); r++) {
    const o = tappe.map((_, i) => i);
    for (let i = n - 1; i > 0; i--) { const j = Math.floor(caso() * (i + 1)); [o[i], o[j]] = [o[j], o[i]]; }
    partenze.push(o);
  }
  let best = null;
  partenze.forEach((p) => { const r = migliora(p); if (!best || r.c < best.c) best = r; });
  return best.o;
}

// ---- Link Google Maps ----
function linkNaviga(c) {
  return "https://www.google.com/maps/dir/?api=1&travelmode=driving&dir_action=navigate&destination=" + encodeURIComponent(posGoogle(c));
}
function linkCerca(c) {
  return "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent(posGoogle(c));
}
// Divide il giro in più link: ognuno riparte dall'ultima tappa del precedente.
// punti: elenco di { pos, n } (n = numero tappa, null per il rientro). origine null = posizione attuale del telefono
function linkGiro(origine, punti, maxPerLink) {
  const out = [];
  let i = 0, da = origine;
  while (i < punti.length) {
    let k = Math.min(maxPerLink, punti.length - i), url;
    do {
      const blocco = punti.slice(i, i + k);
      const mezzo = blocco.slice(0, -1).map((p) => p.pos);
      url = "https://www.google.com/maps/dir/?api=1&travelmode=driving"
        + (da ? "&origin=" + encodeURIComponent(da) : "")
        + "&destination=" + encodeURIComponent(blocco[k - 1].pos)
        + (mezzo.length ? "&waypoints=" + encodeURIComponent(mezzo.join("|")) : "");
    } while (url.length > 2000 && --k > 0);
    k = Math.max(1, k);
    const blocco = punti.slice(i, i + k);
    out.push({ url, da: blocco[0].n, a: blocco[k - 1].n });
    da = blocco[k - 1].pos;
    i += k;
  }
  return out;
}

if (typeof module !== "undefined") module.exports = { oraASec, secAOra, leggiPosizione, calcolaOrari, ottimizzaGiro, matriceStimata, linkGiro };
