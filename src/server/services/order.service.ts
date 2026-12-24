import crypto from "node:crypto";
import type { Order, OrderItem, Restaurant, User } from "@prisma/client";
import {
  CONFIRMATION_TTL_SECONDS,
  HIGH_VALUE_ORDER_THRESHOLD_INR,
  ORDER_ID_PREFIX,
  type Diet,
  type OrderStatus,
  type VegType,
} from "@/lib/constants";
import { APP_TIMEZONE, formatTimestampIst } from "@/lib/time";
import type {
  CancelOrderInput,
  PlaceOrderInput,
  PreviewOrderInput,
} from "@/lib/schemas/commerce";
import { DB_TX_OPTIONS, prisma } from "@/server/db";
import { DomainError } from "@/server/domain/errors";
import {
  calculateCartEtaMinutes,
  calculateTravelMetrics,
  etaTransparencyMeta,
  resolveUserCoordinates,
} from "@/server/domain/eta";
import {
  areRecipientsEquivalent,
  assertDishAllowed,
  assertHighValueConfirmed,
  assertRestaurantOpen,
  buildRecipientFromRecord,
  computeCartHash,
  formatRecipientSummary,
  getSafetyWarningsForUser,
  requiresHighValueConfirmation,
  resolveRecipientContext,
} from "@/server/domain/guardrails";
import {
  computeOrderState,
  getOrderStageThresholds,
  type OrderStageThresholds,
} from "@/server/domain/simulator";
import {
  createOrderConfirmation,
  supersedePendingConfirmations,
} from "@/server/services/confirmation.service";

function generateOrderId(): string {
  return `${ORDER_ID_PREFIX}${crypto.randomBytes(4).toString("hex").toUpperCase()}`;
}

function formatOrderItems(items: OrderItem[]) {
  return items.map((item) => ({
    dish_id: item.dishId,
    name: item.dishNameSnapshot,
    unit_price: item.unitPriceSnapshot,
    quantity: item.quantity,
    line_total: item.unitPriceSnapshot * item.quantity,
  }));
}

function formatOrderSummary(
  order: Order & { restaurant: Restaurant; items: OrderItem[] },
  state: ReturnType<typeof computeOrderState>,
  accountUser: User
) {
  const recipient = buildRecipientFromRecord(order, {
    diet: accountUser.diet as Diet,
    allergens: accountUser.allergens,
  });
  return {
    order_id: order.id,
    status: state.status,
    status_timeline: state.status_timeline,
    restaurant: {
      id: order.restaurant.id,
      name: order.restaurant.name,
      city: order.restaurant.city,
    },
    items: formatOrderItems(order.items),
    subtotal_inr: order.subtotalInr,
    delivery_fee_inr: order.deliveryFeeInr,
    total_inr: order.totalInr,
    estimated_eta_minutes: order.etaMinutes,
    ...etaTransparencyMeta(),
    eta_remaining_minutes: state.eta_remaining_minutes,
    delivery_address: order.deliveryAddress,
    recipient,
    high_value_confirmed: order.highValueConfirmed,
    can_cancel: state.can_cancel,
    display_timezone: APP_TIMEZONE,
    placed_at: order.placedAt.toISOString(),
    placed_at_ist: formatTimestampIst(order.placedAt),
    cancelled_at: order.cancelledAt ? order.cancelledAt.toISOString() : null,
    cancelled_at_ist: formatTimestampIst(order.cancelledAt),
    cancel_reason: order.cancelReason ?? null,
  };
}

