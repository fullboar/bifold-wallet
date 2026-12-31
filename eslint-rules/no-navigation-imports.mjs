import { listedUses, listMessages } from './exception-list.mjs'
import { importedName } from './imported-names.mjs'
import exceptions from './navigation-import-exceptions.mjs'

const isNavigation = (source) => source === '@react-navigation' || source.startsWith('@react-navigation/')

function staticString(node) {
  if (node?.type === 'TemplateLiteral' && node.expressions.length === 0) return node.quasis[0].value.cooked
  return typeof node?.value === 'string' ? node.value : undefined
}

export default {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      newImport:
        "'{{name}}' from '{{source}}' is a new navigation import. A package feature reports what happened and the app navigates: see docs/guides/navigation.md.",
      ...listMessages,
    },
  },
  create(context) {
    const uses = listedUses(context, exceptions, 'navigation-import-exceptions.mjs')
    if (uses.isExempt) return { 'Program:exit': uses.reportUnmatched }

    const check = (node, source, name) => {
      if (source === undefined || !isNavigation(source)) return
      if (!uses.isListed(`${source} ${name}`)) context.report({ node, messageId: 'newImport', data: { name, source } })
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
      TSImportType: (node) => checkWholeModule(node, node.argument.literal),
      'Program:exit': uses.reportUnmatched,
    }
  },
}
