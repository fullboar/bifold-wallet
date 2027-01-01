---
'@bifold/core': patch
---

The connection screen now opens only the offer or proof request that belongs to the scanned invitation, and keeps loading until it arrives. On a reused connection it no longer opens an older pending item, an item of the other type, a finished proof or a revoked credential. When the invitation carries its own request, the record's type chooses between the offer and the proof request screen, not the goal code. An OpenID item in the notification list no longer stops the matching item from opening.
