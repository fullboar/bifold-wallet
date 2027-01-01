---
'@bifold/core': patch
---

The credential picker is reworked as a ViewModel and a view. Its route, params and navigation are unchanged. What differs:

- A credential chosen after the proof request has left `request-received` no longer changes the selection. It could never be shown or shared.
- Error 1026 no longer comes from the picker. In practice it needed a route opened without `altCredentials`, against its type, and that now throws while drawing.
- A lookup started in a render that React throws away is no longer reported.
- The 1043 for a failed lookup is emitted by the screen instead of by the lookup: the same event and error.
- If the alternatives change while the latest lookup has failed or found nothing, the cards follow the new alternatives. New alternatives also no longer turn the loading view on for a moment. The route can't change its params while it is open.
