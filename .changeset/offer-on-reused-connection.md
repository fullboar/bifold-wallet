---
'@bifold/core': patch
---

An offer attached to an invitation that reuses a connection now opens the credential offer screen. Before, the connection screen opened the proof request screen, which threw. When no connection is found for an invitation, the type of the record matched by thread now chooses the screen. A proof request sent without a connection opens as before.
