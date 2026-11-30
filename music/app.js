const DB_NAME = "BentoMusicDB_v1";
const STORE_NAME = "tracks";
const SETTINGS_KEY = "bentomusic_settings_v1";
const STREAM_LINKS_KEY = "bentomusic_streams_v1";

// Lista base + autodescubrimiento dinámico de instancias Invidious/Piped activas
let dynamicInstances = [
  "https://inv.nadeko.net",
  "https://invidious.nerdvpn.de",
  "https://pipedapi.kavin.rocks",
  "https://pipedapi.adminforge.de"
];
let instancesRefreshed = false;

const audio = new Audio();
audio.preload = "auto";
audio.setAttribute("playsinline", "");

let savedTracks = [];
let externalTracks = [];
let streamLinks = JSON.parse(localStorage.getItem(STREAM_LINKS_KEY) || "[]");
let tracks = [];
let queue = [];
let onlineQueue = [];
let currentTrackId = null;
let currentBlobUrl = null;
let currentOnlineMeta = null;

// Motor respaldo YouTube IFrame (solo si falla el flujo de audio directo)
let ytPlayer = null;
let ytReady = false;
let ytTimer = null;
let activeMode = "local"; // "local" | "online-audio" | "yt-fallback" | "spotify"

let settings = JSON.parse(localStorage.getItem(SETTINGS_KEY) || "{}");
settings = {
  theme: settings.theme || "light",
  rate: settings.rate || 1,
  loop: !!settings.loop
};

if (settings.theme === "dark") {
  document.body.classList.add("theme-dark");
}

let navStack = [];
let currentScreen = {
  id: "root",
  title: "BENTOMUSIC",
  items: [],
  cursor: 0
};
let isNowPlayingScreen = false;

const headerTitleEl = document.getElementById("screenHeaderTitle");
const statusRightEl = document.getElementById("screenStatusRight");
const menuViewEl = document.getElementById("menuView");
const menuListEl = document.getElementById("menuList");
const nowPlayingViewEl = document.getElementById("nowPlayingView");
const ctxLeftEl = document.getElementById("ctxLeft");
const ctxRightEl = document.getElementById("ctxRight");

const usbPicker = document.createElement("input");
usbPicker.type = "file";
usbPicker.setAttribute("webkitdirectory", "");
usbPicker.setAttribute("directory", "");
usbPicker.multiple = true;
usbPicker.hidden = true;
document.body.appendChild(usbPicker);

function notify(text) {
  const el = document.getElementById("toast");
  el.textContent = text;
  el.classList.add("show");
  clearTimeout(el._t);
  el._t = setTimeout(() => el.classList.remove("show"), 2600);
}

function saveSettings() {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
}

function saveStreamLinks() {
  localStorage.setItem(STREAM_LINKS_KEY, JSON.stringify(streamLinks));
}

function syncCombinedTracks() {
  tracks = [...externalTracks, ...savedTracks].sort((a, b) =>
    a.title.localeCompare(b.title, "es")
  );
  if (!queue.length) queue = [...tracks];
}

// MediaSession API para pantalla apagada y controles en pantalla de bloqueo (Android + iOS)
function updateMediaSession(title, artist, album = "BentoMusic") {
  if (!("mediaSession" in navigator)) return;
  try {
    navigator.mediaSession.metadata = new MediaMetadata({
      title: title || "BentoMusic",
      artist: artist || "Audio",
      album: album
    });
    navigator.mediaSession.setActionHandler("play", () => {
      if (activeMode === "yt-fallback" && ytPlayer && ytReady) ytPlayer.playVideo();
      else audio.play().catch(() => {});
      renderScreen();
    });
    navigator.mediaSession.setActionHandler("pause", () => {
      if (activeMode === "yt-fallback" && ytPlayer && ytReady) ytPlayer.pauseVideo();
      else audio.pause();
      renderScreen();
    });
    navigator.mediaSession.setActionHandler("previoustrack", () => playPrevTrack());
    navigator.mediaSession.setActionHandler("nexttrack", () => playNextTrack());
  } catch (e) {}
}

function ensureYtApi() {
  if (window.YT && window.YT.Player) {
    if (!ytPlayer) initYtPlayer();
    return;
  }
  if (document.getElementById("yt-iframe-api")) return;
  const tag = document.createElement("script");
  tag.id = "yt-iframe-api";
  tag.src = "https://www.youtube.com/iframe_api";
  document.head.appendChild(tag);
}

window.onYouTubeIframeAPIReady = function () {
  initYtPlayer();
};

function initYtPlayer() {
  ytPlayer = new YT.Player("ytPlayerFrame", {
    height: "1",
    width: "1",
    playerVars: {
      playsinline: 1,
      controls: 0,
      disablekb: 1
    },
    events: {
      onReady: () => {
        ytReady = true;
      },
      onStateChange: (e) => {
        if (activeMode !== "yt-fallback") return;
        if (e.data === YT.PlayerState.PLAYING) {
          startYtProgressLoop();
          renderScreen();
        } else if (e.data === YT.PlayerState.PAUSED) {
          stopYtProgressLoop();
          renderScreen();
        } else if (e.data === YT.PlayerState.ENDED) {
          if (settings.loop && ytPlayer) {
            ytPlayer.seekTo(0);
            ytPlayer.playVideo();
          } else if (ytPlayer && typeof ytPlayer.nextVideo === "function") {
            ytPlayer.nextVideo();
          }
        }
      },
      onError: () => {
        notify("Pista restringida o sin conexion");
      }
    }
  });
}

