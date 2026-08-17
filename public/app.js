// ====== Stato e persistenza locale (nel browser, sul tuo dispositivo) ======
const STORAGE_KEY = "trackfs:library";

function caricaLibreria() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch (e) {
    return [];
  }
}

function salvaLibreria(lib) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(lib));
}

let library = caricaLibreria();
let tab = "home";
let selectedId = null;
let searchResults = null;
let searchLoading = false;
let searchError = "";
let loadingStagione = null;
let erroreStagione = "";

const content = document.getElementById("content");

// ====== Utility ======
function trovaInLibreria(tmdbId, tipo) {
  return library.find(i => i.tmdbId === tmdbId && i.tipo === tipo) || null;
}

function persist() {
  salvaLibreria(library);
}

function posterImg(url, cssClass, iniziale) {
  if (url) return `<img src="${url}" class="${cssClass || ''}" alt="" />`;
  return `<div class="poster-placeholder ${cssClass || ''}">${(iniziale || "?").charAt(0).toUpperCase()}</div>`;
}

function stelle(valutazione, size) {
  let html = '<div class="stars-row">';
  for (let n = 1; n <= 5; n++) {
    html += `<span style="font-size:${size || 16}px;color:${n <= valutazione ? 'var(--rose)' : 'var(--line)'}">★</span>`;
  }
  html += "</div>";
  return html;
}

// ====== Chiamate al nostro backend ======
async function apiHome() {
  const res = await fetch(`/api/home`);
  if (!res.ok) throw new Error("Home non disponibile");
  return res.json();
}
async function apiMustDelMese() {
  const res = await fetch(`/api/must-del-mese`);
  if (!res.ok) throw new Error("Must del mese non disponibile");
  return res.json();
}
async function apiIndeciso() {
  const res = await fetch(`/api/indeciso`);
  if (!res.ok) throw new Error("Indeciso non disponibile");
  return res.json();
}
async function apiSearch(q) {
  const res = await fetch(`/api/search?q=${encodeURIComponent(q)}`);
  if (!res.ok) throw new Error("Ricerca non riuscita");
  return res.json();
}
async function apiMovie(id) {
  const res = await fetch(`/api/movie/${id}`);
  if (!res.ok) throw new Error("Dettaglio non trovato");
  return res.json();
}
async function apiTv(id) {
  const res = await fetch(`/api/tv/${id}`);
  if (!res.ok) throw new Error("Dettaglio non trovato");
  return res.json();
}
async function apiStagione(id, numero) {
  const res = await fetch(`/api/tv/${id}/season/${numero}`);
  if (!res.ok) throw new Error("Stagione non trovata");
  return res.json();
}

// ====== Azioni sulla libreria ======
function creaVoceLibreria(dettaglio) {
  return {
    id: `${dettaglio.tipo}-${dettaglio.id}`,
    tmdbId: dettaglio.id,
    tipo: dettaglio.tipo,
    titolo: dettaglio.titolo,
    anno: dettaglio.anno,
    genere: dettaglio.genere || "",
    durata: dettaglio.durata || null,
    poster: dettaglio.poster || null,
    voto: dettaglio.voto || null,
    stato: "nessuno",
    preferito: false,
    valutazione: 0,
    nota: "",
    dataAggiunta: new Date().toISOString().slice(0, 10),
    dataCompletamento: null,
    stagioni: dettaglio.tipo === "serie"
      ? (dettaglio.stagioni || []).map(s => ({
          numero: s.numero,
          episodiCaricati: false,
          episodi: Array.from({ length: s.episodi }, (_, i) => ({ numero: i + 1, titolo: null, durata: null, visto: false })),
        }))
      : [],
  };
}

function upsert(dettaglio, patch) {
  let voce = trovaInLibreria(dettaglio.id, dettaglio.tipo);
  if (!voce) {
    voce = creaVoceLibreria(dettaglio);
    library.push(voce);
  }
  Object.assign(voce, patch);
  persist();
  return voce;
}

function isVuota(item) {
  const nessunEpisodio = !item.stagioni || item.stagioni.every(s => s.episodi.every(e => !e.visto));
  return item.stato === "nessuno" && !item.preferito && !item.nota && item.valutazione === 0 && nessunEpisodio;
}

function ripulisciVuoti() {
  library = library.filter(i => !isVuota(i));
  persist();
}

