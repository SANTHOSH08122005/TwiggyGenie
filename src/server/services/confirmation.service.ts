import crypto from "node:crypto";
import type { Prisma } from "@prisma/client";
import {
  CONFIRMATION_ID_PREFIX,
  CONFIRMATION_TTL_SECONDS,
} from "@/lib/constants";
import {
  computeCartHash,
  requiresHighValueConfirmation,
  type ResolvedRecipient,
} from "@/server/domain/guardrails";

export function generateConfirmationId(): string {
  return `${CONFIRMATION_ID_PREFIX}${crypto.randomBytes(24).toString("base64url")}`;
}

export async function supersedePendingConfirmations(
  tx: Prisma.TransactionClient,
  userId: string
): Promise<number> {
  const result = await tx.orderConfirmation.updateMany({
    where: {
      userId,
      status: "PENDING",
    },
    data: {
      status: "SUPERSEDED",
    },
  });
  return result.count;
}

export async function hasActiveConfirmation(
  tx: Prisma.TransactionClient,
  userId: string,
  cartId: string,
  cartVersion: number,
  now = new Date()
): Promise<boolean> {
  const existing = await tx.orderConfirmation.findFirst({
    where: {
      userId,
      cartId,
      cartVersion,
      status: "PENDING",
      expiresAt: { gt: now },
    },
    select: { id: true },
  });
  return existing !== null;
}

export async function createOrderConfirmation(
  tx: Prisma.TransactionClient,
  params: {
    userId: string;
    cartId: string;
    cartVersion: number;
    restaurantId: string;
    items: ReadonlyArray<{ dishId: string; quantity: number; unitPrice: number }>;
    subtotalInr: number;
    deliveryFeeInr: number;
    totalInr: number;
    deliveryAddress: string;
    recipient?: ResolvedRecipient;
    now?: Date;
  }
) {
  const now = params.now ?? new Date();
  const expiresAt = new Date(now.getTime() + CONFIRMATION_TTL_SECONDS * 1000);
  const cartHash = computeCartHash({
    userId: params.userId,
    restaurantId: params.restaurantId,
    items: params.items,
    subtotalInr: params.subtotalInr,
    deliveryFeeInr: params.deliveryFeeInr,
    totalInr: params.totalInr,
    recipient: params.recipient,
  });

  await supersedePendingConfirmations(tx, params.userId);

  const isOther = params.recipient?.type === "other";
  const confirmation = await tx.orderConfirmation.create({
    data: {
      id: generateConfirmationId(),
      userId: params.userId,
      cartId: params.cartId,
      cartVersion: params.cartVersion,
      cartHash,
      restaurantId: params.restaurantId,
      subtotalInr: params.subtotalInr,
      deliveryFeeInr: params.deliveryFeeInr,
      totalInr: params.totalInr,
      deliveryAddress: params.deliveryAddress,
      recipientType: isOther ? "other" : "self",
      recipientName: isOther ? (params.recipient?.name ?? null) : null,
      recipientDiet: isOther ? (params.recipient?.diet ?? null) : null,
      recipientAllergens: isOther ? [...(params.recipient?.allergens ?? [])] : [],
      recipientAllergiesConfirmed: isOther
        ? params.recipient?.allergies_confirmed === true
        : true,
      requiresHighValueConfirm: requiresHighValueConfirmation(params.totalInr),
      status: "PENDING",
      expiresAt,
    },
  });

  return confirmation;
}
