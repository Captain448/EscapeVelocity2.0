"use client";

import { useEffect, useState } from "react";
import {
  applyThemeChoice,
  getSavedThemeChoice,
  type ThemeChoice,
} from "@/components/ThemeProvider";
import { getUserPreferences, updateUserPreferences } from "@/lib/api/meetings";
import { getStoredAnonSession, getStoredAuth } from "@/lib/auth/session";

export default function SettingsPage() {
  const [defaultLanguage, setDefaultLanguage] = useState("en");
  const [translationEnabled, setTranslationEnabled] = useState(false);
  const [translationTargetLanguage, setTranslationTargetLanguage] = useState("es");
  const [theme, setTheme] = useState<ThemeChoice>("system");
  const [retentionDays, setRetentionDays] = useState(90);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sessionSummary, setSessionSummary] = useState<string>("");

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setTheme(getSavedThemeChoice());
      const auth = getStoredAuth();
      const anon = getStoredAnonSession();
      if (auth) {
        setSessionSummary(`Authenticated as ${auth.user.email}`);
      } else if (anon) {
        setSessionSummary(
          `Anonymous Quick Mode (expires ${new Date(anon.session.expiresAt).toLocaleDateString()}, ${anon.session.retentionDays}-day retention)`
        );
      } else {
        setSessionSummary("Local session (backend offline or initializing)");
      }
    }, 0);

    void getUserPreferences()
      .then((res) => {
        if (res.preferences) {
          setDefaultLanguage(res.preferences.default_language);
          setTranslationEnabled(res.preferences.translation_enabled);
          if (res.preferences.translation_target_language) {
            setTranslationTargetLanguage(res.preferences.translation_target_language);
          }
          setRetentionDays(res.preferences.retention_days);
        }
      })
      .catch(() => {});

    return () => window.clearTimeout(timer);
  }, []);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavedMsg(null);
    setError(null);
    applyThemeChoice(theme);
    try {
      await updateUserPreferences({
        defaultLanguage,
        translationEnabled,
        translationTargetLanguage: translationEnabled ? translationTargetLanguage : null,
        theme,
        retentionDays,
      });
      setSavedMsg("Settings saved to VOXORA backend.");
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Theme updated locally; backend preferences could not be saved.",
      );
    }
  };

  return (
    <div className="mx-auto max-w-3xl px-4 py-8 sm:px-6">
      <h1 className="text-2xl font-bold text-slate-900 dark:text-zinc-50">
        VOXORA Settings &amp; Privacy
      </h1>
      <p className="mt-1 text-sm text-slate-500 dark:text-zinc-400">
        Configure transcription defaults, live translation, theme, and data retention policy.
      </p>

      <div className="mt-5 rounded-2xl border border-slate-200 bg-white p-5 text-xs text-slate-600 dark:border-zinc-800 dark:bg-zinc-900/40 dark:text-zinc-300">
        <strong>Session Status:</strong> {sessionSummary}
      </div>

      <form
        onSubmit={handleSave}
        className="mt-6 space-y-5 rounded-2xl border border-slate-200 bg-white p-6 dark:border-zinc-800 dark:bg-zinc-900/40"
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block text-sm font-medium text-slate-700 dark:text-zinc-300">
            Default Transcription Language
            <select
              value={defaultLanguage}
              onChange={(e) => setDefaultLanguage(e.target.value)}
              className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-950"
            >
              <option value="en">English (en)</option>
              <option value="es">Spanish (es)</option>
              <option value="fr">French (fr)</option>
              <option value="de">German (de)</option>
              <option value="hi">Hindi (hi)</option>
              <option value="ja">Japanese (ja)</option>
              <option value="auto">Auto-detect</option>
            </select>
          </label>

          <label className="block text-sm font-medium text-slate-700 dark:text-zinc-300">
            Theme
            <select
              value={theme}
              onChange={(e) => setTheme(e.target.value as ThemeChoice)}
              className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-950"
            >
              <option value="system">System Default</option>
              <option value="light">Light</option>
              <option value="dark">Dark</option>
            </select>
          </label>
        </div>

        <div className="space-y-3 rounded-xl border border-slate-200 p-4 dark:border-zinc-800">
          <label className="flex items-center gap-2 text-sm font-medium text-slate-800 dark:text-zinc-200">
            <input
              type="checkbox"
              checked={translationEnabled}
              onChange={(e) => setTranslationEnabled(e.target.checked)}
            />
            <span>Enable Live Translation alongside original transcript</span>
          </label>
          {translationEnabled && (
            <label className="block text-xs font-medium text-slate-600 dark:text-zinc-400">
              Target Translation Language
              <select
                value={translationTargetLanguage}
                onChange={(e) => setTranslationTargetLanguage(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-950"
              >
                <option value="es">Spanish</option>
                <option value="fr">French</option>
                <option value="de">German</option>
                <option value="hi">Hindi</option>
                <option value="ja">Japanese</option>
                <option value="en">English</option>
              </select>
            </label>
          )}
        </div>

        <label className="block text-sm font-medium text-slate-700 dark:text-zinc-300">
          Data Retention Policy (days)
          <input
            type="number"
            min={1}
            max={365}
            value={retentionDays}
            onChange={(e) => setRetentionDays(Number(e.target.value) || 90)}
            className="mt-1.5 w-36 rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-950"
          />
        </label>

        {savedMsg && (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-200">
            {savedMsg}
          </div>
        )}
        {error && (
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-200">
            {error}
          </div>
        )}

        <button
          type="submit"
          className="rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-indigo-500"
        >
          Save Preferences
        </button>
      </form>
    </div>
  );
}