function startYtProgressLoop() {
  stopYtProgressLoop();
  ytTimer = setInterval(() => {
    if (activeMode !== "yt-fallback" || !ytPlayer || !ytReady) return;
    const dur = ytPlayer.getDuration ? ytPlayer.getDuration() : 0;
    const cur = ytPlayer.getCurrentTime ? ytPlayer.getCurrentTime() : 0;
    if (dur > 0) {
      document.getElementById("npBarFill").style.width = `${(cur / dur) * 100}%`;
      document.getElementById("npCurrentTime").textContent = formatTime(cur);
      document.getElementById("npDuration").textContent = formatTime(dur);
    }
    const data = ytPlayer.getVideoData ? ytPlayer.getVideoData() : null;
    if (data && data.title) {
      document.getElementById("npTitle").textContent = data.title;
    }
  }, 600);
}

function stopYtProgressLoop() {
  if (ytTimer) {
    clearInterval(ytTimer);
    ytTimer = null;
  }
}

function stopAllPlayback() {
  audio.pause();
  stopYtProgressLoop();
  if (ytPlayer && ytReady && typeof ytPlayer.stopVideo === "function") {
    try { ytPlayer.stopVideo(); } catch (e) {}
  }
  document.getElementById("spotifyEmbedBox").innerHTML = "";
}

async function refreshLiveInstances() {
  if (instancesRefreshed) return;
  instancesRefreshed = true;
  try {
    const res = await fetch("https://api.invidious.io/instances.json?sort_by=health");
    if (!res.ok) return;
    const list = await res.json();
    const healthy = list
      .filter((entry) => Array.isArray(entry) && entry[1] && entry[1].api === true && entry[1].type === "https")
      .map((entry) => entry[1].uri)
      .slice(0, 6);
    if (healthy.length) {
      dynamicInstances = [...new Set([...healthy, ...dynamicInstances])];
    }
  } catch (e) {}
}

// Buscador unificado: 1º YouTube (vía instancias vivas) + 2º Audius (catálogo gratuito directo)
async function searchOnlineCatalog(query) {
  await refreshLiveInstances();
  const encoded = encodeURIComponent(query);
  let results = [];

  // 1. Intentar búsqueda de YouTube en instancias activas
  for (const base of dynamicInstances) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    try {
      const isPiped = base.includes("piped");
      const endpoint = isPiped
        ? `${base}/search?q=${encoded}&filter=music_songs`
        : `${base}/api/v1/search?q=${encoded}&type=video`;

      const res = await fetch(endpoint, { signal: controller.signal });
      clearTimeout(timer);
      if (!res.ok) continue;

      const data = await res.json();
      const rawItems = isPiped ? (data.items || []) : (Array.isArray(data) ? data : []);
      const normalized = rawItems
        .map((it) => {
          if (isPiped) {
            const match = (it.url || "").match(/v=([a-zA-Z0-9_-]{11})/);
            if (!match) return null;
            return {
              source: "yt",
              videoId: match[1],
              title: it.title || "Sin titulo",
              author: it.uploaderName || "",
              duration: it.duration || 0
            };
          } else {
            if (!it.videoId) return null;
            return {
              source: "yt",
              videoId: it.videoId,
              title: it.title || "Sin titulo",
              author: it.author || "",
              duration: it.lengthSeconds || 0
            };
          }
        })
        .filter(Boolean)
        .slice(0, 14);

      if (normalized.length) {
        results = normalized;
        break;
      }
    } catch (e) {
      clearTimeout(timer);
    }
  }

  // 2. Añadir resultados de Audius (música libre directa sin bloqueo ni API key)
  try {
    const audRes = await fetch(`https://discoveryprovider.audius.co/v1/tracks/search?query=${encoded}&limit=8`);
    if (audRes.ok) {
      const audData = await audRes.json();
      const audTracks = (audData.data || []).map((t) => ({
        source: "audius",
        videoId: `aud-${t.id}`,
        streamUrl: `https://discoveryprovider.audius.co/v1/tracks/${t.id}/stream`,
        title: t.title || "Sin titulo",
        author: (t.user && t.user.name) || "Audius",
        duration: t.duration || 0
      }));
      results = [...results, ...audTracks];
    }
  } catch (e) {}

  return results;
}

// Obtiene flujo de audio directo (Audius directo o M4A compatible con Android e iPhone)
async function resolveDirectAudioStream(item) {
  if (item.source === "audius" && item.streamUrl) {
    return item.streamUrl;
  }

  for (const base of dynamicInstances) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    try {
      const isPiped = base.includes("piped");
      const endpoint = isPiped
        ? `${base}/streams/${item.videoId}`
        : `${base}/api/v1/videos/${item.videoId}`;

      const res = await fetch(endpoint, { signal: controller.signal });
      clearTimeout(timer);
      if (!res.ok) continue;

      const data = await res.json();
      if (isPiped && Array.isArray(data.audioStreams) && data.audioStreams.length) {
        const m4a = data.audioStreams.find((s) => (s.mimeType || "").includes("mp4"));
        const chosen = m4a || data.audioStreams[0];
        if (chosen && chosen.url) return chosen.url;
      } else if (!isPiped && Array.isArray(data.adaptiveFormats) && data.adaptiveFormats.length) {
        const audioOnly = data.adaptiveFormats.filter((f) => (f.type || "").startsWith("audio/"));
        const m4a = audioOnly.find((f) => (f.type || "").includes("mp4"));
        const chosen = m4a || audioOnly[0];
        if (chosen && chosen.url) return chosen.url;
      }
    } catch (e) {
      clearTimeout(timer);
    }
  }
  return null;
}

