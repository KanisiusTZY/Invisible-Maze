import { useEffect, useMemo, useRef, useState } from "react";
import { generateMaze, canMove, movePlayer, type Maze } from "../lib/maze";
import { initTelegram, getTelegramUser, hapticError, hapticImpact, hapticSuccess, shareScoreboard } from "../lib/telegram";

const GRID = 5;
const MAX_LIVES = 3;
const ROOM_API = "/api/rooms";

const PLAYER_HEX = ["#39ff14", "#ff2d78", "#ffe600", "#00eaff"];
const PLAYER_LABELS = ["P1", "P2", "P3", "P4"];

const defaultNames = ["Player 1", "Player 2", "Player 3", "Player 4"];

type Phase = "menu" | "ready" | "preview" | "playing" | "round_end" | "game_over";

type TurnResult = { hits: number; finished: boolean; timeMs: number };

type PlayerScore = {
  id: string;
  name: string;
  colorIdx: number;
  rounds: TurnResult[];
  total: number;
};

type RoomPlayer = {
  id: string;
  name: string;
  colorIdx: number;
  isHost: boolean;
  connected: boolean;
  score: number;
  ready: boolean;
};

type RoomState = {
  roomId: string;
  phase: Phase;
  round: number;
  hostId: string | null;
  currentTurn: number;
  maze: Maze;
  startCell: [number, number];
  finishCell: [number, number];
  playerPos: [number, number];
  lives: number;
  hits: number;
  turnStart: number;
  turnPlayerId: string | null;
  players: RoomPlayer[];
  updatedAt: number;
};

type RoomStatePayload = {
  roomId: string;
  phase: Phase;
  round: number;
  hostId: string | null;
  currentTurn: number;
  maze: Maze;
  startCell: [number, number];
  finishCell: [number, number];
  playerPos: [number, number];
  lives: number;
  hits: number;
  turnStart: number;
  turnPlayerId: string | null;
  players: RoomPlayer[];
  updatedAt: number;
};

function randomCell(size: number, used: Set<string>) {
  for (let i = 0; i < 50; i++) {
    const cell: [number, number] = [Math.floor(Math.random() * size), Math.floor(Math.random() * size)];
    const key = `${cell[0]}-${cell[1]}`;
    if (!used.has(key)) return cell;
  }
  return [0, 0] as [number, number];
}

function createMazeWithEndpoints(size: number, round: number) {
  const maze = generateMaze(size, round);
  const used = new Set<string>();
  const startCell = randomCell(size, used);
  used.add(`${startCell[0]}-${startCell[1]}`);
  let finishCell = randomCell(size, used);
  if (finishCell[0] === startCell[0] && finishCell[1] === startCell[1]) {
    finishCell = [(startCell[0] + 2) % size, (startCell[1] + 3) % size] as [number, number];
  }
  return { maze, startCell, finishCell };
}

function buildScores(players: RoomPlayer[]) {
  return players.map((player) => ({
    id: player.id,
    name: player.name,
    colorIdx: player.colorIdx,
    rounds: [],
    total: player.score,
  }));
}

