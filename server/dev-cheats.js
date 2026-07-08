// PATCH_ID: F9_TOGGLE_CHEATS_FIXED
(() => {
  'use strict';

  const PASSWORD = window.OKEY_CHEAT_PASSWORD || '';
  const GLOBAL_FLAG = 'enable_cheats';
  const PANEL_ID = 'okey-dev-cheat-panel';

  const state = {
    socket: null,
    authed: false,
    gameKey: '',
    snapshot: null,
  };

  function css(el, styles) {
    Object.assign(el.style, styles);
  }

  function log(message) {
    const el = document.getElementById('odc-log');
    if (el) el.textContent = message;
  }

  function tileText(tile) {
    if (!tile) return '?';
    const color = tile.color ?? tile.renk ?? tile.suit ?? tile.type ?? '?';
    const number = tile.number ?? tile.sayi ?? tile.value ?? tile.num ?? '?';
    const flags = [];
    if (tile.isOkey) flags.push('OKEY');
    if (tile.isFakeOkey || tile.isFakeJoker) flags.push('SAHTE');
    return `${color}-${number}${flags.length ? ' [' + flags.join(', ') + ']' : ''}`;
  }

  function escapeHtml(value) {
    return String(value ?? '')
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;')
      .replaceAll("'", '&#039;');
  }

 function getCheatServerOrigin() {
  // 1) Manuel override varsa onu kullan.
  // index.html içinde window.OKEY_SERVER_URL = "https://okey.furkiseren.com" verebilirsin.
  if (window.OKEY_SERVER_URL) {
    return String(window.OKEY_SERVER_URL).replace(/\/$/, '');
  }

  // 2) dev-cheats.js hangi domainden geldiyse socket.io da oradan yüklensin.
  const scripts = Array.from(document.scripts);
  const cheatScript = scripts.find(script => {
    return script.src && script.src.includes('/dev-cheats.js');
  });

  if (cheatScript?.src) {
    try {
      return new URL(cheatScript.src).origin;
    } catch {}
  }

  // 3) Sayfanın açıldığı domaini kullan.
  return window.location.origin;
}

  function looksLikeSocket(value) {
    return Boolean(
      value &&
      typeof value.emit === 'function' &&
      typeof value.on === 'function'
    );
  }

  function loadSocketIoClient() {
    return new Promise((resolve) => {
      if (typeof window.io === 'function') {
        resolve(true);
        return;
      }

      const existing = document.querySelector('script[data-okey-socketio="1"]');
      if (existing) {
        existing.addEventListener('load', () => resolve(typeof window.io === 'function'), { once: true });
        existing.addEventListener('error', () => resolve(false), { once: true });
        return;
      }

      const script = document.createElement('script');
      script.dataset.okeySocketio = '1';
      script.src = `${getCheatServerOrigin()}/socket.io/socket.io.js`;
      script.onload = () => resolve(typeof window.io === 'function');
      script.onerror = () => resolve(false);
      document.head.appendChild(script);
    });
  }

  async function findSocket() {
    if (looksLikeSocket(window.socket)) return window.socket;

    const common = ['ioSocket', 'gameSocket', 'okeySocket', 'clientSocket', 'socketClient', '__cheatSocket'];
    for (const key of common) {
      if (looksLikeSocket(window[key])) return window[key];
    }

    for (const key of Object.keys(window)) {
      try {
        const value = window[key];
        if (looksLikeSocket(value)) return value;
      } catch {}
    }

    const loaded = await loadSocketIoClient();
    if (!loaded || typeof window.io !== 'function') {
      console.warn('[Okey Cheats] socket.io client yüklenemedi. Beklenen URL:', `${getCheatServerOrigin()}/socket.io/socket.io.js`);
      return null;
    }

    const socket = window.io(getCheatServerOrigin(), {
      withCredentials: true,
      transports: ['websocket', 'polling'],
    });

    window.__cheatSocket = socket;

    socket.on('connect', () => {
      console.log('[Okey Cheats] Cheat socket bağlandı:', socket.id);
    });

    socket.on('connect_error', (error) => {
      console.warn('[Okey Cheats] Cheat socket bağlantı hatası:', error.message);
    });

    return socket;
  }

  function guessGameKey() {
    const params = new URLSearchParams(location.search);
    return (
      params.get('gameId') ||
      params.get('roomCode') ||
      params.get('room') ||
      params.get('id') ||
      window.gameId ||
      window.roomCode ||
      window.currentGameId ||
      window.currentRoomCode ||
      window.state?.gameId ||
      window.state?.roomCode ||
      window.gameState?.gameId ||
      window.gameState?.roomCode ||
      state.gameKey ||
      ''
    );
  }

  async function emitCheat(event, payload = {}) {
    return new Promise(async resolve => {
      state.socket = await findSocket();

      if (!state.socket) {
        log('Socket bulunamadı. Client tarafında const socket = io(); window.socket = socket; ekle.');
        resolve({ ok: false, error: 'NO_SOCKET' });
        return;
      }

      const gameKey = document.getElementById('odc-game')?.value?.trim() || state.gameKey || guessGameKey();
      const body = {
        ...payload,
        gameId: gameKey,
        roomCode: gameKey,
      };

      state.socket.emit(event, body, res => {
        if (res?.snapshot) {
          state.snapshot = res.snapshot;
          state.gameKey = state.snapshot.gameId || gameKey;
          renderSnapshot();
        }
        resolve(res);
      });
    });
  }

  async function auth() {
    state.socket = await findSocket();
    state.gameKey = document.getElementById('odc-game')?.value?.trim() || guessGameKey();

    if (!state.gameKey) {
      log('Game ID veya oda kodu gir.');
      return;
    }

    const res = await emitCheat('cheat:auth', {
      password: PASSWORD,
      gameId: state.gameKey,
      roomCode: state.gameKey,
    });

    if (res?.ok) {
      state.authed = true;
      log('Cheat aktif. Snapshot alındı.');
    } else {
      log('Bağlanamadı: ' + (res?.error || 'bilinmeyen hata'));
    }
  }

  function selectedPlayerId() {
    return document.getElementById('odc-player')?.value || '';
  }

  function updatePlayerSelect() {
    const select = document.getElementById('odc-player');
    if (!select || !state.snapshot) return;

    const old = select.value;
    select.innerHTML = '';

    for (const p of state.snapshot.players || []) {
      const opt = document.createElement('option');
      opt.value = p.id;
      opt.textContent = `${p.name || 'Oyuncu'} (${p.handCount ?? p.hand?.length ?? 0} taş)`;
      select.appendChild(opt);
    }

    if ([...select.options].some(o => o.value === old)) select.value = old;
  }

  function renderSnapshot() {
    updatePlayerSelect();

    const out = document.getElementById('odc-output');
    if (!out || !state.snapshot) return;

    const game = state.snapshot;
    const nextTiles = (game.nextDrawTiles || []).slice(0, 18).map(tileText).join(' → ');

    const players = (game.players || []).map(p => {
      const hand = (p.hand || []).map(tile => `
        <span title="${escapeHtml(tile.id)}" style="display:inline-block;margin:2px;padding:4px 6px;border-radius:6px;background:#2a2a38;border:1px solid rgba(255,255,255,.14);">
          ${escapeHtml(tileText(tile))}
        </span>
      `).join('');

      return `
        <div style="margin:8px 0;padding:8px;border:1px solid rgba(255,255,255,.12);border-radius:10px;">
          <b>${escapeHtml(p.name || 'Oyuncu')}</b>
          <div style="opacity:.8">ID: <code>${escapeHtml(p.id)}</code> ${p.isAI ? ' | AI' : ''}</div>
          <div style="margin-top:5px;line-height:2">${hand || '<i>boş</i>'}</div>
        </div>
      `;
    }).join('');

    out.innerHTML = `
      <div style="padding:8px;border:1px solid rgba(255,255,255,.12);border-radius:10px;">
        <b>Oyun</b><br>
        Game: <code>${escapeHtml(game.gameId)}</code><br>
        Oda: <code>${escapeHtml(game.roomCode)}</code><br>
        Durum: ${escapeHtml(game.state)}<br>
        Sıra: <code>${escapeHtml(game.currentPlayerId)}</code><br>
        Gösterge: ${escapeHtml(tileText(game.indicatorTile))}<br>
        Okey: ${escapeHtml(tileText(game.okeyTile))}<br>
        Deste: ${escapeHtml(game.deckCount)} taş<br>
        Sıradakiler: <div style="margin-top:4px;line-height:1.5">${escapeHtml(nextTiles || 'Yok')}</div>
      </div>
      ${players}
    `;
  }

  function button(id, text, onClick) {
    const b = document.getElementById(id);
    if (b) b.onclick = onClick;
  }

  function createPanel() {
    if (document.getElementById(PANEL_ID)) return;

    const panel = document.createElement('div');
    panel.id = PANEL_ID;
    css(panel, {
      position: 'fixed',
      right: '12px',
      bottom: '12px',
      width: '440px',
      maxHeight: '82vh',
      overflow: 'auto',
      zIndex: '2147483647',
      background: 'rgba(15,15,20,.96)',
      color: '#fff',
      border: '1px solid rgba(255,255,255,.18)',
      borderRadius: '14px',
      padding: '12px',
      fontFamily: 'Arial, sans-serif',
      fontSize: '13px',
      boxShadow: '0 14px 40px rgba(0,0,0,.5)',
    });

    panel.innerHTML = `
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
        <b>Okey Dev Cheat</b>
        <button id="odc-close">×</button>
      </div>

      <div style="display:grid;gap:6px;margin-top:10px;">
        <input id="odc-game" placeholder="gameId veya oda kodu" />
        <button id="odc-auth">Bağlan</button>
      </div>

      <hr style="border-color:rgba(255,255,255,.14)">

      <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;">
        <button id="odc-refresh">Snapshot yenile</button>
        <button id="odc-reveal">Istakaları göster</button>
      </div>

      <hr style="border-color:rgba(255,255,255,.14)">

      <div style="display:grid;gap:6px;">
        <select id="odc-player"></select>
        <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:6px;">
          <input id="odc-color" placeholder="renk" />
          <input id="odc-number" placeholder="sayı" type="number" />
          <button id="odc-spawn">Spawn</button>
        </div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;">
          <button id="odc-draw1">1 taş çek</button>
          <button id="odc-draw5">5 taş çek</button>
          <button id="odc-turn">Sırayı ver</button>
          <button id="odc-hasdrawn">Çekti say</button>
          <button id="odc-clear">Istakayı sil</button>
          <button id="odc-finish">Bunu kazandır</button>
        </div>
      </div>

      <hr style="border-color:rgba(255,255,255,.14)">

      <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:6px;">
        <input id="odc-next-color" placeholder="sıradaki renk" />
        <input id="odc-next-number" placeholder="sıradaki sayı" type="number" />
        <button id="odc-next">Sıradaki</button>
      </div>

      <div id="odc-log" style="margin-top:10px;opacity:.9">Hazır.</div>
      <div id="odc-output" style="margin-top:10px;"></div>
    `;

    document.body.appendChild(panel);

    panel.querySelectorAll('button').forEach(el => css(el, {
      background: '#252534', color: '#fff', border: '1px solid rgba(255,255,255,.18)',
      borderRadius: '8px', padding: '7px', cursor: 'pointer'
    }));
    panel.querySelectorAll('input, select').forEach(el => css(el, {
      background: '#101018', color: '#fff', border: '1px solid rgba(255,255,255,.18)',
      borderRadius: '8px', padding: '7px'
    }));

    document.getElementById('odc-game').value = guessGameKey();

    button('odc-close', 'x', () => panel.remove());
    button('odc-auth', 'auth', auth);
    button('odc-refresh', 'refresh', async () => {
      const res = await emitCheat('cheat:getSnapshot');
      log(res?.ok ? 'Snapshot yenilendi.' : 'Hata: ' + (res?.error || '?'));
    });
    button('odc-reveal', 'reveal', async () => {
      const res = await emitCheat('cheat:getSnapshot');
      log(res?.ok ? 'Istakalar gösteriliyor.' : 'Hata: ' + (res?.error || '?'));
    });
    button('odc-spawn', 'spawn', async () => {
      const res = await emitCheat('cheat:spawnTile', {
        playerId: selectedPlayerId(),
        color: document.getElementById('odc-color').value.trim(),
        number: Number(document.getElementById('odc-number').value),
      });
      log(res?.ok ? 'Taş spawnlandı.' : 'Hata: ' + (res?.error || '?'));
    });
    button('odc-draw1', 'draw1', async () => {
      const res = await emitCheat('cheat:drawTiles', { playerId: selectedPlayerId(), count: 1 });
      log(res?.ok ? '1 taş çekildi.' : 'Hata: ' + (res?.error || '?'));
    });
    button('odc-draw5', 'draw5', async () => {
      const res = await emitCheat('cheat:drawTiles', { playerId: selectedPlayerId(), count: 5 });
      log(res?.ok ? '5 taş çekildi.' : 'Hata: ' + (res?.error || '?'));
    });
    button('odc-turn', 'turn', async () => {
      const res = await emitCheat('cheat:setTurn', { playerId: selectedPlayerId() });
      log(res?.ok ? 'Sıra değişti.' : 'Hata: ' + (res?.error || '?'));
    });
    button('odc-hasdrawn', 'hasdrawn', async () => {
      const res = await emitCheat('cheat:setHasDrawn', { playerId: selectedPlayerId(), hasDrawn: true });
      log(res?.ok ? 'Oyuncu çekti sayıldı.' : 'Hata: ' + (res?.error || '?'));
    });
    button('odc-clear', 'clear', async () => {
      const res = await emitCheat('cheat:clearHand', { playerId: selectedPlayerId() });
      log(res?.ok ? 'Istaka silindi.' : 'Hata: ' + (res?.error || '?'));
    });
    button('odc-finish', 'finish', async () => {
      const res = await emitCheat('cheat:forceFinish', { winnerPlayerId: selectedPlayerId() });
      log(res?.ok ? 'El bitirildi.' : 'Hata: ' + (res?.error || '?'));
    });
    button('odc-next', 'next', async () => {
      const res = await emitCheat('cheat:setNextDrawTile', {
        color: document.getElementById('odc-next-color').value.trim(),
        number: Number(document.getElementById('odc-next-number').value),
      });
      log(res?.ok ? 'Sıradaki taş ayarlandı.' : 'Hata: ' + (res?.error || '?'));
    });
  }

  function destroyPanel() {
    document.getElementById(PANEL_ID)?.remove();
  }

  function watchFlag() {
    if (window[GLOBAL_FLAG] === true) {
      createPanel();
    } else if (window[GLOBAL_FLAG] === false) {
      destroyPanel();
    }
  }

  // Konsola enable_cheats=true yazınca 300ms içinde panel gelir.
  setInterval(watchFlag, 300);

  window.openOkeyCheats = () => {
    window[GLOBAL_FLAG] = true;
    createPanel();
  };

  window.closeOkeyCheats = () => {
    window[GLOBAL_FLAG] = false;
    destroyPanel();
  };

  window.toggleOkeyCheats = () => {
    if (document.getElementById(PANEL_ID)) {
      window.closeOkeyCheats();
      return;
    }

    window.openOkeyCheats();
  };

  console.log('[Okey Dev Cheat] yüklendi. Panel için Ayarlar > Beni şaşırt veya konsol: enable_cheats=true');
})();
