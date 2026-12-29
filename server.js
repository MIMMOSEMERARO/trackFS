require("dotenv").config();
const express = require("express");
const path = require("path");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");

const app = express();
const PORT = process.env.PORT || 3000;
const TMDB_TOKEN = process.env.TMDB_READ_TOKEN;
const TMDB_BASE = process.env.TMDB_BASE_URL || "https://api.themoviedb.org/3";

if (!TMDB_TOKEN || TMDB_TOKEN === "incolla_qui_il_tuo_token") {
  console.warn("\n⚠️  ATTENZIONE: non hai ancora impostato TMDB_READ_TOKEN nel file .env");
  console.warn("   Le richieste a TMDB falliranno finché non lo imposti.\n");
}

// Render (e simili) mettono uno o più "proxy" davanti all'app: senza questa riga tutti i visitatori
// sembrerebbero avere lo stesso indirizzo IP e condividerebbero lo stesso limite di richieste.
// Ci fidiamo solo degli indirizzi interni (rete privata) e prendiamo il primo indirizzo pubblico
// della catena: così funziona qualunque sia il numero di passaggi interni e un visitatore
// non può falsificare il proprio IP scrivendo un'intestazione X-Forwarded-For.
app.set("trust proxy", "loopback, linklocal, uniquelocal");

// Segnalazione (solo nei log del server, senza scrivere indirizzi): se dietro al proxy vediamo ancora
// un indirizzo interno, il limite di richieste sarebbe condiviso da tutti e va rivisto.
let avvisoIpInterno = false;
app.use((req, res, next) => {
  if (!avvisoIpInterno && req.headers["x-forwarded-for"] &&
      /^(::ffff:)?(10\.|127\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)|^(::1|f[cd])/i.test(req.ip || "")) {
    avvisoIpInterno = true;
    console.warn("⚠️  Gli indirizzi dei visitatori risultano interni: controlla la configurazione 'trust proxy'.");
  }
  next();
});

// --- Protezioni di base ---
app.use(helmet({
  contentSecurityPolicy: {
    useDefaults: true,
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'"],
      styleSrc: ["'self'", "'unsafe-inline'"],
      fontSrc: ["'self'"],
      imgSrc: ["'self'", "data:", "https://image.tmdb.org"],
      connectSrc: ["'self'"],
      objectSrc: ["'none'"],
      frameAncestors: ["'self'"],
      upgradeInsecureRequests: null,
    },
  },
}));

// Limite di richieste per visitatore, per proteggere le tue risorse e la quota TMDB da abusi.
const limiterApi = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: Math.min(Math.max(parseInt(process.env.RATE_LIMIT_MAX, 10) || 300, 1), 5000),
  standardHeaders: true,
  legacyHeaders: false,
  message: { errore: "Troppe richieste, riprova tra qualche minuto." },
});
app.use("/api/", limiterApi);

app.use(express.json({ limit: "50kb" }));
app.use(express.static(path.join(__dirname, "public")));

// --- Funzioni di supporto ---
async function tmdbFetch(endpoint, params = {}) {
  const url = new URL(TMDB_BASE + endpoint);
  url.searchParams.set("language", "it-IT");
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && v !== null) url.searchParams.set(k, v);
  });
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${TMDB_TOKEN}`, accept: "application/json" },
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) {
    const testo = await res.text();
    throw new Error(`TMDB ha risposto ${res.status}: ${testo}`);
  }
  return res.json();
}

// Dettagli tecnici solo nei log del server; all'utente arriva un messaggio generico.
function gestisciErrore(res, e, messaggioPubblico) {
  console.error(e);
  res.status(500).json({ errore: messaggioPubblico || "Si è verificato un errore. Riprova." });
}

const idValido = v => /^\d{1,10}$/.test(String(v));

function posterUrl(p, size = "w342") {
  return p ? `https://image.tmdb.org/t/p/${size}${p}` : null;
}

function mappaCard(r, tipo) {
  return {
    id: r.id,
    tipo,
    titolo: r.title || r.name,
    anno: (r.release_date || r.first_air_date || "").slice(0, 4),
    poster: posterUrl(r.poster_path),
    voto: r.vote_average ? Number(r.vote_average.toFixed(1)) : null,
  };
}

function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function alterna(gruppi) {
  const out = [];
  const max = Math.max(0, ...gruppi.map(g => g.length));
  for (let i = 0; i < max; i++) gruppi.forEach(g => { if (g[i]) out.push(g[i]); });
  return out;
}

