# Navigation Guide (packages)

Read before writing anything in a package that would move the user to another screen. This guide covers `packages/*`. How the reference wallet arranges its navigators is the app's concern and gets its own guide in `samples/app`.

Reference implementation: none yet. The first reworked feature becomes it, and this guide is updated to cite it.

## The rule

**A package feature never navigates.** It reports what happened, with the data the app needs, and the app decides where to go.

A screen that names a route, or reaches into a parent navigator, only works inside an app shaped like Bifold's. Each wallet arranges its own flow, so the feature cannot know what comes next.

## Who decides what

| Piece                   | Job                                                                         | Must not                                                         |
| ----------------------- | --------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| **Feature (ViewModel)** | Report actions through callbacks; say when a result is final.               | Import a navigation library or a route name; call `getParent()`. |
| **Shared component**    | Take `onPress`-style callbacks for anything that leaves the component.      | Call `useNavigation()`.                                          |
| **App**                 | Map each reported action to its own route, or to a change in a stored fact. | Reach into a feature's internals to find out what happened.      |

## Rules

1. **Report, don't route.** Replace `navigation.navigate(...)` with a callback named for what happened: `onAccepted`, `onDeclined`, `onOpenCredentialDetails(credentialId)`, `onOpenChat(connectionId)`. Name the event, not the destination: `onDone`, not `onGoHome`.
2. **Give the app the data, not the route params.** A callback carries ids and results the app can use with any route. It does not carry another screen's params shape.
3. **Say when the result is final.** If a progress view shows before an operation finishes, report completion when it finishes. State in the callback's documentation what has and has not happened when it fires.
4. **Ask and wait for an answer.** A step that returns a value into the feature (pick a different credential, confirm a choice) is a callback returning a promise. Do not pass a function through route params.
5. **Every question can go unanswered.** The reply type includes "cancelled", for when the user backs out. The feature also decides what happens if the wallet locks or the exchange ends while it is waiting, and it ignores a reply that arrives after it has finished.
6. **Mid-flow actions are actions too.** Opening details and coming back is reported like any other action. The feature keeps working when the user returns.
7. **A change of app phase is a change to a fact.** A feature that ends a phase (finishes onboarding, signs out, locks) changes or reports the fact. It does not navigate to another stack. The app's root maps the current phase to a route. See [`derived-state.md`](derived-state.md).
8. **One layer shows a failure.** A failed operation produces exactly one user-visible error. If the feature reports `onFailed` to the app, it does not also raise the error itself. See [`error-handling.md`](error-handling.md).
9. **A wait that ends in an action stays on the screen.** Spin the pressed control and lock the inputs while waiting, then report. Don't report from a view the user has already left unless the report is the only record of what the wait did.

## Existing code

Much of `@bifold/core` still navigates, and exports its navigators and route names. Those exports keep working. New code does not add to them.

_Proposed._ A lint rule rejects a new `@react-navigation` import or route-name reference in a package unless the file is on an exception list, and that list only shrinks.

## Testing

- A feature's tests assert which callback fires, when, and with what. They need no navigator.
- The wrapper that keeps an old screen working is where navigation is asserted: each callback produces the navigation the old screen used to do.

## Checklist

- [ ] No new import from a navigation library, and no new route name, in a package.
- [ ] No `getParent()` and no `useNavigation()` in a feature or shared component.
- [ ] Each callback is named for what happened and carries data, not route params.
- [ ] Each callback documents when it fires and what is final at that point.
- [ ] A step that needs an answer is a promise-returning callback, not a function in route params.
- [ ] Each such step handles cancel, lock, the operation ending while it waits, and a late reply.
- [ ] A failure is shown to the user once.
- [ ] A phase change is a fact, not a navigation.
