// =====================================================================
//  TrackFS — frontend
// =====================================================================

// ====== Persistenza locale (nel browser, sul tuo dispositivo) ======
const STORAGE_KEY = "trackfs:library";
const LISTE_KEY = "trackfs:liste";

function leggi(chiave, predefinito) {
  try {
    const raw = localStorage.getItem(chiave);
    const val = raw ? JSON.parse(raw) : predefinito;
    return Array.isArray(val) ? val : predefinito;
  } catch (e) {
    return predefinito;
  }
}

function scrivi(chiave, valore) {
  try {
    localStorage.setItem(chiave, JSON.stringify(valore));
  } catch (e) {
    mostraToast("Non riesco a salvare: lo spazio del browser potrebbe essere pieno.");
  }
}

let library = leggi(STORAGE_KEY, [])
  .filter(i => i && i.id && i.tipo)
  .map(i => ({ stagioni: [], categorie: [], ...i }));
let liste = leggi(LISTE_KEY, []).filter(l => l && l.id && Array.isArray(l.items));

// TMDB consente di conservare i suoi dati per al massimo 6 mesi: li riscarichiamo ben prima.
const GIORNI_AGGIORNAMENTO = 45;
const MS_GIORNO = 24 * 3600 * 1000;

const persist = () => scrivi(STORAGE_KEY, library);
const salvaListe = () => scrivi(LISTE_KEY, liste);

// ====== Stato dell'interfaccia ======
let tab = "home";
let det = null;          // dettaglio aperto (con la "bozza" delle modifiche non ancora confermate)
let listaAperta = null;  // id dell'elenco personalizzato aperto
const content = document.getElementById("content");

// ====== Utility ======
const oggi = () => new Date().toISOString().slice(0, 10);
const clone = o => JSON.parse(JSON.stringify(o));

