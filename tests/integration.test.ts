import { describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../src/server/app";
import { prisma } from "../src/db/prisma";
import { MCP_TOOL_NAMES, createTwiggyMcpServer } from "../src/mcp/server";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";

const app = createApp();

async function isDatabaseAvailable(): Promise<boolean> {
  try {
    await prisma.$queryRaw`SELECT 1`;
    return true;
  } catch {
    return false;
  }
}

describe("HTTP & MCP Security Contracts", () => {
  it("rejects unauthenticated requests to protected REST and MCP endpoints", async () => {
    const cartRes = await request(app).get("/api/cart");
    expect(cartRes.status).toBe(401);

    const orderRes = await request(app).post("/api/orders").send({ confirmationId: "fake" });
    expect(orderRes.status).toBe(401);

    const mcpRes = await request(app)
      .post("/mcp")
      .send({ jsonrpc: "2.0", id: 1, method: "tools/list" });
    expect(mcpRes.status).toBe(401);

    const invalidMcpRes = await request(app)
      .post("/mcp")
      .set("Authorization", "Bearer invalid-token")
      .send({ jsonrpc: "2.0", id: 1, method: "tools/list" });
    expect(invalidMcpRes.status).toBe(401);
  });

  it("registers all 8 required MCP tools with schemas", async () => {
    const server = createTwiggyMcpServer({
      id: "test-user",
      email: "test@twiggy.local",
      name: "Test User",
      isEval: true,
      deliveryAddress: null,
      city: "Bengaluru",
      lat: null,
      lng: null,
      diet: "veg",
      allergens: ["peanut"],
      defaultBudget: 500,
    });
    const client = new Client({ name: "test-client", version: "1.0.0" });
    const [cTrans, sTrans] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(sTrans), client.connect(cTrans)]);
    const { tools } = await client.listTools();
    const names = tools.map((t) => t.name);
    for (const expected of MCP_TOOL_NAMES) {
      expect(names).toContain(expected);
    }
    expect(names).toHaveLength(8);
    await client.close();
    await server.close();
  });

  it("runs full DB-backed eval token, MCP, confirmation, and isolation flow when Postgres is connected", async () => {
    if (!(await isDatabaseAvailable())) {
      console.warn("Skipping DB-backed integration test: DATABASE_URL not reachable.");
      return;
    }

    // 1. Eval token endpoint
    const tokenRes = await request(app)
      .post("/api/eval/token")
      .send({ diet: "veg", allergens: ["peanut"], city: "Bengaluru", budget: 500 });
    expect(tokenRes.status).toBe(200);
    expect(typeof tokenRes.body.token).toBe("string");
    const tokenA = tokenRes.body.token;

    // 2. Second isolated user
    const tokenResB = await request(app)
      .post("/api/eval/token")
      .send({ diet: "nonveg", allergens: [], city: "Bengaluru", budget: 1000 });
    const tokenB = tokenResB.body.token;

    // 3. Unconfirmed order placement must fail
    const unconfirmed = await request(app)
      .post("/api/orders")
      .set("Authorization", `Bearer ${tokenA}`)
      .send({ confirmationId: "cnf_invalid_123" });
    expect(unconfirmed.status).toBe(400);

    // 4. MCP Streamable HTTP tools/list with Bearer token
    const mcpList = await request(app)
      .post("/mcp")
      .set("Authorization", `Bearer ${tokenA}`)
      .set("Accept", "application/json, text/event-stream")
      .send({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} });
    expect(mcpList.status).toBe(200);

    // 5. Cross-user isolation check on orders
    const ordersB = await request(app)
      .get("/api/orders")
      .set("Authorization", `Bearer ${tokenB}`);
    expect(ordersB.status).toBe(200);
    expect(ordersB.body.orders).toEqual([]);
  });
});
