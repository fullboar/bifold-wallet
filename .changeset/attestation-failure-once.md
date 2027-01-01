---
'@bifold/core': patch
---

An attestation failure is now raised once. The connection screen raises it, and a proof request screen opened on its own raises it itself. A failure with no payload, or one the error modal can't show such as a plain `Error`, now raises error 1052 ("Unknown Error") instead of throwing or showing nothing. A `BifoldError` is passed on unchanged.
