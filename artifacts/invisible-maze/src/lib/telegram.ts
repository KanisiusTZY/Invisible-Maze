declare global {
  interface Window {
    Telegram?: {
      WebApp: {
        ready: () => void;
        expand: () => void;
        close: () => void;
        sendData: (data: string) => void;
        switchInlineQuery: (query: string, choose_chat_types?: string[]) => void;
        initDataUnsafe: {
          user?: {
            id: number;
            first_name: string;
            last_name?: string;
            username?: string;
          };
        };
        themeParams: Record<string, string>;
        colorScheme: "dark" | "light";
        HapticFeedback: {
          impactOccurred: (style: "light" | "medium" | "heavy") => void;
          notificationOccurred: (type: "error" | "success" | "warning") => void;
        };
        openTelegramLink: (url: string) => void;
        openLink: (url: string) => void;
      };
    };
  }
}

export const tg = () => window.Telegram?.WebApp;

export function initTelegram() {
  try {
    tg()?.ready();
    tg()?.expand();
  } catch {
    // not in Telegram
  }
}

export function getTelegramUser(): string | null {
  try {
    const user = tg()?.initDataUnsafe?.user;
    if (user) return user.first_name + (user.last_name ? " " + user.last_name : "");
  } catch {
    // ignore
  }
  return null;
}

export function hapticImpact(style: "light" | "medium" | "heavy" = "medium") {
  try {
    tg()?.HapticFeedback?.impactOccurred(style);
  } catch {
    // ignore
  }
}

export function hapticError() {
  try {
    tg()?.HapticFeedback?.notificationOccurred("error");
  } catch {
    // ignore
  }
}

export function hapticSuccess() {
  try {
    tg()?.HapticFeedback?.notificationOccurred("success");
  } catch {
    // ignore
  }
}

export function shareScoreboard(text: string) {
  try {
    const webapp = tg();
    if (webapp) {
      webapp.switchInlineQuery(text, ["users", "groups", "channels", "bots"]);
    } else {
      const shareUrl = `https://t.me/share/url?url=${encodeURIComponent("https://t.me")}&text=${encodeURIComponent(text)}`;
      window.open(shareUrl, "_blank");
    }
  } catch {
    try {
      navigator.share?.({ text }).catch(() => {});
    } catch {
      // ignore
    }
  }
}
