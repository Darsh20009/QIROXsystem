import express, { type Request, Response, NextFunction } from "express";
import compression from "compression";
import { isBuilderDatabaseSetupRoute } from "./security-route-exceptions";
import { createProxyMiddleware, responseInterceptor } from "http-proxy-middleware";
import rateLimit from "express-rate-limit";
import { registerRoutes, registerInstallmentRoutes, runInstallmentLateCheck } from "./routes";
import { authenticateWebSocketRequest } from "./auth";
import { registerAiRoutes } from "./ai";
import { serveStatic } from "./static";
import { createServer } from "http";
import { connectToDatabase } from "./db";
import { WebSocketServer } from "ws";
import { registerSocket, unregisterSocket, pushToUser, getOnlineUsers, joinMeetRoom, leaveMeetRoom, getMeetRoomPeers, getMeetRoomPeerInfo, leaveAllMeetRooms, subscribeSandboxLogs, unsubscribeSandboxLogs, isRoomLocked, setRoomLocked, isBannedFromRoom, banFromRoom, getRoomHost, forceSetRoomHost, setActivePoll, getActivePoll, getAttendanceLog, addLockPending, removeLockPending, getLockPending } from "./ws";
import { initCronJobs } from "./cron";
import { startQMeetScheduler, registerQMeetRoutes, getQMeetMediaCapabilities } from "./qmeet";
import { registerSandboxRoutes } from "./sandbox-routes";
import { registerDeploymentCloudRoutes, registerSubdomainMiddleware } from "./deployment-cloud";
import { registerCrmRoutes } from "./domains/crm";
import { registerCrmV2Routes } from "./domains/crm-v2";
import { registerProposalV2Routes } from "./domains/proposal-v2";
import { registerEmployeeOperationsV2Routes } from "./domains/employee-operations-v2/routes";
import { registerDailyRoleBriefRoutes } from "./daily-role-brief";
import { registerApiDocsRoutes } from "./docs";
import { registerEmailMarketingRoutes, runDailyBulkCampaign, runWeeklyInterestedCollection } from "./email-marketing";
import mongoose from "mongoose";
import { cache } from "./cache";
import { connManager } from "./connection-manager";
import { createHash } from "crypto";
import { mkdirSync, existsSync } from "fs";
import path from "path";
// ── Sprint 002: Infrastructure layer (additive — zero downtime) ───────────────
import { initInfrastructure } from "./infrastructure";

// Vercel runs this application as a request-driven function. Keep the
// existing persistent-server behavior unchanged everywhere else.
const isVercelRuntime = process.env.VERCEL === "1" || Boolean(process.env.VERCEL_ENV);
const isVercelPreview = process.env.VERCEL_ENV === "preview";
const previewDatabaseUri = process.env.QIROX_PREVIEW_MONGODB_URI?.replace(/\s+/g, "");
const productionDatabaseUri = process.env.MONGODB_URI?.replace(/\s+/g, "");
const hasSafeVercelPreviewDatabase = !isVercelPreview
  || Boolean(previewDatabaseUri && previewDatabaseUri !== productionDatabaseUri);

// Vercel may apply one MONGODB_URI record to both Preview and Production.
// Preview must never fall back to that shared value.
if (isVercelPreview && hasSafeVercelPreviewDatabase && previewDatabaseUri) {
  process.env.MONGODB_URI = previewDatabaseUri;
}

// ── Beta Readiness: structured error capture ─────────────────────────────────
// Routes every unhandled error through the existing ConsoleLogger (registered
// in the DI container by initInfrastructure) when available, so production
// gets a single structured JSON error stream instead of ad-hoc console.error
// calls. Falls back to console.error before the container is ready (e.g.
// errors during the earliest boot steps) — behaviour is unchanged in that
// case, so this is purely additive.
//
// Optional Sentry-style capture: if SENTRY_DSN is set, the payload shape below
// (message/error/context) is exactly what @sentry/node's captureException
// expects, so wiring a real Sentry transport later is a one-line addition in
// this function — no call sites need to change. Not wired today (no Sentry
// package/DSN configured), left as a documented, additive-only next step in
// the Beta Readiness report.
// Populated once initInfrastructure() resolves (see below); undefined before
// that point or if bootstrap failed — logErrorEvent falls back to console.error.
let _structuredLogger: { error: (msg: string, opts?: any) => void } | undefined;

function logErrorEvent(message: string, err: any, context?: Record<string, unknown>): void {
  if (_structuredLogger) {
    _structuredLogger.error(message, { error: err, data: context });
    return;
  }
  console.error(`[${message}]`, err?.message || err, context ?? "");
}

if (!isVercelRuntime) {
  process.on("unhandledRejection", (reason: any, promise) => {
    logErrorEvent("UnhandledRejection", reason, { promise: String(promise) });
  });
  process.on("uncaughtException", (err: Error) => {
    logErrorEvent("UncaughtException", err);
  });
}

// Ensure required directories exist on startup
if (!isVercelRuntime) {
  try { mkdirSync("uploads", { recursive: true }); } catch {}
  try { mkdirSync("sandbox-projects", { recursive: true }); } catch {}
}

const app = express();
app.set("trust proxy", 1);
app.disable("x-powered-by");

// Gzip/Brotli compression — reduces response size by 60-80%, dramatically speeds up all API and static responses
app.use(compression({
  level: 6,             // balanced speed vs compression (1=fastest, 9=smallest)
  threshold: 1024,      // only compress responses > 1KB
  filter: (req, res) => {
    // Never compress SSE streams (WebSocket upgrades handled separately)
    const accept = req.headers["accept"] || "";
    if (accept.includes("text/event-stream")) return false;
    if (res.getHeader("Content-Type") === "text/event-stream") return false;
    return compression.filter(req, res);
  },
}));

const httpServer = createServer(app);
// Render recommends >= 120s to avoid intermittent connection resets
httpServer.keepAliveTimeout = 120000;
httpServer.headersTimeout = 125000; // slightly above keepAliveTimeout

declare module "http" {
  interface IncomingMessage {
    rawBody: unknown;
  }
}

app.use(
  express.json({
    // JSON endpoints should never be the path for large binary payloads.
    // Multipart uploads have their own explicit limits below.
    limit: "5mb",
    verify: (req, _res, buf) => {
      req.rawBody = buf;
    },
  }),
);

app.use(express.urlencoded({ extended: false }));

// ── Security Headers ──────────────────────────────────────────────────────────
app.use((req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  // The two remote proxy surfaces intentionally need to be frameable. The
  // application itself is frameable only by the same site and Replit preview
  // hosts, which preserves the preview while reducing clickjacking exposure.
  const isEmbeddedProxy = req.path.startsWith("/cafe-proxy") || req.path.startsWith("/ecommerce-proxy");
  if (!isEmbeddedProxy) {
    const externalScriptSources = process.env.NODE_ENV === "production"
      ? "'self' 'unsafe-inline' https://www.paypal.com https://www.paypalobjects.com"
      : "'self' 'unsafe-inline' 'unsafe-eval' https://www.paypal.com https://www.paypalobjects.com";
    res.setHeader("Content-Security-Policy",
      [
        "default-src 'self'",
        "base-uri 'self'",
        "object-src 'none'",
        "frame-src 'self' https://*.replit.dev https://*.replit.app https://*.repl.co https://www.paypal.com https://www.paypalobjects.com",
        "frame-ancestors 'self' https://*.replit.dev https://*.replit.app https://*.repl.co",
        "form-action 'self' https://www.paypal.com",
        "connect-src 'self' https: wss:",
        "img-src 'self' data: blob: https:",
        "font-src 'self' data: https://fonts.gstatic.com",
        "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
        `script-src ${externalScriptSources}`,
        "media-src 'self' blob: https:",
        "worker-src 'self' blob:",
        "manifest-src 'self'",
      ].join("; ")
    );
  } else {
    res.removeHeader("Content-Security-Policy");
    res.removeHeader("X-Frame-Options");
  }
  res.setHeader("X-XSS-Protection", "0");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");

  // Allow camera, microphone, and screen capture globally (required for WebRTC meeting rooms)
  // The app is a SPA — client-side routing means the initial document policy applies everywhere
  res.setHeader("Permissions-Policy", "camera=(self), microphone=(self), display-capture=(self), geolocation=(), interest-cohort=()");

  res.setHeader("X-Download-Options", "noopen");
  res.setHeader("X-DNS-Prefetch-Control", "off");
  // Only set HSTS in production to avoid dev issues
  if (process.env.NODE_ENV === "production") {
    res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  }
  next();
});

