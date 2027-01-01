---
'@bifold/core': patch
---

When history is on and a credential's name metadata is malformed, accepting or declining its offer now saves a history entry under the default name. Before, no entry was saved. A failure to prepare an offer for display, or to look up its goal code, is now logged with the error's class name only.
