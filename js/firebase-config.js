// Progetto Firebase di MonoArt. Questi dati non sono segreti: la protezione sta negli accessi e in firestore.rules.
// Con apiKey vuota l'app parte in modalità prova, con dati inventati.
const firebaseConfig = {
  apiKey: "AIzaSyAZ0tHQxV3gTYvVa8YC_GbzqoGQOYOXP4k",
  authDomain: "monoart-a3cf6.firebaseapp.com",
  projectId: "monoart-a3cf6",
  storageBucket: "monoart-a3cf6.firebasestorage.app",
  messagingSenderId: "608828928617",
  appId: "1:608828928617:web:eb8fb03d636f50611f28f8"
};
const MODALITA_PROVA = !firebaseConfig.apiKey;
