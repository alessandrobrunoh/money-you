# Revisione di coerenza: ha senso?

Sintesi critica di tutto il frontend (57 schermate dei mockup più le 4 schermate di accesso aggiunte) e delle schede
di area. La prima versione di questa revisione è stata scritta quando il frontend girava su dati mock; ora ogni
schermata legge e scrive sull'API, e per ogni punto è indicato se il backend lo ha **risolto**, se è **in parte**
risolto o se è **ancora aperto**. Il dettaglio di ogni punto, con la schermata e il file sorgente, è nella sezione
"Incoerenze, lacune e domande aperte" di ciascuna scheda in [features/](features/).

## Verdetto

**Il prodotto ha senso.** L'idea centrale è chiara e differenziante: un piano di allocazione deciso dall'utente,
misurato ogni giorno (aderenza), alimentato da versamenti mensili guidati, più un agente che filtra il rumore e
propone senza eseguire. Il ciclo **Home → piano del mese → ribilancia → report** regge, le aree si parlano e il linguaggio
è coerente e comprensibile.

I mockup **promettevano tre cose che si contraddicevano tra loro**, e alcune parti del modello erano disegnate
"a schermata" invece che come un sistema unico. Le decisioni prudenti della v1 ([04-modello-dominio.md](04-modello-dominio.md))
sono ora implementate: un solo portafoglio calcolato dal server, piano separato tra stock e flussi, obiettivi
finanziati da voci del piano, permessi per conto, approvazioni con strong auth. Restano aperti soprattutto la
navigazione (hub impostazioni, budget senza ingresso), i collegamenti reali alle piattaforme, alcune metriche ancora
calcolate nel browser e le decisioni regolamentari.

## 1 · Contraddizioni di fondo

| Promessa A | Promessa B | Perché si scontrano | Scelta v1 | Stato |
|---|---|---|---|---|
| "Zero-knowledge: il server vede solo dati cifrati" (1.4, 1.8) | Agente notturno, report del mattino, notizie per i tuoi asset, sync API/PSD2, AI in cloud | Se il server non legge i dati non può fare nulla di tutto questo | Dati sul server, cifrati a riposo; "modalità AI" = quanto si condivide col fornitore LLM | **Risolto**: testi dell'app riscritti (benvenuto, accesso, sicurezza, dispositivo); la modalità AI è applicata dal backend. Resta un'ambiguità: "Sul dispositivo" usa il motore deterministico del server, non il telefono |
| "Nessun accesso ai tuoi soldi" (1.1, 3.1) | Permessi "versare e comprare", "vendere e prelevare", "due firme per i prelievi", link regalo, ruolo "può versare" (8.x) | Muovere denaro richiede licenze di pagamento e controlli antiriciclaggio | L'app non muove denaro; versamenti e acquisti si *registrano* | **Risolto nel modello**: "Può versare" = sola lettura + `portfolio.write` (registra), "Vendere e prelevare" tolto, link regalo senza effetto. Resta la decisione di prodotto se muovere mai denaro |
| "Informazioni generali, non consulenza personalizzata" (7.2) | L'agente dice "vendi 520 € di FTSE su Trade Republic", propone importi precisi su strumenti specifici | È di fatto consulenza in materia di investimenti (MiFID II) | Proposte basate solo sul *piano dell'utente*, linguaggio non prescrittivo, audit di ogni proposta; serve parere legale | **In parte**: ogni proposta si applica o ignora a mano, con strong auth, e la decisione è registrata; i testi delle proposte e dei report dipendono ancora dal motore e dai dati demo. Il parere legale resta da chiedere |

## 2 · Modello: dove i concetti si sovrappongono

| # | Problema | Decisione | Stato |
|---|---|---|---|
| 1 | **Piano vs budget.** 4.2 chiamava "1.450 € liberi dal budget" la stessa cifra che 5.1 usa come budget da *spendere*; tre numeri diversi per le spese variabili | D5: `reddito − fissi − budget = disponibile per il piano` | **Risolto**: il server calcola `availableForPlan` e lo scarto col piano; 4.2 usa `availableForPlan`. 5.1 non mostra ancora lo scarto (`planGap`) |
| 2 | **Stock vs flussi.** Percentuali dei versamenti e target di patrimonio trattati come la stessa cosa | D3 | **Risolto**: `allocation_targets` e `plan_items` separati in API e schermate |
| 3 | **Obiettivi vs soldi reali.** Fondo emergenza + Giappone superavano la liquidità del conto | D6 | **In parte**: le fonti puntano a voci del piano, il server segnala se superano il piano e la spunta della voce accredita l'obiettivo; manca il controllo dei saldi degli obiettivi contro le posizioni reali, e "Aggiungi soldi" non crea una transazione |
| 4 | **Un portafoglio, quattro versioni.** Home/2.2, 3.3/3.4, 2.5/2.6 e 2.4 usavano posizioni e totali diversi | D4 | **Risolto**: un solo insieme di posizioni, ognuna con categoria, totali calcolati dal server |
| 5 | **Target modificabili in due modi.** 4.5 salvava direttamente, 4.3 passava da bozza + firme | Ogni modifica ai target crea una nuova versione | **Risolto**: 4.5 crea una bozza e la invia con le stesse firme di 4.3 |
| 6 | **Report, briefing, sveglie, automazioni, regole**: termini sovrapposti | Glossario: automazione, sveglia, esecuzione, report, briefing | **In parte**: i tipi di report sono `morning`, `weekly`, `special`, `briefing`, ma l'archivio mette ancora i briefing sotto "Speciali" e le etichette seguono quelle delle sveglie |
| 7 | **"Sola lettura" come tipo di conto** (8.3) | Ruolo `viewer` | **Risolto**: in 8.3 "sola lettura" crea un conto e porta all'invito con ruolo `viewer` |

