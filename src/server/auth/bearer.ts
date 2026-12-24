import { prisma } from "@/server/db";
import { getEnv } from "@/server/env";
import { generateBearerToken, hashToken } from "@/server/auth/tokens";

const HOUR_MS = 60 * 60 * 1000;

export async function mintApiToken(params: {
  userId: string;
  label: string;
  expiresInHours?: number | null;
}): Promise<{ id: string; rawToken: string; expiresAt: Date | null }> {
  const { rawToken, tokenHash } = generateBearerToken();
  const expiresAt =
    params.expiresInHours != null
      ? new Date(Date.now() + params.expiresInHours * HOUR_MS)
      : null;

  const created = await prisma.apiToken.create({
    data: {
      userId: params.userId,
      tokenHash,
      label: params.label,
      expiresAt,
    },
    select: {
      id: true,
      expiresAt: true,
    },
  });

  return {
    id: created.id,
    rawToken,
    expiresAt: created.expiresAt,
  };
}

export async function mintEvalApiToken(userId: string) {
  const { EVAL_TOKEN_TTL_HOURS } = getEnv();
  return mintApiToken({
    userId,
    label: "eval",
    expiresInHours: EVAL_TOKEN_TTL_HOURS,
  });
}

export async function rotateUserWebToken(userId: string) {
  const now = new Date();
  const { rawToken, tokenHash } = generateBearerToken();

  const [, created] = await prisma.$transaction([
    prisma.apiToken.updateMany({
      where: { userId, label: "web-mcp", revokedAt: null },
      data: { revokedAt: now },
    }),
    prisma.apiToken.create({
      data: {
        userId,
        tokenHash,
        label: "web-mcp",
        expiresAt: null,
      },
      select: { id: true, label: true, createdAt: true, expiresAt: true },
    }),
  ]);

  return {
    ...created,
    rawToken,
  };
}

export async function verifyBearerToken(rawToken: string) {
  const tokenHash = hashToken(rawToken);
  const now = new Date();

  const record = await prisma.apiToken.findUnique({
    where: { tokenHash },
    include: { user: true },
  });

  if (!record) return null;
  if (record.revokedAt !== null) return null;
  if (record.expiresAt !== null && record.expiresAt <= now) return null;

  // Best-effort audit timestamp; do not block auth on update failure
  await prisma.apiToken
    .update({
      where: { id: record.id },
      data: { lastUsedAt: now },
    })
    .catch(() => undefined);

  return record;
}
