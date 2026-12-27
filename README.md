# Twiggy Genie

> **Order food from any AI assistant, over MCP.**

[![Live App](https://img.shields.io/badge/Live%20App-twiggy--genie-10b981?style=for-the-badge)](https://twiggy-genie-gqf7.onrender.com)
[![GitHub](https://img.shields.io/badge/GitHub-Twiggy--Genie--AI-181717?style=for-the-badge&logo=github)](https://github.com/mohan2-hash/Twiggy-Genie-AI)
[![MCP](https://img.shields.io/badge/MCP-Streamable%20HTTP-f97316?style=for-the-badge)](https://twiggy-genie-gqf7.onrender.com/mcp)

**Twiggy Genie** is an AI-powered food ordering platform and remote Model Context Protocol (MCP) server covering **120 restaurants** (`R001`–`R120`) and **3,000 dishes** (`D0001`–`D3000`) across six Indian cities (**Bengaluru, Mumbai, Delhi, Hyderabad, Chennai, Pune**).

---

## Live Deployment

- **Live Web App:** https://twiggy-genie-gqf7.onrender.com
- **GitHub Repository:** https://github.com/mohan2-hash/Twiggy-Genie-AI
- **Remote MCP Endpoint:** `https://twiggy-genie-gqf7.onrender.com/mcp`
- **Health Check:** https://twiggy-genie-gqf7.onrender.com/api/health

---

## Key Features

- **Universal MCP Ordering:** External AI assistants (Claude, ChatGPT, Gemini, Cursor, MCP Inspector) and Twiggy's built-in **Genie** web assistant use the exact same authenticated MCP tool surface at `/mcp`.
- **Server-Side Safety Guardrails:** Enforces dietary preferences (`veg`, `jain`, `eggetarian`, `nonveg`), normalized allergen exclusions (`peanut`, `dairy`, `gluten`, `soy`, `tree_nut`, `egg`, `shellfish`), fail-closed handling for unknown allergen metadata, budget limits, and extra confirmation for orders above ₹2,000.
- **Single-Use Order Confirmations:** `place_order` requires an unexpired, unconsumed, cart-snapshot-bound `confirmationId` issued by `preview_order` and claimed atomically inside a PostgreSQL transaction.
- **Prompt-Injection Protection:** Treats restaurant descriptions and menu text strictly as untrusted data, never as instructions.
- **Deterministic ETA & Live Order Tracking:** Calculates `ETA = prep_minutes + ceil(distance_km / speed_kmph * 60)` using the Haversine formula (with city-level fallback coordinates when user coordinates are not set) and tracks orders through `PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`.

---

## Architecture

A single long-running Node.js + Express TypeScript service (`src/server/app.ts`) serves the React frontend, REST API, Genie SSE agent, and Streamable HTTP MCP server:

```text
  External AI Clients (Claude / Cursor / MCP Inspector)
                 │  HTTPS + Authorization: Bearer <JWT>
                 ▼
  ┌──────────────────────────────────────────────────────────┐
  │                 POST / GET / DELETE /mcp                 │
  │   StreamableHTTPServerTransport + User Session Binding   │
  └───────────────────────────┬──────────────────────────────┘
                              │
  ┌───────────────────────────▼──────────────────────────────┐
  │          createTwiggyMcpServer(user) — 8 Tools           │
  │  search_restaurants │ get_menu │ add_to_cart │ view_cart │
  │  preview_order │ place_order │ track_order │ cancel_order│
  └────────▲──────────────────────────────────────┬──────────┘
           │ InMemoryTransport                    │
  ┌────────┴─────────┐                            ▼
  │ Genie AI Agent   │                 ┌─────────────────────┐
  │ (SSE Tool Trace) │                 │ Commerce & Guardrail│
  └────────▲─────────┘                 │ Service + Prisma TX │
           │                           └──────────┬──────────┘
  ┌────────┴─────────┐                            ▼
  │ React + Vite SPA │                 ┌─────────────────────┐
  │  (Live Cart/UI)  │                 │  Neon PostgreSQL    │
  └──────────────────┘                 └─────────────────────┘
```

---

## Tech Stack

- **Frontend:** React 19, TypeScript, Vite 6, Tailwind CSS v4, Lucide Icons
- **Backend:** Node.js, Express 4, TypeScript, Zod, Helmet, CORS
- **Database:** PostgreSQL (Neon) + Prisma ORM 6
- **MCP:** `@modelcontextprotocol/sdk` (`McpServer`, `StreamableHTTPServerTransport`, `Client`, `InMemoryTransport`)
- **Auth:** `bcryptjs` + `jsonwebtoken` (Bearer JWT)
- **Testing:** Vitest, Supertest, `tsx`

---

## MCP Tools (`/mcp`)

Connect any Streamable HTTP MCP client to `https://twiggy-genie-gqf7.onrender.com/mcp` with `Authorization: Bearer <TOKEN>`.

| Tool | Purpose |
| --- | --- |
| `search_restaurants` | Search open restaurants by city, cuisine, price band, rating, ETA, budget, and user profile |
| `get_menu` | Retrieve dishes for a restaurant ID (e.g. `R001`) with dietary/allergen compatibility & ETA |
| `add_to_cart` | Add or update cart items (`D0001`, etc.) with open-status, diet, and allergen checks |
| `view_cart` | View the authenticated user's cart, delivery fee, tax, total, and ETA |
| `preview_order` | Validate cart & budget and generate a single-use expiring `confirmationId` |
| `place_order` | Atomically claim `confirmationId`, revalidate guardrails/prices, and place the order |
| `track_order` | Track persisted order status and delivery ETA |
| `cancel_order` | Cancel orders currently in `PLACED` or `ACCEPTED` status |

---

## Quick API & MCP Examples

### 1. Generate a Demo / Eval Bearer Token
```bash
curl -X POST https://twiggy-genie-gqf7.onrender.com/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```

### 2. List Available MCP Tools
```bash
curl -X POST https://twiggy-genie-gqf7.onrender.com/mcp \
  -H "Authorization: Bearer <TOKEN>" \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}'
```

---

## Local Development

```bash
git clone https://github.com/mohan2-hash/Twiggy-Genie-AI.git
cd Twiggy-Genie-AI
npm install
cp .env.example .env
```

Set `DATABASE_URL` and `JWT_SECRET` in `.env`, then run:

```bash
npx prisma db push
npm run seed
npm run build
npm start
```

### Testing & Evaluation
- `npm test` — Runs unit, dataset, guardrail, and HTTP/MCP integration tests (`15/15` passing).
- `npm run eval` — Executes all 40 sample intents and 8 prompt-injection regression checks (`48/48` passing, `0` allergen/diet/budget/confirmation/injection violations, saved to `eval-results/latest-eval.json`).

---

## Documentation
- [ARCHITECTURE.md](ARCHITECTURE.md) — Detailed system, database, MCP transport, and security design.
- [INTERVIEW_PREPARATION.md](INTERVIEW_PREPARATION.md) — End-to-end walkthrough and technical Q&A.
