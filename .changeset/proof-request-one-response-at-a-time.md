---
'@bifold/core': patch
---

Cancel on the proof request's loading view no longer opens the decline confirmation when its decline finishes, and a confirmation closed while its decline was running stays closed. Share, Decline and Cancel do nothing while one of them is running: a press then starts nothing and reports nothing. After one fails, each can be pressed again; after one succeeds, none of them does anything more for that request. While one is running the Decline button opens no confirmation, and an open one can still be closed. A press on the confirmation's Cancel that is handled just after a failed decline closed it no longer opens it again.
