---
'@bifold/core': patch
---

Declining a credential offer no longer fails when the issuer can't be told. Once the decline is saved, the connection lookup starts, the confirmation closes and `onDeclined` fires; the problem report follows if there is a connection. A failed lookup or report is logged, not shown. The connection is now looked up after the decline instead of before it, so a failed lookup no longer stops a decline.
