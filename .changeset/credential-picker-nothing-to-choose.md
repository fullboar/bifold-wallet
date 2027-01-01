---
'@bifold/core': patch
---

The credential picker no longer stays on its loading animation once its lookup has answered, and it says when there is nothing to choose from (new text, `ProofRequest.NoCredentialsToChoose`, also announced to screen readers):

- The lookup fails: error 1043 as before, and loading ends. Cards from an earlier lookup stay and can be chosen; without any, the message.
- The request is no longer `request-received`, or its record is not in the loaded list: the cards go and the message shows. If the record comes back to `request-received`, so do the cards.
- The lookup holds none of the alternatives: the message replaces "You have multiple credentials to choose from:".
- An older lookup that finishes last no longer replaces the newer one. If it fails, that is logged and no error 1043 is emitted.
