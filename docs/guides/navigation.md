# Navigation Guide (packages)

Read before writing anything in a package that would move the user to another screen. This guide covers `packages/*`. How the reference wallet arranges its navigators is the app's concern and gets its own guide in `samples/app`.

Reference implementation: [`features/credential-offer-accept/`](../../packages/core/src/features/credential-offer-accept/) reports `onDone` and `onLeft`. Its wrapper, [`screens/CredentialOfferAccept.tsx`](../../packages/core/src/screens/CredentialOfferAccept.tsx), maps them to routes, and [`CredentialOfferAccept.test.tsx`](../../packages/core/__tests__/screens/CredentialOfferAccept.test.tsx) asserts that navigation.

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
3. **Say when the result is final.** If a progress view shows before an operation finishes, report completion when it finishes. State in the callback's documentation what has and has not happened when it fires. Each pilot feature's actions are listed in [`feature-actions.md`](feature-actions.md).
4. **Ask and wait for an answer.** A step that returns a value into the feature (pick a different credential, confirm a choice) is a callback returning a promise. Do not pass a function through route params. The one exception is the old-screen wrapper for today's picker route, which keeps its `onCredChange` param for compatibility. The feature that answers, such as the credential picker, reports a plain action such as `onChosen`: the promise stays between the asking feature and the app.
5. **Every question can go unanswered.** The reply type includes "cancelled", which the app sends when the user backs out. The feature abandons the question if it starts an operation, asks again, ends or is removed, and ignores a late reply. The answering feature has no cancel action, because backing out removes it. The app replies before it removes the answering view, since its return to the asker can count as "cancelled", as it does in Bifold's wrapper. Only the asker guards against a late reply. See [a question with no answer](feature-actions.md#a-question-with-no-answer).
6. **Mid-flow actions are actions too.** Opening details and coming back is reported like any other action. The feature keeps working when the user returns.
7. **A change of app phase is a change to a fact.** A feature that ends a phase (finishes onboarding, signs out, locks) changes or reports the fact. It does not navigate to another stack. The app's root maps the current phase to a route. See [`derived-state.md`](derived-state.md).
8. **One layer shows a failure.** A failed operation produces exactly one user-visible error. If the feature reports `onFailed` to the app, it does not also raise the error itself. See [`error-handling.md`](error-handling.md).
9. **A wait that ends in an action stays on the screen.** Spin the pressed control and lock the inputs while waiting, then report. Don't report from a view the user has already left unless the report is the only record of what the wait did. The outcome of an operation already started is such a record, so it is still reported.
10. **The app may remove a feature at any time:** a header button, the back button, a lock. Removal is not a cancel and is not reported. [`feature-actions.md`](feature-actions.md#common-rules) says what happens to an operation or a question that is still open.

## Existing code

Much of `@bifold/core` still navigates, and exports its navigators and route names. Those exports keep working. New code does not add to them.

`yarn lint` rejects two things in `packages/*` unless an exception list allows them:

- **A navigation import:** `@react-navigation` or `@react-navigation/*`. Every form counts: `import`, `import type`, `export … from`, `import()`, `require()` and a deep path.
- **A route name:** `Screens`, `Stacks` or `TabStacks`, imported from any module under any name. `Screens.Chat` and `Screens['Chat']` count as that route, as a value or a type. Any other use, such as `Screens[x]`, `Object.values(Screens)`, destructuring or `export { Screens }`, counts as the whole enum.

Two places are exempt from both:

- `packages/core/src/navigators/`: navigators are the part of `@bifold/core` that is meant to use the library, and they register each screen under its route name. A navigator outside this folder, such as `HistoryStack.tsx`, is listed like any other file.
- Tests and mocks (`__tests__/`, `__mocks__/` and `*.test.*`): the wrapper tests under [Testing](#testing) have to assert navigation. The two folders are left out of the published package. A `*.test.*` file outside them is exempt too, but it is published, so keep tests in `__tests__/`.

### The exception lists

[`eslint-rules/navigation-import-exceptions.mjs`](../../eslint-rules/navigation-import-exceptions.mjs) holds one line per file, module and imported name. [`eslint-rules/route-name-exceptions.mjs`](../../eslint-rules/route-name-exceptions.mjs) holds one line per file and route name. To remove a line, delete the use and the line in the same change. Never add one, except when a listed file is moved or renamed: rewrite its lines, in every list that names it, to the new path in the same change. That is the only reason a line may be added. If the file moves into an exempt place, delete its lines instead.

Lint enforces this much:

- A line allows one name in one file, any number of times: a second use of a listed route passes, because it adds no new dependency. There is no count, so deleting a line makes no room for another name.
- No line is a wildcard. A navigation name of `*` matches only an import of the whole module. A line for `Screens` doesn't allow `Screens.Chat`, though it does allow any computed use of the enum in that file.
- A line that matches nothing fails in the file it names, and so does any line naming an exempt file.
- A line whose file was deleted, renamed or moved fails in the list, and so does a duplicate.

Lint cannot tell an old line from a new one, so CI checks that separately. On a pull request, the "Linting and formatter" job compares each `eslint-rules/*-exceptions.mjs` in the merged result with the one on the base branch, and fails on an added line or a list it can't read. An added line passes only when a line with the same entry (everything after the path) was removed from the same list and that line's file is gone from the merged result. Each removed line covers one added line. There is no override; discuss a good reason on the pull request.

To run it before pushing:

```sh
node eslint-rules/check-exception-lists.mjs "$(git merge-base origin/<base branch> HEAD)"
```

It reads commits, so commit first. CI's comparison with the merged result is the one that counts.

Review has to catch:

- a change to `eslint-rules/check-exception-lists.mjs`, `eslint-rules/exception-list.mjs` or the steps of the lint job in `.github/workflows/quality.yaml`;
- a pull request whose base branch was changed: close and reopen it to run the checks again;
- a list under another name or folder;
- an entry reused in another file after its own file was deleted or moved to an exempt place;
- an `eslint-disable` comment for `bifold/no-navigation-imports` or `bifold/no-route-names`;
- a wider exemption in `eslint-rules/exception-list.mjs`, or a new `ignores` in `eslint.config.mjs`;
- a file that isn't a navigator placed in `navigators/`;
- a new feature test that imports navigation;
- a line naming a file ESLint doesn't lint, such as a JSON file or build output: it allows nothing, but lint never reports it;
- navigation reached through another module's re-export, a `navigation` prop or a computed module name;
- new navigation to a route that a listed file already names;
- a route named without its enum: a string (`navigate('Chat')`), a param-list type (`keyof ContactStackParams`, `ContactStackParams['Chat']`) or a local copy of the names;
- an enum reached through a namespace import (`nav.Screens.Chat`), a dynamic import, a type-level `import()` or `export *`;
- a new name added to `Screens`, `Stacks` or `TabStacks`.

Two cases of navigation reached through another module are allowed: `useCredentialOfferAcceptNavigation` in [`screens/CredentialOfferAccept.tsx`](../../packages/core/src/screens/CredentialOfferAccept.tsx) and `useProofRequestAcceptNavigation` in [`screens/ProofRequestAccept.tsx`](../../packages/core/src/screens/ProofRequestAccept.tsx), so that the old wrappers share one copy of today's navigation. Only an old-screen wrapper in `screens/` imports them, nothing under `features/` may, and they go when the wrappers do.

## Testing

- A feature's tests assert which callback fires, when, and with what. They need no navigator.
- The wrapper that keeps an old screen working is where navigation is asserted: each callback produces the navigation the old screen used to do.

## Checklist

- [ ] No new import from a navigation library, and no new route name, in a package. `yarn lint` rejects an unlisted one and CI rejects an added exception line; check by eye for what review has to catch under [The exception lists](#the-exception-lists).
- [ ] No `getParent()` and no `useNavigation()` in a feature or shared component.
- [ ] Each callback is named for what happened and carries data, not route params.
- [ ] Each callback documents when it fires and what is final at that point.
- [ ] A step that needs an answer is a promise-returning callback, not a function in route params (rule 4 has the one exception).
- [ ] Each such step handles cancel, lock, the operation ending while it waits, and a late reply.
- [ ] A failure is shown to the user once.
- [ ] A phase change is a fact, not a navigation.
- [ ] The feature's actions match [`feature-actions.md`](feature-actions.md), or the file changed in the same pull request.
