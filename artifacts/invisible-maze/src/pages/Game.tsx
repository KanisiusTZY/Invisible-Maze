import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { generateMaze, canMove, movePlayer, type Maze } from "../lib/maze";
import { initTelegram, getTelegramUser, hapticImpact, hapticError, hapticSuccess, shareScoreboard } from "../lib/telegram";

const GRID = 5;
const MAX_LIVES = 3;

const PLAYER_HEX = ["#39ff14", "#ff2d78", "#ffe600", "#00eaff"];
const PLAYER_LABELS = ["P1", "P2", "P3", "P4"];

type Phase = "menu" | "ready" | "preview" | "playing" | "round_end" | "game_over";

type TurnResult = { hits: number; finished: boolean; timeMs: number };

type PlayerScore = {
  name: string;
  colorIdx: number;
  rounds: TurnResult[];
  total: number;
};

type RoomState = {
  roomId: string;
  phase: Phase;
  round: number;
  hostId: string | null;
  currentTurn: number;
  maze: Maze;
  playerPos: [number, number];
  lives: number;
  hits: number;
  turnStart: number;
  turnPlayerId: string | null;
  players: Array<{
    id: string;
    name: string;
    colorIdx: number;
    isHost: boolean;
    connected: boolean;
    score: number;
    ready: boolean;
  }>;
};

