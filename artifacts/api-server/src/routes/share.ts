import { Router } from "express";

const router = Router();

router.post("/share", async (req, res) => {
  const { text } = req.body as { text?: string };

  if (!text) {
    res.status(400).json({ error: "text is required" });
    return;
  }

  const token = process.env["TELEGRAM_BOT_TOKEN"];
  const channel = process.env["TELEGRAM_CHANNEL"];

  if (!token || !channel) {
    res.status(500).json({ error: "Telegram not configured" });
    return;
  }

  try {
    const response = await fetch(
      `https://api.telegram.org/bot${token}/sendMessage`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chat_id: channel,
          text,
          parse_mode: "HTML",
        }),
      }
    );

    const data = await response.json() as { ok: boolean; description?: string };

    if (!data.ok) {
      req.log.error({ description: data.description }, "Telegram API error");
      res.status(502).json({ error: data.description });
      return;
    }

    res.json({ ok: true });
  } catch (err) {
    req.log.error({ err }, "Failed to send to Telegram");
    res.status(500).json({ error: "Failed to send message" });
  }
});

export default router;
