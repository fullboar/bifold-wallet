---
'@bifold/react-hooks': patch
---

The credential and proof format data providers now leave out a record they can't read and list the rest. A failed read is logged through the agent's logger, with only the class names of the error and its cause, and Askar's numeric code, and is no longer an unhandled rejection. When the agent is replaced and the new agent's first read fails, the previous agent's list is cleared. A failed first read of a whole list still leaves that list empty and loading until the provider mounts again. Hook names, return types and provider props are unchanged.
