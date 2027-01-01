---
'@bifold/core': patch
---

The connection screen is reworked as a ViewModel and a view. Its name, props and navigation are unchanged. What differs:

- Replacing the route's params no longer throws.
- When the timeout sends the user Home while the screen is still connecting, the screen now stays blank. Before, an attestation workflow that was running or started later kept or brought back the loading view, and a loading view that came back sent the user Home again. A `proofId` or `credentialId` given to the route afterwards is still shown. If a workflow is running at that point, the loading view starts a new timer and can go Home once more.
- The two debug lines for a failed connection query no longer end with the error. Its class name is in the log data as `errorName`. A failed invitation lookup is now logged as a warning, in the same form.
- The invitation is looked up once more each time the screen opens, the first notification check starts before the Android back button is blocked, and the screen chooses the offer or proof request from one invitation lookup instead of two.
- When reusing a connection fails, chat now opens for the new contact if its connection is already listed or found when the screen decides.
