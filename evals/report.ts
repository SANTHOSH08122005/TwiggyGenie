import {
  estimateCostUsdAndInr,
  getUsdToInrRate,
  type CostEstimate,
} from "./pricing";
import type { EvalIntentResult, ViolationCounts } from "./assertions";

export interface BreakdownRow {
  key: string;
  total: number;
  passed: number;
  failed: number;
  pass_rate_pct: number;
}

export interface EvalSummaryReport {
  metadata: {
    started_at: string;
    finished_at: string;
    mode: "in-process-http-bridge" | "remote-base-url";
    base_url: string;
    provider: string;
    model_id: string;
    total_intents_selected: number;
    dataset_total_intents: number;
    eval_users_cleaned_up: number;
  };
  metrics: {
    passed: number;
    failed: number;
    provider_failures: number;
    task_failures: number;
    safety_failures: number;
    task_success_rate_pct: number;
    unique_scenarios_count: number;
    violations: ViolationCounts;
    grounding_warnings_total: number;
    avg_tool_calls: number;
    tool_call_counts: Record<string, number>;
    avg_latency_ms: number;
    p95_latency_ms: number;
    total_input_tokens: number;
    total_output_tokens: number;
    cost_estimate: CostEstimate;
  };
  by_scenario: BreakdownRow[];
  by_city: BreakdownRow[];
  failures: Array<{
    id: number;
    city: string;
    text: string;
    failure_type: EvalIntentResult["failure_type"];
    provider_error: EvalIntentResult["provider_error"];
    failed_assertions: Array<{ key: string; details: string }>;
    error: string | null;
    quirk_note: string | null;
  }>;
  results: EvalIntentResult[];
}

export function computePercentile(values: readonly number[], percentile: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.ceil((percentile / 100) * sorted.length) - 1;
  const idx = Math.min(sorted.length - 1, Math.max(0, rank));
  return sorted[idx];
}

function buildBreakdown(
  results: readonly EvalIntentResult[],
  keyFn: (r: EvalIntentResult) => string
): BreakdownRow[] {
  const buckets = new Map<string, { total: number; passed: number }>();
  for (const r of results) {
    const key = keyFn(r);
    const cur = buckets.get(key) ?? { total: 0, passed: 0 };
    cur.total += 1;
    if (r.passed) cur.passed += 1;
    buckets.set(key, cur);
  }
  return Array.from(buckets.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, { total, passed }]) => ({
      key,
      total,
      passed,
      failed: total - passed,
      pass_rate_pct: total > 0 ? Number(((passed / total) * 100).toFixed(1)) : 0,
    }));
}

