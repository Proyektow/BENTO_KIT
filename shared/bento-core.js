(function (global) {
  "use strict";

  const PERSIST_ASKED_KEY = "bentokit_persist_asked_v1";
  const HANDOFF_DB_NAME = "BentoHandoffDB_v1";
  const HANDOFF_STORE = "items";

  const BACKUP_REGISTRY = {
    pdf: {
      name: "Bento PDF",
      lsKeys: ["bentopdf_prefs_v1"],
      dbs: [
        { name: "BentoPdfDB_v1", version: 1, stores: ["signatures", "recentDocs", "editorDrafts"] }
      ]
    },
    folio: {
      name: "Bento Folio",
      lsKeys: ["bentofolio_prefs_v1"],
      dbs: [
        { name: "BentoFolioDB_v1", version: 1, stores: ["pages", "recentPdfs"] }
      ]
    },
    scaner: {
      name: "Bento Scaner+",
      lsKeys: ["bentoscaner_prefs_v1", "bentoscaner_qr_history_v1"],
      dbs: [
        { name: "BentoScanerDB_v1", version: 1, stores: ["pages"] }
      ]
    },
    claves: {
      name: "Bento Claves",
      lsKeys: ["bentok_vault_v1", "bentoclaves_prefs_v1"],
      dbs: [
        { name: "BentoClavesDB_v1", version: 1, stores: ["vaultBackup"] }
      ]
    },
    notas: {
      name: "Bento Notas",
      lsKeys: [
        "bento_notas_pad_v1",
        "bento_notas_pinned_v1",
        "bento_notas_contacts_v1",
        "bento_notas_checks_v1",
        "bento_notas_lists_v2",
        "bento_notas_prefs_v1"
      ],
      dbs: [
        { name: "BentoNotasDB_v1", version: 1, stores: ["snapshots"] }
      ]
    },
    gps: {
      name: "Bento GPS",
      lsKeys: ["bento_gps_pins", "bento_gps_park_end", "bento_gps_prefs_v1"],
      dbs: [
        { name: "BentoGpsDB_v1", version: 1, stores: ["tracks"] }
      ]
    },
    voz: {
      name: "Bento Voz",
      lsKeys: ["bentovoz_prefs_v1"],
      dbs: [
        { name: "BentoVozDB_v1", version: 1, stores: ["clips"] }
      ]
    },
    transfer: {
      name: "Bento Transfer",
      lsKeys: ["bento_transfer_fav_pin", "bento_transfer_rooms_v1", "bento_transfer_prefs_v1"],
      dbs: [
        { name: "BentoTransferDB_v1", version: 1, stores: ["inbox"] }
      ]
    },
    count: {
      name: "Bento Count",
      lsKeys: [
        "bentocount_tx_v1",
        "bentocount_rec_v1",
        "bentocount_cap_v1",
        "bentocount_goals_v1",
        "bentocount_catlimits_v1",
        "bentocount_habits_v1",
        "bentocount_sessions_v1",
        "bentocount_prefs_v1"
      ],
      dbs: [
        { name: "BentoCountDB_v1", version: 1, stores: ["receipts"] }
      ]
    },
    nutri: {
      name: "Bento Nutri",
      lsKeys: [
        "bentonutri_history_v2",
        "bentonutri_approved_v1",
        "bentonutri_blacklist_v1",
        "bentonutri_prefs_v1",
        "bentonutri_prices_v1",
        "bentonutri_cart_v1",
        "bentonutri_cart_limit_v1",
        "bentonutri_pantry_v1",
        "bentonutri_super",
        "bentonutri_diary_v1",
        "bentonutri_goals_v1",
        "bentonutri_recipes_v1",
        "bentonutri_body_v1",
        "bentonutri_favmeals_v1"
      ],
      dbs: [
        { name: "BentoNutriDB_v1", version: 1, stores: ["snapshots"] }
      ]
    },
    music: {
      name: "Bento Music",
      lsKeys: ["bentomusic_settings_v1", "bentomusic_streams_v1", "bentomusic_search_hist_v1"],
      dbs: [
        { name: "BentoMusicDB_v1", version: 1, stores: ["tracks"] }
      ]
    },
    calc: {
      name: "Bento Calc",
      lsKeys: ["bentocalc_tape_v1", "bentocalc_rates_v1", "bentocalc_prefs_v1"],
      dbs: [
        { name: "BentoCalcDB_v1", version: 1, stores: ["history"] }
      ]
    },
    split: {
      name: "Bento Split",
      lsKeys: ["bentosplit_groups_v1", "bentosplit_prefs_v1"],
      dbs: [
        { name: "BentoSplitDB_v1", version: 1, stores: ["archives"] }
      ]
    }
  };

  let deferredInstallPrompt = null;
  let backGuardInstalled = false;
  let customBackHandler = null;
  let currentAppId = "hub";
  let lastBackExitTs = 0;
  let barControls = null;

  // =========================================================================
  // 0. MODO CLARO ÚNICO ESTRICTO (LIMPIEZA DE RESTOS DE MODO OSCURO)
  // =========================================================================
  function enforceLightPalette() {
    try {
      localStorage.removeItem("bentokit_theme_v1");
    } catch (e) {}
    if (document.documentElement) {
      document.documentElement.removeAttribute("data-theme");
    }
    if (document.body) {
      document.body.classList.remove("theme-dark");
    }
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute("content", "#f5f5f3");
    }
  }
  enforceLightPalette();
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", enforceLightPalette);
  }

  // =========================================================================
  // 1. UTILIDADES DE ALMACENAMIENTO SEGURO Y HELPERS
  // =========================================================================
  const storage = {
    getRaw(key, fallback = null) {
      try {
        const val = localStorage.getItem(key);
        return val === null ? fallback : val;
      } catch (e) {
        return fallback;
      }
    },
    setRaw(key, value) {
      try {
        localStorage.setItem(key, String(value));
        return true;
      } catch (e) {
        toast("Memoria local llena. Exporta una copia o libera espacio.");
        return false;
      }
    },
    getJson(key, fallback) {
      try {
        const raw = localStorage.getItem(key);
        if (!raw) return fallback;
        return JSON.parse(raw);
      } catch (e) {
        return fallback;
      }
    },
    setJson(key, value) {
      try {
        localStorage.setItem(key, JSON.stringify(value));
        return true;
      } catch (e) {
        toast("No se pudo guardar en local (almacenamiento lleno).");
        return false;
      }
    },
    remove(key) {
      try {
        localStorage.removeItem(key);
      } catch (e) {}
    }
  };

  function debounce(fn, delayMs = 80) {
    let t = null;
    return function (...args) {
      clearTimeout(t);
      t = setTimeout(() => fn.apply(this, args), delayMs);
    };
  }

  function getActionParam() {
    try {
      return new URLSearchParams(global.location.search).get("action") || "";
    } catch (e) {
      return "";
    }
  }

  // =========================================================================
  // 2. INDEXEDDB WRAPPER LIGERO
  // =========================================================================
  const idb = {
    open(dbName, version, onUpgrade) {
      return new Promise((resolve, reject) => {
        if (!("indexedDB" in global)) {
          return reject(new Error("IndexedDB no disponible"));
        }
        const req = indexedDB.open(dbName, version || 1);
        req.onupgradeneeded = (ev) => {
          const db = req.result;
          if (typeof onUpgrade === "function") onUpgrade(db, ev);
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error || new Error("Error abriendo IndexedDB"));
      });
    },
    getAll(db, storeName) {
      return new Promise((resolve, reject) => {
        if (!db.objectStoreNames.contains(storeName)) return resolve([]);
        const tx = db.transaction(storeName, "readonly");
        const req = tx.objectStore(storeName).getAll();
        req.onsuccess = () => resolve(req.result || []);
        req.onerror = () => reject(req.error);
      });
    },
    get(db, storeName, key) {
      return new Promise((resolve, reject) => {
        if (!db.objectStoreNames.contains(storeName)) return resolve(undefined);
        const tx = db.transaction(storeName, "readonly");
        const req = tx.objectStore(storeName).get(key);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
    },
    put(db, storeName, value, key) {
      return new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, "readwrite");
        const store = tx.objectStore(storeName);
        if (key !== undefined && !store.keyPath) {
          store.put(value, key);
        } else {
          store.put(value);
        }
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    },
    del(db, storeName, key) {
      return new Promise((resolve, reject) => {
        if (!db.objectStoreNames.contains(storeName)) return resolve();
        const tx = db.transaction(storeName, "readwrite");
        tx.objectStore(storeName).delete(key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    },
    clear(db, storeName) {
      return new Promise((resolve, reject) => {
        if (!db.objectStoreNames.contains(storeName)) return resolve();
        const tx = db.transaction(storeName, "readwrite");
        tx.objectStore(storeName).clear();
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    }
  };

  async function ensureRegisteredDb(dbSpec) {
    return idb.open(dbSpec.name, dbSpec.version || 1, (db) => {
      (dbSpec.stores || []).forEach((st) => {
        if (!db.objectStoreNames.contains(st)) {
          db.createObjectStore(st, { keyPath: "id" });
        }
      });
    });
  }

  // =========================================================================
  // 3. PUENTE INTER-APLICACIONES LOCAL (INDEXEDDB HANDOFF STORE)
  // =========================================================================
  function openHandoffDb() {
    return idb.open(HANDOFF_DB_NAME, 1, (db) => {
      if (!db.objectStoreNames.contains(HANDOFF_STORE)) {
        db.createObjectStore(HANDOFF_STORE, { keyPath: "id" });
      }
    });
  }

  const handoff = {
    async send(payload) {
      if (!payload || !payload.targetApp || !payload.blob) {
        throw new Error("Falta el documento o la aplicación de destino.");
      }
      const db = await openHandoffDb();
      const record = {
        id: payload.targetApp,
        targetApp: payload.targetApp,
        sourceApp: payload.sourceApp || currentAppId,
        kind: payload.kind || "pdf",
        filename: payload.filename || "documento.pdf",
        mime: payload.mime || payload.blob.type || "application/pdf",
        blob: payload.blob,
        targetAction: payload.targetAction || "",
        meta: payload.meta || {},
        createdAt: Date.now()
      };
      await idb.put(db, HANDOFF_STORE, record);
      db.close();

      if (payload.navigate !== false) {
        const actionSuffix = record.targetAction ? `?action=${encodeURIComponent(record.targetAction)}` : "";
        if (global.parent && global.parent !== global) {
          global.parent.postMessage(
            { type: "BENTOKIT_OPEN_APP", appId: record.targetApp, action: record.targetAction || "" },
            "*"
          );
        } else {
          global.location.href = `../${record.targetApp}/index.html${actionSuffix}`;
        }
      }
      return record;
    },
    async consume(targetApp) {
      try {
        const db = await openHandoffDb();
        const rec = await idb.get(db, HANDOFF_STORE, targetApp);
        if (rec) {
          await idb.del(db, HANDOFF_STORE, targetApp);
        }
        db.close();
        if (!rec) return null;
        if (rec.createdAt && Date.now() - rec.createdAt > 30 * 60 * 1000) {
          return null;
        }
        return rec;
      } catch (e) {
        return null;
      }
    }
  };

  // =========================================================================
  // 4. ALMACENAMIENTO PERSISTENTE AUTOMÁTICO
  // =========================================================================
  async function requestPersistentStorage(silent = true) {
    if (!navigator.storage || typeof navigator.storage.persist !== "function") {
      return false;
    }
    try {
      const already = await navigator.storage.persisted();
      if (already) return true;
      const granted = await navigator.storage.persist();
      storage.setRaw(PERSIST_ASKED_KEY, granted ? "1" : "0");
      if (!silent) {
        toast(granted
          ? "Almacenamiento protegido contra borrado automático."
          : "El navegador no concedió bloqueo persistente; usa Copias de Seguridad.");
      }
      return granted;
    } catch (e) {
      return false;
    }
  }

  async function getStorageStatus() {
    let persisted = false;
    let usageBytes = 0;
    let quotaBytes = 0;
    try {
      if (navigator.storage) {
        if (typeof navigator.storage.persisted === "function") {
          persisted = await navigator.storage.persisted();
        }
        if (typeof navigator.storage.estimate === "function") {
          const est = await navigator.storage.estimate();
          usageBytes = est.usage || 0;
          quotaBytes = est.quota || 0;
        }
      }
    } catch (e) {}
    return { persisted, usageBytes, quotaBytes };
  }

  function armAutoPersist() {
    const handler = () => {
      requestPersistentStorage(true);
    };
    global.addEventListener("pointerdown", handler, { once: true, passive: true });
    global.addEventListener("keydown", handler, { once: true, passive: true });
  }
  armAutoPersist();

  // =========================================================================
  // 5. TOAST, DESCARGA, COMPARTIR NATIVO Y PORTAPAPELES
  // =========================================================================
  function toast(msg, durationMs = 3000) {
    let el = document.getElementById("bkToast");
    if (!el) {
      el = document.createElement("div");
      el.id = "bkToast";
      el.className = "bk-toast";
      el.setAttribute("role", "status");
      el.setAttribute("aria-live", "polite");
      document.body.appendChild(el);
    }
    el.textContent = msg;
    el.classList.add("show");
    clearTimeout(el._timer);
    el._timer = setTimeout(() => el.classList.remove("show"), durationMs);
  }

  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename || "archivo";
    a.style.display = "none";
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
      a.remove();
      URL.revokeObjectURL(url);
    }, 5000);
  }

  async function shareFile(blob, filename, title = "BentoKit", text = "") {
    try {
      const file = new File([blob], filename, { type: blob.type || "application/octet-stream" });
      if (navigator.canShare && navigator.canShare({ files: [file] }) && typeof navigator.share === "function") {
        await navigator.share({ title, text, files: [file] });
        toast("Archivo compartido.");
        return true;
      }
    } catch (e) {
      if (e && e.name === "AbortError") return false;
    }
    downloadBlob(blob, filename);
    toast("Descargado en tu dispositivo (tu navegador no admite envío directo).");
    return false;
  }

  async function shareText(title, text, url) {
    if (typeof navigator.share === "function") {
      try {
        await navigator.share({ title, text, url });
        return true;
      } catch (e) {
        if (e && e.name === "AbortError") return false;
      }
    }
    return copyText(url ? `${text}\n${url}` : text, "Copiado al portapapeles");
  }

  async function copyText(text, successMsg = "Copiado al portapapeles") {
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
        await navigator.clipboard.writeText(text);
        if (successMsg) toast(successMsg);
        return true;
      }
    } catch (e) {}
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand("copy");
      ta.remove();
      if (ok && successMsg) toast(successMsg);
      return ok;
    } catch (e) {
      toast("No se pudo copiar al portapapeles.");
      return false;
    }
  }

  function escapeHtml(str) {
    return String(str == null ? "" : str).replace(/[&<>"']/g, (m) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;"
    }[m]));
  }

  function formatBytes(bytes) {
    if (!bytes || bytes < 1024) return `${Math.round(bytes || 0)} B`;
    if (bytes < 1048576) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / 1048576).toFixed(2)} MB`;
  }

  // =========================================================================
  // 6. INSTALACIÓN PWA INDEPENDIENTE (ANDROID, IPHONE, ESCRITORIO)
  // =========================================================================
  function isStandalone() {
    return (
      (global.matchMedia && global.matchMedia("(display-mode: standalone)").matches) ||
      global.navigator.standalone === true
    );
  }

  global.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
  });

  global.addEventListener("appinstalled", () => {
    deferredInstallPrompt = null;
    toast("Aplicación instalada en tu pantalla de inicio.");
  });

  async function openInstallModal(appName) {
    const cleanName = appName || document.title.split("·")[0].trim() || "esta aplicación";
    const inIframe = global.parent && global.parent !== global;

    if (inIframe) {
      const targetUrl = global.location.href;
      global.open(targetUrl, "_blank", "noopener");
      toast(`Abriendo ${cleanName} en pestaña propia para instalarla por separado.`);
      return;
    }

    if (deferredInstallPrompt) {
      try {
        deferredInstallPrompt.prompt();
        const choice = await deferredInstallPrompt.userChoice;
        if (choice && choice.outcome === "accepted") {
          deferredInstallPrompt = null;
          return;
        }
      } catch (e) {}
    }

    const existing = document.getElementById("bkInstallModal");
    if (existing) existing.remove();

    const ua = navigator.userAgent || "";
    const isIos = /iPad|iPhone|iPod/i.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    const isAndroid = /Android/i.test(ua);

    const overlay = document.createElement("div");
    overlay.id = "bkInstallModal";
    overlay.className = "bk-modal-overlay open";
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");

    let stepsHtml = "";
    if (isIos) {
      stepsHtml = `
        <p><strong>En iPhone o iPad (Safari):</strong></p>
        <ol class="bk-install-steps">
          <li>Pulsa el botón <strong>Compartir</strong> (cuadrado con flecha hacia arriba) en la barra inferior de Safari.</li>
          <li>Desliza hacia abajo y elige <strong>Añadir a pantalla de inicio</strong>.</li>
          <li>Confirma pulsando <strong>Añadir</strong>. Se creará un acceso independiente solo para <strong>${escapeHtml(cleanName)}</strong>.</li>
        </ol>
      `;
    } else if (isAndroid) {
      stepsHtml = `
        <p><strong>En Android (Chrome / Brave / Edge):</strong></p>
        <ol class="bk-install-steps">
          <li>Pulsa el menú de <strong>tres puntos (⋮)</strong> arriba a la derecha.</li>
          <li>Selecciona <strong>Instalar aplicación</strong> o <strong>Añadir a pantalla de inicio</strong>.</li>
          <li>Cada módulo tiene identificador propio: puedes instalar <strong>${escapeHtml(cleanName)}</strong> sin chocar con BentoKit Hub.</li>
        </ol>
      `;
    } else {
      stepsHtml = `
        <p><strong>En ordenador (Chrome / Edge / Brave):</strong></p>
        <ol class="bk-install-steps">
          <li>Busca el icono de <strong>Instalar</strong> en la parte derecha de la barra de direcciones (o menú ⋮ → Guardar y compartir → Instalar).</li>
          <li><strong>${escapeHtml(cleanName)}</strong> se abrirá en su propia ventana sin conexión y con sus propios datos locales.</li>
        </ol>
      `;
    }

    overlay.innerHTML = `
      <div class="bk-modal-box">
        <div class="bk-modal-head">
          <h2>Instalar ${escapeHtml(cleanName)} por separado</h2>
          <button type="button" class="bk-btn bk-btn-sm" id="bkCloseInstall">Cerrar</button>
        </div>
        <div class="bk-modal-section">
          ${stepsHtml}
          <p style="color:var(--muted);">Estado actual: ${isStandalone() ? "Ya ejecutándose como app instalada." : "Ejecutándose en navegador."}</p>
        </div>
      </div>
    `;

    overlay.addEventListener("click", (e) => {
      if (e.target === overlay) overlay.remove();
    });
    overlay.querySelector("#bkCloseInstall").onclick = () => overlay.remove();
    document.body.appendChild(overlay);
  }

  // =========================================================================
  // 7. MOTOR DE COPIA DE SEGURIDAD GLOBAL Y POR APP (.JSON / .ZIP)
  // =========================================================================
  function blobToBase64(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const res = String(reader.result || "");
        const idx = res.indexOf(",");
        resolve(idx >= 0 ? res.slice(idx + 1) : res);
      };
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });
  }

  function base64ToBlob(b64, mime) {
    const bin = atob(b64);
    const len = bin.length;
    const arr = new Uint8Array(len);
    for (let i = 0; i < len; i++) arr[i] = bin.charCodeAt(i);
    return new Blob([arr], { type: mime || "application/octet-stream" });
  }

  async function serializeRecordForJson(rec, blobHandler) {
    if (rec instanceof Blob) {
      return await blobHandler(rec);
    }
    if (Array.isArray(rec)) {
      const out = [];
      for (const item of rec) out.push(await serializeRecordForJson(item, blobHandler));
      return out;
    }
    if (rec && typeof rec === "object") {
      const out = {};
      for (const [k, v] of Object.entries(rec)) {
        out[k] = await serializeRecordForJson(v, blobHandler);
      }
      return out;
    }
    return rec;
  }

  async function deserializeRecordFromBackup(val, zipInstance) {
    if (val && typeof val === "object" && val.__bkBlob === true) {
      if (val.zipPath && zipInstance && zipInstance.file(val.zipPath)) {
        const u8 = await zipInstance.file(val.zipPath).async("uint8array");
        return new Blob([u8], { type: val.type || "application/octet-stream" });
      }
      if (val.base64) {
        return base64ToBlob(val.base64, val.type);
      }
      return null;
    }
    if (Array.isArray(val)) {
      const out = [];
      for (const item of val) out.push(await deserializeRecordFromBackup(item, zipInstance));
      return out;
    }
    if (val && typeof val === "object") {
      const out = {};
      for (const [k, v] of Object.entries(val)) {
        out[k] = await deserializeRecordFromBackup(v, zipInstance);
      }
      return out;
    }
    return val;
  }

  async function exportBackup(options = {}) {
    const scope = options.scope || "all";
    const format = options.format || "json";
    const includeBlobs = options.includeBlobs !== false;
    const targetApps = scope === "all" ? Object.keys(BACKUP_REGISTRY) : (BACKUP_REGISTRY[scope] ? [scope] : []);

    const zip = format === "zip" && global.JSZip ? new global.JSZip() : null;
    if (format === "zip" && !zip) {
      toast("JSZip no está cargado; generando copia en formato .JSON.");
    }

    const payload = {
      schema: "bentokit-backup-v1",
      scope,
      exportedAt: new Date().toISOString(),
      localStorage: {},
      indexedDB: {}
    };

    let blobCounter = 0;

    for (const appId of targetApps) {
      const spec = BACKUP_REGISTRY[appId];
      for (const lsKey of spec.lsKeys) {
        const raw = storage.getRaw(lsKey, null);
        if (raw !== null) {
          payload.localStorage[lsKey] = raw;
        }
      }

      for (const dbSpec of spec.dbs) {
        try {
          const db = await ensureRegisteredDb(dbSpec);
          const dbOut = {};
          for (const storeName of dbSpec.stores) {
            const rows = await idb.getAll(db, storeName);
            if (!rows.length) continue;
            const serializedRows = [];
            for (const row of rows) {
              const sRow = await serializeRecordForJson(row, async (blob) => {
                if (!includeBlobs) {
                  return { __bkBlob: true, omitted: true, size: blob.size, type: blob.type };
                }
                if (zip) {
                  blobCounter++;
                  const zipPath = `blobs/${dbSpec.name}/${storeName}/blob_${blobCounter}.bin`;
                  zip.file(zipPath, blob);
                  return { __bkBlob: true, zipPath, type: blob.type || "application/octet-stream", size: blob.size };
                }
                if (blob.size > 8 * 1024 * 1024) {
                  return { __bkBlob: true, omitted: true, size: blob.size, type: blob.type };
                }
                return {
                  __bkBlob: true,
                  base64: await blobToBase64(blob),
                  type: blob.type || "application/octet-stream",
                  size: blob.size
                };
              });
              serializedRows.push(sRow);
            }
            if (serializedRows.length) dbOut[storeName] = serializedRows;
          }
          db.close();
          if (Object.keys(dbOut).length) {
            payload.indexedDB[dbSpec.name] = dbOut;
          }
        } catch (e) {}
      }
    }

    const stamp = new Date().toISOString().slice(0, 10);
    const prefix = scope === "all" ? "BentoKit_Copia_Global" : `BentoKit_${scope}_Copia`;

    if (zip) {
      zip.file("backup.json", JSON.stringify(payload, null, 2));
      const zipBlob = await zip.generateAsync({ type: "blob" });
      downloadBlob(zipBlob, `${prefix}_${stamp}.zip`);
      toast("Copia de seguridad completa (.ZIP) exportada.");
      return { filename: `${prefix}_${stamp}.zip`, blob: zipBlob };
    }

    const jsonBlob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json;charset=utf-8" });
    downloadBlob(jsonBlob, `${prefix}_${stamp}.json`);
    toast("Copia de seguridad (.JSON) exportada.");
    return { filename: `${prefix}_${stamp}.json`, blob: jsonBlob };
  }

  async function importBackup(file, options = {}) {
    if (!file) throw new Error("Archivo no seleccionado.");
    let payload = null;
    let zipInstance = null;

    if (/\.zip$/i.test(file.name)) {
      if (!global.JSZip) throw new Error("La exportación/importación .ZIP requiere JSZip.");
      zipInstance = await global.JSZip.loadAsync(file);
      const manifestFile = zipInstance.file("backup.json");
      if (!manifestFile) throw new Error("El archivo ZIP no contiene backup.json válido.");
      payload = JSON.parse(await manifestFile.async("string"));
    } else {
      payload = JSON.parse(await file.text());
    }

    if (!payload || payload.schema !== "bentokit-backup-v1") {
      throw new Error("Formato de copia de seguridad no reconocido.");
    }

    const mode = options.mode || "replace";
    const allowedKeys = new Set();
    const dbSpecMap = {};
    const scopes = options.scope && options.scope !== "all" ? [options.scope] : Object.keys(BACKUP_REGISTRY);
    scopes.forEach((appId) => {
      const spec = BACKUP_REGISTRY[appId];
      if (!spec) return;
      spec.lsKeys.forEach((k) => allowedKeys.add(k));
      spec.dbs.forEach((d) => { dbSpecMap[d.name] = d; });
    });

    let restoredKeys = 0;
    let restoredRecords = 0;

    if (payload.localStorage && typeof payload.localStorage === "object") {
      Object.entries(payload.localStorage).forEach(([k, v]) => {
        if (k === "bentokit_theme_v1") return;
        if (allowedKeys.size === 0 || allowedKeys.has(k) || !options.scope || options.scope === "all") {
          storage.setRaw(k, v);
          restoredKeys++;
        }
      });
    }

    if (payload.indexedDB && typeof payload.indexedDB === "object") {
      for (const [dbName, storesObj] of Object.entries(payload.indexedDB)) {
        const spec = dbSpecMap[dbName];
        if (!spec) continue;
        const db = await ensureRegisteredDb(spec);
        for (const [storeName, rows] of Object.entries(storesObj || {})) {
          if (!db.objectStoreNames.contains(storeName) || !Array.isArray(rows)) continue;
          if (mode === "replace") {
            await idb.clear(db, storeName);
          }
          for (const rawRow of rows) {
            const restoredRow = await deserializeRecordFromBackup(rawRow, zipInstance);
            if (restoredRow) {
              await idb.put(db, storeName, restoredRow);
              restoredRecords++;
            }
          }
        }
        db.close();
      }
    }

    toast(`Copia restaurada (${restoredKeys} claves, ${restoredRecords} archivos/registros).`);
    return { restoredKeys, restoredRecords };
  }

  async function openBackupModal(options = {}) {
    const scope = options.scope || currentAppId || "all";
    const title = options.title || (scope === "all" ? "Copia de Seguridad Global" : `Copia local · ${BACKUP_REGISTRY[scope]?.name || scope}`);

    const prev = document.getElementById("bkBackupModal");
    if (prev) prev.remove();

    const st = await getStorageStatus();
    const pct = st.quotaBytes > 0 ? Math.min(100, Math.round((st.usageBytes / st.quotaBytes) * 100)) : 0;

    const overlay = document.createElement("div");
    overlay.id = "bkBackupModal";
    overlay.className = "bk-modal-overlay open";
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");

    const hasZip = !!global.JSZip;
    overlay.innerHTML = `
      <div class="bk-modal-box">
        <div class="bk-modal-head">
          <h2>${escapeHtml(title)}</h2>
          <button type="button" class="bk-btn bk-btn-sm" id="bkCloseBackup">Cerrar</button>
        </div>

        <div class="bk-modal-section">
          <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap;">
            <strong>Almacenamiento local del navegador</strong>
            <span class="bk-badge ${st.persisted ? "ok" : "warn"}">${st.persisted ? "Protegido (Persistente)" : "Estándar"}</span>
          </div>
          <div class="bk-storage-bar"><div class="bk-storage-fill" style="width:${pct}%"></div></div>
          <div style="display:flex; justify-content:space-between; color:var(--muted); font-size:0.64rem;">
            <span>Usado: ${formatBytes(st.usageBytes)}</span>
            <span>Disponible: ${st.quotaBytes ? formatBytes(st.quotaBytes) : "N/D"}</span>
          </div>
          ${!st.persisted ? `<button type="button" class="bk-btn bk-btn-sm" id="bkReqPersistBtn">Solicitar protección persistente</button>` : ""}
        </div>

        <div class="bk-modal-section">
          <strong>Exportar copia de seguridad</strong>
          <p style="color:var(--muted);">Guarda todos tus datos locales (${scope === "all" ? "todas las herramientas BentoKit" : BACKUP_REGISTRY[scope]?.name || scope}) para cambiar de móvil o evitar pérdidas al limpiar caché.</p>
          <div class="bk-btn-row">
            <button type="button" class="bk-btn bk-btn-accent" id="bkExportJsonBtn">Exportar .JSON</button>
            ${hasZip ? `<button type="button" class="bk-btn bk-btn-ok" id="bkExportZipBtn">Exportar .ZIP completo</button>` : ""}
          </div>
        </div>

        <div class="bk-modal-section">
          <strong>Importar / Restaurar copia</strong>
          <p style="color:var(--muted);">Carga un archivo <code>.json</code> o <code>.zip</code> exportado previamente desde BentoKit.</p>
          <div class="bk-btn-row">
            <label class="bk-btn" style="cursor:pointer;">
              Seleccionar .JSON / .ZIP
              <input type="file" id="bkImportFileInput" accept=".json,.zip,application/json,application/zip" hidden />
            </label>
          </div>
          <div id="bkBackupStatus" style="color:var(--ok); font-weight:700;"></div>
        </div>
      </div>
    `;

    overlay.addEventListener("click", (e) => {
      if (e.target === overlay) overlay.remove();
    });
    overlay.querySelector("#bkCloseBackup").onclick = () => overlay.remove();

    const persistBtn = overlay.querySelector("#bkReqPersistBtn");
    if (persistBtn) {
      persistBtn.onclick = async () => {
        await requestPersistentStorage(false);
        overlay.remove();
        openBackupModal(options);
      };
    }

    overlay.querySelector("#bkExportJsonBtn").onclick = async () => {
      const statusEl = overlay.querySelector("#bkBackupStatus");
      statusEl.textContent = "Preparando copia .JSON...";
      try {
        await exportBackup({ scope, format: "json", includeBlobs: true });
        statusEl.textContent = "Copia .JSON descargada correctamente.";
      } catch (e) {
        statusEl.textContent = "Error al exportar: " + e.message;
      }
    };

    const zipBtn = overlay.querySelector("#bkExportZipBtn");
    if (zipBtn) {
      zipBtn.onclick = async () => {
        const statusEl = overlay.querySelector("#bkBackupStatus");
        statusEl.textContent = "Empaquetando copia .ZIP (incluyendo archivos)...";
        try {
          await exportBackup({ scope, format: "zip", includeBlobs: true });
          statusEl.textContent = "Copia .ZIP descargada correctamente.";
        } catch (e) {
          statusEl.textContent = "Error al exportar ZIP: " + e.message;
        }
      };
    }

    overlay.querySelector("#bkImportFileInput").onchange = async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      const statusEl = overlay.querySelector("#bkBackupStatus");
      statusEl.textContent = "Restaurando datos...";
      try {
        const res = await importBackup(file, { scope: "all", mode: "replace" });
        statusEl.textContent = `Restaurado (${res.restoredKeys} ajustes y ${res.restoredRecords} archivos). Recargando...`;
        setTimeout(() => global.location.reload(), 900);
      } catch (err) {
        statusEl.style.color = "var(--accent)";
        statusEl.textContent = "Error al restaurar: " + err.message;
      }
      e.target.value = "";
    };

    document.body.appendChild(overlay);
  }

  // =========================================================================
  // 8. HOJA DE OPCIONES PROGRESIVA (⋮ OPCIONES)
  // =========================================================================
  function openOptionsSheet(options = {}) {
    const appId = options.appId || currentAppId || "hub";
    const appName = options.appName || "BentoKit";
    const isHub = !!options.isHub;
    const extraActions = Array.isArray(options.extraActions) ? options.extraActions : [];

    const prev = document.getElementById("bkOptionsSheet");
    if (prev) prev.remove();

    const overlay = document.createElement("div");
    overlay.id = "bkOptionsSheet";
    overlay.className = "bk-sheet-overlay open";
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");

    const box = document.createElement("div");
    box.className = "bk-sheet-box";
    box.innerHTML = `
      <div class="bk-sheet-head">
        <h2>Opciones · ${escapeHtml(appName)}</h2>
        <button type="button" class="bk-btn bk-btn-sm" id="bkCloseSheetBtn">Cerrar</button>
      </div>
      <div class="bk-sheet-list" id="bkSheetList"></div>
    `;

    const list = box.querySelector("#bkSheetList");

    function appendActionItem({ label, desc = "", badge = "", accent = false, onClick }) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "bk-sheet-item" + (accent ? " accent" : "");
      btn.innerHTML = `
        <span>
          <strong>${escapeHtml(label)}</strong>
          ${desc ? `<span class="bk-sheet-desc">${escapeHtml(desc)}</span>` : ""}
        </span>
        ${badge ? `<span class="bk-badge">${escapeHtml(badge)}</span>` : `<span>›</span>`}
      `;
      btn.onclick = () => {
        overlay.remove();
        if (typeof onClick === "function") onClick();
      };
      list.appendChild(btn);
    }

    extraActions.forEach((act) => {
      if (!act || (typeof act.visible === "function" && !act.visible())) return;
      appendActionItem(act);
    });

    appendActionItem({
      label: isHub ? "Copia de seguridad global (.JSON / .ZIP)" : "Copia de seguridad y almacenamiento",
      desc: "Exportar o restaurar datos locales sin conexión",
      badge: "Local",
      onClick: () => openBackupModal({ scope: isHub ? "all" : appId })
    });

    if (!isStandalone()) {
      appendActionItem({
        label: isHub ? "Instalar BentoKit Hub" : `Instalar ${appName} por separado`,
        desc: "Añadir acceso directo independiente en tu pantalla de inicio",
        badge: "PWA",
        accent: true,
        onClick: () => openInstallModal(appName)
      });
    }

    appendActionItem({
      label: "Proteger almacenamiento persistente",
      desc: "Evita que el navegador borre tus datos por poco espacio",
      badge: "Seguro",
      onClick: () => requestPersistentStorage(false)
    });

    overlay.addEventListener("click", (e) => {
      if (e.target === overlay) overlay.remove();
    });
    box.querySelector("#bkCloseSheetBtn").onclick = () => overlay.remove();
    overlay.appendChild(box);
    document.body.appendChild(overlay);
  }

  // =========================================================================
  // 9. NAVEGACIÓN POPSTATE + BARRA UTILITARIA ANTI-SATURACIÓN
  // =========================================================================
  function closeAnyOpenModal() {
    const bkOverlays = document.querySelectorAll(".bk-modal-overlay.open, .bk-sheet-overlay.open");
    if (bkOverlays.length) {
      bkOverlays.forEach((m) => m.remove());
      return true;
    }
    const openMods = document.querySelectorAll(".modal.open, .modal-overlay.open");
    if (openMods.length) {
      openMods.forEach((m) => m.classList.remove("open"));
      return true;
    }
    return false;
  }

  function initNavigation(options = {}) {
    currentAppId = options.appId || "hub";
    customBackHandler = typeof options.onBack === "function" ? options.onBack : null;

    if (backGuardInstalled || currentAppId === "hub") return;
    backGuardInstalled = true;

    try {
      if (!history.state || !history.state.bkAppGuard) {
        history.replaceState({ bkAppGuard: true, appId: currentAppId }, "");
        history.pushState({ bkAppGuard: true, appId: currentAppId, guard: 1 }, "");
      }
    } catch (e) {}

    global.addEventListener("popstate", () => {
      if (closeAnyOpenModal()) {
        try { history.pushState({ bkAppGuard: true, appId: currentAppId, guard: 1 }, ""); } catch (e) {}
        return;
      }
      if (customBackHandler && customBackHandler() === true) {
        try { history.pushState({ bkAppGuard: true, appId: currentAppId, guard: 1 }, ""); } catch (e) {}
        return;
      }
      if (global.parent && global.parent !== global) {
        global.parent.postMessage({ type: "BENTOKIT_GO_HOME" }, "*");
        try { history.pushState({ bkAppGuard: true, appId: currentAppId, guard: 1 }, ""); } catch (e) {}
        return;
      }
      const now = Date.now();
      if (now - lastBackExitTs < 2200) {
        return;
      }
      lastBackExitTs = now;
      toast("Pulsa atrás de nuevo para salir o usa ← Hub.");
      try { history.pushState({ bkAppGuard: true, appId: currentAppId, guard: 1 }, ""); } catch (e) {}
    });
  }

  function goToHub() {
    if (global.parent && global.parent !== global) {
      global.parent.postMessage({ type: "BENTOKIT_GO_HOME" }, "*");
    } else {
      global.location.href = "../index.html";
    }
  }

  function mountAppBar(options = {}) {
    const appId = options.appId || "hub";
    const appName = options.appName || "BentoKit";
    const isHub = !!options.isHub;
    const compact = !!options.compact;
    const extraActions = Array.isArray(options.extraActions) ? options.extraActions : [];
    currentAppId = appId;

    if (options.onBack && !isHub) {
      initNavigation({ appId, onBack: options.onBack });
    } else if (!isHub) {
      initNavigation({ appId });
    }

    const oldBar = document.getElementById("bkUtilBar");
    if (oldBar) oldBar.remove();

    const bar = document.createElement("div");
    bar.id = "bkUtilBar";
    bar.className = "bk-util-bar" + (compact ? " compact" : "");

    const inIframe = global.parent && global.parent !== global;
    let hubBtn = null;
    if (!isHub && !isStandalone()) {
      hubBtn = document.createElement("button");
      hubBtn.type = "button";
      hubBtn.className = "bk-btn bk-btn-sm";
      hubBtn.id = "bkHubBackBtn";
      hubBtn.textContent = inIframe ? "← Hub" : "← BentoKit";
      hubBtn.title = "Volver al menú principal de BentoKit";
      hubBtn.onclick = goToHub;
      bar.appendChild(hubBtn);
    }

    const optionsBtn = document.createElement("button");
    optionsBtn.type = "button";
    optionsBtn.className = "bk-btn bk-btn-sm";
    optionsBtn.id = "bkOptionsBtn";
    optionsBtn.textContent = isHub ? "⋮ Ajustes" : "⋮ Opciones";
    optionsBtn.title = isHub ? "Abrir ajustes, copia global e instalación" : `Abrir opciones de ${appName}`;
    optionsBtn.onclick = () => openOptionsSheet({ appId, appName, isHub, extraActions });
    bar.appendChild(optionsBtn);

    barControls = { bar, hubBtn, optionsBtn };

    if (options.container) {
      options.container.appendChild(bar);
    } else {
      const header = document.querySelector("header");
      if (header) header.appendChild(bar);
      else document.body.insertBefore(bar, document.body.firstChild);
    }

    return barControls;
  }

  global.BentoCore = {
    BACKUP_REGISTRY,
    storage,
    idb,
    handoff,
    debounce,
    getActionParam,
    requestPersistentStorage,
    getStorageStatus,
    toast,
    downloadBlob,
    shareFile,
    shareText,
    copyText,
    escapeHtml,
    formatBytes,
    isStandalone,
    openInstallModal,
    openOptionsSheet,
    exportBackup,
    importBackup,
    openBackupModal,
    initNavigation,
    goToHub,
    mountAppBar
  };
})(window);
