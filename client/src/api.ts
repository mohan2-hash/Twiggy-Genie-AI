export interface UserProfile {
  id: string;
  email: string;
  name: string;
  isEval: boolean;
  deliveryAddress: string | null;
  city: string;
  lat: number | null;
  lng: number | null;
  diet: "veg" | "nonveg" | "jain" | "eggetarian";
  allergens: string[];
  defaultBudget: number;
}

export interface CartItem {
  cartItemId: string;
  dishId: string;
  name: string;
  vegType: string;
  jainFriendly: boolean;
  spiceLevel: number;
  allergens: string[];
  unitPrice: number;
  quantity: number;
  lineTotal: number;
  prepMinutes: number;
}

export interface CartState {
  restaurant: {
    id: string;
    name: string;
    city: string;
    isOpen: boolean;
    openHours: string;
  } | null;
  items: CartItem[];
  itemCount: number;
  subtotal: number;
  deliveryFee: number;
  tax: number;
  total: number;
  etaMinutes: number;
  etaSource: string;
  etaNote: string;
}

export interface OrderPreview extends CartState {
  confirmationId: string;
  expiresAt: string;
  ttlSeconds: number;
  applicableBudget: number;
  withinBudget: boolean;
  requiresHighValueConfirmation: boolean;
  warnings: string[];
}

export interface ToolTrace {
  tool: string;
  args: Record<string, unknown>;
  result: unknown;
  isError: boolean;
  durationMs: number;
}

const TOKEN_KEY = "twiggy_genie_token";

export function getStoredToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setStoredToken(token: string | null) {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
}

async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const token = getStoredToken();
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...((init?.headers as Record<string, string>) ?? {}),
  };

  const res = await fetch(path, { ...init, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.message || data.error || `Request failed (${res.status})`);
  }
  return data as T;
}

export const api = {
  health: () => apiFetch<{ status: string; dataset: { restaurants: number; dishes: number } }>("/api/health"),
  register: (body: Record<string, unknown>) =>
    apiFetch<{ token: string; user: UserProfile }>("/api/auth/register", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  login: (body: { email: string; password: string }) =>
    apiFetch<{ token: string; user: UserProfile }>("/api/auth/login", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  me: () => apiFetch<{ user: UserProfile }>("/api/auth/me"),
  updateProfile: (body: Partial<UserProfile>) =>
    apiFetch<{ user: UserProfile }>("/api/auth/profile", {
      method: "PUT",
      body: JSON.stringify(body),
    }),
  evalToken: (body: { diet: string; allergens: string[]; city: string; budget: number }) =>
    apiFetch<{ token: string }>("/api/eval/token", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  searchRestaurants: (params: Record<string, string | number | boolean | undefined>) => {
    const q = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== "") q.set(k, String(v));
    });
    return apiFetch<{ restaurants: any[]; totalMatches: number; city: string; etaNote: string }>(
      `/api/restaurants?${q.toString()}`
    );
  },
  getMenu: (restaurantId: string) =>
    apiFetch<{ restaurant: any; dishes: any[]; etaNote: string }>(`/api/restaurants/${restaurantId}/menu`),
  getCart: () => apiFetch<CartState>("/api/cart"),
  addToCart: (dishId: string, quantity = 1, replaceCart = false) =>
    apiFetch<CartState>("/api/cart/items", {
      method: "POST",
      body: JSON.stringify({ dishId, quantity, replaceCart }),
    }),
  updateCartItem: (dishId: string, quantity: number) =>
    apiFetch<CartState>(`/api/cart/items/${dishId}`, {
      method: "PATCH",
      body: JSON.stringify({ quantity }),
    }),
  clearCart: () => apiFetch<CartState>("/api/cart", { method: "DELETE" }),
  previewOrder: (body?: { budgetOverride?: number; highValueConfirmed?: boolean }) =>
    apiFetch<OrderPreview>("/api/orders/preview", {
      method: "POST",
      body: JSON.stringify(body ?? {}),
    }),
  placeOrder: (body: { confirmationId: string; highValueConfirmed?: boolean; budgetApprovedTotal?: number }) =>
    apiFetch<any>("/api/orders", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  listOrders: () => apiFetch<{ orders: any[] }>("/api/orders"),
  trackOrder: (id: string) => apiFetch<any>(`/api/orders/${id}`),
  cancelOrder: (id: string, reason?: string) =>
    apiFetch<any>(`/api/orders/${id}/cancel`, {
      method: "POST",
      body: JSON.stringify({ reason }),
    }),
  advanceOrder: (id: string, status: string) =>
    apiFetch<any>(`/api/orders/${id}/advance`, {
      method: "POST",
      body: JSON.stringify({ status }),
    }),
  async streamChat(
    message: string,
    conversationId: string | undefined,
    handlers: {
      onToolStart?: (data: { tool: string; args: Record<string, unknown> }) => void;
      onToolResult?: (data: ToolTrace) => void;
      onDone?: (data: { conversationId: string; reply: string; toolCalls: ToolTrace[] }) => void;
      onError?: (err: string) => void;
    }
  ) {
    const token = getStoredToken();
    const res = await fetch("/api/agent/chat?stream=true", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "text/event-stream",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({ message, conversationId, stream: true }),
    });

    if (!res.ok || !res.body) {
      const text = await res.text();
      throw new Error(text || `Chat failed (${res.status})`);
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const parts = buffer.split("\n\n");
      buffer = parts.pop() ?? "";

      for (const part of parts) {
        const lines = part.split("\n");
        let event = "message";
        let dataStr = "";
        for (const line of lines) {
          if (line.startsWith("event:")) event = line.slice(6).trim();
          if (line.startsWith("data:")) dataStr += line.slice(5).trim();
        }
        if (!dataStr) continue;
        const parsed = JSON.parse(dataStr);
        if (event === "tool_start") handlers.onToolStart?.(parsed);
        else if (event === "tool_result") handlers.onToolResult?.(parsed);
        else if (event === "done") handlers.onDone?.(parsed);
        else if (event === "error") handlers.onError?.(parsed.message || "Error");
      }
    }
  },
};