function escapeHtml(str) {
  return String(str === undefined || str === null ? "" : str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function posterImg(url, cssClass, titolo) {
  if (url) return `<img src="${escapeHtml(url)}" class="${cssClass || ""}" alt="" loading="lazy" />`;
  return `<div class="poster-placeholder ${cssClass || ""}">${escapeHtml((titolo || "?").charAt(0).toUpperCase())}</div>`;
}

function stelle(valutazione, size) {
  let html = '<div class="stars-row">';
  for (let n = 1; n <= 5; n++) {
    html += `<span style="font-size:${size || 16}px;color:${n <= valutazione ? "var(--rose)" : "var(--line)"}">★</span>`;
  }
  return html + "</div>";
}

function mostraToast(msg) {
  let t = document.getElementById("toast");
  if (!t) {
    t = document.createElement("div");
    t.id = "toast";
    t.className = "toast";
    document.body.appendChild(t);
  }
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(mostraToast._t);
  mostraToast._t = setTimeout(() => t.classList.remove("show"), 2300);
}

async function api(percorso, opzioni) {
  const res = await fetch(percorso, opzioni);
  if (!res.ok) throw new Error("Errore " + res.status);
  return res.json();
}

// Nomi dei generi TMDB (usati da versioni precedenti) -> nostre categorie
const NORMALIZZA_GENERI = {
  "Dramma": "Drammatico", "Romance": "Romantico", "Storia": "Storico",
  "Action & Adventure": "Azione", "Sci-Fi & Fantasy": "Fantascienza", "War & Politics": "Guerra",
};

function categoriaPrimaria(item) {
  if (item.categorie && item.categorie.length) return item.categorie[0];
  const primo = String(item.genere || "").split(",")[0].trim();
  if (!primo) return "Altro";
  return NORMALIZZA_GENERI[primo] || primo;
}

function progressoEpisodi(item) {
  const tot = (item.stagioni || []).reduce((a, s) => a + s.episodi.length, 0);
  const visti = (item.stagioni || []).reduce((a, s) => a + s.episodi.filter(e => e.visto).length, 0);
  return { tot, visti };
}

// ====== Costruzione voci di libreria ======
function nuovaStagione(numero, numEpisodi) {
  return {
    numero,
    episodiCaricati: false,
    episodi: Array.from({ length: Math.max(0, numEpisodi) }, (_, i) => ({ numero: i + 1, titolo: null, durata: null, visto: false })),
  };
}

function creaVoce(d) {
  return {
    id: `${d.tipo}-${d.id}`,
    tmdbId: d.id,
    tipo: d.tipo,
    titolo: d.titolo,
    anno: d.anno || "",
    genere: d.genere || "",
    categorie: d.categorie || [],
    durata: d.durata || null,
    poster: d.poster || null,
    voto: d.voto || null,
    overview: d.overview || "",
    trailer: d.trailer || null,
    agg: Date.now(),
    stato: "nessuno",
    preferito: false,
    valutazione: 0,
    nota: "",
    dataAggiunta: oggi(),
    dataCompletamento: null,
    stagioni: d.tipo === "serie" ? (d.stagioni || []).map(s => nuovaStagione(s.numero, s.episodi)) : [],
  };
}

// Aggiorna SOLO i metadati (trama, trailer, nuove stagioni/episodi...), mai le scelte dell'utente.
function applicaDatiApi(item, d) {
  item.titolo = d.titolo || item.titolo;
  item.anno = d.anno || item.anno;
  item.genere = d.genere || item.genere;
  if (d.categorie && d.categorie.length) item.categorie = d.categorie;
  item.durata = d.durata || item.durata || null;
  item.poster = d.poster || item.poster || null;
  item.voto = d.voto !== undefined && d.voto !== null ? d.voto : (item.voto || null);
  item.overview = d.overview || item.overview || "";
  item.trailer = d.trailer || item.trailer || null;
  if (item.tipo === "serie" && Array.isArray(d.stagioni)) {
    item.stagioni = item.stagioni || [];
    d.stagioni.forEach(s => {
      const es = item.stagioni.find(x => x.numero === s.numero);
      if (!es) {
        item.stagioni.push(nuovaStagione(s.numero, s.episodi));
        return;
      }
      if (s.episodi > es.episodi.length) {
        for (let n = es.episodi.length + 1; n <= s.episodi; n++) {
          es.episodi.push({ numero: n, titolo: null, durata: null, visto: false });
        }
        es.episodiCaricati = false; // ci sono nuovi episodi: ricarichiamo i titoli
      }
    });
    item.stagioni.sort((a, b) => a.numero - b.numero);
  }
  // Titoli e durate degli episodi troppo vecchi vengono eliminati: si riscaricano aprendo la stagione
  (item.stagioni || []).forEach(st => {
    if (st.episodiCaricati && (!st.agg || Date.now() - st.agg > GIORNI_AGGIORNAMENTO * MS_GIORNO)) {
      st.episodiCaricati = false;
      st.episodi.forEach(e => { e.titolo = null; e.durata = null; });
    }
  });
  item.agg = Date.now();
}

function firmaMeta(item) {
  return JSON.stringify([item.titolo, item.anno, item.genere, item.durata, item.poster, item.voto, item.overview, item.trailer,
    (item.stagioni || []).map(s => [s.numero, s.episodi.length])]);
}

// ====== Bozza del dettaglio: modifiche da confermare ======
// Solo le "scelte dell'utente" contano per capire se ci sono modifiche non salvate.
function firma(item, elenchi) {
  return JSON.stringify({
    s: item.stato,
    p: !!item.preferito,
    v: item.valutazione || 0,
    n: item.nota || "",
    e: (item.stagioni || [])
      .map(st => [st.numero, st.episodi.filter(e => e.visto).map(e => e.numero)])
      .filter(([, visti]) => visti.length),
    l: [...elenchi].sort(),
  });
}

function isVuota(item) {
  const nessunEpisodio = !item.stagioni || item.stagioni.every(s => s.episodi.every(e => !e.visto));
  return item.stato === "nessuno" && !item.preferito && !item.nota && !item.valutazione && nessunEpisodio;
}

function isDirty() {
  return !!det && firma(det.bozza, det.elenchiSel) !== det.firmaOriginale;
}

function aggiornaBarra() {
  const bar = document.getElementById("confirm-bar");
  if (bar) bar.classList.toggle("visible", isDirty());
}

function creaDet(bozza, originale, elenchiOriginali) {
  return {
    bozza,
    originale,
    elenchiOriginali: [...elenchiOriginali],
    elenchiSel: [...elenchiOriginali],
    firmaOriginale: firma(bozza, elenchiOriginali),
    aperte: {},
    caricandoStagione: null,
    erroreStagione: "",
  };
}

async function apriDettaglio(tipo, tmdbId) {
  tmdbId = Number(tmdbId);
  const id = `${tipo}-${tmdbId}`;
  const esistente = library.find(i => i.id === id);
  const elenchiOriginali = liste.filter(l => l.items.some(x => x.key === id)).map(l => l.id);
  salvaScrollVista();

  if (esistente) {
    const bozza = clone(esistente);
    det = creaDet(bozza, esistente, elenchiOriginali);
    render();
    // Aggiorno in background trama, trailer e nuovi episodi
    try {
      const d = await api(tipo === "serie" ? `/api/tv/${tmdbId}` : `/api/movie/${tmdbId}`);
      const prima = firmaMeta(bozza);
      applicaDatiApi(esistente, d);
      persist();
      applicaDatiApi(bozza, d);
      if (det && det.bozza === bozza && firmaMeta(bozza) !== prima) render();
    } catch (e) { /* se la rete non risponde, usiamo i dati già salvati */ }
    return;
  }

  content.innerHTML = `<p class="hint">Carico i dettagli…</p>`;
  try {
    const d = await api(tipo === "serie" ? `/api/tv/${tmdbId}` : `/api/movie/${tmdbId}`);
    det = creaDet(creaVoce(d), null, elenchiOriginali);
    render();
  } catch (e) {
    content.innerHTML = `<p class="error-text">Non sono riuscito a caricare i dettagli. Riprova.</p>
      <button class="segment" id="err-back" style="margin-top:10px">← Indietro</button>`;
    document.getElementById("err-back").onclick = () => { det = null; render({ ripristina: true }); };
  }
}

function tornaIndietro() {
  if (isDirty() && !confirm("Hai modifiche non salvate. Uscire senza salvare?")) return;
  det = null;
  render({ ripristina: true });
}

function ripristina() {
  const b = det.bozza;
  const o = det.originale;
  b.stato = o ? o.stato : "nessuno";
  b.preferito = o ? !!o.preferito : false;
  b.valutazione = o ? o.valutazione || 0 : 0;
  b.nota = o ? o.nota || "" : "";
  b.dataCompletamento = o ? o.dataCompletamento || null : null;
  b.stagioni.forEach(s => {
    const os = o && (o.stagioni || []).find(x => x.numero === s.numero);
    s.episodi.forEach(e => {
      const oe = os && os.episodi.find(x => x.numero === e.numero);
      e.visto = !!(oe && oe.visto);
    });
  });
  det.elenchiSel = [...det.elenchiOriginali];
  render();
  mostraToast("Modifiche rimosse");
}

function conferma() {
  const b = det.bozza;
  liste.forEach(l => {
    const dentro = l.items.some(x => x.key === b.id);
    const voglio = det.elenchiSel.includes(l.id);
    if (voglio && !dentro) {
      l.items.push({ key: b.id, tmdbId: b.tmdbId, tipo: b.tipo, titolo: b.titolo, anno: b.anno, poster: b.poster, agg: b.agg || Date.now() });
    }
    if (!voglio && dentro) l.items = l.items.filter(x => x.key !== b.id);
  });
  salvaListe();

  const idx = library.findIndex(i => i.id === b.id);
  if (isVuota(b)) {
    if (idx >= 0) library.splice(idx, 1);
  } else if (idx >= 0) {
    library[idx] = clone(b);
  } else {
    library.push(clone(b));
  }
  persist();
  det = null;
  render({ ripristina: true });
  mostraToast("Salvato ✓");
}

function eliminaVoce() {
  if (!confirm("Eliminare questo titolo dalla tua libreria? Verranno rimossi stato, voto, nota ed episodi visti. Gli elenchi personalizzati non vengono toccati.")) return;
  library = library.filter(i => i.id !== det.bozza.id);
  persist();
  det = null;
  render({ ripristina: true });
  mostraToast("Titolo eliminato");
}

window.addEventListener("beforeunload", e => {
  if (isDirty()) { e.preventDefault(); e.returnValue = ""; }
});

// ====== Navigazione ======
function vaiATab(t) {
  if (isDirty() && !confirm("Hai modifiche non salvate. Uscire senza salvare?")) return;
  det = null;
  listaAperta = null;
  tab = t;
  render({ alTop: true });
}

document.querySelectorAll(".tab-btn").forEach(btn => {
  btn.addEventListener("click", () => vaiATab(btn.dataset.tab));
});

function collegaApertura(radice) {
  radice.querySelectorAll("[data-open]").forEach(el => {
    el.onclick = () => {
      const [tipo, id] = el.dataset.open.split("-");
      apriDettaglio(tipo, id);
    };
  });
}

// Posizione nella pagina: restano ferme quando modifichi qualcosa, e tornano dove eri
// quando esci da un dettaglio (invece di saltare in cima).
let ultimaVista = "";
const scrollPerVista = {};
const chiaveVista = () => (det ? `det:${det.bozza.id}` : `tab:${tab}:${listaAperta || ""}`);
function salvaScrollVista() {
  if (ultimaVista) scrollPerVista[ultimaVista] = window.scrollY;
}

function render(opz) {
  const o = opz || {};
  const nuova = chiaveVista();
  const y = window.scrollY;
  document.querySelectorAll(".tab-btn").forEach(b => b.classList.toggle("active", b.dataset.tab === tab && !det));
  if (det) renderDettaglio();
  else if (tab === "home") renderHome();
  else if (tab === "cerca") renderCerca();
  else if (tab === "visti") renderVisti();
  else if (tab === "watchlist") renderWatchlist();
  else if (tab === "preferiti") renderPreferiti();
  else if (tab === "consigliati") renderConsigliati();
  else if (tab === "elenchi") renderElenchi();
  else if (tab === "stats") renderStats();

  if (o.alTop) window.scrollTo(0, 0);
  else if (nuova === ultimaVista) window.scrollTo(0, y);
  else if (o.ripristina && scrollPerVista[nuova] !== undefined) window.scrollTo(0, scrollPerVista[nuova]);
  else window.scrollTo(0, 0);
  ultimaVista = nuova;
}

// ====== Componenti di visualizzazione condivisi ======
function posterCardHtml(r, extra) {
  return `
    <div class="poster-card" data-open="${r.tipo}-${r.id}">
      ${posterImg(r.poster, "", r.titolo)}
      <div class="poster-body">
        <div class="poster-title">${escapeHtml(r.titolo)}</div>
        <div class="poster-meta">${escapeHtml([r.anno, r.voto ? "★ " + r.voto : ""].filter(Boolean).join(" · "))}</div>
        ${extra || ""}
      </div>
    </div>`;
}

function stubRow(i) {
  const p = progressoEpisodi(i);
  return `
    <div class="stub-row" data-open="${i.tipo}-${i.tmdbId}">
      ${posterImg(i.poster, "", i.titolo)}
      <div class="stub-info">
        <div class="stub-title">${escapeHtml(i.titolo)}${i.stato === "in_corso" ? '<span class="badge">in corso</span>' : ""}</div>
        <div class="stub-meta">${escapeHtml([i.anno, i.genere].filter(Boolean).join(" · "))}</div>
        ${i.tipo === "serie" && p.tot ? `<div class="stub-progress">${p.visti}/${p.tot} episodi</div>` : ""}
        ${i.stato === "completato" && i.valutazione ? `<div class="stub-stars">${stelle(i.valutazione, 13)}</div>` : ""}
        ${i.preferito ? `<div class="stub-meta" style="color:var(--rose)">♥ preferito</div>` : ""}
      </div>
    </div>`;
}

const dataOrdine = i => i.dataCompletamento || i.dataAggiunta || "";

// Quali menu a tendina (categorie) sono aperti: resta valido mentre navighi nell'app
const gruppiAperti = new Set();

// Raggruppa per tipo (Film / Serie TV) e, dentro ciascuno, per categoria in menu a tendina
function gruppiHtml(items, ambito) {
  let html = "";
  [["film", "🎬 Film"], ["serie", "📺 Serie TV"]].forEach(([tipo, etichetta]) => {
    const di = items.filter(i => i.tipo === tipo);
    if (!di.length) return;
    const perCat = {};
    di.forEach(i => { const c = categoriaPrimaria(i); (perCat[c] = perCat[c] || []).push(i); });
    const cats = Object.keys(perCat).sort((a, b) => a === "Altro" ? 1 : b === "Altro" ? -1 : a.localeCompare(b, "it"));
    html += `<div class="group-type"><h3 class="group-title">${etichetta} <span>(${di.length})</span></h3>`;
    cats.forEach(c => {
      const lista = perCat[c].sort((a, b) => dataOrdine(b).localeCompare(dataOrdine(a)));
      const chiave = `${ambito}|${tipo}|${c}`;
      html += `
        <details class="cat-menu" data-gruppo="${escapeHtml(chiave)}" ${gruppiAperti.has(chiave) ? "open" : ""}>
          <summary><span class="cat-nome">${escapeHtml(c)}</span><span class="cat-count">${lista.length}</span></summary>
          <div class="cat-body">${lista.map(stubRow).join("")}</div>
        </details>`;
    });
    html += `</div>`;
  });
  return html;
}

function collegaGruppi(radice) {
  radice.querySelectorAll("details[data-gruppo]").forEach(d => {
    d.addEventListener("toggle", () => {
      if (d.open) gruppiAperti.add(d.dataset.gruppo); else gruppiAperti.delete(d.dataset.gruppo);
    });
  });
}

function renderListaGruppi(items, ambito, titoloVuoto, bodyVuoto) {
  if (!items.length) {
    content.innerHTML = `<p class="hint"><strong>${titoloVuoto}</strong><br/>${bodyVuoto}</p>`;
    return;
  }
  content.innerHTML = gruppiHtml(items, ambito);
  collegaApertura(content);
  collegaGruppi(content);
}

function renderVisti() {
  renderListaGruppi(
    library.filter(i => i.stato === "completato" || i.stato === "in_corso"),
    "visti", "Il sipario è ancora chiuso", "Segna un film o una serie come visti per vederli qui."
  );
}

function renderWatchlist() {
  renderListaGruppi(
    library.filter(i => i.stato === "watchlist"),
    "watchlist", "Lista vuota", "Aggiungi un titolo dalla Home, dai consigliati o dalla ricerca."
  );
}

function renderPreferiti() {
  renderListaGruppi(
    library.filter(i => i.preferito),
    "preferiti", "Nessun preferito", "Tocca il cuore nel dettaglio di un titolo e conferma."
  );
}

// ====== HOME ======
let mustItems = null, mustLoading = false, mustError = "";
let indecisoItem = null, indecisoLoading = false, indecisoError = "";
const suggeriti = { pool: null, loading: false, error: "" };

function renderHome() {
  content.innerHTML = `
    <div class="section-header"><span>🔥</span><span class="section-title">Must del momento</span></div>
    <div id="must-area"></div>

    <div class="section-header" style="margin-top:22px;"><span>🎲</span><span class="section-title">Indeciso?</span></div>
    <div id="indeciso-area"></div>

    <div class="section-header" style="margin-top:24px; justify-content:space-between;">
      <div style="display:flex; align-items:center; gap:8px;"><span>🍿</span><span class="section-title">30 film da vedere</span></div>
      <button class="segment" id="rimescola-btn" style="flex:none; padding:6px 12px; font-size:11.5px;">🔀 Rimescola</button>
    </div>
    <p class="sub-hint">Film molto apprezzati dal pubblico: non compaiono quelli che hai già visto o che hai già in lista.</p>
    <div id="suggeriti-area"></div>
  `;
  document.getElementById("rimescola-btn").onclick = () => caricaSuggeriti(true);
  if (mustItems) renderMustArea(); else caricaMust();
  renderIndecisoArea();
  if (!indecisoItem) caricaIndeciso();
  if (suggeriti.pool) renderSuggeritiArea(); else caricaSuggeriti();
}

async function caricaMust() {
  mustLoading = true; mustError = "";
  renderMustArea();
  try { mustItems = (await api("/api/must-del-mese")).risultati || []; }
  catch (e) { mustError = "Non sono riuscito a caricare i titoli di tendenza."; }
  finally { mustLoading = false; renderMustArea(); }
}

function renderMustArea() {
  const area = document.getElementById("must-area");
  if (!area) return;
  if (mustLoading && !mustItems) { area.innerHTML = `<p class="hint">Carico i titoli di tendenza…</p>`; return; }
  if (mustError) { area.innerHTML = `<p class="error-text">${mustError}</p>`; return; }
  if (!mustItems || !mustItems.length) { area.innerHTML = `<p class="hint">Nessun dato disponibile.</p>`; return; }
  area.innerHTML = `<div class="grid">${mustItems.map(r => posterCardHtml(r)).join("")}</div>`;
  collegaApertura(area);
}

async function caricaIndeciso() {
  indecisoLoading = true; indecisoError = "";
  renderIndecisoArea();
  try { indecisoItem = await api("/api/indeciso"); }
  catch (e) { indecisoError = "Non sono riuscito a scegliere un titolo. Riprova."; }
  finally { indecisoLoading = false; renderIndecisoArea(); }
}

function renderIndecisoArea() {
  const area = document.getElementById("indeciso-area");
  if (!area) return;
  if (indecisoLoading) { area.innerHTML = `<p class="hint">Sto scegliendo per te…</p>`; return; }
  if (indecisoError) {
    area.innerHTML = `<p class="error-text">${indecisoError}</p><button class="segment" id="indeciso-retry">Riprova</button>`;
    document.getElementById("indeciso-retry").onclick = caricaIndeciso;
    return;
  }
  if (!indecisoItem) return;
  const it = indecisoItem;
  area.innerHTML = `
    <div class="indeciso-card">
      ${posterImg(it.poster, "indeciso-poster", it.titolo)}
      <div class="indeciso-info">
        <div class="detail-title" style="font-size:16px; margin-bottom:4px;">${escapeHtml(it.titolo)}</div>
        <div class="poster-meta">${escapeHtml([it.anno, it.tipo === "film" ? "Film" : "Serie", it.voto ? "★ " + it.voto : ""].filter(Boolean).join(" · "))}</div>
        ${it.overview ? `<p class="detail-overview" style="max-height:60px; margin-top:6px;">${escapeHtml(it.overview)}</p>` : ""}
        <div style="display:flex; gap:8px; margin-top:10px;">
          <button class="segment active" id="indeciso-apri" style="flex:none;">Apri</button>
          <button class="segment" id="indeciso-shuffle" style="flex:none;">🎲 Un altro</button>
        </div>
      </div>
    </div>`;
  document.getElementById("indeciso-apri").onclick = () => apriDettaglio(it.tipo, it.id);
  document.getElementById("indeciso-shuffle").onclick = caricaIndeciso;
}

async function caricaSuggeriti(forza) {
  if (suggeriti.loading) return;
  suggeriti.loading = true; suggeriti.error = "";
  if (forza) suggeriti.pool = null;
  renderSuggeritiArea();
  try { suggeriti.pool = (await api("/api/da-vedere")).risultati || []; }
  catch (e) { suggeriti.error = "Non sono riuscito a caricare i film da vedere."; }
  finally { suggeriti.loading = false; renderSuggeritiArea(); }
}

function renderSuggeritiArea() {
  const area = document.getElementById("suggeriti-area");
  if (!area) return;
  if (suggeriti.loading && !suggeriti.pool) { area.innerHTML = `<p class="hint">Carico i film…</p>`; return; }
  if (suggeriti.error) { area.innerHTML = `<p class="error-text">${suggeriti.error}</p>`; return; }
  const esclusi = new Set(library.filter(i => ["completato", "in_corso", "watchlist"].includes(i.stato)).map(i => i.id));
  const lista = (suggeriti.pool || []).filter(r => !esclusi.has(`film-${r.id}`)).slice(0, 30);
  if (!lista.length) { area.innerHTML = `<p class="hint">Nessun film da proporre al momento. Prova a rimescolare.</p>`; return; }
  area.innerHTML = `<div class="grid">${lista.map(r => posterCardHtml(r)).join("")}</div>`;
  collegaApertura(area);
}

// ====== CERCA (per titolo e/o per categoria) ======
let categorie = null;
const ricerca = { q: "", tipo: "tutti", categoria: "", pagina: 1, risultati: null, loading: false, error: "", altri: false, token: 0 };

async function assicuraCategorie() {
  if (categorie) return;
  try { categorie = (await api("/api/categorie")).categorie || []; }
  catch (e) { categorie = []; }
}

function renderCerca() {
  content.innerHTML = `
    <div class="search-row">
      <input id="search-input" type="text" maxlength="100" placeholder="Cerca un film o una serie…" value="${escapeHtml(ricerca.q)}" />
      <button id="search-btn">Cerca</button>
    </div>
    <div class="filters-row">
      <div class="segment-row" id="tipo-row">
        ${[["tutti", "Tutti"], ["film", "Film"], ["serie", "Serie TV"]].map(([k, l]) =>
          `<button class="segment ${ricerca.tipo === k ? "active" : ""}" data-tipo="${k}">${l}</button>`).join("")}
      </div>
      <select class="select" id="categoria-select" aria-label="Categoria">
        <option value="">Tutte le categorie</option>
        ${(categorie || []).map(c => `<option value="${escapeHtml(c)}" ${ricerca.categoria === c ? "selected" : ""}>${escapeHtml(c)}</option>`).join("")}
      </select>
    </div>
    <div id="search-area"></div>`;

  const input = document.getElementById("search-input");
  input.addEventListener("input", e => { ricerca.q = e.target.value; });
  input.addEventListener("keydown", e => { if (e.key === "Enter") eseguiRicerca(); });
  document.getElementById("search-btn").onclick = () => eseguiRicerca();
  document.querySelectorAll("[data-tipo]").forEach(el => {
    el.onclick = () => {
      ricerca.tipo = el.dataset.tipo;
      document.querySelectorAll("[data-tipo]").forEach(b => b.classList.toggle("active", b === el));
      if (ricerca.q.trim() || ricerca.categoria) eseguiRicerca();
    };
  });
  document.getElementById("categoria-select").onchange = e => {
    ricerca.categoria = e.target.value;
    if (ricerca.q.trim() || ricerca.categoria) eseguiRicerca(); else { ricerca.risultati = null; renderRisultatiRicerca(); }
  };
  renderRisultatiRicerca();
  if (!categorie) assicuraCategorie().then(() => { if (tab === "cerca" && !det && categorie.length) renderCerca(); });
}

async function eseguiRicerca(altri) {
  const q = ricerca.q.trim();
  if (!q && !ricerca.categoria) { ricerca.risultati = null; renderRisultatiRicerca(); return; }
  const token = ++ricerca.token;
  let pagina = altri ? ricerca.pagina + 1 : 1;
  if (!altri) ricerca.risultati = null;
  ricerca.loading = true; ricerca.error = "";
  renderRisultatiRicerca();
  try {
    let nuovi = [], haAltri = false, tentativi = 0;
    while (tentativi < 4) {
      const params = new URLSearchParams({ q, tipo: ricerca.tipo, categoria: ricerca.categoria, pagina });
      const data = await api("/api/search?" + params.toString());
      if (token !== ricerca.token) return;
      nuovi = data.risultati || [];
      haAltri = !!data.haAltri;
      if (nuovi.length || !haAltri) break;
      pagina++; tentativi++;
    }
    ricerca.pagina = pagina;
    const gia = new Set((altri ? ricerca.risultati || [] : []).map(r => `${r.tipo}-${r.id}`));
    const aggiunti = nuovi.filter(r => !gia.has(`${r.tipo}-${r.id}`));
    ricerca.risultati = altri ? [...(ricerca.risultati || []), ...aggiunti] : aggiunti;
    ricerca.altri = haAltri;
  } catch (e) {
    if (token !== ricerca.token) return;
    ricerca.error = "Ricerca non riuscita. Controlla la connessione e riprova.";
  } finally {
    if (token === ricerca.token) { ricerca.loading = false; renderRisultatiRicerca(); }
  }
}

function renderRisultatiRicerca() {
  const area = document.getElementById("search-area");
  if (!area) return;
  if (ricerca.loading && !ricerca.risultati) { area.innerHTML = `<p class="hint">Sto cercando…</p>`; return; }
  if (ricerca.error) { area.innerHTML = `<p class="error-text">${ricerca.error}</p>`; return; }
  if (!ricerca.risultati) {
    area.innerHTML = `<p class="hint">Scrivi un titolo, oppure scegli una categoria per esplorare. I risultati arrivano direttamente da TMDB.</p>`;
    return;
  }
  if (!ricerca.risultati.length) { area.innerHTML = `<p class="hint">Nessun risultato.</p>`; return; }
  area.innerHTML = `<div class="grid">${ricerca.risultati.map(r => posterCardHtml(r)).join("")}</div>
    ${ricerca.altri ? `<button class="segment more-btn" id="altri-btn">${ricerca.loading ? "Carico…" : "Mostra altri risultati"}</button>` : ""}`;
  collegaApertura(area);
  const altriBtn = document.getElementById("altri-btn");
  if (altriBtn) altriBtn.onclick = () => { if (!ricerca.loading) eseguiRicerca(true); };
}

// ====== CONSIGLIATI (in base ai titoli visti) ======
const consigliati = { pool: null, loading: false, error: "", filtro: "tutti", firma: "" };

function firmaConsigliati() {
  const visti = library.filter(i => i.stato === "completato").map(i => `${i.id}:${i.valutazione || 0}`).sort().join("|");
  const note = library.filter(i => i.stato !== "nessuno" || i.preferito).length;
  return `${visti}#${note}`;
}

function renderConsigliati() {
  const visti = library.filter(i => i.stato === "completato");
  if (!visti.length) {
    content.innerHTML = `<p class="hint"><strong>Nessun consiglio, per ora</strong><br/>Segna almeno un film o una serie come "Visto" (e confermalo): ti proporrò titoli simili.</p>`;
    return;
  }
  content.innerHTML = `
    <div class="section-header" style="justify-content:space-between;">
      <div style="display:flex; align-items:center; gap:8px;"><span>⭐</span><span class="section-title">Consigliati per te</span></div>
      <button class="segment" id="agg-cons-btn" style="flex:none; padding:6px 12px; font-size:11.5px;">🔀 Aggiorna</button>
    </div>
    <p class="sub-hint">In base ai ${visti.length} titoli che hai segnato come visti.</p>
    <div class="segment-row" id="cons-filtro">
      ${[["tutti", "Tutti"], ["film", "Film"], ["serie", "Serie TV"]].map(([k, l]) =>
        `<button class="segment ${consigliati.filtro === k ? "active" : ""}" data-cons="${k}">${l}</button>`).join("")}
    </div>
    <div id="cons-area" style="margin-top:14px;"></div>`;
  document.getElementById("agg-cons-btn").onclick = () => caricaConsigliati(true);
  document.querySelectorAll("[data-cons]").forEach(el => {
    el.onclick = () => {
      consigliati.filtro = el.dataset.cons;
      document.querySelectorAll("[data-cons]").forEach(b => b.classList.toggle("active", b === el));
      renderConsigliatiArea();
    };
  });
  if (!consigliati.pool || consigliati.firma !== firmaConsigliati()) caricaConsigliati(); else renderConsigliatiArea();
}

async function caricaConsigliati() {
  if (consigliati.loading) return;
  const visti = library.filter(i => i.stato === "completato");
  if (!visti.length) return;
  consigliati.loading = true; consigliati.error = "";
  consigliati.pool = null;
  renderConsigliatiArea();
  // Parto dai titoli più apprezzati e ne scelgo alcuni a caso, così ogni "Aggiorna" dà idee diverse
  const migliori = [...visti].sort((a, b) => (b.valutazione || 3) - (a.valutazione || 3)).slice(0, 15);
  const seeds = shuffle(migliori).slice(0, 8).map(i => ({ id: i.tmdbId, tipo: i.tipo, titolo: i.titolo }));
  const escludi = library.filter(i => i.stato !== "nessuno" || i.preferito).map(i => i.id);
  try {
    const data = await api("/api/consigliati", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ seeds, escludi }),
    });
    consigliati.pool = data.risultati || [];
    consigliati.firma = firmaConsigliati();
  } catch (e) {
    consigliati.error = "Non sono riuscito a calcolare i consigli. Riprova.";
  } finally {
    consigliati.loading = false;
    renderConsigliatiArea();
  }
}

