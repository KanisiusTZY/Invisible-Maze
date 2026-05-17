type Cell = { top: boolean; right: boolean; bottom: boolean; left: boolean };
type Maze = Cell[][];

const GRID = 5;
const MAX_LIVES = 3;

function shuffle<T>(arr: T[]): T[] {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function buildGrid(): Maze {
  return Array.from({ length: GRID }, () =>
    Array.from({ length: GRID }, () => ({ top: true, right: true, bottom: true, left: true }))
  );
}

function genMaze(round: number): Maze {
  const grid = buildGrid();
  const visited: boolean[][] = Array.from({ length: GRID }, () => Array(GRID).fill(false));
  function dfs(r: number, c: number) {
    visited[r][c] = true;
    const dirs = shuffle([
      { dr: -1, dc: 0, wall: "top" as const, opp: "bottom" as const },
      { dr: 1, dc: 0, wall: "bottom" as const, opp: "top" as const },
      { dr: 0, dc: -1, wall: "left" as const, opp: "right" as const },
      { dr: 0, dc: 1, wall: "right" as const, opp: "left" as const },
    ]);
    for (const { dr, dc, wall, opp } of dirs) {
      const nr = r + dr; const nc = c + dc;
      if (nr >= 0 && nr < GRID && nc >= 0 && nc < GRID && !visited[nr][nc]) {
        grid[r][c][wall] = false;
        grid[nr][nc][opp] = false;
        dfs(nr, nc);
      }
    }
  }
  dfs(0, 0);
  const extra = Math.min(round - 1, 6);
  for (let i = 0; i < extra; i++) {
    const r = Math.floor(Math.random() * GRID);
    const c = Math.floor(Math.random() * GRID);
    const dirs = (["top", "right", "bottom", "left"] as const).filter(d => !grid[r][c][d]);
    if (dirs.length > 0) {
      const dir = dirs[Math.floor(Math.random() * dirs.length)];
      const oppMap = { top: "bottom", bottom: "top", left: "right", right: "left" } as const;
      const vecMap: Record<string, [number, number]> = { top: [-1, 0], bottom: [1, 0], left: [0, -1], right: [0, 1] };
      const [dr, dc] = vecMap[dir];
      const nr = r + dr; const nc = c + dc;
      if (nr >= 0 && nr < GRID && nc >= 0 && nc < GRID) {
        grid[r][c][dir] = true;
        grid[nr][nc][oppMap[dir]] = true;
      }
    }
  }
  return grid;
}

function canMove(maze: Maze, r: number, c: number, dir: string): boolean {
  if (dir === "up") return !maze[r][c].top;
  if (dir === "down") return !maze[r][c].bottom;
  if (dir === "left") return !maze[r][c].left;
  if (dir === "right") return !maze[r][c].right;
  return false;
}

function applyMove(r: number, c: number, dir: string): [number, number] {
  if (dir === "up") return [r - 1, c];
  if (dir === "down") return [r + 1, c];
  if (dir === "left") return [r, c - 1];
  if (dir === "right") return [r, c + 1];
  return [r, c];
}

function randomCell(exclude: Set<string>): [number, number] {
  for (let i = 0; i < 50; i++) {
    const cell: [number, number] = [Math.floor(Math.random() * GRID), Math.floor(Math.random() * GRID)];
    if (!exclude.has(`${cell[0]}-${cell[1]}`)) return cell;
  }
  return [0, 0];
}

export type RoomPlayer = {
  id: string;
  name: string;
  colorIdx: number;
  isHost: boolean;
  connected: boolean;
  score: number;
  lastSeen: number;
};

export type MoveResult = "moved" | "wall" | "finished" | "dead" | "not_your_turn" | "wrong_phase";

export type RoomState = {
  roomId: string;
  phase: "lobby" | "preview" | "playing" | "round_end" | "game_over";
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

const rooms = new Map<string, RoomState>();

function stamp(state: RoomState) {
  state.updatedAt = Date.now();
}

export function getRoom(id: string): RoomState | null {
  return rooms.get(id) ?? null;
}

export function createOrGetRoom(roomId: string, hostId: string, hostName: string): RoomState {
  const existing = rooms.get(roomId);
  if (existing) return existing;
  const state: RoomState = {
    roomId,
    phase: "lobby",
    round: 1,
    hostId,
    currentTurn: 0,
    maze: genMaze(1),
    startCell: [0, 0],
    finishCell: [GRID - 1, GRID - 1],
    playerPos: [0, 0],
    lives: MAX_LIVES,
    hits: 0,
    turnStart: 0,
    players: [{
      id: hostId, name: hostName, colorIdx: 0,
      isHost: true, connected: true, score: 0, lastSeen: Date.now(),
    }],
    updatedAt: Date.now(),
  };
  rooms.set(roomId, state);
  return state;
}

export function joinRoom(roomId: string, playerId: string, name: string): RoomState | null {
  const state = rooms.get(roomId);
  if (!state) return null;
  const existing = state.players.find(p => p.id === playerId);
  if (existing) {
    existing.name = name || existing.name;
    existing.connected = true;
    existing.lastSeen = Date.now();
    stamp(state);
    return state;
  }
  if (state.players.length >= 4) return state;
  state.players.push({
    id: playerId,
    name,
    colorIdx: state.players.length,
    isHost: false,
    connected: true,
    score: 0,
    lastSeen: Date.now(),
  });
  stamp(state);
  return state;
}

export function heartbeat(roomId: string, playerId: string): void {
  const state = rooms.get(roomId);
  if (!state) return;
  const p = state.players.find(p => p.id === playerId);
  if (p) p.lastSeen = Date.now();
}

export function startGame(roomId: string): RoomState | null {
  const state = rooms.get(roomId);
  if (!state) return null;
  const maze = genMaze(1);
  const used = new Set<string>();
  const startCell = randomCell(used);
  used.add(`${startCell[0]}-${startCell[1]}`);
  const finishCell = randomCell(used);
  state.phase = "preview";
  state.round = 1;
  state.currentTurn = 0;
  state.maze = maze;
  state.startCell = startCell;
  state.finishCell = finishCell;
  state.playerPos = [...startCell];
  state.lives = MAX_LIVES;
  state.hits = 0;
  state.turnStart = 0;
  state.players.forEach((p, i) => { p.colorIdx = i; p.score = 0; });
  stamp(state);
  return state;
}

export function beginPlaying(roomId: string, playerId: string): RoomState | null {
  const state = rooms.get(roomId);
  if (!state || state.phase !== "preview") return null;
  const activePlayer = state.players[state.currentTurn];
  if (activePlayer?.id !== playerId) return null;
  state.phase = "playing";
  state.turnStart = Date.now();
  stamp(state);
  return state;
}

export function processMove(
  roomId: string,
  playerId: string,
  dir: "up" | "down" | "left" | "right"
): { state: RoomState; result: MoveResult } | null {
  const state = rooms.get(roomId);
  if (!state) return null;
  if (state.phase !== "playing") return { state, result: "wrong_phase" };
  const activePlayer = state.players[state.currentTurn];
  if (activePlayer?.id !== playerId) return { state, result: "not_your_turn" };

  const [r, c] = state.playerPos;

  if (!canMove(state.maze, r, c, dir)) {
    state.lives -= 1;
    state.hits += 1;
    stamp(state);
    if (state.lives <= 0) {
      const score = 0;
      activePlayer.score += score;
      advanceTurn(state);
      return { state, result: "dead" };
    }
    return { state, result: "wall" };
  }

  const [nr, nc] = applyMove(r, c, dir);
  state.playerPos = [nr, nc];
  stamp(state);

  if (nr === state.finishCell[0] && nc === state.finishCell[1]) {
    const score = Math.max(0, 10 - state.hits * 2);
    activePlayer.score += score;
    advanceTurn(state);
    return { state, result: "finished" };
  }

  return { state, result: "moved" };
}

function advanceTurn(state: RoomState) {
  const nextTurn = state.currentTurn + 1;
  if (nextTurn < state.players.length) {
    state.currentTurn = nextTurn;
    state.phase = "preview";
    state.playerPos = [...state.startCell];
    state.lives = MAX_LIVES;
    state.hits = 0;
    state.turnStart = 0;
  } else {
    state.phase = "round_end";
  }
  stamp(state);
}

export function nextRound(roomId: string): RoomState | null {
  const state = rooms.get(roomId);
  if (!state || state.phase !== "round_end") return null;
  const newRound = state.round + 1;
  const maze = genMaze(newRound);
  const used = new Set<string>();
  const startCell = randomCell(used);
  used.add(`${startCell[0]}-${startCell[1]}`);
  const finishCell = randomCell(used);
  state.round = newRound;
  state.currentTurn = 0;
  state.phase = "preview";
  state.maze = maze;
  state.startCell = startCell;
  state.finishCell = finishCell;
  state.playerPos = [...startCell];
  state.lives = MAX_LIVES;
  state.hits = 0;
  state.turnStart = 0;
  stamp(state);
  return state;
}

export function endGame(roomId: string): RoomState | null {
  const state = rooms.get(roomId);
  if (!state) return null;
  state.phase = "game_over";
  stamp(state);
  return state;
}
