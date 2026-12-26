// AUTH: login, password e ruoli
// admin = tutto · segreteria = carica gli ordini · laboratorio = carica la produzione · autista = consegne
const RUOLI = { admin: "Admin", segreteria: "Segreteria", laboratorio: "Laboratorio", autista: "Autista" };
let currentUser = null;
let currentUserData = null;

function mapAuthError(code) {
  const m = {
    "auth/user-not-found": "Utente non trovato.",
    "auth/wrong-password": "Password errata.",
    "auth/invalid-email": "Email non valida.",
    "auth/too-many-requests": "Troppi tentativi. Riprova più tardi.",
    "auth/invalid-credential": "Email o password sbagliate.",
    "auth/email-already-in-use": "Questa email ha già un accesso.",
    "auth/network-request-failed": "Connessione assente. Riprova.",
    "auth/weak-password": "Password troppo corta (minimo 6 caratteri)."
  };
  return m[code] || ("Errore di autenticazione (" + (code || "sconosciuto") + "). Riprova.");
}

async function login(email, password) {
  try {
    const c = await auth.signInWithEmailAndPassword(email.trim(), password);
    return c.user;
  } catch (e) { throw mapAuthError(e.code); }
}

async function logout() {
  await auth.signOut();
  currentUser = null;
  currentUserData = null;
}

async function caricaDatiUtente(uid) {
  const d = await db.collection("utenti").doc(uid).get();
  const u = d.exists ? d.data() : null;
  if (!u || u.attivo === false || !RUOLI[u.ruolo]) throw new Error("Utente non abilitato. Contatta l'amministratore.");
  currentUserData = u;
  return u;
}

const haRuolo = (...r) => r.includes(currentUserData?.ruolo);
function isAdmin() { return haRuolo("admin"); }
function puoCaricareOrdini() { return haRuolo("admin", "segreteria"); }
function puoProdurre() { return haRuolo("admin", "laboratorio"); }
function puoConsegnare() { return haRuolo("admin", "autista"); }

async function inviaResetPassword(email) {
  try { await auth.sendPasswordResetEmail(email.trim().toLowerCase()); }
  catch (e) { throw mapAuthError(e.code); }
}

async function cambiaPassword(nuova) {
  if (!currentUser) throw "Devi essere autenticato.";
  try { await currentUser.updatePassword(nuova); }
  catch (e) {
    if (e.code === "auth/requires-recent-login") throw "Per sicurezza esci, rientra e riprova.";
    throw mapAuthError(e.code);
  }
}

// Crea l'accesso di un operatore senza far uscire l'admin (usa una seconda connessione a Firebase)
async function creaOperatore({ nome, email, password, ruolo }) {
  const salva = async (ref) => {
    const batch = db.batch();
    batch.set(ref, { nome, email, ruolo, attivo: true });
    registra(batch, "operatori", "Operatore creato", nome + " · " + email + " · " + RUOLI[ruolo], ref.id);
    await batch.commit();
  };
  if (MODALITA_PROVA) return salva(db.collection("utenti").doc());
  const app2 = firebase.apps.find((a) => a.name === "nuovi-utenti") || firebase.initializeApp(firebaseConfig, "nuovi-utenti");
  let c;
  try { c = await app2.auth().createUserWithEmailAndPassword(email, password); }
  catch (e) { throw new Error(mapAuthError(e.code)); }
  try { await salva(db.collection("utenti").doc(c.user.uid)); }
  catch (e) { await c.user.delete().catch(() => {}); throw e; }
  await app2.auth().signOut();
}
async function modificaOperatore(u, dati) {
  const batch = db.batch(), leggibile = (x) => ({ nome: x.nome, email: x.email, ruolo: RUOLI[x.ruolo] });
  batch.update(db.collection("utenti").doc(u.id), dati);
  const azione = !("attivo" in dati) ? "Operatore modificato" : dati.attivo ? "Accesso riattivato" : "Accesso bloccato";
  registra(batch, "operatori", azione, [u.nome || u.email, ...("attivo" in dati ? [] : differenze(leggibile(u), leggibile({ ...u, ...dati }), { nome: "Nome", email: "Email", ruolo: "Ruolo" }))].join(" · "), u.id);
  await batch.commit();
}

function onAuthChange(cb) {
  auth.onAuthStateChanged(async (user) => {
    currentUser = user;
    if (user) {
      try { await caricaDatiUtente(user.uid); }
      catch (e) { await logout(); cb(null, e.message); return; }
    } else { currentUserData = null; }
    cb(user);
  });
}
