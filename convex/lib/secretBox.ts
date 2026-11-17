import { isProductionDeployment, readEnv } from "./env";
import { appError } from "./errors";

/**
 * AES-GCM encryption for secrets held in the database (TOTP seeds, Stripe keys). The key comes from
 * MFA_ENCRYPTION_KEY (base64, 32 bytes); outside production a fixed derived key keeps development
 * working without configuration.
 */

export interface SealedSecret {
  ciphertext: string;
  iv: string;
}

async function encryptionKey(): Promise<CryptoKey> {
  const raw = readEnv("MFA_ENCRYPTION_KEY");
  let bytes: Uint8Array;
  if (raw) {
    bytes = Uint8Array.from(atob(raw), (c) => c.charCodeAt(0));
    if (bytes.length !== 32) throw appError("CONFIGURATION", "MFA_ENCRYPTION_KEY must be 32 bytes, base64 encoded.");
  } else {
    if (isProductionDeployment()) throw appError("CONFIGURATION", "MFA_ENCRYPTION_KEY is not configured.");
    bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode("legacy-builders-dev-only-mfa-key")));
  }
  return await crypto.subtle.importKey("raw", bytes as BufferSource, "AES-GCM", false, ["encrypt", "decrypt"]);
}

const toB64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const fromB64 = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

export async function seal(plaintext: string): Promise<SealedSecret> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await encryptionKey(), new TextEncoder().encode(plaintext));
  return { ciphertext: toB64(new Uint8Array(cipher)), iv: toB64(iv) };
}

export async function unseal(sealed: SealedSecret): Promise<string> {
  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: fromB64(sealed.iv) as BufferSource },
    await encryptionKey(),
    fromB64(sealed.ciphertext) as BufferSource,
  );
  return new TextDecoder().decode(plain);
}
