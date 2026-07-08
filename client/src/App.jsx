// PATCH_ID: EXIT_POPUP_PARSE_FIX
// PATCH_ID: RULES_ADMIN_LOBBY_101_FIX
// PATCH_ID: ADMIN_ROUTE_RENDER_FIX
// PATCH_ID: LAUNCHER_COLLAPSIBLE_INLINE_COMMAND_ADMIN_ROUTE_FIX
// PATCH_ID: EXIT_POPUP_AND_LAUNCHER_COMMAND
// PATCH_ID: ADMIN_PHASE1_AND_RACK_STATS
// PATCH_ID: MINITILE_VERTICAL_LAYOUT_FIX
// PATCH_ID: CENTERING_AND_ARRANGE_FIX
// PATCH_ID: CENTER_TABLE_MINITILE_RACK_LOWER
// PATCH_ID: PROFILE_RACK_POINTER_DRAG_FIX
// PATCH_ID: CLEAN_UI_TUNE_V2
// PATCH_ID: CLEAN_CLIENT_REWRITE_V1
// client/src/App.jsx

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { io } from 'socket.io-client';
import './App.css';

const SERVER_URL = `http://${window.location.hostname}:3000`;
const SLOT_COUNT = 42;
const ROW_SIZE = 21;

const COLOR_NAMES = {
  red: 'Kırmızı',
  blue: 'Mavi',
  black: 'Siyah',
  yellow: 'Sarı',
};

const DEFAULT_SETTINGS = {
  interactionMode: 'both',
  autoArrangeOnStart: false,
  arrangeNearMelds: true,
  language: 'tr',
  soundEnabled: true,
  soundVolume: 0.45,
};

const SURPRISE_CODES = {
  'hile3131{[{[': 'OPEN_CHEATS',
};

function emptyRack() {
  return Array(SLOT_COUNT).fill(null);
}

