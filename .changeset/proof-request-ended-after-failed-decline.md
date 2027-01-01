---
'@bifold/core': patch
---

After a decline or cancel fails on the proof request screen, a request that the verifier then ends is handled like any other ended request: it is reported as ended elsewhere once, and the screen goes Home. If the request ended while the decline or cancel was still running, its error is reported first and the screen goes Home after it. For an app with its own view, `onEndedElsewhere` now follows `onFailed` for `decline` or `cancel` in these cases. A decline or cancel that succeeds is still never reported as ended elsewhere.
