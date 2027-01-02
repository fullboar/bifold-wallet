---
'@bifold/core': patch
---

The Terms screen and the OpenID credential offer, credential details, proof request and change-credential screens are no longer rebuilt each time they render. Scroll position and open dialogs are kept, and so are revealed values on the offer and credential details screens. A second Accept or Send can't start while the first is still running. Each row on the proof request and change-credential screens has its own key.