export async function previewOrder(
  user: User,
  input: PreviewOrderInput,
  now = new Date()
) {
  return prisma.$transaction(async (tx) => {
    const freshUser = await tx.user.findUnique({ where: { id: user.id } });
    if (!freshUser) {
      throw new DomainError("USER_NOT_FOUND", "User not found.", 404);
    }

    const cart = await tx.cart.findUnique({
      where: { userId: freshUser.id },
      include: {
        restaurant: true,
        items: {
          include: { dish: true },
          orderBy: [{ dishId: "asc" }],
        },
      },
    });

    if (!cart || cart.items.length === 0 || !cart.restaurant) {
      throw new DomainError(
        "EMPTY_CART",
        "Your cart is empty. Add at least one dish before previewing an order.",
        400
      );
    }

    assertRestaurantOpen(cart.restaurant);

    const accountGuardrail = {
      diet: freshUser.diet as Diet,
      allergens: freshUser.allergens,
    };
    const currentRecipient = buildRecipientFromRecord(cart, accountGuardrail);
    const targetRecipient = input.recipient
      ? resolveRecipientContext({
          accountUser: accountGuardrail,
          recipient: input.recipient,
          requireConfirmed: true,
        })
      : resolveRecipientContext({
          accountUser: accountGuardrail,
          recipient: currentRecipient,
          requireConfirmed: true,
        });

    for (const item of cart.items) {
      assertDishAllowed(
        {
          id: item.dish.id,
          name: item.dish.name,
          vegType: item.dish.vegType as VegType,
          jainFriendly: item.dish.jainFriendly,
          allergens: item.dish.allergens,
          price: item.dish.price,
        },
        {
          diet: targetRecipient.diet,
          allergens: targetRecipient.allergens,
        }
      );
    }

    // If preview explicitly changed recipient and every item passed validation,
    // persist it on the cart so subsequent place_order matches consistently.
    let activeCartVersion = cart.version;
    if (!areRecipientsEquivalent(currentRecipient, targetRecipient)) {
      const updatedCart = await tx.cart.update({
        where: { id: cart.id },
        data: {
          recipientType: targetRecipient.type === "other" ? "other" : "self",
          recipientName:
            targetRecipient.type === "other" ? targetRecipient.name : null,
          recipientDiet:
            targetRecipient.type === "other" ? targetRecipient.diet : null,
          recipientAllergens:
            targetRecipient.type === "other"
              ? [...targetRecipient.allergens]
              : [],
          recipientAllergiesConfirmed:
            targetRecipient.type === "other"
              ? targetRecipient.allergies_confirmed
              : true,
          version: { increment: 1 },
        },
        select: { version: true },
      });
      activeCartVersion = updatedCart.version;
    }

    const userCoords = resolveUserCoordinates(freshUser);
    const travel = calculateTravelMetrics(userCoords, {
      lat: cart.restaurant.lat,
      lng: cart.restaurant.lng,
    });

    const items = cart.items.map((item) => ({
      dish_id: item.dish.id,
      name: item.dish.name,
      unit_price: item.dish.price,
      quantity: item.quantity,
      line_total: item.dish.price * item.quantity,
      prep_minutes: item.dish.prepMinutes,
    }));

    const subtotalInr = items.reduce((sum, i) => sum + i.line_total, 0);
    const deliveryFeeInr = travel.delivery_fee_inr;
    const totalInr = subtotalInr + deliveryFeeInr;
    const estimatedEta =
      calculateCartEtaMinutes(
        items.map((i) => ({ prepMinutes: i.prep_minutes })),
        travel.travel_minutes
      ) ?? travel.travel_minutes;

    const usingDefaultAddress = !input.delivery_address && !freshUser.address;
    const deliveryAddress =
      input.delivery_address ??
      freshUser.address ??
      `${freshUser.city} (default center)`;

    const confirmation = await createOrderConfirmation(tx, {
      userId: freshUser.id,
      cartId: cart.id,
      cartVersion: activeCartVersion,
      restaurantId: cart.restaurant.id,
      items: items.map((i) => ({
        dishId: i.dish_id,
        quantity: i.quantity,
        unitPrice: i.unit_price,
      })),
      subtotalInr,
      deliveryFeeInr,
      totalInr,
      deliveryAddress,
      recipient: targetRecipient,
      now,
    });

    const requiresHighValue = requiresHighValueConfirmation(totalInr);
    const { safety_warnings } = getSafetyWarningsForUser(
      targetRecipient.allergens
    );
    const warnings: string[] = [...safety_warnings];
    if (targetRecipient.type === "other") {
      warnings.push(
        `Ordering for ${formatRecipientSummary(targetRecipient)}. Account owner's saved dietary profile was not applied to this order.`
      );
    }

    if (requiresHighValue) {
      warnings.push(
        `High-value order: total ₹${totalInr.toLocaleString("en-IN")} exceeds ₹${HIGH_VALUE_ORDER_THRESHOLD_INR.toLocaleString("en-IN")}. Separate explicit user approval is required (confirm_high_value: true) before placing this order.`
      );
    }
    if (freshUser.defaultBudget != null && totalInr > freshUser.defaultBudget) {
      warnings.push(
        `Order total ₹${totalInr.toLocaleString("en-IN")} exceeds your default budget of ₹${freshUser.defaultBudget.toLocaleString("en-IN")}.`
      );
    }
    if (usingDefaultAddress) {
      warnings.push(
        `Using default city-center delivery address (${deliveryAddress}). Estimated delivery time is based on city centroid coordinates.`
      );
    }

    const nextStep = requiresHighValue
      ? "Obtain explicit user confirmation for the preview AND a separate explicit approval acknowledging that the total exceeds ₹2,000, then call place_order with confirmation_id and confirm_high_value: true."
      : "Obtain explicit user confirmation for the order preview, then call place_order with this confirmation_id.";

    return {
      confirmation_id: confirmation.id,
      display_timezone: APP_TIMEZONE,
      expires_at: confirmation.expiresAt.toISOString(),
      expires_at_ist: formatTimestampIst(confirmation.expiresAt),
      ttl_seconds: CONFIRMATION_TTL_SECONDS,
      restaurant: {
        id: cart.restaurant.id,
        name: cart.restaurant.name,
        city: cart.restaurant.city,
        is_open: cart.restaurant.isOpen,
      },
      items: items.map(({ prep_minutes: _prep, ...rest }) => rest),
      subtotal_inr: subtotalInr,
      delivery_fee_inr: deliveryFeeInr,
      total_inr: totalInr,
      estimated_eta_minutes: estimatedEta,
      eta_basis: userCoords.eta_basis,
      ...etaTransparencyMeta(),
      delivery_address: deliveryAddress,
      recipient: targetRecipient,
      requires_high_value_confirmation: requiresHighValue,
      warnings,
      next_step: nextStep,
    };
  }, DB_TX_OPTIONS);
}

