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

function createEmptyRackSlots() {
  return Array(SLOT_COUNT).fill(null);
}

function displayPlayerName(player) {
  if (!player) return 'Oyuncu';
  return `${player.isAI ? '🤖 ' : ''}${player.name}${player.isHost ? ' 👑' : ''}`;
}

function formatTile(tile) {
  if (!tile) return '';
  if (tile.isFakeJoker) return 'Sahte Okey';

  return `${COLOR_NAMES[tile.color] ?? tile.color} ${tile.number}${
    tile.isOkey ? ' (Okey)' : ''
  }`;
}

function tileClass(tile) {
  if (!tile) return 'tile';
  if (tile.isFakeJoker) return 'tile joker';
  return `tile ${tile.color}${tile.isOkey ? ' okey' : ''}`;
}

function getRackStorageKey(gameId, playerId) {
  if (!gameId || !playerId) return null;
  return `okey_rack_${gameId}_${playerId}`;
}

function saveRackSlotsToStorage(gameId, playerId, slots) {
  const key = getRackStorageKey(gameId, playerId);
  if (!key) return;

  try {
    localStorage.setItem(key, JSON.stringify(slots));
  } catch {
    // Sessiz geç.
  }
}

function loadRackSlotsFromStorage(gameId, playerId) {
  const key = getRackStorageKey(gameId, playerId);
  if (!key) return null;

  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;

    const parsed = JSON.parse(raw);

    if (!Array.isArray(parsed)) return null;

    return parsed.slice(0, SLOT_COUNT);
  } catch {
    return null;
  }
}

function clearRackSlotsFromStorage(gameId, playerId) {
  const key = getRackStorageKey(gameId, playerId);
  if (!key) return;

  try {
    localStorage.removeItem(key);
  } catch {
    // Sessiz geç.
  }
}

function miniTileClass(tile) {
  return `mini-tile ${tile?.color ?? ''} ${tile?.isFakeJoker ? 'joker' : ''}`;
}


function syncRackSlots(previousSlots, hand, preferredSlotIndex = null) {
  const currentIds = hand.map(tile => tile.id);
  const currentSet = new Set(currentIds);

  const nextSlots = previousSlots
    .slice(0, SLOT_COUNT)
    .map(tileId => (tileId && currentSet.has(tileId) ? tileId : null));

  while (nextSlots.length < SLOT_COUNT) {
    nextSlots.push(null);
  }

  const alreadyPlaced = new Set(nextSlots.filter(Boolean));
  const newIds = currentIds.filter(id => !alreadyPlaced.has(id));

  for (const tileId of newIds) {
    if (
      preferredSlotIndex !== null &&
      preferredSlotIndex >= 0 &&
      preferredSlotIndex < SLOT_COUNT &&
      !nextSlots[preferredSlotIndex]
    ) {
      nextSlots[preferredSlotIndex] = tileId;
      continue;
    }

    const emptyIndex = nextSlots.findIndex(value => value === null);
    if (emptyIndex !== -1) nextSlots[emptyIndex] = tileId;
  }

  return nextSlots;
}

function MiniTile({
  tile,
  label = 'Boş',
  onClick,
  onPointerDown,
  onPointerMove,
  onPointerUp,
  onPointerCancel,
  pulse = false,
}) {
  if (!tile) {
    return (
      <button className="mini-tile empty" type="button" disabled>
        {label}
      </button>
    );
  }

  return (
    <button
      className={`${miniTileClass(tile)} ${pulse ? 'pulse-tile' : ''}`}
      type="button"
      onClick={onClick}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
      title={formatTile(tile)}
    >
      <span>{tile.isFakeJoker ? '★' : tile.number}</span>
      {!tile.isFakeJoker && <i className="tile-color-dot" aria-hidden="true" />}
      {tile.isOkey && <b>★</b>}
    </button>
  );
}

function VisualTile({ tile, label, subLabel }) {
  return (
    <div className="visual-tile-box">
      <span>{label}</span>
      <MiniTile tile={tile} label="-" />
      {tile && <small>{formatTile(tile)}</small>}
      {subLabel && <small className="okey-text-label">{subLabel}</small>}
    </div>
  );
}

