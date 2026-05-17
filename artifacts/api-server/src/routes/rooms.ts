import { Router } from "express";
import { getRoomState, joinRoom, setPlayerReady, startRoom, upsertRoom } from "../lib/room-state";

const router = Router();

router.post("/rooms", (req, res) => {
  const { roomId, playerId, name } = req.body as { roomId?: string; playerId?: string; name?: string };
  if (!roomId || !playerId || !name) {
    res.status(400).json({ error: "roomId, playerId, and name are required" });
    return;
  }
  const state = upsertRoom(roomId, playerId, name);
  res.json(state);
});

router.post("/rooms/:roomId/join", (req, res) => {
  const { roomId } = req.params;
  const { playerId, name } = req.body as { playerId?: string; name?: string };
  if (!playerId || !name) {
    res.status(400).json({ error: "playerId and name are required" });
    return;
  }
  const state = joinRoom(roomId, playerId, name);
  if (!state) {
    res.status(404).json({ error: "room not found" });
    return;
  }
  res.json(state);
});

router.post("/rooms/:roomId/ready", (req, res) => {
  const { roomId } = req.params;
  const { playerId, ready } = req.body as { playerId?: string; ready?: boolean };
  if (!playerId || typeof ready !== "boolean") {
    res.status(400).json({ error: "playerId and ready are required" });
    return;
  }
  const state = setPlayerReady(roomId, playerId, ready);
  if (!state) {
    res.status(404).json({ error: "room not found" });
    return;
  }
  res.json(state);
});

router.post("/rooms/:roomId/start", (req, res) => {
  const { roomId } = req.params;
  const state = startRoom(roomId);
  if (!state) {
    res.status(404).json({ error: "room not found" });
    return;
  }
  res.json(state);
});

router.get("/rooms/:roomId", (req, res) => {
  const state = getRoomState(req.params.roomId);
  if (!state) {
    res.status(404).json({ error: "room not found" });
    return;
  }
  res.json(state);
});

export default router;
