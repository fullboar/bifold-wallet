---
'@bifold/core': patch
---

While a workflow runs after an offer or proof request is ready, Cancel on the connection screen goes Home once, and no second cancel or timeout follows. Until the workflow completes the screen then draws nothing; after that it draws the offer or proof request, as before. Once a connection has taken the screen to Chat or Home, or after a cancel, a workflow that starts later no longer brings the loading view back: it leaves the screen blank until it completes. A cancel made just as the connection arrives goes Home and no longer goes on to Chat.
