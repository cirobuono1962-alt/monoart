// COPIA FOTO: porta le foto dei prodotti dall'app Monoporzioni di Faniart (progetto gestionale-faniart).
// Da Faniart si legge soltanto. In MonoArt si riempiono solo i prodotti senza foto.
const FANIART = {
  apiKey: "AIzaSyD3Mu9TxoGWvm0BoIG-LC8twMEO8U90X5Y",
  authDomain: "gestionale-faniart.firebaseapp.com",
  projectId: "gestionale-faniart",
  appId: "1:523356989220:web:69d837cd3e3341c78f35b1"
};

// Legge i prodotti di Faniart con una connessione a parte, da cui si esce subito e che non ricorda l'accesso
async function leggiProdottiFaniart(email, password) {
  const app2 = firebase.apps.find((a) => a.name === "faniart") || firebase.initializeApp(FANIART, "faniart");
  try {
    await app2.auth().setPersistence(firebase.auth.Auth.Persistence.NONE);
    try { await app2.auth().signInWithEmailAndPassword(email, password); }
    catch (e) { throw new Error(mapAuthError(e.code)); }
    try { return (await app2.firestore().collection("articoli").get()).docs.map((d) => d.data()); }
    catch (e) { throw new Error(e.code === "permission-denied" ? "Questo utente non è abilitato in Faniart." : e.message); }
  } finally {
    if (app2.auth().currentUser) await app2.auth().signOut().catch(() => {});
  }
}

// abbinate: [{ id, nome, foto, impronta }]. A blocchi, per restare sotto il limite di Firebase
async function salvaFotoCopiate(abbinate) {
  for (let i = 0; i < abbinate.length; i += 25) {
    const batch = db.batch(), blocco = abbinate.slice(i, i + 25);
    blocco.forEach((x) => batch.update(db.collection("articoli").doc(x.id), { foto: x.foto, fotoImpronta: x.impronta, aggiornatoIl: FV.serverTimestamp(), aggiornatoDa: currentUser.uid }));
    registra(batch, "magazzino", "Foto copiate da Faniart", blocco.length + ": " + blocco.map((x) => x.nome).join(", "));
    await batch.commit();
  }
}
