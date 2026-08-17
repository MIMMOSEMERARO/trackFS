# TrackFS

Il tuo diario personale di film e serie TV, con dati reali da TMDB (locandine, episodi, durate).

## Struttura del progetto

- `server.js` — il "server": riceve le richieste del sito e le gira a TMDB, tenendo la tua chiave al sicuro
- `public/` — il sito vero e proprio (quello che vedi nel browser): HTML, CSS, JavaScript
- `.env.example` — modello per il file dove metterai la tua chiave TMDB (da rinominare in `.env`)

---

## FASE 3 — Installa Node.js sul tuo computer

Node.js è il programma che permette di far girare `server.js` sul tuo computer.

1. Vai su **https://nodejs.org**
2. Scarica la versione **LTS** (quella consigliata, non "Current")
3. Installala come un programma normale (Avanti, Avanti, Fine)
4. Per verificare che sia installato, apri il **Terminale** (Mac) o **Prompt dei comandi / PowerShell** (Windows) e scrivi:
   ```
   node -v
   ```
   Se vedi scritto qualcosa tipo `v20.11.0`, ha funzionato.

---

## FASE 4 — Fai partire TrackFS sul tuo computer

1. **Estrai** lo zip che ti ho dato in una cartella a tua scelta (es. Desktop)
2. Apri il **Terminale / Prompt dei comandi**
3. Spostati dentro la cartella del progetto. Esempio (adatta il percorso al tuo caso):
   ```
   cd Desktop/trackfs
   ```
4. Installa le dipendenze (i "pezzi" di codice che il progetto usa, scaricati automaticamente):
   ```
   npm install
   ```
   Aspetta che finisca (può metterci un minuto).
5. **Crea il file con la tua chiave**: nella cartella del progetto trovi `.env.example`. Fanne una copia e rinominala in `.env` (senza ".example"). Apri `.env` con un editor di testo semplice (Blocco Note, TextEdit) e incolla il tuo **API Read Access Token** di TMDB al posto di `incolla_qui_il_tuo_token`. Salva.
6. Avvia il server:
   ```
   npm start
   ```
7. Se vedi scritto `✅ TrackFS è in ascolto su http://localhost:3000`, ha funzionato!
8. Apri il browser e vai su **http://localhost:3000** — dovresti vedere l'app, con la ricerca reale funzionante.

Per fermarlo, torna al terminale e premi `Ctrl + C`. Per farlo ripartire, ripeti solo il comando `npm start`.

---

## FASE 5 — Pubblicalo online (per usarlo dal telefono e condividerlo)

Quando siamo pronti per questa fase, ti guiderò a pubblicare il progetto su un servizio gratuito (es. Render o Railway), dove:
- imposterai la tua chiave TMDB come variabile d'ambiente sul loro pannello (mai nel codice pubblico)
- otterrai un indirizzo web vero (es. `trackfs.onrender.com`) usabile da qualsiasi dispositivo

Ne parliamo con calma quando avrai completato e testato le fasi 3 e 4.

---

## Cosa fare se qualcosa non funziona

- **"npm: comando non trovato"** → Node.js non è installato correttamente, rifai la Fase 3
- **La ricerca non trova nulla / dà errore** → controlla di aver incollato il token giusto (quello lungo, "API Read Access Token") nel file `.env`, e di aver salvato il file
- **La pagina è vuota** → controlla nel terminale se il server ha stampato errori quando hai lanciato `npm start`
