import { mutation, query } from "./_generated/server";
import { v } from "convex/values";
import { normalizeCategory } from "@devcents/shared/categories";
import { assertEntryFields } from "./lib/validate";
import { Id } from "./_generated/dataModel";

export const get = query({
  args: {},
  handler: async (ctx) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) return [];

    return await ctx.db
      .query("planned")
      .withIndex("by_user_date", (q) => q.eq("userId", identity.subject))
      .order("asc")
      .collect();
  },
});

export const create = mutation({
  args: {
    amount: v.union(v.number(), v.string()),
    currency: v.optional(v.string()),
    rateToUSD: v.optional(v.number()),
    type: v.union(v.literal("income"), v.literal("expense")),
    category: v.string(),
    description: v.string(),
    date: v.number(),
    encrypted: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) throw new Error("Unauthorized");
    assertEntryFields(args);

    await ctx.db.insert("planned", {
      userId: identity.subject,
      status: "planned",
      ...args,
      category: normalizeCategory(args.category, args.type),
    });
  },
});

export const update = mutation({
  args: {
    id: v.id("planned"),
    type: v.optional(v.union(v.literal("income"), v.literal("expense"))),
    amount: v.optional(v.union(v.number(), v.string())),
    currency: v.optional(v.string()),
    rateToUSD: v.optional(v.number()),
    category: v.optional(v.string()),
    description: v.optional(v.string()),
    date: v.optional(v.number()),
    encrypted: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) throw new Error("Unauthorized");

    const item = await ctx.db.get(args.id);
    if (!item) throw new Error("Not found");
    if (item.userId !== identity.subject) throw new Error("Unauthorized");

    const { id, ...fields } = args;
    assertEntryFields(fields);
    const nextType = fields.type ?? item.type;
    if (fields.category !== undefined || fields.type !== undefined)
      fields.category = normalizeCategory(fields.category ?? item.category, nextType);
    const patch = Object.fromEntries(
      Object.entries(fields).filter(([, v]) => v !== undefined),
    );
    if (Object.keys(patch).length > 0) await ctx.db.patch(id, patch);
  },
});

export const remove = mutation({
  args: {
    id: v.id("planned"),
  },
  handler: async (ctx, args) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) throw new Error("Unauthorized");

    const item = await ctx.db.get(args.id);
    if (!item) throw new Error("Not found");
    if (item.userId !== identity.subject) throw new Error("Unauthorized");

    await ctx.db.delete(args.id);
  },
});

export const setStatus = mutation({
  args: {
    id: v.id("planned"),
    status: v.union(
      v.literal("planned"),
      v.literal("posted"),
      v.literal("skipped"),
    ),
  },
  handler: async (ctx, args) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) throw new Error("Unauthorized");

    const item = await ctx.db.get(args.id);
    if (!item) throw new Error("Not found");
    if (item.userId !== identity.subject) throw new Error("Unauthorized");

    await ctx.db.patch(args.id, { status: args.status });
  },
});

export const postToLedger = mutation({
  args: {
    id: v.id("planned"),
    rateToUSD: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) throw new Error("Unauthorized");

    const item = await ctx.db.get(args.id);
    if (!item) throw new Error("Not found");
    if (item.userId !== identity.subject) throw new Error("Unauthorized");
    if (item.status === "posted") return;

    // Prefer the rate the client just resolved for `item.date`. Fall back to
    // whatever was stamped on the planned template (legacy data path).
    const rateToUSD = args.rateToUSD ?? item.rateToUSD;

    const transactionId = (await ctx.db.insert("transactions", {
      userId: identity.subject,
      amount: item.amount,
      currency: item.currency,
      rateToUSD,
      type: item.type,
      category: normalizeCategory(item.category, item.type),
      description: item.description,
      date: item.date,
      encrypted: item.encrypted,
    })) as Id<"transactions">;

    await ctx.db.patch(args.id, {
      status: "posted",
      postedTransactionId: transactionId,
    });
  },
});

