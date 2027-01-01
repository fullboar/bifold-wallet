---
'@bifold/core': patch
---

The OpenID credential lists no longer miss a credential that is added or removed while they load, and no longer list a credential twice. A change made while a list is being read now shows when that read finishes. A failed read is no longer an unhandled rejection: it is logged as an error with the error's class name only, unless its agent has been replaced or the provider has unmounted, and later changes to that list still show.
