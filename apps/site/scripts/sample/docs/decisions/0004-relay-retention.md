# 4. Relay retention

Status: accepted

## Context

Phones can stay offline for weeks. When they come back, the relay must still have the patches they missed.

## Decision

Keep encrypted patches on the relay for 30 days. Devices offline for longer do a full resync from a peer.

## Consequences

- The relay needs about 2 GB per thousand active pools.
- A full resync of 5,000 notes takes about 20 seconds on a phone.