function renderConsigliatiArea() {
  const area = document.getElementById("cons-area");
  if (!area) return;
  if (consigliati.loading) { area.innerHTML = `<p class="hint">Cerco titoli adatti a te…</p>`; return; }
  if (consigliati.error) { area.innerHTML = `<p class="error-text">${consigliati.error}</p>`; return; }
  const esclusi = new Set(library.filter(i => i.stato !== "nessuno" || i.preferito).map(i => i.id));
  const lista = (consigliati.pool || [])
    .filter(r => consigliati.filtro === "tutti" || r.tipo === consigliati.filtro)
    .filter(r => !esclusi.has(`${r.tipo}-${r.id}`))
    .slice(0, 20);
  if (!lista.length) {
    area.innerHTML = `<p class="hint">Nessun consiglio${consigliati.filtro !== "tutti" ? " in questa categoria" : ""} al momento. Prova "Aggiorna" o segna altri titoli come visti.</p>`;
    return;
  }
  area.innerHTML = `<div class="grid">${lista.map(r =>
    posterCardHtml(r, r.perche ? `<div class="poster-meta" style="margin-top:4px">Simile a: ${escapeHtml(r.perche)}</div>` : "")).join("")}</div>`;
  collegaApertura(area);
}

// ====== ELENCHI PERSONALIZZATI ======
function creaElenco(nome) {
  nome = String(nome || "").trim().slice(0, 40);
  if (!nome) return null;
  if (liste.some(l => l.nome.toLowerCase() === nome.toLowerCase())) {
    mostraToast("Esiste già un elenco con questo nome");
    return null;
  }
  const l = { id: "l" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), nome, items: [] };
  liste.push(l);
  salvaListe();
  return l;
}

