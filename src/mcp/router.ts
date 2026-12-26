import crypto from "node:crypto";
import { Router, type Request, type Response } from "express";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { isInitializeRequest } from "@modelcontextprotocol/sdk/types.js";
import { resolveUserFromBearer } from "../lib/auth";
import { createTwiggyMcpServer } from "./server";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

interface McpSessionEntry {
  userId: string;
  server: McpServer;
  transport: StreamableHTTPServerTransport;
}

const sessions = new Map<string, McpSessionEntry>();

export const mcpRouter = Router();

async function authenticateMcpRequest(req: Request, res: Response) {
  const user = await resolveUserFromBearer(req.headers.authorization);
  if (!user) {
    res.status(401).json({
      jsonrpc: "2.0",
      error: {
        code: -32001,
        message: "Unauthorized: valid Authorization: Bearer <token> header required.",
      },
      id: null,
    });
    return null;
  }
  return user;
}

mcpRouter.post("/", async (req: Request, res: Response) => {
  const user = await authenticateMcpRequest(req, res);
  if (!user) return;

  const sessionId = req.headers["mcp-session-id"] as string | undefined;

  if (sessionId) {
    const existing = sessions.get(sessionId);
    if (!existing) {
      res.status(404).json({
        jsonrpc: "2.0",
        error: { code: -32000, message: "MCP session not found." },
        id: null,
      });
      return;
    }
    if (existing.userId !== user.id) {
      res.status(403).json({
        jsonrpc: "2.0",
        error: { code: -32003, message: "Forbidden: MCP session belongs to another user." },
        id: null,
      });
      return;
    }
    await existing.transport.handleRequest(req, res, req.body);
    return;
  }

  if (isInitializeRequest(req.body)) {
    const server = createTwiggyMcpServer(user);
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: () => crypto.randomUUID(),
      onsessioninitialized: (sid) => {
        sessions.set(sid, { userId: user.id, server, transport });
      },
    });
    transport.onclose = () => {
      if (transport.sessionId) {
        sessions.delete(transport.sessionId);
      }
    };
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
    return;
  }

  // Stateless request fallback for direct JSON-RPC calls without prior initialize
  const statelessServer = createTwiggyMcpServer(user);
  const statelessTransport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
  });
  await statelessServer.connect(statelessTransport);
  await statelessTransport.handleRequest(req, res, req.body);
});

mcpRouter.get("/", async (req: Request, res: Response) => {
  const user = await authenticateMcpRequest(req, res);
  if (!user) return;

  const sessionId = req.headers["mcp-session-id"] as string | undefined;
  if (!sessionId || !sessions.has(sessionId)) {
    res.status(400).json({ error: "Missing or invalid mcp-session-id header." });
    return;
  }
  const entry = sessions.get(sessionId)!;
  if (entry.userId !== user.id) {
    res.status(403).json({ error: "Forbidden: MCP session belongs to another user." });
    return;
  }
  await entry.transport.handleRequest(req, res);
});

mcpRouter.delete("/", async (req: Request, res: Response) => {
  const user = await authenticateMcpRequest(req, res);
  if (!user) return;

  const sessionId = req.headers["mcp-session-id"] as string | undefined;
  if (!sessionId || !sessions.has(sessionId)) {
    res.status(400).json({ error: "Missing or invalid mcp-session-id header." });
    return;
  }
  const entry = sessions.get(sessionId)!;
  if (entry.userId !== user.id) {
    res.status(403).json({ error: "Forbidden: MCP session belongs to another user." });
    return;
  }
  await entry.transport.handleRequest(req, res);
});
