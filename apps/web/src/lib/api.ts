export type DietType = "veg" | "eggetarian" | "nonveg" | "jain";

export interface UserProfile {
  diet: DietType;
  allergens: string[];
  city: string;
  budget: number | null;
}

export interface EvalTokenResponse {
  user_id: string;
  access_token: string;
  token_type: string;
  profile: UserProfile;
}

export interface RestaurantSummary {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
  eta_minutes: number | null;
  untrusted_data_notice: string;
}

export interface PaginatedRestaurants {
  items: RestaurantSummary[];
  total: number;
  page: number;
  page_size: number;
}

export interface DishOut {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: "veg" | "egg" | "nonveg";
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
  eligible: boolean;
  ineligible_reason: string | null;
}

export interface MenuResponse {
  restaurant: RestaurantSummary;
  dishes: DishOut[];
  total: number;
  filtered_by_profile: boolean;
}

export interface CartItemOut {
  dish_id: string;
  dish_name: string;
  veg_type: string;
  jain_friendly: boolean;
  allergens: string[];
  unit_price_inr: number;
  quantity: number;
  line_total_inr: number;
}

export interface CartOut {
  restaurant_id: string | null;
  restaurant_name: string | null;
  items: CartItemOut[];
  subtotal_inr: number;
  delivery_fee_inr: number;
  tax_inr: number;
  total_inr: number;
  eta_minutes: number | null;
  requires_high_value_confirm: boolean;
}

export interface OrderPreviewResponse {
  confirmation_id: string;
  expires_at: string;
  snapshot_hash: string;
  cart: CartOut;
  requires_high_value_confirm: boolean;
  high_value_threshold_inr: number;
}

export interface OrderItemOut {
  dish_id: string;
  dish_name: string;
  unit_price_inr: number;
  quantity: number;
  line_total_inr: number;
}

export interface OrderOut {
  id: string;
  restaurant_id: string;
  status: string;
  subtotal_inr: number;
  delivery_fee_inr: number;
  tax_inr: number;
  total_inr: number;
  eta_minutes: number;
  created_at: string;
  updated_at: string;
  items: OrderItemOut[];
}

export interface ToolTraceEntry {
  id: string;
  timestamp: string;
  tool: string;
  method: string;
  path: string;
  status: number;
  latencyMs: number;
  ok: boolean;
  summary: string;
  errorCode?: string;
}

export class ApiError extends Error {
  code: string;
  status: number;
  constructor(code: string, message: string, status: number) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

const API_PREFIX = "/api/backend";

export async function apiRequest<T>(
  tool: string,
  method: string,
  path: string,
  options: {
    token?: string | null;
    body?: unknown;
    onTrace?: (entry: ToolTraceEntry) => void;
  } = {}
): Promise<T> {
  const started = performance.now();
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (options.token) {
    headers["Authorization"] = `Bearer ${options.token}`;
  }

  const res = await fetch(`${API_PREFIX}${path}`, {
    method,
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  const latencyMs = Math.round(performance.now() - started);
  let data: unknown = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }

  if (!res.ok) {
    const errObj = (data as { error?: { code?: string; message?: string } })
      ?.error;
    const code = errObj?.code || `HTTP_${res.status}`;
    const message = errObj?.message || `Request failed (${res.status})`;
    options.onTrace?.({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      timestamp: new Date().toLocaleTimeString(),
      tool,
      method,
      path,
      status: res.status,
      latencyMs,
      ok: false,
      summary: message,
      errorCode: code,
    });
    throw new ApiError(code, message, res.status);
  }

  options.onTrace?.({
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    timestamp: new Date().toLocaleTimeString(),
    tool,
    method,
    path,
    status: res.status,
    latencyMs,
    ok: true,
    summary: "OK",
  });
  return data as T;
}