// --- Categorie: nostre etichette collegate agli ID genere di TMDB (film e serie hanno ID diversi) ---
const CATEGORIE = [
  { nome: "Azione", movie: [28], tv: [10759] },
  { nome: "Avventura", movie: [12], tv: [10759] },
  { nome: "Animazione", movie: [16], tv: [16] },
  { nome: "Commedia", movie: [35], tv: [35] },
  { nome: "Crime", movie: [80], tv: [80] },
  { nome: "Documentario", movie: [99], tv: [99] },
  { nome: "Drammatico", movie: [18], tv: [18] },
  { nome: "Famiglia", movie: [10751], tv: [10751] },
  { nome: "Fantasy", movie: [14], tv: [10765] },
  { nome: "Fantascienza", movie: [878], tv: [10765] },
  { nome: "Storico", movie: [36], tv: [] },
  { nome: "Horror", movie: [27], tv: [] },
  { nome: "Musica", movie: [10402], tv: [] },
  { nome: "Mistero", movie: [9648], tv: [9648] },
  { nome: "Romantico", movie: [10749], tv: [] },
  { nome: "Thriller", movie: [53], tv: [] },
  { nome: "Guerra", movie: [10752], tv: [10768] },
  { nome: "Western", movie: [37], tv: [37] },
];

function trovaCategoria(nome) {
  return CATEGORIE.find(c => c.nome === nome) || null;
}

function categorieDaGeneri(genres, tipo) {
  const chiave = tipo === "serie" ? "tv" : "movie";
  const out = [];
  (genres || []).forEach(g => {
    CATEGORIE.forEach(c => {
      if (c[chiave].includes(g.id) && !out.includes(c.nome)) out.push(c.nome);
    });
  });
  return out;
}

// Sceglie il trailer migliore tra i video di TMDB (solo YouTube): preferisce italiano, poi inglese.
function scegliTrailer(videos) {
  const lista = (videos && videos.results) || [];
  const candidati = lista.filter(v => v.site === "YouTube" && v.key && /^[\w-]{3,20}$/.test(v.key) && (v.type === "Trailer" || v.type === "Teaser"));
  const punteggio = v =>
    (v.type === "Trailer" ? 100 : 50) +
    (v.iso_639_1 === "it" ? 20 : v.iso_639_1 === "en" ? 10 : 0) +
    (v.official ? 5 : 0);
  candidati.sort((a, b) => punteggio(b) - punteggio(a));
  return candidati[0] ? `https://www.youtube.com/watch?v=${candidati[0].key}` : null;
}

const PARAMS_DETTAGLIO = { append_to_response: "videos", include_video_language: "it,en,null" };

// --- Elenco categorie ---
app.get("/api/categorie", (req, res) => {
  res.json({ categorie: CATEGORIE.map(c => c.nome) });
});

// --- Must del mese: titoli di tendenza (dato reale più vicino: trending settimanale TMDB) ---
app.get("/api/must-del-mese", async (req, res) => {
  try {
    const [film, serie] = await Promise.all([
      tmdbFetch("/trending/movie/week"),
      tmdbFetch("/trending/tv/week"),
    ]);
    let risultati = [
      ...(film.results || []).slice(0, 10).map(r => ({ ...mappaCard(r, "film"), pop: r.popularity || 0 })),
      ...(serie.results || []).slice(0, 10).map(r => ({ ...mappaCard(r, "serie"), pop: r.popularity || 0 })),
    ];
    risultati.sort((a, b) => b.pop - a.pop);
    risultati = risultati.slice(0, 12).map(({ pop, ...resto }) => resto);
    res.json({ risultati });
  } catch (e) {
    gestisciErrore(res, e);
  }
});

// --- Indeciso?: un titolo popolare scelto a caso, diverso ad ogni chiamata ---
app.get("/api/indeciso", async (req, res) => {
  try {
    const tipoTmdb = Math.random() < 0.5 ? "movie" : "tv";
    const pagina = Math.floor(Math.random() * 30) + 1;
    const data = await tmdbFetch(`/discover/${tipoTmdb}`, { sort_by: "popularity.desc", page: pagina, "vote_count.gte": 200 });
    const risultati = data.results || [];
    if (risultati.length === 0) return res.status(404).json({ errore: "Nessun titolo trovato" });
    const scelto = risultati[Math.floor(Math.random() * risultati.length)];
    res.json({
      ...mappaCard(scelto, tipoTmdb === "tv" ? "serie" : "film"),
      poster: posterUrl(scelto.poster_path, "w500"),
      overview: scelto.overview || "",
    });
  } catch (e) {
    gestisciErrore(res, e);
  }
});

