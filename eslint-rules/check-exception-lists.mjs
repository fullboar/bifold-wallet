// Fails when <head> has an exception line that <base> doesn't, other than a moved file's line.
// Usage: node eslint-rules/check-exception-lists.mjs <base> [<head>]
import { execFileSync } from 'node:child_process'
import { realpathSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

import { lineFormat } from './exception-list.mjs'

const listFile = /^eslint-rules\/[^/]*-exceptions\.mjs$/

// Read as text so nothing from the pull request runs. Any other form is null, so it can't hide a line.
export function parseList(text) {
  // Only LF and CRLF: JavaScript also ends a `//` comment at the other line breaks.
  if (/\r(?!\n)|[\u2028\u2029]/.test(text)) return null
  // Blanked rather than removed, so offsets still give line numbers.
  const code = text.replace(/\/\/.*/g, (comment) => ' '.repeat(comment.length))
  const array = /^(\s*export default \[)([^]*)\]\s*$/.exec(code)
  if (!array) return null

  const [, opening, body] = array
  const lines = []
  const rest = body.replace(/'([^'\\\n]*)'\s*(,|$)/g, (_match, line, _separator, offset) => {
    lines.push({ line, number: code.slice(0, opening.length + offset).split('\n').length })
    return ''
  })
  return rest.trim() === '' ? lines : null
}

function parseLine(line) {
  const [, file, entry] = lineFormat.exec(line) ?? []
  return { file, entry }
}

export function addedLines(base, head, isFileInHead) {
  // Unchanged lines cancel first, one for one, so a second copy of a line counts as added.
  const unmatched = base.map(({ line }) => line)
  const added = head.filter(({ line }) => {
    const index = unmatched.indexOf(line)
    if (index >= 0) unmatched.splice(index, 1)
    return index < 0
  })
  const removed = unmatched.map(parseLine)

  return added.flatMap((item) => {
    const { entry } = parseLine(item.line)
    const isSameEntry = (other) => entry !== undefined && other.entry === entry
    const moved = removed.findIndex((other) => isSameEntry(other) && !isFileInHead(other.file))
    if (moved >= 0) {
      removed.splice(moved, 1)
      return []
    }
    return [{ ...item, movedFrom: removed.find(isSameEntry)?.file }]
  })
}

function addedMessage(list, { line, number, movedFrom }, isNew) {
  let message =
    `${list}:${number}: adds '${line}'. A pull request can't add an exception: ` +
    'delete this line and the code that needs it. See docs/guides/navigation.md#the-exception-lists.'
  if (movedFrom) message += ` The same entry was removed for '${movedFrom}', but that file still exists.`
  if (isNew) message += " This list isn't on the base branch. A new or renamed list can't bring exceptions with it."
  return message
}

function main([base, head = 'HEAD']) {
  const git = (...args) => execFileSync('git', args, { encoding: 'utf8' })
  // An unknown revision throws here. Without `--full-tree`, a subdirectory would hide the lists.
  const filesAt = (rev) => new Set(git('ls-tree', '-r', '-z', '--full-tree', '--name-only', rev).split('\0'))
  const baseFiles = filesAt(base)
  const headFiles = filesAt(head)
  const readList = (rev, list) => parseList(git('show', `${rev}:${list}`))
  const isList = (file) => listFile.test(file)
  const problems = []
  if (![...baseFiles, ...headFiles].some(isList)) {
    problems.push(
      `Found no exception list at ${base} or ${head}, so nothing was compared. If the last list is gone, remove this check.`
    )
  }

  // A list that only the base has was deleted, which adds nothing.
  for (const list of [...headFiles].filter(isList)) {
    const isNew = !baseFiles.has(list)
    const before = isNew ? [] : readList(base, list)
    const after = readList(head, list)
    if (!before || !after) {
      problems.push(
        `${list}: can't read this file at ${before ? head : base}. ` +
          "It can hold only // comments and one 'export default' array of single-quoted strings."
      )
      continue
    }

    const added = addedLines(before, after, (file) => headFiles.has(file))
    problems.push(...added.map((item) => addedMessage(list, item, isNew)))
  }

  process.stdout.write(`${problems.join('\n') || 'No new lines in the lint exception lists.'}\n`)
  process.exitCode = problems.length ? 1 : 0
}

// Real paths: run through a symlink, a plain comparison would skip the check and exit 0.
if (realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) main(process.argv.slice(2))
