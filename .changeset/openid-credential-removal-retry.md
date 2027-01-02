---
'@bifold/core': patch
---

A failed OpenID credential removal now raises 1032, or the `BifoldError` the removal threw, in place of 1025. The user can press Remove again, and the credential keeps its refresh notifications. An app that listens for errors sees 1032 where it saw 1025.
