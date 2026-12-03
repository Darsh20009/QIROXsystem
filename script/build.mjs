import { rm, mkdir, copyFile, cp } from "fs/promises";
import { execSync } from "child_process";
import { existsSync } from "fs";
import path from "path";

// Only truly un-bundleable packages stay external:
// - bufferutil / utf-8-validate: optional native bindings for ws (safe to skip)
// - fsevents: macOS-only native module
// Everything else (mongoose, express, openai, etc.) gets bundled INTO dist/index.cjs
// so Render needs ZERO npm install at runtime.
const ALWAYS_EXTERNAL = [
  "bufferutil",
  "utf-8-validate",
  "fsevents",
  "@aws-sdk/client-s3",
  "onnxruntime-node",
  "passkit-generator",          // ESM-only — must stay external in CJS bundle
  "@whiskeysockets/baileys",    // ESM-only — WhatsApp client
  "sharp",                      // native binary — cannot be bundled into CJS; leave as require()
  "e2b",                        // remote execution SDK loaded as real ESM
];

async function buildAll() {
  const distDir = path.resolve(process.cwd(), "dist");
  const stagingDir = path.join(distDir, ".build-staging");
  const stagingPublicDir = path.join(stagingDir, "public");
  const livePublicDir = path.join(distDir, "public");
  await rm(stagingDir, { recursive: true, force: true });
  await mkdir(stagingPublicDir, { recursive: true });

  // ── esbuild binary check ──────────────────────────────────────────────────
  // When npm runs with --ignore-scripts (needed to prevent the npm v10
  // "Exit handler never called!" crash on Render), esbuild's postinstall
  // doesn't execute and its platform-specific binary is never downloaded.
  // We detect this and run the install script manually before importing esbuild.
  const esbuildBin = "./node_modules/.bin/esbuild";
  if (!existsSync(esbuildBin)) {
    console.log("⚙️  esbuild binary missing (--ignore-scripts was used) — installing now...");
    execSync("node node_modules/esbuild/install.js", { stdio: "inherit" });
  }

  // ── vite binary check ─────────────────────────────────────────────────────
  const viteBin = "./node_modules/.bin/vite";
  if (!existsSync(viteBin)) {
    throw new Error("vite not found in node_modules/.bin — run npm install first");
  }

  console.log("building client...");
  execSync(`${viteBin} build --outDir ${JSON.stringify(stagingPublicDir)}`, { stdio: "inherit" });

  // The PDF renderer runs on the server and does not read Vite's source tree
  // at runtime. Keep the Arabic font beside the built frontend as well so the
  // prebuilt production bundle can resolve it from dist/public.
  const arabicFontSource = "public/fonts/arabic.ttf";
  const arabicFontTarget = path.join(stagingPublicDir, "fonts/arabic.ttf");
  if (existsSync(arabicFontSource)) {
    await mkdir(path.dirname(arabicFontTarget), { recursive: true });
    await copyFile(arabicFontSource, arabicFontTarget);
    console.log(`copied ${arabicFontSource} -> ${arabicFontTarget}`);
  } else {
    throw new Error(`Missing required PDF font: ${arabicFontSource}`);
  }

  console.log("building server (fully bundled — no external deps)...");

  // import.meta shim: esbuild replaces import.meta with {} in CJS output, making
  // import.meta.url / import.meta.dirname undefined. This banner injects a proper
  // shim so any code (ours or bundled deps) that uses import.meta.url gets a real value.
  const importMetaBanner = `var __importMeta={url:require('url').pathToFileURL(__filename).href,dirname:__dirname,filename:__filename};`;

  // Dynamic import so the module resolves AFTER the binary is confirmed present.
  const { build } = await import("esbuild");

  await build({
    entryPoints: ["server/index.ts"],
    platform: "node",
    bundle: true,
    format: "cjs",
    outfile: path.join(stagingDir, "index.cjs"),
    define: {
      "process.env.NODE_ENV": '"production"',
      "import.meta": "__importMeta",
    },
    banner: {
      js: importMetaBanner,
    },
    minify: true,
    external: ALWAYS_EXTERNAL,
    logLevel: "info",
  });

  // Keep the currently served frontend available during a rebuild. Copy all
  // new assets first, then replace index.html last so it never references a
  // file that has not been published yet.
  await mkdir(livePublicDir, { recursive: true });
  await cp(stagingPublicDir, livePublicDir, {
    recursive: true,
    force: true,
    filter: (source) => path.basename(source) !== "index.html",
  });
  await copyFile(path.join(stagingPublicDir, "index.html"), path.join(livePublicDir, "index.html"));
  await copyFile(path.join(stagingDir, "index.cjs"), path.join(distDir, "index.cjs"));
  await rm(stagingDir, { recursive: true, force: true });

  // Express on Vercel serves static files from the root public/ directory
  // through its CDN. Keep the existing dist/public output for other hosts,
  // and add the same built assets to public/ only in Vercel build containers.
  if (process.env.VERCEL === "1") {
    await cp(livePublicDir, path.resolve(process.cwd(), "public"), {
      recursive: true,
      force: true,
    });
  }

  console.log("✅ Build complete — dist/index.cjs is fully self-contained.");
}

buildAll().catch((err) => {
  console.error(err);
  process.exit(1);
});
