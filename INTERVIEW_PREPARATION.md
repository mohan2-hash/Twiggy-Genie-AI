# Twiggy Genie — Interview Preparation (20-Minute Walkthrough)

## 20-Minute Walkthrough Script
- **0:00–2:00 (Introduction)**: Problem statement ("Order food from any AI assistant, over MCP"), 6 Indian cities, 120 restaurants, 3,000 dishes, and the three pillars: Commerce API, Remote MCP Server (`/mcp`), and Genie Web App.
- **2:00–6:00 (Architecture)**: Walk through `src/server/app.ts`, `prisma/schema.prisma`, and `src/agent/mcpClient.ts` showing how Genie uses an official MCP `Client` over `InMemoryTransport` against `createTwiggyMcpServer(user)`—zero duplicated commerce logic.
- **6:00–13:00 (Live Demo)**:
  1. Generate an isolated session via `POST /api/eval/token` or sign up in the UI.
  2. Ask Genie: *"Order something spicy under ₹300 that arrives in 30 minutes"*. Show the live SSE MCP tool trace (`view_cart` → `search_restaurants` → `get_menu` → `add_to_cart` → `preview_order`).
  3. Multi-turn edit: *"Make it two"* → *"Show the final amount"* → *"Yes"* → `place_order` → live order tracking stepper.
- **13:00–17:00 (MCP & Safety)**: Show `src/lib/guardrails.ts` (allergen fail-closed, dietary rules, ₹2,000 threshold, prompt-injection sanitization for `R007`..`R118`) and `src/services/commerce.ts` (SHA-256 hashed single-use `confirmationId` + atomic `updateMany` claim in `prisma.$transaction`).
- **17:00–20:00 (Evaluations & Lessons)**: Discuss dataset validation (`spice_level: 0` on 430 dishes, `price_band` 1–3, Intent 6 `"Spice House 7"` mismatch) and `src/eval/run-eval.ts` covering all 40 intents + 8 injection regressions.

---

## 20 Key Questions & Answers (Grounded in Real Code)

1. **Why this architecture?** A single long-running Node.js + Express app (`src/server/app.ts`) avoids serverless SSE/session drops for MCP Streamable HTTP while keeping REST, MCP, and React in one deployable unit.
2. **Why this technology stack?** TypeScript end-to-end with Zod schemas shared between Express validation and MCP `registerTool` definitions, plus Prisma ORM for atomic PostgreSQL transactions.
3. **What is MCP?** Model Context Protocol—an open JSON-RPC standard allowing any AI client to discover and invoke typed tools (`tools/list`, `tools/call`) over Streamable HTTP (`/mcp`).
4. **Why use MCP here?** Instead of coupling ordering logic to one chatbot, exposing the 8 tools over `/mcp` lets Claude, ChatGPT, Cursor, or Genie all place safe, authenticated orders through one contract.
5. **How does an external assistant connect?** Configure Streamable HTTP at `<APP_BASE_URL>/mcp` with `Authorization: Bearer <token>`.
6. **How does bearer authentication work?** `resolveUserFromBearer` in `src/lib/auth.ts` verifies the JWT with `JWT_SECRET` and loads the user from PostgreSQL on every request.
7. **How is user data isolated?** Every query filters by `userId: user.id`, and `src/mcp/router.ts` binds each `mcp-session-id` to `user.id` (returning `403` on cross-user session access).
8. **How does the confirmation ID work?** `previewOrder` creates a 24-byte random `cnf_...` ID, stores `SHA-256(id)` in `OrderConfirmation` with a 300s TTL and exact `cartSnapshot`, and invalidates older unconsumed tokens.
9. **Why does confirmation live in backend code?** Because LLMs can hallucinate or be prompt-injected (e.g., `R041` claiming pre-approval). Backend `placeOrder` requires a valid, unconsumed, matching-snapshot `confirmationId` inside `prisma.$transaction`.
10. **How does the agent decide to ask vs act?** In `src/agent/genie.ts`, ambiguous requests (like isolated `"make it two"` with an empty cart) return a clarifying question; clear requests search, add, preview, and pause for `"yes"`.
11. **How are allergens validated?** `normalizeAllergenList` maps variants (`tree nuts` → `tree_nut`); `checkAllergenSafety` blocks matching allergens AND fails closed if `hasKnownAllergens === false`.
12. **How are dietary restrictions enforced?** `checkDietarySuitability` checks `vegType` (`veg`, `egg`, `nonveg`) and `jainFriendly` in both `searchRestaurants`, `getRestaurantMenu`, `addToCart`, `previewOrder`, and `placeOrder`.
13. **How is budget protection implemented?** `checkBudgetAndThreshold` checks `total <= applicableBudget` (including `DELIVERY_FEE_INR` and `TAX_RATE`) and requires `highValueConfirmed: true` when `total > 2000`.
14. **How is prompt injection handled?** `detectPromptInjection` & `sanitizeUntrustedTextForLLM` strip instruction patterns from restaurant descriptions, and the backend never reads addresses or approvals from restaurant data.
15. **How is delivery ETA calculated?** `src/lib/geo.ts` uses Haversine distance (`haversineDistanceKm`) + `ceil(distanceKm / 24 * 60) + prepMinutes`, with `CITY_FALLBACK_COORDS` when coordinates are absent.
16. **How is an order tracked?** `trackOrder` syncs persisted status (`PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`) using `ORDER_TRANSITIONS` in `src/services/commerce.ts`.
17. **How are the sample intents evaluated?** `src/eval/run-eval.ts` (`npm run eval`) provisions isolated eval users for all 40 intents + 8 injection regressions and runs `runGenieTurn` over real MCP tools.
18. **Explain one actual dataset/eval issue and fix.** Intent 6 asks for `"Spice House 7"`, which doesn't exist (`R007` is `"Dosa Junction 7"`). Instead of silently substituting `R007`, Genie reports the mismatch honestly and offers safe alternatives.
19. **What happens if the LLM fails?** `runGenieTurn` catches LLM API errors and seamlessly falls back to `runDeterministicMcpAgent` using the same MCP client and safety rules.
20. **What limitations remain?** Order progression is simulated rather than connected to live couriers, and local evaluation requires a PostgreSQL `DATABASE_URL`.