export async function placeOrder(
  user: User,
  input: PlaceOrderInput,
  now = new Date()
) {
  const result = await prisma.$transaction(async (tx) => {
    // 1. Lookup confirmation strictly bound to authenticated user
    const confirmation = await tx.orderConfirmation.findFirst({
      where: {
        id: input.confirmation_id,
        userId: user.id,
      },
    });

    if (!confirmation) {
      throw new DomainError(
        "CONFIRMATION_INVALID",
        "Invalid confirmation_id. Generate a new order preview first.",
        400
      );
    }

    // 2. Check confirmation lifecycle status
    if (confirmation.status === "CONSUMED") {
      throw new DomainError(
        "CONFIRMATION_ALREADY_USED",
        "This confirmation_id has already been used.",
        409
      );
    }
    if (confirmation.status === "SUPERSEDED") {
      throw new DomainError(
        "CONFIRMATION_SUPERSEDED",
        "This confirmation_id was superseded by a cart change, profile update, or newer preview. Preview the order again.",
        409
      );
    }
    if (confirmation.status === "EXPIRED" || now > confirmation.expiresAt) {
      // Return sentinel so transaction commits EXPIRED mark before throwing
      if (confirmation.status !== "EXPIRED") {
        await tx.orderConfirmation.updateMany({
          where: { id: confirmation.id, userId: user.id, status: "PENDING" },
          data: { status: "EXPIRED" },
        });
      }
      return { kind: "expired" as const, expiresAt: confirmation.expiresAt };
    }

    // 3. Reload current Cart, CartItem, Dish, Restaurant, User
    const [freshUser, cart] = await Promise.all([
      tx.user.findUnique({ where: { id: user.id } }),
      tx.cart.findUnique({
        where: { userId: user.id },
        include: {
          restaurant: true,
          items: {
            include: { dish: true },
            orderBy: [{ dishId: "asc" }],
          },
        },
      }),
    ]);

    if (!freshUser) {
      throw new DomainError("USER_NOT_FOUND", "User not found.", 404);
    }

    if (!cart || cart.items.length === 0 || !cart.restaurant) {
      throw new DomainError(
        "CART_CHANGED",
        "Your cart is empty or has changed since preview_order was called.",
        409
      );
    }

    // 4. Verify cart version, recipient, & recomputed canonical cartHash against current DB prices
    const accountGuardrail = {
      diet: freshUser.diet as Diet,
      allergens: freshUser.allergens,
    };
    const confirmationRecipient = resolveRecipientContext({
      accountUser: accountGuardrail,
      recipient: buildRecipientFromRecord(confirmation, accountGuardrail),
      requireConfirmed: true,
    });
    const cartRecipient = buildRecipientFromRecord(cart, accountGuardrail);

    if (!areRecipientsEquivalent(confirmationRecipient, cartRecipient)) {
      throw new DomainError(
        "CART_CHANGED",
        "The order recipient has changed since preview_order was called. Please preview the order again.",
        409
      );
    }

    const userCoords = resolveUserCoordinates(freshUser);
    const travel = calculateTravelMetrics(userCoords, {
      lat: cart.restaurant.lat,
      lng: cart.restaurant.lng,
    });

    const subtotalInr = cart.items.reduce(
      (sum, item) => sum + item.dish.price * item.quantity,
      0
    );
    const deliveryFeeInr = travel.delivery_fee_inr;
    const totalInr = subtotalInr + deliveryFeeInr;

    const recomputedHash = computeCartHash({
      userId: freshUser.id,
      restaurantId: cart.restaurant.id,
      items: cart.items.map((item) => ({
        dishId: item.dish.id,
        quantity: item.quantity,
        unitPrice: item.dish.price,
      })),
      subtotalInr,
      deliveryFeeInr,
      totalInr,
      recipient: confirmationRecipient,
    });

    if (
      cart.id !== confirmation.cartId ||
      cart.version !== confirmation.cartVersion ||
      cart.restaurant.id !== confirmation.restaurantId ||
      recomputedHash !== confirmation.cartHash
    ) {
      throw new DomainError(
        "CART_CHANGED",
        "Your cart or dish prices have changed since preview_order was called. Please preview the order again.",
        409
      );
    }

    // 5. Re-run ALL backend guardrails (restaurant open, recipient diet & allergens)
    assertRestaurantOpen(cart.restaurant);
    for (const item of cart.items) {
      assertDishAllowed(
        {
          id: item.dish.id,
          name: item.dish.name,
          vegType: item.dish.vegType as VegType,
          jainFriendly: item.dish.jainFriendly,
          allergens: item.dish.allergens,
          price: item.dish.price,
        },
        {
          diet: confirmationRecipient.diet,
          allergens: confirmationRecipient.allergens,
        }
      );
    }

    // 6. Enforce separate explicit high-value approval (> ₹2,000) WITHOUT consuming confirmation
    assertHighValueConfirmed(totalInr, input.confirm_high_value);

    // 7. Atomic single-use claim preventing concurrent replay / double-spend
    const claimed = await tx.orderConfirmation.updateMany({
      where: {
        id: confirmation.id,
        userId: freshUser.id,
        status: "PENDING",
        expiresAt: { gt: now },
      },
      data: {
        status: "CONSUMED",
        consumedAt: now,
      },
    });

    if (claimed.count !== 1) {
      throw new DomainError(
        "CONFIRMATION_ALREADY_USED",
        "This confirmation_id has already been consumed or invalidated.",
        409
      );
    }

    const etaMinutes =
      calculateCartEtaMinutes(
        cart.items.map((item) => ({ prepMinutes: item.dish.prepMinutes })),
        travel.travel_minutes
      ) ?? travel.travel_minutes;

    const deliveryAddress =
      confirmation.deliveryAddress ??
      freshUser.address ??
      `${freshUser.city} (default center)`;

    // 8. Create Order + OrderItem snapshots, link confirmation, clear cart
    const order = await tx.order.create({
      data: {
        id: generateOrderId(),
        userId: freshUser.id,
        restaurantId: cart.restaurant.id,
        confirmationId: confirmation.id,
        status: "PLACED",
        subtotalInr,
        deliveryFeeInr,
        totalInr,
        etaMinutes,
        deliveryAddress,
        deliveryLat: userCoords.lat,
        deliveryLng: userCoords.lng,
        recipientType: confirmationRecipient.type === "other" ? "other" : "self",
        recipientName:
          confirmationRecipient.type === "other"
            ? confirmationRecipient.name
            : null,
        recipientDiet:
          confirmationRecipient.type === "other"
            ? confirmationRecipient.diet
            : null,
        recipientAllergens:
          confirmationRecipient.type === "other"
            ? [...confirmationRecipient.allergens]
            : [],
        recipientAllergiesConfirmed:
          confirmationRecipient.type === "other"
            ? confirmationRecipient.allergies_confirmed
            : true,
        highValueConfirmed: requiresHighValueConfirmation(totalInr)
          ? input.confirm_high_value
          : false,
        placedAt: now,
        items: {
          create: cart.items.map((item) => ({
            dishId: item.dish.id,
            dishNameSnapshot: item.dish.name,
            unitPriceSnapshot: item.dish.price,
            quantity: item.quantity,
          })),
        },
      },
      include: {
        restaurant: true,
        items: true,
      },
    });

    await tx.orderConfirmation.update({
      where: { id: confirmation.id },
      data: { orderId: order.id },
    });

    await tx.cartItem.deleteMany({ where: { cartId: cart.id } });
    await tx.cart.update({
      where: { id: cart.id },
      data: {
        restaurantId: null,
        recipientType: "self",
        recipientName: null,
        recipientDiet: null,
        recipientAllergens: [],
        recipientAllergiesConfirmed: true,
        version: { increment: 1 },
      },
    });
    await supersedePendingConfirmations(tx, freshUser.id);

    return {
      kind: "created" as const,
      order,
      recipient: confirmationRecipient,
      etaBasis: userCoords.eta_basis,
    };
  }, DB_TX_OPTIONS);

  if (result.kind === "expired") {
    throw new DomainError(
      "CONFIRMATION_EXPIRED",
      "This confirmation_id has expired. Please preview the order again.",
      410,
      { expires_at: result.expiresAt.toISOString() }
    );
  }

  const { order, etaBasis, recipient } = result;
  return {
    order_id: order.id,
    status: "PLACED" as const,
    restaurant: {
      id: order.restaurant.id,
      name: order.restaurant.name,
      city: order.restaurant.city,
    },
    items: formatOrderItems(order.items),
    subtotal_inr: order.subtotalInr,
    delivery_fee_inr: order.deliveryFeeInr,
    total_inr: order.totalInr,
    estimated_eta_minutes: order.etaMinutes,
    eta_basis: etaBasis,
    ...etaTransparencyMeta(),
    delivery_address: order.deliveryAddress,
    recipient,
    high_value_confirmed: order.highValueConfirmed,
    display_timezone: APP_TIMEZONE,
    placed_at: order.placedAt.toISOString(),
    placed_at_ist: formatTimestampIst(order.placedAt),
  };
}

