'use strict';
/* Busta Chiara — turni, buste paga e controllo della busta sui turni (ASM Taormina).
   Ognuno entra con il proprio account: i dati stanno in Firestore sotto users/{uid}. */
const VER = '1.23.0';

/* ============ utilità ============ */
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad = n => String(n).padStart(2, '0');
const iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parse = s => { const [y, m, d] = String(s).split('-').map(Number); return new Date(y, (m || 1) - 1, d || 1); };
const today = () => iso(new Date());
const addDays = (s, n) => { const d = parse(s); d.setDate(d.getDate() + n); return iso(d); };
const ymAdd = (ym, n) => { const d = new Date(+ym.slice(0, 4), +ym.slice(5, 7) - 1 + n, 1); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`; };
const rid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
const MESI = ['Gennaio', 'Febbraio', 'Marzo', 'Aprile', 'Maggio', 'Giugno', 'Luglio', 'Agosto', 'Settembre', 'Ottobre', 'Novembre', 'Dicembre'];
const MESI3 = MESI.map(m => m.slice(0, 3));
const GG = ['Dom', 'Lun', 'Mar', 'Mer', 'Gio', 'Ven', 'Sab'];
const GGL = ['Domenica', 'Lunedì', 'Martedì', 'Mercoledì', 'Giovedì', 'Venerdì', 'Sabato'];
const fdate = s => { const d = parse(s); return `${d.getDate()} ${MESI3[d.getMonth()].toLowerCase()}`; };
const num = v => { const n = parseFloat(String(v ?? '').replace(/\s/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.')); return isFinite(n) ? n : 0; };
const f2 = v => (Math.round((+v || 0) * 100) / 100).toLocaleString('it-IT', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fq = v => (Math.round((+v || 0) * 100) / 100).toLocaleString('it-IT', { maximumFractionDigits: 2 });
const eur = v => '€\u00a0' + f2(v);
const eur0 = v => '€\u00a0' + Math.round(+v || 0).toLocaleString('it-IT');
function toast(m) { const t = $('#toast'); t.textContent = m; t.classList.add('on'); clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.remove('on'), 2600); }
const empty = (ic, t, s) => `<div class="empty"><i class="ti ${ic}"></i><b>${t}</b>${s}</div>`;
const ldS = src => new Promise((r, j) => { const s = document.createElement('script'); s.src = src; s.onload = r; s.onerror = j; document.head.appendChild(s); });

/* ============ stato e dati ============ */
const S = { turni: [], buste: [], config: {}, ui: (() => { try { const v = JSON.parse(localStorage.getItem('busta-vista') || 'null'); if (v && ['turni', 'buste', 'controllo', 'profilo'].includes(v.tab)) return { tab: v.tab, pgM: v.pgM, tMese: v.tMese, bpY: v.bpY }; } catch (e) { } return { tab: 'turni' }; })(), mode: 'demo', user: null, ready: false };
const COLLS = ['turni', 'buste', 'config'];
const cfg = () => { const { id, ...c } = S.config.impost || {}; return { legenda: {}, seg: {}, ign: [], dal: '', tfr: 'fondo', nomeFoglio: '', ...c }; };
/* data di assunzione: prima non si segnano turni e non si chiedono buste */
const assD = () => cfg().assunto || '', preAss = ds => !!assD() && ds < assD(), preAssM = ym => !!assD() && ym < assD().slice(0, 7);
/* sezioni riducibili (elenchi lunghi): lo stato resta sul dispositivo */
const RID = (() => { try { return JSON.parse(localStorage.getItem('busta-ridotti') || '{}'); } catch (e) { return {}; } })();
const sezR = (k, ic, tit, body, mt0, extra = '') => `<button class="sec${mt0 ? ' mt0' : ''} row" data-riduci="${k}" style="width:100%;text-align:left;gap:6px"><i class="ti ${ic}"></i><span class="sp">${tit}</span>${RID[k] ? `<span style="font-size:11px;font-weight:800;color:var(--ink3);text-transform:none;letter-spacing:0">${extra || 'mostra'}</span>` : ''}<i class="ti ti-chevron-${RID[k] ? 'down' : 'up'}" style="font-size:18px;margin:0;color:var(--ink3)"></i></button>${RID[k] ? '' : body}`;
// aggiorno subito anche la copia locale: due salvataggi di fila (es. assunzione e TFR) non si cancellano a vicenda in attesa del cloud
const cfgSet = p => { const v = { ...cfg(), ...p }; S.config.impost = { ...(S.config.impost || {}), ...v, id: 'impost' }; return DB.set('config', 'impost', v); };

const Local = {
  data: {}, ls: {},
  init() { try { this.data = JSON.parse(localStorage.getItem('busta-prova') || '{}') || {}; } catch (e) { this.data = {}; } },
  save() { try { localStorage.setItem('busta-prova', JSON.stringify(this.data)); } catch (e) { toast('Memoria del telefono piena'); } },
  col(c) { return this.data[c] || (this.data[c] = {}); },
  list(c) { return Object.entries(this.col(c)).map(([id, v]) => ({ id, ...v })); },
  emit(c) { (this.ls[c] || []).forEach(f => f(this.list(c))); },
  sub(c, f) { (this.ls[c] || (this.ls[c] = [])).push(f); f(this.list(c)); },
  async add(c, o) { const id = rid(); this.col(c)[id] = JSON.parse(JSON.stringify(o)); this.save(); this.emit(c); return id; },
  async set(c, id, o) { this.col(c)[id] = JSON.parse(JSON.stringify(o)); this.save(); this.emit(c); },
  async upd(c, id, p) { this.col(c)[id] = { ...(this.col(c)[id] || {}), ...JSON.parse(JSON.stringify(p)) }; this.save(); this.emit(c); },
  async del(c, id) { delete this.col(c)[id]; this.save(); this.emit(c); },
  async get(c, id) { return this.col(c)[id] || null; },
  async all(c) { return this.list(c); }
};
const clean = o => JSON.parse(JSON.stringify(o)); // Firestore non accetta undefined
const Cloud = {
  ref: null,
  c(c) { return this.ref.collection(c); },
  sub(c, f) { return this.c(c).onSnapshot(q => f(q.docs.map(d => ({ id: d.id, ...d.data() }))), e => { console.warn(c, e); if (e.code === 'permission-denied') toast('Accesso ai dati negato'); }); },
  add(c, o) { const r = this.c(c).doc(); r.set(clean(o)).catch(e => toast('Non salvato: ' + e.code)); return Promise.resolve(r.id); },
  set(c, id, o) { const { id: _x, ...d } = o; this.c(c).doc(id).set(clean(d)).catch(e => toast('Non salvato: ' + e.code)); return Promise.resolve(); },
  upd(c, id, p) { this.c(c).doc(id).set(clean(p), { merge: true }).catch(e => toast('Non salvato: ' + e.code)); return Promise.resolve(); },
  del(c, id) { this.c(c).doc(id).delete().catch(e => toast('Non eliminato: ' + e.code)); return Promise.resolve(); },
  async get(c, id) { const d = await this.c(c).doc(id).get(); return d.exists ? d.data() : null; },
  async all(c) { const q = await this.c(c).get(); return q.docs.map(d => ({ id: d.id, ...d.data() })); }
};
let DB = Local;
function startSubs() {
  COLLS.forEach(c => DB.sub(c, list => { if (c === 'config') { S.config = {}; list.forEach(d => S.config[d.id] = d); modoApplica(); guidaPrimaVolta(); } else S[c] = list; schedule(); }));
}
async function apiCall(path, body) {
  if (S.mode !== 'cloud' || !firebase.auth().currentUser) throw new Error('Serve la versione online (con l\'accesso)');
  const idToken = await firebase.auth().currentUser.getIdToken();
  const r = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ idToken, ...body }) });
  const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.errore || ('errore ' + r.status)); return j;
}

/* ============ festivi e turni ============ */
function pasqua(y) { const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451), mo = Math.floor((h + l - 7 * m + 114) / 31), da = ((h + l - 7 * m + 114) % 31) + 1; return `${y}-${pad(mo)}-${pad(da)}`; }
const FEST = { '01-01': 'Capodanno', '01-06': 'Epifania', '04-25': 'Liberazione', '05-01': 'Festa del lavoro', '06-02': 'Festa della Repubblica', '07-09': 'San Pancrazio (patrono)', '08-15': 'Ferragosto', '11-01': 'Ognissanti', '12-08': 'Immacolata', '12-25': 'Natale', '12-26': 'Santo Stefano' };
function festivo(ds) { const y = +ds.slice(0, 4), md = ds.slice(5); if (FEST[md]) return FEST[md]; if (md === '10-04' && y >= 2026) return 'San Francesco'; const pq = pasqua(y); if (ds === pq) return 'Pasqua'; if (ds === addDays(pq, 1)) return 'Pasquetta'; return ''; }
const parseRanges = t0 => String(t0 || '').split(/[,;]/).map(x => x.trim().replace(/\./g, ':')).map(x => x.match(/^(\d{1,2})(?::(\d{2}))?\s*[-–]\s*(\d{1,2})(?::(\d{2}))?$/)).filter(Boolean).map(r => `${pad(+r[1])}:${r[2] || '00'}–${pad(+r[3])}:${r[4] || '00'}`);
const TT = { turno: ['Turno', 'ti-briefcase', 'pri'], riposo: ['Riposo', 'ti-home', 'green'], ferie: ['Ferie', 'ti-beach', 'teal'], malattia: ['Malattia', 'ti-first-aid-kit', 'red'], permesso: ['Permesso', 'ti-clock-pause', 'pink'], fuori: ['Non in servizio', 'ti-player-pause', 'grigio'] }; // fuori: contratto fermo (es. part-time verticale), non conta e non manca
const turnoRec = ds => S.turni.find(x => x.data === ds) || null;
function turnoDi(ds) { const r = turnoRec(ds); if (!r) return null; const tipo = r.tipo || 'turno'; return { tipo, ore: parseRanges(r.ore), note: r.note || '', sigla: r.sigla || '', mr: tipo === 'turno' && !!r.mr, str: tipo === 'turno' || tipo === 'riposo' ? strOre(r.str) || 0 : 0, id: r.id }; }
const fascia = x => { const h = +((x.ore[0] || '').slice(0, 2)); return isNaN(h) || !x.ore.length ? ['var(--pri-l)', 'var(--pri-d)'] : h < 11 ? ['var(--amber-l)', 'var(--amber-d)'] : h < 17 ? ['var(--blue-l)', 'var(--blue-d)'] : ['var(--purple-l)', 'var(--purple-d)']; };
const tCol = x => x.tipo === 'turno' ? fascia(x) : x.tipo === 'fuori' ? ['var(--line)', 'var(--ink3)'] : [`var(--${TT[x.tipo][2]}-l)`, `var(--${TT[x.tipo][2]}-d)`];
const turnoTxt = x => !x ? '' : x.tipo === 'turno' ? (x.mr ? 'Mancato riposo · ' : '') + (x.ore.join(' · ') || 'Turno (orario da scegliere)') : TT[x.tipo][0] + (x.note ? ' · ' + x.note : '');
/* sigle del foglio "Turni Personale Cassa e Park" */
const TF_LEG = { '1p': '07:00-13:30', '1l': '07:00-13:30', '2p': '13:00-19:30', '2l': '13:00-19:30', '3p': '19:00-01:30', '3l': '19:00-01:30', '1a': '07:30-14:00', '1al': '07:30-14:00', '2a': '13:30-20:00', '2al': '13:30-20:00', '3a': '19:00-01:30', '3al': '19:00-01:30', '09a': '09:00-15:30', '9a': '09:00-15:30', '09al': '09:00-15:30', '9al': '09:00-15:30', '15.3a': '15:30-22:00', '15.3al': '15:30-22:00', fv1: '07:45-14:15', fv2: '14:00-20:30', fm1: '07:45-14:15', fm2: '14:00-20:30', '1': '07:30-14:00', '2': '14:00-20:30', '3': '18:30-01:00', '1point': '07:30-14:00', '2point': '13:30-20:00', '10point': '10:00-16:30' };
const tfNorm = c => String(c || '').toLowerCase().replace(/\s+/g, '').replace(/,/g, '.').replace(/[*+]+$/, ''); // * e + = cambio turno
function tfCodice(c) { const r = tfCodice0(c), k = tfNorm(c); if (k === 'mc' || k === 'mrc') { r.mr = true; if (r.tipo !== 'turno') { r.tipo = 'turno'; r.ignota = !r.ore; } } return r; } // MC e MRC = mancato riposo (giorno lavorato)
function tfCodice0(c) { // sigla → {tipo, ore, note}
  const k = tfNorm(c), my = cfg().legenda, mine = Object.entries(my).find(([s0]) => tfNorm(s0) === k);
  if (mine) return mine[1].ore ? { tipo: 'turno', ore: mine[1].ore, note: mine[1].note || '' } : { tipo: mine[1].tipo || 'riposo', ore: '', note: mine[1].note || '' };
  if (/^(r|rip|riposo)$/.test(k)) return { tipo: 'riposo', ore: '', note: '' };
  if (k === 'ra') return { tipo: 'riposo', ore: '', note: 'Riposo aggiuntivo' };
  if (/^(f|fer|ferie)$/.test(k)) return { tipo: 'ferie', ore: '', note: '' };
  if (k === '104') return { tipo: 'permesso', ore: '', note: '104' };
  if (k === 'cp') return { tipo: 'permesso', ore: '', note: 'Congedo parentale' };
  if (k === 'cs') return { tipo: 'permesso', ore: '', note: 'Congedo straordinario' };
  if (/^(m|mal|malattia)$/.test(k)) return { tipo: 'malattia', ore: '', note: '' };
  if (/^(c|corso)$/.test(k)) return { tipo: 'turno', ore: '07:30-14:00', note: 'Corso' };
  if (k === 'mrc') return { tipo: 'turno', ore: '07:30-14:00', note: 'Mancato riposo per corso' };
  if (/^(p|perm|permesso)$/.test(k)) return { tipo: 'permesso', ore: '', note: '' };
  const hh = !TF_LEG[k] && k.match(/^(\d{1,2})[:.](\d{2})(a|al|p|l|fm|fv)?$/); // sigla a orario: 23:00 = 23:00–05:30 (i turni durano 6 ore e mezza)
  if (hh && +hh[1] < 24 && +hh[2] < 60) { const e = (+hh[1] * 60 + +hh[2] + 390) % 1440; return { tipo: 'turno', ore: `${pad(+hh[1])}:${hh[2]}-${pad(Math.floor(e / 60))}:${pad(e % 60)}`, note: '' }; }
  const ore = TF_LEG[k] || ''; return { tipo: 'turno', ore, note: '', ignota: !ore };
}

/* ============ rendering ============ */
let rq = 0;
function schedule() { if (!rq) rq = requestAnimationFrame(() => { rq = 0; render(); }); }
const TABS = [['turni', 'Turni', 'ti-calendar-time'], ['buste', 'Buste paga', 'ti-file-dollar'], ['controllo', 'Controllo', 'ti-scale'], ['profilo', 'Profilo', 'ti-user-circle']];
const hdr = (t, s, ic) => `<div class="hd"><div class="hic"><i class="ti ${ic}"></i></div><div class="sp"><h1>${t}</h1><p class="sub">${s}</p></div><button class="ib" data-guida="${GUIDA_TAB[S.ui.tab] || 0}" aria-label="Come funziona" title="Come funziona" style="background:var(--pri-l);color:var(--pri-d)"><i class="ti ti-help"></i></button></div>`;
function render() {
  if (!S.ready) return;
  calPubblica();
  if (navLast && navLast.tab !== S.ui.tab && !navPop) { navStack.push(navLast); if (navStack.length > 30) navStack.shift(); arma(); } navPop = false; navLast = { tab: S.ui.tab, pgM: S.ui.pgM, tMese: S.ui.tMese }; try { localStorage.setItem('busta-vista', JSON.stringify({ tab: S.ui.tab, pgM: S.ui.pgM, tMese: S.ui.tMese, bpY: S.ui.bpY })); } catch (e) { } // dopo un aggiornamento della pagina si riparte da qui
  const tab = S.ui.tab, ap = apertiCount(), tc = tmDaChiudere().length;
  $('#nav').style.display = ''; document.body.classList.remove('nonav');
  $('#nav').innerHTML = `<div><span class="brand"><span class="logo"><i class="ti ti-file-dollar"></i></span><b>Busta Chiara</b></span>${TABS.map(([k, l, ic]) => `<button data-tab="${k}" class="${k === tab ? 'on' : ''}"><i class="ti ${ic}"></i>${l}${k === 'controllo' && ap ? `<em>${ap}</em>` : k === 'turni' && tc ? `<em>${tc}</em>` : ''}</button>`).join('')}</div>`;
  const y = window.scrollY;
  $('#app').innerHTML = (SCREENS[tab] || SCREENS.turni)() + `<p class="small" style="text-align:center;margin-top:18px;opacity:.7">Busta Chiara ${VER}${S.mode === 'demo' ? ' · modalità prova: i dati restano su questo telefono' : ''}</p>`;
  if (render.keep) window.scrollTo(0, y); render.keep = true;
}
const SCREENS = {};

/* ---------- TURNI ---------- */
/* straordinario scritto come viene: 2:53 · 2h53 · 2 ore 53 minuti · 45 min · 0,5 → ore con due decimali (null = non si capisce) */
const strOre = v => { if (typeof v === 'number') return isFinite(v) ? Math.round(v * 100) / 100 : 0; const t0 = String(v ?? '').toLowerCase().trim(); if (!t0) return 0; const r2 = h => Math.round(h * 100) / 100; let r;
  if ((r = t0.match(/^(\d{1,2})\s*(?::|h|ore|ora|e)\s*(?:e\s*)?(\d{1,2})\s*(?:m|min|minuti|minuto|')?\.?$/))) return +r[2] < 60 ? r2(+r[1] + +r[2] / 60) : null;
  if ((r = t0.match(/^(\d{1,3})\s*(?:m|min|minuti|minuto|')\.?$/))) return r2(+r[1] / 60);
  if ((r = t0.match(/^(\d{1,2}(?:[.,]\d+)?)\s*(?:h|ore|ora)?$/))) { const h = parseFloat(r[1].replace(',', '.')); return h <= 24 ? r2(h) : null; } return null; };
const strHM = h => { const mi = Math.round((+h || 0) * 60); return mi ? `${Math.floor(mi / 60)}:${pad(mi % 60)}` : ''; }; // 2,88 → 2:53
const strTxt = h => { const mi = Math.round((+h || 0) * 60), o = Math.floor(mi / 60), r = mi % 60; return o ? `${o} h${r ? ' ' + r + ' min' : ''}` : `${r} min`; }; // 2,88 → 2 h 53 min
const hm = s0 => { const m = String(s0).match(/(\d{1,2})[:.](\d{2})/); return m ? +m[1] * 60 + +m[2] : 0; };

/* ---------- archivio mensile: foglio originale, mese chiuso (bloccato), riapertura ---------- */
const tmDoc = ym => ((S.config.mesi || {})[ym]) || {};
const tmChiuso = ds => !!tmDoc(String(ds || '').slice(0, 7)).ok;
const tmSet = (ym, p) => DB.upd('config', 'mesi', { [ym]: { ...tmDoc(ym), ...p } });
const tmNome = ym => `${MESI[+ym.slice(5) - 1].toLowerCase()} ${ym.slice(0, 4)}`;
const tmNomeU = ym => tmNome(ym)[0].toUpperCase() + tmNome(ym).slice(1);
const tmFine = ym => { const [y, mo] = ym.split('-').map(Number); return `${ym}-${pad(new Date(y, mo, 0).getDate())}`; };
const tmHa = ym => S.turni.some(x => (x.data || '').startsWith(ym));
const tmFuori = ym => { const n = +tmFine(ym).slice(8); for (let g = 1; g <= n; g++) { const r = turnoRec(`${ym}-${pad(g)}`); if (!r || r.tipo !== 'fuori') return false; } return true; };
const tmMancano = ym => { const n = +tmFine(ym).slice(8), L = []; for (let g = 1; g <= n; g++) if (!turnoRec(`${ym}-${pad(g)}`) && !preAss(`${ym}-${pad(g)}`)) L.push(g); return L; };
const tmDaChiudere = (t = today()) => { // il mese appena finito (dall'ultimo giorno in poi), finché non lo confermi
  const c = t.slice(0, 7), p = ymAdd(c, -1), M = t === tmFine(c) ? [p, c] : [p]; return M.filter(ym => tmHa(ym) && !tmDoc(ym).ok && (tmDoc(ym).dopo || '') <= t); };
const tmChiusi = () => Object.keys(S.config.mesi || {}).filter(k => /^\d{4}-\d{2}$/.test(k) && tmDoc(k).ok).sort().reverse();
/* avvisi in cima alla home: differenze da far presente, buste da caricare, mesi finiti da chiudere. Toccandoli si va al mese in Controllo */
function avvisi() { const t = today(), cur = t.slice(0, 7), A = [];
  pgMesi().forEach(ym => { const D = pgDiff(ym), st = pgSt(ym); if (D && D.K.length && st.st === 'da') A.push({ ym, o: 0, ic: 'ti-alert-triangle', c: 'red', t: `Busta di ${tmNome(ym)}: qualcosa non torna`, s: `${D.K.map(x => x.l.toLowerCase()).join(', ')}${D.tot > 0 ? ` · ti mancano ${eur(D.tot)}` : ''} · da far presente`, go: ym }); });
  [ymAdd(cur, -2), ymAdd(cur, -1)].forEach(ym => { if (t > tmFine(ym) && !preAssM(ym) && tmHa(ym) && !bpMese(ym) && !pgOff(ym)) A.push({ ym, o: 1, ic: 'ti-mail-dollar', c: 'amber', t: `È arrivata la busta di ${tmNome(ym)}?`, s: 'Caricala per controllarla con i turni', up: ym }); });
  [...new Set(S.turni.map(x => (x.data || '').slice(0, 7)))].filter(ym => /^\d{4}-\d{2}$/.test(ym) && ym >= ymAdd(cur, -12) && t >= tmFine(ym) && !tmDoc(ym).ok).sort().reverse().forEach(ym => { const D = bpMese(ym) && !pgOff(ym) ? pgDiff(ym) : null, ok = D && !D.K.length, M = tmMancano(ym).length;
    A.push({ ym, o: 2, ic: ok ? 'ti-circle-check' : 'ti-lock-open', c: ok ? 'green' : 'pri', t: `Chiudi il mese di ${tmNome(ym)}`, s: M ? `mancano ${M} ${M === 1 ? 'giorno' : 'giorni'} nei turni` : ok ? 'la busta torna con i turni: puoi chiuderlo' : 'controlla i turni e chiudilo, poi restano bloccati', go: ym }); });
  if (cfg().setup && !cfg().assunto) A.push({ ym: '', o: 3, ic: 'ti-briefcase', c: 'pri', t: 'Inserisci la data di assunzione', s: 'Così prima di quella data il calendario resta spento', a: 'assForm' });
  return A.sort((a, b) => a.o - b.o || (a.ym < b.ym ? 1 : -1)); }
function tmHome() { const A = avvisi(); if (!A.length) return '';
  return `<div class="card" style="padding:12px 14px"><button class="row" data-riduci="avvisi" style="width:100%;text-align:left;gap:8px;margin-bottom:4px"><i class="ti ti-bell-ringing" style="font-size:20px;color:var(--pri)"></i><b class="sp">${A.length === 1 ? 'Una cosa da fare' : `${A.length} cose da fare`}</b>${RID.avvisi ? '<span class="small" style="font-weight:800">mostra</span>' : ''}<i class="ti ti-chevron-${RID.avvisi ? 'down' : 'up'}" style="color:var(--ink3)"></i></button>
    ${RID.avvisi ? '' : A.map(a => `<button class="row" ${a.a ? `data-a="${a.a}"` : a.up ? `data-bpup="${a.up}"` : `data-avgo="${a.go}"`} style="width:100%;text-align:left;gap:10px;padding:10px;margin-top:6px;border-radius:14px;background:var(--${a.c}-l);color:var(--${a.c}-d)"><i class="ti ${a.ic}" style="font-size:24px"></i><span class="sp"><b style="font-size:14.5px">${a.t}</b><span class="small" style="display:block;color:inherit">${a.s}</span></span><i class="ti ${a.up ? 'ti-upload' : 'ti-chevron-right'}"></i></button>`).join('')}</div>`; }
function tmCard(ym) { const D = tmDoc(ym), F = D.foglio && D.foglio.id ? D.foglio : null, fin = today() >= tmFine(ym); if (!tmHa(ym) && !F) return '';
  return `<div class="card"><div class="row" style="gap:10px;margin-bottom:4px"><span class="ib" style="background:var(--${D.ok ? 'green' : 'pri'}-l);color:var(--${D.ok ? 'green' : 'pri'}-d)"><i class="ti ${D.ok ? 'ti-lock' : 'ti-lock-open'}"></i></span><span class="sp"><b>${D.ok ? 'Mese chiuso' : fin ? 'Mese da chiudere' : 'Mese in corso'}</b><span class="small" style="display:block">${D.ok ? `Confermato il ${fdate(D.ok)}: i turni non si modificano` : fin ? 'Controlla i turni e confermali: poi restano bloccati' : `Potrai chiuderlo dal ${fdate(tmFine(ym))}`}</span></span></div>
    ${D.ok ? `<button class="li" data-tmscheda="${ym}" style="width:100%;text-align:left;gap:10px;color:var(--pri-d)"><i class="ti ti-folder" style="font-size:20px"></i><b class="sp">Scheda del mese</b><i class="ti ti-chevron-right"></i></button>` : ''}
    ${F ? `<button class="li" data-tmfoglio="${ym}" style="width:100%;text-align:left;gap:10px"><i class="ti ti-photo" style="font-size:20px;color:var(--pri)"></i><span class="sp"><b>Foglio originale</b><span class="small" style="display:block">caricato il ${fdate(F.d)}</span></span><i class="ti ti-chevron-right" style="color:var(--ink3)"></i></button>` : ''}
    ${F && !D.ok ? `<button class="li" data-tmrileggi="${ym}" style="width:100%;text-align:left;gap:10px;color:var(--pri-d)"><i class="ti ti-scan" style="font-size:20px"></i><b class="sp">Rileggi il foglio allegato</b></button>` : ''}
    ${D.ok ? '' : `<button class="li" data-tmallega="${ym}" style="width:100%;text-align:left;gap:10px;color:var(--pri-d)"><i class="ti ti-paperclip" style="font-size:20px"></i><b class="sp">${F ? 'Sostituisci il foglio' : 'Allega il foglio originale'}</b></button>`}
    ${D.ok ? `<button class="li" data-tmapri="${ym}" style="width:100%;text-align:left;gap:10px;color:var(--ink2)"><i class="ti ti-lock-open" style="font-size:20px"></i><span class="sp">Riapri per modificare</span></button>` : fin ? `<button class="btn" data-tmchiudi="${ym}" style="margin-top:8px"><i class="ti ti-calendar-check"></i>Controlla e chiudi il mese</button>` : ''}</div>`; }
const tRiga = (ds, x) => { const sg = x && (x.sigla || x.note); return x ? (x.tipo === 'turno' ? `${x.mr ? 'Mancato riposo · ' : ''}${sg ? sg + ' · ' : ''}${x.ore.join(' ')}${x.str ? ` · +${strHM(x.str)} straord.` : ''}` : turnoTxt(x) + (x.sigla ? ` · ${x.sigla}` : '') + (x.str ? ` · +${strHM(x.str)} straord.` : '')) : 'manca'; };
function tmRighe(ym) { return giorniLista(ym); }
function tmChiudi(ym) { const R = pgCalc(ym), M = tmMancano(ym), D = tmDoc(ym);
  sheet(`<div class="row" style="margin-bottom:6px"><h2 class="sp">I turni di ${tmNome(ym)} sono questi?</h2><button class="ib" data-a="sheetClose" aria-label="Chiudi"><i class="ti ti-x"></i></button></div>
    <p class="small" style="margin:0 2px 10px">${R.gg} giorni lavorati · ${R.rip} riposi${R.fer ? ` · ${R.fer} ferie` : ''} · ${R.dom} domeniche · ${R.fest} festivi · ${fq(R.not)} ore di notturno${R.str ? ` · ${strHM(R.str)} di straordinario` : ''}${R.p104 ? ` · ${R.p104} giorni di 104` : ''}${R.cstr ? ` · ${R.cstr} di congedo straordinario` : ''}${R.cpar ? ` · ${R.cpar} di congedo parentale` : ''}</p>
    ${M.length ? `<div class="card row" style="gap:8px;background:var(--red-l);color:var(--red-d);font-size:13.5px"><i class="ti ti-alert-triangle" style="font-size:19px"></i><span class="sp">${M.length === 1 ? 'Manca il giorno' : 'Mancano i giorni'} ${M.join(', ')}: caricali prima di chiudere.</span></div>` : ''}
    <div class="card" style="padding:8px 10px;max-height:46vh;overflow:auto">${tmRighe(ym)}</div>
    ${D.foglio && D.foglio.id ? `<div class="gr2" style="margin-bottom:8px"><button class="btn ghost" data-tmfoglio="${ym}" style="margin:0"><i class="ti ti-photo"></i>Vedi il foglio</button><button class="btn ghost" data-tmrileggi="${ym}" style="margin:0"><i class="ti ti-scan"></i>Rileggilo</button></div>` : '<p class="small" style="margin:0 2px 8px">Il foglio originale non è allegato: caricando la foto aggiornata si allega da solo.</p>'}
    <button class="btn" data-tmok="${ym}" style="background:var(--green)"><i class="ti ti-lock"></i>${M.length ? 'Chiudi lo stesso' : 'Sì, chiudi il mese'}</button>
    <button class="btn ghost" data-a="turniFoto" style="margin-top:8px"><i class="ti ti-camera"></i>No, carico il foglio aggiornato</button>
    <button class="btn ghost" data-tmcal="${ym}" style="margin-top:8px"><i class="ti ti-pencil"></i>Correggo un giorno a mano</button>`); }
async function tmImg(file) { // il foglio deve restare leggibile: se è già leggero lo tengo com'è, altrimenti lo riduco poco per volta
  const rd = b => new Promise((r, j) => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.onerror = j; fr.readAsDataURL(b); }); if (/^image\/(jpeg|png|webp)$/.test(file.type) && file.size < 640000) return rd(file);
  const u = URL.createObjectURL(file), im = await new Promise((r, j) => { const i = new Image(); i.onload = () => r(i); i.onerror = () => j(new Error('Non riesco ad aprire questa foto')); i.src = u; }); let mx = 2600, q = .82, out = '';
  for (let k = 0; k < 9; k++) { const sc = Math.min(1, mx / Math.max(im.naturalWidth, im.naturalHeight)), c = document.createElement('canvas'); c.width = Math.round(im.naturalWidth * sc); c.height = Math.round(im.naturalHeight * sc); const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(im, 0, 0, c.width, c.height); out = c.toDataURL('image/jpeg', q); if (out.length < 880000) break; if (q > .6) q -= .1; else mx = Math.round(mx * .85); }
  URL.revokeObjectURL(u); return out; }
async function tmAllega(ym, file) { try { const data = await tmImg(file), old = (tmDoc(ym).foglio || {}).id, type = data.slice(5, data.indexOf(';')), id = await DB.add('files', { data, type, nome: `Foglio turni ${tmNome(ym)}`, mese: ym, t: Date.now() });
  await tmSet(ym, { foglio: { id, d: today() } }); if (old && old !== id) DB.del('files', old); return true; } catch (e) { toast('Foglio non allegato: ' + (e.message || 'errore')); return false; } }
async function tmRileggi(ym) { const F = tmDoc(ym).foglio; if (!F || !F.id) return; const nome = cfg().nomeFoglio; if (!nome) { turniFoto(); toast('Scrivi prima come sei scritto nel foglio'); return; }
  toast('Apro il foglio allegato…'); try { const f = await DB.get('files', F.id); if (!f || !f.data) throw new Error('foglio non trovato'); const bl = await (await fetch(f.data)).blob(); tfApri(new File([bl], 'foglio.jpg', { type: bl.type || 'image/jpeg' }), nome, ym); } catch (e) { toast('Non riesco a rileggerlo: ' + e.message); } }
async function tmFoglio(ym) { const F = tmDoc(ym).foglio; if (!F || !F.id) return; const f = await DB.get('files', F.id).catch(() => null); if (!f || !f.data) { toast('Foglio non trovato'); return; }
  const b = await (await fetch(f.data)).blob(), u = URL.createObjectURL(b), ext = /png/.test(f.type) ? 'png' : /webp/.test(f.type) ? 'webp' : 'jpg';
  const o = document.createElement('div'); o.className = 'ovl'; o.innerHTML = `<div class="row" style="padding:10px"><span class="sp" style="color:#fff;font-weight:800">Foglio di ${tmNome(ym)}<span style="display:block;font-size:12px;opacity:.75;font-weight:600">caricato il ${fdate(F.d)} · sul telefono scorri di lato</span></span><a class="ib" href="${u}" download="Turni ${ym}.${ext}" aria-label="Scarica"><i class="ti ti-download"></i></a><button class="ib" data-ovclose="1" aria-label="Chiudi"><i class="ti ti-x"></i></button></div><div style="flex:1;overflow:auto;padding:10px"><img src="${u}" alt="Foglio dei turni di ${tmNome(ym)}" style="width:max(100%, 1000px);max-width:none;display:block;border-radius:10px"></div>`; document.body.appendChild(o); }
/* scheda unica del mese: foglio, turni della mia riga, conteggio, busta paga con il confronto */
function tmScheda(ym) { const D = tmDoc(ym), F = D.foglio && D.foglio.id, R = pgCalc(ym), B = bpMese(ym), V = (B && B.voci) || [], Dd = !pgOff(ym) && V.length ? pgDiff(ym) : null, st = pgSt(ym);
  sheet(`<div class="row" style="margin-bottom:10px"><span class="ib" style="background:var(--green-l);color:var(--green-d)"><i class="ti ti-folder"></i></span><h2 class="sp">${tmNomeU(ym)}</h2><button class="ib" data-a="sheetClose" aria-label="Chiudi"><i class="ti ti-x"></i></button></div>
    <p class="small" style="margin:-4px 2px 12px">${D.ok ? `<i class="ti ti-lock"></i> Mese chiuso il ${fdate(D.ok)}` : 'Mese aperto'}</p>
    <div class="sec" style="margin-top:4px"><i class="ti ti-photo"></i>Foglio originale</div>
    ${F ? `<button class="card" data-tmfoglio="${ym}" style="width:100%;padding:0;overflow:hidden;display:block;text-align:left"><div id="tmThumb" style="height:120px;background:var(--line) center/cover no-repeat"></div><div class="row" style="padding:10px 14px"><b class="sp">Apri il foglio</b><span class="small">caricato il ${fdate(D.foglio.d)}</span></div></button>` : `<div class="card small">Nessun foglio allegato.</div>`}
    <div class="sec"><i class="ti ti-calculator"></i>Conteggio</div>
    <div class="kpis">${[['ti-briefcase', R.gg, 'giorni lavorati', 'pri'], ['ti-home', R.rip, 'riposi', 'green'], ['ti-sun', R.dom, 'domeniche', 'amber'], ['ti-confetti', R.fest, 'festivi', 'red'], ['ti-moon', fq(R.not), 'ore notturno', 'purple'], ['ti-clock-plus', strHM(R.str) || '0', 'straordinario', 'blue']].map(([ic, v, l, c]) => `<div class="kpi"><i class="ti ${ic}" style="color:var(--${c})"></i><b>${v}</b><span>${l}</span></div>`).join('')}</div>
    <details open><summary class="sec" style="cursor:pointer;list-style:none"><i class="ti ti-list-details"></i><span class="sp">I turni della mia riga</span><span class="small" style="text-transform:none;letter-spacing:0">tocca per ridurre</span></summary><div class="card" style="padding:8px 10px">${tmRighe(ym)}</div></details>
    <div class="sec"><i class="ti ti-file-dollar"></i>Busta paga</div>
    ${B ? `<button class="card row" data-bp="${B.id}" style="width:100%;text-align:left"><span class="mbtn" style="background:var(--pri-l);color:var(--pri-d)">${MESI3[+ym.slice(5) - 1]}<small>${ym.slice(0, 4)}</small></span><span class="sp"><b>Netto ${num(B.netto) ? eur(B.netto) : '—'}</b><span class="small" style="display:block">${num(B.lordo) ? 'Lordo ' + eur(B.lordo) : ''}${B.file ? ' · file salvato' : ''}</span></span><i class="ti ti-chevron-right" style="color:var(--ink3)"></i></button>
      ${Dd ? `<div class="card" style="padding:8px 10px">${pgRows(ym)}</div>${Dd.K.length ? `<div class="card row" style="gap:8px;background:${PG_ST[st.st][1]};color:${PG_ST[st.st][2]}"><i class="ti ${PG_ST[st.st][3]}" style="font-size:22px"></i><span class="sp"><b>${PG_ST[st.st][0]}</b>${st.note ? `<span class="small" style="display:block;color:inherit">${esc(st.note)}</span>` : ''}</span><button class="pl" data-pggo="${ym}" style="background:var(--card);color:inherit">Cambia</button></div>` : ''}` : V.length ? '' : `<div class="card small">Le voci della busta non sono ancora lette: apri la busta e tocca Rileggi.</div>`}`
      : `<div class="card" style="text-align:center"><p class="small" style="margin:2px 0 10px">La busta di ${MESI[+ym.slice(5) - 1].toLowerCase()} non è ancora caricata.</p><button class="btn" data-bpup="${ym}" style="margin:0"><i class="ti ti-upload"></i>Carica la busta</button></div>`}
    ${D.ok ? `<button class="btn ghost" data-tmapri="${ym}"><i class="ti ti-lock-open"></i>Riapri il mese per modificare</button>` : ''}`);
  if (F) DB.get('files', D.foglio.id).then(f => { const e = $('#tmThumb'); if (e && f && f.data) e.style.backgroundImage = `url("${f.data}")`; }).catch(() => {}); }

/* ---------- che turno avevo il… ---------- */
function tgHtml(ds) { const x = turnoDi(ds), ym = ds.slice(0, 7), D = tmDoc(ym), h = `<b style="font-size:18px;display:block">${GGL[parse(ds).getDay()]} ${fdate(ds)} ${ds.slice(0, 4)}</b>`, fe = festivo(ds);
  if (!x) return `<div class="card">${h}<p class="small" style="margin:6px 0 0">Per questo giorno non c'è niente segnato.${fe ? ` Era festivo: ${esc(fe)}.` : ''}</p></div><button class="btn ghost" data-tday="${ds}"><i class="ti ti-plus"></i>Segna questo giorno</button>`;
  const r = pgCalc(ym).giorni.find(z => z.ds === ds) || {}, c = tCol(x), riga = (ic, t) => `<div class="row" style="gap:8px;font-size:14.5px;padding:5px 0;border-top:1px solid var(--line)"><i class="ti ${ic}" style="color:var(--pri);font-size:19px"></i><span class="sp">${t}</span></div>`;
  return `<div class="card">${h}<div style="margin:10px 0;border-radius:16px;padding:12px 14px;background:${c[0]};color:${c[1]}"><div style="font-size:22px;font-weight:900;line-height:1.15">${x.tipo === 'turno' ? esc(x.ore.join(' · ') || 'Turno') : TT[x.tipo][0]}</div><div style="font-size:13px;font-weight:800;opacity:.85">${esc([x.sigla && 'Sigla ' + x.sigla, x.note].filter(Boolean).join(' · ') || (x.tipo === 'turno' ? 'Turno' : ''))}</div></div>
    ${x.mr ? riga('ti-home-cog', '<b>Mancato riposo</b>: giorno di riposo lavorato') : ''}${x.tipo === 'turno' && parse(ds).getDay() === 0 ? riga('ti-sun', 'Domenica lavorata') : ''}${fe ? riga('ti-confetti', `Festivo: <b>${esc(fe)}</b>${x.tipo === 'turno' ? ', lavorato' : ''}`) : x.tipo === 'turno' ? riga('ti-calendar', 'Giorno non festivo') : ''}
    ${x.tipo === 'turno' ? riga('ti-moon', r.not ? `<b>${fq(r.not)} ore</b> di notturno` : 'Niente notturno') : ''}${r.str ? riga('ti-clock-plus', `<b>${strTxt(r.str)}</b> di straordinario (${fq(r.str)} ore)`) : ''}
    ${D.ok ? riga('ti-lock', `Mese chiuso il ${fdate(D.ok)}`) : riga('ti-lock-open', 'Mese non ancora chiuso')}</div>
    ${D.foglio && D.foglio.id ? `<button class="btn ghost" data-tmfoglio="${ym}" style="margin-bottom:8px"><i class="ti ti-photo"></i>Vedi il foglio originale</button>` : ''}
    ${D.ok ? `<button class="btn ghost" data-tmscheda="${ym}"><i class="ti ti-folder"></i>Scheda del mese</button>` : `<button class="btn ghost" data-tday="${ds}" data-tforce="1"><i class="ti ti-pencil"></i>Modifica questo giorno</button>`}`; }
