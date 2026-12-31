# Preview packages

The `Publish Preview Packages` workflow publishes all seven packages as pilot previews, so a wallet can try this fork without waiting for an upstream release. They are not official Bifold releases.

## How they differ from the `@bifold` packages

- They are named `@fullboar/bifold-<package>`, for example `@fullboar/bifold-core`.
- Their version is `<current version>-pilot.<run number>.<run attempt>`, under the `pilot` tag. `latest` is an empty `0.0.0` placeholder, so install by exact version.
- The code still imports `@bifold/*`. The app supplies those names with npm aliases.
- They depend on each other through peer dependencies on the exact version. This includes `remote-logs` on `core`, which is a dependency in the source: as a dependency, Yarn installs a second copy of core.

Only the published copies are renamed. The source in `packages/` keeps its names.

## Install them in a wallet

Alias every Bifold package the wallet uses, all at the same version. The run summary prints the lines.

```json
"@bifold/core": "npm:@fullboar/bifold-core@<version>",
"@bifold/oca": "npm:@fullboar/bifold-oca@<version>",
"@bifold/react-hooks": "npm:@fullboar/bifold-react-hooks@<version>",
"@bifold/verifier": "npm:@fullboar/bifold-verifier@<version>"
```

`core` needs `oca`, `verifier` and `react-hooks`. `verifier` needs `react-hooks`. `remote-logs` needs `core`.

Use a version after `3.1.6-pilot.2.1`. Up to that one, the previews have no `devDependencies`, and a wallet whose Metro config reads that list, as BC Wallet's does, cannot bundle.

If the wallet carries a `patch:` on a `@bifold` package, make the patch again for the preview:

1. Set the package to its plain alias, like the others, and run `yarn install`. `yarn patch` only finds packages that are already installed. Do this for each new preview version too.
2. Run `yarn patch` with the preview's real name, for example `yarn patch "@fullboar/bifold-remote-logs@npm:<version>"`. The `@bifold` name is not found. Make the same changes in the folder it prints.
3. Run `yarn patch-commit -s <folder>`. It writes the new file in `.yarn/patches`, but does not add it to `package.json`, and gives no warning.
4. Set the dependency by hand, then delete the old patch file:

   ```json
   "@bifold/remote-logs": "patch:@fullboar/bifold-remote-logs@npm%3A<version>#~/.yarn/patches/<new file>.patch"
   ```

Run `yarn install`, then check the result:

- `yarn info -A -R --name-only | grep bifold` lists each preview once, plus a line for each patch, and no `@bifold/<package>@npm:` line. An unpatched copy listed beside its patch is normal.
- The patched code is in `node_modules/@bifold/<package>`.
- If the wallet uses `react-native-attestation`, run `pod install` and commit `Podfile.lock`. Its version and checksum change, and `pod install --deployment` fails until they do.

BC Wallet needed no other change: `package.json`, `yarn.lock`, one patch file and `Podfile.lock`.

With npm, use `--legacy-peer-deps`: some third-party peer ranges conflict, as they do for the `@bifold` packages.

## One-time setup (package owner)

Do these in order. No npm token or secret is added to the repository or to GitHub. `npm login` in step 5 does save a token in `~/.npmrc` on your own machine, and step 7 removes it. `publish.yaml`, the upstream release workflow, stays disabled.

1. Check that your npm account owns the `@fullboar` scope and has two-factor authentication on.

2. In the repository, under Settings, Environments, create `npm-preview`: add yourself as a required reviewer, leave "Prevent self-review" off, limit deployment branches to `main`, and add no secrets. Turn off "Allow administrators to bypass configured protection rules" before any trusted publisher is added. The branch limit is what stops a changed copy of the workflow on another branch, because npm does not check the branch. Do this before the workflow is on `main`: GitHub creates a missing environment with no protection.

3. Merge the pull request that adds the workflow.

4. Run a dry run and read the run summary. It will report that the seven packages are not on npm yet.

   ```sh
   gh workflow run publish-preview.yaml --repo fullboar/bifold-wallet --ref main -f mode=dry-run
   ```

5. Create the placeholders from an up-to-date `main`, on your own machine. Read `scripts/preview/placeholders.mjs` first. The first command is a dry run.

   ```sh
   npm login
   node scripts/preview/placeholders.mjs
   node scripts/preview/placeholders.mjs --publish-for-real
   ```

   The real run publishes every missing name, waits up to ten minutes for npm to have them all, then deprecates them. While it waits, it prints the names that are not ready. npm may ask for two-factor authentication again before it deprecates: npm can skip it for five minutes, and the wait can be longer than that.

   While it is publishing, pressing Ctrl-C at npm's two-factor prompt cancels only that package, and the script goes on to the next one. To stop the script, press Ctrl-C once it is waiting.

   It ends by listing all seven, each of which should show only `{"latest":"0.0.0"}`. If it stops early, run it again; that is safe at any point. If npm then refuses a publish because the version is "previously staged", that is expected, and the script waits for the name.

