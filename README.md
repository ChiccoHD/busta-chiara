# Busta Chiara

Web app (PWA) per i colleghi ASM Taormina: turni dal foglio "Turni Personale Cassa e Park", buste paga salvate nell'app con riepilogo per anno e mese e TFR, e controllo della busta sui turni (turno ciclico, rischio, riposi, domenicale, festivo, notturno, straordinario).

Ognuno entra con il proprio account (Google o email): i dati sono sincronizzati su Firebase e li vede solo lui. In più c'è il backup con codice (cifrato) e il backup su file.

## Regole del controllo
- Notturno dalle 22 alle 5, a ore. Straordinario a ore, segnato nel giorno.
- Festivi nazionali + 4 ottobre (dal 2026) + San Pancrazio 9 luglio; festivo e domenicale a giornata.
- Ogni turno conta nel giorno e nel mese in cui inizia.
- Importo atteso = quantità dai turni × tariffa della colonna Base della busta (con tutti i decimali).

## File
- `index.html`, `app.js` — l'app
- `firebase-config.js` — configurazione Firebase (se è `null` l'app gira in modalità prova)
- `firestore.rules` — regole da incollare in Firebase › Firestore › Regole
- `worker/index.js` + `wrangler.jsonc` — servizio Cloudflare che legge foto e buste con Workers AI
- `sw.js`, `manifest.webmanifest`, `icons/` — installazione sul telefono. **A ogni modifica cambia la versione in `sw.js`** (`busta-v1` → `busta-v2`…).
