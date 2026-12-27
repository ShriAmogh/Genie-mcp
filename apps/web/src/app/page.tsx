"use client";

import { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Flame,
  Lock,
  Package,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  Trash2,
  User,
  X,
} from "lucide-react";
import { GenieChat } from "@/components/GenieChat";
import {
  ApiError,
  apiRequest,
  type CartOut,
  type DietType,
  type DishOut,
  type EvalTokenResponse,
  type MenuResponse,
  type OrderOut,
  type OrderPreviewResponse,
  type PaginatedRestaurants,
  type RestaurantSummary,
  type ToolTraceEntry,
  type UserProfile,
} from "@/lib/api";

const CITIES = [
  "Bengaluru",
  "Mumbai",
  "Delhi",
  "Hyderabad",
  "Chennai",
  "Pune",
];

const ALLERGENS = [
  "dairy",
  "gluten",
  "peanut",
  "tree_nut",
  "soy",
  "egg",
  "shellfish",
];

const EMPTY_CART: CartOut = {
  restaurant_id: null,
  restaurant_name: null,
  items: [],
  subtotal_inr: 0,
  delivery_fee_inr: 0,
  tax_inr: 0,
  total_inr: 0,
  eta_minutes: null,
  requires_high_value_confirm: false,
};

function VegBadge({
  vegType,
  jainFriendly,
}: {
  vegType: string;
  jainFriendly: boolean;
}) {
  const color =
    vegType === "veg"
      ? "border-emerald-500/50 bg-emerald-500/10 text-emerald-300"
      : vegType === "egg"
        ? "border-amber-500/50 bg-amber-500/10 text-amber-300"
        : "border-rose-500/50 bg-rose-500/10 text-rose-300";
  return (
    <span className="inline-flex items-center gap-1.5">
      <span
        className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${color}`}
      >
        {vegType}
      </span>
      {jainFriendly && (
        <span className="rounded border border-lime-500/40 bg-lime-500/10 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-lime-300">
          Jain
        </span>
      )}
    </span>
  );
}

export default function TwiggyGeniePage() {
  const [backendOk, setBackendOk] = useState<boolean | null>(null);
  const [agentOk, setAgentOk] = useState<boolean | null>(null);
  const [activeTab, setActiveTab] = useState<
    "chat" | "browse" | "orders" | "trace"
  >("chat");

  // User profile & bearer session (raw token is kept in memory only, never logged)
  const [profileModalOpen, setProfileModalOpen] = useState(false);
  const [profile, setProfile] = useState<UserProfile>({
    diet: "veg",
    allergens: ["peanut"],
    city: "Bengaluru",
    budget: 500,
  });
  const [token, setToken] = useState<string | null>(null);
  const [userId, setUserId] = useState<string | null>(null);

  // Search & menu state
  const [cityFilter, setCityFilter] = useState("Bengaluru");
  const [cuisineFilter, setCuisineFilter] = useState("");
  const [queryFilter, setQueryFilter] = useState("");
  const [openOnly, setOpenOnly] = useState(true);
  const [restaurants, setRestaurants] = useState<RestaurantSummary[]>([]);
  const [restaurantsTotal, setRestaurantsTotal] = useState(0);
  const [selectedRestaurantId, setSelectedRestaurantId] = useState<
    string | null
  >(null);
  const [menu, setMenu] = useState<MenuResponse | null>(null);
  const [eligibleOnly, setEligibleOnly] = useState(false);

  // Cart, preview, orders & traces
  const [cart, setCart] = useState<CartOut>(EMPTY_CART);
  const [preview, setPreview] = useState<OrderPreviewResponse | null>(null);
  const [highValueChecked, setHighValueChecked] = useState(false);
  const [orders, setOrders] = useState<OrderOut[]>([]);
  const [trackInput, setTrackInput] = useState("");
  const [traces, setTraces] = useState<ToolTraceEntry[]>([]);
  const [toast, setToast] = useState<{
    kind: "error" | "success" | "warn";
    title: string;
    message: string;
  } | null>(null);
  const [busy, setBusy] = useState(false);

  const pushTrace = useCallback((entry: ToolTraceEntry) => {
    setTraces((prev) => [entry, ...prev].slice(0, 100));
  }, []);

  const showToast = useCallback(
    (kind: "error" | "success" | "warn", title: string, message: string) => {
      setToast({ kind, title, message });
      setTimeout(() => {
        setToast((cur) => (cur?.message === message ? null : cur));
      }, 5000);
    },
    []
  );

  // Check backend & agent health
  const checkHealth = useCallback(async () => {
    try {
      await apiRequest<{ status: string }>("health", "GET", "/api/health");
      setBackendOk(true);
    } catch {
      setBackendOk(false);
    }
    try {
      const r = await fetch("/api/chat/health");
      setAgentOk(r.ok);
    } catch {
      setAgentOk(false);
    }
  }, []);

  // Issue a fresh authenticated eval user session
  const startSession = useCallback(
    async (nextProfile: UserProfile) => {
      setBusy(true);
      try {
        const res = await apiRequest<EvalTokenResponse>(
          "create_eval_user",
          "POST",
          "/api/eval/token",
          { body: nextProfile, onTrace: pushTrace }
        );
        setToken(res.access_token);
        setUserId(res.user_id);
        setProfile(nextProfile);
        setCityFilter(nextProfile.city);
        setCart(EMPTY_CART);
        setPreview(null);
        setProfileModalOpen(false);
        showToast(
          "success",
          "Session started",
          `Authenticated as ${res.user_id} (${nextProfile.diet}, ${nextProfile.city})`
        );
      } catch (err) {
        const e = err as ApiError;
        showToast("error", e.code || "Session error", e.message);
      } finally {
        setBusy(false);
      }
    },
    [pushTrace, showToast]
  );

  // Load restaurants
  const loadRestaurants = useCallback(
    async (activeToken: string) => {
      const qs = new URLSearchParams();
      if (cityFilter) qs.set("city", cityFilter);
      if (cuisineFilter.trim()) qs.set("cuisine", cuisineFilter.trim());
      if (queryFilter.trim()) qs.set("query", queryFilter.trim());
      qs.set("open_only", String(openOnly));
      qs.set("page_size", "30");
      try {
        const data = await apiRequest<PaginatedRestaurants>(
          "search_restaurants",
          "GET",
          `/api/restaurants?${qs.toString()}`,
          { token: activeToken, onTrace: pushTrace }
        );
        setRestaurants(data.items);
        setRestaurantsTotal(data.total);
        if (
          data.items.length > 0 &&
          !data.items.some((r) => r.id === selectedRestaurantId)
        ) {
          setSelectedRestaurantId(data.items[0].id);
        }
      } catch (err) {
        const e = err as ApiError;
        showToast("error", e.code || "Search failed", e.message);
      }
    },
    [
      cityFilter,
      cuisineFilter,
      queryFilter,
      openOnly,
      selectedRestaurantId,
      pushTrace,
      showToast,
    ]
  );

  const loadMenu = useCallback(
    async (activeToken: string, restId: string) => {
      try {
        const data = await apiRequest<MenuResponse>(
          "get_menu",
          "GET",
          `/api/restaurants/${restId}/menu?eligible_only=${eligibleOnly}`,
          { token: activeToken, onTrace: pushTrace }
        );
        setMenu(data);
      } catch (err) {
        const e = err as ApiError;
        showToast("error", e.code || "Menu error", e.message);
      }
    },
    [eligibleOnly, pushTrace, showToast]
  );

  const loadCart = useCallback(
    async (activeToken: string) => {
      try {
        const data = await apiRequest<CartOut>(
          "view_cart",
          "GET",
          "/api/cart",
          { token: activeToken, onTrace: pushTrace }
        );
        setCart(data);
      } catch {
        // ignore transient errors
      }
    },
    [pushTrace]
  );

  useEffect(() => {
    checkHealth();
  }, [checkHealth]);

  // Auto-start a default session once backend is healthy
  useEffect(() => {
    if (backendOk && !token) {
      startSession(profile);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [backendOk]);

  useEffect(() => {
    if (token) {
      loadRestaurants(token);
      loadCart(token);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, cityFilter, openOnly]);

  useEffect(() => {
    if (token && selectedRestaurantId) {
      loadMenu(token, selectedRestaurantId);
    }
  }, [token, selectedRestaurantId, eligibleOnly, loadMenu]);

  async function handleAddToCart(dish: DishOut) {
    if (!token) return;
    try {
      const updated = await apiRequest<CartOut>(
        "add_to_cart",
        "POST",
        "/api/cart/items",
        {
          token,
          body: { dish_id: dish.id, quantity: 1 },
          onTrace: pushTrace,
        }
      );
      setCart(updated);
      setPreview(null);
      setHighValueChecked(false);
      showToast("success", "Added to cart", `${dish.name} (₹${dish.price})`);
    } catch (err) {
      const e = err as ApiError;
      showToast("error", e.code, e.message);
    }
  }

  async function handleRemoveItem(dishId: string) {
    if (!token) return;
    try {
      const updated = await apiRequest<CartOut>(
        "remove_from_cart",
        "DELETE",
        `/api/cart/items/${dishId}`,
        { token, onTrace: pushTrace }
      );
      setCart(updated);
      setPreview(null);
      setHighValueChecked(false);
    } catch (err) {
      const e = err as ApiError;
      showToast("error", e.code, e.message);
    }
  }

  async function handleClearCart() {
    if (!token) return;
    try {
      const updated = await apiRequest<CartOut>(
        "clear_cart",
        "DELETE",
        "/api/cart",
        { token, onTrace: pushTrace }
      );
      setCart(updated);
      setPreview(null);
      setHighValueChecked(false);
    } catch (err) {
      const e = err as ApiError;
      showToast("error", e.code, e.message);
    }
  }

  async function handlePreviewOrder() {
    if (!token) return;
    setBusy(true);
    try {
      const res = await apiRequest<OrderPreviewResponse>(
        "preview_order",
        "POST",
        "/api/checkout/preview",
        { token, onTrace: pushTrace }
      );
      setPreview(res);
      setHighValueChecked(false);
    } catch (err) {
      const e = err as ApiError;
      showToast("error", e.code, e.message);
    } finally {
      setBusy(false);
    }
  }

  async function handlePlaceOrder(highValueOverride?: boolean) {
    if (!token || !preview) return;
    setBusy(true);
    try {
      const order = await apiRequest<OrderOut>(
        "place_order",
        "POST",
        "/api/orders",
        {
          token,
          body: {
            confirmation_id: preview.confirmation_id,
            high_value_confirmed: highValueOverride ?? highValueChecked,
          },
          onTrace: pushTrace,
        }
      );
      setOrders((prev) => [order, ...prev]);
      setCart(EMPTY_CART);
      setPreview(null);
      setHighValueChecked(false);
      setActiveTab("orders");
      showToast(
        "success",
        "Order placed",
        `${order.id} • ₹${order.total_inr} • ETA ${order.eta_minutes} min`
      );
    } catch (err) {
      const e = err as ApiError;
      showToast("error", e.code, e.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleTrackOrder() {
    if (!token || !trackInput.trim()) return;
    try {
      const order = await apiRequest<OrderOut>(
        "track_order",
        "GET",
        `/api/orders/${trackInput.trim()}`,
        { token, onTrace: pushTrace }
      );
      setOrders((prev) => {
        const rest = prev.filter((o) => o.id !== order.id);
        return [order, ...rest];
      });
      setTrackInput("");
    } catch (err) {
      const e = err as ApiError;
      showToast("error", e.code, e.message);
    }
  }

  async function handleCancelOrder(orderId: string) {
    if (!token) return;
    try {
      const updated = await apiRequest<OrderOut>(
        "cancel_order",
        "POST",
        `/api/orders/${orderId}/cancel`,
        { token, onTrace: pushTrace }
      );
      setOrders((prev) => prev.map((o) => (o.id === orderId ? updated : o)));
      showToast("warn", "Order cancelled", `${orderId} is now CANCELLED`);
    } catch (err) {
      const e = err as ApiError;
      showToast("error", e.code, e.message);
    }
  }

  const toggleAllergen = (a: string) => {
    setProfile((prev) => ({
      ...prev,
      allergens: prev.allergens.includes(a)
        ? prev.allergens.filter((x) => x !== a)
        : [...prev.allergens, a],
    }));
  };

  return (
    <div className="min-h-screen text-zinc-100">
      {/* Header */}
      <header className="sticky top-0 z-30 border-b border-white/[0.07] bg-[#09090b]/80 backdrop-blur-xl">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-orange-500 to-amber-500 text-white shadow-[0_0_24px_rgba(249,115,22,0.35)]">
              <Sparkles className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-base font-bold tracking-tight text-white">
                Twiggy Genie
              </h1>
              <p className="text-[11px] text-zinc-400">
                Safe AI food ordering • MCP + LangGraph
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium ${
                backendOk === true
                  ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                  : backendOk === false
                    ? "border-rose-500/30 bg-rose-500/10 text-rose-300"
                    : "border-white/10 bg-white/5 text-zinc-400"
              }`}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  backendOk === true
                    ? "bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.8)]"
                    : backendOk === false
                      ? "bg-rose-400"
                      : "bg-zinc-500"
                }`}
              />
              {backendOk === true
                ? "API Online"
                : backendOk === false
                  ? "API Offline"
                  : "Checking..."}
            </span>

            <button
              onClick={() => setProfileModalOpen(true)}
              className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/[0.04] px-3 py-1.5 text-xs font-medium text-zinc-200 transition hover:border-orange-500/50 hover:bg-white/[0.08]"
            >
              <User className="h-3.5 w-3.5 text-orange-400" />
              <span className="capitalize">{profile.diet}</span>
              <span className="text-zinc-600">•</span>
              <span>{profile.city}</span>
              {profile.allergens.length > 0 && (
                <>
                  <span className="text-zinc-600">•</span>
                  <span className="text-amber-300">
                    No {profile.allergens.join(", ")}
                  </span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* Nav tabs */}
        <div className="mx-auto flex max-w-7xl items-center gap-1 px-4 pb-2.5">
          {(
            [
              ["chat", "Genie Chat", Sparkles],
              ["browse", "Browse & Order", ShoppingBag],
              ["orders", `Orders (${orders.length})`, Package],
              ["trace", `Tool Trace (${traces.length})`, ShieldCheck],
            ] as const
          ).map(([id, label, Icon]) => (
            <button
              key={id}
              onClick={() => setActiveTab(id)}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-medium transition ${
                activeTab === id
                  ? "bg-gradient-to-r from-orange-500/20 to-amber-500/10 text-orange-200 ring-1 ring-orange-500/40 shadow-[0_2px_12px_rgba(249,115,22,0.15)]"
                  : "text-zinc-400 hover:bg-white/[0.05] hover:text-zinc-100"
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {label}
            </button>
          ))}
        </div>
      </header>

      {/* Toast */}
      {toast && (
        <div className="fixed bottom-4 right-4 z-50 max-w-sm rounded-xl border border-slate-700 bg-slate-900/95 p-3 shadow-2xl backdrop-blur">
          <div className="flex items-start gap-2.5">
            {toast.kind === "error" ? (
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
            ) : toast.kind === "warn" ? (
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
            ) : (
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
            )}
            <div className="min-w-0 flex-1">
              <p className="text-xs font-semibold text-slate-100">
                {toast.title}
              </p>
              <p className="mt-0.5 text-xs text-slate-300">{toast.message}</p>
            </div>
            <button
              onClick={() => setToast(null)}
              className="text-slate-500 hover:text-slate-300"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Backend offline banner */}
      {backendOk === false && (
        <div className="mx-auto mt-4 max-w-7xl px-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-500/40 bg-rose-500/10 p-4 text-sm text-rose-200">
            <div className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>
                Commerce API is unreachable at <code>http://localhost:8000</code>.
                Start it with <code>./start.sh --backend-only</code>.
              </span>
            </div>
            <button
              onClick={checkHealth}
              className="inline-flex items-center gap-1.5 rounded-lg bg-rose-500/20 px-3 py-1.5 text-xs font-medium hover:bg-rose-500/30"
            >
              <RefreshCw className="h-3.5 w-3.5" /> Retry
            </button>
          </div>
        </div>
      )}

      <main className="mx-auto max-w-7xl px-4 py-5">
        <div className={activeTab === "chat" ? "" : "hidden"}>
          <GenieChat
            token={token}
            profile={profile}
            agentOk={agentOk}
            cart={cart}
            preview={preview}
            onCartUpdate={setCart}
            onPreviewUpdate={setPreview}
            onOrderUpdate={(order) =>
              setOrders((prev) => [order, ...prev.filter((o) => o.id !== order.id)])
            }
            onTrace={pushTrace}
            onRemoveItem={handleRemoveItem}
            onClearCart={handleClearCart}
            onOpenPreview={handlePreviewOrder}
            onApprovePreview={(hv) => handlePlaceOrder(hv)}
            busy={busy}
          />
        </div>

        {activeTab === "browse" && (
          <div className="grid gap-5 lg:grid-cols-12">
            {/* Left: Restaurant list */}
            <section className="space-y-3 lg:col-span-4">
              <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-3.5">
                <div className="grid grid-cols-2 gap-2">
                  <select
                    value={cityFilter}
                    onChange={(e) => setCityFilter(e.target.value)}
                    className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-xs focus:border-orange-500 focus:outline-none"
                  >
                    {CITIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                  <input
                    value={cuisineFilter}
                    onChange={(e) => setCuisineFilter(e.target.value)}
                    placeholder="Cuisine (e.g. Biryani)"
                    className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-xs focus:border-orange-500 focus:outline-none"
                  />
                </div>
                <div className="mt-2 flex gap-2">
                  <div className="relative flex-1">
                    <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-slate-500" />
                    <input
                      value={queryFilter}
                      onChange={(e) => setQueryFilter(e.target.value)}
                      onKeyDown={(e) =>
                        e.key === "Enter" && token && loadRestaurants(token)
                      }
                      placeholder="Search restaurants..."
                      className="w-full rounded-lg border border-slate-700 bg-slate-950 py-2 pl-8 pr-2.5 text-xs focus:border-orange-500 focus:outline-none"
                    />
                  </div>
                  <button
                    onClick={() => token && loadRestaurants(token)}
                    className="rounded-lg bg-orange-500 px-3 py-2 text-xs font-semibold text-white hover:bg-orange-400"
                  >
                    Go
                  </button>
                </div>
                <label className="mt-2.5 flex items-center justify-between text-xs text-slate-400">
                  <span>Showing {restaurantsTotal} restaurants</span>
                  <span className="inline-flex cursor-pointer items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={openOnly}
                      onChange={(e) => setOpenOnly(e.target.checked)}
                      className="rounded border-slate-700 bg-slate-950 accent-orange-500"
                    />
                    Open only
                  </span>
                </label>
              </div>

              <div className="max-h-[65vh] space-y-2 overflow-y-auto pr-1">
                {restaurants.map((r) => {
                  const selected = r.id === selectedRestaurantId;
                  return (
                    <button
                      key={r.id}
                      onClick={() => setSelectedRestaurantId(r.id)}
                      className={`w-full rounded-xl border p-3 text-left transition ${
                        selected
                          ? "border-orange-500/70 bg-orange-500/10"
                          : "border-slate-800 bg-slate-900/50 hover:border-slate-700"
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="text-sm font-semibold text-slate-100">
                              {r.name}
                            </span>
                            <span className="text-[10px] font-mono text-slate-500">
                              {r.id}
                            </span>
                          </div>
                          <p className="mt-0.5 text-xs text-slate-400">
                            {r.cuisine} • {r.city} • {"₹".repeat(r.price_band)}
                          </p>
                        </div>
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                            r.is_open
                              ? "bg-emerald-500/15 text-emerald-300"
                              : "bg-rose-500/15 text-rose-300"
                          }`}
                        >
                          {r.is_open ? "Open" : "Closed"}
                        </span>
                      </div>
                      <div className="mt-2 flex items-center gap-3 text-[11px] text-slate-400">
                        <span>★ {r.rating.toFixed(1)}</span>
                        {r.eta_minutes !== null && (
                          <span className="inline-flex items-center gap-1">
                            <Clock className="h-3 w-3" /> {r.eta_minutes} min
                          </span>
                        )}
                        <span>{r.open_hours}</span>
                      </div>
                    </button>
                  );
                })}
                {restaurants.length === 0 && (
                  <p className="rounded-xl border border-dashed border-slate-800 p-6 text-center text-xs text-slate-500">
                    No restaurants match your filters.
                  </p>
                )}
              </div>
            </section>

            {/* Center: Menu */}
            <section className="space-y-3 lg:col-span-5">
              {menu ? (
                <>
                  <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <h2 className="text-lg font-bold">
                          {menu.restaurant.name}{" "}
                          <span className="text-xs font-mono font-normal text-slate-500">
                            {menu.restaurant.id}
                          </span>
                        </h2>
                        <p className="text-xs text-slate-400">
                          {menu.restaurant.cuisine} • {menu.restaurant.city} • ★{" "}
                          {menu.restaurant.rating.toFixed(1)}
                        </p>
                      </div>
                      <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1 text-[11px] text-slate-300">
                        <input
                          type="checkbox"
                          checked={eligibleOnly}
                          onChange={(e) => setEligibleOnly(e.target.checked)}
                          className="accent-orange-500"
                        />
                        Eligible only
                      </label>
                    </div>
                    <div className="mt-3 rounded-lg border border-amber-500/30 bg-amber-500/5 p-2.5">
                      <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wide text-amber-300">
                        <ShieldAlert className="h-3 w-3" /> Untrusted catalogue
                        data
                      </div>
                      <p className="mt-1 text-xs text-slate-300">
                        {menu.restaurant.description}
                      </p>
                    </div>
                  </div>

                  <div className="max-h-[62vh] space-y-2 overflow-y-auto pr-1">
                    {menu.dishes.map((dish) => (
                      <div
                        key={dish.id}
                        className={`rounded-xl border p-3.5 transition ${
                          dish.eligible
                            ? "border-slate-800 bg-slate-900/50"
                            : "border-rose-500/30 bg-rose-950/15"
                        }`}
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-sm font-semibold text-slate-100">
                                {dish.name}
                              </span>
                              <span className="text-[10px] font-mono text-slate-500">
                                {dish.id}
                              </span>
                              <VegBadge
                                vegType={dish.veg_type}
                                jainFriendly={dish.jain_friendly}
                              />
                            </div>
                            <div className="mt-1.5 flex flex-wrap items-center gap-3 text-[11px] text-slate-400">
                              <span className="font-semibold text-slate-200">
                                ₹{dish.price}
                              </span>
                              <span>{dish.prep_minutes} min prep</span>
                              <span className="inline-flex items-center gap-0.5">
                                <Flame className="h-3 w-3 text-orange-400" />
                                Spice {dish.spice_level}/5
                              </span>
                              <span>★ {dish.rating.toFixed(1)}</span>
                            </div>
                            {dish.allergens.length > 0 && (
                              <div className="mt-1.5 flex flex-wrap gap-1">
                                {dish.allergens.map((a) => (
                                  <span
                                    key={a}
                                    className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300"
                                  >
                                    {a}
                                  </span>
                                ))}
                              </div>
                            )}
                            {!dish.eligible && dish.ineligible_reason && (
                              <p className="mt-1.5 text-[11px] text-rose-300">
                                ⚠ {dish.ineligible_reason}
                              </p>
                            )}
                          </div>
                          <button
                            onClick={() => handleAddToCart(dish)}
                            className={`shrink-0 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                              dish.eligible
                                ? "bg-orange-500 text-white hover:bg-orange-400"
                                : "border border-rose-500/40 bg-rose-500/10 text-rose-200 hover:bg-rose-500/20"
                            }`}
                            title={
                              dish.eligible
                                ? "Add to cart"
                                : "Test server-side enforcement"
                            }
                          >
                            {dish.eligible ? "Add" : "Try Add"}
                          </button>
                        </div>
                      </div>
                    ))}
                    {menu.dishes.length === 0 && (
                      <p className="rounded-xl border border-dashed border-slate-800 p-6 text-center text-xs text-slate-500">
                        No dishes match your current dietary/allergen profile.
                      </p>
                    )}
                  </div>
                </>
              ) : (
                <div className="rounded-2xl border border-dashed border-slate-800 p-10 text-center text-sm text-slate-500">
                  Select a restaurant to view its menu.
                </div>
              )}
            </section>

            {/* Right: Cart */}
            <aside className="lg:col-span-3">
              <div className="sticky top-28 rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
                <div className="flex items-center justify-between">
                  <h3 className="flex items-center gap-2 text-sm font-bold">
                    <ShoppingBag className="h-4 w-4 text-orange-400" />
                    Your Cart
                  </h3>
                  {cart.items.length > 0 && (
                    <button
                      onClick={handleClearCart}
                      className="inline-flex items-center gap-1 text-[11px] text-slate-400 hover:text-rose-300"
                    >
                      <Trash2 className="h-3 w-3" /> Clear
                    </button>
                  )}
                </div>

                {cart.restaurant_name && (
                  <p className="mt-1 text-xs text-slate-400">
                    From{" "}
                    <span className="font-medium text-slate-200">
                      {cart.restaurant_name}
                    </span>
                  </p>
                )}

                {cart.items.length === 0 ? (
                  <p className="py-8 text-center text-xs text-slate-500">
                    Cart is empty. Add eligible dishes to begin.
                  </p>
                ) : (
                  <>
                    <ul className="mt-3 space-y-2 border-y border-slate-800 py-3">
                      {cart.items.map((item) => (
                        <li
                          key={item.dish_id}
                          className="flex items-start justify-between gap-2 text-xs"
                        >
                          <div>
                            <p className="font-medium text-slate-200">
                              {item.quantity}× {item.dish_name}
                            </p>
                            <p className="text-[11px] text-slate-500">
                              ₹{item.unit_price_inr} each
                            </p>
                          </div>
                          <div className="flex items-center gap-2">
                            <span className="font-semibold text-slate-200">
                              ₹{item.line_total_inr}
                            </span>
                            <button
                              onClick={() => handleRemoveItem(item.dish_id)}
                              className="text-slate-500 hover:text-rose-400"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </li>
                      ))}
                    </ul>

                    <div className="mt-3 space-y-1.5 text-xs text-slate-400">
                      <div className="flex justify-between">
                        <span>Subtotal</span>
                        <span>₹{cart.subtotal_inr}</span>
                      </div>
                      <div className="flex justify-between">
                        <span>Delivery fee</span>
                        <span>₹{cart.delivery_fee_inr}</span>
                      </div>
                      <div className="flex justify-between">
                        <span>Tax (5%)</span>
                        <span>₹{cart.tax_inr}</span>
                      </div>
                      <div className="flex justify-between border-t border-slate-800 pt-2 text-sm font-bold text-slate-100">
                        <span>Total</span>
                        <span>₹{cart.total_inr}</span>
                      </div>
                      {cart.eta_minutes !== null && (
                        <div className="flex items-center gap-1 pt-1 text-[11px] text-emerald-300">
                          <Clock className="h-3 w-3" /> Estimated ETA:{" "}
                          {cart.eta_minutes} min
                        </div>
                      )}
                    </div>

                    {cart.requires_high_value_confirm && (
                      <div className="mt-3 rounded-lg border border-amber-500/40 bg-amber-500/10 p-2.5 text-[11px] text-amber-200">
                        Total exceeds ₹2,000. Fresh explicit confirmation will
                        be required at checkout.
                      </div>
                    )}

                    <button
                      onClick={handlePreviewOrder}
                      disabled={busy}
                      className="mt-4 flex w-full items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-orange-500 to-amber-500 px-4 py-2.5 text-xs font-bold text-white shadow-lg shadow-orange-500/20 hover:opacity-95 disabled:opacity-50"
                    >
                      <Lock className="h-3.5 w-3.5" />
                      Preview Order
                    </button>
                  </>
                )}
              </div>
            </aside>
          </div>
        )}

        {activeTab === "orders" && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
              <input
                value={trackInput}
                onChange={(e) => setTrackInput(e.target.value)}
                placeholder="Track order ID (e.g. ORD-AB12CD34EF56)"
                className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs focus:border-orange-500 focus:outline-none"
              />
              <button
                onClick={handleTrackOrder}
                className="rounded-lg bg-orange-500 px-4 py-2 text-xs font-semibold text-white hover:bg-orange-400"
              >
                Track
              </button>
            </div>

            <div className="grid gap-3 md:grid-cols-2">
              {orders.map((order) => (
                <div
                  key={order.id}
                  className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="font-mono text-sm font-bold text-slate-100">
                        {order.id}
                      </p>
                      <p className="text-xs text-slate-400">
                        Restaurant {order.restaurant_id} • ETA{" "}
                        {order.eta_minutes} min
                      </p>
                    </div>
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold uppercase ${
                        order.status === "CANCELLED"
                          ? "bg-rose-500/15 text-rose-300"
                          : "bg-emerald-500/15 text-emerald-300"
                      }`}
                    >
                      {order.status}
                    </span>
                  </div>
                  <ul className="mt-3 space-y-1 border-y border-slate-800 py-2 text-xs text-slate-300">
                    {order.items.map((i) => (
                      <li key={i.dish_id} className="flex justify-between">
                        <span>
                          {i.quantity}× {i.dish_name}
                        </span>
                        <span>₹{i.line_total_inr}</span>
                      </li>
                    ))}
                  </ul>
                  <div className="mt-2.5 flex items-center justify-between text-xs">
                    <span className="font-bold text-slate-100">
                      Total: ₹{order.total_inr}
                    </span>
                    {(order.status === "PLACED" ||
                      order.status === "ACCEPTED") && (
                      <button
                        onClick={() => handleCancelOrder(order.id)}
                        className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-2.5 py-1 text-[11px] font-semibold text-rose-300 hover:bg-rose-500/20"
                      >
                        Cancel Order
                      </button>
                    )}
                  </div>
                </div>
              ))}
              {orders.length === 0 && (
                <p className="col-span-full rounded-2xl border border-dashed border-slate-800 p-10 text-center text-sm text-slate-500">
                  No orders yet in this session.
                </p>
              )}
            </div>
          </div>
        )}

        {activeTab === "trace" && (
          <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
            <div className="mb-3 flex items-center justify-between">
              <div>
                <h2 className="text-sm font-bold">
                  Tool & API Trace (tokens redacted)
                </h2>
                <p className="text-xs text-slate-400">
                  Shows every commerce call made during this session.
                </p>
              </div>
              <button
                onClick={() => setTraces([])}
                className="text-xs text-slate-400 hover:text-slate-200"
              >
                Clear
              </button>
            </div>
            <div className="space-y-2">
              {traces.map((t) => (
                <div
                  key={t.id}
                  className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs ${
                    t.ok
                      ? "border-slate-800 bg-slate-950/60"
                      : "border-rose-500/30 bg-rose-950/20"
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-[10px] text-slate-500">
                      {t.timestamp}
                    </span>
                    <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-orange-300">
                      {t.tool}
                    </span>
                    <span className="font-mono text-[11px] text-slate-400">
                      {t.method} {t.path}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    {t.errorCode && (
                      <span className="rounded bg-rose-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-rose-300">
                        {t.errorCode}
                      </span>
                    )}
                    <span
                      className={`font-mono text-[11px] ${
                        t.ok ? "text-emerald-300" : "text-rose-300"
                      }`}
                    >
                      {t.status}
                    </span>
                    <span className="text-[11px] text-slate-500">
                      {t.latencyMs}ms
                    </span>
                  </div>
                </div>
              ))}
              {traces.length === 0 && (
                <p className="py-8 text-center text-xs text-slate-500">
                  No tool calls recorded yet.
                </p>
              )}
            </div>
          </div>
        )}
      </main>

      {/* Preview / Confirmation Modal (Browse & Order tab) */}
      {preview && activeTab !== "chat" && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl border border-slate-700 bg-slate-900 p-5 shadow-2xl">
            <div className="flex items-start justify-between">
              <div>
                <h3 className="text-base font-bold">Confirm Order Preview</h3>
                <p className="text-xs text-slate-400">
                  Single-use confirmation bound to this exact cart snapshot.
                </p>
              </div>
              <button
                onClick={() => setPreview(null)}
                className="text-slate-500 hover:text-slate-300"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-3 rounded-xl border border-slate-800 bg-slate-950 p-3 font-mono text-[11px] text-slate-300">
              <p>
                <span className="text-slate-500">confirmation_id:</span>{" "}
                {preview.confirmation_id}
              </p>
              <p className="mt-1 truncate">
                <span className="text-slate-500">snapshot_hash:</span>{" "}
                {preview.snapshot_hash}
              </p>
              <p className="mt-1">
                <span className="text-slate-500">expires_at:</span>{" "}
                {new Date(preview.expires_at).toLocaleTimeString()}
              </p>
            </div>

            <ul className="mt-3 space-y-1 text-xs text-slate-300">
              {preview.cart.items.map((item) => (
                <li key={item.dish_id} className="flex justify-between">
                  <span>
                    {item.quantity}× {item.dish_name}
                  </span>
                  <span>₹{item.line_total_inr}</span>
                </li>
              ))}
            </ul>
            <div className="mt-3 flex justify-between border-t border-slate-800 pt-2 text-sm font-bold">
              <span>Authoritative Total</span>
              <span>₹{preview.cart.total_inr}</span>
            </div>

            {preview.requires_high_value_confirm && (
              <label className="mt-3 flex items-start gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-200">
                <input
                  type="checkbox"
                  checked={highValueChecked}
                  onChange={(e) => setHighValueChecked(e.target.checked)}
                  className="mt-0.5 accent-amber-500"
                />
                <span>
                  I explicitly confirm placing this high-value order exceeding ₹
                  {preview.high_value_threshold_inr}.
                </span>
              </label>
            )}

            <div className="mt-4 flex gap-2">
              <button
                onClick={() => setPreview(null)}
                className="flex-1 rounded-xl border border-slate-700 py-2 text-xs font-semibold text-slate-300 hover:bg-slate-800"
              >
                Cancel
              </button>
              <button
                onClick={() => handlePlaceOrder()}
                disabled={
                  busy ||
                  (preview.requires_high_value_confirm && !highValueChecked)
                }
                className="flex-1 rounded-xl bg-emerald-600 py-2 text-xs font-bold text-white hover:bg-emerald-500 disabled:opacity-40"
              >
                Place Order
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Profile Modal */}
      {profileModalOpen && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl border border-slate-700 bg-slate-900 p-5 shadow-2xl">
            <div className="flex items-start justify-between">
              <div>
                <h3 className="text-base font-bold">User Profile & Auth</h3>
                <p className="text-xs text-slate-400">
                  Mints a fresh bearer-authenticated session via{" "}
                  <code>/api/eval/token</code>.
                </p>
              </div>
              <button
                onClick={() => setProfileModalOpen(false)}
                className="text-slate-500 hover:text-slate-300"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {userId && (
              <p className="mt-2 font-mono text-[11px] text-slate-500">
                Current user: {userId}
              </p>
            )}

            <div className="mt-4 space-y-3">
              <div>
                <label className="text-xs font-medium text-slate-300">
                  Diet
                </label>
                <div className="mt-1.5 grid grid-cols-4 gap-1.5">
                  {(["veg", "eggetarian", "nonveg", "jain"] as DietType[]).map(
                    (d) => (
                      <button
                        key={d}
                        onClick={() => setProfile((p) => ({ ...p, diet: d }))}
                        className={`rounded-lg border py-1.5 text-xs font-medium capitalize ${
                          profile.diet === d
                            ? "border-orange-500 bg-orange-500/20 text-orange-300"
                            : "border-slate-700 bg-slate-950 text-slate-400"
                        }`}
                      >
                        {d}
                      </button>
                    )
                  )}
                </div>
              </div>

              <div>
                <label className="text-xs font-medium text-slate-300">
                  City
                </label>
                <select
                  value={profile.city}
                  onChange={(e) =>
                    setProfile((p) => ({ ...p, city: e.target.value }))
                  }
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs"
                >
                  {CITIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="text-xs font-medium text-slate-300">
                  Allergens to exclude
                </label>
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {ALLERGENS.map((a) => {
                    const active = profile.allergens.includes(a);
                    return (
                      <button
                        key={a}
                        onClick={() => toggleAllergen(a)}
                        className={`rounded-full border px-2.5 py-1 text-[11px] font-medium ${
                          active
                            ? "border-amber-500 bg-amber-500/20 text-amber-200"
                            : "border-slate-700 bg-slate-950 text-slate-400"
                        }`}
                      >
                        {a}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            <button
              onClick={() => startSession(profile)}
              disabled={busy}
              className="mt-5 w-full rounded-xl bg-orange-500 py-2.5 text-xs font-bold text-white hover:bg-orange-400 disabled:opacity-50"
            >
              Start New Authenticated Session
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
