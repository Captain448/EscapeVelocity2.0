import Link from "next/link";

export default function ExtensionGuidePage() {
  return (
    <div className="mx-auto max-w-4xl px-4 py-8 sm:px-6">
      <div className="mb-6 rounded-2xl border border-indigo-200 bg-gradient-to-br from-indigo-50 to-white p-6 dark:border-indigo-900/60 dark:from-indigo-950/35 dark:to-zinc-950">
        <span className="inline-block rounded-full bg-indigo-100 px-3 py-0.5 text-xs font-semibold text-indigo-800 dark:bg-indigo-900 dark:text-indigo-200">
          Manifest V3 • Desktop Chrome &amp; Edge
        </span>
        <h1 className="mt-2 text-2xl font-bold text-slate-900 dark:text-zinc-50">
          VOXORA Chrome Extension Setup Guide
        </h1>
        <p className="mt-1.5 text-sm text-slate-600 dark:text-zinc-400">
          Record Google Meet, Zoom Web, and Microsoft Teams meetings with a floating Shadow DOM widget without bots joining your calls.
        </p>
      </div>

      <div className="space-y-6">
        <section className="rounded-2xl border border-slate-200 bg-white p-6 dark:border-zinc-800 dark:bg-zinc-900/40">
          <h2 className="text-base font-semibold text-slate-900 dark:text-zinc-100">
            1. Build &amp; Load the Unpacked Extension
          </h2>
          <ol className="mt-3 list-decimal space-y-2 pl-5 text-sm text-slate-700 dark:text-zinc-300">
            <li>
              Build the Manifest V3 bundle from the repository root:{" "}
              <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-xs dark:bg-zinc-800">
                npm --prefix extension run build
              </code>
            </li>
            <li>
              Open <code className="font-mono text-xs">chrome://extensions</code> (or <code className="font-mono text-xs">edge://extensions</code>) and enable <strong>Developer mode</strong>.
            </li>
            <li>
              Click <strong>Load unpacked</strong> and select the <code className="font-mono text-xs">extension/dist</code> folder.
            </li>
            <li>Pin the <strong>VOXORA</strong> icon to your browser toolbar for one-click tab audio capture.</li>
          </ol>
        </section>

        <section className="rounded-2xl border border-slate-200 bg-white p-6 dark:border-zinc-800 dark:bg-zinc-900/40">
          <h2 className="text-base font-semibold text-slate-900 dark:text-zinc-100">
            2. Supported Meeting Platforms &amp; Permissions
          </h2>
          <ul className="mt-3 list-disc space-y-2 pl-5 text-sm text-slate-700 dark:text-zinc-300">
            <li>
              <strong>Supported websites:</strong> Google Meet (<code className="font-mono text-xs">meet.google.com</code>), Zoom Web (<code className="font-mono text-xs">*.zoom.us</code>), and Microsoft Teams Web (<code className="font-mono text-xs">teams.microsoft.com</code>, <code className="font-mono text-xs">teams.live.com</code>). The floating widget never injects on unrelated pages.
            </li>
            <li>
              <strong>MV3 User Gesture Compliance:</strong> Chrome requires clicking the extension popup surface to grant <code className="font-mono text-xs">tabCapture</code> permission. Clicking <strong>Record</strong> on the floating widget opens or guides you to the toolbar icon so capture is always explicit and user-initiated.
            </li>
            <li>
              <strong>Native Desktop Apps:</strong> Standalone native desktop Zoom/Teams audio is outside browser tab capture and is treated as a separate future integration.
            </li>
          </ul>
        </section>

        <div className="flex gap-3">
          <Link
            href="/"
            className="rounded-xl bg-slate-900 px-4 py-2 text-sm font-semibold text-white dark:bg-zinc-100 dark:text-zinc-900"
          >
            Back to Dashboard
          </Link>
          <Link
            href="/audio-test"
            className="rounded-xl border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700 dark:border-zinc-700 dark:text-zinc-200"
          >
            Open Web Audio Diagnostics
          </Link>
        </div>
      </div>
    </div>
  );
}
