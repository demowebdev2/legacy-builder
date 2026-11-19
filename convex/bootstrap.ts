import { createAccount } from "@convex-dev/auth/server";
import { v } from "convex/values";
import { PASSWORD_MIN_LENGTH } from "../src/domain/constants";
import { normalizeEmail } from "../src/domain/normalize";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { internalAction, internalQuery } from "./_generated/server";
import { staffRoleV } from "./lib/validators";

export const adminExists = internalQuery({
  args: {},
  handler: async (ctx) =>
    !!(await ctx.db
      .query("users")
      .withIndex("by_role", (q) => q.eq("role", "ADMIN"))
      .first()),
});

/**
 * Creates the FIRST administrator login from the CLI. Internal (not callable from the internet) and
 * refuses once any admin exists — further staff are invited from Admin → Users & roles.
 *
 *   npx convex run --prod bootstrap:createFirstAdmin '{"email":"owner@example.com","password":"…","firstName":"…","lastName":"…"}'
 */
export const createFirstAdmin = internalAction({
  args: { email: v.string(), password: v.string(), firstName: v.string(), lastName: v.string() },
  handler: async (ctx, args): Promise<{ userId: Id<"users"> }> => {
    if (await ctx.runQuery(internal.bootstrap.adminExists, {})) {
      throw new Error("An admin already exists. Invite further staff from Admin → Users & roles.");
    }
    const email = normalizeEmail(args.email);
    if (!email) throw new Error("Invalid email.");
    if (args.password.length < PASSWORD_MIN_LENGTH) throw new Error(`Password must be at least ${PASSWORD_MIN_LENGTH} characters.`);
    const { user } = await createAccount(ctx, { provider: "password", account: { id: email, secret: args.password }, profile: { email } });
    const userId = user._id as Id<"users">;
    await ctx.runMutation(internal.users.bootstrapAdmin, { email, firstName: args.firstName, lastName: args.lastName });
    return { userId };
  },
});

/**
 * Creates a further staff login from the CLI, for when email invitations are not yet deliverable.
 * Internal (not callable from the internet) and requires a deploy key to run. Normally staff are
 * invited from Admin → Users & roles instead, which does not need a password to be chosen for them.
 *
 *   npx convex run bootstrap:createStaff '{"email":"…","password":"…","firstName":"…","lastName":"…","role":"ADMIN"}'
 */
export const createStaff = internalAction({
  args: {
    email: v.string(),
    password: v.string(),
    firstName: v.string(),
    lastName: v.string(),
    role: v.optional(staffRoleV),
  },
  handler: async (ctx, args): Promise<{ userId: Id<"users">; email: string; role: string }> => {
    const email = normalizeEmail(args.email);
    if (!email) throw new Error("Invalid email.");
    if (args.password.length < PASSWORD_MIN_LENGTH) throw new Error(`Password must be at least ${PASSWORD_MIN_LENGTH} characters.`);
    if (await ctx.runQuery(internal.bootstrap.userExists, { email })) {
      throw new Error(`${email} already has a login. Change their role in Admin → Users & roles instead.`);
    }
    const role = args.role ?? "ADMIN";
    const { user } = await createAccount(ctx, { provider: "password", account: { id: email, secret: args.password }, profile: { email } });
    await ctx.runMutation(internal.users.setStaffRoleFromCli, { email, role, firstName: args.firstName, lastName: args.lastName });
    return { userId: user._id as Id<"users">, email, role };
  },
});

export const userExists = internalQuery({
  args: { email: v.string() },
  handler: async (ctx, { email }) =>
    !!(await ctx.db
      .query("users")
      .withIndex("email", (q) => q.eq("email", email))
      .unique()),
});
