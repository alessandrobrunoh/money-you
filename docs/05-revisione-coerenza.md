# Revisione di coerenza: ha senso?

Sintesi critica di tutto il frontend (57 schermate) e delle schede di area. Il dettaglio di ogni punto, con la
schermata e il file sorgente, è nella sezione "Incoerenze, lacune e domande aperte" di ciascuna scheda in [features/](features/).

## Verdetto

**Il prodotto ha senso.** L'idea centrale è chiara e differenziante: un piano di allocazione deciso dall'utente,
misurato ogni giorno (aderenza), alimentato da versamenti mensili guidati, più un agente che filtra il rumore e
propone senza eseguire. Il ciclo **Home → piano del mese → ribilancia → report** regge, le aree si parlano e il linguaggio
è coerente e comprensibile.

Però i mockup **promettono tre cose che si contraddicono tra loro**, e alcune parti del modello sono disegnate
"a schermata" invece che come un sistema unico. Prima di costruire il prodotto vero vanno prese alcune decisioni
(elencate in fondo). Per il backend v1 le ho già prese in modo prudente: vedi [04-modello-dominio.md](04-modello-dominio.md).

## 1 · Contraddizioni di fondo (da decidere)

| Promessa A | Promessa B | Perché si scontrano | Scelta v1 |
|---|---|---|---|
| "Zero-knowledge: il server vede solo dati cifrati" (1.4, 1.8) | Agente notturno, report del mattino, notizie per i tuoi asset, sync API/PSD2, AI in cloud | Se il server non legge i dati non può fare nulla di tutto questo | Dati sul server, cifrati a riposo; "modalità AI" = quanto si condivide col fornitore LLM |
| "Nessun accesso ai tuoi soldi" (1.1, 3.1) | Permessi "versare e comprare", "vendere e prelevare", "due firme per i prelievi", link regalo, ruolo "può versare" (8.x) | Muovere denaro richiede licenze di pagamento e controlli antiriciclaggio | L'app non muove denaro; versamenti e acquisti si *registrano* |
| "Informazioni generali, non consulenza personalizzata" (7.2) | L'agente dice "vendi 520 € di FTSE su Trade Republic", propone importi precisi su strumenti specifici | È di fatto consulenza in materia di investimenti (MiFID II) | Mantenere proposte basate solo sul *piano dell'utente* (target e tolleranza decisi da lui), linguaggio non prescrittivo, audit di ogni proposta; serve parere legale |

## 2 · Modello: dove i concetti si sovrappongono

1. **Piano vs budget.** 4.2 chiama "1.450 € liberi dal budget" la stessa cifra che 5.1 usa come budget da *spendere*:
   così il risparmio disponibile in 5.1 è 0 € mentre il piano ne investe 1.000. Tre numeri diversi per le spese variabili
   (200 € in 4.4, 1.310 € di tetti, 1.450 € di budget). → D5: `reddito − fissi − budget = disponibile per il piano`.
2. **Stock vs flussi.** Le percentuali dei versamenti mensili e i target di patrimonio sono trattati come la stessa cosa
   (v4 porta i tematici a 0% "senza vendere" → resterebbero fuori target per sempre; il ribilanciamento propone di
   "comprare Spese mensili"). → D3.
3. **Obiettivi vs soldi reali.** Fondo emergenza (7.200 €) + Giappone (1.860 €) superano la liquidità del conto (4.630 €).
   Un obiettivo non è un conto: è una quota etichettata di posizioni esistenti. → D6.
4. **Un portafoglio, quattro versioni.** Home/2.2, 3.3/3.4, 2.5/2.6 e 2.4 usano posizioni, piattaforme e totali diversi
   (12.480 €, 12.522 €, 12.231 €). Nessuna posizione dichiara la sua categoria. → D4.
5. **Target modificabili in due modi.** 4.5 salva i target direttamente, 4.3 li fa passare da bozza + multi-firma.
   → Ogni modifica ai target crea una nuova versione del piano (con approvazione se il conto è condiviso).
6. **Report, briefing, sveglie, automazioni, regole**: termini che si sovrappongono nell'area agente (7.x).
   → Glossario: *automazione* = regola dell'utente; *sveglia* = istanza pianificata; *esecuzione* = giro;
   *report* = output periodico; *briefing* = report mensile.
7. **"Sola lettura" come tipo di conto** (8.3) invece che come ruolo su un conto esistente. → Ruolo `viewer`.

## 3 · Flussi mancanti o rotti

