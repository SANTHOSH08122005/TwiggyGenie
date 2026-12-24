export interface ClientUserProfile {
  id: string;
  email: string | null;
  name: string | null;
  diet: "veg" | "jain" | "eggetarian" | "nonveg";
  allergens: string[];
  unverified_allergens: string[];
  city: string;
  address: string | null;
  default_budget: number | null;
}

export interface ClientCartItem {
  dish_id: string;
  name: string;
  veg_type: "veg" | "egg" | "nonveg";
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  unit_price: number;
  quantity: number;
  line_total: number;
  prep_minutes: number;
}

export interface ClientRecipient {
  type: "self" | "other";
  name: string | null;
  diet: "veg" | "jain" | "eggetarian" | "nonveg";
  allergens: string[];
  allergies_confirmed: boolean;
  uses_account_profile: boolean;
}

export interface ClientCartSnapshot {
  is_empty: boolean;
  restaurant: {
    id: string;
    name: string;
    city: string;
    is_open: boolean;
    distance_km: number;
    travel_minutes: number;
  } | null;
  items: ClientCartItem[];
  subtotal_inr: number;
  delivery_fee_inr: number;
  total_inr: number;
  estimated_eta_minutes: number | null;
  eta_basis: "user_coordinates" | "city_centroid_default";
  eta_is_estimate: true;
  eta_label: string;
  exceeds_high_value_threshold: boolean;
  exceeds_user_budget: boolean;
  unverified_allergens: string[];
  safety_warnings: string[];
  recipient?: ClientRecipient;
  cart_version: number;
  has_active_confirmation: boolean;
}

export interface ClientOrderPreview {
  confirmation_id: string;
  display_timezone?: string;
  expires_at: string;
  expires_at_ist?: string | null;
  ttl_seconds: number;
  restaurant: {
    id: string;
    name: string;
    city: string;
    is_open: boolean;
  };
  items: Array<{
    dish_id: string;
    name: string;
    unit_price: number;
    quantity: number;
    line_total: number;
  }>;
  subtotal_inr: number;
  delivery_fee_inr: number;
  total_inr: number;
  estimated_eta_minutes: number;
  eta_basis: "user_coordinates" | "city_centroid_default";
  eta_is_estimate: true;
  eta_label: string;
  delivery_address: string;
  recipient?: ClientRecipient;
  requires_high_value_confirmation: boolean;
  warnings: string[];
  next_step: string;
}

export interface ClientOrderSummary {
  order_id: string;
  status:
    | "PLACED"
    | "ACCEPTED"
    | "PREPARING"
    | "OUT_FOR_DELIVERY"
    | "DELIVERED"
    | "CANCELLED";
  status_timeline: Array<{
    status: string;
    reached: boolean;
    timestamp: string | null;
    timestamp_ist?: string | null;
  }>;
  restaurant: {
    id: string;
    name: string;
    city: string;
  };
  items: Array<{
    dish_id: string;
    name: string;
    unit_price: number;
    quantity: number;
    line_total: number;
  }>;
  subtotal_inr: number;
  delivery_fee_inr: number;
  total_inr: number;
  estimated_eta_minutes: number;
  eta_is_estimate: true;
  eta_label: string;
  eta_remaining_minutes: number | null;
  delivery_address: string;
  recipient?: ClientRecipient;
  high_value_confirmed: boolean;
  can_cancel: boolean;
  display_timezone?: string;
  placed_at: string;
  placed_at_ist?: string | null;
  cancelled_at: string | null;
  cancelled_at_ist?: string | null;
  cancel_reason: string | null;
}

export interface ClientConversationSummary {
  id: string;
  title: string;
  message_count: number;
  created_at: string;
  updated_at: string;
}

export function formatDietLabel(diet: string): string {
  switch (diet) {
    case "nonveg":
      return "Non-Veg";
    case "eggetarian":
      return "Eggetarian";
    case "jain":
      return "Jain";
    case "veg":
    default:
      return "Veg";
  }
}

export function formatInr(amount: number): string {
  return `₹${amount.toLocaleString("en-IN")}`;
}