async function openOnlineSearchPrompt(prefill = "") {
  if (!navigator.onLine) {
    notify("Necesitas conexion a internet para buscar online");
    return;
  }
  const term = prefill || prompt("Que cancion o artista quieres escuchar?");
  if (!term || !term.trim()) return;

  const cleanTerm = term.trim();
  pushScreen("online-loading", "BUSCANDO...", [
    { label: `Buscando "${cleanTerm}"...`, meta: "RED", action: () => {} }
  ]);

  const results = await searchOnlineCatalog(cleanTerm);

  if (!results.length) {
    currentScreen = {
      id: "online-empty",
      title: "SIN CONEXION / ERROR",
      cursor: 0,
      items: [
        {
          label: "Reintentar busqueda",
          meta: "RED",
          action: () => {
            navStack.pop();
            openOnlineSearchPrompt(cleanTerm);
          }
        },
        {
          label: `Abrir "${cleanTerm}" en YouTube`,
          meta: "WEB",
          action: () => window.open(`https://www.youtube.com/results?search_query=${encodeURIComponent(cleanTerm)}`, "_blank", "noopener")
        },
        {
          label: `Abrir "${cleanTerm}" en Spotify`,
          meta: "EXT",
          action: () => openInSpotify(cleanTerm)
        }
      ]
    };
    renderScreen();
    return;
  }

  onlineQueue = [...results];
  currentScreen = {
    id: "online-results",
    title: `ONLINE: ${cleanTerm.toUpperCase()}`,
    cursor: 0,
    items: results.map((r) => ({
      label: r.title,
      meta: r.duration > 0 ? formatTime(r.duration) : "PLAY",
      isTrack: true,
      action: () => playOnlineVideoResult(r)
    }))
  };
  renderScreen();
}

async function playOnlineVideoResult(item) {
  if (!navigator.onLine) {
    notify("Sin conexion a internet");
    return;
  }
  stopAllPlayback();
  currentTrackId = `yt-${item.videoId}`;
  currentOnlineMeta = item;
  activeMode = "online-audio";
  openNowPlaying();
  notify("Conectando flujo de audio...");

  const streamUrl = await resolveDirectAudioStream(item);
  if (streamUrl) {
    if (currentBlobUrl) {
      URL.revokeObjectURL(currentBlobUrl);
      currentBlobUrl = null;
    }
    audio.src = streamUrl;
    audio.playbackRate = settings.rate;
    audio.loop = settings.loop;
    try {
      await audio.play();
      updateMediaSession(item.title, item.author || "BentoMusic Online", "Online");
      renderScreen();
      return;
    } catch (e) {}
  }

  // Respaldo con reproductor oficial YouTube si el flujo directo está restringido
  if (item.source === "audius") {
    notify("No se pudo reproducir la pista de Audius");
    return;
  }

  activeMode = "yt-fallback";
  ensureYtApi();
  renderScreen();

  const launch = () => {
    if (!ytReady || !ytPlayer) {
      setTimeout(launch, 300);
      return;
    }
    ytPlayer.setPlaybackRate(settings.rate);
    ytPlayer.loadVideoById(item.videoId);
  };
  launch();
}

function saveCurrentOnlineTrack() {
  if (!currentOnlineMeta) {
    notify("No hay ninguna pista online sonando");
    return;
  }
  const exists = streamLinks.some((s) => s.videoId === currentOnlineMeta.videoId);
  if (exists) {
    notify("Ya estaba guardada en Favoritos Online");
    return;
  }
  streamLinks.unshift({
    id: `stream-${Date.now()}`,
    name: currentOnlineMeta.title,
    author: currentOnlineMeta.author || "",
    source: currentOnlineMeta.source || "yt",
    type: currentOnlineMeta.source === "audius" ? "audius-track" : "yt-video",
    videoId: currentOnlineMeta.videoId,
    streamUrl: currentOnlineMeta.streamUrl || null,
    url: currentOnlineMeta.streamUrl || `https://www.youtube.com/watch?v=${currentOnlineMeta.videoId}`
  });
  saveStreamLinks();
  notify("Guardada en Favoritos Online");
}

function parseStreamUrl(rawUrl) {
  const url = rawUrl.trim();
  if (/youtu\.be|youtube\.com/i.test(url)) {
    const listMatch = url.match(/[?&]list=([a-zA-Z0-9_-]+)/);
    const vidMatch = url.match(/(?:v=|youtu\.be\/|shorts\/)([a-zA-Z0-9_-]{11})/);
    if (listMatch) {
      return { type: "yt-list", listId: listMatch[1], videoId: vidMatch ? vidMatch[1] : null, url };
    }
    if (vidMatch) {
      return { type: "yt-video", videoId: vidMatch[1], url };
    }
  }
  const spMatch = url.match(/open\.spotify\.com\/(?:intl-[a-z]+\/)?(track|playlist|album)\/([a-zA-Z0-9]+)/i);
  if (spMatch) {
    return { type: "spotify", kind: spMatch[1].toLowerCase(), spotifyId: spMatch[2], url };
  }
  return null;
}

function addAndPlayStreamPrompt() {
  if (!navigator.onLine) {
    notify("Necesitas conexion a internet para enlaces online");
    return;
  }
  const raw = prompt("Pega un enlace de YouTube (video o playlist) o Spotify:");
  if (!raw || !raw.trim()) return;

  const parsed = parseStreamUrl(raw);
  if (!parsed) {
    notify("Enlace no valido");
    return;
  }

  const labelInput = prompt("Nombre para guardar este enlace (opcional):") || "";
  const defaultName =
    parsed.type === "yt-list"
      ? `Playlist YT (${parsed.listId.slice(0, 8)})`
      : parsed.type === "yt-video"
      ? `YouTube (${parsed.videoId})`
      : `Spotify ${parsed.kind}`;

  const item = {
    id: `stream-${Date.now()}`,
    name: labelInput.trim() || defaultName,
    ...parsed
  };

  streamLinks.unshift(item);
  saveStreamLinks();
  playStreamItem(item);
}

