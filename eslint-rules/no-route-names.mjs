import { listedUses, listMessages } from './exception-list.mjs'
import { importedNameUses } from './imported-names.mjs'
import exceptions from './route-name-exceptions.mjs'

const routeEnums = new Set(['Screens', 'Stacks', 'TabStacks'])

export default {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      newName:
        "'{{key}}' is a new route name in this file. A package feature reports what happened and the app picks the route: see docs/guides/navigation.md.",
      ...listMessages,
    },
  },
  create(context) {
    const uses = listedUses(context, exceptions, 'route-name-exceptions.mjs')
    if (uses.isExempt) return { 'Program:exit': uses.reportUnmatched }

    const check = (node, name, member) => {
      const key = member ? `${name}.${member}` : name
      if (!uses.isListed(key)) context.report({ node, messageId: 'newName', data: { key } })
    }

    return {
      ...importedNameUses(context, (name) => routeEnums.has(name), check),
      'Program:exit': uses.reportUnmatched,
    }
  },
}
