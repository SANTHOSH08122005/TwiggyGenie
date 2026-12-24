import type { Prisma, User } from "@prisma/client";
import type { Diet, VegType } from "@/lib/constants";
import type { AddToCartInput } from "@/lib/schemas/commerce";
import { prisma } from "@/server/db";
import { DomainError } from "@/server/domain/errors";
import {
  calculateCartEtaMinutes,
  calculateTravelMetrics,
  etaTransparencyMeta,
  resolveUserCoordinates,
  type EtaBasis,
} from "@/server/domain/eta";
import {
  assertDishAllowed,
  assertRestaurantOpen,
  getSafetyWarningsForUser,
  requiresHighValueConfirmation,
} from "@/server/domain/guardrails";
import {
  hasActiveConfirmation,
  supersedePendingConfirmations,
} from "@/server/services/confirmation.service";

export interface CartSnapshotItem {
  dish_id: string;
  name: string;
  veg_type: VegType;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  unit_price: number;
  quantity: number;
  line_total: number;
  prep_minutes: number;
}

export interface CartSnapshot {
  is_empty: boolean;
  restaurant: {
    id: string;
    name: string;
    city: string;
    is_open: boolean;
    distance_km: number;
    travel_minutes: number;
  } | null;
  items: CartSnapshotItem[];
  subtotal_inr: number;
  delivery_fee_inr: number;
  total_inr: number;
  estimated_eta_minutes: number | null;
  eta_basis: EtaBasis;
  eta_is_estimate: true;
  eta_label: string;
  exceeds_high_value_threshold: boolean;
  exceeds_user_budget: boolean;
  unverified_allergens: string[];
  safety_warnings: string[];
  cart_version: number;
  has_active_confirmation: boolean;
}

function emptyCartSnapshot(user: User, cartVersion = 0): CartSnapshot {
  const coords = resolveUserCoordinates(user);
  const { unverified_allergens, safety_warnings } = getSafetyWarningsForUser(
    user.allergens
  );
  return {
    is_empty: true,
    restaurant: null,
    items: [],
    subtotal_inr: 0,
    delivery_fee_inr: 0,
    total_inr: 0,
    estimated_eta_minutes: null,
    eta_basis: coords.eta_basis,
    ...etaTransparencyMeta(),
    exceeds_high_value_threshold: false,
    exceeds_user_budget: false,
    unverified_allergens,
    safety_warnings,
    cart_version: cartVersion,
    has_active_confirmation: false,
  };
}

export async function buildCartSnapshotInTx(
  tx: Prisma.TransactionClient,
  user: User
): Promise<CartSnapshot> {
  const cart = await tx.cart.findUnique({
    where: { userId: user.id },
    include: {
      restaurant: true,
      items: {
        include: { dish: true },
        orderBy: [{ dishId: "asc" }],
      },
    },
  });

  if (!cart || cart.items.length === 0 || !cart.restaurant) {
    return emptyCartSnapshot(user, cart?.version ?? 0);
  }

  const userCoords = resolveUserCoordinates(user);
  const travel = calculateTravelMetrics(userCoords, {
    lat: cart.restaurant.lat,
    lng: cart.restaurant.lng,
  });

  const items: CartSnapshotItem[] = cart.items.map((item) => ({
    dish_id: item.dish.id,
    name: item.dish.name,
    veg_type: item.dish.vegType as VegType,
    jain_friendly: item.dish.jainFriendly,
    spice_level: item.dish.spiceLevel,
    allergens: item.dish.allergens,
    unit_price: item.dish.price,
    quantity: item.quantity,
    line_total: item.dish.price * item.quantity,
    prep_minutes: item.dish.prepMinutes,
  }));

  const subtotalInr = items.reduce((sum, i) => sum + i.line_total, 0);
  const deliveryFeeInr = travel.delivery_fee_inr;
  const totalInr = subtotalInr + deliveryFeeInr;
  const estimatedEta = calculateCartEtaMinutes(
    items.map((i) => ({ prepMinutes: i.prep_minutes })),
    travel.travel_minutes
  );

  const { unverified_allergens, safety_warnings } = getSafetyWarningsForUser(
    user.allergens
  );
  const activeConfirm = await hasActiveConfirmation(
    tx,
    user.id,
    cart.id,
    cart.version
  );

  return {
    is_empty: false,
    restaurant: {
      id: cart.restaurant.id,
      name: cart.restaurant.name,
      city: cart.restaurant.city,
      is_open: cart.restaurant.isOpen,
      distance_km: travel.distance_km,
      travel_minutes: travel.travel_minutes,
    },
    items,
    subtotal_inr: subtotalInr,
    delivery_fee_inr: deliveryFeeInr,
    total_inr: totalInr,
    estimated_eta_minutes: estimatedEta,
    eta_basis: userCoords.eta_basis,
    ...etaTransparencyMeta(),
    exceeds_high_value_threshold: requiresHighValueConfirmation(totalInr),
    exceeds_user_budget:
      user.defaultBudget != null && totalInr > user.defaultBudget,
    unverified_allergens,
    safety_warnings,
    cart_version: cart.version,
    has_active_confirmation: activeConfirm,
  };
}

