import { DomainError } from '@/domain/errors';

/**
 * DATA-1 (plan §5.19): a passphrase-encrypted backup. The plain ZIP is cut into chunks, each sealed
 * with AES-GCM-256 under a PBKDF2-SHA256 key. Every chunk's nonce and AAD carry its index, and the
 * AAD also carries the whole header and a final flag, so reordered, dropped, truncated or
 * header-edited files fail to open instead of restoring something else.
 *
 * Layout: header (magic ‖ version ‖ iterations u32 ‖ salt 16 ‖ nonce prefix 8 ‖ chunk bytes u32),
 * then the sealed chunks. Every chunk but the last holds exactly `chunk bytes`; the last always holds
 * fewer (possibly none), which is how a reader tells it is the last.
 */
const MAGIC = new TextEncoder().encode('TIBAEATI-ENC');
const FORMAT_VERSION = 1;
const SALT_BYTES = 16;
const PREFIX_BYTES = 8;
const TAG_BYTES = 16;
const HEADER_BYTES = MAGIC.length + 1 + 4 + SALT_BYTES + PREFIX_BYTES + 4;
const AT = {
  version: MAGIC.length,
  iterations: MAGIC.length + 1,
  salt: MAGIC.length + 5,
  prefix: MAGIC.length + 5 + SALT_BYTES,
  chunk: MAGIC.length + 5 + SALT_BYTES + PREFIX_BYTES,
};

export const KDF_ITERATIONS = 600_000;
/** A file cannot make the device spin for minutes: read-side cap on the stored iteration count. */
const MAX_KDF_ITERATIONS = 2_000_000;
export const ENC_CHUNK_BYTES = 4 * 1_024 * 1_024;
const MIN_CHUNK_BYTES = 1_024;
const MAX_CHUNK_BYTES = 16 * 1_024 * 1_024;

const invalid = (): DomainError => new DomainError({ code: 'invalidBackup' });

export async function isEncryptedBackup(file: Blob): Promise<boolean> {
  const head = new Uint8Array(await file.slice(0, MAGIC.length).arrayBuffer());
  return head.length === MAGIC.length && head.every((byte, i) => byte === MAGIC[i]);
}

async function deriveKey(passphrase: string, salt: Uint8Array, iterations: number) {
  const material = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(passphrase.normalize('NFC')),
    'PBKDF2',
    false,
    ['deriveKey'],
  );
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt: salt as Uint8Array<ArrayBuffer>, iterations },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

function chunkParams(header: Uint8Array, index: number, final: boolean): AesGcmParams {
  const iv = new Uint8Array(12);
  iv.set(header.subarray(AT.prefix, AT.prefix + PREFIX_BYTES));
  new DataView(iv.buffer).setUint32(PREFIX_BYTES, index);
  const aad = new Uint8Array(header.length + 5);
  aad.set(header);
  new DataView(aad.buffer).setUint32(header.length, index);
  aad[header.length + 4] = final ? 1 : 0;
  return { name: 'AES-GCM', iv, additionalData: aad };
}

/** Seals `plain` chunk by chunk into a Blob of parts; the plaintext is never one buffer. */
export async function encryptBackup(
  plain: Blob,
  passphrase: string,
  chunkBytes = ENC_CHUNK_BYTES,
): Promise<Blob> {
  if (passphrase.length === 0) throw new DomainError({ code: 'passphraseRequired' });
  const header = new Uint8Array(HEADER_BYTES);
  const view = new DataView(header.buffer);
  header.set(MAGIC);
  header[AT.version] = FORMAT_VERSION;
  view.setUint32(AT.iterations, KDF_ITERATIONS);
  header.set(crypto.getRandomValues(new Uint8Array(SALT_BYTES)), AT.salt);
  header.set(crypto.getRandomValues(new Uint8Array(PREFIX_BYTES)), AT.prefix);
  view.setUint32(AT.chunk, chunkBytes);
  const key = await deriveKey(
    passphrase,
    header.subarray(AT.salt, AT.salt + SALT_BYTES),
    KDF_ITERATIONS,
  );
  const parts: BlobPart[] = [header];
  const count = Math.floor(plain.size / chunkBytes) + 1;
  for (let i = 0; i < count; i += 1) {
    const bytes = await plain.slice(i * chunkBytes, (i + 1) * chunkBytes).arrayBuffer();
    parts.push(await crypto.subtle.encrypt(chunkParams(header, i, i === count - 1), key, bytes));
  }
  return new Blob(parts, { type: 'application/octet-stream' });
}

/**
 * Checks the header and the passphrase (by opening the first chunk), then returns a source that
 * streams the plain ZIP, authenticating each chunk before handing it on. It can be opened again.
 */
export async function unlockBackup(
  file: Blob,
  passphrase: string,
): Promise<() => ReadableStream<Uint8Array>> {
  if (passphrase.length === 0) throw new DomainError({ code: 'passphraseRequired' });
  const header = new Uint8Array(await file.slice(0, HEADER_BYTES).arrayBuffer());
  if (header.length < HEADER_BYTES || !(await isEncryptedBackup(file))) throw invalid();
  const version = header[AT.version] ?? 0;
  if (version > FORMAT_VERSION) throw new DomainError({ code: 'newerVersion' });
  const view = new DataView(header.buffer);
  const iterations = view.getUint32(AT.iterations);
  const chunkBytes = view.getUint32(AT.chunk);
  if (
    version !== FORMAT_VERSION ||
    iterations < 1 ||
    iterations > MAX_KDF_ITERATIONS ||
    chunkBytes < MIN_CHUNK_BYTES ||
    chunkBytes > MAX_CHUNK_BYTES
  ) {
    throw invalid();
  }
  const key = await deriveKey(
    passphrase,
    header.subarray(AT.salt, AT.salt + SALT_BYTES),
    iterations,
  );
  const sealed = chunkBytes + TAG_BYTES;

  async function open(index: number): Promise<{ plain: Uint8Array; final: boolean }> {
    const start = HEADER_BYTES + index * sealed;
    const end = Math.min(start + sealed, file.size);
    // Fewer bytes than a tag: the file stops before its last chunk.
    if (end - start < TAG_BYTES) throw invalid();
    const final = end - start < sealed;
    const bytes = await file.slice(start, end).arrayBuffer();
    try {
      const plain = await crypto.subtle.decrypt(chunkParams(header, index, final), key, bytes);
      return { plain: new Uint8Array(plain), final };
    } catch {
      throw invalid();
    }
  }

  try {
    await open(0);
  } catch {
    // GCM cannot tell a wrong passphrase from a damaged first chunk; the message says both.
    throw new DomainError({ code: 'wrongPassphrase' });
  }

  return () => {
    let index = 0;
    return new ReadableStream<Uint8Array>({
      async pull(controller) {
        const { plain, final } = await open(index);
        index += 1;
        controller.enqueue(plain);
        if (final) controller.close();
      },
    });
  };
}