function renderElenchi() {
  if (listaAperta) return renderElencoAperto();
  content.innerHTML = `
    <div class="search-row">
      <input id="nuovo-elenco-input" type="text" maxlength="40" placeholder="Nome del nuovo elenco (es. Da guardare con Anna)…" />
      <button id="crea-elenco-btn">Crea</button>
    </div>
    <div id="elenchi-area">
      ${liste.length ? liste.map(l => `
        <div class="elenco-card" data-elenco="${escapeHtml(l.id)}">
          <div class="elenco-thumbs">
            ${l.items.slice(0, 4).map(x => posterImg(x.poster, "", x.titolo)).join("") || ""}
          </div>
          <div style="min-width:0; flex:1">
            <div class="elenco-nome">${escapeHtml(l.nome)}</div>
            <div class="elenco-meta">${l.items.length} ${l.items.length === 1 ? "titolo" : "titoli"}</div>
          </div>
          <span style="color:var(--muted)">›</span>
        </div>`).join("") : `<p class="hint"><strong>Nessun elenco</strong><br/>Creane uno qui sopra, poi aggiungi i titoli dal loro dettaglio.</p>`}
    </div>`;
  const input = document.getElementById("nuovo-elenco-input");
  const crea = () => {
    const l = creaElenco(input.value);
    if (l) { mostraToast("Elenco creato"); renderElenchi(); }
  };
  document.getElementById("crea-elenco-btn").onclick = crea;
  input.addEventListener("keydown", e => { if (e.key === "Enter") crea(); });
  content.querySelectorAll("[data-elenco]").forEach(el => {
    el.onclick = () => { salvaScrollVista(); listaAperta = el.dataset.elenco; render(); };
  });
}

