// Servizio di Busta Chiara su Cloudflare: legge con Workers AI la foto del foglio turni e le buste paga.
// Non serve nessun segreto: controlla chi chiama con l'accesso Firebase (la chiave pubblica è in firebase-config.js).

const json = (o, st = 200) => new Response(JSON.stringify(o), { status: st, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });

/* ---------- chi chiama: deve aver fatto l'accesso all'app ---------- */
let apiKeyCache = '';
async function apiKey(env, origin) {
  if (apiKeyCache) return apiKeyCache;
  const r = await env.ASSETS.fetch(new Request(origin + '/firebase-config.js')); const t = await r.text();
  const m = t.match(/apiKey\s*:\s*["']([^"']+)["']/); apiKeyCache = m ? m[1] : ''; return apiKeyCache;
}
const okUid = new Map(); // token già verificati (per qualche minuto)
async function whoCalls(env, origin, idToken) {
  if (!idToken || typeof idToken !== 'string' || idToken.length > 4000) return null;
  const c = okUid.get(idToken); if (c && c.exp > Date.now()) return c.uid;
  const key = await apiKey(env, origin); if (!key) return null;
  const r = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${key}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ idToken }) });
  const j = await r.json().catch(() => ({})); const uid = j.users && j.users[0] && j.users[0].localId; if (!uid) return null;
  if (okUid.size > 500) okUid.clear(); okUid.set(idToken, { uid, exp: Date.now() + 5 * 60000 }); return uid;
}

/* ---------- AI ---------- */
function scJSON(r) {
  if (r && typeof r === 'object' && r.response && typeof r.response === 'object') return r.response;
  const t = String((r && (r.response ?? r.result?.response)) ?? r ?? '').replace(/```json|```/g, '');
  const a = t.indexOf('{'), b = t.lastIndexOf('}'); if (a < 0 || b < a) return null;
  try { return JSON.parse(t.slice(a, b + 1)); } catch (e) { try { return JSON.parse(t.slice(a, b + 1).replace(/,\s*([}\]])/g, '$1')); } catch (e2) { return null; } }
}
async function aiJSON(env, messages, ok) {
  if (!env.AI) return { errore: 'Workers AI non è collegato al Worker' }; const errs = [], t0 = Date.now();
  for (const m of ['@cf/meta/llama-4-scout-17b-16e-instruct', '@cf/mistralai/mistral-small-3.1-24b-instruct']) {
    if (Date.now() - t0 > 40000) { errs.push('tempo scaduto'); break; }
    try { const j = scJSON(await env.AI.run(m, { messages, max_tokens: 3000, temperature: 0.1 })); if (j && ok(j)) return { ...j, modello: m }; errs.push(m.split('/').pop() + ': risposta non leggibile'); }
    catch (e) { errs.push(m.split('/').pop() + ': ' + e.message); }
  }
  return { errore: 'Non sono riuscito a leggerla (' + errs.join('; ') + ')' };
}