function tgCerca(ds) { ds = ds || S.ui.tgD || today(); S.ui.tgD = ds;
  sheet(`<div class="row" style="margin-bottom:10px"><h2 class="sp">Che turno avevo il…</h2><button class="ib" data-a="sheetClose" aria-label="Chiudi"><i class="ti ti-x"></i></button></div>
    <div class="fl"><label for="tgData">Scegli il giorno</label><input id="tgData" type="date" value="${ds}"></div><div id="tgOut">${tgHtml(ds)}</div>`);
  const e = $('#tgData'); if (e) e.onchange = () => { if (e.value) { S.ui.tgD = e.value; $('#tgOut').innerHTML = tgHtml(e.value); } }; }

/* ---------- TURNI ---------- */
SCREENS.turni = () => {
  const t = today(), mk = S.ui.tMese || t.slice(0, 7), [y, mo] = mk.split('-').map(Number), dim = new Date(y, mo, 0).getDate(), lead = (parse(`${mk}-01`).getDay() + 6) % 7, chiuso = !!tmDoc(mk).ok;
  const card = (ds, lab) => { const x = turnoDi(ds), fe = festivo(ds), c = x ? tCol(x) : ['var(--card)', 'var(--ink3)'];
    return `<button class="card" data-tday="${ds}" style="margin:0;text-align:left;background:${x ? c[0] : 'var(--card)'};color:${c[1]}"><div style="font-size:12px;font-weight:900;text-transform:uppercase;opacity:.8">${lab} · ${GG[parse(ds).getDay()].toLowerCase()} ${+ds.slice(8)}</div><div style="font-size:19px;font-weight:900;line-height:1.2;margin-top:2px">${x ? (x.tipo === 'turno' ? esc(x.ore[0] || x.sigla || 'Turno') : TT[x.tipo][0]) : '—'}</div><div style="font-size:12px;font-weight:700;opacity:.85">${x ? esc(x.sigla || x.note || '') : 'non segnato'}${x && x.str ? ' · +' + strHM(x.str) : ''}${fe ? ' · 🎉 ' + esc(fe) : ''}</div></button>`; };
  let cells = ''; for (let i = 0; i < lead; i++) cells += '<span></span>';
  let gl = 0, rip = 0, ore = 0;
  for (let g = 1; g <= dim; g++) { const ds = `${mk}-${pad(g)}`, x = turnoDi(ds), fe = festivo(ds), dom = parse(ds).getDay() === 0, c = x ? tCol(x) : null;
    if (x && x.tipo === 'turno') { gl++; x.ore.forEach(r => { const [a, b] = r.split('–').map(hm); ore += b > a ? b - a : b + 1440 - a; }); } else if (x && x.tipo === 'riposo') rip++;
    const lab = !x ? '' : x.tipo === 'turno' ? (x.sigla || (x.ore[0] || '?').slice(0, 5).replace(/:00$/, '')) : x.sigla || { riposo: 'R', ferie: 'F', malattia: 'M', permesso: 'P', fuori: '—' }[x.tipo];
    if (preAss(ds) && !x) { cells += `<span class="tcd" style="opacity:.35;background:repeating-linear-gradient(135deg,var(--bg),var(--bg) 6px,var(--line) 6px,var(--line) 7px)"><b>${g}</b></span>`; continue; }
    cells += `<button class="tcd${ds === t ? ' oggi' : ''}" data-tday="${ds}"><b style="${fe || dom ? 'color:var(--red)' : ''}">${g}</b>${x ? `<span class="tcp" style="background:${c[0]};color:${c[1]}">${esc(lab)}</span>` : ''}${x && x.tipo === 'turno' && x.ore[0] ? `<span class="tco">${x.ore[0].replace('–', '-')}</span>` : ''}${x && x.mr ? `<span class="tcp" style="background:var(--red);color:#fff;font-size:10.5px">MR</span>` : ''}${x && x.str ? `<span class="tcp" style="background:var(--amber);color:#fff;font-size:10.5px">+${strHM(x.str)}</span>` : ''}</button>`; }
  const R = pgCalc(mk), arch = tmChiusi().filter(k => k !== mk).slice(0, 12);
  return hdr('Turni', 'Il tuo mese di lavoro', 'ti-calendar-time') + tmHome() + homeHero() +
    `<div class="split"><div>` + `<div class="card row" style="padding:8px"><button class="ib" ${preAssM(ymAdd(mk, -1)) ? 'disabled style="opacity:.3"' : `data-tmese="${ymAdd(mk, -1)}" style="background:var(--pri-l);color:var(--pri-d)"`} aria-label="Mese prima"><i class="ti ti-chevron-left"></i></button><div class="sp" style="text-align:center"><button data-calpick="t" style="font-size:18px;font-weight:900;color:var(--ink);display:inline-flex;align-items:center;gap:4px">${MESI[mo - 1]} ${y}${chiuso ? ' <i class="ti ti-lock" style="color:var(--green-d)"></i>' : ''}<i class="ti ti-chevron-${S.ui.calPick === 't' ? 'up' : 'down'}" style="font-size:16px;color:var(--ink3)"></i></button><div class="small">${mk !== t.slice(0, 7) ? `<button data-tmese="${t.slice(0, 7)}" style="text-decoration:underline">Torna a oggi</button>` : 'tocca il mese per saltare'}</div></div><button class="ib" data-tmese="${ymAdd(mk, 1)}" aria-label="Mese dopo" style="background:var(--pri-l);color:var(--pri-d)"><i class="ti ti-chevron-right"></i></button></div>` + calPicker('t', mk) +
    (preAss(`${mk}-01`) ? `<div class="card row" style="gap:10px;background:var(--bg);color:var(--ink2)"><i class="ti ti-user-off" style="font-size:24px"></i><span class="sp"><b>${preAssM(mk) ? 'In questo mese non eri ancora assunto' : `Assunto il ${+assD().slice(8)} ${MESI[+assD().slice(5, 7) - 1].toLowerCase()}`}</b><span class="small" style="display:block">Data di assunzione: ${+assD().slice(8)} ${MESI[+assD().slice(5, 7) - 1].toLowerCase()} ${assD().slice(0, 4)}${preAssM(mk) ? ' · i giorni prima non si possono segnare' : ''}</span></span></div>` : '') +
    `<div class="card" style="padding:10px"><div class="tcal">${['L', 'M', 'M', 'G', 'V', 'S', 'D'].map(x => `<span class="tch">${x}</span>`).join('')}${cells}</div>
      <div class="row small" style="gap:10px;flex-wrap:wrap;justify-content:center;margin-top:10px;font-weight:700">${[['amber', 'mattina'], ['blue', 'pomeriggio'], ['purple', 'sera/notte'], ['green', 'riposo'], ['teal', 'ferie'], ['pink', 'permessi']].map(([c, l]) => `<span class="row" style="gap:4px"><span style="width:11px;height:11px;border-radius:4px;background:var(--${c}-l);box-shadow:inset 0 0 0 1.5px var(--${c})"></span>${l}</span>`).join('')}</div></div></div><div>` +
    `<div class="kpis">${[['ti-briefcase', gl, 'giorni di lavoro', 'pri'], ['ti-home', rip, 'riposi', 'green'], ['ti-clock', Math.round(ore / 60), 'ore in turno', 'blue'], ['ti-moon', fq(R.not), 'ore di notturno', 'purple'], ['ti-sun', R.dom, 'domeniche', 'amber'], ['ti-confetti', R.fest, 'festivi', 'red']].map(([ic, v, l, c]) => `<div class="kpi"><i class="ti ${ic}" style="color:var(--${c})"></i><b>${v}</b><span>${l}</span></div>`).join('')}</div>` +
    (R.str ? `<div class="card row" style="gap:10px;background:var(--amber-l);color:var(--amber-d)"><i class="ti ti-clock-plus" style="font-size:26px"></i><span class="sp"><b style="font-size:17px">${strHM(R.str)} di straordinario</b><span class="small" style="display:block;color:inherit">${strTxt(R.str)} nel mese · ${fq(R.str)} ore per il confronto con la busta</span></span></div>` : '') +
    tmCard(mk) +
    `<button class="btn" data-a="turniFoto"><i class="ti ti-camera"></i>Leggi i turni dalla foto del foglio</button><button class="small" data-a="xlsImporta" style="display:block;margin:-4px auto 10px;text-decoration:underline"><i class="ti ti-file-spreadsheet"></i> oppure importa da un file Excel (statino)</button>
    <div class="gr2" style="margin-top:8px"><button class="btn ghost" data-a="tNew" style="margin:0"><i class="ti ti-plus"></i>Segna giorni</button><button class="btn ghost" data-a="tgCerca" style="margin:0"><i class="ti ti-calendar-search"></i>Che turno avevo?</button></div>
    <div class="gr2" style="margin-top:8px"><button class="btn ghost" data-a="statistiche" style="margin:0"><i class="ti ti-chart-bar"></i>Statistiche</button><button class="btn ghost" data-a="calendario" style="margin:0"><i class="ti ti-calendar-plus"></i>Nel calendario</button></div>
    <p class="small" style="text-align:center;margin-top:10px">Tocca un giorno per cambiarlo o per segnare lo <b>straordinario</b> (es. 2:53).</p>` + prossimeFeste() +
    (arch.length ? `<div class="sec"><i class="ti ti-archive"></i>Mesi chiusi</div><div class="card">${arch.map(k => { const B = bpMese(k), Dd = B && (B.voci || []).length && !pgOff(k) ? pgDiff(k) : null; return `<button class="li" data-tmscheda="${k}" style="width:100%;text-align:left"><span class="mbtn" style="background:var(--green-l);color:var(--green-d)">${MESI3[+k.slice(5) - 1]}<small>${k.slice(0, 4)}</small></span><span class="sp"><b>${tmNomeU(k)}</b><span class="small" style="display:block">${tmDoc(k).foglio ? 'foglio · ' : ''}${B ? 'busta ' + (num(B.netto) ? eur(B.netto) : 'caricata') : 'busta da caricare'}</span></span>${Dd ? Dd.K.length ? `<span class="pl" style="background:${PG_ST[pgSt(k).st][1]};color:${PG_ST[pgSt(k).st][2]}">${PG_ST[pgSt(k).st][0]}</span>` : `<span class="pl" style="background:var(--green-l);color:var(--green-d)">torna</span>` : ''}<i class="ti ti-chevron-right" style="color:var(--ink3)"></i></button>`; }).join('')}</div>` : '') + `</div></div>`;
};
function tForm(ds, fino, force) {
  if (ds && tmChiuso(ds) && !force) { tgCerca(ds); return; } // mese chiuso: si guarda, per cambiarlo va riaperto
  const ov = ds ? turnoRec(ds) : null, lg = { ...Object.fromEntries(Object.entries(TF_LEG).filter(([k]) => /^(1p|2p|3p|1a|2a|3a|9a|15\.3a)$/.test(k)).map(([k, v]) => [k.toUpperCase().replace('A', 'a'), { ore: v }])), ...cfg().legenda };
  openForm({ title: ds ? `${GGL[parse(ds).getDay()]} ${fdate(ds)}` : 'Segna giorni',
    fields: [{ k: 'data', l: 'Giorno', type: 'date', req: 1 }, { k: 'fino', l: 'Fino al (per più giorni di fila, facoltativo)', type: 'date', show: () => !ov },
      { k: 'tipo', l: 'Cosa', type: 'seg', opts: [['turno', 'Turno'], ['mr', 'Mancato riposo'], ...Object.entries(TT).filter(([k]) => k !== 'turno').map(([k, x]) => [k, x[0]])] }, { k: 'ore', l: 'Orario', ph: '13:00-19:30', show: v => ['turno', 'mr'].includes(v.tipo || 'turno') },
      { k: 'hmr', type: 'note', l: '<b>Mancato riposo</b>: era il tuo giorno di riposo ma hai lavorato. In busta è una voce a parte e il giorno conta anche nel turno ciclico.', show: v => v.tipo === 'mr' },
      { k: 'sigla', l: 'Sigla nel foglio (facoltativa)', ph: '2P, 1a, RA…' },
      { k: 'str', l: 'Straordinario (ore:minuti, facoltativo)', ph: '2:53 oppure 0:30', show: v => ['turno', 'mr', 'riposo'].includes(v.tipo || 'turno') }, { k: 'note', l: 'Note', ph: 'Cambio con…, corso…' }],
    val: ov ? { ...ov, tipo: ov.mr ? 'mr' : ov.tipo || 'turno', str: strHM(strOre(ov.str) || 0) } : { data: ds || today(), tipo: 'turno', fino: fino || '' },
    extra: `<div class="fl"><label>Sigle veloci</label><div class="row" style="gap:6px;flex-wrap:wrap">${Object.entries(lg).map(([k, v]) => `<button class="pl" data-tsig="${esc(k)}" style="background:var(--pri-l);color:var(--pri-d);padding:7px 11px;font-size:13px">${esc(k)} <span style="font-weight:600">${esc(v.ore || v.note || TT[v.tipo || 'riposo'][0])}</span></button>`).join('')}${['R', 'RA', 'F', 'C', 'MC', 'MRC', '104', 'CP', 'CS'].map(k => `<button class="pl" data-tsig="${k}" style="background:var(--green-l);color:var(--green-d);padding:7px 11px;font-size:13px">${k}</button>`).join('')}</div></div>`,
    onSave: v => { const mr = v.tipo === 'mr', tipo = mr ? 'turno' : v.tipo || 'turno', so = tipo === 'turno' || tipo === 'riposo' ? strOre(v.str) : 0; if (so == null) return 'Straordinario non valido: scrivi per esempio 2:53'; if (tipo === 'turno' && !parseRanges(v.ore).length) return 'Scrivi l\'orario, per esempio 13:00-19:30';
      const o = { tipo, ore: tipo === 'turno' ? parseRanges(v.ore).join(', ').replace(/–/g, '-') : '', note: v.note || '', sigla: v.sigla || '', str: so || 0, mr };
      const end = !ov && v.fino && v.fino > v.data ? v.fino : v.data; for (let q = v.data, i = 0; q <= end && i < 62; q = addDays(q, 1), i++) if (tmChiuso(q)) return `${tmNomeU(q.slice(0, 7))} è chiuso: riaprilo per modificarlo`;
      if (ov) { DB.set('turni', ov.id, { ...ov, ...o, data: v.data }); return; }
      let d0 = v.data, n = 0;
      while (d0 <= end && n < 62) { const ex = turnoRec(d0); if (ex) DB.set('turni', ex.id, { ...ex, ...o, data: d0 }); else DB.add('turni', { ...o, data: d0, t: Date.now() }); d0 = addDays(d0, 1); n++; }
      if (n > 1) toast(`${n} giorni segnati`); },
    onDelete: ov ? () => DB.del('turni', ov.id) : null });
}

/* ---------- turni dalla foto del foglio ----------
   la riga gialla dei giorni la trovo da solo: tocchi solo il tuo nome. Poi ritaglio ogni casella della tua riga
   in un mosaico con il numero del giorno sopra, e l'AI legge solo la sigla dentro ogni riquadro */
function turniFoto() {
  sheet(`<div class="row" style="margin-bottom:10px"><h2 class="sp">Turni dalla foto</h2><button class="ib" data-a="sheetClose" aria-label="Chiudi"><i class="ti ti-x"></i></button></div>
    <p class="small" style="margin:0 2px 12px">Fotografa o carica il foglio "Turni Personale Cassa e Park" ogni volta che esce una versione nuova: tocchi solo il tuo nome, io leggo la tua riga e ti mostro i giorni che cambiano. Il foglio resta allegato al mese.</p>
    <div class="fl"><label>Come sei scritto nel foglio</label><input id="tfNome" value="${esc(cfg().nomeFoglio)}" placeholder="Il cognome, es. Di Maria" autocomplete="off"></div>
    <div class="gr2"><button class="btn" data-a="turniFotoCam" style="margin:0"><i class="ti ti-camera"></i>Foto</button><button class="btn ghost" data-a="turniFotoFile" style="margin:0"><i class="ti ti-photo"></i>Dalla galleria</button></div>
    ${S.mode !== 'cloud' ? '<p class="small" style="margin-top:10px;color:var(--red-d)">Nella modalità prova puoi provare i tocchi sulla foto, ma la lettura delle sigle funziona solo con l\'accesso.</p>' : ''}`); }
function turniFotoPick(cam) {
  const nome = (($('#tfNome') || {}).value || '').trim(); if (!nome) { toast('Scrivi come sei scritto nel foglio'); const e = $('#tfNome'); if (e) e.focus(); return; }
  if (nome !== cfg().nomeFoglio) cfgSet({ nomeFoglio: nome });
  const fi = document.createElement('input'); fi.type = 'file'; fi.accept = 'image/*'; if (cam) fi.setAttribute('capture', 'environment');
  fi.onchange = () => { const f = fi.files[0]; if (f) tfApri(f, nome); }; fi.click(); }
function tfApri(f, nome, mese) { const u = URL.createObjectURL(f), im = new Image();
  im.onload = () => { const d = new Date(); if (d.getDate() > 20) d.setMonth(d.getMonth() + 1); S.ui.tfImg = { f, u, im, w: im.naturalWidth, h: im.naturalHeight, yH: null, yR: null, band: 0.03, nome, mese: mese || `${d.getFullYear()}-${pad(d.getMonth() + 1)}`, riletto: !!mese }; tfTrovaGiorni(); tfStep(); };
  im.onerror = () => toast('Non riesco ad aprire questa foto'); im.src = u; }
function tfBandData(y) { const T = S.ui.tfImg, sc = Math.min(1, 2400 / T.w), W = Math.round(T.w * sc), bh0 = Math.round(T.h * T.band), H = Math.max(4, Math.round(bh0 * sc)), sy = Math.max(0, Math.min(T.h - bh0, Math.round(y * T.h - bh0 / 2)));
  const c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(T.im, 0, sy, T.w, bh0, 0, 0, W, H); return { d: x.getImageData(0, 0, W, H).data, W, H, sc }; }
/* la riga dei giorni è la striscia gialla larga quasi quanto il foglio */
function tfTrovaGiorni() { const T = S.ui.tfImg; try { const sc = Math.min(1, 900 / T.w), W = Math.round(T.w * sc), H = Math.round(T.h * sc), c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(T.im, 0, 0, W, H); const d = x.getImageData(0, 0, W, H).data;
    let best = null, a = -1; for (let y = 0; y <= H; y++) { let k = 0; if (y < H) for (let i = 0; i < W; i++) { const p = (y * W + i) * 4; if (d[p] > 170 && d[p + 1] > 165 && d[p + 2] < Math.min(d[p], d[p + 1]) - 75) k++; } const g = k > W * .5; if (g && a < 0) a = y; if (!g && a >= 0) { if (!best || y - a > best[1] - best[0]) best = [a, y]; a = -1; } }
    if (best && best[1] - best[0] >= H * .012) { T.yH = (best[0] + best[1]) / 2 / H; T.auto = true; } } catch (e) { } }
/* dal punto toccato alle due linee nere sopra e sotto: centro e altezza della riga precisi anche se tocchi storto */
function tfAggancia(yf) { const T = S.ui.tfImg; try { const R0 = Math.max(6, Math.round(T.h * .045)), y0 = Math.round(yf * T.h), top = Math.max(0, y0 - R0), H = Math.min(T.h, y0 + R0) - top, W = Math.min(1000, T.w), c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(T.im, T.w * .1, top, T.w * .8, H, 0, 0, W, H); const d = x.getImageData(0, 0, W, H).data, L = [];
    for (let y = 0; y < H; y++) { let k = 0; for (let i = 0; i < W; i++) { const p = (y * W + i) * 4; if (Math.max(d[p], d[p + 1], d[p + 2]) < 125) k++; } if (k > W * .6) L.push(y); }
    const q = y0 - top, su = L.filter(v => v <= q).pop(), giu = L.find(v => v > q); if (su == null || giu == null) return { y: yf }; const h = (giu - su) / T.h; if (h < .009 || h > .06) return { y: yf };
    return { y: (top + (su + giu + 1) / 2) / T.h, band: Math.max(.012, h * .9) }; } catch (e) { return { y: yf }; } }
const tfDim = () => { const [y, m] = S.ui.tfImg.mese.split('-').map(Number); return new Date(y, m, 0).getDate(); };
function tfCols() { const T = S.ui.tfImg, C = tfCols0(); if (!C || !T.off) return C; const st = (C[C.length - 1][0] - C[0][0]) / (C.length - 1) * T.off; return C.map(([a, b]) => [a + st, b + st]); }
function tfCols0() { return tfCols1(false) || tfCols1(true); } // il secondo tentativo serve per le righe tutte rosse o blu, scure quasi come le linee
function tfCols1(col) { const T = S.ui.tfImg, dim = tfDim();
  if (T.c1 != null && T.cN != null) { const st = (T.cN - T.c1) / (dim - 1); return Array.from({ length: dim }, (_, i) => [T.c1 + st * i - st / 2, T.c1 + st * i + st / 2]); }
  try { const A = tfBandData(T.yH), B = tfBandData(T.yR), W = A.W, fr = new Float32Array(W).fill(1);
    [A, B].forEach(Z => { const mid = [Math.floor(Z.H * .2), Math.ceil(Z.H * .8)]; for (let x0 = 0; x0 < W; x0++) { let k = 0, n = 0; for (let y0 = mid[0]; y0 < mid[1]; y0++) { const p = (y0 * W + x0) * 4, l = col ? Math.max(Z.d[p], Z.d[p + 1], Z.d[p + 2]) - 20 : .3 * Z.d[p] + .59 * Z.d[p + 1] + .11 * Z.d[p + 2]; n++; if (l < 130) k++; } fr[x0] = Math.min(fr[x0], k / Math.max(1, n)); } }); // linea della griglia = scura per tutta l'altezza in entrambe le strisce
    const lines = []; for (let x0 = 0; x0 < W; x0++) if (fr[x0] > .8) { if (lines.length && x0 - lines[lines.length - 1][1] <= 2) lines[lines.length - 1][1] = x0; else lines.push([x0, x0]); }
    const L = lines.map(l => (l[0] + l[1]) / 2), dif = L.slice(1).map((v, k) => v - L[k]).filter(v => v > 4).sort((a, b) => a - b); if (!dif.length) return null;
    const cnt = {}; dif.forEach(v => { const k = Math.round(v / 2) * 2; cnt[k] = (cnt[k] || 0) + 1; }); const med = +Object.entries(cnt).sort((a, b) => b[1] - a[1])[0][0]; // passo più frequente tra le linee
    let best = []; for (let a = 0; a < L.length; a++) { const ch = [L[a]]; let cur = L[a]; for (;;) { const nx = L.find(v => v > cur && Math.abs(v - cur - med) <= med * .3); if (nx == null) break; ch.push(nx); cur = nx; } if (ch.length > best.length) best = ch; } // catena di linee a passo regolare
    // a sinistra dei giorni c'è la colonna dei nomi: una lettera (la I di MARIA) può sembrare una linea, ma la colonna che ne esce non è larga come le altre
    while (best.length - 1 > dim) { const g = best.slice(1, 8).map((v, k, a) => k ? v - a[k - 1] : 0).slice(1).sort((a, b) => a - b), st = g[Math.floor(g.length / 2)]; if (Math.abs(best[1] - best[0] - st) > Math.max(1.6, st * .06)) best.shift(); else break; }
    // a destra possono esserci colonne in più (nel foglio di dicembre, in coda, il 1° gennaio): prendo solo i giorni del mese
    if (best.length - 1 < dim) return null; return best.slice(0, dim + 1).map((v, k, arr) => k < dim ? [(v + 1) / A.sc / T.w, (arr[k + 1] - 1) / A.sc / T.w] : null).filter(Boolean);
  } catch (e) { return null; } }
/* sigla (o ora d'inizio) già salvata per un giorno: serve a riconoscere a colpo d'occhio se la riga scelta è la propria */
function tfSalvato(ds) { const o = turnoRec(ds); if (!o) return ''; return o.sigla || ((o.tipo || 'turno') !== 'turno' ? /aggiuntivo/i.test(o.note || '') ? 'RA' : /104/.test(o.note || '') ? '104' : { riposo: 'R', ferie: 'F', malattia: 'M', permesso: 'P', fuori: '—' }[o.tipo] || '' : (parseRanges(o.ore)[0] || '').split('–')[0]); }
function tfNomeRiga(cols) { // ritaglio della colonna dei nomi, alla riga toccata
  const T = S.ui.tfImg, bh = T.h * T.band * 1.15, sy = Math.max(0, Math.min(T.h - bh, T.yR * T.h - bh / 2)), st = (cols[1][0] - cols[0][0]) * T.w, x1 = Math.max(4, cols[0][0] * T.w - 1), x0 = Math.max(0, x1 - st * 4.5), c = document.createElement('canvas'), k = 56 / bh; c.width = Math.max(1, Math.round((x1 - x0) * k)); c.height = 56; const g = c.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(T.im, x0, sy, x1 - x0, bh, 0, 0, c.width, 56); return c; }
function tfMosaic(cols, prev, idx) { const T = S.ui.tfImg, I = idx || cols.map((_, i) => i), n = I.length, nc = 7, tw = 150, lh = 30, sv = prev ? I.map(i => tfSalvato(`${T.mese}-${pad(i + 1)}`)) : [], fh = sv.some(Boolean) ? 38 : 0, hh = prev ? 46 : 0, ch = 64 + hh + fh, gap = 8, rows = Math.ceil(n / nc), c = document.createElement('canvas'); c.width = nc * (tw + gap) + gap; c.height = rows * (lh + ch + gap) + gap;
  const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); const bh = T.h * T.band, sy = Math.max(0, Math.min(T.h - bh, T.yR * T.h - bh / 2));
  I.forEach((i, p) => { const [a, b] = cols[i], cx = gap + (p % nc) * (tw + gap), cy = gap + Math.floor(p / nc) * (lh + ch + gap), sx = a * T.w, sw = Math.max(2, (b - a) * T.w), sc = Math.min(tw / sw, (ch - hh - fh) / bh), dw = sw * sc, dh = bh * sc;
    x.fillStyle = '#000'; x.font = 'bold 24px sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(prev ? String(i + 1) : String.fromCharCode(65 + p), cx + tw / 2, cy + lh / 2); // per l'AI lettere, non numeri: sigle come 2 o 3 si confondevano con il giorno
    if (prev) { const sh = Math.max(0, Math.min(T.h - bh, T.yH * T.h - bh / 2)), s2 = Math.min(tw / sw, (hh - 4) / bh); x.drawImage(T.im, sx, sh, sw, bh, cx + (tw - sw * s2) / 2, cy + lh + 2, sw * s2, bh * s2); }
    x.drawImage(T.im, sx, sy, sw, bh, cx + (tw - dw) / 2, cy + lh + hh + (ch - hh - fh - dh) / 2, dw, dh);
    if (fh) { x.fillStyle = '#E8E7FD'; x.fillRect(cx, cy + lh + ch - fh, tw, fh); x.fillStyle = sv[p] ? '#312E81' : '#8a94a0'; x.font = `bold ${sv[p].length > 5 ? 22 : 27}px sans-serif`; x.fillText(sv[p] || '–', cx + tw / 2, cy + lh + ch - fh / 2 + 1); } x.strokeStyle = '#999'; x.lineWidth = 1; x.strokeRect(cx + .5, cy + lh + .5, tw - 1, ch - 1); });
  return c; }
/* mese del foglio: il mese scelto scritto per esteso; toccandolo si apre la griglia dei 12 mesi con l'anno da cambiare */
/* salto veloce: toccando il mese si apre la griglia di anni e mesi */
function calPicker(w, cur) { if (S.ui.calPick !== w) return ''; const y = S.ui.calY || +cur.slice(0, 4), oggi = today().slice(0, 7), yMin = assD() ? +assD().slice(0, 4) : y - 50;
  const ha = k => w === 't' ? tmHa(k) : !!bpMese(k);
  return `<div class="card" style="padding:12px"><div class="row" style="justify-content:center;gap:14px;margin-bottom:10px"><button class="ib" ${y <= yMin ? 'disabled style="opacity:.3"' : 'data-caly="-1" style="background:var(--pri-l);color:var(--pri-d)"'} aria-label="Anno prima"><i class="ti ti-chevron-left"></i></button><b style="font-size:22px;min-width:76px;text-align:center">${y}</b><button class="ib" data-caly="1" aria-label="Anno dopo" style="background:var(--pri-l);color:var(--pri-d)"><i class="ti ti-chevron-right"></i></button></div>
    <div class="seg mgrid">${MESI3.map((m, i) => { const k = `${y}-${pad(i + 1)}`, off = preAssM(k); return `<button type="button" ${off ? 'disabled style="opacity:.3"' : `data-calgo="${w}|${k}" style="${k === oggi && k !== cur ? 'border-color:var(--pri)' : ''}"`} class="${k === cur ? 'on' : ''}">${m}${ha(k) && !off ? `<span style="display:block;font-size:10px;font-weight:700;opacity:.75">${w === 't' ? 'turni' : 'busta'} ✓</span>` : ''}</button>`; }).join('')}</div>
    <div class="row" style="gap:8px;margin-top:10px"><button class="btn ghost" data-calgo="${w}|${oggi}" style="margin:0"><i class="ti ti-calendar-event"></i>Mese di oggi</button>${assD() ? `<button class="btn ghost" data-calgo="${w}|${assD().slice(0, 7)}" style="margin:0"><i class="ti ti-briefcase"></i>Assunzione</button>` : ''}</div></div>`; }
function tfMesePicker(T) { const y = T.pickY || +T.mese.slice(0, 4), cur = T.mese, oggi = today().slice(0, 7);
  return `<div class="card" style="padding:10px 12px;margin-bottom:10px"><button data-tfpick="1" class="row" style="width:100%;text-align:left;gap:10px"><i class="ti ti-calendar-month" style="font-size:24px;color:var(--pri)"></i><span class="sp"><span class="small" style="display:block;font-weight:800">Mese del foglio</span><b style="font-size:18px">${MESI[+cur.slice(5) - 1]} ${cur.slice(0, 4)}</b></span><span class="pl" style="background:var(--pri-l);color:var(--pri-d);font-size:13px;padding:6px 12px">${T.pick ? 'Chiudi' : 'Cambia'} <i class="ti ti-chevron-${T.pick ? 'up' : 'down'}"></i></span></button>
    ${T.pick ? `<div style="margin-top:10px"><div class="row" style="justify-content:center;gap:14px;margin-bottom:8px"><button class="ib" data-tfyy="-1" aria-label="Anno prima" style="background:var(--pri-l);color:var(--pri-d)"><i class="ti ti-chevron-left"></i></button><b style="font-size:20px;min-width:70px;text-align:center">${y}</b><button class="ib" data-tfyy="1" aria-label="Anno dopo" style="background:var(--pri-l);color:var(--pri-d)"><i class="ti ti-chevron-right"></i></button></div>
      <div class="seg mgrid">${MESI3.map((m, i) => { const k = `${y}-${pad(i + 1)}`; return `<button type="button" data-tfmm="${k}" class="${k === cur ? 'on' : ''}" style="${k === oggi && k !== cur ? 'border-color:var(--pri)' : ''}">${m}${tmHa(k) ? '<span style="display:block;font-size:10px;font-weight:700;opacity:.75">turni salvati</span>' : ''}</button>`; }).join('')}</div></div>` : ''}</div>`; }
