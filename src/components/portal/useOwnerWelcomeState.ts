import { useEffect, useState } from "react";

const WELCOME_FLAG_KEY = "stayo-owner-welcome-seen";

export function useOwnerWelcomeState() {
  const [showWelcome, setShowWelcome] = useState(false);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      const seen = window.localStorage.getItem(WELCOME_FLAG_KEY);
      setShowWelcome(seen !== "true");
    } catch {
      setShowWelcome(true);
    }
    setReady(true);
  }, []);

  const dismiss = () => {
    if (typeof window === "undefined") return;
    try {
      window.localStorage.setItem(WELCOME_FLAG_KEY, "true");
    } catch {
      // ignore
    }
    setShowWelcome(false);
  };

  return { showWelcome, ready, dismiss };
}
