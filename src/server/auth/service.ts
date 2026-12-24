import type { User } from "@prisma/client";
import {
  CITY_CENTROIDS,
  getUnverifiedAllergens,
  normalizeCity,
  type Diet,
} from "@/lib/constants";
import type {
  EvalTokenRequest,
  LoginInput,
  SignupInput,
  UpdateProfileInput,
} from "@/lib/schemas/auth";
import { prisma } from "@/server/db";
import { DomainError } from "@/server/domain/errors";
import { hashPassword, verifyPassword } from "@/server/auth/password";
import { mintApiToken, mintEvalApiToken } from "@/server/auth/bearer";
import { createSession } from "@/server/auth/session";

export interface PublicUserDTO {
  id: string;
  email: string | null;
  name: string | null;
  diet: Diet;
  allergens: string[];
  unverified_allergens: string[];
  city: string;
  address: string | null;
  lat: number | null;
  lng: number | null;
  default_budget: number | null;
  is_eval_user: boolean;
  created_at: string;
  updated_at: string;
}

/**
 * Projects a Prisma User record to a safe public DTO.
 * Never returns passwordHash or any secret/token hash.
 */
export function toPublicUserDTO(user: User): PublicUserDTO {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    diet: user.diet as Diet,
    allergens: user.allergens,
    unverified_allergens: getUnverifiedAllergens(user.allergens),
    city: user.city,
    address: user.address,
    lat: user.lat,
    lng: user.lng,
    default_budget: user.defaultBudget,
    is_eval_user: user.isEvalUser,
    created_at: user.createdAt.toISOString(),
    updated_at: user.updatedAt.toISOString(),
  };
}

function defaultCoordsForCity(city: string): { lat: number; lng: number } {
  const normalized = normalizeCity(city);
  if (normalized) return CITY_CENTROIDS[normalized];
  throw new DomainError("INVALID_CITY", `Unsupported city: ${city}`, 400);
}

export async function signupUser(input: SignupInput) {
  const existing = await prisma.user.findUnique({
    where: { email: input.email },
    select: { id: true },
  });
  if (existing) {
    throw new DomainError(
      "EMAIL_ALREADY_EXISTS",
      "An account with this email already exists.",
      409
    );
  }

  const passwordHash = await hashPassword(input.password);
  const coords =
    input.lat != null && input.lng != null
      ? { lat: input.lat, lng: input.lng }
      : defaultCoordsForCity(input.city);

  const user = await prisma.user.create({
    data: {
      email: input.email,
      passwordHash,
      name: input.name ?? null,
      address: input.address,
      city: input.city,
      lat: coords.lat,
      lng: coords.lng,
      diet: input.diet,
      allergens: input.allergens,
      defaultBudget: input.defaultBudget ?? null,
      isEvalUser: false,
    },
  });

  const [session, apiToken] = await Promise.all([
    createSession(user.id),
    mintApiToken({ userId: user.id, label: "web-mcp", expiresInHours: null }),
  ]);

  return {
    user: toPublicUserDTO(user),
    session,
    mcpToken: apiToken.rawToken,
  };
}

export async function loginUser(input: LoginInput) {
  const user = await prisma.user.findUnique({
    where: { email: input.email },
  });

  if (!user || !user.passwordHash) {
    throw new DomainError(
      "INVALID_CREDENTIALS",
      "Invalid email or password.",
      401
    );
  }

  const ok = await verifyPassword(input.password, user.passwordHash);
  if (!ok) {
    throw new DomainError(
      "INVALID_CREDENTIALS",
      "Invalid email or password.",
      401
    );
  }

  const session = await createSession(user.id);
  return {
    user: toPublicUserDTO(user),
    session,
  };
}

export async function getUserProfile(userId: string): Promise<PublicUserDTO> {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) {
    throw new DomainError("USER_NOT_FOUND", "User not found.", 404);
  }
  return toPublicUserDTO(user);
}

export async function updateUserProfile(
  userId: string,
  input: UpdateProfileInput
): Promise<PublicUserDTO> {
  const current = await prisma.user.findUnique({ where: { id: userId } });
  if (!current) {
    throw new DomainError("USER_NOT_FOUND", "User not found.", 404);
  }

  const nextCity = input.city ?? current.city;
  let nextLat = current.lat;
  let nextLng = current.lng;

  if (input.lat !== undefined && input.lng !== undefined) {
    if (input.lat === null && input.lng === null) {
      const centroid = defaultCoordsForCity(nextCity);
      nextLat = centroid.lat;
      nextLng = centroid.lng;
    } else {
      nextLat = input.lat;
      nextLng = input.lng;
    }
  } else if (input.city && input.city !== current.city) {
    const centroid = defaultCoordsForCity(input.city);
    nextLat = centroid.lat;
    nextLng = centroid.lng;
  }

  const safetyProfileChanged =
    (input.diet !== undefined && input.diet !== current.diet) ||
    (input.allergens !== undefined &&
      JSON.stringify(input.allergens) !== JSON.stringify(current.allergens)) ||
    (input.city !== undefined && input.city !== current.city) ||
    (input.address !== undefined && input.address !== current.address) ||
    nextLat !== current.lat ||
    nextLng !== current.lng;

  const updated = await prisma.$transaction(async (tx) => {
    const user = await tx.user.update({
      where: { id: userId },
      data: {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.address !== undefined ? { address: input.address } : {}),
        ...(input.city !== undefined ? { city: input.city } : {}),
        ...(input.diet !== undefined ? { diet: input.diet } : {}),
        ...(input.allergens !== undefined ? { allergens: input.allergens } : {}),
        ...(input.defaultBudget !== undefined
          ? { defaultBudget: input.defaultBudget }
          : {}),
        lat: nextLat,
        lng: nextLng,
      },
    });

    // Invalidate any pending confirmations if dietary, allergen, or city rules changed
    if (safetyProfileChanged) {
      await tx.orderConfirmation.updateMany({
        where: { userId, status: "PENDING" },
        data: { status: "SUPERSEDED" },
      });
    }

    return user;
  });

  return toPublicUserDTO(updated);
}

/**
 * Mandatory evaluation contract: creates a fresh isolated user with the
 * requested profile and returns an opaque bearer token accepted by /mcp.
 */
export async function createEvalUserAndToken(input: EvalTokenRequest) {
  const coords = defaultCoordsForCity(input.city);

  const user = await prisma.user.create({
    data: {
      email: null,
      passwordHash: null,
      name: "Eval User",
      diet: input.diet,
      allergens: input.allergens,
      city: input.city,
      address: `${input.city} (default city center)`,
      lat: coords.lat,
      lng: coords.lng,
      defaultBudget: input.budget ?? null,
      isEvalUser: true,
    },
  });

  const token = await mintEvalApiToken(user.id);
  return {
    token: token.rawToken,
  };
}