// ====== Rendering per tab ======
function render() {
  if (selectedId) {
    renderDettaglio();
    return;
  }
  document.querySelectorAll(".tab-btn").forEach(b => b.classList.toggle("active", b.dataset.tab === tab));

  if (tab === "home") renderHome();
  else if (tab === "cerca") renderCerca();
  else if (tab === "diario") renderLista(i => i.stato === "completato" || i.stato === "in_corso", "Il sipario è ancora chiuso", "Segna un film o una serie come vista dalla ricerca.");
  else if (tab === "watchlist") renderLista(i => i.stato === "watchlist", "Lista vuota", "Aggiungi un titolo dalla ricerca.");
  else if (tab === "preferiti") renderLista(i => i.preferito, "Nessun preferito", "Segna con il cuore i titoli che ami di più.");
  else if (tab === "stats") renderStats();
}

let homeItems = null;
let homeLoading = false;
let homeError = "";
let mustItems = null;
let mustLoading = false;
let mustError = "";
let indecisoItem = null;
let indecisoLoading = false;
let indecisoError = "";

async function renderHome() {
  content.innerHTML = `
    <div class="section-header"><span>🔥</span><span class="section-title">Must del momento</span></div>
    <div id="must-area"></div>

    <div class="section-header" style="margin-top:22px;"><span>🎲</span><span class="section-title">Indeciso?</span></div>
    <div id="indeciso-area"></div>

    <div class="section-header" style="margin-top:22px; justify-content:space-between;">
      <div style="display:flex; align-items:center; gap:6px;"><span>✨</span><span class="section-title">da vedere</span></div>
      <button class="segment" id="refresh-home-btn" style="flex:none; padding:6px 12px; font-size:11.5px;">🔀 Aggiorna</button>
    </div>
    <div id="home-area"></div>
  `;
  document.getElementById("refresh-home-btn").onclick = () => caricaHome(true);

  if (mustItems) renderMustArea(); else caricaMust();
  renderIndecisoArea();
  if (!indecisoItem) caricaIndeciso();
  if (homeItems && !homeLoading) renderHomeArea(); else caricaHome();
}

// --- Must del mese ---
async function caricaMust() {
  mustLoading = true;
  mustError = "";
  renderMustArea();
  try {
    const data = await apiMustDelMese();
    mustItems = data.risultati || [];
  } catch (e) {
    mustError = "Non sono riuscito a caricare i titoli di tendenza.";
  } finally {
    mustLoading = false;
    renderMustArea();
  }
}

function renderMustArea() {
  const area = document.getElementById("must-area");
  if (!area) return;
  if (mustLoading && !mustItems) { area.innerHTML = `<p class="hint">Carico i titoli di tendenza…</p>`; return; }
  if (mustError) { area.innerHTML = `<p class="error-text">${mustError}</p>`; return; }
  if (!mustItems || mustItems.length === 0) { area.innerHTML = `<p class="hint">Nessun dato disponibile.</p>`; return; }
  area.innerHTML = `<div class="grid">${mustItems.map(posterCardHtml).join("")}</div>`;
  collegaAperturaGrid(area);
}

// --- Indeciso? ---
async function caricaIndeciso() {
  indecisoLoading = true;
  indecisoError = "";
  renderIndecisoArea();
  try {
    indecisoItem = await apiIndeciso();
  } catch (e) {
    indecisoError = "Non sono riuscito a scegliere un titolo. Riprova.";
  } finally {
    indecisoLoading = false;
    renderIndecisoArea();
  }
}

function renderIndecisoArea() {
  const area = document.getElementById("indeciso-area");
  if (!area) return;
  if (indecisoLoading) {
    area.innerHTML = `<p class="hint">Sto scegliendo per te…</p>`;
    return;
  }
  if (indecisoError) {
    area.innerHTML = `<p class="error-text">${indecisoError}</p><button class="segment" id="indeciso-retry">Riprova</button>`;
    const retry = document.getElementById("indeciso-retry");
    if (retry) retry.onclick = caricaIndeciso;
    return;
  }
  if (!indecisoItem) return;
  const it = indecisoItem;
  area.innerHTML = `
    <div class="indeciso-card">
      ${posterImg(it.poster, "indeciso-poster", it.titolo)}
      <div class="indeciso-info">
        <div class="detail-title" style="font-size:16px; margin-bottom:4px;">${escapeHtml(it.titolo)}</div>
        <div class="poster-meta">${[it.anno, it.tipo === "film" ? "Film" : "Serie", it.voto ? "★ " + it.voto : ""].filter(Boolean).join(" · ")}</div>
        ${it.overview ? `<p class="detail-overview" style="max-height:60px; margin-top:6px;">${escapeHtml(it.overview)}</p>` : ""}
        <div style="display:flex; gap:8px; margin-top:10px;">
          <button class="segment active" id="indeciso-apri" style="flex:none;">Apri</button>
          <button class="segment" id="indeciso-shuffle" style="flex:none;">🎲 Un altro</button>
        </div>
      </div>
    </div>
  `;
  document.getElementById("indeciso-apri").onclick = () => apriDettaglioTmdb(it.tipo, it.id);
  document.getElementById("indeciso-shuffle").onclick = caricaIndeciso;
}

