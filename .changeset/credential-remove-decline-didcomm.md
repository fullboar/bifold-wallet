---
'@bifold/core': patch
---

Removing a credential from its details screen and declining a credential offer from its notification now work with the agent modules from `getAgentModules`. Both actions call `agent.modules.didcomm.credentials`, as the other screens do, including in apps that also register a top-level `credentials` module. A removal that can't finish is no longer started: it shows the error and leaves the credential in place. If a new notification arrives while the decline dialog is open, the dialog stays with the one the user chose.
