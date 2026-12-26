import express from "express";
import cors from "cors";
import helmet from "helmet";
import path from "node:path";
import fs from "node:fs";
import { prisma } from "../db/prisma";
import { authRouter } from "../routes/auth";
import { evalRouter } from "../routes/eval";
import { commerceRouter } from "../routes/commerce";
import { agentRouter } from "../routes/agent";
import { mcpRouter } from "../mcp/router";

export function createApp() {
  const app = express();

  app.use(
    helmet({
      contentSecurityPolicy: false,
    })
  );
  app.use(
    cors({
      origin: true,
      credentials: true,
      exposedHeaders: ["mcp-session-id"],
    })
  );
  app.use(express.json({ limit: "2mb" }));

  // Health check
  app.get("/api/health", async (_req, res) => {
    let dbStatus = "ok";
    let restaurantCount = 0;
    let dishCount = 0;
    try {
      [restaurantCount, dishCount] = await Promise.all([
        prisma.restaurant.count(),
        prisma.dish.count(),
      ]);
    } catch {
      dbStatus = "unavailable";
    }
    res.json({
      status: dbStatus === "ok" ? "ok" : "degraded",
      service: "twiggy-genie",
      timestamp: new Date().toISOString(),
      database: dbStatus,
      dataset: { restaurants: restaurantCount, dishes: dishCount },
    });
  });

  // REST API routes
  app.use("/api/auth", authRouter);
  app.use("/api/eval", evalRouter);
  app.use("/api/agent", agentRouter);
  app.use("/api", commerceRouter);

  // Remote MCP endpoint (Streamable HTTP + Bearer auth)
  app.use("/mcp", mcpRouter);

  // Serve built React frontend if present
  const clientDist = path.resolve(process.cwd(), "client", "dist");
  if (fs.existsSync(clientDist)) {
    app.use(express.static(clientDist));
    app.get("*", (req, res, next) => {
      if (req.path.startsWith("/api") || req.path.startsWith("/mcp")) {
        next();
        return;
      }
      res.sendFile(path.join(clientDist, "index.html"));
    });
  }

  return app;
}
