import { Router } from "express";
import {
  createOrGetRoom,
  joinRoom,
  startGame,
  beginPlaying,
  processMove,
  nextRound,
  endGame,
  getRoom,
  heartbeat,
} from "../lib/room-state";

const router = Router();

router.post("/rooms", (req, res) => {
  const { roomId, playerId, name } = req.body as { roomId?: string; playerId?: string; name?: string };
  if (!roomId || !playerId || !name) {
    res.status(400).json({ error: "roomId, playerId, and name required" });
    return;
  }
  res.json(createOrGetRoom(roomId, playerId, name));
});

router.post("/rooms/:roomId/join", (req, res) => {
  const { roomId } = req.params;
  const { playerId, name } = req.body as { playerId?: string; name?: string };
  if (!playerId || !name) {
    res.status(400).json({ error: "playerId and name required" });
    return;
  }
  const state = joinRoom(roomId, playerId, name);
  if (!state) { res.status(404).json({ error: "room not found" }); return; }
  res.json(state);
});

router.post("/rooms/:roomId/heartbeat", (req, res) => {
  const { roomId } = req.params;
  const { playerId } = req.body as { playerId?: string };
  if (playerId) heartbeat(roomId, playerId);
  res.json({ ok: true });
});

router.post("/rooms/:roomId/start", (req, res) => {
  const { roomId } = req.params;
  const state = startGame(roomId);
  if (!state) { res.status(404).json({ error: "room not found" }); return; }
  res.json(state);
});

router.post("/rooms/:roomId/play", (req, res) => {
  const { roomId } = req.params;
  const { playerId } = req.body as { playerId?: string };
  if (!playerId) { res.status(400).json({ error: "playerId required" }); return; }
  const state = beginPlaying(roomId, playerId);
  if (!state) { res.status(400).json({ error: "cannot begin playing now" }); return; }
  res.json(state);
});

router.post("/rooms/:roomId/move", (req, res) => {
  const { roomId } = req.params;
  const { playerId, dir } = req.body as { playerId?: string; dir?: string };
  if (!playerId || !dir) { res.status(400).json({ error: "playerId and dir required" }); return; }
  const valid = ["up", "down", "left", "right"];
  if (!valid.includes(dir)) { res.status(400).json({ error: "invalid dir" }); return; }
  const out = processMove(roomId, playerId, dir as "up" | "down" | "left" | "right");
  if (!out) { res.status(404).json({ error: "room not found" }); return; }
  res.json({ state: out.state, result: out.result });
});

router.post("/rooms/:roomId/nextround", (req, res) => {
  const { roomId } = req.params;
  const state = nextRound(roomId);
  if (!state) { res.status(400).json({ error: "not in round_end phase" }); return; }
  res.json(state);
});

router.post("/rooms/:roomId/end", (req, res) => {
  const { roomId } = req.params;
  const state = endGame(roomId);
  if (!state) { res.status(404).json({ error: "room not found" }); return; }
  res.json(state);
});

router.get("/rooms/:roomId", (req, res) => {
  const state = getRoom(req.params.roomId);
  if (!state) { res.status(404).json({ error: "room not found" }); return; }
  res.json(state);
});

export default router;
