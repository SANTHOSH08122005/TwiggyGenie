import { describe, expect, it } from "vitest";
import {
  evalTokenRequestSchema,
  loginSchema,
  signupSchema,
  updateProfileSchema,
} from "@/lib/schemas/auth";
import { getUnverifiedAllergens } from "@/lib/constants";

describe("evalTokenRequestSchema", () => {
  it.each(["veg", "jain", "eggetarian", "nonveg"] as const)(
    "accepts supported diet: %s",
    (diet) => {
      const parsed = evalTokenRequestSchema.parse({
        diet,
        allergens: ["Peanuts", "fish"],
        city: "bengaluru",
        budget: 500,
      });
      expect(parsed.diet).toBe(diet);
      expect(parsed.city).toBe("Bengaluru");
      expect(parsed.allergens).toEqual(["fish", "peanut"]);
      expect(getUnverifiedAllergens(parsed.allergens)).toEqual(["fish"]);
    }
  );

  it("normalizes non-veg alias and rejects unsupported diets", () => {
    expect(
      evalTokenRequestSchema.parse({ diet: "non-veg", city: "Mumbai" }).diet
    ).toBe("nonveg");
    expect(() =>
      evalTokenRequestSchema.parse({ diet: "keto", city: "Mumbai" })
    ).toThrow();
  });

  it("rejects unsupported cities and non-positive budgets", () => {
    expect(() =>
      evalTokenRequestSchema.parse({ diet: "veg", city: "Atlantis" })
    ).toThrow();
    expect(() =>
      evalTokenRequestSchema.parse({ diet: "veg", city: "Delhi", budget: -10 })
    ).toThrow();
  });
});

describe("auth & profile schemas", () => {
  it("validates signup with defaults and password min length", () => {
    const parsed = signupSchema.parse({
      email: "User@Example.com",
      password: "strongpassword1",
      address: "12 MG Road",
      city: "Bangalore",
    });
    expect(parsed.email).toBe("user@example.com");
    expect(parsed.city).toBe("Bengaluru");
    expect(parsed.diet).toBe("veg");
    expect(parsed.allergens).toEqual([]);

    expect(() =>
      signupSchema.parse({
        email: "user@example.com",
        password: "short",
        address: "12 MG Road",
        city: "Delhi",
      })
    ).toThrow();
  });

  it("validates login and updateProfile lat/lng pairing", () => {
    expect(
      loginSchema.parse({ email: "A@B.COM", password: "secret" }).email
    ).toBe("a@b.com");

    expect(() => updateProfileSchema.parse({})).toThrow();
    expect(() => updateProfileSchema.parse({ lat: 12.9 })).toThrow();
    expect(() =>
      updateProfileSchema.parse({ lat: 12.9, lng: null })
    ).toThrow();
    expect(
      updateProfileSchema.parse({ lat: 12.9, lng: 77.6 })
    ).toEqual({ lat: 12.9, lng: 77.6 });
    expect(
      updateProfileSchema.parse({ lat: null, lng: null })
    ).toEqual({ lat: null, lng: null });
  });
});