function renderElencoAperto() {
  const l = liste.find(x => x.id === listaAperta);
  if (!l) { listaAperta = null; return renderElenchi(); }
  content.innerHTML = `
    <div class="detail-header">
      <button class="back-btn" id="elenco-back">← Elenchi</button>
    </div>
    <h2 class="detail-title" style="margin-bottom:4px">${escapeHtml(l.nome)}</h2>
    <p class="sub-hint">${l.items.length} ${l.items.length === 1 ? "titolo" : "titoli"}</p>
    <div class="row-actions">
      <button class="segment" id="rinomina-elenco">Rinomina</button>
      <button class="segment danger" id="elimina-elenco">Elimina elenco</button>
    </div>
    ${l.items.length
      ? `<div class="grid">${l.items.map(x => `
          <div class="poster-card" data-open="${escapeHtml(x.tipo)}-${Number(x.tmdbId)}">
            ${posterImg(x.poster, "", x.titolo)}
            <button class="remove-chip" data-rimuovi="${escapeHtml(x.key)}" aria-label="Rimuovi dall'elenco">✕</button>
            <div class="poster-body">
              <div class="poster-title">${escapeHtml(x.titolo)}</div>
              <div class="poster-meta">${escapeHtml(x.anno || "")}</div>
            </div>
          </div>`).join("")}</div>`
      : `<p class="hint">Elenco vuoto. Apri un film o una serie e aggiungilo da "Elenchi personalizzati".</p>`}`;
  collegaApertura(content);
  document.getElementById("elenco-back").onclick = () => { listaAperta = null; render({ ripristina: true }); };
  document.getElementById("rinomina-elenco").onclick = () => {
    const nuovo = prompt("Nuovo nome dell'elenco:", l.nome);
    if (nuovo === null) return;
    const nome = nuovo.trim().slice(0, 40);
    if (!nome) return;
    if (liste.some(x => x.id !== l.id && x.nome.toLowerCase() === nome.toLowerCase())) { mostraToast("Esiste già un elenco con questo nome"); return; }
    l.nome = nome; salvaListe(); render();
  };
  document.getElementById("elimina-elenco").onclick = () => {
    if (!confirm(`Eliminare l'elenco "${l.nome}"? I titoli non verranno cancellati dalla tua libreria.`)) return;
    liste = liste.filter(x => x.id !== l.id);
    salvaListe(); listaAperta = null; render({ ripristina: true }); mostraToast("Elenco eliminato");
  };
  content.querySelectorAll("[data-rimuovi]").forEach(el => {
    el.onclick = ev => {
      ev.stopPropagation();
      l.items = l.items.filter(x => x.key !== el.dataset.rimuovi);
      salvaListe(); render();
    };
  });
}

