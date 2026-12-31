# MonoArt

Ordini clienti, produzione, magazzino e consegne del laboratorio MonoArt.

## Chi fa cosa
| Ruolo | Cosa vede | Cosa può fare |
|---|---|---|
| **admin** | Tutto | Tutto: prodotti, clienti, modifica ed eliminazione ordini, annullo carichi, operatori |
| **segreteria** | Ordini clienti e DDT | Vede i prezzi, crea e stampa i DDT, carica ordini nuovi, aggiunge clienti nuovi dall'ordine e segna spediti quelli con corriere. Li rilegge, ma non li modifica |
| **laboratorio** | Produzione | Vede cosa produrre e carica in magazzino i pezzi prodotti |
| **autista** | Consegne | Calcola il giro, apre la navigazione, segna consegnato (scala il magazzino) |

I permessi non sono solo nascosti a schermo: li controlla anche Firebase con `firestore.rules`.

## I due magazzini
Ogni prodotto sta in **Monoporzioni** (-18 °C, catena del freddo) o in **Lievitati** (temperatura ambiente, corriere normale). Giacenze, scorte e stampe sono separate; Produzione e Ordini mostrano i prodotti divisi allo stesso modo.
Il magazzino si sceglie nella scheda del prodotto, o per più prodotti insieme con **Sposta prodotti nell'altro magazzino**. Un prodotto senza il campo `tipo` conta come monoporzione.

Le schede di prodotti e clienti si aprono in sola lettura: per cambiarle, o per eliminarle, l'admin tocca prima **Modifica**. **Annulla** scarta le modifiche.

Un ordine **con corriere** che contiene entrambi viene salvato come due spedizioni collegate (stesso campo `gruppo`): ognuna ha il suo corriere, i suoi pallet, i suoi cartelli e si segna spedita da sola. Con l'autista o con il ritiro l'ordine resta uno.

## Quando scatta la produzione
- Disponibili = giacenza - pezzi prenotati dagli ordini.
- Un prodotto entra da solo in "Da produrre" quando i disponibili scendono alla **scorta minima**, o quando mancano pezzi per gli ordini.
- La quantità da fare arriva fino a "**Produci fino a**" (o appena sopra la scorta minima, se quel campo è vuoto), arrotondata a scatole intere.
- In cima ci sono i prodotti che mancano per gli ordini, dal giorno più vicino.
- Se il laboratorio carica meno del previsto, l'app chiede se il resto è ancora da finire.
- L'admin annulla un carico sbagliato toccandolo in "Ultimi carichi".

Il **punto vendita** è un cliente come gli altri: nella sua scheda scegli il tipo "Punto vendita MonoArt".

## Spedizioni con corriere
Nell'ordine si sceglie **Spedizione con corriere**, con il giorno in cui parte il pacco. L'ordine resta fuori dal giro dell'autista ma conta per la produzione.
Quando il pacco parte, admin o segreteria aprono l'ordine e toccano **Segna come spedito**: l'app chiede corriere e numero, e scala il magazzino.

L'ordine calcola il collo: scatole intere per prodotto su pallet 120×80, 8 per strato per le monoporzioni (40×30×11 cm); i lievitati (24×24×17 cm) vanno in scatoloni 120×80 alti 80 cm, 48 per scatolone, al massimo 2 per pedana; massimo 180 cm con la pedana, poi un altro pallet. Le misure sono in `PALLET` e `SCATOLE`, in `js/dati.js`; l'altezza della pedana vuota si può cambiare in ogni ordine.

Il tasto **Cartello per il pallet** crea un foglio A4 per ogni pallet (FRAGILE, temperatura, destinatario, mittente, "Pallet 1 di 2"). Il mittente lo scrive l'admin una volta sola, con **Cambia mittente**.