function App() {
  const socket = useMemo(() => {
    return io(SERVER_URL, {
      autoConnect: false,
      withCredentials: true,
      transports: ['websocket', 'polling'],
      reconnection: true,
      reconnectionAttempts: 5,
      reconnectionDelay: 1000,
    });
  }, []);

  const [connected, setConnected] = useState(false);
  const [authenticated, setAuthenticated] = useState(false);

  const [authMode, setAuthMode] = useState('login');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [displayNameInput, setDisplayNameInput] = useState('');

  const [user, setUser] = useState(null);
  const [name, setName] = useState('');

  const [mode, setMode] = useState('101');
  const [joinCode, setJoinCode] = useState('');
  const [rooms, setRooms] = useState([]);

  const [gameId, setGameId] = useState('');
  const [playerId, setPlayerId] = useState('');
  const playerIdRef = useRef('');

  const [gameState, setGameState] = useState(null);
  const [message, setMessage] = useState('');
  const [analysis, setAnalysis] = useState(null);
  const [aiMoves, setAiMoves] = useState([]);

  const [rackSlots, setRackSlots] = useState(createEmptyRackSlots);
  
  const [selectedDiscardPlayerId, setSelectedDiscardPlayerId] = useState(null);

  const [lastAnimatedDiscardPlayerId, setLastAnimatedDiscardPlayerId] = useState(null);
  const [drawAnimation, setDrawAnimation] = useState(false);

  const [confirmAction, setConfirmAction] = useState(null);

  const [seatTransitions, setSeatTransitions] = useState({});
  const previousPlayersRef = useRef([]);
  const transitionTimeoutsRef = useRef([]);

  const [selectedTileMove, setSelectedTileMove] = useState(null);
  const [flyingTile, setFlyingTile] = useState(null);
  const slotRefs = useRef({});

  



  const [pointerDrag, setPointerDrag] = useState(null);
  const pointerDragRef = useRef(null);
  const discardZoneRefs = useRef({});
  const [isAiLogOpen, setIsAiLogOpen] = useState(false);

  const preferredIncomingSlotRef = useRef(null);
  const attemptedAutoLoginRef = useRef(false);
  const pendingSocketAuthAfterReconnectRef = useRef(false);

  const updateGameState = useCallback((state, currentPlayerId = playerIdRef.current) => {
    const nextPlayers = state?.players ?? [];
    const previousPlayers = previousPlayersRef.current;

    const newTransitions = [];

    if (previousPlayers.length > 0 && nextPlayers.length > 0) {
      const currentPlayerIndex = nextPlayers.findIndex(
        player => player.id === currentPlayerId
      );

      for (let i = 0; i < Math.max(previousPlayers.length, nextPlayers.length); i++) {
        const previousPlayer = previousPlayers[i];
        const nextPlayer = nextPlayers[i];

        if (!previousPlayer || !nextPlayer) continue;
        if (previousPlayer.id === nextPlayer.id) continue;

        const humanReplacedByAI = !previousPlayer.isAI && nextPlayer.isAI;
        if (!humanReplacedByAI) continue;

        let seatKey = null;
        const isTableState = state?.state === 'playing' || state?.state === 'finished';

        if (isTableState && currentPlayerIndex >= 0) {
          const relative =
            (i - currentPlayerIndex + nextPlayers.length) % nextPlayers.length;

          if (relative === 1) seatKey = 'right';
          else if (relative === 2) seatKey = 'top';
          else if (relative === 3) seatKey = 'left';
        } else {
          seatKey = `lobby-${i}`;
        }

        if (seatKey) {
          newTransitions.push([
            seatKey,
            {
              oldPlayer: previousPlayer,
              newPlayer: nextPlayer,
            },
          ]);
        }
      }
    }

    if (newTransitions.length > 0) {
      window.setTimeout(() => {
        setSeatTransitions(previousTransitions => {
          const nextTransitions = { ...previousTransitions };

          for (const [key, value] of newTransitions) {
            nextTransitions[key] = value;
          }

          return nextTransitions;
        });

        for (const [key] of newTransitions) {
          const timeout = window.setTimeout(() => {
            setSeatTransitions(previousTransitions => {
              const nextTransitions = { ...previousTransitions };
              delete nextTransitions[key];
              return nextTransitions;
            });
          }, 850);

          transitionTimeoutsRef.current.push(timeout);
        }
      }, 0);
    }

    previousPlayersRef.current = nextPlayers;

    setGameState(state);

    const me = nextPlayers.find(player => player.id === currentPlayerId);
    const hand = me?.hand ?? [];
    const preferredSlotIndex = preferredIncomingSlotRef.current;

    setRackSlots(previousSlots => {
      const savedSlots = loadRackSlotsFromStorage(state?.gameId, currentPlayerId);

      const baseSlots =
        savedSlots && savedSlots.length > 0
          ? savedSlots
          : previousSlots;

      const syncedSlots = syncRackSlots(baseSlots, hand, preferredSlotIndex);

      saveRackSlotsToStorage(state?.gameId, currentPlayerId, syncedSlots);

      return syncedSlots;
    });

    preferredIncomingSlotRef.current = null;
  }, []);

  const authenticateSocket = useCallback(
    ({ silent = false } = {}) => {
      if (!socket.connected) {
        if (!silent) {
          setMessage('Socket henüz bağlanmadı, tekrar dene.');
        }

        socket.connect();
        return;
      }

      socket.timeout(7000).emit(
        'auth:hello',
        {},
        (error, response) => {
          if (error) {
            if (!silent) {
              setMessage('Giriş isteği zaman aşımına uğradı. Socket server cevap vermedi.');
            }
            return;
          }

          if (!response.ok) {
            if (!silent) {
              setMessage(response.error);
            }
            return;
          }

          setName(response.name);
          setAuthenticated(true);

          if (response.rooms) {
            setRooms(response.rooms);
          }

          if (response.activeGameId && response.state) {
            setGameId(response.activeGameId);
            setPlayerId(response.userId);
            playerIdRef.current = response.userId;
            updateGameState(response.state, response.userId);
            setMessage('Aktif oyuna geri dönüldü');
          } else if (!silent) {
            setMessage('Giriş yapıldı');
          }
        }
      );
    },
    [socket, updateGameState]
  );

  const checkExistingSession = useCallback(
    async ({ silent = true } = {}) => {
      try {
        const response = await fetch(`${SERVER_URL}/auth/me`, {
          method: 'GET',
          credentials: 'include',
        });

        const data = await response.json();

        if (!data.ok) {
          if (!silent) {
            setMessage(data.error || 'Giriş yapılmamış');
          }
          return;
        }

        setUser(data.user);
        setName(data.user.displayName);
        setAuthenticated(true);

        authenticateSocket({ silent: true });
      } catch (error) {
        if (!silent) {
          setMessage(`Oturum kontrol hatası: ${error.message}`);
        }
      }
    },
    [authenticateSocket]
  );

  useEffect(() => {
    socket.connect();

    socket.on('connect', () => {
      setConnected(true);
      setMessage(`Socket bağlandı: ${socket.id}`);

      if (pendingSocketAuthAfterReconnectRef.current) {
        pendingSocketAuthAfterReconnectRef.current = false;
        authenticateSocket({ silent: false });
        return;
      }

      if (!attemptedAutoLoginRef.current) {
        attemptedAutoLoginRef.current = true;
        checkExistingSession({ silent: true });
      }
    });

    socket.on('connect_error', error => {
      setConnected(false);
      setMessage(`Socket bağlantı hatası: ${error.message}`);
    });

    socket.on('disconnect', () => {
      setConnected(false);
      setMessage('Socket bağlantısı koptu. Odan 5 dakika tutulacak.');
    });

    socket.on('rooms:update', data => {
      setRooms(data.rooms ?? []);
    });

    socket.on('game:state', state => {
      updateGameState(state);
    });

    socket.on('game:closed', data => {
      setGameId('');
      setPlayerId('');
      playerIdRef.current = '';
      setGameState(null);
      setAnalysis(null);
      setAiMoves([]);
      setRackSlots(createEmptyRackSlots());
      setSelectedDiscardPlayerId(null);
      setSeatTransitions({});
      previousPlayersRef.current = [];
      setSelectedTileMove(null);
      setFlyingTile(null);
      setMessage(data?.reason || 'Oda kapandı');
    });

    socket.on('game:kicked', data => {
      setGameId('');
      setPlayerId('');
      playerIdRef.current = '';
      setGameState(null);
      setAnalysis(null);
      setAiMoves([]);
      setRackSlots(createEmptyRackSlots());
      setSelectedDiscardPlayerId(null);
      setSeatTransitions({});
      previousPlayersRef.current = [];
      setSelectedTileMove(null);
      setFlyingTile(null);
      setMessage(data?.reason || 'Odadan çıkarıldın');
    });

    socket.on('game:aiMove', data => {
      if (data?.move) {
        setAiMoves(previous => [data.move, ...previous].slice(0, 6));
        setLastAnimatedDiscardPlayerId(data.move.playerId);

        window.setTimeout(() => {
          setLastAnimatedDiscardPlayerId(null);
        }, 900);
      }
    });

    return () => {
      socket.off('connect');
      socket.off('connect_error');
      socket.off('disconnect');
      socket.off('rooms:update');
      socket.off('game:state');
      socket.off('game:closed');
      socket.off('game:kicked');
      socket.off('game:aiMove');
      socket.disconnect();
    };
  }, [authenticateSocket, checkExistingSession, socket, updateGameState]);

  useEffect(() => {
    return () => {
      transitionTimeoutsRef.current.forEach(clearTimeout);
      transitionTimeoutsRef.current = [];
    };
  }, []);

  useEffect(() => {
    if (!message) return undefined;

    const timeout = window.setTimeout(() => {
      setMessage('');
    }, 4200);

    return () => window.clearTimeout(timeout);
  }, [message]);

  useEffect(() => {
    function clearInteractionState() {
      setFlyingTile(null);
      pointerDragRef.current = null;
      setPointerDrag(null);
    }

    window.addEventListener('blur', clearInteractionState);
    window.addEventListener('pointercancel', clearInteractionState);

    return () => {
      window.removeEventListener('blur', clearInteractionState);
      window.removeEventListener('pointercancel', clearInteractionState);
    };
  }, []);

  async function loginUser() {
    try {
      const response = await fetch(`${SERVER_URL}/auth/login`, {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          username,
          password,
        }),
      });

      const data = await response.json();

      if (!data.ok) {
        setMessage(data.error || 'Giriş başarısız');
        return;
      }

      setUser(data.user);
      setName(data.user.displayName);
      setAuthenticated(true);
      setPassword('');

      pendingSocketAuthAfterReconnectRef.current = true;

      if (socket.connected) {
        socket.disconnect();
      }

      socket.connect();
    } catch (error) {
      setMessage(`Giriş hatası: ${error.message}`);
    }
  }

  async function registerUser() {
    try {
      const response = await fetch(`${SERVER_URL}/auth/register`, {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          username,
          password,
          displayName: displayNameInput || username,
        }),
      });

      const data = await response.json();

      if (!data.ok) {
        setMessage(data.error || 'Kayıt başarısız');
        return;
      }

      setUser(data.user);
      setName(data.user.displayName);
      setAuthenticated(true);
      setPassword('');
      setDisplayNameInput('');

      pendingSocketAuthAfterReconnectRef.current = true;

      if (socket.connected) {
        socket.disconnect();
      }

      socket.connect();
    } catch (error) {
      setMessage(`Kayıt hatası: ${error.message}`);
    }
  }

  async function logoutAccount() {
    try {
      await fetch(`${SERVER_URL}/auth/logout`, {
        method: 'POST',
        credentials: 'include',
      });
    } catch {
      // Sessiz geç.
    }

    setAuthenticated(false);
    setUser(null);
    setName('');
    setUsername('');
    setPassword('');
    setDisplayNameInput('');

    setGameId('');
    setPlayerId('');
    playerIdRef.current = '';

    setGameState(null);
    setAnalysis(null);
    setAiMoves([]);
    setRooms([]);
    setRackSlots(createEmptyRackSlots());
    setSelectedDiscardPlayerId(null);
    setSeatTransitions({});
    previousPlayersRef.current = [];
    setSelectedTileMove(null);
    setFlyingTile(null);

    pendingSocketAuthAfterReconnectRef.current = false;

    if (socket.connected) {
      socket.disconnect();
    }

    socket.connect();

    setMessage('Çıkış yapıldı');
  }

  const players = gameState?.players ?? [];
  const me = players.find(player => player.id === playerId);
  const isHost = Boolean(gameState?.isHost);

  const myHandRaw = useMemo(() => {
    return me?.hand ?? [];
  }, [me]);

  const tileById = useMemo(() => {
    return new Map(myHandRaw.map(tile => [tile.id, tile]));
  }, [myHandRaw]);

  const isMyTurn = gameState?.currentTurn === playerId;
  const gameStarted = gameState?.state === 'playing';
  const gameFinished = gameState?.state === 'finished';

  const meIndex = players.findIndex(player => player.id === playerId);

  const nextPlayer =
    meIndex >= 0 && players.length > 0
      ? players[(meIndex + 1) % players.length]
      : null;

  const oppositePlayer =
    meIndex >= 0 && players.length > 0
      ? players[(meIndex + 2) % players.length]
      : null;

  const previousPlayer =
    meIndex >= 0 && players.length > 0
      ? players[(meIndex + 3) % players.length]
      : null;

  const selectedDiscardPlayer = players.find(
    player => player.id === selectedDiscardPlayerId
  );

  function refreshRooms() {
    socket.emit('game:listRooms', {}, response => {
      if (!response.ok) {
        setMessage(response.error);
        return;
      }

      setRooms(response.rooms ?? []);
      setMessage('Odalar güncellendi');
    });
  }

  function createGame() {
    socket.emit(
      'game:create',
      { mode },
      response => {
        if (!response.ok) {
          setMessage(response.error);
          return;
        }

        setGameId(response.gameId);
        setPlayerId(response.playerId);
        playerIdRef.current = response.playerId;

        setRackSlots(createEmptyRackSlots());
        updateGameState(response.state, response.playerId);

        setAnalysis(null);
        setAiMoves([]);
        setSelectedDiscardPlayerId(null);
        setSeatTransitions({});
        previousPlayersRef.current = [];
        setSelectedTileMove(null);
        setFlyingTile(null);

        setMessage(`Oyun oluşturuldu. Oda kodu: ${response.roomCode}`);
      }
    );
  }

  function joinRoomByCode(code = joinCode) {
    socket.emit(
      'game:joinByCode',
      { roomCode: code },
      response => {
        if (!response.ok) {
          setMessage(response.error);
          return;
        }

        setGameId(response.gameId);
        setPlayerId(response.playerId);
        playerIdRef.current = response.playerId;

        setRackSlots(createEmptyRackSlots());
        updateGameState(response.state, response.playerId);

        setAnalysis(null);
        setAiMoves([]);
        setSelectedDiscardPlayerId(null);
        setSeatTransitions({});
        previousPlayersRef.current = [];
        setSelectedTileMove(null);
        setFlyingTile(null);

        setMessage(`Odaya katıldın: ${response.roomCode}`);
      }
    );
  }

  function joinRoomByGameId(room) {
    socket.emit(
      'game:join',
      { gameId: room.gameId },
      response => {
        if (!response.ok) {
          setMessage(response.error);
          return;
        }

        setGameId(response.gameId);
        setPlayerId(response.playerId);
        playerIdRef.current = response.playerId;

        setRackSlots(createEmptyRackSlots());
        updateGameState(response.state, response.playerId);

        setAnalysis(null);
        setAiMoves([]);
        setSelectedDiscardPlayerId(null);
        setSeatTransitions({});
        previousPlayersRef.current = [];
        setSelectedTileMove(null);
        setFlyingTile(null);

        setMessage(`Odaya katıldın: ${response.roomCode}`);
      }
    );
  }

  function addAI() {
    socket.emit(
      'game:addAI',
      { gameId },
      response => {
        if (!response.ok) {
          setMessage(response.error);
          return;
        }

        if (response.state) {
          updateGameState(response.state, playerId);
        }

        setMessage(`${response.ai.name} eklendi`);
      }
    );
  }

  function kickPlayer(targetPlayer) {
    socket.emit(
      'game:kickPlayer',
      {
        gameId,
        targetPlayerId: targetPlayer.id,
      },
      response => {
        if (!response.ok) {
          setMessage(response.error);
          return;
        }

        if (response.state) {
          updateGameState(response.state, playerId);
        }

        if (response.replacementAI) {
          setMessage(
            `${displayPlayerName(targetPlayer)} çıktı, yerine 🤖 ${response.replacementAI.name} geçti`
          );
        } else {
          setMessage(`${displayPlayerName(targetPlayer)} odadan çıkarıldı`);
        }
      }
    );
  }

  function transferHost(targetPlayer) {
    socket.emit(
      'game:transferHost',
      {
        gameId,
        targetPlayerId: targetPlayer.id,
      },
      response => {
        if (!response.ok) {
          setMessage(response.error);
          return;
        }

        if (response.state) {
          updateGameState(response.state, playerId);
        }

        setMessage(`Lobi yöneticiliği ${displayPlayerName(targetPlayer)} oyuncusuna verildi`);
      }
    );
  }

  function askKickPlayer(targetPlayer) {
    setConfirmAction({
      title: 'Oyuncuyu odadan çıkar',
      text: `${displayPlayerName(targetPlayer)} odadan çıkarılsın mı?`,
      confirmText: 'Çıkar',
      onConfirm: () => kickPlayer(targetPlayer),
    });
  }

  function askTransferHost(targetPlayer) {
    setConfirmAction({
      title: 'Lobi yöneticiliğini devret',
      text: `${displayPlayerName(targetPlayer)} lobi yöneticisi olsun mu?`,
      confirmText: 'Devret',
      onConfirm: () => transferHost(targetPlayer),
    });
  }

  function startGame() {
    socket.emit(
      'game:start',
      { gameId },
      response => {
        if (!response.ok) {
          setMessage(response.error);
          return;
        }

        if (response.state) {
          setRackSlots(createEmptyRackSlots());
          updateGameState(response.state, playerId);
        }

        setAiMoves([]);
        setAnalysis(null);
        setSeatTransitions({});
        previousPlayersRef.current = [];
        setSelectedTileMove(null);
        setFlyingTile(null);

        setMessage(response.alreadyStarted ? 'Oyun zaten başlamıştı' : 'Oyun başladı');
      }
    );
  }

  function leaveGame() {
    socket.emit(
      'game:leave',
      { gameId },
      response => {
        if (!response.ok) {
          setMessage(response.error);
          return;
        }

        setGameId('');
        setPlayerId('');
        playerIdRef.current = '';
        setGameState(null);
        setAnalysis(null);
        setAiMoves([]);
        setRackSlots(createEmptyRackSlots());
        setSelectedDiscardPlayerId(null);
        setSeatTransitions({});
        previousPlayersRef.current = [];
        setSelectedTileMove(null);
        setFlyingTile(null);
        clearRackSlotsFromStorage(gameId, playerId);

        if (response.replacementAI) {
          setMessage(`Oyundan çıkıldı. Yerine ${response.replacementAI.name} geçti.`);
        } else if (response.closed) {
          setMessage('Oyundan çıkıldı. Oda kapandı.');
        } else {
          setMessage('Oyundan çıkıldı.');
        }
      }
    );
  }

  function drawFromPile() {
    setDrawAnimation(true);

    socket.emit(
      'game:drawPile',
      { gameId },
      response => {
        window.setTimeout(() => {
          setDrawAnimation(false);
        }, 600);

        if (!response.ok) {
          setMessage(response.error);
          return;
        }

        setMessage(`Ortadan taş çekildi: ${formatTile(response.tile)}`);
      }
    );
  }

  function drawFromDiscard(targetSlotIndex = null) {
    if (targetSlotIndex !== null) {
      preferredIncomingSlotRef.current = targetSlotIndex;
    }

    socket.emit(
      'game:drawDiscard',
      { gameId },
      response => {
        if (!response.ok) {
          preferredIncomingSlotRef.current = null;
          setMessage(response.error);
          return;
        }

        setMessage(`Atılandan alındı: ${formatTile(response.tile)}`);
      }
    );
  }

  function discardTile(tileId) {
    socket.emit(
      'game:discard',
      { gameId, tileId },
      response => {
        if (!response.ok) {
          setMessage(response.error);
          return;
        }

        setAnalysis(null);
        clearSelectedTileMove();
        setLastAnimatedDiscardPlayerId(playerId);

        window.setTimeout(() => {
          setLastAnimatedDiscardPlayerId(null);
        }, 900);

        setMessage(`Taş atıldı: ${formatTile(response.discarded)}`);
      }
    );
  }

  function analyzeRack() {
    socket.emit(
      'game:analyzeRack',
      { gameId, slots: rackSlots },
      response => {
        if (!response.ok) {
          setMessage(response.error);
          return;
        }

        setAnalysis(response.analysis);
        setMessage('Istaka analizi güncellendi');
      }
    );
  }

  function finishClassic() {
    socket.emit(
      'game:finishClassic',
      {
        gameId,
        slots: rackSlots,
      },
      response => {
        if (!response.ok) {
          setMessage(response.error);
          return;
        }

        if (response.state) {
          updateGameState(response.state, playerId);
        }

        setAnalysis(response.analysis);
        setMessage(
          response.finishType === 'pair'
            ? `${response.winnerName} çift bitiş yaptı`
            : `${response.winnerName} normal bitiş yaptı`
        );
      }
    );
  }

  function open101() {
    socket.emit(
      'game:open101',
      {
        gameId,
        slots: rackSlots,
      },
      response => {
        if (!response.ok) {
          setMessage(response.error);
          return;
        }

        if (response.state) {
          updateGameState(response.state, playerId);
        }

        setAnalysis(response.result.analysis);
        setMessage(`101 açıldı. Puan: ${response.result.score}`);
      }
    );
  }

  function openPairs() {
    socket.emit(
      'game:openPairs',
      {
        gameId,
        slots: rackSlots,
      },
      response => {
        if (!response.ok) {
          setMessage(response.error);
          return;
        }

        if (response.state) {
          updateGameState(response.state, playerId);
        }

        setAnalysis(response.result.analysis);
        setMessage(`Çift açıldı. Çift sayısı: ${response.result.pairCount}`);
      }
    );
  }

  function requestRematch() {
    socket.emit(
      'game:requestRematch',
      { gameId },
      response => {
        if (!response.ok) {
          setMessage(response.error);
          return;
        }

        if (response.state) {
          if (response.started) {
            setRackSlots(createEmptyRackSlots());
            setAnalysis(null);
            setAiMoves([]);
            setSeatTransitions({});
            previousPlayersRef.current = [];
            setSelectedTileMove(null);
            setFlyingTile(null);
          }

          updateGameState(response.state, playerId);
        }

        setMessage(response.started ? 'Yeni el başladı' : 'Devam isteği gönderildi');
      }
    );
  }

  

  function openDiscardHistory(targetPlayerId) {
    setSelectedDiscardPlayerId(previous =>
      previous === targetPlayerId ? null : targetPlayerId
    );
  }

  function clearSelectedTileMove() {
    setSelectedTileMove(null);
  }

  function clearPointerDrag() {
    pointerDragRef.current = null;
    setPointerDrag(null);
  }

  function getSlotIndexFromPoint(clientX, clientY) {
    for (let index = 0; index < SLOT_COUNT; index++) {
      const element = slotRefs.current[index];
      if (!element) continue;

      const rect = element.getBoundingClientRect();

      if (
        clientX >= rect.left &&
        clientX <= rect.right &&
        clientY >= rect.top &&
        clientY <= rect.bottom
      ) {
        return index;
      }
    }

    return null;
  }

  function getDiscardZoneFromPoint(clientX, clientY) {
    for (const [key, element] of Object.entries(discardZoneRefs.current)) {
      if (!element) continue;

      const rect = element.getBoundingClientRect();

      if (
        clientX >= rect.left &&
        clientX <= rect.right &&
        clientY >= rect.top &&
        clientY <= rect.bottom
      ) {
        return key;
      }
    }

    return null;
  }

  function startPointerDiscardDrag(event, tile) {
    if (!tile) return;

    if (event.pointerType === 'mouse' && event.button !== 0) {
      return;
    }

    event.preventDefault();
    event.stopPropagation();

    const dragState = {
      kind: 'discard',
      tile,
      tileId: tile.id,
      startX: event.clientX,
      startY: event.clientY,
      x: event.clientX,
      y: event.clientY,
      hasMoved: false,
    };

    pointerDragRef.current = dragState;
    setPointerDrag(dragState);

    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Sessiz geç.
    }
  }

  function startPointerTileDrag(event, tile, slotIndex) {
    if (!tile) return;

    if (event.pointerType === 'mouse' && event.button !== 0) {
      return;
    }

    event.preventDefault();
    event.stopPropagation();

    const dragState = {
      kind: 'rack',
      tile,
      tileId: tile.id,
      sourceSlotIndex: slotIndex,
      startX: event.clientX,
      startY: event.clientY,
      x: event.clientX,
      y: event.clientY,
      hasMoved: false,
    };

    pointerDragRef.current = dragState;
    setPointerDrag(dragState);

    setSelectedTileMove({
      tileId: tile.id,
      slotIndex,
    });

    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Sessiz geç.
    }
  }

  function updatePointerTileDrag(event) {
    const current = pointerDragRef.current;
    if (!current) return;

    const movedDistance =
      Math.abs(event.clientX - current.startX) +
      Math.abs(event.clientY - current.startY);

    const next = {
      ...current,
      x: event.clientX,
      y: event.clientY,
      hasMoved: current.hasMoved || movedDistance > 8,
    };

    pointerDragRef.current = next;
    setPointerDrag(next);
  }

  function endPointerTileDrag(event) {
    const current = pointerDragRef.current;
    if (!current) return;

    event.preventDefault();
    event.stopPropagation();

    const targetSlotIndex = getSlotIndexFromPoint(event.clientX, event.clientY);
    const targetDiscardZone = getDiscardZoneFromPoint(event.clientX, event.clientY);

    clearPointerDrag();

    if (!current.hasMoved) {
      if (current.kind === 'rack') {
        handleRackSlotTap(current.sourceSlotIndex);
      }
      return;
    }

    if (current.kind === 'discard') {
      if (targetSlotIndex === null) {
        return;
      }

      if (rackSlots[targetSlotIndex]) {
        setMessage('Atılan taşı almak için boş slota bırak');
        return;
      }

      drawFromDiscard(targetSlotIndex);
      return;
    }

    if (targetDiscardZone === 'outgoing') {
      if (!isMyTurn) {
        setMessage('Sıra sende değil');
        return;
      }

      discardTile(current.tileId);
      return;
    }

    if (targetSlotIndex === null) {
      return;
    }

    moveRackTileByTap(current.sourceSlotIndex, targetSlotIndex);
  }

  function animateTileMove({ tile, fromSlotIndex, toSlotIndex, onDone }) {
    const fromEl = slotRefs.current[fromSlotIndex];
    const toEl = slotRefs.current[toSlotIndex];

    if (!fromEl || !toEl || !tile) {
      onDone();
      return;
    }

    const fromRect = fromEl.getBoundingClientRect();
    const toRect = toEl.getBoundingClientRect();

    setFlyingTile({
      tile,
      fromX: fromRect.left,
      fromY: fromRect.top,
      toX: toRect.left,
      toY: toRect.top,
    });

    window.setTimeout(() => {
      setFlyingTile(null);
      onDone();
    }, 220);
  }

  function moveRackTileByTap(sourceSlotIndex, targetSlotIndex) {
    if (sourceSlotIndex === targetSlotIndex) {
      clearSelectedTileMove();
      return;
    }

    const tileId = rackSlots[sourceSlotIndex];
    const tile = tileId ? tileById.get(tileId) : null;

    animateTileMove({
      tile,
      fromSlotIndex: sourceSlotIndex,
      toSlotIndex: targetSlotIndex,
      onDone: () => {
        setRackSlots(previousSlots => {
          const nextSlots = [...previousSlots];

          const sourceTileId = nextSlots[sourceSlotIndex];
          const targetTileId = nextSlots[targetSlotIndex];

          nextSlots[targetSlotIndex] = sourceTileId;
          nextSlots[sourceSlotIndex] = targetTileId;

          saveRackSlotsToStorage(gameId, playerId, nextSlots);

          return nextSlots;
        });

        clearSelectedTileMove();
      },
    });
  }

  function handleRackSlotTap(slotIndex) {
    const tileId = rackSlots[slotIndex];

    if (!selectedTileMove) {
      if (!tileId) return;

      setSelectedTileMove({
        tileId,
        slotIndex,
      });

      return;
    }

    moveRackTileByTap(selectedTileMove.slotIndex, slotIndex);
  }

  function discardSelectedTileByTap() {
    if (!selectedTileMove) {
      setMessage('Önce atacağın taşı seç');
      return;
    }

    if (!isMyTurn) {
      setMessage('Sıra sende değil');
      return;
    }

    discardTile(selectedTileMove.tileId);
    clearSelectedTileMove();
  }

  function renderRackSlot(slotIndex) {
    const tileId = rackSlots[slotIndex];
    const tile = tileId ? tileById.get(tileId) : null;

    return (
      <div
  key={slotIndex}
  ref={element => {
    slotRefs.current[slotIndex] = element;
  }}
  className={`rack-slot ${tile ? 'filled' : 'empty'} ${
    selectedTileMove?.slotIndex === slotIndex ? 'tap-selected-slot' : ''
  }`}
  onClick={() => handleRackSlotTap(slotIndex)}
>
        {tile ? (
          <button
  className={`${tileClass(tile)} ${
    selectedTileMove?.tileId === tile.id ? 'tap-selected-tile' : ''
  } ${pointerDrag?.tileId === tile.id ? 'pointer-drag-source' : ''}`}
  draggable={false}
  onPointerDown={event => startPointerTileDrag(event, tile, slotIndex)}
  onPointerMove={updatePointerTileDrag}
  onPointerUp={endPointerTileDrag}
  onPointerCancel={clearPointerDrag}
  onClick={event => {
    event.stopPropagation();
  }}
  title={`${formatTile(tile)} — sürükle veya seçmek için dokun/tıkla`}
>
            <span className="tile-number">{tile.isFakeJoker ? '★' : tile.number}</span>
            {!tile.isFakeJoker && <span className="tile-color-dot" aria-hidden="true" />}
            {tile.isOkey && <b>★</b>}
          </button>
        ) : (
          <span className="empty-slot-label">+</span>
        )}
      </div>
    );
  }

  function renderOpponentBody(player) {
    if (!player) {
      return (
        <div className="opponent-main clean">
          <strong>Oyuncu yok</strong>
        </div>
      );
    }

    return (
      <div className="opponent-main clean">
        <strong>{displayPlayerName(player)}</strong>
        <small>{player.handSize} taş</small>

        {!player.isAI && player.connected === false && (
          <small className="offline-label">Bağlantı yok</small>
        )}
      </div>
    );
  }

  function renderOpponent(player, positionLabel) {
    const transition = seatTransitions[positionLabel];

    if (transition) {
      return (
        <div
  className={`opponent ${positionLabel} seat-transition-shell ${
    player?.id === gameState?.currentTurn ? 'active-turn-player' : ''
  }`}
>
          <div
            className={`seat-transition-card transition-old swap-out-${positionLabel} replaced-highlight`}
          >
            {renderOpponentBody(transition.oldPlayer)}
          </div>

          <div
            className={`seat-transition-card transition-new swap-in-${positionLabel} replaced-highlight`}
          >
            {renderOpponentBody(transition.newPlayer)}
          </div>
        </div>
      );
    }

    return (
      <div
  className={`opponent ${positionLabel} ${
    player?.id === gameState?.currentTurn ? 'active-turn-player' : ''
  }`}
>
        {renderOpponentBody(player)}
      </div>
    );
  }

  function renderTableDiscardZone({
    player,
    className,
    isIncomingToMe = false,
    isMyOutgoing = false,
  }) {
    const zoneKey = isMyOutgoing ? 'outgoing' : isIncomingToMe ? 'incoming' : className;

    return (
      <div
        ref={element => {
          if (zoneKey) {
            discardZoneRefs.current[zoneKey] = element;
          }
        }}
        className={`table-discard-zone ${className} ${
          isMyOutgoing ? 'my-outgoing-zone' : ''
        } ${isMyOutgoing && selectedTileMove ? 'tap-discard-ready' : ''} ${
          pointerDrag?.kind === 'rack' && isMyOutgoing ? 'pointer-discard-ready' : ''
        }`}
        onClick={isMyOutgoing ? discardSelectedTileByTap : undefined}
        title={
          isMyOutgoing
            ? 'Taşını buraya bırak veya seçili taşı at'
            : player?.lastDiscard
              ? formatTile(player.lastDiscard)
              : ''
        }
      >
        <div className="discard-zone-name">
          {player ? displayPlayerName(player) : 'Boş'}
        </div>

        <MiniTile
          tile={player?.lastDiscard}
          label={isMyOutgoing ? 'At' : 'Boş'}
          onClick={event => {
            event?.stopPropagation?.();

            if (player) {
              openDiscardHistory(player.id);
            }
          }}
          onPointerDown={event => {
            if (isIncomingToMe && player?.lastDiscard) {
              startPointerDiscardDrag(event, player.lastDiscard);
            }
          }}
          onPointerMove={updatePointerTileDrag}
          onPointerUp={endPointerTileDrag}
          onPointerCancel={clearPointerDrag}
          pulse={lastAnimatedDiscardPlayerId === player?.id}
        />

        <div className="discard-zone-actions">
          {isIncomingToMe && player?.lastDiscard && (
            <button
              type="button"
              className="mini-action-button"
              disabled={!isMyTurn || !gameStarted}
              onClick={event => {
                event.stopPropagation();
                drawFromDiscard(null);
              }}
            >
              Al
            </button>
          )}

          {player && (
            <button
              type="button"
              className="mini-action-button secondary"
              onClick={event => {
                event.stopPropagation();
                openDiscardHistory(player.id);
              }}
            >
              Geçmiş
            </button>
          )}
        </div>

        {isMyOutgoing && <small>Buraya at</small>}
        {isIncomingToMe && <small>Sürükleyip al</small>}
      </div>
    );
  }

  function renderOpenedMelds() {
    const openedMelds = gameState?.openedMelds ?? [];
    const visibleOpenedMelds = openedMelds.filter(player => player.melds?.length > 0);

    if (visibleOpenedMelds.length === 0) return null;

    return (
      <section className="panel">
        <h2>Açılan Perler</h2>

        <div className="opened-melds-list">
          {visibleOpenedMelds.map(player => (
            <div key={player.playerId} className="opened-player-block">
              <h3>
                {player.isAI ? '🤖 ' : ''}
                {player.playerName}
                {player.hasOpened101 ? ' — 101 açtı' : ''}
                {player.hasOpenedPairs ? ' — çift açtı' : ''}
              </h3>

              <div className="opened-melds">
                {player.melds.map((meld, meldIndex) => (
                  <div key={meldIndex} className="opened-meld">
                    <strong>
                      {meld.kind === 'run'
                        ? 'Seri'
                        : meld.kind === 'set'
                          ? 'Set'
                          : 'Çift'}
                    </strong>

                    <span>{meld.score} puan</span>

                    <div className="opened-meld-tiles">
                      {meld.tiles.map(tile => (
                        <MiniTile key={tile.id} tile={tile} />
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      </section>
    );
  }

  function renderAnalysis() {
    if (!analysis) return null;

    const is101 = analysis.mode === '101';
    const validGroups = analysis.groups.filter(group => group.isValid);

    return (
      <section className="panel">
        <h2>Istaka Analizi</h2>

        <div className="analysis-grid">
          <div>Geçerli per: {analysis.validPerCount}</div>
          <div>Geçersiz grup: {analysis.invalidGroupCount}</div>
          <div>Çift sayısı: {analysis.pairCount}</div>

          {is101 && (
            <>
              <div>Puan: {analysis.score}</div>
              <div>101 açabilir mi: {analysis.canOpen101 ? 'Evet' : 'Hayır'}</div>
            </>
          )}
        </div>

        {validGroups.length > 0 && (
          <div className="analysis-groups">
            {validGroups.map((group, index) => (
              <div key={index} className="analysis-group valid">
                <strong>
                  {group.kind === 'run'
                    ? 'Seri'
                    : group.kind === 'set'
                      ? 'Set'
                      : 'Çift'}
                </strong>

                <span>{group.tiles.length} taş</span>
                <span>{group.score} puan</span>
              </div>
            ))}
          </div>
        )}
      </section>
    );
  }

  function renderLobbyPlayerCard(player, index) {
    const transition = seatTransitions[`lobby-${index}`];

    if (transition) {
      return (
        <div key={`lobby-transition-${index}`} className="player-card lobby-transition-shell">
          <div className="lobby-transition-card transition-old swap-out-right replaced-highlight">
            <strong>{displayPlayerName(transition.oldPlayer)}</strong>
            <span>{transition.oldPlayer.isAI ? 'Yapay zeka' : 'Gerçek oyuncu'}</span>
            <span>{transition.oldPlayer.handSize} taş</span>
          </div>

          <div className="lobby-transition-card transition-new swap-in-left replaced-highlight">
            <strong>{displayPlayerName(transition.newPlayer)}</strong>
            <span>{transition.newPlayer.isAI ? 'Yapay zeka' : 'Gerçek oyuncu'}</span>
            <span>{transition.newPlayer.handSize} taş</span>
          </div>
        </div>
      );
    }

    return (
      <div
  key={player.id}
  className={`player-card ${
    player.id === playerId ? 'current-user-player' : ''
  }`}
>
        <strong>
          {index + 1}. {displayPlayerName(player)}
        </strong>

        <span>{player.isAI ? 'Yapay zeka' : 'Gerçek oyuncu'}</span>
        <span>{player.handSize} taş</span>

        {!player.isAI && (
          <span>{player.connected === false ? 'Bağlantı yok' : 'Bağlı'}</span>
        )}

        {isHost && player.id !== playerId && (
          <div className="player-admin-actions">
            <button className="danger" onClick={() => askKickPlayer(player)}>
              At
            </button>

            {!player.isAI && (
              <button onClick={() => askTransferHost(player)}>
                👑 Yap
              </button>
            )}
          </div>
        )}
      </div>
    );
  }

  if (!authenticated) {
    return (
      <div className="app">
        <section className="panel login-panel">
          <h1>Türkçe Okey</h1>

          <div className="auth-tabs">
            <button
              className={authMode === 'login' ? 'active' : ''}
              onClick={() => setAuthMode('login')}
            >
              Giriş yap
            </button>

            <button
              className={authMode === 'register' ? 'active' : ''}
              onClick={() => setAuthMode('register')}
            >
              Kayıt ol
            </button>
          </div>

          <div className="auth-form">
            <input
              value={username}
              onChange={event => setUsername(event.target.value)}
              placeholder="Kullanıcı adı"
              autoCapitalize="none"
              autoCorrect="off"
            />

            {authMode === 'register' && (
              <input
                value={displayNameInput}
                onChange={event => setDisplayNameInput(event.target.value)}
                placeholder="Görünen isim"
              />
            )}

            <input
              value={password}
              onChange={event => setPassword(event.target.value)}
              placeholder="Şifre"
              type="password"
            />

            {authMode === 'login' ? (
              <button disabled={!connected} onClick={loginUser}>
                Giriş yap
              </button>
            ) : (
              <button disabled={!connected} onClick={registerUser}>
                Kayıt ol
              </button>
            )}
          </div>

          <p className="hint">
            Giriş bilgilerin server’da session cookie ile saklanır. F5 atınca otomatik geri dönersin.
          </p>

          {!connected && (
            <p className="hint">
              Socket bağlantısı bekleniyor...
            </p>
          )}
        </section>

        {message && <footer className="message">{message}</footer>}
      </div>
    );
  }

  return (
    <div className="app">
      <header className="topbar">
        <div>
          <h1>Türkçe Okey</h1>
          <p>Socket: {connected ? 'Bağlı' : 'Bağlı değil'}</p>
        </div>

        <div className="status-box">
          <div>Kullanıcı: {name || '-'}</div>
          <div>Hesap: {user?.username || '-'}</div>
          <div>Oda: {gameState?.roomCode || '-'}</div>
          <div>Oyun: {gameState?.modeName || '-'}</div>
          <div>El: {gameState?.roundNumber || '-'}</div>
          <div>Sıra: {gameState?.currentTurn || '-'}</div>
        </div>
      </header>

      {!gameId && (
        <>
          <section className="panel">
            <h2>Oyun oluştur</h2>

            <div className="form-row">
              <select value={mode} onChange={event => setMode(event.target.value)}>
                <option value="classic">Normal Okey</option>
                <option value="101">101 Okey</option>
              </select>

              <button onClick={createGame}>Oyun oluştur</button>

              <button className="secondary" onClick={logoutAccount}>
                Hesaptan çık
              </button>
            </div>
          </section>

          <section className="panel">
            <h2>Oda koduyla katıl</h2>

            <div className="form-row">
              <input
                value={joinCode}
                onChange={event => setJoinCode(event.target.value.toUpperCase())}
                placeholder="Oda kodu"
                maxLength={5}
              />

              <button onClick={() => joinRoomByCode()}>Katıl</button>

              <button className="secondary" onClick={refreshRooms}>
                Odaları yenile
              </button>
            </div>
          </section>

          <section className="panel">
            <h2>Açık odalar</h2>

            {rooms.length === 0 ? (
              <p>Şu an açık oda yok.</p>
            ) : (
              <div className="room-list">
                {rooms.map(room => (
                  <div key={room.gameId} className="room-card">
                    <div className="room-card-header">
                      <strong>{room.roomCode}</strong>
                      <span>{room.modeName}</span>
                      <span>{room.state}</span>
                    </div>

                    <div className="room-players">
                      {room.players.map(player => (
                        <span key={player.id} className="room-player-pill">
                          {displayPlayerName(player)}
                          {!player.isAI && !player.connected ? ' (offline)' : ''}
                        </span>
                      ))}
                    </div>

                    <button
                      disabled={room.state !== 'waiting'}
                      onClick={() => joinRoomByGameId(room)}
                    >
                      Katıl
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>
        </>
      )}

      {gameId && !gameStarted && !gameFinished && (
        <section className="panel">
          <h2>
            Lobi {gameState?.roomCode ? `— ${gameState.roomCode}` : ''}
          </h2>

          <div className="button-row">
            <button disabled={!isHost} onClick={addAI}>AI ekle</button>
            <button disabled={!isHost} onClick={startGame}>Oyunu başlat</button>
            <button className="secondary" onClick={leaveGame}>
              Oyundan çık
            </button>
          </div>

          {!isHost && (
            <p className="hint">
              Sadece lobi yöneticisi AI ekleyebilir ve oyunu başlatabilir.
            </p>
          )}

          <div className="players">
            {players.map((player, index) => renderLobbyPlayerCard(player, index))}
          </div>
        </section>
      )}

      {(gameStarted || gameFinished) && (
        <>
          <section className="table">
            {renderOpponent(oppositePlayer, 'top')}

            {renderTableDiscardZone({
              player: oppositePlayer,
              className: 'discard-between-top-left',
            })}

            {renderTableDiscardZone({
              player: nextPlayer,
              className: 'discard-between-top-right',
            })}

            {renderTableDiscardZone({
              player: previousPlayer,
              className: 'discard-between-bottom-left',
              isIncomingToMe: true,
            })}

            {renderTableDiscardZone({
              player: me,
              className: 'discard-between-bottom-right',
              isMyOutgoing: true,
            })}

            <div className="middle-row">
              {renderOpponent(previousPlayer, 'left')}

              <div className="center-table redesigned-center">
                <VisualTile
                  tile={gameState.indicator}
                  label="Gösterge"
                  subLabel={gameState.okeyTile ? `Okey: ${formatTile(gameState.okeyTile)}` : ''}
                />

                <div className={`middle-stack ${drawAnimation ? 'draw-animate' : ''}`}>
                  <button
                    className="closed-stack-tile"
                    disabled={!isMyTurn || !gameStarted}
                    onClick={drawFromPile}
                    title="Ortadan taş çek"
                  >
                    <span>Orta</span>
                  </button>

                  <small>{gameState.remainingTiles} taş</small>
                </div>
              </div>

              {renderOpponent(nextPlayer, 'right')}
            </div>

            <div className="me-area compact">
              <div className={`me-box ${isMyTurn ? 'active-turn-player' : ''}`}>
                <div className="me-header">
                  <div>
                    <strong>{displayPlayerName(me)}</strong>
                    <span>
                      {gameFinished
                        ? ' — oyun bitti'
                        : isMyTurn
                          ? ' — sıra sende'
                          : ' — bekle'}
                    </span>
                  </div>

                  <div>{myHandRaw.length} taş</div>
                </div>

                <div className="actions">
                  <button
                    disabled={!isMyTurn || !previousPlayer?.lastDiscard || !gameStarted}
                    onClick={() => drawFromDiscard(null)}
                  >
                    Atılandan al
                  </button>

                  <button onClick={analyzeRack}>Istaka analiz et</button>

                  {gameState?.mode === 'classic' && (
                    <button disabled={!isMyTurn || !gameStarted} onClick={finishClassic}>
                      Bitmeyi dene
                    </button>
                  )}

                  {gameState?.mode === '101' && (
                    <>
                      <button disabled={!isMyTurn || !gameStarted} onClick={open101}>
                        101 Aç
                      </button>

                      <button disabled={!isMyTurn || !gameStarted} onClick={openPairs}>
                        Çift Aç
                      </button>
                    </>
                  )}

                  <button className="secondary" onClick={leaveGame}>
                    Oyundan çık
                  </button>
                </div>

                <div className="rack-wrap">
                  <div className="rack two-row-rack">
                    <div className="rack-row">
                      {Array.from({ length: ROW_SIZE }, (_, index) =>
                        renderRackSlot(index)
                      )}
                    </div>

                    <div className="rack-row">
                      {Array.from({ length: ROW_SIZE }, (_, index) =>
                        renderRackSlot(index + ROW_SIZE)
                      )}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </section>

          {gameFinished && (
            <div className="modal-backdrop">
              <div className="winner-modal">
                <h2>Oyun bitti</h2>
                <p>
                  Kazanan: <strong>{gameState.winnerName || 'Bilinmiyor'}</strong>
                </p>

                <div className="modal-actions">
                  <button onClick={leaveGame}>Lobiye dön</button>
                  <button onClick={requestRematch}>Devam et</button>
                </div>

                <p className="hint">
                  Devam etmek için gerçek oyuncuların kabul etmesi gerekir.
                  AI oyuncular otomatik kabul eder.
                </p>

                <p>
                  Hazır: {gameState.rematch?.humanReadyCount ?? 0}/
                  {gameState.rematch?.humanTotalCount ?? 0}
                </p>
              </div>
            </div>
          )}

          {selectedDiscardPlayer && (
            <section className="panel discard-history-panel">
              <div className="panel-title-row">
                <h2>{displayPlayerName(selectedDiscardPlayer)} — Atılan Taş Geçmişi</h2>

                <button
                  className="secondary"
                  onClick={() => setSelectedDiscardPlayerId(null)}
                >
                  Kapat
                </button>
              </div>

              {selectedDiscardPlayer.discardHistory?.length ? (
                <div className="discard-history-list">
                  {selectedDiscardPlayer.discardHistory.map((entry, index) => {
                    const tile = entry.tile ?? entry;

                    return (
                      <div
                        key={`${tile.id}-${index}`}
                        className={`history-item ${entry.taken ? 'taken' : ''}`}
                      >
                        <MiniTile tile={tile} />

                        <span>
                          {index + 1}. {formatTile(tile)}
                          {entry.taken ? ' — alındı' : ''}
                        </span>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <p>Henüz taş atmadı.</p>
              )}
            </section>
          )}

          {renderOpenedMelds()}
          {renderAnalysis()}

          {aiMoves.length > 0 && (
            <section className="panel ai-log-panel">
              <button
                type="button"
                className="panel-toggle"
                onClick={() => setIsAiLogOpen(previous => !previous)}
              >
                AI Hamleleri {isAiLogOpen ? '▲' : '▼'}
              </button>

              {isAiLogOpen && (
                <div className="ai-log-list">
                  {aiMoves.map((move, index) => (
                    <p key={`${move.playerId}-${index}`}>
                      {move.playerName} oynadı — attı: {formatTile(move.discarded)}
                    </p>
                  ))}
                </div>
              )}
            </section>
          )}
        </>
      )}

      {confirmAction && (
        <div className="modal-backdrop">
          <div className="winner-modal">
            <h2>{confirmAction.title}</h2>
            <p>{confirmAction.text}</p>

            <div className="modal-actions">
              <button
                className="secondary"
                onClick={() => setConfirmAction(null)}
              >
                Vazgeç
              </button>

              <button
                onClick={() => {
                  confirmAction.onConfirm();
                  setConfirmAction(null);
                }}
              >
                {confirmAction.confirmText}
              </button>
            </div>
          </div>
        </div>
      )}

      {pointerDrag && pointerDrag.hasMoved && (
  <div
    className="pointer-drag-layer"
    style={{
      left: `${pointerDrag.x}px`,
      top: `${pointerDrag.y}px`,
    }}
  >
    <button className={`${tileClass(pointerDrag.tile)} pointer-drag-tile`}>
      <span className="tile-number">
        {pointerDrag.tile.isFakeJoker ? '★' : pointerDrag.tile.number}
      </span>

      {!pointerDrag.tile.isFakeJoker && <span className="tile-color-dot" aria-hidden="true" />}

      {pointerDrag.tile.isOkey && <b>★</b>}
    </button>
  </div>
)}

      {flyingTile && (
        <div
          className="flying-tile-layer"
          style={{
            '--from-x': `${flyingTile.fromX}px`,
            '--from-y': `${flyingTile.fromY}px`,
            '--to-x': `${flyingTile.toX}px`,
            '--to-y': `${flyingTile.toY}px`,
          }}
        >
          <button className={`${tileClass(flyingTile.tile)} flying-tile`}>
            <span className="tile-number">
              {flyingTile.tile.isFakeJoker ? '★' : flyingTile.tile.number}
            </span>

            {!flyingTile.tile.isFakeJoker && <span className="tile-color-dot" aria-hidden="true" />}

            {flyingTile.tile.isOkey && <b>★</b>}
          </button>
        </div>
      )}

      {message && <footer className="message">{message}</footer>}
    </div>
  );
}

export default App;