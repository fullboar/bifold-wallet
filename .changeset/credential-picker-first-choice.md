---
'@bifold/core': patch
---

Two very quick taps in the credential picker no longer close the proof request along with the picker. The `ProofChangeCredential` screen now acts on the first tap only, so `onCredChange` is called once, with that card.
