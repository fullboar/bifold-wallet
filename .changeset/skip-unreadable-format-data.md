---
'@bifold/react-hooks': patch
---

The credential and proof format data providers now leave out a record they can't read and list the rest. A failed read is logged through the agent's logger, with the error's class name and Askar code only, and is no longer an unhandled rejection. When a replaced agent's first read fails, the previous agent's list is cleared. A failed first read of a whole list still leaves that list empty and loading until the provider mounts again. Hook names, return types and provider props are unchanged.
