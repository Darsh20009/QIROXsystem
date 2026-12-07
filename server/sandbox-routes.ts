import type { Express, Request, Response } from "express";
import type { IncomingMessage, Server as HttpServer, ServerResponse } from "node:http";
import crypto from "crypto";
import mongoose from "mongoose";
import path from "path";
import { createProxyMiddleware, fixRequestBody } from "http-proxy-middleware";
import { runSandboxAgent } from "./sandbox-agent";
import { recordSandboxLog } from "./sandbox-runner";
import { rewriteSandboxPreviewPath } from "./sandbox-preview-path";
import { canAccessSandboxProject } from "./sandbox-access";
import { registerSandboxReviewRoutes } from "./sandbox-review-routes";
import { assertSandboxNotChanging } from "./sandbox-changes";
import { registerE2BRuntimeRoutes } from "./sandbox-e2b-routes";
import { createPrivatePreviewProxy } from "./sandbox-e2b-preview";

const ENC_KEY_RAW = process.env.SANDBOX_ENC_KEY;
if (!ENC_KEY_RAW) {
  console.warn("[Sandbox] SANDBOX_ENC_KEY is not set — sandbox secret operations will fail closed");
}
const ENC_KEY = ENC_KEY_RAW?.padEnd(32, "0").slice(0, 32) || "";
const ENC_ALGO = "aes-256-cbc" as const;

const PREVIEW_TOKEN_TTL = 15 * 60 * 1000;
const PREVIEW_SIGNING_KEY = process.env.SESSION_SECRET || ENC_KEY_RAW || crypto.randomBytes(32).toString("hex");

function generatePreviewToken(userId: string, projectId: string): string {
  const payload = JSON.stringify({ userId, projectId, exp: Date.now() + PREVIEW_TOKEN_TTL });
  const hmac = crypto.createHmac("sha256", PREVIEW_SIGNING_KEY).update(payload).digest("hex");
  return Buffer.from(payload).toString("base64url") + "." + hmac;
}

function verifyPreviewToken(token: string): { userId: string; projectId: string } | null {
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  try {
    const payload = Buffer.from(parts[0], "base64url").toString("utf8");
    const hmac = crypto.createHmac("sha256", PREVIEW_SIGNING_KEY).update(payload).digest("hex");
    if (hmac.length !== parts[1].length || !crypto.timingSafeEqual(Buffer.from(hmac), Buffer.from(parts[1]))) return null;
    const data = JSON.parse(payload);
    if (data.exp < Date.now()) return null;
    return { userId: data.userId, projectId: data.projectId };
  } catch {
    return null;
  }
}

function encrypt(text: string): { encrypted: string; iv: string } {
  if (!ENC_KEY_RAW) throw new Error("SANDBOX_ENC_KEY is required for sandbox secret operations");
  const iv = crypto.randomBytes(16);
  const cipher = crypto.createCipheriv(ENC_ALGO, Buffer.from(ENC_KEY), iv);
  let encrypted = cipher.update(text, "utf8", "hex");
  encrypted += cipher.final("hex");
  return { encrypted, iv: iv.toString("hex") };
}

export async function persistMissingSandboxEnvironment(projectId: any, values: Record<string, string>, overwriteKeys: string[] = []) {
  const { SandboxEnvVarModel } = await import("./models");
  const existing = await SandboxEnvVarModel.find({ projectId }).select("key").lean();
  const keys = new Set(existing.map((item: any) => String(item.key)));
  let imported = 0;
  for (const [key, value] of Object.entries(values)) {
    if (!value || (keys.has(key) && !overwriteKeys.includes(key))) continue;
    const { encrypted, iv } = encrypt(value);
    await SandboxEnvVarModel.updateOne({ projectId, key }, { $set: { value: encrypted, iv } }, { upsert: true });
    imported++;
  }
  return imported;
}

function decrypt(encrypted: string, ivHex: string): string {
  if (!ENC_KEY_RAW) throw new Error("SANDBOX_ENC_KEY is required for sandbox secret operations");
  const decipher = crypto.createDecipheriv(ENC_ALGO, Buffer.from(ENC_KEY), Buffer.from(ivHex, "hex"));
  let decrypted = decipher.update(encrypted, "hex", "utf8");
  decrypted += decipher.final("utf8");
  return decrypted;
}

const SANDBOX_ALLOWED_ROLES = ["admin", "manager", "owner", "employee", "cto", "developer", "designer"];
const LOCAL_SECRET_KEYS = new Set([
  "SESSION_SECRET",
  "COOKIE_SECRET",
  "JWT_SECRET",
  "APP_SECRET",
  "ENCRYPTION_KEY",
  "WEBHOOK_SIGNING_SECRET",
  "CSRF_SECRET",
]);
const SECRET_SCAN_EXTENSIONS = new Set([
  ".js", ".jsx", ".ts", ".tsx", ".mjs", ".cjs", ".json", ".env", ".example",
  ".yaml", ".yml", ".toml", ".py", ".rb", ".go", ".rs", ".php", ".java",
]);

function secretSuggestionType(key: string): "local" | "external" | "config" {
  const normalized = key.toUpperCase();
  if (LOCAL_SECRET_KEYS.has(normalized)) return "local";
  if (/(API|TOKEN|PASSWORD|PRIVATE|CLIENT_SECRET|ACCESS_KEY|SECRET|DATABASE_URL|MONGODB_URI|OAUTH)/.test(normalized)) return "external";
  return "config";
}