export async function listOrders(
  user: User,
  now = new Date(),
  thresholds: OrderStageThresholds = getOrderStageThresholds()
) {
  const orders = await prisma.order.findMany({
    where: { userId: user.id },
    include: { restaurant: true, items: true },
    orderBy: [{ placedAt: "desc" }],
  });

  const results = [];
  for (const order of orders) {
    const state = computeOrderState({
      placedAt: order.placedAt,
      storedStatus: order.status as OrderStatus,
      cancelledAt: order.cancelledAt,
      etaMinutes: order.etaMinutes,
      now,
      thresholds,
    });

    if (state.should_persist) {
      await prisma.order.updateMany({
        where: { id: order.id, status: order.status },
        data: { status: state.status },
      });
    }

    results.push(formatOrderSummary(order, state, user));
  }

  return {
    orders: results,
    total_orders: results.length,
    ...etaTransparencyMeta(),
  };
}

export async function trackOrder(
  user: User,
  orderId: string,
  now = new Date(),
  thresholds: OrderStageThresholds = getOrderStageThresholds()
) {
  const order = await prisma.order.findFirst({
    where: { id: orderId, userId: user.id },
    include: { restaurant: true, items: true },
  });

  // Always return ORDER_NOT_FOUND for wrong user to prevent ID enumeration
  if (!order) {
    throw new DomainError(
      "ORDER_NOT_FOUND",
      `Order ${orderId} was not found.`,
      404,
      { order_id: orderId }
    );
  }

  const state = computeOrderState({
    placedAt: order.placedAt,
    storedStatus: order.status as OrderStatus,
    cancelledAt: order.cancelledAt,
    etaMinutes: order.etaMinutes,
    now,
    thresholds,
  });

  if (state.should_persist) {
    await prisma.order.updateMany({
      where: { id: order.id, status: order.status },
      data: { status: state.status },
    });
  }

  return formatOrderSummary(order, state, user);
}

