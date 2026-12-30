# MVVM Guide

Read before building a new screen or feature in a package. New work uses MVVM. When editing existing code, follow the pattern in the file you're in; migrate to MVVM only when the issue asks for it.

Reference implementation: none yet. The first reworked feature becomes it, and this guide is updated to cite it.

## Layout

_Proposed._ A feature lives in `packages/core/src/features/<feature>/`, with tests beside the code. Jest already picks up `*.test.ts(x)` files anywhere under `src`; existing tests live in `packages/core/__tests__/` and stay there.

```
features/credential-offer/
  CredentialOfferScreen.tsx            View
  CredentialOfferScreen.test.tsx
  useCredentialOfferViewModel.ts       ViewModel
  useCredentialOfferViewModel.test.ts
```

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
- **Ambient services are the exception.** A ViewModel may get the logger and translations from their hooks, and a View may get the theme from its hook. Every feature needs these and none of them changes what the feature does, so passing them through every signature adds noise without adding information. The list is these three. To add to it, change this guide.
- **It never navigates.** It does not take `navigation` and does not import a route name. When something happens that the app may act on, it calls a callback: `onAccepted`, `onDeclined`, `onFailed`, `onOpenCredentialDetails`. See [`navigation.md`](navigation.md).
- **It says when its result is final.** If the view shows progress before an operation finishes, the "accepted" callback fires when the operation has finished, not when the button was pressed.
- **Where it needs an answer back, it asks and waits.** A step that returns a value into the feature, such as choosing a different credential, is a callback that returns a promise, not a navigation. The answer can be "cancelled", and it can arrive after the feature has finished; handle both.
- **It writes app-owned state through a callback.** If the feature changes a value the app owns, such as a "tour seen" flag, it takes the value as an argument and reports the change. It does not dispatch to a store the app may not have.
- **It does not show its own failures if it reports them.** One layer presents a failure. See [`error-handling.md`](error-handling.md).
- Return a flat object of display values and handlers: `headerText`, `sections`, `isLoading`, `handleAccept`. Handlers are `handle<Action>`.
- Memoize derived values with `useMemo` and handlers with `useCallback` so their references stay stable.

```ts
type CredentialOfferViewModelArgs = {
  credentialId: string
  services: { acceptOffer: (id: string) => Promise<void>; declineOffer: (id: string) => Promise<void> }
  onAccepted: (credentialId: string) => void
  onDeclined: () => void
  onFailed: (error: BifoldError) => void
}

export const useCredentialOfferViewModel = (args: CredentialOfferViewModelArgs) => {
  // ...
  return { headerText, attributes, isAccepting, handleAccept, handleDecline }
}
```

## Replacing the view

An app that wants its own screen calls the ViewModel from its own component. An app that wants the default passes callbacks to the default View. Both use the same logic, and both wire the callbacks to their own navigation.

## Keeping the old screen working

When an existing screen is reworked, it stays exported under its current name and becomes a wrapper: it calls the new ViewModel, renders the new View, and turns each callback into the navigation the old screen used to do. There is one copy of the logic.

## Testing

- **ViewModel:** `renderHook`, passing fakes for its services and callbacks. Cover every handler, every branch of each returned value, and every callback: when it fires and with what. No container, store provider or navigator is needed; if a test needs one, a dependency is being reached for, not passed in.
- **View:** mock the ViewModel module (`jest.mock('./use<Feature>ViewModel', ...)`) and assert rendering, `testID`s and that controls call the handlers. Business logic is tested in the ViewModel, not here.
- **Wrapper:** for a reworked screen, the tests that pinned the old behaviour still pass unchanged.

## Checklist

- [ ] The ViewModel has no JSX, styles or theme values, and the View has no agent or service calls.
- [ ] The ViewModel imports nothing from a navigation library and no route names.
- [ ] Everything the ViewModel depends on is in its arguments, apart from the logger and translations. No new registry entry was added.
- [ ] Each callback fires once, when its result is final.
- [ ] Writes to app-owned state go through a callback, and a failure is shown to the user once.
- [ ] Conclusions from state come from a rule's hook, not from the ViewModel.
- [ ] The ViewModel's tests need no container, store provider or navigator.
- [ ] A reworked screen still works through its existing export, with its existing tests.
