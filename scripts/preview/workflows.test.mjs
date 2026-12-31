import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

const read = (name) => readFileSync(new URL(`../../.github/workflows/${name}`, import.meta.url), 'utf8')

// Maps each key at `indent` spaces to the text under it. Enough for these files, with no YAML library.
function blocks(yaml, indent) {
  const result = {}
  let key
  for (const line of yaml.split('\n')) {
    const match = line.match(new RegExp(`^ {${indent}}([\\w-]+):(.*)$`))
    if (match) {
      key = match[1]
      result[key] = `${match[2]}\n`
    } else if (key) result[key] += `${line}\n`
  }
  return result
}

const jobsOf = (yaml) => blocks(blocks(yaml, 0).jobs, 2)

test('no job of the upstream release workflow runs outside the upstream repository', () => {
  const jobs = Object.entries(jobsOf(read('publish.yaml')))
  assert.ok(jobs.length > 0)
  for (const [name, job] of jobs) {
    assert.match(job, /^ {4}if: github\.repository == 'digital-credential-frameworks\/bifold-wallet'$/m, name)
  }
})

const preview = read('publish-preview.yaml')

test('the preview workflow starts only by hand, as a dry run unless told otherwise', () => {
  const { on } = blocks(preview, 0)
  assert.deepEqual(Object.keys(blocks(on, 2)), ['workflow_dispatch'])
  assert.match(on, /^ +default: dry-run$/m)
})

test('only the publish job can publish, only from main and only through the environment', () => {
  const jobs = jobsOf(preview)
  assert.equal(blocks(preview, 0).permissions.trim(), '{}')
  assert.deepEqual(
    Object.keys(jobs).filter((name) => jobs[name].includes('id-token: write')),
    ['publish']
  )
  assert.match(jobs.publish, /^ {4}if: inputs\.mode == 'publish' && github\.ref == 'refs\/heads\/main'$/m)
  assert.match(jobs.publish, /^ {4}environment: npm-preview$/m)
})

test('nothing but the publish job is given an identity or write access', () => {
  assert.match(preview, /^permissions: \{\}$/m)
  assert.doesNotMatch(preview, /write-all/)
  assert.equal(preview.split('id-token: write').length - 1, 1)
  assert.match(jobsOf(preview).publish, /^ {6}id-token: write$/m)
})

test('only the publish job asks for a real publish', () => {
  assert.equal(preview.split('--publish-for-real').length - 1, 1)
  assert.match(jobsOf(preview).publish, / --publish-for-real$/m)
})
