// For the package owner, on their own machine, logged in to npm. It creates each preview name with an empty
// 0.0.0, which keeps `latest` off the previews and lets a trusted publisher be added. Dry run unless
// --publish-for-real is given.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { parseArgs } from 'node:util'

import {
  PACKAGES,
  REGISTRY_ARGS,
  REPOSITORY_URL,
  STAGE_VERSION,
  isMain,
  lookupPackage,
  lookupTags,
  print,
  run as runCommand,
  waitForNpm,
} from './packages.mjs'

const VERSION = '0.0.0'
const DEPRECATION = 'Placeholder only. Install a pilot preview by exact version.'

function publishPlaceholder({ name, source }, { forReal, run }) {
  const dir = mkdtempSync(join(tmpdir(), 'preview-placeholder-'))
  const manifest = {
    name,
    version: VERSION,
    description: `Placeholder for the pilot previews of ${source} from fullboar/bifold-wallet. It holds no code.`,
    license: 'Apache-2.0',
    repository: { type: 'git', url: REPOSITORY_URL },
  }
  try {
    writeFileSync(join(dir, 'package.json'), `${JSON.stringify(manifest, null, 2)}\n`)
    const args = ['publish', '--access', 'public', '--ignore-scripts', ...REGISTRY_ARGS]
    if (!forReal) args.push('--dry-run')
    run('npm', args, { cwd: dir })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

async function describeTags(name, { fetch, wait }) {
  for (let attempt = 1; attempt <= 6; attempt++) {
    const tags = await lookupTags(name, fetch).catch(() => undefined)
    if (tags) return JSON.stringify(tags)
    if (attempt < 6) await wait(10_000)
  }
  return 'tags not readable yet; run again in a few minutes'
}

// Also true after a run that stopped between publishing and deprecating.
function needsDeprecation(existing) {
  if (!existing || existing.tags.latest === STAGE_VERSION) return true
  const placeholder = existing.versions[VERSION]
  return Boolean(placeholder) && !placeholder.deprecated
}

// `npm deprecate` succeeds without changing anything when it cannot see 0.0.0.
const canDeprecate = (existing) => Boolean(existing?.versions[VERSION]) && existing.tags.latest !== STAGE_VERSION

function createOne(pkg, existing, { forReal, run }) {
  if (existing) print(`${pkg.name} already exists`)
  else publishPlaceholder(pkg, { forReal, run })
}

function rehearse(found, run) {
  for (const [index, pkg] of PACKAGES.entries()) {
    createOne(pkg, found[index], { forReal: false, run })
    if (needsDeprecation(found[index])) print(`would deprecate ${pkg.name}@${VERSION}`)
  }
}

// A failure does not stop the rest: npm also refuses a name that an earlier run has staged.
function publishMissing(found, run) {
  let failed = false
  for (const [index, pkg] of PACKAGES.entries()) {
    try {
      createOne(pkg, found[index], { forReal: true, run })
    } catch (error) {
      // npm prints its own errors, but not a failure to write the package's folder.
      print(`${pkg.name}: ${error.message}`)
      failed = true
    }
  }
  if (failed) {
    print(
      'A publish failed; the error is above. A name an earlier run staged will still appear. ' +
        'It is safe to stop with Ctrl-C and run this again.'
    )
  }
  return failed
}

function checkLogin(run) {
  try {
    run('npm', ['whoami', ...REGISTRY_ARGS])
  } catch (error) {
    throw new Error('npm could not confirm your login; run `npm login`, then run this again', { cause: error })
  }
}

async function createAll(found, { run, look, wait }) {
  const failed = publishMissing(found, run)
  const names = PACKAGES.filter((_, index) => needsDeprecation(found[index])).map(({ name }) => name)
  const { waiting } = await waitForNpm(names, async (name) => canDeprecate(await look(name).catch(() => null)), wait)
  for (const name of names.filter((name) => !waiting.includes(name))) {
    run('npm', ['deprecate', `${name}@${VERSION}`, DEPRECATION, ...REGISTRY_ARGS])
  }
  if (waiting.length === 0) return
  const next = failed ? 'A publish failed: fix the error above, then run this again' : 'Run this again in a few minutes'
  throw new Error(`Not finished; npm still does not have: ${waiting.join(', ')}. ${next}; that is safe.`)
}

export async function createPlaceholders({ forReal = false, run, fetch = globalThis.fetch, wait = sleep }) {
  if (forReal) checkLogin(run)
  const look = (name) => lookupPackage(name, fetch, { fresh: true })
  // Every name is looked up before anything is written, so an unclear answer changes nothing.
  const found = []
  for (const { name } of PACKAGES) found.push(await look(name))
  if (forReal) await createAll(found, { run, look, wait })
  else rehearse(found, run)

  print('')
  for (const [index, { name }] of PACKAGES.entries()) {
    const onNpm = forReal || found[index]
    print(`${name}: ${onNpm ? await describeTags(name, { fetch, wait }) : 'not on npm'}`)
  }
  if (!forReal) print('\nDry run: nothing was published. Add --publish-for-real to do it.')
}

// parseArgs is strict: a mistyped flag fails the run instead of passing as a dry run.
export function commandLine(args) {
  const { values } = parseArgs({ args, options: { 'publish-for-real': { type: 'boolean' } } })
  return { forReal: values['publish-for-real'] === true }
}

if (isMain(import.meta.url)) await createPlaceholders({ ...commandLine(process.argv.slice(2)), run: runCommand })