## Prezzi, DDT e riepilogo del mese
- **Prezzi**: nella scheda del cliente l'admin scrive un prezzo per le monoporzioni e uno per i lievitati, a pezzo e IVA esclusa. Stanno nella raccolta `prezzi`, che autista e laboratorio non possono leggere. L'ordine calcola il totale da solo.
- **DDT**: si crea dall'ordine con **Crea il DDT** (admin e segreteria). Serve la partita IVA o il codice fiscale nella scheda cliente e la partita IVA di MonoArt in DDT > **Dati di MonoArt**. Numero e DDT si salvano insieme, quindi un numero non esce mai due volte.
- **Numerazione**: riparte da 1 ogni anno. La prima volta, o da DDT > **Numerazione**, l'admin sceglie il numero di partenza.
- Un DDT non si modifica e non si elimina: l'admin lo **annulla** e ne fa uno nuovo. Può solo aggiornare i prezzi. I prezzi restano quelli del giorno in cui il DDT è stato creato.
- **Riepilogo del mese**: un foglio per cliente con i DDT, i pezzi e il totale da fatturare. Conta il giorno di inizio trasporto. La fattura elettronica si fa con il programma di fatturazione.
- Funziona solo dopo aver pubblicato `firestore.rules` aggiornato. Prima di allora il resto dell'app continua come sempre.

## Registro attività
Solo l'admin lo vede: chi ha fatto cosa, con data e ora, filtrabile per operatore, tipo e giorno. Aprendo un ordine, l'admin ne vede la storia.
Le righe non si possono modificare, nemmeno dall'admin (chi gestisce il progetto dalla console di Firebase può farlo).
**Elimina le righe più vecchie di 12 mesi** (solo admin) scarica prima la copia dei dati, poi chiede conferma. Funziona solo dopo aver pubblicato le regole aggiornate di `firestore.rules`, che proteggono comunque le righe degli ultimi 12 mesi.
Serve un accesso personale per ogni persona: con un accesso condiviso il registro non distingue chi ha operato.

## Copia di sicurezza
Registro > **Scarica una copia dei dati** (solo admin) scarica uno zip con `monoart.xlsx`, da leggere in Excel, e `dati-completi.json`, con tutto l'archivio e le foto.
Non contiene password né la chiave Google Maps. Contiene dati dei clienti: va conservato in un posto sicuro. L'app non ha un tasto per ricaricarla: il ripristino si fa a mano partendo dal file json.

## Prova
Con `js/firebase-config.js` vuoto l'app parte con dati inventati e quattro tasti per provare i ruoli.

## Installazione
1. Su console.firebase.google.com crea un progetto **nuovo** (non quello di Monoporzioni: i dati si mescolerebbero).
2. Attiva Authentication (Email/Password) e Firestore (modalità produzione).
3. Firestore > Regole: incolla `firestore.rules` e pubblica.
4. Registra l'app web e copia i dati in `js/firebase-config.js`.
5. Crea il tuo utente in Authentication, poi in Firestore il documento `utenti/<UID>` con i campi `nome` (il tuo nome) e `ruolo` = `admin`.
6. Nuovo repository GitHub: carica i file, attiva Pages e autorizza il dominio `.github.io` in Authentication > Impostazioni.
7. Entra nell'app: gli altri accessi si creano da **Operatori**, senza tornare in Firebase.

## Primi dati
- Prodotti: scegli il magazzino, poi **Importa elenco**, una riga per prodotto: `nome; pezzi per scatola; scorta minima (scatole); giacenza (pezzi); codice; produci fino a (scatole)`
- Foto: Magazzino > **Copia le foto da Faniart** le prende dai prodotti con lo stesso nome (il tasto sparisce quando tutti hanno la foto).
- Clienti: Clienti > **Importa elenco**: `nome; via e numero; CAP; città; provincia; telefono; note`
- Consegne > **Impostazioni del giro**: punto di partenza e chiave Google Maps.

### Chiave Google Maps (console.cloud.google.com)
1. Collega un account di fatturazione.
2. API e servizi > Libreria: attiva **Maps JavaScript API** e **Routes API**.
3. Credenziali > Crea credenziali > Chiave API. Limitala al sito dell'app e alle due API sopra.
4. Routes API > Quote: abbassa il limite giornaliero di Compute Route Matrix.
5. Incolla la chiave nell'app, non nei file su GitHub.
