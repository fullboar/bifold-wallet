import { Agent, W3cCredentialRecord } from '@credo-ts/core'

import {
  testW3cCredentialRecord,
  testW3cCredentialRecord2,
} from '../../../../__tests__/screens/fixtures/w3c-proof-request'
import { toOpenIDCredentialLite } from '../../../modules/openid/credentialRecord'
import { credentialRegistry } from '../../../modules/openid/refresh/registry'
import { MockLogger } from '../../../testing/MockLogger'
import { createOpenIDCredentialOfferServices } from '../createOpenIDCredentialOfferServices'

const offered = testW3cCredentialRecord
const held = testW3cCredentialRecord2

const fakeAgent = (stored: W3cCredentialRecord[]) => {
  const notFound = async (): Promise<never> => {
    throw new Error('not found')
  }
  const w3cCredentials = {
    store: jest.fn(async () => undefined),
    getById: jest.fn(async (id: string) => stored.find((record) => record.id === id) ?? notFound()),
    deleteById: jest.fn(async () => undefined),
  }
  const agent = {
    w3cCredentials,
    w3cV2Credentials: { getById: notFound },
    sdJwtVc: { getById: notFound },
    mdoc: { getById: notFound },
  } as unknown as Agent

  return { agent, w3cCredentials }
}

const registry = () => {
  const { expired, checked, replacements, refreshing, byId } = credentialRegistry.getState()
  return structuredClone({ expired, checked, replacements, refreshing, byId })
}

const unrelated = { ...toOpenIDCredentialLite(offered), id: 'unrelated-new' }

const queueReplacement = () => {
  // Queued first, for another credential, so choosing a replacement by position shows.
  credentialRegistry.getState().markExpiredWithReplacement('unrelated-old', unrelated)
  credentialRegistry.getState().markExpiredWithReplacement(held.id, toOpenIDCredentialLite(offered))
}

const replacedRegistry = {
  expired: ['unrelated-old'],
  checked: ['unrelated-old', held.id],
  replacements: { 'unrelated-old': unrelated },
  refreshing: {},
  byId: { [offered.id]: toOpenIDCredentialLite(offered) },
}

describe('createOpenIDCredentialOfferServices', () => {
  beforeEach(() => {
    credentialRegistry.getState().reset()
  })

  const build = (stored: W3cCredentialRecord[] = [held]) => {
    const { agent, w3cCredentials } = fakeAgent(stored)
    return { services: createOpenIDCredentialOfferServices(agent, new MockLogger()), w3cCredentials }
  }

  describe('saveCredential', () => {
    test('stores the record, and deletes nothing when it replaces nothing', async () => {
      const { services, w3cCredentials } = build()

      await services.saveCredential(offered)

      expect(w3cCredentials.store.mock.calls).toEqual([[{ record: offered }]])
      expect(w3cCredentials.deleteById).not.toHaveBeenCalled()
    })

    test('deletes the older one, then ends the replacement', async () => {
      queueReplacement()
      const waiting = registry()
      const { services, w3cCredentials } = build()
      let finishDeleting = () => {}
      w3cCredentials.deleteById.mockReturnValueOnce(
        new Promise<undefined>((resolve) => {
          finishDeleting = () => resolve(undefined)
        })
      )
      const saved = jest.fn()

      const save = services.saveCredential(offered).then(saved)
      await new Promise(process.nextTick)

      expect(w3cCredentials.deleteById.mock.calls).toEqual([[held.id]])
      expect(registry()).toEqual(waiting)
      expect(saved).not.toHaveBeenCalled()

      finishDeleting()
      await save

      expect(w3cCredentials.store.mock.calls).toEqual([[{ record: offered }]])
      expect(registry()).toEqual(replacedRegistry)
    })

    test('ends the replacement without a delete when the older one is gone', async () => {
      queueReplacement()
      const { services, w3cCredentials } = build([])

      await services.saveCredential(offered)

      expect(w3cCredentials.deleteById).not.toHaveBeenCalled()
      expect(registry()).toEqual(replacedRegistry)
    })

    test('passes a rejected store on, and deletes nothing', async () => {
      queueReplacement()
      const waiting = registry()
      const { services, w3cCredentials } = build()
      w3cCredentials.store.mockRejectedValueOnce(new Error('store failed'))

      await expect(services.saveCredential(offered)).rejects.toThrow('store failed')

      expect(w3cCredentials.deleteById).not.toHaveBeenCalled()
      expect(registry()).toEqual(waiting)
    })

    test('passes a rejected delete on, and keeps the replacement', async () => {
      queueReplacement()
      const waiting = registry()
      const { services, w3cCredentials } = build()
      w3cCredentials.deleteById.mockRejectedValueOnce(new Error('delete failed'))

      await expect(services.saveCredential(offered)).rejects.toThrow('delete failed')

      expect(registry()).toEqual(waiting)
    })
  })

  describe('declineCredential', () => {
    test('clears only the replacement this offer is', async () => {
      queueReplacement()
      const { services, w3cCredentials } = build()

      await services.declineCredential(offered)

      expect(registry().replacements).toEqual({ 'unrelated-old': unrelated })
      expect(registry().checked).toEqual(['unrelated-old'])
      expect(w3cCredentials.store).not.toHaveBeenCalled()
      expect(w3cCredentials.deleteById).not.toHaveBeenCalled()
    })

    test('does nothing for an offer that replaces nothing', async () => {
      credentialRegistry.getState().markExpiredWithReplacement('unrelated-old', unrelated)
      const before = registry()
      const { services } = build()

      await services.declineCredential(offered)

      expect(registry()).toEqual(before)
    })
  })
})