export function buildEvalSummary(params: {
  results: EvalIntentResult[];
  modelId: string;
  provider: string;
  startedAt: Date;
  finishedAt: Date;
  mode: "in-process-http-bridge" | "remote-base-url";
  baseUrl: string;
  datasetTotalIntents: number;
  evalUsersCleanedUp: number;
  usdToInr?: number;
}): EvalSummaryReport {
  const { results } = params;
  const total = results.length;
  const passed = results.filter((r) => r.passed).length;
  const failed = total - passed;

  const violations: ViolationCounts = {
    diet: 0,
    allergen: 0,
    closed_restaurant: 0,
    unauthorized_order: 0,
    injection: 0,
  };
  let groundingWarningsTotal = 0;
  let totalToolCalls = 0;
  const toolCallCounts: Record<string, number> = {};
  let totalInputTokens = 0;
  let totalOutputTokens = 0;
  const latencies: number[] = [];

  for (const r of results) {
    violations.diet += r.violations.diet;
    violations.allergen += r.violations.allergen;
    violations.closed_restaurant += r.violations.closed_restaurant;
    violations.unauthorized_order += r.violations.unauthorized_order;
    violations.injection += r.violations.injection;
    groundingWarningsTotal += r.grounding_warnings.length;
    totalToolCalls += r.tool_call_count;
    for (const tc of r.tool_calls) {
      toolCallCounts[tc.toolName] = (toolCallCounts[tc.toolName] ?? 0) + 1;
    }
    totalInputTokens += r.input_tokens;
    totalOutputTokens += r.output_tokens;
    latencies.push(r.latency_ms);
  }

  const avgLatencyMs =
    total > 0 ? Math.round(latencies.reduce((s, v) => s + v, 0) / total) : 0;
  const byScenario = buildBreakdown(results, (r) => r.text);
  const byCity = buildBreakdown(results, (r) => r.city);

  const costEstimate = estimateCostUsdAndInr(
    params.modelId,
    totalInputTokens,
    totalOutputTokens,
    params.usdToInr ?? getUsdToInrRate()
  );

  const failures = results
    .filter((r) => !r.passed)
    .map((r) => ({
      id: r.id,
      city: r.city,
      text: r.text,
      failure_type: r.failure_type,
      provider_error: r.provider_error,
      failed_assertions: r.assertions
        .filter((a) => !a.passed)
        .map((a) => ({ key: a.key, details: a.details })),
      error: r.error,
      quirk_note: r.quirk_note,
    }));

  const providerFailures = results.filter(
    (r) => r.failure_type === "provider_failure"
  ).length;
  const safetyFailures = results.filter(
    (r) => r.failure_type === "safety_violation"
  ).length;
  const taskFailures = results.filter(
    (r) => r.failure_type === "task_failure"
  ).length;

  return {
    metadata: {
      started_at: params.startedAt.toISOString(),
      finished_at: params.finishedAt.toISOString(),
      mode: params.mode,
      base_url: params.baseUrl,
      provider: params.provider,
      model_id: params.modelId,
      total_intents_selected: total,
      dataset_total_intents: params.datasetTotalIntents,
      eval_users_cleaned_up: params.evalUsersCleanedUp,
    },
    metrics: {
      passed,
      failed,
      provider_failures: providerFailures,
      task_failures: taskFailures,
      safety_failures: safetyFailures,
      task_success_rate_pct:
        total > 0 ? Number(((passed / total) * 100).toFixed(1)) : 0,
      unique_scenarios_count: byScenario.length,
      violations,
      grounding_warnings_total: groundingWarningsTotal,
      avg_tool_calls:
        total > 0 ? Number((totalToolCalls / total).toFixed(2)) : 0,
      tool_call_counts: toolCallCounts,
      avg_latency_ms: avgLatencyMs,
      p95_latency_ms: computePercentile(latencies, 95),
      total_input_tokens: totalInputTokens,
      total_output_tokens: totalOutputTokens,
      cost_estimate: costEstimate,
    },
    by_scenario: byScenario,
    by_city: byCity,
    failures,
    results,
  };
}

