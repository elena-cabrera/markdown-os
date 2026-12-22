# Plan for 0.4

Goal: phones can join a pool by scanning a code.

## Steps

- [x] Pairing codes expire after 2 minutes
- [x] Show the pairing code as a QR image
- [ ] Phone app scans and joins
- [ ] Revoke a device from any other device
- [ ] Update the docs and the changelog

## Risks

1. Camera permission prompts differ between iOS and Android.
2. The relay must not learn which devices share a pool.
