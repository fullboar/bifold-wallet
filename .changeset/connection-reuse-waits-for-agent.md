---
'@bifold/core': patch
---

When an invitation reuses a connection, the connection screen now waits for the agent's list of connections before it uses the reused one, so a failed reuse opens the chat for the new contact. If the agent can't be asked, the reused connection is used as before.
