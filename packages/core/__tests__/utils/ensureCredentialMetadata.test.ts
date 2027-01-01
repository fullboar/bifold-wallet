import { AnonCredsCredentialMetadataKey } from '@credo-ts/anoncreds'
import { Agent } from '@credo-ts/core'
import {
  DidCommCredentialExchangeRecord,
  DidCommCredentialPreviewAttribute,
  DidCommCredentialRole,
  DidCommCredentialState,
} from '@credo-ts/didcomm'

import { MockLogger } from '../../src/testing/MockLogger'
import { ensureCredentialMetadata } from '../../src/utils/credential'

const requestKey = '_anoncreds/credentialRequest'
const offerIds = { schema_id: 'the-schema', cred_def_id: 'the-cred-def' }
const ids = { schemaId: 'the-schema', credentialDefinitionId: 'the-cred-def' }
const names = { schemaName: 'the-name', credDefTag: 'the-tag' }

const offer = (metadata?: Record<string, unknown>) => {
  const record = new DidCommCredentialExchangeRecord({
    id: 'offer',
    state: DidCommCredentialState.OfferReceived,
    threadId: 'the-thread',
    protocolVersion: 'v2',
    role: DidCommCredentialRole.Holder,
  })
  if (metadata) {
    record.metadata.set(AnonCredsCredentialMetadataKey, metadata)
  }

  return record
}

const cached = (record: DidCommCredentialExchangeRecord) => record.metadata.get(AnonCredsCredentialMetadataKey)

// Behaves as Credo's repository does: a read returns a new object and a save replaces the whole record.
const storeOf = (record: DidCommCredentialExchangeRecord) => {
  let stored: DidCommCredentialExchangeRecord | undefined = record.clone()
  const saves: DidCommCredentialExchangeRecord[] = []
  const api = {
    findById: jest.fn(async (id: string) => (stored?.id === id ? stored.clone() : null)),
    update: jest.fn(async (next: DidCommCredentialExchangeRecord) => {
      stored = next.clone()
      saves.push(next.clone())
    }),
  }

  return {
    api,
    latest: () => saves[saves.length - 1],
    read: () => stored!.clone(),
    replace: (next: DidCommCredentialExchangeRecord | undefined) => {
      stored = next
    },
  }
}

const lookups = () => ({
  getSchema: jest.fn().mockResolvedValue({ schema: { name: names.schemaName } }),
  getCredentialDefinition: jest.fn().mockResolvedValue({ credentialDefinition: { tag: names.credDefTag } }),
})

const failingLookups = () => ({
  getSchema: jest.fn().mockRejectedValue(new Error('no ledger')),
  getCredentialDefinition: jest.fn().mockRejectedValue(new Error('no ledger')),
})

const agentWith = (anoncreds: unknown, credentials?: unknown) =>
  ({ modules: { anoncreds, didcomm: { credentials } } }) as unknown as Agent

type Lookup = keyof ReturnType<typeof lookups>

// Runs the change while the named lookup is pending.
const lookupsDuring = (during: Lookup, change: () => void) => {
  const answering = <T>(lookup: Lookup, answer: T) =>
    jest.fn(async () => {
      if (lookup === during) {
        change()
      }
      return answer
    })

  return {
    getSchema: answering('getSchema', { schema: { name: names.schemaName } }),
    getCredentialDefinition: answering('getCredentialDefinition', { credentialDefinition: { tag: names.credDefTag } }),
  }
}

