"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ShieldCheckIcon } from "@/components/Icons";
import {
  applyThemeChoice,
  getSavedThemeChoice,
  type ThemeChoice,
} from "@/components/ThemeProvider";
import { getStoredAuth, setStoredAuth } from "@/lib/auth/session";

const NAV_LINKS = [
  { href: "/", label: "Dashboard" },
  { href: "/meetings", label: "Meetings" },
  { href: "/memory", label: "Memory" },
  { href: "/tasks", label: "Tasks" },
  { href: "/decisions", label: "Decisions" },
  { href: "/briefs", label: "Briefs" },
  { href: "/extension", label: "Extension" },
  { href: "/settings", label: "Settings" },
];

export function Navbar() {
  const pathname = usePathname();
  const isSharePage = pathname?.startsWith("/share/");
  const [theme, setTheme] = useState<ThemeChoice>("system");
  const [userEmail, setUserEmail] = useState<string | null>(null);

  useEffect(() => {
    const sync = () => {
      setTheme(getSavedThemeChoice());
      setUserEmail(getStoredAuth()?.user?.email ?? null);
    };
    sync();
    window.addEventListener("voxora-auth-changed", sync);
    return () => window.removeEventListener("voxora-auth-changed", sync);
  }, []);

  const cycleTheme = () => {
    const next: ThemeChoice =
      theme === "system" ? "dark" : theme === "dark" ? "light" : "system";
    setTheme(next);
    applyThemeChoice(next);
  };

  return (
    <header className="sticky top-0 z-30 border-b border-slate-200/80 bg-white/90 backdrop-blur-md dark:border-zinc-800/90 dark:bg-zinc-950/90">
      <div className="mx-auto flex h-15 max-w-7xl items-center justify-between gap-4 px-4 sm:px-6">
        <div className="flex items-center gap-5 overflow-x-auto">
          <Link
            href="/"
            className="flex shrink-0 items-center gap-2.5 text-base font-bold tracking-tight text-slate-900 dark:text-zinc-50"
          >
            <span className="inline-flex h-8 w-8 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-600 to-violet-600 text-xs font-extrabold text-white shadow-sm shadow-indigo-500/25">
              V
            </span>
            <span className="flex items-baseline gap-1.5">
              <span>VOXORA</span>
              <span className="hidden text-[11px] font-medium text-slate-400 xl:inline dark:text-zinc-500">
                Meeting Intelligence
              </span>
            </span>
          </Link>

          {!isSharePage && (
            <nav aria-label="Primary navigation" className="flex items-center gap-1 text-xs sm:text-sm">
              {NAV_LINKS.map((item) => {
                const active =
                  item.href === "/"
                    ? pathname === "/"
                    : pathname?.startsWith(item.href);
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    className={`shrink-0 rounded-lg px-2.5 py-1.5 font-medium transition-colors ${
                      active
                        ? "bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300"
                        : "text-slate-600 hover:bg-slate-100/70 hover:text-slate-900 dark:text-zinc-400 dark:hover:bg-zinc-900 dark:hover:text-zinc-100"
                    }`}
                  >
                    {item.label}
                  </Link>
                );
              })}
            </nav>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-2 text-xs">
          {isSharePage ? (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 font-semibold text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/50 dark:text-emerald-300">
              <ShieldCheckIcon className="h-3.5 w-3.5" />
              Read-only Shared Notes
            </span>
          ) : (
            <>
              <button
                type="button"
                onClick={cycleTheme}
                title="Cycle theme (system / dark / light)"
                className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-medium capitalize text-slate-600 hover:bg-slate-100 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800"
              >
                Theme: {theme}
              </button>

              {userEmail ? (
                <div className="hidden items-center gap-2 sm:flex">
                  <span className="max-w-[140px] truncate rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11px] font-medium text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300">
                    {userEmail}
                  </span>
                  <button
                    type="button"
                    onClick={() => setStoredAuth(null)}
                    className="rounded-lg border border-slate-200 px-2 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-100 dark:border-zinc-800 dark:text-zinc-400"
                  >
                    Sign Out
                  </button>
                </div>
              ) : (
                <div className="flex items-center gap-1.5">
                  <Link
                    href="/login"
                    className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 font-medium text-slate-700 hover:bg-slate-50 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200"
                  >
                    Sign In
                  </Link>
                  <Link
                    href="/register"
                    className="hidden rounded-lg bg-indigo-600 px-2.5 py-1 font-semibold text-white hover:bg-indigo-500 sm:inline-block"
                  >
                    Save Account
                  </Link>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </header>
  );
}
