require("dotenv").config();
const express = require("express");
const path = require("path");

const app = express();
const PORT = process.env.PORT || 3000;
const TMDB_TOKEN = process.env.TMDB_READ_TOKEN;
const TMDB_BASE = "https://api.themoviedb.org/3";

if (!TMDB_TOKEN || TMDB_TOKEN === "incolla_qui_il_tuo_token") {
  console.warn("\n⚠️  ATTENZIONE: non hai ancora impostato TMDB_READ_TOKEN nel file .env");
  console.warn("   Le richieste a TMDB falliranno finché non lo imposti.\n");
}

// --- Funzione di supporto: chiama TMDB tenendo il token nascosto qui sul server ---
async function tmdbFetch(endpoint, params = {}) {
  const url = new URL(TMDB_BASE + endpoint);
  url.searchParams.set("language", "it-IT");
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && v !== null) url.searchParams.set(k, v);
  });
  const res = await fetch(url, {
    headers: {
      Authorization: `Bearer ${TMDB_TOKEN}`,
      accept: "application/json",
    },
  });
  if (!res.ok) {
    const testo = await res.text();
    throw new Error(`TMDB ha risposto ${res.status}: ${testo}`);
  }
  return res.json();
}

function posterUrl(path, size = "w342") {
  return path ? `https://image.tmdb.org/t/p/${size}${path}` : null;
}

app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));

// --- Must del mese: titoli di tendenza (dato reale più vicino: trending settimanale TMDB) ---
app.get("/api/must-del-mese", async (req, res) => {
  try {
    const [film, serie] = await Promise.all([
      tmdbFetch("/trending/movie/week"),
      tmdbFetch("/trending/tv/week"),
    ]);
    const mappa = (r, tipo) => ({
      id: r.id,
      tipo,
      titolo: r.title || r.name,
      anno: (r.release_date || r.first_air_date || "").slice(0, 4),
      poster: posterUrl(r.poster_path),
      voto: r.vote_average ? Number(r.vote_average.toFixed(1)) : null,
      popolarita: r.popularity || 0,
    });
    let risultati = [
      ...(film.results || []).slice(0, 10).map(r => mappa(r, "film")),
      ...(serie.results || []).slice(0, 10).map(r => mappa(r, "serie")),
    ];
    risultati.sort((a, b) => b.popolarita - a.popolarita);
    risultati = risultati.slice(0, 12).map(({ popolarita, ...resto }) => resto);
    res.json({ risultati });
  } catch (e) {
    res.status(500).json({ errore: e.message });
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
      id: scelto.id,
      tipo: tipoTmdb === "tv" ? "serie" : "film",
      titolo: scelto.title || scelto.name,
      anno: (scelto.release_date || scelto.first_air_date || "").slice(0, 4),
      poster: posterUrl(scelto.poster_path, "w500"),
      voto: scelto.vote_average ? Number(scelto.vote_average.toFixed(1)) : null,
      overview: scelto.overview || "",
    });
  } catch (e) {
    res.status(500).json({ errore: e.message });
  }
});

// --- Home: titoli popolari, mescolati casualmente, diversi ad ogni richiesta ---
app.get("/api/home", async (req, res) => {
  try {
    const paginaFilm = Math.floor(Math.random() * 20) + 1; // pagine 1-20: titoli abbastanza noti
    const paginaSerie = Math.floor(Math.random() * 20) + 1;
    const [film, serie] = await Promise.all([
      tmdbFetch("/discover/movie", { sort_by: "popularity.desc", page: paginaFilm, "vote_count.gte": 100 }),
      tmdbFetch("/discover/tv", { sort_by: "popularity.desc", page: paginaSerie, "vote_count.gte": 100 }),
    ]);
    const mappa = (r, tipo) => ({
      id: r.id,
      tipo,
      titolo: r.title || r.name,
      anno: (r.release_date || r.first_air_date || "").slice(0, 4),
      poster: posterUrl(r.poster_path),
      voto: r.vote_average ? Number(r.vote_average.toFixed(1)) : null,
    });
    let risultati = [
      ...(film.results || []).map(r => mappa(r, "film")),
      ...(serie.results || []).map(r => mappa(r, "serie")),
    ];
    // mescola l'ordine (algoritmo di Fisher-Yates)
    for (let i = risultati.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [risultati[i], risultati[j]] = [risultati[j], risultati[i]];
    }
    res.json({ risultati: risultati.slice(0, 20) });
  } catch (e) {
    res.status(500).json({ errore: e.message });
  }
});

// --- Ricerca film + serie insieme ---
app.get("/api/search", async (req, res) => {
  try {
    const q = (req.query.q || "").trim();
    if (!q) return res.json({ risultati: [] });
    const data = await tmdbFetch("/search/multi", { query: q, include_adult: false });
    const risultati = (data.results || [])
      .filter(r => (r.media_type === "movie" || r.media_type === "tv") && (r.title || r.name))
      .map(r => ({
        id: r.id,
        tipo: r.media_type === "tv" ? "serie" : "film",
        titolo: r.title || r.name,
        anno: (r.release_date || r.first_air_date || "").slice(0, 4),
        poster: posterUrl(r.poster_path),
        voto: r.vote_average ? Number(r.vote_average.toFixed(1)) : null,
        overview: r.overview || "",
      }));
    res.json({ risultati });
  } catch (e) {
    res.status(500).json({ errore: e.message });
  }
});

// --- Dettaglio film ---
app.get("/api/movie/:id", async (req, res) => {
  try {
    const data = await tmdbFetch(`/movie/${req.params.id}`);
    res.json({
      id: data.id,
      tipo: "film",
      titolo: data.title,
      anno: (data.release_date || "").slice(0, 4),
      genere: (data.genres || []).map(g => g.name).join(", "),
      durata: data.runtime || null,
      poster: posterUrl(data.poster_path, "w500"),
      overview: data.overview || "",
      voto: data.vote_average ? Number(data.vote_average.toFixed(1)) : null,
    });
  } catch (e) {
    res.status(500).json({ errore: e.message });
  }
});

// --- Dettaglio serie TV (con elenco stagioni) ---
app.get("/api/tv/:id", async (req, res) => {
  try {
    const data = await tmdbFetch(`/tv/${req.params.id}`);
    res.json({
      id: data.id,
      tipo: "serie",
      titolo: data.name,
      anno: (data.first_air_date || "").slice(0, 4),
      genere: (data.genres || []).map(g => g.name).join(", "),
      durata: (data.episode_run_time && data.episode_run_time[0]) || null,
      poster: posterUrl(data.poster_path, "w500"),
      overview: data.overview || "",
      voto: data.vote_average ? Number(data.vote_average.toFixed(1)) : null,
      stagioni: (data.seasons || [])
        .filter(s => s.season_number > 0)
        .map(s => ({ numero: s.season_number, episodi: s.episode_count })),
    });
  } catch (e) {
    res.status(500).json({ errore: e.message });
  }
});

// --- Episodi reali di una singola stagione ---
app.get("/api/tv/:id/season/:num", async (req, res) => {
  try {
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
    res.status(500).json({ errore: e.message });
  }
});

app.listen(PORT, () => {
  console.log(`\n✅ TrackFS è in ascolto su http://localhost:${PORT}\n`);
});
