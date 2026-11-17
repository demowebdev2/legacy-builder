import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { api, internal } from "../../convex/_generated/api";
import { as, expectAppError, seedWorld, setupTest, teardownTest, type TestConvex } from "./fixtures";

// Deliberately too short to look like a real key to a secret scanner, but valid to our own check.
const LIVE_SECRET = "sk_live_NOTAREALKEY";
const LIVE_PUBLISHABLE = "pk_live_NOTAREALKEY";
const WEBHOOK = "whsec_NOTAREALKEY";

describe("admin-managed Stripe credentials", () => {
  let t: TestConvex;
  let admin: Awaited<ReturnType<typeof as>>;

  beforeEach(async () => {
    t = setupTest();
    const world = await seedWorld(t);
    admin = await as(t, world.admin);
  });
  afterEach(teardownTest);

  const save = (overrides: Partial<{ secretKey: string; publishableKey: string; webhookSecret?: string; enabled: boolean }> = {}) =>
    admin.mutation(api.payments.saveStripeCredentials, {
      secretKey: LIVE_SECRET,
      publishableKey: LIVE_PUBLISHABLE,
      webhookSecret: WEBHOOK,
      enabled: true,
      ...overrides,
    });

  it("switches payments to Stripe and hands the secret back only to the server", async () => {
    await save();

    // What the browser may see: the publishable key and nothing else.
    const config = await t.query(api.payments.config, {});
    expect(config.mode).toBe("stripe");
    expect(config.publishableKey).toBe(LIVE_PUBLISHABLE);

    // What the server reads for API calls — decrypted from the stored ciphertext.
    const secrets = await t.query(internal.payments.stripeSecrets, {});
    expect(secrets.secretKey).toBe(LIVE_SECRET);
    expect(secrets.webhookSecret).toBe(WEBHOOK);

    // The row itself must not hold the key in the clear.
    const stored = await t.run(async (ctx) => await ctx.db.query("stripeCredentials").first());
    expect(stored?.secretCiphertext).not.toContain("sk_live");
    expect(stored?.secretHint).toBe("sk_live…LKEY");

    // Admin sees status, never the secret.
    const status = await admin.query(api.payments.stripeCredentialStatus, {});
    expect(status).toMatchObject({ enabled: true, livemode: true, webhookConfigured: true });
    expect(JSON.stringify(status)).not.toContain(LIVE_SECRET);
  });

  it("falls back to bypass mode when the saved keys are disabled", async () => {
    await save();
    await admin.mutation(api.payments.setStripeEnabled, { enabled: false });

    const config = await t.query(api.payments.config, {});
    expect(config.mode).toBe("mock");
    expect(config.publishableKey).toBeNull();
    // Disabling must not discard the keys — re-enabling brings them straight back.
    await admin.mutation(api.payments.setStripeEnabled, { enabled: true });
    expect((await t.query(api.payments.config, {})).mode).toBe("stripe");
  });

  it("refuses keys from mismatched Stripe modes", async () => {
    await expectAppError(save({ publishableKey: "pk_test_NOTAREALKEY" }), "INVALID", /different Stripe modes/);
  });

  it("refuses malformed keys", async () => {
    await expectAppError(save({ secretKey: "not-a-key" }), "INVALID", /secret key/);
    await expectAppError(save({ publishableKey: LIVE_SECRET }), "INVALID", /publishable key/);
    await expectAppError(save({ webhookSecret: "nope" }), "INVALID", /signing secret/);
  });

  it("refuses to go live without a webhook secret, but allows saving the keys", async () => {
    await expectAppError(save({ webhookSecret: undefined }), "INVALID", /webhook signing secret is required/);

    await save({ webhookSecret: undefined, enabled: false });
    expect((await t.query(api.payments.config, {})).mode).toBe("mock");
    await expectAppError(admin.mutation(api.payments.setStripeEnabled, { enabled: true }), "INVALID", /webhook signing secret/);
  });

  it("is refused for non-staff and for staff without settings.manage", async () => {
    await expectAppError(
      t.mutation(api.payments.saveStripeCredentials, { secretKey: LIVE_SECRET, publishableKey: LIVE_PUBLISHABLE, webhookSecret: WEBHOOK, enabled: true }),
      "UNAUTHENTICATED",
    );

    const world = await seedWorld(t);
    const contentEditor = await as(t, world.content);
    await expectAppError(
      contentEditor.mutation(api.payments.saveStripeCredentials, {
        secretKey: LIVE_SECRET,
        publishableKey: LIVE_PUBLISHABLE,
        webhookSecret: WEBHOOK,
        enabled: true,
      }),
      "FORBIDDEN",
    );
  });
});