| Flusso | Problema | Proposta |
|---|---|---|
| Registrazione | Non esiste: l'onboarding finisce su "Accedi" | Schermata "Crea account" + verifica email + 2FA opzionale |
| Password dimenticata / recupero | Assente; con zero-knowledge sarebbe perdita dei dati | Reset via email (v1, dati sul server) + codici di recupero 2FA |
| Approvazione con PIN (4.3) | Porta a 1.7 che rimanda alla Home; nessuna firma registrata | Endpoint di approvazione con strong auth |
| Sblocco PIN | Nessun contatore tentativi, "cancella dopo 10" non esiste | Contatore locale sul dispositivo |
| Telefono rubato | Solo dal telefono stesso | Revoca sessioni anche da web/altro dispositivo |
| Collegare una piattaforma (3.2) | Ogni istituto riporta a 3.1; nessun flusso API/PSD2/CSV | Wizard per metodo |
| Automazioni e sveglie | Non si possono modificare né eliminare | CRUD completo |
| Nuovo conto (8.3) | "Passo 1 di 2" senza passo 2, non crea nulla | Creazione reale + invito |
| Cambio conto (8.1) | Cambia il conto attivo ma Home mostra sempre gli stessi dati | Tutto scoped al conto attivo (backend) |
| Azioni senza effetto | "Applica pausa", "Aggiungi al piano", menu 3.4, salvataggi 3.6/3.7, CTA briefing | Diventano endpoint (suggestion → applied) |

## 4 · Navigazione

- **Nessun hub impostazioni/profilo**: 1.8, 1.9, 1.10 non sono raggiungibili.
- **Budget e costi isolati**: 5.1, 5.2/5.3, 5.5/5.6 non hanno ingresso; solo 5.4 da Home.
- **Piani nella tab Obiettivi** (4.1) ma piano mensile nella tab Home (4.4); nessun link da 6.1 a 4.1.
- Dettaglio in [02-mappa-navigazione.md](02-mappa-navigazione.md). Proposta: avatar in Home → hub "Tu" (profilo, sicurezza,
  privacy AI, famiglia, collegamenti); card "Budget del mese" in Home; tab "Piano" al posto di "Obiettivi" con obiettivi dentro.

## 5 · Numeri che non tornano (selezione)

| Dove | Cosa |
|---|---|
| 2.1, 8.1, 8.2 | Totale famiglia 29.840 € ma i conti sommano 31.080 €; quote al 104,2% |
| 2.3 | % dell'hero calcolata su basi diverse per periodo; versato 1A (11.200 €) > versato di sempre (10.340 €) |
| 3.3 | Totali per piattaforma costanti e diversi dalla somma delle righe |
| 4.4 | 890 € / 89% ma le voci fatte sommano 900 € |
| 5.3 | 12.000 € al 4,9% in 60 rate → rata ~226 €, non 210 € |
| 5.4/5.5/5.6 | Bollo 340 / 15,8 / 24,8 €; costo annuo 0,34% / 0,26% / 0,47% |
| 5.6 | Inflazione e tasse nel simulatore interpolate per riprodurre i numeri del mockup |
| 6.1/6.3 | Indipendenza: 300 €/mese al 6% → ~212.000 €, non 450.000 €; tre "oggi" diversi |
| 7.x | BTC tra 10.300 e 11.000 € in 7.x ma ~91.500 € in 2.2; costo AI 2,60 € vs 0,42 € |
| 8.6 | Obiettivo Ethan 18% vs 12,6% calcolato; rendimenti impliciti diversi tra i figli |

Nel backend questi valori sono **sempre calcolati** dalle stesse fonti, quindi queste incoerenze spariscono per costruzione.

## 6 · Rischi

- **Regolamentari**: consulenza MiFID II (agente), servizi di pagamento/AML (se si muovono soldi), dati di minori,
  profilazione GDPR (memoria dell'agente, pattern), fornitore LLM come responsabile del trattamento.
- **Sicurezza**: chiavi API delle piattaforme (verificare davvero che siano read-only e rifiutare quelle con trading/prelievo),
  token PSD2, sessioni multi-dispositivo, wipe locale sfruttabile da un altro membro della famiglia sullo stesso telefono.
- **Costi**: con ~260 sveglie/mese a 0,03 € il budget AI di 3 € non basta → classificazione notizie condivisa tra utenti
  e calcoli deterministici lato server, LLM solo per la sintesi.
- **Privacy UI**: "Nascondi importi" funziona solo in Home e Famiglia.

## 7 · Decisioni richieste al product owner

1. Zero-knowledge: abbandonarlo (scelta v1) o limitarlo a una "modalità privata" senza agente cloud?
2. L'app muoverà mai denaro (versamenti nei conti figli, link regalo)? Se sì, con quale partner regolamentato?
3. Posizionamento dell'agente rispetto a MiFID II: strumento di monitoraggio del *piano dell'utente* (consigliato) o consulenza?
4. Piano e budget: confermare la formula D5 e che il budget sia per conto (non per famiglia).
5. Navigazione: hub "Tu" e tab "Piano" (vedi sopra).
6. Conti cointestati: un co-titolare può essere limitato dall'altro senza consenso?