// ====== DETTAGLIO ======
function renderDettaglio() {
  const b = det.bozza;
  const meta = [b.anno, b.genere].filter(Boolean);
  if (b.durata) meta.push(b.tipo === "film" ? `${b.durata} min` : `~${b.durata} min/episodio`);
  const trailerOk = b.trailer && /^https:\/\/www\.youtube\.com\//.test(b.trailer);
  const trailerUrl = trailerOk
    ? b.trailer
    : `https://www.youtube.com/results?search_query=${encodeURIComponent(`${b.titolo} ${b.anno || ""} trailer ufficiale`)}`;
  const trailerLabel = trailerOk ? "▶ Guarda il trailer" : "▶ Cerca il trailer su YouTube";

  content.innerHTML = `
    <div class="detail-header">
      <button class="back-btn" id="back-btn">← Indietro</button>
      ${det.originale ? `<button class="icon-btn delete-btn" id="delete-btn" style="font-size:14px">Elimina</button>` : ""}
    </div>
    <div class="detail-hero">
      ${posterImg(b.poster, "", b.titolo)}
      <div style="flex:1; min-width:0;">
        <h2 class="detail-title">${escapeHtml(b.titolo)}</h2>
        <p class="detail-meta">${escapeHtml(meta.join(" · ") || "—")}${b.voto ? " · ★ " + b.voto : ""}</p>
        <div class="hero-actions">
          <button class="heart-toggle" id="heart-btn" aria-label="Preferito">${b.preferito ? "♥" : "♡"}</button>
          <a class="trailer-btn" href="${escapeHtml(trailerUrl)}" target="_blank" rel="noopener noreferrer">${trailerLabel}</a>
        </div>
      </div>
    </div>
    ${b.overview ? `<p class="detail-overview">${escapeHtml(b.overview)}</p>` : ""}

    <label class="label">Stato</label>
    <div class="segment-row">
      ${[["watchlist", "Da vedere"], ["in_corso", "In corso"], ["completato", "Visto"]].map(([k, l]) =>
        `<button class="segment ${b.stato === k ? "active" : ""}" data-stato="${k}">${l}</button>`).join("")}
    </div>

    <label class="label">Valutazione</label>
    <div class="stars-row">
      ${[1, 2, 3, 4, 5].map(n => `<button class="star-btn ${n <= b.valutazione ? "filled" : ""}" data-star="${n}" aria-label="${n} stelle">★</button>`).join("")}
    </div>

    <label class="label">Nota</label>
    <textarea id="nota-area" maxlength="1000" placeholder="I tuoi pensieri su questo titolo…">${escapeHtml(b.nota || "")}</textarea>

    ${b.tipo === "serie" ? renderStagioniHtml(b) : ""}

    <label class="label">Elenchi personalizzati</label>
    <div class="chip-row">
      ${liste.map(l => `<button class="chip ${det.elenchiSel.includes(l.id) ? "active" : ""}" data-chip-elenco="${escapeHtml(l.id)}">${det.elenchiSel.includes(l.id) ? "✓ " : ""}${escapeHtml(l.nome)}</button>`).join("")}
      <button class="chip chip-new" id="nuovo-elenco-btn">＋ Nuovo elenco</button>
    </div>

    <div class="confirm-bar ${isDirty() ? "visible" : ""}" id="confirm-bar">
      <span class="confirm-text">Modifiche non salvate</span>
      <button class="segment" id="ripristina-btn">Rimuovi modifiche</button>
      <button class="segment active" id="conferma-btn">Conferma</button>
    </div>
  `;

  document.getElementById("back-btn").onclick = tornaIndietro;
  const del = document.getElementById("delete-btn");
  if (del) del.onclick = eliminaVoce;
  document.getElementById("heart-btn").onclick = () => { b.preferito = !b.preferito; render(); };

  document.querySelectorAll("[data-stato]").forEach(el => {
    el.onclick = () => {
      const k = el.dataset.stato;
      b.stato = b.stato === k ? "nessuno" : k;
      if (b.stato === "completato" && !b.dataCompletamento) b.dataCompletamento = oggi();
      render();
    };
  });
  document.querySelectorAll("[data-star]").forEach(el => {
    el.onclick = () => {
      const n = Number(el.dataset.star);
      b.valutazione = n === b.valutazione ? 0 : n;
      render();
    };
  });
  document.getElementById("nota-area").addEventListener("input", e => { b.nota = e.target.value; aggiornaBarra(); });

  document.querySelectorAll("[data-chip-elenco]").forEach(el => {
    el.onclick = () => {
      const id = el.dataset.chipElenco;
      det.elenchiSel = det.elenchiSel.includes(id) ? det.elenchiSel.filter(x => x !== id) : [...det.elenchiSel, id];
      render();
    };
  });
  document.getElementById("nuovo-elenco-btn").onclick = () => {
    const nome = prompt("Nome del nuovo elenco:");
    if (nome === null) return;
    const l = creaElenco(nome);
    if (l) { det.elenchiSel.push(l.id); render(); }
  };

  document.getElementById("ripristina-btn").onclick = ripristina;
  document.getElementById("conferma-btn").onclick = conferma;

  if (b.tipo === "serie") collegaEventiStagioni();
}

