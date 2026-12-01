import express from "express";
import qiroxApplication from "./server/index";

// Vercel's Express preset discovers this entry point and sends dynamic
// requests to the existing application. Static build output remains served
// from the deployment's CDN.
const app = express();
app.use(qiroxApplication);

export default app;