function playStreamItem(item) {
  if (!navigator.onLine) {
    notify("Sin conexion a internet");
    return;
  }
  stopAllPlayback();
  currentTrackId = item.id;

  if (item.type === "spotify") {
    activeMode = "spotify";
    const box = document.getElementById("spotifyEmbedBox");
    box.innerHTML = `<iframe style="border:0;width:100%;height:80px;" src="https://open.spotify.com/embed/${item.kind}/${item.spotifyId}?utm_source=generator&theme=0" allow="autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture"></iframe>`;
    openNowPlaying();
    return;
  }

  if (item.type === "audius-track" && item.streamUrl) {
    playOnlineVideoResult({
      source: "audius",
      videoId: item.videoId,
      streamUrl: item.streamUrl,
      title: item.name,
      author: item.author || "Audius"
    });
    return;
  }

  if (item.type === "yt-video" && item.videoId) {
    playOnlineVideoResult({ source: "yt", videoId: item.videoId, title: item.name, author: item.author || "" });
    return;
  }

  activeMode = "yt-fallback";
  currentOnlineMeta = item.videoId ? { source: "yt", videoId: item.videoId, title: item.name } : null;
  ensureYtApi();
  openNowPlaying();

  const launch = () => {
    if (!ytReady || !ytPlayer) {
      setTimeout(launch, 300);
      return;
    }
    ytPlayer.setPlaybackRate(settings.rate);
    ytPlayer.loadPlaylist({
      list: item.listId,
      listType: "playlist",
      index: 0
    });
  };
  launch();
}

function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: "id" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function loadTracksFromDb() {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readonly");
    const req = tx.objectStore(STORE_NAME).getAll();
    req.onsuccess = () => {
      savedTracks = req.result || [];
      syncCombinedTracks();
      resolve(tracks);
    };
    req.onerror = () => reject(req.error);
  });
}

