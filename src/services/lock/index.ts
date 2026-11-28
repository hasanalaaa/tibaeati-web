/**
 * App screen lock (D14). WebAuthn platform authenticator (Face ID / Touch ID / Windows Hello) with
 * a 6-digit PIN fallback. This is a UI lock only: IndexedDB is not encrypted, and the settings
 * screen says so. Nothing leaves the device; the assertion is not verified by a server.
 */

const toB64 = (bytes: Uint8Array): string => btoa(String.fromCharCode(...bytes));
const fromB64 = (text: string): Uint8Array<ArrayBuffer> =>
  Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
const random = (n: number): Uint8Array<ArrayBuffer> => crypto.getRandomValues(new Uint8Array(n));

/** Whether a user-verifying platform authenticator exists (needs a secure context). */
export async function deviceAuthAvailable(): Promise<boolean> {
  if (typeof PublicKeyCredential === 'undefined' || !window.isSecureContext) return false;
  return PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable().catch(() => false);
}

/** Registers a local credential with user verification; returns its id (base64). Throws on cancel. */
export async function registerDeviceCredential(appName: string): Promise<string> {
  const credential = await navigator.credentials.create({
    publicKey: {
      challenge: random(32),
      rp: { name: appName },
      user: { id: random(16), name: appName, displayName: appName },
      pubKeyCredParams: [
        { type: 'public-key', alg: -7 },
        { type: 'public-key', alg: -257 },
      ],
      authenticatorSelection: {
        authenticatorAttachment: 'platform',
        userVerification: 'required',
        residentKey: 'discouraged',
      },
      attestation: 'none',
      timeout: 60_000,
    },
  });
  if (!(credential instanceof PublicKeyCredential)) throw new Error('No credential created');
  return toB64(new Uint8Array(credential.rawId));
}

/** Prompts for the registered credential with user verification. Resolves only on success. */
export async function verifyDeviceCredential(credentialId: string): Promise<void> {
  const assertion = await navigator.credentials.get({
    publicKey: {
      challenge: random(32),
      allowCredentials: [{ type: 'public-key', id: fromB64(credentialId) }],
      userVerification: 'required',
      timeout: 60_000,
    },
  });
  if (!(assertion instanceof PublicKeyCredential)) throw new Error('Not verified');
}

export const PIN_PATTERN = /^\d{6}$/;
const PBKDF2_ITERATIONS = 210_000;

async function derive(pin: string, salt: Uint8Array<ArrayBuffer>): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, [
    'deriveBits',
  ]);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations: PBKDF2_ITERATIONS },
    key,
    256,
  );
  return toB64(new Uint8Array(bits));
}

/** PBKDF2-SHA256 (210k iterations, 16-byte random salt) of a 6-digit PIN. */
export async function hashPin(pin: string): Promise<{ hash: string; salt: string }> {
  if (!PIN_PATTERN.test(pin)) throw new Error('PIN must be 6 digits');
  const salt = random(16);
  return { hash: await derive(pin, salt), salt: toB64(salt) };
}

export async function verifyPin(pin: string, hash: string, salt: string): Promise<boolean> {
  if (!PIN_PATTERN.test(pin)) return false;
  return (await derive(pin, fromB64(salt))) === hash;
}
