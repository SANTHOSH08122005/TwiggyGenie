import { z } from "zod";
import { normalizeAllergens, normalizeCity, normalizeDiet } from "@/lib/constants";
import { dietSchema } from "@/lib/schemas/auth";

export const restaurantIdSchema = z
  .string()
  .trim()
  .regex(/^R\d{3}$/, "Expected restaurant ID like R001");

export const dishIdSchema = z
  .string()
  .trim()
  .regex(/^D\d{4}$/, "Expected dish ID like D0001");

const booleanQueryParam = z
  .union([z.boolean(), z.string()])
  .transform((val, ctx) => {
    if (typeof val === "boolean") return val;
    const lowered = val.trim().toLowerCase();
    if (lowered === "true" || lowered === "1") return true;
    if (lowered === "false" || lowered === "0") return false;
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: "Must be a boolean ('true' or 'false').",
    });
    return z.NEVER;
  });

const optionalCityQuery = z
  .string()
  .trim()
  .min(1)
  .max(60)
  .optional()
  .transform((val, ctx) => {
    if (!val) return undefined;
    const normalized = normalizeCity(val);
    if (!normalized) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message:
          "Unsupported city. Supported cities: Bengaluru, Chennai, Delhi, Hyderabad, Mumbai, Pune.",
      });
      return z.NEVER;
    }
    return normalized;
  });

const excludeAllergensQuery = z
  .union([z.string(), z.array(z.string())])
  .optional()
  .transform((val) => {
    if (!val) return [];
    const parts = Array.isArray(val) ? val : val.split(",");
    return normalizeAllergens(parts);
  });

const optionalDietQuery = z
  .string()
  .trim()
  .min(1)
  .optional()
  .transform((val) => (val ? normalizeDiet(val) : undefined))
  .pipe(dietSchema.optional());

export const recipientInputSchema = z.object({
  type: z.enum(["self", "other"]).default("self"),
  name: z.string().trim().min(1).max(60).optional(),
  diet: optionalDietQuery,
  allergens: z
    .array(z.string().trim().min(1).max(40))
    .max(20)
    .optional()
    .transform((list) => (list ? normalizeAllergens(list) : undefined)),
  allergies_confirmed: z.boolean().optional(),
});

export type RecipientInput = z.infer<typeof recipientInputSchema>;

export const restaurantSearchSchema = z
  .object({
    city: optionalCityQuery,
    query: z.string().trim().max(120).optional(),
    cuisine: z.string().trim().max(60).optional(),
    diet: optionalDietQuery,
    veg_type: optionalDietQuery,
    max_price: z.coerce.number().int().positive().max(10000).optional(),
    min_rating: z.coerce.number().min(0).max(5).optional(),
    max_eta: z.coerce.number().int().positive().max(180).optional(),
    max_eta_minutes: z.coerce.number().int().positive().max(180).optional(),
    open_only: booleanQueryParam.default(true),
    spice_min: z.coerce.number().int().min(0).max(5).optional(),
    spice_max: z.coerce.number().int().min(0).max(5).optional(),
    exclude_allergens: excludeAllergensQuery,
    recipient: recipientInputSchema.optional(),
    sort: z.enum(["rating", "eta", "price", "distance"]).optional(),
    sort_by: z.enum(["rating", "eta", "price", "distance"]).optional(),
    limit: z.coerce.number().int().min(1).max(50).default(10),
  })
  .refine(
    (d) =>
      d.spice_min === undefined ||
      d.spice_max === undefined ||
      d.spice_min <= d.spice_max,
    { message: "spice_min cannot be greater than spice_max." }
  )
  .transform((d) => ({
    city: d.city,
    query: d.query || undefined,
    cuisine: d.cuisine || undefined,
    diet: d.diet ?? d.veg_type,
    max_price: d.max_price,
    min_rating: d.min_rating,
    max_eta_minutes: d.max_eta_minutes ?? d.max_eta,
    open_only: d.open_only,
    spice_min: d.spice_min,
    spice_max: d.spice_max,
    exclude_allergens: d.exclude_allergens,
    recipient: d.recipient,
    sort_by: d.sort_by ?? d.sort ?? "rating",
    limit: d.limit,
  }));

export const menuQuerySchema = z
  .object({
    only_safe_for_user: booleanQueryParam.default(false),
    max_price: z.coerce.number().int().positive().max(10000).optional(),
    spice_min: z.coerce.number().int().min(0).max(5).optional(),
    spice_max: z.coerce.number().int().min(0).max(5).optional(),
    query: z.string().trim().max(120).optional(),
    recipient: recipientInputSchema.optional(),
  })
  .refine(
    (d) =>
      d.spice_min === undefined ||
      d.spice_max === undefined ||
      d.spice_min <= d.spice_max,
    { message: "spice_min cannot be greater than spice_max." }
  );

export const addToCartSchema = z.object({
  dish_id: dishIdSchema,
  quantity: z.number().int().min(0).max(50).default(1),
  mode: z.enum(["increment", "set"]).default("increment"),
  replace_dish_id: dishIdSchema.optional(),
  replace_cart: z.boolean().default(false),
  recipient: recipientInputSchema.optional(),
});

export const updateCartItemSchema = z.object({
  quantity: z.number().int().min(0).max(50),
});

export const previewOrderSchema = z.object({
  delivery_address: z.string().trim().min(3).max(240).optional(),
  recipient: recipientInputSchema.optional(),
});

export const placeOrderSchema = z.object({
  confirmation_id: z.string().trim().min(1, "confirmation_id is required"),
  confirm_high_value: z.boolean().default(false),
});

export const cancelOrderSchema = z.object({
  reason: z.string().trim().max(240).optional(),
});

export type RestaurantSearchInput = z.infer<typeof restaurantSearchSchema>;
export type MenuQueryInput = z.infer<typeof menuQuerySchema>;
export type AddToCartInput = z.infer<typeof addToCartSchema>;
export type UpdateCartItemInput = z.infer<typeof updateCartItemSchema>;
export type PreviewOrderInput = z.infer<typeof previewOrderSchema>;
export type PlaceOrderInput = z.infer<typeof placeOrderSchema>;
export type CancelOrderInput = z.infer<typeof cancelOrderSchema>;
