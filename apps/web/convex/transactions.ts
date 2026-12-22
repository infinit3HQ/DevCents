import { mutation, query } from "./_generated/server";
import { v } from "convex/values";
import { normalizeCategory } from "@devcents/shared/categories";
import { assertEntryFields } from "./lib/validate";

export const get = query({
  args: {},
  handler: async (ctx) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) return [];

    return await ctx.db
      .query("transactions")
      .withIndex("by_user", (q) => q.eq("userId", identity.subject))
      .order("desc")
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

    await ctx.db.insert("transactions", {
      userId: identity.subject,
      ...args,
      category: normalizeCategory(args.category, args.type),
    });
  },
});

export const createMany = mutation({
  args: {
    transactions: v.array(
      v.object({
        amount: v.union(v.number(), v.string()),
        currency: v.optional(v.string()),
        rateToUSD: v.optional(v.number()),
        type: v.union(v.literal("income"), v.literal("expense")),
        category: v.string(),
        description: v.string(),
        date: v.number(),
        encrypted: v.optional(v.boolean()),
      }),
    ),
  },
  handler: async (ctx, args) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) throw new Error("Unauthorized");

    if (args.transactions.length > 100) {
      throw new Error("Maximum 100 transactions per batch");
    }

    for (const tx of args.transactions) {
      assertEntryFields(tx);
      await ctx.db.insert("transactions", {
        userId: identity.subject,
        ...tx,
        category: normalizeCategory(tx.category, tx.type),
      });
    }
  },
});

export const update = mutation({
  args: {
    id: v.id("transactions"),
    amount: v.optional(v.union(v.number(), v.string())),
    currency: v.optional(v.string()),
    rateToUSD: v.optional(v.number()),
    type: v.optional(v.union(v.literal("income"), v.literal("expense"))),
    category: v.optional(v.string()),
    description: v.optional(v.string()),
    date: v.optional(v.number()),
    encrypted: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) throw new Error("Unauthorized");

    const transaction = await ctx.db.get(args.id);
    if (!transaction) throw new Error("Not found");
    if (transaction.userId !== identity.subject)
      throw new Error("Unauthorized");

    const { id, ...fields } = args;
    assertEntryFields(fields);
    const nextType = fields.type ?? transaction.type;
    // A category is only valid for its type ("salary" isn't an expense), so
    // re-check it whenever either one changes.
    if (fields.category !== undefined || fields.type !== undefined)
      fields.category = normalizeCategory(fields.category ?? transaction.category, nextType);
    const patch = Object.fromEntries(
      Object.entries(fields).filter(([, v]) => v !== undefined),
    );
    if (Object.keys(patch).length > 0) await ctx.db.patch(id, patch);
  },
});

export const remove = mutation({
  args: {
    id: v.id("transactions"),
  },
  handler: async (ctx, args) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) throw new Error("Unauthorized");

    const transaction = await ctx.db.get(args.id);
    if (!transaction) throw new Error("Not found");
    if (transaction.userId !== identity.subject)
      throw new Error("Unauthorized");

    await ctx.db.delete(args.id);
  },
});

/** Re-categorizes several of the caller's transactions at once. */
export const setCategoryMany = mutation({
  args: {
    ids: v.array(v.id("transactions")),
    category: v.string(),
  },
  handler: async (ctx, args) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) throw new Error("Unauthorized");
    if (args.ids.length > 500) throw new Error("Maximum 500 transactions per batch");

    let updated = 0;
    for (const id of args.ids) {
      const tx = await ctx.db.get(id);
      if (!tx || tx.userId !== identity.subject) continue;
      const category = normalizeCategory(args.category, tx.type);
      if (tx.category === category) continue;
      await ctx.db.patch(id, { category });
      updated++;
    }
    return updated;
  },
});