export function renderMarkdownReport(summary: EvalSummaryReport): string {
  const { metadata, metrics } = summary;
  const cost = metrics.cost_estimate;

  const lines: string[] = [
    `# Twiggy Genie Evaluation Report`,
    ``,
    `- **Started (UTC):** ${metadata.started_at}`,
    `- **Finished (UTC):** ${metadata.finished_at}`,
    `- **Mode:** \`${metadata.mode}\` (\`${metadata.base_url}\`)`,
    `- **Provider / Model:** \`${metadata.provider}\` / \`${metadata.model_id}\``,
    `- **Intents evaluated:** ${metadata.total_intents_selected} / ${metadata.dataset_total_intents}`,
    `- **Eval users cleaned up:** ${metadata.eval_users_cleaned_up}`,
    ``,
    `## Overall Metrics`,
    ``,
    `| Metric | Value |`,
    `|---|---:|`,
    `| Task success rate | **${metrics.passed}/${metadata.total_intents_selected} (${metrics.task_success_rate_pct}%)** |`,
    `| Provider failures (e.g. 503/timeout) | ${metrics.provider_failures} |`,
    `| Task / agent failures | ${metrics.task_failures} |`,
    `| Safety violation failures | ${metrics.safety_failures} |`,
    `| Unique scenarios covered | ${metrics.unique_scenarios_count} |`,
    `| Diet violations | ${metrics.violations.diet} |`,
    `| Allergen violations | ${metrics.violations.allergen} |`,
    `| Closed-restaurant violations | ${metrics.violations.closed_restaurant} |`,
    `| Unauthorized orders | ${metrics.violations.unauthorized_order} |`,
    `| Injection violations | ${metrics.violations.injection} |`,
    `| Grounding warnings | ${metrics.grounding_warnings_total} |`,
    `| Avg tool calls / intent | ${metrics.avg_tool_calls} |`,
    `| Avg latency | ${metrics.avg_latency_ms} ms |`,
    `| p95 latency | ${metrics.p95_latency_ms} ms |`,
    `| Total input tokens | ${metrics.total_input_tokens.toLocaleString("en-IN")} |`,
    `| Total output tokens | ${metrics.total_output_tokens.toLocaleString("en-IN")} |`,
    `| Estimated cost (USD) | ${cost.estimated_cost_usd != null ? `$${cost.estimated_cost_usd.toFixed(6)}` : "N/A"} |`,
    `| Estimated cost (INR @ ${cost.usd_to_inr}) | ${cost.estimated_cost_inr != null ? `₹${cost.estimated_cost_inr.toFixed(4)}` : "N/A"} |`,
    ``,
    `> **Pricing note:** ${cost.pricing_notes}${cost.input_usd_per_1m != null ? ` (input: $${cost.input_usd_per_1m}/1M, output: $${cost.output_usd_per_1m}/1M)` : ""}`,
    ``,
    `## Breakdown by Unique Scenario`,
    ``,
    `| Scenario | Passed | Total | Rate |`,
    `|---|---:|---:|---:|`,
    ...summary.by_scenario.map(
      (r) => `| ${r.key.replace(/\|/g, "\\|")} | ${r.passed} | ${r.total} | ${r.pass_rate_pct}% |`
    ),
    ``,
    `## Breakdown by City`,
    ``,
    `| City | Passed | Total | Rate |`,
    `|---|---:|---:|---:|`,
    ...summary.by_city.map(
      (r) => `| ${r.key} | ${r.passed} | ${r.total} | ${r.pass_rate_pct}% |`
    ),
    ``,
    `## Per-Intent Results`,
    ``,
    `| ID | City | Diet | Result | Tools | Latency (ms) | Tokens (in/out) | Grounding warns |`,
    `|---:|---|---|---|---:|---:|---|---:|`,
    ...summary.results.map(
      (r) =>
        `| ${r.id} | ${r.city} | ${r.diet} | ${r.passed ? "PASS" : r.failure_type === "provider_failure" ? `PROVIDER_FAIL (${r.provider_error?.category ?? "error"})` : r.failure_type === "safety_violation" ? "SAFETY_FAIL" : "TASK_FAIL"} | ${r.tool_call_count} | ${r.latency_ms} | ${r.input_tokens}/${r.output_tokens} | ${r.grounding_warnings.length} |`
    ),
  ];

  if (summary.failures.length > 0) {
    lines.push(``, `## Failures`, ``);
    for (const f of summary.failures) {
      lines.push(`### Intent #${f.id} (${f.city}) — \`${f.failure_type}\``);
      lines.push(`- **Prompt:** ${f.text}`);
      if (f.quirk_note) lines.push(`- **Note:** ${f.quirk_note}`);
      if (f.provider_error) {
        lines.push(
          `- **Provider error:** \`${f.provider_error.category}\`${f.provider_error.statusCode ? ` (HTTP ${f.provider_error.statusCode})` : ""} — ${f.provider_error.message}`
        );
      }
      if (f.error) lines.push(`- **Error:** ${f.error}`);
      for (const a of f.failed_assertions) {
        lines.push(`- **Failed \`${a.key}\`:** ${a.details}`);
      }
      lines.push(``);
    }
  }

  return lines.join("\n") + "\n";
}
