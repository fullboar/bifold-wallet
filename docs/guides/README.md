# Architecture Guides

Read the guide for the kind of change you are making before you start. Each one says when to read it and ends with a checklist to run against your diff.

| Guide                                      | Read before                                                                         |
| ------------------------------------------ | ----------------------------------------------------------------------------------- |
| [`mvvm.md`](mvvm.md)                       | Building a new screen or feature in a package                                       |
| [`derived-state.md`](derived-state.md)     | Adding or changing state, or anything computed from state                           |
| [`navigation.md`](navigation.md)           | Anything in a package that would move the user to another screen                    |
| [`error-handling.md`](error-handling.md)   | Adding or changing how a package handles a failure                                  |
| [`state-ownership.md`](state-ownership.md) | Reworking a pilot screen, or passing a feature state it used to read from the store |
| [`feature-actions.md`](feature-actions.md) | Reworking a pilot screen, or wiring a pilot feature into a wallet                   |

**Status: seed.** These describe the target for new work. The features in [`packages/core/src/features/`](../../packages/core/src/features/) follow them, apart from what [Until fixed](feature-actions.md#until-fixed) lists. Most other code in `@bifold/core` predates them. When editing existing code, follow the pattern in the file you're in; migrate only when the issue asks for it. Sections marked _Proposed_ are not yet agreed.

## The three layers

Bifold is two things: packages to contribute to, and a reference wallet to start from. Code belongs to one of three layers, and each layer has one owner.

| Layer               | Holds                                                                                                            | Customized by            | Lives in                                                 |
| ------------------- | ---------------------------------------------------------------------------------------------------------------- | ------------------------ | -------------------------------------------------------- |
| **Protocol**        | Credential exchange, formats, storage, cryptography                                                              | Nobody                   | Credo                                                    |
| **Wallet features** | Offers, proofs, credential refresh, PIN and lockout rules, attestation, how credentials and proofs are displayed | Rarely, through settings | Bifold packages (`packages/*`)                           |
| **App**             | Navigation, onboarding order, branding, layout                                                                   | Everyone                 | Each wallet, starting from the reference (`samples/app`) |

## What follows from the layers

- **A wallet feature never chooses the next screen.** It reports what happened; the app decides where to go. See [`navigation.md`](navigation.md).
- **A wallet feature is logic plus a view.** An app can replace the view and keep the logic. See [`mvvm.md`](mvvm.md).
- **A wallet feature says what it needs.** State and services arrive as arguments, not through a lookup. The logger, translations, theme and the hooks that read Credo records by id or as a list are the only exceptions. See [`mvvm.md`](mvvm.md).
- **A failure is shown once.** The feature reports it; the app shows it. See [`error-handling.md`](error-handling.md).
- **Packages store facts and compute conclusions.** One pure rule answers each question. See [`derived-state.md`](derived-state.md).
- **Existing public imports keep working.** A reworked feature ships next to the screen it replaces, and that screen becomes a thin wrapper over the new logic.

## Changing a guide

Change the guide in the same pull request that changes the pattern. A guide that disagrees with the code is worse than no guide.
