---
'@bifold/core': patch
---

The connection screen saves at most one connection history entry each time an invitation is opened. Reaching a contact by reusing a connection no longer adds an entry, and neither does cancelling before a connection exists. After a failed reuse, an entry names the new contact once the new connection is reported. Entries already saved stay as they are. The false 'Cannot save history' error is no longer logged.
