---
'@bifold/react-hooks': patch
---

Record hooks no longer lose a change when events arrive close together. The connection, credential, proof, basic message, format data and question-answer providers now apply each event to the latest list and start listening before the first read, so nothing is missed while loading. A replaced agent can no longer change the list. The two format data providers also ignore a fetch that finishes after a newer one has been applied, or after the record is removed, add an updated record they did not hold, and no longer stay loading when a record is deleted before its data is read. Hook names, return values and provider props are unchanged.
