import { z } from "zod";
import {
  DIET_VALUES,
  normalizeAllergens,
  normalizeCity,
  normalizeDiet,
} from "@/lib/constants";

export const dietSchema = z
  .string()
  .transform((val) => normalizeDiet(val))
  .pipe(z.enum(DIET_VALUES, { message: "Diet must be one of: veg, jain, eggetarian, nonveg" }));

export const allergensSchema = z
  .array(z.string().min(1).max(40))
  .max(20)
  .default([])
  .transform((list) => normalizeAllergens(list));

export const citySchema = z
  .string()
  .trim()
  .min(1, "City is required")
  .max(60)
  .transform((val, ctx) => {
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

export const budgetSchema = z
  .number()
  .int("Budget must be a whole number (INR)")
  .positive("Budget must be greater than 0")
  .max(100000, "Budget exceeds maximum allowed value");

export const signupSchema = z.object({
  email: z.string().trim().toLowerCase().email("Valid email is required").max(160),
  password: z
    .string()
    .min(8, "Password must be at least 8 characters")
    .max(128, "Password must be at most 128 characters"),
  name: z.string().trim().min(1).max(80).optional(),
  address: z.string().trim().min(3, "Address must be at least 3 characters").max(240),
  city: citySchema,
  diet: dietSchema.default("veg"),
  allergens: allergensSchema,
  defaultBudget: budgetSchema.nullable().optional(),
  lat: z.number().min(-90).max(90).nullable().optional(),
  lng: z.number().min(-180).max(180).nullable().optional(),
});

export const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email("Valid email is required"),
  password: z.string().min(1, "Password is required").max(128),
});

export const updateProfileSchema = z
  .object({
    name: z.string().trim().min(1).max(80).nullable().optional(),
    address: z.string().trim().min(3).max(240).optional(),
    city: citySchema.optional(),
    diet: dietSchema.optional(),
    allergens: allergensSchema.optional(),
    defaultBudget: budgetSchema.nullable().optional(),
    lat: z.number().min(-90).max(90).nullable().optional(),
    lng: z.number().min(-180).max(180).nullable().optional(),
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: "Provide at least one profile field to update.",
  })
  .refine(
    (data) =>
      (data.lat === undefined && data.lng === undefined) ||
      (data.lat === null && data.lng === null) ||
      (typeof data.lat === "number" && typeof data.lng === "number"),
    { message: "Provide both lat and lng together (or both null to reset to city centroid)." }
  );

export const evalTokenRequestSchema = z.object({
  diet: dietSchema,
  allergens: allergensSchema,
  city: citySchema,
  budget: budgetSchema.optional(),
});

export type SignupInput = z.infer<typeof signupSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
export type UpdateProfileInput = z.infer<typeof updateProfileSchema>;
export type EvalTokenRequest = z.infer<typeof evalTokenRequestSchema>;
