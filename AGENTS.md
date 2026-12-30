# AGENTS.md

Guidance for coding agents working in this repository. People should read [`CONTRIBUTING`](CONTRIBUTING) first; the guides below apply to both.

## Read before you change

- Building a new screen or feature in a package: read [`docs/guides/mvvm.md`](docs/guides/mvvm.md).
- Adding or changing state, or anything computed from state: read [`docs/guides/derived-state.md`](docs/guides/derived-state.md).
- Anything in a package that would move the user to another screen: read [`docs/guides/navigation.md`](docs/guides/navigation.md).
- Adding or changing how a failure is handled: read [`docs/guides/error-handling.md`](docs/guides/error-handling.md).
- Unsure which layer code belongs to: read [`docs/guides/README.md`](docs/guides/README.md).

Check your diff against the guide's checklist before you finish.

## Rules

- New work follows the guides. When editing existing code, follow the pattern in the file you're in; migrate only when the issue asks for it.
- A package feature never navigates and never adds a registry entry. It takes what it needs as arguments and reports what happened. The logger, translations and theme come from their hooks.
- Existing public exports keep working. Do not remove or rename one without an issue that says so.
- If a change alters how something is done, update the guide in the same pull request.
- Every commit needs a DCO sign-off (`git commit -s`).
- Never put personal data, credential attributes, PINs, tokens or whole messages in a log or an error. Logs can be remote.
- Every `TouchableOpacity` and `Pressable` needs `accessibilityLabel`, `accessibilityRole`, `testID` and `hitSlop`. The shared `hitSlop` adds 44 on every side, so zero the edges that face another control.
- Localize all user-facing text, in every language under `packages/core/src/localization`. Use interpolation, not concatenation.
- Keep behaviour the same on iOS and Android, or explain the difference in the pull request.

## Decisions

- **Make the small ones yourself:** naming, file structure, test layout, which existing pattern to follow. Match the surrounding code and note the choice in the pull request.
- **Ask first about these:**
  - adding, removing or changing a public export
  - the actions a feature reports to the app
  - the shape of saved data
  - key, PIN, token or attestation handling
  - user-visible flow or text that the issue doesn't specify

## Before you open a pull request

- Run `yarn build` first, then `yarn typecheck`, `yarn lint` and `yarn test`, from the repository root. Packages use each other's build output.
- Format the files you changed: `yarn exec prettier --check <files>`.
- Add a changeset (`yarn changeset add`) if the change should release a new version. Documentation doesn't need one.
- Follow `.github/pull_request_template.md`. A person must own every pull request; see [`CONTRIBUTING`](CONTRIBUTING).
