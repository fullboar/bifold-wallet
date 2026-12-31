import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { devNull, tmpdir } from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { addedLines, parseList } from './check-exception-lists.mjs'

const numbered = (...lines) => lines.map((line, index) => ({ line, number: index + 2 }))

const added = (base, head, gone = []) =>
  addedLines(numbered(...base), numbered(...head), (file) => !gone.includes(file)).map(
    ({ line, number, movedFrom }) => [number, line, movedFrom]
  )

test('an added line is returned with its line number', () => {
  assert.deepEqual(added(['a.ts K1'], ['a.ts K1', 'b.ts K1']), [[3, 'b.ts K1', undefined]])
})

test('removing one line does not make room for a different entry', () => {
  assert.deepEqual(added(['a.ts K1', 'b.ts K2'], ['a.ts K1', 'b.ts K3']), [[3, 'b.ts K3', undefined]])
})

test('a renamed file takes all its lines with it', () => {
  const base = ['a.ts K1', 'a.ts @react-navigation/native useNavigation']
  const head = ['z.ts K1', 'z.ts @react-navigation/native useNavigation']
  assert.deepEqual(added(base, head, ['a.ts']), [])
})

test('each added line needs its own removed line', () => {
  assert.deepEqual(added(['a.ts K1'], ['y.ts K1', 'z.ts K1'], ['a.ts']), [[3, 'z.ts K1', undefined]])
})

test('an entry cannot move between two files that stay', () => {
  assert.deepEqual(added(['a.ts K1'], ['b.ts K1']), [[2, 'b.ts K1', 'a.ts']])
})

test('a move cannot bring a new entry', () => {
  assert.deepEqual(added(['a.ts K1'], ['z.ts K1', 'z.ts K2'], ['a.ts']), [[3, 'z.ts K2', undefined]])
})

test('a move must keep the whole entry', () => {
  const base = ['a.ts @react-navigation/native useNavigation']
  for (const line of ['z.ts @react-navigation/native useRoute', 'z.ts @react-navigation/stack useNavigation']) {
    assert.deepEqual(added(base, [line], ['a.ts']), [[2, line, undefined]])
  }
})

test('removing lines adds nothing', () => {
  assert.deepEqual(added(['a.ts K1', 'b.ts K2'], ['a.ts K1']), [])
})

test('the order of repeated entries does not change the result', () => {
  for (const base of [
    ['a.ts K1', 'b.ts K1'],
    ['b.ts K1', 'a.ts K1'],
  ]) {
    assert.deepEqual(added(base, ['y.ts K1', 'z.ts K1'], ['a.ts']), [[3, 'z.ts K1', 'b.ts']])
  }
})

const parsed = (text) => parseList(text)?.map(({ line, number }) => [number, line]) ?? null

test('comments, reordering and layout are read', () => {
  const commented = "// top\nexport default [\n  'b.ts K2',\n  // it's a note, with 'quotes'\n  'a.ts K1', // end\n]\n"
  assert.deepEqual(parsed(commented), [
    [3, 'b.ts K2'],
    [5, 'a.ts K1'],
  ])
  assert.deepEqual(parsed("export default ['a.ts K1', 'a.ts K1']\r\n"), [
    [1, 'a.ts K1'],
    [1, 'a.ts K1'],
  ])
  assert.deepEqual(parsed('export default []\n'), [])
})

test('a second copy of a line counts as added', () => {
  assert.deepEqual(added(['a.ts K1'], ['a.ts K1', 'a.ts K1']), [[3, 'a.ts K1', undefined]])
})

test('any other form cannot be read', () => {
  for (const text of [
    "import x from './x.mjs'\nexport default [...x, 'a.ts K1']\n",
    "export default ['a.ts K1'].concat(['b.ts K2'])\n",
    "process.exit(0)\nexport default ['a.ts K1']\n",
    "/* note */\nexport default ['a.ts K1']\n",
    'export default ["a.ts K1"]\n',
    "export default ['a.ts K\\x31']\n",
    "export default [\n  // note\u2028  'a.ts K1',\n]\n",
    '',
  ]) {
    assert.equal(parseList(text), null, JSON.stringify(text))
  }
})

