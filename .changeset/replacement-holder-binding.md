---
'@bifold/core': minor
---

Replacement OpenID credentials now follow the hardware-backed key setting. A wallet that builds its own `RefreshOrchestrator` can pass `isHardwareBackedHolderBindingEnabled`. Without it the setting is on, and an issuer that doesn't offer ES256 can't replace a credential.
