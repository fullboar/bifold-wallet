---
'@bifold/core': patch
---

When an attestation workflow fails, the connection screen and the proof request screen now close their loading view as well as raising the error, for all three failure events. Before, the loading view stayed until a `Completed` event. The offer or proof request comes back as soon as the failure arrives, unless credential provisioning is still running. On the connection screen after a cancel, a failure now draws the offer or proof request as a completion does.
