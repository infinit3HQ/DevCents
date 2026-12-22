/**
 * WebAuthn (passkey) helpers for biometric unlock.
 * Uses the platform authenticator (Touch ID, Face ID, Windows Hello).
 *
 * Security model:
 *  - Biometric auth just proves "you're the owner" — on success the app
 *    reloads the AES key from IndexedDB without asking for a passphrase.
 *  - The credential ID (a random public identifier) is stored in localStorage;
 *    no private key material ever touches JS.
 */

const RP_NAME = "DevCents";

/**
 * Signature algorithms offered to the authenticator, most preferred first
 * (COSE identifiers, IANA registry). The post-quantum ML-DSA entries come
 * first; an authenticator that doesn't support them falls through to the
 * classical ones, so nothing changes on devices without ML-DSA.
 */
export const PASSKEY_ALGORITHMS: readonly PublicKeyCredentialParameters[] = [
  { type: "public-key", alg: -49 }, // ML-DSA-65 (RFC 9964)
  { type: "public-key", alg: -48 }, // ML-DSA-44 (RFC 9964)
  { type: "public-key", alg: -7 }, // ES256
  { type: "public-key", alg: -257 }, // RS256
];

// authenticatorData layout: 32-byte RP ID hash, then one flags byte.
const FLAGS_OFFSET = 32;
const FLAG_USER_PRESENT = 0x01;
const FLAG_USER_VERIFIED = 0x04;

/**
 * True when the authenticator reports that it verified the user (biometric
 * or device PIN), not merely that someone touched it. Asking for
 * `userVerification: "required"` does not make the browser check this.
 */
export function wasUserVerified(authenticatorData: ArrayBuffer): boolean {
  const bytes = new Uint8Array(authenticatorData);
  if (bytes.length <= FLAGS_OFFSET) return false;
  const flags = bytes[FLAGS_OFFSET];
  return (flags & FLAG_USER_PRESENT) !== 0 && (flags & FLAG_USER_VERIFIED) !== 0;
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((byte, i) => byte === b[i]);
}

function rpId(): string {
  return typeof window !== "undefined" ? window.location.hostname : "localhost";
}

function storageKey(userId: string) {
  return `cs-bio-${userId}`;
}

// ─── Availability ────────────────────────────────────────────────

export function isWebAuthnSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.PublicKeyCredential !== "undefined"
  );
}

export async function isBiometricAvailable(): Promise<boolean> {
  if (!isWebAuthnSupported()) return false;
  try {
    return await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
  } catch {
    return false;
  }
}

// ─── Credential ID storage ───────────────────────────────────────

export function getCredentialId(userId: string): string | null {
  return localStorage.getItem(storageKey(userId));
}

function setCredentialId(userId: string, id: string) {
  localStorage.setItem(storageKey(userId), id);
}

export function clearCredentialId(userId: string) {
  localStorage.removeItem(storageKey(userId));
}

// ─── Registration ────────────────────────────────────────────────

/** Register a platform authenticator for this user. Returns the credential ID. */
export async function registerBiometric(
  userId: string,
  displayName: string,
): Promise<string> {
  const challenge = crypto.getRandomValues(new Uint8Array(32));
  const userIdBytes = new TextEncoder().encode(userId);

  const credential = (await navigator.credentials.create({
    publicKey: {
      challenge,
      rp: { id: rpId(), name: RP_NAME },
      user: { id: userIdBytes, name: displayName, displayName },
      pubKeyCredParams: [...PASSKEY_ALGORITHMS],
      authenticatorSelection: {
        authenticatorAttachment: "platform",
        userVerification: "required",
        residentKey: "preferred",
      },
      timeout: 60_000,
    },
  })) as PublicKeyCredential | null;

  if (!credential) throw new Error("biometric registration cancelled");

  const id = btoa(String.fromCharCode(...new Uint8Array(credential.rawId)));
  setCredentialId(userId, id);
  return id;
}

// ─── Authentication ──────────────────────────────────────────────

/** Prompt the platform authenticator. Returns true on success. */
export async function verifyBiometric(userId: string): Promise<boolean> {
  const stored = getCredentialId(userId);
  if (!stored) return false;

  const credId = Uint8Array.from(atob(stored), (c) => c.charCodeAt(0));
  const challenge = crypto.getRandomValues(new Uint8Array(32));

  try {
    const result = (await navigator.credentials.get({
      publicKey: {
        challenge,
        rpId: rpId(),
        userVerification: "required",
        allowCredentials: [
          { type: "public-key", id: credId, transports: ["internal"] },
        ],
        timeout: 60_000,
      },
    })) as PublicKeyCredential | null;
    if (!result || !sameBytes(new Uint8Array(result.rawId), credId)) return false;
    const response = result.response as AuthenticatorAssertionResponse;
    return wasUserVerified(response.authenticatorData);
  } catch {
    return false; // user cancelled or not available
  }
}
