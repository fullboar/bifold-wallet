---
'@bifold/react-hooks': patch
---

Format data for credential and proof exchanges is now read when one of its hooks is first used, not when the providers mount. An app that never uses `useCredentialsFormatData`, `useCredentialFormatDataById`, `useProofsFormatData` or `useProofFormatDataById` no longer pays for those reads. Once started, reading carries on, including for a new agent.

An app that first uses one of these hooks some time after the providers mount sees two differences:

- `loading` is `true`, and the by-id hooks return `undefined`, until that first read finishes.
- A record saved between the providers mounting and that first use is listed where the wallet returns it, not first.

To keep the earlier timing, use the hook in a component near the top of the app, under `AgentProvider`, so that the read starts as the app mounts.
