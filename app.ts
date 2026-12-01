import { httpServer } from "./server/index";

// Export the existing HTTP server so Vercel can route both Express requests
// and its configured WebSocket upgrades through the same QIROX instance.
export default httpServer;
