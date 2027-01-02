# MVVM Guide

Read before building a new screen or feature in a package. New work uses MVVM. When editing existing code, follow the pattern in the file you're in; migrate to MVVM only when the issue asks for it.

Reference implementation: [`features/credential-offer-accept/`](../../packages/core/src/features/credential-offer-accept/), with [`screens/CredentialOfferAccept.tsx`](../../packages/core/src/screens/CredentialOfferAccept.tsx) as its old-screen wrapper. For a full flow, with services and outcomes, see [`features/credential-offer/`](../../packages/core/src/features/credential-offer/) and [`screens/CredentialOffer.tsx`](../../packages/core/src/screens/CredentialOffer.tsx). The proof request is another: [`features/proof-request/`](../../packages/core/src/features/proof-request/), with [`screens/ProofRequest.tsx`](../../packages/core/src/screens/ProofRequest.tsx). For a feature that answers another's question, see [`features/credential-picker/`](../../packages/core/src/features/credential-picker/), with [`screens/ProofChangeCredential.tsx`](../../packages/core/src/screens/ProofChangeCredential.tsx).

## Layout

A feature lives in `packages/core/src/features/<feature>/`, with its tests in `features/<feature>/__tests__/`. A test file outside a `__tests__` folder is built into `lib` and published. Existing tests live in `packages/core/__tests__/` and stay there.

```
features/credential-offer/
  CredentialOfferScreen.tsx            View
  useCredentialOfferViewModel.ts       ViewModel
  __tests__/
    CredentialOfferScreen.test.tsx
    useCredentialOfferViewModel.test.ts
  __fixtures__/                        data and helpers the tests share
```

Every file in `__tests__/` is run as a test, so a helper there fails for having none. Put data and helpers a feature's tests share in `features/<feature>/__fixtures__/`, beside `__tests__/` and never inside it. Lint treats that folder as shipped code, so it can't import navigation, a route name or the container. A helper that needs one goes in `packages/core/__tests__/helpers/`.

Components stay inside their feature until a second feature needs them; then move them to `components/`.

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

Conclusions computed from state (`isExpired`, a phase, which notice to show) do not belong in the ViewModel. They are rules; the ViewModel calls the rule's hook and passes the result through. Read [`derived-state.md`](derived-state.md) before adding one.

## ViewModel shape

