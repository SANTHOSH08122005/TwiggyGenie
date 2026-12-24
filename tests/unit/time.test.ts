import { describe, expect, it } from "vitest";
import {
  APP_TIMEZONE,
  formatTimeOnlyIst,
  formatTimestampIst,
} from "@/lib/time";

describe("Asia/Kolkata (IST) timestamp formatting", () => {
  it("converts 11:37 AM UTC to 5:07 PM IST (exact reported regression)", () => {
    const utcIso = "2026-12-22T11:37:00.000Z";
    expect(APP_TIMEZONE).toBe("Asia/Kolkata");

    const full = formatTimestampIst(utcIso);
    expect(full).toContain("5:07 PM IST");
    expect(full).toContain("22 Dec 2026");
    expect(full).not.toContain("11:37");

    expect(formatTimeOnlyIst(utcIso)).toBe("5:07 PM IST");
  });

  it("handles UTC-to-IST midnight date rollover accurately", () => {
    const utcIso = "2026-12-22T19:00:00.000Z";
    const full = formatTimestampIst(utcIso);
    expect(full).toContain("23 Dec 2026");
    expect(full).toContain("12:30 AM IST");
  });

  it("returns null for empty or invalid values", () => {
    expect(formatTimestampIst(null)).toBeNull();
    expect(formatTimestampIst(undefined)).toBeNull();
    expect(formatTimestampIst("not-a-date")).toBeNull();
    expect(formatTimeOnlyIst(null)).toBeNull();
  });
});
