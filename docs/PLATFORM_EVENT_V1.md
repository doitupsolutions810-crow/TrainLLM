# Platform Event v1 signing adapter

TrainLLM uses Ed25519 as a signing primitive. This module adds a byte-level
canonical JSON contract compatible with Crow OS platform-event v1 without
changing TrainLLM's historical attestation format.

## Canonical representation

- Object keys are sorted lexicographically and must be printable ASCII.
- JSON separators contain no whitespace.
- Non-ASCII string characters use lowercase UTF-16 `\\uXXXX` escapes.
- Numbers are safe integers only. Decimal scientific values are sent as
  canonical decimal strings with an explicit unit or scale.
- Values must be JSON data only: null, booleans, strings, safe integers,
  arrays, and plain objects; nesting is limited to 32.

The signature is Ed25519 over UTF-8 bytes of that canonical body. The key ID
is the first 16 lowercase hex characters of SHA-256 over the raw 32-byte
Ed25519 public key, matching Crow OS.

## API

- `canonicalPlatformEventJson(value)`: validates and canonicalizes the body.
- `signPlatformEventBody(body, privateKeyPem)`: returns a 128-character hex signature.
- `verifyPlatformEventBody(body, signatureHex, publicKeyPem)`: verifies without throwing on malformed signatures.
- `platformEventKeyId(publicKeyPem)`: derives the Crow-compatible key fingerprint.

This does not establish trust by itself. Callers must resolve the public key
from an operator-managed registry, then bind expected issuer, audience, and
key ID before accepting an event. A valid signature from an untrusted key is
not authorization. Replay protection and durable inbox idempotency belong to
the receiving service.

The existing `attestor.ts` legacy file format is intentionally unchanged;
its JSON.stringify signature is not interchangeable with platform-event v1.
