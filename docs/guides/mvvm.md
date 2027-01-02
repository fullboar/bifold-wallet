# MVVM Guide

Read before building a new screen or feature in a package. New work uses MVVM. When editing existing code, follow the pattern in the file you're in; migrate to MVVM only when the issue asks for it.

Real code to follow, all in [`packages/core/src/features/`](../../packages/core/src/features/):

| To see                                                              | Feature                                                                                 | Old-screen wrapper                                                                                      |
| ------------------------------------------------------------------- | --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| The smallest complete feature                                       | [`credential-offer-accept/`](../../packages/core/src/features/credential-offer-accept/) | [`CredentialOfferAccept.tsx`](../../packages/core/src/screens/CredentialOfferAccept.tsx)                |
| Services, outcomes and failures, and drawing another feature's view | [`credential-offer/`](../../packages/core/src/features/credential-offer/)               | [`CredentialOffer.tsx`](../../packages/core/src/screens/CredentialOffer.tsx)                            |
| A question to the app                                               | [`proof-request/`](../../packages/core/src/features/proof-request/)                     | [`ProofRequest.tsx`](../../packages/core/src/screens/ProofRequest.tsx)                                  |
| The feature that answers it                                         | [`credential-picker/`](../../packages/core/src/features/credential-picker/)             | [`ProofChangeCredential.tsx`](../../packages/core/src/screens/ProofChangeCredential.tsx)                |
| A view that shows what the app gives it                             | [`connection/`](../../packages/core/src/features/connection/)                           | [`Connection.tsx`](../../packages/core/src/screens/Connection.tsx)                                      |
| A feature that takes an object that is not saved                    | [`openid-credential-offer/`](../../packages/core/src/features/openid-credential-offer/) | [`OpenIDCredentialOffer.tsx`](../../packages/core/src/modules/openid/screens/OpenIDCredentialOffer.tsx) |

## Layout

A feature lives in `packages/core/src/features/<feature>/`:

```
features/<feature>/
  <Feature>View.tsx                    View
  use<Feature>ViewModel.ts             ViewModel
  create<Feature>Services.ts           builds its services from the agent, if it needs its own
  __tests__/                           tests only: every file here is run as one
  __fixtures__/                        data and helpers the tests share
```

- Name a new view `<Feature>View.tsx`. The offer, the proof request and the picker keep their older `…Screen.tsx` names.
- A test file outside a `__tests__` folder is built into `lib` and published. Tests in `packages/core/__tests__/` stay there.
- Lint treats `__fixtures__/` as shipped code. A helper that needs navigation, a route name or the container goes in `packages/core/__tests__/helpers/`.
- A component stays inside its feature until a second feature needs it, then moves to `components/`. A hook or type that features generally share sits directly in `features/`, as `useGoalCode.ts` and `failure.ts` do. One that belongs to a feature stays there even if another uses it, as the picker uses `proof-request/useCredentialLookup.ts`.

## Layers

```
agent and services  →  ViewModel  →  View
state and settings  ↗        ↘  actions reported to the app
```

| Layer         | Job                                                                                                                                                              | Must not                                                                                                                                |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| **Service**   | One operation against the agent or a backend: return data, throw on failure.                                                                                     | Show UI, navigate, or swallow errors.                                                                                                   |
| **ViewModel** | Take state, services and callbacks as arguments; expose display values and handlers; report actions to the app. May translate and log through the ambient hooks. | Contain JSX, components, styles or theme values. Navigate. Look up a dependency from a registry, other than the ambient services below. |
| **View**      | Call its ViewModel once and render: layout, theme, styles, `testID`s, accessibility props.                                                                       | Call the agent or a service, or decide business rules.                                                                                  |

Conclusions computed from state (`isExpired`, a phase, whether a request can be shared) do not belong in the ViewModel. They are rules; the ViewModel calls the rule, directly or through its hook, and passes the result through. A flag that only shows or hides part of one view, such as `showsConnectionAlert`, can stay in the ViewModel. Anything that decides what the user may do, or an answer that two features share, is still a rule. Read [`derived-state.md`](derived-state.md) before adding one.

## ViewModel shape

Name it `use<Feature>ViewModel`.

**What it takes**