export default function Game() {
  const [phase, setPhase] = useState<Phase>("menu");
  const [roomId, setRoomId] = useState("");
  const [playerName, setPlayerName] = useState(defaultNames[0]);
  const [players, setPlayers] = useState<RoomPlayer[]>([]);
  const [scores, setScores] = useState<PlayerScore[]>([]);
  const [round, setRound] = useState(1);
  const [currentTurn, setCurrentTurn] = useState(0);
  const [maze, setMaze] = useState<Maze>(() => generateMaze(GRID, 1));
  const [startCell, setStartCell] = useState<[number, number]>([0, 0]);
  const [finishCell, setFinishCell] = useState<[number, number]>([GRID - 1, GRID - 1]);
  const [playerPos, setPlayerPos] = useState<[number, number]>([0, 0]);
  const [lives, setLives] = useState(MAX_LIVES);
  const [hits, setHits] = useState(0);
  const [turnStart, setTurnStart] = useState(0);
  const [splatCell, setSplatCell] = useState<[number, number] | null>(null);
  const [shaking, setShaking] = useState(false);
  const [flashing, setFlashing] = useState(false);
  const [pressedDir, setPressedDir] = useState<string | null>(null);
  const [shareStatus, setShareStatus] = useState<"idle" | "sending" | "ok" | "err">("idle");
  const [showShareModal, setShowShareModal] = useState(false);
  const [shareCaption, setShareCaption] = useState("");
  const [roomStatus, setRoomStatus] = useState("Belum join room");
  const [isHost, setIsHost] = useState(false);
  const [myPlayerId, setMyPlayerId] = useState("");
  const [turnPlayerId, setTurnPlayerId] = useState<string | null>(null);

  const moveBlocked = useRef(false);
  const handleMoveRef = useRef<(dir: "up" | "down" | "left" | "right") => void>(() => {});
  const pollRef = useRef<number | null>(null);

  useEffect(() => { initTelegram(); }, []);

  useEffect(() => {
    if (!myPlayerId) setMyPlayerId(`p-${Math.random().toString(36).slice(2, 9)}`);
  }, [myPlayerId]);

  useEffect(() => {
    if (phase === "menu") {
      const tgName = getTelegramUser();
      if (tgName) setPlayerName(tgName);
    }
  }, [phase]);

  useEffect(() => {
    if (phase !== "playing") return;
    const dirMap: Record<string, "up" | "down" | "left" | "right"> = {
      ArrowUp: "up",
      ArrowDown: "down",
      ArrowLeft: "left",
      ArrowRight: "right",
      w: "up",
      s: "down",
      a: "left",
      d: "right",
    };
    const handler = (e: KeyboardEvent) => {
      const dir = dirMap[e.key];
      if (dir) {
        e.preventDefault();
        handleMoveRef.current(dir);
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [phase]);

  async function api(path: string, init?: RequestInit) {
    const res = await fetch(`${ROOM_API}${path}`, {
      headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) },
      ...init,
    });
    return res;
  }

  function syncFromRoom(state: RoomStatePayload) {
    setPhase(state.phase);
    setRound(state.round);
    setCurrentTurn(state.currentTurn);
    setMaze(state.maze);
    setStartCell(state.startCell);
    setFinishCell(state.finishCell);
    setPlayerPos(state.playerPos);
    setLives(state.lives);
    setHits(state.hits);
    setTurnStart(state.turnStart);
    setTurnPlayerId(state.turnPlayerId);
    setPlayers(state.players);
    setScores(buildScores(state.players));
    setIsHost(state.hostId === myPlayerId);
    setRoomStatus(`${state.roomId} · ${state.players.length}/4 pemain`);
  }

  async function fetchRoom(room: string) {
    const res = await api(`/${room}`);
    if (!res.ok) return null;
    return (await res.json()) as RoomStatePayload;
  }

  async function joinOrCreateRoom() {
    const room = roomId.trim().toLowerCase();
    const name = playerName.trim() || defaultNames[0];
    if (!room) return;
    setRoomStatus("Menghubungkan...");
    const created = await api("", {
      method: "POST",
      body: JSON.stringify({ roomId: room, playerId: myPlayerId, name }),
    });
    if (!created.ok) {
      setRoomStatus("Room gagal dibuat");
      return;
    }
    const joined = await api(`/${room}/join`, {
      method: "POST",
      body: JSON.stringify({ playerId: myPlayerId, name }),
    });
    if (!joined.ok) {
      setRoomStatus("Room penuh / tidak ditemukan");
      return;
    }
    const data = (await joined.json()) as RoomStatePayload;
    syncFromRoom(data);
    setRoomStatus(`Join ${room} sukses`);
    if (pollRef.current) window.clearInterval(pollRef.current);
    pollRef.current = window.setInterval(async () => {
      const state = await fetchRoom(room);
      if (state) syncFromRoom(state);
    }, 1000);
  }

  async function startOnlineGame() {
    if (!roomId.trim()) return;
    await api(`/${roomId.trim().toLowerCase()}/start`, { method: "POST" });
  }

  const myIndex = useMemo(() => players.findIndex((p) => p.id === myPlayerId), [players, myPlayerId]);
  const activePlayer = players[currentTurn] ?? players[0];
  const activeColor = PLAYER_HEX[activePlayer?.colorIdx ?? 0];
  const myTurn = activePlayer?.id === myPlayerId;

  const endTurn = useCallback((finalHits: number, finished: boolean, timeMs?: number) => {
    const elapsed = timeMs ?? Date.now() - turnStart;
    const result: TurnResult = { hits: finalHits, finished, timeMs: elapsed };
    setScores((prev) => {
      const updated = [...prev];
      const idx = updated.findIndex((p) => p.id === myPlayerId);
      if (idx >= 0) {
        const p = { ...updated[idx] };
        p.rounds = [...p.rounds, result];
        p.total = p.total + (finished ? Math.max(0, 10 - finalHits * 2) : 0);
        updated[idx] = p;
      }
      return updated;
    });
    setPhase("round_end");
  }, [turnStart, myPlayerId]);

  const handleMove = useCallback((dir: "up" | "down" | "left" | "right") => {
    if (moveBlocked.current || !myTurn || phase !== "playing") return;
    moveBlocked.current = true;
    const [r, c] = playerPos;
    if (!canMove(maze, r, c, dir)) {
      hapticError();
      setSplatCell([r, c]);
      setFlashing(true);
      setShaking(true);
      const newHits = hits + 1;
      const newLives = lives - 1;
      setHits(newHits);
      setLives(newLives);
      setTimeout(() => setSplatCell(null), 400);
      setTimeout(() => {
        setFlashing(false);
        setShaking(false);
      }, 400);
      setTimeout(() => { moveBlocked.current = false; }, 350);
      if (newLives <= 0) setTimeout(() => endTurn(newHits, false), 500);
      return;
    }
    const [nr, nc] = movePlayer(r, c, dir);
    setPlayerPos([nr, nc]);
    hapticImpact("light");
    if (nr === finishCell[0] && nc === finishCell[1]) {
      hapticSuccess();
      const elapsed = Date.now() - turnStart;
      setTimeout(() => endTurn(hits, true, elapsed), 350);
    }
    setTimeout(() => { moveBlocked.current = false; }, 120);
  }, [maze, lives, hits, turnStart, playerPos, endTurn, phase, myTurn, finishCell]);

  useEffect(() => { handleMoveRef.current = handleMove; }, [handleMove]);

  function buildShareText() {
    const lines = ["🎮 Invisible Maze"];
    scores.slice().sort((a, b) => b.total - a.total).forEach((p, i) => {
      lines.push(`${i + 1}. ${p.name}: ${p.total} pts`);
    });
    return lines.join("\n");
  }

  async function handleShare() {
    setShareStatus("sending");
    const text = shareCaption.trim() ? `${shareCaption.trim()}\n\n${buildShareText()}` : buildShareText();
    const ok = await shareScoreboard(text);
    setShareStatus(ok ? "ok" : "err");
  }

  function startRoundLocally() {
    const next = createMazeWithEndpoints(GRID, round);
    setMaze(next.maze);
    setStartCell(next.startCell);
    setFinishCell(next.finishCell);
    setPlayerPos(next.startCell);
    setLives(MAX_LIVES);
    setHits(0);
    setTurnStart(Date.now());
    setPhase("playing");
  }

  function startGame() {
    const next = createMazeWithEndpoints(GRID, 1);
    setScores(players.map((player) => ({ id: player.id, name: player.name, colorIdx: player.colorIdx, rounds: [], total: 0 })));
    setRound(1);
    setCurrentTurn(0);
    setMaze(next.maze);
    setStartCell(next.startCell);
    setFinishCell(next.finishCell);
    setPlayerPos(next.startCell);
    setPhase("ready");
  }

  function nextRound() {
    const newRound = round + 1;
    const next = createMazeWithEndpoints(GRID, newRound);
    setRound(newRound);
    setCurrentTurn(0);
    setMaze(next.maze);
    setStartCell(next.startCell);
    setFinishCell(next.finishCell);
    setPlayerPos(next.startCell);
    setPhase("ready");
  }

  useEffect(() => {
    if (phase === "ready" && players.length > 0 && !scores.length) {
      setScores(buildScores(players));
    }
  }, [phase, players, scores.length]);

  if (phase === "menu") {
    return (
      <div className="scanlines min-h-screen flex flex-col items-center justify-center bg-[#05050f] px-4 gap-4">
        <div className="text-center">
          <div className="text-xs tracking-[0.3em] text-[#00eaff] mb-1 opacity-70">ONLINE MULTIPLAYER</div>
          <h1 className="text-4xl font-black tracking-wider neon-text-cyan mb-1">INVISIBLE</h1>
          <h1 className="text-4xl font-black tracking-wider" style={{ color: "#bf5fff", textShadow: "0 0 10px #bf5fff" }}>MAZE</h1>
          <p className="text-xs mt-2 text-[#00eaff] opacity-50 tracking-widest">MEMORIZE. JOIN. SURVIVE.</p>
        </div>

        <div className="w-full max-w-sm neon-border-cyan rounded p-4 bg-[#080810] flex flex-col gap-3">
          <input className="bg-[#0d0d1f] border border-[rgba(0,234,255,0.25)] text-[#e0eaff] px-3 py-2 text-sm rounded" value={roomId} onChange={(e) => setRoomId(e.target.value)} placeholder="Room code" />
          <input className="bg-[#0d0d1f] border border-[rgba(0,234,255,0.25)] text-[#e0eaff] px-3 py-2 text-sm rounded" value={playerName} onChange={(e) => setPlayerName(e.target.value)} placeholder="Nama kamu" />
          <button className="btn-neon green text-sm px-6 py-3 font-bold tracking-widest" onClick={joinOrCreateRoom}>JOIN ROOM</button>
          <button className="btn-neon text-sm px-6 py-3 font-bold tracking-widest" onClick={startGame} disabled={!players.length}>LOCAL FALLBACK</button>
          <div className="text-[10px] opacity-50 text-[#00eaff] text-center">{roomStatus}</div>
          <div className="text-[10px] opacity-30 text-[#aaa] text-center">Buka room code yang sama di 4 HP untuk main bareng realtime</div>
        </div>
      </div>
    );
  }

  if (phase === "ready") {
    return (
      <div className="scanlines min-h-screen flex flex-col items-center justify-center bg-[#05050f] gap-4 px-4">
        <div className="text-center">
          <div className="text-xs tracking-widest opacity-50 mb-3" style={{ color: activeColor }}>ROUND {round}</div>
          <div className="text-2xl font-black tracking-wider mb-1" style={{ color: activeColor, textShadow: `0 0 12px ${activeColor}` }}>{activePlayer?.name?.toUpperCase()}</div>
          <div className="text-sm tracking-widest opacity-60" style={{ color: activeColor }}>{myTurn ? "IT'S YOUR TURN" : "WAIT YOUR TURN"}</div>
        </div>
        <div className="text-xs opacity-50 text-[#aaa] max-w-xs text-center">{myTurn ? "Tap READY lalu main." : "Lihat HP kamu, nanti pindah saat giliran."}</div>
        {isHost && <button className="btn-neon green px-8 py-3 font-bold tracking-widest" onClick={startOnlineGame}>START MATCH</button>}
      </div>
    );
  }

  if (phase === "playing" || phase === "preview") {
    const isPreview = phase === "preview";
    const [pr, pc] = playerPos;
    return (
      <div className={`scanlines min-h-screen flex flex-col items-center justify-between bg-[#05050f] py-3 px-2 ${shaking ? "shake" : ""} ${flashing ? "screen-flash" : ""}`}>
        <div className="flex items-center justify-between w-full max-w-sm px-2">
          <div>
            <div className="text-xs opacity-50" style={{ color: activeColor }}>ROOM {roomId}</div>
            <div className="text-sm font-bold" style={{ color: activeColor }}>{activePlayer?.name}</div>
          </div>
          <div className="text-center">
            {isPreview ? <div className="text-xs tracking-widest font-bold" style={{ color: activeColor }}>MEMORIZE!</div> : <div className="text-xs tracking-widest opacity-60 text-[#aaa]">NAVIGATE!</div>}
          </div>
          <div className="flex gap-1">
            {Array.from({ length: MAX_LIVES }, (_, i) => <span key={i} className={`text-lg ${i < lives ? "life-full" : "life-empty"}`}>♥</span>)}
          </div>
        </div>

        <div className="flex flex-col items-center justify-center flex-1 w-full">
          {isPreview && <div className="text-xs text-[#00eaff] opacity-60 mb-2 tracking-widest">WALLS VISIBLE — START WHEN READY</div>}

          <div style={{ position: "relative", width: "min(92vw, 340px)", height: "min(92vw, 340px)" }}>
            <div className="maze-grid" style={{ position: "absolute", inset: 0, display: "grid", gridTemplateColumns: `repeat(${GRID}, 1fr)`, gridTemplateRows: `repeat(${GRID}, 1fr)` }}>
              {maze.map((row, r) => row.map((cell, c) => {
                const isSplat = splatCell !== null && splatCell[0] === r && splatCell[1] === c;
                const isStart = startCell[0] === r && startCell[1] === c;
                const isFinish = finishCell[0] === r && finishCell[1] === c;
                const classes = [
                  "maze-cell",
                  isPreview ? (cell.top ? "wall-top" : "") : "",
                  isPreview ? (cell.right ? "wall-right" : "") : "",
                  isPreview ? (cell.bottom ? "wall-bottom" : "") : "",
                  isPreview ? (cell.left ? "wall-left" : "") : "",
                  isPreview ? "preview" : "invisible",
                  isSplat ? "splat" : "",
                ].filter(Boolean).join(" ");
                return <div key={`${r}-${c}`} className={classes} data-start={isStart ? "1" : undefined} data-finish={isFinish ? "1" : undefined} />;
              }))}
            </div>

            {!isPreview && <div style={{ position: "absolute", left: `${(finishCell[1] / GRID) * 100}%`, top: `${(finishCell[0] / GRID) * 100}%`, width: `${100 / GRID}%`, height: `${100 / GRID}%`, display: "flex", alignItems: "center", justifyContent: "center", zIndex: 5, pointerEvents: "none", fontSize: "1.4rem", color: "#ffe600", textShadow: "0 0 12px #ffe600, 0 0 24px #ffe600", animation: "finish-pulse 0.8s ease-in-out infinite" }}>★</div>}
            <div style={{ position: "absolute", left: `${(startCell[1] / GRID) * 100}%`, top: `${(startCell[0] / GRID) * 100}%`, width: `${100 / GRID}%`, height: `${100 / GRID}%`, display: "flex", alignItems: "center", justifyContent: "center", zIndex: 4, pointerEvents: "none", fontSize: "1.2rem", color: "#39ff14", textShadow: "0 0 10px #39ff14" }}>S</div>

            <div style={{ position: "absolute", left: `${(pc / GRID) * 100}%`, top: `${(pr / GRID) * 100}%`, width: `${100 / GRID}%`, height: `${100 / GRID}%`, display: "flex", alignItems: "center", justifyContent: "center", zIndex: 10, pointerEvents: "none", transition: "left 0.1s ease, top 0.1s ease" }}>
              <div style={{ width: "60%", height: "60%", borderRadius: "50%", background: activeColor, boxShadow: `0 0 14px 4px ${activeColor}, 0 0 4px 1px ${activeColor}` }} />
            </div>
          </div>

          {isPreview && <button className="btn-neon green mt-4 text-sm px-8 py-2.5 font-bold tracking-wider" onClick={() => setPhase("playing")}>▶ START</button>}
        </div>

        {!isPreview && (
          <div className="flex flex-col items-center gap-1 pb-2">
            <button className={`dpad-btn ${pressedDir === "up" ? "pressed" : ""}`} onPointerDown={() => { setPressedDir("up"); handleMove("up"); }} onPointerUp={() => setPressedDir(null)} onPointerLeave={() => setPressedDir(null)}>▲</button>
            <div className="flex gap-1">
              <button className={`dpad-btn ${pressedDir === "left" ? "pressed" : ""}`} onPointerDown={() => { setPressedDir("left"); handleMove("left"); }} onPointerUp={() => setPressedDir(null)} onPointerLeave={() => setPressedDir(null)}>◀</button>
              <div className="w-[60px] h-[60px] flex items-center justify-center"><div className="w-3 h-3 rounded-full bg-[#00eaff] opacity-20" /></div>
              <button className={`dpad-btn ${pressedDir === "right" ? "pressed" : ""}`} onPointerDown={() => { setPressedDir("right"); handleMove("right"); }} onPointerUp={() => setPressedDir(null)} onPointerLeave={() => setPressedDir(null)}>▶</button>
            </div>
            <button className={`dpad-btn ${pressedDir === "down" ? "pressed" : ""}`} onPointerDown={() => { setPressedDir("down"); handleMove("down"); }} onPointerUp={() => setPressedDir(null)} onPointerLeave={() => setPressedDir(null)}>▼</button>
            <div className="text-[10px] tracking-widest opacity-20 text-[#00eaff] mt-1">OR USE KEYBOARD ARROWS</div>
          </div>
        )}
      </div>
    );
  }

  if (phase === "round_end") {
    return (
      <div className="scanlines min-h-screen flex flex-col items-center justify-center bg-[#05050f] px-4 gap-4">
        <div className="text-center">
          <div className="text-xs tracking-widest opacity-50 text-[#00eaff] mb-1">ROUND COMPLETE</div>
          <h2 className="text-3xl font-black neon-text-cyan">SCOREBOARD</h2>
        </div>
        <div className="flex gap-3 flex-wrap justify-center">
          <button className="btn-neon green px-6 py-2.5 text-sm font-bold" onClick={nextRound}>NEXT ROUND →</button>
          <button className="btn-neon pink px-6 py-2.5 text-sm" onClick={() => setShowShareModal(true)}>POST KE CHANNEL</button>
        </div>
        {showShareModal && (
          <div style={{ position: "fixed", inset: 0, zIndex: 100, background: "rgba(0,0,0,0.85)", display: "flex", alignItems: "center", justifyContent: "center", padding: "1.5rem" }} onClick={(e) => { if (e.target === e.currentTarget) setShowShareModal(false); }}>
            <div className="neon-border-cyan rounded-lg bg-[#08080f] p-5 w-full max-w-sm flex flex-col gap-4">
              <textarea className="w-full bg-[#0d0d1f] border border-[rgba(0,234,255,0.3)] text-[#e0eaff] px-3 py-2 text-sm rounded resize-none focus:outline-none focus:border-[#00eaff]" style={{ fontFamily: "monospace", minHeight: "72px" }} value={shareCaption} onChange={(e) => setShareCaption(e.target.value)} placeholder="Tulis caption custom di sini..." />
              <button className="btn-neon green flex-1 py-2.5 text-sm font-bold" onClick={handleShare}>{shareStatus === "sending" ? "KIRIM..." : shareStatus === "ok" ? "✓ TERKIRIM!" : shareStatus === "err" ? "✗ GAGAL" : "KIRIM"}</button>
            </div>
          </div>
        )}
      </div>
    );
  }

  if (phase === "game_over") {
    return (
      <div className="scanlines min-h-screen flex flex-col items-center justify-center bg-[#05050f] px-4 gap-6">
        <div className="text-center">
          <div className="text-xs tracking-widest opacity-40 text-[#00eaff] mb-2">GAME OVER</div>
          <div className="text-2xl font-black mb-1" style={{ color: activeColor, textShadow: `0 0 16px ${activeColor}` }}>🏆 {activePlayer?.name ?? "PLAYER"}</div>
          <div className="text-xs opacity-50" style={{ color: activeColor }}>WINS THE MAZE!</div>
        </div>
        <button className="btn-neon green px-6 py-2.5 text-sm font-bold" onClick={() => setPhase("menu")}>PLAY AGAIN</button>
      </div>
    );
  }

  return null;
}
