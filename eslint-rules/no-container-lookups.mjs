import { listedUses, listMessages } from './exception-list.mjs'
import { importedNameUses } from './imported-names.mjs'
import exceptions from './container-lookup-exceptions.mjs'

const containerNames = new Set(['useServices', 'useContainer', 'ContainerContext'])
// `TOKENS` and the groups it is spread from, such as `SCREEN_TOKENS`.
const isTokens = (name) => name === 'TOKENS' || name.endsWith('_TOKENS')
const isTracked = (name) => containerNames.has(name) || isTokens(name)
const tokenKey = (name, member) => (member ? `${name}.${member}` : name)

// A call that spells out its tokens needs no report: each token reports itself.
function namesItsTokens({ node, member }, namedTokens) {
  const { parent } = node
  if (member || parent.type !== 'CallExpression' || parent.callee !== node) return false
  const [list, ...rest] = parent.arguments
  return rest.length === 0 && list?.type === 'ArrayExpression' && list.elements.every((token) => namedTokens.has(token))
}

export default {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      newLookup:
        "'{{key}}' is a new use of the container in this file. A package feature takes what it needs as arguments: see docs/guides/mvvm.md.",
      ...listMessages,
    },
  },
  create(context) {
    const uses = listedUses(context, exceptions, 'container-lookup-exceptions.mjs')
    if (uses.isExempt) return { 'Program:exit': uses.reportUnmatched }

    const namedTokens = new Set()
    const serviceHooks = []
    const report = (node, key) => {
      if (!uses.isListed(key)) context.report({ node, messageId: 'newLookup', data: { key } })
    }
    const check = (node, name, member) => {
      if (name === 'useServices') return serviceHooks.push({ node, member })
      if (!isTokens(name)) return report(node, name)
      const key = tokenKey(name, member)
      if (key.startsWith('TOKENS.')) namedTokens.add(node)
      // The logger is an ambient service: docs/guides/mvvm.md
      if (key !== 'TOKENS.UTIL_LOGGER') report(node, key)
    }

    return {
      ...importedNameUses(context, isTracked, check),
      // Judged last, because `TOKENS` may be imported after `useServices`.
      'Program:exit': () => {
        for (const hook of serviceHooks) if (!namesItsTokens(hook, namedTokens)) report(hook.node, 'useServices')
        uses.reportUnmatched()
      },
    }
  },
}
