---
'@bifold/core': patch
---

The OpenID proof request now reports a request or a selected credential that can't be loaded as error 1043, and offers Dismiss. Send appears once every selected credential has been loaded. Send isn't offered for a credential with more than one subject. Dismiss no longer opens the decline confirmation. Error 1027 has a fixed message.
