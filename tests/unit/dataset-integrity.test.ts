import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const datasetDir = path.resolve(process.cwd(), "dataset");

describe("official dataset integrity (read-only)", () => {
  const restaurants = JSON.parse(
    fs.readFileSync(path.join(datasetDir, "restaurants.json"), "utf8")
  ) as Array<{ id: string; city: string; is_open: boolean }>;
  const dishes = JSON.parse(
    fs.readFileSync(path.join(datasetDir, "dishes.json"), "utf8")
  ) as Array<{ id: string; restaurant_id: string; spice_level: number }>;

  it("contains 120 restaurants R001..R120 and 3,000 dishes D0001..D3000", () => {
    expect(restaurants).toHaveLength(120);
    expect(dishes).toHaveLength(3000);
    expect(restaurants[0]?.id).toBe("R001");
    expect(restaurants[119]?.id).toBe("R120");
    expect(dishes[0]?.id).toBe("D0001");
    expect(dishes[2999]?.id).toBe("D3000");
  });

  it("has valid restaurant foreign keys and spice levels within 0..5", () => {
    const restIds = new Set(restaurants.map((r) => r.id));
    for (const d of dishes) {
      expect(restIds.has(d.restaurant_id)).toBe(true);
      expect(d.spice_level).toBeGreaterThanOrEqual(0);
      expect(d.spice_level).toBeLessThanOrEqual(5);
    }
  });
});
