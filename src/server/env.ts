import { z } from "zod";

const envSchema = z.object({
  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
  DIRECT_URL: z.string().min(1).optional(),
  NEXT_PUBLIC_APP_URL: z.string().url().optional().default("http://localhost:3000"),
  SESSION_TTL_DAYS: z.coerce.number().int().positive().max(90).default(7),
  EVAL_TOKEN_TTL_HOURS: z.coerce.number().int().positive().max(720).default(24),
  EVAL_RATE_LIMIT_PER_MIN: z.coerce.number().int().positive().max(10000).default(120),
  AUTH_LOGIN_RATE_LIMIT_PER_15M: z.coerce.number().int().positive().max(10000).default(20),
  AUTH_SIGNUP_RATE_LIMIT_PER_HOUR: z.coerce.number().int().positive().max(10000).default(10),
  CHAT_RATE_LIMIT_PER_MIN: z.coerce.number().int().positive().max(10000).default(20),
  GOOGLE_GENERATIVE_AI_API_KEY: z.string().min(1).optional(),
  LLM_MODEL: z.string().min(1).optional().default("gemini-3.8-flash"),
  LLM_MAX_RETRIES: z.coerce.number().int().min(0).max(3).default(1),
  LLM_STEP_TIMEOUT_MS: z.coerce.number().int().min(1000).max(120000).default(25000),
  LLM_FIRST_CHUNK_TIMEOUT_MS: z.coerce.number().int().min(1000).max(60000).default(20000),
  LLM_TOTAL_TIMEOUT_MS: z.coerce.number().int().min(1000).max(180000).default(60000),
  MCP_INTERNAL_URL: z.string().url().optional(),
  ORDER_STAGE_SECONDS_ACCEPTED: z.coerce.number().int().positive().default(15),
  ORDER_STAGE_SECONDS_PREPARING: z.coerce.number().int().positive().default(45),
  ORDER_STAGE_SECONDS_OUT_FOR_DELIVERY: z.coerce.number().int().positive().default(120),
  ORDER_STAGE_SECONDS_DELIVERED: z.coerce.number().int().positive().default(240),
  COOKIE_SECURE: z
    .enum(["true", "false"])
    .optional(),
});

export type AppEnv = z.infer<typeof envSchema>;

let cachedEnv: AppEnv | null = null;

export function getEnv(): AppEnv {
  if (cachedEnv) return cachedEnv;
  const parsed = envSchema.safeParse(process.env);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((i) => `${i.path.join(".")}: ${i.message}`)
      .join("; ");
    throw new Error(`Invalid environment configuration: ${details}`);
  }
  cachedEnv = parsed.data;
  return cachedEnv;
}

export function isCookieSecure(): boolean {
  const raw = process.env.COOKIE_SECURE;
  if (raw === "true") return true;
  if (raw === "false") return false;
  return process.env.NODE_ENV === "production";
}
