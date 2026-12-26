import { Router } from "express";
import { z } from "zod";
import { prisma } from "../db/prisma";
import { requireAuth, type AuthenticatedRequest } from "../lib/auth";
import { runGenieTurn } from "../agent/genie";

export const agentRouter = Router();

agentRouter.get("/conversations", requireAuth, async (req: AuthenticatedRequest, res) => {
  const conversations = await prisma.conversation.findMany({
    where: { userId: req.user!.id },
    orderBy: { updatedAt: "desc" },
    take: 20,
    include: {
      messages: {
        orderBy: { createdAt: "asc" },
      },
    },
  });
  res.json({ conversations });
});

agentRouter.post("/chat", requireAuth, async (req: AuthenticatedRequest, res) => {
  const schema = z.object({
    message: z.string().trim().min(1).max(2000),
    conversationId: z.string().uuid().optional(),
    stream: z.boolean().optional(),
  });

  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "VALIDATION_ERROR", issues: parsed.error.flatten() });
    return;
  }

  const wantsStream =
    parsed.data.stream === true ||
    req.query.stream === "true" ||
    req.headers.accept?.includes("text/event-stream");

  if (wantsStream) {
    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("Connection", "keep-alive");

    try {
      await runGenieTurn({
        user: req.user!,
        message: parsed.data.message,
        conversationId: parsed.data.conversationId,
        onEvent: (event) => {
          res.write(`event: ${event.type}\n`);
          res.write(`data: ${JSON.stringify(event.data)}\n\n`);
        },
      });
      res.end();
    } catch (err) {
      res.write(`event: error\n`);
      res.write(`data: ${JSON.stringify({ message: err instanceof Error ? err.message : "Agent error" })}\n\n`);
      res.end();
    }
    return;
  }

  try {
    const result = await runGenieTurn({
      user: req.user!,
      message: parsed.data.message,
      conversationId: parsed.data.conversationId,
    });
    res.json(result);
  } catch (err) {
    console.error("Agent error:", err);
    res.status(500).json({ error: "AGENT_ERROR", message: "Genie encountered an error." });
  }
});