test('the script compares a merge commit with its first parent', (t) => {
  const script = fileURLToPath(new URL('check-exception-lists.mjs', import.meta.url))
  const directory = mkdtempSync(path.join(tmpdir(), 'exception-lists-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))

  // No GIT_DIR or the like, which would point these commands at another repository; no global hooks.
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')))
  Object.assign(env, { GIT_CONFIG_GLOBAL: devNull, GIT_CONFIG_NOSYSTEM: '1' })
  const options = { cwd: directory, env, encoding: 'utf8', stdio: 'pipe' }
  const git = (...args) => execFileSync('git', args, options)
  const check = (...revisions) => spawnSync(process.execPath, [script, ...revisions], options)
  const commit = (list, ...lines) => {
    const file = path.join(directory, 'eslint-rules', `${list}-exceptions.mjs`)
    writeFileSync(file, `export default [\n${lines.map((line) => `  '${line}',\n`).join('')}]\n`)
    git('add', '-A')
    git('commit', '-m', 'change')
  }
  const mergeIntoMain = (branch) => {
    git('checkout', '--detach', 'main')
    git('merge', '--no-ff', '-m', 'merge', branch)
  }

  git('init', '-b', 'main')
  git('config', 'user.name', 'Test')
  git('config', 'user.email', 'test@example.invalid')
  git('config', 'commit.gpgsign', 'false')
  mkdirSync(path.join(directory, 'eslint-rules'))
  writeFileSync(path.join(directory, 'b.ts'), '')
  commit('some', 'a.ts K1', 'b.ts K2', 'c.ts K3')

  git('checkout', '-b', 'feature')
  writeFileSync(path.join(directory, 'd.ts'), '')
  git('add', '-A')
  git('commit', '-m', 'unrelated')
  git('checkout', 'main')
  commit('some', 'b.ts K2', 'c.ts K3')
  mergeIntoMain('feature')
  assert.equal(check('HEAD^1').status, 0)

  git('checkout', 'feature')
  commit('some', 'a.ts K1', 'b.ts K2', 'c.ts K3', 'd.ts K4')
  mergeIntoMain('feature')
  const addition = check('HEAD^1')
  assert.equal(addition.status, 1)
  assert.match(addition.stdout, /^eslint-rules\/some-exceptions\.mjs:4: adds 'd\.ts K4'/)
  assert.doesNotMatch(addition.stdout, /a\.ts/)

  git('checkout', '-b', 'new-list', 'main')
  commit('other', 'b.ts K2')
  const newList = check('main')
  assert.equal(newList.status, 1)
  assert.match(newList.stdout, /other-exceptions\.mjs:2: adds 'b\.ts K2'.*isn't on the base branch/)

  // git lists `other` first, so this fails only if the check goes on to `some`.
  git('checkout', '-b', 'second-list', 'new-list')
  commit('some', 'b.ts K2', 'c.ts K3', 'd.ts K4')
  const second = check('new-list')
  assert.equal(second.status, 1)
  assert.match(second.stdout, /some-exceptions\.mjs:4: adds 'd\.ts K4'/)

  git('checkout', '-b', 'move', 'main')
  commit('some', 'c.ts K3', 'e.ts K2')
  const swap = check('main')
  assert.equal(swap.status, 1)
  assert.match(swap.stdout, /adds 'e\.ts K2'.*removed for 'b\.ts', but that file still exists/)
  git('mv', 'b.ts', 'e.ts')
  git('commit', '-m', 'rename')
  assert.equal(check('main').status, 0)

  git('checkout', '-b', 'unreadable', 'main')
  const blockComment = "/* note */\nexport default [\n  'b.ts K2',\n  'c.ts K3',\n  'd.ts K4',\n]\n"
  writeFileSync(path.join(directory, 'eslint-rules', 'some-exceptions.mjs'), blockComment)
  git('commit', '-am', 'change')
  const unreadable = check('main')
  assert.equal(unreadable.status, 1)
  assert.match(unreadable.stdout, /some-exceptions\.mjs: can't read this file at HEAD/)

  git('checkout', '-b', 'repaired')
  commit('some', 'b.ts K2', 'c.ts K3')
  const unreadableBase = check('unreadable')
  assert.equal(unreadableBase.status, 1)
  assert.match(unreadableBase.stdout, /some-exceptions\.mjs: can't read this file at unreadable/)

  const emptyTree = git('mktree').trim()
  const noLists = check(emptyTree, emptyTree)
  assert.equal(noLists.status, 1)
  assert.match(noLists.stdout, /^Found no exception list/)

  const unknown = check('no-such-revision')
  assert.notEqual(unknown.status, 0)
  assert.match(unknown.stderr, /no-such-revision/)
})
