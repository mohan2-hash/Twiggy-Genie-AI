import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createTwiggyMcpServer } from "../mcp/server";
import type { AuthenticatedUserContext } from "../services/commerce";

export interface McpToolTraceItem {
  tool: string;
  args: Record<string, unknown>;
  result: unknown;
  isError: boolean;
  durationMs: number;
}

export interface ConnectedMcpSession {
  client: Client;
  listTools: () => Promise<Array<{ name: string; description?: string; inputSchema: unknown }>>;
  callTool: (name: string, args: Record<string, unknown>) => Promise<{ data: unknown; isError: boolean; durationMs: number }>;
  close: () => Promise<void>;
}

/**
 * Connects an official MCP Client to the exact same createTwiggyMcpServer(user)
 * instance exposed on /mcp, using InMemoryTransport so Genie invokes the exact
 * same registered tool handlers, Zod schemas, and user-scoped guardrails.
 */
export async function connectUserMcpClient(user: AuthenticatedUserContext): Promise<ConnectedMcpSession> {
  const mcpServer = createTwiggyMcpServer(user);
  const client = new Client({
    name: "twiggy-genie-agent",
    version: "1.0.0",
  });

  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await Promise.all([mcpServer.connect(serverTransport), client.connect(clientTransport)]);

  return {
    client,
    async listTools() {
      const res = await client.listTools();
      return res.tools.map((t) => ({
        name: t.name,
        description: t.description,
        inputSchema: t.inputSchema,
      }));
    },
    async callTool(name: string, args: Record<string, unknown>) {
      const start = Date.now();
      const res = await client.callTool({ name, arguments: args });
      const durationMs = Date.now() - start;
      let parsed: unknown = res;
      if (res.structuredContent) {
        parsed = res.structuredContent;
      } else if (Array.isArray(res.content) && res.content[0] && "text" in res.content[0]) {
        try {
          parsed = JSON.parse(String(res.content[0].text));
        } catch {
          parsed = res.content[0].text;
        }
      }
      return {
        data: parsed,
        isError: Boolean(res.isError),
        durationMs,
      };
    },
    async close() {
      await client.close();
      await mcpServer.close();
    },
  };
}
