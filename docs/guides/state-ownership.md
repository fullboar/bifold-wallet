# State Ownership Guide

Read before reworking a pilot screen, or passing a feature state it used to read from the store.

A reworked feature is given the app's state. It doesn't read it from Bifold's store. This lists the saved and shared state the pilot screens use, who reads and writes each piece, and who owns it.

**Status: agreed by the maintainer.** A later change to an owner or a decision is made in review, in the same pull request as the change. Lists last checked against `a4bca648`, plus the changes that reworked the connection screen ([#95](https://github.com/fullboar/bifold-wallet/issues/95)), the proof request ([#97](https://github.com/fullboar/bifold-wallet/issues/97)), the credential picker ([#98](https://github.com/fullboar/bifold-wallet/issues/98)), OpenID loading ([#239](https://github.com/fullboar/bifold-wallet/issues/239)), the OpenID credential offer ([#240](https://github.com/fullboar/bifold-wallet/issues/240)), the OpenID proof request ([#242](https://github.com/fullboar/bifold-wallet/issues/242)) and OpenID credential details ([#245](https://github.com/fullboar/bifold-wallet/issues/245)).

To rework a screen, find it under [By screen](#by-screen), then read the entries it names and the [owner decisions](#owner-decisions).

The pilot screens are `Connection`, `CredentialOffer`, `ProofRequest`, `CredentialOfferAccept`, `ProofRequestAccept` and `ProofChangeCredential`.

## Summary

"App" means the wallet built on Bifold. "Package" means the Bifold packages. See [the three layers](README.md#the-three-layers).

| Entry                                                                    | Owner                                      | Lives in                     | Survives a restart                    | Fact or conclusion   | Pilot readers                                                                                                                   | Pilot writers                                   |
| ------------------------------------------------------------------------ | ------------------------------------------ | ---------------------------- | ------------------------------------- | -------------------- | ------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| [1. Contact names](#1-alternate-contact-names)                           | App                                        | Store, `preferences`         | Yes                                   | Fact                 | `ProofRequest`                                                                                                                  | None                                            |
| [2. Developer mode](#2-developer-mode)                                   | App                                        | Store, `preferences`         | Yes                                   | Fact                 | `ProofRequest`                                                                                                                  | None                                            |
| [3. Tour flags](#3-tour-flags)                                           | App                                        | Store, `tours`; app setting  | Yes                                   | Facts; switch mixed  | `CredentialOffer`, `ProofRequest`                                                                                               | `CredentialOffer`, `ProofRequest`               |
| [4. History](#4-history)                                                 | App                                        | Wallet                       | Yes                                   | Fact                 | None                                                                                                                            | `Connection`, `CredentialOffer`, `ProofRequest` |
| [5. Workflow in progress](#5-attestation-and-provisioning-in-progress)   | App                                        | App's monitors; screen state | No                                    | Conclusion           | `Connection`, `ProofRequest`                                                                                                    | None                                            |
| [6. Notification list](#6-the-notification-list)                         | App                                        | Hook                         | No, recomputed                        | Conclusion           | `Connection`                                                                                                                    | None                                            |
| [7. Credo records](#7-credo-records)                                     | Credo                                      | Wallet                       | Yes                                   | Facts                | All six                                                                                                                         | `CredentialOffer`, `ProofRequest`               |
| [8. Credential metadata](#8-cached-credential-metadata)                  | Package                                    | Wallet, on the record        | Yes                                   | Cached fact          | `CredentialOffer`, `ProofRequest`, `CredentialOfferAccept`, `ProofChangeCredential`                                             | `CredentialOffer`, `CredentialOfferAccept`      |
| [9. Offer preview attributes](#9-offer-preview-attributes-on-the-record) | Package                                    | Record object in memory      | Only if saved; rebuildable            | Fact                 | `CredentialOffer`, `ProofRequest`, `ProofChangeCredential`                                                                      | `CredentialOffer`                               |
| [10. Route params](#10-state-passed-through-route-params)                | App: ids. Package: choice and JSON content | Route params; screen state   | No                                    | Facts; JSON computed | `Connection`, `ProofRequest`, `ProofChangeCredential`                                                                           | `ProofRequest`, `ProofChangeCredential`         |
| [11. OpenID touch points](#11-openid-touch-points)                       | Package, OpenID module                     | Refresh registry             | Registry: yes. `confirmationOnly`: no | Conclusion           | `CredentialOffer`, `ProofRequest`, `ProofChangeCredential`, `Connection` (indirect). The accept screens read `confirmationOnly` | None                                            |

## Owner decisions

1. **Contact names stay in the app's store for the pilot.** Moving them to the connection record, where the package would own them, changes the shape of saved data. ([Entry 1](#1-alternate-contact-names))
2. **`CredentialOffer` keeps today's behaviour and doesn't show the user's name for a contact.** A change would alter text the user sees, so it is decided in the rework issue. [#54](https://github.com/fullboar/bifold-wallet/issues/54) is the related bug. ([Entry 1](#1-alternate-contact-names))
3. **The wrapper starts a tour and marks it seen. The feature takes nothing.** The trigger depends on screen focus, which is navigation, and these two tours attach to nothing inside the view. The "should show" expression is one pure rule in the package, `isTourDue`, which the four screens call. ([Entry 3](#3-tour-flags))
4. **The wrapper writes history, from the outcome callbacks.** It removes three lookups from each feature, and what goes into history is an app decision. ([Entry 4](#4-history))
5. **`Connection` takes the app's notification list, not pending records from Credo.** An app may filter that list, for example to hide attestation requests or expired proofs, and reading from Credo would bypass the filter. ([Entry 6](#6-the-notification-list))
6. **Developer mode reaches a feature as an optional callback, not a flag.** The feature never learns what developer mode is. ([Entry 2](#2-developer-mode))
7. **Workflow progress is an argument, not events.** A screen that mounts after the "started" event misses it. ([Entry 5](#5-attestation-and-provisioning-in-progress))

## What is covered

The six screens are in `packages/core/src/screens`. `Connection` renders `CredentialOffer` and `ProofRequest`, and those render the two accept screens. The logic and views of `Connection`, `CredentialOffer`, `ProofRequest` and the accept screens are in `packages/core/src/features/`, and the screens are their wrappers.

One of the screens in `modules/openid/screens`, `OpenIDProofChangeCredential`, is left out. It has its own state. The pilot screens don't write it directly, but when `openIDUri` is passed, `Connection`'s default notification hook runs the OpenID module's offer flow. [Entry 11](#11-openid-touch-points) records where the two meet. Add it when that screen is reworked. The other four are wrappers of features, and are listed [by screen](#by-screen).

A full entry is state that changes while the app runs, or is saved, and that more than one place reads or writes. These are not entries:

- **Ambient:** the logger, translations (including the current language) and the theme. See [`mvvm.md`](mvvm.md).
- **A screen's own `useState`.** It gets an entry only when another screen writes it.
- **Settings and services.** They are listed under [Settings and services](#settings-and-services).

## Entries

Paths are relative to `packages/core/src/` unless they start with another top-level folder. "Elsewhere" means elsewhere in this repository. The store and several of these helpers are public exports, so an app can read or write them too.

### 1. Alternate contact names

- **Holds:** the user's own name for a contact, keyed by connection id.
- **Lives in:** the store, `state.preferences.alternateContactNames`. It is saved in AsyncStorage with the rest of `preferences`, as `PreferencesState`, and loaded at start.
- **Survives a restart:** yes.
- **Fact or conclusion:** fact. The user typed it.
- **Read by (pilot):** `ProofRequest`, through `getConnectionName`, for the header, the connection alert and the history record. Without a saved name, it falls back to `theirLabel`, then `alias`. `CredentialOffer` doesn't read it: `useCredentialConnectionLabel` takes the connection's `alias`, then `theirLabel`, then other fallbacks. `Connection` puts `theirLabel` in its history record.
- **Written by (pilot):** none.
- **Read and written elsewhere:** read by `ContactDetails`, `RenameContact`, `Chat`, `ProofDetails`, `ProofRequestUsageHistory`, `ContactListItem`, `NotificationListItem` and `useChatMessagesByConnection`. Written by `RenameContact`.
- **Owner and reason:** the app. It is a user preference in the app's store, and no pilot screen changes it. The rule for which name to show stays in the package.
- **A reworked screen receives:** the names, as an argument.
- **A reworked screen reports:** nothing.

### 2. Developer mode

- **Holds:** whether developer options are on.
- **Lives in:** the store, `state.preferences.developerModeEnabled`, saved in `PreferencesState`.
- **Survives a restart:** yes.
- **Fact or conclusion:** fact.
- **Read by (pilot):** `ProofRequest`, to show its "View JSON" button.
- **Written by (pilot):** none.
- **Read and written elsewhere:** read by `ListContacts`, `ContactDetails`, `Settings`, `CredentialDetails` and `ListCredentials`. Written by `useDeveloperMode`, which `Settings` and `PINEnter` use.
- **Owner and reason:** the app. It is an app-wide setting, turned on outside the pilot screens.
- **A reworked screen receives:** an optional "view JSON" callback. The button shows only when the callback is passed.
- **A reworked screen reports:** the request to open the JSON view.

### 3. Tour flags

- **Holds:** three things. The app setting `enableTours`, `false` by default. The user's switch, `state.tours.enableTours`. A "seen" flag for each tour: the pilot uses `seenCredentialOfferTour` and `seenProofRequestTour`.
- **Lives in:** the switch and flags are in the store, `state.tours`, saved as `ToursState`. The setting is in `TOKENS.CONFIG`.
- **Survives a restart:** yes.
- **Fact or conclusion:** the seen flags are facts, set when a tour starts. The switch is mixed. It is the user's choice, and the reducer also turns it off once all four base tours are seen. Turning it on clears the four flags. "Should the tour show" is computed on read by `isTourDue` in `state/tours/rules.ts`, which `CredentialOffer`, `ProofRequest`, `Home` and `ListCredentials` call.
- **Read by (pilot):** `CredentialOffer` and `ProofRequest` read the setting, the switch and their own flag.
- **Written by (pilot):** each sets its own flag when it starts its tour. Through the reducer, that can also turn the switch off.
- **Read and written elsewhere:** read by `Settings`, `Tours`, `Home` and `ListCredentials`. Written by `Tours`, `Home` and `ListCredentials`. The running tour is separate and only in memory, in `TourProvider`. The two pilot screens start it, and `TourOverlay`, `AttachTourStep` and `MainStack` read it. Nothing in this repository wraps an element in `AttachTourStep` for either tour.
- **Owner and reason:** the app. [`mvvm.md`](mvvm.md) already treats a "tour seen" flag as the app's.
- **A reworked screen receives:** nothing.
- **A reworked screen reports:** nothing. The wrapper starts the tour and marks it seen.

### 4. History

- **Holds:** the pilot screens add records of connections, accepted and declined offers, and shared and declined requests. Each copies the contact's name as it was at the time. Other screens add removals and PIN and biometry changes.
- **Lives in:** Credo generic records in the wallet, through `HistoryManager`. The user's history setting is in AsyncStorage, as `historySettingsOption`, and `saveHistory` reads it on each save.
- **Survives a restart:** yes.
- **Fact or conclusion:** fact.
- **Read by (pilot):** none.
- **Written by (pilot):** `Connection`, `CredentialOffer` and `ProofRequest`. `TOKENS.HISTORY_ENABLED` (`false` by default) turns history on, and `TOKENS.HISTORY_EVENTS_LOGGER` says which events are recorded. `Connection` writes only for a connection its invitation created, reads that record from the agent, and skips `aries.vc.verify.once` invitations.
- **Read and written elsewhere:** written by `ContactDetails`, `CredentialDetails`, `PINChange` and `ToggleBiometry`. Read by `HistoryPage`. `HistorySettings` reads and writes the user's setting.
- **Owner and reason:** the app. Which events are kept is an app decision, and an app can already replace the manager through `TOKENS.FN_LOAD_HISTORY`.
- **A reworked screen receives:** nothing.
- **A reworked screen reports:** the outcome, with the ids and names a record needs. The offer's record uses a credential name from the OCA bundle the screen resolved, so the callback carries it or the wrapper resolves it again. The request's record uses the comment on the request message. Keep today's conditions, so the outcome callbacks must let the wrapper tell these cases apart. `CredentialOffer` writes only after its accept or decline calls succeed. `ProofRequest` writes a share only after the accept call succeeds, and writes nothing for a presentation-exchange share or for its Cancel button. It writes a decline, which includes cancelling from the loading view, only after the decline call succeeds.

### 5. Attestation and provisioning in progress

- **Holds:** whether a background attestation or credential provisioning workflow is running.
- **Lives in:** the monitors the app registers, `TOKENS.UTIL_ATTESTATION_MONITOR` and `TOKENS.UTIL_CREDENTIAL_PROVISIONING_MONITOR`. The screens don't read the monitors' in-progress flags. Each screen keeps its own copy, built from `AttestationEventTypes` and `CredentialProvisioningEventTypes` events. `Started` turns a copy on, and `Completed` or a failure event turns it off. The default container registers a placeholder under both tokens, not a monitor, so don't count on the flags being there.
- **Survives a restart:** no.
- **Fact or conclusion:** conclusion, copied from events.
- **Read by (pilot):** `Connection` (attestation only) and `ProofRequest` (both), to show a loading view, or nothing once the connection feature has finished. The connection logic takes the flag as an argument; the `Connection` wrapper builds it from the events, so it misses a workflow that started before it opened ([#135](https://github.com/fullboar/bifold-wallet/issues/135)).
- **Written by (pilot):** none. The events come from the app's monitor.
- **Read and written elsewhere:** nothing in this repository emits these events or reads the flags.
- **Owner and reason:** the app. It supplies the monitors and knows when work is running.
- **A reworked screen receives:** one boolean argument.
- **A reworked screen reports:** nothing. Today the screens also turn the monitors' failure events into `ERROR_ADDED`. In a rework that is the wrapper's job, not the feature's. See [`error-handling.md`](error-handling.md).

### 6. The notification list

- **Holds:** the items on the home screen: unseen messages, offers, proof requests, finished proofs not yet viewed, revocations and OpenID items.
- **Lives in:** a hook the app can replace through `TOKENS.NOTIFICATIONS`. The default is `useNotifications`. It computes the list from Credo records, "seen" markers in record metadata, and the OpenID module's hooks.
- **Survives a restart:** no. It is recomputed from saved records.
- **Fact or conclusion:** conclusion.
- **Read by (pilot):** `Connection`, only to find the offer or request that belongs to the invitation. Its wrapper passes its `openIDUri` and `openIDPresentationUri` route params to the hook, and hands the list to the logic. Nothing in this repository sends those params to `Connection`; OpenID links go to `OpenIDConnection`.
- **Written by (pilot):** none.
- **Read and written elsewhere:** read by `Home` and `TabStack`. The "seen" markers are written by `Chat` and `NotificationListItem` (messages), `NotificationListItem` and `ProofDetails` (proofs, through `markProofAsViewed` in `packages/verifier`) and `CredentialDetails` (revocations).
- **Owner and reason:** the app. The list is for the app's home screen, and the app can already replace it.
- **A reworked screen receives:** `Connection` takes the app's notification list as an argument. It picks only the offer or proof request that belongs to this invitation, and ignores every other item, including a finished proof or a revocation on the same connection. See [decision 5](#owner-decisions). The match is worked out from the current list each time, so an item that arrives later is still found:
  - Only a pending offer (`offer-received`) or a pending proof request (`request-received`) can match.
  - A connection found for the invitation, with a goal code that is missing or not handled, is reported as connected, and the list isn't looked at.
  - If the invitation lists thread ids, the item's thread is one of them, and the item has no connection or is on the invitation's connection. The item's own type chooses the screen, whatever the goal code. While no connection is known for the invitation, the screen first waits for the agent's answer, because the hook may not list a new connection yet. A failed lookup ends the wait too. With a goal code that is missing or not handled, the thread decides only when that finished lookup found no connection.
  - If the invitation lists no thread ids, the item is on the invitation's connection and has the goal's type: an offer for `aries.vc.issue`, a proof request for `aries.vc.verify` and `aries.vc.verify.once`. On a reused connection it was also created at or after the time the invitation was received.
  - The invitation's connection is the one created for it, or else the one it reused by handshake. A reused one counts only once the agent has answered, or asking it has failed, because a failed reuse leaves it on the invitation. When an invitation with a request attached reuses a connection, Credo records nothing on the invitation, so until a created connection is known, a connection saved with the invitation's first DID counts.
  - If several items fit, the earliest created is taken. List order never decides.
  - **Limits:** both dates are this device's clock. Only the app's list is read. An app that calls `removeExistingInvitationsById` and then receives the same invitation again with connection reuse on gets a new received date, so an item still pending from the first time no longer fits.
- **A reworked screen reports:** nothing.

### 7. Credo records

- **Holds:** connection, out-of-band, credential exchange and proof exchange records, and the stored credential records (W3C and AnonCreds) used to answer a proof request.
- **Lives in:** the wallet. `@bifold/react-hooks` keeps connection, credential exchange and proof records in memory and up to date. Format data for credential and proof exchanges is read, and then kept up to date, from the first use of one of its hooks. Out-of-band records are read from the agent when a hook asks for them, and stored credential records when a proof's matches are worked out.
- **Survives a restart:** yes.
- **Fact or conclusion:** facts.
- **Read by (pilot):**
  - Connection record: `Connection`, `CredentialOffer`, `ProofRequest`, and the credential card those two and `ProofChangeCredential` show.
  - Out-of-band record: `Connection`, `CredentialOffer`, `ProofRequest`.
  - Credential exchange record: `CredentialOffer` and `CredentialOfferAccept` read one. `ProofRequest` and `ProofChangeCredential` read all of them. `Connection` reads offers through the notification list.
  - Proof exchange record: `ProofRequest`, `ProofRequestAccept`, `ProofChangeCredential`, and `Connection` through the notification list.
  - Stored credential record: `ProofRequest` and `ProofChangeCredential`, through `useFindCredentialsForProof`, to match the request. `ProofRequest` submits the chosen ones.
- **Written by (pilot):** `CredentialOffer` accepts or declines the offer. `ProofRequest` accepts or declines the request, and deletes the connection when the goal code ends in `verify.once`. Declining can also send a problem report. No pilot screen writes a stored credential record itself. [Entry 8](#8-cached-credential-metadata) covers metadata.
- **Read and written elsewhere:** throughout the package and by apps. This list doesn't follow these records beyond the pilot screens.
- **Owner and reason:** Credo. This is the protocol layer.
- **A reworked screen receives:** the record id, plus the agent operations as services.
- **A reworked screen reports:** the outcome.

### 8. Cached credential metadata

- **Holds:** the schema and credential definition ids, and the schema name and credential definition tag looked up from them.
- **Lives in:** the credential exchange record, under Credo's AnonCreds metadata key. `ensureCredentialMetadata` sets it on the record object it is given, and saves what changed to the stored record, read just before the save.
- **Survives a restart:** yes.
- **Fact or conclusion:** cached facts.
- **Read by (pilot):** `CredentialOffer`, to resolve the OCA bundle and name the history record. `ProofRequest` and `ProofChangeCredential`, to match and name credentials. The credential card on all three. `CredentialOfferAccept`, through `ensureCredentialMetadata`, which reads what is cached before filling it.
- **Written by (pilot):** `CredentialOffer` when it loads the offer, and `CredentialOfferAccept` once the credential arrives.
- **Read and written elsewhere:** Credo writes the ids under the same key. When an offer is accepted it replaces the whole value, which drops the name and tag, so `CredentialOfferAccept` looks them up again. Also written by `CredentialDetails`, and by `parsedCredDefNameFromCredential`, which has no caller in this repository. Read by other credential lists and views.
- **Owner and reason:** the package. The name and tag are a cache of ledger lookups that only the package writes. The ids come from the offer.
- **A reworked screen receives:** a service that fills the cache. `CredentialOffer` and `CredentialOfferAccept` both need it. The app isn't involved.
- **A reworked screen reports:** nothing.

### 9. Offer preview attributes on the record

- **Holds:** the attribute values from the offer.
- **Lives in:** `credential.credentialAttributes`, on the record object the provider holds. `CredentialOffer` assigns it, so other readers of that object see it.
- **Survives a restart:** the field, only if that record object is saved afterwards, which nothing in this package does. The preview can still be rebuilt from the saved offer message with `getFormatData`, as `CredentialOffer` does on load.
- **Fact or conclusion:** fact, copied from the offer.
- **Read by (pilot):** `CredentialOffer`, to resolve the OCA bundle, and the credential card it shows. `ProofRequest` and `ProofChangeCredential`, through `addMissingDisplayAttributes` in `utils/helpers.ts`, which reads the provider's records for attributes that no stored credential satisfies. Only `ProofRequest` shows the result.
- **Written by (pilot):** `CredentialOffer`.
- **Read and written elsewhere:** nothing else in this repository assigns it. When the offer is accepted, Credo sets the same field on its own copy of the record and saves it. On saved records it is read by `wallet/map-to-card.ts`, `utils/oca.ts`, `ContactCredentialListItem` and `LocalizedCredential` in `packages/oca`.
- **Owner and reason:** the package. It is working data from the offer, and one screen writes it.
- **A reworked screen receives:** a service that writes the offer's values to the shared record, supplied by the wrapper, until [#124](https://github.com/fullboar/bifold-wallet/issues/124). A copy of the record (`clone()`) would serve the card, but `ProofRequest` would then stop showing an unaccepted offer's values, because Credo sets the field when an offer is accepted, not when it arrives. That is #124's decision.
- **A reworked screen reports:** nothing.

### 10. State passed through route params

- **Holds:** three things. The ids `Connection` takes (`oobRecordId`, `proofId`, `credentialId`, `openIDUri`, `openIDPresentationUri`). The user's choice of credential for a proof, held as stored credential record ids, not exchange record ids. The text for the JSON view.
- **Lives in:** route params. The choice is also local state in `ProofRequest`.
- **Survives a restart:** no.
- **Fact or conclusion:** the ids and the choice are facts. The JSON text is computed from the proof record and the retrieved credentials.
- **Read by (pilot):** `Connection` reads its ids. `ProofChangeCredential` reads the proof id, the current choice and the alternatives. `ProofRequest` reads the choice.
- **Written by (pilot):** `ProofRequest` sends the picker its params, including a setter, `onCredChange`. `ProofChangeCredential` calls it, which answers the question `ProofRequest` asked. `ProofRequest` also sends `jsonBlob` to the JSON view.
- **Read and written elsewhere:** `Connection`'s ids are sent by `QRScanner`, `connectFromScanOrDeepLink`, `NotificationListItem` and `useChatMessagesByConnection`. `ContactDetails` and `CredentialDetails` also send `jsonBlob`, and `JSONDetails` reads it.
- **Owner and reason:** the app owns the ids, because it chooses the route. The package owns the choice, which is part of answering one proof request, and the JSON content.
- **A reworked screen receives:** its ids as arguments. The picker takes the proof id, the current choice and the alternatives.
- **A reworked screen reports:** the choice, through a callback that returns a promise and can answer "cancelled". See [`navigation.md`](navigation.md), rules 4 and 5.

### 11. OpenID touch points

- **Holds:** the ids of credentials a refresh check found expired or invalid. Separately, both accept screens take a prop for OpenID flows, `confirmationOnly`, which isn't part of the registry.
- **Lives in:** `credentialRegistry`, saved in AsyncStorage as `credential-refresh-storage`.
- **Survives a restart:** the registry, yes. `confirmationOnly` isn't saved.
- **Fact or conclusion:** conclusion, the stored result of a check.
- **Read by (pilot):** the credential card on `CredentialOffer`, `ProofRequest` and `ProofChangeCredential`, through `useCredentialErrorsFromRegistry`. That hook also reads refresh metadata, but only for W3C, SD-JWT and mdoc records, and these screens pass DIDComm exchange records. `Connection` reads the registry indirectly: its default notification hook ([entry 6](#6-the-notification-list)) subscribes to it. `CredentialOfferAccept` and `ProofRequestAccept` read `confirmationOnly`.
- **Written by (pilot):** none.
- **Read and written elsewhere:** written by the module's refresh and replacement code and by the credential details feature's removal service. Read by the module's notification hooks and `OpenIDCredentialCard`, and by the credential card on other screens. The OpenID offer view draws the accept view as a confirmation, without an id. The OpenID proof request view also draws the sending view, with `confirmationOnly`.
- **Owner and reason:** the package's OpenID module. Only it and that removal service write the registry. No change in the pilot.
- **A reworked screen receives:** the accept screens keep taking `confirmationOnly`.
- **A reworked screen reports:** nothing.

## By screen

What each reworked screen takes in and reports. Numbers are entries. Names, types and timing are in [`feature-actions.md`](feature-actions.md).

| Reworked screen           | State it takes in                                                                                                                                                                | What it reports                                                                                                                |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `Connection`              | Its ids (10), records (7), workflow in progress (5), the app's notification list (6)                                                                                             | The outcome, and the timeout. The wrapper writes history (4).                                                                  |
| `CredentialOffer`         | Credential id (7). The metadata service (8). A service that writes the offer's attributes to the record (9), until [#124](https://github.com/fullboar/bifold-wallet/issues/124). | Accepted or declined. The wrapper writes history (4) and handles the tour (3).                                                 |
| `CredentialOfferAccept`   | Credential id (7), the metadata service (8), the delay setting, `confirmationOnly` (11)                                                                                          | Done, or the user left before the credential arrived                                                                           |
| `ProofRequest`            | Proof id (7), contact names (1), workflow in progress (5), optional view-JSON callback (2)                                                                                       | Shared, declined, cancelled, or ended elsewhere. A request to choose a credential, which waits (10). The wrapper does 3 and 4. |
| `ProofRequestAccept`      | Proof id (7), `confirmationOnly` (11)                                                                                                                                            | Done, or the user left while sending                                                                                           |
| `ProofChangeCredential`   | Proof id (7), the current choice and the alternatives (10)                                                                                                                       | The chosen stored credential id. "Cancelled" is the app's answer.                                                              |
| `OpenIDConnection`        | The link, from its route params. Its services carry the attestation and holder-binding settings.                                                                                 | Offer ready, proof request ready, or failed.                                                                                   |
| `OpenIDCredentialOffer`   | The offered credential, from its route params. Its services save it, swapping out one it replaces, and decline it (11).                                                          | Accepted, declined, done, or failed.                                                                                           |
| `OpenIDProofPresentation` | The request, from its route params. A service reads a stored credential by id, and another sends the answer. The credential choice is the package's (10).                        | Shared, declined, cancelled, an address to open, done, or failed. A request to choose a credential, which waits.               |
| `OpenIDCredentialDetails` | Credential id and type. Its removal service clears the credential's refresh notifications (11).                                                                                  | Removed.                                                                                                                       |

## Settings and services

The screens also look these up. None is a full entry, apart from the monitors (5) and the notification list (6). The complete lookup list for each file is in [`eslint-rules/container-lookup-exceptions.mjs`](../../eslint-rules/container-lookup-exceptions.mjs).

| Kind                        | What                                                                                                                                                                                                           |
| --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Settings, set once at start | `TOKENS.CONFIG` (`connectionTimerDelay`, `autoRedirectConnectionToHome`, `enableChat`, `enableTours`, `showDetailsInfo`), `TOKENS.HISTORY_ENABLED`, `TOKENS.HISTORY_EVENTS_LOGGER`, `TOKENS.GROUP_BY_REFERENT` |
| Services                    | The agent, `TOKENS.UTIL_OCA_RESOLVER`, `TOKENS.FN_LOAD_HISTORY`, the two monitors, `TOKENS.NOTIFICATIONS`, the network check (`useNetwork().assertNetworkConnected`) and the tour starter (`useTour().start`)  |
| App-supplied UI             | `TOKENS.COMPONENT_CONNECTION_ALERT` and the animations from `useAnimatedComponents()`                                                                                                                          |

## Checking the lists

Run these from the repository root and compare each result with its entry.

```sh
# Store state used by the six screens. Every hit must map to an entry.
git grep -nE "useStore\(|store\.(preferences|tours)|DispatchAction\." -- \
  packages/core/src/screens/{Connection,CredentialOffer,ProofRequest,CredentialOfferAccept,ProofRequestAccept,ProofChangeCredential}.tsx \
  packages/core/src/features

# Readers and writers of each store field
git grep -nE "alternateContactNames|UPDATE_ALTERNATE_CONTACT_NAMES" -- packages samples ':!*__tests__*'
git grep -nE "developerModeEnabled|ENABLE_DEVELOPER_MODE|useDeveloperMode" -- packages samples ':!*__tests__*'
git grep -nE "store\.tours|seen[A-Za-z]*Tour|UPDATE_SEEN_|ENABLE_TOURS|TOUR_DATA_UPDATED|LocalStorageKeys\.Tours" -- packages samples ':!*__tests__*'

# Record metadata and attributes, history, workflow events, route params
git grep -nE "metadata\??\.(get|set|add)\(|markProofAsViewed|ensureCredentialMetadata|credentialAttributes|getFormatData" -- packages ':!*__tests__*'
git grep -nE "saveHistory\(|getHistoryItems\(|HistorySettingsOption" -- packages ':!*__tests__*'
git grep -nE "AttestationEventTypes\.|CredentialProvisioningEventTypes\.|[Ww]orkflowInProgress" -- packages ':!*__tests__*'
git grep -nE "onCredChange|jsonBlob|Screens\.Connection" -- packages/core/src ':!*__tests__*'

# Shared hooks and the OpenID registry
git grep -nE "useNotifications|useFindCredentialsForProof|getCredentialsForRequest|getDescriptorMetadata|useCredentialErrorsFromRegistry|credentialRegistry|confirmationOnly" -- packages/core/src ':!*__tests__*'

# Anything saved outside the store, and module-level state
git grep -nE "AsyncStorage\.|createJSONStorage|PersistentStorage\.(store|fetch|remove)ValueForKey" -- packages/core/src
git grep -nE "^(export )?(let|var) |createStore\(|getInstance\(" -- packages/core/src ':!*__tests__*'
```

The searches miss state reached through a helper. For each local hook, component, context and helper the six screens import, also search it for `useStore`, `useServices`, `useContext`, `metadata.` and `DeviceEventEmitter`.

## Adding or changing an entry

- [ ] The entry uses the same fields in the same order.
- [ ] It has a row in the [summary](#summary), and each screen that takes it names it under [By screen](#by-screen).
- [ ] Readers and writers come from the searches in [Checking the lists](#checking-the-lists), not from names.
- [ ] A new or changed owner is agreed in review, in the same pull request as the change. A debatable one is recorded under [owner decisions](#owner-decisions).
- [ ] A rework that changes a reader or writer updates the entry in the same pull request, and updates the "last checked" commit.
