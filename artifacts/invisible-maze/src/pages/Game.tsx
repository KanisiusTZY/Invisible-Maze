import { useCallback, useEffect, useRef, useState } from "react";
import { type Maze, canMove, movePlayer } from "../lib/maze";
import {
  getTelegramUser,
  hapticError,
  hapticImpact,
  hapticSuccess,
  initTelegram,
  shareScoreboard,
} from "../lib/telegram";

const GRID = 5;
const MAX_LIVES = 3;
const API = "/api/rooms";

const PLAYER_HEX = ["#39ff14", "#ff2d78", "#ffe600", "#00eaff"];

type Phase = "lobby" | "preview" | "playing" | "round_end" | "game_over";

type RoomPlayer = {
  id: string;
  name: string;
  colorIdx: number;
  isHost: boolean;
  connected: boolean;
  score: number;
  lastSeen: number;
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
  players: RoomPlayer[];
  updatedAt: number;
};

function post(path: string, body: object) {
  return fetch(`${API}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  }).then(r => r.json() as Promise<RoomState | { state: RoomState; result: string }>);
}

function get(roomId: string): Promise<RoomState | null> {
  return fetch(`${API}/${roomId}`)
    .then(r => r.ok ? (r.json() as Promise<RoomState>) : null)
    .catch(() => null);
}

export default function Game() {
  const myId = useRef(`p-${Math.random().toString(36).slice(2, 9)}`);

  const [screen, setScreen] = useState<"join" | "lobby" | "game">("join");
  const [roomIdInput, setRoomIdInput] = useState("");
  const [nameInput, setNameInput] = useState("");
  const [joinError, setJoinError] = useState("");
  const [joining, setJoining] = useState(false);

  const [room, setRoom] = useState<RoomState | null>(null);
  const roomRef = useRef<RoomState | null>(null);

  const [splatCell, setSplatCell] = useState<[number, number] | null>(null);
  const [shaking, setShaking] = useState(false);
  const [flashing, setFlashing] = useState(false);
  const [pressedDir, setPressedDir] = useState<string | null>(null);
  const moveBlocked = useRef(false);

  const [shareCaption, setShareCaption] = useState("");
  const [shareStatus, setShareStatus] = useState<"idle" | "sending" | "ok" | "err">("idle");
  const [showShare, setShowShare] = useState(false);

  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  function applyRoom(r: RoomState) {
    roomRef.current = r;
    setRoom({ ...r });
    if (r.phase === "lobby") setScreen("lobby");
    else setScreen("game");
  }

  function startPolling(roomId: string) {
    if (pollRef.current) clearInterval(pollRef.current);
    pollRef.current = setInterval(async () => {
      const s = await get(roomId);
      if (s) applyRoom(s);
      fetch(`${API}/${roomId}/heartbeat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ playerId: myId.current }),
      }).catch(() => {});
    }, 700);
  }

  useEffect(() => {
    initTelegram();
    const tgName = getTelegramUser();
    if (tgName) setNameInput(tgName);
    return () => { if (pollRef.current) clearInterval(pollRef.current); };
  }, []);

  async function handleJoin() {
    const roomId = roomIdInput.trim().toLowerCase();
    const name = nameInput.trim() || "Player";
    if (!roomId) { setJoinError("Isi room code dulu"); return; }
    setJoining(true);
    setJoinError("");
    try {
      await post("", { roomId, playerId: myId.current, name });
      const raw = await post(`/${roomId}/join`, { playerId: myId.current, name });
      const state = ("players" in raw ? raw : (raw as { state: RoomState }).state) as RoomState;
      applyRoom(state);
      startPolling(roomId);
    } catch {
      setJoinError("Gagal terhubung, coba lagi");
    } finally {
      setJoining(false);
    }
  }

  const r = room;
  const myPlayer = r?.players.find(p => p.id === myId.current);
  const activePlayer = r ? r.players[r.currentTurn] : null;
  const myTurn = activePlayer?.id === myId.current;
  const isHost = r?.hostId === myId.current;
  const activeColor = PLAYER_HEX[activePlayer?.colorIdx ?? 0];

  const handleMove = useCallback(async (dir: "up" | "down" | "left" | "right") => {
    const state = roomRef.current;
    if (moveBlocked.current || !state || state.phase !== "playing") return;
    if (state.players[state.currentTurn]?.id !== myId.current) return;
    moveBlocked.current = true;

    const [row, col] = state.playerPos;
    if (!canMove(state.maze, row, col, dir)) {
      hapticError();
      setSplatCell([row, col]);
      setFlashing(true);
      setShaking(true);
      setTimeout(() => setSplatCell(null), 400);
      setTimeout(() => { setFlashing(false); setShaking(false); }, 400);
      setTimeout(() => { moveBlocked.current = false; }, 350);
    } else {
      hapticImpact("light");
      const [nr, nc] = movePlayer(row, col, dir);
      if (nr === state.finishCell[0] && nc === state.finishCell[1]) hapticSuccess();
      setTimeout(() => { moveBlocked.current = false; }, 150);
    }

    try {
      const raw = await post(`/${state.roomId}/move`, { playerId: myId.current, dir });
      const newState = ("state" in raw ? raw.state : raw) as RoomState;
      applyRoom(newState);
    } catch {
      moveBlocked.current = false;
    }
  }, []);

  const handleMoveRef = useRef(handleMove);
  useEffect(() => { handleMoveRef.current = handleMove; }, [handleMove]);

  useEffect(() => {
    if (!r || r.phase !== "playing") return;
    const map: Record<string, "up" | "down" | "left" | "right"> = {
      ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right",
      w: "up", s: "down", a: "left", d: "right",
    };
    const handler = (e: KeyboardEvent) => {
      const d = map[e.key];
      if (d) { e.preventDefault(); handleMoveRef.current(d); }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [r?.phase]);

  async function handleStartGame() {
    if (!r) return;
    const raw = await post(`/${r.roomId}/start`, {});
    const state = ("players" in raw ? raw : (raw as { state: RoomState }).state) as RoomState;
    applyRoom(state);
  }

  async function handleBeginPlay() {
    if (!r || !myTurn) return;
    const raw = await post(`/${r.roomId}/play`, { playerId: myId.current });
    const state = ("players" in raw ? raw : (raw as { state: RoomState }).state) as RoomState;
    applyRoom(state);
  }

  async function handleNextRound() {
    if (!r) return;
    const raw = await post(`/${r.roomId}/nextround`, {});
    const state = ("players" in raw ? raw : (raw as { state: RoomState }).state) as RoomState;
    applyRoom(state);
  }

  async function handleEndGame() {
    if (!r) return;
    const raw = await post(`/${r.roomId}/end`, {});
    const state = ("players" in raw ? raw : (raw as { state: RoomState }).state) as RoomState;
    applyRoom(state);
  }

  async function handleShare() {
    if (!r) return;
    setShareStatus("sending");
    const lines = ["🎮 Invisible Maze – Round " + r.round];
    r.players.slice().sort((a, b) => b.score - a.score).forEach((p, i) => {
      lines.push(`${["🥇","🥈","🥉","4️⃣"][i]} ${p.name}: ${p.score} pts`);
    });
    const text = shareCaption.trim() ? `${shareCaption}\n\n${lines.join("\n")}` : lines.join("\n");
    const ok = await shareScoreboard(text);
    setShareStatus(ok ? "ok" : "err");
    if (ok) setTimeout(() => setShowShare(false), 1500);
  }

  if (screen === "join") {
    return (
      <div className="scanlines min-h-screen flex flex-col items-center justify-center bg-[#05050f] px-4 gap-5">
        <div className="text-center">
          <div className="text-xs tracking-[0.3em] text-[#00eaff] mb-1 opacity-70">ONLINE MULTIPLAYER</div>
          <h1 className="text-4xl font-black tracking-wider neon-text-cyan mb-1">INVISIBLE</h1>
          <h1 className="text-4xl font-black tracking-wider" style={{ color: "#bf5fff", textShadow: "0 0 10px #bf5fff" }}>MAZE</h1>
          <p className="text-xs mt-2 text-[#00eaff] opacity-50 tracking-widest">MEMORIZE · NAVIGATE · SURVIVE</p>
          <p className="text-[10px] mt-1 opacity-20 tracking-widest" style={{ color: "#bf5fff" }}>dev by Maji · @dFredrinn</p>
        </div>

        <div className="w-full max-w-sm neon-border-cyan rounded-lg p-5 bg-[#080810] flex flex-col gap-3">
          <div>
            <div className="text-[10px] tracking-widest text-[#00eaff] opacity-60 mb-1.5">NAMA KAMU</div>
            <input
              className="w-full bg-[#0d0d1f] border border-[rgba(0,234,255,0.25)] text-[#e0eaff] px-3 py-2 text-sm rounded focus:outline-none focus:border-[#00eaff]"
              style={{ fontFamily: "monospace" }}
              value={nameInput}
              onChange={e => setNameInput(e.target.value)}
              placeholder="Nama / username Telegram"
              maxLength={14}
            />
          </div>
          <div>
            <div className="text-[10px] tracking-widest text-[#00eaff] opacity-60 mb-1.5">ROOM CODE</div>
            <input
              className="w-full bg-[#0d0d1f] border border-[rgba(0,234,255,0.25)] text-[#e0eaff] px-3 py-2 text-sm rounded focus:outline-none focus:border-[#00eaff]"
              style={{ fontFamily: "monospace" }}
              value={roomIdInput}
              onChange={e => setRoomIdInput(e.target.value)}
              placeholder="Contoh: maji2025"
              maxLength={20}
              onKeyDown={e => { if (e.key === "Enter") handleJoin(); }}
            />
          </div>
          {joinError && <div className="text-[#ff2d78] text-xs opacity-80">{joinError}</div>}
          <button
            className={`btn-neon green text-sm px-6 py-3 font-bold tracking-widest mt-1 ${joining ? "disabled" : ""}`}
            onClick={handleJoin}
          >
            {joining ? "CONNECTING..." : "JOIN / BUAT ROOM"}
          </button>
          <div className="text-[10px] opacity-30 text-[#aaa] text-center">
            Pakai room code yang sama di semua HP untuk main bareng realtime
          </div>
        </div>
      </div>
    );
  }

  if (screen === "lobby" && r) {
    return (
      <div className="scanlines min-h-screen flex flex-col items-center justify-center bg-[#05050f] px-4 gap-5">
        <div className="text-center">
          <div className="text-xs tracking-[0.3em] text-[#00eaff] mb-1 opacity-70">ROOM</div>
          <div className="text-3xl font-black tracking-widest neon-text-cyan">{r.roomId.toUpperCase()}</div>
          <div className="text-xs mt-1 opacity-40 text-[#aaa]">Bagikan code ini ke teman</div>
        </div>

        <div className="w-full max-w-sm neon-border-cyan rounded-lg p-4 bg-[#080810]">
          <div className="text-[10px] tracking-widest text-[#00eaff] opacity-60 mb-3">
            PEMAIN ({r.players.length}/4)
          </div>
          <div className="flex flex-col gap-2">
            {r.players.map(p => (
              <div key={p.id} className="flex items-center gap-3">
                <div className="w-3 h-3 rounded-full flex-shrink-0" style={{ background: PLAYER_HEX[p.colorIdx], boxShadow: `0 0 6px ${PLAYER_HEX[p.colorIdx]}` }} />
                <span className="text-sm font-bold flex-1" style={{ color: PLAYER_HEX[p.colorIdx] }}>{p.name}</span>
                {p.isHost && <span className="text-[9px] tracking-widest opacity-50 text-[#ffe600]">HOST</span>}
                {p.id === myId.current && <span className="text-[9px] tracking-widest opacity-50 text-[#00eaff]">KAMU</span>}
              </div>
            ))}
            {r.players.length < 4 && (
              <div className="flex items-center gap-3 opacity-25">
                <div className="w-3 h-3 rounded-full border border-[#00eaff] flex-shrink-0" />
                <span className="text-xs italic text-[#aaa]">Menunggu pemain...</span>
              </div>
            )}
          </div>
        </div>

        {isHost ? (
          <button
            className={`btn-neon green text-base px-10 py-3 font-bold tracking-widest ${r.players.length < 2 ? "disabled" : ""}`}
            onClick={handleStartGame}
          >
            {r.players.length < 2 ? "BUTUH MIN 2 PEMAIN" : "MULAI GAME ▶"}
          </button>
        ) : (
          <div className="text-xs tracking-widest opacity-40 text-[#00eaff]">Menunggu host mulai...</div>
        )}
      </div>
    );
  }

  if (screen === "game" && r) {
    const [pr, pc] = r.playerPos;
    const phase = r.phase;

    if (phase === "preview" || phase === "playing") {
      const isPreview = phase === "preview";
      return (
        <div className={`scanlines min-h-screen flex flex-col items-center justify-between bg-[#05050f] py-3 px-2 ${shaking ? "shake" : ""} ${flashing ? "screen-flash" : ""}`}>
          <div className="flex items-center justify-between w-full max-w-sm px-2">
            <div>
              <div className="text-xs opacity-50" style={{ color: activeColor }}>ROUND {r.round}</div>
              <div className="text-sm font-bold" style={{ color: activeColor }}>{activePlayer?.name}</div>
            </div>
            <div className="text-center flex flex-col items-center gap-0.5">
              {isPreview
                ? <div className="text-xs tracking-widest font-bold" style={{ color: activeColor }}>MEMORIZE!</div>
                : <div className="text-xs tracking-widest opacity-60 text-[#aaa]">NAVIGATE!</div>
              }
              {!myTurn && <div className="text-[9px] opacity-40 text-[#aaa]">Giliran {activePlayer?.name}</div>}
            </div>
            <div className="flex gap-1">
              {Array.from({ length: MAX_LIVES }, (_, i) => (
                <span key={i} className={`text-lg ${i < r.lives ? "life-full" : "life-empty"}`}>♥</span>
              ))}
            </div>
          </div>

          <div className="flex flex-col items-center justify-center flex-1 w-full">
            {isPreview && (
              <div className="text-xs text-[#00eaff] opacity-60 mb-2 tracking-widest">
                {myTurn ? "HAFALKAN DINDING — SEMUA ORANG LIHAT" : "SEMUA LIHAT PETA — TUNGGU GILIRANMU"}
              </div>
            )}

            <div style={{ position: "relative", width: "min(92vw, 340px)", height: "min(92vw, 340px)" }}>
              <div className="maze-grid" style={{ position: "absolute", inset: 0, display: "grid", gridTemplateColumns: `repeat(${GRID}, 1fr)`, gridTemplateRows: `repeat(${GRID}, 1fr)` }}>
                {r.maze.map((row, ri) => row.map((cell, ci) => {
                  const isSplat = splatCell?.[0] === ri && splatCell?.[1] === ci;
                  const classes = [
                    "maze-cell",
                    isPreview ? (cell.top ? "wall-top" : "") : "",
                    isPreview ? (cell.right ? "wall-right" : "") : "",
                    isPreview ? (cell.bottom ? "wall-bottom" : "") : "",
                    isPreview ? (cell.left ? "wall-left" : "") : "",
                    isPreview ? "preview" : "invisible",
                    isSplat ? "splat" : "",
                  ].filter(Boolean).join(" ");
                  return <div key={`${ri}-${ci}`} className={classes} />;
                }))}
              </div>

              {!isPreview && (
                <div style={{ position: "absolute", left: `${(r.finishCell[1] / GRID) * 100}%`, top: `${(r.finishCell[0] / GRID) * 100}%`, width: `${100 / GRID}%`, height: `${100 / GRID}%`, display: "flex", alignItems: "center", justifyContent: "center", zIndex: 5, pointerEvents: "none", fontSize: "1.4rem", color: "#ffe600", textShadow: "0 0 12px #ffe600, 0 0 24px #ffe600", animation: "finish-pulse 0.8s ease-in-out infinite" }}>★</div>
              )}

              {isPreview && (
                <>
                  <div style={{ position: "absolute", left: `${(r.startCell[1] / GRID) * 100}%`, top: `${(r.startCell[0] / GRID) * 100}%`, width: `${100 / GRID}%`, height: `${100 / GRID}%`, display: "flex", alignItems: "center", justifyContent: "center", zIndex: 6, pointerEvents: "none", fontSize: "0.9rem", color: "#39ff14", textShadow: "0 0 8px #39ff14" }}>S</div>
                  <div style={{ position: "absolute", left: `${(r.finishCell[1] / GRID) * 100}%`, top: `${(r.finishCell[0] / GRID) * 100}%`, width: `${100 / GRID}%`, height: `${100 / GRID}%`, display: "flex", alignItems: "center", justifyContent: "center", zIndex: 6, pointerEvents: "none", fontSize: "1.4rem", color: "#ffe600", textShadow: "0 0 12px #ffe600" }}>★</div>
                </>
              )}

              <div style={{ position: "absolute", left: `${(pc / GRID) * 100}%`, top: `${(pr / GRID) * 100}%`, width: `${100 / GRID}%`, height: `${100 / GRID}%`, display: "flex", alignItems: "center", justifyContent: "center", zIndex: 10, pointerEvents: "none", transition: "left 0.12s ease, top 0.12s ease" }}>
                <div style={{ width: "60%", height: "60%", borderRadius: "50%", background: activeColor, boxShadow: `0 0 14px 4px ${activeColor}` }} />
              </div>
            </div>

            {isPreview && myTurn && (
              <button className="btn-neon green mt-4 text-sm px-8 py-2.5 font-bold tracking-wider" onClick={handleBeginPlay}>
                ▶ MULAI NAVIGASI
              </button>
            )}
            {isPreview && !myTurn && (
              <div className="mt-4 text-xs opacity-40 text-[#aaa] tracking-widest">Menunggu {activePlayer?.name} mulai...</div>
            )}
          </div>

          {!isPreview && myTurn && (
            <div className="flex flex-col items-center gap-1 pb-2">
              <button className={`dpad-btn ${pressedDir === "up" ? "pressed" : ""}`} onPointerDown={() => { setPressedDir("up"); handleMove("up"); }} onPointerUp={() => setPressedDir(null)} onPointerLeave={() => setPressedDir(null)}>▲</button>
              <div className="flex gap-1">
                <button className={`dpad-btn ${pressedDir === "left" ? "pressed" : ""}`} onPointerDown={() => { setPressedDir("left"); handleMove("left"); }} onPointerUp={() => setPressedDir(null)} onPointerLeave={() => setPressedDir(null)}>◀</button>
                <div className="w-[60px] h-[60px] flex items-center justify-center"><div className="w-3 h-3 rounded-full bg-[#00eaff] opacity-20" /></div>
                <button className={`dpad-btn ${pressedDir === "right" ? "pressed" : ""}`} onPointerDown={() => { setPressedDir("right"); handleMove("right"); }} onPointerUp={() => setPressedDir(null)} onPointerLeave={() => setPressedDir(null)}>▶</button>
              </div>
              <button className={`dpad-btn ${pressedDir === "down" ? "pressed" : ""}`} onPointerDown={() => { setPressedDir("down"); handleMove("down"); }} onPointerUp={() => setPressedDir(null)} onPointerLeave={() => setPressedDir(null)}>▼</button>
            </div>
          )}

          {!isPreview && !myTurn && (
            <div className="pb-4 text-xs tracking-widest opacity-30 text-[#00eaff]">
              NONTON AJA DULU — GILIRAN {activePlayer?.name?.toUpperCase()}
            </div>
          )}
        </div>
      );
    }

    if (phase === "round_end") {
      const sorted = r.players.slice().sort((a, b) => b.score - a.score);
      return (
        <>
          <div className="scanlines min-h-screen flex flex-col items-center justify-center bg-[#05050f] px-4 gap-5">
            <div className="text-center">
              <div className="text-xs tracking-widest opacity-50 text-[#00eaff] mb-1">ROUND {r.round} SELESAI</div>
              <h2 className="text-3xl font-black neon-text-cyan">SCOREBOARD</h2>
            </div>
            <div className="w-full max-w-sm neon-border-cyan rounded p-4 bg-[#080810]">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-[10px] tracking-widest opacity-40 text-[#00eaff]">
                    <td className="pb-2">#</td>
                    <td className="pb-2">PLAYER</td>
                    <td className="pb-2 text-right">PTS</td>
                  </tr>
                </thead>
                <tbody>
                  {sorted.map((p, rank) => (
                    <tr key={p.id}>
                      <td className="py-1.5 opacity-60">{["🥇","🥈","🥉","4️⃣"][rank]}</td>
                      <td className="py-1.5 font-bold" style={{ color: PLAYER_HEX[p.colorIdx] }}>{p.name}{p.id === myId.current ? " (kamu)" : ""}</td>
                      <td className="py-1.5 text-right font-black" style={{ color: PLAYER_HEX[p.colorIdx] }}>{p.score}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="text-xs text-center opacity-30 text-[#aaa]">10 pts finish · −2 pts per nabrak dinding</div>
            {isHost && (
              <div className="flex gap-3 flex-wrap justify-center">
                <button className="btn-neon green px-6 py-2.5 text-sm font-bold" onClick={handleNextRound}>ROUND BERIKUT →</button>
                <button className="btn-neon pink px-4 py-2.5 text-sm" onClick={() => setShowShare(true)}>POST</button>
                <button className="btn-neon px-4 py-2.5 text-sm" onClick={handleEndGame}>END GAME</button>
              </div>
            )}
            {!isHost && <div className="text-xs opacity-40 text-[#00eaff] tracking-widest">Menunggu host lanjutkan...</div>}
          </div>
          {showShare && (
            <div style={{ position: "fixed", inset: 0, zIndex: 100, background: "rgba(0,0,0,0.85)", display: "flex", alignItems: "center", justifyContent: "center", padding: "1.5rem" }} onClick={e => { if (e.target === e.currentTarget) setShowShare(false); }}>
              <div className="neon-border-cyan rounded-lg bg-[#08080f] p-5 w-full max-w-sm flex flex-col gap-4">
                <div className="text-[#00eaff] text-xs tracking-widest opacity-70">POST KE CHANNEL</div>
                <textarea className="w-full bg-[#0d0d1f] border border-[rgba(0,234,255,0.3)] text-[#e0eaff] px-3 py-2 text-sm rounded resize-none focus:outline-none" style={{ fontFamily: "monospace", minHeight: "64px" }} value={shareCaption} onChange={e => setShareCaption(e.target.value)} placeholder="Caption (opsional)" />
                <div className="flex gap-2">
                  <button className="btn-neon flex-1 py-2.5 text-sm" onClick={() => setShowShare(false)}>BATAL</button>
                  <button className={`btn-neon green flex-1 py-2.5 text-sm font-bold ${shareStatus === "sending" ? "disabled" : ""}`} onClick={handleShare}>{shareStatus === "sending" ? "KIRIM..." : shareStatus === "ok" ? "✓ TERKIRIM!" : shareStatus === "err" ? "✗ GAGAL" : "KIRIM"}</button>
                </div>
              </div>
            </div>
          )}
        </>
      );
    }

    if (phase === "game_over") {
      const sorted = r.players.slice().sort((a, b) => b.score - a.score);
      const winner = sorted[0];
      const winHex = PLAYER_HEX[winner?.colorIdx ?? 0];
      return (
        <div className="scanlines min-h-screen flex flex-col items-center justify-center bg-[#05050f] px-4 gap-6">
          <div className="text-center">
            <div className="text-xs tracking-widest opacity-40 text-[#00eaff] mb-2">GAME OVER</div>
            <div className="text-3xl font-black mb-1" style={{ color: winHex, textShadow: `0 0 18px ${winHex}` }}>🏆 {winner?.name}</div>
            <div className="text-xs opacity-50" style={{ color: winHex }}>MENANG!</div>
          </div>
          <div className="w-full max-w-sm neon-border-cyan rounded p-4 bg-[#080810]">
            {sorted.map((p, rank) => (
              <div key={p.id} className="flex items-center justify-between py-2 border-b border-[rgba(0,234,255,0.08)] last:border-0">
                <div className="flex items-center gap-3">
                  <span className="text-lg w-6 text-center">{["🥇","🥈","🥉","4️⃣"][rank]}</span>
                  <span className="font-bold text-sm" style={{ color: PLAYER_HEX[p.colorIdx] }}>{p.name}</span>
                </div>
                <span className="font-black text-lg" style={{ color: PLAYER_HEX[p.colorIdx] }}>{p.score}</span>
              </div>
            ))}
          </div>
          <button className="btn-neon green px-8 py-3 text-sm font-bold" onClick={() => { setScreen("join"); setRoom(null); }}>MAIN LAGI</button>
        </div>
      );
    }
  }

  return null;
}