// ----- Stagioni ed episodi -----
function renderStagioniHtml(b) {
  if (!b.stagioni || !b.stagioni.length) {
    return `<label class="label">Stagioni ed episodi</label><p class="hint" style="padding:12px 0">Nessun dato sulle stagioni disponibile.</p>`;
  }
  const tuttiVisti = b.stagioni.every(s => s.episodi.every(e => e.visto));
  let html = `
    <div class="tutto-row">
      <label class="label" style="margin:0">Stagioni ed episodi</label>
      <button class="segment tutto-btn ${tuttiVisti ? "" : "active"}" id="visto-tutto-btn">${tuttiVisti ? "Togli visto a tutto" : "✓ Visto tutto"}</button>
    </div>`;
  b.stagioni.forEach((s, sIdx) => {
    const visti = s.episodi.filter(e => e.visto).length;
    const completa = visti === s.episodi.length;
    const aperta = !!det.aperte[sIdx];
    html += `
      <div class="season-block">
        <div class="season-header" data-toggle-season="${sIdx}">
          <div class="season-header-left">
            <span>${aperta ? "▾" : "▸"}</span>
            <span class="season-title">Stagione ${s.numero}</span>
          </div>
          <div class="season-header-left">
            <span class="season-count">${visti}/${s.episodi.length}</span>
            <button class="season-check ${completa ? "done" : ""}" data-season-check="${sIdx}" aria-label="Segna tutta la stagione">✓</button>
          </div>
        </div>
        ${aperta ? renderEpisodiHtml(s, sIdx) : ""}
      </div>`;
  });
  return html;
}

function renderEpisodiHtml(s, sIdx) {
  if (s.episodiCaricati) {
    return s.episodi.map((ep, eIdx) => `
      <div class="episode-row" data-ep="${sIdx}:${eIdx}">
        <span class="episode-check ${ep.visto ? "done" : ""}">${ep.visto ? "✓" : ep.numero}</span>
        <div>
          <div class="episode-title">${escapeHtml(ep.titolo || "Episodio " + ep.numero)}</div>
          ${ep.durata ? `<div class="episode-durata">${ep.durata} min</div>` : ""}
        </div>
      </div>`).join("");
  }
  if (det.caricandoStagione === sIdx) return `<p class="hint" style="padding:14px 0 6px">Carico titoli e durate degli episodi…</p>`;
  return `
    <div style="display:flex; flex-wrap:wrap; gap:6px; margin-top:10px;">
      ${s.episodi.map((ep, eIdx) => `
        <button class="episode-check" style="width:28px;height:28px;cursor:pointer;${ep.visto ? "background:var(--teal);color:#14121f;border-color:var(--teal);" : ""}" data-ep="${sIdx}:${eIdx}">${ep.visto ? "✓" : ep.numero}</button>`).join("")}
    </div>
    ${det.erroreStagione ? `<p class="error-text" style="margin-top:10px">${det.erroreStagione}</p>` : ""}
    <button class="segment" style="width:100%; margin-top:10px;" data-load-season="${sIdx}">${det.erroreStagione ? "Riprova" : "Mostra titoli ed episodi reali"}</button>`;
}

function collegaEventiStagioni() {
  const b = det.bozza;
  const tutto = document.getElementById("visto-tutto-btn");
  if (tutto) tutto.onclick = () => {
    const tuttiVisti = b.stagioni.every(s => s.episodi.every(e => e.visto));
    if (tuttiVisti) {
      b.stagioni.forEach(s => s.episodi.forEach(e => { e.visto = false; }));
    } else {
      b.stagioni.forEach(s => s.episodi.forEach(e => { e.visto = true; }));
      b.stato = "completato";
      if (!b.dataCompletamento) b.dataCompletamento = oggi();
    }
    render();
  };

  document.querySelectorAll("[data-toggle-season]").forEach(el => {
    el.onclick = () => {
      const sIdx = Number(el.dataset.toggleSeason);
      det.aperte[sIdx] = !det.aperte[sIdx];
      det.erroreStagione = "";
      render();
      if (det.aperte[sIdx]) caricaEpisodi(sIdx);
    };
  });
  document.querySelectorAll("[data-season-check]").forEach(el => {
    el.onclick = ev => {
      ev.stopPropagation();
      const s = b.stagioni[Number(el.dataset.seasonCheck)];
      const tuttiVisti = s.episodi.every(e => e.visto);
      s.episodi.forEach(e => { e.visto = !tuttiVisti; });
      render();
    };
  });
  document.querySelectorAll("[data-ep]").forEach(el => {
    el.onclick = ev => {
      ev.stopPropagation();
      const [sIdx, eIdx] = el.dataset.ep.split(":").map(Number);
      const e = b.stagioni[sIdx].episodi[eIdx];
      e.visto = !e.visto;
      render();
    };
  });
  document.querySelectorAll("[data-load-season]").forEach(el => {
    el.onclick = () => { det.erroreStagione = ""; caricaEpisodi(Number(el.dataset.loadSeason)); };
  });
}

async function caricaEpisodi(sIdx) {
  if (!det) return;
  const b = det.bozza;
  const s = b.stagioni[sIdx];
  if (!s || s.episodiCaricati || det.caricandoStagione === sIdx) return;
  det.caricandoStagione = sIdx;
  det.erroreStagione = "";
  render();
  let errore = "";
  try {
    const data = await api(`/api/tv/${b.tmdbId}/season/${s.numero}`);
    if (!det || det.bozza !== b) return;
    const attuale = b.stagioni[sIdx];
    const nuovi = (data.episodi || []).map(e => {
      const prec = attuale.episodi.find(x => x.numero === e.numero);
      return { numero: e.numero, titolo: e.titolo || null, durata: e.durata || null, visto: !!(prec && prec.visto) };
    });
    if (!nuovi.length) throw new Error("vuoto");
    b.stagioni[sIdx] = { ...attuale, episodi: nuovi, episodiCaricati: true, agg: Date.now() };
  } catch (e) {
    errore = "Non sono riuscito a recuperare gli episodi di questa stagione.";
  }
  if (det && det.bozza === b) {
    det.caricandoStagione = null;
    det.erroreStagione = errore;
    render();
  }
}

// ====== STATISTICHE ======
const DURATA_MEDIA_FILM_MIN = 110;
const DURATA_MEDIA_EPISODIO_MIN = 45;

function calcolaStats() {
  const completati = library.filter(i => i.stato === "completato");
  const film = completati.filter(i => i.tipo === "film").length;
  const serie = completati.filter(i => i.tipo === "serie").length;
  const minutiFilm = completati.filter(i => i.tipo === "film").reduce((a, i) => a + (i.durata || DURATA_MEDIA_FILM_MIN), 0);
  const minutiSerie = library.reduce((a, i) => {
    if (!i.stagioni) return a;
    return a + i.stagioni.reduce((x, s) => x + s.episodi.filter(e => e.visto).reduce((y, e) => y + (e.durata || i.durata || DURATA_MEDIA_EPISODIO_MIN), 0), 0);
  }, 0);
  const conVoto = completati.filter(i => i.valutazione > 0);
  return {
    film, serie, minutiFilm, minutiSerie,
    totale: completati.length,
    preferiti: library.filter(i => i.preferito).length,
    oreTotali: (minutiFilm + minutiSerie) / 60,
    media: conVoto.length ? conVoto.reduce((a, i) => a + i.valutazione, 0) / conVoto.length : 0,
  };
}

function formatOre(ore) {
  const h = Math.round(ore);
  return h < 24 ? `${h} h` : `${Math.floor(h / 24)}g ${h % 24}h`;
}

function formatDurata(minuti) {
  const h = Math.floor(minuti / 60);
  const m = Math.round(minuti % 60);
  if (h === 0) return `${m} min`;
  if (h < 24) return m ? `${h} h ${m} min` : `${h} h`;
  return `${Math.floor(h / 24)}g ${h % 24}h`;
}

// Grafico a torta in SVG: ogni "fetta" è { etichetta, valore, colore }
function tortaSvg(fette, descrizione) {
  const attive = fette.filter(f => f.valore > 0);
  const tot = attive.reduce((a, f) => a + f.valore, 0);
  if (!tot) return "";
  const cx = 80, cy = 80, r = 72;
  let corpo = "";
  if (attive.length === 1) {
    corpo = `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${attive[0].colore}"></circle>`;
  } else {
    let ang = -Math.PI / 2;
    attive.forEach(f => {
      const a = (f.valore / tot) * 2 * Math.PI;
      const x1 = cx + r * Math.cos(ang), y1 = cy + r * Math.sin(ang);
      ang += a;
      const x2 = cx + r * Math.cos(ang), y2 = cy + r * Math.sin(ang);
      corpo += `<path d="M ${cx} ${cy} L ${x1.toFixed(2)} ${y1.toFixed(2)} A ${r} ${r} 0 ${a > Math.PI ? 1 : 0} 1 ${x2.toFixed(2)} ${y2.toFixed(2)} Z" fill="${f.colore}" stroke="#14121f" stroke-width="2"></path>`;
    });
  }
  return `<svg viewBox="0 0 160 160" width="160" height="160" role="img" aria-label="${escapeHtml(descrizione)}">${corpo}</svg>`;
}