// ── Secret/probe path guard ───────────────────────────────────────────────────
// Do not expose decoy credentials or fake admin surfaces. Common secret and
// infrastructure probes terminate in the same generic 404 while a privacy-safe
// fingerprint is recorded for operational alerting.
const sensitiveProbePatterns: Array<[string, RegExp]> = [
  ["dotfile", /^\/(?:\.env(?:\.[^/]+)?|\.git(?:\/|$)|\.svn(?:\/|$)|\.hg(?:\/|$))/i],
  ["admin-tool", /^\/(?:wp-admin|wp-login\.php|phpmyadmin|pma|adminer)(?:\/|$)/i],
  ["diagnostic", /^\/(?:server-status|server-info|actuator|debug|trace)(?:\/|$)/i],
  ["backup", /\/(?:backup|backups|dump|database|db|credentials|secrets|private|keys)(?:\.(?:zip|tar|gz|sql|json)|\/|$)/i],
  ["config-file", /\/(?:composer\.(?:json|lock)|package-lock\.json|yarn\.lock|config\.json|\.npmrc)$/i],
];
const probeLogBuckets = new Map<string, { startedAt: number; count: number }>();
const probeBucketMs = 60_000;

app.use((req, res, next) => {
  let probePath = req.path;
  try {
    probePath = decodeURIComponent(probePath);
  } catch {
    // An invalid encoded path is itself not useful to route; leave it to the
    // normal Express error path instead of trying to normalize it.
  }
  const match = sensitiveProbePatterns.find(([, pattern]) => pattern.test(probePath));
  if (!match) return next();
  if (isBuilderDatabaseSetupRoute(req.method, probePath)) return next();
  // Native preview client modules are authorized by the preview grant below.
  // A source folder called "db" is not a platform database backup.
  const previewClientModule = /^\/sandbox\/[a-f0-9]{24}\/preview\/src\/(?:[^/]+\/)*[^/]+\.(?:[cm]?[jt]sx?|css|json)$/i.test(probePath)
    && !probePath.split("/").some(segment => segment === "." || segment === ".." || segment.startsWith("."));
  if (match[0] === "backup" && previewClientModule) return next();

  const [category] = match;
  const fingerprint = createHash("sha256")
    .update(`${req.ip}|${category}`)
    .digest("hex")
    .slice(0, 16);
  const now = Date.now();
  const bucket = probeLogBuckets.get(fingerprint);
  if (!bucket || now - bucket.startedAt >= probeBucketMs) {
    probeLogBuckets.set(fingerprint, { startedAt: now, count: 1 });
    console.warn(`[SecurityProbe] blocked category=${category} fingerprint=${fingerprint}`);
  } else {
    bucket.count += 1;
    if (bucket.count === 10) {
      console.warn(`[SecurityProbe] repeated category=${category} fingerprint=${fingerprint} count=10+`);
    }
  }
  return res.status(404).json({ error: "Not found" });
});

// ── Cafe Site Proxy (strips X-Frame-Options so pages can be embedded) ─────────
const CAFE_BASE = "https://cafe.qiroxstudio.online";
app.use(
  "/cafe-proxy",
  createProxyMiddleware({
    target: CAFE_BASE,
    changeOrigin: true,
    selfHandleResponse: true,
    pathRewrite: { "^/cafe-proxy": "" },
    on: {
      proxyRes: responseInterceptor(async (responseBuffer, proxyRes, _req, res) => {
        // Strip frame-blocking headers from both proxyRes and res
        delete proxyRes.headers["x-frame-options"];
        delete proxyRes.headers["content-security-policy"];
        delete proxyRes.headers["content-security-policy-report-only"];
        res.removeHeader("x-frame-options");
        res.removeHeader("X-Frame-Options");
        res.removeHeader("content-security-policy");
        res.removeHeader("Content-Security-Policy");
        res.removeHeader("content-security-policy-report-only");

        const contentType = proxyRes.headers["content-type"] || "";
        if (contentType.includes("text/html")) {
          let html = responseBuffer.toString("utf8");
          // Inject <base> so relative URLs resolve to the cafe domain
          if (!html.includes("<base ")) {
            html = html.replace("<head>", `<head><base href="${CAFE_BASE}/">`);
          }
          return html;
        }
        return responseBuffer;
      }),
    },
  })
);

// ── E-Commerce Site Proxy (strips X-Frame-Options so pages can be embedded) ───
const ECOMMERCE_BASE = "https://e-commerce.qiroxstudio.online";
app.use(
  "/ecommerce-proxy",
  createProxyMiddleware({
    target: ECOMMERCE_BASE,
    changeOrigin: true,
    selfHandleResponse: true,
    pathRewrite: { "^/ecommerce-proxy": "" },
    on: {
      proxyRes: responseInterceptor(async (responseBuffer, proxyRes, _req, res) => {
        delete proxyRes.headers["x-frame-options"];
        delete proxyRes.headers["content-security-policy"];
        delete proxyRes.headers["content-security-policy-report-only"];
        res.removeHeader("x-frame-options");
        res.removeHeader("X-Frame-Options");
        res.removeHeader("content-security-policy");
        res.removeHeader("Content-Security-Policy");
        res.removeHeader("content-security-policy-report-only");
        const contentType = proxyRes.headers["content-type"] || "";
        if (contentType.includes("text/html")) {
          let html = responseBuffer.toString("utf8");
          if (!html.includes("<base ")) {
            html = html.replace("<head>", `<head><base href="${ECOMMERCE_BASE}/">`);
          }
          return html;
        }
        return responseBuffer;
      }),
    },
  })
);

// ── E-Commerce API Proxy ──────────────────────────────────────────────────────
app.use(
  "/ecommerce-api",
  createProxyMiddleware({
    target: ECOMMERCE_BASE,
    changeOrigin: true,
    pathRewrite: { "^/ecommerce-api": "" },
    on: {
      proxyReq: (proxyReq, req) => {
        if (req.headers.cookie) {
          proxyReq.setHeader("Cookie", req.headers.cookie);
        }
      },
      proxyRes: (proxyRes, _req, res) => {
        const setCookie = proxyRes.headers["set-cookie"];
        if (setCookie) {
          const rewritten = setCookie.map((c) =>
            c.replace(/;\s*Domain=[^;]+/i, "")
          );
          res.setHeader("set-cookie", rewritten);
        }
      },
    },
  })
);

// ── Cafe API Proxy (same-origin bridge for the embedded cafe demo SPA) ────────
// The cafe-demo SPA sends API requests to /cafe-api/* — we forward them
// server-side so the browser never sees a CORS error.
app.use(
  "/cafe-api",
  createProxyMiddleware({
    target: CAFE_BASE,
    changeOrigin: true,
    pathRewrite: { "^/cafe-api": "" },
    on: {
      proxyReq: (proxyReq, req) => {
        // Forward the original host cookie so sessions work
        if (req.headers.cookie) {
          proxyReq.setHeader("Cookie", req.headers.cookie);
        }
      },
      proxyRes: (proxyRes, _req, res) => {
        // Rewrite Set-Cookie domain so the browser stores it under our domain
        const setCookie = proxyRes.headers["set-cookie"];
        if (setCookie) {
          const rewritten = setCookie.map((c) =>
            c.replace(/;\s*Domain=[^;]+/i, "")
          );
          res.setHeader("set-cookie", rewritten);
        }
      },
    },
  })
);

// ── Global API rate limiter — caps total requests per IP across all /api/ routes
// Per-route limiters (login, OTP, register, contact) remain in effect as stricter overrides.
const globalApiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,   // 15-minute window
  max: 500,                    // 500 requests per IP per window
  standardHeaders: true,
  legacyHeaders: false,
  skip: (req) => !req.path.startsWith("/api/"),
  message: { error: "تجاوزت الحد المسموح به من الطلبات، يرجى المحاولة لاحقاً" },
});
app.use(globalApiLimiter);

