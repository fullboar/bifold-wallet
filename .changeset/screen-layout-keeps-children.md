---
'@bifold/core': patch
---

The screen layout no longer rebuilds its contents each time the Terms screen and the OpenID credential offer, credential details, proof request and change-credential screens render. Scroll position and open dialogs are kept, and so are revealed values on the offer and credential details screens. Accept or Send and Decline are off while an accept or share is running. Each row on the proof request and change-credential screens has its own key.