/* foglio dei turni: l'app manda un mosaico con una casella per giorno, numerata */
const MOS_PROMPT = (n, L) => `L'immagine è una griglia di ${n} riquadri numerati ${L ? 'con questi numeri, in ordine: ' + L.join(', ') : 'da 1 a ' + n}. In ogni riquadro, in alto c'è un numero nero (il giorno) e sotto, dentro il rettangolo, c'è una casella ritagliata da un foglio dei turni con una sigla: per esempio 1, 2, 3, 1a, 2a, 3a, 1al, 9a, 15.3al, 1L, 2L, 3P, 1P, R, RA, F, C, MRC, MC, M, CP, 104, Fv1, 1Point, un orario come 23:00 o 9:00, oppure niente (casella vuota). Alcune sigle finiscono con * o + (cambio turno).
Per OGNI riquadro scrivi la sigla che vedi nel rettangolo, esattamente come è scritta (stesse lettere e numeri, maiuscole e minuscole, con * o + se ci sono). Non confondere il numero del giorno in alto con la sigla nel rettangolo.
Rispondi SOLO con JSON valido: {"giorni": [{"g": 1, "c": "<sigla>"}, {"g": 2, "c": "<sigla>"}, …]} con tutti i ${n} riquadri in ordine (in "g" il numero scritto sopra il riquadro); usa "" se il rettangolo è vuoto.`;
/* riquadri con le lettere A, B, C…: le sigle fatte di sole cifre (1, 2, 3) non si confondono con l'etichetta del riquadro */
const MOS_PROMPT_L = n => { const E = Array.from({ length: n }, (_, i) => String.fromCharCode(65 + i)); return `L'immagine è una griglia di ${n} riquadri. Sopra ogni riquadro c'è una LETTERA nera (${E.join(', ')}). Sotto la lettera, dentro il rettangolo, c'è una casella ritagliata da un foglio dei turni con una sigla: per esempio 1, 2, 3, 1a, 2a, 3a, 1al, 9a, 15.3al, 1L, 2L, 3P, 1P, R, RA, F, C, MRC, MC, M, CP, 104, Fv1, 1Point, 10Point, 09Fm, un orario come 23:00 o 9:00, oppure niente (casella vuota). Alcune sigle finiscono con * o + (cambio turno). Molte sigle sono un solo numero (1, 2 o 3): scrivilo così com'è.
Per OGNI lettera scrivi la sigla che vedi nel rettangolo sotto di essa, esattamente come è scritta (stesse lettere e numeri, maiuscole e minuscole).
Rispondi SOLO con JSON valido: {"giorni": [{"g": "A", "c": "<sigla>"}, {"g": "B", "c": "<sigla>"}, …]} con tutte le ${n} lettere in ordine; usa "" se il rettangolo è vuoto.`; };
async function leggiTurni(env, img, n, lista, lettere) {
  if (!/^data:image\/(jpeg|png|webp);base64,/.test(img) || img.length > 3500000) return { errore: 'foto non valida' };
  if (!(n >= 28 && n <= 31)) return { errore: 'numero di giorni non valido' };
  const L = Array.isArray(lista) ? lista.map(Number).filter(g => g >= 1 && g <= n).slice(0, 31) : null; // seconda lettura: solo i giorni rimasti senza sigla
  const r = await aiJSON(env, [{ role: 'user', content: [{ type: 'text', text: lettere ? MOS_PROMPT_L(L ? L.length : n) : MOS_PROMPT(L ? L.length : n, L) }, { type: 'image_url', image_url: { url: img } }] }], j => Array.isArray(j.giorni));
  if (r.errore) return r;
  if (lettere) { const D = L || Array.from({ length: n }, (_, i) => i + 1), out = [];
    r.giorni.forEach((x, p) => { const k = /^[A-Za-z]$/.test(String(x.g || '').trim()) ? String(x.g).trim().toUpperCase().charCodeAt(0) - 65 : p, g = D[k], c = String(x.c == null ? '' : x.c).trim().slice(0, 12); if (g && c && !out.some(z => z.g === g)) out.push({ g, c }); });
    return { giorni: out, modello: r.modello }; }
  return { giorni: r.giorni.map(x => ({ g: Math.round(+x.g), c: String(x.c == null ? '' : x.c).trim().slice(0, 12) })).filter(x => x.g >= 1 && x.g <= 31 && x.c && (!L || L.includes(x.g))), modello: r.modello };
}