// Same-site Origin check for browser state-changing API requests. Native
// clients and server-to-server webhooks normally omit Origin and continue
// through their existing authentication/signature checks.
app.use((req, res, next) => {
  const isMutation = !["GET", "HEAD", "OPTIONS"].includes(req.method);
  if (!isMutation || !req.path.startsWith("/api/") || !req.headers.origin) return next();

  // Apple Sign In sends the form_post callback from Apple's origin rather
  // than from qiroxstudio.online. The OAuth strategy validates the provider
  // response; do not reject this provider callback with the app's browser
  // same-origin mutation check before passport can process it.
  if (req.method === "POST" && req.path === "/api/auth/apple/callback") {
    return next();
  }

  const origin = String(req.headers.origin).replace(/\/+$/, "");
  const host = String(req.headers.host || "").replace(/\/+$/, "");
  const expectedOrigin = `${req.secure ? "https" : "http"}://${host}`;
  const canonicalOrigins = new Set([
    expectedOrigin,
    "https://qiroxstudio.online",
    "https://www.qiroxstudio.online",
  ]);
  if (!canonicalOrigins.has(origin)) {
    return res.status(403).json({ error: "طلب من مصدر غير مصرح به" });
  }
  next();
});

// ── Anti-scraping / bot detection ─────────────────────────────────────────────
const suspiciousPatterns = [
  /sqlmap/i, /nikto/i, /nmap/i, /masscan/i, /havij/i,
  /acunetix/i, /burpsuite/i, /<script/i, /javascript:/i,
  /union.*select/i, /drop.*table/i, /insert.*into/i,
  /exec\s*\(/i, /eval\s*\(/i,
];
app.use((req, res, next) => {
  const ua = req.headers["user-agent"] || "";
  const isSuspicious = suspiciousPatterns.some(p => p.test(ua));
  if (isSuspicious) {
    return res.status(403).json({ error: "Access denied" });
  }
  next();
});

let reconnecting = false;
app.use(async (req, res, next) => {
  if (mongoose.connection.readyState === 1) return next();
  if (!hasSafeVercelPreviewDatabase) return next();

  if (req.method === "GET" && req.path.startsWith("/api/")) {
    if (!reconnecting) {
      reconnecting = true;
      console.warn("[MongoDB] Disconnected — attempting reconnection...");
      try {
        const uri = connManager.primaryUri || process.env.MONGODB_URI;
        if (uri) {
          await mongoose.connect(uri.replace(/\s+/g, ""), {
            serverSelectionTimeoutMS: 5000,
            socketTimeoutMS: 10000,
            connectTimeoutMS: 5000,
          });
          console.log("[MongoDB] Reconnected successfully");
        }
      } catch (err: any) {
        console.error("[MongoDB] Reconnection failed:", err.message);
      } finally {
        reconnecting = false;
      }
    }
  }

  next();
});

export function log(message: string, source = "express") {
  const formattedTime = new Date().toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
    hour12: true,
  });

  console.log(`${formattedTime} [${source}] ${message}`);
}

const wss = new WebSocketServer({
  noServer: true,
  maxPayload: 64 * 1024,
  perMessageDeflate: false,
  handleProtocols: (protocols) => protocols.has("qirox-auth") ? "qirox-auth" : false,
});

const QMEET_GUEST_ALLOWED_WS_MESSAGES = new Set([
  "ping",
  "webrtc_join",
  "webrtc_offer",
  "webrtc_answer",
  "webrtc_ice",
  "webrtc_leave",
  "webrtc_chat",
  "webrtc_media_state",
  "webrtc_raise_hand",
  "webrtc_reaction",
  "webrtc_screen_share",
  "webrtc_screen_share_request",
  "webrtc_draw",
  "webrtc_whiteboard_clear",
  "webrtc_poll_create",
  "webrtc_poll_vote",
  "webrtc_get_attendance",
  "webrtc_caption",
]);

