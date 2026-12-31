import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

// Not `context.cwd`: an editor may start ESLint somewhere other than the repository root.
const root = fileURLToPath(new URL('..', import.meta.url))

// Matched here rather than by `ignores`, so a line that names an exempt file still gets reported.
// Why each is exempt: docs/guides/navigation.md
const exempt = [/^packages\/core\/src\/navigators\//, /\/__(tests|mocks)__\//, /\.test\.[^/]*$/]

// Also read by check-exception-lists.mjs: the file, then what the line allows.
export const lineFormat = /^(\S+) (\S+(?: \S+)*)$/

const repoPath = (filename) => path.relative(root, filename).split(path.sep).join('/')

function exceptionsFor(list, filename) {
  const prefix = `${repoPath(filename)} `
  return new Set(list.filter((line) => line.startsWith(prefix)).map((line) => line.slice(prefix.length)))
}

export const listMessages = {
  stale:
    "'{{key}}' is listed for this file in eslint-rules/{{list}} but nothing in the file matches it. Delete that line.",
  exemptLine: "'{{key}}' is listed in eslint-rules/{{list}}, but this file is exempt from the rule. Delete that line.",
}

export function listedUses(context, lines, list) {
  const allowed = exceptionsFor(lines, context.filename)
  const matched = new Set()
  const file = repoPath(context.filename)
  const isExempt = exempt.some((pattern) => pattern.test(file))

  return {
    isExempt,
    isListed: (key) => {
      if (!allowed.has(key)) return false
      matched.add(key)
      return true
    },
    reportUnmatched: () => {
      const messageId = isExempt ? 'exemptLine' : 'stale'
      for (const key of allowed) {
        if (!matched.has(key)) context.report({ loc: { line: 1, column: 0 }, messageId, data: { key, list } })
      }
    },
  }
}

function isListedFile(file) {
  const fullPath = path.join(root, file)
  return (
    file.startsWith('packages/') &&
    file === path.posix.normalize(file) &&
    fs.existsSync(fullPath) &&
    fs.statSync(fullPath).isFile()
  )
}

export default {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      notAnArray: 'The list must be a default-exported array literal.',
      malformed: 'A line is a string: "<file> <what it allows>", in the same form as the other lines.',
      missingFile:
        "'{{file}}' is not the path of a file under packages/. Delete this line, or correct the path if the file moved.",
      unsorted: 'Lines are sorted and unique.',
    },
  },
  create(context) {
    let previous = ''
    let hasDefaultExport = false
    return {
      ExportDefaultDeclaration(node) {
        hasDefaultExport = true
        if (node.declaration.type !== 'ArrayExpression') context.report({ node, messageId: 'notAnArray' })
      },
      'ExportDefaultDeclaration > ArrayExpression > *'(node) {
        const line = node.value
        if (typeof line !== 'string' || !lineFormat.test(line)) {
          context.report({ node, messageId: 'malformed' })
          return
        }
        const [file] = line.split(' ')
        if (!isListedFile(file)) context.report({ node, messageId: 'missingFile', data: { file } })
        if (line <= previous) context.report({ node, messageId: 'unsorted' })
        previous = line
      },
      'Program:exit'(node) {
        if (!hasDefaultExport) context.report({ node, messageId: 'notAnArray' })
      },
    }
  },
}