// --- Popolari ora (sezione già esistente) ---
function posterCardHtml(r) {
  return `
    <div class="poster-card" data-open="${r.tipo}-${r.id}">
      ${posterImg(r.poster, "", r.titolo)}
      <div class="poster-body">
        <div class="poster-title">${escapeHtml(r.titolo)}</div>
        <div class="poster-meta">${[r.anno, r.voto ? "★ " + r.voto : ""].filter(Boolean).join(" · ")}</div>
      </div>
    </div>
  `;
}

function collegaAperturaGrid(area) {
  area.querySelectorAll("[data-open]").forEach(el => {
    el.onclick = () => {
      const [tipo, id] = el.dataset.open.split("-");
      apriDettaglioTmdb(tipo, id);
    };
  });
}

async function caricaHome(forza) {
  if (homeLoading) return;
  homeLoading = true;
  homeError = "";
  if (forza) homeItems = null;
  renderHomeArea();
  try {
    const data = await apiHome();
    homeItems = data.risultati || [];
  } catch (e) {
    homeError = "Non sono riuscito a caricare i titoli in evidenza. Controlla la connessione a TMDB.";
  } finally {
    homeLoading = false;
    renderHomeArea();
  }
}

function renderHomeArea() {
  const area = document.getElementById("home-area");
  if (!area) return;
  if (homeLoading && !homeItems) {
    area.innerHTML = `<p class="hint">Carico titoli in evidenza…</p>`;
    return;
  }
  if (homeError) {
    area.innerHTML = `<p class="error-text">${homeError}</p>`;
    return;
  }
  if (!homeItems || homeItems.length === 0) {
    area.innerHTML = `<p class="hint">Nessun titolo disponibile al momento.</p>`;
    return;
  }
  area.innerHTML = `<div class="grid">${homeItems.map(posterCardHtml).join("")}</div>`;
  collegaAperturaGrid(area);
}

function renderCerca() {
  content.innerHTML = `
    <div class="search-row">
      <input id="search-input" type="text" placeholder="Cerca un film o una serie…" value="${searchQueryVal || ""}" />
      <button id="search-btn">Cerca</button>
    </div>
    <div id="search-area"></div>
  `;
  document.getElementById("search-btn").onclick = eseguiRicerca;
  document.getElementById("search-input").addEventListener("keydown", e => { if (e.key === "Enter") eseguiRicerca(); });
  renderRisultatiRicerca();
}

let searchQueryVal = "";

async function eseguiRicerca() {
  const input = document.getElementById("search-input");
  searchQueryVal = input.value.trim();
  if (!searchQueryVal) return;
  searchLoading = true;
  searchError = "";
  searchResults = null;
  renderRisultatiRicerca();
  try {
    const data = await apiSearch(searchQueryVal);
    searchResults = data.risultati || [];
  } catch (e) {
    searchError = "Ricerca non riuscita. Controlla che il server sia collegato a TMDB.";
  } finally {
    searchLoading = false;
    renderRisultatiRicerca();
  }
}

