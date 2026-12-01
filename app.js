import express from "express";
import { createServer } from "node:http";
import qiroxBundle from "./dist/index.cjs";

const qiroxApplication = qiroxBundle.default;
const qiroxHttpServer = qiroxBundle.httpServer;
if (!qiroxApplication || !qiroxHttpServer) {
  throw new Error("The QIROX server bundle is missing its Express app or HTTP server export.");
}

const app = express();
app.use(qiroxApplication);

// Vercel uses this HTTP server for requests and WebSocket upgrades. Forward
// upgrades to QIROX's authenticated WebSocket handler on its existing server.
const server = createServer(app);
server.on("upgrade", (request, socket, head) => {
  qiroxHttpServer.emit("upgrade", request, socket, head);
});

export default server;
