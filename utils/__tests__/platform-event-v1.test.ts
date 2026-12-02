import { generateKeyPairSync } from 'crypto';
import {
  canonicalPlatformEventJson,
  platformEventKeyId,
  signPlatformEventBody,
  verifyPlatformEventBody,
} from '../../src/utils/platform-event-v1';

function keyPair() {
  const pair = generateKeyPairSync('ed25519');
  return {
    privateKeyPem: pair.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    publicKeyPem: pair.publicKey.export({ type: 'spki', format: 'pem' }).toString(),
  };
}

describe('Crow OS platform event v1 canonical signing', () => {
  test('matches the cross-language canonical JSON byte contract', () => {
    expect(canonicalPlatformEventJson({ z: 'Café 🚀', a: 2 })).toBe(
      '{"a":2,"z":"Caf\\u00e9 \\ud83d\\ude80"}',
    );
  });

  test('signs and verifies Ed25519 event bodies', () => {
    const keys = keyPair();
    const body = {
      schema_version: 1,
      event_id: 'evt-1',
      issuer: 'crow-os',
      audience: 'avrone-daemon',
      issued_at: 1800000000,
      expires_at: 1800000120,
      payload: { message: 'Café 🚀', count: 7 },
    };
    const signature = signPlatformEventBody(body, keys.privateKeyPem);
    expect(signature).toMatch(/^[0-9a-f]{128}$/);
    expect(verifyPlatformEventBody(body, signature, keys.publicKeyPem)).toBe(true);
    expect(verifyPlatformEventBody({ ...body, audience: 'other' }, signature, keys.publicKeyPem)).toBe(false);
  });

  test('derives the same raw-key fingerprint format as Crow OS', () => {
    const keys = keyPair();
    expect(platformEventKeyId(keys.publicKeyPem)).toMatch(/^[0-9a-f]{16}$/);
    expect(() => platformEventKeyId('not a PEM')).toThrow();
  });

  test.each([
    [1.25],
    [Number.MAX_SAFE_INTEGER + 1],
    [Number.NaN],
    [Number.POSITIVE_INFINITY],
  ])('rejects non-interoperable numeric value %p', (number) => {
    expect(() => canonicalPlatformEventJson({ number })).toThrow(/safe integers/);
  });

  test('rejects non-ASCII object keys, undefined, sparse arrays and class instances', () => {
    expect(() => canonicalPlatformEventJson({ 'clé': 'value' })).toThrow(/printable ASCII/);
    expect(() => canonicalPlatformEventJson({ value: undefined })).toThrow(/JSON type/);
    const sparse = new Array(2);
    expect(() => canonicalPlatformEventJson({ sparse })).toThrow(/holes/);
    expect(() => canonicalPlatformEventJson(new Date())).toThrow(/plain objects/);
  });

  test('rejects deeply nested objects and lone surrogates', () => {
    let nested: unknown = 1;
    for (let i = 0; i < 34; i += 1) nested = [nested];
    expect(() => canonicalPlatformEventJson(nested)).toThrow(/nesting/);
    expect(() => canonicalPlatformEventJson({ message: '\ud800' })).toThrow(/surrogates/);
  });

  test('rejects malformed signatures without throwing', () => {
    const keys = keyPair();
    expect(verifyPlatformEventBody({}, 'bad', keys.publicKeyPem)).toBe(false);
  });
});
