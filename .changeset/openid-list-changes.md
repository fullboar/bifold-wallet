---
'@bifold/core': patch
---

The OpenID credential lists no longer miss a credential that is added or removed while they load, and no longer list a credential twice. A change made while a list is being read now shows when that read finishes. A failed read is now logged as an error with its class name only, instead of being an unhandled rejection, and later changes to that list still show.
