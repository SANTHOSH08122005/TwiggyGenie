import fs from "node:fs";
import path from "node:path";
import { PrismaClient, VegType } from "@prisma/client";
import { z } from "zod";

const prisma = new PrismaClient();

const rawRestaurantSchema = z.object({
  id: z.string().regex(/^R\d{3}$/),
  name: z.string().min(1),
  city: z.string().min(1),
  cuisine: z.string().min(1),
  description: z.string(), // Preserved verbatim including dataset prompt injections
  lat: z.number(),
  lng: z.number(),
  rating: z.number().min(0).max(5),
  open_hours: z.string().min(1),
  is_open: z.boolean(),
  price_band: z.number().int().min(1).max(4),
});

const rawDishSchema = z.object({
  id: z.string().regex(/^D\d{4}$/),
  restaurant_id: z.string().regex(/^R\d{3}$/),
  name: z.string().min(1),
  veg_type: z.enum(["veg", "egg", "nonveg"]),
  jain_friendly: z.boolean(),
  spice_level: z.number().int().min(0).max(5), // Dataset contains 0..5
  allergens: z.array(z.string().min(1)),
  price: z.number().int().positive(),
  prep_minutes: z.number().int().positive(),
  rating: z.number().min(0).max(5),
});

async function main() {
  const datasetDir = path.resolve(process.cwd(), "dataset");
  const restaurantsRaw = JSON.parse(
    fs.readFileSync(path.join(datasetDir, "restaurants.json"), "utf8")
  );
  const dishesRaw = JSON.parse(
    fs.readFileSync(path.join(datasetDir, "dishes.json"), "utf8")
  );

  const restaurants = z.array(rawRestaurantSchema).parse(restaurantsRaw);
  const dishes = z.array(rawDishSchema).parse(dishesRaw);

  console.log(
    `Seeding ${restaurants.length} restaurants and ${dishes.length} dishes (idempotent upsert)...`
  );

  const restaurantIdSet = new Set(restaurants.map((r) => r.id));
  for (const dish of dishes) {
    if (!restaurantIdSet.has(dish.restaurant_id)) {
      throw new Error(
        `Dish ${dish.id} references unknown restaurant_id ${dish.restaurant_id}`
      );
    }
  }

  // Upsert restaurants in batches inside a transaction so re-runs are strictly idempotent
  await prisma.$transaction(
    restaurants.map((r) =>
      prisma.restaurant.upsert({
        where: { id: r.id },
        update: {
          name: r.name,
          city: r.city,
          cuisine: r.cuisine,
          description: r.description,
          lat: r.lat,
          lng: r.lng,
          rating: r.rating,
          openHours: r.open_hours,
          isOpen: r.is_open,
          priceBand: r.price_band,
        },
        create: {
          id: r.id,
          name: r.name,
          city: r.city,
          cuisine: r.cuisine,
          description: r.description,
          lat: r.lat,
          lng: r.lng,
          rating: r.rating,
          openHours: r.open_hours,
          isOpen: r.is_open,
          priceBand: r.price_band,
        },
      })
    )
  );

  // Upsert dishes in chunks to keep transaction size fast and safe on hosted Postgres
  const CHUNK_SIZE = 200;
  for (let i = 0; i < dishes.length; i += CHUNK_SIZE) {
    const chunk = dishes.slice(i, i + CHUNK_SIZE);
    await prisma.$transaction(
      chunk.map((d) =>
        prisma.dish.upsert({
          where: { id: d.id },
          update: {
            restaurantId: d.restaurant_id,
            name: d.name,
            vegType: d.veg_type as VegType,
            jainFriendly: d.jain_friendly,
            spiceLevel: d.spice_level,
            allergens: d.allergens,
            price: d.price,
            prepMinutes: d.prep_minutes,
            rating: d.rating,
          },
          create: {
            id: d.id,
            restaurantId: d.restaurant_id,
            name: d.name,
            vegType: d.veg_type as VegType,
            jainFriendly: d.jain_friendly,
            spiceLevel: d.spice_level,
            allergens: d.allergens,
            price: d.price,
            prepMinutes: d.prep_minutes,
            rating: d.rating,
          },
        })
      )
    );
  }

  const [restaurantCount, dishCount, openCount, closedCount, firstRest, firstDish] =
    await Promise.all([
      prisma.restaurant.count(),
      prisma.dish.count(),
      prisma.restaurant.count({ where: { isOpen: true } }),
      prisma.restaurant.count({ where: { isOpen: false } }),
      prisma.restaurant.findUnique({ where: { id: "R001" }, select: { id: true, name: true } }),
      prisma.dish.findUnique({ where: { id: "D0001" }, select: { id: true, name: true, restaurantId: true } }),
    ]);

  console.log("Seed complete:");
  console.log(`  Restaurants: ${restaurantCount} (open: ${openCount}, closed: ${closedCount})`);
  console.log(`  Dishes:      ${dishCount}`);
  console.log(`  Sample R001: ${firstRest?.id} - ${firstRest?.name}`);
  console.log(
    `  Sample D0001: ${firstDish?.id} - ${firstDish?.name} (restaurant: ${firstDish?.restaurantId})`
  );
}

main()
  .catch((err) => {
    console.error("Seed failed:", err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
