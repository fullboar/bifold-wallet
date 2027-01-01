---
'@bifold/core': patch
---

The credential offer screen no longer crashes when its record is missing. It waits for the credential list to finish loading, then reports error 1035 once and goes Home, also when the record disappears while the offer is open with nothing pressed, and also when another screen is on top of it, closing the offer tour first if it is up. A missing record does not make the screen leave while an accept or decline is running, after one has succeeded, or while the "credential on the way" view is showing. If the accept or decline fails, its error is reported first and 1035 follows. The accept view waits instead of throwing when it has no record, and the offer tour starts only when there is an offer to show.
