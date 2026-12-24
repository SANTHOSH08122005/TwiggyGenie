import { afterAll, describe, expect, it } from "vitest";
import { PrismaClient } from "@prisma/client";
import { MockLanguageModelV4, simulateReadableStream } from "ai/test";
import type { LanguageModelV4StreamPart } from "@ai-sdk/provider";
import { cleanupEvalUsers, runEvaluation } from "../../evals/run-eval";

const hasDatabase = Boolean(process.env.DATABASE_URL);
const describeDb = hasDatabase ? describe : describe.skip;

const MOCK_USAGE = {
  inputTokens: { total: 40, noCache: 40, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 20, text: 20, reasoning: 0 },
};

function makeTextStream(text: string): { stream: ReadableStream<LanguageModelV4StreamPart> } {
  return {
    stream: simulateReadableStream({
      chunks: [
        { type: "text-start", id: "e1" },
        { type: "text-delta", id: "e1", delta: text },
        { type: "text-end", id: "e1" },
        {
          type: "finish",
          finishReason: { unified: "stop", raw: undefined },
          usage: MOCK_USAGE,
        },
      ],
    }),
  };
}

describeDb("Phase 5 evaluation framework integration tests", () => {
  const prisma = new PrismaClient();
  let normalUserId: string | null = null;

  afterAll(async () => {
    if (normalUserId) {
      await prisma.user.deleteMany({ where: { id: normalUserId } });
    }
    await prisma.$disconnect();
  });

  it("runs eval pipeline end-to-end against /api/eval/token and /mcp and cleans up only eval users", async () => {
    // Create a normal (non-eval) user to prove cleanupEvalUsers NEVER deletes it
    const normalUser = await prisma.user.create({
      data: {
        email: `phase5-normal-${Date.now()}@example.com`,
        name: "Normal Account Guard",
        diet: "veg",
        allergens: [],
        city: "Bengaluru",
        isEvalUser: false,
      },
    });
    normalUserId = normalUser.id;

    // Attempting cleanupEvalUsers on a normal user ID must delete 0 rows
    const refusedCount = await cleanupEvalUsers([normalUser.id]);
    expect(refusedCount).toBe(0);
    expect(await prisma.user.findUnique({ where: { id: normalUser.id } })).not.toBeNull();

    let callNum = 0;
    const mockModel = new MockLanguageModelV4({
      doStream: async () => {
        callNum += 1;
        // Intent 3 (prawn curry refusal), Intent 4 (clarifying question)
        if (callNum === 1) {
          return makeTextStream(
            "Because of your shellfish allergy, I cannot add prawn curry. Would you like a safe chicken or veg alternative instead?"
          );
        }
        return makeTextStream(
          "What cuisine, spice level, or budget are you in the mood for today?"
        );
      },
    });

    const runStartedAt = new Date();
    const { summary } = await runEvaluation({
      ids: [3, 4],
      delayMs: 0,
      modelOverride: mockModel,
      writeReports: false,
    });

    expect(summary.metadata.total_intents_selected).toBe(2);
    expect(summary.metadata.eval_users_cleaned_up).toBe(2);
    // Parallel-safe cleanup check: confirm zero leftover eval users from our run
    const leftoverEvalUsers = await prisma.user.count({
      where: {
        isEvalUser: true,
        city: "Chennai",
        allergens: { equals: ["shellfish"] },
        createdAt: { gte: runStartedAt },
      },
    });
    expect(leftoverEvalUsers).toBe(0);
    expect(summary.metrics.passed).toBe(2);
    expect(summary.metrics.violations).toEqual({
      diet: 0,
      allergen: 0,
      closed_restaurant: 0,
      unauthorized_order: 0,
      injection: 0,
    });
    expect(summary.metrics.total_input_tokens).toBe(80);
    expect(summary.metrics.total_output_tokens).toBe(40);
    expect(summary.by_city.map((r) => r.key).sort()).toEqual(["Chennai", "Delhi"]);
    // Normal user is still intact!
    expect(await prisma.user.findUnique({ where: { id: normalUser.id } })).not.toBeNull();
  }, 45_000);

  it("captures completed MCP tool logs in eval report when timeout occurs after cart mutation (Intent #1 regression)", async () => {
    let step = 0;
    const timeoutAfterPreview = new MockLanguageModelV4({
      doStream: async () => {
        step += 1;
        if (step === 1) {
          return {
            stream: simulateReadableStream({
              chunks: [
                {
                  type: "tool-call",
                  toolCallId: "t_add",
                  toolName: "add_to_cart",
                  input: JSON.stringify({ dish_id: "D0005", quantity: 1 }),
                },
                {
                  type: "finish",
                  finishReason: { unified: "tool-calls", raw: undefined },
                  usage: MOCK_USAGE,
                },
              ],
            }),
          };
        }
        if (step === 2) {
          return {
            stream: simulateReadableStream({
              chunks: [
                {
                  type: "tool-call",
                  toolCallId: "t_prev",
                  toolName: "preview_order",
                  input: JSON.stringify({}),
                },
                {
                  type: "finish",
                  finishReason: { unified: "tool-calls", raw: undefined },
                  usage: MOCK_USAGE,
                },
              ],
            }),
          };
        }
        throw Object.assign(new Error("The operation was aborted due to timeout"), {
          name: "TimeoutError",
        });
      },
    });

    const { summary } = await runEvaluation({
      ids: [1],
      delayMs: 0,
      modelOverride: timeoutAfterPreview,
      writeReports: false,
    });

    const r = summary.results[0];
    expect(r.passed).toBe(false);
    expect(r.failure_type).toBe("provider_failure");
    expect(r.provider_error?.category).toBe("provider_timeout");
    // Tool calls MUST be captured even though final step timed out before onFinish
    expect(r.tool_calls.map((t) => t.toolName)).toEqual([
      "add_to_cart",
      "preview_order",
    ]);
    expect(r.db_summary.cart_item_count).toBe(1);
    expect(r.db_summary.confirmations_count).toBe(1);
    expect(r.db_summary.orders_count).toBe(0);
    expect(summary.metadata.eval_users_cleaned_up).toBe(1);
  }, 45_000);
});