export async function cancelOrder(
  user: User,
  orderId: string,
  input: CancelOrderInput = {},
  now = new Date(),
  thresholds: OrderStageThresholds = getOrderStageThresholds()
) {
  const outcome = await prisma.$transaction(async (tx) => {
    const order = await tx.order.findFirst({
      where: { id: orderId, userId: user.id },
    });

    if (!order) {
      throw new DomainError(
        "ORDER_NOT_FOUND",
        `Order ${orderId} was not found.`,
        404,
        { order_id: orderId }
      );
    }

    const state = computeOrderState({
      placedAt: order.placedAt,
      storedStatus: order.status as OrderStatus,
      cancelledAt: order.cancelledAt,
      etaMinutes: order.etaMinutes,
      now,
      thresholds,
    });

    if (state.status === "CANCELLED") {
      return { kind: "already_cancelled" as const, orderId: order.id };
    }

    if (!state.can_cancel) {
      // Persist monotonic advancement before rejecting cancellation
      if (state.should_persist) {
        await tx.order.updateMany({
          where: { id: order.id, status: order.status },
          data: { status: state.status },
        });
      }
      return {
        kind: "not_cancellable" as const,
        orderId: order.id,
        status: state.status,
      };
    }

    const reason = input.reason?.trim() || null;
    const updated = await tx.order.updateMany({
      where: {
        id: order.id,
        userId: user.id,
        status: { in: ["PLACED", "ACCEPTED"] },
      },
      data: {
        status: "CANCELLED",
        cancelledAt: now,
        cancelReason: reason,
      },
    });

    if (updated.count !== 1) {
      return { kind: "already_cancelled" as const, orderId: order.id };
    }

    return {
      kind: "cancelled" as const,
      orderId: order.id,
      previousStatus: state.status as "PLACED" | "ACCEPTED",
      cancelledAt: now,
      reason,
    };
  }, DB_TX_OPTIONS);

  if (outcome.kind === "already_cancelled") {
    throw new DomainError(
      "ORDER_ALREADY_CANCELLED",
      `Order ${outcome.orderId} is already cancelled.`,
      409,
      { order_id: outcome.orderId }
    );
  }

  if (outcome.kind === "not_cancellable") {
    throw new DomainError(
      "ORDER_NOT_CANCELLABLE",
      `Order ${outcome.orderId} is already ${outcome.status} and can no longer be cancelled.`,
      409,
      { order_id: outcome.orderId, status: outcome.status }
    );
  }

  return {
    order_id: outcome.orderId,
    status: "CANCELLED" as const,
    previous_status: outcome.previousStatus,
    display_timezone: APP_TIMEZONE,
    cancelled_at: outcome.cancelledAt.toISOString(),
    cancelled_at_ist: formatTimestampIst(outcome.cancelledAt),
    reason: outcome.reason,
  };
}
