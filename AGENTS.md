# AGENTS.md

Guidance for coding agents working in this repository. People should read [`CONTRIBUTING`](CONTRIBUTING) first; the guides below apply to both.

## Read before you change

- Building a new screen or feature in a package: read [`docs/guides/mvvm.md`](docs/guides/mvvm.md).
- Adding or changing state, or anything computed from state: read [`docs/guides/derived-state.md`](docs/guides/derived-state.md).
- Anything in a package that would move the user to another screen: read [`docs/guides/navigation.md`](docs/guides/navigation.md).
- Unsure which layer code belongs to: read [`docs/guides/README.md`](docs/guides/README.md).

Check your diff against the guide's checklist before you finish.

## Rules

- New work follows the guides. When editing existing code, follow the pattern in the file you're in; migrate only when the issue asks for it.
- A package feature never navigates and never adds a registry entry. It takes what it needs as arguments and reports what happened. The logger, translations and theme come from their hooks.
- Existing public exports keep working. Do not remove or rename one without an issue that says so.
- If a change alters how something is done, update the guide in the same pull request.
- Every commit needs a DCO sign-off (`git commit -s`).
