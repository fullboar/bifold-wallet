---
'@bifold/core': patch
---

Saving a credential's cached schema and credential definition names no longer overwrites what was saved to its record while the names were looked up. The stored record is read again just before the save, and only those values are changed. The record is saved only when a value differs from what is stored. Fixes this: while a schema or credential definition can't be looked up, for example when the ledger can't be reached, an open offer keeps looking it up and saving the record.
