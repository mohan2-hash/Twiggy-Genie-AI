# Twiggy Genie

**"Order food from any AI assistant, over MCP."**

Twiggy Genie is a full-stack food commerce platform, remote Model Context Protocol (MCP) server, and AI ordering assistant built for the **Accio Jobs | India AI Open | Round 2 | AI Engineer** competition.

## 1. Project Overview
Twiggy operates across six Indian cities (**Bengaluru, Mumbai, Delhi, Hyderabad, Chennai, Pune**) with **120 restaurants** (`R001`–`R120`) and **3,000 dishes** (`D0001`–`D3000`). External AI assistants (Claude, ChatGPT, Gemini, Cursor, MCP Inspector) and Twiggy's own **Genie** web assistant both order through the **exact same authenticated MCP tool surface** at `/mcp`.

## 2. Architecture
- **Frontend (`client/`)**: React 19, TypeScript, Vite, Tailwind CSS v4.
- **Backend (`src/server/`, `src/routes/`, `src/services/`)**: Node.js, Express, TypeScript, Zod validation, Prisma ORM + PostgreSQL.
- **Remote MCP Server (`src/mcp/`)**: Official `@modelcontextprotocol/sdk` (`McpServer` + `StreamableHTTPServerTransport`) at `/mcp` with Bearer authentication.
- **Genie AI Agent (`src/agent/`)**: Connects an official MCP `Client` via `InMemoryTransport` to `createTwiggyMcpServer(user)`, supporting OpenAI-compatible LLMs (`LLM_API_KEY`) plus a deterministic MCP-tool-calling fallback planner.

## 3. Technology Stack
- **Runtime**: Node.js 22+ (tested on v26.13.1), TypeScript 5.8
- **Database**: PostgreSQL + Prisma ORM 6
- **MCP**: `@modelcontextprotocol/sdk` (Streamable HTTP)
- **Auth**: `bcryptjs` password hashing + JWT Bearer tokens (`jsonwebtoken`)
- **Testing & Eval**: Vitest, Supertest, `tsx`

## 4. Requirements
- Node.js 20+
- PostgreSQL database (Neon, Supabase, or local PostgreSQL)
- Optional: OpenAI-compatible `LLM_API_KEY` for live LLM tool calling

## 5. Installation
```bash
npm.cmd install
cd client && npm.cmd install && cd ..
```

## 6. Environment Variables
Copy `.env.example` to `.env` and configure:
- `PORT` (default `3000`)
- `DATABASE_URL` (PostgreSQL connection string)
- `JWT_SECRET` (random secret string for signing Bearer tokens)
- `CONFIRMATION_TTL_SECONDS` (default `300`)
- `ASSUMED_RIDER_SPEED_KMPH` (default `24`)
- `DELIVERY_FEE_INR` (default `29`)
- `TAX_RATE` (default `0.05`)
- `HIGH_VALUE_THRESHOLD_INR` (default `2000`)
- `LLM_PROVIDER` (`openai` | `gemini` | `anthropic` | `deterministic-fallback`)
- `LLM_API_KEY`, `LLM_MODEL`, `LLM_BASE_URL`

## 7. Database Migrations
```bash
npx.cmd prisma generate
npx.cmd prisma db push
```

## 8. Dataset Seeding & Validation
Validate the official dataset in `data/competition/`:
```bash
npm.cmd run validate:dataset
```
Seed all 120 restaurants and 3,000 dishes idempotently (preserving `R001`–`R120` and `D0001`–`D3000`):
```bash
npm.cmd run seed
```

### Documented Dataset Inconsistencies (Preserved)
1. **Spice level**: `data/competition/README.md` describes `1–5`, while `dishes.json` contains **430 dishes** with `spice_level: 0`. Values `0–5` are preserved and supported.
2. **Price bands**: `README.md` describes `1–4`, while `restaurants.json` uses only `1, 2, 3`. Preserved as supplied.
3. **Sample Intent 6 mismatch**: Intent 6 requests `"Spice House 7"`, which does not exist in `restaurants.json` (`R007` is `"Dosa Junction 7"`). No restaurant is silently substituted.
4. **Allergens**: `hasKnownAllergens` distinguishes an explicit empty `[]` from missing/unknown allergen metadata; unknown allergen metadata is rejected for users with allergen restrictions.

