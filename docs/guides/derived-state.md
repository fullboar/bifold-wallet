# Derived-State Guide

Read before adding state to a package, changing what is stored, or writing anything that is computed from other state.

Reference implementation: [`rules.ts`](../../packages/core/src/state/proof-request/rules.ts) in `packages/core/src/state/proof-request/`. It covers the rule layer only. For a rule whose [facts the app owns](#facts-the-app-owns), see [`rules.ts`](../../packages/core/src/state/tours/rules.ts) in `packages/core/src/state/tours/`.

## Core rule: derive, don't store

- Store only **facts**: raw data from a server, the device, the agent or the user. Never store conclusions ("isExpired", "isLockedOut", "canOpenWallet").
- "Completed" is usually a conclusion. Store what the user did (agreed to terms version 3), not that a step is done; `isTermsComplete` in `onboarding.ts` already works this way, so a new terms version reopens the step without anything being reset.
- Compute conclusions on read. A stored conclusion goes stale and disagrees with its facts.
- When a conclusion moves into a rule, delete the actions, reducer cases, persisted fields and launch-time resets that only existed to hold it.
- A stored value that mixes facts with conclusions is split into one fact per source; the conclusions move into the rule.

## Layers

```
facts (store or app)  →  selector  →  rule (pure fn)  →  hook  →  UI
```

| Layer            | Job                                                                     | Must not                                    |
| ---------------- | ----------------------------------------------------------------------- | ------------------------------------------- |
| **Rule**         | Pure fn `(facts, now) => result`. The single definition of the concept. | Import React, the store, or read the clock. |
| **Selector**     | Picks facts out of state and calls the rule.                            | Contain business logic.                     |
| **Hook**         | Reads state, calls the selector, memoizes.                              | Log, dispatch, or re-implement the rule.    |
| **UI / effects** | Branch on the result.                                                   | Re-derive the answer.                       |

A rule whose facts are already at hand, such as a ViewModel's arguments and records, is called directly. Add a selector and a hook when the facts come from a store.

## Facts the app owns

A package cannot assume where an app keeps its state. When a rule needs facts that the app owns:

- The rule stays a pure `get<Concept>(facts, now)` in the package. It is the shared part.
- The app does the selector's job: it reads its own store, builds `<Concept>Facts`, and calls the rule. The package may ship a selector for its own store as the default.
- A feature that needs the result takes it, or the facts, as an argument (see [`mvvm.md`](mvvm.md)). It does not read a store the app may not have.
- A feature that changes an app-owned fact reports the change through a callback. The app writes it, and the feature sees the new value on its next read.

The state the pilot screens use, with the owner of each piece, is listed in [`state-ownership.md`](state-ownership.md).

## Facts outside any store

When the facts live in device storage that one service owns (for example a PIN attempt record):

- The service's reader does the selector's job: it reads the raw record, turns it into `<Concept>Facts`, and calls the rule. Keep the step from raw record to facts a pure function.
- If a decision is followed by a write (check the lock, then record the attempt), the service does both in one step. Don't give screens a hook value to decide on; it can be out of date by the time they act.
- Add a hook only when a screen needs to follow the value live.

## Naming

- Raw-input types end in `Fact`/`Facts`: `LockoutFacts`. Readers know it is unprocessed data.
- Rules are `get<Concept>`: `getLockout`. Selectors are `select<Concept>`. Hooks are `use<Concept>`.
- When the facts live outside the store, the async reader that gathers them and calls the rule is `read<Concept>`, not `select…`: it can throw.
- A rule whose callers only need yes/no is an `is<Concept>` predicate returning `boolean`. Switch it to an enum result once a caller needs a third state.
- Result kinds are a string `enum`, never bare string literals.
- _Proposed._ Rule, selector and hook live together in `packages/core/src/state/<domain>/`.
- A rule that only one feature uses lives in that feature's folder, `packages/core/src/features/<feature>/`.

## Rule design

- One function answers the question everywhere. If two places decide it, merge them.
- Return a discriminated union; attach data only to the variants that have it.
- Take `now: Date` as a required parameter so tests control time; no `Date.now()` default. Only the hook (or an imperative caller) creates `now`, once, and passes it to every selector so composed rules agree on the time.
- Build on another rule's result instead of repeating its logic: pass it in as a fact. A rule that does no date math of its own takes no `now`.
- Order checks by authority: not applicable → authoritative signals → missing data → computed values.
- Distinguish "nothing to judge" (`None`) from "can't tell" (`Unknown`). Never let missing data read as healthy, and never let it read as allowed.
- State what a missing input means in a comment on the rule.
- Compare dates as calendar days, not milliseconds.
- When callers need several answers that can hold at once, return a record of booleans rather than one enum kind. Split the type on the deciding flag so combinations the rule can't produce don't type-check.

## Side effects

- Logging, analytics and other effects live in **one** effect keyed on the derived value, not in the hook (every hook consumer would run it).
- Never log values that reveal personal information.
- Saving to disk is not part of a state change. A state change can be tested without storage.

## Testing

- Rule: table-driven unit tests covering every branch and boundary.
- Selector: maps state → facts correctly.
- Hook: one connected test with the real providers.
- Before changing what is stored, pin the existing transitions in tests against the old actions, then port only the dispatches; the expected values must not change.
- Prove tests aren't theater: gut the implementation and confirm they fail.

## Scope discipline

- A refactor is behaviour-preserving unless a change is explicitly agreed; list any behaviour change in the pull request.
- Data that existing wallets have saved must survive. Removing a persisted field needs a migration, not only a code change.
- Once a rule exists, move every reader of its raw inputs onto the rule or its selector and delete the helpers it replaces. Grep the stored fields to prove it.
- Remove now-dead code in the same pull request.
- Don't add re-render triggers (such as midnight timers) speculatively; recompute on state change until a need is shown.

## Checklist

- [ ] Nothing new is stored that could be computed from facts already stored.
- [ ] The rule is a pure function with no React, store or clock access, and takes `now` if it uses time.
- [ ] One rule answers the question; no screen, navigator or hook re-derives it.
- [ ] Missing data produces `Unknown` or a documented default, never a silent "fine".
- [ ] Facts the app owns reach the rule as arguments.
- [ ] The rule has table-driven tests for every branch; transitions were pinned before storage changed.
- [ ] Saved data from the previous release still loads.
