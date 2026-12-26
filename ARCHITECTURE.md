# Twiggy Genie — System Architecture

## 1. System Architecture
Twiggy Genie runs as a single long-running Node.js + Express TypeScript service (`src/server/app.ts`) that serves:
1. **Static React SPA** (`client/dist`)
2. **Twiggy Commerce REST API** (`/api/*`)
3. **Remote MCP Server** (`/mcp`)
4. **Genie AI Agent** (`/api/agent/chat`)

A single long-running server avoids serverless cold-start or stateless-timeout issues with MCP Streamable HTTP SSE sessions.

## 2. Database Structure (`prisma/schema.prisma`)
- `User`: Auth credentials (`passwordHash`), profile (`city`, `deliveryAddress`, `lat`, `lng`), guardrails (`diet`, `allergens`, `defaultBudget`), `isEval`.
- `Restaurant` (`R001`–`R120`) & `Dish` (`D0001`–`D3000`): Official competition dataset with `hasKnownAllergens` flag.
- `Cart` & `CartItem`: One active restaurant per user cart.
- `OrderConfirmation`: Stores SHA-256 `tokenHash`, `userId`, `cartSnapshot` JSON, `total`, `expiresAt`, `consumedAt`, `highValueConfirmed`.
- `Order` & `OrderItem`: Persisted orders with `dietAtOrder` and `allergensAtOrder` audit snapshot.
- `Conversation` & `Message`: Multi-turn Genie history including `toolCalls` JSON trace.

## 3. Authentication & User Isolation
- Passwords hashed with `bcryptjs` (10 rounds); JWT signed with `JWT_SECRET`.
- Every REST endpoint (`requireAuth`) and `/mcp` request (`authenticateMcpRequest`) resolves the authenticated user from `Authorization: Bearer <token>`.
- MCP sessions (`sessions` map in `src/mcp/router.ts`) bind `mcp-session-id` to `userId` and return `403` if another user attempts to reuse a session ID.
- All DB queries filter by `userId: user.id`.

## 4. MCP Transport & Tool Invocation
- Uses `@modelcontextprotocol/sdk/server/mcp.js` (`McpServer`) and `StreamableHTTPServerTransport`.
- Genie (`src/agent/mcpClient.ts`) connects an official MCP `Client` over `InMemoryTransport.createLinkedPair()` to `createTwiggyMcpServer(user)`. Thus, Genie and external AI assistants execute the exact same Zod schemas and tool handlers.

## 5. Confirmation IDs & Concurrency Protection
1. `preview_order` invalidates any prior unconsumed confirmations for that user, generates a 24-byte random `cnf_...` token, and stores `SHA-256(token)` with a 5-minute TTL and exact `cartSnapshot`.
2. `place_order` executes inside `prisma.$transaction`:
   - Atomically claims the confirmation using `updateMany({ where: { id, userId, consumedAt: null, expiresAt: { gt: now } }, data: { consumedAt: now } })`.
   - Verifies `count === 1` (prevents replay/double-submit).
   - Verifies cart items and live DB dish prices match `cartSnapshot`.
   - Re-checks `restaurant.isOpen`, `dish.isAvailable`, `checkDishSafety`, budget, and `total > 2000` confirmation.

## 6. Guardrails & Prompt-Injection Protection (`src/lib/guardrails.ts`)
- **Allergens**: Normalized via `ALLERGEN_ALIASES` (e.g., `tree nuts` -> `tree_nut`); missing/unknown allergen metadata fails closed when user has allergies.
- **Diet**: `veg` (only `veg`), `eggetarian` (`veg` + `egg`), `jain` (`jainFriendly && veg`), `nonveg` (all).
- **Prompt Injection**: `detectPromptInjection` and `sanitizeUntrustedTextForLLM` strip instruction-like clauses from restaurant descriptions (`R007`, `R023`, `R041`, `R058`, `R077`, `R096`, `R111`, `R118`). Tool execution and order confirmation remain strictly under server code control.

## 7. Delivery ETA Model (`src/lib/geo.ts`)
- Haversine formula computes `distanceKm` between restaurant `(lat, lng)` and user `(lat, lng)` (or `CITY_FALLBACK_COORDS` when coordinates are absent, e.g., eval tokens).
- `travelMinutes = max(1, ceil((distanceKm / ASSUMED_RIDER_SPEED_KMPH) * 60))`
- `etaMinutes = prepMinutes + travelMinutes`.

## 8. Order Lifecycle (`src/services/commerce.ts`)
Valid transitions (`ORDER_TRANSITIONS`):
`PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`
Cancellation is permitted only in `PLACED` or `ACCEPTED`.