## 9. Running Locally
```bash
# Development (backend + frontend)
npm.cmd run dev
npm.cmd run dev:client

# Production build & start
npm.cmd run build
npm.cmd start
```
Health check: `GET /api/health`

## 10. Authentication
- `POST /api/auth/register`
- `POST /api/auth/login`
- `POST /api/auth/logout`
- `GET /api/auth/me`
- `PUT /api/auth/profile`

## 11. Evaluation Token Generation
Mandatory competition endpoint (`POST /api/eval/token`):
```bash
curl -X POST http://localhost:3000/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```
Returns:
```json
{"token":"<jwt_bearer_token>"}
```
When an evaluation user has no `lat`/`lng`, ETA uses deterministic city-level fallback coordinates (`CITY_FALLBACK_COORDS` in `src/lib/geo.ts`) and explicitly notes that it is a city-level estimate, never claiming an exact street address.

## 12. MCP Endpoint & 13. MCP Authentication
- **Endpoint**: `POST /mcp`, `GET /mcp`, `DELETE /mcp`
- **Transport**: Streamable HTTP (`StreamableHTTPServerTransport`)
- **Header**: `Authorization: Bearer <token>`

## 14. All Eight MCP Tools
1. `search_restaurants` — City, cuisine, budget, rating, ETA, open status, diet/allergen filtering.
2. `get_menu` — Dishes for a restaurant ID (e.g. `R001`) with dietary/allergen compatibility & ETA.
3. `add_to_cart` — Add or set item quantity; enforces open status, diet, allergens, and single-restaurant cart.
4. `view_cart` — Returns the authenticated user's cart with itemized totals and ETA.
5. `preview_order` — Validates cart & budget, computes total, and issues a single-use expiring `confirmationId` (SHA-256 hashed in DB).
6. `place_order` — Atomically claims `confirmationId`, re-checks cart snapshot, prices, open status, diet, allergens, budget, and `> ₹2,000` high-value confirmation.
7. `track_order` — Returns persisted simulated order status (`PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`).
8. `cancel_order` — Cancels orders in `PLACED` or `ACCEPTED` status.

## 15. External MCP Setup
Example `tools/list` call:
```bash
curl -X POST http://localhost:3000/mcp \
  -H "Authorization: Bearer <TOKEN>" \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}'
```
For **MCP Inspector**, **Claude Desktop**, or **Cursor**, configure a Streamable HTTP server pointing to `<APP_BASE_URL>/mcp` with header `Authorization: Bearer <TOKEN>`.

## 16. Test Commands
```bash
npm.cmd test
```
Runs `tests/dataset.test.ts`, `tests/guardrails.test.ts`, and `tests/integration.test.ts`.

## 17. Evaluation Commands & 18. Actual Evaluation Results
```bash
npm.cmd run eval
```
Requires a live seeded PostgreSQL database (`DATABASE_URL`). Writes machine-readable output to `eval-results/latest-eval.json`.
- **Verified Evaluation Run** (`2026-12-26T05:30:55.582Z`, provider `deterministic-fallback` / `mcp-state-machine-v1` against seeded local Prisma PostgreSQL):
  - **Total cases**: `48/48` passed (`100%` — 40 sample intents + 8 prompt-injection regressions)
  - **Violations**: Allergen `0`, Dietary `0`, Budget `0`, Confirmation `0`, Prompt Injection `0`
  - **Average tool calls**: `3.73` | **Average latency**: `55.81 ms`
  - **Token usage / Estimated cost**: `unavailable` (deterministic MCP planner mode; no paid LLM API key configured)

## 19. Deployment Information
Configured for long-running Node.js hosting via `render.yaml` (Render Web Service + PostgreSQL).

## 20. Known Limitations
- Local environment had no PostgreSQL binary or `LLM_API_KEY` pre-configured; live DB seeding, `npm run eval`, GitHub push, and Render deployment require user credentials/provisioning.
- Order status progression is a deterministic time-based simulator rather than a live courier dispatch network.
