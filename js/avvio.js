// AVVIO: collega Firebase, oppure i dati di prova (js/prova.js) se la configurazione è vuota
if (!MODALITA_PROVA) firebase.initializeApp(firebaseConfig);
const fb = MODALITA_PROVA ? creaFirebaseProva() : firebase;
const auth = fb.auth();
const db = fb.firestore();
const FV = fb.firestore.FieldValue;