export async function viewCart(user: User): Promise<CartSnapshot> {
  return prisma.$transaction((tx) => buildCartSnapshotInTx(tx, user));
}

export async function clearCart(user: User): Promise<CartSnapshot> {
  return prisma.$transaction(async (tx) => {
    const cart = await tx.cart.findUnique({ where: { userId: user.id } });
    if (!cart) {
      return emptyCartSnapshot(user, 0);
    }

    await tx.cartItem.deleteMany({ where: { cartId: cart.id } });
    await tx.cart.update({
      where: { id: cart.id },
      data: {
        restaurantId: null,
        version: { increment: 1 },
      },
    });
    await supersedePendingConfirmations(tx, user.id);

    return buildCartSnapshotInTx(tx, user);
  });
}

export async function mutateCartItem(
  user: User,
  input: AddToCartInput,
  options?: { requireExistingItem?: boolean }
): Promise<{
  action: "added" | "updated" | "removed" | "swapped";
  cart: CartSnapshot;
}> {
  return prisma.$transaction(async (tx) => {
    // Re-read fresh user inside tx so concurrent profile edits are honored
    const freshUser = await tx.user.findUnique({ where: { id: user.id } });
    if (!freshUser) {
      throw new DomainError("USER_NOT_FOUND", "User not found.", 404);
    }

    // Handle explicit removal (mode: "set", quantity: 0) without blocking on closed store or profile changes
    if (input.mode === "set" && input.quantity === 0 && !input.replace_dish_id) {
      const cart = await tx.cart.findUnique({
        where: { userId: freshUser.id },
        include: { items: true },
      });
      if (!cart) {
        throw new DomainError(
          "CART_ITEM_NOT_FOUND",
          `Dish ${input.dish_id} is not in your cart.`,
          404,
          { dish_id: input.dish_id }
        );
      }

      const existing = cart.items.find((i) => i.dishId === input.dish_id);
      if (!existing) {
        throw new DomainError(
          "CART_ITEM_NOT_FOUND",
          `Dish ${input.dish_id} is not in your cart.`,
          404,
          { dish_id: input.dish_id }
        );
      }

      await tx.cartItem.delete({ where: { id: existing.id } });
      const remainingCount = cart.items.length - 1;
      await tx.cart.update({
        where: { id: cart.id },
        data: {
          ...(remainingCount === 0 ? { restaurantId: null } : {}),
          version: { increment: 1 },
        },
      });
      await supersedePendingConfirmations(tx, freshUser.id);
      return {
        action: "removed",
        cart: await buildCartSnapshotInTx(tx, freshUser),
      };
    }

    if (input.quantity === 0) {
      throw new DomainError(
        "INVALID_QUANTITY",
        "Quantity must be at least 1 when adding, incrementing, or swapping a dish.",
        400,
        { quantity: input.quantity }
      );
    }

    const dish = await tx.dish.findUnique({
      where: { id: input.dish_id },
      include: { restaurant: true },
    });
    if (!dish) {
      throw new DomainError(
        "DISH_NOT_FOUND",
        `Dish ${input.dish_id} was not found.`,
        404,
        { dish_id: input.dish_id }
      );
    }

    // Hard backend guardrails: restaurant open, allergen exclusion, diet compliance
    assertRestaurantOpen(dish.restaurant);
    assertDishAllowed(
      {
        id: dish.id,
        name: dish.name,
        vegType: dish.vegType as VegType,
        jainFriendly: dish.jainFriendly,
        allergens: dish.allergens,
        price: dish.price,
      },
      {
        diet: freshUser.diet as Diet,
        allergens: freshUser.allergens,
      }
    );

    let cart = await tx.cart.findUnique({
      where: { userId: freshUser.id },
      include: { restaurant: true, items: true },
    });

    if (!cart) {
      cart = await tx.cart.create({
        data: {
          userId: freshUser.id,
          restaurantId: null,
          version: 0,
        },
        include: { restaurant: true, items: true },
      });
    }

    const hasItems = cart.items.length > 0;
    const isDifferentRestaurant =
      hasItems &&
      cart.restaurantId !== null &&
      cart.restaurantId !== dish.restaurantId;

    if (input.replace_dish_id) {
      const toReplace = cart.items.find(
        (item) => item.dishId === input.replace_dish_id
      );
      if (!toReplace) {
        throw new DomainError(
          "CART_ITEM_NOT_FOUND",
          `Dish ${input.replace_dish_id} is not in your cart and cannot be replaced.`,
          404,
          { replace_dish_id: input.replace_dish_id }
        );
      }

      if (isDifferentRestaurant && !input.replace_cart) {
        throw new DomainError(
          "DIFFERENT_RESTAURANT_CONFLICT",
          `Your cart contains items from ${cart.restaurant?.id ?? cart.restaurantId} (${cart.restaurant?.name ?? "another restaurant"}). Pass replace_cart: true to switch to ${dish.restaurant.id} (${dish.restaurant.name}).`,
          409,
          {
            current_restaurant_id: cart.restaurantId,
            current_restaurant_name: cart.restaurant?.name ?? null,
            requested_restaurant_id: dish.restaurantId,
            requested_restaurant_name: dish.restaurant.name,
          }
        );
      }

      if (isDifferentRestaurant && input.replace_cart) {
        await tx.cartItem.deleteMany({ where: { cartId: cart.id } });
      } else if (input.replace_dish_id !== input.dish_id) {
        await tx.cartItem.delete({ where: { id: toReplace.id } });
      }

      const existingTarget =
        isDifferentRestaurant && input.replace_cart
          ? undefined
          : cart.items.find((item) => item.dishId === input.dish_id);

      const finalQty =
        input.replace_dish_id === input.dish_id
          ? input.mode === "set"
            ? input.quantity
            : toReplace.quantity + input.quantity
          : input.mode === "set"
            ? input.quantity
            : (existingTarget?.quantity ?? 0) + input.quantity;

      if (finalQty > 50) {
        throw new DomainError(
          "INVALID_QUANTITY",
          "Maximum quantity per dish is 50.",
          400,
          { quantity: finalQty }
        );
      }

      await tx.cartItem.upsert({
        where: { cartId_dishId: { cartId: cart.id, dishId: dish.id } },
        create: { cartId: cart.id, dishId: dish.id, quantity: finalQty },
        update: { quantity: finalQty },
      });

      await tx.cart.update({
        where: { id: cart.id },
        data: {
          restaurantId: dish.restaurantId,
          version: { increment: 1 },
        },
      });
      await supersedePendingConfirmations(tx, freshUser.id);

      return {
        action: input.replace_dish_id === input.dish_id ? "updated" : "swapped",
        cart: await buildCartSnapshotInTx(tx, freshUser),
      };
    }

    if (isDifferentRestaurant) {
      if (!input.replace_cart) {
        throw new DomainError(
          "DIFFERENT_RESTAURANT_CONFLICT",
          `Your cart contains items from ${cart.restaurant?.id ?? cart.restaurantId} (${cart.restaurant?.name ?? "another restaurant"}). Pass replace_cart: true to clear it and switch to ${dish.restaurant.id} (${dish.restaurant.name}).`,
          409,
          {
            current_restaurant_id: cart.restaurantId,
            current_restaurant_name: cart.restaurant?.name ?? null,
            requested_restaurant_id: dish.restaurantId,
            requested_restaurant_name: dish.restaurant.name,
          }
        );
      }
      await tx.cartItem.deleteMany({ where: { cartId: cart.id } });
    }

    const existingItem = isDifferentRestaurant
      ? undefined
      : cart.items.find((item) => item.dishId === input.dish_id);

    if (options?.requireExistingItem && !existingItem) {
      throw new DomainError(
        "CART_ITEM_NOT_FOUND",
        `Dish ${input.dish_id} is not in your cart.`,
        404,
        { dish_id: input.dish_id }
      );
    }

    const nextQuantity =
      input.mode === "set"
        ? input.quantity
        : (existingItem?.quantity ?? 0) + input.quantity;

    if (nextQuantity < 1 || nextQuantity > 50) {
      throw new DomainError(
        "INVALID_QUANTITY",
        "Quantity per dish must be between 1 and 50.",
        400,
        { quantity: nextQuantity }
      );
    }

    await tx.cartItem.upsert({
      where: { cartId_dishId: { cartId: cart.id, dishId: dish.id } },
      create: { cartId: cart.id, dishId: dish.id, quantity: nextQuantity },
      update: { quantity: nextQuantity },
    });

    await tx.cart.update({
      where: { id: cart.id },
      data: {
        restaurantId: dish.restaurantId,
        version: { increment: 1 },
      },
    });
    await supersedePendingConfirmations(tx, freshUser.id);

    return {
      action: existingItem ? "updated" : "added",
      cart: await buildCartSnapshotInTx(tx, freshUser),
    };
  });
}

export async function updateCartItemQuantity(
  user: User,
  dishId: string,
  quantity: number
) {
  return mutateCartItem(
    user,
    {
      dish_id: dishId,
      quantity,
      mode: "set",
      replace_cart: false,
    },
    { requireExistingItem: true }
  );
}

export async function removeCartItem(user: User, dishId: string) {
  return mutateCartItem(user, {
    dish_id: dishId,
    quantity: 0,
    mode: "set",
    replace_cart: false,
  });
}