async function putTrackInDb(track) {
  if (track.isExternal) return;
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    tx.objectStore(STORE_NAME).put(track);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function clearDbTracks() {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    tx.objectStore(STORE_NAME).clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

function formatTime(sec) {
  if (!isFinite(sec) || sec < 0) return "00:00";
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

function openInSpotify(query = "") {
  const cleanQuery = query.trim();
  if (!cleanQuery) {
    window.open("https://open.spotify.com/", "_blank", "noopener");
    return;
  }
  const encoded = encodeURIComponent(cleanQuery);
  window.open(`https://open.spotify.com/search/${encoded}`, "_blank", "noopener");
}

function searchLocalAndOnlinePrompt() {
  const term = prompt("Buscar cancion (local + online):");
  if (!term || !term.trim()) return;

  const q = term.trim().toLowerCase();
  const matches = tracks.filter(
    (t) =>
      t.title.toLowerCase().includes(q) ||
      (t.folder && t.folder.toLowerCase().includes(q))
  );

  if (!matches.length && navigator.onLine) {
    openOnlineSearchPrompt(term.trim());
    return;
  }

  const items = [
    ...matches.map((t) => ({
      label: t.title,
      meta: t.isExternal ? "USB" : (t.folder || "Local"),
      isTrack: true,
      action: () => playFromList(matches, t.id)
    })),
    {
      label: `Buscar "${term.trim()}" online aqui`,
      meta: "RED",
      action: () => openOnlineSearchPrompt(term.trim())
    },
    {
      label: `Buscar "${term.trim()}" en Spotify`,
      meta: "EXT",
      action: () => openInSpotify(term)
    }
  ];

  pushScreen("search-res", `BUSCAR: ${term.toUpperCase()}`, items);
}

function openStreamsMenu() {
  const items = [
    {
      label: "Buscar cancion online aqui",
      meta: "LUPA",
      action: () => openOnlineSearchPrompt()
    },
    {
      label: "+ Pegar enlace YT o Spotify",
      meta: "URL",
      action: () => addAndPlayStreamPrompt()
    },
    ...streamLinks.map((st) => ({
      label: st.name,
      meta: st.type === "spotify" ? "SPOTIFY" : (st.source === "audius" ? "AUDIUS" : "YT"),
      isTrack: true,
      action: () => playStreamItem(st)
    }))
  ];
  pushScreen("streams", "FAVORITOS ONLINE", items);
}

function buildRootMenu() {
  const folderSet = new Set(tracks.map((t) => t.folder || "General"));
  return [
    { label: "Reproduciendo ahora", meta: currentTrackId ? "VER" : "-", action: () => openNowPlaying() },
    { label: "Buscador online (sin enlaces)", meta: "WEB", action: () => openOnlineSearchPrompt() },
    { label: "Abrir pendrive (sin guardar)", meta: externalTracks.length ? `${externalTracks.length} USB` : "0 MB", action: () => usbPicker.click() },
    { label: "Todas las canciones", meta: `${tracks.length}`, action: () => openAllTracksMenu() },
    { label: "Carpetas / Albumes", meta: `${folderSet.size}`, action: () => openFoldersMenu() },
    { label: "Favoritos Online / Enlaces", meta: `${streamLinks.length}`, action: () => openStreamsMenu() },
    { label: "Buscar en mi biblioteca", meta: "LUPA", action: () => searchLocalAndOnlinePrompt() },
    { label: "Mas escuchadas", meta: "TOP", action: () => openMostPlayedMenu() },
    { label: "Guardar carpeta offline", meta: "+ DIR", action: () => document.getElementById("folderPicker").click() },
    { label: "Opciones BentoMusic", meta: ">", action: () => openOptionsMenu() }
  ];
}

function pushScreen(id, title, items) {
  navStack.push({ ...currentScreen });
  isNowPlayingScreen = false;
  currentScreen = { id, title, items, cursor: 0 };
  renderScreen();
}

function goRoot() {
  navStack = [];
  isNowPlayingScreen = false;
  currentScreen = {
    id: "root",
    title: "BENTOMUSIC",
    items: buildRootMenu(),
    cursor: 0
  };
  renderScreen();
}

function openAllTracksMenu() {
  const items = tracks.length
    ? tracks.map((t) => ({
        label: t.title,
        meta: t.isExternal ? "USB" : (t.folder || "Local"),
        isTrack: true,
        action: () => playFromList(tracks, t.id)
      }))
    : [{ label: "Sin canciones cargadas", meta: "USB", action: () => usbPicker.click() }];
  pushScreen("all", "CANCIONES", items);
}

function openFoldersMenu() {
  const map = new Map();
  tracks.forEach((t) => {
    const f = t.folder || "General";
    const entry = map.get(f) || { count: 0, isUsb: false };
    entry.count += 1;
    if (t.isExternal) entry.isUsb = true;
    map.set(f, entry);
  });

  const items = map.size
    ? [...map.entries()].map(([folderName, info]) => ({
        label: folderName,
        meta: info.isUsb ? `${info.count} USB` : `${info.count}`,
        action: () => {
          const list = tracks.filter((t) => (t.folder || "General") === folderName);
          pushScreen(
            `folder-${folderName}`,
            folderName.toUpperCase(),
            list.map((t) => ({
              label: t.title,
              meta: t.isExternal ? "USB" : `${t.plays || 0}x`,
              isTrack: true,
              action: () => playFromList(list, t.id)
            }))
          );
        }
      }))
    : [{ label: "No hay carpetas", meta: "USB", action: () => usbPicker.click() }];

  pushScreen("folders", "CARPETAS", items);
}

function openMostPlayedMenu() {
  const sorted = [...tracks].filter((t) => (t.plays || 0) > 0).sort((a, b) => (b.plays || 0) - (a.plays || 0));
  const items = sorted.length
    ? sorted.slice(0, 30).map((t) => ({
        label: t.title,
        meta: `${t.plays} rep`,
        isTrack: true,
        action: () => playFromList(sorted, t.id)
      }))
    : [{ label: "Aun sin reproducciones", meta: "", action: () => {} }];
  pushScreen("top", "MAS ESCUCHADAS", items);
}

function openOptionsItems() {
  const rates = [0.75, 1, 1.25, 1.5];
  return [
    {
      label: "Guardar pista online actual",
      meta: currentOnlineMeta ? "+ FAV" : "-",
      action: () => saveCurrentOnlineTrack()
    },
    {
      label: "Guardar archivos MP3 sueltos",
      meta: "+ MP3",
      action: () => document.getElementById("filePicker").click()
    },
    {
      label: `Tema: ${settings.theme === "dark" ? "Oscuro" : "Claro"}`,
      meta: "CAMBIAR",
      action: () => {
        settings.theme = settings.theme === "dark" ? "light" : "dark";
        document.body.classList.toggle("theme-dark", settings.theme === "dark");
        saveSettings();
        currentScreen.items = openOptionsItems();
        renderScreen();
      }
    },
    {
      label: `Repetir pista: ${settings.loop ? "ON" : "OFF"}`,
      meta: "CAMBIAR",
      action: () => {
        settings.loop = !settings.loop;
        audio.loop = settings.loop;
        saveSettings();
        updateNowPlayingUi();
        currentScreen.items = openOptionsItems();
        renderScreen();
      }
    },
    {
      label: `Velocidad: ${settings.rate}x`,
      meta: "CAMBIAR",
      action: () => {
        const idx = rates.indexOf(settings.rate);
        settings.rate = rates[(idx + 1) % rates.length];
        audio.playbackRate = settings.rate;
        if (ytPlayer && ytReady && typeof ytPlayer.setPlaybackRate === "function") {
          ytPlayer.setPlaybackRate(settings.rate);
        }
        saveSettings();
        updateNowPlayingUi();
        currentScreen.items = openOptionsItems();
        renderScreen();
      }
    },
    {
      label: "Desconectar pendrive virtual",
      meta: `${externalTracks.length}`,
      action: () => {
        externalTracks = [];
        syncCombinedTracks();
        queue = [...tracks];
        notify("Lista USB liberada");
        goRoot();
      }
    },
    {
      label: "Borrar favoritos online",
      meta: `${streamLinks.length}`,
      action: () => {
        streamLinks = [];
        saveStreamLinks();
        notify("Favoritos online borrados");
        goRoot();
      }
    },
    {
      label: "Borrar guardadas offline",
      meta: "VACIAR",
      action: async () => {
        stopAllPlayback();
        audio.removeAttribute("src");
        currentTrackId = null;
        await clearDbTracks();
        await loadTracksFromDb();
        queue = [...tracks];
        notify("Memoria local vaciada");
        goRoot();
      }
    }
  ];
}

function openOptionsMenu() {
  pushScreen("opts", "OPCIONES", openOptionsItems());
}

function openNowPlaying() {
  isNowPlayingScreen = true;
  renderScreen();
}

function isAnyPlaying() {
  if (activeMode === "yt-fallback" && ytPlayer && ytReady && typeof ytPlayer.getPlayerState === "function") {
    return ytPlayer.getPlayerState() === 1;
  }
  if (activeMode === "spotify") return true;
  return !audio.paused;
}

function renderScreen() {
  const playing = isAnyPlaying();
  if (activeMode === "online-audio" || activeMode === "yt-fallback") {
    statusRightEl.textContent = playing ? "ONLINE" : "PAUSA";
  } else if (activeMode === "spotify") {
    statusRightEl.textContent = "SPOTIFY";
  } else if (playing) {
    const activeTr = tracks.find((t) => t.id === currentTrackId);
    statusRightEl.textContent = activeTr && activeTr.isExternal ? "USB PLAY" : "SONANDO";
  } else {
    statusRightEl.textContent = externalTracks.length ? "USB LISTO" : "OFFLINE";
  }

  if (isNowPlayingScreen) {
    headerTitleEl.textContent = "REPRODUCIENDO";
    menuViewEl.classList.add("hidden");
    nowPlayingViewEl.classList.remove("hidden");
    ctxLeftEl.textContent = "◀▶ ANT/SIG · MENU: LISTA";
    ctxRightEl.textContent = "OK: PLAY/PAUSA";
    updateNowPlayingUi();
    return;
  }

  headerTitleEl.textContent = currentScreen.title;
  nowPlayingViewEl.classList.add("hidden");
  menuViewEl.classList.remove("hidden");

  if (currentScreen.id === "root") {
    currentScreen.items = buildRootMenu();
  }

  const activeItem = currentScreen.items[currentScreen.cursor];
  ctxLeftEl.textContent = navStack.length ? "◀ / MENU: VOLVER" : "▲▼: MOVER";
  ctxRightEl.textContent = activeItem && activeItem.isTrack ? "OK: PLAY" : "OK / ▶: ENTRAR";

  menuListEl.innerHTML = "";
  currentScreen.items.forEach((item, idx) => {
    const li = document.createElement("li");
    li.className = "menu-item" + (idx === currentScreen.cursor ? " active" : "");
    li.innerHTML = `<span class="menu-item-label">${escapeHtml(item.label)}</span><span class="menu-item-meta">${escapeHtml(item.meta || "")}</span>`;
    li.onclick = () => {
      currentScreen.cursor = idx;
      renderScreen();
      item.action();
    };
    menuListEl.appendChild(li);
  });

  const activeEl = menuListEl.children[currentScreen.cursor];
  if (activeEl) activeEl.scrollIntoView({ block: "nearest" });
}

function updateNowPlayingUi() {
  const spotifyBox = document.getElementById("spotifyEmbedBox");
  const progWrap = document.getElementById("npProgressWrap");
  const flagsWrap = document.getElementById("npFooterFlags");

  if (activeMode === "spotify") {
    const st = streamLinks.find((s) => s.id === currentTrackId);
    document.getElementById("npFolder").textContent = "STREAMING · SPOTIFY";
    document.getElementById("npTitle").textContent = st ? st.name : "Spotify";
    document.getElementById("npArtist").textContent = "Controla desde el reproductor inferior";
    spotifyBox.classList.remove("hidden");
    progWrap.classList.add("hidden");
    flagsWrap.classList.add("hidden");
    return;
  }

  spotifyBox.classList.add("hidden");
  progWrap.classList.remove("hidden");
  flagsWrap.classList.remove("hidden");

  if (activeMode === "online-audio" || activeMode === "yt-fallback") {
    const st = streamLinks.find((s) => s.id === currentTrackId);
    document.getElementById("npFolder").textContent =
      activeMode === "online-audio" ? "ONLINE · 2DO PLANO (0 MB)" : "ONLINE · MODO WEB";
    document.getElementById("npTitle").textContent = currentOnlineMeta
      ? currentOnlineMeta.title
      : st
      ? st.name
      : "Cargando...";
    document.getElementById("npArtist").textContent =
      currentOnlineMeta && currentOnlineMeta.author
        ? currentOnlineMeta.author
        : "Opciones > Guardar pista online actual";
    document.getElementById("npStateFlag").textContent = isAnyPlaying() ? "PLAY" : "PAUSA";
    document.getElementById("npLoopFlag").textContent = `REP: ${settings.loop ? "ON" : "OFF"}`;
    document.getElementById("npRateFlag").textContent = `${settings.rate}X`;
    return;
  }

  const tr = tracks.find((t) => t.id === currentTrackId);
  const originPrefix = tr && tr.isExternal ? "USB · " : "CARPETA: ";
  document.getElementById("npFolder").textContent = tr ? `${originPrefix}${(tr.folder || "General").toUpperCase()}` : "CARPETA: -";
  document.getElementById("npTitle").textContent = tr ? tr.title : "Sin pista seleccionada";
  document.getElementById("npArtist").textContent = tr
    ? (tr.isExternal ? "Lectura directa (0 MB usados)" : `Reproducciones: ${tr.plays || 0}`)
    : "Usa Buscador online o abre pendrive";
  document.getElementById("npStateFlag").textContent = audio.paused ? "PAUSA" : "PLAY";
  document.getElementById("npLoopFlag").textContent = `REP: ${settings.loop ? "ON" : "OFF"}`;
  document.getElementById("npRateFlag").textContent = `${settings.rate}X`;
}

async function playFromList(list, trackId) {
  stopAllPlayback();
  activeMode = "local";
  currentOnlineMeta = null;
  queue = [...list];
  const tr = tracks.find((t) => t.id === trackId);
  if (!tr) return;

  currentTrackId = tr.id;
  tr.plays = (tr.plays || 0) + 1;
  if (!tr.isExternal) {
    await putTrackInDb(tr);
  }

  if (currentBlobUrl) URL.revokeObjectURL(currentBlobUrl);
  currentBlobUrl = URL.createObjectURL(tr.blob);

  audio.src = currentBlobUrl;
  audio.playbackRate = settings.rate;
  audio.loop = settings.loop;
  audio.play()
    .then(() => {
      updateMediaSession(tr.title, tr.folder || "BentoMusic", tr.isExternal ? "USB" : "Offline");
    })
    .catch(() => {
      notify("Error al leer archivo");
    });

  openNowPlaying();
}

function playNextTrack() {
  if (activeMode === "online-audio" && onlineQueue.length && currentOnlineMeta) {
    const idx = onlineQueue.findIndex((t) => t.videoId === currentOnlineMeta.videoId);
    const next = onlineQueue[(idx + 1) % onlineQueue.length];
    if (next) playOnlineVideoResult(next);
    return;
  }
  if (activeMode === "yt-fallback" && ytPlayer && ytReady && typeof ytPlayer.nextVideo === "function") {
    ytPlayer.nextVideo();
    return;
  }
  if (!queue.length) queue = [...tracks];
  if (!queue.length) {
    notify("No hay canciones cargadas");
    return;
  }
  const idx = queue.findIndex((t) => t.id === currentTrackId);
  const next = queue[(idx + 1) % queue.length];
  if (next) playFromList(queue, next.id);
}

function playPrevTrack() {
  if (activeMode === "online-audio" && onlineQueue.length && currentOnlineMeta) {
    if (audio.currentTime > 4) {
      audio.currentTime = 0;
      return;
    }
    const idx = onlineQueue.findIndex((t) => t.videoId === currentOnlineMeta.videoId);
    const prev = onlineQueue[(idx - 1 + onlineQueue.length) % onlineQueue.length];
    if (prev) playOnlineVideoResult(prev);
    return;
  }
  if (activeMode === "yt-fallback" && ytPlayer && ytReady && typeof ytPlayer.previousVideo === "function") {
    ytPlayer.previousVideo();
    return;
  }
  if (!queue.length) queue = [...tracks];
  if (!queue.length) {
    notify("No hay canciones cargadas");
    return;
  }
  if (audio.currentTime > 4) {
    audio.currentTime = 0;
    return;
  }
  const idx = queue.findIndex((t) => t.id === currentTrackId);
  const prev = queue[(idx - 1 + queue.length) % queue.length];
  if (prev) playFromList(queue, prev.id);
}

function moveCursor(step) {
  if (isNowPlayingScreen) {
    if (activeMode === "yt-fallback" && ytPlayer && ytReady && typeof ytPlayer.getCurrentTime === "function") {
      ytPlayer.seekTo(Math.max(0, ytPlayer.getCurrentTime() + step * 5), true);
      return;
    }
    if (isFinite(audio.duration) && audio.duration > 0) {
      audio.currentTime = Math.max(0, Math.min(audio.duration, audio.currentTime + step * 5));
    }
    return;
  }
  const len = currentScreen.items.length;
  if (!len) return;
  currentScreen.cursor = (currentScreen.cursor + step + len) % len;
  renderScreen();
}

function stepBackMenu() {
  if (isNowPlayingScreen) {
    isNowPlayingScreen = false;
    renderScreen();
    return true;
  }
  if (navStack.length) {
    currentScreen = navStack.pop();
    renderScreen();
    return true;
  }
  return false;
}

document.getElementById("btnUp").onclick = () => moveCursor(-1);
document.getElementById("btnDown").onclick = () => moveCursor(1);

document.getElementById("btnPrev").onclick = () => {
  if (isNowPlayingScreen) {
    playPrevTrack();
    return;
  }
  if (!stepBackMenu()) {
    moveCursor(-1);
  }
};

document.getElementById("btnNext").onclick = () => {
  if (isNowPlayingScreen) {
    playNextTrack();
    return;
  }
  const item = currentScreen.items[currentScreen.cursor];
  if (item && item.action) item.action();
};

document.getElementById("btnMenu").onclick = () => {
  if (!stepBackMenu()) goRoot();
};

document.getElementById("btnSelect").onclick = () => {
  if (isNowPlayingScreen) {
    togglePlayPause();
    return;
  }
  const item = currentScreen.items[currentScreen.cursor];
  if (item && item.action) item.action();
};

document.getElementById("btnPlayPause").onclick = togglePlayPause;

function togglePlayPause() {
  if (activeMode === "yt-fallback" && ytPlayer && ytReady) {
    if (isAnyPlaying()) {
      ytPlayer.pauseVideo();
    } else {
      ytPlayer.playVideo();
    }
    renderScreen();
    return;
  }
  if (!audio.src) {
    if (tracks.length) {
      playFromList(tracks, tracks[0].id);
    } else if (streamLinks.length) {
      playStreamItem(streamLinks[0]);
    } else {
      openOnlineSearchPrompt();
    }
    return;
  }
  if (audio.paused) {
    audio.play().catch(() => {});
  } else {
    audio.pause();
  }
  renderScreen();
}

(function setupWheelGesture() {
  const wheel = document.getElementById("clickWheel");
  let lastAngle = null;
  let deltaAcc = 0;

  function calcAngle(x, y) {
    const r = wheel.getBoundingClientRect();
    return (Math.atan2(y - (r.top + r.height / 2), x - (r.left + r.width / 2)) * 180) / Math.PI;
  }

  wheel.addEventListener("pointerdown", (e) => {
    if (e.target.closest("button")) return;
    lastAngle = calcAngle(e.clientX, e.clientY);
    deltaAcc = 0;
  });

  wheel.addEventListener("pointermove", (e) => {
    if (lastAngle === null) return;
    const angle = calcAngle(e.clientX, e.clientY);
    let diff = angle - lastAngle;
    if (diff > 180) diff -= 360;
    if (diff < -180) diff += 360;
    lastAngle = angle;
    deltaAcc += diff;

    if (deltaAcc >= 24) {
      moveCursor(1);
      deltaAcc = 0;
    } else if (deltaAcc <= -24) {
      moveCursor(-1);
      deltaAcc = 0;
    }
  });

  window.addEventListener("pointerup", () => {
    lastAngle = null;
    deltaAcc = 0;
  });
})();

function mountExternalFiles(fileList) {
  const audioFiles = [...fileList].filter(
    (f) => f.type.startsWith("audio/") || /\.(mp3|m4a|wav|ogg|flac|aac)$/i.test(f.name)
  );
  if (!audioFiles.length) {
    notify("No se detectaron archivos de audio en el USB");
    return;
  }

  const now = Date.now();
  externalTracks = audioFiles.map((file, i) => {
    const relPath = file.webkitRelativePath || "";
    const parts = relPath.split("/").filter(Boolean);
    const folderName = parts.length >= 2 ? parts[parts.length - 2] : "Pendrive";
    const cleanTitle = file.name.replace(/\.[^/.]+$/, "");
    return {
      id: `usb-${now}-${i}`,
      title: cleanTitle,
      folder: folderName,
      plays: 0,
      isExternal: true,
      blob: file
    };
  });

  syncCombinedTracks();
  queue = [...externalTracks];
  notify(`${externalTracks.length} pistas listas desde USB (0 MB)`);
  goRoot();
}

async function importAudioFiles(fileList) {
  const audioFiles = [...fileList].filter(
    (f) => f.type.startsWith("audio/") || /\.(mp3|m4a|wav|ogg|flac|aac)$/i.test(f.name)
  );
  if (!audioFiles.length) {
    notify("No se detectaron archivos de audio");
    return;
  }

  notify(`Guardando ${audioFiles.length} pistas offline...`);
  const now = Date.now();

  for (let i = 0; i < audioFiles.length; i++) {
    const file = audioFiles[i];
    const relPath = file.webkitRelativePath || "";
    const parts = relPath.split("/").filter(Boolean);
    const folderName = parts.length >= 2 ? parts[parts.length - 2] : "General";
    const cleanTitle = file.name.replace(/\.[^/.]+$/, "");

    await putTrackInDb({
      id: `${now}-${i}-${Math.random().toString(36).slice(2, 7)}`,
      title: cleanTitle,
      folder: folderName,
      plays: 0,
      isExternal: false,
      blob: file
    });
  }

  await loadTracksFromDb();
  queue = [...tracks];
  notify(`${audioFiles.length} canciones guardadas offline`);
  goRoot();
}

usbPicker.onchange = (e) => {
  mountExternalFiles(e.target.files);
  e.target.value = "";
};

document.getElementById("filePicker").onchange = (e) => {
  importAudioFiles(e.target.files);
  e.target.value = "";
};

document.getElementById("folderPicker").onchange = (e) => {
  importAudioFiles(e.target.files);
  e.target.value = "";
};

audio.ontimeupdate = () => {
  if ((activeMode !== "local" && activeMode !== "online-audio") || !isFinite(audio.duration) || audio.duration <= 0) return;
  const pct = (audio.currentTime / audio.duration) * 100;
  document.getElementById("npBarFill").style.width = `${pct}%`;
  document.getElementById("npCurrentTime").textContent = formatTime(audio.currentTime);
  document.getElementById("npDuration").textContent = formatTime(audio.duration);
};

audio.onplay = () => renderScreen();
audio.onpause = () => renderScreen();
audio.onended = () => {
  if (!settings.loop) playNextTrack();
};

document.getElementById("npBarBg").onclick = (e) => {
  const rect = e.currentTarget.getBoundingClientRect();
  const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
  if (activeMode === "yt-fallback" && ytPlayer && ytReady && typeof ytPlayer.getDuration === "function") {
    ytPlayer.seekTo(ratio * ytPlayer.getDuration(), true);
    return;
  }
  if (!isFinite(audio.duration) || audio.duration <= 0) return;
  audio.currentTime = ratio * audio.duration;
};

function escapeHtml(str) {
  return String(str).replace(/[&<>"']/g, (m) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[m]));
}

(function setupMobileBackGuard() {
  if (!history.state || !history.state.bentoMusicGuard) {
    history.replaceState({ bentoMusicGuard: true }, "");
    history.pushState({ bentoMusicGuard: true, guard: 1 }, "");
  }

  window.addEventListener("popstate", () => {
    if (stepBackMenu()) {
      history.pushState({ bentoMusicGuard: true, guard: 1 }, "");
      return;
    }
    if (window.parent && window.parent !== window) {
      window.parent.postMessage({ type: "BENTOKIT_GO_HOME" }, "*");
      history.pushState({ bentoMusicGuard: true, guard: 1 }, "");
    }
  });
})();

loadTracksFromDb().then(() => {
  goRoot();
});

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  });
}