export default function Game() {
  const [phase, setPhase] = useState<Phase>("menu");
  const [numPlayers, setNumPlayers] = useState(2);
  const [playerNames, setPlayerNames] = useState(["Player 1", "Player 2", "Player 3", "Player 4"]);
  const [scores, setScores] = useState<PlayerScore[]>([]);
  const [round, setRound] = useState(1);
  const [currentTurn, setCurrentTurn] = useState(0);
  const [maze, setMaze] = useState<Maze>(() => generateMaze(GRID, 1));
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

  const moveBlocked = useRef(false);

  // Keep latest handleMove accessible to keyboard handler without stale closure
  const handleMoveRef = useRef<(dir: "up" | "down" | "left" | "right") => void>(() => {});

  useEffect(() => { initTelegram(); }, []);

  useEffect(() => {
    if (phase === "menu") {
      const tgName = getTelegramUser();
      if (tgName) setPlayerNames(prev => { const u = [...prev]; u[0] = tgName; return u; });
    }
  }, [phase]);

  // Keyboard controls
  useEffect(() => {
    if (phase !== "playing") return;
    const dirMap: Record<string, "up" | "down" | "left" | "right"> = {
      ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right",
      w: "up", s: "down", a: "left", d: "right",
    };
    const handler = (e: KeyboardEvent) => {
      const dir = dirMap[e.key];
      if (dir) { e.preventDefault(); handleMoveRef.current(dir); }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [phase]);

  const endTurn = useCallback((finalHits: number, finished: boolean, timeMs?: number) => {
    const elapsed = timeMs ?? Date.now() - turnStart;
    const result: TurnResult = { hits: finalHits, finished, timeMs: elapsed };

    setScores(prev => {
      const updated = [...prev];
      const p = { ...updated[currentTurn] };
      const roundScore = finished ? Math.max(0, 10 - finalHits * 2) : 0;
      p.rounds = [...p.rounds, result];
      p.total = p.total + roundScore;
      updated[currentTurn] = p;
      return updated;
    });

    const nextTurn = currentTurn + 1;
    if (nextTurn < numPlayers) {
      setCurrentTurn(nextTurn);
      setPhase("ready");
    } else {
      setPhase("round_end");
    }
  }, [turnStart, currentTurn, numPlayers]);

  const handleMove = useCallback((dir: "up" | "down" | "left" | "right") => {
    if (moveBlocked.current) return;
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
      setTimeout(() => { setFlashing(false); setShaking(false); }, 400);
      setTimeout(() => { moveBlocked.current = false; }, 350);

      if (newLives <= 0) {
        setTimeout(() => endTurn(newHits, false), 500);
      }
      return;
    }

    const [nr, nc] = movePlayer(r, c, dir);
    setPlayerPos([nr, nc]);
    hapticImpact("light");

    if (nr === GRID - 1 && nc === GRID - 1) {
      hapticSuccess();
      const elapsed = Date.now() - turnStart;
      setTimeout(() => endTurn(hits, true, elapsed), 350);
    }

    setTimeout(() => { moveBlocked.current = false; }, 120);
  }, [maze, lives, hits, turnStart, playerPos, endTurn]);

  // Keep ref up to date
  useEffect(() => { handleMoveRef.current = handleMove; }, [handleMove]);

  function startGame() {
    const initialized: PlayerScore[] = playerNames.slice(0, numPlayers).map((name, i) => ({
      name, colorIdx: i, rounds: [], total: 0,
    }));
    setScores(initialized);
    setRound(1);
    setCurrentTurn(0);
    setMaze(generateMaze(GRID, 1));
    setPhase("ready");
  }

  function startPlaying() {
    setPlayerPos([0, 0]);
    setLives(MAX_LIVES);
    setHits(0);
    moveBlocked.current = false;
    setTurnStart(Date.now());
    setPhase("playing");
  }

  function nextRound() {
    const newRound = round + 1;
    setRound(newRound);
    setCurrentTurn(0);
    setMaze(generateMaze(GRID, newRound));
    setPhase("ready");
  }

  function formatTime(ms: number) {
    const s = Math.floor(ms / 1000);
    const m = Math.floor(s / 60);
    return m > 0 ? `${m}m ${s % 60}s` : `${s}s`;
  }

  function openShareModal() {
    setShareCaption("");
    setShareStatus("idle");
    setShowShareModal(true);
  }

  async function handleShare() {
    setShareStatus("sending");
    const scoreText = buildShareText();
    const fullText = shareCaption.trim()
      ? `${shareCaption.trim()}\n\n${scoreText}`
      : scoreText;
    const ok = await shareScoreboard(fullText);
    setShareStatus(ok ? "ok" : "err");
    if (ok) setTimeout(() => setShowShareModal(false), 1500);
    setTimeout(() => setShareStatus("idle"), 3000);
  }

  function buildShareText() {
    const lines = [`🎮 Invisible Maze — Round ${round} Results`];
    [...scores].sort((a, b) => b.total - a.total).forEach((p, i) => {
      const medal = ["🥇","🥈","🥉","4️⃣"][i];
      lines.push(`${medal} ${p.name}: ${p.total} pts`);
    });
    lines.push(`\ndev by Maji · @dFredrinn`);
    return lines.join("\n");
  }

  // ── MENU ──────────────────────────────────────────────────────────────
  if (phase === "menu") {
    return (
      <div className="scanlines min-h-screen flex flex-col items-center justify-center bg-[#05050f] px-4 gap-6">
        <div className="text-center">
          <div className="text-xs tracking-[0.3em] text-[#00eaff] mb-1 opacity-70">TELEGRAM MINI APP</div>
          <h1 className="text-4xl font-black tracking-wider neon-text-cyan mb-1">INVISIBLE</h1>
          <h1 className="text-4xl font-black tracking-wider" style={{ color: "#bf5fff", textShadow: "0 0 10px #bf5fff" }}>MAZE</h1>
          <p className="text-xs mt-2 text-[#00eaff] opacity-50 tracking-widest">MEMORIZE. NAVIGATE. SURVIVE.</p>
          <p className="text-[10px] mt-3 opacity-30 tracking-widest" style={{ color: "#bf5fff" }}>dev by Maji · @dFredrinn</p>
        </div>

        <div className="w-full max-w-sm neon-border-cyan rounded p-4 bg-[#080810]">
          <div className="text-[#00eaff] text-xs tracking-widest mb-3 opacity-70">SELECT PLAYERS</div>
          <div className="grid grid-cols-4 gap-2 mb-5">
            {[1, 2, 3, 4].map(n => (
              <button key={n} className={`btn-neon py-3 text-lg font-bold ${numPlayers === n ? "green" : ""}`} onClick={() => setNumPlayers(n)}>
                {n}
              </button>
            ))}
          </div>
          <div className="text-[#00eaff] text-xs tracking-widest mb-3 opacity-70">PLAYER NAMES</div>
          <div className="flex flex-col gap-2">
            {Array.from({ length: numPlayers }, (_, i) => (
              <div key={i} className="flex items-center gap-2">
                <span className="text-xs font-bold w-6" style={{ color: PLAYER_HEX[i] }}>{PLAYER_LABELS[i]}</span>
                <input
                  className="flex-1 bg-[#0d0d1f] border border-[rgba(0,234,255,0.25)] text-[#e0eaff] px-3 py-1.5 text-sm rounded focus:outline-none focus:border-[#00eaff]"
                  style={{ fontFamily: "monospace" }}
                  value={playerNames[i]}
                  onChange={e => { const u = [...playerNames]; u[i] = e.target.value || `Player ${i + 1}`; setPlayerNames(u); }}
                  maxLength={12}
                />
              </div>
            ))}
          </div>
        </div>

        <button className="btn-neon green text-lg px-8 py-3 font-bold tracking-widest" onClick={startGame}>
          START GAME
        </button>
        <p className="text-xs text-center opacity-30 text-[#00eaff]">Turn-based • Take turns without peeking!</p>
      </div>
    );
  }

  // ── READY ─────────────────────────────────────────────────────────────
  if (phase === "ready") {
    const p = scores[currentTurn];
    const hex = PLAYER_HEX[p.colorIdx];
    return (
      <div className="scanlines min-h-screen flex flex-col items-center justify-center bg-[#05050f] gap-6 px-4">
        <div className="text-center">
          <div className="text-sm tracking-widest opacity-50 mb-3" style={{ color: hex }}>ROUND {round}</div>
          <div className="text-2xl font-black tracking-wider mb-1" style={{ color: hex, textShadow: `0 0 12px ${hex}` }}>
            {p.name.toUpperCase()}
          </div>
          <div className="text-sm tracking-widest opacity-60" style={{ color: hex }}>IT'S YOUR TURN</div>
        </div>
        <div className="w-20 h-20 rounded-full flex items-center justify-center text-3xl font-black border-2"
          style={{ background: `${hex}22`, borderColor: hex, boxShadow: `0 0 20px ${hex}` }}>
          {p.colorIdx + 1}
        </div>
        <div className="text-center text-xs opacity-40 text-[#aaa] max-w-xs">
          Pass the device to <span style={{ color: hex }}>{p.name}</span>. Previous player, look away!
        </div>
        <button
          className="btn-neon text-base px-10 py-3 font-bold tracking-widest"
          style={{ borderColor: hex, color: hex, textShadow: `0 0 6px ${hex}`, boxShadow: `0 0 10px ${hex}44` }}
          onClick={() => setPhase("preview")}
        >
          READY!
        </button>
        <div className="text-xs opacity-20 text-[#00eaff]">
          {numPlayers > 1 ? `Turn ${currentTurn + 1} of ${numPlayers}` : "Single Player"}
        </div>
      </div>
    );
  }

  // ── PREVIEW / PLAYING ─────────────────────────────────────────────────
  if (phase === "preview" || phase === "playing") {
    const p = scores[currentTurn];
    const hex = PLAYER_HEX[p.colorIdx];
    const isPreview = phase === "preview";
    const [pr, pc] = playerPos;

    return (
      <div
        className={`scanlines min-h-screen flex flex-col items-center justify-between bg-[#05050f] py-3 px-2 ${shaking ? "shake" : ""} ${flashing ? "screen-flash" : ""}`}
      >
        {/* Header */}
        <div className="flex items-center justify-between w-full max-w-sm px-2">
          <div>
            <div className="text-xs opacity-50" style={{ color: hex }}>ROUND {round}</div>
            <div className="text-sm font-bold" style={{ color: hex }}>{p.name}</div>
          </div>
          <div className="text-center">
            {isPreview
              ? <div className="text-xs tracking-widest font-bold" style={{ color: hex }}>MEMORIZE!</div>
              : <div className="text-xs tracking-widest opacity-60 text-[#aaa]">NAVIGATE!</div>}
          </div>
          <div className="flex gap-1">
            {Array.from({ length: MAX_LIVES }, (_, i) => (
              <span key={i} className={`text-lg ${i < lives ? "life-full" : "life-empty"}`}>♥</span>
            ))}
          </div>
        </div>

        {/* Maze */}
        <div className="flex flex-col items-center justify-center flex-1 w-full">
          {isPreview && (
            <div className="text-xs text-[#00eaff] opacity-60 mb-2 tracking-widest">
              WALLS VISIBLE — START WHEN READY
            </div>
          )}

          {/* Wrapper: relative container so overlays work */}
          <div style={{ position: "relative", width: "min(92vw, 340px)", height: "min(92vw, 340px)" }}>

            {/* Maze cells grid */}
            <div
              className="maze-grid"
              style={{
                position: "absolute",
                inset: 0,
                display: "grid",
                gridTemplateColumns: `repeat(${GRID}, 1fr)`,
                gridTemplateRows: `repeat(${GRID}, 1fr)`,
              }}
            >
              {maze.map((row, r) =>
                row.map((cell, c) => {
                  const isSplat = splatCell !== null && splatCell[0] === r && splatCell[1] === c;
                  const classes = [
                    "maze-cell",
                    isPreview ? (cell.top    ? "wall-top"    : "") : "",
                    isPreview ? (cell.right  ? "wall-right"  : "") : "",
                    isPreview ? (cell.bottom ? "wall-bottom" : "") : "",
                    isPreview ? (cell.left   ? "wall-left"   : "") : "",
                    isPreview ? "preview" : "invisible",
                    isSplat   ? "splat"   : "",
                  ].filter(Boolean).join(" ");
                  return <div key={`${r}-${c}`} className={classes} />;
                })
              )}
            </div>

            {/* Finish star overlay — visible only in playing phase */}
            {!isPreview && (
              <div
                style={{
                  position: "absolute",
                  left: `${((GRID - 1) / GRID) * 100}%`,
                  top: `${((GRID - 1) / GRID) * 100}%`,
                  width: `${100 / GRID}%`,
                  height: `${100 / GRID}%`,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  zIndex: 5,
                  pointerEvents: "none",
                  fontSize: "1.4rem",
                  color: "#ffe600",
                  textShadow: "0 0 12px #ffe600, 0 0 24px #ffe600",
                  animation: "finish-pulse 0.8s ease-in-out infinite",
                }}
              >★</div>
            )}

            {/* Player overlay — always on top */}
            <div
              style={{
                position: "absolute",
                left: `${(pc / GRID) * 100}%`,
                top: `${(pr / GRID) * 100}%`,
                width: `${100 / GRID}%`,
                height: `${100 / GRID}%`,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                zIndex: 10,
                pointerEvents: "none",
                transition: "left 0.1s ease, top 0.1s ease",
              }}
            >
              <div
                style={{
                  width: "60%",
                  height: "60%",
                  borderRadius: "50%",
                  background: hex,
                  boxShadow: `0 0 14px 4px ${hex}, 0 0 4px 1px ${hex}`,
                }}
              />
            </div>

          </div>

          {isPreview && (
            <button className="btn-neon green mt-4 text-sm px-8 py-2.5 font-bold tracking-wider" onClick={startPlaying}>
              ▶ START
            </button>
          )}
        </div>

        {/* D-Pad */}
        {!isPreview && (
          <div className="flex flex-col items-center gap-1 pb-2">
            <button
              className={`dpad-btn ${pressedDir === "up" ? "pressed" : ""}`}
              onPointerDown={() => { setPressedDir("up"); handleMove("up"); }}
              onPointerUp={() => setPressedDir(null)}
              onPointerLeave={() => setPressedDir(null)}
            >▲</button>
            <div className="flex gap-1">
              <button
                className={`dpad-btn ${pressedDir === "left" ? "pressed" : ""}`}
                onPointerDown={() => { setPressedDir("left"); handleMove("left"); }}
                onPointerUp={() => setPressedDir(null)}
                onPointerLeave={() => setPressedDir(null)}
              >◀</button>
              <div className="w-[60px] h-[60px] flex items-center justify-center">
                <div className="w-3 h-3 rounded-full bg-[#00eaff] opacity-20" />
              </div>
              <button
                className={`dpad-btn ${pressedDir === "right" ? "pressed" : ""}`}
                onPointerDown={() => { setPressedDir("right"); handleMove("right"); }}
                onPointerUp={() => setPressedDir(null)}
                onPointerLeave={() => setPressedDir(null)}
              >▶</button>
            </div>
            <button
              className={`dpad-btn ${pressedDir === "down" ? "pressed" : ""}`}
              onPointerDown={() => { setPressedDir("down"); handleMove("down"); }}
              onPointerUp={() => setPressedDir(null)}
              onPointerLeave={() => setPressedDir(null)}
            >▼</button>
            <div className="text-[10px] tracking-widest opacity-20 text-[#00eaff] mt-1">OR USE KEYBOARD ARROWS</div>
          </div>
        )}
      </div>
    );
  }

  // ── ROUND END ─────────────────────────────────────────────────────────
  if (phase === "round_end") {
    const sorted = [...scores].sort((a, b) => {
      const ar = a.rounds[a.rounds.length - 1];
      const br = b.rounds[b.rounds.length - 1];
      const af = ar?.finished ? 1 : 0;
      const bf = br?.finished ? 1 : 0;
      if (af !== bf) return bf - af;
      if ((ar?.hits ?? 99) !== (br?.hits ?? 99)) return (ar?.hits ?? 99) - (br?.hits ?? 99);
      return (ar?.timeMs ?? 9999999) - (br?.timeMs ?? 9999999);
    });

    const ShareModal = () => (
      <div
        style={{ position: "fixed", inset: 0, zIndex: 100, background: "rgba(0,0,0,0.85)", display: "flex", alignItems: "center", justifyContent: "center", padding: "1.5rem" }}
        onClick={(e) => { if (e.target === e.currentTarget) setShowShareModal(false); }}
      >
        <div className="neon-border-cyan rounded-lg bg-[#08080f] p-5 w-full max-w-sm flex flex-col gap-4">
          <div className="text-[#00eaff] text-xs tracking-widest opacity-70">POST KE CHANNEL</div>

          <div>
            <div className="text-[10px] text-[#aaa] opacity-60 mb-1.5 tracking-wide">CAPTION (opsional)</div>
            <textarea
              className="w-full bg-[#0d0d1f] border border-[rgba(0,234,255,0.3)] text-[#e0eaff] px-3 py-2 text-sm rounded resize-none focus:outline-none focus:border-[#00eaff]"
              style={{ fontFamily: "monospace", minHeight: "72px" }}
              placeholder="Tulis caption custom di sini..."
              value={shareCaption}
              onChange={e => setShareCaption(e.target.value)}
              maxLength={200}
              autoFocus
            />
          </div>

          <div className="bg-[#0a0a18] border border-[rgba(0,234,255,0.1)] rounded p-3 text-[11px] text-[#888] leading-relaxed" style={{ fontFamily: "monospace", whiteSpace: "pre-wrap" }}>
            {shareCaption.trim() ? `${shareCaption.trim()}\n\n` : ""}{buildShareText()}
          </div>

          <div className="flex gap-2">
            <button className="btn-neon flex-1 py-2.5 text-sm" onClick={() => setShowShareModal(false)}>BATAL</button>
            <button
              className={`btn-neon green flex-1 py-2.5 text-sm font-bold ${shareStatus === "sending" ? "disabled" : ""}`}
              onClick={handleShare}
            >
              {shareStatus === "sending" ? "KIRIM..." : shareStatus === "ok" ? "✓ TERKIRIM!" : shareStatus === "err" ? "✗ GAGAL" : "KIRIM"}
            </button>
          </div>
        </div>
      </div>
    );

    return (
      <>
      <div className="scanlines min-h-screen flex flex-col items-center justify-center bg-[#05050f] px-4 gap-5">
        <div className="text-center">
          <div className="text-xs tracking-widest opacity-50 text-[#00eaff] mb-1">ROUND {round} COMPLETE</div>
          <h2 className="text-3xl font-black neon-text-cyan">SCOREBOARD</h2>
        </div>

        <div className="w-full max-w-sm neon-border-cyan rounded p-4 bg-[#080810]">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-[10px] tracking-widest opacity-40 text-[#00eaff]">
                <td className="pb-2">#</td>
                <td className="pb-2">PLAYER</td>
                <td className="pb-2 text-center">HITS</td>
                <td className="pb-2 text-center">TIME</td>
                <td className="pb-2 text-right">PTS</td>
              </tr>
            </thead>
            <tbody>
              {sorted.map((s, rank) => {
                const last = s.rounds[s.rounds.length - 1];
                const hex = PLAYER_HEX[s.colorIdx];
                return (
                  <tr key={s.name}>
                    <td className="py-1.5 opacity-60">{rank + 1}</td>
                    <td className="py-1.5 font-bold" style={{ color: hex }}>{s.name}</td>
                    <td className="py-1.5 text-center opacity-80">
                      {last?.finished
                        ? <span style={{ color: "#ff2d78" }}>{last.hits > 0 ? "💥".repeat(Math.min(last.hits, 5)) : "—"}</span>
                        : <span className="opacity-40">☠</span>}
                    </td>
                    <td className="py-1.5 text-center opacity-60 text-xs">
                      {last?.finished ? formatTime(last.timeMs) : "—"}
                    </td>
                    <td className="py-1.5 text-right font-bold" style={{ color: hex }}>{s.total}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <div className="text-xs text-center opacity-30 text-[#aaa]">10 pts finish · −2 pts per wall hit</div>
        <div className="text-[10px] opacity-20 tracking-widest" style={{ color: "#bf5fff" }}>dev by Maji · @dFredrinn</div>

        <div className="flex gap-3 flex-wrap justify-center">
          <button className="btn-neon green px-6 py-2.5 text-sm font-bold" onClick={nextRound}>NEXT ROUND →</button>
          <button className="btn-neon pink px-6 py-2.5 text-sm" onClick={openShareModal}>POST KE CHANNEL</button>
          <button className="btn-neon px-4 py-2.5 text-sm" onClick={() => setPhase("game_over")}>END</button>
        </div>
      </div>
      {showShareModal && <ShareModal />}
    </>
    );
  }

  // ── GAME OVER ─────────────────────────────────────────────────────────
  if (phase === "game_over") {
    const sorted = [...scores].sort((a, b) => b.total - a.total);
    const winner = sorted[0];
    const winnerHex = PLAYER_HEX[winner.colorIdx];

    const ShareModal = () => (
      <div
        style={{ position: "fixed", inset: 0, zIndex: 100, background: "rgba(0,0,0,0.85)", display: "flex", alignItems: "center", justifyContent: "center", padding: "1.5rem" }}
        onClick={(e) => { if (e.target === e.currentTarget) setShowShareModal(false); }}
      >
        <div className="neon-border-cyan rounded-lg bg-[#08080f] p-5 w-full max-w-sm flex flex-col gap-4">
          <div className="text-[#00eaff] text-xs tracking-widest opacity-70">POST KE CHANNEL</div>
          <div>
            <div className="text-[10px] text-[#aaa] opacity-60 mb-1.5 tracking-wide">CAPTION (opsional)</div>
            <textarea
              className="w-full bg-[#0d0d1f] border border-[rgba(0,234,255,0.3)] text-[#e0eaff] px-3 py-2 text-sm rounded resize-none focus:outline-none focus:border-[#00eaff]"
              style={{ fontFamily: "monospace", minHeight: "72px" }}
              placeholder="Tulis caption custom di sini..."
              value={shareCaption}
              onChange={e => setShareCaption(e.target.value)}
              maxLength={200}
              autoFocus
            />
          </div>
          <div className="bg-[#0a0a18] border border-[rgba(0,234,255,0.1)] rounded p-3 text-[11px] text-[#888] leading-relaxed" style={{ fontFamily: "monospace", whiteSpace: "pre-wrap" }}>
            {shareCaption.trim() ? `${shareCaption.trim()}\n\n` : ""}{buildShareText()}
          </div>
          <div className="flex gap-2">
            <button className="btn-neon flex-1 py-2.5 text-sm" onClick={() => setShowShareModal(false)}>BATAL</button>
            <button
              className={`btn-neon green flex-1 py-2.5 text-sm font-bold ${shareStatus === "sending" ? "disabled" : ""}`}
              onClick={handleShare}
            >
              {shareStatus === "sending" ? "KIRIM..." : shareStatus === "ok" ? "✓ TERKIRIM!" : shareStatus === "err" ? "✗ GAGAL" : "KIRIM"}
            </button>
          </div>
        </div>
      </div>
    );

    return (
      <>
      <div className="scanlines min-h-screen flex flex-col items-center justify-center bg-[#05050f] px-4 gap-6">
        <div className="text-center">
          <div className="text-xs tracking-widest opacity-40 text-[#00eaff] mb-2">GAME OVER</div>
          <div className="text-2xl font-black mb-1" style={{ color: winnerHex, textShadow: `0 0 16px ${winnerHex}` }}>
            🏆 {winner.name}
          </div>
          <div className="text-xs opacity-50" style={{ color: winnerHex }}>WINS THE MAZE!</div>
          <div className="text-[10px] mt-2 opacity-20 tracking-widest" style={{ color: "#bf5fff" }}>dev by Maji · @dFredrinn</div>
        </div>

        <div className="w-full max-w-sm neon-border-cyan rounded p-4 bg-[#080810]">
          <div className="text-[10px] tracking-widest opacity-40 text-[#00eaff] mb-3">FINAL STANDINGS</div>
          {sorted.map((s, rank) => {
            const hex = PLAYER_HEX[s.colorIdx];
            return (
              <div key={s.name} className="flex items-center justify-between py-2 border-b border-[rgba(0,234,255,0.08)] last:border-0">
                <div className="flex items-center gap-3">
                  <span className="text-lg w-6 text-center opacity-60">{["🥇","🥈","🥉","4️⃣"][rank]}</span>
                  <span className="font-bold text-sm" style={{ color: hex }}>{s.name}</span>
                </div>
                <div className="text-right">
                  <div className="font-black text-lg" style={{ color: hex }}>{s.total}</div>
                  <div className="text-[10px] opacity-40">pts</div>
                </div>
              </div>
            );
          })}
        </div>

        <div className="flex gap-3 flex-wrap justify-center">
          <button className="btn-neon green px-6 py-2.5 text-sm font-bold" onClick={() => setPhase("menu")}>PLAY AGAIN</button>
          <button className="btn-neon pink px-6 py-2.5 text-sm" onClick={openShareModal}>POST KE CHANNEL</button>
        </div>
      </div>
      {showShareModal && <ShareModal />}
      </>
    );
  }

  return null;
}
