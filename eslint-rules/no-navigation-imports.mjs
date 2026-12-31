import { exceptionsFor, repoPath } from './exception-list.mjs'
import exceptions from './navigation-import-exceptions.mjs'

const isNavigation = (source) => source === '@react-navigation' || source.startsWith('@react-navigation/')

// Matched here rather than by `ignores`, so a line that names an exempt file still gets reported.
// Why each is exempt: docs/guides/navigation.md
const exempt = [/^packages\/core\/src\/navigators\//, /\/__(tests|mocks)__\//, /\.test\.[^/]*$/]

function staticString(node) {
  if (node?.type === 'TemplateLiteral' && node.expressions.length === 0) return node.quasis[0].value.cooked
  return typeof node?.value === 'string' ? node.value : undefined
}

const importedName = (specifier) => {
  if (specifier.type === 'ImportDefaultSpecifier') return 'default'
  if (specifier.type === 'ImportNamespaceSpecifier') return '*'
  // An import names the module's export `imported`; a re-export names it `local`.
  const name = specifier.imported ?? specifier.local
  return name.name ?? name.value
}

export default {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      newImport:
        "'{{name}}' from '{{source}}' is a new navigation import. A package feature reports what happened and the app navigates: see docs/guides/navigation.md.",
      stale:
        "'{{key}}' is listed for this file in eslint-rules/navigation-import-exceptions.mjs but the file no longer imports it. Delete that line.",
      exemptLine:
        "'{{key}}' is listed in eslint-rules/navigation-import-exceptions.mjs, but this file is exempt from the rule. Delete that line.",
    },
  },
  create(context) {
    const allowed = exceptionsFor(exceptions, context.filename)
    const matched = new Set()
    const reportLines = (keys, messageId) => {
      for (const key of keys) context.report({ loc: { line: 1, column: 0 }, messageId, data: { key } })
    }

    const file = repoPath(context.filename)
    if (exempt.some((pattern) => pattern.test(file)))
      return { 'Program:exit': () => reportLines(allowed, 'exemptLine') }

    const check = (node, source, name) => {
      if (source === undefined || !isNavigation(source)) return
      const key = `${source} ${name}`
      if (allowed.has(key)) matched.add(key)
      else context.report({ node, messageId: 'newImport', data: { name, source } })
    }
    const checkWholeModule = (node, sourceNode) => check(node, staticString(sourceNode), '*')
    const checkNames = (node) => {
      if (!node.source) return
      if (node.specifiers.length === 0) return checkWholeModule(node, node.source)
      for (const specifier of node.specifiers) check(specifier, node.source.value, importedName(specifier))
    }

    return {
      ImportDeclaration: checkNames,
      ExportNamedDeclaration: checkNames,
      ExportAllDeclaration: (node) => checkWholeModule(node, node.source),
      ImportExpression: (node) => checkWholeModule(node, node.source),
      'CallExpression[callee.name="require"]': (node) => checkWholeModule(node, node.arguments[0]),
      TSExternalModuleReference: (node) => checkWholeModule(node, node.expression),
      TSImportType: (node) => checkWholeModule(node, node.argument.literal ?? node.argument),
      'Program:exit': () =>
        reportLines(
          [...allowed].filter((key) => !matched.has(key)),
          'stale'
        ),
    }
  },
}