function renderRisultatiRicerca() {
  const area = document.getElementById("search-area");
  if (!area) return;
  if (searchLoading) {
    area.innerHTML = `<p class="hint">Sto cercando…</p>`;
    return;
  }
  if (searchError) {
    area.innerHTML = `<p class="error-text">${searchError}</p>`;
    return;
  }
  if (!searchResults) {
    area.innerHTML = `<p class="hint">Cerca un titolo reale: i risultati arrivano direttamente da TMDB.</p>`;
    return;
  }
  if (searchResults.length === 0) {
    area.innerHTML = `<p class="hint">Nessun risultato.</p>`;
    return;
  }
  area.innerHTML = `<div class="grid">${searchResults.map(r => `
    <div class="poster-card" data-open="${r.tipo}-${r.id}">
      ${posterImg(r.poster, "", r.titolo)}
      <div class="poster-body">
        <div class="poster-title">${escapeHtml(r.titolo)}</div>
        <div class="poster-meta">${[r.anno, r.voto ? "★ " + r.voto : ""].filter(Boolean).join(" · ")}</div>
      </div>
    </div>
  `).join("")}</div>`;
  area.querySelectorAll("[data-open]").forEach(el => {
    el.onclick = () => {
      const [tipo, id] = el.dataset.open.split("-");
      apriDettaglioTmdb(tipo, id);
    };
  });
}

function renderLista(filtro, titoloVuoto, bodyVuoto) {
  const items = library.filter(filtro).sort((a, b) => (b.dataCompletamento || b.dataAggiunta).localeCompare(a.dataCompletamento || a.dataAggiunta));
  if (items.length === 0) {
    content.innerHTML = `<p class="hint"><strong>${titoloVuoto}</strong><br/>${bodyVuoto}</p>`;
    return;
  }
  content.innerHTML = items.map(i => `
    <div class="stub-row" data-select="${i.id}">
      ${posterImg(i.poster, "", i.titolo)}
      <div class="stub-info">
        <div class="stub-title">${escapeHtml(i.titolo)}</div>
        <div class="stub-meta">${[i.anno, i.genere].filter(Boolean).join(" · ")}</div>
        ${i.stato === "completato" ? `<div class="stub-stars">${stelle(i.valutazione, 13)}</div>` : ""}
        ${i.preferito ? `<div class="stub-meta">♥ preferito</div>` : ""}
      </div>
    </div>
  `).join("");
  content.querySelectorAll("[data-select]").forEach(el => {
    el.onclick = () => { selectedId = el.dataset.select; render(); };
  });
}

async function apriDettaglioTmdb(tipo, tmdbId) {
  const esistente = trovaInLibreria(Number(tmdbId), tipo);
  if (esistente) {
    selectedId = esistente.id;
    render();
    return;
  }
  content.innerHTML = `<p class="hint">Carico i dettagli…</p>`;
  try {
    const dettaglio = tipo === "serie" ? await apiTv(tmdbId) : await apiMovie(tmdbId);
    const voce = creaVoceLibreria(dettaglio);
    library.push(voce);
    selectedId = voce.id;
    render();
  } catch (e) {
    content.innerHTML = `<p class="error-text">Non sono riuscito a caricare i dettagli. Riprova.</p>`;
  }
}

function itemSelezionato() {
  return library.find(i => i.id === selectedId) || null;
}

function aggiornaSelezionato(patch) {
  const item = itemSelezionato();
  if (!item) return;
  Object.assign(item, patch);
  persist();
  render();
}

function tornaIndietro() {
  ripulisciVuoti();
  selectedId = null;
  erroreStagione = "";
  loadingStagione = null;
  render();
}

function eliminaSelezionato() {
  library = library.filter(i => i.id !== selectedId);
  persist();
  tornaIndietro();
}

let stagioniEspanse = {};

