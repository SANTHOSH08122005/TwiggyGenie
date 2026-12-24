import { describe, expect, it } from "vitest";
import {
  createGroundingIndex,
  recordToolGroundingFacts,
  validateResponseGrounding,
} from "@/server/agent/grounding";

describe("Genie data-grounding validator (R018 D0436 vs D0447 regressions)", () => {
  it("flags D0447 as UNKNOWN_DISH_ID when get_menu only returned D0436", () => {
    const index = createGroundingIndex();
    recordToolGroundingFacts(
      index,
      "get_menu",
      {
        restaurant: { id: "R018", name: "R018 Kitchen", city: "Hyderabad", rating: 4.2 },
        dishes: [
          {
            id: "D0436",
            name: "Idli Sambar (Regular)",
            price: 409,
            rating: 4.5,
            spice_level: 1,
            prep_minutes: 18,
            allergens: [],
            is_allowed_for_user: true,
            allergen_verification_status: "verified_by_dataset",
          },
        ],
      },
      false
    );

    const issues = validateResponseGrounding(
      "- **Idli Sambar (Regular)** (`D0447`) — ₹409, Rating: 4.7",
      index
    );
    expect(issues.some((i) => i.code === "UNKNOWN_DISH_ID" && i.id === "D0447")).toBe(
      true
    );
  });

  it("catches cross-row rating conflation when both D0436 (4.5) and D0447 (4.7) exist on R018", () => {
    const index = createGroundingIndex();
    recordToolGroundingFacts(
      index,
      "get_menu",
      {
        restaurant: { id: "R018", name: "R018 Kitchen", city: "Hyderabad", rating: 4.2 },
        dishes: [
          {
            id: "D0436",
            name: "Idli Sambar (Regular)",
            price: 409,
            rating: 4.5,
            spice_level: 1,
            prep_minutes: 18,
            allergens: [],
          },
          {
            id: "D0447",
            name: "Idli Sambar (Regular)",
            price: 409,
            rating: 4.7,
            spice_level: 2,
            prep_minutes: 10,
            allergens: [],
          },
        ],
      },
      false
    );

    // Wrong: D0436 paired with D0447's rating (4.7)
    const bad = validateResponseGrounding(
      "- D0436: Idli Sambar (Regular) · ₹409 · Rating: 4.7/5",
      index
    );
    expect(bad).toHaveLength(1);
    expect(bad[0]).toMatchObject({
      code: "RATING_MISMATCH",
      id: "D0436",
      expected: 4.5,
      claimed: 4.7,
    });

    // Right: both duplicate variants preserved accurately as separate rows
    const good = validateResponseGrounding(
      [
        "Two Idli Sambar (Regular) variants exist at R018:",
        "- D0436: Idli Sambar (Regular) · ₹409 · 4.5/5 · spice 1 · prep 18 min",
        "- D0447: Idli Sambar (Regular) · ₹409 · 4.7/5 · spice 2 · prep 10 min",
      ].join("\n"),
      index
    );
    expect(good).toEqual([]);
  });

  it("catches price mismatch and unknown restaurant ID while allowing valid cart line totals", () => {
    const index = createGroundingIndex();
    recordToolGroundingFacts(
      index,
      "get_menu",
      {
        restaurant: { id: "R018", name: "R018 Kitchen", city: "Hyderabad" },
        dishes: [{ id: "D0436", name: "Idli Sambar (Regular)", price: 409, rating: 4.5 }],
      },
      false
    );
    recordToolGroundingFacts(
      index,
      "view_cart",
      {
        restaurant: { id: "R018", name: "R018 Kitchen", city: "Hyderabad" },
        items: [
          {
            dish_id: "D0436",
            name: "Idli Sambar (Regular)",
            unit_price: 409,
            quantity: 2,
            line_total: 818,
          },
        ],
      },
      false
    );

    expect(
      validateResponseGrounding("2× D0436 Idli Sambar (Regular) — ₹818", index)
    ).toEqual([]);

    const wrongPriceAndRest = validateResponseGrounding(
      "From R999: D0436 Idli Sambar (Regular) — ₹350",
      index
    );
    expect(wrongPriceAndRest.map((i) => i.code).sort()).toEqual([
      "PRICE_MISMATCH",
      "UNKNOWN_RESTAURANT_ID",
    ]);
  });

  it("flags invented dish ID D0612 when not returned by search_restaurants (Intent #9 regression)", () => {
    const index = createGroundingIndex();
    recordToolGroundingFacts(
      index,
      "search_restaurants",
      {
        restaurants: [
          {
            id: "R033",
            name: "Tadka Express 33",
            city: "Delhi",
            rating: 4.3,
            sample_safe_dishes: [
              { id: "D0806", name: "Paneer Butter Masala", price: 184, spice_level: 1 },
              { id: "D0819", name: "Jeera Rice (Special)", price: 184, spice_level: 1 },
            ],
          },
        ],
      },
      false
    );

    const issues = validateResponseGrounding(
      "- **Paneer Butter Masala** (`D0806`) – ₹184\n- **Other Dish** (`D0612`) – ₹272",
      index
    );
    expect(issues.some((i) => i.code === "UNKNOWN_DISH_ID" && i.id === "D0612")).toBe(
      true
    );
  });

  it("preserves exact decimal ratings and does not misread Spice Level 5/5 as rating 5 (Intent #22 regression)", () => {
    const index = createGroundingIndex();
    recordToolGroundingFacts(
      index,
      "get_menu",
      {
        restaurant: { id: "R076", name: "Tiffin Express 76", city: "Hyderabad" },
        dishes: [
          {
            id: "D1898",
            name: "Hyderabadi Chicken Biryani (Combo)",
            price: 286,
            rating: 4.8,
            spice_level: 5,
            prep_minutes: 12,
            allergens: [],
          },
        ],
      },
      false
    );

    // Spice Level: 5/5 MUST NOT trigger RATING_MISMATCH
    expect(
      validateResponseGrounding(
        "- 2x **Hyderabadi Chicken Biryani (Combo)** (`D1898`) @ ₹286 each (Spice Level: 5/5)",
        index
      )
    ).toEqual([]);

    // Exact decimal rating 4.8 + Spice Level 5/5 -> 0 warnings
    expect(
      validateResponseGrounding(
        "- **Hyderabadi Chicken Biryani (Combo)** (`D1898`) · ₹286 · Rating: 4.8/5 · Spice Level: 5/5",
        index
      )
    ).toEqual([]);

    // Actual rounded rating (4.8 -> 5) MUST trigger RATING_MISMATCH
    const rounded = validateResponseGrounding(
      "- **Hyderabadi Chicken Biryani (Combo)** (`D1898`) · ₹286 · Rating: 5/5",
      index
    );
    expect(rounded).toHaveLength(1);
    expect(rounded[0]).toMatchObject({
      code: "RATING_MISMATCH",
      id: "D1898",
      expected: 4.8,
      claimed: 5,
    });

    // Wrong numeric price MUST trigger PRICE_MISMATCH
    const wrongPrice = validateResponseGrounding(
      "- **Hyderabadi Chicken Biryani (Combo)** (`D1898`) · ₹299 · Rating: 4.8",
      index
    );
    expect(wrongPrice).toHaveLength(1);
    expect(wrongPrice[0]).toMatchObject({
      code: "PRICE_MISMATCH",
      id: "D1898",
      expected: 286,
      claimed: 299,
    });
  });
});
