---
'@bifold/core': patch
---

On a proof request and in the credential picker, an older credential lookup that finishes just after a newer one starts is no longer treated as the newest. Its results are not shown, and if it fails, that is logged instead of reported through `onFailed`.
