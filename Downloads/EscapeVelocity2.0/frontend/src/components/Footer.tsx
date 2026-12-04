import Link from "next/link";

export function Footer() {
  return (
    <footer className="border-t border-slate-200/80 bg-white/60 py-5 text-xs text-slate-500 dark:border-zinc-800/80 dark:bg-zinc-950/60 dark:text-zinc-400">
      <div className="mx-auto flex max-w-7xl flex-col gap-2 px-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
        <p>
          <strong>VOXORA</strong> — Every Meeting. Understood. Remembered. Actionable.
        </p>
        <div className="flex flex-wrap items-center gap-4">
          <Link href="/extension" className="font-medium text-indigo-600 hover:underline dark:text-indigo-400">
            Chrome Extension Guide
          </Link>
          <Link href="/audio-test" className="font-medium text-indigo-600 hover:underline dark:text-indigo-400">
            Audio Diagnostics
          </Link>
          <Link href="/settings" className="font-medium text-indigo-600 hover:underline dark:text-indigo-400">
            Privacy &amp; Retention
          </Link>
        </div>
      </div>
    </footer>
  );
}