wss.on("connection", (ws, _request, authenticatedUser: any) => {
  let userId: string | null = authenticatedUser?.id ? String(authenticatedUser.id) : null;
  const qmeetGuestAdmission = authenticatedUser?.qmeetGuestAdmission || null;
  let currentRoomId: string | null = null;

  if (!userId) {
    ws.close(1008, "Authentication required");
    return;
  }
  registerSocket(userId, ws);
  ws.send(JSON.stringify({ type: "online_users", users: getOnlineUsers() }));

  ws.on("message", (data) => {
    try {
      const msg = JSON.parse(data.toString());

      if (msg.type === "auth") {
        // Kept as a compatibility handshake for existing clients. The identity
        // is established from the authenticated session/device token above;
        // never trust a userId supplied by the browser.
        if (msg.userId && String(msg.userId) !== userId) {
          ws.close(1008, "Invalid identity");
        }
        return;
      }

      if (qmeetGuestAdmission) {
        const messageType = String(msg.type || "");
        if (!QMEET_GUEST_ALLOWED_WS_MESSAGES.has(messageType)) return;
        if (messageType === "ping") {
          // The global WebSocket heartbeat does not carry a room ID.
        } else if (messageType === "webrtc_join") {
          if (String(msg.roomId || "") !== qmeetGuestAdmission.roomId) {
            ws.close(1008, "Invalid meeting admission");
            return;
          }
        } else if (["webrtc_offer", "webrtc_answer", "webrtc_ice"].includes(messageType)) {
          if (
            currentRoomId !== qmeetGuestAdmission.roomId ||
            !getMeetRoomPeers(qmeetGuestAdmission.roomId).includes(String(msg.to || ""))
          ) return;
        } else if (
          messageType !== "webrtc_leave" &&
          String(msg.roomId || "") !== qmeetGuestAdmission.roomId
        ) {
          return;
        }
      }

      if (!userId) return;

      if (msg.type === "typing" && msg.toUserId) {
        pushToUser(String(msg.toUserId), { type: "typing", fromUserId: userId, isTyping: msg.isTyping });
        return;
      }

      if (msg.type === "voice_recording" && msg.toUserId) {
        pushToUser(String(msg.toUserId), { type: "voice_recording", fromUserId: userId, isRecording: msg.isRecording });
        return;
      }

      if (msg.type === "ping") {
        ws.send(JSON.stringify({ type: "pong" }));
        return;
      }

      // ── Sandbox Log Subscription ──────────────────────────────────────────
      if (msg.type === "sandbox_subscribe" && msg.projectId) {
        (async () => {
          try {
            const { SandboxProjectModel } = await import("./models");
            const { UserModel } = await import("./models");
            const project = await SandboxProjectModel.findById(msg.projectId);
            if (!project) { ws.send(JSON.stringify({ type: "sandbox_error", error: "المشروع غير موجود" })); return; }
            const ownerId = String(project.ownerId);
            if (ownerId !== userId) {
              const user = await UserModel.findById(userId);
              if (!user || (user.role !== "admin" && user.role !== "manager")) {
                ws.send(JSON.stringify({ type: "sandbox_error", error: "غير مصرح" }));
                return;
              }
            }
            subscribeSandboxLogs(userId, String(msg.projectId));
            ws.send(JSON.stringify({ type: "sandbox_subscribed", projectId: msg.projectId }));
             const { getProcessLogs } = await import("./sandbox-runner");
             for (const log of getProcessLogs(String(msg.projectId))) {
               ws.send(JSON.stringify({
                 type: "sandbox-log",
                 projectId: String(msg.projectId),
                 stream: log.stream,
                 text: log.text,
                 ts: log.ts,
               }));
             }
          } catch {
            ws.send(JSON.stringify({ type: "sandbox_error", error: "خطأ في الاشتراك" }));
          }
        })();
        return;
      }
      if (msg.type === "sandbox_unsubscribe" && msg.projectId) {
        unsubscribeSandboxLogs(userId, String(msg.projectId));
        return;
      }

      // ── WebRTC Meet Signaling ───────────────────────────────────────────────
      if (msg.type === "webrtc_join" && msg.roomId) {
        (async () => {
          const rId = String(msg.roomId);
          const uid = String(userId);

          if (qmeetGuestAdmission) {
            if (rId !== qmeetGuestAdmission.roomId || uid !== qmeetGuestAdmission.guestId) {
              ws.close(1008, "Invalid meeting admission");
              return;
            }
            try {
              const [{ QMeetingModel: QMF }, { isApprovedQMeetGuest }] = await Promise.all([
                import("./qmeet-db"),
                import("./qmeet-guest-admission"),
              ]);
              const meeting = await QMF().findOne({ roomName: rId });
              if (!isApprovedQMeetGuest(meeting, qmeetGuestAdmission)) {
                ws.close(1008, "Meeting admission expired");
                return;
              }
            } catch {
              ws.close(1011, "Meeting admission check failed");
              return;
            }
          }

          // ── Ban check ─────────────────────────────────────────────────────
          if (isBannedFromRoom(rId, uid)) {
            ws.send(JSON.stringify({ type: "webrtc_banned", roomId: rId }));
            return;
          }

          // ── Lock check → send to lock-lobby instead of blocking ────────────
          if (isRoomLocked(rId)) {
            const hostId = getRoomHost(rId);
            if (uid !== hostId) {
              // Add to lock-pending list and notify host
              addLockPending(rId, uid, msg.name || uid);
              ws.send(JSON.stringify({ type: "webrtc_lobby_waiting", roomId: rId, reason: "locked" }));
              // Notify host to approve/deny
              if (hostId) {
                pushToUser(hostId, {
                  type: "webrtc_lock_join_request",
                  roomId: rId,
                  userId: uid,
                  userName: msg.name || uid,
                });
              }
              return;
            }
          }

          // ── Lobby enforcement ─────────────────────────────────────────────
          try {
            const { QMeetingModel: QMF } = await import("./qmeet-db");
            const meeting = await QMF().findOne({ roomName: rId });
            if (meeting && meeting.lobbyEnabled) {
              const inParticipants = (meeting.participantIds || []).some((id: any) => String(id) === uid);
              const isHostUser = String(meeting.hostId) === uid;
              if (!inParticipants && !isHostUser) {
                const existing = (meeting.joinRequests || []).find((r: any) => String(r.userId) === uid && r.status === "pending");
                if (!existing) {
                  await QMF().findByIdAndUpdate(meeting._id, {
                    $push: { joinRequests: { userId: uid, userName: msg.name || uid, userEmail: "", userPhone: "", status: "pending", requestedAt: new Date() } }
                  });
                }
                ws.send(JSON.stringify({ type: "webrtc_lobby_waiting", roomId: rId, meetingId: String(meeting._id), meetingTitle: meeting.title }));
                pushToUser(String(meeting.hostId), {
                  type: "qmeet_join_request",
                  meetingId: String(meeting._id),
                  meetingTitle: meeting.title,
                  userId: uid,
                  userName: msg.name || uid,
                  userEmail: "", userPhone: "",
                  requestedAt: new Date().toISOString(),
                  message: `${msg.name || uid} يطلب الانضمام إلى الاجتماع: ${meeting.title}`,
                });
                return;
              }
            }
          } catch { /* on error, allow entry */ }

          // ── Normal join ───────────────────────────────────────────────────
          if (currentRoomId && currentRoomId !== rId) {
            const prevRoomId = currentRoomId;
            const wasHostPrev = getRoomHost(prevRoomId) === uid;
            const remaining = leaveMeetRoom(prevRoomId, uid);
            for (const peerId of remaining) {
              pushToUser(peerId, { type: "webrtc_peer_left", peerId: uid, roomId: prevRoomId });
            }
            if (wasHostPrev && remaining.length > 0) {
              const newHostId = remaining[0];
              forceSetRoomHost(prevRoomId, newHostId);
              for (const peerId of remaining) {
                pushToUser(peerId, { type: "webrtc_host_changed", newHostId, roomId: prevRoomId });
              }
            }
          }
          const mediaCapabilities = getQMeetMediaCapabilities();
          const roomPeersBeforeJoin = getMeetRoomPeers(rId);
          if (roomPeersBeforeJoin.length >= mediaCapabilities.maxParticipants) {
            ws.send(JSON.stringify({
              type: "webrtc_capacity_limit",
              roomId: rId,
              mode: mediaCapabilities.mode,
              maxParticipants: mediaCapabilities.maxParticipants,
              reason: mediaCapabilities.reason || "تم الوصول إلى الحد الآمن للاجتماع",
            }));
            return;
          }
          currentRoomId = rId;
          const existingPeers = joinMeetRoom(currentRoomId, uid, msg.name || uid, msg.photoUrl || "", msg.facingMode || "user");
          const hostId = getRoomHost(currentRoomId);
          const peerInfoList = getMeetRoomPeerInfo(currentRoomId).filter(p => p.userId !== uid);
          ws.send(JSON.stringify({
            type: "webrtc_peers",
            selfId: uid,
            peers: existingPeers,
            peerInfoList,
            roomId: currentRoomId,
            hostId,
            isLocked: isRoomLocked(currentRoomId),
            activePoll: (() => { const p = getActivePoll(currentRoomId!); return p ? { id: p.id, question: p.question, options: p.options, hostId: p.hostId } : null; })(),
          }));
          for (const peerId of existingPeers) {
            pushToUser(peerId, { type: "webrtc_peer_joined", peerId: uid, name: msg.name || uid, photoUrl: msg.photoUrl || "", facingMode: msg.facingMode || "user", roomId: currentRoomId });
          }
        })();
        return;
      }

      if (msg.type === "webrtc_offer" && msg.to && msg.offer) {
        pushToUser(String(msg.to), { type: "webrtc_offer", from: userId, offer: msg.offer });
        return;
      }

      if (msg.type === "webrtc_answer" && msg.to && msg.answer) {
        pushToUser(String(msg.to), { type: "webrtc_answer", from: userId, answer: msg.answer });
        return;
      }

      if (msg.type === "webrtc_ice" && msg.to && msg.candidate !== undefined) {
        pushToUser(String(msg.to), { type: "webrtc_ice", from: userId, candidate: msg.candidate });
        return;
      }

      if (msg.type === "webrtc_leave" && msg.roomId) {
        const rId = String(msg.roomId);
        if (qmeetGuestAdmission && (rId !== qmeetGuestAdmission.roomId || currentRoomId !== rId)) return;
        const wasHost = getRoomHost(rId) === userId;
        const remaining = leaveMeetRoom(rId, userId);
        for (const peerId of remaining) {
          pushToUser(peerId, { type: "webrtc_peer_left", peerId: userId, roomId: rId });
        }
        if (wasHost && remaining.length > 0) {
          const newHostId = remaining[0];
          forceSetRoomHost(rId, newHostId);
          for (const peerId of remaining) {
            pushToUser(peerId, { type: "webrtc_host_changed", newHostId, roomId: rId });
          }
        }
        currentRoomId = null;
        return;
      }

      // Manual host transfer (current host → chosen participant)
      if (msg.type === "webrtc_transfer_host" && msg.roomId && msg.targetId) {
        const rId = String(msg.roomId);
        if (getRoomHost(rId) !== userId) return; // only host can transfer
        const targetId = String(msg.targetId);
        forceSetRoomHost(rId, targetId);
        const peers = getMeetRoomPeers(rId);
        for (const peerId of peers) {
          pushToUser(peerId, { type: "webrtc_host_changed", newHostId: targetId, roomId: rId });
        }
        return;
      }

      if (msg.type === "webrtc_chat" && msg.roomId && msg.text) {
        const peers = getMeetRoomPeers(String(msg.roomId));
        for (const peerId of peers) {
          if (peerId !== userId) {
            pushToUser(peerId, { type: "webrtc_chat", from: userId, name: msg.name || userId, text: msg.text, ts: Date.now() });
          }
        }
        return;
      }

      if (msg.type === "webrtc_media_state" && msg.roomId) {
        const peers = getMeetRoomPeers(String(msg.roomId));
        for (const peerId of peers) {
          if (peerId !== userId) {
            pushToUser(peerId, { type: "webrtc_media_state", from: userId, audio: msg.audio, video: msg.video, ...(msg.facingMode ? { facingMode: msg.facingMode } : {}) });
          }
        }
        return;
      }

      if (msg.type === "webrtc_kick" && msg.roomId && msg.targetId) {
        const rId = String(msg.roomId);
        const targetId = String(msg.targetId);
        // Ban the user from rejoining
        if (msg.ban !== false) banFromRoom(rId, targetId);
        // Remove from room
        leaveMeetRoom(rId, targetId);
        // Notify target
        pushToUser(targetId, { type: "webrtc_kicked", roomId: rId, by: userId, ban: msg.ban !== false });
        // Notify remaining peers
        const peers = getMeetRoomPeers(rId);
        for (const peerId of peers) {
          pushToUser(peerId, { type: "webrtc_peer_left", peerId: targetId, roomId: rId });
        }
        return;
      }

      // ── Lock / Unlock room ──────────────────────────────────────────────────
      if (msg.type === "webrtc_lock_room" && msg.roomId) {
        const rId = String(msg.roomId);
        const hostId = getRoomHost(rId);
        if (String(userId) !== hostId) return; // only host can lock
        const locked = !!msg.locked;
        setRoomLocked(rId, locked);
        const peers = getMeetRoomPeers(rId);
        for (const peerId of peers) {
          pushToUser(peerId, { type: "webrtc_room_lock_changed", locked, by: userId });
        }
        // If unlocking: auto-approve all lock-pending users
        if (!locked) {
          const pending = getLockPending(rId);
          for (const entry of [...pending]) {
            removeLockPending(rId, entry.userId);
            const existingPeers = joinMeetRoom(rId, entry.userId, entry.name, "");
            const currentHostId = getRoomHost(rId);
            const peerInfoList = getMeetRoomPeerInfo(rId).filter((p: any) => p.userId !== entry.userId);
            pushToUser(entry.userId, {
              type: "webrtc_peers",
              peers: existingPeers,
              peerInfoList,
              roomId: rId,
              hostId: currentHostId,
              isLocked: false,
              activePoll: (() => { const p = getActivePoll(rId); return p ? { id: p.id, question: p.question, options: p.options, hostId: p.hostId } : null; })(),
            });
            const entryInfo = getMeetRoomPeerInfo(rId).find((p: any) => p.userId === entry.userId);
            for (const peerId of existingPeers) {
              pushToUser(peerId, { type: "webrtc_peer_joined", peerId: entry.userId, name: entry.name, photoUrl: "", facingMode: entryInfo?.facingMode || "user", roomId: rId });
            }
            pushToUser(entry.userId, { type: "webrtc_lobby_approved", roomId: rId });
          }
        }
        return;
      }

      // ── Approve lobby (DB lobby or lock-pending) ──────────────────────────
      if (msg.type === "webrtc_approve_lobby" && msg.roomId && msg.targetId) {
        const rId = String(msg.roomId);
        const targetId = String(msg.targetId);

        // Handle lock-pending approval (in-memory)
        const pending = getLockPending(rId).find(e => e.userId === targetId);
        if (pending) {
          removeLockPending(rId, targetId);
          const existingPeers = joinMeetRoom(rId, targetId, pending.name, "");
          const hostId = getRoomHost(rId);
          const peerInfoList = getMeetRoomPeerInfo(rId).filter((p: any) => p.userId !== targetId);
          // Send peers list to approved user (triggers WebRTC setup)
          pushToUser(targetId, {
            type: "webrtc_peers",
            peers: existingPeers,
            peerInfoList,
            roomId: rId,
            hostId,
            isLocked: isRoomLocked(rId),
            activePoll: (() => { const p = getActivePoll(rId); return p ? { id: p.id, question: p.question, options: p.options, hostId: p.hostId } : null; })(),
          });
          // Notify existing peers of the new joiner
          const pendingInfo = getMeetRoomPeerInfo(rId).find((p: any) => p.userId === targetId);
          for (const peerId of existingPeers) {
            pushToUser(peerId, { type: "webrtc_peer_joined", peerId: targetId, name: pending.name, photoUrl: "", facingMode: pendingInfo?.facingMode || "user", roomId: rId });
          }
          // Dismiss lobby screen on the approved user
          pushToUser(targetId, { type: "webrtc_lobby_approved", roomId: rId });
          return;
        }

        // Handle DB lobby approval — join the user to the room and send peer list
        (async () => {
          try {
            const { QMeetingModel: QMF } = await import("./qmeet-db");
            const meeting = await (QMF() as any).findOne({ roomName: rId });
            const joinReq = (meeting?.joinRequests || []).find((r: any) => String(r.userId) === targetId);
            const pName = joinReq?.userName || targetId;
            const existingPeers = joinMeetRoom(rId, targetId, pName, "");
            const currentHostId = getRoomHost(rId);
            const peerInfoList = getMeetRoomPeerInfo(rId).filter((p: any) => p.userId !== targetId);
            pushToUser(targetId, {
              type: "webrtc_peers",
              peers: existingPeers,
              peerInfoList,
              roomId: rId,
              hostId: currentHostId,
              isLocked: isRoomLocked(rId),
              activePoll: null,
            });
            const dbApprovedInfo = getMeetRoomPeerInfo(rId).find((p: any) => p.userId === targetId);
            for (const peerId of existingPeers) {
              pushToUser(peerId, { type: "webrtc_peer_joined", peerId: targetId, name: pName, photoUrl: "", facingMode: dbApprovedInfo?.facingMode || "user", roomId: rId });
            }
          } catch { /* on error, still approve */ }
          pushToUser(targetId, { type: "webrtc_lobby_approved", roomId: rId });
        })();
        return;
      }

      // ── Deny lobby (DB lobby or lock-pending) ────────────────────────────
      if (msg.type === "webrtc_deny_lobby" && msg.roomId && msg.targetId) {
        const rId = String(msg.roomId);
        const targetId = String(msg.targetId);
        removeLockPending(rId, targetId);
        pushToUser(targetId, { type: "webrtc_lobby_denied", roomId: rId });
        return;
      }

      // ── Mute individual peer ──────────────────────────────────────────────
      if (msg.type === "webrtc_mute_peer" && msg.roomId && msg.targetId) {
        pushToUser(String(msg.targetId), { type: "webrtc_mute_me", by: userId, roomId: msg.roomId });
        return;
      }

      // ── Poll create ───────────────────────────────────────────────────────
      if (msg.type === "webrtc_poll_create" && msg.roomId && msg.question && msg.options) {
        const rId = String(msg.roomId);
        const poll = {
          id: `poll-${Date.now()}`,
          question: String(msg.question),
          options: (msg.options as string[]).map((text: string) => ({ text, votes: 0 })),
          voted: new Set<string>(),
          hostId: String(userId),
        };
        setActivePoll(rId, poll);
        const peers = getMeetRoomPeers(rId);
        const pollPayload = { id: poll.id, question: poll.question, options: poll.options, hostId: poll.hostId };
        for (const peerId of peers) {
          pushToUser(peerId, { type: "webrtc_poll_started", poll: pollPayload, roomId: rId });
        }
        ws.send(JSON.stringify({ type: "webrtc_poll_started", poll: pollPayload, roomId: rId }));
        return;
      }

      // ── Poll vote ──────────────────────────────────────────────────────────
      if (msg.type === "webrtc_poll_vote" && msg.roomId && msg.pollId !== undefined && msg.optionIndex !== undefined) {
        const rId = String(msg.roomId);
        const poll = getActivePoll(rId);
        if (!poll || poll.id !== msg.pollId) return;
        const uid = String(userId);
        if (poll.voted.has(uid)) return; // already voted
        poll.voted.add(uid);
        const idx = Number(msg.optionIndex);
        if (idx >= 0 && idx < poll.options.length) poll.options[idx].votes++;
        const pollPayload = { id: poll.id, question: poll.question, options: poll.options, hostId: poll.hostId, totalVotes: poll.voted.size };
        const peers = getMeetRoomPeers(rId);
        for (const peerId of peers) {
          pushToUser(peerId, { type: "webrtc_poll_updated", poll: pollPayload, roomId: rId });
        }
        ws.send(JSON.stringify({ type: "webrtc_poll_updated", poll: pollPayload, roomId: rId, myVote: idx }));
        return;
      }

      // ── Poll end ──────────────────────────────────────────────────────────
      if (msg.type === "webrtc_poll_end" && msg.roomId) {
        const rId = String(msg.roomId);
        const poll = getActivePoll(rId);
        if (!poll || String(poll.hostId) !== String(userId)) return;
        const pollPayload = { id: poll.id, question: poll.question, options: poll.options, hostId: poll.hostId, totalVotes: poll.voted.size };
        setActivePoll(rId, null);
        const peers = getMeetRoomPeers(rId);
        for (const peerId of peers) {
          pushToUser(peerId, { type: "webrtc_poll_ended", poll: pollPayload, roomId: rId });
        }
        ws.send(JSON.stringify({ type: "webrtc_poll_ended", poll: pollPayload, roomId: rId }));
        return;
      }

      // ── Live caption relay ────────────────────────────────────────────────
      if (msg.type === "webrtc_caption" && msg.roomId && msg.text) {
        const peers = getMeetRoomPeers(String(msg.roomId));
        for (const peerId of peers) {
          if (peerId !== userId) {
            pushToUser(peerId, { type: "webrtc_caption", from: userId, name: msg.name || userId, text: msg.text, ts: Date.now() });
          }
        }
        return;
      }

      // ── Attendance log request ─────────────────────────────────────────────
      if (msg.type === "webrtc_get_attendance" && msg.roomId) {
        const log = getAttendanceLog(String(msg.roomId));
        ws.send(JSON.stringify({ type: "webrtc_attendance_log", log, roomId: msg.roomId }));
        return;
      }

      if (msg.type === "webrtc_draw" && msg.roomId) {
        const peers = getMeetRoomPeers(String(msg.roomId));
        for (const peerId of peers) {
          if (peerId !== userId) {
            pushToUser(peerId, { type: "webrtc_draw", from: userId, stroke: msg.stroke });
          }
        }
        return;
      }

      if (msg.type === "webrtc_whiteboard_clear" && msg.roomId) {
        const peers = getMeetRoomPeers(String(msg.roomId));
        for (const peerId of peers) {
          if (peerId !== userId) {
            pushToUser(peerId, { type: "webrtc_whiteboard_clear", from: userId });
          }
        }
        return;
      }

      // ── End meeting for all (host only) ──────────────────────────────────
      if (msg.type === "webrtc_end_meeting" && msg.roomId) {
        const rId = String(msg.roomId);
        const hostId = getRoomHost(rId);
        if (String(userId) !== hostId) return; // only host can end for all
        const peers = getMeetRoomPeers(rId);
        // Notify all participants that the meeting has ended
        for (const peerId of peers) {
          pushToUser(peerId, { type: "webrtc_meeting_ended", roomId: rId, by: userId });
          leaveMeetRoom(rId, peerId);
        }
        // Also update the meeting status in DB if possible (non-blocking)
        (async () => {
          try {
            const { QMeetingModel: QM } = await import("./qmeet-db");
            await QM().findOneAndUpdate({ roomName: rId }, { status: "completed", endedAt: new Date() });
          } catch { /* non-critical */ }
        })();
        return;
      }

      if (msg.type === "webrtc_screen_share" && msg.roomId) {
        const peers = getMeetRoomPeers(String(msg.roomId));
        for (const peerId of peers) {
          if (peerId !== userId) {
            pushToUser(peerId, { type: "webrtc_screen_share", from: userId, active: !!msg.active, name: msg.name || userId });
          }
        }
        return;
      }

      if (msg.type === "webrtc_screen_share_request" && msg.roomId) {
        const peers = getMeetRoomPeers(String(msg.roomId));
        for (const peerId of peers) {
          if (peerId !== userId) {
            pushToUser(peerId, { type: "webrtc_screen_share_request", from: userId, name: msg.name || userId, roomId: msg.roomId });
          }
        }
        return;
      }

      if (msg.type === "webrtc_screen_share_approve" && msg.roomId && msg.targetId) {
        pushToUser(String(msg.targetId), { type: "webrtc_screen_share_approved", by: userId, roomId: msg.roomId });
        return;
      }

      if (msg.type === "webrtc_screen_share_deny" && msg.roomId && msg.targetId) {
        pushToUser(String(msg.targetId), { type: "webrtc_screen_share_denied", by: userId, roomId: msg.roomId });
        return;
      }

      if (msg.type === "webrtc_reaction" && msg.roomId) {
        const peers = getMeetRoomPeers(String(msg.roomId));
        for (const peerId of peers) {
          if (peerId !== userId) {
            pushToUser(peerId, { type: "webrtc_reaction", from: userId, emoji: msg.emoji, name: msg.name || userId });
          }
        }
        return;
      }

      if (msg.type === "webrtc_raise_hand" && msg.roomId) {
        const peers = getMeetRoomPeers(String(msg.roomId));
        for (const peerId of peers) {
          if (peerId !== userId) {
            pushToUser(peerId, { type: "webrtc_raise_hand", from: userId, raised: msg.raised, name: msg.name || userId, userId: msg.userId || userId });
          }
        }
        return;
      }

      if (msg.type === "webrtc_mute_all" && msg.roomId) {
        // Only broadcast if sender is in the room (host check on client)
        const peers = getMeetRoomPeers(String(msg.roomId));
        for (const peerId of peers) {
          if (peerId !== userId) {
            pushToUser(peerId, { type: "webrtc_mute_all", from: userId });
          }
        }
        return;
      }
    } catch {}
  });

  ws.on("close", () => {
    if (userId) {
      unregisterSocket(userId, ws);
      if (currentRoomId) {
        const closedRoomId = currentRoomId;
        const wasHost = getRoomHost(closedRoomId) === userId;
        const remaining = leaveMeetRoom(closedRoomId, userId);
        for (const peerId of remaining) {
          pushToUser(peerId, { type: "webrtc_peer_left", peerId: userId, roomId: closedRoomId });
        }
        if (wasHost && remaining.length > 0) {
          const newHostId = remaining[0];
          forceSetRoomHost(closedRoomId, newHostId);
          for (const peerId of remaining) {
            pushToUser(peerId, { type: "webrtc_host_changed", newHostId, roomId: closedRoomId });
          }
        }
        currentRoomId = null;
      }
    }
  });
});