6. Add a trusted publisher to each package. `npm trust` needs a recent npm; these flags were checked against 11.19.1.

   ```sh
   npm install -g npm@11.19.1
   for name in react-hooks oca verifier core remote-logs react-native-attestation expo-attestation; do
     npm trust github "@fullboar/bifold-$name" --repo fullboar/bifold-wallet \
       --file publish-preview.yaml --env npm-preview --allow-publish --yes || { echo "stopped at $name"; break; }
     sleep 2
   done
   ```

   npm asks for two-factor authentication on the first one; choose to skip it for the next five minutes. The pause avoids npm's rate limit. If it stops, fix the cause and run it again for the packages that are left. Then check all seven:

   ```sh
   for name in react-hooks oca verifier core remote-logs react-native-attestation expo-attestation; do
     echo "@fullboar/bifold-$name"
     npm trust list "@fullboar/bifold-$name"
     sleep 2
   done
   ```

   Each must show repository `fullboar/bifold-wallet`, file `publish-preview.yaml`, environment `npm-preview` and the permission `publish`. Do not allow `npm dist-tag`. A new trusted publisher expires if nothing is published with it within two days, so go on to the publish soon.

7. Log out, which removes the token from your machine.

   ```sh
   npm logout
   ```

8. Publish, then approve the `npm-preview` deployment on the run page.

   ```sh
   gh workflow run publish-preview.yaml --repo fullboar/bifold-wallet --ref main -f mode=publish
   ```

   Check all seven. `latest` must still be `0.0.0`, `pilot` must be the new version, and the version must show an attestation (provenance).

   ```sh
   VERSION=<version from the run summary>
   for name in react-hooks oca verifier core remote-logs react-native-attestation expo-attestation; do
     npm view "@fullboar/bifold-$name" dist-tags
     npm view "@fullboar/bifold-$name@$VERSION" dist.attestations
   done
   ```

9. Install the published previews in an empty directory outside the repository, with `VERSION` set as above.

   ```sh
   mkdir preview-check && cd preview-check
   printf 'nodeLinker: node-modules\nenableScripts: false\nenableImmutableInstalls: false\n' > .yarnrc.yml
   echo '{ "name": "preview-check", "private": true, "packageManager": "yarn@4.9.2" }' > package.json
   touch yarn.lock
   specs=()
   for name in react-hooks oca verifier core remote-logs react-native-attestation expo-attestation; do
     specs+=("@bifold/$name@npm:@fullboar/bifold-$name@$VERSION")
   done
   yarn add "${specs[@]}"
   yarn info -A --name-only | grep bifold
   ```

   Expect seven lines, one for each `@fullboar/bifold-*` package, and none that starts with `@bifold/`.

10. Optional, after the first success: in each package's publishing access on npmjs.com, choose "Require two-factor authentication and disallow tokens".

## Later runs

Run step 4 to rehearse and step 8 to publish. Publishing works only from `main`.

## After a partial failure

A published version cannot be replaced. The run summary lists what was published and each package's tags before the run. Wallets pin exact versions, so a half-published version reaches nobody who has not been given it.

The `npm dist-tag` and `npm trust` commands below need `npm login`; run `npm logout` when you have finished.

- To publish again, choose "Re-run all jobs", which builds a new version from the same commit. If the fix is a newer commit on `main`, start a new run (step 8) instead. "Re-run failed jobs" reuses the old tarballs and is refused.
- To put `pilot` back instead: `npm dist-tag add @fullboar/bifold-<package>@<previous version> pilot`. If it had no `pilot` before: `npm dist-tag rm @fullboar/bifold-<package> pilot`.
- If `latest` moved: `npm dist-tag add @fullboar/bifold-<package>@0.0.0 latest`.
- "Could not confirm" means the registry had not caught up when the check ended: after ten minutes, or sooner if another package's `latest` moved. Check with `npm view @fullboar/bifold-<package> dist-tags` before doing anything.
- A publish is refused while a package's `latest` is `0.0.0-stage`, because npm is still creating it. Wait a few minutes, then choose "Re-run all jobs".
- If a trusted publisher expired, find its id with `npm trust list @fullboar/bifold-<package>`, remove it with `npm trust revoke @fullboar/bifold-<package> --id=<id>`, and repeat step 6 for that package.