describe('ensureCredentialMetadata, saving what it found', () => {
  let logger: MockLogger

  beforeEach(() => {
    logger = new MockLogger()
  })

  const ensure = (record: DidCommCredentialExchangeRecord, agent: Agent) =>
    ensureCredentialMetadata(record, agent, offerIds, logger)

  test('saves the ids once when both lookups fail', async () => {
    const store = storeOf(offer())
    const anoncreds = failingLookups()
    const agent = agentWith(anoncreds, store.api)

    await expect(ensure(store.read(), agent)).resolves.toBe(true)
    await expect(ensure(store.latest(), agent)).resolves.toBe(false)

    expect(store.api.update).toHaveBeenCalledTimes(1)
    expect(cached(store.read())).toEqual(ids)
    expect(logger.info).toHaveBeenCalledTimes(1)
    expect(anoncreds.getSchema.mock.calls).toEqual([[ids.schemaId], [ids.schemaId]])
    expect(anoncreds.getCredentialDefinition.mock.calls).toEqual([
      [ids.credentialDefinitionId],
      [ids.credentialDefinitionId],
    ])
  })

  test('saves once when one lookup fails, and repeats only that lookup', async () => {
    const store = storeOf(offer())
    const anoncreds = { ...failingLookups(), getSchema: lookups().getSchema }
    const agent = agentWith(anoncreds, store.api)

    await ensure(store.read(), agent)
    await ensure(store.latest(), agent)

    expect(store.api.update).toHaveBeenCalledTimes(1)
    expect(cached(store.read())).toEqual({ ...ids, schemaName: names.schemaName })
    expect(anoncreds.getSchema.mock.calls).toEqual([[ids.schemaId]])
    expect(anoncreds.getCredentialDefinition.mock.calls).toEqual([
      [ids.credentialDefinitionId],
      [ids.credentialDefinitionId],
    ])
  })

  test('saves the other name when its lookup works on a later load', async () => {
    const store = storeOf(offer())
    const anoncreds = { ...failingLookups(), getSchema: lookups().getSchema }
    const agent = agentWith(anoncreds, store.api)
    await ensure(store.read(), agent)
    await ensure(store.latest(), agent)

    anoncreds.getCredentialDefinition = lookups().getCredentialDefinition
    await expect(ensure(store.latest(), agent)).resolves.toBe(true)

    expect(store.api.update).toHaveBeenCalledTimes(2)
    expect(cached(store.read())).toEqual({ ...ids, ...names })
  })

  test.each(['getSchema', 'getCredentialDefinition'] as const)(
    'keeps a newer copy of the record that was saved during %s',
    async (lookup) => {
      const store = storeOf(offer())
      const anoncreds = lookupsDuring(lookup, () => {
        const accepted = store.read()
        accepted.state = DidCommCredentialState.RequestSent
        accepted.metadata.set(requestKey, { link_secret_name: 'the-link-secret' })
        store.replace(accepted)
      })
      const passed = store.read()

      await ensure(passed, agentWith(anoncreds, store.api))

      expect(store.read().state).toBe(DidCommCredentialState.RequestSent)
      expect(store.read().metadata.get(requestKey)).toEqual({ link_secret_name: 'the-link-secret' })
      expect(cached(store.read())).toEqual({ ...ids, ...names })
      expect(store.api.update.mock.calls[0][0]).not.toBe(passed)
    }
  )

  test('does not erase a stored name when a lookup fails', async () => {
    const store = storeOf(offer({ ...ids, ...names }))

    await expect(ensure(offer(), agentWith(failingLookups(), store.api))).resolves.toBe(false)

    expect(store.api.update).not.toHaveBeenCalled()
    expect(cached(store.read())).toEqual({ ...ids, ...names })
  })

  test.each(['schemaId', 'credentialDefinitionId', 'schemaName', 'credDefTag'] as const)(
    'saves a %s that differs from the stored one, and only once',
    async (field) => {
      const store = storeOf(offer({ ...ids, ...names, [field]: 'other-value' }))
      const agent = agentWith(lookups(), store.api)

      await expect(ensure(offer(), agent)).resolves.toBe(true)
      await expect(ensure(offer(), agent)).resolves.toBe(false)

      expect(store.api.update).toHaveBeenCalledTimes(1)
      expect(cached(store.read())).toEqual({ ...ids, ...names })
    }
  )

  test.each([
    ['saved', undefined, true],
    ['not saved', { ...ids, ...names }, false],
  ])('fills the object passed in when the record is %s', async (_, metadata, saved) => {
    const store = storeOf(offer(metadata))
    const passed = offer()
    passed.credentialAttributes = [new DidCommCredentialPreviewAttribute({ name: 'given_name', value: 'Ada' })]

    await expect(ensure(passed, agentWith(lookups(), store.api))).resolves.toBe(saved)

    expect(cached(passed)).toEqual({ ...ids, ...names })
    expect(passed.credentialAttributes).toMatchObject([{ name: 'given_name', value: 'Ada' }])
    expect(store.read().credentialAttributes).toBeUndefined()
  })

  test.each(['getSchema', 'getCredentialDefinition'] as const)(
    'writes nothing for a record that was deleted during %s',
    async (lookup) => {
      const store = storeOf(offer())
      const anoncreds = lookupsDuring(lookup, () => store.replace(undefined))
      const passed = store.read()

      await expect(ensure(passed, agentWith(anoncreds, store.api))).resolves.toBe(false)

      expect(store.api.update).not.toHaveBeenCalled()
      expect(cached(passed)).toEqual({ ...ids, ...names })
    }
  )

  test.each(['findById', 'update'] as const)('rejects with the storage error when %s fails', async (method) => {
    const store = storeOf(offer())
    const error = new Error('storage failed')
    store.api[method].mockRejectedValue(error)
    const passed = store.read()

    await expect(ensure(passed, agentWith(lookups(), store.api))).rejects.toBe(error)

    expect(cached(passed)).toEqual({ ...ids, ...names })
    expect(logger.info).not.toHaveBeenCalled()
  })

  test.each([
    ['no credentials API', () => undefined],
    ['an API that cannot read', () => ({ update: jest.fn() })],
    ['an API that cannot save', () => ({ findById: jest.fn().mockResolvedValue(offer()) })],
  ])('warns and saves nothing with %s', async (_, credentialsApi) => {
    const api: { findById?: jest.Mock; update?: jest.Mock } | undefined = credentialsApi()
    const passed = offer()

    await expect(ensure(passed, agentWith(lookups(), api))).resolves.toBe(false)

    expect(logger.warn.mock.calls).toEqual([
      ['Unable to persist credential metadata; credentials update API unavailable', { credentialId: 'offer' }],
    ])
    expect(api?.findById?.mock.calls ?? []).toEqual([])
    expect(api?.update?.mock.calls ?? []).toEqual([])
    expect(cached(passed)).toEqual({ ...ids, ...names })
  })

  test.each(['schemaName', 'credDefTag'] as const)(
    'does not replace a newer stored %s with an old one from the object passed in',
    async (field) => {
      const store = storeOf(offer({ ...ids, [field]: 'newer-value' }))
      const passed = offer({ ...ids, [field]: 'old-value' })

      await ensure(passed, agentWith(lookups(), store.api))

      expect(cached(store.read())).toEqual({ ...ids, ...names, [field]: 'newer-value' })
      expect(cached(passed)).toEqual({ ...ids, ...names, [field]: 'old-value' })
    }
  )

  test('keeps the other fields stored under the same metadata key', async () => {
    const store = storeOf(offer({ ...ids, otherField: 'kept' }))

    await ensure(offer(), agentWith(lookups(), store.api))

    expect(cached(store.read())).toEqual({ ...ids, ...names, otherField: 'kept' })
  })
})
