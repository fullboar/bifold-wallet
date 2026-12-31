export const importedName = (specifier) => {
  if (specifier.type === 'ImportDefaultSpecifier') return 'default'
  if (specifier.type === 'ImportNamespaceSpecifier') return '*'
  // An import names the module's export `imported`; a re-export names it `local`.
  const name = specifier.imported ?? specifier.local
  return name.name ?? name.value
}

export function staticString(node) {
  if (node?.type === 'TemplateLiteral' && node.expressions.length === 0) return node.quasis[0].value.cooked
  return typeof node?.value === 'string' ? node.value : undefined
}

// `member` is missing when the whole object is used.
function accessOf(identifier) {
  const { parent } = identifier
  if (parent.type === 'MemberExpression' && parent.object === identifier) {
    const { property, computed } = parent
    const member = computed ? staticString(property) : property.name
    if (typeof member === 'string') return { node: parent, member }
  }
  if (parent.type === 'TSQualifiedName' && parent.left === identifier)
    return { node: parent, member: parent.right.name }
  return { node: identifier }
}

/** Calls `onUse(node, name, member)` for every use of an import, or re-export, whose exported name is tracked. */
export function importedNameUses(context, isTracked, onUse) {
  return {
    ImportDeclaration(node) {
      for (const specifier of node.specifiers) {
        const name = importedName(specifier)
        if (!isTracked(name)) continue
        for (const variable of context.sourceCode.getDeclaredVariables(specifier)) {
          for (const { identifier } of variable.references) {
            const use = accessOf(identifier)
            onUse(use.node, name, use.member)
          }
        }
      }
    },
    ExportNamedDeclaration(node) {
      if (!node.source) return
      for (const specifier of node.specifiers) {
        const name = importedName(specifier)
        if (isTracked(name)) onUse(specifier, name)
      }
    },
  }
}