function getProfileImageUrl(profileImage) {
  if (!profileImage) return '';
  const value = String(profileImage);
  if (/^https?:\/\//i.test(value) || value.startsWith('data:')) return value;
  if (value.startsWith('/')) return `${SERVER_URL}${value}`;
  return value;
}

function displayPlayerName(player) {
  if (!player) return 'Oyuncu';
  return `${player.isAI ? '🤖 ' : ''}${player.name || 'Oyuncu'}${player.isHost ? ' 👑' : ''}`;
}

function formatTile(tile) {
  if (!tile) return '';
  if (tile.isFakeJoker) return 'Sahte Okey';
  const color = COLOR_NAMES[tile.color] || tile.color || '';
  return `${color} ${tile.number ?? ''}${tile.isOkey ? ' (Okey)' : ''}`.trim();
}

function tileClass(tile) {
  if (!tile) return 'tile';
  if (tile.isFakeJoker) return 'tile fake-joker';
  return `tile ${tile.color || ''}${tile.isOkey ? ' okey' : ''}`;
}

function loadSettings() {
  try {
    return {
      ...DEFAULT_SETTINGS,
      ...JSON.parse(localStorage.getItem('okey_client_settings') || '{}'),
    };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

function saveSettings(settings) {
  localStorage.setItem('okey_client_settings', JSON.stringify(settings));
}

function rackKey(gameId, playerId) {
  return gameId && playerId ? `okey_rack_${gameId}_${playerId}` : null;
}

function saveRack(gameId, playerId, slots) {
  const key = rackKey(gameId, playerId);
  if (!key) return;
  localStorage.setItem(key, JSON.stringify(slots));
}

function loadRack(gameId, playerId) {
  const key = rackKey(gameId, playerId);
  if (!key) return null;

  try {
    const parsed = JSON.parse(localStorage.getItem(key) || 'null');
    if (!Array.isArray(parsed)) return null;
    return parsed.slice(0, SLOT_COUNT).concat(Array(SLOT_COUNT).fill(null)).slice(0, SLOT_COUNT);
  } catch {
    return null;
  }
}

function normalizeSlotsFromHand(hand, gameId, playerId) {
  const handIds = (hand || []).map(tile => tile.id);
  const saved = loadRack(gameId, playerId);
  const next = emptyRack();

  if (saved) {
    const used = new Set();

    saved.forEach((tileId, index) => {
      if (!tileId || used.has(tileId) || !handIds.includes(tileId)) return;
      next[index] = tileId;
      used.add(tileId);
    });

    let cursor = 0;
    for (const tileId of handIds) {
      if (used.has(tileId)) continue;
      while (cursor < SLOT_COUNT && next[cursor]) cursor += 1;
      if (cursor < SLOT_COUNT) next[cursor] = tileId;
    }

    return next;
  }

  handIds.forEach((tileId, index) => {
    if (index < SLOT_COUNT) next[index] = tileId;
  });

  return next;
}

function sortTilesForRack(tiles) {
  const colorOrder = { red: 0, blue: 1, black: 2, yellow: 3 };
  return [...tiles].sort((a, b) => {
    if (a.isOkey !== b.isOkey) return a.isOkey ? -1 : 1;
    if (a.isFakeJoker !== b.isFakeJoker) return a.isFakeJoker ? -1 : 1;
    const ca = colorOrder[a.color] ?? 9;
    const cb = colorOrder[b.color] ?? 9;
    if (ca !== cb) return ca - cb;
    return (a.number || 0) - (b.number || 0);
  });
}


function formatPlainNumber(value) {
  const number = Number(value || 0);

  if (Number.isInteger(number)) {
    return String(number);
  }

  return number.toFixed(1).replace(/\.0$/, '');
}

function getValidMeldGroups(analysis) {
  return (analysis?.groups || []).filter(group => {
    return group.isValid && (group.kind === 'run' || group.kind === 'set');
  });
}

function getValidMeldStats(analysis) {
  const groups = getValidMeldGroups(analysis);
  const totalScore = groups.reduce((sum, group) => sum + Number(group.score || 0), 0);
  const averageScore = groups.length ? totalScore / groups.length : 0;

  return {
    groups,
    totalScore,
    averageScore,
  };
}


function formatTime(timestamp) {
  if (!timestamp) return '';
  try {
    return new Date(timestamp).toLocaleTimeString('tr-TR', {
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

function formatDateTime(timestamp) {
  if (!timestamp) return '';
  try {
    return new Date(timestamp).toLocaleString('tr-TR', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

function formatDuration(ms) {
  const totalSeconds = Math.max(0, Math.round(Number(ms || 0) / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes} dk ${seconds.toString().padStart(2, '0')} sn`;
}

function PlayerAvatar({ player, size = 'normal' }) {
  const name = player?.name || player?.playerName || 'Oyuncu';
  const image = getProfileImageUrl(player?.profileImage);

  return (
    <span className={`player-avatar ${size}`}>
      {image ? (
        <img src={image} alt={name} />
      ) : (
        <span>{player?.isAI ? '🤖' : name.slice(0, 1).toUpperCase()}</span>
      )}
    </span>
  );
}

function MiniTile({ tile }) {
  if (!tile) return <div className="mini-tile empty">Boş</div>;
  const miniClass = [
    'mini-tile',
    tile.isFakeJoker ? 'fake-joker' : tile.color || '',
    tile.isOkey ? 'okey' : '',
  ].filter(Boolean).join(' ');

  return (
    <div className={miniClass}>
      {tile.isOkey && <b>*</b>}
      <span>{tile.isFakeJoker ? '★' : tile.number}</span>
      {!tile.isFakeJoker && <i />}
    </div>
  );
}

function Tile({ tile, selected, onClick, draggable, onDragStart, onDragEnd, onPointerDown, onPointerMove, onPointerUp, onPointerCancel }) {
  if (!tile) return null;

  return (
    <button
      type="button"
      className={`${tileClass(tile)} ${selected ? 'selected' : ''}`}
      draggable={draggable}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
      onClick={onClick}
      title={formatTile(tile)}
    >
      {tile.isOkey && <b>*</b>}
      <span className="tile-number">{tile.isFakeJoker ? '★' : tile.number}</span>
      {!tile.isFakeJoker && <span className="tile-dot" />}
    </button>
  );
}

export default function App() {
  const socketRef = useRef(null);

  const [connected, setConnected] = useState(false);
  const [authenticated, setAuthenticated] = useState(false);
  const [authMode, setAuthMode] = useState('login');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [displayNameInput, setDisplayNameInput] = useState('');

  const [user, setUser] = useState(null);
  const [name, setName] = useState('');

  const [rooms, setRooms] = useState([]);
  const [mode, setMode] = useState('classic');
  const [turnDurationMs, setTurnDurationMs] = useState(0);
  const [joinCode, setJoinCode] = useState('');

  const [gameId, setGameId] = useState('');
  const [playerId, setPlayerId] = useState('');
  const [gameState, setGameState] = useState(null);

  const [rackSlots, setRackSlots] = useState(emptyRack);
  const [selectedSlot, setSelectedSlot] = useState(null);
  const [, setDragSlot] = useState(null);
  const [pointerDrag, setPointerDrag] = useState(null);
  const [selectedDiscardPlayerId, setSelectedDiscardPlayerId] = useState(null);

  const [analysis, setAnalysis] = useState(null);
  const [message, setMessage] = useState('');
  const [clockTick, setClockTick] = useState(Date.now());
  const [settings, setSettings] = useState(loadSettings);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState('profile');
  const [statusOpen, setStatusOpen] = useState(false);
  const [chatOpen, setChatOpen] = useState(false);
  const [chatInput, setChatInput] = useState('');
  const [liveAnalysis, setLiveAnalysis] = useState(null);
  const [openedMeldsOpen, setOpenedMeldsOpen] = useState(true);
  const [adminConfig, setAdminConfig] = useState(null);
  const [adminState, setAdminState] = useState({
    loading: false,
    checked: false,
    allowed: false,
    error: '',
    users: [],
    rooms: [],
    config: null,
    command: '',
    createUsername: '',
    createPassword: '',
    createDisplayName: '',
    ipBanInput: '',
  });

  const [profileDisplayName, setProfileDisplayName] = useState('');
  const [profileImage, setProfileImage] = useState('');
  const [profileCurrentPassword, setProfileCurrentPassword] = useState('');
  const [profileNewPassword, setProfileNewPassword] = useState('');
  const [profileNewPasswordAgain, setProfileNewPasswordAgain] = useState('');
  const [profileMessage, setProfileMessage] = useState('');
  const [matchHistory, setMatchHistory] = useState([]);
  const [expandedMatchId, setExpandedMatchId] = useState('');
  const [publicProfile, setPublicProfile] = useState(null);
  const [publicMatches, setPublicMatches] = useState([]);
  const [publicFriends, setPublicFriends] = useState([]);
  const [publicProfileLoading, setPublicProfileLoading] = useState(false);
  const [publicProfileMessage, setPublicProfileMessage] = useState('');
  const [friendUsernameInput, setFriendUsernameInput] = useState('');

  const [surpriseCode, setSurpriseCode] = useState('');
  const [surpriseMessage, setSurpriseMessage] = useState('');
  const [exitConfirmOpen, setExitConfirmOpen] = useState(false);
  const [routePath, setRoutePath] = useState(window.location.pathname);
  const [adminAvailable, setAdminAvailable] = useState(false);
  const autoArrangeStartKeyRef = useRef('');
  const audioContextRef = useRef(null);
  const previousTurnRef = useRef('');
  const previousFinishedRef = useRef(false);

  const players = gameState?.players || [];
  const me = players.find(player => player.id === playerId) || null;
  const myHand = me?.hand || [];
  const tileById = useMemo(() => new Map(myHand.map(tile => [tile.id, tile])), [myHand]);
  const gameStarted = gameState?.state === 'playing';
  const gameFinished = gameState?.state === 'finished';
  const isMyTurn = gameState?.currentTurn === playerId && gameStarted;
  const isHost = me?.isHost || gameState?.hostId === playerId || players.find(p => p.id === playerId)?.isHost;
  const canManageRoom = isHost || Boolean(user?.isAdmin);
  const chatMessages = gameState?.chatMessages || [];
  const canOpen101FromRack = me?.hasOpened101
    ? getValidMeldStats(liveAnalysis).groups.length > 0
    : Boolean(liveAnalysis?.canOpen101 || liveAnalysis?.canOpen101ByAverage);
  const hasIndicatorPairHelper = gameState?.mode === '101' &&
    Number(liveAnalysis?.pairCount || 0) === 4 &&
    gameState?.indicator &&
    myHand.some(tile => {
      return !tile.isOkey &&
        !tile.isFakeJoker &&
        tile.color === gameState.indicator.color &&
        tile.number === gameState.indicator.number;
    });
  const canOpenPairsFromRack = Number(liveAnalysis?.pairCount || 0) >= (me?.hasOpened101 || me?.hasOpenedPairs ? 1 : 5) ||
    (!me?.hasOpened101 && !me?.hasOpenedPairs && hasIndicatorPairHelper);
  const canFinish101FromHand = gameState?.mode === '101' &&
    gameStarted &&
    myHand.length > 0 &&
    Array.isArray(liveAnalysis?.groups) &&
    liveAnalysis.groups.length > 0 &&
    liveAnalysis.groups.every(group => group.isValid && (group.kind === 'run' || group.kind === 'set' || group.kind === 'pair')) &&
    liveAnalysis.groups.reduce((sum, group) => sum + (group.tiles?.length || 0), 0) === myHand.length;

  const orderedPlayers = useMemo(() => {
    if (!players.length) return [];
    const myIndex = Math.max(0, players.findIndex(player => player.id === playerId));
    return [...players.slice(myIndex), ...players.slice(0, myIndex)];
  }, [players, playerId]);

  const previousPlayer = orderedPlayers[orderedPlayers.length - 1] || null;
  const oppositePlayer = orderedPlayers[2] || orderedPlayers[1] || null;
  const nextPlayer = orderedPlayers[1] || null;

  const selectedDiscardPlayer = players.find(player => player.id === selectedDiscardPlayerId) || null;
  const selectedTileId = selectedSlot !== null ? rackSlots[selectedSlot] : null;

  const updateGameState = useCallback((state, ownPlayerId = playerId) => {
    if (!state) return;
    setGameState(state);

    const ownId = ownPlayerId || playerId;
    const self = state.players?.find(player => player.id === ownId);
    const hand = self?.hand || [];

    setRackSlots(previous => {
      const handIds = hand.map(tile => tile.id);
      const next = emptyRack();
      const used = new Set();
      const previousHasCurrentTiles = previous.some(tileId => tileId && handIds.includes(tileId));
      const saved = previousHasCurrentTiles ? null : loadRack(state.gameId, ownId);
      const sourceSlots = saved || previous;

      sourceSlots.forEach((tileId, index) => {
        if (!tileId || used.has(tileId) || !handIds.includes(tileId)) return;
        next[index] = tileId;
        used.add(tileId);
      });

      let cursor = 0;
      for (const tileId of handIds) {
        if (used.has(tileId)) continue;
        while (cursor < SLOT_COUNT && next[cursor]) cursor += 1;
        if (cursor < SLOT_COUNT) next[cursor] = tileId;
      }

      saveRack(state.gameId, ownId, next);
      return next;
    });
  }, [playerId]);

  const authenticateSocket = useCallback(({ silent = false } = {}) => {
    const socket = socketRef.current;
    if (!socket) return;

    socket.emit('auth:hello', {}, response => {
      if (!response?.ok) {
        if (!silent) setMessage(response?.error || 'Socket auth başarısız');
        return;
      }

      setAuthenticated(true);
      loadMatchHistory();
      setPlayerId(response.userId);
      setName(response.name || '');
      if (response.activeGameId) setGameId(response.activeGameId);
      if (response.state) updateGameState(response.state, response.userId);
      if (response.rooms) setRooms(response.rooms);
    });
  }, [updateGameState]);

  useEffect(() => {
    hydrateCurrentUser();
    fetchPublicConfig();
    checkAdminAvailable();

    const socket = io(SERVER_URL, {
      withCredentials: true,
      transports: ['websocket', 'polling'],
    });

    socketRef.current = socket;

    socket.on('connect', () => {
      setConnected(true);
      authenticateSocket({ silent: true });
    });

    socket.on('disconnect', () => setConnected(false));

    socket.on('rooms:update', payload => {
      if (payload?.rooms) setRooms(payload.rooms);
    });

    socket.on('game:state', state => {
      updateGameState(state);
    });

    socket.on('game:closed', payload => {
      setMessage(payload?.reason || 'Oda kapandı');
      setGameId('');
      setGameState(null);
      setRackSlots(emptyRack());
      setAnalysis(null);
    });

    socket.on('game:toast', payload => {
      setMessage(payload?.message || '');
    });

    socket.on('admin:configUpdate', payload => {
      if (payload?.config) {
        setAdminConfig(payload.config);
      }
    });

    return () => {
      socket.disconnect();
    };
  }, [authenticateSocket, updateGameState]);

  useEffect(() => {
    saveSettings(settings);
  }, [settings]);

  useEffect(() => {
    if (!gameId || !myHand.length) {
      setLiveAnalysis(null);
      return;
    }

    const timeout = window.setTimeout(() => {
      updateLiveRackAnalysis(rackSlots);
    }, 220);

    return () => window.clearTimeout(timeout);
  }, [gameId, myHand.length, rackSlots]);

  useEffect(() => {
    if (!settings.autoArrangeOnStart || !gameStarted || !gameId || !playerId || !myHand.length) {
      return;
    }

    const key = `${gameId}:${playerId}:${gameState?.roundNumber || 1}:${myHand.map(tile => tile.id).join('|')}`;

    if (autoArrangeStartKeyRef.current === key) {
      return;
    }

    const saved = loadRack(gameId, playerId);
    const handIds = new Set(myHand.map(tile => tile.id));
    const hasSavedLayout = Boolean(saved?.some(tileId => tileId && handIds.has(tileId)));

    autoArrangeStartKeyRef.current = key;

    if (!hasSavedLayout) {
      window.setTimeout(autoArrangeRack, 0);
    }
  }, [settings.autoArrangeOnStart, gameStarted, gameId, playerId, gameState?.roundNumber, myHand]);

  useEffect(() => {
    setProfileDisplayName(user?.displayName || name || '');
    setProfileImage(user?.profileImage || '');
  }, [user, name]);

  useEffect(() => {
    if (gameFinished) {
      if (!previousFinishedRef.current) {
        playSound('finish');
      }
      previousFinishedRef.current = true;
      hydrateCurrentUser();
      loadMatchHistory();
    } else {
      previousFinishedRef.current = false;
    }
  }, [gameFinished]);

  useEffect(() => {
    if (!gameStarted || !gameState?.currentTurn) return;

    if (previousTurnRef.current && previousTurnRef.current !== gameState.currentTurn && gameState.currentTurn === playerId) {
      playSound('turn');
    }

    previousTurnRef.current = gameState.currentTurn;
  }, [gameStarted, gameState?.currentTurn, playerId]);

  useEffect(() => {
    if (gameState?.turnDurationMs !== undefined) {
      setTurnDurationMs(Number(gameState.turnDurationMs || 0));
    }
  }, [gameState?.turnDurationMs]);

  useEffect(() => {
    if (!gameState?.turnDeadlineAt) return undefined;

    const timer = window.setInterval(() => setClockTick(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [gameState?.turnDeadlineAt]);

  useEffect(() => {
    if (routePath === '/admin') {
      loadAdminPanel();
    }
  }, [routePath]);

  useEffect(() => {
    function handleRouteChange() {
      setRoutePath(window.location.pathname);
    }

    window.addEventListener('popstate', handleRouteChange);

    return () => window.removeEventListener('popstate', handleRouteChange);
  }, []);

  const profileRouteMatch = routePath.match(/^\/@([a-zA-Z0-9_]+)/);
  const profileRouteUsername = profileRouteMatch?.[1] || '';

  function navigate(path) {
    window.history.pushState({}, '', path);
    setRoutePath(path);
    window.dispatchEvent(new Event('popstate'));
  }

  function openPlayerProfile(player) {
    const usernameToOpen = player?.username || (!player?.isAI && player?.id === user?.id ? user?.username : '');

    if (usernameToOpen) {
      navigate(`/@${usernameToOpen}`);
    }
  }

  useEffect(() => {
    if (!authenticated || !profileRouteUsername) return;
    loadPublicProfile(profileRouteUsername);
  }, [authenticated, profileRouteUsername]);

  useEffect(() => {
    function hotkeys(event) {
      if (event.key === 'F2') {
        event.preventDefault();
        setStatusOpen(value => !value);
      }

      if (event.key === 'F9') {
        event.preventDefault();
        if (typeof window.toggleOkeyCheats === 'function') {
          window.toggleOkeyCheats();
        } else if (typeof window.openOkeyCheats === 'function') {
          window.openOkeyCheats();
        }
      }
    }

    window.addEventListener('keydown', hotkeys);
    return () => window.removeEventListener('keydown', hotkeys);
  }, []);

  async function checkAdminAvailable() {
    try {
      const data = await adminRequest('/admin/me', null, 'GET');

      if (data.ok) {
        setAdminAvailable(true);

        if (data.user) {
          setUser(data.user);
          setName(data.user.displayName || name || '');
          setProfileDisplayName(data.user.displayName || profileDisplayName || '');
          setProfileImage(data.user.profileImage || profileImage || '');
        }

        return true;
      }

      setAdminAvailable(false);
      return false;
    } catch {
      setAdminAvailable(false);
      return false;
    }
  }

  async function fetchPublicConfig() {
    try {
      const response = await fetch(`${SERVER_URL}/config`, {
        credentials: 'include',
      });
      const data = await response.json();

      if (data.ok) {
        setAdminConfig(data.config);
      }
    } catch {
      // Public config gelmezse default UI ile devam.
    }
  }

  async function adminRequest(path, body = null, method = 'POST') {
    const response = await fetch(`${SERVER_URL}${path}`, {
      method: body ? method : 'GET',
      credentials: 'include',
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });

    return response.json();
  }

  async function request(path, body = {}) {
    const response = await fetch(`${SERVER_URL}${path}`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });

    return response.json();
  }

  async function hydrateCurrentUser() {
    try {
      const response = await fetch(`${SERVER_URL}/auth/me`, {
        credentials: 'include',
      });

      const data = await response.json();

      if (!data.ok || !data.user) {
        return;
      }

      setUser(data.user);
      setName(data.user.displayName || '');
      setProfileDisplayName(data.user.displayName || '');
      setProfileImage(data.user.profileImage || '');
      setAuthenticated(true);
    } catch {
      // Sessiz geç; socket auth zaten ayrıca deneniyor.
    }
  }

  async function loadMatchHistory() {
    try {
      const response = await fetch(`${SERVER_URL}/auth/match-history`, {
        credentials: 'include',
      });
      const data = await response.json();

      if (data.ok) {
        setMatchHistory(data.matches || []);
      }
    } catch {
      // Maç geçmişi gelmezse profil ekranı boş listeyle devam eder.
    }
  }

  async function loadPublicProfile(usernameToLoad = profileRouteUsername) {
    if (!usernameToLoad) return;

    try {
      setPublicProfileLoading(true);
      setPublicProfileMessage('');

      const response = await fetch(`${SERVER_URL}/profiles/${encodeURIComponent(usernameToLoad)}`, {
        credentials: 'include',
      });
      const data = await response.json();

      if (!data.ok) {
        setPublicProfile(null);
        setPublicMatches([]);
        setPublicProfileMessage(data.error || 'Profil yuklenemedi');
        return;
      }

      setPublicProfile(data.profile);
      setPublicMatches(data.matches || []);

      if (data.profile?.isSelf) {
        loadFriends();
      }
    } catch (error) {
      setPublicProfileMessage(error.message);
    } finally {
      setPublicProfileLoading(false);
    }
  }

  async function loadFriends() {
    try {
      const response = await fetch(`${SERVER_URL}/friends`, {
        credentials: 'include',
      });
      const data = await response.json();

      if (data.ok) {
        setPublicFriends(data.friends || []);
      }
    } catch {
      setPublicFriends([]);
    }
  }

  async function requestFriend(usernameToRequest) {
    const data = await request('/friends/request', { username: usernameToRequest });

    if (!data.ok) {
      setPublicProfileMessage(data.error || 'Arkadaş isteği gönderilemedi');
      return;
    }

    setPublicProfileMessage(data.result?.status === 'accepted' ? 'Arkadaş oldunuz' : 'Arkadaş isteği gönderildi');
    loadPublicProfile(profileRouteUsername || usernameToRequest);
  }

  async function respondFriend(requestId, action) {
    const data = await request('/friends/respond', { requestId, action });

    if (!data.ok) {
      setPublicProfileMessage(data.error || 'Arkadaş isteği güncellenemedi');
      return;
    }

    setPublicProfileMessage(action === 'accept' ? 'Arkadaş isteği kabul edildi' : 'Arkadaş isteği reddedildi');
    loadPublicProfile(profileRouteUsername);
    loadFriends();
  }

  async function loginOrRegister() {
    try {
      const path = authMode === 'login' ? '/auth/login' : '/auth/register';
      const data = await request(path, {
        username,
        password,
        displayName: displayNameInput || username,
      });

      if (!data.ok) {
        setMessage(data.error || 'Giriş başarısız');
        return;
      }

      setUser(data.user);
      setName(data.user.displayName || '');
      setAuthenticated(true);
      setMessage('Giriş başarılı');
      loadMatchHistory();
      const socket = socketRef.current;
      if (socket) {
        socket.disconnect();
        socket.connect();
      } else {
        authenticateSocket();
      }
    } catch (error) {
      setMessage(error.message);
    }
  }

  async function logout() {
    await request('/auth/logout');
    setAuthenticated(false);
    setUser(null);
    setName('');
    setGameId('');
    setGameState(null);
    setRooms([]);
    setRackSlots(emptyRack());
    setMatchHistory([]);
    setPublicProfile(null);
    setPublicMatches([]);
    setPublicFriends([]);
  }

  function socketEmit(event, payload, callback) {
    const socket = socketRef.current;
    if (!socket || !socket.connected) {
      setMessage('Sunucu bağlantısı hazır değil, birkaç saniye sonra tekrar dene');
      return;
    }
    socket.emit(event, payload, response => {
      if (!response?.ok) {
        setMessage(response?.error || 'İşlem başarısız');
        return;
      }
      callback?.(response);
    });
  }

  function refreshRooms() {
    socketEmit('game:listRooms', {}, response => setRooms(response.rooms || []));
  }

  function createGame() {
    const modeConfig = adminConfig?.modes?.[mode];

    const modeStatus = modeConfig?.status || (modeConfig?.visible === false ? 'hidden' : modeConfig?.disabled ? 'closed' : 'open');

    if (modeConfig && (modeStatus === 'hidden' || modeStatus === 'closed')) {
      setMessage(modeConfig.note || 'Bu oyun modu şu anda kapalı');
      return;
    }

    socketEmit('game:create', { mode }, response => {
      setGameId(response.gameId);
      setPlayerId(response.playerId);
      updateGameState(response.state, response.playerId);
      setMessage(`Oda kuruldu: ${response.roomCode}`);
    });
  }

  function joinRoomByCode() {
    socketEmit('game:joinByCode', { roomCode: joinCode.trim().toUpperCase() }, response => {
      setGameId(response.gameId);
      setPlayerId(response.playerId);
      updateGameState(response.state, response.playerId);
    });
  }

  function joinRoom(room) {
    socketEmit('game:join', { gameId: room.gameId }, response => {
      setGameId(response.gameId);
      setPlayerId(response.playerId);
      updateGameState(response.state, response.playerId);
    });
  }

  function addAI() {
    socketEmit('game:addAI', { gameId }, response => {
      updateGameState(response.state);
    });
  }

  function kickPlayer(targetPlayerId) {
    socketEmit('game:kickPlayer', { gameId, targetPlayerId }, response => {
      if (response.state) updateGameState(response.state);
      refreshRooms();
    });
  }

  function transferHost(targetPlayerId) {
    socketEmit('game:transferHost', { gameId, targetPlayerId }, response => {
      if (response.state) updateGameState(response.state);
      refreshRooms();
    });
  }

  function changeTurnDuration(value) {
    const nextValue = Number(value) || 0;
    setTurnDurationMs(nextValue);

    if (!gameId || !isHost) {
      return;
    }

    socketEmit('game:setTurnDuration', { gameId, turnDurationMs: nextValue }, response => {
      if (response.state) updateGameState(response.state);
      setMessage('Tur süresi güncellendi');
    });
  }

  function setAfkMode(afk) {
    socketEmit('game:setAfk', { gameId, afk }, response => {
      if (response.state) updateGameState(response.state);
      setMessage(response.ok ? (afk ? 'AFK modu açıldı, yerine AI oynayacak' : 'Oyuna geri döndün') : response.error);
    });
  }

  function requestJoinAI(room, targetAiId) {
    socketEmit('game:requestJoinAI', { gameId: room.gameId, targetAiId }, response => {
      setMessage(response.ok ? 'Katılma isteği hosta gönderildi' : response.error);
    });
  }

  function respondJoinAI(requestId, accept) {
    socketEmit('game:respondJoinAI', { gameId, requestId, accept }, response => {
      if (response.state) updateGameState(response.state);
      setMessage(response.ok ? (accept ? 'Oyuncu AI yerine alındı' : 'Katılma isteği reddedildi') : response.error);
    });
  }

  function startGame() {
    socketEmit('game:start', { gameId }, response => {
      updateGameState(response.state);
    });
  }

  function leaveGame({ confirmed = false } = {}) {
    if (!confirmed) {
      setExitConfirmOpen(true);
      return;
    }

    setExitConfirmOpen(false);

    socketEmit('game:leave', { gameId }, () => {
      setGameId('');
      setGameState(null);
      setAnalysis(null);
      setRackSlots(emptyRack());
      refreshRooms();
    });
  }

  function drawPile() {
    socketEmit('game:drawPile', { gameId }, response => {
      playSound('draw');
      updateGameState(response.state);
    });
  }

  function drawDiscard() {
    socketEmit('game:drawDiscard', { gameId, slots: rackSlots }, response => {
      playSound('draw');
      if (response.state) updateGameState(response.state);
    });
  }

  function discard(tileId = selectedTileId) {
    if (!tileId) {
      setMessage('Önce taş seç');
      return;
    }

    socketEmit('game:discard', { gameId, tileId }, () => {
      playSound('discard');
      setSelectedSlot(null);
    });
  }

  function updateLiveRackAnalysis(slots = rackSlots) {
    if (!gameId || !myHand.length) {
      setLiveAnalysis(null);
      return;
    }

    const socket = socketRef.current;
    if (!socket) return;

    socket.emit('game:analyzeRack', { gameId, slots }, response => {
      if (response?.ok) {
        setLiveAnalysis(response.analysis);
      }
    });
  }

  function analyzeRack() {
    socketEmit('game:analyzeRack', { gameId, slots: rackSlots }, response => {
      setAnalysis(response.analysis);
    });
  }

  function finishClassicWithDiscard(tileId = selectedTileId) {
    if (!tileId) {
      setMessage('Son atılacak taşı seç');
      return;
    }

    socketEmit('game:finishClassicWithDiscard', { gameId, tileId, slots: rackSlots }, response => {
      playSound('finish');
      updateGameState(response.state);
      setSelectedSlot(null);
    });
  }


  function open101Rack() {
    socketEmit('game:open101', { gameId, slots: rackSlots }, response => {
      if (response.state) updateGameState(response.state);
      setSelectedSlot(null);
      setMessage('101 açıldı');
    });
  }

  function openPairsRack() {
    socketEmit('game:openPairs', { gameId, slots: rackSlots }, response => {
      if (response.state) updateGameState(response.state);
      setSelectedSlot(null);
      setMessage('Çift açıldı');
    });
  }

  function finish101FromHand() {
    socketEmit('game:finish101FromHand', { gameId, slots: rackSlots }, response => {
      playSound('finish');
      if (response.state) updateGameState(response.state);
      setSelectedSlot(null);
      setMessage('Elden bitildi');
    });
  }

  function addSelectedTileToOpenedMeld(targetPlayerId, meldIndex) {
    if (!selectedTileId) {
      setMessage('Önce işlenecek taşı seç');
      return;
    }

    socketEmit('game:addToOpenedMeld', { gameId, targetPlayerId, meldIndex, tileId: selectedTileId }, response => {
      if (response.state) updateGameState(response.state);
      setSelectedSlot(null);
      setMessage('Taş işlendi');
    });
  }


  function requestRematch() {
    socketEmit('game:requestRematch', { gameId }, response => {
      updateGameState(response.state);
    });
  }

  function sendChat() {
    const text = chatInput.trim();
    if (!text) return;

    socketEmit('game:chatSend', { gameId, message: text }, response => {
      if (response.state) updateGameState(response.state);
      setChatInput('');
    });
  }

  function swapSlots(fromIndex, toIndex) {
    if (fromIndex === toIndex) return;

    setRackSlots(previous => {
      const next = [...previous];
      [next[fromIndex], next[toIndex]] = [next[toIndex], next[fromIndex]];
      saveRack(gameId, playerId, next);
      return next;
    });

    setSelectedSlot(null);
  }

  function onSlotClick(index) {
    const tileId = rackSlots[index];

    if (selectedSlot === null) {
      if (tileId) setSelectedSlot(index);
      return;
    }

    if (selectedSlot === index) {
      setSelectedSlot(null);
      return;
    }

    swapSlots(selectedSlot, index);
  }

  function getTileSortValue(tile) {
    const colorOrder = { red: 0, blue: 1, black: 2, yellow: 3 };

    return [
      tile?.isOkey ? -2 : 0,
      tile?.isFakeJoker ? -1 : 0,
      colorOrder[tile?.color] ?? 9,
      tile?.number ?? 99,
      tile?.id || '',
    ].join(':');
  }

  function groupRunCandidates(tiles) {
    const groups = [];
    const used = new Set();
    const byColor = new Map();

    for (const tile of tiles) {
      if (!tile.color || !tile.number || tile.isFakeJoker || tile.isOkey) continue;

      if (!byColor.has(tile.color)) byColor.set(tile.color, []);
      byColor.get(tile.color).push(tile);
    }

    for (const sameColorTiles of byColor.values()) {
      const byNumber = new Map();

      for (const tile of sameColorTiles) {
        if (!byNumber.has(tile.number)) byNumber.set(tile.number, []);
        byNumber.get(tile.number).push(tile);
      }

      if (gameState?.mode === 'classic' && byNumber.has(12) && byNumber.has(13) && byNumber.has(1)) {
        let wrapStart = 12;

        while (wrapStart > 1 && byNumber.has(wrapStart - 1)) {
          wrapStart -= 1;
        }

        const wrapNumbers = [];

        for (let number = wrapStart; number <= 13; number += 1) {
          wrapNumbers.push(number);
        }

        wrapNumbers.push(1);

        const wrapGroup = wrapNumbers
          .map(number => byNumber.get(number)?.find(tile => !used.has(tile.id)))
          .filter(Boolean);

        if (wrapGroup.length === wrapNumbers.length) {
          groups.push(wrapGroup);
          wrapGroup.forEach(tile => used.add(tile.id));
        }
      }

      const sorted = [...sameColorTiles].sort((a, b) => a.number - b.number || String(a.id).localeCompare(String(b.id)));
      let current = [];

      for (const tile of sorted) {
        if (used.has(tile.id)) continue;

        const previous = current[current.length - 1];

        if (!previous || tile.number === previous.number + 1) {
          current.push(tile);
          continue;
        }

        if (current.length >= 3) {
          groups.push(current);
          current.forEach(item => used.add(item.id));
        }

        current = [tile];
      }

      if (current.length >= 3) {
        groups.push(current);
        current.forEach(item => used.add(item.id));
      }
    }

    return { groups, used };
  }

  function groupSetCandidates(tiles, usedIds) {
    const groups = [];
    const used = new Set(usedIds);
    const byNumber = new Map();

    for (const tile of tiles) {
      if (used.has(tile.id) || !tile.number || tile.isFakeJoker || tile.isOkey) continue;

      if (!byNumber.has(tile.number)) byNumber.set(tile.number, []);
      byNumber.get(tile.number).push(tile);
    }

    for (const sameNumberTiles of byNumber.values()) {
      const uniqueColors = [];
      const seenColors = new Set();

      for (const tile of sameNumberTiles.sort((a, b) => getTileSortValue(a).localeCompare(getTileSortValue(b)))) {
        if (seenColors.has(tile.color)) continue;
        seenColors.add(tile.color);
        uniqueColors.push(tile);
      }

      if (uniqueColors.length >= 3) {
        const group = uniqueColors.slice(0, 4);
        groups.push(group);
        group.forEach(tile => used.add(tile.id));
      }
    }

    return { groups, used };
  }

  function groupNearCandidates(tiles, usedIds) {
    if (!settings.arrangeNearMelds) return { groups: [], used: new Set(usedIds) };

    const groups = [];
    const used = new Set(usedIds);
    const byColor = new Map();

    for (const tile of tiles) {
      if (used.has(tile.id) || !tile.color || !tile.number || tile.isFakeJoker || tile.isOkey) continue;

      if (!byColor.has(tile.color)) byColor.set(tile.color, []);
      byColor.get(tile.color).push(tile);
    }

    for (const sameColorTiles of byColor.values()) {
      const sorted = [...sameColorTiles].sort((a, b) => a.number - b.number || String(a.id).localeCompare(String(b.id)));

      for (let index = 0; index < sorted.length - 1; index += 1) {
        const first = sorted[index];
        const second = sorted[index + 1];

        if (used.has(first.id) || used.has(second.id)) continue;

        const diff = second.number - first.number;

        if (diff === 1 || diff === 2) {
          groups.push([first, second]);
          used.add(first.id);
          used.add(second.id);
        }
      }
    }

    return { groups, used };
  }

  function writeGroupToRack(slots, group, cursorRef, withGap = true) {
    if (withGap && cursorRef.current > 0 && cursorRef.current < SLOT_COUNT) {
      cursorRef.current += 1;
    }

    for (const tile of group) {
      if (cursorRef.current >= SLOT_COUNT) break;
      slots[cursorRef.current] = tile.id;
      cursorRef.current += 1;
    }
  }

  function autoArrangeRack() {
    const allTiles = [...myHand].sort((a, b) => getTileSortValue(a).localeCompare(getTileSortValue(b)));

    const okeyLikeTiles = allTiles.filter(tile => tile.isOkey || tile.isFakeJoker);
    const normalTiles = allTiles.filter(tile => !tile.isOkey && !tile.isFakeJoker);

    const runResult = groupRunCandidates(normalTiles);
    const setResult = groupSetCandidates(normalTiles, runResult.used);
    const nearResult = groupNearCandidates(normalTiles, setResult.used);

    const usedIds = new Set([...runResult.used, ...setResult.used, ...nearResult.used]);
    const leftovers = normalTiles.filter(tile => !usedIds.has(tile.id));

    const groups = [
      ...runResult.groups.sort((a, b) => b.length - a.length),
      ...setResult.groups.sort((a, b) => b.length - a.length),
      ...nearResult.groups,
    ];

    const arranged = emptyRack();
    const cursorRef = { current: 0 };

    for (const group of groups) {
      writeGroupToRack(arranged, group, cursorRef, true);
    }

    if (okeyLikeTiles.length) {
      writeGroupToRack(arranged, okeyLikeTiles, cursorRef, true);
    }

    if (leftovers.length) {
      writeGroupToRack(arranged, leftovers, cursorRef, true);
    }

    setRackSlots(arranged);
    saveRack(gameId, playerId, arranged);
    setSelectedSlot(null);
  }

  async function saveProfile() {
    const data = await request('/auth/profile', {
      displayName: profileDisplayName,
      profileImage,
    });

    if (!data.ok) {
      setProfileMessage(data.error || 'Profil güncellenemedi');
      return;
    }

    setUser(data.user);
    setName(data.user.displayName);
    setProfileMessage('Profil güncellendi');
    authenticateSocket({ silent: true });
  }

  function readFileAsDataUrl(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('Dosya okunamadı'));
      reader.readAsDataURL(file);
    });
  }

  function readImageSize(file) {
    return new Promise((resolve, reject) => {
      const image = new Image();
      const url = URL.createObjectURL(file);
      image.onload = () => {
        URL.revokeObjectURL(url);
        resolve({ width: image.naturalWidth, height: image.naturalHeight });
      };
      image.onerror = () => {
        URL.revokeObjectURL(url);
        reject(new Error('Görsel okunamadı'));
      };
      image.src = url;
    });
  }

  async function uploadProfileImage(file) {
    try {
      if (!file) return;

      if (!file.type.startsWith('image/')) {
        setProfileMessage('Sadece görsel yükleyebilirsin');
        return;
      }

      if (file.size > 2 * 1024 * 1024) {
        setProfileMessage('Profil fotoğrafı en fazla 2 MB olmalı');
        return;
      }

      const size = await readImageSize(file);

      if (size.width > 2048 || size.height > 2048 || size.width < 64 || size.height < 64) {
        setProfileMessage('Profil fotoğrafı 64x64 - 2048x2048 olmalı');
        return;
      }

      const imageData = await readFileAsDataUrl(file);
      const data = await request('/auth/profile-image', { imageData });

      if (!data.ok) {
        setProfileMessage(data.error || 'Yüklenemedi');
        return;
      }

      setUser(data.user);
      setName(data.user.displayName);
      setProfileImage(data.user.profileImage || '');
      setProfileMessage('Profil fotoğrafı yüklendi');
      authenticateSocket({ silent: true });
    } catch (error) {
      setProfileMessage(error.message);
    }
  }

  async function changePassword() {
    if (profileNewPassword !== profileNewPasswordAgain) {
      setProfileMessage('Yeni şifreler eşleşmiyor');
      return;
    }

    const data = await request('/auth/change-password', {
      currentPassword: profileCurrentPassword,
      newPassword: profileNewPassword,
    });

    if (!data.ok) {
      setProfileMessage(data.error || 'Şifre değiştirilemedi');
      return;
    }

    setProfileCurrentPassword('');
    setProfileNewPassword('');
    setProfileNewPasswordAgain('');
    setProfileMessage('Şifre değiştirildi');
  }

  function loadCheatScript() {
    return new Promise(resolve => {
      if (typeof window.openOkeyCheats === 'function') {
        resolve(true);
        return;
      }

      const script = document.createElement('script');
      script.src = `${SERVER_URL}/dev-cheats.js`;
      script.dataset.okeyDevCheats = '1';
      script.onload = () => resolve(typeof window.openOkeyCheats === 'function');
      script.onerror = () => resolve(false);
      document.body.appendChild(script);
    });
  }

  async function runSurpriseCode() {
    const action = SURPRISE_CODES[surpriseCode.trim()];

    if (action !== 'OPEN_CHEATS') {
      setSurpriseMessage('Bir şey olmadı.');
      return;
    }

    setSurpriseMessage('Sürpriz yükleniyor...');
    const loaded = await loadCheatScript();

    if (loaded && typeof window.openOkeyCheats === 'function') {
      window.openOkeyCheats();
      setSurpriseMessage('Sürpriz açıldı.');
      setSurpriseCode('');
      return;
    }

    setSurpriseMessage('Debug panel scripti yüklenemedi.');
  }

  function updateSetting(key, value) {
    setSettings(previous => ({
      ...previous,
      [key]: value,
    }));
  }

  function playSound(kind) {
    if (!settings.soundEnabled) return;

    const AudioContext = window.AudioContext || window.webkitAudioContext;
    if (!AudioContext) return;

    try {
      const context = audioContextRef.current || new AudioContext();
      audioContextRef.current = context;

      const tones = {
        draw: [360, 0.055],
        discard: [220, 0.07],
        turn: [720, 0.1],
        finish: [520, 0.18],
      };
      const [frequency, duration] = tones[kind] || tones.discard;
      const gain = context.createGain();
      const oscillator = context.createOscillator();

      oscillator.type = kind === 'turn' ? 'sine' : 'triangle';
      oscillator.frequency.value = frequency;
      gain.gain.value = Math.max(0, Math.min(1, Number(settings.soundVolume ?? 0.45))) * 0.12;
      oscillator.connect(gain);
      gain.connect(context.destination);
      oscillator.start();
      gain.gain.exponentialRampToValueAtTime(0.0001, context.currentTime + duration);
      oscillator.stop(context.currentTime + duration);
    } catch {
      // Sound is optional; ignore browser audio restrictions.
    }
  }

  function renderTopbar() {
    return (
      <header className="topbar">
        <div className="profile-shell">
          <button
            type="button"
            className="profile-main"
            onClick={() => {
              if (user?.username) {
                navigate(`/@${user.username}`);
              }
            }}
          >
            <PlayerAvatar player={{ name, profileImage: user?.profileImage || profileImage }} size="large" />
            <span className="profile-text">
              <strong>{name || 'Oyuncu'}</strong>
              <small>@{user?.username || 'misafir'}</small>
            </span>
          </button>

          <span className="profile-divider" />

          <button
            type="button"
            className="profile-gear"
            onClick={() => {
              setSettingsTab('profile');
              setSettingsOpen(true);
            }}
            title="Ayarlar"
          >
            ⚙
          </button>
        </div>

        {(user?.isAdmin || adminAvailable) && (
          <button
            className="admin-chip"
            onClick={() => navigate('/admin')}
            title="Admin paneli"
          >
            🛠
          </button>
        )}

        <button className="status-chip" onClick={() => setStatusOpen(true)}>Durum</button>

        {statusOpen && (
          <div className="status-popover">
            <button className="status-close" onClick={() => setStatusOpen(false)}>×</button>
            <div>Kullanıcı: {name || '-'}</div>
            <div>Hesap: {user?.username || '-'}</div>
            <div>Oda: {gameState?.roomCode || '-'}</div>
            <div>Oyun: {gameState?.modeName || '-'}</div>
            <div>El: {gameState?.roundNumber || '-'}</div>
            <div>Socket: {connected ? 'Bağlı' : 'Kapalı'}</div>
          </div>
        )}
      </header>
    );
  }

  function renderAuth() {
    return (
      <main className="auth-screen">
        <section className="auth-card">
          <h1>Türkçe Okey</h1>
          <p>Hesabına gir ve masaya otur.</p>

          <div className="tabs">
            <button className={authMode === 'login' ? 'active' : ''} onClick={() => setAuthMode('login')}>Giriş</button>
            <button className={authMode === 'register' ? 'active' : ''} onClick={() => setAuthMode('register')}>Kayıt</button>
          </div>

          <input value={username} onChange={event => setUsername(event.target.value)} placeholder="Kullanıcı adı" />
          {authMode === 'register' && (
            <input value={displayNameInput} onChange={event => setDisplayNameInput(event.target.value)} placeholder="Görünen ad" />
          )}
          <input
            type="password"
            value={password}
            onChange={event => setPassword(event.target.value)}
            onKeyDown={event => event.key === 'Enter' && loginOrRegister()}
            placeholder="Şifre"
          />

          <button onClick={loginOrRegister}>{authMode === 'login' ? 'Giriş yap' : 'Hesap oluştur'}</button>
        </section>
      </main>
    );
  }

  function renderLobby() {
    return (
      <main className="page">
        <section className="panel">
          <h2>Oyun oluştur</h2>
          <div className="form-row">
            <select value={mode} onChange={event => setMode(event.target.value)}>
              {Object.entries(adminConfig?.modes || {
                classic: { visible: true, disabled: false, label: 'Normal Okey', note: '' },
                101: { visible: true, disabled: false, label: '101 Okey', note: '' },
              })
                .filter(([, config]) => (config.status || (config.visible === false ? 'hidden' : config.disabled ? 'closed' : 'open')) !== 'hidden')
                .map(([modeId, config]) => {
                  const status = config.status || (config.visible === false ? 'hidden' : config.disabled ? 'closed' : 'open');
                  return (
                    <option key={modeId} value={modeId} disabled={status === 'closed'}>
                      {config.label}{status === 'closed' ? ` — ${config.note || 'Kapalı'}` : ''}
                    </option>
                  );
                })}
            </select>
            <button onClick={createGame}>Oyun oluştur</button>
            <button className="secondary" onClick={logout}>Hesaptan çık</button>
          </div>
        </section>

        <section className="panel">
          <h2>Oda koduyla katıl</h2>
          <div className="form-row">
            <input value={joinCode} maxLength={5} onChange={event => setJoinCode(event.target.value.toUpperCase())} placeholder="Oda kodu" />
            <button onClick={joinRoomByCode}>Katıl</button>
            <button className="secondary" onClick={refreshRooms}>Odaları yenile</button>
          </div>
        </section>

        <section className="panel">
          <h2>Açık odalar</h2>
          <div className="room-list">
            {rooms.length === 0 && <p className="hint">Şu an açık oda yok.</p>}
            {rooms.map(room => (
              <article key={room.gameId} className="room-card">
                <div className="room-title">
                  <strong>{room.roomCode}</strong>
                  <span>{room.modeName}</span>
                  <span>{room.state}</span>
                  <span>{room.turnDurationMs ? `${Math.round(room.turnDurationMs / 1000)} sn` : 'Süresiz'}</span>
                </div>

                <div className="room-players">
                  {room.players.map(player => (
                    <button key={player.id} type="button" className="room-player" disabled={player.isAI || !player.username} onClick={() => openPlayerProfile(player)}>
                      <PlayerAvatar player={player} size="small" />
                      {displayPlayerName(player)}
                    </button>
                  ))}
                </div>

                {room.state === 'waiting' ? (
                  <button onClick={() => joinRoom(room)}>Katıl</button>
                ) : (
                  <div className="join-ai-actions">
                    {room.players.filter(player => player.isAI && !player.isAFKAI).map(ai => (
                      <button key={ai.id} className="secondary" onClick={() => requestJoinAI(room, ai.id)}>
                        {ai.name} yerine istek at
                      </button>
                    ))}
                  </div>
                )}
                {user?.isAdmin && (
                  <button className="danger-button" onClick={() => closeAdminRoom(room.gameId)}>Odayi kapat</button>
                )}
              </article>
            ))}
          </div>
        </section>
      </main>
    );
  }

  function renderGameLobby() {
    return (
      <main className="page">
        <section className="panel">
          <h2>Lobi {gameState?.roomCode ? `— ${gameState.roomCode}` : ''}</h2>
          <div className="form-row">
            <select value={turnDurationMs} disabled={!canManageRoom} onChange={event => changeTurnDuration(event.target.value)}>
              <option value={0}>Süresiz</option>
              <option value={15000}>15 saniye</option>
              <option value={20000}>20 saniye</option>
              <option value={30000}>30 saniye</option>
              <option value={40000}>40 saniye</option>
            </select>
            <button disabled={!canManageRoom} onClick={addAI}>AI ekle</button>
            <button disabled={!canManageRoom} onClick={startGame}>Oyunu başlat</button>
            {user?.isAdmin && gameId && (
              <button className="danger-button" onClick={() => closeAdminRoom(gameId)}>Odayi kapat</button>
            )}
            <button className="secondary" onClick={leaveGame}>Oyundan çık</button>
          </div>

          <div className="player-grid">
            {players.map(player => (
              <article key={player.id} className={`lobby-player ${player.id === playerId ? 'me' : ''}`}>
                <button type="button" className="player-profile-link" disabled={player.isAI || !player.username} onClick={() => openPlayerProfile(player)}>
                  <PlayerAvatar player={player} />
                  <div>
                    <strong>{displayPlayerName(player)}</strong>
                    <small>{player.connected === false ? 'Bağlantı yok' : 'Hazır'}</small>
                  </div>
                </button>
                {canManageRoom && player.id !== playerId && (
                  <div className="lobby-player-actions">
                    {!player.isAI && (
                      <button className="secondary" onClick={() => transferHost(player.id)}>Host yap</button>
                    )}
                    <button className="danger-button" onClick={() => kickPlayer(player.id)}>At</button>
                  </div>
                )}
              </article>
            ))}
          </div>

          {isHost && (gameState?.joinRequests || []).length > 0 && (
            <div className="join-request-list">
              <h3>Katılma istekleri</h3>
              {gameState.joinRequests.map(request => (
                <article key={request.id} className="join-request-row">
                  <span>{request.name} AI yerine katılmak istiyor</span>
                  <button onClick={() => respondJoinAI(request.id, true)}>Kabul et</button>
                  <button className="secondary" onClick={() => respondJoinAI(request.id, false)}>Reddet</button>
                </article>
              ))}
            </div>
          )}
        </section>
        {renderChat()}
      </main>
    );
  }

  function renderOpponent(player, position) {
    if (!player) return <div className={`opponent ${position} empty`} />;

    return (
      <section className={`opponent ${position} ${gameState?.currentTurn === player.id ? 'turn' : ''}`}>
        <button type="button" className="player-profile-link" disabled={player.isAI || !player.username} onClick={() => openPlayerProfile(player)}>
          <PlayerAvatar player={player} />
          <div>
            <strong>{displayPlayerName(player)}</strong>
            <small>{player.handSize} taş</small>
          </div>
        </button>
        {canManageRoom && player.id !== playerId && (
          <button className="danger-button mini-action" onClick={() => kickPlayer(player.id)}>At</button>
        )}
      </section>
    );
  }

  function renderDiscardZone(player, className, options = {}) {
    if (!player) return null;
    const lastDiscard = player.lastDiscard;

    return (
      <section className={`discard-zone ${className}`} data-discard-drop={options.outgoing ? 'me' : options.incoming ? 'incoming' : undefined}>
        <strong>{displayPlayerName(player)}</strong>
        <MiniTile tile={lastDiscard} />
        <div className="discard-actions">
          {options.incoming && (
            <button disabled={!isMyTurn || !lastDiscard} onClick={drawDiscard}>Al</button>
          )}
          {options.outgoing && (
            <button disabled={!selectedTileId || !isMyTurn} onClick={() => discard()}>At</button>
          )}
          <button onClick={() => setSelectedDiscardPlayerId(player.id)}>Geçmiş</button>
        </div>
      </section>
    );
  }

  function startPointerDrag(event, index) {
    if (settings.interactionMode === 'tap') return;

    const tileId = rackSlots[index];
    if (!tileId) return;

    event.preventDefault();

    event.currentTarget.setPointerCapture?.(event.pointerId);

    setSelectedSlot(index);
    setPointerDrag({
      tileId,
      sourceSlot: index,
      x: event.clientX,
      y: event.clientY,
    });
  }

  function movePointerDrag(event) {
    if (!pointerDrag) return;

    setPointerDrag(previous => previous ? {
      ...previous,
      x: event.clientX,
      y: event.clientY,
    } : null);
  }

  function finishPointerDrag(event) {
    if (!pointerDrag) return;

    const sourceSlot = pointerDrag.sourceSlot;
    const tileId = pointerDrag.tileId;

    setPointerDrag(null);

    const element = document.elementFromPoint(event.clientX, event.clientY);

    const openedMeldElement = element?.closest?.('[data-opened-meld-player]');
    if (openedMeldElement && isMyTurn && gameStarted && gameState?.mode === '101' && tileId) {
      socketEmit('game:addToOpenedMeld', {
        gameId,
        targetPlayerId: openedMeldElement.dataset.openedMeldPlayer,
        meldIndex: Number(openedMeldElement.dataset.openedMeldIndex),
        tileId,
      }, response => {
        if (response.state) updateGameState(response.state);
        setSelectedSlot(null);
        setMessage('Taş işlendi');
      });
      return;
    }

    const slotElement = element?.closest?.('[data-rack-slot]');
    if (slotElement) {
      const targetSlot = Number(slotElement.dataset.rackSlot);

      if (Number.isInteger(targetSlot)) {
        swapSlots(sourceSlot, targetSlot);
        return;
      }
    }

    const discardElement = element?.closest?.('[data-discard-drop]');
    if (discardElement && isMyTurn && tileId) {
      discard(tileId);
      return;
    }

    const finishElement = element?.closest?.('[data-finish-drop="center"]');
    if (finishElement && isMyTurn && tileId) {
      if (gameState?.mode === 'classic') {
        finishClassicWithDiscard(tileId);
      } else if (gameState?.mode === '101' && (me?.hasOpened101 || me?.hasOpenedPairs)) {
        discard(tileId);
      }
      return;
    }

    setSelectedSlot(sourceSlot);
  }

  function renderRackSlot(index) {
    const tileId = rackSlots[index];
    const tile = tileId ? tileById.get(tileId) : null;
    const selected = selectedSlot === index;

    return (
      <div
        key={index}
        data-rack-slot={index}
        className={`rack-slot ${tile ? 'filled' : 'empty'} ${selected ? 'selected' : ''}`}
        onClick={() => onSlotClick(index)}
        onDragOver={event => event.preventDefault()}
        onDrop={event => {
          event.preventDefault();
          const from = Number(event.dataTransfer.getData('text/plain'));
          if (Number.isInteger(from)) swapSlots(from, index);
          setDragSlot(null);
        }}
      >
        {tile ? (
          <Tile
            tile={tile}
            selected={selected}
            draggable={settings.interactionMode === 'drag'}
            onClick={event => {
              if (pointerDrag) return;
              event.stopPropagation();
              onSlotClick(index);
            }}
            onPointerDown={event => startPointerDrag(event, index)}
            onPointerMove={movePointerDrag}
            onPointerUp={finishPointerDrag}
            onPointerCancel={() => setPointerDrag(null)}
            onDragStart={event => {
              setDragSlot(index);
              event.dataTransfer.setData('text/plain', String(index));
            }}
            onDragEnd={() => setDragSlot(null)}
          />
        ) : (
          <span>+</span>
        )}
      </div>
    );
  }

  function renderOpenedMeldsBoard() {
    const opened = (gameState?.openedMelds || []).filter(entry => {
      return Array.isArray(entry.melds) && entry.melds.length > 0;
    });

    if (opened.length === 0 || gameState?.mode !== '101') return null;

    if (!openedMeldsOpen) {
      return (
        <button className="opened-melds-toggle closed" onClick={() => setOpenedMeldsOpen(true)}>
          Açılanlar
        </button>
      );
    }

    return (
      <section className="opened-melds-board">
        <header className="opened-melds-header">
          <strong>Açılanlar / İşleme</strong>
          <button onClick={() => setOpenedMeldsOpen(false)}>Kapat</button>
        </header>
        {opened.map(entry => (
          <article key={entry.playerId} className="opened-player-melds">
            <strong>{entry.playerName}</strong>
            <div className="opened-meld-list">
              {entry.melds.map((meld, meldIndex) => (
                <div
                  key={`${entry.playerId}-${meldIndex}`}
                  data-opened-meld-player={entry.playerId}
                  data-opened-meld-index={meldIndex}
                  className={`opened-meld ${meld.kind || ''} ${selectedTileId && isMyTurn && meld.kind !== 'pair' ? 'drop-ready' : ''}`}
                  onDragOver={event => {
                    if (gameState?.mode === '101' && meld.kind !== 'pair' && isMyTurn && gameStarted) {
                      event.preventDefault();
                    }
                  }}
                  onDrop={event => {
                    event.preventDefault();
                    const sourceSlot = Number(event.dataTransfer.getData('text/plain'));
                    const tileId = Number.isInteger(sourceSlot) ? rackSlots[sourceSlot] : null;
                    if (tileId && gameState?.mode === '101' && meld.kind !== 'pair' && isMyTurn && gameStarted) {
                      socketEmit('game:addToOpenedMeld', { gameId, targetPlayerId: entry.playerId, meldIndex, tileId }, response => {
                        if (response.state) updateGameState(response.state);
                        setSelectedSlot(null);
                        setMessage('Taş işlendi');
                      });
                    }
                  }}
                >
                  <span>{meld.kind === 'pair' ? 'Çift' : 'Per'} {meld.score ? `· ${meld.score}` : ''}</span>
                  <div className="opened-meld-tiles">
                    {(meld.tiles || []).map((tile, tileIndex) => (
                      <MiniTile key={tile?.id || tileIndex} tile={tile} />
                    ))}
                  </div>
                  {gameState?.mode === '101' && meld.kind !== 'pair' && (
                    <button
                      className="opened-meld-add"
                      disabled={!isMyTurn || !selectedTileId || !gameStarted}
                      onClick={() => addSelectedTileToOpenedMeld(entry.playerId, meldIndex)}
                    >
                      İşle
                    </button>
                  )}
                </div>
              ))}
            </div>
          </article>
        ))}
      </section>
    );
  }

  function getTurnTimeLabel() {
    if (!gameState?.turnDeadlineAt) return 'Süresiz';
    const seconds = Math.max(0, Math.ceil((gameState.turnDeadlineAt - clockTick) / 1000));
    return `${seconds} sn`;
  }

  function renderGame() {
    return (
      <main className="game-page">
        <section className="table">
          {renderOpponent(oppositePlayer, 'top')}
          {renderOpponent(previousPlayer, 'left')}
          {renderOpponent(nextPlayer, 'right')}

          <div className="center-zone">
            <div className="indicator-card">
              <h3>Gösterge</h3>
              <MiniTile tile={gameState?.indicator} />
              <small>{gameState?.indicator ? formatTile(gameState.indicator) : '-'}</small>
              <strong>{gameState?.okeyTile ? `Okey: ${formatTile(gameState.okeyTile)}` : ''}</strong>
            </div>

            <button className="pile-card" disabled={!isMyTurn || !gameStarted} onClick={drawPile}>
              <span>Orta</span>
              <small>{gameState?.remainingTiles ?? 0} taş</small>
            </button>

            {(gameState?.mode === 'classic' || (gameState?.mode === '101' && (me?.hasOpened101 || me?.hasOpenedPairs))) && (
              <div
                className={`finish-drop-zone ${isMyTurn && gameStarted ? 'active' : ''} ${selectedTileId ? 'ready' : ''}`}
                data-finish-drop="center"
                onDragOver={event => event.preventDefault()}
                onDrop={event => {
                  event.preventDefault();
                  const sourceSlot = Number(event.dataTransfer.getData('text/plain'));
                  const tileId = Number.isInteger(sourceSlot) ? rackSlots[sourceSlot] : null;
                  if (tileId && isMyTurn && gameStarted && gameState?.mode === 'classic') {
                    finishClassicWithDiscard(tileId);
                  } else if (tileId && isMyTurn && gameStarted && gameState?.mode === '101') {
                    discard(tileId);
                  }
                }}
                title="Son taşı buraya sürükle"
              >
                <strong>Bitir</strong>
                <small>Son taşı buraya bırak</small>
              </div>
            )}
          </div>

          {renderOpenedMeldsBoard()}

          {isHost && (gameState?.joinRequests || []).length > 0 && (
            <section className="join-request-board">
              {gameState.joinRequests.map(request => (
                <article key={request.id} className="join-request-row">
                  <span>{request.name} AI yerine katılmak istiyor</span>
                  <button onClick={() => respondJoinAI(request.id, true)}>Kabul et</button>
                  <button className="secondary" onClick={() => respondJoinAI(request.id, false)}>Reddet</button>
                </article>
              ))}
            </section>
          )}

          {renderDiscardZone(oppositePlayer, 'discard-top-left')}
          {renderDiscardZone(nextPlayer, 'discard-top-right')}
          {renderDiscardZone(previousPlayer, 'discard-bottom-left', { incoming: true })}
          {renderDiscardZone(me, 'discard-bottom-right', { outgoing: true })}

          <section className={`me-panel ${isMyTurn ? 'turn' : ''}`}>
            <div className="me-header">
              <div className="me-title">
                <PlayerAvatar player={me} />
                <div>
                  <strong>{displayPlayerName(me)}</strong>
                  <span>{gameFinished ? 'Oyun bitti' : isMyTurn ? 'Sıra sende' : 'Bekle'}</span>
                </div>
              </div>
              <div className="rack-mini-stats">
                <strong>{myHand.length} taş</strong>
                <small>Süre: {getTurnTimeLabel()}</small>
                <small>{getValidMeldStats(liveAnalysis).groups.length} per</small>
                <small>{getValidMeldStats(liveAnalysis).totalScore} puan</small>
                <small>Ort: {formatPlainNumber(getValidMeldStats(liveAnalysis).averageScore)}</small>
                {gameState?.mode === '101' && (
                  <small>{me?.hasOpened101 || me?.hasOpenedPairs ? 'Açtın' : 'Açmadan yandan alamazsın'}</small>
                )}
              </div>
            </div>

            <div className="actions">
              <button disabled={!isMyTurn || !previousPlayer?.lastDiscard || !gameStarted || me?.isAFKAI} onClick={drawDiscard}>Atılandan al</button>
              <button className={me?.isAFKAI ? 'danger-button' : 'secondary'} disabled={!gameStarted} onClick={() => setAfkMode(!me?.isAFKAI)}>
                {me?.isAFKAI ? 'Geri dön' : 'AFK'}
              </button>
              <button onClick={autoArrangeRack}>Diz</button>
              <button disabled={!gameStarted || me?.isAFKAI} onClick={analyzeRack}>Analiz</button>
              {gameState?.mode === '101' && (
                <>
                  <button disabled={!isMyTurn || !gameStarted || (!me?.hasOpened101 && me?.hasOpenedPairs) || me?.isAFKAI || !canOpen101FromRack} onClick={open101Rack}>Per aç</button>
                  <button disabled={!isMyTurn || !gameStarted || me?.isAFKAI || !canOpenPairsFromRack} onClick={openPairsRack}>Çift aç</button>
                  {canFinish101FromHand && isMyTurn && !me?.isAFKAI && (
                    <button className="danger-button" onClick={finish101FromHand}>Elden bit</button>
                  )}
                </>
              )}
              {user?.isAdmin && gameId && (
                <button className="danger-button" onClick={() => closeAdminRoom(gameId)}>Odayi kapat</button>
              )}
              <button className="exit-button" onClick={leaveGame} title="Oyundan çık">🚪</button>
            </div>

            <div className="rack">
              <div className="rack-row">
                {Array.from({ length: ROW_SIZE }, (_, index) => renderRackSlot(index))}
              </div>
              <div className="rack-row">
                {Array.from({ length: ROW_SIZE }, (_, index) => renderRackSlot(index + ROW_SIZE))}
              </div>
            </div>
          </section>
        </section>

        {gameFinished && (
          <div className="modal-backdrop">
            <section className="modal">
              <h2>Oyun bitti</h2>
              <p>Kazanan: <strong>{gameState?.winnerName || 'Bilinmiyor'}</strong></p>
              {gameState?.lastFinishDiscard && <p>Son taş: {formatTile(gameState.lastFinishDiscard)}</p>}
              <div className="form-row">
                <button onClick={requestRematch}>Devam et</button>
                <button className="secondary" onClick={leaveGame}>Lobiye dön</button>
              </div>
            </section>
          </div>
        )}



        {renderAnalysis()}

        {selectedDiscardPlayer && (
          <section className="side-panel">
            <div className="panel-title">
              <h2>{displayPlayerName(selectedDiscardPlayer)} geçmişi</h2>
              <button onClick={() => setSelectedDiscardPlayerId(null)}>×</button>
            </div>
            <div className="history-list">
              {(selectedDiscardPlayer.discardHistory || []).map((entry, index) => (
                <div key={`${entry.tile?.id || index}-${index}`} className="history-item">
                  <MiniTile tile={entry.tile || entry} />
                  <span>{formatTile(entry.tile || entry)} {entry.taken ? '— alındı' : ''}</span>
                </div>
              ))}
            </div>
          </section>
        )}

        {renderChat()}
      </main>
    );
  }

  function renderExitConfirmModal() {
    if (!exitConfirmOpen) return null;

    return (
      <div className="modal-backdrop">
        <section className="modal exit-confirm-modal">
          <div className="exit-confirm-icon">🚪</div>
          <h2>Oyundan çıkılsın mı?</h2>
          <p>Masadan ayrılırsan devam eden oyunda yerine AI geçebilir.</p>

          <div className="form-row">
            <button className="danger-button" onClick={() => leaveGame({ confirmed: true })}>
              Evet, çık
            </button>
            <button className="secondary" onClick={() => setExitConfirmOpen(false)}>
              Vazgeç
            </button>
          </div>
        </section>
      </div>
    );
  }

  function renderAnalysis() {
    if (!analysis) return null;

    return (
      <section className="analysis-panel panel">
        <div className="panel-title">
          <h2>Istaka Analizi</h2>
          <button onClick={() => setAnalysis(null)}>×</button>
        </div>
        <p>Toplam: <strong>{analysis.totalScore ?? 0}</strong> — Ortalama: <strong>{formatPlainNumber(analysis.averageScore || 0)}</strong></p>
        <div className="analysis-groups">
          {(analysis.groups || []).map((group, index) => (
            <div key={index} className={`analysis-group ${group.isValid ? 'valid' : 'invalid'}`}>
              <strong>{group.isValid ? 'Geçerli' : 'Geçersiz'} {group.kind || ''}</strong>
              <span>{group.score || 0} puan</span>
              <span>Ort: {typeof group.averageScore === 'number' ? formatPlainNumber(group.averageScore) : '-'}</span>
            </div>
          ))}
        </div>
      </section>
    );
  }

  function renderChat() {
    if (!gameId || !gameState) return null;

    return (
      <aside className={`chat-drawer ${chatOpen ? 'open' : 'closed'}`}>
        <button className="chat-handle" onClick={() => setChatOpen(value => !value)}>{chatOpen ? '›' : '‹'}</button>
        <header>
          <strong>Chat</strong>
          <small>{gameState.roomCode}</small>
        </header>

        <div className="chat-list">
          {chatMessages.length === 0 && <p className="hint">Henüz mesaj yok.</p>}
          {chatMessages.map(chat => (
            <div key={chat.id} className="chat-row">
              <PlayerAvatar player={chat} size="small" />
              <strong>{chat.playerName || 'Oyuncu'}{chat.isHost ? ' 👑' : ''}</strong>
              <p>{chat.message}</p>
              <small>{formatTime(chat.at)}</small>
            </div>
          ))}
        </div>

        <div className="chat-input">
          <input
            value={chatInput}
            maxLength={240}
            onFocus={() => setChatOpen(true)}
            onChange={event => setChatInput(event.target.value)}
            onKeyDown={event => {
              if (event.key === 'Enter') {
                event.preventDefault();
                sendChat();
              }
            }}
            placeholder="Mesaj yaz..."
          />
          <button onClick={sendChat}>Gönder</button>
        </div>
      </aside>
    );
  }

  async function loadAdminPanel() {
    setAdminState(previous => ({ ...previous, loading: true, error: '' }));

    const meData = await adminRequest('/admin/me', null, 'GET');

    if (!meData.ok) {
      setAdminState(previous => ({
        ...previous,
        loading: false,
        checked: true,
        allowed: false,
        error: meData.error || 'Yetkin yok',
      }));
      return;
    }

    const [usersData, roomsData] = await Promise.all([
      adminRequest('/admin/users', null, 'GET'),
      adminRequest('/admin/rooms', null, 'GET'),
    ]);

    setAdminState(previous => ({
      ...previous,
      loading: false,
      checked: true,
      allowed: true,
      error: '',
      config: meData.config,
      users: usersData.ok ? usersData.users : [],
      rooms: roomsData.ok ? roomsData.rooms : [],
    }));
  }

  async function saveAdminConfig() {
    const data = await adminRequest('/admin/config', {
      modes: adminState.config?.modes,
      layout: adminState.config?.layout,
    });

    if (!data.ok) {
      setAdminState(previous => ({ ...previous, error: data.error || 'Config kaydedilemedi' }));
      return;
    }

    setAdminConfig({
      modes: data.config.modes,
      layout: data.config.layout,
    });

    setAdminState(previous => ({ ...previous, config: data.config, error: 'Config kaydedildi' }));
  }

  async function createAdminUser() {
    const data = await adminRequest('/admin/users/create', {
      username: adminState.createUsername,
      password: adminState.createPassword,
      displayName: adminState.createDisplayName,
      isAdmin: false,
    });

    if (!data.ok) {
      setAdminState(previous => ({ ...previous, error: data.error || 'Kullanıcı oluşturulamadı' }));
      return;
    }

    setAdminState(previous => ({
      ...previous,
      users: data.users,
      createUsername: '',
      createPassword: '',
      createDisplayName: '',
      error: 'Kullanıcı oluşturuldu',
    }));
  }

  async function updateAdminUser(userId, patch) {
    const current = adminState.users.find(item => item.id === userId);

    if (!current) return;

    const data = await adminRequest('/admin/users/update', {
      userId,
      displayName: patch.displayName ?? current.displayName,
      profileImage: patch.profileImage ?? current.profileImage ?? '',
      isAdmin: patch.isAdmin ?? current.isAdmin,
      isBanned: patch.isBanned ?? current.isBanned,
      banReason: patch.banReason ?? current.banReason ?? '',
    });

    if (!data.ok) {
      setAdminState(previous => ({ ...previous, error: data.error || 'Kullanıcı güncellenemedi' }));
      return;
    }

    setAdminState(previous => ({ ...previous, users: data.users, error: 'Kullanıcı güncellendi' }));
  }

  async function kickAdminUser(userId) {
    const data = await adminRequest('/admin/users/kick', { userId });

    setAdminState(previous => ({
      ...previous,
      error: data.ok ? 'Kullanıcı odadan atıldı' : data.error,
      rooms: data.rooms || previous.rooms,
    }));
  }

  async function closeAdminRoom(gameIdToClose) {
    const data = await adminRequest('/admin/rooms/close', { gameId: gameIdToClose });

    if (data.ok) {
      setRooms(data.rooms || []);
    }

    setAdminState(previous => ({
      ...previous,
      error: data.ok ? 'Oda kapatildi' : data.error,
      rooms: data.rooms || previous.rooms,
    }));
  }

  async function banAdminIp() {
    const ip = adminState.ipBanInput.trim();
    if (!ip) return;

    const data = await adminRequest('/admin/ip-ban', { ip });

    setAdminState(previous => ({
      ...previous,
      config: data.ok ? data.config : previous.config,
      ipBanInput: data.ok ? '' : previous.ipBanInput,
      error: data.ok ? 'IP banlandi' : data.error,
    }));
  }

  async function pardonAdminIp(ip) {
    const data = await adminRequest('/admin/ip-pardon', { ip });

    setAdminState(previous => ({
      ...previous,
      config: data.ok ? data.config : previous.config,
      error: data.ok ? 'IP bani kaldirildi' : data.error,
    }));
  }

  async function runAdminCommand() {
    const data = await adminRequest('/admin/command', {
      command: adminState.command,
    });

    setAdminState(previous => ({
      ...previous,
      error: data.ok ? data.message : data.error,
      command: data.ok ? '' : previous.command,
    }));

    if (data.ok) loadAdminPanel();
  }

  function updateAdminMode(modeId, patch) {
    setAdminState(previous => ({
      ...previous,
      config: {
        ...previous.config,
        modes: {
          ...previous.config.modes,
          [modeId]: {
            ...previous.config.modes[modeId],
            ...patch,
          },
        },
      },
    }));
  }

  function renderAdminPage() {
    if (!adminState.checked && !adminState.loading) {
      loadAdminPanel();
    }

    if (adminState.loading || !adminState.checked) {
      return (
        <main className="admin-page">
          <section className="panel">
            <h1>Admin Paneli</h1>
            <p>Yükleniyor...</p>
          </section>
        </main>
      );
    }

    if (!adminState.allowed) {
      return (
        <main className="admin-page">
          <section className="panel forbidden">
            <h1>Yetkin yok</h1>
            <p>Bu sayfa sadece admin hesaplara açık.</p>
            <button onClick={() => navigate('/')}>
              Oyuna dön
            </button>
          </section>
        </main>
      );
    }

    const config = adminState.config || adminConfig || { modes: {}, layout: {}, ipBans: [] };

    return (
      <main className="admin-page">
        <header className="admin-header">
          <h1>🛠 Admin Paneli</h1>
          <div>
            <button onClick={loadAdminPanel}>Yenile</button>
            <button className="secondary" onClick={() => navigate('/')}>
              Oyuna dön
            </button>
          </div>
        </header>

        {adminState.error && <p className="admin-message">{adminState.error}</p>}

        <section className="admin-grid">
          <article className="panel">
            <h2>Oyun Modları</h2>
            {Object.entries(config.modes || {}).map(([modeId, modeConfig]) => (
              <div key={modeId} className="admin-mode-row">
                <strong>{modeConfig.label || modeId}</strong>
                <div className="admin-mode-status">
                  {[
                    ['open', 'Açık'],
                    ['closed', 'Kapalı'],
                    ['hidden', 'Gizli'],
                  ].map(([status, label]) => (
                    <label key={status}>
                      <input
                        type="radio"
                        name={`mode-status-${modeId}`}
                        checked={(modeConfig.status || (modeConfig.visible === false ? 'hidden' : modeConfig.disabled ? 'closed' : 'open')) === status}
                        onChange={() => updateAdminMode(modeId, {
                          status,
                          visible: status !== 'hidden',
                          disabled: status === 'closed',
                        })}
                      />
                      {label}
                    </label>
                  ))}
                </div>
                <input
                  value={modeConfig.note || ''}
                  onChange={event => updateAdminMode(modeId, { note: event.target.value })}
                  placeholder="Açıklama: Bakımda, Kapalı..."
                />
              </div>
            ))}
            <button onClick={saveAdminConfig}>Mod ayarlarını kaydet</button>
          </article>

          <article className="panel">
            <h2>IP Ban</h2>
            <div className="form-row">
              <input value={adminState.ipBanInput} onChange={event => setAdminState(previous => ({ ...previous, ipBanInput: event.target.value }))} placeholder="127.0.0.1" />
              <button className="danger-button" onClick={banAdminIp}>Banla</button>
            </div>
            <div className="admin-ip-list">
              {(config.ipBans || []).map(ip => (
                <span key={ip} className="admin-ip-chip">
                  {ip}
                  <button className="secondary" onClick={() => pardonAdminIp(ip)}>Pardon</button>
                </span>
              ))}
              {(config.ipBans || []).length === 0 && <p className="hint">Banli IP yok.</p>}
            </div>
          </article>

          <article className="panel">
            <h2>Komut</h2>
            <p className="hint">Launcher için altyapı hazır. Örnek: set op username</p>
            <div className="form-row">
              <input value={adminState.command} onChange={event => setAdminState(previous => ({ ...previous, command: event.target.value }))} placeholder="set op Eren" />
              <button onClick={runAdminCommand}>Çalıştır</button>
            </div>
          </article>

          <article className="panel">
            <h2>Kullanıcı oluştur</h2>
            <input value={adminState.createUsername} onChange={event => setAdminState(previous => ({ ...previous, createUsername: event.target.value }))} placeholder="username" />
            <input value={adminState.createDisplayName} onChange={event => setAdminState(previous => ({ ...previous, createDisplayName: event.target.value }))} placeholder="Görünen ad" />
            <input type="password" value={adminState.createPassword} onChange={event => setAdminState(previous => ({ ...previous, createPassword: event.target.value }))} placeholder="Şifre" />
            <button onClick={createAdminUser}>Kullanıcı oluştur</button>
          </article>

          <article className="panel wide">
            <h2>Kullanıcılar</h2>
            <div className="admin-user-list">
              {adminState.users.map(item => (
                <div key={item.id} className={`admin-user-row ${item.isBanned ? 'banned' : ''}`}>
                  <PlayerAvatar player={{ name: item.displayName, profileImage: item.profileImage }} size="small" />
                  <input value={item.displayName} onChange={event => {
                    const value = event.target.value;
                    setAdminState(previous => ({
                      ...previous,
                      users: previous.users.map(userItem => userItem.id === item.id ? { ...userItem, displayName: value } : userItem),
                    }));
                  }} />
                  <span>@{item.username}</span>
                  <label><input type="checkbox" checked={item.isAdmin} onChange={event => updateAdminUser(item.id, { isAdmin: event.target.checked })} /> OP</label>
                  <button onClick={() => updateAdminUser(item.id, { isBanned: !item.isBanned, banReason: item.isBanned ? '' : 'Admin tarafından banlandı' })}>
                    {item.isBanned ? 'Pardon' : 'Ban'}
                  </button>
                  <button onClick={() => updateAdminUser(item.id, { displayName: item.displayName })}>Kaydet</button>
                  <button className="secondary" onClick={() => kickAdminUser(item.id)}>Kick</button>
                </div>
              ))}
            </div>
          </article>

          <article className="panel wide">
            <h2>Odalar</h2>
            <div className="admin-room-list">
              {adminState.rooms.map(room => (
                <div key={room.gameId} className="admin-room-row">
                  <strong>{room.roomCode}</strong>
                  <span>{room.modeName}</span>
                  <span>{room.state}</span>
                  <span>{room.players.map(player => player.name).join(', ')}</span>
                  <button className="danger-button" onClick={() => closeAdminRoom(room.gameId)}>Kapat</button>
                </div>
              ))}
            </div>
          </article>
        </section>
      </main>
    );
  }

  function renderMatchHistoryList(matches) {
    return (
      <div className="match-history-list">
        {matches.length === 0 && <p className="hint">Henüz maç yok.</p>}
        {matches.map(match => {
          const expanded = expandedMatchId === match.id;
          const finishRackSlots = match.finishRack?.slots || [];
          return (
            <article key={match.id} className={`match-history-item ${match.won ? 'won' : 'lost'} ${expanded ? 'expanded' : ''}`}>
              <button type="button" className="match-history-summary" onClick={() => setExpandedMatchId(expanded ? '' : match.id)}>
                <strong>{match.won ? 'Kazandin' : 'Kaybettin'} - +{match.pointsDelta} puan</strong>
                <span>{match.mode === '101' ? '101 Okey' : 'Normal Okey'} - {formatDuration(match.durationMs)}</span>
                <small>{formatDateTime(match.playedAt)} - Kazanan: {match.winnerName || 'Yok'}</small>
              </button>
              {expanded && (
                <div className="match-history-details">
                  <div>
                    <span>Bitiş taşı</span>
                    {match.finishDiscard ? <MiniTile tile={match.finishDiscard} /> : <small>Yok</small>}
                  </div>
                  <div>
                    <span>Bitiş ıstakası</span>
                    <div className="match-finish-rack">
                      {finishRackSlots.length > 0
                        ? finishRackSlots.map((tile, index) => (
                          <div key={`${tile?.id || 'empty'}-${index}`} className="match-finish-slot">
                            {tile && <MiniTile tile={tile} />}
                          </div>
                        ))
                        : <small>Kayit yok</small>}
                    </div>
                  </div>
                </div>
              )}
            </article>
          );
        })}
      </div>
    );
  }

  function renderPublicProfilePage() {
    const incomingRequests = publicFriends.filter(item => item.isIncoming);
    const acceptedFriends = publicFriends.filter(item => item.status === 'accepted');
    const outgoingRequests = publicFriends.filter(item => item.isOutgoing);
    const friendship = publicProfile?.friendship;

    return (
      <main className="page profile-page">
        <button className="secondary" onClick={() => navigate('/')}>Lobiye dön</button>

        {publicProfileLoading && <section className="panel"><p className="hint">Profil yukleniyor...</p></section>}
        {!publicProfileLoading && publicProfileMessage && <section className="panel"><p className="hint">{publicProfileMessage}</p></section>}

        {publicProfile && (
          <>
            <section className="panel public-profile-hero">
              <PlayerAvatar player={{ name: publicProfile.displayName, profileImage: publicProfile.profileImage }} size="huge" />
              <div>
                <h1>{publicProfile.displayName}</h1>
                <p>@{publicProfile.username}</p>
                <div className="profile-stats">
                  <span>{Number(publicProfile.points || 0)} puan</span>
                  <span>{Number(publicProfile.counts?.friends || 0)} arkadaş</span>
                </div>
              </div>
              <div className="profile-actions">
                {publicProfile.isSelf ? (
                  <button onClick={() => {
                    setSettingsTab('profile');
                    setSettingsOpen(true);
                  }}>Profili duzenle</button>
                ) : !friendship ? (
                  <button onClick={() => requestFriend(publicProfile.username)}>Arkadaş ekle</button>
                ) : friendship.status === 'accepted' ? (
                  <button disabled>Arkadaşsınız</button>
                ) : friendship.isIncoming ? (
                  <>
                    <button onClick={() => respondFriend(friendship.id, 'accept')}>Kabul et</button>
                    <button className="secondary" onClick={() => respondFriend(friendship.id, 'reject')}>Reddet</button>
                  </>
                ) : (
                  <button disabled>İstek gönderildi</button>
                )}
              </div>
            </section>

            {publicProfile.isSelf && (
              <section className="panel">
                <h2>Arkadaşlar</h2>
                <div className="form-row">
                  <input value={friendUsernameInput} onChange={event => setFriendUsernameInput(event.target.value)} onKeyDown={event => {
                    if (event.key === 'Enter' && friendUsernameInput.trim()) {
                      requestFriend(friendUsernameInput.trim());
                      setFriendUsernameInput('');
                    }
                  }} placeholder="Kullanıcı adı" />
                  <button onClick={() => {
                    if (!friendUsernameInput.trim()) return;
                    requestFriend(friendUsernameInput.trim());
                    setFriendUsernameInput('');
                  }}>Arkadaş ekle</button>
                </div>
                <div className="friend-list">
                  {incomingRequests.map(item => (
                    <article key={item.id} className="friend-row">
                      <button className="friend-user" onClick={() => navigate(`/@${item.user.username}`)}>
                        <PlayerAvatar player={{ name: item.user.displayName, profileImage: item.user.profileImage }} size="small" />
                        <span>{item.user.displayName}<small>@{item.user.username}</small></span>
                      </button>
                      <button onClick={() => respondFriend(item.id, 'accept')}>Kabul</button>
                      <button className="secondary" onClick={() => respondFriend(item.id, 'reject')}>Ret</button>
                    </article>
                  ))}
                  {acceptedFriends.map(item => (
                    <article key={item.id} className="friend-row">
                      <button className="friend-user" onClick={() => navigate(`/@${item.user.username}`)}>
                        <PlayerAvatar player={{ name: item.user.displayName, profileImage: item.user.profileImage }} size="small" />
                        <span>{item.user.displayName}<small>@{item.user.username}</small></span>
                      </button>
                    </article>
                  ))}
                  {outgoingRequests.map(item => (
                    <article key={item.id} className="friend-row muted">
                      <button className="friend-user" onClick={() => navigate(`/@${item.user.username}`)}>
                        <PlayerAvatar player={{ name: item.user.displayName, profileImage: item.user.profileImage }} size="small" />
                        <span>{item.user.displayName}<small>@{item.user.username} - bekliyor</small></span>
                      </button>
                    </article>
                  ))}
                  {publicFriends.length === 0 && <p className="hint">Henüz arkadaş veya istek yok.</p>}
                </div>
              </section>
            )}

            <section className="panel wide">
              <h2>Maç geçmişi</h2>
              {renderMatchHistoryList(publicMatches)}
            </section>
          </>
        )}
      </main>
    );
  }

  function renderSettings() {
    if (!settingsOpen) return null;

    return (
      <div className="modal-backdrop">
        <section className="settings-window">
          <button
            type="button"
            className="settings-close-x"
            onClick={() => setSettingsOpen(false)}
            title="Ayarları kapat"
          >
            ×
          </button>

          <nav>
            <h2>Ayarlar</h2>
            {[
              ['profile', '👤 Profil'],
              ['language', 'Dil / Language'],
              ['sound', 'Ses'],
              ['controls', '🎮 Kontrol'],
              ['arrange', '🧩 Dizme'],
              ['surprise', '✨ Beni şaşırt'],
            ].map(([id, label]) => (
              <button key={id} className={settingsTab === id ? 'active' : ''} onClick={() => setSettingsTab(id)}>{label}</button>
            ))}
          </nav>

          <main>
            {settingsTab === 'profile' && (
              <section className="settings-pane">
                <h2>Profil</h2>
                <div className="profile-preview">
                  <PlayerAvatar player={{ name: profileDisplayName, profileImage }} size="huge" />
                  <div>
                    <strong>{profileDisplayName || name}</strong>
                    <small>@{user?.username}</small>
                    <small>{Number(user?.points || 0)} puan</small>
                  </div>
                </div>

                <label>Görünen ad<input value={profileDisplayName} maxLength={24} onChange={event => setProfileDisplayName(event.target.value)} /></label>
                <label>Profil fotoğrafı yükle<input type="file" accept="image/png,image/jpeg,image/webp" onChange={event => uploadProfileImage(event.target.files?.[0])} /></label>
                <label>Profil fotoğrafı URL<input value={profileImage} onChange={event => setProfileImage(event.target.value)} /></label>
                <button onClick={saveProfile}>Profili kaydet</button>

                <hr />
                <h3>Şifre değiştir</h3>
                <input type="password" value={profileCurrentPassword} onChange={event => setProfileCurrentPassword(event.target.value)} placeholder="Mevcut şifre" />
                <input type="password" value={profileNewPassword} onChange={event => setProfileNewPassword(event.target.value)} placeholder="Yeni şifre" />
                <input type="password" value={profileNewPasswordAgain} onChange={event => setProfileNewPasswordAgain(event.target.value)} placeholder="Yeni şifre tekrar" />
                <button onClick={changePassword}>Şifreyi değiştir</button>
                {profileMessage && <p className="hint">{profileMessage}</p>}

                <hr />
                <h3>Profil sayfası</h3>
                <p className="hint">Maç geçmişi ve arkadaşlıklar public profil sayfanda görünür.</p>
                <button className="secondary" onClick={() => {
                  setSettingsOpen(false);
                  navigate(`/@${user?.username}`);
                }}>Profil sayfami ac</button>
              </section>
            )}

            {settingsTab === 'language' && (
              <section className="settings-pane">
                <h2>Dil / Language</h2>
                <label className="check-row">
                  <input type="radio" checked={(settings.language || 'tr') === 'tr'} onChange={() => updateSetting('language', 'tr')} />
                  Türkçe
                </label>
                <label className="check-row">
                  <input type="radio" checked={settings.language === 'en'} onChange={() => updateSetting('language', 'en')} />
                  English
                </label>
                <p className="hint">Dil seçimi kaydedilir. İngilizce arayüz metinleri kademeli olarak bu ayara bağlanacak.</p>
              </section>
            )}

            {settingsTab === 'controls' && (
              <section className="settings-pane">
                <h2>Taş kontrolü</h2>
                {[
                  ['both', 'Drag + tıkla/dokun'],
                  ['drag', 'Sadece sürükle'],
                  ['tap', 'Sadece tıkla/dokun'],
                ].map(([value, label]) => (
                  <label key={value} className="check-row">
                    <input type="radio" checked={settings.interactionMode === value} onChange={() => updateSetting('interactionMode', value)} />
                    {label}
                  </label>
                ))}
              </section>
            )}

            {settingsTab === 'arrange' && (
              <section className="settings-pane">
                <h2>Otomatik dizme</h2>
                <label className="check-row"><input type="checkbox" checked={settings.autoArrangeOnStart} onChange={event => updateSetting('autoArrangeOnStart', event.target.checked)} /> Oyun başında otomatik diz</label>
                <label className="check-row"><input type="checkbox" checked={settings.arrangeNearMelds} onChange={event => updateSetting('arrangeNearMelds', event.target.checked)} /> Per adaylarını grupla</label>
              </section>
            )}

            {settingsTab === 'sound' && (
              <section className="settings-pane">
                <h2>Ses</h2>
                <label className="check-row"><input type="checkbox" checked={settings.soundEnabled !== false} onChange={event => updateSetting('soundEnabled', event.target.checked)} /> Sesleri aÃ§</label>
                <label>Ses seviyesi<input type="range" min="0" max="1" step="0.05" value={settings.soundVolume ?? 0.45} onChange={event => updateSetting('soundVolume', Number(event.target.value))} /></label>
                <button className="secondary" onClick={() => playSound('turn')}>Test sesi</button>
              </section>
            )}

            {settingsTab === 'surprise' && (
              <section className="settings-pane">
                <h2>Beni şaşırt</h2>
                <div className="form-row">
                  <input type="password" value={surpriseCode} onChange={event => setSurpriseCode(event.target.value)} onKeyDown={event => event.key === 'Enter' && runSurpriseCode()} placeholder="Gizli kod" />
                  <button onClick={runSurpriseCode}>Dene</button>
                </div>
                {surpriseMessage && <p className="hint">{surpriseMessage}</p>}
              </section>
            )}

            <div className="settings-actions">
              <button onClick={() => setSettingsOpen(false)}>Kapat</button>
            </div>
          </main>
        </section>
      </div>
    );
  }

  return (
    <div className="app">
      {routePath !== '/admin' && !profileRouteUsername && authenticated && renderTopbar()}

      {routePath === '/admin'
        ? renderAdminPage()
        : (!authenticated
          ? renderAuth()
          : profileRouteUsername
            ? renderPublicProfilePage()
            : !gameId
              ? renderLobby()
              : (!gameStarted && !gameFinished ? renderGameLobby() : renderGame()))}

      {routePath !== '/admin' && pointerDrag && (
        <div
          className="pointer-drag-ghost"
          style={{
            left: pointerDrag.x,
            top: pointerDrag.y,
          }}
        >
          <Tile tile={tileById.get(pointerDrag.tileId)} selected={false} draggable={false} />
        </div>
      )}

      {routePath !== '/admin' && renderExitConfirmModal()}
      {routePath !== '/admin' && renderSettings()}
      {message && <footer className="toast" onAnimationEnd={() => setMessage('')}>{message}</footer>}
    </div>
  );
}
