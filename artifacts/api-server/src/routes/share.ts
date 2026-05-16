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
    const miniAppUrl = process.env["TELEGRAM_MINIAPP_URL"] ?? "";

    const body: Record<string, unknown> = {
      chat_id: channel,
      text,
      parse_mode: "HTML",
    };

    if (miniAppUrl) {
      body.reply_markup = {
        inline_keyboard: [[
          {
            text: "🎮 Main Sekarang",
            url: miniAppUrl,
          },
        ]],
      };
    }

    const response = await fetch(
      `https://api.telegram.org/bot${token}/sendMessage`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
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
