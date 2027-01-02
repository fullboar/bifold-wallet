# Error Handling Guide

Read before adding error handling to a service, ViewModel or view in a package. When editing existing code, follow the pattern in the file you're in.

Reference implementation: [`features/credential-offer/`](../../packages/core/src/features/credential-offer/) reports its failures, and its old-screen wrapper, [`screens/CredentialOffer.tsx`](../../packages/core/src/screens/CredentialOffer.tsx), shows them.

## The rule

**A failure is shown to the user once, by one layer.** For a reworked feature, that layer is the app: the feature reports the failure, and the app decides how to show it.

## Who does what

| Layer         | Job                                                                                        | Must not                                                                          |
| ------------- | ------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------- |
| **Service**   | Do one operation. Return data, or throw.                                                   | Show UI, or resolve normally after a failure.                                     |
| **ViewModel** | Catch what its services throw, turn it into a `BifoldError`, and report it once.           | Emit `ERROR_ADDED`, or report success after a failure.                            |
| **View**      | Render what the ViewModel returns, such as a retry button.                                 | Catch service errors, or draw an error the ViewModel also reports.                |
| **App**       | Show the reported failure. The wrapper that keeps an old screen working does this for 3.x. | Assume that a feature which reported a failure has finished. See the rules below. |

## Rules

1. **Report a `BifoldError`.** It carries a translated title and description, a technical message and a code. If the caught error already is one, pass it through. Give a new failure its own code, with its text in every language under `localization/`.
2. **A failure never looks like success.** After a failure, don't call the success callback and don't carry on to the next step as if it had worked. A best-effort step, such as a problem report, is different: see rule 7.
3. **Say what a failure leaves behind.** Document on the callback whether the user can try again or the exchange is over. `onFailed` carries the operation that failed, as `Failure` in [`features/failure.ts`](../../packages/core/src/features/failure.ts).
4. **Watch for the second path.** An operation can fail by throwing and also by moving its record to a failed state. Both reach the feature. Treat them as one failure and report it once.
5. **A user cancelling is not an error.** Backing out of a picker or a biometric prompt is a normal result. Handle it before the error path, and show no alert.
6. **Prefer idempotency to an error.** Deleting something that is already gone succeeds.
7. **Decide whether a failure matters.** If it stops what the user asked for, report it. If it doesn't, such as failing to save a history entry, log it and carry on. Don't leave a `catch` empty.
8. **Keep private data out.** An error message is shown and may be sent to a remote log. Never put credential attributes, PINs, tokens or whole messages in one. A feature logs a fixed message and `errorName(thrown)`, from `features/failure.ts`, never the caught error or its message. Older code, including the old-screen wrappers, doesn't follow this yet.

## Existing code

Most screens in `@bifold/core` emit `EventTypes.ERROR_ADDED`, and `ErrorModal` shows it. That keeps working. In a reworked feature, only the old-screen wrapper emits the event, from `onFailed`: the credential picker's 1043 comes from its wrapper, and its lookup emits nothing. The OpenID loading wrapper is the exception: it shows the failure full screen. [Until fixed](feature-actions.md#until-fixed) lists where the pilot and OpenID screens still differ.

Some screens also draw errors of their own. The proof request's wrapper emits `ERROR_ADDED` when sharing fails, and its view draws its own error when the proof's state changes unexpectedly. Check for both before you move a screen's error handling.

## Testing

- Make each service call reject. Assert that `onFailed` fires once with the expected code, and that the success callback does not fire. For a best-effort step (rule 7), assert that the failure is logged and the outcome is still reported.
- Where a record can also change state, trigger both and assert one report.
- Cancel each step that can be cancelled, and assert that nothing is reported as a failure.
- In the wrapper's tests, assert that one failure emits one `ERROR_ADDED`. For OpenID loading, assert one full-screen error and no `ERROR_ADDED`.

## Checklist

- [ ] Services throw, and none shows UI.
- [ ] Each failure that matters (rule 7) reaches the user once, counting both the error event and anything drawn on the screen.
- [ ] No success callback or next step runs after a failure, except a best-effort one (rule 7).
- [ ] Cancelling shows no error.
- [ ] A new error code has text in every language.
- [ ] No private data is in an error or a log.
- [ ] Tests cover each service call failing.