## 3 · Flussi mancanti o rotti

| Flusso | Problema nella prima versione | Stato oggi |
|---|---|---|
| Registrazione | Non esisteva | **Risolto**: 1.4a Crea account + 1.4d verifica email; 2FA attivabile in 1.8 |
| Password dimenticata / recupero | Assente | **Risolto**: 1.4b / 1.4c con reset via email (disconnette tutti i dispositivi) e codici di recupero per la 2FA |
| Approvazione con PIN (4.3) | Portava a 1.7 che rimandava alla Home; nessuna firma registrata | **Risolto**: invio, firma, rifiuto e ritiro sono endpoint reali con strong auth (password/TOTP) e audit |
| Sblocco PIN | Nessun contatore tentativi | **Risolto in locale**: attesa crescente dal 3° errore, PIN dimenticato al 10°. Resta aggirabile (è in `localStorage`) |
| Telefono rubato | Solo dal telefono stesso | **Risolto**: dispositivi e revoca da qualunque sessione attiva; reset password disconnette tutto. Nessuna cancellazione remota dei dati locali |
| Nessuna guardia | Tutte le route raggiungibili | **Risolto**: `authGuard` / `guestGuard` e blocco PIN |
| Collegare una piattaforma (3.2) | Ogni istituto riportava a 3.1; nessun flusso API/PSD2/CSV | **Aperto**: il collegamento è registrato ma senza credenziali né consenso; il sync non scarica dati; l'import CSV del backend non è usato e la lettura screenshot è simulata |
| Automazioni e sveglie | Non si potevano modificare né eliminare | **In parte**: sveglie create, spostate e annullate in 7.10; automazioni create e accese/spente, ma modifica ed eliminazione mancano nell'interfaccia (l'API le ha) |
| Nuovo conto (8.3) | "Passo 1 di 2" senza passo 2 | **Risolto**: crea il conto e porta all'invito o al conto figlio |
| Accettare un invito | Non previsto | **Aperto**: il backend ha anteprima, accettazione e rifiuto, ma manca la schermata per `/invitations/:token` |
| Cambio conto (8.1) | Home mostrava sempre gli stessi dati | **Risolto**: tutto è scoped al conto attivo, salvato anche tra dispositivi |
| Azioni senza effetto | "Applica pausa", "Aggiungi al piano", menu 3.4, salvataggi 3.6/3.7, CTA briefing | **Risolto**: proposte registrate (applied/ignored) con `nextStep`, "Aggiungi al piano" scrive nel piano del mese, menu 3.4 e salvataggi reali. Restano senza effetto: feedback sui report, segnalibri, "Fissa in Home", "Condividi" del link regalo, export per il commercialista, "Applica scenari" del simulatore |
| Chiusura del mese | — | **Aperto**: nessun job chiude il mese; le voci spuntate non registrano transazioni sulle posizioni |

## 4 · Navigazione

- **Nessun hub impostazioni/profilo**: 1.8, 1.9, 1.10 restano raggiungibili solo dall'URL. **Aperto.**
- **Budget e costi isolati**: 5.1 solo dalla scorciatoia "Budget" della PWA, 5.2/5.3 e 5.5/5.6 si linkano solo tra
  loro; solo 5.4 da Home. **Aperto.**
- **Piani nella tab Obiettivi** (4.1) ma piano mensile nella tab Home (4.4); nessun link da 6.1 a 4.1. **Aperto.**
- **Link al PIN da 4.3** (firma): **risolto**, la firma usa la strong auth.
- Dettaglio in [02-mappa-navigazione.md](02-mappa-navigazione.md). Proposta invariata: avatar in Home → hub "Tu" (profilo,
  sicurezza, privacy AI, famiglia, collegamenti); card "Budget del mese" in Home; tab "Piano" al posto di "Obiettivi"
  con obiettivi dentro.

## 5 · Numeri che non tornano

Nella prima versione questi valori erano scritti a mano nei mock. Ora vengono dal server, calcolati dalle stesse fonti,
quindi **le incoerenze tra schermate spariscono per costruzione**; restano solo i casi in cui il frontend calcola ancora
qualcosa per conto suo.

