import fs from "node:fs";
import path from "node:path";
import esbuild from "esbuild";

const distDir = path.resolve("dist");
fs.mkdirSync(distDir, { recursive: true });

fs.copyFileSync(path.resolve("manifest.json"), path.join(distDir, "manifest.json"));
fs.copyFileSync(path.resolve("src/popup/popup.html"), path.join(distDir, "popup.html"));
fs.copyFileSync(path.resolve("src/offscreen/offscreen.html"), path.join(distDir, "offscreen.html"));

await esbuild.build({
  entryPoints: {
    background: "src/background/service-worker.ts",
    "content-script": "src/content/content-script.ts",
    popup: "src/popup/popup.tsx",
    offscreen: "src/offscreen/offscreen.ts",
  },
  outdir: distDir,
  bundle: true,
  format: "esm",
  platform: "browser",
  target: ["chrome120"],
  sourcemap: true,
  define: {
    "process.env.NODE_ENV": '"production"',
  },
});

console.log("[voxora-extension] Built Manifest V3 bundle into extension/dist/");