- Name it `use<Feature>ViewModel`.
- **It takes what it needs as arguments:** the record or id it works on, the services it calls, the state it reads, and the callbacks it reports through. Its dependencies are visible in its signature and checked by the compiler.
- **Ambient services are the exception.** A ViewModel may get the logger and translations from their hooks, and a View may get the theme from its hook. A View may also translate and announce its own fixed labels; text built from data comes from the ViewModel. Every feature needs these and none of them changes what the feature does, so passing them through every signature adds noise without adding information. A ViewModel may also read Credo records through the `@bifold/react-hooks` hooks that read them by id or as a list. That covers those hooks only: the agent, services and app state are still passed in. The list is these four. To add to it, change this guide. The logger's hook today is `useServices([TOKENS.UTIL_LOGGER])`, which lint allows anywhere.
- **It never navigates.** It does not take `navigation` and does not import a route name. When something happens that the app may act on, it calls a callback: `onAccepted`, `onDeclined`, `onFailed`, `onOpenCredentialDetails`. See [`navigation.md`](navigation.md).
- **It says when its result is final.** If the view shows progress before an operation finishes, the "accepted" callback fires when the operation has finished, not when the button was pressed.
- **Where it needs an answer back, it asks and waits.** A step that returns a value into the feature, such as choosing a different credential, is a callback that returns a promise, not a navigation. The answer can be "cancelled", and it can arrive after the feature has finished; handle both. The feature that answers only reports what was chosen, and the app settles the promise. See [answering a question](#answering-a-question).
- **It writes app-owned state through a callback.** If the feature changes a value the app owns, such as a "tour seen" flag, it takes the value as an argument and reports the change. It does not dispatch to a store the app may not have.
- **It does not show its own failures if it reports them.** One layer presents a failure. See [`error-handling.md`](error-handling.md).
- A view that draws another feature's view passes that feature's actions through under the same names.
- A yes-or-no check the app answers at once, such as whether the network is up, is a callback and not a service. The app may show its own UI before it answers.
- Return a flat object of display values and handlers: `headerText`, `sections`, `isLoading`, `handleAccept`. Handlers are `handle<Action>`.
- Memoize derived values with `useMemo` and handlers with `useCallback` so their references stay stable.

```ts
type CredentialOfferViewModelArgs = {
  credentialId: string
  services: { acceptOffer: (id: string) => Promise<void>; declineOffer: (id: string) => Promise<void> }
  onAccepted: (result: { credentialId: string; credentialName: string; contactName?: string }) => void
  onDeclined: (result: { credentialId: string; credentialName: string; contactName?: string }) => void
  onFailed: (failure: { error: BifoldError; operation: 'load' | 'accept' | 'decline' }) => void
}

export const useCredentialOfferViewModel = (args: CredentialOfferViewModelArgs) => {
  // ...
  return { headerText, attributes, isAccepting, handleAccept, handleDecline }
}
```

The example is cut down. [`feature-actions.md`](feature-actions.md#credential-offer) has the full list of actions.

**One mounting handles one record.** To show another record, mount the feature again. Each default View does this with a `key` of its id, so every proof request, offer, picker and new invitation starts with a fresh screen. Give a component of your own that calls a ViewModel a `key` of the id too.

## Replacing the view

An app that wants its own screen calls the ViewModel from its own component. An app that wants the default passes callbacks to the default View. Both use the same logic, and both wire the callbacks to their own navigation.

A wallet can also replace the offer or proof screen and keep Bifold's connection view. See [replacing the offer or proof screen](feature-actions.md#connection).

An app's own view draws everything its ViewModel reports. These are easy to miss:

- **`isBlank` (connection):** draw nothing, not even the offer or proof request.
- **`isPrepared` (credential offer):** until it is true, draw no card and keep Accept disabled.
- **`hasRecord` (proof request):** while it is false, draw none of the request's controls.
- **`isLoadingViewVisible` (proof request):** while it is true, hide the buttons. Share does nothing while the proof request is loading.
- **`isDeclineConfirmationVisible` (credential offer and proof request):** pass the decline confirmation its `onCancel` only while it is visible.

`CredentialCardGen` is the card Bifold's own views draw.

**What stays during 3.x.** No field a ViewModel returns is removed in a 3.x release, and neither is a field of its cards. New ones may be added. These are provisional and may be removed: `isStateErrorVisible`, `stateErrorMessage` and `handleRetryAfterStateError` on the proof request ([#108](https://github.com/fullboar/bifold-wallet/issues/108)), and the service function `setOfferAttributes` on the credential offer ([#124](https://github.com/fullboar/bifold-wallet/issues/124)).

## Answering a question

The asking feature takes a promise-returning callback. The answering feature takes the question's fields as arguments and reports a plain action, so it knows nothing about the promise. A wallet joins them, in a sheet or route of its own:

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

## Keeping the old screen working

When an existing screen is reworked, it stays exported under its current name and becomes a wrapper: it renders the new View, which calls the new ViewModel, and it turns each callback into the navigation the old screen used to do. There is one copy of the logic. The "Old-screen wrapper" columns in [`feature-actions.md`](feature-actions.md) say what that is for each pilot screen. Where two wrappers need the same navigation, the [navigation guide](navigation.md#the-exception-lists) names the shared hooks that are allowed.

## Container lookups

Much of `@bifold/core` still looks up its dependencies in the container. New code does not. `yarn lint` rejects a lookup in `packages/*` unless [`eslint-rules/container-lookup-exceptions.mjs`](../../eslint-rules/container-lookup-exceptions.mjs) lists it:

- `TOKENS.X`, or a token named through one of the groups `TOKENS` is built from, such as `SCREEN_TOKENS.X` (any import whose name ends in `_TOKENS`). Values and types both count, and only `TOKENS.UTIL_LOGGER` is allowed. Any other use of `TOKENS` or a group, such as `TOKENS[x]` or destructuring, counts as the whole object.
- `useServices`, unless the call spells out each token as `TOKENS.X` in an array. The tokens are then what is checked.
- Any use of `useContainer` or `ContainerContext`.

The rule follows these names from their import, under any name and from any module. The list holds one line per file and name, and a second use of a listed name in the same file passes. The exempt places, removing and moving lines, and what lint enforces are the same as for [route names](navigation.md#existing-code).

`container-impl.ts` implements the container and registers the defaults. It is listed, not exempt, so registering a new token there fails lint. `container-api.ts` declares the tokens and imports none, so lint reports nothing there.

CI rejects an added line in the list, the same way [as for route names](navigation.md#the-exception-lists).

Review has to catch:

- an `eslint-disable` comment for `bifold/no-container-lookups`, a wider exemption or a new `ignores`;
- a new token declared in `container-api.ts`;
- a lookup added in a navigator, or a file that isn't a navigator placed in `navigators/`;
- a container passed in as an argument and resolved with a string, such as `resolve('config')`, or a variable;
- `MainContainer.TOKENS`, a namespace, dynamic or type-level import, `export *`, or a local copy of the token strings.

## Testing

- **ViewModel:** `renderHook`, passing fakes for its services and callbacks. Cover every handler, every branch of each returned value, and every callback: when it fires and with what. No container, store provider or navigator is needed; if a test needs one, a dependency is being reached for, not passed in. For a ViewModel that reads records, mock the `@bifold/react-hooks` module; it needs no provider. For a ViewModel that logs, mock `useServices` from `container-api` to return a fake logger.
- **View:** mock the ViewModel module (`jest.mock('../use<Feature>ViewModel', ...)`) and assert rendering, `testID`s and that controls call the handlers. Stub a shared component that looks up the container. Business logic is tested in the ViewModel, not here.
- **Wrapper:** for a reworked screen, the tests that pinned the old behaviour still pass unchanged.
- **A question that crosses two screens:** one test with both real screens in real navigators, for what happens while the answering screen is open: the user backs out, the screens are removed, the exchange ends. See [`ProofRequestPickerOpen.test.tsx`](../../packages/core/__tests__/screens/ProofRequestPickerOpen.test.tsx).

## Checklist

- [ ] The ViewModel has no JSX, styles or theme values, and the View has no agent or service calls.
- [ ] The ViewModel imports nothing from a navigation library and no route names.
- [ ] The View keys its content by the record id: one mounting handles one record.
- [ ] Everything the ViewModel depends on is in its arguments, apart from the logger, translations and records read through `@bifold/react-hooks`. No new registry entry was added. `yarn lint` rejects an unlisted lookup and CI rejects an added exception line; check by eye for a new token.
- [ ] Each callback that reports an outcome fires once, when its result is final. One that can fire again, such as a question or a failed attempt, says so.
- [ ] Writes to app-owned state go through a callback, and a failure is shown to the user once.
- [ ] Conclusions from state come from a rule's hook, not from the ViewModel.
- [ ] The ViewModel's tests need no container, store provider, record provider or navigator.
- [ ] A reworked screen still works through its existing export, with its existing tests.
