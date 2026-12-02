import crypto from 'crypto';
import { signData, verifySignature } from './crypto';

export type PlatformEventJson =
  | null
  | boolean
  | number
  | string
  | PlatformEventJson[]
  | { [key: string]: PlatformEventJson };

const MAX_DEPTH = 32;
const MAX_KEY_LENGTH = 128;
const SAFE_INTEGER = Number.MAX_SAFE_INTEGER;

function encodeString(value: string): string {
  // Python's json.dumps(..., ensure_ascii=True) rejects lone surrogates and
  // escapes non-ASCII code points using lowercase UTF-16 \uXXXX sequences.
  for (let i = 0; i < value.length; i += 1) {
    const unit = value.charCodeAt(i);
    if (unit >= 0xd800 && unit <= 0xdbff) {
      const next = value.charCodeAt(i + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) {
        throw new TypeError('JSON strings must not contain unpaired surrogates');
      }
      i += 1;
    } else if (unit >= 0xdc00 && unit <= 0xdfff) {
      throw new TypeError('JSON strings must not contain unpaired surrogates');
    }
  }

  const json = JSON.stringify(value);
  if (typeof json !== 'string') throw new TypeError('string could not be encoded');
  let ascii = '';
  for (let i = 0; i < json.length; i += 1) {
    const unit = json.charCodeAt(i);
    if (unit <= 0x7e) {
      ascii += json[i];
    } else if (unit >= 0xd800 && unit <= 0xdbff) {
      const low = json.charCodeAt(i + 1);
      ascii += `\\u${unit.toString(16).padStart(4, '0')}\\u${low.toString(16).padStart(4, '0')}`;
      i += 1;
    } else {
      ascii += `\\u${unit.toString(16).padStart(4, '0')}`;
    }
  }
  return ascii;
}

function encodeValue(value: unknown, depth: number): string {
  if (depth > MAX_DEPTH) throw new TypeError('JSON nesting exceeds the depth limit');
  if (value === null) return 'null';
  if (typeof value === 'string') return encodeString(value);
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value)) {
      throw new TypeError('platform event numbers must be safe integers; encode decimal measurements as strings');
    }
    return String(value);
  }
  if (Array.isArray(value)) {
    const parts: string[] = [];
    for (let i = 0; i < value.length; i += 1) {
      if (!Object.prototype.hasOwnProperty.call(value, i)) {
        throw new TypeError('JSON arrays must not contain holes');
      }
      parts.push(encodeValue(value[i], depth + 1));
    }
    const ownKeys = Reflect.ownKeys(value).filter((key) => key !== 'length');
    if (ownKeys.some((key) => typeof key !== 'string' || !/^\\d+$/.test(key))) {
      throw new TypeError('JSON arrays cannot have named properties or symbols');
    }
    return `[${parts.join(',')}]`;
  }
  if (typeof value === 'object') {
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) {
      throw new TypeError('JSON objects must be plain objects');
    }
    const keys = Reflect.ownKeys(value);
    if (keys.some((key) => typeof key !== 'string')) {
      throw new TypeError('JSON object keys must be strings');
    }
    const stringKeys = keys as string[];
    for (const key of stringKeys) {
      if (
        key.length === 0
        || key.length > MAX_KEY_LENGTH
        || /[^\\x20-\\x7e]/.test(key)
      ) {
        throw new TypeError('JSON object keys must be printable ASCII');
      }
    }
    stringKeys.sort();
    const members: string[] = [];
    for (const key of stringKeys) {
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (!descriptor || !descriptor.enumerable || !('value' in descriptor)) {
        throw new TypeError('JSON objects must contain enumerable data properties only');
      }
      members.push(`${encodeString(key)}:${encodeValue(descriptor.value, depth + 1)}`);
    }
    return `{${members.join(',')}}`;
  }
  throw new TypeError('value is not a JSON type');
}

/**
 * Canonical JSON used by Crow OS Ed25519 platform events.
 *
 * Contract: sorted printable-ASCII object keys, compact separators, ASCII
 * escaping of every non-ASCII code point, and safe integers only. This
 * mirrors crow_os.signers.canon byte-for-byte. Decimal measurements belong
 * in canonical decimal strings with explicit units or scale.
 */
export function canonicalPlatformEventJson(value: unknown): string {
  return encodeValue(value, 0);
}

export function signPlatformEventBody(body: unknown, privateKeyPem: string): string {
  return signData(canonicalPlatformEventJson(body), privateKeyPem).toString('hex');
}

export function verifyPlatformEventBody(
  body: unknown,
  signatureHex: string,
  publicKeyPem: string,
): boolean {
  if (!/^[0-9a-fA-F]{128}$/.test(signatureHex)) return false;
  try {
    return verifySignature(
      canonicalPlatformEventJson(body),
      Buffer.from(signatureHex, 'hex'),
      publicKeyPem,
    );
  } catch {
    return false;
  }
}

/** Same 16-hex SHA-256 fingerprint Crow OS derives from raw Ed25519 public bytes. */
export function platformEventKeyId(publicKeyPem: string): string {
  const key = crypto.createPublicKey({ key: publicKeyPem, format: 'pem', type: 'spki' });
  if (key.asymmetricKeyType !== 'ed25519') {
    throw new TypeError('platform event keys must be Ed25519');
  }
  const der = key.export({ type: 'spki', format: 'der' }) as Buffer;
  const rawPublicKey = der.subarray(-32);
  if (rawPublicKey.length !== 32) throw new TypeError('invalid Ed25519 public key');
  return crypto.createHash('sha256').update(rawPublicKey).digest('hex').slice(0, 16);
}
