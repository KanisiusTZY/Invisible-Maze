import { useState, useEffect, useCallback, useRef } from "react";
import { generateMaze, canMove, movePlayer, type Maze } from "../lib/maze";
import { initTelegram, getTelegramUser, hapticImpact, hapticError, hapticSuccess, shareScoreboard } from "../lib/telegram";

const GRID = 5;
const MAX_LIVES = 3;
const PREVIEW_SECONDS = 5;

const PLAYER_COLORS = ["neon-green", "neon-pink", "neon-yellow", "neon-cyan"] as const;
const PLAYER_HEX = ["#39ff14", "#ff2d78", "#ffe600", "#00eaff"];
const PLAYER_LABELS = ["P1", "P2", "P3", "P4"];

type Phase = "menu" | "ready" | "preview" | "playing" | "round_end" | "game_over";

type PlayerScore = {
  name: string;
  colorIdx: number;
  rounds: { hits: number; finished: boolean; timeMs: number }[];
  total: number;
};

type TurnResult = { hits: number; finished: boolean; timeMs: number };

export default function Game() {
  const [phase, setPhase] = useState<Phase>("menu");
  const [numPlayers, setNumPlayers] = useState(2);
  const [playerNames, setPlayerNames] = useState<string[]>(["Player 1", "Player 2", "Player 3", "Player 4"]);
  const [scores, setScores] = useState<PlayerScore[]>([]);
  const [round, setRound] = useState(1);
  const [currentTurn, setCurrentTurn] = useState(0);
  const [maze, setMaze] = useState<Maze>(() => generateMaze(GRID, 1));
  const [playerPos, setPlayerPos] = useState<[number, number]>([0, 0]);
  const [lives, setLives] = useState(MAX_LIVES);
  const [previewCountdown, setPreviewCountdown] = useState(PREVIEW_SECONDS);
  const [hits, setHits] = useState(0);
  const [turnStart, setTurnStart] = useState(0);
  const [splatCell, setSplatCell] = useState<[number, number] | null>(null);
  const [shaking, setShaking] = useState(false);
  const [flashing, setFlashing] = useState(false);
  const [turnResults, setTurnResults] = useState<TurnResult[]>([]);
  const [pressedDir, setPressedDir] = useState<string | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const moveProcessing = useRef(false);

  useEffect(() => { initTelegram(); }, []);

  // Detect Telegram user on menu
  useEffect(() => {
    if (phase === "menu") {
      const tgName = getTelegramUser();
      if (tgName) {
        setPlayerNames(prev => {
          const updated = [...prev];
          updated[0] = tgName;
          return updated;
        });
      }
    }
  }, [phase]);

  // Preview countdown
  useEffect(() => {
    if (phase !== "preview") return;
    setPreviewCountdown(PREVIEW_SECONDS);
    timerRef.current = setInterval(() => {
      setPreviewCountdown(prev => {
        if (prev <= 1) {
          clearInterval(timerRef.current!);
          startPlaying();
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(timerRef.current!);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase]);

  // Keyboard controls
  useEffect(() => {
    if (phase !== "playing") return;
    const handler = (e: KeyboardEvent) => {
      const dirMap: Record<string, "up" | "down" | "left" | "right"> = {
        ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right",
        w: "up", s: "down", a: "left", d: "right",
      };
      const dir = dirMap[e.key];
      if (dir) { e.preventDefault(); handleMove(dir); }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, playerPos, lives, maze, hits]);

  function startGame() {
    const initialized: PlayerScore[] = playerNames.slice(0, numPlayers).map((name, i) => ({
      name, colorIdx: i, rounds: [], total: 0,
    }));
    setScores(initialized);
    setRound(1);
    setCurrentTurn(0);
    const newMaze = generateMaze(GRID, 1);
    setMaze(newMaze);
    setTurnResults([]);
    setPhase("ready");
  }

  function startPlaying() {
    setPlayerPos([0, 0]);
    setLives(MAX_LIVES);
    setHits(0);
    setTurnStart(Date.now());
    setPhase("playing");
  }

  function beginPreview() {
    setPhase("preview");
  }

  const handleMove = useCallback((dir: "up" | "down" | "left" | "right") => {
    if (moveProcessing.current) return;
    moveProcessing.current = true;

    setPlayerPos(prev => {
      const [r, c] = prev;
      if (!canMove(maze, r, c, dir)) {
        // Hit a wall
        hapticError();
        setSplatCell([r, c]);
        setFlashing(true);
        setShaking(true);
        const newHits = hits + 1;
        const newLives = lives - 1;
        setHits(newHits);
        setLives(newLives);
        setTimeout(() => setSplatCell(null), 400);
        setTimeout(() => setFlashing(false), 300);
        setTimeout(() => setShaking(false), 400);
        if (newLives <= 0) {
          setTimeout(() => endTurn(newHits, false), 500);
        }
        moveProcessing.current = false;
        return prev;
      }

      const [nr, nc] = movePlayer(r, c, dir);
      hapticImpact("light");

      // Check finish
      if (nr === GRID - 1 && nc === GRID - 1) {
        const elapsed = Date.now() - turnStart;
        hapticSuccess();
        setTimeout(() => endTurn(hits, true, elapsed), 300);
      }
      moveProcessing.current = false;
      return [nr, nc];
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [maze, lives, hits, turnStart]);

  function endTurn(finalHits: number, finished: boolean, timeMs?: number) {
    const elapsed = timeMs ?? Date.now() - turnStart;
    const result: TurnResult = { hits: finalHits, finished, timeMs: elapsed };
    const newResults = [...turnResults, result];
    setTurnResults(newResults);

    // Update scores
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
      // Round over
      setPhase("round_end");
    }
  }

  function nextRound() {
    const newRound = round + 1;
    setRound(newRound);
    setCurrentTurn(0);
    setMaze(generateMaze(GRID, newRound));
    setTurnResults([]);
    setPhase("ready");
  }

  function formatTime(ms: number) {
    const s = Math.floor(ms / 1000);
    const m = Math.floor(s / 60);
    return m > 0 ? `${m}m ${s % 60}s` : `${s}s`;
  }

  function buildShareText() {
    const lines = [`🌐 Invisible Maze — Round ${round} Results`];
    const sorted = [...scores].sort((a, b) => b.total - a.total);
    sorted.forEach((p, i) => {
      lines.push(`${i + 1}. ${p.name}: ${p.total} pts`);
    });
    return lines.join("\n");
  }

  // ── RENDER ──────────────────────────────────────────────────────────────

  if (phase === "menu") {
    return (
      <div className="scanlines min-h-screen flex flex-col items-center justify-center bg-[#05050f] px-4 gap-6">
        <div className="text-center">
          <div className="text-xs tracking-[0.3em] text-[#00eaff] mb-1 opacity-70">TELEGRAM MINI APP</div>
          <h1 className="text-4xl font-black tracking-wider neon-text-cyan mb-1">INVISIBLE</h1>
          <h1 className="text-4xl font-black tracking-wider" style={{ color: "#bf5fff", textShadow: "0 0 10px #bf5fff" }}>MAZE</h1>
          <p className="text-xs mt-2 text-[#00eaff] opacity-50 tracking-widest">MEMORIZE. NAVIGATE. SURVIVE.</p>
        </div>

        <div className="w-full max-w-sm neon-border-cyan rounded p-4 bg-[#080810]">
          <div className="text-[#00eaff] text-xs tracking-widest mb-3 opacity-70">SELECT PLAYERS</div>
          <div className="grid grid-cols-4 gap-2 mb-5">
            {[1,2,3,4].map(n => (
              <button
                key={n}
                className={`btn-neon py-3 text-lg font-bold ${numPlayers === n ? "green" : ""}`}
                onClick={() => setNumPlayers(n)}
              >
                {n}
              </button>
            ))}
          </div>

          <div className="text-[#00eaff] text-xs tracking-widest mb-3 opacity-70">PLAYER NAMES</div>
          <div className="flex flex-col gap-2">
            {Array.from({ length: numPlayers }, (_, i) => (
              <div key={i} className="flex items-center gap-2">
                <span className={`text-xs font-bold w-6 player-${i}`} style={{ color: PLAYER_HEX[i] }}>{PLAYER_LABELS[i]}</span>
                <input
                  className="flex-1 bg-[#0d0d1f] border border-[rgba(0,234,255,0.25)] text-[#e0eaff] px-3 py-1.5 text-sm rounded focus:outline-none focus:border-[#00eaff]"
                  style={{ fontFamily: "monospace" }}
                  value={playerNames[i]}
                  onChange={e => {
                    const updated = [...playerNames];
                    updated[i] = e.target.value || `Player ${i+1}`;
                    setPlayerNames(updated);
                  }}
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
        <div
          className="w-20 h-20 rounded-full flex items-center justify-center text-3xl font-black border-2"
          style={{ background: `${hex}22`, borderColor: hex, boxShadow: `0 0 20px ${hex}` }}
        >
          {p.colorIdx + 1}
        </div>
        <div className="text-center text-xs opacity-40 text-[#aaa] max-w-xs">
          Pass the device to <span style={{ color: hex }}>{p.name}</span>. Previous player, look away!
        </div>
        <button
          className="btn-neon text-base px-10 py-3 font-bold tracking-widest"
          style={{ borderColor: hex, color: hex, textShadow: `0 0 6px ${hex}`, boxShadow: `0 0 10px ${hex}44` }}
          onClick={beginPreview}
        >
          READY!
        </button>
        <div className="text-xs opacity-20 text-[#00eaff]">
          {numPlayers > 1 ? `Turn ${currentTurn + 1} of ${numPlayers}` : "Single Player"}
        </div>
      </div>
    );
  }

  if (phase === "preview" || phase === "playing") {
    const p = scores[currentTurn];
    const hex = PLAYER_HEX[p.colorIdx];
    const isPreview = phase === "preview";
    const [pr, pc] = playerPos;

    return (
      <div className={`scanlines min-h-screen flex flex-col items-center justify-between bg-[#05050f] py-3 px-2 ${shaking ? "shake" : ""} ${flashing ? "screen-flash" : ""}`}>
        {/* Header */}
        <div className="flex items-center justify-between w-full max-w-sm px-2">
          <div>
            <div className="text-xs opacity-50" style={{ color: hex }}>ROUND {round}</div>
            <div className="text-sm font-bold" style={{ color: hex }}>{p.name}</div>
          </div>
          <div className="text-center">
            {isPreview ? (
              <div>
                <div className="text-xs tracking-widest opacity-60 text-[#00eaff]">PREVIEW</div>
                <div className="text-2xl font-black neon-text-cyan">{previewCountdown}</div>
              </div>
            ) : (
              <div className="text-xs tracking-widest opacity-60 text-[#aaa]">NAVIGATE!</div>
            )}
          </div>
          <div className="flex gap-1">
            {Array.from({ length: MAX_LIVES }, (_, i) => (
              <span key={i} className={`text-lg ${i < lives ? "life-full" : "life-empty"}`}>♥</span>
            ))}
          </div>
        </div>

        {/* Maze */}
        <div className="flex flex-col items-center justify-center flex-1">
          {isPreview && (
            <div className="text-xs text-[#00eaff] opacity-60 mb-2 tracking-widest">MEMORIZE THE WALLS!</div>
          )}
          <div
            className="maze-grid"
            style={{
              gridTemplateColumns: `repeat(${GRID}, 1fr)`,
              width: "min(90vw, 340px)",
              height: "min(90vw, 340px)",
            }}
          >
            {maze.map((row, r) =>
              row.map((cell, c) => {
                const isPlayer = r === pr && c === pc;
                const isFinish = r === GRID - 1 && c === GRID - 1;
                const isStart = r === 0 && c === 0;
                const isSplat = splatCell?.[0] === r && splatCell?.[1] === c;
                const wallClasses = [
                  cell.top ? "wall-top" : "",
                  cell.right ? "wall-right" : "",
                  cell.bottom ? "wall-bottom" : "",
                  cell.left ? "wall-left" : "",
                ].filter(Boolean).join(" ");

                return (
                  <div
                    key={`${r}-${c}`}
                    className={`maze-cell ${isPreview ? wallClasses + " preview" : "invisible"} ${isSplat ? "splat" : ""}`}
                    style={{ aspectRatio: "1" }}
                  >
                    {isPlayer && !isPreview && (
                      <div
                        className="absolute inset-0 flex items-center justify-center"
                      >
                        <div
                          className={`w-3/5 h-3/5 rounded-full player-bg-${p.colorIdx}`}
                          style={{
                            boxShadow: `0 0 10px 3px ${hex}`,
                            animation: "finish-pulse 0.6s ease-in-out infinite",
                          }}
                        />
                      </div>
                    )}
                    {isPlayer && isPreview && (
                      <div className="absolute inset-0 flex items-center justify-center">
                        <div
                          className={`w-2/5 h-2/5 rounded-full player-bg-${p.colorIdx}`}
                          style={{ boxShadow: `0 0 8px 2px ${hex}` }}
                        />
                      </div>
                    )}
                    {isFinish && !isPreview && (
                      <div className="absolute inset-0 flex items-center justify-center">
                        <div
                          className="finish-pulse text-[#ffe600] font-black text-base"
                          style={{ textShadow: "0 0 10px #ffe600" }}
                        >★</div>
                      </div>
                    )}
                    {isStart && isPreview && !isPlayer && (
                      <div className="absolute inset-0 flex items-center justify-center">
                        <div className="text-[6px] text-[#00eaff] opacity-40 font-bold">S</div>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>

          {isPreview && (
            <button
              className="btn-neon green mt-3 text-sm px-6 py-2"
              onClick={() => {
                clearInterval(timerRef.current!);
                startPlaying();
              }}
            >
              START NOW
            </button>
          )}
        </div>

        {/* D-Pad */}
        {!isPreview && (
          <div className="flex flex-col items-center gap-1 pb-2">
            <div className="flex justify-center">
              <button
                className={`dpad-btn ${pressedDir === "up" ? "pressed" : ""}`}
                onPointerDown={() => { setPressedDir("up"); handleMove("up"); }}
                onPointerUp={() => setPressedDir(null)}
              >▲</button>
            </div>
            <div className="flex gap-1">
              <button
                className={`dpad-btn ${pressedDir === "left" ? "pressed" : ""}`}
                onPointerDown={() => { setPressedDir("left"); handleMove("left"); }}
                onPointerUp={() => setPressedDir(null)}
              >◀</button>
              <div className="w-[60px] h-[60px] flex items-center justify-center">
                <div className="w-3 h-3 rounded-full bg-[#00eaff] opacity-20" />
              </div>
              <button
                className={`dpad-btn ${pressedDir === "right" ? "pressed" : ""}`}
                onPointerDown={() => { setPressedDir("right"); handleMove("right"); }}
                onPointerUp={() => setPressedDir(null)}
              >▶</button>
            </div>
            <div className="flex justify-center">
              <button
                className={`dpad-btn ${pressedDir === "down" ? "pressed" : ""}`}
                onPointerDown={() => { setPressedDir("down"); handleMove("down"); }}
                onPointerUp={() => setPressedDir(null)}
              >▼</button>
            </div>
            <div className="text-[10px] tracking-widest opacity-20 text-[#00eaff] mt-1">SWIPE TO MOVE</div>
          </div>
        )}
      </div>
    );
  }

  if (phase === "round_end") {
    const sorted = scores
      .map((s, i) => ({ ...s, origIdx: i }))
      .sort((a, b) => {
        const ar = a.rounds[a.rounds.length - 1];
        const br = b.rounds[b.rounds.length - 1];
        const af = ar?.finished ? 1 : 0;
        const bf = br?.finished ? 1 : 0;
        if (af !== bf) return bf - af;
        if (ar?.hits !== br?.hits) return (ar?.hits ?? 99) - (br?.hits ?? 99);
        return (ar?.timeMs ?? 9999999) - (br?.timeMs ?? 9999999);
      });

    return (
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
                  <tr key={s.name} className={rank === 0 ? "score-row-1" : rank === 1 ? "score-row-2" : ""}>
                    <td className="py-1.5 opacity-60">{rank + 1}</td>
                    <td className="py-1.5 font-bold" style={{ color: hex }}>{s.name}</td>
                    <td className="py-1.5 text-center opacity-80">
                      {last?.finished ? (
                        <span className="text-[#ff2d78]">{'💥'.repeat(last.hits) || '—'}</span>
                      ) : <span className="opacity-40">☠</span>}
                    </td>
                    <td className="py-1.5 text-center opacity-60 text-xs">
                      {last?.finished ? formatTime(last.timeMs) : "—"}
                    </td>
                    <td className="py-1.5 text-right font-bold">{s.total}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <div className="text-xs text-center opacity-30 text-[#aaa]">
          Scoring: 10 pts for finish − 2 pts per wall hit
        </div>

        <div className="flex gap-3 flex-wrap justify-center">
          <button className="btn-neon green px-6 py-2.5 text-sm font-bold" onClick={nextRound}>
            NEXT ROUND →
          </button>
          <button className="btn-neon pink px-6 py-2.5 text-sm" onClick={() => shareScoreboard(buildShareText())}>
            SHARE
          </button>
          <button className="btn-neon px-4 py-2.5 text-sm" onClick={() => setPhase("game_over")}>
            END GAME
          </button>
        </div>
      </div>
    );
  }

  if (phase === "game_over") {
    const sorted = [...scores].sort((a, b) => b.total - a.total);
    const winner = sorted[0];
    const winnerHex = PLAYER_HEX[winner.colorIdx];

    return (
      <div className="scanlines min-h-screen flex flex-col items-center justify-center bg-[#05050f] px-4 gap-6">
        <div className="text-center">
          <div className="text-xs tracking-widest opacity-40 text-[#00eaff] mb-2">GAME OVER</div>
          <div
            className="text-2xl font-black mb-1"
            style={{ color: winnerHex, textShadow: `0 0 16px ${winnerHex}` }}
          >
            🏆 {winner.name}
          </div>
          <div className="text-xs opacity-50" style={{ color: winnerHex }}>WINS THE MAZE!</div>
        </div>

        <div className="w-full max-w-sm neon-border-cyan rounded p-4 bg-[#080810]">
          <div className="text-[10px] tracking-widest opacity-40 text-[#00eaff] mb-3">FINAL STANDINGS</div>
          {sorted.map((s, rank) => {
            const hex = PLAYER_HEX[s.colorIdx];
            return (
              <div key={s.name} className="flex items-center justify-between py-2 border-b border-[rgba(0,234,255,0.08)] last:border-0">
                <div className="flex items-center gap-3">
                  <span className="text-lg w-6 text-center opacity-40">{["🥇","🥈","🥉","4️⃣"][rank]}</span>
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
          <button className="btn-neon green px-6 py-2.5 text-sm font-bold" onClick={() => setPhase("menu")}>
            PLAY AGAIN
          </button>
          <button className="btn-neon pink px-6 py-2.5 text-sm" onClick={() => shareScoreboard(buildShareText())}>
            SHARE RESULTS
          </button>
        </div>
      </div>
    );
  }

  return null;
}