/* busta paga (testo del PDF o foto) */
const BP_PROMPT = `Leggi questa BUSTA PAGA italiana (cedolino, CCNL autoferrotranvieri). Rispondi SOLO con un oggetto JSON, senza testo prima o dopo:
{"tipo":"busta","mese":10,"anno":2026,"mensilita":"ordinaria","aggiuntiva":"","aggiuntiva_importo":0,"netto":1423.50,"lordo":1890.00,"trattenute":466.50,"irpef":210.30,"contributi":173.60,"tfr":147.08,"azienda":"Nome azienda","saldi":{"ferie":{"anno_precedente":7.2,"maturato":19.18,"goduto":0,"residuo":26.38},"permessi":{"residuo":4.27},"exfest":{"residuo":15.18}},"voci":[{"descrizione":"LAVORO NOTTURNO","quantita":"27,00","base":"5,00000","importo":"135,00"}]}
- "mese" 1-12 e "anno" del periodo di retribuzione (non la data di stampa).
- "mensilita": "ordinaria", "tredicesima" o "quattordicesima" (se la busta è solo della 13ª/14ª).
- "aggiuntiva": se la busta del mese contiene ANCHE la 14ª o la 13ª pagata insieme, scrivi "quattordicesima" o "tredicesima", altrimenti "". "aggiuntiva_importo": l'importo lordo di quella voce. Non contare i ratei maturati/residui.
- "netto": il NETTO IN BUSTA / NETTO DA PAGARE. "lordo": il TOTALE COMPETENZE. "trattenute": il TOTALE TRATTENUTE.
- "tfr": la quota di TFR maturata nel mese, 0 se non c'è. "irpef": ritenuta IRPEF netta del mese. "contributi": contributi a carico del dipendente.
- "saldi": dal riquadro in fondo (FERIE, PERMESSI, R.O.L., EX FEST.) per ognuno anno precedente, maturato, goduto e residuo; ometti quelli che non ci sono.
- "voci": le righe del corpo della busta che hanno una quantità (ore o giorni). Copia i numeri come sono scritti, come stringhe, con TUTTI i decimali della colonna base. Includi almeno: lavoro ordinario, ind. turno ciclico, ind. di rischio, riposi, straordinario, lavoro notturno, lavoro festivo, indennità domenicale, assenze, permessi L.104, congedo straordinario, congedo parentale, ex festività.
Gli importi fuori da "voci" sono numeri con il punto decimale.
Il testo arriva riga per riga con le colonne separate da spazi; i TOTALI e il NETTO possono stare su una pagina successiva. Controlla che lordo − trattenute = netto: se non torna, rileggi.
Se invece è una Certificazione Unica rispondi {"tipo":"cu"}.`;
async function leggiBusta(env, img, testo) {
  testo = String(testo || '').slice(0, 25000).trim();
  if (!testo && (!/^data:image\/(jpeg|png|webp);base64,/.test(img) || img.length > 3000000)) return { errore: 'documento non valido' };
  const messages = testo ? [{ role: 'user', content: BP_PROMPT + '\n\nTESTO DEL DOCUMENTO:\n' + testo }] : [{ role: 'user', content: [{ type: 'text', text: BP_PROMPT }, { type: 'image_url', image_url: { url: img } }] }];
  const r = await aiJSON(env, messages, j => j.tipo === 'busta' || j.tipo === 'cu'); if (r.errore) return r; if (r.tipo === 'cu') return { tipo: 'cu' };
  const num = x => { const n = typeof x === 'number' ? x : parseFloat(String(x || '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.')); return isFinite(n) ? Math.round(n * 100) / 100 : 0; };
  return { tipo: 'busta', anno: Math.round(num(r.anno)) || 0, mese: Math.min(12, Math.max(0, Math.round(num(r.mese)))), mensilita: ['ordinaria', 'tredicesima', 'quattordicesima'].includes(r.mensilita) ? r.mensilita : 'ordinaria',
    aggiuntiva: ['tredicesima', 'quattordicesima'].includes(r.aggiuntiva) ? r.aggiuntiva : '', aggiuntiva_importo: num(r.aggiuntiva_importo), azienda: String(r.azienda || '').slice(0, 80),
    netto: num(r.netto), lordo: num(r.lordo), trattenute: num(r.trattenute), irpef: num(r.irpef), contributi: num(r.contributi), tfr: num(r.tfr),
    saldi: r.saldi && typeof r.saldi === 'object' ? r.saldi : null, voci: (Array.isArray(r.voci) ? r.voci : []).slice(0, 40).map(v => ({ descrizione: String(v.descrizione || '').slice(0, 60), quantita: String(v.quantita ?? ''), base: String(v.base ?? ''), importo: String(v.importo ?? '') })) };
}

let pidCache = '';
async function calendario(env, origin, code) {
  const key = await apiKey(env, origin);
  if (!pidCache) { const r = await env.ASSETS.fetch(new Request(origin + '/firebase-config.js')); const m = (await r.text()).match(/projectId\s*:\s*["']([^"']+)["']/); pidCache = m ? m[1] : ''; }
  if (!key || !pidCache) return new Response('Calendario non disponibile', { status: 503 });
  const r = await fetch(`https://firestore.googleapis.com/v1/projects/${pidCache}/databases/(default)/documents/cal/${code}?key=${key}`);
  const j = await r.json().catch(() => ({})), ics = j.fields && j.fields.ics && j.fields.ics.stringValue;
  if (!r.ok || !ics) return new Response('Calendario non trovato', { status: 404 });
  return new Response(ics, { headers: { 'content-type': 'text/calendar; charset=utf-8', 'content-disposition': 'inline; filename="turni.ics"', 'cache-control': 'public, max-age=900' } });
}

export default {
  async fetch(req, env) {
    const u = new URL(req.url);
    if (!u.pathname.startsWith('/api/')) return env.ASSETS.fetch(req);
    try {
      if (u.pathname === '/api/stato') return json({ ok: true, ai: !!env.AI });
      // calendario da abbonare (Google/Apple): l'app pubblica i turni in cal/{codice}; chi ha il link li legge, senza accesso
      const cm = u.pathname.match(/^\/api\/cal\/([A-Za-z0-9]{20,40})(?:\.ics)?$/);
      if (cm && req.method === 'GET') return await calendario(env, u.origin, cm[1]);
      if (req.method !== 'POST') return json({ errore: 'metodo' }, 405);
      const b = await req.json().catch(() => ({})), uid = await whoCalls(env, u.origin, b.idToken);
      if (!uid) return json({ errore: 'Accesso scaduto: esci e rientra' }, 401);
      if (u.pathname === '/api/turni') { const r = await leggiTurni(env, String(b.img || ''), Math.round(+b.mosaico) || 0, b.lista, !!b.lettere); return json(r, r.errore ? 422 : 200); }
      if (u.pathname === '/api/busta') { const r = await leggiBusta(env, String(b.img || ''), b.testo); return json(r, r.errore ? 422 : 200); }
      return json({ errore: 'non trovato' }, 404);
    } catch (e) { return json({ errore: e.message }, 500); }
  }
};