function renderStats() {
  const s = calcolaStats();
  const fette = [
    { etichetta: "Film", valore: s.minutiFilm, colore: "#e8b23d" },
    { etichetta: "Serie TV", valore: s.minutiSerie, colore: "#4f9b8a" },
  ];
  const totMin = s.minutiFilm + s.minutiSerie;
  const descr = `Ore guardate: ${fette.map(f => `${f.etichetta} ${formatDurata(f.valore)}`).join(", ")}`;
  const torta = totMin > 0
    ? `<div class="pie-wrap">
        ${tortaSvg(fette, descr)}
        <div class="pie-legend">
          ${fette.map(f => `
            <div class="pie-row">
              <span class="pie-dot" style="background:${f.colore}"></span>
              <span class="pie-label">${f.etichetta}</span>
              <span class="pie-val">${formatDurata(f.valore)} · ${Math.round((f.valore / totMin) * 100)}%</span>
            </div>`).join("")}
        </div>
      </div>`
    : `<p class="sub-hint" style="margin:8px 0 0">Segna qualche titolo come visto (o qualche episodio) per vedere il grafico.</p>`;

  content.innerHTML = `
    <div class="stat-grid">
      <div class="stat-card"><span class="stat-value">${s.totale}</span><p class="stat-label">Titoli completati</p></div>
      <div class="stat-card"><span class="stat-value">${s.film}</span><p class="stat-label">Film visti</p></div>
      <div class="stat-card"><span class="stat-value">${s.serie}</span><p class="stat-label">Serie viste</p></div>
      <div class="stat-card"><span class="stat-value">${s.preferiti}</span><p class="stat-label">Preferiti</p></div>
    </div>
    <div class="stat-wide">
      <p class="stat-label">Tempo guardato (stima)</p>
      <span class="stat-value" style="color:var(--gold)">${formatOre(s.oreTotali)}</span>
    </div>
    <div class="stat-wide">
      <p class="stat-label">Ore guardate: film e serie TV (stima)</p>
      ${torta}
    </div>
    <div class="stat-wide">
      <p class="stat-label">Valutazione media</p>
      ${stelle(Math.round(s.media), 20)}
    </div>
    <div class="danger-zone">
      <p class="label" style="margin-top:0">Zona dati</p>
      <button class="danger-btn" id="reset-btn">Cancella tutti i dati salvati</button>
    </div>`;
  document.getElementById("reset-btn").onclick = () => {
    if (confirm("Sicuro? Verranno rimossi titoli visti, da vedere, preferiti, note ed elenchi personalizzati.")) {
      library = []; liste = [];
      persist(); salvaListe();
      render();
      mostraToast("Dati cancellati");
    }
  };
}

// ====== Aggiornamento dei dati TMDB salvati ======
// All'apertura riscarichiamo (poche alla volta) i titoli con dati più vecchi di 45 giorni.
// Le tue scelte (stato, voto, note, episodi visti, elenchi) non vengono toccate.
async function aggiornaDatiVecchi() {
  const soglia = Date.now() - GIORNI_AGGIORNAMENTO * MS_GIORNO;
  const eta = new Map(); // chiave titolo -> data dei dati (0 = mai aggiornati)
  const segna = (key, agg) => eta.set(key, Math.min(eta.has(key) ? eta.get(key) : Infinity, agg || 0));
  library.forEach(i => { if (!i.agg || i.agg < soglia) segna(i.id, i.agg); });
  liste.forEach(l => l.items.forEach(x => { if (!x.agg || x.agg < soglia) segna(x.key, x.agg); }));
  const chiavi = [...eta.entries()].sort((a, b) => a[1] - b[1]).slice(0, 12).map(e => e[0]);

  for (const key of chiavi) {
    const [tipo, id] = key.split("-");
    if (!/^\d+$/.test(id || "") || (tipo !== "film" && tipo !== "serie")) continue;
    try {
      const d = await api(tipo === "serie" ? `/api/tv/${id}` : `/api/movie/${id}`);
      const voce = library.find(i => i.id === key);
      if (voce) applicaDatiApi(voce, d);
      liste.forEach(l => l.items.forEach(x => {
        if (x.key === key) { x.titolo = d.titolo || x.titolo; x.anno = d.anno || x.anno; x.poster = d.poster || x.poster; x.agg = Date.now(); }
      }));
    } catch (e) { /* riproveremo alla prossima apertura */ }
    await new Promise(r => setTimeout(r, 500));
  }
  if (chiavi.length) { persist(); salvaListe(); }
}

// ====== Avvio ======
render();
setTimeout(aggiornaDatiVecchi, 2500);

// Logo TMDB: se tra i file del sito c'è "tmdb-logo.svg" (o .png), compare accanto ai crediti
(function caricaLogoTmdb() {
  const box = document.getElementById("tmdb-logo-box");
  if (!box) return;
  const prova = nomi => {
    if (!nomi.length) return;
    const img = new Image();
    img.alt = "TMDB";
    img.className = "tmdb-logo";
    img.onload = () => box.appendChild(img);
    img.onerror = () => prova(nomi.slice(1));
    img.src = nomi[0];
  };
  prova(["/tmdb-logo.svg", "/tmdb-logo.png"]);
})();
