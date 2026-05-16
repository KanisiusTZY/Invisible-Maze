export type Cell = {
  top: boolean;
  right: boolean;
  bottom: boolean;
  left: boolean;
};

export type Maze = Cell[][];

function shuffle<T>(arr: T[]): T[] {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

export function generateMaze(size: number = 5, round: number = 1): Maze {
  const grid: Maze = Array.from({ length: size }, () =>
    Array.from({ length: size }, () => ({
      top: true,
      right: true,
      bottom: true,
      left: true,
    }))
  );

  const visited: boolean[][] = Array.from({ length: size }, () =>
    Array(size).fill(false)
  );

  function dfs(r: number, c: number) {
    visited[r][c] = true;
    const dirs = shuffle([
      { dr: -1, dc: 0, wall: "top" as const, opp: "bottom" as const },
      { dr: 1, dc: 0, wall: "bottom" as const, opp: "top" as const },
      { dr: 0, dc: -1, wall: "left" as const, opp: "right" as const },
      { dr: 0, dc: 1, wall: "right" as const, opp: "left" as const },
    ]);
    for (const { dr, dc, wall, opp } of dirs) {
      const nr = r + dr;
      const nc = c + dc;
      if (nr >= 0 && nr < size && nc >= 0 && nc < size && !visited[nr][nc]) {
        grid[r][c][wall] = false;
        grid[nr][nc][opp] = false;
        dfs(nr, nc);
      }
    }
  }

  dfs(0, 0);

  const extraWalls = Math.min(round - 1, 6);
  for (let i = 0; i < extraWalls; i++) {
    const r = Math.floor(Math.random() * size);
    const c = Math.floor(Math.random() * size);
    const dirs = (["top", "right", "bottom", "left"] as const).filter(
      (d) => !grid[r][c][d]
    );
    if (dirs.length > 0) {
      const dir = dirs[Math.floor(Math.random() * dirs.length)];
      const opp: Record<string, "top" | "right" | "bottom" | "left"> = {
        top: "bottom",
        bottom: "top",
        left: "right",
        right: "left",
      };
      const { dr, dc } = { top: [-1, 0], bottom: [1, 0], left: [0, -1], right: [0, 1] }[dir] as {
        dr?: number;
        dc?: number;
      } & { dr: number; dc: number };
      const nr = r + dr;
      const nc = c + dc;
      if (nr >= 0 && nr < size && nc >= 0 && nc < size) {
        grid[r][c][dir] = true;
        grid[nr][nc][opp[dir]] = true;
      }
    }
  }

  return grid;
}

export function canMove(
  maze: Maze,
  r: number,
  c: number,
  dir: "up" | "down" | "left" | "right"
): boolean {
  if (dir === "up") return !maze[r][c].top;
  if (dir === "down") return !maze[r][c].bottom;
  if (dir === "left") return !maze[r][c].left;
  if (dir === "right") return !maze[r][c].right;
  return false;
}

export function movePlayer(
  r: number,
  c: number,
  dir: "up" | "down" | "left" | "right"
): [number, number] {
  if (dir === "up") return [r - 1, c];
  if (dir === "down") return [r + 1, c];
  if (dir === "left") return [r, c - 1];
  if (dir === "right") return [r, c + 1];
  return [r, c];
}
