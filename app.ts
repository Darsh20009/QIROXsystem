import express from "express";
import { createServer } from "node:http";
import qiroxApplication, { httpServer as qiroxHttpServer } from "./server/index";

const app = express();
app.use(qiroxApplication);

// Vercel's Express function uses this server for HTTP and WebSocket upgrades.
// Forward upgrades to QIROX's existing authenticated WebSocket handler.
const server = createServer(app);
server.on("upgrade", (request, socket, head) => {
  qiroxHttpServer.emit("upgrade", request, socket, head);
});

export default server;