- The record or id it works on, the services it calls, the state it reads and the callbacks it reports through, all as arguments.
- Four things come from their own hooks instead: the logger, translations, the theme (View only), and Credo records read by id or as a list through `@bifold/react-hooks`. That package's `useAgent` is not one of them: the agent, services and app state are passed in. To add to the list, change this guide. The logger's hook is `useServices([TOKENS.UTIL_LOGGER])`.
- A yes-or-no check the app answers at once, such as whether the network is up, is a callback and not a service. The app may show its own UI before it answers.

**What it returns**

- A flat object of display values and handlers. Handlers are `handle<Action>`.
- Nothing, when the view looks the same whatever happens and the app learns the outcome from the callbacks, as in [`openid-loading/`](../../packages/core/src/features/openid-loading/).
- Text built from data. A View may translate and announce only its own fixed labels.
- Values and handlers with stable references, through `useMemo` and `useCallback`.

**What it reports**

- It never navigates. It calls a callback named for what happened. See [`navigation.md`](navigation.md).
- An outcome is reported when the operation has finished, not when the button was pressed.
- A change to a value the app owns, such as a "tour seen" flag, goes through a callback. It does not dispatch to a store the app may not have.
- A failure that stops what the user asked for is reported, and the feature doesn't also show it. A best-effort step that fails is logged. See [`error-handling.md`](error-handling.md).
- A view that draws another feature's view passes that feature's actions through under the same names.
- Where it needs an answer back, it asks and waits. See [answering a question](#answering-a-question).

[`feature-actions.md`](feature-actions.md) lists every pilot and OpenID feature's actions and arguments.

**One mounting handles one record.** To show another record, mount the feature again. Each default View does this with a `key` of its id (the connection view's is the invitation's), so every proof request, offer, picker and new invitation starts with a fresh screen. Give a component of your own that calls a ViewModel a `key` of the id too. A feature that takes an object that isn't saved is keyed by the object's id, or by a number assigned once to the object when it has none ([`feature-actions.md`](feature-actions.md#openid-features)).

## Replacing the view

An app that wants its own screen calls the ViewModel from its own component. An app that wants the default passes callbacks to the default View. Both use the same logic, and both wire the callbacks to their own navigation.

A wallet can also replace the offer or proof screen and keep Bifold's connection view. See [replacing the offer or proof screen](feature-actions.md#connection).

An app's own view draws everything its ViewModel reports. These are easy to miss:

- **`isBlank` (connection):** draw nothing, not even the offer or proof request.
- **`isPrepared` (credential offer):** until it is true, draw no card and keep Accept disabled.
- **`hasRecord` (proof request):** while it is false, draw none of the request's controls.
- **`isLoadingViewVisible` (proof request):** while it is true, hide the buttons. Share does nothing while the proof request is loading.
- **`isDeclineConfirmationVisible` (credential offer and proof request):** pass the decline confirmation its `onCancel` only while it is visible.
- **`isAcceptEnabled` and `isDeclineEnabled` (OpenID credential offer):** while one is false, keep its button disabled. Accept does nothing while the decline confirmation is open, although `isAcceptEnabled` stays true. Pass the confirmation both its handlers only while it is visible.
- **`selection`, `areButtonsEnabled` and `isDeclineConfirmationVisible` (OpenID proof request):** while `selection` is undefined, offer Dismiss, not Send and Decline. While `areButtonsEnabled` is false, keep the buttons disabled. Pass the decline confirmation both its handlers only while it is visible.

`CredentialCardGen` is the card Bifold's own views draw.

**What stays during 3.x.** No field a ViewModel returns is removed in a 3.x release, and neither is a field of its cards. New ones may be added. These are provisional and may be removed: `isStateErrorVisible`, `stateErrorMessage` and `handleRetryAfterStateError` on the proof request ([#108](https://github.com/fullboar/bifold-wallet/issues/108)), and the service function `setOfferAttributes` on the credential offer ([#124](https://github.com/fullboar/bifold-wallet/issues/124)).

## Answering a question

The asking feature takes a callback that returns a promise. The answering feature takes the question's fields as arguments and reports a plain action, so it knows nothing about the promise. A wallet joins them, in a sheet or route of its own:

```tsx
const onChooseCredential = (request: ChooseCredentialRequest) =>
  new Promise<ChooseCredentialReply>((resolve) => {
    sheet.open({
      content: (
        <CredentialPickerView
          {...request}
          services={services}
          onChosen={(credentialId) => {
            resolve({ status: 'chosen', credentialId })
            sheet.close()
          }}
          onFailed={showFailure}
        />
      ),
      // A promise settles once, so this does nothing after a choice.
      onClose: () => resolve({ status: 'cancelled' }),
    })
  })
```

[`navigation.md`](navigation.md#rules), rules 4 and 5, has the rules for both sides.

## Keeping the old screen working

A reworked screen stays exported under its current name and becomes a wrapper: it renders the new View and turns each callback into the navigation the old screen used to do. There is one copy of the logic. The "Old-screen wrapper" columns in [`feature-actions.md`](feature-actions.md) say what each pilot wrapper does.

## Container lookups

Much of `@bifold/core` still looks up its dependencies in the container. New code does not. `yarn lint` rejects these in `packages/*`, unless [`eslint-rules/container-lookup-exceptions.mjs`](../../eslint-rules/container-lookup-exceptions.mjs) lists them:

- any token except `TOKENS.UTIL_LOGGER`, as a value or a type, also through a group such as `SCREEN_TOKENS`;
- `useServices`, unless the call spells out each token in an array;
- `useContainer` and `ContainerContext`.

The list works like the one for [route names](navigation.md#the-exception-lists): the same exempt places, and no added lines. `container-impl.ts` is listed, so registering a new token there fails lint. `container-api.ts` declares tokens, and lint reports nothing there.

Review has to catch:

- an `eslint-disable` comment for `bifold/no-container-lookups`, a wider exemption or a new `ignores`;
- a new token declared in `container-api.ts`;
- a lookup added in a navigator, or a file that isn't a navigator placed in `navigators/`;
- a container passed in as an argument and resolved with a string or a variable;
- `MainContainer.TOKENS`, a namespace, dynamic or type-level import, `export *`, or a local copy of the token strings.

## Testing

- **ViewModel:** `renderHook`, with fakes for its services and callbacks. Cover every handler, every branch of each returned value, and every callback: when it fires and with what. If a test needs a container, store provider or navigator, a dependency is being reached for, not passed in. Mock the `@bifold/react-hooks` module for records, and `useServices` from `container-api` for the logger. Where the timing between records and a service matters, add a test with the real `AgentProvider`, as [`useProofRequestViewModel.connected.test.tsx`](../../packages/core/src/features/proof-request/__tests__/useProofRequestViewModel.connected.test.tsx) does.
- **View:** mock the ViewModel module and assert rendering, `testID`s and that controls call the handlers. Stub a shared component that looks up the container.
- **Wrapper:** the tests that pinned the old behaviour still pass unchanged.
- **A question that crosses two screens:** one test with both real screens in real navigators, for what happens while the answering screen is open: the user backs out, the screens are removed, the exchange ends. See [`ProofRequestPickerOpen.test.tsx`](../../packages/core/__tests__/screens/ProofRequestPickerOpen.test.tsx).

## Checklist

- [ ] The ViewModel has no JSX, styles or theme values, and the View has no agent or service calls.
- [ ] The ViewModel imports nothing from a navigation library and no route names.
- [ ] The View keys its content by the record id, or the connection view by its invitation, or as `feature-actions.md` says for an object that isn't saved: one mounting handles one record.
- [ ] Everything the ViewModel depends on is in its arguments, apart from the logger, translations and records read through `@bifold/react-hooks`. No new registry entry was added. `yarn lint` rejects an unlisted lookup and CI rejects an added exception line; check by eye for a new token.
- [ ] Each callback that reports an outcome fires once, when its result is final. One that can fire again, such as a question or a failed attempt, says so in its comment or in [`feature-actions.md`](feature-actions.md).
- [ ] Writes to app-owned state go through a callback, and a failure is shown to the user once.
- [ ] Conclusions from state come from a rule, called directly or through its hook, not from the ViewModel. A flag that only shows or hides part of one view is the exception.
- [ ] The ViewModel's tests need no container, store provider, record provider or navigator. An extra test may use the real record provider where timing matters.
- [ ] A reworked screen still works through its existing export, with its existing tests.