httpServer.on("upgrade", (req, socket, head) => {
  const upgradeUrl = new URL(req.url || "/", "http://localhost");
  if (upgradeUrl.pathname === "/ws") {
    const protocols = String(req.headers["sec-websocket-protocol"] || "")
      .split(",")
      .map((value) => value.trim())
      .filter(Boolean);
    if (!protocols.includes("qirox-auth")) {
      socket.write("HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return;
    }

    authenticateWebSocketRequest(req)
      .then((user) => {
        if (!user) {
          socket.write("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");
          socket.destroy();
          return;
        }
        wss.handleUpgrade(req, socket as any, head, (ws) => {
          wss.emit("connection", ws, req, user);
        });
      })
      .catch(() => {
        socket.write("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");
        socket.destroy();
      });
  }
  // /vite-hmr is handled by Vite middleware, do not destroy
});

app.use((req, res, next) => {
  const start = Date.now();
  const path = req.path;

  res.on("finish", () => {
    const duration = Date.now() - start;
    if (path.startsWith("/api")) {
      // Keep dynamic IDs, emails, tokens, and phone numbers out of request
      // logs. The first three path segments retain enough operational context
      // to identify the endpoint without logging user-controlled identifiers.
      const safePath = path.split("/").slice(0, 4).join("/") || "/";
      let logLine = `${req.method} ${safePath} ${res.statusCode} in ${duration}ms`;
      if (logLine.length > 200) logLine = logLine.slice(0, 200) + "…";
      log(logLine);
    }
  });

  next();
});

// ── Graceful Shutdown ────────────────────────────────────────────────────────
function gracefulShutdown(signal: string) {
  console.log(`\n[Shutdown] ${signal} received — shutting down gracefully...`);
  import("./sandbox-runner").then(({ stopAllProcesses }) => stopAllProcesses()).catch(() => {});
  import("./whatsapp-module").then(async ({ waModule }) => {
    await waModule.shutdown(false);
  }).catch(() => {}).finally(() => {
    httpServer.close(() => {
      console.log("[Shutdown] HTTP server closed");
      mongoose.connection.close().then(() => {
        console.log("[Shutdown] MongoDB connections closed");
        cache.destroy();
        process.exit(0);
      }).catch(() => process.exit(1));
    });
  });
  setTimeout(() => {
    console.error("[Shutdown] Forced shutdown after timeout");
    process.exit(1);
  }, 10000);
}
if (!isVercelRuntime) {
  process.on("SIGTERM", () => gracefulShutdown("SIGTERM"));
  process.on("SIGINT", () => gracefulShutdown("SIGINT"));
}

// ── Early health check — responds BEFORE DB connects ────────────────────────
// This prevents Render from killing the app while MongoDB is still connecting
app.get("/api/health", (_req, res) => {
  res.json({ status: "ok", timestamp: new Date().toISOString(), service: "QIROX Studio" });
});

// ── Sprint 003: Public feature-flags endpoint ────────────────────────────────
// Exposes the state of FEATURE_* env vars so the React frontend can gate UI.
// Read-only, no auth required.
// Uses the DI container when available; falls back to raw env-var parsing.
// ── Beta Readiness: OpenAPI / Swagger docs ───────────────────────────────────
// Read-only reference UI at /api-docs. Additive — no existing route touched.
registerApiDocsRoutes(app);

app.get("/api/public/feature-flags", async (_req, res) => {
  try {
    const { container, TOKENS } = await import("./infrastructure");
    const flags = container.tryResolve<{ snapshot(): Record<string, unknown> }>(TOKENS.FeatureFlags);
    if (flags?.snapshot) {
      return res.json({ ok: true, flags: flags.snapshot() });
    }
  } catch {
    // container not yet initialised — fall through to env-var fallback
  }
  // Fallback: read FEATURE_* vars directly from process.env
  const TRUTHY = new Set(["true", "1", "yes", "on"]);
  const flags: Record<string, boolean> = {};
  for (const [key, val] of Object.entries(process.env)) {
    if (key.startsWith("FEATURE_") && val !== undefined) {
      flags[key] = TRUTHY.has(val.toLowerCase().trim());
    }
  }
  res.json({ ok: true, flags });
});

// ── Startup gate ─────────────────────────────────────────────────────────────
// The HTTP listener intentionally starts before MongoDB and route registration
// so platform health checks can connect quickly. Until the full app is ready,
// serve the pre-built SPA instead of Express' default "Cannot GET /route"
// response. API callers get an explicit retryable response during this short
// window rather than an HTML 404.
let applicationReady = false;
let applicationInitialization: Promise<void> | null = null;
const earlyFrontendIndex = path.resolve(process.cwd(), "dist/public/index.html");
const earlyFrontendStatic = express.static(path.resolve(process.cwd(), "dist/public"), {
  index: false,
  fallthrough: true,
});
app.use((req, res, next) => {
  if (applicationReady) return next();
  if (isVercelRuntime) {
    if (!applicationInitialization) {
      return res.status(503).json({ error: "api_initializing", retryAfterSeconds: 2 });
    }
    return void applicationInitialization.then(() => next()).catch((error: any) => {
      logErrorEvent("Vercel application initialization failed", error, {
        path: req.path,
        method: req.method,
      });
      if (res.headersSent) return;
      res.status(503).json({ error: "api_initialization_failed" });
    });
  }
  if (req.path === "/health/live") {
    return res.status(200).json({ status: "alive", starting: true });
  }
  if (req.path === "/health/ready") {
    return res.status(503).json({
      status: "not_ready",
      error: "server_starting",
      retryAfterSeconds: 2,
    });
  }
  if (req.path.startsWith("/api/")) {
    return res.status(503).json({ error: "server_starting", retryAfterSeconds: 2 });
  }
  // During the startup window, serve hashed JS/CSS and other static files
  // before falling back to index.html. Returning HTML for an asset makes the
  // browser reject the module/stylesheet with a MIME-type error and leaves
  // the SPA blank after a restart.
  if (path.extname(req.path)) {
    return earlyFrontendStatic(req, res, next);
  }
  if (existsSync(earlyFrontendIndex)) {
    res.setHeader("Cache-Control", "no-cache, must-revalidate");
    return res.sendFile(earlyFrontendIndex);
  }
  return next();
});

// ── Start HTTP server immediately (Render needs it responding fast) ──────────
const port = parseInt(process.env.PORT || "5000", 10);
if (!isVercelRuntime) {
  httpServer.listen({ port, host: "0.0.0.0" }, () => {
    log(`serving on port ${port}`);
  });
}

// ── Full startup: DB → routes → Vite SPA catch-all ───────────────────────────
// IMPORTANT: Vite must come LAST so it never intercepts /api/* requests
applicationInitialization = (async () => {
  // 1. Cafe demo static files (no async work needed)
  const cafeDemoDir = path.resolve(process.cwd(), "public/cafe-demo");
  if (existsSync(cafeDemoDir)) {
    app.use("/cafe-demo", express.static(cafeDemoDir, { index: false }));
    app.get("/cafe-demo", (_req, res) => res.sendFile(path.join(cafeDemoDir, "index.html")));
    app.get("/cafe-demo/*path", (_req, res) => res.sendFile(path.join(cafeDemoDir, "index.html")));
    console.log("[CafeDemo] Serving from", cafeDemoDir);
  }

  // 2. Connect to DB (health check already works via /api/health above)
  if (!hasSafeVercelPreviewDatabase) {
    throw new Error("Vercel Preview requires a distinct QIROX_PREVIEW_MONGODB_URI; production database access is blocked.");
  }
  try {
    await connectToDatabase({ applySavedDatabaseUris: !isVercelRuntime });
  } catch (err: any) {
    console.error("[Startup] ❌ MongoDB connection failed:", err.message);
    if (isVercelRuntime) throw err;
    console.error("[Startup] ⚠️  Server running without DB — check MongoDB Atlas Network Access");
    console.error("[Startup]    → Atlas → Network Access → Add IP → 0.0.0.0/0 (Allow All)");
    // Don't crash — let the server stay up so health check keeps responding
    // Render will restart the service, giving MongoDB time to become accessible
  }

  // 2b. Sprint 002: Initialise infrastructure layer (additive — no existing code affected)
  //     Mounts /health/live, /health/ready, /health/detailed
  //     Registers Logger, Config, FeatureFlags, EventBus in DI container
  try {
    const infraContainer = await initInfrastructure(app);
    const { TOKENS } = await import("./infrastructure");
    _structuredLogger = infraContainer.tryResolve(TOKENS.Logger);
  } catch (err: any) {
    console.error("[Bootstrap] ❌ Infrastructure init failed:", err.message);
    // Non-fatal — existing server continues operating normally
  }

  // 3. Register ALL API routes BEFORE setting up Vite
  //    This ensures Vite's SPA catch-all never intercepts /api/* requests
  // Subdomain middleware FIRST — handles [slug].qiroxstudio.online requests
  registerSubdomainMiddleware(app);
  await registerRoutes(httpServer, app);
  registerDailyRoleBriefRoutes(app);
  if (!isVercelRuntime) {
    // Durable outbound-notification retries. This starts after routes and the
    // database connection attempt, and is safe to run alongside existing mail/WA.
    const { ensureNotificationTemplates, startNotificationWorker } = await import("./notifications/service");
    await ensureNotificationTemplates().catch(error => console.error("[Notifications] template bootstrap:", error?.message || error));
    startNotificationWorker();
    const { startMailMonitor } = await import("./mail-monitor");
    startMailMonitor();
  }
  registerQMeetRoutes(app);
  if (!isVercelRuntime) startQMeetScheduler();
  await registerInstallmentRoutes(app);
  registerAiRoutes(app);
  registerSandboxRoutes(app, httpServer);
  registerDeploymentCloudRoutes(app);
  registerCrmRoutes(app);
  registerCrmV2Routes(app);

  // ── Sprint D — Proposal Builder V2 ──────────────────────────────────────────
  // Additive only. New /api/v2/proposals/* namespace. No existing endpoint
  // touched. Gate: FEATURE_PROPOSAL_V2 (see server/domains/proposal-v2/routes.ts).
  registerProposalV2Routes(app);
  registerEmployeeOperationsV2Routes(app);
  registerEmailMarketingRoutes(app);

  // ── Email Marketing Cron Jobs ────────────────────────────────────────────────
  // Daily bulk: every day at 9 AM
  if (!isVercelRuntime) {
    import("node-cron").then(({ default: cron }) => {
      cron.schedule("0 9 * * *", async () => {
        console.log("[EmailMarketing] Running daily bulk campaign...");
        try {
          const result = await runDailyBulkCampaign();
          console.log(`[EmailMarketing] Daily bulk done: sent=${result.sent} skipped=${result.skipped}`);
        } catch (err) {
          console.error("[EmailMarketing] Daily bulk failed:", err);
        }
      }, { timezone: "Asia/Riyadh" });

      // Weekly interested collection: every Sunday at 10 AM
      cron.schedule("0 10 * * 0", async () => {
        console.log("[EmailMarketing] Running weekly interested collection...");
        try {
          const result = await runWeeklyInterestedCollection();
          console.log(`[EmailMarketing] Weekly done: newLeads=${result.newLeads} followUpSent=${result.followUpSent}`);
        } catch (err) {
          console.error("[EmailMarketing] Weekly collection failed:", err);
        }
      }, { timezone: "Asia/Riyadh" });

      console.log("[EmailMarketing] Cron jobs scheduled (daily 9AM + weekly Sunday 10AM, Riyadh time)");
    }).catch(() => {});
  }

  app.use((err: any, req: Request, res: Response, next: NextFunction) => {
    const status = err.status || err.statusCode || 500;
    const message = err.message || "Internal Server Error";

    // Beta readiness: route through the structured logger (falls back to
    // console.error if the DI container isn't ready yet) and give ops a
    // captured, greppable error event with path/method/status context.
    logErrorEvent("Unhandled request error", err, { path: req.path, method: req.method, status });

    if (res.headersSent) return next(err);
    return res.status(status).json({ message });
  });

  // 4. Frontend serving LAST — so it only catches non-API requests (SPA fallback)
  // In development we first check whether a pre-built dist/public exists.
  // If it does (common after `npm run build` or when cloned from a built repo),
  // we serve those directly to avoid running Vite, which crashes with SIGBUS in
  // memory-constrained environments.  If dist/public is absent we fall back to
  // the in-process Vite dev server.
  const workspaceRoot = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
  const distPublicPath = path.join(workspaceRoot, "dist", "public");
  const hasPreBuiltDist = existsSync(path.join(distPublicPath, "index.html"));
  if (isVercelRuntime) {
    // Vercel serves files under public/ from its CDN. Include the SPA shell
    // with this function so client-side routes can fall back without rewriting
    // API or health endpoints to "/".
    app.use((req, res, next) => {
      if (
        req.method !== "GET"
        || req.path.startsWith("/api/")
        || req.path.startsWith("/health/")
        || path.extname(req.path)
      ) return next();
      const indexPath = path.resolve(process.cwd(), "public/index.html");
      if (!existsSync(indexPath)) return next();
      res.setHeader("Cache-Control", "no-cache, must-revalidate");
      return res.sendFile(indexPath);
    });
  } else if (process.env.NODE_ENV === "production") {
    serveStatic(app);
  } else if (hasPreBuiltDist) {
    // Serve pre-built files with no-cache so they can be rebuilt without restart
    app.use(express.static(distPublicPath, {
      etag: true,
      lastModified: true,
      setHeaders(res, filePath) {
        if (filePath.endsWith(".html")) {
          res.setHeader("Cache-Control", "no-cache, must-revalidate");
        } else if (filePath.includes("/assets/")) {
          res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
        } else {
          res.setHeader("Cache-Control", "public, max-age=86400, stale-while-revalidate=604800");
        }
      },
    }));
     app.use((req: Request, res: Response, next: NextFunction) => {
       if (req.path.startsWith("/api/")) return next();
      res.setHeader("Cache-Control", "no-cache, must-revalidate");
      res.sendFile(path.join(distPublicPath, "index.html"));
    });
    console.log("[Dev] Serving pre-built frontend from dist/public (Vite HMR disabled)");
  } else {
    const { setupVite } = await import("./vite");
    await setupVite(httpServer, app);
  }
  applicationReady = true;
  console.log("[Startup] Application routes and frontend are ready");

  if (isVercelRuntime) return;

  // Cron jobs
  const nodeCron = await import("node-cron");

  nodeCron.default.schedule("59 23 * * *", async () => {
    try {
      const { sendManualMarketingIncompleteDailySummary } = await import("./manual-marketing-quota");
      const result = await sendManualMarketingIncompleteDailySummary();
      if (result.incomplete) console.log(`[ManualMarketingQuota] Daily report: ${result.incomplete} employee(s) below quota.`);
    } catch (error: any) {
      console.error("[ManualMarketingQuota] Daily report failed:", error?.message || error);
    }
  }, { timezone: "Asia/Riyadh" });

  nodeCron.default.schedule("*/2 * * * *", async () => {
    try {
      if (connManager.qmeetConn?.readyState !== 1) return;
      const { QMeetingModel: QMF } = await import("./qmeet-db");
      const QMeetingModel = QMF();
      const { pushNotification } = await import("./ws");
      const now = new Date();
      const in5  = new Date(now.getTime() + 5  * 60 * 1000);
      const in15 = new Date(now.getTime() + 15 * 60 * 1000);
      const upcoming = await (QMeetingModel as any).find({
        status: "scheduled",
        reminderSent: { $ne: true },
        scheduledAt: { $gt: in5, $lte: in15 },
      });
      for (const meeting of upcoming) {
        const minutesLeft = Math.round((new Date(meeting.scheduledAt).getTime() - now.getTime()) / 60000);
        const payload = {
          title: `اجتماع قادم: ${meeting.title}`,
          body: `يبدأ خلال ${minutesLeft} دقيقة`,
          type: "meeting_reminder",
          link: `/meeting/${meeting.roomName}`,
          icon: "🎥",
        };
        if (meeting.hostId) pushNotification(String(meeting.hostId), payload);
        for (const pid of (meeting.participantIds || [])) {
          pushNotification(String(pid), payload);
        }
        await (QMeetingModel as any).findByIdAndUpdate(meeting._id, { reminderSent: true });
      }
    } catch (e: any) { console.error("[MeetingReminder] error:", e.message); }
  });

  nodeCron.default.schedule("0 8 * * *", async () => {
    try {
      const result = await runInstallmentLateCheck();
      console.log(`[Installment] Late check: locked=${result.locked}, penalized=${result.penalized}`);
    } catch (e: any) { console.error("[Installment] Late check error:", e.message); }
  });

  nodeCron.default.schedule("0 8 * * 0", async () => {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/api/internal/weekly-report`, { method: "POST", headers: { "Content-Type": "application/json" } });
      const data = await r.json() as any;
      console.log(`[WeeklyReport] Sent to ${data.sent} admins — ${data.weekLabel}`);
    } catch (e: any) { console.error("[WeeklyReport] error:", e.message); }
  });

  initCronJobs().catch(err => console.error("Cron init error:", err));

  // ── WhatsApp auto-connect ─────────────────────────────────────────────────
  // Delay slightly so the DB + SSE clients are ready before the socket fires events
  setTimeout(async () => {
    try {
      const { waModule } = await import("./whatsapp-module");
      await waModule.autoConnect();
    } catch (e: any) {
      console.error("[WA] Auto-connect startup error:", e.message);
    }
  }, 4000);

  // ── Local AI — warm up embedding model if already downloaded ─────────────
  // Non-blocking: runs in background. Does NOT re-download unless model was
  // previously loaded (no creds.json = skips; model already cached = loads fast)
  setTimeout(async () => {
    try {
      const { QiroxAISettingsModel } = await import("./models/qirox-ai");
      const settings: any = await QiroxAISettingsModel.findOne({ singleton: "main" }).lean();
      if (process.env.AI_PROVIDER !== "external" || settings?.useLocalAI) {
        const { loadEmbeddingModel, loadGenerationModel } = await import("./lib/local-ai/index");
        await loadEmbeddingModel();
        // Generation is loaded independently; a failure here must not stop
        // the server because the RAG extractor remains available.
        loadGenerationModel().catch((e: any) =>
          console.warn("[LocalAI] Generation warmup deferred:", e.message)
        );
        console.log("[LocalAI] Local models warmup started ✅");
      }
    } catch (e: any) {
      console.warn("[LocalAI] Startup warmup skipped:", e.message);
    }
  }, 8000);
})();

export { app, httpServer };
export default app;