// --- Home: titoli popolari, mescolati casualmente, diversi ad ogni richiesta ---
app.get("/api/home", async (req, res) => {
  try {
    const paginaFilm = Math.floor(Math.random() * 20) + 1;
    const paginaSerie = Math.floor(Math.random() * 20) + 1;
    const [film, serie] = await Promise.all([
      tmdbFetch("/discover/movie", { sort_by: "popularity.desc", page: paginaFilm, "vote_count.gte": 100 }),
      tmdbFetch("/discover/tv", { sort_by: "popularity.desc", page: paginaSerie, "vote_count.gte": 100 }),
    ]);
    const risultati = shuffle([
      ...(film.results || []).map(r => mappaCard(r, "film")),
      ...(serie.results || []).map(r => mappaCard(r, "serie")),
    ]);
    res.json({ risultati: risultati.slice(0, 20) });
  } catch (e) {
    gestisciErrore(res, e);
  }
});

// --- Da vedere: una scelta di film molto apprezzati (il frontend toglie quelli già visti/in lista) ---
app.get("/api/da-vedere", async (req, res) => {
  try {
    const pagine = new Set();
    while (pagine.size < 3) pagine.add(Math.floor(Math.random() * 15) + 1);
    const risposte = await Promise.all([...pagine].map(p => tmdbFetch("/movie/top_rated", { page: p })));
    const risultati = shuffle(
      risposte.flatMap(d => (d.results || []).filter(r => r.poster_path).map(r => mappaCard(r, "film")))
    );
    res.json({ risultati });
  } catch (e) {
    gestisciErrore(res, e);
  }
});

// --- Ricerca: per titolo, per categoria, o entrambe; con filtro film/serie e paginazione ---
app.get("/api/search", async (req, res) => {
  try {
    const q = String(req.query.q || "").trim().slice(0, 100);
    const tipo = ["film", "serie"].includes(req.query.tipo) ? req.query.tipo : "tutti";
    const categoria = trovaCategoria(String(req.query.categoria || ""));
    const pagina = Math.min(Math.max(parseInt(req.query.pagina, 10) || 1, 1), 20);

    if (!q && !categoria) return res.json({ risultati: [], haAltri: false });

    let risultati = [];
    let totalePagine = 1;

    if (q) {
      let grezzi = [];
      if (tipo === "film") {
        const d = await tmdbFetch("/search/movie", { query: q, include_adult: false, page: pagina });
        grezzi = (d.results || []).map(r => ({ ...r, media_type: "movie" }));
        totalePagine = d.total_pages || 1;
      } else if (tipo === "serie") {
        const d = await tmdbFetch("/search/tv", { query: q, include_adult: false, page: pagina });
        grezzi = (d.results || []).map(r => ({ ...r, media_type: "tv" }));
        totalePagine = d.total_pages || 1;
      } else {
        const d = await tmdbFetch("/search/multi", { query: q, include_adult: false, page: pagina });
        grezzi = d.results || [];
        totalePagine = d.total_pages || 1;
      }
      grezzi = grezzi.filter(r => (r.media_type === "movie" || r.media_type === "tv") && (r.title || r.name));
      if (categoria) {
        grezzi = grezzi.filter(r => {
          const ids = categoria[r.media_type === "tv" ? "tv" : "movie"];
          return (r.genre_ids || []).some(id => ids.includes(id));
        });
      }
      risultati = grezzi.map(r => mappaCard(r, r.media_type === "tv" ? "serie" : "film"));
    } else {
      const chiamate = [];
      if (tipo !== "serie" && categoria.movie.length) {
        chiamate.push(
          tmdbFetch("/discover/movie", { with_genres: categoria.movie.join("|"), sort_by: "popularity.desc", "vote_count.gte": 50, page: pagina })
            .then(d => ({ totale: d.total_pages || 1, lista: (d.results || []).map(r => mappaCard(r, "film")) }))
        );
      }
      if (tipo !== "film" && categoria.tv.length) {
        chiamate.push(
          tmdbFetch("/discover/tv", { with_genres: categoria.tv.join("|"), sort_by: "popularity.desc", "vote_count.gte": 50, page: pagina })
            .then(d => ({ totale: d.total_pages || 1, lista: (d.results || []).map(r => mappaCard(r, "serie")) }))
        );
      }
      const gruppi = await Promise.all(chiamate);
      totalePagine = Math.max(1, ...gruppi.map(g => g.totale));
      risultati = alterna(gruppi.map(g => g.lista));
    }

    res.json({ risultati, haAltri: pagina < Math.min(totalePagine, 20) });
  } catch (e) {
    gestisciErrore(res, e);
  }
});

