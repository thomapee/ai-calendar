// @vitest-environment node
import { describe, expect, it } from "vitest";
import { classifyGeminiError } from "./gemini-errors";

/** Gemini's compatible endpoint wraps errors as `[{"error":{code,message,status}}]`. */
const body = (code: number, message: string, status = "INVALID_ARGUMENT") =>
  JSON.stringify([{ error: { code, message, status } }]);

const KEY_MSG = "API key not valid. Please pass a valid API key.";
const PER_DAY =
  "Quota exceeded for metric: generativelanguage.googleapis.com/generate_content_free_tier_requests, limit: 20, model: gemini-4-hydrogen. Quota per day exceeded. Please retry in 50950s.";
const PREPAY =
  "Your prepayment credits are depleted. Please go to AI Studio at https://ai.studio/projects to manage your project and billing.";
const NO_FREE_TIER =
  "Quota exceeded for metric: generativelanguage.googleapis.com/generate_content_free_tier_input_token_count, limit: 0, model: gemini-4-neon";
const PER_MINUTE = (s: string) =>
  `Quota exceeded for metric: generate_content_free_tier_requests, limit: 15 per minute. Please retry in ${s}s.`;

describe("classifyGeminiError", () => {
  it.each([
    [
      "400 bad key with image",
      400,
      body(400, KEY_MSG),
      true,
      { code: "bad_key", retry: false },
    ],
    [
      "400 bad key",
      400,
      body(400, KEY_MSG),
      false,
      { code: "bad_key", retry: false },
    ],
    [
      "401",
      401,
      body(401, "x", "UNAUTHENTICATED"),
      false,
      { code: "bad_key", retry: false },
    ],
    [
      "403",
      403,
      body(403, "x", "PERMISSION_DENIED"),
      true,
      { code: "bad_key", retry: false },
    ],
    [
      "429 per day",
      429,
      body(429, PER_DAY, "RESOURCE_EXHAUSTED"),
      false,
      { code: "no_credit", retry: false },
    ],
    [
      "429 prepayment",
      429,
      body(429, PREPAY, "RESOURCE_EXHAUSTED"),
      false,
      { code: "no_credit", retry: false },
    ],
    [
      "402 prepayment (measured live)",
      402,
      body(402, PREPAY, "RESOURCE_EXHAUSTED"),
      false,
      { code: "no_credit", retry: false },
    ],
    [
      "429 no free tier",
      429,
      body(429, NO_FREE_TIER, "RESOURCE_EXHAUSTED"),
      false,
      { code: "no_credit", retry: false },
    ],
    [
      "429 per minute, capped",
      429,
      body(429, PER_MINUTE("11.95"), "RESOURCE_EXHAUSTED"),
      false,
      { code: "unavailable", retry: true, retryAfterMs: 10_000 },
    ],
    [
      "429 short hint",
      429,
      body(429, "Please retry in 2.5s.", "RESOURCE_EXHAUSTED"),
      false,
      { code: "unavailable", retry: true, retryAfterMs: 2500 },
    ],
    [
      "400 image unreadable",
      400,
      body(400, "Unable to process input image."),
      true,
      { code: "bad_image", retry: false },
    ],
    [
      "400 base64",
      400,
      body(400, "Failed to base64-decode"),
      true,
      { code: "bad_image", retry: false },
    ],
    [
      "400 image text without an image",
      400,
      body(400, "Unable to process input image."),
      false,
      { code: "unavailable", retry: false, retryable: false },
    ],
    [
      "400 unsupported thinking level",
      400,
      body(400, "thinking level is not supported"),
      false,
      { code: "unavailable", retry: false, retryable: false },
    ],
    [
      "503 overloaded",
      503,
      body(503, "The model is overloaded.", "UNAVAILABLE"),
      false,
      { code: "unavailable", retry: true },
    ],
    ["500", 500, "", false, { code: "unavailable", retry: true }],
    [
      "404",
      404,
      "",
      false,
      { code: "unavailable", retry: false, retryable: false },
    ],
  ] as const)(
    "classifies Gemini errors: %s",
    (_name, status, text, hasImage, want) => {
      expect(classifyGeminiError(status, text, hasImage)).toEqual(want);
    },
  );

  it("classifies a body that is not JSON by status", () => {
    expect(classifyGeminiError(503, "<html>", false)).toEqual({
      code: "unavailable",
      retry: true,
    });
    expect(classifyGeminiError(401, "<html>", false)).toEqual({
      code: "bad_key",
      retry: false,
    });
    expect(classifyGeminiError(400, "<html>", true)).toEqual({
      code: "unavailable",
      retry: false,
      retryable: false,
    });
  });
});