| Dove | Cosa | Stato |
|---|---|---|
| 2.1, 8.1, 8.2 | Totale famiglia 29.840 € ma i conti sommavano 31.080 €; quote al 104,2% | **Risolto**: totale e quote calcolati, le quote sommano 100% |
| 2.3 | % dell'hero calcolata su basi diverse per periodo; versato 1A > versato di sempre | **Risolto** sui dati (un'unica definizione dallo storico); le metriche sono però calcolate nel browser, e il 6M è annualizzato sotto l'etichetta "Rendimento annuo" |
| 2.1 vs 2.3 | — | **Nuovo, aperto**: la variazione mensile in Home include i versamenti, il guadagno in 2.3 no |
| 3.3 | Totali per piattaforma costanti e diversi dalla somma delle righe | **Risolto**: sono somme |
| 4.4 | 890 € / 89% ma le voci fatte sommavano 900 € | **Risolto**: dal server |
| 5.3 | 12.000 € al 4,9% in 60 rate → rata ~226 €, non 210 € | **Risolto**: rata calcolata dal server, con un avviso se quella salvata non torna |
| 5.4/5.5/5.6 | Bollo 340 / 15,8 / 24,8 €; costo annuo 0,34% / 0,26% / 0,47% | **Risolto**: motore fiscale unico (bollo pro rata, IC-CRIPTO, regole 2026) |
| 5.6 | Inflazione e tasse nel simulatore interpolate per riprodurre i numeri del mockup | **In parte**: modello mensile esplicito, ma ancora tutto lato client e con il 26% su tutte le plusvalenze |
| 6.1/6.3 | Indipendenza: 300 €/mese al 6% → ~212.000 €, non 450.000 €; tre "oggi" diversi | **Risolto**: proiezione del server con una sola formula e la data reale. Il riepilogo di 6.2 usa però una proiezione lineare locale senza rendimento |
| 7.x | BTC tra 10.300 e 11.000 € in 7.x ma ~91.500 € in 2.2; costo AI 2,60 € vs 0,42 € | **Risolto**: prezzi dai feed del backend, budget AI unico da `/agent/hub`. I numeri scritti dentro i report dipendono dal motore e dai dati demo |
| 8.6 | Obiettivo Ethan 18% vs 12,6% calcolato; rendimenti impliciti diversi tra i figli | **In parte**: obiettivo e input dall'API; proiezione e percorso di rischio lato client con ipotesi fisse non mostrate |
| 2.4 | — | **Aperto**: punteggio di rischio, esposizioni e stress test calcolati nel browser con profilo e limiti fissi |

## 6 · Rischi

- **Regolamentari**: consulenza MiFID II (agente), servizi di pagamento/AML (se si muovono soldi), dati di minori,
  profilazione GDPR (memoria dell'agente, pattern), fornitore LLM come responsabile del trattamento. Invariati.
- **Sicurezza**:
  - chiavi API delle piattaforme: ancora da affrontare, perché oggi i collegamenti non hanno credenziali (andrà
    verificato che siano read-only e rifiutate quelle con trading/prelievo);
  - token PSD2: come sopra;
  - sessioni multi-dispositivo: **mitigato** (rotazione del refresh token con rilevamento del riuso, revoca, limiti di
    tentativi); il refresh token è però in `localStorage`;
  - wipe locale sfruttabile da un altro membro della famiglia sullo stesso telefono: **mitigato** (il contatore vale
    solo per la persona bloccata), ma le preferenze del dispositivo sono condivise tra le persone dello stesso telefono;
  - credenziali demo precompilate nella pagina di accesso: da togliere in produzione.
- **Costi**: con ~260 sveglie/mese a 0,03 € il budget AI di 3 € non basta. Il backend ora applica un limite rigido
  (stima del costo prima di ogni esecuzione, risposta in chat e analisi di automazione), ma manca una classificazione
  delle notizie condivisa tra utenti e non è definito cosa ha priorità quando il budget finisce.
- **Privacy UI**: "Nascondi importi" ora è salvato sul server, ma funziona ancora solo in Home e Famiglia.

## 7 · Decisioni richieste al product owner

1. Zero-knowledge: abbandonato nella v1 (implementato così). Resta da decidere se offrire una "modalità privata" senza
   agente cloud, e come chiamare la modalità AI "Sul dispositivo" che in realtà gira sul server.
2. L'app muoverà mai denaro (versamenti nei conti figli, link regalo)? Se sì, con quale partner regolamentato?
3. Posizionamento dell'agente rispetto a MiFID II: strumento di monitoraggio del *piano dell'utente* (consigliato) o consulenza?
4. Piano e budget: la formula D5 è implementata e il budget è per conto; confermare e decidere dove mostrare lo scarto.
5. Navigazione: hub "Tu" e tab "Piano" (vedi sopra).
6. Conti cointestati: un co-titolare può essere limitato dall'altro senza consenso? (Oggi le modifiche a permessi e quote
   in un conto condiviso chiedono la firma degli altri titolari.)
7. Collegamenti reali: quali piattaforme e quale aggregatore PSD2 per primi.
