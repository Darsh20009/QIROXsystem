import { createProxyMiddleware } from "http-proxy-middleware";
import type { IncomingMessage, ServerResponse } from "node:http";
import { rewriteSandboxPreviewPath } from "./sandbox-preview-path";

export function privatePreviewHeaders(origin: string, projectId: string) {
  const prefix = `${new URL(origin).origin}/sandbox/${encodeURIComponent(projectId)}/preview/`;
  const websocket = prefix.replace(/^http/, "ws");
  return {
    // The sandbox directive also protects a preview opened in a new tab.
    // Never grant allow-same-origin: customer JS must not become QIROX JS.
    "content-security-policy": [
      "sandbox allow-scripts allow-forms",
      "default-src 'none'",
      `script-src 'unsafe-inline' 'unsafe-eval' ${prefix}`,
      `style-src 'unsafe-inline' ${prefix}`,
      `img-src data: blob: ${prefix}`,
      `font-src data: ${prefix}`,
      `connect-src ${prefix} ${websocket}`,
      "object-src 'none'", "base-uri 'none'", `form-action ${prefix}`,
      "frame-ancestors 'self'",
    ].join("; "),
    "referrer-policy": "no-referrer",
    "cache-control": "private, no-store",
    "x-content-type-options": "nosniff",
  };
}

type PreviewProxy = ReturnType<typeof createProxyMiddleware<IncomingMessage, ServerResponse>>;
const previewProxies = new Map<string, PreviewProxy>();
export function createPrivatePreviewProxy(options: {
  projectId: string; target: string; token: string; origin: string; preserveBasePath: boolean;
}) {
  if (!/^https:\/\/3000-[a-z0-9-]+\.e2b\.app$/.test(options.target) || !options.token) {
    throw new Error("Invalid private preview destination");
  }
  const scrubRequest = (proxyReq: any) => {
    // An explicit allowlist avoids leaking a custom device/session header.
    const allowed = new Set([
      "host", "accept", "accept-encoding", "accept-language", "content-type",
      "content-length", "range", "if-none-match", "if-modified-since",
      "connection", "upgrade", "sec-websocket-key", "sec-websocket-version",
      "sec-websocket-extensions", "sec-websocket-protocol", "user-agent",
    ]);
    for (const key of proxyReq.getHeaderNames()) if (!allowed.has(String(key).toLowerCase())) proxyReq.removeHeader(key);
    proxyReq.setHeader("e2b-traffic-access-token", options.token);
    // Keep the private provider credential server-side on both HTTP and WS.
  };
  const cacheKey = `${options.projectId}:${options.target}:${options.preserveBasePath ? "base" : "root"}`;
  const cached = previewProxies.get(cacheKey);
  if (cached) return cached;
  const proxy = createProxyMiddleware<IncomingMessage, ServerResponse>({
    target: options.target, changeOrigin: true, xfwd: false,
    ws: false, // Only the separately authorized upgrade handler may proxy WS.
    timeout: 35_000,
    proxyTimeout: 30_000,
    pathRewrite: p => rewriteSandboxPreviewPath(p, options.projectId, options.preserveBasePath),
    on: {
      proxyReq: scrubRequest,
      proxyReqWs: scrubRequest,
      proxyRes(proxyRes) {
        for (const key of [
          "set-cookie", "www-authenticate", "refresh", "x-frame-options", "access-control-allow-credentials",
          "content-security-policy-report-only", "report-to", "reporting-endpoints",
          "clear-site-data", "service-worker-allowed", "access-control-expose-headers",
        ]) delete proxyRes.headers[key];
        Object.assign(proxyRes.headers, privatePreviewHeaders(options.origin, options.projectId));
      },
      error(_error, _req, res: any) {
        if (typeof res.writeHead === "function" && !res.headersSent) {
          res.writeHead(502, { "content-type": "text/plain; charset=utf-8" });
          res.end("المعاينة غير متاحة؛ راجع سجل التشغيل.");
        } else res.destroy?.();
      },
    },
  });
  if (previewProxies.size >= 20) previewProxies.clear();
  previewProxies.set(cacheKey, proxy);
  return proxy;
}
