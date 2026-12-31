---
'@bifold/core': patch
---

Removing a credential from its details screen and declining a credential offer from its notification now work with the agent modules from `getAgentModules`. Both actions call `agent.modules.didcomm.credentials`, as the other screens do; apps that also register a top-level `credentials` module keep working. A removal that can't finish is no longer started: it shows the error and leaves the credential in place.
