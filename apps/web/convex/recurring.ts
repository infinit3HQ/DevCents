import { mutation, query } from "./_generated/server";
import { v } from "convex/values";
import { normalizeCategory } from "@devcents/shared/categories";
import { assertEntryFields } from "./lib/validate";

const HALF_DAY_MS = 12 * 60 * 60 * 1000;

export const get = query({
  args: {},
  handler: async (ctx) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) return [];

    return await ctx.db
      .query("recurring")
      .withIndex("by_user_startDate", (q) => q.eq("userId", identity.subject))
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
    startDate: v.number(),
    cadence: v.union(
      v.literal("weekly"),
      v.literal("biweekly"),
      v.literal("monthly"),
      v.literal("yearly"),
    ),
    encrypted: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) throw new Error("Unauthorized");
    assertEntryFields(args);

    await ctx.db.insert("recurring", {
      userId: identity.subject,
      active: true,
      ...args,
      category: normalizeCategory(args.category, args.type),
    });
  },
});

export const remove = mutation({
  args: {
    id: v.id("recurring"),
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

export const update = mutation({
  args: {
    id: v.id("recurring"),
    type: v.optional(v.union(v.literal("income"), v.literal("expense"))),
    amount: v.optional(v.union(v.number(), v.string())),
    currency: v.optional(v.string()),
    rateToUSD: v.optional(v.number()),
    category: v.optional(v.string()),
    description: v.optional(v.string()),
    startDate: v.optional(v.number()),
    cadence: v.optional(
      v.union(
        v.literal("weekly"),
        v.literal("biweekly"),
        v.literal("monthly"),
        v.literal("yearly"),
      ),
    ),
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

export const toggleActive = mutation({
  args: {
    id: v.id("recurring"),
    active: v.boolean(),
  },
  handler: async (ctx, args) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) throw new Error("Unauthorized");

    const item = await ctx.db.get(args.id);
    if (!item) throw new Error("Not found");
    if (item.userId !== identity.subject) throw new Error("Unauthorized");

    await ctx.db.patch(args.id, { active: args.active });
  },
});

export const postOccurrenceToLedger = mutation({
  args: {
    id: v.id("recurring"),
    date: v.number(),
    rateToUSD: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) throw new Error("Unauthorized");

    const item = await ctx.db.get(args.id);
    if (!item) throw new Error("Not found");
    if (item.userId !== identity.subject) throw new Error("Unauthorized");

    // Check if this occurrence was already posted to prevent duplicates.
    const existing = await ctx.db
      .query("postedRecurringOccurrences")
      // Same occurrence = same day. Noon-pinned dates shift by hours when the
      // user changes time zone; occurrences are >= 7 days apart, so a ±12h
      // window can't collide with a neighbouring one.
      .withIndex("by_recurring_date", (q) =>
        q
          .eq("recurringId", args.id)
          .gte("date", args.date - HALF_DAY_MS)
          .lt("date", args.date + HALF_DAY_MS),
      )
      .first();
    if (existing) return;

    // Prefer the rate the client resolved for THIS occurrence's date.
    // Each occurrence locks at its own date, not at the recurring item's
    // start date — that's the whole point of a per-occurrence locked rate.
    // Fall back to item.rateToUSD only as legacy compatibility.
    const rateToUSD = args.rateToUSD ?? item.rateToUSD;

    await ctx.db.insert("transactions", {
      userId: identity.subject,
      amount: item.amount,
      currency: item.currency,
      rateToUSD,
      type: item.type,
      category: normalizeCategory(item.category, item.type),
      description: item.description,
      date: args.date,
      encrypted: item.encrypted,
    });

    await ctx.db.insert("postedRecurringOccurrences", {
      userId: identity.subject,
      recurringId: args.id,
      date: args.date,
    });
  },
});


export const getPostedOccurrences = query({
  args: {},
  handler: async (ctx) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) return [];

    return await ctx.db
      .query("postedRecurringOccurrences")
      .withIndex("by_user", (q) => q.eq("userId", identity.subject))
      .collect();
  },
});