function renderDettaglio() {
  const item = itemSelezionato();
  if (!item) { selectedId = null; render(); return; }

  const metaParts = [item.anno, item.genere].filter(Boolean);
  if (item.durata) metaParts.push(item.tipo === "film" ? `${item.durata} min` : `~${item.durata} min/episodio`);

  content.innerHTML = `
    <div class="detail-header">
      <button class="back-btn" id="back-btn">← Indietro</button>
      <button class="icon-btn delete-btn" id="delete-btn">Elimina</button>
    </div>
    <div class="detail-hero">
      ${posterImg(item.poster, "", item.titolo)}
      <div style="flex:1; min-width:0;">
        <h2 class="detail-title">${escapeHtml(item.titolo)}</h2>
        <p class="detail-meta">${metaParts.join(" · ") || "—"}${item.voto ? " · ★ " + item.voto : ""}</p>
        <button class="heart-toggle" id="heart-btn">${item.preferito ? "♥" : "♡"}</button>
      </div>
    </div>
    ${item.overview ? `<p class="detail-overview">${escapeHtml(item.overview)}</p>` : ""}

    <label class="label">Stato</label>
    <div class="segment-row" id="stato-row">
      ${[["watchlist", "Da vedere"], ["in_corso", "In corso"], ["completato", "Visto"]].map(([k, l]) =>
        `<button class="segment ${item.stato === k ? "active" : ""}" data-stato="${k}">${l}</button>`
      ).join("")}
    </div>

    <label class="label">Valutazione</label>
    <div class="stars-row" id="rating-row">
      ${[1,2,3,4,5].map(n => `<button class="star-btn ${n <= item.valutazione ? "filled" : ""}" data-star="${n}">★</button>`).join("")}
    </div>

    <label class="label">Nota</label>
    <textarea id="nota-area" placeholder="I tuoi pensieri su questo titolo…">${escapeHtml(item.nota || "")}</textarea>

    ${item.tipo === "serie" ? renderStagioniHtml(item) : ""}
  `;

  document.getElementById("back-btn").onclick = tornaIndietro;
  document.getElementById("delete-btn").onclick = eliminaSelezionato;
  document.getElementById("heart-btn").onclick = () => aggiornaSelezionato({ preferito: !item.preferito });
  document.querySelectorAll("[data-stato]").forEach(el => {
    el.onclick = () => {
      const stato = el.dataset.stato;
      const patch = { stato };
      if (stato === "completato" && !item.dataCompletamento) patch.dataCompletamento = new Date().toISOString().slice(0, 10);
      aggiornaSelezionato(patch);
    };
  });
  document.querySelectorAll("[data-star]").forEach(el => {
    el.onclick = () => {
      const n = Number(el.dataset.star);
      aggiornaSelezionato({ valutazione: n === item.valutazione ? 0 : n });
    };
  });
  document.getElementById("nota-area").addEventListener("change", e => aggiornaSelezionato({ nota: e.target.value }));

  if (item.tipo === "serie") collegaEventiStagioni(item);
}

