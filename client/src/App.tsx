import React, { useEffect, useState } from "react";
import {
  Sparkles,
  ShoppingBag,
  MapPin,
  ShieldCheck,
  Clock,
  Send,
  Utensils,
  User,
  LogOut,
  CheckCircle2,
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Plus,
  Minus,
  Trash2,
  Package,
  RefreshCw,
  Terminal,
  Flame,
  Star,
} from "lucide-react";
import {
  api,
  getStoredToken,
  setStoredToken,
  type CartState,
  type OrderPreview,
  type ToolTrace,
  type UserProfile,
} from "./api";

type PageView = "landing" | "auth" | "genie" | "discover" | "orders" | "profile";

interface ChatMsg {
  id: string;
  role: "user" | "assistant";
  content: string;
  toolCalls?: ToolTrace[];
}

const CITIES = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"];
const ALLERGEN_OPTIONS = ["peanut", "dairy", "gluten", "soy", "tree_nut", "egg", "shellfish"];
const ORDER_STEPS = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"];

const SUGGESTED_PROMPTS = [
  "Order something spicy under ₹300 that arrives in 30 minutes",
  "Find South Indian restaurants in Bengaluru",
  "Make it two",
  "Show the final amount",
  "Yes",
];

export default function App() {
  const [page, setPage] = useState<PageView>("landing");
  const [user, setUser] = useState<UserProfile | null>(null);
  const [cart, setCart] = useState<CartState | null>(null);
  const [orders, setOrders] = useState<any[]>([]);
  const [activeOrder, setActiveOrder] = useState<any | null>(null);
  const [preview, setPreview] = useState<OrderPreview | null>(null);
  const [highValueChecked, setHighValueChecked] = useState(false);
  const [budgetOverrideChecked, setBudgetOverrideChecked] = useState(false);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [successBanner, setSuccessBanner] = useState<string | null>(null);

  // Auth state
  const [authMode, setAuthMode] = useState<"login" | "register">("login");
  const [authForm, setAuthForm] = useState({
    name: "",
    email: "",
    password: "",
    city: "Bengaluru",
    deliveryAddress: "",
    diet: "veg" as UserProfile["diet"],
    allergens: [] as string[],
    defaultBudget: 500,
  });

  // Genie chat state
  const [conversationId, setConversationId] = useState<string | undefined>();
  const [messages, setMessages] = useState<ChatMsg[]>([]);
  const [chatInput, setChatInput] = useState("");
  const [chatLoading, setChatLoading] = useState(false);
  const [liveTools, setLiveTools] = useState<Array<{ tool: string; status: "running" | "done"; trace?: ToolTrace }>>([]);
  const [expandedTraces, setExpandedTraces] = useState<Record<string, boolean>>({});

  // Discovery state
  const [restaurants, setRestaurants] = useState<any[]>([]);
  const [selectedCity, setSelectedCity] = useState("Bengaluru");
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedMenu, setSelectedMenu] = useState<{ restaurant: any; dishes: any[]; etaNote: string } | null>(null);
  const [discoverLoading, setDiscoverLoading] = useState(false);

  // Profile form
  const [profileForm, setProfileForm] = useState<Partial<UserProfile>>({});

  useEffect(() => {
    const token = getStoredToken();
    if (token) {
      loadSession();
    } else {
      loadPublicRestaurants("Bengaluru");
    }
  }, []);

  async function loadSession() {
    try {
      const { user: me } = await api.me();
      setUser(me);
      setProfileForm(me);
      setSelectedCity(me.city);
      const [c, o] = await Promise.all([api.getCart(), api.listOrders()]);
      setCart(c);
      setOrders(o.orders);
      await loadPublicRestaurants(me.city);
      if (page === "landing" || page === "auth") {
        setPage("genie");
      }
    } catch {
      setStoredToken(null);
      setUser(null);
    }
  }

  async function loadPublicRestaurants(city: string, q = "") {
    setDiscoverLoading(true);
    try {
      const res = await api.searchRestaurants({ city, q, limit: 30 });
      setRestaurants(res.restaurants);
    } catch (e: any) {
      setErrorBanner(e.message);
    } finally {
      setDiscoverLoading(false);
    }
  }

  async function refreshCartAndOrders() {
    if (!getStoredToken()) return;
    try {
      const [c, o] = await Promise.all([api.getCart(), api.listOrders()]);
      setCart(c);
      setOrders(o.orders);
    } catch {
      // ignore
    }
  }

  async function handleAuthSubmit(e: React.FormEvent) {
    e.preventDefault();
    setErrorBanner(null);
    try {
      const res =
        authMode === "login"
          ? await api.login({ email: authForm.email, password: authForm.password })
          : await api.register(authForm);
      setStoredToken(res.token);
      setUser(res.user);
      setProfileForm(res.user);
      setSelectedCity(res.user.city);
      await refreshCartAndOrders();
      await loadPublicRestaurants(res.user.city);
      setPage("genie");
    } catch (err: any) {
      setErrorBanner(err.message);
    }
  }

  async function handleQuickEvalSession() {
    setErrorBanner(null);
    try {
      const { token } = await api.evalToken({
        diet: "veg",
        allergens: ["peanut"],
        city: "Bengaluru",
        budget: 500,
      });
      setStoredToken(token);
      await loadSession();
      setSuccessBanner("Created isolated evaluation session (Veg, No Peanut, Bengaluru, ₹500 budget).");
    } catch (err: any) {
      setErrorBanner(err.message);
    }
  }

  function handleLogout() {
    setStoredToken(null);
    setUser(null);
    setCart(null);
    setOrders([]);
    setMessages([]);
    setConversationId(undefined);
    setPage("landing");
  }

  async function handleSendChat(textOverride?: string) {
    const text = (textOverride ?? chatInput).trim();
    if (!text || chatLoading) return;
    if (!user) {
      setPage("auth");
      return;
    }

    setErrorBanner(null);
    setChatInput("");
    setChatLoading(true);
    setLiveTools([]);
    const userMsg: ChatMsg = { id: `u-${Date.now()}`, role: "user", content: text };
    setMessages((prev) => [...prev, userMsg]);

    try {
      await api.streamChat(text, conversationId, {
        onToolStart: (d) => {
          setLiveTools((prev) => [...prev, { tool: d.tool, status: "running" }]);
        },
        onToolResult: (trace) => {
          setLiveTools((prev) => {
            const copy = [...prev];
            const idx = copy.findIndex((x) => x.tool === trace.tool && x.status === "running");
            if (idx !== -1) copy[idx] = { tool: trace.tool, status: "done", trace };
            else copy.push({ tool: trace.tool, status: "done", trace });
            return copy;
          });
        },
        onDone: async (done) => {
          setConversationId(done.conversationId);
          setMessages((prev) => [
            ...prev,
            {
              id: `a-${Date.now()}`,
              role: "assistant",
              content: done.reply,
              toolCalls: done.toolCalls,
            },
          ]);
          setLiveTools([]);
          await refreshCartAndOrders();
        },
        onError: (err) => setErrorBanner(err),
      });
    } catch (err: any) {
      setErrorBanner(err.message);
    } finally {
      setChatLoading(false);
    }
  }

  async function handleOpenMenu(restaurantId: string) {
    setErrorBanner(null);
    try {
      const res = await api.getMenu(restaurantId);
      setSelectedMenu(res);
    } catch (err: any) {
      setErrorBanner(err.message);
    }
  }

  async function handleAddDish(dishId: string) {
    if (!user) {
      setPage("auth");
      return;
    }
    setErrorBanner(null);
    try {
      const updated = await api.addToCart(dishId, 1, false);
      setCart(updated);
      setSuccessBanner("Added item to cart.");
    } catch (err: any) {
      if (err.message.includes("already contains items from restaurant")) {
        if (window.confirm("Your cart has items from another restaurant. Replace cart with this item?")) {
          const updated = await api.addToCart(dishId, 1, true);
          setCart(updated);
        }
      } else {
        setErrorBanner(err.message);
      }
    }
  }

  async function handleUpdateQty(dishId: string, qty: number) {
    setErrorBanner(null);
    try {
      const updated = await api.updateCartItem(dishId, qty);
      setCart(updated);
    } catch (err: any) {
      setErrorBanner(err.message);
    }
  }

  async function handleOpenPreview() {
    setErrorBanner(null);
    try {
      const p = await api.previewOrder();
      setPreview(p);
      setHighValueChecked(false);
      setBudgetOverrideChecked(false);
    } catch (err: any) {
      setErrorBanner(err.message);
    }
  }

  async function handleConfirmOrder() {
    if (!preview) return;
    setErrorBanner(null);
    try {
      const order = await api.placeOrder({
        confirmationId: preview.confirmationId,
        highValueConfirmed: preview.requiresHighValueConfirmation ? highValueChecked : false,
        budgetApprovedTotal: !preview.withinBudget && budgetOverrideChecked ? preview.total : undefined,
      });
      setPreview(null);
      setActiveOrder(order);
      await refreshCartAndOrders();
      setPage("orders");
      setSuccessBanner(`Order ${order.orderNumber} placed successfully!`);
    } catch (err: any) {
      setErrorBanner(err.message);
    }
  }

  async function handleSaveProfile(e: React.FormEvent) {
    e.preventDefault();
    setErrorBanner(null);
    try {
      const { user: updated } = await api.updateProfile(profileForm);
      setUser(updated);
      setProfileForm(updated);
      setSelectedCity(updated.city);
      await loadPublicRestaurants(updated.city);
      setSuccessBanner("Profile and dietary guardrails saved.");
    } catch (err: any) {
      setErrorBanner(err.message);
    }
  }

  return (
    <div className="min-h-screen flex flex-col bg-stone-50 text-stone-900">
      {/* Top Navbar */}
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur border-b border-stone-200">
        <div className="max-w-7xl mx-auto px-4 h-16 flex items-center justify-between gap-4">
          <button
            onClick={() => setPage(user ? "genie" : "landing")}
            className="flex items-center gap-2.5 text-left"
          >
            <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-orange-500 to-amber-500 flex items-center justify-center text-white shadow-sm">
              <Sparkles className="w-5 h-5" />
            </div>
            <div>
              <span className="font-bold text-lg tracking-tight text-stone-900">Twiggy Genie</span>
              <span className="hidden sm:inline-block ml-2 text-xs px-2 py-0.5 rounded-full bg-orange-100 text-orange-700 font-medium">
                MCP Powered
              </span>
            </div>
          </button>

          <nav className="flex items-center gap-1 sm:gap-2">
            <button
              onClick={() => setPage("discover")}
              className={`px-3 py-1.5 rounded-lg text-sm font-medium transition ${
                page === "discover" ? "bg-orange-50 text-orange-700" : "text-stone-600 hover:bg-stone-100"
              }`}
            >
              Restaurants
            </button>
            {user && (
              <>
                <button
                  onClick={() => setPage("genie")}
                  className={`px-3 py-1.5 rounded-lg text-sm font-medium transition ${
                    page === "genie" ? "bg-orange-50 text-orange-700" : "text-stone-600 hover:bg-stone-100"
                  }`}
                >
                  Genie AI
                </button>
                <button
                  onClick={() => {
                    refreshCartAndOrders();
                    setPage("orders");
                  }}
                  className={`px-3 py-1.5 rounded-lg text-sm font-medium transition ${
                    page === "orders" ? "bg-orange-50 text-orange-700" : "text-stone-600 hover:bg-stone-100"
                  }`}
                >
                  Orders {orders.length > 0 && `(${orders.length})`}
                </button>
                <button
                  onClick={() => setPage("profile")}
                  className={`px-3 py-1.5 rounded-lg text-sm font-medium transition flex items-center gap-1.5 ${
                    page === "profile" ? "bg-orange-50 text-orange-700" : "text-stone-600 hover:bg-stone-100"
                  }`}
                >
                  <User className="w-4 h-4" />
                  <span className="hidden md:inline">{user.name.split(" ")[0]}</span>
                </button>
                <button
                  onClick={handleLogout}
                  title="Logout"
                  className="p-2 rounded-lg text-stone-500 hover:bg-stone-100 hover:text-stone-800"
                >
                  <LogOut className="w-4 h-4" />
                </button>
              </>
            )}
            {!user && (
              <button
                onClick={() => setPage("auth")}
                className="px-4 py-1.5 rounded-lg bg-orange-600 text-white text-sm font-semibold hover:bg-orange-700 transition"
              >
                Sign In
              </button>
            )}
          </nav>
        </div>
      </header>

      {/* Banners */}
      {errorBanner && (
        <div className="bg-red-50 border-b border-red-200 px-4 py-2.5 text-sm text-red-800 flex items-center justify-between max-w-7xl mx-auto w-full mt-2 rounded-lg">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-red-600 shrink-0" />
            <span>{errorBanner}</span>
          </div>
          <button onClick={() => setErrorBanner(null)} className="text-red-600 font-semibold ml-4">
            Dismiss
          </button>
        </div>
      )}
      {successBanner && (
        <div className="bg-emerald-50 border-b border-emerald-200 px-4 py-2.5 text-sm text-emerald-800 flex items-center justify-between max-w-7xl mx-auto w-full mt-2 rounded-lg">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>{successBanner}</span>
          </div>
          <button onClick={() => setSuccessBanner(null)} className="text-emerald-700 font-semibold ml-4">
            Dismiss
          </button>
        </div>
      )}

      {/* Main Content */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 py-6">
        {/* LANDING PAGE */}
        {page === "landing" && (
          <div className="space-y-10">
            <section className="rounded-3xl bg-gradient-to-br from-stone-900 via-stone-800 to-orange-950 text-white p-8 md:p-14 shadow-xl">
              <div className="max-w-3xl space-y-6">
                <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-orange-500/20 border border-orange-400/30 text-orange-200 text-xs font-medium">
                  <Terminal className="w-3.5 h-3.5" />
                  Remote MCP Server + Server-Enforced Safety Guardrails
                </div>
                <h1 className="text-4xl md:text-5xl font-extrabold tracking-tight leading-tight">
                  Order food from any AI assistant, <span className="text-orange-400">over MCP.</span>
                </h1>
                <p className="text-stone-300 text-lg leading-relaxed">
                  Twiggy Genie connects 120 curated restaurants and 3,000 dishes across 6 Indian cities directly to Claude, ChatGPT, Gemini, or Twiggy&apos;s own Genie assistant—with strict dietary, allergen, budget, and single-use confirmation protection.
                </p>
                <div className="flex flex-wrap gap-3 pt-2">
                  <button
                    onClick={() => setPage("auth")}
                    className="px-6 py-3 rounded-xl bg-orange-500 hover:bg-orange-600 text-white font-semibold shadow-lg shadow-orange-500/25 transition flex items-center gap-2"
                  >
                    <Sparkles className="w-4 h-4" />
                    Start Ordering with Genie
                  </button>
                  <button
                    onClick={handleQuickEvalSession}
                    className="px-6 py-3 rounded-xl bg-white/10 hover:bg-white/20 text-white font-semibold border border-white/20 transition"
                  >
                    Instant Demo Session (Eval Token)
                  </button>
                  <button
                    onClick={() => setPage("discover")}
                    className="px-5 py-3 rounded-xl bg-transparent hover:bg-white/10 text-stone-200 font-medium border border-stone-600 transition"
                  >
                    Browse 120 Restaurants
                  </button>
                </div>
              </div>
            </section>

            <section className="grid md:grid-cols-3 gap-5">
              <div className="bg-white p-6 rounded-2xl border border-stone-200 shadow-sm space-y-2">
                <ShieldCheck className="w-7 h-7 text-emerald-600" />
                <h3 className="font-bold text-lg">Hard Server Guardrails</h3>
                <p className="text-sm text-stone-600">
                  Allergens (peanut, dairy, gluten, soy, tree_nut, egg, shellfish), dietary rules (Veg, Jain, Eggetarian), and budgets are enforced in backend transactions—not just AI prompts.
                </p>
              </div>
              <div className="bg-white p-6 rounded-2xl border border-stone-200 shadow-sm space-y-2">
                <Terminal className="w-7 h-7 text-orange-600" />
                <h3 className="font-bold text-lg">8 Remote MCP Tools</h3>
                <p className="text-sm text-stone-600">
                  Streamable HTTP at <code className="bg-stone-100 px-1.5 py-0.5 rounded text-xs">/mcp</code> with Bearer authentication. Genie uses the exact same MCP tool surface as external AI clients.
                </p>
              </div>
              <div className="bg-white p-6 rounded-2xl border border-stone-200 shadow-sm space-y-2">
                <Clock className="w-7 h-7 text-amber-600" />
                <h3 className="font-bold text-lg">Single-Use Confirmation IDs</h3>
                <p className="text-sm text-stone-600">
                  Every order requires a cryptographic <code className="bg-stone-100 px-1.5 py-0.5 rounded text-xs">preview_order</code> confirmation ID bound to your cart snapshot, plus extra confirmation above ₹2,000.
                </p>
              </div>
            </section>
          </div>
        )}

        {/* AUTH PAGE */}
        {page === "auth" && (
          <div className="max-w-md mx-auto bg-white rounded-2xl border border-stone-200 p-6 md:p-8 shadow-sm">
            <div className="flex gap-2 mb-6 bg-stone-100 p-1 rounded-xl">
              <button
                onClick={() => setAuthMode("login")}
                className={`flex-1 py-2 rounded-lg text-sm font-semibold transition ${
                  authMode === "login" ? "bg-white shadow text-stone-900" : "text-stone-600"
                }`}
              >
                Login
              </button>
              <button
                onClick={() => setAuthMode("register")}
                className={`flex-1 py-2 rounded-lg text-sm font-semibold transition ${
                  authMode === "register" ? "bg-white shadow text-stone-900" : "text-stone-600"
                }`}
              >
                Create Account
              </button>
            </div>

            <form onSubmit={handleAuthSubmit} className="space-y-4">
              {authMode === "register" && (
                <div>
                  <label className="block text-xs font-semibold text-stone-600 mb-1">Full Name</label>
                  <input
                    required
                    value={authForm.name}
                    onChange={(e) => setAuthForm({ ...authForm, name: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-stone-300 text-sm"
                    placeholder="Aarav Sharma"
                  />
                </div>
              )}
              <div>
                <label className="block text-xs font-semibold text-stone-600 mb-1">Email</label>
                <input
                  required
                  type="email"
                  value={authForm.email}
                  onChange={(e) => setAuthForm({ ...authForm, email: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-stone-300 text-sm"
                  placeholder="you@example.com"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-stone-600 mb-1">Password</label>
                <input
                  required
                  type="password"
                  minLength={6}
                  value={authForm.password}
                  onChange={(e) => setAuthForm({ ...authForm, password: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-stone-300 text-sm"
                  placeholder="••••••••"
                />
              </div>

              {authMode === "register" && (
                <>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-stone-600 mb-1">City</label>
                      <select
                        value={authForm.city}
                        onChange={(e) => setAuthForm({ ...authForm, city: e.target.value })}
                        className="w-full px-3 py-2 rounded-lg border border-stone-300 text-sm"
                      >
                        {CITIES.map((c) => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-stone-600 mb-1">Diet</label>
                      <select
                        value={authForm.diet}
                        onChange={(e) => setAuthForm({ ...authForm, diet: e.target.value as any })}
                        className="w-full px-3 py-2 rounded-lg border border-stone-300 text-sm"
                      >
                        <option value="veg">Veg</option>
                        <option value="jain">Jain</option>
                        <option value="eggetarian">Eggetarian</option>
                        <option value="nonveg">Non-Veg</option>
                      </select>
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-stone-600 mb-1">Delivery Address</label>
                    <input
                      value={authForm.deliveryAddress}
                      onChange={(e) => setAuthForm({ ...authForm, deliveryAddress: e.target.value })}
                      className="w-full px-3 py-2 rounded-lg border border-stone-300 text-sm"
                      placeholder="Indiranagar 100ft Road"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-stone-600 mb-1">Default Budget (₹)</label>
                    <input
                      type="number"
                      min={50}
                      value={authForm.defaultBudget}
                      onChange={(e) => setAuthForm({ ...authForm, defaultBudget: Number(e.target.value) })}
                      className="w-full px-3 py-2 rounded-lg border border-stone-300 text-sm"
                    />
                  </div>
                </>
              )}

              <button
                type="submit"
                className="w-full py-2.5 rounded-xl bg-orange-600 hover:bg-orange-700 text-white font-semibold text-sm transition"
              >
                {authMode === "login" ? "Sign In" : "Create Account & Continue"}
              </button>
            </form>

            <div className="mt-5 pt-5 border-t border-stone-200">
              <button
                onClick={handleQuickEvalSession}
                className="w-full py-2 rounded-xl border border-stone-300 hover:bg-stone-50 text-xs font-semibold text-stone-700"
              >
                Or Launch Instant Demo Session (POST /api/eval/token)
              </button>
            </div>
          </div>
        )}

        {/* GENIE CHAT + LIVE CART */}
        {page === "genie" && user && (
          <div className="grid lg:grid-cols-12 gap-6 items-start">
            {/* Chat Column */}
            <div className="lg:col-span-8 bg-white rounded-2xl border border-stone-200 shadow-sm flex flex-col h-[76vh]">
              <div className="px-5 py-3.5 border-b border-stone-200 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="font-bold text-stone-900 flex items-center gap-2">
                    <Sparkles className="w-4 h-4 text-orange-600" />
                    Genie Assistant
                  </h2>
                  <p className="text-xs text-stone-500">
                    Active Guardrails: <strong className="uppercase">{user.diet}</strong> · City: <strong>{user.city}</strong> · Budget: <strong>₹{user.defaultBudget}</strong> · Allergens: <strong>{user.allergens.join(", ") || "none"}</strong>
                  </p>
                </div>
                <button
                  onClick={() => {
                    setConversationId(undefined);
                    setMessages([]);
                  }}
                  className="text-xs px-2.5 py-1 rounded-lg border border-stone-200 hover:bg-stone-50 text-stone-600"
                >
                  New Chat
                </button>
              </div>

              <div className="flex-1 overflow-y-auto p-5 space-y-4">
                {messages.length === 0 && (
                  <div className="text-center py-8 space-y-4">
                    <div className="w-12 h-12 rounded-2xl bg-orange-100 text-orange-600 flex items-center justify-center mx-auto">
                      <Sparkles className="w-6 h-6" />
                    </div>
                    <h3 className="font-semibold text-stone-800">Tell Genie what you&apos;re craving</h3>
                    <p className="text-sm text-stone-500 max-w-md mx-auto">
                      Genie executes every search, menu lookup, cart edit, and order confirmation through the authenticated MCP server.
                    </p>
                    <div className="flex flex-wrap justify-center gap-2 pt-2">
                      {SUGGESTED_PROMPTS.map((p) => (
                        <button
                          key={p}
                          onClick={() => handleSendChat(p)}
                          className="text-xs px-3 py-1.5 rounded-full bg-stone-100 hover:bg-orange-50 hover:text-orange-700 text-stone-700 border border-stone-200 transition"
                        >
                          {p}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {messages.map((m) => (
                  <div key={m.id} className={`flex flex-col ${m.role === "user" ? "items-end" : "items-start"}`}>
                    <div
                      className={`max-w-[85%] rounded-2xl px-4 py-3 text-sm whitespace-pre-wrap ${
                        m.role === "user"
                          ? "bg-orange-600 text-white"
                          : "bg-stone-100 text-stone-900 border border-stone-200"
                      }`}
                    >
                      {m.content}
                    </div>
                    {m.toolCalls && m.toolCalls.length > 0 && (
                      <div className="mt-1.5 max-w-[85%] w-full">
                        <button
                          onClick={() =>
                            setExpandedTraces((prev) => ({ ...prev, [m.id]: !prev[m.id] }))
                          }
                          className="text-xs text-stone-500 hover:text-stone-800 flex items-center gap-1"
                        >
                          <Terminal className="w-3 h-3" />
                          <span>{m.toolCalls.length} MCP tool call(s)</span>
                          {expandedTraces[m.id] ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                        </button>
                        {expandedTraces[m.id] && (
                          <div className="mt-1.5 space-y-1.5 bg-stone-900 text-stone-100 p-3 rounded-xl text-xs font-mono overflow-x-auto">
                            {m.toolCalls.map((tc, i) => (
                              <div key={i} className="border-b border-stone-700 pb-1.5 last:border-0 last:pb-0">
                                <div className="flex justify-between text-orange-300">
                                  <span>{tc.tool}({JSON.stringify(tc.args)})</span>
                                  <span>{tc.durationMs}ms</span>
                                </div>
                                <div className="text-stone-400 truncate">
                                  {tc.isError ? "ERROR: " : "OK: "}
                                  {JSON.stringify(tc.result).slice(0, 180)}
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                ))}

                {chatLoading && liveTools.length > 0 && (
                  <div className="bg-stone-900 text-stone-200 rounded-xl p-3 text-xs font-mono space-y-1">
                    {liveTools.map((lt, idx) => (
                      <div key={idx} className="flex items-center gap-2">
                        <span className={lt.status === "running" ? "text-amber-400" : "text-emerald-400"}>
                          {lt.status === "running" ? "●" : "✓"}
                        </span>
                        <span>MCP: {lt.tool}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  handleSendChat();
                }}
                className="p-3 border-t border-stone-200 flex gap-2"
              >
                <input
                  value={chatInput}
                  onChange={(e) => setChatInput(e.target.value)}
                  placeholder='Try: "Order something spicy under ₹300 in 30 mins"'
                  className="flex-1 px-4 py-2.5 rounded-xl border border-stone-300 text-sm focus:outline-none focus:ring-2 focus:ring-orange-500"
                />
                <button
                  type="submit"
                  disabled={chatLoading}
                  className="px-4 py-2.5 rounded-xl bg-orange-600 hover:bg-orange-700 disabled:opacity-50 text-white font-semibold text-sm flex items-center gap-1.5"
                >
                  <Send className="w-4 h-4" />
                  Send
                </button>
              </form>
            </div>

            {/* Live Cart Panel */}
            <div className="lg:col-span-4 bg-white rounded-2xl border border-stone-200 shadow-sm p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="font-bold text-stone-900 flex items-center gap-2">
                  <ShoppingBag className="w-4 h-4 text-orange-600" />
                  Live Cart
                </h3>
                {cart && cart.itemCount > 0 && (
                  <button
                    onClick={async () => {
                      setCart(await api.clearCart());
                    }}
                    className="text-xs text-red-600 hover:underline flex items-center gap-1"
                  >
                    <Trash2 className="w-3 h-3" /> Clear
                  </button>
                )}
              </div>

              {!cart || cart.itemCount === 0 ? (
                <p className="text-sm text-stone-500 py-6 text-center">
                  Your cart is empty. Ask Genie or browse Restaurants to add items.
                </p>
              ) : (
                <>
                  <div className="bg-orange-50 rounded-xl p-3 text-xs">
                    <div className="font-bold text-stone-900">{cart.restaurant?.name}</div>
                    <div className="text-stone-600">
                      {cart.restaurant?.city} · ETA ~{cart.etaMinutes} mins
                    </div>
                  </div>
                  <div className="space-y-3 divide-y divide-stone-100">
                    {cart.items.map((item) => (
                      <div key={item.dishId} className="pt-2 first:pt-0 flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-sm font-medium text-stone-900 truncate">{item.name}</div>
                          <div className="text-xs text-stone-500">₹{item.unitPrice} each</div>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <button
                            onClick={() => handleUpdateQty(item.dishId, item.quantity - 1)}
                            className="w-6 h-6 rounded border border-stone-300 flex items-center justify-center hover:bg-stone-100"
                          >
                            <Minus className="w-3 h-3" />
                          </button>
                          <span className="text-sm font-semibold w-5 text-center">{item.quantity}</span>
                          <button
                            onClick={() => handleUpdateQty(item.dishId, item.quantity + 1)}
                            className="w-6 h-6 rounded border border-stone-300 flex items-center justify-center hover:bg-stone-100"
                          >
                            <Plus className="w-3 h-3" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                  <div className="border-t border-stone-200 pt-3 space-y-1.5 text-sm">
                    <div className="flex justify-between text-stone-600">
                      <span>Subtotal</span>
                      <span>₹{cart.subtotal}</span>
                    </div>
                    <div className="flex justify-between text-stone-600">
                      <span>Delivery Fee</span>
                      <span>₹{cart.deliveryFee}</span>
                    </div>
                    <div className="flex justify-between text-stone-600">
                      <span>Tax (5%)</span>
                      <span>₹{cart.tax}</span>
                    </div>
                    <div className="flex justify-between font-bold text-stone-900 text-base pt-1 border-t border-stone-100">
                      <span>Total</span>
                      <span>₹{cart.total}</span>
                    </div>
                  </div>
                  <button
                    onClick={handleOpenPreview}
                    className="w-full py-2.5 rounded-xl bg-stone-900 hover:bg-stone-800 text-white font-semibold text-sm transition"
                  >
                    Preview &amp; Confirm Order
                  </button>
                </>
              )}
            </div>
          </div>
        )}

        {/* RESTAURANT DISCOVERY */}
        {page === "discover" && (
          <div className="space-y-6">
            <div className="bg-white p-4 rounded-2xl border border-stone-200 flex flex-wrap gap-3 items-center justify-between">
              <div className="flex flex-wrap gap-2 items-center">
                <MapPin className="w-4 h-4 text-orange-600" />
                <select
                  value={selectedCity}
                  onChange={(e) => {
                    setSelectedCity(e.target.value);
                    loadPublicRestaurants(e.target.value, searchQuery);
                  }}
                  className="px-3 py-1.5 rounded-lg border border-stone-300 text-sm font-medium"
                >
                  {CITIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
                <input
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search cuisine or restaurant..."
                  className="px-3 py-1.5 rounded-lg border border-stone-300 text-sm w-60"
                />
                <button
                  onClick={() => loadPublicRestaurants(selectedCity, searchQuery)}
                  className="px-4 py-1.5 rounded-lg bg-orange-600 text-white text-sm font-semibold"
                >
                  Search
                </button>
              </div>
              <span className="text-xs text-stone-500">{restaurants.length} open compatible restaurants</span>
            </div>

            {discoverLoading ? (
              <div className="text-center py-12 text-stone-500">Loading restaurants...</div>
            ) : (
              <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-4">
                {restaurants.map((r) => (
                  <div
                    key={r.id}
                    className="bg-white rounded-2xl border border-stone-200 p-5 shadow-sm flex flex-col justify-between gap-4"
                  >
                    <div className="space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <span className="text-[11px] font-mono text-stone-400">{r.id}</span>
                          <h3 className="font-bold text-stone-900">{r.name}</h3>
                        </div>
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700 text-xs font-semibold">
                          <Star className="w-3 h-3 fill-emerald-600" />
                          {r.rating}
                        </span>
                      </div>
                      <p className="text-xs text-stone-600">
                        {r.cuisine} · {"₹".repeat(r.priceBand)} · {r.etaMinutes} mins
                      </p>
                      <p className="text-xs text-stone-500 line-clamp-2">{r.description}</p>
                    </div>
                    <button
                      onClick={() => handleOpenMenu(r.id)}
                      className="w-full py-2 rounded-xl bg-stone-100 hover:bg-orange-50 hover:text-orange-700 text-stone-800 text-sm font-semibold transition flex items-center justify-center gap-1.5"
                    >
                      <Utensils className="w-4 h-4" />
                      View Menu ({r.compatibleDishCount} safe dishes)
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* ORDERS & TRACKING */}
        {page === "orders" && user && (
          <div className="space-y-6">
            {activeOrder && (
              <div className="bg-white rounded-2xl border border-stone-200 p-6 shadow-sm space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <span className="text-xs text-stone-500">Order Tracking</span>
                    <h2 className="text-xl font-bold text-stone-900">
                      {activeOrder.orderNumber} — {activeOrder.restaurant?.name}
                    </h2>
                  </div>
                  <div className="flex gap-2">
                    <button
                      onClick={async () => {
                        const fresh = await api.trackOrder(activeOrder.orderId);
                        setActiveOrder(fresh);
                        await refreshCartAndOrders();
                      }}
                      className="px-3 py-1.5 rounded-lg border border-stone-300 text-xs font-semibold flex items-center gap-1"
                    >
                      <RefreshCw className="w-3.5 h-3.5" /> Refresh Status
                    </button>
                    {(activeOrder.status === "PLACED" || activeOrder.status === "ACCEPTED") && (
                      <button
                        onClick={async () => {
                          await api.cancelOrder(activeOrder.orderId, "Cancelled from UI");
                          const fresh = await api.trackOrder(activeOrder.orderId);
                          setActiveOrder(fresh);
                          await refreshCartAndOrders();
                        }}
                        className="px-3 py-1.5 rounded-lg bg-red-50 text-red-700 border border-red-200 text-xs font-semibold"
                      >
                        Cancel Order
                      </button>
                    )}
                  </div>
                </div>

                {activeOrder.status === "CANCELLED" ? (
                  <div className="p-3 rounded-xl bg-red-50 text-red-800 text-sm font-medium">
                    Order Cancelled ({activeOrder.cancelReason})
                  </div>
                ) : (
                  <div className="grid grid-cols-5 gap-2 pt-2">
                    {ORDER_STEPS.map((st, idx) => {
                      const currentIdx = ORDER_STEPS.indexOf(activeOrder.status);
                      const done = idx <= currentIdx;
                      return (
                        <div key={st} className="text-center space-y-1.5">
                          <div className={`h-2 rounded-full ${done ? "bg-emerald-500" : "bg-stone-200"}`} />
                          <div className={`text-[11px] font-semibold ${done ? "text-emerald-700" : "text-stone-400"}`}>
                            {st.replaceAll("_", " ")}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                <div className="flex flex-wrap gap-2 pt-2 border-t border-stone-100">
                  <span className="text-xs text-stone-500 self-center">Simulate next stage:</span>
                  {ORDER_STEPS.map((st) => (
                    <button
                      key={st}
                      onClick={async () => {
                        try {
                          await api.advanceOrder(activeOrder.orderId, st);
                          setActiveOrder(await api.trackOrder(activeOrder.orderId));
                          await refreshCartAndOrders();
                        } catch (err: any) {
                          setErrorBanner(err.message);
                        }
                      }}
                      className="text-xs px-2.5 py-1 rounded border border-stone-200 hover:bg-stone-100"
                    >
                      {st}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="bg-white rounded-2xl border border-stone-200 p-6 shadow-sm space-y-4">
              <h3 className="font-bold text-lg flex items-center gap-2">
                <Package className="w-5 h-5 text-orange-600" />
                Order History
              </h3>
              {orders.length === 0 ? (
                <p className="text-sm text-stone-500">No orders placed yet.</p>
              ) : (
                <div className="space-y-3">
                  {orders.map((o) => (
                    <div
                      key={o.orderId}
                      className="p-4 rounded-xl border border-stone-200 flex flex-wrap items-center justify-between gap-3"
                    >
                      <div>
                        <div className="font-bold text-stone-900">
                          {o.orderNumber} · {o.restaurant?.name}
                        </div>
                        <div className="text-xs text-stone-500">
                          {o.items?.map((i: any) => `${i.dishName} x${i.quantity}`).join(", ")} · Total ₹{o.total}
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="px-2.5 py-1 rounded-full text-xs font-semibold bg-stone-100 text-stone-800">
                          {o.status}
                        </span>
                        <button
                          onClick={async () => setActiveOrder(await api.trackOrder(o.orderId))}
                          className="px-3 py-1.5 rounded-lg bg-orange-50 text-orange-700 text-xs font-semibold"
                        >
                          Track
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* PROFILE & GUARDRAILS */}
        {page === "profile" && user && (
          <div className="max-w-xl mx-auto bg-white rounded-2xl border border-stone-200 p-6 shadow-sm space-y-5">
            <h2 className="text-xl font-bold">Profile &amp; Safety Preferences</h2>
            <form onSubmit={handleSaveProfile} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-stone-600 mb-1">Name</label>
                <input
                  value={profileForm.name ?? ""}
                  onChange={(e) => setProfileForm({ ...profileForm, name: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-stone-300 text-sm"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-stone-600 mb-1">City</label>
                  <select
                    value={profileForm.city ?? "Bengaluru"}
                    onChange={(e) => setProfileForm({ ...profileForm, city: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-stone-300 text-sm"
                  >
                    {CITIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-stone-600 mb-1">Dietary Preference</label>
                  <select
                    value={profileForm.diet ?? "nonveg"}
                    onChange={(e) => setProfileForm({ ...profileForm, diet: e.target.value as any })}
                    className="w-full px-3 py-2 rounded-lg border border-stone-300 text-sm"
                  >
                    <option value="veg">Veg</option>
                    <option value="jain">Jain</option>
                    <option value="eggetarian">Eggetarian</option>
                    <option value="nonveg">Non-Veg</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-stone-600 mb-1">Delivery Address</label>
                <input
                  value={profileForm.deliveryAddress ?? ""}
                  onChange={(e) => setProfileForm({ ...profileForm, deliveryAddress: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-stone-300 text-sm"
                  placeholder="Enter delivery address"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-stone-600 mb-1">Default Budget (₹)</label>
                <input
                  type="number"
                  min={50}
                  value={profileForm.defaultBudget ?? 500}
                  onChange={(e) => setProfileForm({ ...profileForm, defaultBudget: Number(e.target.value) })}
                  className="w-full px-3 py-2 rounded-lg border border-stone-300 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-stone-600 mb-2">Allergens (Strict Server Exclusion)</label>
                <div className="flex flex-wrap gap-2">
                  {ALLERGEN_OPTIONS.map((a) => {
                    const active = (profileForm.allergens ?? []).includes(a);
                    return (
                      <button
                        type="button"
                        key={a}
                        onClick={() => {
                          const cur = profileForm.allergens ?? [];
                          setProfileForm({
                            ...profileForm,
                            allergens: active ? cur.filter((x) => x !== a) : [...cur, a],
                          });
                        }}
                        className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition ${
                          active
                            ? "bg-red-50 border-red-300 text-red-700"
                            : "bg-stone-50 border-stone-200 text-stone-600"
                        }`}
                      >
                        {a}
                      </button>
                    );
                  })}
                </div>
              </div>
              <button
                type="submit"
                className="w-full py-2.5 rounded-xl bg-orange-600 hover:bg-orange-700 text-white font-semibold text-sm"
              >
                Save Preferences
              </button>
            </form>
          </div>
        )}
      </main>

      {/* MENU MODAL */}
      {selectedMenu && (
        <div className="fixed inset-0 z-40 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-2xl w-full max-h-[85vh] flex flex-col shadow-2xl">
            <div className="p-5 border-b border-stone-200 flex items-start justify-between gap-3">
              <div>
                <span className="text-xs font-mono text-stone-400">{selectedMenu.restaurant.id}</span>
                <h3 className="text-xl font-bold">{selectedMenu.restaurant.name}</h3>
                <p className="text-xs text-stone-500">
                  {selectedMenu.restaurant.cuisine} · {selectedMenu.restaurant.city} ·{" "}
                  {selectedMenu.restaurant.isOpen ? "Open" : "Closed"}
                </p>
              </div>
              <button
                onClick={() => setSelectedMenu(null)}
                className="px-3 py-1 rounded-lg bg-stone-100 text-sm font-semibold"
              >
                Close
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-5 space-y-3">
              {selectedMenu.dishes.map((d) => (
                <div
                  key={d.id}
                  className={`p-3.5 rounded-xl border flex items-center justify-between gap-3 ${
                    d.compatibleWithProfile ? "border-stone-200 bg-white" : "border-stone-100 bg-stone-50 opacity-60"
                  }`}
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-sm">{d.name}</span>
                      <span className="text-[11px] font-mono text-stone-400">{d.id}</span>
                      <span className="text-[11px] px-1.5 py-0.5 rounded bg-stone-100 text-stone-700 uppercase">
                        {d.vegType}
                      </span>
                      {d.jainFriendly && (
                        <span className="text-[11px] px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700">Jain</span>
                      )}
                    </div>
                    <div className="text-xs text-stone-500 flex items-center gap-2 mt-1">
                      <span>₹{d.price}</span>
                      <span className="inline-flex items-center gap-0.5">
                        <Flame className="w-3 h-3 text-orange-500" /> Spice {d.spiceLevel}/5
                      </span>
                      <span>ETA ~{d.etaMinutes}m</span>
                      {d.allergens.length > 0 && (
                        <span className="text-red-600">Allergens: {d.allergens.join(", ")}</span>
                      )}
                    </div>
                  </div>
                  <button
                    disabled={!d.compatibleWithProfile || !selectedMenu.restaurant.isOpen}
                    onClick={() => handleAddDish(d.id)}
                    className="px-3 py-1.5 rounded-lg bg-orange-600 hover:bg-orange-700 disabled:bg-stone-300 text-white text-xs font-semibold shrink-0"
                  >
                    Add
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* ORDER PREVIEW MODAL */}
      {preview && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 space-y-4 shadow-2xl">
            <h3 className="text-lg font-bold">Confirm Your Order</h3>
            <p className="text-xs text-stone-500 font-mono">Confirmation ID: {preview.confirmationId.slice(0, 18)}...</p>
            <div className="bg-stone-50 rounded-xl p-4 space-y-2 text-sm">
              <div className="font-bold">{preview.restaurant?.name}</div>
              {preview.items.map((i) => (
                <div key={i.dishId} className="flex justify-between text-stone-700">
                  <span>
                    {i.name} × {i.quantity}
                  </span>
                  <span>₹{i.lineTotal}</span>
                </div>
              ))}
              <div className="border-t border-stone-200 pt-2 flex justify-between text-xs text-stone-600">
                <span>Delivery + Tax</span>
                <span>₹{preview.deliveryFee + preview.tax}</span>
              </div>
              <div className="flex justify-between font-bold text-base">
                <span>Total Payable</span>
                <span>₹{preview.total}</span>
              </div>
              <div className="text-xs text-stone-500">ETA: ~{preview.etaMinutes} mins</div>
            </div>

            {!preview.withinBudget && (
              <label className="flex items-start gap-2 text-xs text-amber-800 bg-amber-50 p-3 rounded-xl">
                <input
                  type="checkbox"
                  checked={budgetOverrideChecked}
                  onChange={(e) => setBudgetOverrideChecked(e.target.checked)}
                />
                <span>
                  Total ₹{preview.total} exceeds your budget of ₹{preview.applicableBudget}. I explicitly authorize increasing my budget for this order.
                </span>
              </label>
            )}

            {preview.requiresHighValueConfirmation && (
              <label className="flex items-start gap-2 text-xs text-red-800 bg-red-50 p-3 rounded-xl">
                <input
                  type="checkbox"
                  checked={highValueChecked}
                  onChange={(e) => setHighValueChecked(e.target.checked)}
                />
                <span>
                  This order exceeds ₹2,000. I explicitly confirm placing this high-value order.
                </span>
              </label>
            )}

            <div className="flex gap-2">
              <button
                onClick={() => setPreview(null)}
                className="flex-1 py-2.5 rounded-xl border border-stone-300 text-sm font-semibold"
              >
                Cancel
              </button>
              <button
                onClick={handleConfirmOrder}
                className="flex-1 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold"
              >
                Confirm &amp; Place Order
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