// --- Consigliati: titoli simili a quelli già visti (seed), esclusi quelli già in libreria ---
app.post("/api/consigliati", async (req, res) => {
  try {
    const seeds = (Array.isArray(req.body.seeds) ? req.body.seeds : [])
      .filter(s => s && idValido(s.id) && (s.tipo === "film" || s.tipo === "serie"))
      .slice(0, 10);
    const escludi = new Set((Array.isArray(req.body.escludi) ? req.body.escludi : []).slice(0, 3000).map(String));
    if (seeds.length === 0) return res.json({ risultati: [] });

    const pagine = seeds.length < 4 ? [1, 2] : [1];
    const chiamate = [];
    seeds.forEach(s => pagine.forEach(p => {
      chiamate.push(
        tmdbFetch(`/${s.tipo === "serie" ? "tv" : "movie"}/${s.id}/recommendations`, { page: p })
          .then(d => ({ seed: s, results: d.results || [] }))
          .catch(() => ({ seed: s, results: [] }))
      );
    }));
    const risposte = await Promise.all(chiamate);

    const mappa = new Map();
    risposte.forEach(({ seed, results }) => {
      results.forEach(r => {
        if (!r.poster_path || (r.vote_count || 0) < 30) return;
        const tipo = seed.tipo;
        const key = `${tipo}-${r.id}`;
        if (escludi.has(key)) return;
        const esistente = mappa.get(key);
        if (esistente) {
          esistente.score += 1;
        } else {
          mappa.set(key, {
            ...mappaCard(r, tipo),
            score: 1 + (r.vote_average || 0) / 20,
            pop: r.popularity || 0,
            perche: String(seed.titolo || "").slice(0, 80),
          });
        }
      });
    });

    const risultati = [...mappa.values()]
      .sort((a, b) => b.score - a.score || b.pop - a.pop)
      .slice(0, 60)
      .map(({ score, pop, ...resto }) => resto);
    res.json({ risultati });
  } catch (e) {
    gestisciErrore(res, e);
  }
});

// --- Dettaglio film ---
app.get("/api/movie/:id", async (req, res) => {
  try {
    if (!idValido(req.params.id)) return res.status(400).json({ errore: "Richiesta non valida" });
    const data = await tmdbFetch(`/movie/${req.params.id}`, PARAMS_DETTAGLIO);
    res.json({
      id: data.id,
      tipo: "film",
      titolo: data.title,
      anno: (data.release_date || "").slice(0, 4),
      genere: (data.genres || []).map(g => g.name).join(", "),
      categorie: categorieDaGeneri(data.genres, "film"),
      durata: data.runtime || null,
      poster: posterUrl(data.poster_path, "w500"),
      overview: data.overview || "",
      voto: data.vote_average ? Number(data.vote_average.toFixed(1)) : null,
      trailer: scegliTrailer(data.videos),
    });
  } catch (e) {
    gestisciErrore(res, e);
  }
});

// --- Dettaglio serie TV (con elenco stagioni) ---
app.get("/api/tv/:id", async (req, res) => {
  try {
    if (!idValido(req.params.id)) return res.status(400).json({ errore: "Richiesta non valida" });
    const data = await tmdbFetch(`/tv/${req.params.id}`, PARAMS_DETTAGLIO);
    res.json({
      id: data.id,
      tipo: "serie",
      titolo: data.name,
      anno: (data.first_air_date || "").slice(0, 4),
      genere: (data.genres || []).map(g => g.name).join(", "),
      categorie: categorieDaGeneri(data.genres, "serie"),
      durata: (data.episode_run_time && data.episode_run_time[0]) || null,
      poster: posterUrl(data.poster_path, "w500"),
      overview: data.overview || "",
      voto: data.vote_average ? Number(data.vote_average.toFixed(1)) : null,
      trailer: scegliTrailer(data.videos),
      stagioni: (data.seasons || [])
        .filter(s => s.season_number > 0 && s.episode_count > 0)
        .map(s => ({ numero: s.season_number, episodi: s.episode_count })),
    });
  } catch (e) {
    gestisciErrore(res, e);
  }
});

// --- Episodi reali di una singola stagione ---
app.get("/api/tv/:id/season/:num", async (req, res) => {
  try {
    if (!idValido(req.params.id) || !idValido(req.params.num)) return res.status(400).json({ errore: "Richiesta non valida" });
    const data = await tmdbFetch(`/tv/${req.params.id}/season/${req.params.num}`);
    res.json({
      numero: data.season_number,
      episodi: (data.episodes || []).map(e => ({
        numero: e.episode_number,
        titolo: e.name,
        durata: e.runtime || null,
        dataUscita: e.air_date || null,
      })),
    });
  } catch (e) {
    gestisciErrore(res, e);
  }
});

// Qualsiasi altro errore (es. dati malformati): risposta generica, mai dettagli tecnici.
app.use((err, req, res, next) => {
  console.error(err);
  res.status(err.status || 500).json({ errore: "Richiesta non valida." });
});

app.listen(PORT, () => {
  console.log(`\n✅ TrackFS è in ascolto su http://localhost:${PORT}\n`);
});
