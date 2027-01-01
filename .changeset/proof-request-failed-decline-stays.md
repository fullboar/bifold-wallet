---
'@bifold/core': patch
---

A failed decline on the proof request screen now closes the confirmation, reports the error and stays on the request, with no history entry and no trip Home. A failed connection lookup or problem report no longer stops a decline: it is logged, not shown, and a one-time connection is deleted only after the report has been sent or has failed. Cancel still declines when its problem report fails. If its decline fails, the "no information shared" view closes, the error is reported and Cancel works again, sending another report. That view now opens and closes without sliding. For an app with its own view, `onDeclined` no longer waits for the report or the deletion, so don't shut the agent down there, and `onFailed` for `decline` or `cancel` now means only that `declineRequest` rejected. Declining from a notification is separate code and doesn't change.