function renderStagioniHtml(item) {
  if (!item.stagioni || item.stagioni.length === 0) {
    return `<label class="label">Stagioni ed episodi</label><p class="hint">Nessun dato sulle stagioni disponibile.</p>`;
  }
  let html = `<label class="label">Stagioni ed episodi</label>`;
  if (erroreStagione) html += `<p class="error-text">${erroreStagione}</p>`;

  item.stagioni.forEach((s, sIdx) => {
    const visti = s.episodi.filter(e => e.visto).length;
    const tuttiVisti = visti === s.episodi.length;
    const aperta = !!stagioniEspanse[sIdx];
    html += `
      <div class="season-block">
        <div class="season-header" data-toggle-season="${sIdx}">
          <div class="season-header-left">
            <span>${aperta ? "▾" : "▸"}</span>
            <span class="season-title">Stagione ${s.numero}</span>
          </div>
          <div class="season-header-left">
            <span class="season-count">${visti}/${s.episodi.length}</span>
            <button class="season-check ${tuttiVisti ? "done" : ""}" data-season-check="${sIdx}">✓</button>
          </div>
        </div>
        ${aperta ? renderEpisodiHtml(s, sIdx) : ""}
      </div>
    `;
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
      </div>
    `).join("");
  }
  const isLoading = loadingStagione === sIdx;
  return `
    <div style="display:flex; flex-wrap:wrap; gap:6px; margin-top:10px;">
      ${s.episodi.map((ep, eIdx) => `
        <button class="episode-check" style="width:28px;height:28px;border-radius:6px;${ep.visto ? "background:var(--teal);color:#14121f;border-color:var(--teal);" : ""}" data-ep="${sIdx}:${eIdx}">${ep.visto ? "✓" : ep.numero}</button>
      `).join("")}
    </div>
    <div class="loading-text" style="margin-top:10px;">
      <button class="segment" style="width:100%;${isLoading ? "opacity:0.6;" : ""}" data-load-season="${sIdx}" ${isLoading ? "disabled" : ""}>
        ${isLoading ? "Recupero titoli reali…" : "Mostra titoli ed episodi reali"}
      </button>
    </div>
  `;
}

function collegaEventiStagioni(item) {
  document.querySelectorAll("[data-toggle-season]").forEach(el => {
    el.onclick = () => {
      const sIdx = Number(el.dataset.toggleSeason);
      stagioniEspanse[sIdx] = !stagioniEspanse[sIdx];
      render();
    };
  });
  document.querySelectorAll("[data-season-check]").forEach(el => {
    el.onclick = (ev) => {
      ev.stopPropagation();
      const sIdx = Number(el.dataset.seasonCheck);
      const s = item.stagioni[sIdx];
      const tuttiVisti = s.episodi.every(e => e.visto);
      s.episodi.forEach(e => e.visto = !tuttiVisti);
      persist();
      render();
    };
  });
  document.querySelectorAll("[data-ep]").forEach(el => {
    el.onclick = (ev) => {
      ev.stopPropagation();
      const [sIdx, eIdx] = el.dataset.ep.split(":").map(Number);
      item.stagioni[sIdx].episodi[eIdx].visto = !item.stagioni[sIdx].episodi[eIdx].visto;
      persist();
      render();
    };
  });
  document.querySelectorAll("[data-load-season]").forEach(el => {
    el.onclick = async () => {
      const sIdx = Number(el.dataset.loadSeason);
      await caricaEpisodiReali(item, sIdx);
    };
  });
}

async function caricaEpisodiReali(item, sIdx) {
  loadingStagione = sIdx;
  erroreStagione = "";
  render();
  try {
    const s = item.stagioni[sIdx];
    const data = await apiStagione(item.tmdbId, s.numero);
    const nuovi = (data.episodi || []).map(e => {
      const esistente = s.episodi.find(x => x.numero === e.numero);
      return { numero: e.numero, titolo: e.titolo || null, durata: e.durata || null, visto: esistente ? esistente.visto : false };
    });
    if (nuovi.length === 0) throw new Error("vuoto");
    item.stagioni[sIdx] = { ...s, episodi: nuovi, episodiCaricati: true };
    persist();
  } catch (e) {
    erroreStagione = "Non sono riuscito a recuperare gli episodi reali di questa stagione. Riprova.";
  } finally {
    loadingStagione = null;
    render();
  }
}

// ====== Statistiche ======
const DURATA_MEDIA_FILM_MIN = 110;
const DURATA_MEDIA_EPISODIO_MIN = 45;

function calcolaStats() {
  const completati = library.filter(i => i.stato === "completato");
  const film = completati.filter(i => i.tipo === "film").length;
  const serie = completati.filter(i => i.tipo === "serie").length;
  const episodiVisti = library.reduce((a, i) => a + (i.stagioni || []).reduce((x, s) => x + s.episodi.filter(e => e.visto).length, 0), 0);
  const conVoto = completati.filter(i => i.valutazione > 0);
  const media = conVoto.length ? conVoto.reduce((a, i) => a + i.valutazione, 0) / conVoto.length : 0;
  const minutiFilm = completati.filter(i => i.tipo === "film").reduce((a, i) => a + (i.durata || DURATA_MEDIA_FILM_MIN), 0);
  const minutiEpisodi = library.reduce((a, i) => {
    if (!i.stagioni) return a;
    return a + i.stagioni.reduce((x, s) => x + s.episodi.filter(e => e.visto).reduce((y, e) => y + (e.durata || i.durata || DURATA_MEDIA_EPISODIO_MIN), 0), 0);
  }, 0);
  const oreTotali = (minutiFilm + minutiEpisodi) / 60;
  const preferiti = library.filter(i => i.preferito).length;
  return { film, serie, episodiVisti, media, oreTotali, preferiti, totale: completati.length };
}

function formatOre(ore) {
  const h = Math.round(ore);
  if (h < 24) return `${h} h`;
  return `${Math.floor(h / 24)}g ${h % 24}h`;
}

function renderStats() {
  const s = calcolaStats();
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
      <p class="stat-label">Valutazione media</p>
      ${stelle(Math.round(s.media), 20)}
    </div>
    <div class="danger-zone">
      <p class="label" style="margin-top:0">Zona dati</p>
      <button class="danger-btn" id="reset-btn">Cancella tutti i dati salvati</button>
    </div>
  `;
  document.getElementById("reset-btn").onclick = () => {
    if (confirm("Sicuro? Verranno rimossi diario, watchlist, preferiti e note.")) {
      library = [];
      persist();
      render();
    }
  };
}

function escapeHtml(str) {
  const div = document.createElement("div");
  div.textContent = str || "";
  return div.innerHTML;
}

// ====== Avvio ======
document.querySelectorAll(".tab-btn").forEach(btn => {
  btn.addEventListener("click", () => {
    tab = btn.dataset.tab;
    selectedId = null;
    render();
  });
});

render();