function tfStep() { const T = S.ui.tfImg;
  const step = T.yH == null ? 'head' : T.yR == null ? 'row' : T.man && T.c1 == null ? 'c1' : T.man && T.cN == null ? 'cN' : 'ok', cols = step === 'ok' ? tfCols() : null, dim = tfDim();
  const band = (y, col, lab) => y == null ? '' : `<div style="position:absolute;left:0;right:0;top:${(y - T.band / 2) * 100}%;height:${T.band * 100}%;border:2px solid ${col};background:${col}22;pointer-events:none"><span style="position:absolute;left:4px;top:-18px;font-size:11px;font-weight:800;background:${col};color:#fff;border-radius:6px;padding:1px 6px;white-space:nowrap">${lab}</span></div>`;
  const vl = (xf, lab) => xf == null ? '' : `<div style="position:absolute;top:0;bottom:0;left:${xf * 100}%;width:2px;background:#16a34a;pointer-events:none"><span style="position:absolute;top:2px;left:3px;font-size:11px;font-weight:800;background:#16a34a;color:#fff;border-radius:6px;padding:1px 5px">${lab}</span></div>`;
  const mesi = [-1, 0, 1].map(k => ymAdd(T.mese, k)), N = esc(T.nome), mm = +T.mese.slice(5), haSv = tmHa(T.mese);
  const tit = { head: 'Tocca la riga dei giorni', row: 'Tocca il tuo nome', c1: 'Tocca il giorno 1', cN: `Tocca il giorno ${dim}`, ok: cols ? 'È la tua riga?' : 'Aiutami con le colonne' }[step];
  const txt = { head: ['Tocca la riga gialla con 1, 2, 3…', 'Poi ti chiedo di toccare il tuo nome.'], row: [`Tocca <b>${N}</b> sul foglio`, T.auto ? 'Basta un tocco: la riga dei giorni l\'ho già trovata io (striscia blu).' : 'Ultimo tocco: la riga dei giorni è fatta.'], c1: ['Tocca la casella gialla <b>1</b>', 'Poi ti chiedo l\'ultima.'], cN: [`Ora tocca la casella gialla <b>${dim}</b>`, 'È l\'ultimo giorno del mese.'],
    ok: cols ? haSv ? ['Sotto ogni giorno, in viola, il turno già salvato', 'Se quasi tutti sono uguali a quelli del foglio la riga è giusta: quelli diversi sono i cambi.'] : [`Controlla che il nome sia ${N}`, `Per ${MESI[mm - 1].toLowerCase()} non hai ancora turni salvati da confrontare.`] : ['Non trovo le colonne dei giorni', 'Tocca tu la casella del giorno 1 e quella dell\'ultimo.'] }[step], dito = step !== 'ok';
  sheet(`<div class="row" style="margin-bottom:8px"><h2 class="sp">${tit}</h2><button class="ib" data-a="sheetClose" aria-label="Chiudi"><i class="ti ti-x"></i></button></div>
    ${tfMesePicker(T)}
    <div class="row" style="gap:10px;background:${dito ? 'var(--pri)' : 'var(--pri-l)'};color:${dito ? '#fff' : 'var(--pri-d)'};border-radius:16px;padding:10px 12px;margin-bottom:10px"><i class="ti ${dito ? 'ti-hand-finger' : 'ti-eye-check'}" style="font-size:26px"></i><span class="sp"><span style="display:block;font-size:16px;font-weight:800">${txt[0]}</span><span style="display:block;font-size:13px;opacity:.92">${txt[1]}</span></span></div>
    ${step !== 'ok' || !cols ? `<div style="overflow:auto;max-height:52vh;border-radius:12px;border:1px solid var(--line2)"><div style="position:relative;width:${Math.max(100, Math.min(260, T.w / 3.6))}%;min-width:100%" data-tfimg="1"><img src="${T.u}" alt="Foglio dei turni" style="width:100%;display:block">${band(T.yH, '#1A73E8', 'riga dei giorni: fatta ✓')}${band(T.yR, '#E24B4A', N)}${vl(T.c1, '1')}${vl(T.cN, String(dim))}</div></div><p class="small" style="margin:4px 2px 0;text-align:center"><i class="ti ti-arrows-move"></i> Scorri la foto con il dito se non vedi il tuo nome</p>${T.yH != null && step === 'row' ? `<button class="small" data-a="tfRedoH" style="display:block;margin:8px auto 0;text-decoration:underline">La striscia blu non è sulla riga dei giorni? La scelgo io</button>` : ''}` : ''}
    ${step === 'ok' && !cols ? `<button class="btn" data-a="tfMan" style="margin-top:10px"><i class="ti ti-pointer"></i>Segno io giorno 1 e ultimo</button><button class="btn ghost" data-a="tfRedo" style="margin-top:8px"><i class="ti ti-refresh"></i>Rifai dall'inizio</button>` : ''}
    ${step === 'ok' && cols ? `<div class="row" style="gap:10px;margin-bottom:10px"><span class="small" style="font-weight:800;flex-shrink:0">Riga scelta:</span><span id="tfNomeR" style="border:2px solid var(--red);border-radius:8px;overflow:hidden;display:block;max-width:70%;background:var(--card)"></span></div><div id="tfPrev" style="border-radius:12px;overflow:hidden;border:1px solid var(--line2)"></div>
      <details style="margin:10px 0"${T.off || T.fine ? ' open' : ''}><summary class="small" style="text-align:center;text-decoration:underline;cursor:pointer">Non combacia? Sposta un po'</summary>
      <div class="row" style="gap:6px;margin:10px 0;flex-wrap:wrap"><span class="small" style="font-weight:800">La tua riga:</span><button class="pl" data-tfmv="-1" aria-label="Su" style="background:var(--red-l);color:var(--red-d)"><i class="ti ti-arrow-up"></i></button><button class="pl" data-tfmv="1" aria-label="Giù" style="background:var(--red-l);color:var(--red-d)"><i class="ti ti-arrow-down"></i></button><button class="pl" data-tfbd="-1" style="background:var(--card)">più stretta</button><button class="pl" data-tfbd="1" style="background:var(--card)">più larga</button></div>
      <div class="row" style="gap:6px;margin:0 0 10px;flex-wrap:wrap"><span class="small" style="font-weight:800">I giorni:</span><button class="pl" data-tfoff="-1" aria-label="Sposta i giorni a sinistra" style="background:var(--pri-l);color:var(--pri-d)"><i class="ti ti-arrow-left"></i></button><button class="pl" data-tfoff="1" aria-label="Sposta i giorni a destra" style="background:var(--pri-l);color:var(--pri-d)"><i class="ti ti-arrow-right"></i></button><button class="pl" data-a="tfMan" style="background:var(--card)">segno io le colonne</button></div></details>
      <div class="gr2"><button class="btn ghost" data-a="tfRedo" style="margin:0"><i class="ti ti-refresh"></i>No, rifai</button><button class="btn" data-a="tfLeggi" style="margin:0"><i class="ti ti-check"></i>Sì, leggi</button></div>` : ''}`);
  if (step === 'ok' && cols) { T.cols = cols; const p = $('#tfPrev'), c = tfMosaic(cols, true); c.style.width = '100%'; c.style.display = 'block'; if (p) p.appendChild(c); const q = $('#tfNomeR'), nc = tfNomeRiga(cols); nc.style.cssText = 'display:block;height:30px;max-width:100%'; if (q) q.appendChild(nc); } }
/* se così com'è non torna quasi niente ma spostando di un giorno torna quasi tutto, le colonne sono sfasate */
function tfSfasa(R) { const dim = new Date(R.anno, R.mese, 0).getDate(), eq = (c, ds) => { const o = turnoDi(ds); if (!o) return null; const n = tfCodice(c); return n.tipo === o.tipo && (n.tipo !== 'turno' || parseRanges(n.ore).join() === o.ore.join()); };
  const pt = k => { let ok = 0, n = 0; R.giorni.forEach(x => { const g = x.g + k; if (g < 1 || g > dim) return; const e = eq(x.c, `${R.anno}-${pad(R.mese)}-${pad(g)}`); if (e == null) return; n++; if (e) ok++; }); return n >= 10 ? ok / n : 0; };
  if (pt(0) >= .5) return 0; const b = [-1, 1].map(k => [k, pt(k)]).sort((x, y) => y[1] - x[1])[0]; return b[1] >= .75 ? -b[0] : 0; } // la casella letta come giorno g è in realtà g+k: le colonne vanno spostate di -k
async function tfLeggi() { const T = S.ui.tfImg, cols = T.cols || tfCols(); if (!cols) { tfStep(); return; }
  if (S.mode !== 'cloud') { toast('Per leggere le sigle serve l\'accesso con il tuo account'); return; }
  sheet(`<div style="text-align:center;padding:30px 10px"><i class="ti ti-table" style="font-size:46px;color:var(--pri)"></i><h2 style="margin:10px 0 4px">Leggo i turni…</h2><p class="small">10-30 secondi</p><div class="rbar" style="margin-top:14px"><div id="tfBar" style="width:5%;background:var(--pri);transition:width 1s"></div></div></div>`);
  let pc = 5; const tm = setInterval(() => { pc = Math.min(92, pc + (92 - pc) * .1); const e = $('#tfBar'); if (e) e.style.width = pc + '%'; }, 700);
  try { // una settimana alla volta (7 riquadri): con tutto il mese insieme l'AI poteva rileggere due volte la stessa riga e slittare di 7 giorni
    const sett = []; for (let i = 0; i < cols.length; i += 7) sett.push(cols.map((_, k) => k).slice(i, i + 7));
    const leggi = async L => { const body = { img: tfMosaic(cols, false, L).toDataURL('image/jpeg', .92), nome: T.nome, mosaico: cols.length, lista: L.map(i => i + 1), lettere: 1 };
      let r; try { r = await apiCall('/api/turni', body); } catch (e1) { if (!/fetch|network|rete|abort|tempo|leggibile/i.test(e1.message)) throw e1; r = await apiCall('/api/turni', body); }
      return (r.giorni || []).filter(x => x.c && L.includes(x.g - 1)); };
    const RR = await Promise.allSettled(sett.map(leggi)); if (RR.every(x => x.status === 'rejected')) throw RR[0].reason;
    let G = []; RR.forEach(x => { if (x.status === 'fulfilled') x.value.forEach(z => { if (!G.some(q => q.g === z.g)) G.push(z); }); });
    const manca = cols.map((_, i) => i).filter(i => !G.some(x => x.g === i + 1)); // giorni rimasti senza sigla: li rileggo da soli, più grandi
    if (manca.length && manca.length < cols.length) { const e = $('#tfBar'); if (e) e.parentElement.insertAdjacentHTML('afterend', `<p class="small" style="margin-top:10px">Rileggo ${manca.length} ${manca.length === 1 ? 'giorno' : 'giorni'} che non avevo letto bene…</p>`);
      try { const r2 = await apiCall('/api/turni', { img: tfMosaic(cols, false, manca).toDataURL('image/jpeg', .92), nome: T.nome, mosaico: cols.length, lista: manca.map(i => i + 1), lettere: 1 }); (r2.giorni || []).forEach(x => { if (x.c && manca.includes(x.g - 1) && !G.some(z => z.g === x.g)) G.push(x); }); } catch (e2) { } }
    G = G.sort((a, b) => a.g - b.g);
    clearInterval(tm); const [yy, mm] = T.mese.split('-').map(Number); S.ui.tfRes = { giorni: G, mese: mm, anno: yy, nome: T.nome, tot: cols.length };
    const k = tfSfasa(S.ui.tfRes); if (k && !T.rip) { T.rip = true; T.off = (T.off || 0) + k; T.cols = null; toast('Le colonne erano spostate di un giorno: rileggo'); return tfLeggi(); } turniFotoDiff(); }
  catch (e) { clearInterval(tm); sheet(`<div style="text-align:center;padding:24px 10px"><i class="ti ti-table-off" style="font-size:44px;color:var(--red)"></i><h2 style="margin:10px 0 6px">Non sono riuscito a leggerlo</h2><p class="small">${esc(/fetch|network/i.test(e.message) ? 'La connessione si è interrotta mentre leggevo il foglio.' : e.message)}</p><button class="btn" data-a="tfBack" style="margin-top:8px"><i class="ti ti-refresh"></i>Riprova</button></div>`); } }
function turniFotoDiff() {
  const R = S.ui.tfRes, dim = new Date(R.anno, R.mese, 0).getDate();
  R.L = R.L || R.giorni.filter(x => x.g <= dim).map(x => { const ds = `${R.anno}-${pad(R.mese)}-${pad(x.g)}`, nw = tfCodice(x.c), old = turnoDi(ds), same = old && old.tipo === nw.tipo && !!old.mr === !!nw.mr && (nw.tipo !== 'turno' || parseRanges(nw.ore).join() === old.ore.join()) && (old.sigla || '') === x.c;
    return { ds, c: x.c, nw, old, same, on: !same }; });
  const ymR = `${R.anno}-${pad(R.mese)}`, blocc = !!tmDoc(ymR).ok, ch = R.L.filter(x => !x.same), n = R.L.filter(x => x.on).length, nowTxt = x => x.nw.tipo === 'turno' ? (x.nw.ore ? parseRanges(x.nw.ore).join(' · ') : 'orario da scegliere') : TT[x.nw.tipo][0] + (x.nw.note ? ' · ' + x.nw.note : '');
  const ign = [...new Set(ch.filter(x => x.nw.ignota).map(x => x.c))];
  sheet(`<div class="row" style="margin-bottom:6px"><h2 class="sp">${MESI[R.mese - 1]} ${R.anno}</h2><button class="ib" data-a="sheetClose" aria-label="Chiudi"><i class="ti ti-x"></i></button></div>
    <p class="small" style="margin:0 2px 10px">Riga di <b>${esc(R.nome)}</b> · ${R.L.length} giorni letti. Controlla le sigle con il foglio: tocca un giorno per escluderlo.</p>
    <div class="row" style="gap:6px;margin-bottom:10px"><button class="pl" data-tfmese="-1" aria-label="Mese prima" style="background:var(--pri-l);color:var(--pri-d)"><i class="ti ti-chevron-left"></i></button><span class="small sp" style="text-align:center">Mese sbagliato? Spostalo di un mese con le frecce</span><button class="pl" data-tfmese="1" aria-label="Mese dopo" style="background:var(--pri-l);color:var(--pri-d)"><i class="ti ti-chevron-right"></i></button></div>
    ${ign.length ? `<div class="card" style="background:var(--red-l);color:var(--red-d)"><b>Sigle che non conosco</b><p class="small" style="color:var(--red-d);margin:2px 0 8px">Dimmi l'orario (lo ricordo per le prossime volte):</p><div class="row" style="gap:6px;flex-wrap:wrap">${ign.map(c => `<button class="pl" data-tfsig="${esc(c)}" style="background:var(--card);color:var(--red-d);font-size:14px;padding:6px 12px">${esc(c)} <i class="ti ti-pencil"></i></button>`).join('')}</div></div>` : ''}
    ${ch.length ? `<div class="sec">${ch.length} ${ch.length === 1 ? 'giorno cambia' : 'giorni cambiano'}</div><div class="card">${ch.map(x => { const d = parse(x.ds), i = R.L.indexOf(x); return `<button class="li" data-tfx="${i}" style="width:100%;text-align:left;gap:10px;${x.on ? '' : 'opacity:.45'}"><span class="bx ${x.on ? 'on' : ''}" style="${x.on ? 'background:var(--pri)' : ''}">${x.on ? '<i class="ti ti-check" style="font-size:15px"></i>' : ''}</span><span style="width:40px;text-align:center;flex-shrink:0"><b style="display:block;font-size:17px;line-height:1">${d.getDate()}</b><span class="small">${GG[d.getDay()].toLowerCase()}</span></span><span class="sp" style="min-width:0">${x.old ? `<span class="small" style="display:block;text-decoration:line-through">${esc(turnoTxt(x.old))}</span>` : `<span class="small" style="display:block">nuovo</span>`}<b style="color:${x.nw.ignota ? 'var(--red-d)' : 'var(--ink)'}">${esc(nowTxt(x))}</b></span><span class="pl" style="background:var(--pri-l);color:var(--pri-d);font-size:14px">${esc(x.c)}</span></button>`; }).join('')}</div>` : `<div class="card row" style="gap:10px;background:var(--green-l);color:var(--green-d)"><i class="ti ti-circle-check" style="font-size:24px"></i><b class="sp">Nessuna differenza: i turni sono già uguali al foglio</b></div>`}
    ${R.L.some(x => x.same) ? `<p class="small" style="text-align:center">${R.L.filter(x => x.same).length} giorni già uguali, non li tocco.</p>` : ''}
    ${(() => { const nl = Array.from({ length: dim }, (_, i) => i + 1).filter(g => !R.L.some(x => +x.ds.slice(8) === g)); return nl.length ? `<div class="card row" style="gap:8px;background:var(--amber-l);color:var(--amber-d);font-size:13.5px;align-items:flex-start"><i class="ti ti-alert-triangle" style="font-size:19px"></i><span class="sp"><b>Non sono riuscito a leggere ${nl.length === 1 ? 'il giorno' : 'i giorni'} ${nl.join(', ')}</b><br>Restano come sono: se sul foglio c'è un turno, segnalo a mano dal calendario (o rileggi con la riga più larga).</span></div>` : ''; })()}
    ${blocc && n ? `<div class="card row" style="gap:8px;background:var(--amber-l);color:var(--amber-d);font-size:13.5px"><i class="ti ti-lock" style="font-size:19px"></i><span class="sp">${tmNomeU(ymR)} è chiuso: aggiornando lo riapro, poi lo richiudi quando hai controllato.</span></div>` : ''}
    <button class="btn" data-a="turniFotoOk"><i class="ti ti-check"></i>${n ? `${blocc ? 'Riapri e aggiorna' : 'Aggiorna'} ${n} ${n === 1 ? 'giorno' : 'giorni'}` : S.ui.tfImg && S.ui.tfImg.riletto ? 'Fatto' : 'Allega il foglio al mese'}</button><p class="small" style="text-align:center;margin:8px 0 0">Il foglio originale resta allegato a ${tmNome(ymR)}.</p>`); }
function tfReset(auto) { if (!S.ui.tfImg) return; Object.assign(S.ui.tfImg, { yH: null, yR: null, c1: null, cN: null, man: false, cols: null, off: 0, rip: false, auto: false, fine: false, band: .03 }); if (auto) tfTrovaGiorni(); tfStep(); }
function turniFotoOk() {
  const R = S.ui.tfRes, ymR = `${R.anno}-${pad(R.mese)}`, fF = S.ui.tfImg && !S.ui.tfImg.riletto && S.ui.tfImg.f; let n = 0;
  if (R.L.some(x => x.on) && tmDoc(ymR).ok) tmSet(ymR, { ok: '' }); if (fF) tmAllega(ymR, fF);
  R.L.filter(x => x.on).forEach(x => { const ex = turnoRec(x.ds), o = { data: x.ds, tipo: x.nw.tipo, ore: x.nw.ore || '', note: x.nw.note || '', sigla: x.c, mr: !!x.nw.mr, str: ex ? strOre(ex.str) || 0 : 0 }; if (ex) DB.set('turni', ex.id, { ...ex, ...o }); else DB.add('turni', { ...o, t: Date.now() }); n++; });
  S.ui.tfRes = null; S.ui.tfImg = null; closeSheet(); S.ui.tMese = ymR; render(); toast(n ? `${n} ${n === 1 ? 'giorno aggiornato' : 'giorni aggiornati'} · ${MESI[R.mese - 1]}` : `Foglio allegato a ${tmNome(ymR)}`); }
function sigForm(sig, after) { const L = cfg().legenda, cur = Object.entries(L).find(([k]) => tfNorm(k) === tfNorm(sig)), v0 = cur ? cur[1] : {};
  openForm({ title: sig ? `Sigla ${sig}` : 'Nuova sigla', fields: [{ k: 'sigla', l: 'Sigla', req: 1, ph: 'es. 2P, MC, 15.3al' }, { k: 'tipo', l: 'Cos\'è', type: 'seg', opts: [['turno', 'Turno'], ['riposo', 'Riposo'], ['ferie', 'Ferie'], ['permesso', 'Permesso/assenza'], ['malattia', 'Malattia']] }, { k: 'ore', l: 'Orario', ph: '13:00-19:30', show: v => v.tipo === 'turno' }, { k: 'note', l: 'Descrizione (facoltativa)', ph: 'Mancato riposo, congedo…' }],
    val: { sigla: sig || '', tipo: v0.ore ? 'turno' : v0.tipo || (sig ? 'turno' : 'turno'), ore: v0.ore || '', note: v0.note || '' },
    onSave: v => { if (v.tipo === 'turno' && !parseRanges(v.ore).length) return 'Scrivi l\'orario, per esempio 13:00-19:30'; const L2 = { ...cfg().legenda }; if (cur) delete L2[cur[0]];
      L2[v.sigla.trim()] = v.tipo === 'turno' ? { ore: parseRanges(v.ore)[0].replace('–', '-'), note: v.note || '' } : { tipo: v.tipo, note: v.note || '' }; cfgSet({ legenda: L2 }); if (after) setTimeout(after, 50); },
    onDelete: cur ? () => { const L2 = { ...cfg().legenda }; delete L2[cur[0]]; cfgSet({ legenda: L2 }); } : null }); }

/* ---------- BUSTE PAGA ---------- */
const PDFJS_V = '3.11.174'; let pdfjsP = null;
function loadPdfjs() { if (window.pdfjsLib) return Promise.resolve(window.pdfjsLib);
  if (!pdfjsP) pdfjsP = new Promise((res, rej) => { const sc = document.createElement('script'); sc.src = `https://cdnjs.cloudflare.com/ajax/libs/pdf.js/${PDFJS_V}/pdf.min.js`; sc.onload = () => { window.pdfjsLib.GlobalWorkerOptions.workerSrc = `https://cdnjs.cloudflare.com/ajax/libs/pdf.js/${PDFJS_V}/pdf.worker.min.js`; res(window.pdfjsLib); }; sc.onerror = () => { pdfjsP = null; rej(new Error('Non riesco a caricare il lettore PDF')); }; document.head.appendChild(sc); });
  return pdfjsP; }
async function pdfLayout(file) { // testo del PDF riga per riga, rispettando le colonne
  const lib = await loadPdfjs(), doc = await lib.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise; const pages = [];
  for (let i = 1; i <= Math.min(doc.numPages, 6); i++) { const pg = await doc.getPage(i), tc = await pg.getTextContent(), rows = [];
    tc.items.filter(it => it.str.trim()).forEach(it => { const x = it.transform[4], y = it.transform[5]; let r = rows.find(r0 => Math.abs(r0.y - y) < 3); if (!r) rows.push(r = { y, it: [] }); r.it.push({ x, s: it.str.trim(), w: it.width || 0 }); });
    pages.push(rows.sort((a, b) => b.y - a.y).map(r => { r.it.sort((a, b) => a.x - b.x); let line = '', end = null; r.it.forEach(t => { if (end != null) line += t.x - end > 12 ? '   ' : ' '; line += t.s; end = t.x + t.w; }); return line; }).join('\n')); }
  return pages.join('\n\n--- pagina ---\n\n'); }
async function pdfImg(file) { const lib = await loadPdfjs(), doc = await lib.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise, pg = await doc.getPage(1), v0 = pg.getViewport({ scale: 1 }), sc = Math.min(2, 1600 / Math.max(v0.width, v0.height)), v = pg.getViewport({ scale: sc });
  const c = document.createElement('canvas'); c.width = v.width; c.height = v.height; const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); await pg.render({ canvasContext: x, viewport: v }).promise; return c.toDataURL('image/jpeg', .85); }
