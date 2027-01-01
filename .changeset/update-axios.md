---
'@bifold/core': patch
'@bifold/oca': patch
'@bifold/remote-logs': patch
---

Accept any axios 1.x release from 1.15.0. The `axios` peer range of `@bifold/core` and `@bifold/remote-logs`, and the `axios` dependency of `@bifold/oca` and `@bifold/remote-logs`, change from `~1.15.0` to `^1.15.0`. Bifold is now built and tested with axios 1.23.0. An app on axios 1.15 needs no change, unless a bundle or ledger URL is missing a slash after `http:` or `https:`: axios now rejects that URL, which may have worked on Android. With Yarn 4, an app that keeps `~1.15.0` gets a second, newer copy of axios for `@bifold/oca`. That copy doesn't see changes the app makes to axios's shared defaults. To keep one copy, use the same range, `^1.15.0`, in the app.
