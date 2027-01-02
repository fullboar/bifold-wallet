# Feature Actions Guide

Read before reworking a pilot or OpenID screen, or wiring one of those features into a wallet. It lists what each feature reports, what it takes as arguments, and what happens to a question with no answer. The sections from [Connection](#connection) to [Credential picker](#credential-picker) replace `Connection`, `CredentialOffer`, `CredentialOfferAccept`, `ProofRequest`, `ProofRequestAccept` and `ProofChangeCredential`, in that order. [OpenID features](#openid-features) covers the OpenID screens.

**Status: agreed in [#92](https://github.com/fullboar/bifold-wallet/issues/92). The OpenID sections were agreed in [#237](https://github.com/fullboar/bifold-wallet/issues/237). Of those, loading, the [credential offer](#openid-credential-offer), [credential details](#openid-credential-details) and [opening a replacement](#opening-a-replacement-credential) are built.**

## Common rules

```ts
/** `operation` tells the app which step failed, for example a decline or a share. */
type Failure<Operation extends string> = { error: BifoldError; operation: Operation }
```

The package root exports `Failure` as `FeatureFailure`, and the default views as `ConnectionView`, `CredentialOfferView`, `CredentialOfferAcceptView`, `ProofRequestView`, `ProofRequestAcceptView` and `CredentialPickerView`. It also exports `CredentialErrors`, the values in a card's `errors`.

- **An outcome action fires once, when its call has resolved**, not when the button is pressed. These are the offer's `onAccepted` and `onDeclined`, the proof request's `onShared`, `onDeclined` and `onCancelled`, and OpenID credential details' `onRemoved`. An outcome with no call to wait for, such as declining or dismissing an OpenID proof request, fires at once when the user does it. The tables say when every other action fires, and which can repeat.
- **Each table says what is final, in its feature's own terms.** For accepting a DIDComm offer or sharing a DIDComm proof, that is a completed send. For an OpenID offer it is a credential saved in the wallet, for an OpenID share the verifier's answer, and for a removal the deletion.
- **The feature reports a failure through `onFailed` and shows nothing itself** ([`error-handling.md`](error-handling.md)). Today's wrapper emits `ERROR_ADDED` with the same error. The OpenID loading wrapper shows it full screen instead.
- **A failed problem report, connection deletion or history write never reverses an outcome and never reaches `onFailed`.** The feature logs the first two, without record contents. The wrapper logs a failed history write.
- **The app shows a feature only once its agent is ready.**
- **When the app removes a feature** ([`navigation.md`](navigation.md#rules), rule 10):
  - **While idle:** nothing is reported and no record changes.
  - **With an operation in flight:** the operation is not stopped. If its call settles, the outcome is reported as usual, so the app must tolerate a report after it has moved on. Best-effort work that follows an outcome, such as a problem report or a connection deletion, continues too. After a lock the agent is shut down, and the call may reject or never settle. OpenID loading is the exception: a load that finishes after the feature is removed reports nothing.
  - **With a question open:** the question is abandoned, and a later reply is ignored.
- **Pass-through.** The offer view draws the accept view, and the proof view draws the sending view. Their `onDone` and `onLeft` are passed through under the same names. The OpenID views draw them with `confirmationOnly`, after the outcome, so they pass through `onDone` only.
- **The network check is the app's.** It is `() => boolean`, a yes-or-no check and not a service ([`mvvm.md`](mvvm.md#viewmodel-shape)). The app may show its own UI before it answers, as today's does. When it says no, Accept and Share do nothing and report nothing. The OpenID features take none, because today's screens make none.
- **The tables state what each action means.** Where a bug still makes the code differ, see [Until fixed](#until-fixed). The last column says what the wrapper that keeps the old screen working does.

### Saved exchange records

These apply only to a feature that reads a saved exchange record by id: the DIDComm offer, proof request, accept views and picker. An OpenID offer or presentation request is an object in memory. It has no missing-record report (1035, 1034), no `onEndedElsewhere`, and no record state to check before another try.

- **The resolved call is the only signal that a message was sent.** It means Credo's send call completed, not that the other side received the message, which may only be queued for pickup. A rejected call doesn't prove that nothing arrived. Credo saves the record's new state before it sends. A view that follows the record can move on, and `onDone` can fire, before `onAccepted` or `onShared`, or before `onFailed`.
- **A failed operation can be tried again only while the record is still `offer-received` or `request-received`.** Once the record has moved on, Credo rejects another accept and a decline. The app can read the record to tell which case it is in.
- **Loading is not missing.** `onFailed` for `load` waits until the record lists have loaded.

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

| Action                | Fires when                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | What is final                                                                                                                                                                                                                                                                                    | Old-screen wrapper                                                                                                                                                            |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `onConnected`         | A connection record exists for the invitation, new or reused, and the goal code is missing or not `aries.vc.issue`, `aries.vc.verify` or `aries.vc.verify.once`. A reused one counts only once the agent has answered, or asking it has failed. It does not wait for an offer or request.                                                                                                                                                                                                                                                                                                                                                                  | The record exists. Its exchange may not have reached `completed`. The feature is finished.                                                                                                                                                                                                       | Chat on: resets the parent to the tab stack with `Chat` for `connectionId`. Chat off: Home, and the "connection completed" toast. An unhandled goal code is treated the same. |
| `onOfferReady`        | The pending offer that belongs to this invitation is in the app's notification list, or the feature was opened with `credentialId`. It fires whatever `workflowInProgress` says. An offer on a thread the invitation lists is matched by that thread, and the goal code isn't checked. While no connection, or only a reused one, is known for the invitation, the feature first waits for the agent's answer, or for its failure. With a goal code that is missing or not handled, the thread decides only when that finished lookup found no connection. `connectionId` is the invitation's connection, or the offer's own when the invitation has none. | The offer is waiting and nothing is accepted. With `credentialId`, nothing is checked. The feature keeps running only to show its loading view while `workflowInProgress` is true, until `onCancelled`.                                                                                          | Sets the title to the `Screens.CredentialOffer` text and draws `CredentialOffer` inside itself.                                                                               |
| `onProofRequestReady` | The same for a proof request, including the wait for the agent's answer. Or opened with `proofId`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | The same. `connectionId` is absent for a connectionless request.                                                                                                                                                                                                                                 | Sets the title to the `Screens.ProofRequest` text and draws `ProofRequest` inside itself.                                                                                     |
| `onCancelled`         | The user pressed Cancel on the loading view, while connecting or while a workflow runs after "ready".                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | Nothing is undone. The connection may exist or still complete. An offer or request may still arrive, or stays pending undeclined, and shows in the app's notifications. The feature is finished. While `workflowInProgress` is true it draws nothing, neither its loading view nor its children. | Home.                                                                                                                                                                         |
| `onTimedOut`          | The loading view has been up without a break for `timeoutMs` (default 10,000; 0 turns the timer off). It fires once for each such stretch, so it can fire again if loading comes back for a workflow after "ready".                                                                                                                                                                                                                                                                                                                                                                                                                                        | Nothing has ended, and the feature keeps waiting.                                                                                                                                                                                                                                                | Home when `autoRedirectConnectionToHome` is on. If no other action had fired, stays blank unless then given a `proofId` or `credentialId`. Otherwise nothing.                 |

**Order.** At most one of `onConnected`, `onOfferReady` and `onProofRequestReady` fires, once. `onTimedOut` can come before it, and again after a "ready". `onCancelled` fires at most once, before any of them or after a "ready", and nothing follows it. Nothing follows `onConnected`. After either, the loading view does not show again. Opened with `credentialId` or `proofId`, the "ready" fires once for each id. An id given later, also after `onConnected` or `onCancelled`, opens the feature again: its "ready" fires and the order starts again from it. With the default view, every new invitation starts with a fresh screen, and the order starts again with it.

**Connection history.** Each time it is opened, the wrapper writes at most one record for each invitation, on the first of these: `onConnected`, a "ready", `onCancelled`, or an `onTimedOut` that goes Home. The record is for the `connectionId` that action reports, read from the agent. It writes none when the action reports no connection, when the invitation reused that connection instead of creating it (handshake reuse or same-DID reuse), when the goal code is `aries.vc.verify.once`, or when the connection or the invitation can't be found or read. A later action never adds one.

There is no `onFailed`: an invitation that leads nowhere keeps loading until the user cancels.

**Replacing the offer or proof screen.** The connection feature never draws an offer or a proof request. A wallet renders Bifold's connection view with its own callbacks and maps `onOfferReady` or `onProofRequestReady` to its own screen, drawn in place or as its own route. The view draws what it is given as `children` once it is no longer loading, except while the feature is finished and a workflow runs. Today's `Connection` export maps them to today's `CredentialOffer` and `ProofRequest`.

An app that draws its own offer or proof request screen gives it a `key` of the record id, and clears the ready id when a new invitation opens.

An app that shows Bifold's `ProofRequest` inside its own connection screen leaves raising attestation failures to `ProofRequest` while that is showing, and raises them itself the rest of the time. `toAttestationFailure` turns what the monitor sent into an error the error box can show.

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

| Action                | Fires when                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | What is final                                                                                                                                                                                                                                                                     | Old-screen wrapper                                          |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| `onAccepted`          | `acceptOffer` has resolved. The accept view has been up since the press.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | Credo's send of the credential request has completed. The credential may not have arrived, and may never. The offer can no longer be declined.                                                                                                                                    | Writes "card accepted" history when enabled. No navigation. |
| `onDeclined`          | `declineOffer` has resolved. The confirmation closes.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | The record is `declined`. Final: it can't be accepted or declined again. Telling the issuer is best effort. The connection lookup has started and is not awaited. The problem report follows it when there is a connection.                                                       | Writes "card declined" history, then Home.                  |
| `onFailed`, `load`    | The record is missing once the credential list has finished loading (1035, once). Not while an accept or decline is running, after one has succeeded, or while the accept view is showing. Or the offer couldn't be prepared for display (1051, or the code of a thrown `BifoldError`), once until preparing works again. Not during an accept or decline, even one that then fails, nor after one has succeeded: that is only logged. While the decline confirmation is open it waits for the user to close it, and is dropped if the user confirms, the record goes, or a newer run of preparing starts, which reports its own failure. | Nothing changed. With no record there is nothing to retry and the feature draws no offer controls, so the app is expected to leave. If only preparing the display failed, the offer can be declined, and can't be accepted until preparing works.                                 | Emits the error. On 1035, goes Home.                        |
| `onFailed`, `accept`  | `acceptOffer` rejected (1024). The accept view closes.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | Not final. If the record is still `offer-received`, nothing was sent, and the user can accept again or decline. If it is `request-sent`, the request was saved and may or may not have arrived, and it can't be accepted again or declined. If the record has gone, 1035 follows. | Emits the error.                                            |
| `onFailed`, `decline` | `declineOffer` rejected (1025, or the code of a thrown `BifoldError`). The confirmation closes.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | The record is unchanged, and the offer stays with Accept and Decline. Another try works only while the record is `offer-received`. If the record has gone, 1035 follows.                                                                                                          | Emits the error.                                            |

**Order.**

- `onFailed` for `load` with no record (1035) fires once. It can follow `onFailed` for `accept` or `decline` when the record has gone. A missing record never makes the app leave during an accept or decline; the user can still leave through the accept view. This holds for one mounting of the feature.
- With a record, `onFailed` for `load` (1051) can fire again only after preparing has worked in between. The user can still decline, and can accept once preparing works. The app must not treat it as the end of the exchange or leave the screen because of it.
- The ViewModel's `isPrepared` is true when the newest preparation has finished and worked. It is false while one is running or due, after one has failed, and without a record. A record that has moved on without a credential starts none, so only a run already under way can change the value. A replaced service function starts another run, up to five runs for one record object and language. `handleAccept` does nothing unless it is true; the default view disables Accept and draws no card, and a wallet's own view should do the same.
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
| `onDeclined`          | The user confirmed Decline, or pressed Cancel on the loading view, and `declineRequest` has resolved.                                                                                                                                           | The decline is saved: the record is `declined`. Final. In the background, and not awaited: the connection lookup, then the problem report when there is a connection, then the `verify.once` deletion. An app shouldn't shut its agent down on `onDeclined`.                    | Writes "information not sent" history, then Home.                                                          |
| `onCancelled`         | The user gave up on a request the wallet can't answer, and `declineRequest` has resolved. The "no information shared" view has been up since the press.                                                                                         | The record is `declined`. Final. The `verify.once` deletion has started. `onDone` reports when that view closes.                                                                                                                                                                | Writes "information not sent" history. No navigation.                                                      |
| `onEndedElsewhere`    | The record is seen as `declined` or `abandoned` and this feature didn't do it. Also on opening such a record. While its own decline or cancel is running it waits: after a failure it fires, after a success it doesn't.                        | The exchange is over. An open question is abandoned.                                                                                                                                                                                                                            | Home.                                                                                                      |
| `onFailed`, `load`    | The record is missing once the proof list has finished loading (1034, once). Not while a share, decline or cancel is running, after one has succeeded, or after `onEndedElsewhere`. Or the credentials for the request couldn't be read (1043). | Nothing changed. With no record there is nothing to retry and the feature draws none of the request's controls, so the app is expected to leave. After a failed lookup the request is still open.                                                                               | Emits the error. On 1034, goes Home.                                                                       |
| `onFailed`, `share`   | `acceptRequest` or its preparation rejected (1027). The sending view closes.                                                                                                                                                                    | Not final. If the record is still `request-received`, nothing was sent, and the user can share again. If it is `presentation-sent`, the presentation was saved and may or may not have arrived, and it can't be shared again or declined. If the record has gone, 1034 follows. | Emits the error.                                                                                           |
| `onFailed`, `decline` | `declineRequest` rejected (1028, or the code of a thrown `BifoldError`). The confirmation closes.                                                                                                                                               | The record is unchanged, nothing was sent to the verifier, and a one-time connection is not deleted. The request stays open; another try works only while the record is `request-received`. If the record has gone, 1034 follows.                                               | Emits the error.                                                                                           |
| `onFailed`, `cancel`  | The same, from the cancel path. The "no information shared" view closes.                                                                                                                                                                        | The record is unchanged and a one-time connection is kept. Another try works only while it is `request-received`. The problem report has already been tried: one that was sent can't be taken back, and another try sends another. If the record has gone, 1034 follows.        | Emits the error.                                                                                           |
| `onViewJson`          | The user asked for the raw data. Without the callback, the view offers no button.                                                                                                                                                               | Nothing changes. The text holds credential values, so never log it.                                                                                                                                                                                                             | `navigation.navigate` to the contact stack's `JSONDetails` with `jsonBlob`. Passed only in developer mode. |
| `onChooseCredential`  | The user asked to change a credential that has alternatives. Without the callback, the view offers no change.                                                                                                                                   | Nothing changes until the app answers. See [A question with no answer](#a-question-with-no-answer).                                                                                                                                                                             | Opens the `ProofChangeCredential` route.                                                                   |
| `onDone`, `onLeft`    | See [Proof request accept](#proof-request-accept). `onDone` also fires for Done on the "no information shared" view.                                                                                                                            |                                                                                                                                                                                                                                                                                 | Home.                                                                                                      |

`format` is there only so the wrapper can keep [#44](https://github.com/fullboar/bifold-wallet/issues/44)'s behaviour. The pull request that fixes #44 removes it from this file.

**Order.**

- `onFailed` for `load` with no record (1034) fires once, and only while no share, decline or cancel is running. It can follow `onFailed` for `share`, `decline` or `cancel` while the feature is mounted, and never follows `onShared`, `onDeclined`, `onCancelled` or `onEndedElsewhere`. This holds for one mounting of the feature.
- With a record, `onFailed` for `load` can fire more than once: the lookup runs again when the records change, and can fail again or succeed. With no matches loaded, the user can still cancel. The app must not treat it as the end of the exchange or leave the screen because of it. A lookup that a newer one has replaced reports nothing: if it fails, the failure is logged. The loading view stays until the newest lookup finishes.
- `onChooseCredential` and `onViewJson` can fire any number of times while no Share, Decline or Cancel is running.
- Share, Decline and Cancel do nothing while one of them is running: a press starts nothing, asks no network check and reports nothing. After one fails, or the network check says no, each can be pressed again. After one succeeds, none of them does anything more for that request. While one is running, and after one has succeeded, the Decline button opens no confirmation; an open one can still be closed. This holds for one mounting of the feature.
- After Share: `onShared`, or `onFailed` for `share`, once. `onLeft` or `onDone` can come before either, because the sending view follows the record.
- After Decline: `onDeclined`, and nothing follows. Or `onFailed`.
- After Cancel: `onCancelled`, or `onFailed` for `cancel`, once. `onDone` can come before either.
- `onEndedElsewhere` fires at most once. It can follow `onShared` or a failed operation, if the verifier abandons the exchange. If the request ended while a decline or cancel was running, it follows that operation's `onFailed`, as long as the record is still there; if it has gone, 1034 follows instead. It never follows `onDeclined` or `onCancelled`.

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

## OpenID features

_Only loading, in [`features/openid-loading/`](../../packages/core/src/features/openid-loading/), the [credential offer](#openid-credential-offer), in [`features/openid-credential-offer/`](../../packages/core/src/features/openid-credential-offer/), [credential details](#openid-credential-details), and [opening a replacement](#opening-a-replacement-credential), in [`features/openid-replacement/`](../../packages/core/src/features/openid-replacement/), are built. Each rework checks its section against the code. Type names are working names until the exports are agreed._

These replace `OpenIDConnection`, `OpenIDCredentialOffer`, `OpenIDProofPresentation`, `OpenIDProofCredentialSelect` and `OpenIDCredentialDetails`. "Old-screen wrapper" is what each screen does today, which its rework keeps. Text that starts with "New in" is a change, and names the issue that makes it.

- **Shared with the DIDComm features:** the action names, with the same meanings; `Failure`, with the operations `load`, `accept` and `share`, and a new `remove`; the [common rules](#common-rules), less those for [saved exchange records](#saved-exchange-records); the [rules for any question](#a-question-with-no-answer); and the two accept views.
- **Separate:** each feature's actions, result and question types, its services, its ViewModel and its view. No DIDComm type changes.
- **Not used:** `onConnected`, `onTimedOut`, `onLeft`, `onEndedElsewhere`, `onViewJson`, and `onFailed` for `decline` and `cancel`.
- **Objects as arguments.** A feature takes an id when the thing is saved, and the object when it isn't. An OpenID offer and an OpenID presentation request exist only in memory, so loading reports the object, and the offer and the proof request take it. One mounting still handles one object. The default view keys its content by the object's own id when it has one, as an offered credential does. A presentation request has none, so the view gives each request object a number the first time it sees it. The number is held against the object, not on it, so the same object always has the same key. A new presentation request object, or an offer with a new id, is a new screen, even when it comes from the same link, so pass the same object for as long as it is the same offer or request.
- **Removing the offer or the proof request drops the object.** There is no saved offer or request to come back to. Only a replacement credential can be opened again, from its notification.
- **A display failure** is `onFailed` for `load` on the offer, the proof request and the picker. On the offer it is reported at most once for one mounting, and never once Accept has started a save. On the others it is reported once, and again only after preparing has worked in between. It is not reported while an accept or a share is running.
- **A transaction code is not supported.** An offer that needs one can't be opened, and loading reports `onFailed`, as today. When the step is added, loading will ask for the code as a [question](#a-question-with-no-answer).

### OpenID loading

```ts
type OpenIDLoadingActions = {
  onOfferReady: (result: { credential: OpenIDCredentialRecord }) => void
  onProofRequestReady: (result: { request: OpenId4VPRequestRecord }) => void
  onFailed: (failure: Failure<'load'>) => void
}
```

| Action                | Fires when                                                                                                                                      | What is final                                                                                                                    | Old-screen wrapper                                                                                                                             |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `onOfferReady`        | The offer link has been opened.                                                                                                                 | The offered credential is not saved in the wallet. The feature is finished, and shows its loading view until the app removes it. | `navigation.replace` to `OpenIDCredentialOffer` with the credential.                                                                           |
| `onProofRequestReady` | The presentation request link has been opened, and the request matched against the wallet's credentials.                                        | No credential has been shared. The feature is finished.                                                                          | `navigation.replace` to `OpenIDProofPresentation` with the request.                                                                            |
| `onFailed`, `load`    | The link couldn't be opened (1043 for both kinds of link). This includes an offer that needs a transaction code. The error has a fixed message. | Final for this mounting: the feature doesn't try again.                                                                          | Shows the error full screen. With generic error messages off, it shows the translated text instead of the technical one. Its button goes Home. |

**Order.** One mounting loads one link, once, and the default view is keyed by the link. While it stays mounted, one of the three fires when the load ends, or, for a load that ends while the feature is hidden by Suspense, as `react-freeze` does, when it shows again. Nothing follows. A link that never answers reports nothing. To load a link again, mount the feature again. After the app removes the feature, nothing is reported: a load still running is not stopped, and its result is dropped.

There is no `onCancelled` and no `onTimedOut`. The loading view has no Cancel and no time limit, and the wrapper swallows the Android back button. A wallet with its own screen stops waiting by removing the feature. The wrapper waits for its agent before it starts the load.

### OpenID credential offer

```ts
type OpenIDCredentialOfferResult = { credentialId: string }

type OpenIDCredentialOfferActions = {
  onAccepted: (result: OpenIDCredentialOfferResult) => void
  onDeclined: (result: OpenIDCredentialOfferResult) => void
  onDone: () => void
  onFailed: (failure: Failure<'load' | 'accept'>) => void
}
```

`credentialId` is the offered credential's id, and after `onAccepted` the id it is saved under.

| Action               | Fires when                                                                                                                                        | What is final                                                                                                                | Old-screen wrapper                                    |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| `onAccepted`         | The save has resolved. For a replacement, the older credential has been removed too, if it was found.                                             | The credential is in the wallet, and the offer can no longer be declined. The accept view shows from now, as a confirmation. | No navigation.                                        |
| `onDeclined`         | The user confirmed Decline. For a replacement, its notification has been cleared first, which is local work. It still fires if clearing it fails. | The offered credential is not saved, and the offer is gone. For a replacement, the older credential stays. Final.            | Home.                                                 |
| `onDone`             | The user pressed Done on the accept view.                                                                                                         | The credential is in the wallet.                                                                                             | `useNavigation().getParent()` to the credential list. |
| `onFailed`, `load`   | The offer couldn't be prepared for display (1053, a new code), and no save has been started.                                                      | Nothing changed. The offer can't be accepted, and can still be declined.                                                     | Emits the error.                                      |
| `onFailed`, `accept` | The save rejected (1024).                                                                                                                         | Not final. The offer stays, with Accept and Decline. For a replacement, the new credential may already be saved.             | Emits the error.                                      |

**Order.**

- After each press of Accept that starts a save: `onAccepted`, or `onFailed` for `accept`, once. While a save is running, Accept and Decline do nothing.
- While the decline confirmation is open, Accept does nothing, although neither button looks disabled. Pressing Decline again closes it. Confirm does nothing unless it is open.
- `onFailed` for `load` fires at most once for one mounting. It waits while the decline confirmation is open, and is dropped if the user confirms. Once Accept has started a save, a failure to prepare is only logged, even if that save then fails, so it can't replace the save's own error. Accept still goes off. A press of Accept that starts no save changes nothing.
- `onDone` follows `onAccepted` only.
- After Decline: `onDeclined`, and nothing follows. It never follows `onAccepted`, and `onAccepted` never follows it.

### OpenID proof request

```ts
type OpenIDProofRequestResult = { verifierHostName?: string }

type OpenIDProofRequestActions = {
  onShared: (result: OpenIDProofRequestResult) => void
  onDeclined: (result: OpenIDProofRequestResult) => void
  onCancelled: (result: OpenIDProofRequestResult) => void
  onRedirect: (result: { url: string }) => void
  onDone: () => void
  onFailed: (failure: Failure<'load' | 'share'>) => void
  onChooseCredential?: (request: OpenIDChooseCredentialRequest) => Promise<OpenIDChooseCredentialReply>
}
```

`verifierHostName` is the host the answer is sent to, which the view shows as the verifier.

| Action               | Fires when                                                                                                                                                   | What is final                                                                                                                                                                        | Old-screen wrapper                                         |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------- |
| `onShared`           | The share has resolved.                                                                                                                                      | The presentation was sent, and the verifier did not answer with an error. The sending view shows from now, as a confirmation.                                                        | No navigation.                                             |
| `onRedirect`         | The verifier returned an address to open.                                                                                                                    | Nothing by itself. The feature opens nothing: the app does.                                                                                                                          | Opens the address.                                         |
| `onDeclined`         | The user confirmed Decline. There is no call to wait for.                                                                                                    | Declining sends the verifier nothing. The request is gone. Final.                                                                                                                    | Home.                                                      |
| `onCancelled`        | The user pressed Dismiss. The view offers it in place of Send and Decline when the wallet can't answer the request, and while no credential is selected yet. | Dismissing sends the verifier nothing. The request is gone. Final.                                                                                                                   | Home.                                                      |
| `onDone`             | The user pressed "Back to home" on the sending view.                                                                                                         | Nothing more.                                                                                                                                                                        | `useNavigation().getParent()` to Home.                     |
| `onFailed`, `load`   | The request, or a credential that matches it, couldn't be prepared for display (1043).                                                                       | Nothing changed. What the view offers then is settled in [#242](https://github.com/fullboar/bifold-wallet/issues/242).                                                               | New in #242: emits the error. Today the screen emits none. |
| `onFailed`, `share`  | The share rejected (1027).                                                                                                                                   | Not final. The presentation may or may not have reached the verifier. The request stays, and the user can send again or decline. Whether another try can work is up to the verifier. | Emits the error.                                           |
| `onChooseCredential` | The user asked to use another credential for an entry that has more than one. Without the callback, the view offers no change.                               | Nothing changes until the app answers. See [A question with no answer](#a-question-with-no-answer).                                                                                  | Opens the `OpenIDProofCredentialSelect` route.             |

**Order.**

- After each press of Send that starts a share: `onShared`, or `onFailed` for `share`, once. While a share is running, Send, Decline and Dismiss do nothing.
- The order of `onRedirect` is settled in #242.
- `onDone` follows `onShared` only.
- After Decline or Dismiss: `onDeclined` or `onCancelled`, and nothing follows. Neither follows `onShared`.
- `onChooseCredential` can fire any number of times while no share is running.

### OpenID credential picker

```ts
type OpenIDCredentialPickerActions = {
  onChosen: (credentialId: string) => void
  onFailed: (failure: Failure<'load'>) => void
}
```

| Action             | Fires when                                           | What is final                                                                                                          | Old-screen wrapper                                                                                                                             |
| ------------------ | ---------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `onChosen`         | The user tapped a credential. It fires for each tap. | Nothing is saved. The choice is the proof request's until it is shared. It takes the first reply and ignores the rest. | Calls the route's `onCredChange` with the entry, the id and its claim format, then `navigation.goBack()`. New in #243: for the first tap only. |
| `onFailed`, `load` | The alternatives couldn't be read (1043).            | Nothing changed, and the question stays open.                                                                          | New in #243: emits the error. Today nothing is shown.                                                                                          |

The picker has no cancel control. Backing out is navigation, so the app answers `cancelled`. Its view is keyed by the entry and its alternatives.

### OpenID credential details

```ts
type OpenIDCredentialDetailsActions = {
  onRemoved: (result: { credentialId: string }) => void
  onFailed: (failure: Failure<'load' | 'remove'>) => void
}

type OpenIDCredentialDetailsServices = {
  getCredential: (credentialId: string, type: OpenIDCredentialType) => Promise<OpenIDCredentialRecord>
  removeCredential: (credential: OpenIDCredentialRecord) => Promise<void>
}
```

| Action               | Fires when                                                                                             | What is final                                                                                                   | Old-screen wrapper                        |
| -------------------- | ------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------- | ----------------------------------------- |
| `onRemoved`          | The user confirmed Remove, and the removal has resolved.                                               | The credential is deleted from the wallet, and its refresh notifications are cleared. Final.                    | `navigation.pop()`.                       |
| `onFailed`, `load`   | The credential wasn't found (1035 today), or couldn't be prepared for display (1034 today). Once each. | Nothing changed. Without a credential the feature draws no card and no Remove, so the app is expected to leave. | Emits the error, and stays on the screen. |
| `onFailed`, `remove` | The removal rejected (1032, or the code of a thrown `BifoldError`).                                    | The credential is still in the wallet with its refresh notifications, and the user can remove again.            | Emits the error.                          |

**Order.** `onRemoved` fires once, and nothing follows. While a removal is running, Remove does nothing. `onFailed` for `remove` can fire once for each try.

- One mounting reads the credential once. A language change works the display out again without another read.
- The removal starts half a second after Remove is confirmed.
- Attributes that can't be prepared are logged, not reported.
- A read still running when the feature is removed still reports a missing credential. A credential that arrives after that is not checked.

### Opening a replacement credential

This is logic with no view, in [`features/openid-replacement/`](../../packages/core/src/features/openid-replacement/). `useOpenIDReplacement` returns a function that takes a replacement's id and reports whether the wallet holds it.

```ts
type OpenIDReplacementActions = {
  onOfferReady: (result: { credential: OpenIDCredentialRecord }) => void
  onNotReady: () => void
}

type OpenIDReplacementServices = {
  findReplacement: (replacementId: string) => OpenIDCredentialRecord | undefined
}
```

| Action         | Fires when                                                                                                                                | What is final                                                               | Old-screen wrapper                                                    |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| `onOfferReady` | The wallet holds the replacement. The result is the same as loading's.                                                                    | The replacement is not saved in the wallet, and the older credential stays. | `navigation.navigate` to `OpenIDCredentialOffer` with the credential. |
| `onNotReady`   | The wallet doesn't hold this replacement now. After a restart it stays so ([#284](https://github.com/fullboar/bifold-wallet/issues/284)). | Not a failure. Nothing changed.                                             | The "Preparing credential" toast.                                     |

**Order.** Each call reports exactly one of the two, before it returns. It can be called any number of times, and nothing is remembered between calls. Nothing is ever in flight, so nothing follows after the app removes it.

There is no `onFailed`, as nothing is fetched here. The logic catches nothing: an error thrown by a callback reaches the caller, and no other report follows. `findReplacement` must not throw. The returned function stays the same while `findReplacement` and the callbacks do.

The old-screen wrapper is `useOpenIdReplacementNavigation`, which Bifold's notification list calls. Given an empty id, it shows the "Missing replacement" toast without calling the logic.

**Handling the tap in a wallet.** Nothing exported from the package root accepts or declines a replacement yet, so a wallet finishes one in Bifold's offer screen. Saving the record itself leaves the card on Home and the older credential in the wallet, and a decline made elsewhere can't clear the card. A wallet that uses Bifold's stacks opens that screen with the row's own `onPressAction`, or by navigating to `Screens.OpenIDCredentialOffer` with the credential. It can handle the tap first, for example to show its own message while the replacement isn't ready.

To do that, it looks the replacement up with the refresh orchestrator's `resolveFull`. That only knows replacements fetched since the app started, so `undefined` means not ready, which is also the answer after a restart ([#284](https://github.com/fullboar/bifold-wallet/issues/284)). The logic in `features/openid-replacement/` is internal. [`walletReplacementTap.ts`](../../packages/core/__tests__/helpers/walletReplacementTap.ts) is a tested example.

- A replacement's row from `useNotifications` has `type: 'CredentialRefresh'` and the replacement's id in `metadata.replacementId`. Check that the id is a non-empty string: a row's `type` is any string and its `metadata` is optional.
- `useNotifications` needs the same providers as `Home`: the container, the store, an initialized agent and a navigation container, which Bifold's own `onPressAction` still needs, because it is built for each row.
- To keep Bifold's `Home`, register `{ ...existing, useNotifications: yourHook }` under `TOKENS.NOTIFICATIONS`. The connection screen and the tab bar read the same hook, so pass its arguments through, return every other row as the same object, and return the same array while the inputs are the same.

### OpenID arguments

Services are plain functions the app builds from its agent. Their signatures and builders are settled in each rework. No OpenID ViewModel reads a module-level object, or the container for anything but the logger. The offer's confirmation view, `CredentialAddedView`, takes `visible`, `onDone` and `animations`; the proof request's are settled in #242.

| Feature               | Takes                                                                                                                                                   | Services                                                                                                                                     | Supplied by the app  | Stays with the wrapper or app                                                                                                                        |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- | -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| Loading               | Exactly one of `openIDUri`, `openIDPresentationUri`. With both, the wrapper opens the offer only; with neither, it keeps its spinner and opens nothing. | Open an offer link; open a presentation request link                                                                                         | None                 | The full-screen error, the Android back button, waiting for the agent. The attestation and holder-binding settings are built into the first service. |
| Credential offer      | `credential`                                                                                                                                            | Save the credential, which also swaps out one it replaces; decline, which clears a replacement's notification; resolve the bundle            | None                 | The accept view's `CredentialAdded` and `CredentialPending` animations, and the screen layout                                                        |
| Proof request         | `request`                                                                                                                                               | Read a stored credential by id; share, which returns the verifier's address if there is one                                                  | `onChooseCredential` | The `SentProof` animation                                                                                                                            |
| Credential picker     | `entryId`, `selectedCredentialId`, `alternativeCredentialIds`                                                                                           | Read a stored credential by id                                                                                                               | None                 | The route and its back button                                                                                                                        |
| Credential details    | `credentialId`, `type`                                                                                                                                  | `getCredential`; `removeCredential`, which also clears its refresh notifications. `createOpenIDCredentialDetailsServices(agent)` builds both | None                 | The route's layout                                                                                                                                   |
| Opening a replacement | Nothing. The function it returns takes the replacement's id.                                                                                            | `findReplacement`, which finds a replacement by id                                                                                           | None                 | The "Missing replacement" toast                                                                                                                      |

`createOpenIDLoadingServices(agent, settings)` builds the loading services. The app adds nothing to them.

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
- **`visible` and `confirmationOnly`.** Both accept features are modals shown by `visible`. While it is false they draw nothing, run no timer and report nothing, but a credential that arrives still has its metadata restored. Without `confirmationOnly`, both count a missing record as not finished: the credential accept view waits until the credential has been delivered, and the proof request accept view keeps sending until it has shown "sent". Once finished, each stays so and the action is `onDone`. Neither throws. With `confirmationOnly` no record is required: the finished state shows at once, and the only action is `onDone`. If the id does name a delivered credential, its metadata is still restored. The record providers must still be mounted. A caller with no exchange record passes an empty id, as the OpenID proof screen still does. The OpenID offer draws a confirmation view that takes no id. Today's `CredentialOfferAccept` and `ProofRequestAccept` keep these three props, so those callers don't change.
- **The connection alert component and the animations** are drawn by the view, so they are props of the default view, not ViewModel arguments. The wrapper passes the registered alert, and the animations from `useAnimatedComponents()`. The offer and proof views also take the animations of the accept views they draw.
- **The group-by-referent setting** changes what the credential lookup returns, so the app builds it into that service. The proof request and the picker must be given the same one.
- **A credential lookup** gives the request's key for each item on a card, in `attributeKeys` and `predicateKeys`, in the same order as the items. Share isn't offered without them.

No pilot feature changes an app-owned value, so none is reported through a callback. The wrapper writes history from the actions, and starts a tour and marks it seen when its screen has focus ([owner decisions](state-ownership.md#owner-decisions) 3 and 4). The credential choice is the package's (10).

**Building the services.** Each builder is a plain function of the agent. Its type leaves out what the app adds:

| Builder                                                      | The app adds                                      |
| ------------------------------------------------------------ | ------------------------------------------------- |
| `createConnectionServices(agent)`                            | nothing                                           |
| `createCredentialOfferServices(agent, logger)`               | `resolveOcaBundle`                                |
| `createProofRequestServices(agent)`                          | `resolveOcaBundle`, `getCredentialsForRequest`    |
| `createProofCredentialLookup({ agent, t, groupByReferent })` | nothing; its result is `getCredentialsForRequest` |

Call each one in its own `useMemo` and join the rest in a second, so that a new lookup or resolver changes no other function:

```ts
const agentServices = useMemo(() => createProofRequestServices(agent), [agent])
const services = useMemo(
  () => ({ ...agentServices, resolveOcaBundle, getCredentialsForRequest }),
  [agentServices, resolveOcaBundle, getCredentialsForRequest]
)
```

To replace one function, put your own in the second `useMemo`. To replace them all, write an object of the services type and skip the builder. Give the proof request and the picker the same lookup.

The ViewModels read the logger from the container, so they need a `ContainerProvider`. The default views also read `UTIL_OCA_RESOLVER` and `CONFIG` from it.

## A question with no answer

These rules hold for any question a feature asks the app, in either protocol:

- The app implements the callback, so the app settles the promise. The feature never blocks on it.
- The reply type includes `{ status: 'cancelled' }`, which the app sends when the user backs out. The answering feature has no cancel control.
- A question is open from the call until the first of these: the app replies; the user starts an operation; a newer question is asked; the feature ends or is removed. Starting an operation abandons the question and fixes what was chosen so far. A failed operation does not reopen it; the user asks again.
- A reply to a question that is no longer open is ignored: no change, no report, no error.
- A rejected promise, or a reply that names something that wasn't offered, is treated as `cancelled` and logged without private data. Nothing is reported.
- Without the callback, the view doesn't offer the step.

### Choosing a credential for a DIDComm proof request

```ts
type ChooseCredentialRequest = {
  proofId: string
  selectedCredentialId: string
  alternativeCredentialIds: string[] // stored credential record ids that can answer an item on the card, and the selected one
}
type ChooseCredentialReply = { status: 'chosen'; credentialId: string } | { status: 'cancelled' }
```

A choice is kept for each item: while the chosen credential doesn't match an item, the item is sent as it would be with no choice, and the choice applies again once it matches.

A `presentationExchange` descriptor's items are sent from one credential, and Share isn't offered when no single credential answers them all.

The operations that abandon a question are Share, Decline and Cancel. A reply is also ignored when the request's record exists and is no longer `request-received`, whether the question was asked before or after it moved on. With no record, the reply is kept.

| Case                                                                  | Who settles the promise                                           | Exact outcome                                                                                                                                                      |
| --------------------------------------------------------------------- | ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Chosen                                                                | The app, with `chosen`                                            | The chosen credential takes over the items on that card that it can answer. A `presentationExchange` descriptor's items only move together. Nothing is reported.   |
| The user backs out                                                    | The app, with `cancelled`                                         | The selection is unchanged. No error and no report.                                                                                                                |
| The user starts Share, Decline or Cancel                              | Nobody has to                                                     | Abandoned. The operation uses the selection as it was.                                                                                                             |
| The wallet locks                                                      | Nobody has to. The app may answer `cancelled` or drop the promise | The app removes its screens and shuts the agent down, so the feature is gone. The selection is lost. Reopening the request reads whatever state Credo has by then. |
| The exchange ends                                                     | Nobody has to                                                     | The feature reports `onEndedElsewhere` once and abandons the question. It can't close the picker; the app does that when it handles the action.                    |
| The record reaches `presentation-sent` or `done` without a press here | Nobody has to                                                     | A reply is ignored: the selection doesn't change. Nothing is reported.                                                                                             |
| The record goes missing                                               | The app                                                           | The question stays open: 1034 doesn't abandon it. A reply is kept, and shows once the record is back in `request-received` and its lookup succeeds.                |
| The feature is removed                                                | Nobody has to                                                     | Abandoned.                                                                                                                                                         |
| Asked again while open                                                | The app, for the newer one                                        | The older question is abandoned.                                                                                                                                   |
| The app rejects, or names an id that isn't a usable alternative       | Treated as `cancelled`                                            | Logged without credential data. Nothing is reported. Usable means offered, and still able to answer an item that was asked about.                                  |

**Today's wrapper** resolves `chosen` from `onCredChange`. It resolves `cancelled` when its screen regains focus with the question still open. When the record ends elsewhere or is missing, it goes Home, which also removes the picker.

### Choosing a credential for an OpenID proof request

```ts
type OpenIDChooseCredentialRequest = {
  entryId: string // a presentation exchange input descriptor id, or a DCQL credential query id
  selectedCredentialId: string
  alternativeCredentialIds: string[] // stored credential ids that can answer the entry, and the selected one
}
type OpenIDChooseCredentialReply = { status: 'chosen'; credentialId: string } | { status: 'cancelled' }
```

One credential is chosen for each requested entry. A `chosen` reply changes the selection for that entry only, and that credential is the one shared. The operations that abandon a question are Send, Decline and Dismiss. After a lock the request is gone with the feature, and the link must be opened again.

**The wrapper** (new in #243) resolves `chosen` from the route's `onCredChange`, and `cancelled` when its screen regains focus with the question still open. It finds the claim formats the route needs from the request, by entry and credential id.

## Until fixed

Each line is what the wrapper or view still does that differs from the tables.

- **[#44](https://github.com/fullboar/bifold-wallet/issues/44):** the wrapper writes no history for a `presentationExchange` share. It writes none on `onCancelled`.
- **[#56](https://github.com/fullboar/bifold-wallet/issues/56):** the wrapper doesn't log a failed history write.
- **[#108](https://github.com/fullboar/bifold-wallet/issues/108):** when a send fails after Credo has saved the new state, the views still offer a retry or a decline that can't work.
- **[#115](https://github.com/fullboar/bifold-wallet/issues/115):** the cards on the offer and proof views do their own bundle lookup. A failure there is unhandled and is not reported through `onFailed`.
- **[#135](https://github.com/fullboar/bifold-wallet/issues/135):** the `Connection` wrapper misses a workflow that started before it opened. The logic takes the flag, so a wallet that passes its own doesn't.
- **[#180](https://github.com/fullboar/bifold-wallet/issues/180):** when a request ends elsewhere, the wrapper goes Home without stopping its tour.
- **[#192](https://github.com/fullboar/bifold-wallet/issues/192):** Done pressed while a cancel is still running goes Home through the parent of the `useNavigation()` hook, not of the `navigation` prop.
- **A failed first read of a record list** (what [#116](https://github.com/fullboar/bifold-wallet/issues/116) left): the provider logs it, and its list stays empty and loading until the agent changes again or the provider remounts. With an empty list, the hooks that read by id find nothing. The offer shows its loading animation and the proof request its loading view without Cancel, and neither reports anything: `onFailed` for `load` never fires, because the list never finishes loading. The credential accept view keeps waiting, and the proof request accept view keeps sending. With the connection list stuck, the offer's contact name falls back to the bundle's issuer name or the connection id, and its connection alert never shows. The proof view's header then names the invitation's label or "a contact", and its connection alert never shows either.
- **The offer's goal code lookup** isn't cancelled when a newer one starts, so an older one that finishes last overwrites it.
- **[#124](https://github.com/fullboar/bifold-wallet/issues/124):** the offer still writes its values to the shared record, through a service its wrapper supplies.
- **[#254](https://github.com/fullboar/bifold-wallet/issues/254):** the loading feature reports a failed offer link with code 1043 and the title and message of 1024.
- **[#181](https://github.com/fullboar/bifold-wallet/issues/181):** OpenID credential details reports a missing credential as 1035 and one that can't be shown as 1034, both with 1033's text.
- **[#216](https://github.com/fullboar/bifold-wallet/issues/216):** accepting a replacement OpenID credential can fail after the new one is saved. Accepting again then fails, and declining doesn't remove the saved credential.

## Checklist

- [ ] Every way out of the feature is an action in this file, or the app removing it.
- [ ] Each outcome action fires once, after its call has resolved, or at once if there is no call, and its "what is final" cell is true of the code.
- [ ] A failure is reported through `onFailed` with its operation, and shown once.
- [ ] Nothing the app owns is read or written except through an argument or a callback.
- [ ] A question can be answered "cancelled", and a reply after it has closed changes nothing.
- [ ] A view that takes an object is keyed by the object's id, or by a number assigned once to the object when it has none.
- [ ] A difference from the tables has a line under [Until fixed](#until-fixed).
