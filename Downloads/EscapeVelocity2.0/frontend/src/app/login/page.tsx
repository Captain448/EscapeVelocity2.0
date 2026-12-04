"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { loginAccount } from "@/lib/api/meetings";
import {
  getStoredAnonSession,
  setStoredAnonSession,
  setStoredAuth,
} from "@/lib/auth/session";

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const anon = getStoredAnonSession();
      const res = await loginAccount({
        email,
        password,
        anonymousSessionId: anon?.session.sessionId,
      });
      setStoredAuth({ token: res.token, user: res.user });
      if (res.claimedMeetings > 0) {
        setStoredAnonSession(null);
      }
      router.push("/");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Sign in failed.");
      setLoading(false);
    }
  };

  return (
    <div className="mx-auto max-w-md px-4 py-14 sm:px-6">
      <div className="rounded-2xl border border-slate-200 bg-white p-7 shadow-xs dark:border-zinc-800 dark:bg-zinc-900/40">
        <h1 className="text-2xl font-bold text-slate-900 dark:text-zinc-50">
          Sign in to VOXORA
        </h1>
        <p className="mt-1 text-sm text-slate-500 dark:text-zinc-400">
          Access your saved meetings, memory, tasks, and personalized briefs. Any active quick-mode meetings will automatically transfer to your account.
        </p>

        <form onSubmit={handleSubmit} className="mt-6 space-y-4">
          <label className="block text-sm font-medium text-slate-700 dark:text-zinc-300">
            Email
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm outline-none focus:border-indigo-500 dark:border-zinc-700 dark:bg-zinc-950"
            />
          </label>
          <label className="block text-sm font-medium text-slate-700 dark:text-zinc-300">
            Password
            <input
              type="password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm outline-none focus:border-indigo-500 dark:border-zinc-700 dark:bg-zinc-950"
            />
          </label>

          {error && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800 dark:border-rose-900 dark:bg-rose-950/30 dark:text-rose-200">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-500 disabled:opacity-60"
          >
            {loading ? "Signing In..." : "Sign In"}
          </button>
        </form>

        <p className="mt-5 text-center text-xs text-slate-500 dark:text-zinc-400">
          New to VOXORA?{" "}
          <Link href="/register" className="font-semibold text-indigo-600 hover:underline">
            Create an account
          </Link>{" "}
          or{" "}
          <Link href="/" className="font-semibold text-slate-700 hover:underline dark:text-zinc-200">
            continue in Quick Mode
          </Link>
          .
        </p>
      </div>
    </div>
  );
}
