# Feature Actions Guide

Read before reworking a pilot screen, or wiring a pilot feature into a wallet. It lists what each feature reports, what it takes as arguments, and what happens to a question with no answer. The sections below replace `Connection`, `CredentialOffer`, `CredentialOfferAccept`, `ProofRequest`, `ProofRequestAccept` and `ProofChangeCredential`, in that order.

**Status: agreed in [#92](https://github.com/fullboar/bifold-wallet/issues/92).** The type names are working names: [#99](https://github.com/fullboar/bifold-wallet/issues/99) settles the names and what is exported.

## Common rules

```ts
/** `operation` tells the app which step failed, for example a decline or a share. */
type Failure<Operation extends string> = { error: BifoldError; operation: Operation }
```

- **An outcome action fires once, when its Credo call has resolved**, not when the button is pressed. These are the offer's `onAccepted` and `onDeclined`, and the proof request's `onShared`, `onDeclined` and `onCancelled`. The tables say when every other action fires, and which can repeat.
- **The resolved call is the only signal that a message was sent.** It means Credo's send call completed, not that the other side received the message, which may only be queued for pickup. A rejected call doesn't prove that nothing arrived. Credo saves the record's new state before it sends. A view that follows the record can move on, and `onDone` can fire, before `onAccepted` or `onShared`, or before `onFailed`.
- **A failed operation can be tried again only while the record is still `offer-received` or `request-received`.** Once the record has moved on, Credo rejects another accept and a decline. The app can read the record to tell which case it is in.
- **The feature reports a failure through `onFailed` and shows nothing itself** ([`error-handling.md`](error-handling.md)). Today's wrapper emits `ERROR_ADDED` with the same error.
- **A failed problem report, connection deletion or history write never reverses an outcome and never reaches `onFailed`.** The feature logs the first two, without record contents. The wrapper logs a failed history write.
- **Loading is not missing.** `onFailed` for `load` waits until the record lists have loaded. The app shows a feature only once its agent is ready.
- **When the app removes a feature** ([`navigation.md`](navigation.md#rules), rule 10):
  - **While idle:** nothing is reported and no record changes.
  - **With an operation in flight:** the operation is not stopped. If its call settles, the outcome is reported as usual, so the app must tolerate a report after it has moved on. After a lock the agent is shut down, and the call may reject or never settle.
  - **With a question open:** the question is abandoned, and a later reply is ignored.
- **Pass-through.** The offer view draws the accept view, and the proof view draws the sending view. Their `onDone` and `onLeft` are passed through under the same names.
- **The network check is the app's.** It is `() => boolean`, a yes-or-no check and not a service ([`mvvm.md`](mvvm.md#viewmodel-shape)). The app may show its own UI before it answers, as today's does. When it says no, Accept and Share do nothing and report nothing.
- **The tables state what each action means.** Where a bug still makes the code differ, see [Until fixed](#until-fixed). The last column says what the wrapper that keeps the old screen working does.

## Connection

```ts
type ConnectionInfo = { connectionId?: string; goalCode?: string }

type ConnectionActions = {
  onConnected: (result: { connectionId: string; goalCode?: string }) => void
  onOfferReady: (result: ConnectionInfo & { credentialId: string }) => void
  onProofRequestReady: (result: ConnectionInfo & { proofId: string }) => void
  onCancelled: (result: ConnectionInfo) => void
  onTimedOut?: (result: ConnectionInfo) => void
}
```

Both `ConnectionInfo` fields are absent when the feature was opened with `credentialId` or `proofId`.

| Action                | Fires when                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | What is final                                                                                                                                                                      | Old-screen wrapper                                                                                                                                                            |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `onConnected`         | A connection record exists for the invitation, new or reused, and the goal code is missing or not `aries.vc.issue`, `aries.vc.verify` or `aries.vc.verify.once`. A reused one counts only once the agent has answered, or asking it has failed. It does not wait for an offer or request.                                                                                                                                                                                                                                                                                                                                                                  | The record exists. Its exchange may not have reached `completed`. The feature is finished.                                                                                         | Chat on: resets the parent to the tab stack with `Chat` for `connectionId`. Chat off: Home, and the "connection completed" toast. An unhandled goal code is treated the same. |
| `onOfferReady`        | The pending offer that belongs to this invitation is in the app's notification list, or the feature was opened with `credentialId`. It fires whatever `workflowInProgress` says. An offer on a thread the invitation lists is matched by that thread, and the goal code isn't checked. While no connection, or only a reused one, is known for the invitation, the feature first waits for the agent's answer, or for its failure. With a goal code that is missing or not handled, the thread decides only when that finished lookup found no connection. `connectionId` is the invitation's connection, or the offer's own when the invitation has none. | The offer is waiting and nothing is accepted. With `credentialId`, nothing is checked. The feature keeps running only to show its loading view while `workflowInProgress` is true. | Sets the title to the `Screens.CredentialOffer` text and draws `CredentialOffer` inside itself.                                                                               |
| `onProofRequestReady` | The same for a proof request, including the wait for the agent's answer. Or opened with `proofId`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | The same. `connectionId` is absent for a connectionless request.                                                                                                                   | Sets the title to the `Screens.ProofRequest` text and draws `ProofRequest` inside itself.                                                                                     |
| `onCancelled`         | The user pressed Cancel on the loading view, while connecting or while a workflow runs after "ready".                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | Nothing is undone. The connection may exist or still complete. An offer or request may still arrive, or stays pending undeclined, and shows in the app's notifications.            | Home.                                                                                                                                                                         |
| `onTimedOut`          | The loading view has been up without a break for `timeoutMs` (default 10,000; 0 turns the timer off). It fires once for each such stretch, so it can fire again if loading comes back for a workflow after "ready".                                                                                                                                                                                                                                                                                                                                                                                                                                        | Nothing has ended, and the feature keeps waiting.                                                                                                                                  | Home when `autoRedirectConnectionToHome` is on. If no other action had fired, stays blank unless then given a `proofId` or `credentialId`. Otherwise nothing.                 |

**Order.** At most one of `onConnected`, `onOfferReady` and `onProofRequestReady` fires, once. `onTimedOut` can come before it, and again after a "ready". `onCancelled` fires at most once, before any of them or after a "ready", and nothing follows it. Nothing follows `onConnected`. Opened with `credentialId` or `proofId`, the "ready" fires once for each id.

**Connection history.** Each time it is opened, the wrapper writes at most one record for each invitation, on the first of these: `onConnected`, a "ready", `onCancelled`, or an `onTimedOut` that goes Home. The record is for the `connectionId` that action reports, read from the agent. It writes none when the action reports no connection, when the invitation reused that connection instead of creating it (handshake reuse or same-DID reuse), when the goal code is `aries.vc.verify.once`, or when the connection or the invitation can't be found or read. A later action never adds one.

There is no `onFailed`: an invitation that leads nowhere keeps loading until the user cancels.

**Replacing the offer or proof screen.** The connection feature never draws an offer or a proof request. A wallet renders Bifold's connection view with its own callbacks and maps `onOfferReady` or `onProofRequestReady` to its own screen, drawn in place or as its own route. The view draws what it is given as `children` once it is no longer loading. Today's `Connection` export maps them to today's `CredentialOffer` and `ProofRequest`.

## Credential offer

```ts
type CredentialOfferResult = { credentialId: string; credentialName: string; contactName?: string }

type CredentialOfferActions = {
  onAccepted: (result: CredentialOfferResult) => void
  onDeclined: (result: CredentialOfferResult) => void
  onFailed: (failure: Failure<'load' | 'accept' | 'decline'>) => void
} & CredentialOfferAcceptActions
```

`credentialName` and `contactName` are the names today's history stores, so the app can write history without resolving the bundle again. `contactName` is the connection's `alias`, then its `theirLabel`, then the issuer name from the OCA bundle. Failing those, it is the connection id, or "Unknown Contact" without a connection. It never uses the name the user gave the contact ([owner decision 2](state-ownership.md#owner-decisions)).

| Action                | Fires when                                                                                                                                                                                                                                | What is final                                                                                                                                                                                                                                                                     | Old-screen wrapper                                          |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| `onAccepted`          | `acceptOffer` has resolved. The accept view has been up since the press.                                                                                                                                                                  | Credo's send of the credential request has completed. The credential may not have arrived, and may never. The offer can no longer be declined.                                                                                                                                    | Writes "card accepted" history when enabled. No navigation. |
| `onDeclined`          | `declineOffer` has resolved. The confirmation closes.                                                                                                                                                                                     | The record is `declined`. Final: it can't be accepted or declined again. Telling the issuer is best effort. The connection lookup has started and is not awaited. The problem report follows it when there is a connection.                                                       | Writes "card declined" history, then Home.                  |
| `onFailed`, `load`    | The record is missing once the credential list has finished loading (1035, once). Not while an accept or decline is running, after one has succeeded, or while the accept view is showing. Or the offer couldn't be prepared for display. | Nothing changed. With no record there is nothing to retry and the feature draws no offer controls, so the app is expected to leave. If only preparing the display failed, the offer can still be accepted or declined.                                                            | Emits the error. On 1035, goes Home.                        |
| `onFailed`, `accept`  | `acceptOffer` rejected (1024). The accept view closes.                                                                                                                                                                                    | Not final. If the record is still `offer-received`, nothing was sent, and the user can accept again or decline. If it is `request-sent`, the request was saved and may or may not have arrived, and it can't be accepted again or declined. If the record has gone, 1035 follows. | Emits the error.                                            |
| `onFailed`, `decline` | `declineOffer` rejected (1025).                                                                                                                                                                                                           | The record is unchanged. The confirmation stays open unless the user has closed it ([#151](https://github.com/fullboar/bifold-wallet/issues/151)) or the record has gone. Another try works only while the record is `offer-received`. If the record has gone, 1035 follows.      | Emits the error.                                            |

**Order.**

- `onFailed` for `load` with no record (1035) fires once. It can follow `onFailed` for `accept` or `decline` when the record has gone. A missing record never makes the app leave during an accept or decline; the user can still leave through the accept view. This holds for one mounting of the feature.
- With a record, `onFailed` for `load` can fire more than once, and the user can still accept or decline. The app must not treat it as the end of the exchange or leave the screen because of it.
- After each press of Accept that calls `acceptOffer`: `onAccepted`, or `onFailed` for `accept`, once. `onLeft` can come before either. `onDone` normally follows `onAccepted`, but it follows the record, so don't rely on that. After `onFailed` the offer is back unless the record has gone, and can be accepted again or declined if the record is still `offer-received` ([#108](https://github.com/fullboar/bifold-wallet/issues/108)).
- After Decline: `onDeclined`, and nothing follows. Or `onFailed`.
- `onDeclined` never follows `onAccepted`.

## Credential accept

```ts
type CredentialOfferAcceptActions = { onDone: () => void; onLeft: () => void }
```

| Action   | Fires when                                                                                                              | What is final                                                                                                                              | Old-screen wrapper                                    |
| -------- | ----------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------- |
| `onDone` | The user pressed Done. It shows once the record is `credential-received` or `done`, or at once with `confirmationOnly`. | The credential is in the wallet. Restoring its cached metadata may still be running. With `confirmationOnly`, the caller vouches for that. | `useNavigation().getParent()` to the credential list. |
| `onLeft` | The user pressed "Back to home" while still waiting.                                                                    | Not final. The exchange continues: the credential may still arrive, or the accept may fail and be reported by the offer.                   | The same parent, to Home.                             |

**Order.** One of the two, when the user presses. The app is expected to leave.

It reports no failure. Without `confirmationOnly`, a missing record counts as waiting until the credential has been delivered; once delivered, it stays delivered and the action is `onDone`. The view never throws. A credential that hasn't arrived `timeoutMs` after the view is shown (default 10,000) shows "taking too long". Each time the view is shown it counts from zero. Here 0 means at once, not off. A failure to restore the metadata is logged.

## Proof request

```ts
type ProofRequestResult = { proofId: string; connectionId?: string; contactName?: string }

type ProofRequestActions = {
  onShared: (result: ProofRequestResult & { format: 'anoncreds' | 'indy' | 'presentationExchange' }) => void
  onDeclined: (result: ProofRequestResult) => void
  onCancelled: (result: ProofRequestResult) => void
  onEndedElsewhere: (result: ProofRequestResult & { state: 'declined' | 'abandoned' }) => void
  onFailed: (failure: Failure<'load' | 'share' | 'decline' | 'cancel'>) => void
  onChooseCredential?: (request: ChooseCredentialRequest) => Promise<ChooseCredentialReply>
  onViewJson?: (json: string) => void
} & ProofRequestAcceptActions
```

`contactName` is the name the user gave the contact, if there is one, then the connection's own label (`getConnectionName`). It is absent without a connection, and the wrapper then writes `''` to history, as today. The view may show the invitation's label instead. That label is for display only.

| Action                | Fires when                                                                                                                                                                                                                                      | What is final                                                                                                                                                                                                                                                                   | Old-screen wrapper                                                                                         |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `onShared`            | `acceptRequest` has resolved. The sending view has been up since the press.                                                                                                                                                                     | Credo's send of the presentation has completed. The verifier's acknowledgement (`done`) may follow. For a `verify.once` goal code, deleting the connection has started and is not awaited.                                                                                      | Writes "information sent" history. No navigation.                                                          |
| `onDeclined`          | The user confirmed Decline, or pressed Cancel on the loading view, and `declineRequest` has resolved.                                                                                                                                           | The record is `declined`. Final. Telling the verifier is best effort. The `verify.once` deletion has started.                                                                                                                                                                   | Writes "information not sent" history, then Home.                                                          |
| `onCancelled`         | The user gave up on a request the wallet can't answer, and `declineRequest` has resolved.                                                                                                                                                       | The record is `declined`. Final. The `verify.once` deletion has started. The "no information shared" view then shows, and `onDone` reports when it closes.                                                                                                                      | Writes "information not sent" history. No navigation.                                                      |
| `onEndedElsewhere`    | The record is seen as `declined` or `abandoned` and this feature didn't do it. Also on opening such a record.                                                                                                                                   | The exchange is over. An open question is abandoned.                                                                                                                                                                                                                            | Home.                                                                                                      |
| `onFailed`, `load`    | The record is missing once the proof list has finished loading (1034, once). Not while a share, decline or cancel is running, after one has succeeded, or after `onEndedElsewhere`. Or the credentials for the request couldn't be read (1043). | Nothing changed. With no record there is nothing to retry and the feature draws none of the request's controls, so the app is expected to leave. After a failed lookup the request is still open.                                                                               | Emits the error. On 1034, goes Home.                                                                       |
| `onFailed`, `share`   | `acceptRequest` or its preparation rejected (1027). The sending view closes.                                                                                                                                                                    | Not final. If the record is still `request-received`, nothing was sent, and the user can share again. If it is `presentation-sent`, the presentation was saved and may or may not have arrived, and it can't be shared again or declined. If the record has gone, 1034 follows. | Emits the error.                                                                                           |
| `onFailed`, `decline` | The decline rejected (1028).                                                                                                                                                                                                                    | The record is unchanged, and a one-time connection is not deleted. The request stays open; another try works only while the record is `request-received`. If the record has gone, 1034 follows.                                                                                 | Emits the error.                                                                                           |
| `onFailed`, `cancel`  | The same, from the cancel path (1028).                                                                                                                                                                                                          | The same. The "no information shared" view does not show. If the record has gone, 1034 follows.                                                                                                                                                                                 | Emits the error.                                                                                           |
| `onViewJson`          | The user asked for the raw data. Without the callback, the view offers no button.                                                                                                                                                               | Nothing changes. The text holds credential values, so never log it.                                                                                                                                                                                                             | `navigation.navigate` to the contact stack's `JSONDetails` with `jsonBlob`. Passed only in developer mode. |
| `onChooseCredential`  | The user asked to change a credential that has alternatives. Without the callback, the view offers no change.                                                                                                                                   | Nothing changes until the app answers. See [A question with no answer](#a-question-with-no-answer).                                                                                                                                                                             | Opens the `ProofChangeCredential` route.                                                                   |
| `onDone`, `onLeft`    | See [Proof request accept](#proof-request-accept). `onDone` also fires for Done on the "no information shared" view.                                                                                                                            |                                                                                                                                                                                                                                                                                 | Home.                                                                                                      |

`format` is there only so the wrapper can keep [#44](https://github.com/fullboar/bifold-wallet/issues/44)'s behaviour. The pull request that fixes #44 removes it from this file.

**Order.**

- `onFailed` for `load` with no record (1034) fires once, and only while no share, decline or cancel is running. It can follow `onFailed` for `share`, `decline` or `cancel` while the feature is mounted, and never follows `onShared`, `onDeclined`, `onCancelled` or `onEndedElsewhere`. This holds for one mounting of the feature.
- With a record, `onFailed` for `load` can fire more than once: the lookup runs again when the records change, and can fail again or succeed. With no matches loaded, the user can still cancel. The app must not treat it as the end of the exchange or leave the screen because of it. A lookup that a newer one has replaced reports nothing: if it fails, the failure is logged. The loading view stays until the newest lookup finishes.
- `onChooseCredential` and `onViewJson` can fire any number of times while no Share, Decline or Cancel is running.
- After Share: `onShared`, or `onFailed` for `share`, once. `onLeft` or `onDone` can come before either, because the sending view follows the record.
- After Decline: `onDeclined`, and nothing follows. Or `onFailed`.
- After Cancel: `onCancelled`, then `onDone`. Or `onFailed`.
- `onEndedElsewhere` fires at most once. It can follow `onShared` or a failed operation, if the verifier abandons the exchange. It never follows `onDeclined` or `onCancelled`.

## Proof request accept

```ts
type ProofRequestAcceptActions = { onDone: () => void; onLeft: () => void }
```

| Action   | Fires when                                                                                                                     | What is final                                                                                                                                                                                              | Old-screen wrapper                     |
| -------- | ------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- |
| `onDone` | The user pressed "Back to home" after the view showed the record as `presentation-sent` or `done`, or with `confirmationOnly`. | Nothing by itself. The record reaches `presentation-sent` before Credo sends, so the view can say "sent" while the send is still running or about to fail. `onShared` is the only signal that it was sent. | `useNavigation().getParent()` to Home. |
| `onLeft` | The user pressed it before the view showed either state.                                                                       | Not final. The share may still finish or fail, and `onShared` or `onFailed` still reports.                                                                                                                 | The same.                              |

**Order.** One of the two, when the user presses.

It reports no failure and never throws. Without `confirmationOnly`, a missing record counts as sending until the view has shown "sent", and after that it stays sent.

## Credential picker

```ts
type CredentialPickerActions = {
  onChosen: (credentialId: string) => void
  onFailed: (failure: Failure<'load'>) => void
}
```

| Action             | Fires when                                                                                                        | What is final                                                                                                          | Old-screen wrapper                                                                        |
| ------------------ | ----------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `onChosen`         | The user tapped a credential. It fires for each tap. The id is a stored credential record id, not an exchange id. | Nothing in Credo. The choice is the proof request's until it is shared. It takes the first reply and ignores the rest. | For the first tap only, calls the route's `onCredChange(id)`, then `navigation.goBack()`. |
| `onFailed`, `load` | The credentials for the request couldn't be read (1043).                                                          | Nothing changed.                                                                                                       | Emits the error.                                                                          |

**Order.** `onFailed` can fire more than once, because the lookup runs again when the records change, and after the picker is removed. A failure of a lookup that a newer one replaced is only logged. The user can back out, or choose from the cards that a successful lookup found. `onChosen` fires for each tap, so the app closes its picker on the first.

**What it shows.** A loading view while the proof record list loads, and then until the latest lookup has answered; an older one that answers late is ignored. After that, the cards, or `ProofRequest.NoCredentialsToChoose`, which is also announced to screen readers. The picker doesn't close itself.

| Case                                                                       | What the picker shows                                                                                |
| -------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| The lookup fails, or a waiting request's lookup answers with nothing       | The cards of an earlier lookup, which can still be chosen. Without any, the message.                 |
| The request is not `request-received`, or is not in the loaded record list | The message, and no cards. If the record comes back to `request-received`, the cards can return too. |
| The lookup holds none of the alternatives                                  | The message.                                                                                         |

The picker has no cancel control. Backing out is navigation, so the app answers `cancelled`.

## Arguments

Numbers are entries in [`state-ownership.md`](state-ownership.md#entries). Services are plain functions the app builds from its agent, and they follow the [service layer's rules](mvvm.md#layers). Their exact signatures are settled in each rework.

| Feature              | Ids and view inputs                                                | Services                                                                                                                                                                                                                                               | Supplied by the app                                                                                  | Stays with the wrapper or app                                                                                                                                  |
| -------------------- | ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Connection           | One of `oobRecordId`, `credentialId`, `proofId` (10)               | Find the out-of-band record; list connections                                                                                                                                                                                                          | `notifications` (6), `workflowInProgress` (5), and `timeoutMs` (`connectionTimerDelay`) for the view | `enableChat`, `autoRedirectConnectionToHome`, the OpenID URIs for the notification hook (10), history (4), monitor failure events (5), the Android back button |
| Credential offer     | `credentialId` (7)                                                 | Accept, decline, send problem report, find connection, offer format data, fill metadata (8), resolve the OCA bundle, goal code lookup, set the offer's attributes on the record (9) until [#124](https://github.com/fullboar/bifold-wallet/issues/124) | The network check, and `timeoutMs` (`connectionTimerDelay`) for the accept view                      | Tour (3), history (4) and the record's `createdAt` for it, the connection alert component, the `RecordLoading` animation                                       |
| Credential accept    | `visible`, `credentialId`, `confirmationOnly` (11)                 | Fill metadata (8)                                                                                                                                                                                                                                      | `timeoutMs` (`connectionTimerDelay`)                                                                 | The `CredentialAdded` and `CredentialPending` animations                                                                                                       |
| Proof request        | `proofId` (7)                                                      | Credentials for the request, request format data, accept, decline, send problem report, find and delete connection, resolve the OCA bundle, goal code and invitation lookups                                                                           | `contactNames` (1), `workflowInProgress` (5), `onViewJson` (2), the network check                    | Tour (3), history (4) and the record's `createdAt`, contact name and comment for it, monitor failures (5), the connection alert, the group-by-referent setting |
| Proof request accept | `visible`, `proofId`, `confirmationOnly` (11)                      | None                                                                                                                                                                                                                                                   | None                                                                                                 | The `SendingProof` and `SentProof` animations                                                                                                                  |
| Credential picker    | `proofId`, `selectedCredentialId`, `alternativeCredentialIds` (10) | Credentials for the request                                                                                                                                                                                                                            | None                                                                                                 | The group-by-referent setting                                                                                                                                  |

- **Notifications.** The connection logic reads six fields of each item: `type`, `id`, `connectionId`, `threadId`, `state` and `createdAt`. It skips everything that isn't a pending offer or proof request. Entry [6](state-ownership.md#6-the-notification-list) has the matching rules.
- **`timeoutMs` for the connection feature** is a prop of the default view, not a ViewModel argument, because the timer is the loading view's. A wallet with its own view calls the ViewModel's `handleTimedOut` from its own timer.
- **`visible` and `confirmationOnly`.** Both accept features are modals shown by `visible`. While it is false they draw nothing, run no timer and report nothing, but a credential that arrives still has its metadata restored. Without `confirmationOnly`, both count a missing record as not finished: the credential accept view waits until the credential has been delivered, and the proof request accept view keeps sending until it has shown "sent". Once finished, each stays so and the action is `onDone`. Neither throws. With `confirmationOnly` no record is required: the finished state shows at once, and the only action is `onDone`. If the id does name a delivered credential, its metadata is still restored. The record providers must still be mounted. A caller with no exchange record passes an empty id, as both OpenID screens do. Today's `CredentialOfferAccept` and `ProofRequestAccept` keep these three props, so those callers don't change.
- **The connection alert component and the animations** are drawn by the view, so they are props of the default view, not ViewModel arguments. The wrapper passes the registered alert, and the animations from `useAnimatedComponents()`. The offer and proof views also take the animations of the accept views they draw.
- **The group-by-referent setting** changes what the credential lookup returns, so the app builds it into that service. The proof request and the picker must be given the same one.

No pilot feature changes an app-owned value, so none is reported through a callback. The wrapper writes history from the actions, and starts a tour and marks it seen when its screen has focus ([owner decisions](state-ownership.md#owner-decisions) 3 and 4). The credential choice is the package's (10).

## A question with no answer

```ts
type ChooseCredentialRequest = {
  proofId: string
  selectedCredentialId: string
  alternativeCredentialIds: string[] // stored credential record ids, including the selected one
}
type ChooseCredentialReply = { status: 'chosen'; credentialId: string } | { status: 'cancelled' }
```

The app implements `onChooseCredential`, so the app settles the promise. The feature never blocks on it.

**A question is open from the call until the first of these:** the app replies; the user starts Share, Decline or Cancel; a newer question is asked; the feature ends or is removed. Starting an operation abandons the question and fixes the selection. A failed operation does not reopen it; the user asks again. A reply to a question that is no longer open is ignored: no change, no report, no error. So is a reply that arrives when the request's record exists and is no longer `request-received`, whether the question was asked before or after it moved on. With no record, the reply is kept.

| Case                                                                  | Who settles the promise                                           | Exact outcome                                                                                                                                                      |
| --------------------------------------------------------------------- | ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Chosen                                                                | The app, with `chosen`                                            | The feature swaps the chosen id in for the ids in `alternativeCredentialIds` and changes nothing else. That credential is the one shared. Nothing is reported.     |
| The user backs out                                                    | The app, with `cancelled`                                         | The selection is unchanged. No error and no report.                                                                                                                |
| The user starts Share, Decline or Cancel                              | Nobody has to                                                     | Abandoned. The operation uses the selection as it was.                                                                                                             |
| The wallet locks                                                      | Nobody has to. The app may answer `cancelled` or drop the promise | The app removes its screens and shuts the agent down, so the feature is gone. The selection is lost. Reopening the request reads whatever state Credo has by then. |
| The exchange ends                                                     | Nobody has to                                                     | The feature reports `onEndedElsewhere` once and abandons the question. It can't close the picker; the app does that when it handles the action.                    |
| The record reaches `presentation-sent` or `done` without a press here | Nobody has to                                                     | A reply is ignored: the selection doesn't change. Nothing is reported.                                                                                             |
| The record goes missing                                               | The app                                                           | The question stays open: 1034 doesn't abandon it. A reply is kept, and shows once the record is back in `request-received` and its lookup succeeds.                |
| The feature is removed                                                | Nobody has to                                                     | Abandoned.                                                                                                                                                         |
| Asked again while open                                                | The app, for the newer one                                        | The older question is abandoned.                                                                                                                                   |
| The app rejects, or names an id that isn't an alternative             | Treated as `cancelled`                                            | Logged without credential data. Nothing is reported.                                                                                                               |

**Today's wrapper** resolves `chosen` from `onCredChange`. It resolves `cancelled` when its screen regains focus with the question still open. When the record ends elsewhere or is missing, it goes Home, which also removes the picker.

## Until fixed

Each line is what the wrapper or view still does that differs from the tables.

- **[#40](https://github.com/fullboar/bifold-wallet/issues/40):**
  - The proof request sends the problem report before the decline, so a failed report fires `onFailed` and nothing is declined. A fix can't just swap the order: without a connection, Credo rejects a report once the record is `declined`, so Cancel still sends it first, and declines even if it fails.
  - On `onFailed` for `decline`, the wrapper still goes Home.
  - Cancel opens the "no information shared" view before the decline runs, so `onDone` can arrive before `onCancelled` or `onFailed`. After `onFailed` for `cancel` the view stays up with Done available, and Done leaves the request undeclined.
  - Done pressed while those calls are still running goes Home through the parent of the `useNavigation()` hook, not of the `navigation` prop.
- **[#41](https://github.com/fullboar/bifold-wallet/issues/41):** the proof view also draws its own error box when the record leaves `request-received` for any state but `declined` or `abandoned`, including after `onShared` and beside `onFailed`.
- **[#42](https://github.com/fullboar/bifold-wallet/issues/42):** Cancel on the proof request's loading view also opens the decline confirmation.
- **[#44](https://github.com/fullboar/bifold-wallet/issues/44):** the wrapper writes no history for a `presentationExchange` share. It writes none on `onCancelled`, and writes one on `onFailed` for `decline`.
- **[#56](https://github.com/fullboar/bifold-wallet/issues/56):** the wrapper doesn't log a failed history write.
- **[#70](https://github.com/fullboar/bifold-wallet/issues/70):** the `Connection` and `ProofRequest` wrappers both emit a monitor's failure.
- **[#107](https://github.com/fullboar/bifold-wallet/issues/107):** if preparing an offer for display fails, the failure is logged but not reported, and the view loads forever.
- **[#108](https://github.com/fullboar/bifold-wallet/issues/108):** when a send fails after Credo has saved the new state, the views still offer a retry or a decline that can't work.
- **[#111](https://github.com/fullboar/bifold-wallet/issues/111):** a credential offered as an alternative may not answer everything the replaced one did. Choosing it can leave part of the request unanswered, and Share disappears.
- **[#115](https://github.com/fullboar/bifold-wallet/issues/115):** the cards on the offer and proof views do their own bundle lookup. A failure there is unhandled and is not reported through `onFailed`.
- **[#128](https://github.com/fullboar/bifold-wallet/issues/128):** after a cancel or a decline fails, the proof request doesn't fire `onEndedElsewhere` if the verifier then ends the request, unless a new `request-received` record arrives first.
- **[#134](https://github.com/fullboar/bifold-wallet/issues/134):** while a workflow runs after "ready", Cancel can be pressed again and a timeout can follow it. After `onConnected` or `onCancelled`, a workflow that starts brings the loading view back, with its Cancel and timer.
- **[#135](https://github.com/fullboar/bifold-wallet/issues/135):** the `Connection` wrapper misses a workflow that started before it opened. The logic takes the flag, so a wallet that passes its own doesn't.
- **[#180](https://github.com/fullboar/bifold-wallet/issues/180):** when a request ends elsewhere, the wrapper goes Home without stopping its tour.
- **A failed first read of a record list** (what [#116](https://github.com/fullboar/bifold-wallet/issues/116) left): the provider logs it, and its list stays empty and loading until the agent changes again or the provider remounts. With an empty list, the hooks that read by id find nothing. The offer shows its loading animation and the proof request its loading view without Cancel, and neither reports anything: `onFailed` for `load` never fires, because the list never finishes loading. The credential accept view keeps waiting, and the proof request accept view keeps sending. With the connection list stuck, the offer's contact name falls back to the bundle's issuer name or the connection id, and its connection alert never shows. The proof view's header then names the invitation's label or "a contact", and its connection alert never shows either.
- **The offer's goal code lookup** isn't cancelled when a newer one starts, so an older one that finishes last overwrites it.
- **[#124](https://github.com/fullboar/bifold-wallet/issues/124):** the offer still writes its values to the shared record, through a service its wrapper supplies.

## Checklist

- [ ] Every way out of the feature is an action in this file, or the app removing it.
- [ ] Each outcome action fires once, after its Credo call has resolved, and its "what is final" cell is true of the code.
- [ ] A failure is reported through `onFailed` with its operation, and shown once.
- [ ] Nothing the app owns is read or written except through an argument or a callback.
- [ ] A question can be answered "cancelled", and a reply after it has closed changes nothing.
- [ ] A difference from the tables has a line under [Until fixed](#until-fixed).