async function inspectProjectEnvironment(projectId: string, existingKeys: Set<string>) {
  const { getProjectDir } = await import("./sandbox-fs");
  const fs = await import("fs/promises");
  const path = await import("path");
  const root = getProjectDir(projectId);
  const detected = new Map<string, { key: string; type: "local" | "external" | "config"; files: string[] }>();
  let filesRead = 0;
  let bytesRead = 0;
  const maxFiles = 180;
  const maxBytes = 650_000;
  const ignoredDirectories = new Set([".git", "node_modules", "dist", "build", ".next", ".cache"]);

  const add = (key: string, filePath: string) => {
    const normalized = String(key || "").trim().toUpperCase();
    if (!/^[A-Z][A-Z0-9_]{2,63}$/.test(normalized)) return;
    const previous = detected.get(normalized) || {
      key: normalized,
      type: secretSuggestionType(normalized),
      files: [],
    };
    if (!previous.files.includes(filePath) && previous.files.length < 4) previous.files.push(filePath);
    detected.set(normalized, previous);
  };

  const scanContent = (content: string, filePath: string) => {
    const patterns = [
      /process\.env\.([A-Z][A-Z0-9_]{2,63})/g,
      /process\.env\[['"]([A-Z][A-Z0-9_]{2,63})['"]\]/g,
      /import\.meta\.env\.([A-Z][A-Z0-9_]{2,63})/g,
      /import\.meta\.env\[['"]([A-Z][A-Z0-9_]{2,63})['"]\]/g,
      /os\.getenv\(\s*['"]([A-Z][A-Z0-9_]{2,63})['"]/g,
      /System\.getenv\(\s*['"]([A-Z][A-Z0-9_]{2,63})['"]/g,
    ];
    for (const pattern of patterns) {
      for (const match of content.matchAll(pattern)) add(match[1], filePath);
    }
    if (filePath.toLowerCase().includes(".env")) {
      for (const line of content.split(/\r?\n/)) {
        const match = line.match(/^\s*([A-Z][A-Z0-9_]{2,63})\s*=/);
        if (match) add(match[1], filePath);
      }
    }
  };

  const walk = async (directory: string, relative = ""): Promise<void> => {
    if (filesRead >= maxFiles || bytesRead >= maxBytes) return;
    let entries: any[] = [];
    try { entries = await fs.readdir(directory, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      if (filesRead >= maxFiles || bytesRead >= maxBytes) break;
      if (entry.name.startsWith(".git") || ignoredDirectories.has(entry.name)) continue;
      const absolute = path.join(directory, entry.name);
      const relativePath = relative ? `${relative}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        await walk(absolute, relativePath);
        continue;
      }
      const extension = path.extname(entry.name).toLowerCase();
      if (!SECRET_SCAN_EXTENSIONS.has(extension) && !entry.name.startsWith(".env")) continue;
      try {
        const stat = await fs.stat(absolute);
        if (!stat.isFile() || stat.size > 120_000) continue;
        const remaining = Math.max(0, maxBytes - bytesRead);
        const content = (await fs.readFile(absolute, "utf8")).slice(0, remaining);
        bytesRead += content.length;
        filesRead++;
        scanContent(content, relativePath);
      } catch { /* a single unreadable file must not block the scan */ }
    }
  };

  await walk(root);
  return Array.from(detected.values())
    .sort((a, b) => a.key.localeCompare(b.key))
    .map(item => ({
      ...item,
      existing: existingKeys.has(item.key),
      canGenerate: item.type === "local",
    }));
}

function requireAuth(req: Request, res: Response): any {
  if (!(req as any).isAuthenticated?.() || !(req as any).user) {
    res.status(401).json({ error: "يجب تسجيل الدخول" });
    return null;
  }
  const user = (req as any).user;
  if (!SANDBOX_ALLOWED_ROLES.includes(user.role)) {
    res.status(403).json({ error: "صانع الأنظمة متاح للموظفين والمدراء فقط" });
    return null;
  }
  return user;
}

function requireAdmin(req: Request, res: Response): any {
  const user = requireAuth(req, res);
  if (!user) return null;
    if (!["admin", "manager", "cto"].includes(user.role)) {
    res.status(403).json({ error: "غير مصرّح" });
    return null;
  }
  return user;
}

function normalizeLogoUrl(value: unknown): string {
  const logoUrl = String(value || "").trim();
  if (!logoUrl) return "";
  if (logoUrl.startsWith("/")) return logoUrl.slice(0, 500);
  try {
    const parsed = new URL(logoUrl);
    if (!["http:", "https:"].includes(parsed.protocol)) return "";
    return logoUrl.slice(0, 500);
  } catch {
    return "";
  }
}

function parseGithubRepo(value: unknown): { owner: string; repo: string } | null {
  const match = String(value || "").trim().match(/github\.com[/:]([^/]+)\/([^/#]+?)(?:\.git)?$/i);
  return match ? { owner: match[1], repo: match[2] } : null;
}

async function inferProjectCommands(projectId: string, projectObjectId: any): Promise<void> {
  try {
    const { readFile } = await import("./sandbox-fs");
    const { SandboxProjectModel } = await import("./models");
    const packageJson = JSON.parse(readFile(projectId, "package.json"));
    const scripts = packageJson?.scripts || {};
    const files = new Set<string>();
    const { listTree } = await import("./sandbox-fs");
    for (const entry of listTree(projectId, "", 2) as any[]) {
      if (entry.type === "file") files.add(String(entry.path));
    }

    let startCmd = "";
    if (scripts.start) startCmd = "npm start";
    else if (scripts.dev) startCmd = "npm run dev -- --host 0.0.0.0 --port $PORT";
    else if (packageJson.main) startCmd = `node ${String(packageJson.main).replace(/^\.?\//, "")}`;
    else if (files.has("index.js")) startCmd = "node index.js";

    const updates: Record<string, string> = {};
    if (startCmd) updates.startCmd = startCmd;
    if (scripts.build) updates.buildCmd = "npm run build";
    if (files.has("package-lock.json")) updates.installCmd = "npm ci";
    else if (files.has("package.json")) updates.installCmd = "npm install";
    const entryFile = packageJson.main || (files.has("index.js") ? "index.js" : "");
    if (entryFile) updates.entryFile = String(entryFile).replace(/^\.?\//, "");
    if (Object.keys(updates).length) {
      await SandboxProjectModel.findByIdAndUpdate(projectObjectId, updates);
    }
  } catch {
    // A repository without package.json keeps the selected template defaults.
  }
}

async function requireProjectAccess(req: Request, res: Response): Promise<{ user: any; project: any } | null> {
  const user = requireAuth(req, res);
  if (!user) return null;
  const { SandboxProjectModel } = await import("./models");
  const projectId = req.params.projectId || req.params.id;
  if (!projectId) { res.status(400).json({ error: "معرّف المشروع مطلوب" }); return null; }
  if (!mongoose.isValidObjectId(projectId)) { res.status(400).json({ error: "معرّف المشروع غير صالح" }); return null; }
  const project = await SandboxProjectModel.findById(projectId);
  if (!project) { res.status(404).json({ error: "المشروع غير موجود" }); return null; }
  const isOwner = String(project.ownerId) === String(user._id || user.id);
  const isAdmin = ["admin", "manager", "cto"].includes(user.role);
  let isProjectDeveloper = false;

  // A workspace created from a client project belongs to the workspace owner,
  // but its assigned developers/designers must be able to work in it too.
  // Membership is checked against the source Project, not against a client-
  // supplied workspace id, so access cannot be granted by guessing an id.
  if (!isOwner && !isAdmin && ["developer", "designer"].includes(user.role) && project.sourceProjectId) {
    const { ProjectMemberModel, ProjectModel } = await import("./models");
    const userId = String(user._id || user.id);
    const [membership, managedProject] = await Promise.all([
      ProjectMemberModel.exists({ projectId: project.sourceProjectId, userId }),
      ProjectModel.exists({ _id: project.sourceProjectId, managerId: userId }),
    ]);
    isProjectDeveloper = Boolean(membership || managedProject);
  }

  if (!canAccessSandboxProject(user, project, isProjectDeveloper)) {
    res.status(403).json({ error: "غير مصرّح بالوصول لهذا المشروع" });
    return null;
  }
  return { user, project };
}

export async function syncDiskToDb(projectId: string, objectId: any): Promise<number> {
  const { SandboxFileModel } = await import("./models");
  const { listTree, readFile } = await import("./sandbox-fs");
  const tree = listTree(projectId, "", 10);

  interface FlatEntry { path: string; type: string; size: number }
  function flatten(entries: any[], result: FlatEntry[] = []): FlatEntry[] {
    for (const e of entries) {
      result.push({ path: e.path, type: e.type, size: e.size || 0 });
      if (e.children) flatten(e.children, result);
    }
    return result;
  }

  const files = flatten(tree);
  await SandboxFileModel.deleteMany({ projectId: objectId });
  if (files.length > 0) {
    const docs = files.map((f) => {
      let content = "";
      if (f.type === "file" && f.size < 512 * 1024) {
        try { content = readFile(projectId, f.path); } catch { content = ""; }
      }
      return {
        projectId: objectId,
        path: f.path,
        type: f.type,
        content,
        size: f.size,
        hash: content ? crypto.createHash("md5").update(content).digest("hex") : "",
        syncedAt: new Date(),
      };
    });
    await SandboxFileModel.insertMany(docs, { ordered: false });
  }
  return files.length;
}

async function syncDbToDisk(projectId: string, objectId: any): Promise<number> {
  const { SandboxFileModel } = await import("./models");
  const { writeFile, createFolder, ensureProjectDir } = await import("./sandbox-fs");
  ensureProjectDir(projectId);
  const files = await SandboxFileModel.find({ projectId: objectId }).lean();
  let count = 0;
  const dirs = (files as any[]).filter((f) => f.type === "directory");
  const regularFiles = (files as any[]).filter((f) => f.type === "file");
  for (const d of dirs) {
    createFolder(projectId, d.path);
  }
  for (const f of regularFiles) {
    writeFile(projectId, f.path, f.content ?? "");
    count++;
  }
  return count;
}

const TEMPLATES: Record<string, { files: Record<string, string>; entryFile: string; startCmd: string; installCmd: string; buildCmd?: string }> = {
  blank: {
    files: { "index.js": 'const http = require("http");\nconst PORT = process.env.PORT || 3000;\nhttp.createServer((req, res) => {\n  res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });\n  res.end("<h1>مرحباً من QIROX Sandbox!</h1>");\n}).listen(PORT, () => console.log(`Server running on port ${PORT}`));\n' },
    entryFile: "index.js",
    startCmd: "node index.js",
    installCmd: "",
  },
  express: {
    files: {
      "package.json": '{\n  "name": "qirox-sandbox",\n  "version": "1.0.0",\n  "main": "index.js",\n  "dependencies": {\n    "express": "^4.18.2"\n  }\n}',
      "index.js": 'const express = require("express");\nconst app = express();\nconst PORT = process.env.PORT || 3000;\n\napp.use(express.json());\n\napp.get("/", (req, res) => {\n  res.json({ message: "مرحباً من QIROX Sandbox!", status: "ok" });\n});\n\napp.listen(PORT, () => console.log(`Server running on port ${PORT}`));\n',
    },
    entryFile: "index.js",
    startCmd: "node index.js",
    installCmd: "npm install",
  },
  static: {
    files: {
      "index.html": '<!DOCTYPE html>\n<html lang="ar" dir="rtl">\n<head>\n  <meta charset="UTF-8">\n  <meta name="viewport" content="width=device-width, initial-scale=1.0">\n  <title>QIROX Sandbox</title>\n  <style>\n    body { font-family: sans-serif; display: flex; justify-content: center; align-items: center; min-height: 100vh; margin: 0; background: #1a1a2e; color: #eee; }\n    h1 { font-size: 2rem; }\n  </style>\n</head>\n<body>\n  <h1>مرحباً من QIROX Sandbox! 🚀</h1>\n</body>\n</html>',
    },
    entryFile: "index.html",
    startCmd: "npx serve -l $PORT",
    installCmd: "",
  },
  react: {
    files: {
      "package.json": '{\n  "name": "qirox-react-sandbox",\n  "version": "1.0.0",\n  "dependencies": {\n    "react": "^18.2.0",\n    "react-dom": "^18.2.0"\n  },\n  "devDependencies": {\n    "vite": "^5.0.0",\n    "@vitejs/plugin-react": "^4.0.0"\n  },\n  "scripts": {\n    "dev": "vite --host 0.0.0.0 --port $PORT",\n    "build": "vite build"\n  }\n}',
      "index.html": '<!DOCTYPE html>\n<html lang="ar" dir="rtl">\n<head>\n  <meta charset="UTF-8">\n  <meta name="viewport" content="width=device-width, initial-scale=1.0">\n  <title>QIROX React</title>\n</head>\n<body>\n  <div id="root"></div>\n  <script type="module" src="/src/main.jsx"></script>\n</body>\n</html>',
      "src/main.jsx": 'import React from "react";\nimport ReactDOM from "react-dom/client";\nimport App from "./App";\n\nReactDOM.createRoot(document.getElementById("root")).render(<App />);\n',
      "src/App.jsx": 'export default function App() {\n  return (\n    <div style={{ fontFamily: "sans-serif", display: "flex", justifyContent: "center", alignItems: "center", minHeight: "100vh", background: "#1a1a2e", color: "#eee" }}>\n      <h1>مرحباً من QIROX React! ⚛️</h1>\n    </div>\n  );\n}\n',
      "vite.config.js": 'import { defineConfig } from "vite";\nimport react from "@vitejs/plugin-react";\n\nexport default defineConfig({\n  plugins: [react()],\n  server: { host: "0.0.0.0", allowedHosts: true },\n});\n',
    },
    entryFile: "src/App.jsx",
    startCmd: "npx vite --host 0.0.0.0 --port $PORT",
    installCmd: "npm install",
    buildCmd: "npm run build",
  },
  vue: {
    files: {
      "package.json": '{\n  "name": "qirox-vue-sandbox",\n  "version": "1.0.0",\n  "dependencies": {\n    "vue": "^3.4.0"\n  },\n  "devDependencies": {\n    "vite": "^5.0.0",\n    "@vitejs/plugin-vue": "^5.0.0"\n  },\n  "scripts": {\n    "dev": "vite --host 0.0.0.0 --port $PORT",\n    "build": "vite build"\n  }\n}',
      "index.html": '<!DOCTYPE html>\n<html lang="ar" dir="rtl">\n<head>\n  <meta charset="UTF-8">\n  <meta name="viewport" content="width=device-width, initial-scale=1.0">\n  <title>QIROX Vue</title>\n</head>\n<body>\n  <div id="app"></div>\n  <script type="module" src="/src/main.js"></script>\n</body>\n</html>',
      "src/main.js": 'import { createApp } from "vue";\nimport App from "./App.vue";\n\ncreateApp(App).mount("#app");\n',
      "src/App.vue": '<template>\n  <div class="app">\n    <h1>مرحباً من QIROX Vue! 💚</h1>\n  </div>\n</template>\n\n<script setup>\n</script>\n\n<style>\n.app {\n  font-family: sans-serif;\n  display: flex;\n  justify-content: center;\n  align-items: center;\n  min-height: 100vh;\n  background: #1a1a2e;\n  color: #eee;\n}\n</style>\n',
      "vite.config.js": 'import { defineConfig } from "vite";\nimport vue from "@vitejs/plugin-vue";\n\nexport default defineConfig({\n  plugins: [vue()],\n  server: { host: "0.0.0.0", allowedHosts: true },\n});\n',
    },
    entryFile: "src/App.vue",
    startCmd: "npx vite --host 0.0.0.0 --port $PORT",
    installCmd: "npm install",
    buildCmd: "npm run build",
  },
  nextjs: {
    files: {
      "package.json": '{\n  "name": "qirox-nextjs-sandbox",\n  "version": "1.0.0",\n  "dependencies": {\n    "next": "^14.0.0",\n    "react": "^18.2.0",\n    "react-dom": "^18.2.0"\n  },\n  "scripts": {\n    "dev": "next dev -p $PORT",\n    "build": "next build"\n  }\n}',
      "pages/index.js": 'export default function Home() {\n  return (\n    <div style={{ fontFamily: "sans-serif", display: "flex", justifyContent: "center", alignItems: "center", minHeight: "100vh", background: "#1a1a2e", color: "#eee", direction: "rtl" }}>\n      <h1>مرحباً من QIROX Next.js! ▲</h1>\n    </div>\n  );\n}\n',
      "next.config.js": 'module.exports = {\n  reactStrictMode: true,\n};\n',
    },
    entryFile: "pages/index.js",
    startCmd: "npx next dev -p $PORT",
    installCmd: "npm install",
    buildCmd: "npm run build",
  },
};

async function getOpenAIClient() {
  const { getOpenAIClient: _oaiSB } = await import("./lib/openai-client");
  return { client: _oaiSB(), model: "gpt-4o" };
}

type SandboxPreviewProxy = ReturnType<typeof createProxyMiddleware<IncomingMessage, ServerResponse>>;
const proxyCache = new Map<string, SandboxPreviewProxy>();

function getOrCreateProxy(port: number, projectId: string, websocket = false, preserveBasePath = false) {
  const cacheKey = `${projectId}:${port}${websocket ? ":ws" : ""}${preserveBasePath ? ":scoped" : ""}`;
  if (proxyCache.has(cacheKey)) return proxyCache.get(cacheKey)!;
  const proxy = createProxyMiddleware<IncomingMessage, ServerResponse>({
    target: `http://127.0.0.1:${port}`,
    changeOrigin: true,
    xfwd: true,
    cookiePathRewrite: `/sandbox/${projectId}/preview`,
    pathRewrite: (requestPath: string) => rewriteSandboxPreviewPath(requestPath, projectId, preserveBasePath),
    ws: true,
    on: {
      proxyReq: fixRequestBody,
      error: (_err: any, _req: any, res: any) => {
        if (res && typeof res.status === "function") {
          res.status(502).send("الخادم غير متاح حالياً");
        }
      },
    },
  });
  proxyCache.set(cacheKey, proxy);
  return proxy;
}

function invalidateProxy(projectId: string, port: number): void {
  proxyCache.delete(`${projectId}:${port}`);
  proxyCache.delete(`${projectId}:${port}:ws`);
}

async function inspectSandboxGitChanges(projectId: string, project: any) {
  const { simpleGit } = await import("simple-git");
  const { getProjectDir, safePath } = await import("./sandbox-fs");
  const { findCredentialLeak, getUnsafeGitPathReason, getWorkspaceGitDiff } = await import("./sandbox-git-ops");
  const fs = await import("node:fs/promises");
  const dir = getProjectDir(projectId);
  const git = simpleGit(dir);
  const [status, branch] = await Promise.all([git.status(), git.branch()]);
  const files = (status.files || []).map((file: any) => ({
    path: String(file.path || ""),
    from: file.from ? String(file.from) : "",
    status: file.index === "?" && file.working_dir === "?"
      ? "new"
      : file.index === "D" || file.working_dir === "D"
        ? "deleted"
        : file.index === "R" || file.working_dir === "R"
          ? "renamed"
          : "modified",
  }));
  const blocked: Array<{ path: string; reason: string }> = [];

  if (files.length > 300) {
    blocked.push({ path: "", reason: "التغييرات كثيرة جدًا لفحصها في طلب واحد" });
  }
  for (const file of files.slice(0, 300)) {
    for (const candidate of [file.from, file.path].filter(Boolean)) {
      const reason = getUnsafeGitPathReason(candidate);
      if (reason) blocked.push({ path: candidate, reason });
    }
    if (file.status === "deleted" || !file.path) continue;
    try {
      const absolutePath = safePath(projectId, file.path);
      const fileInfo = await fs.lstat(absolutePath);
      if (fileInfo.isSymbolicLink()) {
        blocked.push({ path: file.path, reason: "الروابط الرمزية لا تُرفع من مساحة العمل" });
        continue;
      }
      if (!fileInfo.isFile()) continue;
      if (fileInfo.size > 1_000_000) {
        blocked.push({ path: file.path, reason: "الملف أكبر من حد الفحص الآمن" });
        continue;
      }
      const content = await fs.readFile(absolutePath, "utf8");
      if (content.includes("\0")) continue;
      const leak = findCredentialLeak(content);
      if (leak) blocked.push({ path: file.path, reason: `اكتُشفت ${leak}` });
    } catch {
      blocked.push({ path: file.path, reason: "تعذر فحص الملف؛ لم يُسمح برفعه" });
    }
  }

  const diff = await getWorkspaceGitDiff(dir);
  const branchName = String(branch.current || "");
  const snapshot = JSON.stringify({ branch: branchName, files, diff });
  return {
    branch: branchName,
    baseBranch: String(project.githubBranch || "main"),
    workingBranch: String(project.githubWorkingBranch || ""),
    isClean: status.isClean(),
    files,
    diff,
    reviewHash: crypto.createHash("sha256").update(snapshot).digest("hex"),
    blocked,
  };
}

export function registerSandboxRoutes(app: Express, httpServer?: HttpServer): void {
  registerSandboxReviewRoutes(app, requireProjectAccess);
  registerE2BRuntimeRoutes(app, requireProjectAccess, async (projectId) => {
    const { SandboxEnvVarModel } = await import("./models/sandbox");
    const variables: Record<string, string> = {};
    for (const doc of await SandboxEnvVarModel.find({ projectId }).lean() as any[]) {
      // Fail explicitly, rather than running against an accidentally missing
      // database variable because its encryption key no longer matches.
      variables[doc.key] = decrypt(doc.value, doc.iv);
    }
    return variables;
  });

  // All local customer-code execution is refused until a separately isolated
  // execution service is connected. Do not mistake command filtering for
  // isolation from QIROX's credentials, network or tenant files.
  const executionRequiredPaths = [
    "/api/sandbox/projects/:id/command",
    "/api/sandbox/projects/:id/start",
    "/api/sandbox/projects/:id/restart",
    "/api/sandbox/projects/:id/build",
    "/api/sandbox/projects/:id/preflight",
    "/api/sandbox/:id/ai/agent",
  ];
  for (const executionPath of executionRequiredPaths) app.post(executionPath, async (req, res) => {
    const ctx = await requireProjectAccess(req, res);
    if (!ctx) return;
    const { getSandboxExecutionAvailability } = await import("./sandbox-runner");
    const execution = getSandboxExecutionAvailability();
    recordSandboxLog(String(ctx.user._id || ctx.user.id), String(ctx.project._id), "stderr", execution.message);
    res.status(503).json({ error: execution.message, execution });
  });

  app.post("/api/sandbox/:id/ai/generate", async (req, res, next) => {
    // Explanation remains read-only. Legacy generate/edit/full-project writes
    // eagerly and bypasses review, so it must not remain an alternate write API.
    if (req.body?.mode === "explain") return next();
    const ctx = await requireProjectAccess(req, res);
    if (!ctx) return;
    res.status(409).json({
      error: "لحماية ملفاتك، استخدم مسار مراجعة تغييرات QIROX Build قبل اعتماد أي تعديل.",
      code: "AI_REVIEW_REQUIRED",
    });
  });

  app.get("/api/sandbox/projects/:id/execution", async (req, res) => {
    const ctx = await requireProjectAccess(req, res);
    if (!ctx) return;
    const { getSandboxExecutionAvailability, getSandboxExecutionLimits } = await import("./sandbox-runner");
    res.json({ ...getSandboxExecutionAvailability(), proposedLimits: getSandboxExecutionLimits() });
  });

  // ── Project CRUD ──────────────────────────────────────────────────────────

  app.get("/api/sandbox/projects", async (req: Request, res: Response) => {
    const user = requireAuth(req, res);
    if (!user) return;
    try {
      const { SandboxProjectModel, ProjectMemberModel, ProjectModel } = await import("./models");
      const { isRunning } = await import("./sandbox-runner");
      const isAdmin = ["admin", "manager", "cto"].includes(user.role);
      let query: any;
      if (isAdmin) {
        query = {};
      } else if (["developer", "designer"].includes(user.role)) {
        const userId = String(user._id || user.id);
        const [memberships, managedProjects] = await Promise.all([
          ProjectMemberModel.find({ userId }).select("projectId").lean(),
          ProjectModel.find({ managerId: userId }).select("_id").lean(),
        ]);
        const sourceProjectIds = [
          ...memberships.map((entry: any) => entry.projectId),
          ...managedProjects.map((entry: any) => entry._id),
        ];
        query = {
          $or: [
            { ownerId: user._id || user.id },
            { sourceProjectId: { $in: sourceProjectIds } },
          ],
        };
      } else {
        query = { ownerId: user._id || user.id };
      }
      const projects = await SandboxProjectModel.find(query).sort({ updatedAt: -1 }).lean();
      const result = projects.map((p: any) => ({
        ...p,
        id: String(p._id),
        _id: undefined,
        __v: undefined,
        isRunning: isRunning(String(p._id)),
      }));
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  app.post("/api/sandbox/projects", async (req: Request, res: Response) => {
    const user = requireAuth(req, res);
    if (!user) return;
    try {
      const { SandboxProjectModel } = await import("./models");
      const { ensureProjectDir, writeFile: fsWrite } = await import("./sandbox-fs");
      const { name, nameAr, description, template, runtime, tags, createGitHubRepo } = req.body;
      if (!name) return res.status(400).json({ error: "اسم المشروع مطلوب" });

      let githubToken = "";
      if (createGitHubRepo === true) {
        const { getFlags, FeatureFlag } = await import("./infrastructure");
        if (!getFlags().isEnabled(FeatureFlag.QIROX_BUILD_V1)) {
          return res.status(404).json({ error: "ميزة ربط مستودع GitHub متوقفة حالياً." });
        }
        const { resolveGitHubToken } = await import("./github-repositories");
        githubToken = await resolveGitHubToken(req);
        if (!githubToken) {
          return res.status(409).json({ error: "اربط حساب GitHub أولاً، أو ألغِ خيار إنشاء المستودع." });
        }
      }

      const tmpl = TEMPLATES[template || "blank"] || TEMPLATES.blank;
      const project = await SandboxProjectModel.create({
        ownerId: user._id || user.id,
        name,
        nameAr: nameAr || "",
        description: description || "",
        template: template || "blank",
        runtime: runtime || "node",
        entryFile: tmpl.entryFile,
        startCmd: tmpl.startCmd,
        installCmd: tmpl.installCmd,
        buildCmd: tmpl.buildCmd || "",
        tags: tags || [],
      });

      const projectId = String(project._id);
      const projectDir = ensureProjectDir(projectId);

      for (const [filePath, content] of Object.entries(tmpl.files)) {
        fsWrite(projectId, filePath, content);
      }
      fsWrite(
        projectId,
        ".gitignore",
        ".env\n.env.*\n!.env.example\n!.env.sample\n!.env.template\n.npmrc\n*.pem\n*.key\n*.p12\n*.pfx\n*.jks\n*.keystore\nnode_modules/\ndist/\n.next/\n.qirox-home/\n.qirox-tmp/\n",
      );

      await syncDiskToDb(projectId, project._id);

      let githubError = "";
      if (createGitHubRepo === true) {
        try {
          const { ensureGitHubRepository, githubRepositoryName } = await import("./github-repositories");
          const { simpleGit } = await import("simple-git");
          const repoName = githubRepositoryName(name, projectId);
          const projectMarker = `[qirox-project:${projectId}]`;
          const repository = await ensureGitHubRepository({
            token: githubToken,
            name: repoName,
            description: `QIROX Build project ${String(name).slice(0, 120)} ${projectMarker}`,
            visibility: "private",
            expectedProjectMarker: projectMarker,
            autoInit: false,
            allowVisibilityUpdate: false,
          });
          if (!repository.created) {
            throw new Error("يوجد مستودع مطابق مسبقاً؛ لم يتم استبدال محتواه.");
          }

          const branch = repository.defaultBranch || "main";
          project.githubRepo = repository.htmlUrl;
          project.githubBranch = branch;
          project.githubProvisioningStatus = "initializing";
          project.githubProvisioningError = "";
          await project.save();

          const git = simpleGit(projectDir);
          await git.init();
          await git.addConfig("user.name", "QIROX Build");
          await git.addConfig("user.email", "qirox-build@users.noreply.github.com");
          await git.add(".");
          await git.commit("Initial QIROX Build workspace");
          await git.branch(["-M", branch]);
          await git.remote(["add", "origin", repository.htmlUrl]);

          const authenticatedUrl = new URL(repository.htmlUrl);
          authenticatedUrl.username = "x-access-token";
          authenticatedUrl.password = githubToken;
          await git.remote(["set-url", "origin", authenticatedUrl.toString()]);
          try {
            await git.push(["--set-upstream", "origin", branch]);
          } finally {
            await git.remote(["set-url", "origin", repository.htmlUrl]).catch(() => {});
          }

          project.githubProvisioningStatus = "ready";
          project.githubProvisioningError = "";
          await project.save();
        } catch (error: any) {
          const { sanitizeGitOperationError } = await import("./sandbox-git-ops");
          githubError = sanitizeGitOperationError(error, githubToken);
          if (project.githubRepo) {
            project.githubProvisioningStatus = "failed";
            project.githubProvisioningError = githubError;
            await project.save().catch(() => {});
          }
        }
      }

      res.status(201).json({ id: projectId, ...project.toJSON(), githubError });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  app.get("/api/sandbox/projects/:id", async (req: Request, res: Response) => {
    const ctx = await requireProjectAccess(req, res);
    if (!ctx) return;
    try {
      const { isRunning, getProcessInfo } = await import("./sandbox-runner");
      const { getDiskUsage, ensureProjectDir } = await import("./sandbox-fs");
      const { SandboxFileModel } = await import("./models");
      const pid = String(ctx.project._id);
      const proc = getProcessInfo(pid);

      const fs = await import("fs");
      const dir = (await import("./sandbox-fs")).getProjectDir(pid);
      const dirExists = fs.existsSync(dir);
      if (!dirExists) {
        const dbFileCount = await SandboxFileModel.countDocuments({ projectId: ctx.project._id });
        if (dbFileCount > 0) {
          ensureProjectDir(pid);
          await syncDbToDisk(pid, ctx.project._id);
        }
      }

      res.json({
        ...ctx.project.toJSON(),
        id: pid,
        isRunning: isRunning(pid),
        processInfo: proc,
        diskUsageMB: getDiskUsage(pid),
      });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  app.patch("/api/sandbox/projects/:id", async (req: Request, res: Response) => {
    const ctx = await requireProjectAccess(req, res);
    if (!ctx) return;
    try {
      const isAdmin = ["admin", "manager"].includes(ctx.user.role);
      const allowed = isAdmin
        ? ["name", "nameAr", "description", "entryFile", "startCmd", "installCmd", "buildCmd", "runtime", "githubRepo", "githubBranch", "isPublic", "tags", "logoUrl"]
        : ["name", "nameAr", "description", "entryFile", "runtime", "isPublic", "tags"];
      const updates: Record<string, any> = {};
      for (const key of allowed) {
        if (req.body[key] !== undefined) updates[key] = req.body[key];
      }
      if (updates.logoUrl !== undefined) {
        const normalizedLogoUrl = normalizeLogoUrl(updates.logoUrl);
        if (String(updates.logoUrl || "").trim() && !normalizedLogoUrl) {
          return res.status(400).json({ error: "رابط الشعار يجب أن يكون http أو https أو مساراً محلياً صالحاً" });
        }
        updates.logoUrl = normalizedLogoUrl;
      }
      const { SandboxProjectModel } = await import("./models");
      const updated = await SandboxProjectModel.findByIdAndUpdate(ctx.project._id, updates, { new: true });

      // Keep the public deployment record in sync with the Workspace identity.
      // The client updates both records when the deployment panel is open, but
      // this server-side sync also covers existing deployment projects and
      // edits made from another Workspace surface.
      if (updates.logoUrl !== undefined && updated?.githubRepo) {
        const repo = parseGithubRepo(updated.githubRepo);
        if (repo) {
          const { DeploymentProjectModel } = await import("./models");
          await DeploymentProjectModel.updateMany(
            {
              ownerId: String(updated.ownerId),
              githubOwner: repo.owner,
              githubRepo: repo.repo,
            },
            { $set: { logoUrl: updates.logoUrl } },
          );
        }
      }

      res.json({ ...updated?.toJSON(), id: String(updated?._id) });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  app.delete("/api/sandbox/projects/:id", async (req: Request, res: Response) => {
    const ctx = await requireProjectAccess(req, res);
    if (!ctx) return;
    try {
      const { stopProcess } = await import("./sandbox-runner");
      const { deleteProjectDir } = await import("./sandbox-fs");
      const { SandboxProjectModel, SandboxEnvVarModel, SandboxFileModel, SandboxDeploymentModel } = await import("./models");
      const pid = String(ctx.project._id);
      if (ctx.project.port) invalidateProxy(pid, ctx.project.port);
      await stopProcess(pid);
      deleteProjectDir(pid);
      await SandboxEnvVarModel.deleteMany({ projectId: ctx.project._id });
      await SandboxFileModel.deleteMany({ projectId: ctx.project._id });
      await SandboxDeploymentModel.deleteMany({ projectId: ctx.project._id });
      await SandboxProjectModel.findByIdAndDelete(ctx.project._id);
      res.json({ success: true });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // ── File Operations ───────────────────────────────────────────────────────

  app.get("/api/sandbox/projects/:id/files", async (req: Request, res: Response) => {
    const ctx = await requireProjectAccess(req, res);
    if (!ctx) return;
    try {
      const { listTree } = await import("./sandbox-fs");
      const subPath = (req.query.path as string) || "";
      const depth = parseInt(req.query.depth as string) || 10;
      res.json(listTree(String(ctx.project._id), subPath, depth));
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  app.get("/api/sandbox/projects/:id/file", async (req: Request, res: Response) => {
    const ctx = await requireProjectAccess(req, res);
    if (!ctx) return;
    try {
      const filePath = req.query.path as string;
      if (!filePath) return res.status(400).json({ error: "مسار الملف مطلوب" });
      const { readFile, getProjectDir } = await import("./sandbox-fs");
      const content = readFile(String(ctx.project._id), filePath);
      res.json({ path: filePath, content });
    } catch (err: any) {
      res.status(err.message === "File not found" ? 404 : 500).json({ error: err.message });
    }
  });

  app.put("/api/sandbox/projects/:id/file", async (req: Request, res: Response) => {
    const ctx = await requireProjectAccess(req, res);
    if (!ctx) return;
    try {
      assertSandboxNotChanging(String(ctx.project._id));
      const { path: filePath, content } = req.body;
      if (!filePath) return res.status(400).json({ error: "مسار الملف مطلوب" });
      const { writeFile } = await import("./sandbox-fs");
      const fileContent = content || "";
      writeFile(String(ctx.project._id), filePath, fileContent);
      const { SandboxFileModel } = await import("./models");
      await SandboxFileModel.findOneAndUpdate(
        { projectId: ctx.project._id, path: filePath },
        {
          type: "file",
          content: fileContent,
          size: Buffer.byteLength(fileContent),
          hash: crypto.createHash("md5").update(fileContent).digest("hex"),
          syncedAt: new Date(),
        },
        { upsert: true }
      );
      res.json({ success: true, path: filePath });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  app.delete("/api/sandbox/projects/:id/file", async (req: Request, res: Response) => {
    const ctx = await requireProjectAccess(req, res);
    if (!ctx) return;
    try {
      assertSandboxNotChanging(String(ctx.project._id));
      const filePath = (req.query.path as string) || req.body.path;
      if (!filePath) return res.status(400).json({ error: "مسار الملف مطلوب" });
      const { deleteFile } = await import("./sandbox-fs");
      deleteFile(String(ctx.project._id), filePath);
      const { SandboxFileModel } = await import("./models");
      await SandboxFileModel.deleteMany({ projectId: ctx.project._id, path: { $regex: `^${filePath.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}` } });
      res.json({ success: true });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  app.post("/api/sandbox/projects/:id/rename", async (req: Request, res: Response) => {
    const ctx = await requireProjectAccess(req, res);
    if (!ctx) return;
    try {
      assertSandboxNotChanging(String(ctx.project._id));
      const { oldPath, newPath } = req.body;
      if (!oldPath || !newPath) return res.status(400).json({ error: "المسار القديم والجديد مطلوبان" });
      const { renameFile } = await import("./sandbox-fs");
      renameFile(String(ctx.project._id), oldPath, newPath);
      const { SandboxFileModel } = await import("./models");
      await SandboxFileModel.updateMany(
        { projectId: ctx.project._id, path: { $regex: `^${oldPath.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}` } },
        [{ $set: { path: { $replaceOne: { input: "$path", find: oldPath, replacement: newPath } } } }]
      );
      res.json({ success: true });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  app.post("/api/sandbox/projects/:id/folder", async (req: Request, res: Response) => {
    const ctx = await requireProjectAccess(req, res);
    if (!ctx) return;
    try {
      const { path: folderPath } = req.body;
      if (!folderPath) return res.status(400).json({ error: "مسار المجلد مطلوب" });
      const { createFolder } = await import("./sandbox-fs");
      createFolder(String(ctx.project._id), folderPath);
      const { SandboxFileModel } = await import("./models");
      await SandboxFileModel.findOneAndUpdate(
        { projectId: ctx.project._id, path: folderPath },
        { type: "directory", syncedAt: new Date() },
        { upsert: true }
      );
      res.json({ success: true });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  app.post("/api/sandbox/projects/:id/sync", async (req: Request, res: Response) => {
    const ctx = await requireProjectAccess(req, res);
    if (!ctx) return;
    try {
      const count = await syncDiskToDb(String(ctx.project._id), ctx.project._id);
      res.json({ success: true, filesSynced: count });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  app.post("/api/sandbox/projects/:id/sync-from-db", async (req: Request, res: Response) => {
    const ctx = await requireProjectAccess(req, res);
    if (!ctx) return;
    try {
      const count = await syncDbToDisk(String(ctx.project._id), ctx.project._id);
      res.json({ success: true, filesRestored: count });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // ── Process Control ───────────────────────────────────────────────────────

  app.post("/api/sandbox/projects/:id/command", async (req: Request, res: Response) => {
    const ctx = await requireProjectAccess(req, res);
    if (!ctx) return;
    try {
      const command = String(req.body?.command || "").trim();
      if (!command) return res.status(400).json({ error: "الأمر مطلوب" });
      const { sanitizeCommand } = await import("./sandbox-runner");
      const safeCommand = sanitizeCommand(command);
      const { spawn } = await import("child_process");
      const { getProjectDir } = await import("./sandbox-fs");
      const { SandboxEnvVarModel } = await import("./models");
      const { recordSandboxLog } = await import("./sandbox-runner");
      const projectEnv: Record<string, string> = {};
      const envDocs = await SandboxEnvVarModel.find({ projectId: ctx.project._id }).lean();
      for (const doc of envDocs as any[]) {
        try { projectEnv[doc.key] = decrypt(doc.value, doc.iv); } catch {}
      }
      const { createSandboxEnvironment } = await import("./sandbox-env");
      const env = createSandboxEnvironment(String(ctx.project._id), projectEnv, { PORT: String(ctx.project.port || "") });
      const child = spawn("/bin/sh", ["-c", safeCommand], {
        cwd: getProjectDir(String(ctx.project._id)),
        env,
        stdio: ["ignore", "pipe", "pipe"],
      });
      child.stdout?.on("data", (data: Buffer) => recordSandboxLog(String(ctx.user._id), String(ctx.project._id), "stdout", data.toString()));
      child.stderr?.on("data", (data: Buffer) => recordSandboxLog(String(ctx.user._id), String(ctx.project._id), "stderr", data.toString()));
      const timeout = setTimeout(() => {
        try { child.kill("SIGTERM"); } catch {}
        recordSandboxLog(String(ctx.user._id), String(ctx.project._id), "stderr", "\n⏱ انتهت مهلة الأمر (120 ثانية)\n");
      }, 120000);
      child.on("exit", (code) => {
        clearTimeout(timeout);
        recordSandboxLog(String(ctx.user._id), String(ctx.project._id), code === 0 ? "stdout" : "stderr", `\n⏹ انتهى الأمر (كود: ${code})\n`);
      });
      res.json({ success: true, command: safeCommand });
    } catch (err: any) {
      res.status(400).json({ error: err.message || "الأمر غير مسموح" });
    }
  });

  app.post("/api/sandbox/projects/:id/start", async (req: Request, res: Response) => {
    const ctx = await requireProjectAccess(req, res);
    if (!ctx) return;
    try {
      const { synchronizeSaasWorkspace } = await import("./domains/saas-builder/workspace");
      await synchronizeSaasWorkspace(ctx.project);
      const { startProcess } = await import("./sandbox-runner");
      const { SandboxProjectModel, SandboxEnvVarModel } = await import("./models");
      const pid = String(ctx.project._id);

      const envDocs = await SandboxEnvVarModel.find({ projectId: ctx.project._id }).lean();
      const env: Record<string, string> = {};
      for (const doc of envDocs as any[]) {
        try { env[doc.key] = decrypt(doc.value, doc.iv); } catch {}
      }

      const shouldInstall = req.body.install !== false && ctx.project.installCmd;
      const result = await startProcess(pid, String(ctx.user._id), {
        startCmd: ctx.project.startCmd,
        installCmd: shouldInstall ? ctx.project.installCmd : undefined,
        env,
        runtime: ctx.project.runtime,
      });

      await SandboxProjectModel.findByIdAndUpdate(ctx.project._id, {
        status: "running",
        port: result.port,
        lastStartedAt: new Date(),
      });

      res.json({ success: true, port: result.port, pid: result.pid });
    } catch (err: any) {
      const { SandboxProjectModel } = await import("./models");
      await SandboxProjectModel.findByIdAndUpdate(ctx.project._id, { status: "error" });
      res.status(500).json({ error: err.message });
    }
  });

  app.post("/api/sandbox/projects/:id/stop", async (req: Request, res: Response) => {
    const ctx = await requireProjectAccess(req, res);
    if (!ctx) return;
    try {
      const { stopProcess } = await import("./sandbox-runner");
      const { SandboxProjectModel } = await import("./models");
      const oldPort = ctx.project.port;
      await stopProcess(String(ctx.project._id));
      if (oldPort) invalidateProxy(String(ctx.project._id), oldPort);
      await SandboxProjectModel.findByIdAndUpdate(ctx.project._id, {
        status: "stopped",
        port: null,
        lastStoppedAt: new Date(),
      });
      res.json({ success: true });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  app.post("/api/sandbox/projects/:id/restart", async (req: Request, res: Response) => {
    const ctx = await requireProjectAccess(req, res);
    if (!ctx) return;
    try {
      const { stopProcess, startProcess } = await import("./sandbox-runner");
      const { SandboxProjectModel, SandboxEnvVarModel } = await import("./models");
      const pid = String(ctx.project._id);
      await stopProcess(pid);

      const envDocs = await SandboxEnvVarModel.find({ projectId: ctx.project._id }).lean();
      const env: Record<string, string> = {};
      for (const doc of envDocs as any[]) {
        try { env[doc.key] = decrypt(doc.value, doc.iv); } catch {}
      }

      const result = await startProcess(pid, String(ctx.user._id), {
        startCmd: ctx.project.startCmd,
        env,
        runtime: ctx.project.runtime,
      });

      await SandboxProjectModel.findByIdAndUpdate(ctx.project._id, {
        status: "running",
        port: result.port,
        lastStartedAt: new Date(),
      });

      res.json({ success: true, port: result.port, pid: result.pid });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  app.post("/api/sandbox/projects/:id/build", async (req: Request, res: Response) => {
    const ctx = await requireProjectAccess(req, res);
    if (!ctx) return;
    try {
      const { spawn } = await import("child_process");
      const { SandboxEnvVarModel } = await import("./models");
      const { sanitizeCommand } = await import("./sandbox-runner");
      const { recordSandboxLog } = await import("./sandbox-runner");
      const pid = String(ctx.project._id);
      const projectDir = (await import("./sandbox-fs")).getProjectDir(pid);
      const buildCmd = ctx.project.buildCmd;

      if (!buildCmd) {
        return res.status(400).json({ error: "هذا المشروع لا يدعم البناء" });
      }

      // SEC-CRIT-002: Validate the build command against the allowlist before execution.
      // sanitizeCommand() rejects shell metacharacters (;|&`(){}!><) and unknown commands.
      let safeBuildCmd: string;
      try {
        safeBuildCmd = sanitizeCommand(buildCmd);
      } catch (validationErr: any) {
        return res.status(400).json({ error: `أمر البناء غير آمن: ${validationErr.message}` });
      }

      const envDocs = await SandboxEnvVarModel.find({ projectId: ctx.project._id }).lean();
      const projectEnv: Record<string, string> = {};
      for (const doc of envDocs as { key: string; value: string; iv: string }[]) {
        try { projectEnv[doc.key] = decrypt(doc.value, doc.iv); } catch {}
      }
      const { createSandboxEnvironment } = await import("./sandbox-env");
      const envVars = createSandboxEnvironment(pid, projectEnv, { PORT: String(ctx.project.port || "") });

      recordSandboxLog(String(ctx.user._id), pid, "stdout", `Running build: ${safeBuildCmd}`);

      // Use spawn (not exec) so the command is not processed by /bin/sh.
      // We pass it as a shell command to match original behavior but with the validated string.
      const buildProcess = spawn("/bin/sh", ["-c", safeBuildCmd], {
        cwd: projectDir,
        env: envVars,
        timeout: 120000,
      });
      buildProcess.stdout?.on("data", (d: Buffer) => recordSandboxLog(String(ctx.user._id), pid, "stdout", d.toString()));
      buildProcess.stderr?.on("data", (d: Buffer) => recordSandboxLog(String(ctx.user._id), pid, "stderr", d.toString()));
      buildProcess.on("exit", (code) => {
        if (code === 0) {
          recordSandboxLog(String(ctx.user._id), pid, "stdout", "Build completed successfully!");
        } else {
          recordSandboxLog(String(ctx.user._id), pid, "stderr", `Build failed with exit code ${code}`);
        }
      });
      buildProcess.on("error", (err) => {
        recordSandboxLog(String(ctx.user._id), pid, "stderr", `Build error: ${err.message}`);
      });

      res.json({ success: true, message: "Build started" });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      res.status(500).json({ error: message });
    }
  });

  // ── Running Status & Logs ────────────────────────────────────────────────

  app.get("/api/sandbox/projects/:id/status", async (req: Request, res: Response) => {
    const ctx = await requireProjectAccess(req, res);
    if (!ctx) return;
    try {
      const { isRunning, getProcessInfo } = await import("./sandbox-runner");
      const pid = String(ctx.project._id);
      const running = isRunning(pid);
      const proc = getProcessInfo(pid);
      res.json({
        projectId: pid,
        isRunning: running,
        port: running ? (proc?.port || ctx.project.port) : null,
        pid: proc?.pid || null,
        uptime: proc ? Date.now() - proc.startedAt : 0,
      });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  app.get("/api/sandbox/projects/:id/logs", async (req: Request, res: Response) => {
    const ctx = await requireProjectAccess(req, res);
    if (!ctx) return;
    try {
      const { getProcessInfo, getProcessLogs } = await import("./sandbox-runner");
      const pid = String(ctx.project._id);
      const proc = getProcessInfo(pid);
      const logs = getProcessLogs(pid);
      if (!proc) return res.json({ logs, message: "لا توجد عملية قيد التشغيل" });
      res.json({
        logs,
        pid: proc.pid,
        startedAt: proc.startedAt,
      });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // ── Env Vars ──────────────────────────────────────────────────────────────

  app.get("/api/sandbox/projects/:id/env", async (req: Request, res: Response) => {
    const ctx = await requireProjectAccess(req, res);
    if (!ctx) return;
    try {
      const { SandboxEnvVarModel } = await import("./models");
      const vars = await SandboxEnvVarModel.find({ projectId: ctx.project._id }).lean();
      const result = (vars as any[]).map((v) => ({
        id: String(v._id),
        key: v.key,
        value: (() => { try { return decrypt(v.value, v.iv); } catch { return "***"; } })(),
      }));
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  app.post("/api/sandbox/projects/:id/env", async (req: Request, res: Response) => {
    const ctx = await requireProjectAccess(req, res);
    if (!ctx) return;
    try {
      const { key, value } = req.body;
      if (!key) return res.status(400).json({ error: "اسم المتغير مطلوب" });
      const { SandboxEnvVarModel } = await import("./models");
      const { encrypted, iv } = encrypt(value || "");
      await SandboxEnvVarModel.findOneAndUpdate(
        { projectId: ctx.project._id, key },
        { value: encrypted, iv },
        { upsert: true, new: true }
      );
      res.json({ success: true });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // Copy deployment variables into the workspace when a project is opened.
  // Existing workspace values win, so opening the builder never overwrites a
  // secret that was already configured locally.
  app.post("/api/sandbox/projects/:id/env/import-deployment", async (req: Request, res: Response) => {
    const ctx = await requireProjectAccess(req, res);
    if (!ctx) return;
    try {
      const { synchronizeSaasWorkspace } = await import("./domains/saas-builder/workspace");
      const saasImported = await synchronizeSaasWorkspace(ctx.project);
      const { DeploymentProjectModel, SandboxEnvVarModel } = await import("./models");
      const requestedId = String(req.body?.deploymentProjectId || "").trim();
      const repo = parseGithubRepo(ctx.project.githubRepo);
      const query = requestedId
        ? { _id: requestedId }
        : repo
          ? { githubOwner: repo.owner, githubRepo: repo.repo }
          : null;

      if (!query) return res.json({ imported: saasImported, skipped: 0, reason: saasImported ? "تم ربط إعدادات النظام" : "لا يوجد مستودع مرتبط" });
      const deployment = await DeploymentProjectModel.findOne(query).sort({ updatedAt: -1 }).lean() as any;
      if (!deployment) return res.json({ imported: saasImported, skipped: 0, reason: saasImported ? "تم ربط إعدادات النظام" : "لا يوجد مشروع نشر مرتبط" });

      const isAdmin = ["admin", "manager", "cto"].includes(ctx.user.role);
      if (!isAdmin && String(deployment.ownerId) !== String(ctx.user._id || ctx.user.id)) {
        return res.status(403).json({ error: "لا تملك صلاحية نقل متغيرات هذا المشروع" });
      }

      const existing = await SandboxEnvVarModel.find({ projectId: ctx.project._id }).select("key").lean();
      const existingKeys = new Set((existing as any[]).map((item) => String(item.key || "").toUpperCase()));
      let imported = saasImported;
      let skipped = 0;
      for (const item of (deployment.envVars || []) as any[]) {
        const key = String(item?.key || "").trim();
        const value = String(item?.value || "");
        if (!key || !value || existingKeys.has(key.toUpperCase())) {
          skipped++;
          continue;
        }
        const { encrypted, iv } = encrypt(value);
        await SandboxEnvVarModel.create({ projectId: ctx.project._id, key, value: encrypted, iv });
        existingKeys.add(key.toUpperCase());
        imported++;
      }

      res.json({ imported, skipped, deploymentProjectId: String(deployment._id) });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  app.delete("/api/sandbox/projects/:id/env/:key", async (req: Request, res: Response) => {
    const ctx = await requireProjectAccess(req, res);
    if (!ctx) return;
    try {
      const { SandboxEnvVarModel } = await import("./models");
      await SandboxEnvVarModel.deleteOne({ projectId: ctx.project._id, key: req.params.key });
      res.json({ success: true });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  app.get("/api/sandbox/projects/:id/env/inspect", async (req: Request, res: Response) => {
    const ctx = await requireProjectAccess(req, res);
    if (!ctx) return;
    try {
      const { SandboxEnvVarModel } = await import("./models");
      const existing = await SandboxEnvVarModel.find({ projectId: ctx.project._id }).select("key").lean();
      const existingKeys = new Set((existing as any[]).map((item) => String(item.key || "").toUpperCase()));
      const suggestions = await inspectProjectEnvironment(String(ctx.project._id), existingKeys);
      res.json({
        project: {
          runtime: ctx.project.runtime,
          template: ctx.project.template,
          buildCmd: ctx.project.buildCmd,
          startCmd: ctx.project.startCmd,
        },
        suggestions,
      });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  app.post("/api/sandbox/projects/:id/env/generate", async (req: Request, res: Response) => {
    const ctx = await requireProjectAccess(req, res);
    if (!ctx) return;
    try {
      const key = String(req.body?.key || "").trim().toUpperCase();
      if (!LOCAL_SECRET_KEYS.has(key)) {
        return res.status(400).json({ error: "لا يمكن توليد مفاتيح مزودي الخدمات تلقائياً. أدخلها من لوحة المزود." });
      }
      const { SandboxEnvVarModel } = await import("./models");
      const { encrypted, iv } = encrypt(crypto.randomBytes(48).toString("base64url"));
      await SandboxEnvVarModel.findOneAndUpdate(
        { projectId: ctx.project._id, key },
        { value: encrypted, iv },
        { upsert: true, new: true },
      );
      res.json({ success: true, key });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // ── AI Code Generation ────────────────────────────────────────────────────

  app.post("/api/sandbox/:id/ai/agent", async (req: Request, res: Response) => {
    const ctx = await requireProjectAccess(req, res);
    if (!ctx) return;
    try {
      const prompt = String(req.body?.prompt || "").trim();
      if (!prompt) return res.status(400).json({ error: "وصف المهمة مطلوب" });
      const selectedElement = req.body?.selectedElement;
      const selectionContext = selectedElement && typeof selectedElement === "object"
        ? `\n\nالعنصر المحدد من المعاينة:
${JSON.stringify({
  tagName: String(selectedElement.tagName || "").slice(0, 40),
  selector: String(selectedElement.selector || "").slice(0, 500),
  text: String(selectedElement.text || "").slice(0, 500),
  className: String(selectedElement.className || "").slice(0, 500),
  ariaLabel: String(selectedElement.ariaLabel || "").slice(0, 200),
}, null, 2)}
استخدم هذا الوصف لتحديد ملف المصدر المناسب، ولا تكتفِ بتعديل HTML الناتج داخل المعاينة.`
        : "";

      const { SandboxEnvVarModel, SandboxProjectModel } = await import("./models");
      const { getProcessLogs, isRunning, startProcess } = await import("./sandbox-runner");
      const pid = String(ctx.project._id);
      const envDocs = await SandboxEnvVarModel.find({ projectId: ctx.project._id }).lean();
      const env: Record<string, string> = {};
      for (const doc of envDocs as any[]) {
        try { env[doc.key] = decrypt(doc.value, doc.iv); } catch {}
      }

      const result = await runSandboxAgent({
        projectId: pid,
        prompt: `${prompt}${selectionContext}`,
        maxIterations: Number(req.body?.maxIterations) || 4,
        autoRun: req.body?.autoRun !== false,
        env,
        log: (entry) => {
          recordSandboxLog(String(ctx.user._id), pid, entry.stream, entry.text);
        },
        startProject: async (startCmd) => {
          const command = startCmd || ctx.project.startCmd;
          if (!command) return { running: false, output: "لا يوجد أمر تشغيل للمشروع" };
          try {
            const started = await startProcess(pid, String(ctx.user._id), {
              startCmd: command,
              env,
              runtime: ctx.project.runtime,
            });
            await new Promise((resolve) => setTimeout(resolve, 1800));
            const running = isRunning(pid);
            const output = getProcessLogs(pid).slice(-30).map((entry) => entry.text).join("");
            await SandboxProjectModel.findByIdAndUpdate(ctx.project._id, {
              status: running ? "running" : "error",
              port: running ? started.port : null,
              lastStartedAt: running ? new Date() : undefined,
            });
            return { running, port: running ? started.port : undefined, output };
          } catch (error: any) {
            return { running: false, output: error.message || String(error) };
          }
        },
      });

      if (result.projectConfig && Object.keys(result.projectConfig).length) {
        await SandboxProjectModel.findByIdAndUpdate(ctx.project._id, result.projectConfig);
      }
      res.json({ mode: "agent", agent: result });
    } catch (err: any) {
      res.status(500).json({ error: err.message || "تعذر تشغيل الوكيل" });
    }
  });

  // Run the workspace build synchronously before handing the project to the
  // deployment provider. This keeps the deploy button honest: a provider
  // request is never started when the current source cannot build locally.
  app.post("/api/sandbox/projects/:id/preflight", async (req: Request, res: Response) => {
    const ctx = await requireProjectAccess(req, res);
    if (!ctx) return;
    try {
      const { readFile, getProjectDir } = await import("./sandbox-fs");
      const { SandboxEnvVarModel } = await import("./models");
      const { sanitizeCommand } = await import("./sandbox-runner");
      const { spawn } = await import("child_process");

      let buildCmd = String(ctx.project.buildCmd || "").trim();
      if (!buildCmd) {
        try {
          const packageJson = JSON.parse(readFile(String(ctx.project._id), "package.json"));
          if (packageJson?.scripts?.build) buildCmd = "npm run build";
        } catch {
          // Static and runtime-only projects do not have a build step.
        }
      }

      if (!buildCmd) {
        return res.json({
          success: true,
          skipped: true,
          command: "",
          output: "لا يوجد أمر بناء لهذا المشروع؛ تم تجاوز الفحص.",
        });
      }

      let safeBuildCmd: string;
      try {
        safeBuildCmd = sanitizeCommand(buildCmd);
      } catch (error: any) {
        return res.status(400).json({ error: `أمر البناء غير آمن: ${error.message}` });
      }

      const envDocs = await SandboxEnvVarModel.find({ projectId: ctx.project._id }).lean();
      const projectEnv: Record<string, string> = {};
      const secretValues: string[] = [];
      for (const doc of envDocs as { key: string; value: string; iv: string }[]) {
        try {
          const value = decrypt(doc.value, doc.iv);
          projectEnv[doc.key] = value;
          if (value.length >= 4) secretValues.push(value);
        } catch {
          // An unreadable optional variable must not prevent build diagnostics.
        }
      }
      const { createSandboxEnvironment } = await import("./sandbox-env");
      const env = createSandboxEnvironment(String(ctx.project._id), projectEnv, { PORT: String(ctx.project.port || "") });

      const result = await new Promise<{ success: boolean; output: string }>((resolve) => {
        const child = spawn("/bin/sh", ["-c", safeBuildCmd], {
          cwd: getProjectDir(String(ctx.project._id)),
          env,
          stdio: ["ignore", "pipe", "pipe"],
        });
        let output = "";
        let settled = false;
        const redact = (text: string) => secretValues.reduce(
          (value, secret) => value.split(secret).join("[REDACTED]"),
          text,
        );
        const append = (chunk: Buffer) => {
          output = `${output}${chunk.toString()}`.slice(-24_000);
        };
        const finish = (success: boolean, suffix = "") => {
          if (settled) return;
          settled = true;
          clearTimeout(timeout);
          output = redact(`${output}${suffix}`).slice(-24_000);
          resolve({ success, output });
        };
        const timeout = setTimeout(() => {
          try { child.kill("SIGTERM"); } catch {}
          finish(false, "\n⏱ انتهت مهلة فحص البناء (120 ثانية)");
        }, 120_000);
        child.stdout?.on("data", append);
        child.stderr?.on("data", append);
        child.on("error", (error) => finish(false, `\n${error.message}`));
        child.on("close", (code) => finish(code === 0, `\nانتهى الفحص (كود: ${code ?? "unknown"})`));
      });

      if (!result.success) {
        return res.status(422).json({
          success: false,
          skipped: false,
          command: safeBuildCmd,
          output: result.output,
          error: "فشل فحص البناء؛ أصلح الأخطاء قبل النشر.",
        });
      }
      return res.json({
        success: true,
        skipped: false,
        command: safeBuildCmd,
        output: result.output,
      });
    } catch (err: any) {
      res.status(500).json({ error: err.message || "تعذر فحص المشروع قبل النشر" });
    }
  });

  app.post("/api/sandbox/:id/ai/generate", async (req: Request, res: Response) => {
    const ctx = await requireProjectAccess(req, res);
    if (!ctx) return;
    try {
      const { prompt, targetFile, mode } = req.body;
      if (!prompt) return res.status(400).json({ error: "الأمر مطلوب" });

      const validModes = ["create", "edit", "explain", "full-project"];
      const activeMode = validModes.includes(mode) ? mode : "create";

      const { client: openai, model: sandboxModel } = await getOpenAIClient();
      const { listTree, readFile, writeFile } = await import("./sandbox-fs");
      const pid = String(ctx.project._id);

      const tree = listTree(pid, "", 2);
      const treeStr = JSON.stringify(tree.map((e: any) => e.path), null, 2);

      let existingCode = "";
      if (targetFile && (activeMode === "edit" || activeMode === "explain")) {
        try { existingCode = readFile(pid, targetFile); } catch {}
      }

      if (activeMode === "full-project") {
        const completion = await openai.chat.completions.create({
          model: sandboxModel,
          messages: [
            {
              role: "system",
              content: `أنت مساعد QIROX Studio لتوليد هيكل مشاريع كاملة.
الملفات الحالية: ${treeStr}
أرجع JSON فقط بهذا الشكل:
{
  "files": { "path/file.ext": "محتوى الملف" },
  "startCmd": "أمر التشغيل",
  "installCmd": "أمر التثبيت",
  "entryFile": "الملف الرئيسي"
}
لا تضف أي شرح خارج JSON.`,
            },
            { role: "user", content: prompt },
          ],
          temperature: 0.3,
          max_tokens: 8000,
        });

        let raw = completion.choices[0]?.message?.content?.trim() || "{}";
        raw = raw.replace(/^```[\w]*\n?/, "").replace(/\n?```$/, "");
        const scaffold = JSON.parse(raw);

        const { SandboxProjectModel } = await import("./models");
        let filesCreated = 0;

        if (scaffold.files && typeof scaffold.files === "object") {
          for (const [fp, content] of Object.entries(scaffold.files)) {
            writeFile(pid, fp, String(content));
            filesCreated++;
          }
        }

        const updates: Record<string, any> = {};
        if (scaffold.startCmd) updates.startCmd = scaffold.startCmd;
        if (scaffold.installCmd) updates.installCmd = scaffold.installCmd;
        if (scaffold.entryFile) updates.entryFile = scaffold.entryFile;
        if (Object.keys(updates).length > 0) {
          await SandboxProjectModel.findByIdAndUpdate(ctx.project._id, updates);
        }

        await syncDiskToDb(pid, ctx.project._id);

        return res.json({ success: true, mode: "full-project", filesCreated, tokens: completion.usage?.total_tokens || 0 });
      }

      if (activeMode === "explain") {
        const completion = await openai.chat.completions.create({
          model: sandboxModel,
          messages: [
            {
              role: "system",
              content: "أنت مساعد برمجي خبير. اشرح الكود التالي بالعربية بشكل واضح ومختصر.",
            },
            { role: "user", content: `اشرح هذا الكود${targetFile ? ` (${targetFile})` : ""}:\n\`\`\`\n${existingCode || prompt}\n\`\`\`\n\n${prompt}` },
          ],
          temperature: 0.3,
          max_tokens: 2000,
        });

        return res.json({
          explanation: completion.choices[0]?.message?.content?.trim() || "",
          mode: "explain",
          tokens: completion.usage?.total_tokens || 0,
        });
      }

      const systemPrompt = `أنت مساعد برمجي خبير في QIROX Studio. أنشئ كود نظيف وجاهز للتشغيل.
الملفات الحالية في المشروع: ${treeStr}
${activeMode === "edit" ? "المطلوب تعديل الكود الموجود وإرجاع النسخة المعدّلة بالكامل." : "أنشئ كود جديد."}
أرجع الكود فقط بدون أي شرح أو تعليقات إضافية.
لا تستخدم markdown code fences.`;

      const userMsg = existingCode
        ? `الكود الحالي في ${targetFile || "الملف"}:\n\`\`\`\n${existingCode}\n\`\`\`\n\nالمطلوب: ${prompt}`
        : `أنشئ كود ${targetFile ? `للملف ${targetFile}` : ""}: ${prompt}`;

      const completion = await openai.chat.completions.create({
        model: sandboxModel,
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userMsg },
        ],
        temperature: 0.3,
        max_tokens: 4000,
      });

      let code = completion.choices[0]?.message?.content?.trim() || "";
      code = code.replace(/^```[\w]*\n?/, "").replace(/\n?```$/, "");

      if (targetFile) {
        writeFile(pid, targetFile, code);
        const { SandboxFileModel } = await import("./models");
        await SandboxFileModel.findOneAndUpdate(
          { projectId: ctx.project._id, path: targetFile },
          {
            type: "file",
            content: code,
            size: Buffer.byteLength(code),
            hash: crypto.createHash("md5").update(code).digest("hex"),
            syncedAt: new Date(),
          },
          { upsert: true }
        );
      }

      res.json({ code, targetFile, mode: activeMode, tokens: completion.usage?.total_tokens || 0 });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // ── ZIP Download / Import ─────────────────────────────────────────────────

  app.get("/api/sandbox/projects/:id/download", async (req: Request, res: Response) => {
    const ctx = await requireProjectAccess(req, res);
    if (!ctx) return;
    try {
      const pid = String(ctx.project._id);

      // Sync files from DB to disk before archiving
      await syncDbToDisk(pid, ctx.project._id);

      const archiver = (await import("archiver")).default;
      const { getProjectDir, ensureProjectDir } = await import("./sandbox-fs");
      ensureProjectDir(pid);
      const dir = getProjectDir(pid);

      res.setHeader("Content-Type", "application/zip");
      res.setHeader("Content-Disposition", `attachment; filename="${ctx.project.name}.zip"`);

      const archive = archiver("zip", { zlib: { level: 6 } });

      archive.on("error", (err: Error) => {
        if (!res.headersSent) res.status(500).json({ error: err.message });
      });

      archive.pipe(res);
      archive.directory(dir, false, (entry: any) => {
        if (entry.name.startsWith("node_modules/") || entry.name.startsWith(".git/")) return false;
        return entry;
      });
      await archive.finalize();
    } catch (err: any) {
      if (!res.headersSent) res.status(500).json({ error: err.message });
    }
  });

  app.post("/api/sandbox/projects/:id/import-zip", async (req: Request, res: Response) => {
    const ctx = await requireProjectAccess(req, res);
    if (!ctx) return;
    try {
      const multer = (await import("multer")).default;
      const upload = multer({ limits: { fileSize: 50 * 1024 * 1024 }, storage: multer.memoryStorage() }).single("file");

      upload(req as any, res as any, async (err: any) => {
        if (err) return res.status(400).json({ error: err.message });
        if (!(req as any).file) return res.status(400).json({ error: "ملف ZIP مطلوب" });

        const { Readable } = await import("stream");
        const unzipper = await import("unzipper");
        const { writeFile } = await import("./sandbox-fs");
        const pid = String(ctx.project._id);

        let count = 0;
        let totalSize = 0;
        const MAX_FILES = 500;
        const MAX_TOTAL_SIZE = 100 * 1024 * 1024;
        const stream = Readable.from((req as any).file.buffer);
        const zip = stream.pipe(unzipper.Parse());

        const fs = await import("fs");
        const pathMod = await import("path");
        const { safePath, ensureProjectDir } = await import("./sandbox-fs");
        ensureProjectDir(pid);

        for await (const entry of zip) {
          const filePath = (entry as any).path;
          if (count >= MAX_FILES) { (entry as any).autodrain(); continue; }
          if ((entry as any).type === "File" && !filePath.includes("node_modules/") && !filePath.includes(".git/")) {
            const buf: Buffer = await (entry as any).buffer();
            totalSize += buf.length;
            if (totalSize > MAX_TOTAL_SIZE) break;
            const absPath = safePath(pid, filePath);
            fs.mkdirSync(pathMod.dirname(absPath), { recursive: true });
            fs.writeFileSync(absPath, buf);
            count++;
          } else {
            (entry as any).autodrain();
          }
        }

        await syncDiskToDb(pid, ctx.project._id);

        res.json({ success: true, filesImported: count });
      });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // ── GitHub Integration ────────────────────────────────────────────────────

  app.get("/api/sandbox/projects/:id/github/v2/diff", async (req: Request, res: Response) => {
    const ctx = await requireProjectAccess(req, res);
    if (!ctx) return;
    try {
      const { getFlags, FeatureFlag } = await import("./infrastructure");
      if (!getFlags().isEnabled(FeatureFlag.QIROX_BUILD_GITHUB_V2)) {
        return res.status(404).json({ error: "مراجعة GitHub الجديدة غير مفعلة في هذه البيئة." });
      }
      const review = await inspectSandboxGitChanges(String(ctx.project._id), ctx.project);
      res.json({
        ...review,
        canPush: !review.isClean && review.blocked.length === 0,
      });
    } catch (err: any) {
      res.status(500).json({ error: err.message || "تعذر فحص تغييرات GitHub" });
    }
  });

  app.post("/api/sandbox/projects/:id/github/v2/import", async (req: Request, res: Response) => {
    const ctx = await requireProjectAccess(req, res);
    if (!ctx) return;
    try {
      const { getFlags, FeatureFlag } = await import("./infrastructure");
      if (!getFlags().isEnabled(FeatureFlag.QIROX_BUILD_GITHUB_V2)) {
        return res.status(404).json({ error: "ربط GitHub الجديد غير مفعّل في هذه البيئة." });
      }
      if (req.body?.pat) {
        return res.status(400).json({ error: "لا ترسل رموز GitHub داخل الطلب؛ اربط الحساب من زر الاتصال." });
      }
      const { repoUrl, branch, replaceExisting } = req.body || {};
      if (!repoUrl) return res.status(400).json({ error: "رابط المستودع مطلوب" });
      const { simpleGit } = await import("simple-git");
      const { ensureProjectDir, getProjectDir, listTree } = await import("./sandbox-fs");
      const { getGitHubCloneUrls, normalizeGitBranch, projectHasVisibleFiles, replaceDirectoryFromClone, sanitizeGitOperationError } = await import("./sandbox-git-ops");
      const { SandboxProjectModel } = await import("./models");
      const { resolveGitHubToken } = await import("./github-repositories");
      const pid = String(ctx.project._id);
      if (projectHasVisibleFiles(listTree(pid, "", 20)) && replaceExisting !== true) {
        return res.status(409).json({ error: "استيراد هذا المستودع سيستبدل ملفات مساحة العمل. أكد الاستبدال أولاً." });
      }
      const token = await resolveGitHubToken(req);
      const urls = getGitHubCloneUrls(repoUrl, token);
      const selectedBranch = normalizeGitBranch(branch || "main");
      ensureProjectDir(pid);
      const dir = getProjectDir(pid);
      await replaceDirectoryFromClone(
        dir,
        async (temporaryPath) => {
          await simpleGit().clone(urls.cloneUrl, temporaryPath, ["--branch", selectedBranch, "--depth", "1"]);
          const importedGit = simpleGit(temporaryPath);
          await importedGit.remote(["set-url", "origin", urls.publicUrl]);
        },
        async () => {
          await syncDiskToDb(pid, ctx.project._id);
          await inferProjectCommands(pid, ctx.project._id);
        },
        async () => {
          await syncDiskToDb(pid, ctx.project._id);
        },
      );
      await SandboxProjectModel.findByIdAndUpdate(ctx.project._id, {
        githubRepo: urls.publicUrl,
        githubBranch: selectedBranch,
        githubWorkingBranch: "",
      });
      res.json({ success: true, repository: urls.publicUrl, baseBranch: selectedBranch });
    } catch (err: any) {
      const { sanitizeGitOperationError } = await import("./sandbox-git-ops");
      const token = await import("./github-repositories").then(({ resolveGitHubToken }) => resolveGitHubToken(req).catch(() => ""));
      res.status((err as any)?.status || 500).json({ error: sanitizeGitOperationError(err, token) });
    }
  });

  app.post("/api/sandbox/projects/:id/github/v2/push", async (req: Request, res: Response) => {
    const ctx = await requireProjectAccess(req, res);
    if (!ctx) return;
    let git: any = null;
    let publicRepoUrl = "";
    let token = "";
    try {
      const { getFlags, FeatureFlag } = await import("./infrastructure");
      if (!getFlags().isEnabled(FeatureFlag.QIROX_BUILD_GITHUB_V2)) {
        return res.status(404).json({ error: "حفظ GitHub الآمن غير مفعّل في هذه البيئة." });
      }
      if (req.body?.pat || req.body?.repoUrl || req.body?.branch) {
        return res.status(400).json({ error: "المستودع والفرع والاعتماد تُحدّد من إعدادات مساحة العمل والاتصال الآمن." });
      }
      if (req.body?.confirmReview !== true || typeof req.body?.reviewHash !== "string") {
        return res.status(400).json({ error: "راجع الفرق الظاهر ثم أكّد الحفظ." });
      }
      const review = await inspectSandboxGitChanges(String(ctx.project._id), ctx.project);
      if (review.reviewHash !== req.body.reviewHash) {
        return res.status(409).json({ error: "تغيّرت الملفات بعد المراجعة. حدّث الفرق وراجعه من جديد." });
      }
      if (review.isClean) return res.status(409).json({ error: "لا توجد تغييرات للحفظ." });
      if (review.blocked.length) {
        return res.status(409).json({ error: "توجد ملفات أو قيم اعتماد يجب إزالتها قبل الحفظ.", blocked: review.blocked });
      }

      const { getGitHubCloneUrls, isProtectedGitBranch, normalizeGitBranch, sanitizeGitOperationError } = await import("./sandbox-git-ops");
      const { resolveGitHubToken, githubFetch } = await import("./github-repositories");
      const { getProjectDir } = await import("./sandbox-fs");
      const { SandboxProjectModel } = await import("./models");
      token = await resolveGitHubToken(req);
      if (!token) return res.status(409).json({ error: "اربط حساب GitHub أولاً قبل حفظ التغييرات." });
      const repository = parseGithubRepo(ctx.project.githubRepo);
      if (!repository) return res.status(409).json({ error: "اربط مستودع GitHub صالحًا بهذه المساحة أولاً." });
      const apiRepo = await githubFetch(
        `/repos/${encodeURIComponent(repository.owner)}/${encodeURIComponent(repository.repo)}`,
        token,
      );
      if (apiRepo?.permissions?.push === false) {
        return res.status(403).json({ error: "حساب GitHub المتصل لا يملك صلاحية الكتابة في هذا المستودع." });
      }
      const defaultBranch = String(apiRepo.default_branch || "main");
      const baseBranch = String(ctx.project.githubBranch || defaultBranch);
      const targetBranch = normalizeGitBranch(
        ctx.project.githubWorkingBranch || `qirox/workspace-${String(ctx.project._id).slice(-8)}`,
      );
      if (isProtectedGitBranch(targetBranch, baseBranch, defaultBranch)) {
        return res.status(409).json({ error: "لن تُرفع التغييرات إلى الفرع الأساسي؛ استخدم فرع مراجعة مستقل." });
      }

      try {
        const branchInfo = await githubFetch(
          `/repos/${encodeURIComponent(repository.owner)}/${encodeURIComponent(repository.repo)}/branches/${encodeURIComponent(targetBranch)}`,
          token,
        );
        if (branchInfo?.protected) return res.status(409).json({ error: "فرع المراجعة محمي؛ اختر فرع مراجعة آخر." });
      } catch (error: any) {
        if (error?.status !== 404) throw error;
      }

      const urls = getGitHubCloneUrls(ctx.project.githubRepo, token);
      publicRepoUrl = urls.publicUrl;
      git = (await import("simple-git")).simpleGit(getProjectDir(String(ctx.project._id)));
      const remotes = await git.getRemotes(true);
      if (!remotes.some((remote: any) => remote.name === "origin")) {
        await git.remote(["add", "origin", publicRepoUrl]);
      } else {
        await git.remote(["set-url", "origin", publicRepoUrl]);
      }
      await git.remote(["set-url", "origin", urls.cloneUrl]);

      const localBranches = await git.branchLocal();
      if (!localBranches.all.includes(targetBranch)) {
        const remoteBranches = await git.branch(["-r"]);
        if (remoteBranches.all.includes(`origin/${targetBranch}`)) {
          await git.fetch("origin", targetBranch);
          await git.checkout(["-b", targetBranch, `origin/${targetBranch}`]);
        } else {
          await git.checkoutLocalBranch(targetBranch);
        }
      } else {
        await git.checkout(targetBranch);
      }

      const afterCheckout = await inspectSandboxGitChanges(String(ctx.project._id), ctx.project);
      if (afterCheckout.diff !== review.diff || JSON.stringify(afterCheckout.files) !== JSON.stringify(review.files)) {
        return res.status(409).json({ error: "تغيّر الفرق عند فتح فرع المراجعة. حدّث المراجعة قبل الحفظ." });
      }
      await git.add(["--all"]);
      const staged = await git.status();
      if (!staged.staged?.length) return res.status(409).json({ error: "لم تعد هناك تغييرات جاهزة للحفظ." });
      const message = String(req.body?.commitMessage || "Save reviewed QIROX Build changes").trim().slice(0, 200);
      const commit = await git.commit(message || "Save reviewed QIROX Build changes");
      await git.push(["--set-upstream", "origin", targetBranch]);
      await SandboxProjectModel.findByIdAndUpdate(ctx.project._id, { githubWorkingBranch: targetBranch });

      let pullRequestUrl = "";
      let pullRequestWarning = "";
      try {
        const query = new URLSearchParams({
          state: "open",
          head: `${String(repository.owner)}:${targetBranch}`,
          base: baseBranch,
        });
        const openPulls = await githubFetch(
          `/repos/${encodeURIComponent(repository.owner)}/${encodeURIComponent(repository.repo)}/pulls?${query}`,
          token,
        );
        const pullRequest = Array.isArray(openPulls) && openPulls[0]
          ? openPulls[0]
          : await githubFetch(
              `/repos/${encodeURIComponent(repository.owner)}/${encodeURIComponent(repository.repo)}/pulls`,
              token,
              {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  title: `QIROX Build: ${String(ctx.project.name || "workspace").slice(0, 100)}`,
                  head: targetBranch,
                  base: baseBranch,
                  draft: true,
                  body: "Changes saved from QIROX Build after reviewing the workspace diff. This draft is not a production deployment.",
                }),
              },
            );
        pullRequestUrl = String(pullRequest?.html_url || "");
      } catch (error: any) {
        pullRequestWarning = sanitizeGitOperationError(error, token);
      }
      res.json({
        success: true,
        pushed: true,
        branch: targetBranch,
        commit: commit.commit || "",
        pullRequestUrl,
        pullRequestWarning,
      });
    } catch (err: any) {
      const { sanitizeGitOperationError } = await import("./sandbox-git-ops");
      res.status((err as any)?.status || 500).json({ error: sanitizeGitOperationError(err, token) });
    } finally {
      if (git && publicRepoUrl) {
        try { await git.remote(["set-url", "origin", publicRepoUrl]); } catch { /* do not retain a token in .git/config */ }
      }
    }
  });

  app.post("/api/sandbox/projects/:id/github/clone", async (req: Request, res: Response) => {
    const ctx = await requireProjectAccess(req, res);
    if (!ctx) return;
    try {
      const { repoUrl, branch, replaceExisting } = req.body;
      if (!repoUrl) return res.status(400).json({ error: "رابط المستودع مطلوب" });

      const { simpleGit } = await import("simple-git");
      const { ensureProjectDir, getProjectDir, listTree } = await import("./sandbox-fs");
      const { getGitHubCloneUrls, normalizeGitBranch, projectHasVisibleFiles, replaceDirectoryFromClone } = await import("./sandbox-git-ops");
      const { SandboxProjectModel } = await import("./models");
      const pid = String(ctx.project._id);

      if (projectHasVisibleFiles(listTree(pid, "", 20)) && replaceExisting !== true) {
        return res.status(409).json({ error: "استيراد هذا المستودع سيستبدل ملفات مساحة العمل. أكد الاستبدال أولاً." });
      }
      ensureProjectDir(pid);
      const dir = getProjectDir(pid);
      const urls = getGitHubCloneUrls(repoUrl);
      const selectedBranch = normalizeGitBranch(branch);
      await replaceDirectoryFromClone(
        dir,
        async (temporaryPath) => {
          await simpleGit().clone(urls.cloneUrl, temporaryPath, ["--branch", selectedBranch, "--depth", "1"]);
        },
        async () => {
          await syncDiskToDb(pid, ctx.project._id);
          await inferProjectCommands(pid, ctx.project._id);
        },
        async () => {
          await syncDiskToDb(pid, ctx.project._id);
        },
      );

      await SandboxProjectModel.findByIdAndUpdate(ctx.project._id, {
        githubRepo: urls.publicUrl,
        githubBranch: selectedBranch,
      });

      res.json({ success: true });
    } catch (err: any) {
      const { sanitizeGitOperationError } = await import("./sandbox-git-ops");
      res.status((err as any)?.status || 500).json({ error: sanitizeGitOperationError(err) });
    }
  });

  app.post("/api/sandbox/projects/:id/github/import", async (req: Request, res: Response) => {
    const ctx = await requireProjectAccess(req, res);
    if (!ctx) return;
    const { getFlags, FeatureFlag } = await import("./infrastructure");
    if (getFlags().isEnabled(FeatureFlag.QIROX_BUILD_GITHUB_V2)) {
      return res.status(409).json({ error: "استخدم ربط GitHub الآمن الجديد في مساحة العمل." });
    }
    try {
      const { repoUrl, branch, pat, replaceExisting } = req.body;
      if (!repoUrl) return res.status(400).json({ error: "رابط المستودع مطلوب" });

      const { simpleGit } = await import("simple-git");
      const { ensureProjectDir, getProjectDir, listTree } = await import("./sandbox-fs");
      const { getGitHubCloneUrls, normalizeGitBranch, projectHasVisibleFiles, replaceDirectoryFromClone, sanitizeGitOperationError } = await import("./sandbox-git-ops");
      const { SandboxProjectModel } = await import("./models");
      const pid = String(ctx.project._id);

      if (projectHasVisibleFiles(listTree(pid, "", 20)) && replaceExisting !== true) {
        return res.status(409).json({ error: "استيراد هذا المستودع سيستبدل ملفات مساحة العمل. أكد الاستبدال أولاً." });
      }
      ensureProjectDir(pid);
      const dir = getProjectDir(pid);
      const urls = getGitHubCloneUrls(repoUrl, String(pat || ""));
      const selectedBranch = normalizeGitBranch(branch);
      await replaceDirectoryFromClone(
        dir,
        async (temporaryPath) => {
          await simpleGit().clone(urls.cloneUrl, temporaryPath, ["--branch", selectedBranch, "--depth", "1"]);
          if (pat) {
            const localGit = simpleGit(temporaryPath);
            await localGit.remote(["set-url", "origin", urls.publicUrl]);
          }
        },
        async () => {
          await syncDiskToDb(pid, ctx.project._id);
          await inferProjectCommands(pid, ctx.project._id);
        },
        async () => {
          await syncDiskToDb(pid, ctx.project._id);
        },
      );

      await SandboxProjectModel.findByIdAndUpdate(ctx.project._id, {
        githubRepo: urls.publicUrl,
        githubBranch: selectedBranch,
      });

      res.json({ success: true });
    } catch (err: any) {
      const { sanitizeGitOperationError } = await import("./sandbox-git-ops");
      res.status((err as any)?.status || 500).json({ error: sanitizeGitOperationError(err, String(req.body?.pat || "")) });
    }
  });

  app.post("/api/sandbox/projects/:id/github/pull", async (req: Request, res: Response) => {
    const ctx = await requireProjectAccess(req, res);
    if (!ctx) return;
    try {
      const { simpleGit } = await import("simple-git");
      const { getProjectDir } = await import("./sandbox-fs");
      const dir = getProjectDir(String(ctx.project._id));
      const git = simpleGit(dir);
      const result = await git.pull();
      await syncDiskToDb(String(ctx.project._id), ctx.project._id);
      res.json({ success: true, summary: result.summary });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  app.post("/api/sandbox/projects/:id/github/push", async (req: Request, res: Response) => {
    const ctx = await requireProjectAccess(req, res);
    if (!ctx) return;
    const { getFlags, FeatureFlag } = await import("./infrastructure");
    if (getFlags().isEnabled(FeatureFlag.QIROX_BUILD_GITHUB_V2)) {
      return res.status(409).json({ error: "الحفظ المباشر متوقف أثناء تفعيل مراجعة GitHub الآمنة؛ استخدم زر المراجعة الجديد." });
    }
    let git: any = null;
    let safeRepoUrl = "";
    try {
      const { message, commitMessage, pat, repoUrl, branch } = req.body;
      const msg = commitMessage || message;
      const targetRepo = repoUrl || ctx.project.githubRepo;
      const targetBranch = branch || ctx.project.githubBranch || "main";
      if (!targetRepo) return res.status(400).json({ error: "رابط المستودع مطلوب" });
      safeRepoUrl = targetRepo;

      const { simpleGit } = await import("simple-git");
      const { getProjectDir } = await import("./sandbox-fs");
      const dir = getProjectDir(String(ctx.project._id));
      git = simpleGit(dir);
      let pushUrl = targetRepo;
      if (pat) {
        const url = new URL(targetRepo);
        url.username = pat;
        url.password = "x-oauth-basic";
        pushUrl = url.toString();
      }

      await git.remote(["set-url", "origin", pushUrl]);
      await git.add(".");
      await git.commit(msg || "Update from QIROX Sandbox");
      await git.push("origin", targetBranch);

      res.json({ success: true, pushed: true });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    } finally {
      if (git && safeRepoUrl) {
        try { await git.remote(["set-url", "origin", safeRepoUrl]); } catch { /* ensure PAT removed */ }
      }
    }
  });

  app.get("/api/sandbox/projects/:id/github/status", async (req: Request, res: Response) => {
    const ctx = await requireProjectAccess(req, res);
    if (!ctx) return;
    try {
      const { simpleGit } = await import("simple-git");
      const { getProjectDir } = await import("./sandbox-fs");
      const dir = getProjectDir(String(ctx.project._id));
      const git = simpleGit(dir);

      const [statusResult, logResult, branchResult] = await Promise.all([
        git.status(),
        git.log({ maxCount: 5 }).catch(() => ({ all: [] })),
        git.branch().catch(() => ({ current: "unknown", all: [] })),
      ]);

      res.json({
        branch: branchResult.current,
        branches: branchResult.all,
        modified: statusResult.modified,
        created: statusResult.created,
        deleted: statusResult.deleted,
        staged: statusResult.staged,
        notAdded: statusResult.not_added,
        isClean: statusResult.isClean(),
        lastCommits: (logResult as any).all?.slice(0, 5).map((c: any) => ({
          hash: c.hash?.slice(0, 8),
          message: c.message,
          date: c.date,
          author: c.author_name,
        })) || [],
      });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // ── Preview Proxy ─────────────────────────────────────────────────────────

  app.use("/sandbox/:id/preview", async (req: Request, res: Response, next: any) => {
    try {
      const { SandboxProjectModel } = await import("./models");
      const project = await SandboxProjectModel.findById(req.params.id);
      if (!project || !project.port) return res.status(404).send("المشروع غير متاح");

      const authenticated = Boolean((req as any).isAuthenticated?.());
      const isOwner = authenticated && String((req as any).user?._id) === String(project.ownerId);
       const isAdmin = authenticated && ["admin", "manager", "cto"].includes((req as any).user?.role);
       const cookieName = `qirox_preview_${project._id}`;
       const { sandboxPreviewCookie } = await import("./sandbox-preview-cookie");
       const grant = verifyPreviewToken(String(req.query.token || "")) || verifyPreviewToken(sandboxPreviewCookie(req.headers.cookie, String(project._id)));
       const hasGrant = grant?.projectId === String(project._id);
       // A runtime preview is always private, even for a public project record.
       if (!isOwner && !isAdmin && !hasGrant) {
        return res.status(403).send("غير مصرّح");
      }
       res.setHeader("Referrer-Policy", "no-referrer");
       if (isOwner || isAdmin || hasGrant) {
         res.cookie(cookieName, generatePreviewToken(String(grant?.userId || (req as any).user._id), String(project._id)), {
           httpOnly: true, sameSite: req.secure ? "none" : "lax", secure: req.secure,
           partitioned: req.secure,
           path: `/sandbox/${project._id}/preview`, maxAge: PREVIEW_TOKEN_TTL,
         });
       }

      const { e2bRuntime } = await import("./sandbox-e2b");
      const remote = await e2bRuntime.preview(String(project._id));
      const hasScopedPreviewBase = Boolean(project.sourceProjectId && project.sourceOrderId)
        || /^(?:npx\s+)?vite\b/.test(String(project.startCmd || ""));
      // Do not forward QIROX's signed query grant to project code.
      const clean = new URL(req.url, "http://preview.invalid");
      clean.searchParams.delete("token");
      req.url = clean.pathname + clean.search;
      const proxy = createPrivatePreviewProxy({
        projectId: String(project._id), target: remote.url, token: remote.token,
        origin: `${req.protocol}://${req.get("host")}`, preserveBasePath: hasScopedPreviewBase,
      });
      proxy(req, res, next);
    } catch {
      res.status(500).send("خطأ في البروكسي");
    }
  });

  // ── Deployments ───────────────────────────────────────────────────────────

  app.get("/api/sandbox/projects/:id/deployments", async (req: Request, res: Response) => {
    const ctx = await requireProjectAccess(req, res);
    if (!ctx) return;
    try {
      const { SandboxDeploymentModel } = await import("./models");
      const deployments = await SandboxDeploymentModel.find({ projectId: ctx.project._id })
        .sort({ createdAt: -1 })
        .limit(10)
        .lean();
      res.json(deployments.map((d: any) => ({ ...d, id: String(d._id), _id: undefined, __v: undefined })));
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  app.post("/api/sandbox/projects/:id/deploy", async (req: Request, res: Response) => {
    const ctx = await requireProjectAccess(req, res);
    if (!ctx) return;
    try {
      const { SandboxDeploymentModel } = await import("./models");
      const deployment = await SandboxDeploymentModel.create({
        projectId: ctx.project._id,
        deployedBy: ctx.user._id || ctx.user.id,
        version: req.body.version || "1.0.0",
        status: "pending",
      });
      res.status(201).json({ id: String(deployment._id), status: "pending" });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // ── Admin ─────────────────────────────────────────────────────────────────

  app.get("/api/sandbox/admin/running", async (req: Request, res: Response) => {
    const user = requireAdmin(req, res);
    if (!user) return;
    try {
      const { getAllRunning } = await import("./sandbox-runner");
      res.json(getAllRunning());
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  app.post("/api/sandbox/admin/stop-all", async (req: Request, res: Response) => {
    const user = requireAdmin(req, res);
    if (!user) return;
    try {
      const { stopAllProcesses } = await import("./sandbox-runner");
      await stopAllProcesses();
      res.json({ success: true });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // ── Templates ─────────────────────────────────────────────────────────────

  app.get("/api/sandbox/templates", (_req: Request, res: Response) => {
    const list = Object.entries(TEMPLATES).map(([key, tmpl]) => ({
      id: key,
      name: key.charAt(0).toUpperCase() + key.slice(1),
      entryFile: tmpl.entryFile,
      files: Object.keys(tmpl.files),
    }));
    res.json(list);
  });

  // ── Preview Token ──────────────────────────────────────────────────────────

  app.post("/api/sandbox/projects/:id/preview-token", async (req: Request, res: Response) => {
    const ctx = await requireProjectAccess(req, res);
    if (!ctx) return;
    const token = generatePreviewToken(String(ctx.user._id), String(ctx.project._id));
    res.json({ token, expiresIn: PREVIEW_TOKEN_TTL });
  });

  // ── Route Aliases (/api/sandbox/:id/... → /api/sandbox/projects/:id/...) ──
  app.use("/api/sandbox/:id", (req: Request, res: Response, next: any) => {
    const sub = (req as any).path || "";
    if (sub === "" || sub === "/") return next();
    const reserved = ["/projects", "/admin", "/templates"];
    if (reserved.some((r) => sub.startsWith(r))) return next();
    const qs = req.originalUrl.includes("?") ? "?" + req.originalUrl.split("?")[1] : "";
    req.url = `/api/sandbox/projects/${req.params.id}${sub}${qs}`;
    req.originalUrl = req.url;
    app(req, res);
  });

  // ── WebSocket upgrade for sandbox preview ─────────────────────────────────
  if (httpServer) {
    httpServer.on("upgrade", async (req: any, socket: any, head: any) => {
      if (req.url?.startsWith("/sandbox/") && req.url?.includes("/preview")) {
        try {
          const match = req.url.match(/^\/sandbox\/([^/]+)\/preview/);
          if (!match) { socket.destroy(); return; }
          const projectId = match[1];
          const { SandboxProjectModel } = await import("./models");
          const project = await SandboxProjectModel.findById(projectId);
          if (!project || !project.port) { socket.destroy(); return; }

          {
            const token = new URL(req.url, "http://localhost").searchParams.get("token");
            // Vite uses its own query token. The parent's signed grant is in an
            // HttpOnly cookie scoped to this preview, including WebSocket requests.
            const { sandboxPreviewCookie } = await import("./sandbox-preview-cookie");
            const cookieToken = sandboxPreviewCookie(req.headers.cookie, projectId);
            const decoded = verifyPreviewToken(token || "") || verifyPreviewToken(cookieToken);
            if (!decoded || decoded.projectId !== projectId) { socket.destroy(); return; }

            const { UserModel } = await import("./models");
            const user = await UserModel.findById(decoded.userId);
            if (!user) { socket.destroy(); return; }
            const uid = String(user._id);
            const ownerId = String(project.ownerId);
            const isOwner = uid === ownerId;
            const isAdmin = ["admin", "manager", "cto"].includes(user.role);
            if (!isOwner && !isAdmin) { socket.destroy(); return; }
          }

          const { e2bRuntime } = await import("./sandbox-e2b");
          const remote = await e2bRuntime.preview(String(project._id));
          const hasScopedPreviewBase = Boolean(project.sourceProjectId && project.sourceOrderId)
            || /^(?:npx\s+)?vite\b/.test(String(project.startCmd || ""));
          const clean = new URL(req.url, "http://preview.invalid");
          clean.searchParams.delete("token");
          req.url = clean.pathname + clean.search;
          const proto = req.headers["x-forwarded-proto"] === "http" ? "http" : "https";
          const proxy = createPrivatePreviewProxy({
            projectId: String(project._id), target: remote.url, token: remote.token,
            origin: `${proto}://${req.headers.host}`, preserveBasePath: hasScopedPreviewBase,
          });
          (proxy as any).upgrade(req, socket, head);
        } catch {
          socket.destroy();
        }
      }
    });
  }
}
