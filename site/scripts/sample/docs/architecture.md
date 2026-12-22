---
title: Architecture
owner: platform
status: reviewed
---

# Architecture

Tidepool syncs a folder of notes between devices without a central server. Every device keeps a full copy, and changes travel as small signed patches over whatever link is available.

## How a change travels

```mermaid
flowchart LR
  E[Editor] -->|save| W[Watcher]
  W --> P[Patch log]
  P -->|signed| L[LAN peers]
  P -->|signed| R[Relay]
  R --> D[Other devices]
  L --> D
```

## Storage budget

| Device | Notes | Disk used | Sync after wake |
| --- | ---: | ---: | ---: |
| Laptop | 4,812 | 38 MB | 0.4 s |
| Phone | 4,812 | 41 MB | 1.1 s |
| Desktop | 4,812 | 38 MB | 0.3 s |

## Open questions

- [x] Keep patches under 64 KB
- [x] Sign every patch with the device key
- [ ] Decide how long the relay keeps patches
- [ ] Measure battery use on phones

## Conflict rule

When two devices edit the same block, the later clock wins and the other version is kept as a sibling file:

```ts
export function resolve(a: Patch, b: Patch): Patch[] {
  if (a.block !== b.block) return [a, b];
  const [later, earlier] = a.clock > b.clock ? [a, b] : [b, a];
  return [later, { ...earlier, path: sibling(earlier.path) }];
}
```

The relay never sees plain text. It stores ciphertext for at most $t_{max} = 30$ days, so its disk grows with $O(n \cdot t_{max})$ for $n$ active devices.
