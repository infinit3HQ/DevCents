import { describe, it, expect } from "vitest";
import { readLimitedText } from "./oauthServer";
import { PASSKEY_ALGORITHMS, wasUserVerified } from "./webauthn";
import {
  MAX_DESCRIPTION_BYTES,
  MAX_ENTRY_TEXT,
  assertBudgetLimit,
  assertEntryFields,
  descriptionFits,
} from "../../convex/lib/validate";
import { deriveKey, encrypt, generateSalt } from "@devcents/shared";

function chunkedRequest(chunks: string[], headers: Record<string, string> = {}): Request {
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
  return new Request("http://localhost/mcp", {
    method: "POST",
    body,
    headers,
    // Node requires this for streamed request bodies.
    duplex: "half",
  } as RequestInit);
}

describe("readLimitedText", () => {
  it("returns the body when it fits", async () => {
    expect(await readLimitedText(chunkedRequest(['{"a":', "1}"]), 64)).toBe('{"a":1}');
  });

  it("keeps multi-byte characters intact across chunk boundaries", async () => {
    const bytes = new TextEncoder().encode("é");
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(bytes.slice(0, 1));
        controller.enqueue(bytes.slice(1));
        controller.close();
      },
    });
    const request = new Request("http://localhost/mcp", { method: "POST", body, duplex: "half" } as RequestInit);
    expect(await readLimitedText(request, 64)).toBe("é");
  });

  it("rejects an oversized body that declares no length", async () => {
    const request = chunkedRequest(["x".repeat(40), "x".repeat(40)]);
    expect(await readLimitedText(request, 64)).toBeNull();
  });

  it("rejects on the declared length without reading", async () => {
    const request = chunkedRequest(["{}"], { "content-length": "9999" });
    expect(await readLimitedText(request, 64)).toBeNull();
  });

  it("treats a missing body as empty", async () => {
    expect(await readLimitedText(new Request("http://localhost/mcp", { method: "POST" }), 64)).toBe("");
  });
});

describe("passkey settings", () => {
  it("prefers post-quantum signatures and keeps classical fallbacks", () => {
    expect(PASSKEY_ALGORITHMS.map((p) => p.alg)).toEqual([-49, -48, -7, -257]);
  });

  const authData = (flags: number) => {
    const bytes = new Uint8Array(37);
    bytes[32] = flags;
    return bytes.buffer;
  };

  it("accepts an assertion only when the user was verified", () => {
    expect(wasUserVerified(authData(0x05))).toBe(true);
    expect(wasUserVerified(authData(0x01))).toBe(false); // touched, not verified
    expect(wasUserVerified(authData(0x04))).toBe(false);
    expect(wasUserVerified(new Uint8Array(10).buffer)).toBe(false);
  });
});

describe("entry field limits", () => {
  it("accepts ordinary and encrypted entries", () => {
    expect(() =>
      assertEntryFields({ amount: 12.5, description: "Coffee", category: "food", currency: "USD", rateToUSD: 1, date: Date.now() }),
    ).not.toThrow();
    expect(() => assertEntryFields({ amount: "a".repeat(200), description: "b".repeat(MAX_ENTRY_TEXT) })).not.toThrow();
    expect(() => assertEntryFields({})).not.toThrow();
    expect(() => assertEntryFields({ rateToUSD: 0 })).not.toThrow();
  });

  it.each([
    ["an oversized description", { description: "x".repeat(MAX_ENTRY_TEXT + 1) }],
    ["an oversized amount", { amount: "x".repeat(MAX_ENTRY_TEXT + 1) }],
    ["an oversized category", { category: "x".repeat(101) }],
    ["an oversized currency", { currency: "x".repeat(11) }],
    ["a non-finite amount", { amount: Number.POSITIVE_INFINITY }],
    ["a NaN amount", { amount: Number.NaN }],
    ["a negative rate", { rateToUSD: -1 }],
    ["a NaN rate", { rateToUSD: Number.NaN }],
    ["a NaN date", { date: Number.NaN }],
    ["an out-of-range date", { startDate: 9e15 }],
  ])("rejects %s", (_name, fields) => {
    expect(() => assertEntryFields(fields)).toThrow();
  });

  it("accepts on the client exactly what the server accepts once encrypted", async () => {
    const key = await deriveKey("correct horse battery staple", await generateSalt());
    const longest = "x".repeat(MAX_DESCRIPTION_BYTES);
    expect(descriptionFits(longest)).toBe(true);
    expect(() => assertEntryFields({ description: longest })).not.toThrow();
    const ciphertext = await encrypt(longest, key);
    expect(ciphertext.length).toBeLessThanOrEqual(MAX_ENTRY_TEXT);
    expect(() => assertEntryFields({ description: ciphertext })).not.toThrow();
  });

  it("counts bytes, not characters, for the description limit", () => {
    expect(descriptionFits("x".repeat(MAX_DESCRIPTION_BYTES + 1))).toBe(false);
    // Three bytes each in UTF-8.
    expect(descriptionFits("ක".repeat(MAX_DESCRIPTION_BYTES / 2))).toBe(false);
    expect(descriptionFits("ක".repeat(1_000))).toBe(true);
  });

  it("checks budget limits", () => {
    expect(() => assertBudgetLimit(250, "USD")).not.toThrow();
    expect(() => assertBudgetLimit("ciphertext", "USD")).not.toThrow();
    expect(() => assertBudgetLimit(0, "USD")).toThrow();
    expect(() => assertBudgetLimit(Number.NaN, "USD")).toThrow();
    expect(() => assertBudgetLimit(Number.POSITIVE_INFINITY, "USD")).toThrow();
    expect(() => assertBudgetLimit("x".repeat(MAX_ENTRY_TEXT + 1), "USD")).toThrow();
  });
});
