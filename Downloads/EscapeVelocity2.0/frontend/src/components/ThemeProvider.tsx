"use client";

import { useEffect } from "react";
import { createAnonymousSession } from "@/lib/api/meetings";
import {
  getStoredAnonSession,
  getStoredAuth,
  setStoredAnonSession,
} from "@/lib/auth/session";

const THEME_KEY = "voxora.theme.v1";

export type ThemeChoice = "light" | "dark" | "system";

export function applyThemeChoice(choice: ThemeChoice): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  root.classList.remove("light", "dark");
  if (choice === "dark") {
    root.classList.add("dark");
  } else if (choice === "light") {
    root.classList.add("light");
  } else if (window.matchMedia?.("(prefers-color-scheme: dark)").matches) {
    root.classList.add("dark");
  }
  window.localStorage.setItem(THEME_KEY, choice);
}

export function getSavedThemeChoice(): ThemeChoice {
  if (typeof window === "undefined") return "system";
  const raw = window.localStorage.getItem(THEME_KEY);
  return raw === "light" || raw === "dark" || raw === "system" ? raw : "system";
}

export function VoxoraClientBootstrap() {
  useEffect(() => {
    applyThemeChoice(getSavedThemeChoice());

    // Ensure Anonymous Quick Mode session exists when unauthenticated
    const auth = getStoredAuth();
    const anon = getStoredAnonSession();
    if (!auth && !anon) {
      void createAnonymousSession()
        .then((res) => setStoredAnonSession(res))
        .catch(() => {
          // Backend might be offline in offline demo mode
        });
    }
  }, []);

  return null;
}