function imgData(file, mx = 1600, lim = 900000) { return new Promise((res, rej) => { const img = new Image(), u = URL.createObjectURL(file); img.onload = () => { const r = Math.min(1, mx / Math.max(img.width, img.height)), c = document.createElement('canvas'); c.width = Math.round(img.width * r); c.height = Math.round(img.height * r); const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(u); let q = .8, out = c.toDataURL('image/jpeg', q); while (out.length > lim && q > .35) { q -= .1; out = c.toDataURL('image/jpeg', q); } res(out); }; img.onerror = () => rej(new Error('Non riesco ad aprire la foto')); img.src = u; }); }
const bpNum = s => { const n = parseFloat(String(s).replace(/\./g, '').replace(',', '.')); return isFinite(n) ? n : 0; };
function bpParse(T) { // lettura diretta dei totali: competenze − trattenute = netto
  const L = T.split('\n'), AM = /-?\d{1,3}(?:\.\d{3})*,\d{2}/g, o = {}, MM = MESI.map(m => m.toUpperCase());
  const mm = T.toUpperCase().match(new RegExp(`\\b(${MM.join('|')}|TREDICESIMA|QUATTORDICESIMA)\\b[\\s\\S]{0,40}?\\b(20\\d\\d)\\b`)); if (mm) { o.anno = +mm[2]; if (mm[1] === 'TREDICESIMA') { o.mensilita = 'tredicesima'; o.mese = 12; } else if (mm[1] === 'QUATTORDICESIMA') { o.mensilita = 'quattordicesima'; o.mese = 6; } else o.mese = MM.indexOf(mm[1]) + 1; }
  const after = (rx, n = 4) => { for (let i = L.length - 1; i >= 0; i--) if (rx.test(L[i])) { for (let k = 0; k <= n && i + k < L.length; k++) { const a = (k ? L[i + k] : L[i].split(rx).pop()).match(AM); if (a) return a.map(bpNum); } } return null; };
  const net = after(/NETTO\s*(IN\s*)?(BUSTA|A\s*PAGARE|DEL\s*MESE|DA\s*PAGARE|MESE)\b/), tot = after(/TOTAL[EI](\s+COMPETENZE)?\b(?!\s*RETRIBUZ)/);
  if (net) o.netto = net[net.length - 1];
  { // cedolino ASM (studio Carpita): intestazioni con le lettere spaziate, "IBAN TOTALI" e "NETTO BUSTA" con i valori nella riga sotto
    const sq = l => l.replace(/\s+/g, '').toUpperCase(), iT = L.findIndex(l => /^(IBAN)?TOTALI$/.test(sq(l))), iN = L.findIndex(l => sq(l) === 'NETTOBUSTA');
    const tt = iT >= 0 ? (L[iT + 1] || '').match(AM) : null, nn = iN >= 0 ? sq(L[iN + 1] || '').match(/^-?\d{1,3}(?:\.\d{3})*,\d{2}$/) : null;
    if (tt && tt.length >= 2 && nn) { const c = bpNum(tt[0]), t = bpNum(tt[1]), n = bpNum(nn[0]); if (Math.abs(c - t - n) <= 1.5) { o.lordo = c; o.trattenute = t; o.netto = n; } } }
  if (tot && tot.length >= 2 && !o.lordo) { const [c, t] = tot.slice(-2); if (!o.netto || Math.abs(c - t - o.netto) <= 1.5) { o.lordo = c; o.trattenute = t; if (!o.netto) o.netto = Math.round((c - t) * 100) / 100; } }
  const one = rx => { const m = T.match(rx); return m ? bpNum(m[1]) : 0; };
  o.irpef = one(/RITENUTE\s+IRPEF[^\d\n]*?(\d{1,3}(?:\.\d{3})*,\d{2})/i) || one(/IRPEF\s+NETTA[^\d\n]*?(\d{1,3}(?:\.\d{3})*,\d{2})/i);
  o.contributi = Math.round((one(/CONTRIBUTI\s+(?:INPS|PREVIDENZIALI|IVS)[^\d\n]*?(\d{1,3}(?:\.\d{3})*,\d{2})/i) + one(/CONTRIBUTI\s+ALTRI\s+ENTI[^\d\n]*?(\d{1,3}(?:\.\d{3})*,\d{2})/i)) * 100) / 100;
  o.tfr = one(/COMUNICAZIONE\s+T\.?F\.?R\.?[^\d\n]*?(\d{1,3}(?:\.\d{3})*,\d{2})/i) || one(/(?:QUOTA|ACCANTONAMENTO)\s+T\.?F\.?R\.?[^\d\n]*?(\d{1,3}(?:\.\d{3})*,\d{2})/i);
  if (!o.tfr) { const i = L.findIndex(l => /TFR\s+MATURATO\s+MESE/i.test(l)); if (i >= 0) { const H = L[i], cols = ['RETRIBUZIONE UTILE TFR', 'TFR MATURATO MESE', 'TFR SPETTANTE'].filter(c => H.toUpperCase().includes(c)), k = cols.indexOf('TFR MATURATO MESE');
    for (let j = i + 1; j < Math.min(L.length, i + 4); j++) { const a = (L[j].match(AM) || []).map(bpNum); if (a.length >= cols.length) { o.tfr = a[a.length - cols.length + k]; break; } } } }
  if (!o.mensilita) { const ag = [[/\b(14\s*[ªA°^.]?\s*MENS|QUATTORDICESIMA|MENSILIT[AÀ]'?\s+AGGIUNTIVA|RATEO\s+14)/i, 'quattordicesima'], [/\b(13\s*[ªA°^.]?\s*MENS|TREDICESIMA|GRATIFICA\s+NATALIZIA|RATEO\s+13)/i, 'tredicesima']];
    for (const [rx, k] of ag) { const l = L.find(x => rx.test(x) && !/MATURAT|RESIDU|GODUT|SPETTANT|ACCANTON/i.test(x) && (x.match(AM) || []).some(a => bpNum(a) >= 100)); if (l) { const a = (l.match(AM) || []).map(bpNum).filter(v => v >= 100); o.agg = k; o.aggEur = a[a.length - 1]; break; } } }
  o.saldi = bpSaldi(L); o.paga = bpPaga(L);
  o.ok = !!(o.netto && o.lordo && Math.abs(o.lordo - o.trattenute - o.netto) <= 1.5); return o; }
/* ferie, permessi, ex festività: riga "g 7,20 19,18 26,38 30,54" sotto l'intestazione. Le colonne vuote non ci sono nel testo:
   le riconosco con il conto anno prec. + maturato − goduto = residuo (l'ultima, se c'è, è la proiezione a fine anno) */
/* livello, retribuzione di fatto, paga oraria e giornaliera, voci fisse del mese (RETR.TAB., CONTING., scatti…) */
function bpPaga(L) { const o = {}, M = '(\\d{1,3}(?:\\.\\d{3})*,\\d{2})';
  for (const l of L) { const m = l.match(new RegExp(`^\\s*([A-Z]{0,2}\\d{1,3}[A-Z]?)\\s+(.+?)\\s+(?:Fissa\\s+mensile|Mensile|Fissa)?\\s*${M}\\s+(\\d{1,3},\\d{3,5})\\s+${M}`, 'i'));
    if (m && !/^\d{4}$/.test(m[1])) { const pre = `${m[1]} ${m[2].replace(/\s*(Fissa\s*mensile|Mensile)\s*$/i, '')}`.trim(), lv = pre.match(/\b([A-Z]\d{2,3})\b/); o.liv = lv ? lv[1] : m[1]; o.qual = (lv ? pre.slice(pre.indexOf(lv[1]) + lv[1].length) : m[2]).replace(/\s*(Fissa\s*mensile|Mensile)\s*$/i, '').trim(); o.fatto = bpNum(m[3]); o.oraria = bpNum(m[4]); o.giorn = bpNum(m[5]); break; } }
  for (const l of L) { const m = l.match(/\b\d{2}\/\d{2}\/\d{4}\s+(\d{1,2})\s+(\d{2})\/(20\d{2})\b/); if (m) { o.scatti = +m[1]; o.prossScatto = `${m[3]}-${m[2]}`; break; } } // dopo la data di assunzione convenzionale: n. scatti e mese del prossimo
  const el = []; L.forEach(l => { const m = l.match(/(?:\bMC\d+\s+)?([A-Z][A-Z.' ]{1,30}?)\s*\(\s*Mese\s*p\.\s*(\d{1,3}(?:\.\d{3})*,\d{2})\s*\)/); if (m && !/TOTALE/.test(m[1])) el.push({ d: m[1].trim(), e: bpNum(m[2]) }); }); if (el.length) o.el = el;
  return Object.keys(o).length ? o : null; }
function bpSaldi(L) { const sq = l => l.replace(/\s+/g, '').toUpperCase(), out = {}, K = [['ferie', /^FERIE/], ['permessi', /^PERMESSI/], ['exfest', /^EXFEST/], ['rol', /^R\.?O\.?L\.?$/]];
  L.forEach((l, i) => { const k = K.find(([, rx]) => rx.test(sq(l))); if (!k || out[k[0]]) return; const nx = (L[i + 1] || '').trim(), m = nx.match(/^(g|h)\s+(.*)$/i); if (!m) return;
    const n = (m[2].match(/-?\d{1,3}(?:\.\d{3})*,\d{2}/g) || []).map(bpNum); if (n.length < 2 || n.length > 5) return;
    const cols = ['prec', 'mat', 'god', 'res', 'proj']; let best = null;
    (function pick(st, sel) { if (best) return; if (sel.length === n.length) { const o = {}; sel.forEach((c, j) => o[c] = n[j]); if (o.res != null && Math.abs((o.prec || 0) + (o.mat || 0) - (o.god || 0) - o.res) < 0.02) best = o; return; } for (let c = st; c < cols.length; c++) pick(c + 1, [...sel, cols[c]]); })(0, []);
    if (best) out[k[0]] = { u: m[1].toLowerCase(), ...best }; });
  return Object.keys(out).length ? out : null; }
/* voci della busta: descrizione, quantità, base (con tutti i decimali) e importo */
function bpVoci(T) { const NUM = /-?\d{1,3}(?:\.\d{3})*,\d+/g, out = [];
  String(T || '').split('\n').forEach(l => { const a = [...l.matchAll(NUM)]; if (!a.length) return; const d = l.slice(0, a[0].index).replace(/[*|]/g, ' ').replace(/\(.*$/, '').replace(/\s+/g, ' ').trim().replace(/^\d{2,5}\s+(?=[A-Z])/, ''); // senza il codice voce (2117 RIPOSI → RIPOSI)
    if (!/[A-Z]{3}/.test(d) || d.length > 60) return; const v = a.map(x => x[0]), dec = s0 => (s0.split(',')[1] || '').length;
    const q = num(v[0]), bi = v.findIndex((x, i) => i > 0 && dec(x) >= 3), b = bi > 0 ? num(v[bi]) : 0, bs = bi > 0 ? v[bi] : '', e = v.length > 1 && dec(v[v.length - 1]) === 2 ? num(v[v.length - 1]) : 0;
    out.push({ d, q, b, bs, e }); });
  return out.slice(0, 60); }
const aiSaldi = r => { const S0 = r.saldi || {}, o = {}; [['ferie', 'g'], ['permessi', 'g'], ['exfest', 'h'], ['rol', 'h']].forEach(([k, u]) => { const x = S0[k]; if (x && x.residuo != null && isFinite(num(x.residuo))) o[k] = { u, res: num(x.residuo), mat: num(x.maturato), god: num(x.goduto), prec: num(x.anno_precedente) }; }); return Object.keys(o).length ? o : null; };
const aiVoci = r => (r.voci || []).map(v => ({ d: String(v.descrizione || ''), q: num(v.quantita), b: num(v.base), bs: String(v.base || ''), e: num(v.importo) })).filter(v => v.d);
const PG_VOCI = [
  ['gg', 'Turno ciclico (giorni lavorati)', /TURNO\s*CICLICO/i, 'giorni'], ['gg2', 'Indennità di rischio', /IND(ENNIT[AÀ]'?)?\.?\s*DI\s*RISCHIO/i, 'giorni'],
  ['rip', 'Riposi', /^(\d+\s+)?RIPOSI\b/i, 'giorni'], ['dom', 'Indennità domenicale', /DOMENICAL/i, 'domeniche'], ['fest', 'Lavoro festivo', /LAVORO\s+FESTIVO/i, 'giornate'],
  ['not', 'Lavoro notturno', /LAVORO\s+NOTTURNO/i, 'ore'], ['str', 'Straordinario', /STRAORDINARIO/i, 'ore'], ['mr', 'Mancato riposo', /MANCATO\s+RIPOSO/i, 'giorni'],
  ['p104', 'Permessi legge 104', /L\.?\s*104/i, 'giorni'], ['cstr', 'Congedo straordinario', /CONGEDO\s+STRAORD/i, 'giorni'], ['cpar', 'Congedo parentale', /CONG(EDO|\.)\s*PARENT/i, 'giorni']];
/* che assenza è un giorno di permesso: 104, congedo straordinario (151/2001), congedo parentale */
const assenza = x => { if (!x || x.tipo !== 'permesso') return ''; const t = `${x.note || ''} ${x.sigla || ''}`; return /104/.test(t) ? 'p104' : /straord/i.test(t) || /^cs$/i.test(x.sigla || '') ? 'cstr' : /parental/i.test(t) || /^cp$/i.test(x.sigla || '') ? 'cpar' : ''; };
const hasPgVoci = V => (V || []).some(v => PG_VOCI.some(([, , rx]) => rx.test(v.d)));
const bpExtra = d => d.mensilita === 'tredicesima' ? '13ª' : d.mensilita === 'quattordicesima' ? '14ª' : '';
const bpAgg = d => d.agg === 'quattordicesima' ? '14ª' : d.agg === 'tredicesima' ? '13ª' : '';
const bpNome = d => bpExtra(d) ? `${d.mensilita === 'tredicesima' ? 'Tredicesima' : 'Quattordicesima'} ${d.anno}` : `${MESI[(d.mese || 1) - 1]} ${d.anno}`;
const bpOf = y => S.buste.filter(d => !y || +d.anno === y).sort((a, b) => (+a.anno - +b.anno) || (+a.mese || 13) - (+b.mese || 13) || String(a.mensilita).localeCompare(b.mensilita));
const bpMese = ym => S.buste.find(d => +d.anno === +ym.slice(0, 4) && +d.mese === +ym.slice(5, 7) && (d.mensilita || 'ordinaria') === 'ordinaria') || null;

SCREENS.buste = () => {
  const all = bpOf(), y0 = +today().slice(0, 4), Y = [...new Set([y0, ...all.map(d => +d.anno)])].filter(Boolean).sort((a, b) => b - a), y = Y.includes(S.ui.bpY) ? S.ui.bpY : Y[0];
  const B = bpOf(y), Bp = bpOf(y - 1), sum = (L, k) => L.reduce((a, d) => a + num(d[k]), 0), net = sum(B, 'netto'), lor = sum(B, 'lordo'), tr = sum(B, 'trattenute');
  const ord = B.filter(d => !bpExtra(d) && num(d.netto)), ordN = ord.filter(d => !bpAgg(d)), media = ordN.length ? sum(ordN, 'netto') / ordN.length : 0;
  const mesiB = new Set(B.map(d => +d.mese + (bpExtra(d) ? 'x' : ''))), prevSame = Bp.filter(d => mesiB.has(+d.mese + (bpExtra(d) ? 'x' : ''))), dPrev = prevSame.length && sum(prevSame, 'netto') ? (net / sum(prevSame, 'netto') - 1) * 100 : null;
  const last = ord[ord.length - 1];
  const maxM = y === y0 ? +today().slice(5, 7) : 12, rows = [];
  for (let m = 1; m <= maxM; m++) { const O = B.filter(d => +d.mese === m && !bpExtra(d)), X = B.filter(d => +d.mese === m && bpExtra(d)); if (O.length) O.forEach((d, k) => rows.push(k ? d : { ...d, _ex: X })); else if (X.length || (!preAssM(`${y}-${pad(m)}`) && !tmFuori(`${y}-${pad(m)}`))) rows.push({ manca: m, _ex: X }); }
  B.filter(d => !d.mese).forEach(d => rows.push(d));
  const row0 = d => d.manca ? `<button class="li" data-bpup="${y}-${pad(d.manca)}" style="width:100%;text-align:left;opacity:.75"><span class="mbtn" style="border:1.5px dashed var(--line2);color:var(--ink3)">${MESI3[d.manca - 1]}</span><span class="sp small" style="font-weight:700">Busta di ${MESI[d.manca - 1].toLowerCase()} da caricare</span><i class="ti ti-upload" style="color:var(--pri)"></i></button>`
    : `<button class="li" data-bp="${d.id}" style="width:100%;text-align:left"><span class="mbtn" style="background:${bpExtra(d) ? 'var(--purple-l)' : 'var(--pri-l)'};color:${bpExtra(d) ? 'var(--purple-d)' : 'var(--pri-d)'}">${bpExtra(d) || MESI3[(d.mese || 1) - 1]}<small>${d.anno}</small></span><span class="sp"><b>${esc(bpNome(d))}</b>${bpAgg(d) || (d._ex || []).length ? ` <span class="pl" style="background:var(--purple);color:#fff;font-size:11px">+ ${[bpAgg(d), ...(d._ex || []).map(bpExtra)].filter(Boolean).join(' + ')}</span>` : ''}<span class="small" style="display:block">${num(d.lordo) ? 'Lordo ' + eur(d.lordo) : ''}${num(d.trattenute) ? ' · trattenute ' + eur(d.trattenute) : ''}${!num(d.netto) ? '<b style="color:var(--red-d)">da completare</b>' : ''}</span>${pgBadge(d)}</span><span style="text-align:right"><b style="font-size:16px;white-space:nowrap">${num(d.netto) ? eur(d.netto) : '—'}</b>${d.file ? '<i class="ti ti-paperclip" title="File della busta allegato" style="display:block;font-size:17px;color:var(--pri);margin-top:3px"></i>' : ''}</span></button>`;
  const subEx = x => `<button class="li" data-bp="${x.id}" style="width:100%;text-align:left;padding:8px 10px;margin:-4px 0 8px;border:none;border-radius:12px;background:var(--purple-l);color:var(--purple-d);gap:10px"><i class="ti ti-gift" style="font-size:20px"></i><span class="sp"><b style="font-size:14px">${x.mensilita === 'tredicesima' ? 'Tredicesima' : 'Quattordicesima'}</b><span class="small" style="display:block;color:inherit">${num(x.lordo) ? 'Lordo ' + eur(x.lordo) : ''}${num(x.trattenute) ? ' · trattenute ' + eur(x.trattenute) : ''}</span></span><span style="text-align:right"><b style="white-space:nowrap">${num(x.netto) ? eur(x.netto) : '—'}</b>${x.file ? '<i class="ti ti-paperclip" style="display:block;font-size:16px;margin-top:2px"></i>' : ''}</span></button>`;
  const row = d => { const X = d._ex || [], tot = X.length && !d.manca ? num(d.netto) + X.reduce((a, x) => a + num(x.netto), 0) : 0;
    return X.length ? `<div style="border-bottom:1px solid var(--line)">${row0(d).replace(/^<button class="li" ([^>]*?)style="/, '<button class="li" $1style="border-bottom:none;')}${X.map(subEx).join('')}${tot ? `<p class="small" style="margin:-2px 2px 10px;text-align:right">Totale del mese <b>${eur(tot)}</b></p>` : ''}</div>` : row0(d); };
  const anni = [...new Set(all.map(d => +d.anno))].sort((a, b) => b - a);
  return hdr('Buste paga', 'Stipendi, riepilogo e TFR', 'ti-file-dollar') +
    `<div class="ch">${Y.map(v => `<button data-bpy="${v}" class="${v === y ? 'on' : ''}">${v}</button>`).join('')}</div>` +
    `<div class="split"><div>` + `<div class="hero"><div class="lab">Netto incassato nel ${y}${B.length ? ` · ${B.length} ${B.length === 1 ? 'busta' : 'buste'}` : ''}</div><div class="big">${eur(net)}</div>
      ${dPrev != null ? `<div style="font-size:13px;font-weight:800;opacity:.95;margin-top:2px">${dPrev >= 0 ? '▲' : '▼'} ${Math.abs(dPrev).toFixed(1).replace('.', ',')}% rispetto agli stessi mesi del ${y - 1}</div>` : ''}
      <div class="row" style="gap:6px;margin-top:10px;flex-wrap:wrap"><span class="hpill">Lordo ${eur0(lor)}</span><span class="hpill">Trattenute ${eur0(tr)}</span>${lor ? `<span class="hpill">Netto = ${Math.round(net / lor * 100)}% del lordo</span>` : ''}</div></div>` +
    (B.length ? `<div class="kpis"><div class="kpi"><i class="ti ti-chart-bar" style="color:var(--pri)"></i><b>${eur0(media)}</b><span>media al mese</span></div><div class="kpi"><i class="ti ti-calendar-dollar" style="color:var(--green)"></i><b>${last ? eur0(last.netto) : '—'}</b><span>ultima busta</span></div><div class="kpi"><i class="ti ti-receipt-tax" style="color:var(--amber)"></i><b>${eur0(sum(B, 'irpef'))}</b><span>IRPEF dell'anno</span></div></div><div class="card">${bpChart(B, y)}</div>` : '') +
    tfrCard(B, y) + saldiCard() + `</div><div>` + (y === +today().slice(0, 4) ? [ymAdd(today().slice(0, 7), -1), today().slice(0, 7)].filter(ym => !bpMese(ym)).map(stimaCard).join('') : '') +
    sezR('mesi', 'ti-list', 'Mese per mese', rows.length ? `<div class="card">${rows.slice().reverse().map(row).join('')}</div>` : '', true, `${B.length} ${B.length === 1 ? 'busta' : 'buste'} · mostra`) +
    (rows.length ? '' : empty('ti-file-dollar', 'Nessuna busta', 'Carica i PDF o le foto delle buste paga: leggo da solo netto, lordo, trattenute e le voci.')) +
    `<button class="btn" data-bpup="1"><i class="ti ti-upload"></i>Carica buste paga</button><p class="small" style="text-align:center;margin-top:6px">PDF (fino a 740 KB) o foto · puoi sceglierne anche più di una insieme. Il file resta salvato nell'app.</p>` +
    `<div class="sec"><i class="ti ti-report"></i>Riepilogo del ${y}</div><div class="card"><p class="small" style="margin:0 0 10px">Mese per mese: giorni lavorati, notturni, festivi, straordinari, netto, lordo, TFR ed esito del controllo. Da tenere o portare all'ufficio paghe.</p><div class="gr2"><button class="btn ghost" data-riepx="${y}" style="margin:0"><i class="ti ti-file-spreadsheet"></i>Excel</button><button class="btn ghost" data-riepp="${y}" style="margin:0"><i class="ti ti-printer"></i>Stampa / PDF</button></div></div>` +
    (anni.length > 1 ? `<div class="sec"><i class="ti ti-calendar-stats"></i>Anno per anno</div><div class="card"><table class="tbl"><tr><th>Anno</th><th>Buste</th><th>Lordo</th><th>Netto</th></tr>${anni.map(a => { const L = bpOf(a); return `<tr data-bpy="${a}" style="cursor:pointer"><td><b>${a}</b></td><td>${L.length}</td><td>${eur0(sum(L, 'lordo'))}</td><td><b>${eur0(sum(L, 'netto'))}</b></td></tr>`; }).join('')}</table></div>` : '') + `</div></div>`;
};
function bpChart(B, y) {
  const M = Array.from({ length: 12 }, (_, i) => { const L = B.filter(d => +d.mese === i + 1); return { n: L.reduce((a, d) => a + num(d.netto), 0), l: L.reduce((a, d) => a + num(d.lordo), 0), x: L.some(d => bpExtra(d) || bpAgg(d)) }; });
  const mx = Math.max(1, ...M.map(v => Math.max(v.n, v.l))), W = 340, H = 140, bw = W / 12, kE = n => n >= 1000 ? (Math.round(n / 100) / 10).toString().replace('.', ',') + 'k' : String(Math.round(n));
  return `<div class="row" style="margin-bottom:4px"><b class="sp" style="font-size:14px">Netto e lordo, mese per mese</b></div><svg viewBox="0 0 ${W} ${H + 34}" style="width:100%;height:auto" role="img" aria-label="Netto e lordo mese per mese nel ${y}">${M.map((v, i) => { const x = i * bw + 4, hl = v.l / mx * H, hn = v.n / mx * H;
    return `${v.l ? `<rect x="${x}" y="${H - hl + 14}" width="${bw - 8}" height="${hl}" rx="5" style="fill:var(--pri-l)"/>` : ''}${v.n ? `<rect x="${x + 3}" y="${H - hn + 14}" width="${bw - 14}" height="${hn}" rx="4" style="fill:${v.x ? '#8B5CF6' : 'var(--pri)'}"/><text x="${x + (bw - 8) / 2}" y="${H - Math.max(hl, hn) + 9}" text-anchor="middle" font-size="9" font-weight="800" style="fill:var(--ink2)">${kE(v.n)}</text>` : ''}<text x="${x + (bw - 8) / 2}" y="${H + 28}" text-anchor="middle" font-size="10.5" font-weight="800" style="fill:var(--ink3)">${'GFMAMGLASOND'[i]}</text>`; }).join('')}</svg>
  <div class="row small" style="justify-content:center;gap:12px;font-weight:700;flex-wrap:wrap"><span class="row" style="gap:5px"><span style="width:10px;height:10px;border-radius:3px;background:var(--pri)"></span>Netto</span><span class="row" style="gap:5px"><span style="width:10px;height:10px;border-radius:3px;background:var(--pri-l)"></span>Lordo</span><span class="row" style="gap:5px"><span style="width:10px;height:10px;border-radius:3px;background:#8B5CF6"></span>Con 13ª/14ª</span></div>`; }
/* TFR: dove va (scelto all'accesso). Se passa dall'azienda al fondo, quello in azienda resta fermo a quanto maturato fino a quel mese
   (o all'importo scritto a mano) e da quel mese in poi si spuntano i versamenti nel fondo */
const bYm = d => `${d.anno}-${pad(+d.mese || 1)}`;
/* storico del TFR: periodi { dal: 'AAAA-MM' ('' = dall'inizio), dove: azienda|fondo, nome: nome del fondo }.
   Ogni busta va nel periodo del suo mese, a meno che non sia stata segnata a mano */
const legacyPer = c => !c.tfrDove ? [] : c.tfrDove === 'azienda' ? [{ dal: '', dove: 'azienda', nome: '' }] : c.tfrDal ? [{ dal: '', dove: 'azienda', nome: '' }, { dal: c.tfrDal, dove: 'fondo', nome: c.tfrNome || '' }] : [{ dal: '', dove: 'fondo', nome: c.tfrNome || '' }];
const tfrPer = () => { const c = cfg(); return (Array.isArray(c.tfrPer) && c.tfrPer.length ? c.tfrPer : legacyPer(c)).slice().sort((a, b) => (a.dal || '') < (b.dal || '') ? -1 : 1); };
function tfrInfo() { const c = cfg(), P = tfrPer(), T = S.buste.filter(d => num(d.tfr) && !bpExtra(d)), perOf = ym => P.filter(p => (p.dal || '') <= ym).pop() || P[0] || null;
  const cur = perOf(today().slice(0, 7)), dove = cur ? cur.dove : '', auto = d => (perOf(bYm(d)) || {}).dove || '', dov = d => d.tfrDove || auto(d);
  const az = T.filter(d => dov(d) === 'azienda'), fo = T.filter(d => dov(d) === 'fondo'), man = !!num(c.tfrAz) && P.some(p => p.dove === 'fondo');
  const azTot = man ? num(c.tfrAz) + az.filter(d => d.tfrDove === 'azienda' && auto(d) === 'fondo').reduce((a, d) => a + num(d.tfr), 0) : az.reduce((a, d) => a + num(d.tfr), 0);
  const per = P.map((p, i) => { const fine = P[i + 1] ? ymAdd(P[i + 1].dal, -1) : '', B = T.filter(d => (p.dal || '') <= bYm(d) && (!fine || bYm(d) <= fine) && dov(d) === p.dove);
    return { ...p, i, fine, att: p === cur, B, tot: B.reduce((a, d) => a + num(d.tfr), 0), ver: B.filter(d => d.tfrOk).reduce((a, d) => a + num(d.tfr), 0) }; });
  const fFondo = P.find(p => p.dove === 'fondo'), dal = fFondo ? fFondo.dal : '';
  return { dove, cur, dal, az, fo, azTot, man, dov, per, fondo: d => fo.includes(d) }; }
const perNome = p => p.dove === 'azienda' ? 'In azienda' : p.nome ? `Fondo ${esc(p.nome)}` : 'Fondo pensione';
const perQuando = p => `${p.dal ? MESI3[+p.dal.slice(5) - 1].toLowerCase() + ' ' + p.dal.slice(0, 4) : 'dall\'inizio'}${p.fine ? ' – ' + MESI3[+p.fine.slice(5) - 1].toLowerCase() + ' ' + p.fine.slice(0, 4) : p.dal > today().slice(0, 7) ? ' · da venire' : ' · attuale'}`;
/* aggiungo o modifico un periodo dello storico */
function tfrCambio(i) { const P = tfrPer(), p0 = i != null ? P[i] : null, t = today(), y0 = +t.slice(0, 4), nx = ymAdd(t.slice(0, 7), 1);
  openForm({ title: p0 ? 'Modifica periodo del TFR' : 'Cambio del TFR', saveLabel: 'Salva',
    fields: [{ k: 'h0', type: 'note', l: p0 ? 'Modifica da quando vale, dove va il TFR e il nome del fondo.' : 'Scegli da quale mese cambia: i mesi prima restano nello storico con il fondo (o l\'azienda) di prima.' },
      { k: 'inizio', l: 'Vale', type: 'seg', opts: [['dal', 'Da un mese preciso'], ['sempre', 'Dall\'inizio']], show: () => !!p0 && i === 0 },
      { k: 'dm', l: 'Dal mese', type: 'select', opts: MESI.map((m, k) => [String(k + 1), m]), show: v => !(p0 && i === 0 && v.inizio === 'sempre') },
      { k: 'dy', l: 'dell\'anno', type: 'select', opts: Array.from({ length: 10 }, (_, k) => [String(y0 + 1 - k), String(y0 + 1 - k)]), show: v => !(p0 && i === 0 && v.inizio === 'sempre') },
      { k: 'dove', l: 'Il TFR va', type: 'seg', opts: [['fondo', 'In un fondo pensione'], ['azienda', 'In azienda']] },
      { k: 'nome', l: 'Nome del fondo', ph: 'es. Priamo, Cometa, Fondo Pensione Aperto…', show: v => v.dove === 'fondo' }],
    val: { inizio: p0 && !p0.dal ? 'sempre' : 'dal', dm: String(p0 && p0.dal ? +p0.dal.slice(5) : +nx.slice(5)), dy: String(p0 && p0.dal ? +p0.dal.slice(0, 4) : +nx.slice(0, 4)), dove: p0 ? p0.dove : 'fondo', nome: p0 ? p0.nome || '' : '' },
    onSave: v => { const dal = p0 && i === 0 && v.inizio === 'sempre' ? '' : `${v.dy}-${pad(+v.dm)}`, np = { dal, dove: v.dove, nome: v.dove === 'fondo' ? (v.nome || '').trim() : '' };
      let Q = P.filter((q, k) => k !== i && (q.dal || '') !== dal); Q.push(np); Q = Q.sort((a, b) => (a.dal || '') < (b.dal || '') ? -1 : 1);
      if (Q[0].dal) Q.unshift({ dal: '', dove: 'azienda', nome: '' }); // prima del primo periodo il TFR resta in azienda
      cfgSet({ tfrPer: Q, tfrDove: Q[Q.length - 1].dove }); toast('Storico del TFR aggiornato'); },
    onDelete: p0 && P.length > 1 ? () => { const Q = P.filter((q, k) => k !== i); if (!Q[0].dal) { } else Q[0] = { ...Q[0], dal: '' }; cfgSet({ tfrPer: Q }); toast('Periodo tolto dallo storico'); } : null }); }
function tfrScelta(primo) { const c = cfg(), t = today(), y0 = +t.slice(0, 4), dal = c.tfrDal || '';
  openForm({ title: primo ? 'Due cose per iniziare' : 'Dove va il tuo TFR?', saveLabel: 'Salva',
    fields: [...(primo ? [{ k: 'qa', l: 'Quando sei stato assunto?', type: 'seg', opts: [['ora', 'La scrivo ora'], ['dopo', 'La inserisco dopo']] }, { k: 'assunto', l: 'Data di assunzione', type: 'date', show: v => v.qa !== 'dopo' }, { k: 'ha', type: 'note', l: 'Prima di questa data il calendario resta spento e non ti chiedo le buste.', show: v => v.qa !== 'dopo' }, { k: 'hb', type: 'note', l: 'Nessun problema: la trovi in Profilo › Data di assunzione e te la ricordo tra le cose da fare.', show: v => v.qa === 'dopo' }] : []),{ k: 'dove', l: 'Il TFR', type: 'seg', opts: [['azienda', 'Resta in azienda'], ['fondo', 'Va in un fondo pensione']] },
      { k: 'h1', type: 'note', l: 'L\'app somma il TFR di ogni busta: è quello che hai accumulato in azienda.', show: v => v.dove === 'azienda' },
      { k: 'prima', l: 'Prima stava in azienda?', type: 'seg', opts: [['no', 'No, sempre nel fondo'], ['si', 'Sì, poi l\'ho spostato']], show: v => v.dove === 'fondo' },
      { k: 'dm', l: 'Va nel fondo dal mese', type: 'select', opts: MESI.map((m, i) => [String(i + 1), m]), show: v => v.dove === 'fondo' && v.prima === 'si' },
      { k: 'dy', l: 'dell\'anno', type: 'select', opts: Array.from({ length: 12 }, (_, i) => [String(y0 - i), String(y0 - i)]), show: v => v.dove === 'fondo' && v.prima === 'si' },
      { k: 'az', l: 'TFR rimasto in azienda (€, facoltativo)', type: 'number', ph: 'es. 250', show: v => v.dove === 'fondo' && v.prima === 'si' },
      { k: 'h2', type: 'note', l: 'Se non lo scrivi, l\'app somma il TFR delle buste caricate prima di quel mese. Quella cifra resta ferma in azienda; dalle buste successive potrai segnare il TFR come versato nel fondo.', show: v => v.dove === 'fondo' && v.prima === 'si' }],
    val: { qa: 'ora', assunto: c.assunto || '', dove: c.tfrDove || '', prima: dal ? 'si' : 'no', dm: String(dal ? +dal.slice(5) : +t.slice(5, 7)), dy: String(dal ? +dal.slice(0, 4) : y0), az: num(c.tfrAz) ? f2(c.tfrAz).replace(/\./g, '') : '' },
    onSave: v => { if (!v.dove) return 'Scegli dove va il TFR'; if (primo) { if (v.qa === 'dopo') cfgSet({ setup: 1 }); else { if (!v.assunto) return 'Scrivi la data di assunzione oppure scegli «La inserisco dopo»'; if (v.assunto > today()) return 'La data di assunzione non può essere nel futuro'; cfgSet({ assunto: v.assunto, setup: 1 }); } }
      const nv = v.dove === 'azienda' ? { tfrDove: 'azienda', tfrDal: '', tfrAz: 0 } : v.prima === 'si' ? { tfrDove: 'fondo', tfrDal: `${v.dy}-${pad(+v.dm)}`, tfrAz: num(v.az) || 0 } : { tfrDove: 'fondo', tfrDal: '', tfrAz: 0 };
      cfgSet({ ...nv, tfrPer: legacyPer(nv) });
      toast('Impostazione del TFR salvata'); } }); }
function tfrCard(B, y) { const I = tfrInfo(), F = I.fo.filter(d => +d.anno === y);
  const cambia = `<div class="gr2" style="margin-top:10px"><button class="btn ghost" data-a="tfrCambio" style="margin:0"><i class="ti ti-arrows-exchange"></i>${I.dove === 'azienda' ? 'Passo a un fondo' : 'Cambio fondo'}</button><button class="btn ghost" data-a="tfrAzForm" style="margin:0"><i class="ti ti-building"></i>Rimasto in azienda</button></div>`;
  const storico = I.per.length ? `<div class="sec" style="margin:14px 2px 6px;font-size:12.5px"><i class="ti ti-history"></i>Storico</div>${I.per.slice().reverse().map(p => `<button class="li" data-tfrper="${p.i}" style="width:100%;text-align:left;gap:10px${p.att ? ';background:var(--pri-l);border-radius:12px;padding:10px;border:none' : ''}"><i class="ti ${p.dove === 'azienda' ? 'ti-building' : 'ti-pig-money'}" style="font-size:22px;color:var(--${p.dove === 'azienda' ? 'ink2' : 'pri'})"></i><span class="sp"><b>${perNome(p)}</b>${p.att ? ' <span class="pl" style="background:var(--pri);color:#fff;font-size:10.5px">attuale</span>' : ''}<span class="small" style="display:block">${perQuando(p)}</span></span><span style="text-align:right"><b style="white-space:nowrap">${eur0(p.dove === 'azienda' && I.man && p.i === 0 ? I.azTot : p.tot)}</b>${p.dove === 'fondo' && p.tot ? `<span class="small" style="display:block">${p.ver >= p.tot - .005 ? 'tutto versato' : 'versati ' + eur0(p.ver)}</span>` : ''}</span></button>`).join('')}<p class="small" style="margin:6px 2px 0">Tocca un periodo per correggerlo.</p>` : '';
  let body;
  if (!I.dove) body = `<p style="margin:0 0 10px"><b>Dove va il tuo TFR?</b></p><div class="gr2"><button class="btn ghost" data-tfrset="azienda" style="margin:0"><i class="ti ti-building"></i>Resta in azienda</button><button class="btn ghost" data-tfrset="fondo" style="margin:0"><i class="ti ti-pig-money"></i>In un fondo</button></div>`;
  else { const ok = F.filter(d => d.tfrOk), so = ok.reduce((a, d) => a + num(d.tfr), 0), tot = F.reduce((a, d) => a + num(d.tfr), 0), no = F.filter(d => !d.tfrOk);
    body = `<div class="row" style="gap:10px;margin-bottom:10px"><i class="ti ${I.dove === 'azienda' ? 'ti-building' : 'ti-pig-money'}" style="font-size:26px;color:var(--pri)"></i><span class="sp"><span class="small" style="font-weight:800">Adesso il TFR va</span><b style="display:block;font-size:17px">${I.dove === 'azienda' ? 'in azienda' : I.cur.nome ? 'nel Fondo ' + esc(I.cur.nome) : 'nel fondo pensione'}</b></span></div>` +
      (I.az.length || I.man ? `<div class="row" style="gap:10px;padding:10px 12px;border-radius:14px;background:var(--bg);margin-bottom:12px"><i class="ti ti-lock" style="font-size:22px"></i><span class="sp"><span class="small" style="font-weight:800">${I.dove === 'azienda' ? 'Accumulato in azienda' : 'Rimasto in azienda'}</span><b style="display:block;font-size:18px">${eur(I.azTot)}</b><span class="small">${I.man ? 'importo scritto da te' : `${I.az.length} ${I.az.length === 1 ? 'busta' : 'buste'}`} · quote lorde, senza rivalutazione</span></span></div>` : '') +
      (!F.length ? (I.per.some(p => p.dove === 'fondo') ? `<p class="small" style="margin:0">Nelle buste del ${y} non c'è TFR andato nel fondo.</p>` : '') :
      `<div class="sp"><b style="font-size:17px">${eur(so)} versati nel fondo su ${eur(tot)} nel ${y}</b><div class="small">${ok.length} ${ok.length === 1 ? 'mese' : 'mesi'} su ${F.length} confermati${no.length ? ` · da verificare: ${no.map(d => MESI3[(d.mese || 1) - 1]).join(', ')}` : ' · tutto versato'}</div></div><div class="rbar" style="margin-top:10px"><div style="width:${tot ? Math.round(so / tot * 100) : 0}%;background:var(--green)"></div></div>
      <div class="row" style="gap:6px;flex-wrap:wrap;margin-top:10px">${F.map(d => `<button class="pl" data-tfrok="${d.id}" style="${d.tfrOk ? 'background:var(--green-l);color:var(--green-d)' : 'background:var(--amber-l);color:var(--amber-d)'}"><i class="ti ${d.tfrOk ? 'ti-check' : 'ti-clock'}"></i> ${MESI3[(d.mese || 1) - 1]} ${eur0(d.tfr)}</button>`).join('')}</div><p class="small" style="margin:8px 0 0">Tocca un mese (o apri la busta) quando vedi il versamento nel fondo.</p>`) + storico + cambia; }
  return `<div class="sec"><i class="ti ti-pig-money"></i>TFR</div><div class="card">${body}</div>`; }
/* ============ la mia paga: cosa ho letto dalle buste e da quando cambia ============ */
function pagaDi(d) { const P = d.paga || {}, t = {}; PG_VOCI.forEach(([k, l, rx]) => { if (['p104', 'cstr', 'cpar', 'rip', 'gg2'].includes(k)) return; const v = (d.voci || []).find(z => rx.test(z.d)); if (v && v.b) t[k] = { l: k === 'gg' ? 'Indennità turno ciclico (al giorno)' : l, b: v.b, bs: v.bs }; });
  const ri = (d.voci || []).find(z => /IND\.?\s*DI\s*RISCHIO|INDENNIT.*RISCHIO/i.test(z.d)); if (ri && ri.b) t.gg2 = { l: 'Indennità di rischio (al giorno)', b: ri.b, bs: ri.bs };
  return { P, t }; }
function pagaStorico() { const B = S.buste.filter(d => !bpExtra(d) && ((d.voci || []).length || d.paga)).sort((a, b) => (+a.anno - +b.anno) || (+a.mese - +b.mese)), ev = []; let prev = null, prevD = null;
  B.forEach(d => { const cur = pagaDi(d); if (prev) { const ch = [], P0 = prev.P, P1 = cur.P;
      if (P0.liv && P1.liv && P0.liv !== P1.liv) ch.push(['Livello', P0.liv, P1.liv]);
      if (P0.fatto && P1.fatto && Math.abs(P0.fatto - P1.fatto) > .005) ch.push(['Retribuzione mensile', eur(P0.fatto), eur(P1.fatto)]);
      if (P0.oraria && P1.oraria && Math.abs(P0.oraria - P1.oraria) > .000005) ch.push(['Paga oraria', fq5(P0.oraria), fq5(P1.oraria)]);
      (P1.el || []).forEach(x => { const y = (P0.el || []).find(z => z.d === x.d); if (!y) { if (P0.el) ch.push([x.d, '—', eur(x.e)]); } else if (Math.abs(y.e - x.e) > .005) ch.push([x.d, eur(y.e), eur(x.e)]); });
      Object.keys(cur.t).forEach(k => { const a = prev.t[k], b = cur.t[k]; if (a && b && Math.abs(a.b - b.b) > .000005) ch.push([b.l, a.bs || fq5(a.b), b.bs || fq5(b.b)]); });
      if (ch.length) ev.push({ d, ch, da: prevD }); }
    prev = { P: { ...(prev ? prev.P : {}), ...cur.P }, t: { ...(prev ? prev.t : {}), ...cur.t } }; prevD = d; });
  return { ev, ult: B[B.length - 1] || null, last: prev }; }
const fq5 = v => String(v).replace('.', ',');
/* prossimo scatto di anzianità (dalla busta più recente che lo indica): stesso giorno dell'assunzione, nel mese indicato */
function scattoInfo() { const d = S.buste.filter(x => x.paga && x.paga.prossScatto).sort((a, b) => (+b.anno - +a.anno) || (+b.mese - +a.mese))[0]; if (!d) return null;
  const ym = d.paga.prossScatto, g = assD() ? Math.min(+assD().slice(8), +tmFine(ym).slice(8)) : 1, ds = `${ym}-${pad(g)}`, n = Math.round((parse(ds) - parse(today())) / 864e5);
  return { ds, n, nr: d.paga.scatti, esatto: !!assD() }; }
function scattoBadge() { const s0 = scattoInfo(); if (!s0 || s0.n < 0) return '';
  return `<div class="card row" style="gap:12px;background:linear-gradient(135deg,var(--g1),var(--g2));color:#fff"><i class="ti ti-trending-up" style="font-size:28px"></i><span class="sp"><b style="font-size:16px">${s0.n === 0 ? 'Oggi scatta l\'anzianità!' : `Mancano ${s0.n.toLocaleString('it-IT')} ${s0.n === 1 ? 'giorno' : 'giorni'} al prossimo scatto`}</b><span style="display:block;font-size:13px;opacity:.9">${s0.esatto ? fdate(s0.ds) + ' ' + s0.ds.slice(0, 4) : MESI[+s0.ds.slice(5, 7) - 1] + ' ' + s0.ds.slice(0, 4)} · scatti attuali: ${s0.nr || 0}</span></span></div>`; }
function laMiaPaga() { const { ev, ult, last } = pagaStorico();
  if (!ult) { sheet(`<div class="row" style="margin-bottom:10px"><h2 class="sp">La mia paga</h2><button class="ib" data-a="sheetClose" aria-label="Chiudi"><i class="ti ti-x"></i></button></div><p class="small">Carica una busta paga (meglio il PDF): da lì leggo livello, paga e tariffe di ogni voce.</p>`); return; }
  const P = last.P, T = last.t;
  sheet(`<div class="row" style="margin-bottom:10px"><h2 class="sp">La mia paga</h2><button class="ib" data-a="sheetClose" aria-label="Chiudi"><i class="ti ti-x"></i></button></div>
    ${scattoBadge()}<button class="btn ghost" data-a="rileggiTutte" style="margin:0 0 12px"><i class="ti ti-refresh"></i>${rilTutte ? `Rileggo… ${rilTutte.n}/${rilTutte.tot}` : `Rileggi tutte le buste (${S.buste.filter(d => d.file).length})`}</button>
    <p class="small" style="margin:0 0 10px">Letta dalle tue buste: l'ultima è ${esc(bpNome(ult))}. Il confronto di ogni mese usa sempre le tariffe della busta di quel mese, quindi se cambi livello o arriva un aumento l'app si regola da sola.</p>
    ${P.liv || P.fatto ? `<div class="card"><div class="kpis" style="grid-template-columns:repeat(${P.oraria ? 3 : 2},minmax(0,1fr));margin:0">${P.liv ? `<div class="kpi"><i class="ti ti-badge"></i><b>${esc(P.liv)}</b><span>livello</span></div>` : ''}${P.fatto ? `<div class="kpi"><i class="ti ti-cash"></i><b>${eur0(P.fatto)}</b><span>al mese (lordo)</span></div>` : ''}${P.oraria ? `<div class="kpi"><i class="ti ti-clock"></i><b>${fq5(P.oraria)}</b><span>€ all'ora</span></div>` : ''}</div>${P.qual ? `<p class="small" style="margin:8px 2px 0">${esc(P.qual)}${P.giorn ? ` · ${eur(P.giorn)} al giorno` : ''}${P.scatti ? ` · scatti ${esc(P.scatti)}` : ''}</p>` : ''}
      ${(P.el || []).length ? `<table class="tbl" style="margin-top:10px">${P.el.map(x => `<tr><td>${esc(x.d)}</td><td style="text-align:right">${eur(x.e)}</td></tr>`).join('')}</table>` : ''}</div>` : `<p class="small">Livello e paga base li leggo dal PDF della busta: rileggi l'ultima busta per vederli.</p>`}
    <div class="sec"><i class="ti ti-receipt"></i>Tariffe delle voci</div><div class="card" style="padding:4px 14px">${Object.values(T).map(x => `<div class="dd"><span class="sp">${esc(x.l)}</span><b>€ ${esc(x.bs || fq5(x.b))}</b></div>`).join('') || '<p class="small">Nessuna voce letta finora.</p>'}</div>
    <div class="sec"><i class="ti ti-history"></i>Cambiamenti</div>${ev.length ? ev.slice().reverse().map(e => `<div class="card"><b>Da ${esc(bpNome(e.d))}</b>${e.da && ymAdd(bYm(e.da), 1) !== bYm(e.d) ? `<span class="small" style="display:block">rispetto alla busta di ${esc(bpNome(e.da))}: le buste in mezzo non sono caricate</span>` : ''}${e.ch.map(([l, a, b]) => `<div class="dd"><span class="sp">${esc(l)}</span><span class="small" style="text-decoration:line-through">${esc(a)}</span><i class="ti ti-arrow-right" style="margin:0 4px"></i><b>${esc(b)}</b></div>`).join('')}</div>`).join('') : '<div class="card small">Finora nessun cambiamento tra una busta e l\'altra. Quando cambiano livello, paga o tariffe, lo vedi qui con il mese da cui valgono.</div>'}`); }
function tfrAzForm() { const c = cfg(); openForm({ title: 'TFR rimasto in azienda', fields: [{ k: 'az', l: 'Importo (€)', type: 'number', ph: 'es. 250' }, { k: 'h', type: 'note', l: 'Scrivilo se lo conosci (per esempio dal prospetto dell\'azienda o se mancano buste vecchie). Lascialo vuoto e l\'app somma il TFR delle buste andate in azienda.' }], val: { az: num(c.tfrAz) ? f2(c.tfrAz).replace(/\./g, '') : '' }, onSave: v => { cfgSet({ tfrAz: num(v.az) || 0 }); toast('Salvato'); } }); }
function pgBadge(d) { if ((d.mensilita || 'ordinaria') !== 'ordinaria' || !d.mese) return ''; const ym = `${d.anno}-${pad(+d.mese)}`; if (pgOff(ym)) return ''; const D = pgDiff(ym); if (!D) return '';
  if (!D.K.length) return `<span class="pl" style="margin-top:4px;background:var(--green-l);color:var(--green-d);font-size:11px"><i class="ti ti-circle-check"></i> torna con i turni</span>`;
  const st = PG_ST[pgSt(ym).st]; return `<span class="pl" style="margin-top:4px;background:${st[1]};color:${st[2]};font-size:11px"><i class="ti ${st[3]}"></i> ${st[0]}</span>`; }

/* mese, anno e mensilità come pulsanti grandi: usati nella conferma dopo il caricamento e in Modifica */
function bpCampiMese(yRead) { const y0 = +today().slice(0, 4), Y = [...new Set([y0 + 1, ...Array.from({ length: 8 }, (_, i) => y0 - i), yRead].filter(Boolean))].sort((a, b) => b - a);
  return [{ k: 'mensilita', l: 'Che busta è', type: 'seg', opts: [['ordinaria', 'Mensile'], ['tredicesima', 'Tredicesima'], ['quattordicesima', 'Quattordicesima']] },
    { k: 'mese', l: 'Mese', type: 'seg', cls: 'mgrid', req: 1, opts: MESI3.map((m, i) => [String(i + 1), m]), show: v => (v.mensilita || 'ordinaria') === 'ordinaria' },
    { k: 'anno', l: 'Anno', type: 'seg', cls: 'ygrid', req: 1, opts: Y.map(a => [String(a), String(a)]) }]; }
function bpConferma(r, f, i, n, hint) { return new Promise(res => {
  const m = +r.mese || (hint ? +hint.slice(5, 7) : 0), y = +r.anno || (hint ? +hint.slice(0, 4) : 0), letto = !!(+r.mese && +r.anno);
  openForm({ title: n > 1 ? `Busta ${i + 1} di ${n}` : 'Di che mese è la busta?', saveLabel: 'Salva la busta',
    extra: `<div class="card"><div class="row" style="gap:10px"><i class="ti ti-file-dollar" style="font-size:26px;color:var(--pri)"></i><span class="sp" style="min-width:0"><b style="display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(f.name)}</b><span class="small">${num(r.netto) ? `Netto <b>${eur(r.netto)}</b>${num(r.lordo) ? ' · lordo ' + eur(r.lordo) : ''}` : 'Importi non letti: li potrai scrivere con Modifica'}${(r.voci || []).length ? ` · ${r.voci.length} voci` : ''}</span></span></div></div>
      <div class="card row" style="gap:8px;font-size:13.5px;background:${letto ? 'var(--green-l)' : 'var(--amber-l)'};color:${letto ? 'var(--green-d)' : 'var(--amber-d)'}"><i class="ti ${letto ? 'ti-circle-check' : 'ti-hand-finger'}" style="font-size:20px"></i><span class="sp">${letto ? `Ho letto <b>${r.mensilita && r.mensilita !== 'ordinaria' ? (r.mensilita === 'tredicesima' ? 'Tredicesima' : 'Quattordicesima') : MESI[m - 1]} ${y}</b>: controlla che sia giusto` : '<b>Non ho trovato il mese sulla busta</b>: sceglilo qui sotto'}</span></div>`,
    fields: bpCampiMese(y), val: { mese: m ? String(m) : '', anno: y ? String(y) : '', mensilita: r.mensilita || 'ordinaria' },
    onSave: v => { const mn = v.mensilita || 'ordinaria'; res({ anno: +v.anno, mese: mn === 'ordinaria' ? +v.mese : mn === 'tredicesima' ? 12 : 6, mensilita: mn }); },
    onClose: () => res(null) }); }); }
function bpUpload(hint) {
  const fi = document.createElement('input'); fi.type = 'file'; fi.accept = 'application/pdf,.pdf,image/*'; fi.multiple = true;
  fi.onchange = async () => { const F = [...fi.files]; if (!F.length) return; const R = [];
    for (let i = 0; i < F.length; i++) { const f = F[i];
      sheet(`<div style="text-align:center;padding:28px 10px"><i class="ti ti-file-dollar" style="font-size:46px;color:var(--pri)"></i><h2 style="margin:10px 0 4px">Leggo ${F.length > 1 ? `${i + 1} di ${F.length}` : 'la busta paga'}…</h2><p class="small">${esc(f.name)}</p><div class="rbar" style="margin-top:14px"><div style="width:${Math.round(i / F.length * 100) + 5}%;background:var(--pri)"></div></div></div>`);
      try { const r = await bpLeggiFile(f);
        const C = await bpConferma(r, f, i, F.length, hint); if (!C) { R.push({ f, skip: true }); continue; }
        const y = C.anno, m = C.mese, mn = C.mensilita;
        const dup = S.buste.find(d => +d.anno === y && +d.mese === m && (d.mensilita || 'ordinaria') === mn);
        if (dup) { if (!confirm(`C'è già la busta di ${bpNome(dup)}. La sostituisco con questa?`)) { R.push({ f, dup }); continue; } if (dup.file) DB.del('files', dup.file.id); DB.del('buste', dup.id); }
        const meta = await fileSalva(f), o = { anno: y, mese: m, mensilita: mn, netto: r.netto || 0, lordo: r.lordo || 0, trattenute: r.trattenute || 0, irpef: r.irpef || 0, contributi: r.contributi || 0, tfr: mn === 'ordinaria' ? r.tfr || 0 : 0, tfrOk: false, agg: r.agg || '', aggEur: r.aggEur || 0, voci: r.voci || [], saldi: r.saldi || null, paga: r.paga || null, azienda: r.azienda || '', file: meta, t: Date.now() };
        const id = await DB.add('buste', o); DB.upd('files', meta.id, { busta: id }); R.push({ f, id, o, avviso: r.avviso });
      } catch (e) { R.push({ f, err: e.message }); } }
    const ok = R.filter(x => x.id); if (ok.length) S.ui.bpY = ok[ok.length - 1].o.anno;
    sheet(`<div class="row" style="margin-bottom:8px"><h2 class="sp">${ok.length ? `Caricat${ok.length === 1 ? 'a' : 'e'} ${ok.length} su ${F.length}` : 'Niente da caricare'}</h2><button class="ib" data-a="sheetClose" aria-label="Chiudi"><i class="ti ti-x"></i></button></div>
    <div class="card">${R.map(x => `<div class="li" style="align-items:flex-start"><i class="ti ${x.err ? 'ti-alert-triangle' : x.dup || x.skip ? 'ti-player-skip-forward' : 'ti-circle-check'}" style="font-size:21px;color:${x.err ? 'var(--red)' : x.dup || x.skip ? 'var(--amber)' : 'var(--green)'}"></i><span class="sp"><b>${x.o ? esc(bpNome(x.o)) : esc(x.f.name)}</b><span class="small" style="display:block">${x.err ? esc(x.err) : x.skip ? 'Saltata: non l\'ho salvata' : x.dup ? `${esc(bpNome(x.dup))} c'era già: l'ho lasciata com'era` : num(x.o.netto) ? `Netto ${eur(x.o.netto)}${x.o.lordo ? ' · lordo ' + eur(x.o.lordo) : ''} · ${x.o.voci.length} voci` : '<b style="color:var(--red-d)">Importi non letti: aprila e tocca Modifica</b>'}${x.avviso ? ' · ' + esc(x.avviso) : ''}${x.o && !x.o.mese ? ' · <b style="color:var(--red-d)">mese da scegliere</b>' : ''}</span></span>${x.id ? `<button class="pl" data-bp="${x.id}" style="background:var(--pri-l);color:var(--pri-d)">Apri</button>` : ''}</div>`).join('')}</div>
    <p class="small" style="text-align:center">Controlla che mese e importi siano giusti: se qualcosa non torna, apri la busta e tocca Modifica.</p>`);
    render(); };
  fi.click(); }
async function bpLeggiFile(f) { // → {anno, mese, netto, lordo, …, voci}
  const pdf = f.type === 'application/pdf' || /\.pdf$/i.test(f.name); let P0 = null, r = {}, aiErr = '';
  if (pdf) { if (f.size > 740000) throw new Error('PDF troppo grande (massimo 740 KB): fotografa la busta o comprimi il PDF');
    const T = (await pdfLayout(f)).trim();
    if (T.length > 80) { P0 = bpParse(T); P0.voci = bpVoci(T); if ((!P0.ok || !hasPgVoci(P0.voci)) && S.mode === 'cloud') r = await apiCall('/api/busta', { testo: T }).catch(e => { aiErr = e.message; return {}; }); }
    else if (S.mode === 'cloud') r = await apiCall('/api/busta', { img: await pdfImg(f) }); else throw new Error('PDF senza testo: serve la versione online');
  } else { if (S.mode !== 'cloud') throw new Error('Per leggere una foto serve la versione online'); r = await apiCall('/api/busta', { img: await imgData(f, 1600, 1400000) }); }
  if (r.tipo === 'cu') throw new Error('Questa è una Certificazione Unica, non una busta paga');
  const o = {}, aiOk = num(r.netto) && num(r.lordo) && Math.abs(num(r.lordo) - num(r.trattenute) - num(r.netto)) <= 1.5;
  if (P0 && P0.ok) Object.assign(o, { netto: P0.netto, lordo: P0.lordo, trattenute: P0.trattenute }); else if (aiOk || num(r.netto)) Object.assign(o, { netto: num(r.netto), lordo: num(r.lordo), trattenute: num(r.trattenute) });
  o.mese = (P0 && P0.mese) || +r.mese || 0; o.anno = (P0 && P0.anno) || +r.anno || 0; o.mensilita = (P0 && P0.mensilita) || r.mensilita || 'ordinaria';
  ['irpef', 'contributi', 'tfr'].forEach(k => { o[k] = num((P0 || {})[k]) || num(r[k]); });
  const ag = (P0 && P0.agg) || r.aggiuntiva; if (o.mensilita === 'ordinaria' && /tredicesima|quattordicesima/.test(ag || '')) { o.agg = ag; o.aggEur = num((P0 && P0.aggEur) || r.aggiuntiva_importo); }
  o.voci = P0 && hasPgVoci(P0.voci) ? P0.voci : aiVoci(r).length ? aiVoci(r) : (P0 ? P0.voci : []); o.azienda = r.azienda || ''; o.saldi = (P0 && P0.saldi) || aiSaldi(r); o.paga = (P0 && P0.paga) || null;
  if (aiErr && !o.netto) o.avviso = 'lettura automatica: ' + aiErr; return o; }
async function fileSalva(f) { const pdf = f.type === 'application/pdf' || /\.pdf$/i.test(f.name);
  const data = pdf ? await new Promise(r => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(f); }) : await imgData(f, 1800, 900000), type = pdf ? 'application/pdf' : 'image/jpeg';
  const id = await DB.add('files', { data, type, nome: f.name.slice(0, 60), t: Date.now() }); return { id, type, nome: f.name.slice(0, 60) }; }
/* visualizzatore: busta (PDF o foto) adattata allo schermo, con lo zoom */
async function fileApri(fid) { toast('Apro il file…'); try { const f = await DB.get('files', fid); if (!f || !f.data) throw new Error('file non trovato');
    const blob = await (await fetch(f.data)).blob(), u = URL.createObjectURL(blob), pdf = f.type === 'application/pdf', nome = (f.nome || 'busta') + (pdf && !/\.pdf$/i.test(f.nome || '') ? '.pdf' : '');
    const o = document.createElement('div'); o.className = 'ovl'; o.innerHTML = `<div class="row" style="padding:10px 12px;gap:8px"><span class="sp" style="color:#fff;font-weight:800;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(f.nome || 'Busta paga')}</span><button class="ib" data-zoom="-1" aria-label="Rimpicciolisci"><i class="ti ti-zoom-out"></i></button><button class="ib" data-zoom="1" aria-label="Ingrandisci"><i class="ti ti-zoom-in"></i></button><a class="ib" href="${u}" download="${esc(nome)}" aria-label="Scarica"><i class="ti ti-download"></i></a><button class="ib" data-ovclose="1" aria-label="Chiudi"><i class="ti ti-x"></i></button></div>
      <div class="vwr" style="flex:1;overflow:auto;padding:0 10px 14px"><div class="vwp" style="margin:0 auto;width:100%;max-width:900px"></div></div>`;
    document.body.appendChild(o); arma(); const P = o.querySelector('.vwp'); let z = 1; o._u = u;
    const fit = () => { P.style.maxWidth = z === 1 ? '900px' : 'none'; P.style.width = (z * 100) + '%'; if (!pdf) { const im = P.querySelector('img'); if (im) im.style.maxHeight = z === 1 ? 'calc(100vh - 80px)' : 'none'; } };
    o.addEventListener('click', e => { const zb = e.target.closest('[data-zoom]'); if (zb) { z = Math.max(1, Math.min(3, z + (+zb.dataset.zoom) * .5)); fit(); } });
    if (!pdf) { P.innerHTML = `<img src="${u}" alt="Busta paga" style="display:block;max-width:100%;max-height:calc(100vh - 80px);margin:0 auto;border-radius:10px;background:var(--card)">`; P.querySelector('img').onclick = () => { z = z === 1 ? 2 : 1; fit(); }; return; }
    P.innerHTML = '<p style="color:#fff;text-align:center">Carico il PDF…</p>';
    const lib = await loadPdfjs(), doc = await lib.getDocument({ data: new Uint8Array(await blob.arrayBuffer()) }).promise; P.innerHTML = '';
    for (let n = 1; n <= doc.numPages; n++) { const pg = await doc.getPage(n), v0 = pg.getViewport({ scale: 1 }), sc = Math.min(3, 2400 / v0.width), v = pg.getViewport({ scale: sc }), c = document.createElement('canvas'); c.width = v.width; c.height = v.height; c.style.cssText = 'display:block;width:100%;height:auto;background:var(--card);border-radius:8px;margin-bottom:10px';
      P.appendChild(c); await pg.render({ canvasContext: c.getContext('2d'), viewport: v }).promise; }
  } catch (e) { toast('Non riesco ad aprirlo: ' + e.message); } }
function bpView(id) { const d = S.buste.find(x => x.id === id); if (!d) return; const V = d.voci || [], ym = d.mese ? `${d.anno}-${pad(+d.mese)}` : '';
  const kv = (l, v) => v ? `<div><div class="small" style="font-weight:800">${l}</div><b style="font-size:16px">${eur(v)}</b></div>` : '';
  sheet(`<div class="row" style="margin-bottom:10px"><h2 class="sp">${esc(bpNome(d))}</h2><button class="ib" data-a="sheetClose" aria-label="Chiudi"><i class="ti ti-x"></i></button></div>
    <div class="hero" style="margin-bottom:12px"><div class="lab">Netto in busta</div><div class="big">${num(d.netto) ? eur(d.netto) : '—'}</div>${bpAgg(d) ? `<span class="hpill" style="margin-top:6px">Con la ${bpAgg(d)}${num(d.aggEur) ? ' · ' + eur(d.aggEur) : ''}</span>` : ''}</div>
    <div class="card"><div class="gr2">${kv('Lordo (competenze)', num(d.lordo))}${kv('Trattenute', num(d.trattenute))}${kv('IRPEF', num(d.irpef))}${kv('Contributi', num(d.contributi))}</div>${bpExtra(d) ? `<p class="small" style="margin:8px 0 0"><i class="ti ti-info-circle"></i> La ${bpExtra(d)} non ha un TFR suo: è già compreso nella busta del mese.</p>` : ''}
      ${num(d.tfr) && !bpExtra(d) && !tfrInfo().fondo(d) ? `<div class="row" style="gap:10px;margin-top:12px;padding:12px 14px;border-radius:16px;background:var(--bg)"><i class="ti ti-building" style="font-size:26px"></i><span class="sp"><span class="small" style="font-weight:800">TFR del mese</span><b style="display:block;font-size:19px">${eur(d.tfr)}</b><span class="small">${tfrInfo().dove ? 'rimasto in azienda' : 'scegli dove va il TFR nella pagina Buste paga'}</span></span></div>` : ''}
      ${num(d.tfr) && !bpExtra(d) && tfrInfo().fondo(d) ? `<div class="tfrbox" style="margin-top:12px;padding:14px;border-radius:16px;background:var(--${d.tfrOk ? 'green' : 'amber'}-l);color:var(--${d.tfrOk ? 'green' : 'amber'}-d)"><div class="row" style="gap:10px"><i class="ti ti-pig-money" style="font-size:30px"></i><span class="sp"><span class="small" style="font-weight:800;color:inherit">TFR del mese</span><b style="display:block;font-size:22px;line-height:1.15">${eur(d.tfr)}</b><span class="small" style="color:inherit">${d.tfrOk ? `versato nel fondo${d.tfrData ? ' · segnato il ' + fdate(d.tfrData) : ''}` : 'non ancora segnato come versato'}</span></span></div>
        <button class="btn" data-tfrok="${d.id}" style="margin:12px 0 0;background:${d.tfrOk ? 'var(--card);color:var(--green-d);border:2px solid var(--green)' : 'var(--green)'}"><i class="ti ${d.tfrOk ? 'ti-arrow-back-up' : 'ti-circle-check'}"></i>${d.tfrOk ? 'Non è ancora versato (annulla)' : "L'ho visto nel fondo: segna come versato"}</button></div>` : ''}
      ${num(d.tfr) && !bpExtra(d) && tfrInfo().dove ? `<div class="row" style="gap:8px;margin-top:10px;align-items:center"><span class="small sp" style="font-weight:800">Questo TFR è andato</span><div class="sg" style="margin:0;background:var(--bg)">${[['fondo', 'Nel fondo'], ['azienda', 'In azienda']].map(([k, l]) => `<button data-tfrbusta="${d.id}|${k}" class="${tfrInfo().dov(d) === k ? 'on' : ''}" style="padding:7px 12px;font-size:13px;white-space:nowrap">${l}</button>`).join('')}</div></div>${d.tfrDove ? `<p class="small" style="margin:4px 2px 0">Scelto a mano per questa busta · <button data-tfrbusta="${d.id}|" style="text-decoration:underline">torna automatico</button></p>` : ''}` : ''}</div>
    ${d.file ? `<button class="btn" data-file="${d.file.id}" style="margin-bottom:12px"><i class="ti ti-file-text"></i>Apri la busta (${d.file.type === 'application/pdf' ? 'PDF' : 'foto'})</button>` : `<button class="btn ghost" data-bpattach="${d.id}" style="margin-bottom:12px"><i class="ti ti-paperclip"></i>Allega il file della busta</button>`}
    ${ym && (d.mensilita || 'ordinaria') === 'ordinaria' ? `<button class="btn ghost" data-pggo="${ym}" style="margin-bottom:12px"><i class="ti ti-scale"></i>Controlla con i turni</button>` : ''}
    <div class="sec">Voci con quantità</div>${V.length ? `<div class="card" style="overflow-x:auto"><table class="tbl"><tr><th>Voce</th><th>Q.tà</th><th>Base</th><th>Importo</th></tr>${V.filter(v => v.q || v.e).map(v => `<tr style="${PG_VOCI.some(([, , rx]) => rx.test(v.d)) ? 'background:var(--pri-l)' : ''}"><td>${esc(v.d)}</td><td>${fq(v.q)}</td><td>${esc(v.bs || (v.b ? String(v.b).replace('.', ',') : ''))}</td><td>${v.e ? f2(v.e) : ''}</td></tr>`).join('')}</table></div>` : `<div class="card small">Non ho ancora le voci di questa busta.</div>`}
    <div class="sec"><i class="ti ti-tool"></i>Sistema questa busta</div><div class="card" style="padding:4px 14px">
      <button class="li" data-bpsposta="${d.id}" style="width:100%;text-align:left;gap:12px"><i class="ti ti-calendar-share" style="font-size:22px;color:var(--pri)"></i><span class="sp"><b>Sposta in un altro mese</b><span class="small" style="display:block">ora è ${esc(bpNome(d))}</span></span><i class="ti ti-chevron-right" style="color:var(--ink3)"></i></button>
      <button class="li" data-bpedit="${d.id}" style="width:100%;text-align:left;gap:12px"><i class="ti ti-pencil" style="font-size:22px;color:var(--pri)"></i><span class="sp"><b>Modifica gli importi</b><span class="small" style="display:block">netto, lordo, trattenute, TFR…</span></span><i class="ti ti-chevron-right" style="color:var(--ink3)"></i></button>
      ${d.file ? `<button class="li" data-bpreread="${d.id}" style="width:100%;text-align:left;gap:12px"><i class="ti ti-refresh" style="font-size:22px;color:var(--pri)"></i><span class="sp"><b>Rileggi il file</b><span class="small" style="display:block">rifà la lettura di importi e voci</span></span></button>` : ''}
      ${d.file ? `<button class="li" data-bpattach="${d.id}" style="width:100%;text-align:left;gap:12px"><i class="ti ti-file-upload" style="font-size:22px;color:var(--pri)"></i><span class="sp"><b>Sostituisci il file</b><span class="small" style="display:block">se hai caricato il PDF o la foto sbagliata</span></span></button>` : ''}
      <button class="li" data-bpdel="${d.id}" style="width:100%;text-align:left;gap:12px;border-bottom:none;color:var(--red-d)"><i class="ti ti-trash" style="font-size:22px"></i><span class="sp"><b>Elimina la busta</b><span class="small" style="display:block;color:inherit">cancella dati e file allegato</span></span></button></div>`); }
function bpSposta(id) { const d = S.buste.find(x => x.id === id); if (!d) return;
  openForm({ title: 'Sposta in un altro mese', saveLabel: 'Sposta', fields: bpCampiMese(+d.anno || +today().slice(0, 4)), val: { mese: String(d.mese || ''), anno: String(d.anno || today().slice(0, 4)), mensilita: d.mensilita || 'ordinaria' },
    onSave: v => { const mn = v.mensilita || 'ordinaria', m = mn === 'ordinaria' ? +v.mese || 0 : mn === 'tredicesima' ? 12 : 6, y = +v.anno; if (mn === 'ordinaria' && !m) return 'Scegli il mese';
      const dup = S.buste.find(x => x.id !== id && +x.anno === y && +x.mese === m && (x.mensilita || 'ordinaria') === mn); if (dup && !confirm(`C'è già la busta di ${bpNome(dup)}: la sostituisco con questa?`)) return 'Scegli un altro mese';
      if (dup) { if (dup.file) DB.del('files', dup.file.id); DB.del('buste', dup.id); }
      DB.upd('buste', id, { mese: m, anno: y, mensilita: mn, ...(mn !== 'ordinaria' ? { agg: '', tfr: 0 } : {}) }); toast(`Spostata in ${bpNome({ ...d, mese: m, anno: y, mensilita: mn })}`); setTimeout(() => bpView(id), 300); } }); }
function bpElimina(id) { const d = S.buste.find(x => x.id === id); if (!d) return; if (!confirm(`Eliminare la busta di ${bpNome(d)}?${d.file ? ' Si cancella anche il file allegato.' : ''} Non si può annullare.`)) return;
  if (d.file) DB.del('files', d.file.id); DB.del('buste', id); closeSheet(); toast('Busta eliminata'); }
async function bpRileggiDati(d) { const f0 = await DB.get('files', d.file.id); if (!f0) throw new Error('file non trovato'); const blob = await (await fetch(f0.data)).blob(), f = new File([blob], f0.type === 'application/pdf' ? 'b.pdf' : 'b.jpg', { type: f0.type });
  const r = await bpLeggiFile(f), o = {}; ['netto', 'lordo', 'trattenute', 'irpef', 'contributi', 'tfr'].forEach(k => { if (num(r[k])) o[k] = num(r[k]); }); if (r.voci && r.voci.length) o.voci = r.voci; if (r.saldi) o.saldi = r.saldi; if (r.paga) o.paga = r.paga; if (r.agg) { o.agg = r.agg; o.aggEur = r.aggEur; } if (bpExtra(d)) o.tfr = 0;
  DB.upd('buste', d.id, o); Object.assign(d, o); return { r, o }; }
async function bpReread(id, resta) { const d = S.buste.find(x => x.id === id); if (!d || !d.file) { toast('Questa busta non ha il file: allegalo e poi la leggo'); if (d) bpAttach(id, true); return; } toast('Rileggo la busta…');
  try { const { r, o } = await bpRileggiDati(d); toast(`Riletta: ${(r.voci || []).length} voci${o.netto ? ' · netto ' + eur(o.netto) : ''}`); setTimeout(() => resta ? render() : bpView(id), 300);
  } catch (e) { toast('Non sono riuscito a rileggerla: ' + e.message); } }
/* rilegge in fila tutte le buste che hanno il file */
let rilTutte = null;
async function bpRileggiTutte() { if (rilTutte) return; const L = S.buste.filter(d => d.file); if (!L.length) { toast('Nessuna busta con il file da rileggere'); return; }
  if (!confirm(`Rileggo ${L.length} ${L.length === 1 ? 'busta' : 'buste'} con il file allegato? Ci vuole un po': puoi continuare a usare l'app.`)) return;
  rilTutte = { n: 0, tot: L.length, err: 0 }; if ($('#sheet').classList.contains('on')) closeSheet(); render();
  for (const d of L) { try { await bpRileggiDati(d); } catch (e) { rilTutte.err++; } rilTutte.n++; render(); }
  const R = rilTutte; rilTutte = null; render(); if ($('#sheet').classList.contains('on') && $('#sheetIn').textContent.includes('La mia paga')) laMiaPaga();
  toast(`Rilette ${R.n - R.err} buste su ${R.tot}${R.err ? ` · ${R.err} non riuscite` : ''}`); }
function bpAttach(id, leggi) { const fi = document.createElement('input'); fi.type = 'file'; fi.accept = 'application/pdf,.pdf,image/*';
  fi.onchange = async () => { const f = fi.files[0]; if (!f) return; try { if (/pdf/i.test(f.type) && f.size > 740000) throw new Error('PDF oltre 740 KB'); const meta = await fileSalva(f), old = (S.buste.find(x => x.id === id) || {}).file; DB.upd('files', meta.id, { busta: id }); DB.upd('buste', id, { file: meta }); if (old && old.id && old.id !== meta.id) DB.del('files', old.id); toast(old ? 'File sostituito' : 'File allegato'); setTimeout(() => leggi ? bpReread(id, true) : bpView(id), 300); } catch (e) { toast(e.message); } }; fi.click(); }
function bpForm(id) { const d = S.buste.find(x => x.id === id); if (!d) return; const y0 = +today().slice(0, 4);
  openForm({ title: 'Modifica busta', fields: [
    ...bpCampiMese(+d.anno || y0),
    { k: 'agg', l: 'Dentro questa busta c\'è anche', type: 'seg', opts: [['', 'Niente'], ['quattordicesima', 'La 14ª'], ['tredicesima', 'La 13ª']], show: v => v.mensilita === 'ordinaria' },
    { k: 'netto', l: 'Netto in busta (€)', type: 'number' }, { k: 'lordo', l: 'Lordo / totale competenze (€)', type: 'number' }, { k: 'trattenute', l: 'Totale trattenute (€)', type: 'number' },
    { k: 'irpef', l: 'IRPEF (€)', type: 'number' }, { k: 'contributi', l: 'Contributi INPS (€)', type: 'number' }, { k: 'tfr', l: 'TFR del mese (€)', type: 'number', show: v => v.mensilita === 'ordinaria' }],
    val: { ...d, ...Object.fromEntries(['netto', 'lordo', 'trattenute', 'irpef', 'contributi', 'tfr'].map(k => [k, num(d[k]) ? f2(d[k]).replace(/\./g, '') : ''])), mese: String(d.mese || ''), anno: String(d.anno || y0), mensilita: d.mensilita || 'ordinaria', agg: d.agg || '' },
    onSave: v => { DB.upd('buste', id, { mese: v.mensilita === 'ordinaria' ? +v.mese || 0 : v.mensilita === 'tredicesima' ? 12 : 6, anno: +v.anno || y0, mensilita: v.mensilita, agg: v.mensilita === 'ordinaria' ? v.agg || '' : '', netto: num(v.netto), lordo: num(v.lordo), trattenute: num(v.trattenute), irpef: num(v.irpef), contributi: num(v.contributi), tfr: v.mensilita === 'ordinaria' ? num(v.tfr) : 0 }); S.ui.bpY = +v.anno; setTimeout(() => bpView(id), 250); },
    onDelete: () => { if (d.file) DB.del('files', d.file.id); DB.del('buste', id); toast('Busta eliminata'); } }); }

/* ---------- CONTROLLO: conto dai turni e confronto con le voci della busta ---------- */
const N_IN = 22 * 60, N_OUT = 5 * 60; // notturno ASM dalle 22 alle 5
const pgOff = ym => { const c = cfg(); return preAssM(ym) ? 'ass' : (c.dal && ym < c.dal) ? 'dal' : (c.ign || []).includes(ym) ? 'ign' : ''; };
/* regola ASM: ogni turno conta tutto nel giorno (e nel mese) in cui inizia; festivo e domenicale a giornata, notturno e straordinario a ore */
function pgCalc(ym) { const y = +ym.slice(0, 4), mo = +ym.slice(5, 7), n = new Date(y, mo, 0).getDate();
  const W = [[-1440 + N_IN, N_OUT], [N_IN, 1440 + N_OUT], [1440 + N_IN, 2880 + N_OUT]], R = { gg: 0, mr: 0, dom: 0, fest: 0, not: 0, str: 0, rip: 0, fer: 0, mal: 0, per: 0, p104: 0, cstr: 0, cpar: 0, giorni: [] };
  const ovl = (a, b) => W.reduce((s, [x, z]) => s + Math.max(0, Math.min(b, z) - Math.max(a, x)), 0);
  for (let g = 1; g <= n; g++) { const ds = `${ym}-${pad(g)}`, x = turnoDi(ds); if (!x) continue; const rec = { ds, x, not: 0, str: 0, dom: false, fe: '' };
    const sp = x.tipo === 'turno' ? x.ore.map(r => { const [a, b] = r.split('–'); let s = hm(a), e = hm(b); if (e <= s) e += 1440; return [s, e]; }) : [];
    if (x.tipo === 'turno' && sp.length) { R.gg++; if (x.mr) { R.mr++; rec.mr = true; } if (parse(ds).getDay() === 0) { R.dom++; rec.dom = true; }
      const fe = festivo(ds); if (fe && fe !== 'Pasqua') { R.fest++; rec.fe = fe; } // Pasqua è sempre domenica: in busta va solo come domenicale
      sp.forEach(([s, e], i) => { if (i === sp.length - 1 && x.str > 0) e += Math.round(x.str * 60); rec.not += ovl(s, e) / 60; }); /* lo straordinario attaccato al turno conta anche per il notturno (busta dic 2024: 16 ore) */ rec.str = x.str; R.str += rec.str; R.not += rec.not; }
    else if (x.tipo === 'riposo') { R.rip++; if (x.str) { rec.str = x.str; R.str += x.str; } } else if (x.tipo === 'ferie') R.fer++; else if (x.tipo === 'malattia') R.mal++; else if (x.tipo === 'permesso') { R.per++; const a = assenza(x); if (a) R[a]++; }
    R.giorni.push(rec); }
  R.not = Math.round(R.not * 100) / 100; R.str = Math.round(R.str * 100) / 100; return R; }
function pgConfronto(ym) { const B = bpMese(ym), V = (B && B.voci) || [], R = pgCalc(ym), calc = { gg: R.gg, gg2: R.gg, mr: R.mr, dom: R.dom, fest: R.fest, not: R.not, str: R.str, rip: R.rip, p104: R.p104, cstr: R.cstr, cpar: R.cpar };
  const used = new Set(); // ogni riga della busta vale per una sola voce
  const L = PG_VOCI.map(([k, l, rx, u]) => { const vi = V.findIndex((z, i) => !used.has(i) && rx.test(z.d)); const v = vi >= 0 ? V[vi] : null; if (vi >= 0) used.add(vi); const q = calc[k];
    const cong = k === 'cstr' || k === 'cpar', vq = !v ? 0 : cong && v.q === 1 && v.b > 1 && Number.isInteger(v.b) ? v.b : v.q; // nel congedo ASM i giorni stanno nella colonna Base (1,00 · 29,00000)
    const okQ = v ? Math.abs(vq - q) < 0.01 : null, eAtt = v && v.b && !cong ? Math.round(q * v.b * 100) / 100 : null, conta = v && v.b && !cong && (v.e || !v.q); // importo in busta (o voce a zero)
    const okE = conta ? Math.abs(eAtt - (v.e || 0)) < 0.015 : null, diff = conta ? Math.round((eAtt - (v.e || 0)) * 100) / 100 : 0; return { k, l, u, q, v, vq, cong, eAtt, okQ, okE, ok: v ? okQ && okE !== false : null, diff }; });
  return { B, V, R, L }; }
function pgDiff(ym) { const C = pgConfronto(ym); if (!C.V.length) return null; const L = C.L.filter(x => x.v), K = L.filter(x => !x.ok); return { L, K, tot: Math.round(K.reduce((a, x) => a + x.diff, 0) * 100) / 100 }; }
const PG_ST = { da: ['Da far presente', 'var(--red-l)', 'var(--red-d)', 'ti-alert-circle'], fatto: ['Fatto presente', 'var(--amber-l)', 'var(--amber-d)', 'ti-message-check'], ok: ['Sistemato', 'var(--green-l)', 'var(--green-d)', 'ti-circle-check'] };
const pgSt = ym => (cfg().seg || {})[ym] || { st: 'da' };
function pgMesi() { return [...new Set(S.buste.filter(d => d.mese && (d.voci || []).length && (d.mensilita || 'ordinaria') === 'ordinaria').map(d => `${d.anno}-${pad(+d.mese)}`))].filter(ym => !pgOff(ym)).sort(); }
function apertiCount() { try { return pgMesi().filter(ym => { const D = pgDiff(ym); return D && D.K.length && pgSt(ym).st !== 'ok'; }).length; } catch (e) { return 0; } }
function pgRiep() { const M = pgMesi(); if (!M.length) return '';
  const X = M.map(ym => ({ ym, D: pgDiff(ym), s: pgSt(ym) })).filter(z => z.D && z.D.K.length), aperti = X.filter(z => z.s.st !== 'ok'), mancano = aperti.reduce((a, z) => a + Math.max(0, z.D.tot), 0);
  return `<div class="card" style="background:${aperti.length ? 'var(--red-l)' : 'var(--green-l)'}"><button class="row" data-riduci="riep" style="width:100%;text-align:left"><i class="ti ${aperti.length ? 'ti-alert-triangle' : 'ti-circle-check'}" style="font-size:26px;color:${aperti.length ? 'var(--red-d)' : 'var(--green-d)'}"></i><span class="sp"><b style="color:${aperti.length ? 'var(--red-d)' : 'var(--green-d)'}">${aperti.length ? `${aperti.length} ${aperti.length === 1 ? 'mese' : 'mesi'} con differenze aperte` : 'Tutte le buste controllate tornano'}</b><span class="small" style="display:block">${M.length} ${M.length === 1 ? 'busta controllata' : 'buste controllate'}${mancano ? ` · ti mancano in tutto ${eur(mancano)}` : ''}</span></span>${X.length ? `<i class="ti ti-chevron-${RID.riep ? 'down' : 'up'}" style="font-size:20px;color:var(--ink3)"></i>` : ''}</button>
    ${X.length && !RID.riep ? `<div style="margin-top:8px">${X.map(z => `<button class="row" data-pggo="${z.ym}" style="width:100%;text-align:left;gap:8px;padding:7px 0;border-top:1px solid rgba(0,0,0,.07)"><b class="sp" style="font-size:14px">${MESI[+z.ym.slice(5) - 1]} ${z.ym.slice(0, 4)}</b><span class="small" style="font-weight:800">${z.D.tot > 0 ? '−' + eur(z.D.tot) : z.D.tot < 0 ? '+' + eur(-z.D.tot) : z.D.K.length + ' voci'}</span><span class="pl" style="background:var(--card);color:${PG_ST[z.s.st][2]};font-size:11.5px">${PG_ST[z.s.st][0]}</span></button>`).join('')}</div>` : ''}</div>`; }
function pgRows(ym) { const C = pgConfronto(ym), { B, V } = C; return C.L.map(x => { if (!x.v && (x.k === 'gg2' || x.k === 'rip' || !x.q)) return '';
    const col = x.ok == null ? 'var(--ink2)' : x.ok ? 'var(--green-d)' : 'var(--red-d)', bg = x.ok == null ? 'var(--bg)' : x.ok ? 'var(--green-l)' : 'var(--red-l)';
    return `<div class="voce" style="background:${bg}"><i class="ti ${x.ok == null ? 'ti-calculator' : x.ok ? 'ti-circle-check' : 'ti-alert-triangle'}" style="color:${col}"></i><span class="sp"><b>${x.l}</b>
      <span class="small" style="display:block">Dai turni: <b>${fq(x.q)} ${x.u}</b>${x.k === 'str' && x.q ? ` (${strTxt(x.q)})` : ''}${x.v ? ` · in busta: <b>${fq(x.vq)}</b>` : B && V.length ? ' · in busta: non c’è' : ''}</span>${x.cong && x.v ? `<span class="small" style="display:block">Il congedo lo paga l'INPS tramite la busta (${x.v.e ? eur(x.v.e) : 'importo a parte'}): controllo solo i giorni</span>` : ''}
      ${x.v && x.v.b && !x.cong ? `<span class="small" style="display:block">${fq(x.q)} × ${esc(x.v.bs || String(x.v.b).replace('.', ','))} = <b>${eur(x.eAtt)}</b>${x.v.e ? ` · in busta ${eur(x.v.e)}` : ''}${x.diff ? ` · <b style="color:var(--red-d)">${x.diff > 0 ? 'ti mancano' : 'in più'} ${eur(Math.abs(x.diff))}</b>` : ''}</span>` : ''}${x.k === 'str' && x.v && x.v.q && !x.okQ && Math.abs(x.v.q - x.q) < 0.5 ? '<span class="small" style="display:block;font-style:italic">Differenza piccola: forse in busta arrotondano lo straordinario (da verificare con la busta di dicembre)</span>' : ''}</span></div>`; }).join(''); }
SCREENS.controllo = () => {
  const c = cfg(), ym = S.ui.pgM || (bpOf().filter(d => d.mese).slice(-1)[0] ? `${bpOf().filter(d => d.mese).slice(-1)[0].anno}-${pad(+bpOf().filter(d => d.mese).slice(-1)[0].mese)}` : today().slice(0, 7)), y = +ym.slice(0, 4), mo = +ym.slice(5, 7);
  S.ui.pgM = ym; const C = pgConfronto(ym), { B, V, R } = C, off = pgOff(ym), D = !off && V.length ? pgDiff(ym) : null;
  const nav = `<div class="card row" style="padding:8px"><button class="ib" ${preAssM(ymAdd(ym, -1)) ? 'disabled style="opacity:.3"' : 'data-pgm="-1" style="background:var(--pri-l);color:var(--pri-d)"'} aria-label="Mese prima"><i class="ti ti-chevron-left"></i></button><div class="sp" style="text-align:center"><button data-calpick="c" style="font-size:18px;font-weight:900;color:var(--ink);display:inline-flex;align-items:center;gap:4px">${MESI[mo - 1]} ${y}<i class="ti ti-chevron-${S.ui.calPick === 'c' ? 'up' : 'down'}" style="font-size:16px;color:var(--ink3)"></i></button><div class="small">${B ? `busta caricata${V.length ? ` · ${V.length} voci` : ''}` : 'busta non caricata'}</div></div><button class="ib" data-pgm="1" aria-label="Mese dopo" style="background:var(--pri-l);color:var(--pri-d)"><i class="ti ti-chevron-right"></i></button></div>` + calPicker('c', ym);
  const rows = pgRows(ym);
  const sig = x => x.tipo === 'turno' ? x.sigla || x.note || 'turno' : (x.sigla || TT[x.tipo][0].toLowerCase());
  const det = R.giorni.length ? giorniLista(ym) : '';
  const st = pgSt(ym);
  return hdr('Controllo', 'La busta confrontata con i tuoi turni', 'ti-scale') + `<div class="split"><div>` + pgRiep() + nav +
    `<div class="kpis">${[['ti-briefcase', R.gg, 'giorni lavorati', 'pri'], ['ti-home', R.rip, 'riposi', 'green'], ['ti-sun', R.dom, R.dom === 1 ? 'domenica' : 'domeniche', 'amber'], ['ti-confetti', R.fest, R.fest === 1 ? 'festivo' : 'festivi', 'red'], ['ti-moon', fq(R.not), 'ore notturno', 'purple'], ['ti-clock-plus', strHM(R.str) || '0', 'straordinario', 'blue']].map(([ic, v, l, c]) => `<div class="kpi"><i class="ti ${ic}" style="color:var(--${c})"></i><b>${v}</b><span>${l}</span></div>`).join('')}</div>` +
    (() => { const M = tmMancano(ym).filter(g => `${ym}-${pad(g)}` <= today()); return M.length ? `<div class="card row" style="gap:10px;background:var(--amber-l);color:var(--amber-d);align-items:flex-start"><i class="ti ti-calendar-exclamation" style="font-size:24px"></i><span class="sp"><b>Nei turni di ${tmNome(ym)} ${M.length === 1 ? 'manca il giorno' : `mancano ${M.length} giorni`}: ${M.join(', ')}</b><span class="small" style="display:block;color:inherit">Senza quei giorni il conto non può tornare con la busta. Rileggi il foglio o segnali a mano.</span><span class="row" style="gap:6px;margin-top:8px;flex-wrap:wrap">${tmDoc(ym).foglio && tmDoc(ym).foglio.id && !tmDoc(ym).ok ? `<button class="pl" data-tmrileggi="${ym}" style="background:var(--card);color:var(--amber-d)"><i class="ti ti-scan"></i> Rileggi il foglio</button>` : ''}<button class="pl" data-tmcal="${ym}" style="background:var(--card);color:var(--amber-d)"><i class="ti ti-calendar"></i> Vai al calendario</button></span></span></div>` : ''; })() +
    sezR('confronto', 'ti-scale', 'Confronto con la busta', (B ? `<div class="gr2" style="margin-bottom:12px">${B.file ? `<button class="btn" data-file="${B.file.id}" style="margin:0"><i class="ti ti-file-text"></i>Apri la busta</button>` : `<button class="btn ghost" data-bpattach="${B.id}" style="margin:0"><i class="ti ti-paperclip"></i>Allega il file</button>`}<button class="btn ghost" data-bp="${B.id}" style="margin:0"><i class="ti ti-list-details"></i>Dettagli busta</button></div>` : '') + (off ? `<div class="card row"><i class="ti ti-eye-off" style="font-size:22px;color:var(--ink3)"></i><span class="sp"><b>Questo mese non lo controlli</b><span class="small" style="display:block">${off === 'ass' ? `Non eri ancora assunto (assunzione: ${fdate(assD())} ${assD().slice(0, 4)}).` : off === 'dal' ? `Il controllo parte da ${MESI[+c.dal.slice(5) - 1].toLowerCase()} ${c.dal.slice(0, 4)}.` : 'L’hai messo da parte: i conti restano qui sotto, ma niente confronto.'}</span></span>${off === 'ign' ? `<button class="pl" data-pgign="${ym}" style="background:var(--pri-l);color:var(--pri-d)">Controlla</button>` : ''}</div>`
      : !B ? stimaCard(ym) + `<div class="card">${rows}<p class="small" style="margin:8px 2px 0">La busta di ${MESI[mo - 1].toLowerCase()} non è ancora caricata: caricala per vedere il confronto voce per voce.</p><button class="btn" data-bpup="${ym}" style="margin-top:8px"><i class="ti ti-upload"></i>Carica la busta di ${MESI[mo - 1].toLowerCase()}</button></div>`
      : !V.length ? `<div class="card" style="text-align:center"><p class="small" style="margin:4px 0 10px">${B.file ? 'La busta c’è, ma non ne ho ancora le voci (notturno, festivi, domeniche…).' : 'Di questa busta ho solo gli importi, senza il file: per confrontarla con i turni allega il PDF o la foto e leggo le voci.'}</p>${B.file ? `<button class="btn" data-bpreread="${B.id}" style="margin:0"><i class="ti ti-scan"></i>Leggi le voci della busta</button>` : `<button class="btn" data-bpattachleggi="${B.id}" style="margin:0"><i class="ti ti-paperclip"></i>Allega il file e leggi le voci</button>`}</div>`
      : (D && !D.K.length ? `<div class="card row" style="gap:10px;background:var(--green-l);color:var(--green-d)"><i class="ti ti-rosette-discount-check" style="font-size:30px"></i><span class="sp"><b style="font-size:16px">Tutto corretto</b><span class="small" style="display:block;color:inherit">La busta di ${tmNome(ym)} torna con i tuoi turni, voce per voce.</span></span></div>` : '') + `<div class="card" style="padding:8px 10px">${rows}</div><p class="small" style="margin:-4px 2px 10px">Tariffe della colonna Base della busta, con tutti i decimali. Verde: torna · rosso: controlla i giorni qui sotto.</p>`), false, off ? 'mese escluso · mostra' : D ? (D.K.length ? 'qualcosa non torna · mostra' : 'tutto corretto · mostra') : 'mostra') +
    (tmHa(ym) && today() >= tmFine(ym) ? (tmDoc(ym).ok ? `<div class="card row" style="gap:10px"><i class="ti ti-lock" style="font-size:22px;color:var(--green)"></i><span class="sp"><b>Mese chiuso</b><span class="small" style="display:block">Confermato il ${fdate(tmDoc(ym).ok)}</span></span><button class="pl" data-tmscheda="${ym}" style="background:var(--pri-l);color:var(--pri-d)">Scheda</button></div>`
      : `<button class="btn" data-tmchiudi="${ym}" style="margin:0 0 12px;${D && !D.K.length ? 'background:var(--green)' : ''}"><i class="ti ti-lock"></i>Chiudi il mese di ${MESI[mo - 1].toLowerCase()}</button>`) : '') +
    (D && D.K.length ? `<div class="card"><div class="sec" style="margin:2px 0 6px"><i class="ti ti-building"></i>Ufficio paghe</div><p class="small" style="margin:0 0 8px">${D.K.map(x => x.l.toLowerCase()).join(', ')}${D.tot > 0 ? ` · ti mancano ${eur(D.tot)}` : D.tot < 0 ? ` · ${eur(-D.tot)} in più` : ''}</p>
        <div class="row" style="gap:6px">${Object.entries(PG_ST).map(([k, [l, bg, fg, ic]]) => `<button class="sp" data-pgst="${ym}|${k}" style="border:2px solid ${st.st === k ? fg : 'var(--line2)'};background:${st.st === k ? bg : 'var(--card)'};color:${st.st === k ? fg : 'var(--ink2)'};border-radius:14px;padding:9px 4px;font-size:12.5px;font-weight:800"><i class="ti ${ic}" style="font-size:19px;display:block"></i>${l}</button>`).join('')}</div>
        ${st.d || st.note ? `<p class="small" style="margin:8px 2px 0">${st.st === 'fatto' && st.d ? `Fatto presente il ${fdate(st.d)}` : st.st === 'ok' && st.d ? `Sistemato il ${fdate(st.d)}` : ''}${st.note ? (st.d && st.st !== 'da' ? ' · ' : '') + esc(st.note) : ''}</p>` : ''}
        <button class="li" data-pgnota="${ym}" style="width:100%;gap:8px;padding:9px 0 0;color:var(--ink2);font-size:13px"><i class="ti ti-pencil"></i><span class="sp" style="text-align:left">${st.note ? 'Modifica la nota' : 'Aggiungi una nota (con chi hai parlato, cosa ti hanno detto…)'}</span></button></div>` : '') +
    (!off ? `<button class="li" data-pgign="${ym}" style="width:100%;justify-content:center;gap:6px;margin:0 0 12px;color:var(--ink3);font-size:13px"><i class="ti ti-eye-off"></i>Non confrontare questo mese con la busta</button>` : '') +
    `</div><div>` + sezR('giorni', 'ti-list-details', 'Giorno per giorno', `<div class="card" style="padding:8px 10px">${det || '<p class="small">Nessun turno segnato in questo mese.</p>'}</div>`, true, `${R.giorni.length} giorni · mostra`) + `
    <div class="card row" style="font-size:13.5px;align-items:flex-start"><i class="ti ti-info-circle" style="font-size:20px;color:var(--pri)"></i><span class="sp">Notturno dalle 22 alle 5 · festivi nazionali, 4 ottobre e San Pancrazio (9 luglio); Pasqua conta solo come domenica · ogni turno conta nel giorno e nel mese in cui inizia · festivo e domenicale a giornata, notturno e straordinario a ore${c.dal ? ` · controllo da ${MESI[+c.dal.slice(5) - 1].toLowerCase()} ${c.dal.slice(0, 4)}` : ''}</span></div>
    <button class="btn ghost" data-a="pgDal"><i class="ti ti-calendar-event"></i>Controlla dal mese…</button>
    <p class="small" style="text-align:center;margin-top:8px">Lo straordinario lo segni nel giorno: Turni → tocca il giorno → Straordinario.</p></div></div>`;
};
function pgDal() { const y0 = +today().slice(0, 4);
  openForm({ title: 'Controlla dal mese', fields: [{ k: 'dal', l: 'Controlla le buste a partire da', type: 'select', opts: [['', 'Tutti i mesi'], ...Array.from({ length: 48 }, (_, i) => { const d0 = new Date(y0 - 3, i + 12, 1); return [`${d0.getFullYear()}-${pad(d0.getMonth() + 1)}`, `${MESI[d0.getMonth()]} ${d0.getFullYear()}`]; }).filter(x => x[0] <= today().slice(0, 7))] },
    { k: 'h', type: 'note', l: 'I mesi prima non entrano nel riepilogo e non hanno il confronto: utile se hai caricato buste vecchie con turni incompleti.' }],
    val: { dal: cfg().dal }, onSave: v => { cfgSet({ dal: v.dal || '' }); } }); }

/* ---------- PROFILO: account, sigle, backup ---------- */
SCREENS.profilo = () => { const c = cfg(), u = S.user, L = Object.entries(c.legenda);
  return `<div class="narrow">` + hdr('Profilo', 'Account, sigle e backup', 'ti-user-circle') + scattoBadge() +
    `<div class="card row">${u && u.photoURL ? `<img src="${esc(u.photoURL)}" alt="" style="width:46px;height:46px;border-radius:50%">` : `<span class="hic" style="width:46px;height:46px;border-radius:50%;box-shadow:none"><i class="ti ti-user"></i></span>`}<span class="sp"><b>${esc(u ? u.displayName || u.email : 'Modalità prova')}</b><span class="small" style="display:block">${u ? esc(u.email || '') + ' · dati sincronizzati sul cloud' : 'I dati restano solo su questo dispositivo'}</span></span></div>
    <button class="card row" data-guida="0" style="width:100%;text-align:left;gap:12px;background:linear-gradient(135deg,var(--g1),var(--g2));color:#fff"><i class="ti ti-book-2" style="font-size:28px"></i><span class="sp"><b style="font-size:16px">Come funziona l'app</b><span style="display:block;font-size:13px;opacity:.9">La guida passo passo: turni, buste, controllo</span></span><i class="ti ti-chevron-right"></i></button>
    <div class="sec"><i class="ti ti-palette"></i>Colore dell'app</div><div class="card"><div class="row" style="gap:12px;flex-wrap:wrap;justify-content:center;padding:4px 0">${Object.entries(TEMI).map(([k, t]) => `<button data-tema="${k}" style="display:flex;flex-direction:column;align-items:center;gap:5px;font-size:12px;font-weight:800;color:var(--ink2)"><span class="sw${(c.tema || 'indaco') === k ? ' on' : ''}" style="background:linear-gradient(135deg,${t[4]},${t[6]})">${(c.tema || 'indaco') === k ? '<i class="ti ti-check" style="font-size:24px"></i>' : ''}</span>${t[0]}</button>`).join('')}</div><p class="small" style="text-align:center;margin:6px 0 0">Tocca un colore per provarlo subito: resta salvato sul tuo account.</p>
      <div class="fl" style="margin:14px 0 2px"><label>Aspetto</label><div class="sg" style="margin:0;background:var(--bg)">${[['chiaro', 'ti-sun', 'Chiaro'], ['scuro', 'ti-moon', 'Scuro'], ['auto', 'ti-device-mobile', 'Automatico']].map(([k, ic, l]) => `<button data-aspetto="${k}" class="${(c.aspetto || 'auto') === k ? 'on' : ''}"><i class="ti ${ic}"></i> ${l}</button>`).join('')}</div><p class="small" style="margin:6px 2px 0">Automatico segue l'impostazione del telefono o del computer.</p></div></div>
    <div class="sec"><i class="ti ti-table"></i>Foglio dei turni</div><div class="card"><button class="li" data-a="nomeForm" style="width:100%;text-align:left"><i class="ti ti-id-badge-2" style="font-size:22px;color:var(--pri)"></i><span class="sp"><b>Come sei scritto nel foglio</b><span class="small" style="display:block">${esc(c.nomeFoglio || 'non impostato')}</span></span><i class="ti ti-pencil" style="color:var(--ink3)"></i></button>
      <button class="li" data-a="laMiaPaga" style="width:100%;text-align:left"><i class="ti ti-cash" style="font-size:22px;color:var(--pri)"></i><span class="sp"><b>La mia paga</b><span class="small" style="display:block">livello, paga, tariffe e quando cambiano</span></span><i class="ti ti-chevron-right" style="color:var(--ink3)"></i></button>
      <button class="li" data-a="rileggiTutte" style="width:100%;text-align:left"><i class="ti ti-refresh" style="font-size:22px;color:var(--pri)"></i><span class="sp"><b>${rilTutte ? `Rileggo le buste… ${rilTutte.n} di ${rilTutte.tot}` : 'Rileggi tutte le buste'}</b><span class="small" style="display:block">${rilTutte ? 'puoi continuare a usare l\'app' : `${S.buste.filter(d => d.file).length} con il file · aggiorna voci, livello e scatti`}</span>${rilTutte ? `<span class="rbar" style="display:block;margin-top:6px"><span style="display:block;height:100%;width:${Math.round(rilTutte.n / rilTutte.tot * 100)}%;background:var(--pri)"></span></span>` : ''}</span></button>
      <button class="li" data-a="assForm" style="width:100%;text-align:left"><i class="ti ti-briefcase" style="font-size:22px;color:var(--pri)"></i><span class="sp"><b>Data di assunzione</b><span class="small" style="display:block">${c.assunto ? `${fdate(c.assunto)} ${c.assunto.slice(0, 4)} · prima il calendario è spento` : 'non impostata'}</span></span><i class="ti ti-pencil" style="color:var(--ink3)"></i></button>
      <div class="li" style="display:block"><b>Le tue sigle</b><p class="small" style="margin:2px 0 8px">Quelle del foglio le conosco già (1P/L, 2P/L, 3P/L, 1a/al, 9a/al, R, RA, F, C, MRC, 104, CP, CS…). Qui aggiungi quelle nuove o con un orario diverso (funivia, estate…).</p><div class="row" style="gap:6px;flex-wrap:wrap">${L.map(([k, v]) => `<button class="pl" data-sig="${esc(k)}" style="background:var(--pri-l);color:var(--pri-d);font-size:13px;padding:6px 11px">${esc(k)} <span style="font-weight:600">${esc(v.ore || TT[v.tipo || 'riposo'][0])}</span></button>`).join('')}<button class="pl" data-sig="" style="background:var(--card);border:1.5px dashed var(--line2);font-size:13px;padding:6px 11px"><i class="ti ti-plus"></i> Sigla</button></div></div></div>
    <div class="sec"><i class="ti ti-shield-lock"></i>Backup</div><div class="card"><p class="small" style="margin:0 0 10px">${S.mode === 'cloud' ? 'I dati sono già salvati sul cloud e li ritrovi entrando con lo stesso account. Il backup con codice serve in più: per tenere una copia sicura o per spostare tutto su un altro account.' : 'Nella modalità prova i dati stanno solo su questo dispositivo: scarica un file di backup ogni tanto.'}</p>
      ${S.mode === 'cloud' ? `<button class="btn" data-a="bkMake"><i class="ti ti-cloud-lock"></i>Crea un backup con codice</button>${c.bkCode ? `<p class="small" style="text-align:center;margin:8px 0 0">Ultimo backup: ${fdate(c.bkData)} ${c.bkData.slice(0, 4)} · codice <b>${esc(c.bkCode)}</b></p>` : ''}<button class="btn ghost" data-a="bkRestore" style="margin-top:8px"><i class="ti ti-key"></i>Ripristina con un codice</button>` : ''}
      <div class="gr2" style="margin-top:8px"><button class="btn ghost" data-a="bkFile" style="margin:0"><i class="ti ti-download"></i>Scarica file</button><button class="btn ghost" data-a="bkFileLoad" style="margin:0"><i class="ti ti-upload"></i>Carica file</button></div>
      </div>
    ${S.mode === 'cloud' ? `<div class="sec"><i class="ti ti-user-cog"></i>Account</div><div class="card"><button class="li" data-a="pwForm" style="width:100%;text-align:left"><i class="ti ti-lock" style="font-size:22px;color:var(--pri)"></i><span class="sp"><b>Password per l'app sulla Home</b><span class="small" style="display:block">Sull'iPhone l'icona sulla Home a volte non accetta Google: con una password entri sempre</span></span></button><button class="li" data-a="logout" style="width:100%;text-align:left;color:var(--red-d)"><i class="ti ti-logout" style="font-size:22px"></i><b class="sp">Esci</b></button></div>` : window.FIREBASE_CONFIG ? `<button class="btn" data-a="goLogin" style="margin-top:6px"><i class="ti ti-login"></i>Entra con il tuo account</button>` : ''}
    <p class="small" style="text-align:center;margin-top:12px">Per installarla: Android › menu ⋮ › Installa app · iPhone › Condividi › Aggiungi alla schermata Home.</p></div>`; };

/* backup con codice: cifrato sul telefono con il codice (AES-GCM); sul cloud finisce solo il contenuto cifrato, sotto un nome ricavato dal codice */
const BK_A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const bkGen = () => { const r = crypto.getRandomValues(new Uint8Array(12)); let s = ''; r.forEach(b => s += BK_A[b % 32]); return s.match(/.{4}/g).join('-'); };
const bkNorm = c => String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/O/g, '0').replace(/I/g, '1');
async function bkKeys(code) { const te = new TextEncoder(), c = bkNorm(code);
  const idb = await crypto.subtle.digest('SHA-256', te.encode('busta-chiara|id|' + c)), id = [...new Uint8Array(idb)].map(b => b.toString(16).padStart(2, '0')).join('').slice(0, 40);
  const base = await crypto.subtle.importKey('raw', te.encode(c), 'PBKDF2', false, ['deriveKey']);
  const key = await crypto.subtle.deriveKey({ name: 'PBKDF2', salt: te.encode('busta-chiara-backup'), iterations: 150000, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']); return { id, key }; }
const b64 = u8 => { let s = ''; for (let i = 0; i < u8.length; i += 32768) s += String.fromCharCode.apply(null, u8.subarray(i, i + 32768)); return btoa(s); };
const ub64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
async function bkDati(conFile) { const o = { app: 'busta-chiara', ver: VER, creato: new Date().toISOString(), turni: S.turni, buste: S.buste, config: cfg(), mesi: (({ id, ...m }) => m)(S.config.mesi || {}) }; if (conFile) o.files = await DB.all('files'); return o; }
async function bkMake() { if (S.mode !== 'cloud') return;
  sheet(`<div style="text-align:center;padding:30px 10px"><i class="ti ti-cloud-lock" style="font-size:46px;color:var(--pri)"></i><h2 style="margin:10px 0 4px">Preparo il backup…</h2><p class="small">Turni, buste e file: può volerci un minuto</p></div>`);
  try { const code = bkGen(), { id, key } = await bkKeys(code), dati = new TextEncoder().encode(JSON.stringify(await bkDati(true)));
    const iv = crypto.getRandomValues(new Uint8Array(12)), enc = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, dati)), s = b64(enc), CH = 700000, parti = Math.ceil(s.length / CH);
    const db = firebase.firestore(), ref = db.collection('backup').doc(id), uid = S.user.uid;
    await ref.set({ uid, t: Date.now(), parti, iv: b64(iv), kb: Math.round(s.length / 1024) });
    for (let i = 0; i < parti; i++) await ref.collection('parti').doc(String(i)).set({ uid, d: s.slice(i * CH, (i + 1) * CH) });
    const old = cfg().bkId; if (old && old !== id) bkDel(old).catch(() => {});
    cfgSet({ bkId: id, bkCode: code, bkData: today() });
    sheet(`<div class="row" style="margin-bottom:10px"><h2 class="sp">Backup pronto</h2><button class="ib" data-a="sheetClose" aria-label="Chiudi"><i class="ti ti-x"></i></button></div>
      <p class="small" style="margin:0 2px 10px">Questo è il codice del backup: <b>scrivilo o fai uno screenshot</b>. Con il codice ripristini tutto, anche da un altro account. Chi non ha il codice non può leggerlo.</p>
      <div class="code">${code}</div><button class="btn" data-copy="${code}" style="margin-top:12px"><i class="ti ti-copy"></i>Copia il codice</button>
      <p class="small" style="text-align:center;margin-top:8px">${turnCount()} · ${S.buste.length} buste · ${Math.round(s.length / 1024)} KB. Un nuovo backup sostituisce il precedente.</p>`);
  } catch (e) { console.warn(e); sheet(`<div style="text-align:center;padding:24px 10px"><i class="ti ti-alert-triangle" style="font-size:44px;color:var(--red)"></i><h2 style="margin:10px 0 6px">Backup non riuscito</h2><p class="small">${esc(e.code || e.message)}</p></div>`); } }
const turnCount = () => `${S.turni.length} giorni di turni`;
async function bkDel(id) { const ref = firebase.firestore().collection('backup').doc(id), d = await ref.get(); if (!d.exists) return; for (let i = 0; i < (d.data().parti || 0); i++) await ref.collection('parti').doc(String(i)).delete(); await ref.delete(); }
function bkRestore() { openForm({ title: 'Ripristina con un codice', fields: [{ k: 'code', l: 'Codice del backup', req: 1, ph: 'XXXX-XXXX-XXXX' }, { k: 'h', type: 'note', l: 'Turni e buste del backup vengono aggiunti a quelli che hai; se un giorno o una busta c\'è già, vale quello del backup.' }], saveLabel: 'Ripristina',
  onSave: v => { if (bkNorm(v.code).length !== 12) return 'Il codice ha 12 caratteri (es. ABCD-EFGH-JK23)'; setTimeout(() => bkRestoreGo(v.code), 50); } }); }
async function bkRestoreGo(code) {
  sheet(`<div style="text-align:center;padding:30px 10px"><i class="ti ti-key" style="font-size:46px;color:var(--pri)"></i><h2 style="margin:10px 0 4px">Cerco il backup…</h2></div>`);
  try { const { id, key } = await bkKeys(code), ref = firebase.firestore().collection('backup').doc(id), d = await ref.get(); if (!d.exists) throw new Error('Nessun backup con questo codice');
    const h = d.data(); let s = ''; for (let i = 0; i < h.parti; i++) { const p = await ref.collection('parti').doc(String(i)).get(); s += p.data().d; }
    let dati; try { dati = JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: ub64(h.iv) }, key, ub64(s)))); } catch (e) { throw new Error('Codice non valido'); }
    await bkApply(dati); } catch (e) { sheet(`<div style="text-align:center;padding:24px 10px"><i class="ti ti-alert-triangle" style="font-size:44px;color:var(--red)"></i><h2 style="margin:10px 0 6px">Ripristino non riuscito</h2><p class="small">${esc(e.code === 'permission-denied' ? 'Accesso negato' : e.message)}</p></div>`); } }
async function bkApply(o) { if (!o || o.app !== 'busta-chiara') throw new Error('Non è un backup di Busta Chiara');
  let nT = 0, nB = 0; for (const f of o.files || []) { const { id, ...r } = f; await DB.set('files', id, r); }
  (o.turni || []).forEach(t => { const { id, ...r } = t, ex = turnoRec(r.data); if (ex && ex.id !== id) DB.del('turni', ex.id); DB.set('turni', id, r); nT++; });
  (o.buste || []).forEach(b => { const { id, ...r } = b; DB.set('buste', id, r); nB++; });
  if (o.config) { const { bkId, bkCode, bkData, ...c } = o.config, cur = cfg(); cfgSet({ ...c, legenda: { ...c.legenda, ...cur.legenda }, seg: { ...c.seg, ...cur.seg }, bkId: cur.bkId, bkCode: cur.bkCode, bkData: cur.bkData }); }
  if (o.mesi) { const { id, ...cur } = S.config.mesi || {}; DB.set('config', 'mesi', { ...o.mesi, ...cur }); }
  closeSheet(); render(); toast(o.msg ? o.msg.replace('{n}', nT) : `Ripristinati ${nT} giorni di turni e ${nB} buste`); }
async function bkFile() { toast('Preparo il file…'); const o = await bkDati(true), b = new Blob([JSON.stringify(o)], { type: 'application/json' }), a = document.createElement('a');
  a.href = URL.createObjectURL(b); a.download = `busta-chiara-backup-${today()}.json`; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 3000); }
function pickJson(cb) { const fi = document.createElement('input'); fi.type = 'file'; fi.accept = 'application/json,.json'; fi.onchange = async () => { const f = fi.files[0]; if (!f) return; try { cb(JSON.parse(await f.text())); } catch (e) { toast('File non valido: ' + e.message); } }; fi.click(); }
/* dall'app Casa: il file di backup (Impostazioni › Esporta) ha turni, documenti di lavoro e configurazione; i PDF delle buste non ci sono */
function casaImport() { pickJson(o => { if (!o || !Array.isArray(o.turni) || !Array.isArray(o.documenti)) { toast('Non è un backup dell\'app Casa'); return; }
  const P = {}; o.turni.forEach(t => { (P[t.per] = P[t.per] || { t: 0, b: 0 }).t++; }); o.documenti.filter(d => d.cat === 'Lavoro').forEach(d => { (P[d.per] = P[d.per] || { t: 0, b: 0 }).b++; });
  const ids = Object.keys(P).filter(Boolean).sort((a, b) => P[b].b - P[a].b || P[b].t - P[a].t); if (!ids.length) { toast('Nel file non ci sono turni né buste'); return; }
  S.ui.casa = o; sheet(`<div class="row" style="margin-bottom:10px"><h2 class="sp">Di chi sono i dati?</h2><button class="ib" data-a="sheetClose" aria-label="Chiudi"><i class="ti ti-x"></i></button></div><p class="small" style="margin:0 2px 10px">Nel backup ci sono più persone: scegli la tua (di solito quella con le buste paga).</p><div class="card">${ids.map((k, i) => `<button class="li" data-casaper="${esc(k)}" style="width:100%;text-align:left"><i class="ti ti-user" style="font-size:22px;color:var(--pri)"></i><span class="sp"><b>Persona ${i + 1}</b><span class="small" style="display:block">${P[k].t} giorni di turni · ${P[k].b} buste paga</span></span><i class="ti ti-chevron-right"></i></button>`).join('')}</div><p class="small" style="text-align:center">I PDF delle buste non sono nel backup di Casa: li allega aprendo ogni busta.</p>`); }); }
function casaImportGo(per) { const o = S.ui.casa; if (!o) return; let nT = 0, nB = 0;
  o.turni.filter(t => t.per === per && t.data).forEach(t => { const ex = turnoRec(t.data), r = { data: t.data, tipo: t.tipo || 'turno', ore: t.ore || '', note: t.note || '', sigla: t.sigla || '', str: num(t.str), t: Date.now() }; if (ex) DB.set('turni', ex.id, { ...ex, ...r }); else DB.add('turni', r); nT++; });
  o.documenti.filter(d => d.cat === 'Lavoro' && d.per === per).forEach(d => { const mn = d.mensilita || 'ordinaria'; if (S.buste.some(b => +b.anno === +d.anno && +b.mese === +d.mese && (b.mensilita || 'ordinaria') === mn)) return;
    DB.add('buste', { anno: +d.anno || 0, mese: +d.mese || 0, mensilita: mn, netto: num(d.netto), lordo: num(d.lordo), trattenute: num(d.trattenute), irpef: num(d.irpef), contributi: num(d.contributi), tfr: num(d.tfr), tfrOk: !!d.tfrOk, agg: d.agg || '', aggEur: num(d.aggEur), voci: d.voci || [], azienda: d.azienda || '', file: null, t: Date.now() }); nB++; });
  const cc = o.config || {}, pg = ((cc.paga || {}).per || {})[per] || {}, tc = cc.turniCfg || {}, leg = (tc.legenda || {})[per] || {}, myL = {}; Object.entries(leg).forEach(([k, v]) => { if (v && v.ore && !TF_LEG[tfNorm(k)]) myL[k] = { ore: String(v.ore).replace('–', '-') }; });
  cfgSet({ seg: { ...(pg.seg || {}), ...cfg().seg }, ign: [...new Set([...(pg.ign || []), ...cfg().ign])], dal: cfg().dal || pg.dal || '', nomeFoglio: cfg().nomeFoglio || (tc.foglio || {})[per] || '', legenda: { ...myL, ...cfg().legenda } });
  const tmC = ((cc.turniMesi || {})[per]) || {}, mz = {}; Object.entries(tmC).forEach(([k, v]) => { if (v && v.ok) mz[k] = { ok: v.ok }; }); if (Object.keys(mz).length) { const { id, ...cur } = S.config.mesi || {}; DB.set('config', 'mesi', { ...mz, ...cur }); }
  S.ui.casa = null; closeSheet(); render(); toast(`Importati ${nT} giorni di turni e ${nB} buste`); }



/* ============ temi di colore ============ */
const TEMI = { indaco: ['Indaco', '#4F46E5', '#312E81', '#E8E7FD', '#6366F1', '#4338CA', '#312E81'], oceano: ['Oceano', '#0E7490', '#164E63', '#DDF4F8', '#22B8CF', '#0E7490', '#164E63'],
  smeraldo: ['Smeraldo', '#059669', '#064E3B', '#DCF5EA', '#10B981', '#059669', '#064E3B'], corallo: ['Corallo', '#E11D48', '#881337', '#FDE4EA', '#FB7185', '#E11D48', '#881337'],
  tramonto: ['Tramonto', '#EA580C', '#7C2D12', '#FFEBD9', '#F59E0B', '#EA580C', '#9A3412'], ametista: ['Ametista', '#7C3AED', '#4C1D95', '#EEE7FE', '#A78BFA', '#7C3AED', '#4C1D95'],
  notte: ['Notte', '#334155', '#0F172A', '#E2E8F0', '#475569', '#1E293B', '#0F172A'], oro: ['Oro', '#B45309', '#713F12', '#FDF0D5', '#EAB308', '#CA8A04', '#854D0E'] };
const temaCol = () => TEMI[cfg().tema] || TEMI.indaco;
const scuro = () => document.documentElement.dataset.mode === 'dark';
function modoApplica(m) { m = m || cfg().aspetto || 'auto'; try { localStorage.setItem('busta-modo', m); } catch (e) { }
  const d = m === 'scuro' || (m === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches); if (d) document.documentElement.dataset.mode = 'dark'; else delete document.documentElement.dataset.mode; temaApplica(cfg().tema); }
try { matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { if ((cfg().aspetto || 'auto') === 'auto') { modoApplica('auto'); schedule(); } }); } catch (e) { }
function temaApplica(k) { const t = TEMI[k] || TEMI.indaco, hex = t[1], d = scuro(), v = { '--pri': d ? t[4] : t[1], '--pri-d': d ? t[3] : t[2], '--pri-l': d ? hex + '38' : t[3], '--g1': t[4], '--g2': t[5], '--g3': t[6], '--sh': hex + (d ? '30' : '47') };
  Object.entries(v).forEach(([a, b]) => document.documentElement.style.setProperty(a, b)); try { localStorage.setItem('busta-tema', JSON.stringify(v)); } catch (e) { }
  const m = document.querySelector('meta[name=theme-color]'); if (m) m.content = d ? '#0F1117' : '#F3F5FF'; }

/* ============ giorno per giorno: elenco a calendario con festività ============ */
function giorniLista(ym) { const n = +tmFine(ym).slice(8), t = today(), R = pgCalc(ym); let s = '';
  for (let g = 1; g <= n; g++) { const ds = `${ym}-${pad(g)}`, d = parse(ds), wd = d.getDay(), x = turnoDi(ds), fe = festivo(ds), r = R.giorni.find(z => z.ds === ds) || {}; if (preAss(ds) && !x) continue;
    if (g === 1 || wd === 1) { const fine = Math.min(n, g + (wd === 0 ? 0 : 7 - wd)); s += `<div class="wk">${g === fine ? `${g}` : `${g} – ${fine}`} ${MESI[+ym.slice(5) - 1].toLowerCase()}</div>`; }
    const c = x ? tCol(x) : ['var(--line)', 'var(--ink3)'], lab = !x ? '—' : x.tipo === 'turno' ? (x.sigla || 'Turno') : (x.sigla || TT[x.tipo][0]), cosa = !x ? '<span style="color:var(--red-d);font-weight:800">non segnato</span>' : x.tipo === 'turno' ? esc(x.ore.join(' · ') || 'orario da scegliere') : esc(TT[x.tipo][0] + (x.note ? ' · ' + x.note : ''));
    const chips = [x && x.mr ? `<span class="chip" style="background:var(--red);color:#fff">MR</span>` : '', r.dom ? `<span class="chip" style="background:var(--amber-l);color:var(--amber-d)"><i class="ti ti-sun"></i> dom.</span>` : '', r.fe ? `<span class="chip" style="background:var(--red-l);color:var(--red-d)"><i class="ti ti-confetti"></i> festivo</span>` : '', r.not ? `<span class="chip" style="background:var(--purple-l);color:var(--purple-d)"><i class="ti ti-moon"></i> ${fq(r.not)} h</span>` : '', r.str ? `<span class="chip" style="background:var(--amber);color:#fff"><i class="ti ti-clock-plus"></i> ${strHM(r.str)}</span>` : ''].join('');
    s += `<div class="dl${fe ? ' fe' : wd === 0 ? ' dom' : ''}${ds === t ? ' oggi' : ''}"><span class="dn"><small>${GG[wd]}</small><b>${g}</b></span><span class="sp" style="min-width:0"><span class="row" style="gap:7px"><span class="sg2" style="background:${c[0]};color:${c[1]}">${esc(lab)}</span><span class="small" style="font-weight:700;color:var(--ink2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${cosa}</span></span>${fe ? `<span class="small" style="display:block;color:var(--red-d);font-weight:800;margin-top:2px">🎉 ${esc(fe)}</span>` : ''}</span><span class="chips">${chips}</span></div>`; }
  return s; }

/* ============ home dei turni: prossimo turno e festività ============ */
function prossimoTurno() { const now = new Date(), t = today(), mins = now.getHours() * 60 + now.getMinutes();
  for (let k = 0; k < 45; k++) { const ds = addDays(t, k), x = turnoDi(ds); if (!x || x.tipo !== 'turno' || !x.ore.length) continue; const st = hm(x.ore[0].split('–')[0]); if (k === 0 && st + 390 <= mins) continue;
    const start = parse(ds); start.setMinutes(st); return { ds, x, k, inCorso: k === 0 && st <= mins, diff: Math.round((start - now) / 60000) }; } return null; }
const fraTxt = m => m < 60 ? `fra ${m} min` : m < 60 * 36 ? `fra ${Math.floor(m / 60)} h${m % 60 ? ' ' + (m % 60) + ' min' : ''}` : `fra ${Math.round(m / 1440)} ${Math.round(m / 1440) === 1 ? 'giorno' : 'giorni'}`;
/* banner: saluto e data, poi oggi (riquadro bianco) e domani (trasparente) affiancati. Solo informativo: si modifica dal calendario */
function homeHero() { const u = S.user, nome = u && u.displayName ? u.displayName.split(' ')[0] : '', now = new Date(), h = now.getHours(), mins = h * 60 + now.getMinutes(), saluto = h < 13 ? 'Buongiorno' : h < 18 ? 'Buon pomeriggio' : 'Buonasera', t = today(), dm = addDays(t, 1);
  const stato = (ds, k) => { const x = turnoDi(ds); if (!x) return { x, tit: 'Non segnato', sub: '' };
    if (x.tipo !== 'turno') return { x, tit: x.sigla === 'RA' ? 'Riposo agg.' : TT[x.tipo][0], sub: '' };
    const o = x.ore[0] || '', [a, b] = o.split('–'); if (!a || !b) return { x, tit: o || 'Turno', sub: '' }; const st = hm(a); let en = hm(b); if (en <= st) en += 1440;
    return { x, a, b, tit: o, sub: !k ? (mins < st ? fraTxt(st - mins) : mins < en ? 'in corso' : 'finito') : '' }; };
  const O = stato(t, 0), D = stato(dm, 1), ie = turnoDi(addDays(t, -1)), ieO = ie && ie.tipo === 'turno' && ie.ore[0] ? ie.ore[0].split('–') : null;
  const ieri = ieO && ieO[1] && hm(ieO[1]) <= hm(ieO[0]) && mins < hm(ieO[1]) ? `<div class="hpill" style="display:inline-flex;margin-top:8px"><i class="ti ti-moon"></i> Turno di ieri in corso fino alle ${ieO[1]}</div>` : '';
  const lavora = x => x && x.tipo === 'turno', P = !lavora(O.x) && !lavora(D.x) ? prossimoTurno() : null;
  const box = (L, Z, ds, on) => { const pc = on ? 'background:#ECEBFF;color:#2F2A8A' : '', pl = [Z.x && Z.x.sigla && Z.x.tipo === 'turno' ? Z.x.sigla : '', Z.sub, Z.x && Z.x.mr ? 'Mancato riposo' : '', Z.x && Z.x.str ? '+' + strHM(Z.x.str) + ' straord.' : '', festivo(ds) ? '🎉 ' + festivo(ds) : ''].filter(Boolean);
    return `<div style="flex:1;min-width:0;padding:12px;border-radius:18px;${on ? 'background:#fff;color:#2F2A8A' : 'background:rgba(255,255,255,.15);box-shadow:inset 0 0 0 1px rgba(255,255,255,.25)'}"><div style="font-size:11px;font-weight:900;letter-spacing:.6px;text-transform:uppercase;opacity:.75">${L} · ${GG[parse(ds).getDay()]} ${+ds.slice(8)}</div>
      <div style="font-size:${Z.a ? 22 : 19}px;font-weight:900;line-height:1.15;margin-top:4px">${Z.a ? `${Z.a}<span style="font-size:15px;opacity:.7">–${Z.b}</span>` : esc(Z.tit)}</div>${pl.length ? `<div class="row" style="gap:5px;margin-top:6px;flex-wrap:wrap">${pl.map(v => `<span class="hpill" style="${pc}">${esc(v)}</span>`).join('')}</div>` : ''}</div>`; };
  return `<div class="hero" style="position:relative;overflow:hidden"><div class="lab">${saluto}${nome ? ', ' + esc(nome) : ''} 👋</div><div style="font-size:20px;font-weight:900;margin-top:2px">${GGL[parse(t).getDay()]} ${+t.slice(8)} ${MESI[+t.slice(5, 7) - 1]} ${t.slice(0, 4)}</div>${ieri}
    <div class="row" style="gap:10px;margin-top:14px;align-items:stretch">${box('Oggi', O, t, 1)}${box('Domani', D, dm, 0)}</div>
    ${P ? `<div style="font-size:13px;font-weight:700;opacity:.92;margin-top:10px"><i class="ti ti-arrow-right"></i> Prossimo turno: <b>${GGL[parse(P.ds).getDay()]} ${fdate(P.ds)} · ${esc(P.x.ore[0])}</b>${P.x.sigla ? ' · ' + esc(P.x.sigla) : ''} (${fraTxt(P.diff)})</div>` : ''}</div>`; }
function prossimeFeste() { const t = today(), L = []; for (let k = 0; k < 400 && L.length < 4; k++) { const ds = addDays(t, k), f = festivo(ds); if (f) L.push([ds, f]); }
  return `<div class="sec"><i class="ti ti-confetti"></i>Prossime festività</div><div class="card" style="padding:8px 10px">${L.map(([ds, f]) => { const x = turnoDi(ds), d = parse(ds), k = Math.round((d - parse(t)) / 864e5);
    return `<button class="dl fe" data-tday="${ds}" style="width:100%;text-align:left"><span class="dn"><small>${MESI3[d.getMonth()]}</small><b>${d.getDate()}</b></span><span class="sp"><b style="display:block">${esc(f)}</b><span class="small">${GGL[d.getDay()]}${k === 0 ? ' · oggi' : k === 1 ? ' · domani' : ` · fra ${k} giorni`}</span></span>${x ? `<span class="chip" style="background:${tCol(x)[0]};color:${tCol(x)[1]};font-size:12px">${x.tipo === 'turno' ? 'lavori ' + esc(x.sigla || '') : TT[x.tipo][0]}</span>` : ''}</button>`; }).join('')}</div>`; }


/* ============ stima della prossima busta ============ */
/* quantità dai turni del mese × tariffe (colonna Base) dell'ultima busta con le voci; il netto è stimato con il rapporto netto/lordo di quella busta */
function stimaMese(ym) { const R = pgCalc(ym), Bs = S.buste.filter(d => (d.voci || []).length && (d.mensilita || 'ordinaria') === 'ordinaria' && `${d.anno}-${pad(+d.mese)}` < ym).sort((a, b) => (+b.anno - +a.anno) || (+b.mese - +a.mese)), B = Bs[0]; if (!B || !R.giorni.length) return null;
  const calc = { gg: R.gg, gg2: R.gg, mr: R.mr, dom: R.dom, fest: R.fest, not: R.not, str: R.str, p104: R.p104 }, V = B.voci, used = new Set(); let tot = 0, prev = 0; const L = [];
  PG_VOCI.forEach(([k, l, rx, u]) => { if (!(k in calc)) return; const vi = V.findIndex((z, i) => !used.has(i) && rx.test(z.d)); if (vi < 0) return; used.add(vi); const v = V[vi]; if (!v.b) return;
    const imp = Math.round(calc[k] * v.b * 100) / 100; tot += imp; prev += v.e || 0; if (calc[k]) L.push({ l, q: calc[k], u, b: v.bs || String(v.b), imp }); });
  const rap = num(B.lordo) ? num(B.netto) / num(B.lordo) : .75, base = num(B.netto) - (num(B.aggEur) || 0) * rap, netto = Math.round((base + (tot - prev) * rap) / 10) * 10;
  return { ym, B, L, tot: Math.round(tot * 100) / 100, netto, R, completo: !tmMancano(ym).filter(g => `${ym}-${pad(g)}` <= today()).length }; }
function stimaCard(ym) { const E = stimaMese(ym); if (!E || !E.L.length) return ''; const fin = today() >= tmFine(ym);
  return `<div class="card" style="border:2px dashed var(--line2)"><div class="row" style="gap:10px"><span class="ib" style="background:var(--pri-l);color:var(--pri-d)"><i class="ti ti-crystal-ball"></i></span><span class="sp"><b>Stima della busta di ${tmNome(ym)}</b><span class="small" style="display:block">${fin ? 'dai turni del mese' : 'dai turni segnati finora'} · tariffe della busta di ${tmNome(`${E.B.anno}-${pad(+E.B.mese)}`)}</span></span></div>
    <div class="row" style="margin:12px 2px 6px;align-items:flex-end"><span class="sp"><span class="small" style="font-weight:800">Netto stimato</span><b style="display:block;font-size:26px;line-height:1.1">circa ${eur0(E.netto)}</b></span><span style="text-align:right"><span class="small" style="font-weight:800">Voci variabili</span><b style="display:block;font-size:17px">${eur(E.tot)}</b></span></div>
    <details><summary class="small" style="cursor:pointer;text-decoration:underline">Come l'ho calcolata</summary><table class="tbl" style="margin-top:8px"><tr><th>Voce</th><th>Q.tà</th><th>Base</th><th>Importo</th></tr>${E.L.map(x => `<tr><td>${x.l}</td><td>${fq(x.q)}</td><td>${esc(x.b)}</td><td>${f2(x.imp)}</td></tr>`).join('')}</table><p class="small" style="margin:8px 0 0">Il netto è indicativo: tasse e trattenute del mese possono cambiare.${E.completo ? '' : ' Mancano ancora dei giorni nei turni.'}</p></details></div>`; }

/* ============ ferie, permessi ed ex festività ============ */
function saldiCard() { const B = S.buste.filter(d => d.saldi && (d.mensilita || 'ordinaria') === 'ordinaria').sort((a, b) => (+b.anno - +a.anno) || (+b.mese - +a.mese))[0]; if (!B) return '';
  const T = [['ferie', 'Ferie', 'ti-beach', 'teal'], ['permessi', 'Permessi', 'ti-clock-pause', 'pink'], ['exfest', 'Ex festività', 'ti-confetti', 'amber'], ['rol', 'ROL', 'ti-hourglass', 'blue']].filter(([k]) => B.saldi[k]);
  const un = (x, v) => `${fq(v)} ${x.u === 'h' ? 'ore' : (Math.abs(v - 1) < .005 ? 'giorno' : 'giorni')}`;
  return `<div class="sec"><i class="ti ti-beach"></i>Ferie e permessi</div><div class="card"><div class="kpis" style="grid-template-columns:repeat(${Math.min(T.length, 3)},minmax(0,1fr));margin-bottom:6px">${T.map(([k, l, ic, c]) => { const x = B.saldi[k]; return `<div class="kpi" style="background:var(--${c}-l)"><i class="ti ${ic}" style="color:var(--${c}-d)"></i><b style="color:var(--${c}-d)">${fq(x.res)}</b><span>${l} · ${x.u === 'h' ? 'ore' : 'giorni'}</span></div>`; }).join('')}</div>
    ${T.map(([k, l]) => { const x = B.saldi[k]; return `<div class="dd"><b class="sp">${l}</b><span class="small">${x.god ? `goduti ${un(x, x.god)} · ` : ''}${x.proj != null ? `a fine anno ${un(x, x.proj)}` : ''}</span></div>`; }).join('')}
    <p class="small" style="margin:8px 0 0">Residuo dalla busta di ${tmNome(`${B.anno}-${pad(+B.mese)}`)}.</p></div>`; }

/* ============ turni nel calendario del telefono (.ics) e promemoria ============ */
const icsD = (ds, hhmm) => ds.replace(/-/g, '') + 'T' + hhmm.replace(':', '') + '00';
const icsEsc = t => String(t).replace(/[\\;,]/g, m => '\\' + m).replace(/\n/g, '\\n');
function icsFile() { const c = cfg(), prima = +(c.promPrima ?? 60), t = today(), ev = [], st = new Date().toISOString().replace(/[-:]/g, '').slice(0, 15) + 'Z';
  const alarm = (min, txt) => min ? `BEGIN:VALARM\r\nACTION:DISPLAY\r\nDESCRIPTION:${icsEsc(txt)}\r\nTRIGGER:-PT${min}M\r\nEND:VALARM\r\n` : '';
  S.turni.filter(x => x.data >= addDays(t, -31)).sort((a, b) => a.data < b.data ? -1 : 1).forEach(r => { const x = turnoDi(r.data); if (!x) return; const nome = x.tipo === 'turno' ? `${x.mr ? 'Mancato riposo' : 'Turno'}${x.sigla ? ' ' + x.sigla : ''}` : TT[x.tipo][0] + (x.note ? ' · ' + x.note : '');
    if (x.tipo === 'turno' && x.ore.length) { x.ore.forEach((o, i) => { const [a, b] = o.split('–'), fine = hm(b) <= hm(a) ? addDays(r.data, 1) : r.data;
      ev.push(`BEGIN:VEVENT\r\nUID:busta-${r.data}-${i}@buste\r\nDTSTAMP:${st}\r\nDTSTART;TZID=Europe/Rome:${icsD(r.data, a)}\r\nDTEND;TZID=Europe/Rome:${icsD(fine, b)}\r\nSUMMARY:${icsEsc(nome)}\r\nDESCRIPTION:${icsEsc((festivo(r.data) ? 'Festivo: ' + festivo(r.data) + '. ' : '') + 'Da Busta Chiara')}\r\n${alarm(prima, nome + ' alle ' + a)}END:VEVENT\r\n`); }); }
    else ev.push(`BEGIN:VEVENT\r\nUID:busta-${r.data}-0@buste\r\nDTSTAMP:${st}\r\nDTSTART;VALUE=DATE:${r.data.replace(/-/g, '')}\r\nDTEND;VALUE=DATE:${addDays(r.data, 1).replace(/-/g, '')}\r\nSUMMARY:${icsEsc(nome)}\r\nTRANSP:TRANSPARENT\r\nEND:VEVENT\r\n`); });
  if (c.promMese !== false) for (let k = 0; k < 12; k++) { const ym = ymAdd(t.slice(0, 7), k), f = tmFine(ym), [y, m] = ym.split('-').map(Number), gbD = addDays(f, 1);
    ev.push(`BEGIN:VEVENT\r\nUID:busta-chiudi-${ym}@buste\r\nDTSTAMP:${st}\r\nDTSTART;TZID=Europe/Rome:${icsD(f, '20:00')}\r\nDTEND;TZID=Europe/Rome:${icsD(f, '20:15')}\r\nSUMMARY:${icsEsc('Busta Chiara: controlla e chiudi i turni di ' + MESI[m - 1].toLowerCase())}\r\n${alarm(1, 'Controlla e chiudi i turni del mese')}END:VEVENT\r\n`);
    ev.push(`BEGIN:VEVENT\r\nUID:busta-carica-${ym}@buste\r\nDTSTAMP:${st}\r\nDTSTART;TZID=Europe/Rome:${icsD(gbD, '18:00')}\r\nDTEND;TZID=Europe/Rome:${icsD(gbD, '18:15')}\r\nSUMMARY:${icsEsc('Busta Chiara: carica la busta paga di ' + MESI[m - 1].toLowerCase())}\r\n${alarm(1, 'Carica la busta paga e controllala')}END:VEVENT\r\n`); }
  return `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Busta Chiara//IT\r\nCALSCALE:GREGORIAN\r\nX-WR-CALNAME:Turni ASM\r\nX-WR-TIMEZONE:Europe/Rome\r\nBEGIN:VTIMEZONE\r\nTZID:Europe/Rome\r\nBEGIN:STANDARD\r\nDTSTART:19701025T030000\r\nRRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU\r\nTZOFFSETFROM:+0200\r\nTZOFFSETTO:+0100\r\nEND:STANDARD\r\nBEGIN:DAYLIGHT\r\nDTSTART:19700329T020000\r\nRRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU\r\nTZOFFSETFROM:+0100\r\nTZOFFSETTO:+0200\r\nEND:DAYLIGHT\r\nEND:VTIMEZONE\r\n${ev.join('')}END:VCALENDAR\r\n`; }
function calFile() { const c = cfg(), link = S.mode === 'cloud' && !!c.calCode; // con il link attivo servono solo gli avvisi, niente file
  openForm({ title: link ? 'Avvisi nel calendario' : 'Avvisi e file del calendario', saveLabel: link ? 'Salva' : 'Salva e scarica il file',
    extra: link ? `<p class="small" style="margin:0 2px 6px">Valgono per il calendario collegato: il telefono ti avvisa prima di ogni turno e ti ricorda di chiudere il mese e caricare la busta. Le modifiche arrivano sul telefono al prossimo aggiornamento del calendario.</p>` : `<div class="card small" style="font-size:13.5px"><b>Come funziona</b><ol style="margin:6px 0 0;padding-left:18px"><li>Scarichi il file con i tuoi turni (dal mese scorso in poi).</li><li><b>iPhone</b>: aprilo e tocca <b>Aggiungi tutto</b>. <b>Android</b>: aprilo con Google Calendar (o importalo da calendar.google.com › Impostazioni › Importa).</li><li>Quando escono turni nuovi, riscaricalo: i turni già presenti vengono aggiornati.</li></ol></div>`,
    fields: [{ k: 'promPrima', l: 'Avvisami prima di ogni turno', type: 'seg', opts: [['0', 'No'], ['30', '30 min'], ['60', '1 ora'], ['120', '2 ore'], ['720', 'La sera prima']] },
      { k: 'promMese', l: 'Promemoria del mese (chiudi i turni a fine mese, carica la busta il giorno dopo)', type: 'seg', opts: [['si', 'Sì'], ['no', 'No']] }],
    val: { promPrima: String(c.promPrima ?? 60), promMese: c.promMese === false ? 'no' : 'si' },
    onSave: v => { cfgSet({ promPrima: +v.promPrima, promMese: v.promMese !== 'no' }); setTimeout(() => calPubblica(true), 200); if (link) { toast('Avvisi salvati'); return; } setTimeout(() => { const b = new Blob([icsFile()], { type: 'text/calendar' }), a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = 'Turni ASM.ics'; document.body.appendChild(a); a.click(); setTimeout(() => a.remove(), 2000); toast('File del calendario scaricato: aprilo per aggiungere i turni'); }, 80); } }); }
/* in app: dal giorno in cui arriva la busta, finché non la carichi */
/* calendario da abbonare: l'app pubblica i turni in cal/{codice}; Google e iPhone lo rileggono da soli */
const calUrl = c => `${location.origin}/api/cal/${c}.ics`;
let calSig = '', calT = null;
function calPubblica(forza) { const c = cfg(); if (S.mode !== 'cloud' || !c.calCode || !S.user) return; const sig = `${c.calCode}|${c.promPrima}|${c.promMese}|${S.turni.length}|${S.turni.reduce((a, x) => a + (+x.t || 0) + (x.data || '').length, 0)}|${today()}`;
  if (!forza && sig === calSig) return; calSig = sig; clearTimeout(calT);
  calT = setTimeout(() => firebase.firestore().collection('cal').doc(c.calCode).set({ uid: S.user.uid, ics: icsFile(), t: Date.now() }).catch(e => { calSig = ''; console.warn('calendario', e); }), forza ? 0 : 4000); }
function calNuovo() { const a = new Uint8Array(18); crypto.getRandomValues(a); return Array.from(a, b => 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789'[b % 56]).join('') + Date.now().toString(36).slice(-4); }
async function calAttiva(rigenera) { const c = cfg(), old = c.calCode;
  if (old && rigenera && !confirm('Creo un link nuovo: quello vecchio smette di funzionare e dovrai riaggiungere il calendario sui telefoni. Vado?')) return;
  const code = calNuovo(); await cfgSet({ calCode: code }); if (old) firebase.firestore().collection('cal').doc(old).delete().catch(() => { }); calPubblica(true); setTimeout(calendario, 300); }
async function calSpegni() { const c = cfg(); if (!confirm('Spengo il calendario: i telefoni dove l\'hai aggiunto non riceveranno più i turni. Vado?')) return; if (c.calCode) firebase.firestore().collection('cal').doc(c.calCode).delete().catch(() => { }); await cfgSet({ calCode: '' }); calendario(); }
function calendario() { const c = cfg(), on = S.mode === 'cloud' && c.calCode, u = on ? calUrl(c.calCode) : '', wc = u.replace(/^https?:/, 'webcal:');
  sheet(`<div class="row" style="margin-bottom:10px"><h2 class="sp">Turni nel calendario</h2><button class="ib" data-a="sheetClose" aria-label="Chiudi"><i class="ti ti-x"></i></button></div>
    ${S.mode !== 'cloud' ? `<div class="card small">Il calendario che si aggiorna da solo funziona con l'accesso (Google o email). In modalità prova puoi scaricare il file qui sotto.</div>` : !on ? `<div class="card"><div class="row" style="gap:10px"><i class="ti ti-refresh" style="font-size:26px;color:var(--pri)"></i><span class="sp"><b>Calendario che si aggiorna da solo</b><span class="small" style="display:block">Un link da aggiungere una volta a Google Calendar o al Calendario di iPhone: quando segni turni nuovi nell'app, compaiono da soli. Puoi darlo anche a chi vuoi che veda i tuoi turni.</span></span></div><button class="btn" data-a="calAttiva" style="margin:12px 0 0"><i class="ti ti-link"></i>Crea il link del calendario</button></div>`
      : `<div class="card"><div class="row" style="gap:10px;margin-bottom:10px"><i class="ti ti-circle-check" style="font-size:26px;color:var(--green)"></i><span class="sp"><b>Calendario attivo</b><span class="small" style="display:block">Aggiungilo una volta sola: poi si aggiorna da solo.</span></span></div>
        <a class="btn" href="https://calendar.google.com/calendar/render?cid=${encodeURIComponent(wc)}" target="_blank" rel="noopener" style="margin:0 0 8px;text-decoration:none"><i class="ti ti-brand-google"></i>Aggiungi a Google Calendar</a>
        <a class="btn ghost" href="${esc(wc)}" style="margin:0 0 8px;text-decoration:none"><i class="ti ti-brand-apple"></i>Aggiungi al Calendario di iPhone</a>
        <button class="btn ghost" data-calcopia="${esc(u)}" style="margin:0"><i class="ti ti-copy"></i>Copia il link</button>
        <p class="small" style="margin:10px 2px 0">Google aggiorna i calendari abbonati ogni qualche ora (non subito); iPhone di solito ogni ora: puoi sceglierlo in Impostazioni › Calendario › Account › Recupero dati.<br>Chi ha il link vede i tuoi turni: dallo solo a chi vuoi.</p>
        <div class="gr2" style="margin-top:10px"><button class="btn ghost" data-a="calRigenera" style="margin:0"><i class="ti ti-refresh"></i>Cambia link</button><button class="btn ghost" data-a="calSpegni" style="margin:0;color:var(--red-d)"><i class="ti ti-link-off"></i>Spegni</button></div></div>`}
    <div class="sec"><i class="ti ti-bell"></i>Avvisi e file</div><button class="li card" data-a="calFile" style="width:100%;text-align:left;gap:10px"><i class="ti ti-download" style="font-size:22px;color:var(--pri)"></i><span class="sp"><b>${on ? 'Avvisi prima dei turni' : 'Avvisi e file da scaricare'}</b><span class="small" style="display:block">avviso ${+(c.promPrima ?? 60) ? (+(c.promPrima ?? 60) >= 720 ? 'la sera prima' : `${c.promPrima ?? 60} min prima`) : 'spento'} · promemoria del mese ${c.promMese === false ? 'spenti' : 'accesi'}</span></span><i class="ti ti-chevron-right"></i></button>`); }
function nuovaVersione() { if (document.getElementById('nuovaVer')) return; const d = document.createElement('div'); d.id = 'nuovaVer';
  d.innerHTML = `<button style="display:flex;align-items:center;gap:10px;width:100%;padding:12px 14px;border-radius:18px;background:linear-gradient(135deg,var(--g1),var(--g2));color:#fff;font-weight:800;font-size:14.5px;box-shadow:0 10px 30px rgba(0,0,0,.25);text-align:left"><i class="ti ti-sparkles" style="font-size:24px"></i><span style="flex:1">È disponibile una nuova versione<span style="display:block;font-size:12.5px;font-weight:600;opacity:.9">Tocca per aggiornare l'app</span></span><span style="background:rgba(255,255,255,.25);padding:7px 12px;border-radius:12px">Aggiorna</span></button>`;
  d.style.cssText = 'position:fixed;left:12px;right:12px;bottom:calc(84px + env(safe-area-inset-bottom));z-index:60;max-width:520px;margin:0 auto';
  d.onclick = () => location.reload(); document.body.appendChild(d); }
/* ============ import dei turni da Excel (statino mensile ASM, anche più mesi/fogli) ============ */
const XMESI = ['gennaio', 'febbraio', 'marzo', 'aprile', 'maggio', 'giugno', 'luglio', 'agosto', 'settembre', 'ottobre', 'novembre', 'dicembre'];
function xlsOre(v) { if (v == null) return 0; if (typeof v === 'number') return v; const t = String(v).toLowerCase().replace(/ore|min/g, '').trim(); if (!t || t === '/' || t === '-') return 0;
  let m = t.match(/^(?:(\d+)\s*h)?\s*(?:(\d+)\s*m)?$/); if (m && (m[1] || m[2])) return (+m[1] || 0) + (+m[2] || 0) / 60;
  m = t.match(/^(\d+):(\d{2})/); if (m) return +m[1] + +m[2] / 60; const n = parseFloat(t.replace(',', '.')); return isFinite(n) ? n : 0; }
function xlsTesto(o, sg) { const t = String(o || '').trim(), k = t.toLowerCase();
  if (/104/.test(k)) return { tipo: 'permesso', note: '104' }; if (/congedo\s*parent/.test(k)) return { tipo: 'permesso', note: 'Congedo parentale' }; if (/congedo\s*straord/.test(k)) return { tipo: 'permesso', note: 'Congedo straordinario' };
  if (/riposo\s*agg/.test(k)) return { tipo: 'riposo', note: 'Riposo aggiuntivo' }; if (/^rip/.test(k)) return { tipo: 'riposo', note: '' }; if (/^ferie/.test(k)) return { tipo: 'ferie', note: '' }; if (/^malatt/.test(k)) return { tipo: 'malattia', note: '' }; if (/^perm/.test(k)) return { tipo: 'permesso', note: '' };
  if (!t || t === '/') { const c = tfCodice0(sg || ''); return sg && c && c.tipo && c.tipo !== 'turno' ? { tipo: c.tipo, note: c.note || '' } : null; }
  return null; }
function xlsLeggiFoglio(R, nome) { const out = [], W = []; const cell = v => v == null ? '' : String(v).trim();
  let ym = ''; R.forEach(r => r.forEach(v => { const m = cell(v).match(/mese\s*:?\s*([a-zàèéìòù]+)\s+(\d{4})/i); if (m && !ym && XMESI.includes(m[1].toLowerCase())) ym = `${m[2]}-${pad(XMESI.indexOf(m[1].toLowerCase()) + 1)}`; }));
  if (!ym) { const m = nome.toLowerCase().match(/([a-z]+)\D*(\d{4})?/); if (m && XMESI.includes(m[1]) && m[2]) ym = `${m[2]}-${pad(XMESI.indexOf(m[1]) + 1)}`; }
  const h = R.findIndex(r => r.some(v => /^giorno$/i.test(cell(v)))); if (!ym || h < 0) return { ym, out, W: [`${nome}: non trovo ${!ym ? 'il mese (es. "MESE: Dicembre 2026")' : 'la riga con "Giorno"'}`] };
  const H = R[h].map(cell), cG = H.findIndex(v => /^giorno$/i.test(v)), cT = H.findIndex(v => /turno/i.test(v)), cO = H.findIndex(v => /orario/i.test(v)); let cS = H.findIndex(v => /straord/i.test(v));
  const H2 = (R[h + 1] || []).map(cell), sub = H2.findIndex((v, i) => i >= cS && /^ore$/i.test(v)); if (cS >= 0 && sub >= 0) cS = sub;
  const nG = +tmFine(ym).slice(8), visti = new Set();
  for (let i = h + 1; i < R.length; i++) { const r = R[i], g = parseInt(cell(r[cG]), 10); if (!(g >= 1 && g <= 31) || String(+cell(r[cG])) !== cell(r[cG]).replace(/\.0+$/, '')) continue;
    let gg = g; if (visti.has(g) && !visti.has(g + 1) && g < nG) { W.push(`${MESI[+ym.slice(5) - 1]}: il giorno ${g} è scritto due volte, il secondo l'ho preso come ${g + 1}`); gg = g + 1; } visti.add(gg);
    const ds = `${ym}-${pad(gg)}`, sg0 = cell(r[cT]).replace(/\s+/g, ' ').replace(/^[\/\-]$/, ''), o = cell(r[cO]).replace(/^[\/\-]$/, ''), st = cS >= 0 ? Math.round(xlsOre(r[cS]) * 10000) / 10000 : 0;
    if (!sg0 && !o) continue; // giorno vuoto ('/'): non in servizio o non segnato
    const mr = /^mr\b/i.test(sg0), sg = mr ? sg0.replace(/^mr\s*/i, '') : sg0, om = o.match(/(\d{1,2})[:.](\d{2})\s*[-–]\s*(\d{1,2})[:.](\d{2})/);
    let nt = xlsTesto(om ? '' : o, om ? '' : sg); const tcs = sg && !mr ? tfCodice0(sg) : null; // una sigla di assenza (R, F, 104, CP…) vale anche se accanto è rimasto un orario
    if (!nt && om && tcs && tcs.tipo && tcs.tipo !== 'turno') { nt = { tipo: tcs.tipo, note: tcs.note || '' }; W.push(`${fdate(ds)} ${ds.slice(0, 4)}: ${sg} con accanto un orario, l'ho preso come ${TT[tcs.tipo][0].toLowerCase()}`); }
    if (nt && !mr) { out.push({ data: ds, tipo: nt.tipo, ore: '', sigla: tcs && tcs.tipo === nt.tipo ? sg : nt.tipo === 'riposo' && !nt.note ? 'R' : nt.tipo === 'ferie' ? 'F' : nt.note === '104' ? '104' : '', note: nt.note, mr: false, str: st }); continue; }
    if (om) { let a = +om[1] * 60 + +om[2], b = +om[3] * 60 + +om[4]; if (b <= a) b += 1440; if (st > 0 && b - a > 390) b = a + 390; // turno di 6:30 dall'inizio, il resto è straordinario a parte
      const e = b % 1440, tc = sg ? tfCodice0(sg) : {}; out.push({ data: ds, tipo: 'turno', ore: `${pad(+om[1])}:${om[2]}-${pad(Math.floor(e / 60))}:${pad(e % 60)}`, sigla: sg, note: mr ? 'Mancato riposo' : (tc && tc.note) || '', mr: mr || !!(tc && tc.mr) || /^(mc|mrc)$/i.test(sg), str: st }); continue; }
    if (sg) { const tc = tfCodice(sg); if (tc && tc.tipo) { out.push({ data: ds, tipo: tc.tipo, ore: tc.tipo === 'turno' ? tc.ore || '' : '', sigla: sg, note: tc.note || '', mr: !!tc.mr, str: st }); if (tc.tipo === 'turno' && !tc.ore) W.push(`${fdate(ds)}: turno ${sg} senza orario`); continue; } }
    if (o && o !== '/') W.push(`${fdate(ds)}: non capisco "${o}"`); }
  return { ym, out, W }; }
async function xlsImporta() { const f = await new Promise(res => { const i = document.createElement('input'); i.type = 'file'; i.accept = '.xlsx,.xls,.ods,.numbers,.csv'; i.onchange = () => res(i.files[0]); i.click(); }); if (!f) return;
  if (/\.numbers$/i.test(f.name)) { toast('Da Numbers esporta prima in Excel: File › Esporta in › Excel'); return; }
  toast('Leggo il file…'); try { if (!window.XLSX) await ldS('https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js');
    const wb = XLSX.read(await f.arrayBuffer(), { type: 'array' }), M = {}, W = [];
    wb.SheetNames.forEach(n => { const R = XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, raw: false, defval: null }), x = xlsLeggiFoglio(R, n); W.push(...x.W); if (x.out.length) (M[x.ym] = M[x.ym] || []).push(...x.out); });
    const yms = Object.keys(M).sort(); if (!yms.length) { sheet(`<div class="row" style="margin-bottom:10px"><h2 class="sp">Import da Excel</h2><button class="ib" data-a="sheetClose" aria-label="Chiudi"><i class="ti ti-x"></i></button></div><div class="card"><b>Non ho trovato turni nel file.</b><p class="small">Serve un foglio con la scritta "MESE: Dicembre 2026" e una tabella con le colonne Giorno, Turno, Orario (e, se c'è, Straordinario).</p>${W.map(w => `<p class="small">• ${esc(w)}</p>`).join('')}</div>`); return; }
    const T = yms.flatMap(ym => M[ym]), chiusi = yms.filter(ym => tmDoc(ym).ok), gia = T.filter(t => turnoRec(t.data)).length;
    const cnt = (L, f) => L.filter(f).length;
    xlsImporta.T = T;
    sheet(`<div class="row" style="margin-bottom:10px"><h2 class="sp">Import da Excel</h2><button class="ib" data-a="sheetClose" aria-label="Chiudi"><i class="ti ti-x"></i></button></div>
      <p class="small" style="margin:0 0 10px">${esc(f.name)} · ${T.length} giorni in ${yms.length} ${yms.length === 1 ? 'mese' : 'mesi'}</p>
      <div class="card" style="padding:4px 14px">${yms.map(ym => { const L = M[ym]; return `<div class="dd"><span class="sp"><b>${MESI[+ym.slice(5) - 1]} ${ym.slice(0, 4)}</b><span class="small" style="display:block">${cnt(L, t => t.tipo === 'turno')} turni · ${cnt(L, t => t.tipo === 'riposo')} riposi${cnt(L, t => t.tipo === 'ferie') ? ` · ${cnt(L, t => t.tipo === 'ferie')} ferie` : ''}${cnt(L, t => t.note === '104') ? ` · ${cnt(L, t => t.note === '104')} di 104` : ''}${cnt(L, t => t.mr) ? ` · ${cnt(L, t => t.mr)} mancati riposi` : ''}${L.some(t => t.str) ? ` · straord. ${strHM(L.reduce((a, t) => a + (t.str || 0), 0))}` : ''}</span></span><b>${L.length} gg</b></div>`; }).join('')}</div>
      ${W.length ? `<div class="card" style="background:var(--amber-l);color:var(--amber-d)"><b>Da controllare</b>${W.map(w => `<p class="small" style="margin:4px 0 0;color:inherit">• ${esc(w)}</p>`).join('')}</div>` : ''}
      ${gia ? `<p class="small" style="margin:0 2px 10px">${gia} ${gia === 1 ? 'giorno è già segnato' : 'giorni sono già segnati'} nell'app: li sostituisco con quelli del file.${chiusi.length ? ` Attenzione: ${chiusi.map(ym => MESI[+ym.slice(5) - 1].toLowerCase()).join(', ')} ${chiusi.length === 1 ? 'è già chiuso' : 'sono già chiusi'}.` : ''}</p>` : ''}
      <button class="btn" data-a="xlsConferma"><i class="ti ti-check"></i>Importa ${T.length} giorni</button>`);
  } catch (e) { toast('Non riesco a leggere il file: ' + e.message); } }
async function xlsConferma() { const T = xlsImporta.T || []; if (!T.length) return; const now = Date.now();
  await bkApply({ app: 'busta-chiara', msg: 'Importati {n} giorni di turni', turni: T.map(t => ({ id: 'xls-' + t.data, ...t, t: now })) }); xlsImporta.T = null; }
/* ============ statistiche dell'anno ============ */
function statAnno(y, finoA) { const M = [], fasce = { m: 0, p: 0, n: 0 }, sig = {}; let ore = 0, serie = 0, maxS = 0, maxSDa = '', curDa = '';
  for (let m = 1; m <= 12; m++) { const ym = `${y}-${pad(m)}`; if (preAssM(ym)) { M.push(null); continue; } const R = pgCalc(ym); let oreM = 0, notti = 0;
    R.giorni.forEach(r => { if (finoA && r.ds.slice(5) > finoA) return; const x = r.x;
      if (x.tipo === 'turno' && x.ore.length) { x.ore.forEach(o => { const [a, b] = o.split('–'); let d = hm(b) - hm(a); if (d <= 0) d += 1440; oreM += d / 60; }); oreM += +x.str || 0;
        const h = +x.ore[0].slice(0, 2); if (h < 11) fasce.m++; else if (h < 17) fasce.p++; else fasce.n++; if (r.not >= 2) notti++;
        if (x.sigla) sig[x.sigla] = (sig[x.sigla] || 0) + 1; if (!serie) curDa = r.ds; serie++; if (serie > maxS) { maxS = serie; maxSDa = curDa; } }
      else if (x.tipo !== 'fuori') serie = 0; });
    const lim = finoA ? R.giorni.filter(r => r.ds.slice(5) <= finoA) : R.giorni, cnt = f => lim.filter(f).length;
    M.push({ ym, gg: cnt(r => r.x.tipo === 'turno' && r.x.ore.length), not: Math.round(lim.reduce((a, r) => a + r.not, 0) * 10) / 10, dom: cnt(r => r.dom), fest: cnt(r => r.fe), str: Math.round(lim.reduce((a, r) => a + (+r.str || 0), 0) * 100) / 100, mr: cnt(r => r.mr), fer: cnt(r => r.x.tipo === 'ferie'), rip: cnt(r => r.x.tipo === 'riposo'), notti, ore: Math.round(oreM * 10) / 10 }); ore += oreM; }
  const T = k => M.reduce((a, r) => a + (r ? r[k] : 0), 0), top = Object.entries(sig).sort((a, b) => b[1] - a[1]).slice(0, 4);
  return { y, M, tot: { gg: T('gg'), ore: Math.round(ore), not: Math.round(T('not') * 10) / 10, notti: T('notti'), dom: T('dom'), fest: T('fest'), str: Math.round(T('str') * 100) / 100, mr: T('mr'), fer: T('fer'), rip: T('rip') }, fasce, top, maxS, maxSDa }; }
const ST_MET = [['gg', 'Giorni', 'ti-briefcase', 'pri'], ['not', 'Ore notte', 'ti-moon', 'purple'], ['dom', 'Domeniche', 'ti-sun', 'amber'], ['fest', 'Festivi', 'ti-confetti', 'red'], ['str', 'Straord.', 'ti-clock-plus', 'teal'], ['ore', 'Ore', 'ti-hourglass', 'blue']];
function statistiche(y0) { const anni = [...new Set(S.turni.filter(x => x.tipo !== 'fuori').map(x => +(x.data || '').slice(0, 4)))].filter(Boolean).sort((a, b) => b - a); if (!anni.length) { toast('Segna qualche turno per vedere le statistiche'); return; }
  const y = y0 && anni.includes(y0) ? y0 : anni[0], cy = +today().slice(0, 4), fino = y === cy ? today().slice(5) : null, A = statAnno(y), P = anni.includes(y - 1) ? statAnno(y - 1, fino) : null, met = S.ui.stMet || 'gg', mm = ST_MET.find(m => m[0] === met), mLav = X => X.M.filter(r => r && r.gg).length, Pok = P && mLav(P) >= mLav(A);
  const dl = (a, b) => { if (!Pok || !b) return ''; const d = Math.round((a - b) / b * 100); return d ? `<span style="font-size:11px;font-weight:800;color:var(--${d > 0 ? 'green' : 'red'}-d)">${d > 0 ? '▲' : '▼'}${Math.abs(d)}%</span>` : '<span style="font-size:11px;opacity:.6">=</span>'; };
  const kpi = (v, l, ic, c, k) => `<div class="kpi" style="background:var(--${c}-l)"><i class="ti ${ic}" style="color:var(--${c}-d)"></i><b style="color:var(--${c}-d)">${v}</b><span>${l} ${k ? dl(A.tot[k], P && P.tot[k]) : ''}</span></div>`;
  const vals = A.M.map(r => r ? r[met] : 0), mx = Math.max(1, ...vals), best = vals.indexOf(Math.max(...vals)), F = A.fasce, Ft = F.m + F.p + F.n || 1, fmt = v => met === 'str' ? strHM(v) : fq(v);
  sheet(`<div class="row" style="margin-bottom:10px"><h2 class="sp">Statistiche</h2><button class="ib" data-a="sheetClose" aria-label="Chiudi"><i class="ti ti-x"></i></button></div>
    <div class="seg" style="margin-bottom:12px">${anni.map(a => `<button type="button" data-stanno="${a}" class="${a === y ? 'on' : ''}">${a}</button>`).join('')}</div>
    <div class="kpis" style="grid-template-columns:repeat(3,minmax(0,1fr))">${kpi(A.tot.gg, 'giorni', 'ti-briefcase', 'pri', 'gg')}${kpi(A.tot.ore, 'ore', 'ti-hourglass', 'blue', 'ore')}${kpi(fq(A.tot.not), 'ore notte', 'ti-moon', 'purple', 'not')}${kpi(A.tot.dom, 'domeniche', 'ti-sun', 'amber', 'dom')}${kpi(A.tot.fest, 'festivi', 'ti-confetti', 'red', 'fest')}${kpi(strHM(A.tot.str) || '0', 'straord.', 'ti-clock-plus', 'teal', 'str')}</div>
    ${P && !Pok ? `<p class="small" style="margin:-4px 2px 10px">Nessun confronto con il ${y - 1}: quell'anno hai lavorato solo ${mLav(P)} ${mLav(P) === 1 ? 'mese' : 'mesi'}.</p>` : ''}${Pok ? `<p class="small" style="margin:-4px 2px 10px">Frecce: confronto con il ${y - 1}${fino ? ` nello stesso periodo (fino al ${+fino.slice(3)} ${MESI3[+fino.slice(0, 2) - 1].toLowerCase()})` : ''}.</p>` : ''}
    <div class="card"><div class="seg" style="margin:0 0 12px;flex-wrap:wrap">${ST_MET.map(m => `<button type="button" data-stmet="${m[0]}|${y}" class="${m[0] === met ? 'on' : ''}" style="font-size:12.5px;padding:7px 9px">${m[1]}</button>`).join('')}</div>
      <div style="display:flex;align-items:flex-end;gap:4px;height:150px">${A.M.map((r, i) => `<div style="flex:1;display:flex;flex-direction:column;align-items:center;justify-content:flex-end;height:100%">${r && vals[i] ? `<span style="font-size:10px;font-weight:800;color:var(--ink2);margin-bottom:2px">${fmt(vals[i])}</span>` : ''}<div style="width:100%;border-radius:6px 6px 3px 3px;height:${r ? Math.max(vals[i] ? 4 : 0, vals[i] / mx * 118) : 0}px;background:${i === best && vals[i] ? `var(--${mm[3]})` : `var(--${mm[3]}-l)`}"></div></div>`).join('')}</div>
      <div style="display:flex;gap:4px;margin-top:4px">${MESI3.map(m => `<span style="flex:1;text-align:center;font-size:10.5px;font-weight:800;color:var(--ink3)">${m[0]}</span>`).join('')}</div>
      ${vals[best] ? `<p class="small" style="margin:8px 0 0">Il mese con più ${mm[1].toLowerCase()}: <b>${MESI[best]}</b> (${fmt(vals[best])}).</p>` : ''}</div>
    <div class="sec"><i class="ti ti-chart-pie"></i>Che turni fai</div><div class="card"><div style="display:flex;height:16px;border-radius:9px;overflow:hidden">${[['m', 'amber'], ['p', 'blue'], ['n', 'purple']].map(([k, c]) => F[k] ? `<div style="width:${F[k] / Ft * 100}%;background:var(--${c})"></div>` : '').join('')}</div>
      <div class="row" style="gap:12px;margin-top:8px;flex-wrap:wrap;font-size:13px;font-weight:700">${[['m', 'Mattina', 'amber'], ['p', 'Pomeriggio', 'blue'], ['n', 'Sera e notte', 'purple']].map(([k, l, c]) => `<span><i class="ti ti-point-filled" style="color:var(--${c})"></i>${l} ${Math.round(F[k] / Ft * 100)}% (${F[k]})</span>`).join('')}</div>
      ${A.top.length ? `<p class="small" style="margin:10px 0 0">Sigle più frequenti: ${A.top.map(([k, n]) => `<b>${esc(k)}</b> ${n}`).join(' · ')}</p>` : ''}</div>
    <div class="sec"><i class="ti ti-trophy"></i>Curiosità</div><div class="card" style="padding:4px 14px">
      <div class="dd"><span class="sp">Giorni di lavoro di fila (record)</span><b>${A.maxS}${A.maxSDa ? ` <span class="small">dal ${fdate(A.maxSDa)}</span>` : ''}</b></div>
      <div class="dd"><span class="sp">Turni con almeno 2 ore di notte</span><b>${A.tot.notti}</b></div>
      <div class="dd"><span class="sp">Mancati riposi</span><b>${A.tot.mr}</b></div>
      <div class="dd"><span class="sp">Riposi · ferie</span><b>${A.tot.rip} · ${A.tot.fer}</b></div>
      <div class="dd" style="border:none"><span class="sp">Media ore per giorno lavorato</span><b>${A.tot.gg ? fq(Math.round(A.tot.ore / A.tot.gg * 10) / 10) : '—'}</b></div></div>`); }
function bustaPromemoria() { return ''; } // ora sta negli avvisi della home

/* ============ riepilogo annuale: Excel e stampa/PDF ============ */
function riepAnno(y) { return Array.from({ length: 12 }, (_, i) => { const ym = `${y}-${pad(i + 1)}`, R = pgCalc(ym), B = bpMese(ym), D = B && (B.voci || []).length && !pgOff(ym) ? pgDiff(ym) : null, st = pgSt(ym);
  return { mese: MESI[i], gg: R.gg, rip: R.rip, dom: R.dom, fest: R.fest, not: R.not, str: R.str, mr: R.mr, p104: R.p104, fer: R.fer, netto: B ? num(B.netto) : null, lordo: B ? num(B.lordo) : null, tratt: B ? num(B.trattenute) : null, tfr: B ? num(B.tfr) : null,
    esito: !B ? 'busta non caricata' : !D ? (pgOff(ym) ? 'non controllato' : 'voci non lette') : !D.K.length ? 'torna' : PG_ST[st.st][0], diff: D && D.K.length ? D.tot : 0, ha: R.giorni.length || B }; }).filter(r => r.ha); }
const RIEP_COL = [['mese', 'Mese'], ['gg', 'Giorni lavorati'], ['rip', 'Riposi'], ['dom', 'Domeniche'], ['fest', 'Festivi'], ['not', 'Ore notturno'], ['str', 'Ore straordinario'], ['mr', 'Mancati riposi'], ['p104', 'Giorni 104'], ['fer', 'Ferie'], ['lordo', 'Lordo €'], ['tratt', 'Trattenute €'], ['netto', 'Netto €'], ['tfr', 'TFR €'], ['esito', 'Controllo'], ['diff', 'Differenza € (mancano)']];
async function riepExcel(y) { toast('Preparo il file Excel…'); try { if (!window.XLSX) await ldS('https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js');
  const R = riepAnno(y), rows = [RIEP_COL.map(c => c[1]), ...R.map(r => RIEP_COL.map(([k]) => r[k] ?? '')), ['Totale', ...RIEP_COL.slice(1).map(([k]) => typeof R[0]?.[k] === 'number' || ['netto', 'lordo', 'tratt', 'tfr', 'diff'].includes(k) ? Math.round(R.reduce((a, r) => a + (+r[k] || 0), 0) * 100) / 100 : '')]];
  const ws = XLSX.utils.aoa_to_sheet([[`Busta Chiara · riepilogo ${y}${cfg().nomeFoglio ? ' · ' + cfg().nomeFoglio : ''}`], [], ...rows]); ws['!cols'] = RIEP_COL.map(([k]) => ({ wch: k === 'mese' ? 11 : k === 'esito' ? 18 : 13 }));
  const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, `Riepilogo ${y}`); XLSX.writeFile(wb, `Busta Chiara riepilogo ${y}.xlsx`); } catch (e) { toast('Excel non creato: ' + e.message); } }
function riepStampa(y) { const R = riepAnno(y), tot = k => R.reduce((a, r) => a + (+r[k] || 0), 0), w = window.open('', '_blank'); if (!w) { toast('Consenti le finestre per stampare'); return; }
  const cell = (k, v) => v == null || v === '' ? '' : ['netto', 'lordo', 'tratt', 'tfr', 'diff'].includes(k) ? (v ? f2(v) : '') : typeof v === 'number' ? fq(v) : esc(v);
  w.document.write(`<!doctype html><html lang="it"><head><meta charset="utf-8"><title>Riepilogo ${y}</title><style>body{font-family:Arial,sans-serif;color:#1F2340;margin:24px}h1{font-size:22px;margin:0}p{color:#555;margin:4px 0 16px}table{border-collapse:collapse;width:100%;font-size:11.5px}th,td{border:1px solid #CDD1E4;padding:5px 6px;text-align:right}th{background:#E8E7FD}td:first-child,th:first-child{text-align:left}tr.t td{font-weight:bold;background:#F3F5FF}@media print{body{margin:10mm}}</style></head><body>
    <h1>Riepilogo ${y}${cfg().nomeFoglio ? ' · ' + esc(cfg().nomeFoglio) : ''}</h1><p>Turni e buste paga · Busta Chiara · stampato il ${fdate(today())} ${today().slice(0, 4)}</p>
    <table><tr>${RIEP_COL.map(c => `<th>${c[1]}</th>`).join('')}</tr>${R.map(r => `<tr>${RIEP_COL.map(([k]) => `<td>${cell(k, r[k])}</td>`).join('')}</tr>`).join('')}<tr class="t">${RIEP_COL.map(([k], i) => `<td>${i ? (k === 'esito' ? '' : cell(k, Math.round(tot(k) * 100) / 100)) : 'Totale'}</td>`).join('')}</tr></table>
    <script>setTimeout(function(){print()},400)<\/script></body></html>`); w.document.close(); }

/* ============ guida: come funziona l'app ============ */
const GUIDA_TAB = { turni: 2, buste: 5, controllo: 6, profilo: 7 };
const GUIDA = [
  ['ti-hand-love-you', 'Benvenuto in Busta Chiara', `<p>Quest'app ti aiuta a controllare che la <b>busta paga</b> sia giusta, confrontandola con i <b>turni</b> che hai fatto davvero.</p>
    <p>Conta da sola giorni lavorati, riposi, domeniche, festivi, ore di notturno, straordinario, mancati riposi, 104 e congedi, e li confronta voce per voce con la busta.</p>
    <p>Ognuno entra con il <b>suo account</b>: i tuoi turni e le tue buste li vedi solo tu.</p>`],
  ['ti-id-badge-2', 'Primo passo: il tuo nome', `<p>Vai in <b>Profilo</b> e tocca <b>Come sei scritto nel foglio</b>.</p>
    <p>Scrivi il cognome come compare nella colonna dei nomi del foglio "Turni Personale Cassa e Park" (es. <b>DI MARIA</b>, <b>LE CAUSE</b>).</p>`],
  ['ti-camera', 'I turni dalla foto del foglio', `<ol><li>In <b>Turni</b> tocca <b>Leggi i turni dalla foto del foglio</b> e scatta una foto o scegli l'immagine.</li>
    <li>Controlla il <b>mese del foglio</b> in alto.</li>
    <li><b>Tocca il tuo nome</b> sul foglio: la riga dei giorni la trova da sola.</li>
    <li>In <b>"È la tua riga?"</b> vedi ogni casella ritagliata e, in viola, il turno che avevi già: se combaciano tocca <b>Sì, leggi</b>.</li>
    <li>Ti mostra solo i <b>giorni che cambiano</b>: controllali e tocca <b>Aggiorna</b>.</li></ol>
    <p>Il foglio resta allegato al mese: con <b>Rileggi il foglio allegato</b> lo rileggi senza ricaricarlo. Se un giorno non si legge, te lo dice: lo segni a mano.</p>`],
  ['ti-pencil', 'Segnare un giorno a mano', `<p>Tocca un giorno del calendario e scegli cosa è stato:</p>
    <ul><li><b>Turno</b>: con l'orario (o tocca una sigla veloce: 1P, 2L, 1a…).</li><li><b>Mancato riposo</b>: era il tuo riposo ma hai lavorato.</li><li><b>Riposo</b>, <b>Ferie</b>, <b>Malattia</b>.</li><li><b>Permesso</b>: per la 104 tocca la sigla <b>104</b>, per i congedi <b>CP</b> (parentale) o <b>CS</b> (straordinario).</li></ul>
    <p>Lo <b>straordinario</b> lo scrivi in ore e minuti, per esempio <b>2:53</b>, anche nei giorni di riposo.</p>
    <p>Con <b>Che turno avevo?</b> scegli una data e vedi turno, festivo, notturno e straordinario di quel giorno.</p>`],
  ['ti-lock', 'Fine mese: chiudi i turni', `<p>Dall'ultimo giorno del mese compare la domanda <b>"I turni sono giusti?"</b>.</p>
    <p>Controllali con il foglio e tocca <b>Sì, chiudi il mese</b>: da quel momento il mese è <b>bloccato</b> e non si modifica per sbaglio. Se serve, lo puoi <b>riaprire</b>.</p>
    <p>I mesi chiusi hanno la loro <b>scheda</b>: foglio originale, turni della tua riga, conteggio e busta paga con il confronto.</p>`],
  ['ti-file-dollar', 'Le buste paga', `<ol><li>In <b>Buste paga</b> tocca <b>Carica buste paga</b> e scegli il PDF (fino a 740 KB) o la foto. Puoi sceglierne anche più di una.</li>
    <li>Per ogni busta <b>conferma il mese e l'anno</b>: se li ha letti sono già selezionati, altrimenti sceglili tu.</li></ol>
    <p>Legge da sola netto, lordo, trattenute e tutte le voci. Le trovi divise per <b>anno</b> e <b>mese</b>, con il riepilogo dei guadagni e il grafico.</p>
    <p><b>TFR</b>: all'inizio scegli se resta in azienda o va in un fondo. Se va nel fondo, quando vedi il versamento apri la busta e tocca <b>segna come versato</b>. Se l'hai spostato dopo, quello rimasto in azienda resta fermo. La 13ª e la 14ª non hanno un TFR loro.</p>`],
  ['ti-scale', 'Il controllo della busta', `<p>In <b>Controllo</b> scegli il mese: per ogni voce vedi quanto risulta <b>dai turni</b> e quanto c'è <b>in busta</b>, con il conto quantità × tariffa della busta.</p>
    <ul><li><b style="color:var(--green-d)">Verde</b>: torna.</li><li><b style="color:var(--red-d)">Rosso</b>: c'è una differenza, con quanto ti manca o hai in più.</li></ul>
    <p>Per i mesi con differenze segna se è <b>da far presente</b>, <b>fatto presente</b> all'ufficio paghe o <b>sistemato</b>, con una nota. Il riepilogo in alto ti dice quanti mesi sono ancora aperti.</p>
    <p>Regole: notturno dalle 22 alle 5 · festivi nazionali, 4 ottobre e San Pancrazio (9 luglio) · ogni turno conta nel giorno e nel mese in cui inizia.</p>`],
  ['ti-shield-lock', 'Backup e installazione', `<p>I dati sono salvati sul <b>cloud</b>: li ritrovi su ogni telefono o computer entrando con lo stesso account.</p>
    <p>In <b>Profilo</b> puoi creare un <b>backup con codice</b> (scrivi il codice da qualche parte) o scaricarlo su file.</p>
    <p><b>Installala sul telefono</b>: Android › menu ⋮ › <b>Installa app</b> · iPhone › Condividi › <b>Aggiungi alla schermata Home</b>.</p>
    <p>Puoi riaprire questa guida quando vuoi con il tasto <b>?</b> in alto o da Profilo.</p>`],
  ['ti-sparkles', 'Stima, ferie e calendario', `<p><b>Stima</b>: prima che arrivi la busta, l'app calcola dai turni del mese le voci variabili con le tariffe dell'ultima busta e ti dice circa quanto prenderai.</p>
    <p><b>Ferie e permessi</b>: dalla busta legge quanti giorni di ferie e permessi e quante ore di ex festività ti restano.</p>
    <p><b>Calendario</b>: da Turni › <i>Nel calendario</i> crei un link da aggiungere a Google Calendar o all'iPhone: i turni si aggiornano da soli. Puoi anche scaricare il file con gli avvisi.</p>
    <p><b>Riepilogo</b>: in Buste paga scarichi l'anno in Excel o lo stampi in PDF.</p>
    <p><b>Statistiche</b>: dai Turni vedi giorni, ore, notti, domeniche, festivi e straordinari mese per mese, con il confronto con l'anno prima.</p>`]
];
function guida(i) { i = Math.max(0, Math.min(GUIDA.length - 1, +i || 0)); const [ic, t, html] = GUIDA[i], last = i === GUIDA.length - 1;
  sheet(`<div class="row" style="margin-bottom:12px"><span class="small sp" style="font-weight:800">Guida · ${i + 1} di ${GUIDA.length}</span><button class="ib" data-a="sheetClose" aria-label="Chiudi"><i class="ti ti-x"></i></button></div>
    <div style="text-align:center;margin-bottom:10px"><span class="hic" style="width:64px;height:64px;border-radius:22px;margin:0 auto;display:inline-flex"><i class="ti ${ic}" style="font-size:34px"></i></span><h2 style="margin-top:10px">${t}</h2></div>
    <div class="card guida" style="font-size:15px">${html}</div>
    <div class="row" style="justify-content:center;gap:6px;margin:4px 0 14px">${GUIDA.map((_, k) => `<button data-guida="${k}" aria-label="Pagina ${k + 1}" style="width:${k === i ? 22 : 9}px;height:9px;border-radius:9px;background:${k === i ? 'var(--pri)' : 'var(--line2)'}"></button>`).join('')}</div>
    <div class="gr2">${i ? `<button class="btn ghost" data-guida="${i - 1}" style="margin:0"><i class="ti ti-arrow-left"></i>Indietro</button>` : '<span></span>'}${last ? `<button class="btn" data-a="sheetClose" style="margin:0"><i class="ti ti-check"></i>Ho capito</button>` : `<button class="btn" data-guida="${i + 1}" style="margin:0">Avanti<i class="ti ti-arrow-right"></i></button>`}</div>`); }
let guidaFatta = false;
let dopoGuida = false;
function guidaPrimaVolta() { if (guidaFatta || !S.ready) return; guidaFatta = true; if (cfg().guida) { if (!cfg().tfrDove || !cfg().setup) setTimeout(() => { if (!$('#sheet').classList.contains('on') && (!cfg().tfrDove || !cfg().setup)) tfrScelta(true); }, 800); return; } dopoGuida = true; setTimeout(() => { if (!$('#sheet').classList.contains('on')) { guida(0); DB.upd('config', 'impost', { guida: 1 }); } }, 600); }

/* ============ sheet e moduli ============ */
let sheetCtx = null;
/* tasto indietro del telefono: chiude il file aperto o la finestra, poi torna alla schermata di prima; solo dalla home esce dall'app */
let navStack = [], navLast = null, navPop = false;
/* una voce nella cronologia per ogni cosa aperta (finestra, file, cambio pagina), aggiunta durante il tocco:
   Chrome su Android salta le voci aggiunte senza un tocco, ed è per questo che prima a volte l'app si chiudeva */
try { history.replaceState({ bc: 0 }, ''); } catch (e) { }
const arma = () => { try { history.pushState({ bc: 1 }, ''); } catch (e) { } };
addEventListener('popstate', () => { const ov = document.querySelector('.ovl');
  if (ov) { if (ov._u) try { URL.revokeObjectURL(ov._u); } catch (e) { } ov.remove(); }
  else if ($('#sheet').classList.contains('on')) closeSheet();
  else if (navStack.length || S.ui.tab !== 'turni') { const p0 = navStack.pop() || { tab: 'turni' }; navPop = true; S.ui.tab = p0.tab; if (p0.pgM) S.ui.pgM = p0.pgM; if (p0.tMese) S.ui.tMese = p0.tMese; render.keep = false; render(); window.scrollTo(0, 0); }
  else history.back(); /* niente da chiudere (voce rimasta da una finestra chiusa con la X): proseguo */ });
function sheet(html) { if (!$('#sheet').classList.contains('on')) arma(); $('#sheetIn').innerHTML = html; $('#sheet').classList.add('on'); document.body.style.overflow = 'hidden'; }
function closeSheet() { $('#sheet').classList.remove('on'); document.body.style.overflow = ''; const c = sheetCtx; sheetCtx = null; if (c && c.onClose && !c.saved) c.onClose(); schedule();
  if (dopoGuida && !c) { dopoGuida = false; if (!cfg().tfrDove || !cfg().setup) setTimeout(() => { if (!$('#sheet').classList.contains('on')) tfrScelta(true); }, 400); } }
$('#sheet').addEventListener('click', e => { if (e.target.id === 'sheet') closeSheet(); });
function openForm(o) { sheetCtx = o; const v = { ...(o.val || {}) }; o.cur = v;
  const fld = f => { const val = v[f.k] ?? ''; let inp;
    if (f.type === 'note') return `<div class="fl" data-fl="${f.k}" style="${f.show && !f.show(v) ? 'display:none' : ''}"><p class="small" style="margin:-4px 2px 4px">${f.l}</p></div>`;
    if (f.type === 'seg') inp = `<div class="seg${f.cls ? ' ' + f.cls : ''}" data-seg="${f.k}">${f.opts.map(([k, l]) => `<button type="button" data-v="${esc(k)}" class="${String(val) === String(k) ? 'on' : ''}">${esc(l)}</button>`).join('')}</div>`;
    else if (f.type === 'select') inp = `<select id="f_${f.k}">${f.opts.map(([k, l]) => `<option value="${esc(k)}" ${String(val) === String(k) ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
    else if (f.type === 'textarea') inp = `<textarea id="f_${f.k}" placeholder="${esc(f.ph || '')}">${esc(val)}</textarea>`;
    else inp = `<input id="f_${f.k}" type="${f.type === 'number' ? 'text' : f.type || 'text'}" ${f.type === 'number' ? 'inputmode="decimal"' : ''} value="${esc(val)}" placeholder="${esc(f.ph || '')}" autocomplete="off">`;
    return `<div class="fl" data-fl="${f.k}" style="${f.show && !f.show(v) ? 'display:none' : ''}"><label for="f_${f.k}">${esc(f.l)}</label>${inp}<div class="err" id="e_${f.k}"></div></div>`; };
  sheet(`<div class="row" style="margin-bottom:14px"><h2 class="sp">${esc(o.title)}</h2><button class="ib" data-a="sheetClose" aria-label="Chiudi"><i class="ti ti-x"></i></button></div>${o.extra || ''}${o.fields.map(fld).join('')}<div id="formErr"></div><button class="btn" data-a="formSave" style="margin-top:4px"><i class="ti ti-check"></i>${o.saveLabel || 'Salva'}</button>${o.onDelete ? `<button class="btn ghost" data-a="formDel" style="margin-top:10px;color:var(--red-d)"><i class="ti ti-trash"></i>Elimina</button>` : ''}`); }
function formRead() { const o = sheetCtx, v = o.cur; o.fields.forEach(f => { const el = document.getElementById('f_' + f.k); if (el) v[f.k] = el.value.trim(); }); return v; }
function formVis() { const o = sheetCtx; if (!o) return; formRead(); o.fields.forEach(f => { if (f.show) { const el = document.querySelector(`[data-fl="${f.k}"]`); if (el) el.style.display = f.show(o.cur) ? '' : 'none'; } }); }
function formSave() { const o = sheetCtx; if (!o) return; const v = formRead(); let bad = false;
  o.fields.forEach(f => { const e = document.getElementById('e_' + f.k); if (e) e.textContent = ''; if (f.req && (!f.show || f.show(v)) && !String(v[f.k] ?? '').trim()) { if (e) e.textContent = 'Campo da compilare'; bad = true; } });
  if (bad) return; const r = o.onSave(v); if (typeof r === 'string') { $('#formErr').innerHTML = `<p class="err" style="margin-bottom:10px">${esc(r)}</p>`; return; } o.saved = true; closeSheet(); }

/* ============ eventi ============ */
document.addEventListener('click', e => { const t = e.target; let b; if (history.state && !history.state.bc && (navStack.length || S.ui.tab !== 'turni')) arma(); /* dopo un aggiornamento su un'altra pagina */
  if ((b = t.closest('#sheet [data-seg] button'))) { const k = b.parentElement.dataset.seg; sheetCtx.cur[k] = b.dataset.v; b.parentElement.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b)); formVis(); return; }
  if ((b = t.closest('[data-riepx]'))) { riepExcel(+b.dataset.riepx); return; }
  if ((b = t.closest('[data-riepp]'))) { riepStampa(+b.dataset.riepp); return; }
  if ((b = t.closest('[data-aspetto]'))) { const k = b.dataset.aspetto; cfgSet({ aspetto: k }); modoApplica(k); render(); return; }
  if ((b = t.closest('[data-tema]'))) { const k = b.dataset.tema; temaApplica(k); cfgSet({ tema: k }); render(); return; }
  if ((b = t.closest('[data-guida]'))) { guida(b.dataset.guida); return; }
  if ((b = t.closest('[data-ovclose]'))) { b.closest('.ovl').remove(); return; }
  if ((b = t.closest('[data-tab]'))) { S.ui.tab = b.dataset.tab; render.keep = false; render(); window.scrollTo(0, 0); return; }
  if ((b = t.closest('[data-calpick]'))) { const w = b.dataset.calpick; S.ui.calPick = S.ui.calPick === w ? null : w; S.ui.calY = null; render(); return; }
  if ((b = t.closest('[data-caly]'))) { const cur = S.ui.calPick === 'c' ? S.ui.pgM : (S.ui.tMese || today().slice(0, 7)); S.ui.calY = (S.ui.calY || +cur.slice(0, 4)) + +b.dataset.caly; render(); return; }
  if ((b = t.closest('[data-calgo]'))) { const [w, k] = b.dataset.calgo.split('|'); if (w === 't') S.ui.tMese = k; else S.ui.pgM = k; S.ui.calPick = null; S.ui.calY = null; render(); return; }
  if ((b = t.closest('[data-tmese]'))) { S.ui.tMese = b.dataset.tmese; render(); return; }
  if ((b = t.closest('[data-riduci]'))) { const k = b.dataset.riduci; RID[k] = !RID[k]; try { localStorage.setItem('busta-ridotti', JSON.stringify(RID)); } catch (e) { } render(); return; }
  if ((b = t.closest('[data-tday]'))) { if (preAss(b.dataset.tday) && !turnoRec(b.dataset.tday)) { toast('Prima dell\'assunzione non si segnano turni'); return; } tForm(b.dataset.tday, '', !!b.dataset.tforce); return; }
  if ((b = t.closest('[data-avgo]'))) { S.ui.pgM = b.dataset.avgo; S.ui.tab = 'controllo'; render.keep = false; render(); window.scrollTo(0, 0); return; }
  if ((b = t.closest('[data-tmchiudi]'))) { tmChiudi(b.dataset.tmchiudi); return; }
  if ((b = t.closest('[data-tmok]'))) { const ym = b.dataset.tmok, M = tmMancano(ym); if (M.length && !confirm(`Mancano ${M.length} giorni. Chiudo lo stesso?`)) return; tmSet(ym, { ok: today(), dopo: '' }); closeSheet(); toast(`${tmNomeU(ym)} chiuso: i turni restano bloccati`); return; }
  if ((b = t.closest('[data-tmapri]'))) { const ym = b.dataset.tmapri; if (!confirm(`Riaprire ${tmNome(ym)}? Dopo la modifica ricordati di richiuderlo.`)) return; tmSet(ym, { ok: '' }); closeSheet(); toast('Mese riaperto'); return; }
  if ((b = t.closest('[data-tmdopo]'))) { tmSet(b.dataset.tmdopo, { dopo: addDays(today(), 1) }); toast('Te lo richiedo domani'); return; }
  if ((b = t.closest('[data-tmfoglio]'))) { tmFoglio(b.dataset.tmfoglio); return; }
  if ((b = t.closest('[data-tmrileggi]'))) { tmRileggi(b.dataset.tmrileggi); return; }
  if ((b = t.closest('[data-tmscheda]'))) { tmScheda(b.dataset.tmscheda); return; }
  if ((b = t.closest('[data-tmcal]'))) { closeSheet(); S.ui.tab = 'turni'; S.ui.tMese = b.dataset.tmcal; render(); window.scrollTo(0, 0); toast('Tocca il giorno da correggere'); return; }
  if ((b = t.closest('[data-tmallega]'))) { const ym = b.dataset.tmallega, fi = document.createElement('input'); fi.type = 'file'; fi.accept = 'image/*'; fi.onchange = async () => { if (fi.files[0] && await tmAllega(ym, fi.files[0])) toast(`Foglio allegato a ${tmNome(ym)}`); }; fi.click(); return; }
  if ((b = t.closest('[data-tfoff]')) && S.ui.tfImg) { const T = S.ui.tfImg; T.off = Math.max(-3, Math.min(3, (T.off || 0) + +b.dataset.tfoff)); T.cols = null; tfStep(); return; }
  if ((b = t.closest('[data-tsig]'))) { const k = b.dataset.tsig, x = tfCodice(k), tp = x.mr ? 'mr' : x.tipo; sheetCtx.cur.tipo = tp; document.querySelectorAll('#sheet [data-seg=tipo] button').forEach(z => z.classList.toggle('on', z.dataset.v === tp)); formVis(); const o1 = $('#f_ore'), s1 = $('#f_sigla'), n1 = $('#f_note'); if (o1) o1.value = x.ore || ''; if (s1) s1.value = k; if (n1 && x.note) n1.value = x.note; return; }
  if ((b = t.closest('[data-tfimg]')) && S.ui.tfImg) { const T = S.ui.tfImg, rc = b.getBoundingClientRect(), y = Math.max(0, Math.min(1, (e.clientY - rc.top) / rc.height)), xf = Math.max(0, Math.min(1, (e.clientX - rc.left) / rc.width)); if (T.yH == null) T.yH = y; else if (T.yR == null) { if (Math.abs(y - T.yH) < .022) { toast(`Quella è la riga dei giorni: tocca il nome ${T.nome}`); return; } const q = tfAggancia(y); T.yR = q.y; if (q.band) T.band = q.band; } else if (T.man && T.c1 == null) T.c1 = xf; else if (T.man && T.cN == null) T.cN = xf; else return; tfStep(); return; }
  if ((b = t.closest('[data-tfmm]')) && S.ui.tfImg) { Object.assign(S.ui.tfImg, { mese: b.dataset.tfmm, cols: null, off: 0, rip: false, pick: false, pickY: 0 }); tfStep(); return; }
  if ((b = t.closest('[data-tfpick]')) && S.ui.tfImg) { const T = S.ui.tfImg; T.pick = !T.pick; T.pickY = +T.mese.slice(0, 4); tfStep(); return; }
  if ((b = t.closest('[data-tfyy]')) && S.ui.tfImg) { const T = S.ui.tfImg; T.pickY = (T.pickY || +T.mese.slice(0, 4)) + +b.dataset.tfyy; tfStep(); return; }
  if ((b = t.closest('[data-tfmv]')) && S.ui.tfImg) { const T = S.ui.tfImg; T.yR = Math.max(0, Math.min(1, T.yR + (+b.dataset.tfmv) * T.band * .25)); T.fine = true; T.cols = null; tfStep(); return; }
  if ((b = t.closest('[data-tfbd]')) && S.ui.tfImg) { const T = S.ui.tfImg; T.band = Math.max(.012, Math.min(.08, T.band * (+b.dataset.tfbd > 0 ? 1.25 : .8))); T.fine = true; T.cols = null; tfStep(); return; }
  if ((b = t.closest('[data-tfx]'))) { const x = S.ui.tfRes.L[+b.dataset.tfx]; x.on = !x.on; turniFotoDiff(); return; }
  if ((b = t.closest('[data-tfmese]'))) { const R = S.ui.tfRes; R.mese += +b.dataset.tfmese; if (R.mese < 1) { R.mese = 12; R.anno--; } if (R.mese > 12) { R.mese = 1; R.anno++; } R.L = null; turniFotoDiff(); return; }
  if ((b = t.closest('[data-tfsig]'))) { const R = S.ui.tfRes; sigForm(b.dataset.tfsig, () => { S.ui.tfRes = R; R.L = null; turniFotoDiff(); }); return; }
  if ((b = t.closest('[data-sig]'))) { sigForm(b.dataset.sig); return; }
  if ((b = t.closest('[data-bpy]'))) { S.ui.bpY = +b.dataset.bpy; render(); return; }
  if ((b = t.closest('[data-bpup]'))) { const h = b.dataset.bpup; if ($('#sheet').classList.contains('on')) closeSheet(); bpUpload(/^\d{4}-\d{2}$/.test(h) ? h : ''); return; }
  if ((b = t.closest('[data-bp]'))) { bpView(b.dataset.bp); return; }
  if ((b = t.closest('[data-bpedit]'))) { bpForm(b.dataset.bpedit); return; }
  if ((b = t.closest('[data-bpreread]'))) { bpReread(b.dataset.bpreread); return; }
  if ((b = t.closest('[data-bpsposta]'))) { bpSposta(b.dataset.bpsposta); return; }
  if ((b = t.closest('[data-bpdel]'))) { bpElimina(b.dataset.bpdel); return; }
  if ((b = t.closest('[data-bpattachleggi]'))) { bpAttach(b.dataset.bpattachleggi, true); return; }
  if ((b = t.closest('[data-bpattach]'))) { bpAttach(b.dataset.bpattach); return; }
  if ((b = t.closest('[data-file]'))) { fileApri(b.dataset.file); return; }
  if ((b = t.closest('[data-tfrset]'))) { if (b.dataset.tfrset === 'azienda') { cfgSet({ tfrDove: 'azienda', tfrDal: '', tfrAz: 0, tfrPer: [{ dal: '', dove: 'azienda', nome: '' }] }); toast('Il TFR resta in azienda'); } else { cfgSet({ tfrDove: 'fondo' }); tfrScelta(); } return; }
  if ((b = t.closest('[data-stanno]'))) { statistiche(+b.dataset.stanno); return; }
  if ((b = t.closest('[data-stmet]'))) { const [m, y] = b.dataset.stmet.split('|'); S.ui.stMet = m; statistiche(+y); return; }
  if ((b = t.closest('[data-calcopia]'))) { const u = b.dataset.calcopia; (navigator.clipboard ? navigator.clipboard.writeText(u) : Promise.reject()).then(() => toast('Link copiato'), () => prompt('Copia il link', u)); return; }
  if ((b = t.closest('[data-tfrper]'))) { tfrCambio(+b.dataset.tfrper); return; }
  if ((b = t.closest('[data-tfrbusta]'))) { const [id, v] = b.dataset.tfrbusta.split('|'), d = S.buste.find(x => x.id === id); if (d) { DB.upd('buste', id, { tfrDove: v }); d.tfrDove = v; toast(v ? `TFR di ${bpNome(d)}: ${v === 'fondo' ? 'nel fondo' : 'in azienda'}` : 'Torna alla regola generale'); bpView(id); } return; }
  if ((b = t.closest('[data-tfrok]'))) { const d = S.buste.find(x => x.id === b.dataset.tfrok); if (d) { const v = !d.tfrOk; DB.upd('buste', d.id, { tfrOk: v, tfrData: v ? today() : '' }); d.tfrOk = v; d.tfrData = v ? today() : ''; toast(v ? `TFR di ${bpNome(d)} versato` : 'Tolta la spunta'); if ($('#sheet').classList.contains('on')) bpView(d.id); else render(); } return; }
  if ((b = t.closest('[data-pgm]'))) { S.ui.pgM = ymAdd(S.ui.pgM, +b.dataset.pgm); render(); return; }
  if ((b = t.closest('[data-pggo]'))) { S.ui.pgM = b.dataset.pggo; S.ui.tab = 'controllo'; if ($('#sheet').classList.contains('on')) closeSheet(); render(); window.scrollTo(0, 0); return; }
  if ((b = t.closest('[data-pgst]'))) { const [ym, st] = b.dataset.pgst.split('|'), seg = { ...cfg().seg }; seg[ym] = { ...(seg[ym] || {}), st, d: st === 'da' ? '' : today() }; cfgSet({ seg }); return; }
  if ((b = t.closest('[data-pgnota]'))) { const ym = b.dataset.pgnota, cur = pgSt(ym); openForm({ title: `Nota · ${MESI[+ym.slice(5) - 1]} ${ym.slice(0, 4)}`, fields: [{ k: 'note', l: 'Nota', type: 'textarea', ph: 'Parlato con…, me li ridanno nella busta di…' }], val: { note: cur.note || '' }, onSave: v => { const seg = { ...cfg().seg }; seg[ym] = { st: 'da', ...(seg[ym] || {}), note: (v.note || '').trim() }; cfgSet({ seg }); } }); return; }
  if ((b = t.closest('[data-pgign]'))) { const ym = b.dataset.pgign, I = cfg().ign.slice(), i = I.indexOf(ym); if (i >= 0) I.splice(i, 1); else I.push(ym); cfgSet({ ign: I }); toast(i >= 0 ? 'Ok, questo mese lo controllo' : 'Ok, questo mese lo lasci stare'); return; }
  if ((b = t.closest('[data-copy]'))) { navigator.clipboard && navigator.clipboard.writeText(b.dataset.copy).then(() => toast('Codice copiato'), () => toast('Copialo a mano')); return; }
  if ((b = t.closest('[data-casaper]'))) { casaImportGo(b.dataset.casaper); return; }
  if ((b = t.closest('[data-a]'))) { const a = b.dataset.a;
    ({ sheetClose: closeSheet, formSave, formDel: () => { if (!confirm('Eliminare?')) return; const o = sheetCtx; closeSheet(); o.onDelete(); },
      turniFoto, turniFotoCam: () => turniFotoPick(true), turniFotoFile: () => turniFotoPick(false), turniFotoOk, tfLeggi, tfBack: tfStep,
      tfRedo: () => tfReset(true), tfRedoH: () => tfReset(false), tfMan: () => { Object.assign(S.ui.tfImg, { c1: null, cN: null, man: true, cols: null, off: 0 }); tfStep(); }, tgCerca: () => tgCerca(),
      tNew: () => tForm(), xlsImporta, xlsConferma, statistiche: () => statistiche(), laMiaPaga, calFile, calAttiva: () => calAttiva(false), calRigenera: () => calAttiva(true), calSpegni, rileggiTutte: bpRileggiTutte, calendario, tfrScelta, tfrCambio: () => tfrCambio(), tfrAzForm, pgDal, assForm: () => openForm({ title: 'Data di assunzione', fields: [{ k: 'a', l: 'Sei stato assunto il', type: 'date' }, { k: 'h', type: 'note', l: 'Prima di questa data il calendario è spento, non si segnano turni e non ti chiedo le buste. Lasciala vuota se non vuoi usarla.' }], val: { a: cfg().assunto || '' }, onSave: v => { if (v.a && v.a > today()) return 'La data non può essere nel futuro'; cfgSet({ assunto: v.a || '' }); } }), nomeForm: () => openForm({ title: 'Come sei scritto nel foglio', fields: [{ k: 'n', l: 'Cognome (come nella colonna dei nomi)', req: 1, ph: 'Di Maria' }], val: { n: cfg().nomeFoglio }, onSave: v => { cfgSet({ nomeFoglio: v.n }); } }),
      bkMake, bkRestore, bkFile, bkFileLoad: () => pickJson(o => bkApply(o).catch(er => toast(er.message))), casaImport,
      gLogin, eLogin: () => eLogin(false), eSignup: () => eLogin(true), eReset, pwForm, logout: () => { if (confirm('Uscire dall\'account?')) firebase.auth().signOut(); }, goLogin: () => { try { localStorage.removeItem('busta-prova-on'); } catch (er) { } location.reload(); },
      prova: () => { try { localStorage.setItem('busta-prova-on', '1'); } catch (er) { } bootDemo(); } }[a] || (() => {}))(); } });
$('#sheetIn').addEventListener('input', e => { if (e.target.id && e.target.id.startsWith('f_')) { const er = document.getElementById('e_' + e.target.id.slice(2)); if (er) er.textContent = ''; } });

/* ============ accesso e avvio ============ */
const FBV = '10.14.1';
function screenLogin(msg) { $('#nav').style.display = 'none'; document.body.classList.add('nonav');
  $('#app').innerHTML = `<div class="login"><div class="logo"><i class="ti ti-file-dollar"></i></div><h1 style="text-align:center">Busta Chiara</h1><p class="sub" style="text-align:center;margin-bottom:8px">Turni, buste paga e controllo di notturni, festivi e domeniche.<br>Ognuno con il suo account: i tuoi dati li vedi solo tu.</p>
  <button class="btn" data-a="gLogin"><i class="ti ti-brand-google"></i>Entra con Google</button>
  <div class="small" style="text-align:center;margin:4px 0">oppure con email</div>
  <input id="lEm" type="email" placeholder="nome@email.it" autocomplete="email"><input id="lPw" type="password" placeholder="Password (almeno 6 caratteri)" autocomplete="current-password">
  <div id="lErr">${msg ? `<p class="err">${esc(msg)}</p>` : ''}</div>
  <div class="row"><button class="btn" data-a="eLogin" style="background:var(--ink);color:var(--bg)">Entra</button><button class="btn ghost" data-a="eSignup">Registrati</button></div>
  <button class="small" data-a="eReset" style="margin-top:4px;text-decoration:underline">Password dimenticata?</button>
  <button class="small" data-a="prova" style="margin-top:14px;text-decoration:underline">Prova senza account (i dati restano solo su questo telefono)</button></div>`; }
const fbMsg = e => ({ 'auth/invalid-email': 'Email non valida', 'auth/too-many-requests': 'Troppi tentativi: riprova tra qualche minuto', 'auth/network-request-failed': 'Niente connessione: riprova', 'auth/invalid-credential': 'Email o password non corrette', 'auth/wrong-password': 'Password non corretta', 'auth/user-not-found': 'Nessun account con questa email', 'auth/email-already-in-use': 'Email già registrata: usa Entra', 'auth/weak-password': 'La password deve avere almeno 6 caratteri', 'auth/unauthorized-domain': 'Dominio non autorizzato in Firebase (Authentication › Impostazioni › Domini autorizzati)', 'auth/popup-closed-by-user': 'Accesso annullato', 'auth/operation-not-allowed': 'Questo tipo di accesso non è attivo in Firebase' }[e.code] || e.message || String(e));
async function gLogin() { const pr = new firebase.auth.GoogleAuthProvider(); pr.setCustomParameters({ prompt: 'select_account' });
  try { await firebase.auth().signInWithPopup(pr); } catch (e) { if (/popup-blocked|operation-not-supported|web-storage-unsupported/.test(e.code || '')) { try { await firebase.auth().signInWithRedirect(pr); } catch (er) { screenLogin(fbMsg(er)); } } else if (e.code !== 'auth/cancelled-popup-request') screenLogin(fbMsg(e)); } }
async function eLogin(up) { const em = $('#lEm').value.trim(), pw = $('#lPw').value; if (!em || !pw) { $('#lErr').innerHTML = '<p class="err">Scrivi email e password</p>'; return; }
  try { if (up) await firebase.auth().createUserWithEmailAndPassword(em, pw); else await firebase.auth().signInWithEmailAndPassword(em, pw); } catch (e) { $('#lErr').innerHTML = `<p class="err">${esc(fbMsg(e))}</p>`; } }
async function eReset() { const em = $('#lEm').value.trim(), box = $('#lErr'); if (!em) { box.innerHTML = '<p class="err">Scrivi prima la tua email qui sopra</p>'; return; }
  try { firebase.auth().languageCode = 'it'; await firebase.auth().sendPasswordResetEmail(em); box.innerHTML = `<p class="small" style="color:var(--green-d);font-weight:800">Email inviata a ${esc(em)}: apri il link (guarda anche nella posta indesiderata).</p>`; } catch (e) { box.innerHTML = `<p class="err">${esc(fbMsg(e))}</p>`; } }
function pwForm() { const u = firebase.auth().currentUser; if (!u || !u.email) return; const has = u.providerData.some(p0 => p0.providerId === 'password');
  openForm({ title: has ? 'Cambia password' : 'Crea una password', fields: [{ k: 'h', type: 'note', l: `Per entrare con <b>${esc(u.email)}</b> e una password.` }, { k: 'p1', l: 'Nuova password (almeno 6 caratteri)', type: 'password', req: 1 }, { k: 'p2', l: 'Ripeti la password', type: 'password', req: 1 }],
    onSave: v => { if (String(v.p1).length < 6) return 'Almeno 6 caratteri'; if (v.p1 !== v.p2) return 'Le due password non coincidono';
      (async () => { try { if (has) await u.updatePassword(v.p1); else await u.linkWithCredential(firebase.auth.EmailAuthProvider.credential(u.email, v.p1)); toast('Password salvata'); } catch (e) { toast(e.code === 'auth/requires-recent-login' ? 'Per sicurezza esci, rientra e riprova' : fbMsg(e)); } })(); } }); }
async function bootCloud() { S.mode = 'cloud';
  const b = `https://www.gstatic.com/firebasejs/${FBV}/`; await ldS(b + 'firebase-app-compat.js'); await ldS(b + 'firebase-auth-compat.js'); await ldS(b + 'firebase-firestore-compat.js');
  firebase.initializeApp(window.FIREBASE_CONFIG);
  try { await firebase.firestore().enablePersistence({ synchronizeTabs: true }); } catch (e) { }
  firebase.auth().getRedirectResult().catch(e => { if (!firebase.auth().currentUser) screenLogin(fbMsg(e)); });
  let subsOn = false;
  firebase.auth().onAuthStateChanged(u => { if (!u) { if (subsOn) { location.reload(); return; } S.ready = false; screenLogin(); return; }
    S.user = u; Cloud.ref = firebase.firestore().collection('users').doc(u.uid); DB = Cloud;
    Cloud.ref.set({ nome: u.displayName || '', email: u.email || '', ultimo: Date.now() }, { merge: true }).catch(() => { });
    S.ready = true; subsOn = true; startSubs(); render(); }); }
function bootDemo() { S.mode = 'demo'; Local.init(); DB = Local; S.ready = true; startSubs(); render(); }
(function boot() {
  if ('serviceWorker' in navigator && location.protocol === 'https:') { const avevaSw = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.register('sw.js').then(reg => { const chk = () => reg.update().catch(() => { }); setInterval(chk, 20 * 60000); document.addEventListener('visibilitychange', () => { if (!document.hidden) chk(); }); }).catch(() => { });
    // è arrivata una versione nuova mentre l'app era aperta: badge per ricaricare
    navigator.serviceWorker.addEventListener('controllerchange', () => { if (avevaSw) nuovaVersione(); }); }
  try { const vv = localStorage.getItem('busta-ver'); if (vv && vv !== VER) setTimeout(() => toast(`Aggiornata alla versione ${VER} ✨`), 1200); localStorage.setItem('busta-ver', VER); } catch (e) { }
  let prova = false; try { prova = localStorage.getItem('busta-prova-on') === '1'; } catch (e) { }
  if (!window.FIREBASE_CONFIG) { bootDemo(); return; }
  if (prova) { bootDemo(); return; }
  bootCloud().catch(e => { $('#app').innerHTML = `<div class="login"><div class="logo"><i class="ti ti-wifi-off"></i></div><p style="text-align:center;font-weight:800">Non riesco a collegarmi</p><p class="small" style="text-align:center">${esc(e.message || 'Controlla la connessione')}</p><button class="btn" onclick="location.reload()"><i class="ti ti-refresh"></i>Riprova</button></div>`; });
})();
