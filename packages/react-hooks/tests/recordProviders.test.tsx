import type { BaseRecordAny } from '../src/recordUtils'
import type { FC, PropsWithChildren } from 'react'

import {
  DidCommBasicMessageRecord,
  DidCommBasicMessageRole,
  DidCommConnectionRecord,
  DidCommCredentialExchangeRecord,
  DidCommCredentialRole,
  DidCommCredentialState,
  DidCommDidExchangeRole,
  DidCommDidExchangeState,
  DidCommProofExchangeRecord,
  DidCommProofRole,
  DidCommProofState,
} from '@credo-ts/didcomm'

import BasicMessageProvider, { useBasicMessages } from '../src/BasicMessageProvider'
import ConnectionProvider, { useConnections } from '../src/ConnectionProvider'
import CredentialProvider, { useCredentials } from '../src/CredentialProvider'
import ProofProvider, { useProofs } from '../src/ProofProvider'
import * as recordState from '../src/recordState'
import { logReadFailure } from '../src/recordUtils'

import { actEnvironment, AskarError, fakeAgent, MARKER, renderProvider, settle, surfacedErrors } from './helpers'

type Version = 'old' | 'new'

interface Case {
  name: string
  Provider: FC<PropsWithChildren<{ agent: never }>>
  // What the first read is asked of.
  from: unknown[]
  useRecords: () => { loading?: boolean; records: BaseRecordAny[] }
  make: (id: string, version?: Version) => BaseRecordAny
  versionOf: (record: BaseRecordAny) => Version
}

const connection = (id: string, version: Version = 'old') =>
  new DidCommConnectionRecord({
    id,
    role: DidCommDidExchangeRole.Requester,
    state: version === 'old' ? DidCommDidExchangeState.RequestSent : DidCommDidExchangeState.Completed,
  })

const cases: Case[] = [
  {
    name: 'ConnectionProvider',
    Provider: ConnectionProvider,
    from: ['connections'],
    useRecords: useConnections,
    make: connection,
    versionOf: (record) =>
      (record as DidCommConnectionRecord).state === DidCommDidExchangeState.Completed ? 'new' : 'old',
  },
  {
    name: 'CredentialProvider',
    Provider: CredentialProvider,
    from: ['credentials'],
    useRecords: useCredentials,
    make: (id, version = 'old') =>
      new DidCommCredentialExchangeRecord({
        id,
        threadId: `thread-${id}`,
        protocolVersion: 'v2',
        role: DidCommCredentialRole.Holder,
        state: version === 'old' ? DidCommCredentialState.OfferReceived : DidCommCredentialState.Done,
      }),
    versionOf: (record) =>
      (record as DidCommCredentialExchangeRecord).state === DidCommCredentialState.Done ? 'new' : 'old',
  },
  {
    name: 'ProofProvider',
    Provider: ProofProvider,
    from: ['proofs'],
    useRecords: useProofs,
    make: (id, version = 'old') =>
      new DidCommProofExchangeRecord({
        id,
        threadId: `thread-${id}`,
        protocolVersion: 'v2',
        role: DidCommProofRole.Prover,
        state: version === 'old' ? DidCommProofState.RequestReceived : DidCommProofState.Done,
      }),
    versionOf: (record) => ((record as DidCommProofExchangeRecord).state === DidCommProofState.Done ? 'new' : 'old'),
  },
  {
    name: 'BasicMessageProvider',
    Provider: BasicMessageProvider,
    from: ['basicMessages', {}],
    useRecords: useBasicMessages,
    make: (id, version = 'old') =>
      new DidCommBasicMessageRecord({
        id,
        connectionId: 'connection',
        content: version,
        sentTime: '2026-01-01T00:00:00Z',
        role: DidCommBasicMessageRole.Receiver,
      }),
    versionOf: (record) => (record as DidCommBasicMessageRecord).content as Version,
  },
]

describe.each(cases)('$name', ({ name, Provider, from, useRecords, make, versionOf }) => {
  const loadFailed = `${name}: first load failed`

  const setup = () => {
    const fake = fakeAgent()
    const { latest, setAgent } = renderProvider(Provider, useRecords, fake)

    return {
      fake,
      latest,
      setAgent,
      load: (...records: BaseRecordAny[]) => settle(() => fake.reads[0].resolve(records)),
      listed: () => latest.current.records.map((record) => `${record.id}:${versionOf(record)}`),
    }
  }

  it('loads the stored records', async () => {
    const { fake, latest, load, listed } = setup()
    expect(latest.current.loading).toBe(true)
    expect(listed()).toEqual([])

    await load(make('a'), make('b'))

    expect(fake.reads[0].from).toEqual(from)
    expect(latest.current.loading).toBe(false)
    expect(listed()).toEqual(['a:old', 'b:old'])
  })

  it('puts a saved record at the front', async () => {
    const { fake, load, listed } = setup()
    await load(make('a'), make('b'))

    await settle(() => fake.save(make('c')))

    expect(listed()).toEqual(['c:old', 'a:old', 'b:old'])
  })

  it('ignores an update for a record it does not hold', async () => {
    const { fake, load, listed } = setup()
    await load(make('a'))

    await settle(() => fake.update(make('z', 'new')))

    expect(listed()).toEqual(['a:old'])
  })

  describe('two events before a re-render', () => {
    it('keeps both saved records', async () => {
      const { fake, load, listed } = setup()
      await load(make('a'))

      await settle(() => {
        fake.save(make('b'))
        fake.save(make('c'))
      })

      expect(listed()).toEqual(['c:old', 'b:old', 'a:old'])
    })

    it('lists a record saved and then updated once, updated', async () => {
      const { fake, load, listed } = setup()
      await load(make('a'))

      await settle(() => {
        fake.save(make('b'))
        fake.update(make('b', 'new'))
      })

      expect(listed()).toEqual(['b:new', 'a:old'])
    })
  })

  describe('events during the first load', () => {
    it('lists a record saved while the read is pending', async () => {
      const { fake, load, listed } = setup()

      await settle(() => fake.save(make('b')))
      await load(make('a'))

      expect(listed()).toEqual(['b:old', 'a:old'])
    })

    it('lists a record saved after the read resolves and before React commits', async () => {
      const { fake, listed } = setup()

      await settle(async () => {
        fake.reads[0].resolve([make('a')])
        await new Promise(setImmediate)
        fake.save(make('b'))
      })

      expect(listed()).toEqual(['b:old', 'a:old'])
    })

    it('removes a record deleted by id after it was read', async () => {
      const { fake, load, listed } = setup()

      await settle(() => fake.removeById(make('a')))
      await load(make('a'), make('b'))

      expect(listed()).toEqual(['b:old'])
    })

    it('keeps an update over the older copy read', async () => {
      const { fake, load, listed } = setup()

      await settle(() => fake.update(make('a', 'new')))
      await load(make('a'))

      expect(listed()).toEqual(['a:new'])
    })

    it('lists a saved record once when the read returns it too', async () => {
      const { fake, load, listed } = setup()

      await settle(() => fake.save(make('a')))
      await load(make('a'))

      expect(listed()).toEqual(['a:old'])
    })
  })

  describe('a replaced agent', () => {
    it('ignores its read', async () => {
      const { load, setAgent, listed } = setup()
      const next = fakeAgent()
      setAgent(next)

      await settle(() => next.reads[0].resolve([make('b')]))
      await load(make('a'))

      expect(listed()).toEqual(['b:old'])
    })

    it('ignores its events', async () => {
      const { fake, load, setAgent, listed } = setup()
      await load(make('a'))
      const next = fakeAgent()
      setAgent(next)

      await settle(() => fake.save(make('c')))
      await settle(() => next.reads[0].resolve([make('b')]))
      await settle(() => fake.save(make('d')))

      expect(listed()).toEqual(['b:old'])
      expect(fake.listenerCount()).toBe(0)
    })
  })

  describe('a first read that fails', () => {
    let surfaced: ReturnType<typeof surfacedErrors>
    beforeEach(() => {
      surfaced = surfacedErrors()
    })
    afterEach(() => surfaced.restore())

    it('is logged, surfaces nothing and leaves the list empty and loading', async () => {
      const { fake, latest, listed } = setup()

      await settle(() => fake.reads[0].reject(new Error('read failed')))
      await settle(() => fake.save(make('a')))

      expect(latest.current.loading).toBe(true)
      expect(listed()).toEqual([])
      expect(fake.logger.error.mock.calls).toEqual([[loadFailed, { error: 'Error' }]])
      expect(surfaced.errors).toEqual([])
    })

    it("clears the previous agent's list when the next agent's first read fails", async () => {
      const { latest, load, setAgent, listed } = setup()
      await load(make('a'))
      const next = fakeAgent()
      setAgent(next)

      await settle(() => next.reads[0].reject(new Error('read failed')))

      expect(latest.current.loading).toBe(true)
      expect(listed()).toEqual([])
      expect(next.logger.error.mock.calls).toEqual([[loadFailed, { error: 'Error' }]])
    })

    it('does not log a read that fails after its agent was replaced', async () => {
      const { fake, setAgent, listed } = setup()
      const next = fakeAgent()
      setAgent(next)
      await settle(() => next.reads[0].resolve([make('b')]))

      await settle(() => fake.reads[0].reject(new Error('read failed')))

      expect(listed()).toEqual(['b:old'])
      expect(fake.logger.error).not.toHaveBeenCalled()
      expect(next.logger.error).not.toHaveBeenCalled()
      expect(surfaced.errors).toEqual([])
    })
  })
})

describe('logReadFailure', () => {
  it.each([
    ['a plain error', new Error(MARKER), { error: 'Error' }],
    [
      'an Askar error wrapped by another',
      new AskarError(new AskarError(undefined, 5)),
      { error: 'AskarError', cause: 'AskarError', code: 5 },
    ],
    [
      'a numeric code on another kind of error',
      Object.assign(new TypeError(MARKER), { code: 5 }),
      { error: 'TypeError' },
    ],
    ['an error with no cause', new AskarError(undefined, 2), { error: 'AskarError', code: 2 }],
    ['a rejection that is not an error', MARKER, { error: 'unknown' }],
    ['an error whose name was replaced', Object.assign(new Error(), { name: MARKER }), { error: 'Error' }],
    [
      'an error whose constructor was replaced',
      Object.assign(new Error(), { constructor: { name: MARKER } }),
      { error: 'Error' },
    ],
    [
      'an error whose constructor was removed',
      Object.assign(new Error(), { constructor: undefined }),
      { error: 'Error' },
    ],
    [
      'an Askar error whose code is not a number',
      Object.assign(new AskarError(), { code: MARKER }),
      { error: 'AskarError' },
    ],
    ['an Askar error whose cause is not an error', new AskarError(MARKER), { error: 'AskarError', cause: 'unknown' }],
  ])('logs only class names and the Askar code of %s', (_, error, logged) => {
    const fake = fakeAgent()

    logReadFailure(fake.agent as never, 'warn', 'message', error)

    expect(fake.logger.warn.mock.calls).toEqual([['message', logged]])
    expect(JSON.stringify(fake.logger.warn.mock.calls)).not.toContain(MARKER)
  })
})

describe('ConnectionProvider lifecycle', () => {
  const setup = () => {
    const fake = fakeAgent()
    const view = renderProvider(ConnectionProvider, useConnections, fake)

    return { ...view, fake, listed: () => view.latest.current.records.map((record) => record.id) }
  }

  it('keeps both records saved in one tick on the real scheduler', async () => {
    const { fake, listed } = setup()
    await settle(() => fake.reads[0].resolve([]))

    actEnvironment.IS_REACT_ACT_ENVIRONMENT = false
    try {
      fake.save(connection('a'))
      fake.save(connection('b'))
      for (let turn = 0; turn < 50 && listed().length < 2; turn++) await new Promise(setImmediate)
    } finally {
      actEnvironment.IS_REACT_ACT_ENVIRONMENT = true
    }

    expect(listed()).toEqual(['b', 'a'])
  })

  it('holds no changes once the first read fails', async () => {
    const buffers = jest.spyOn(recordState, 'bufferUntilLoaded')
    const surfaced = surfacedErrors()
    const { fake, latest, listed } = setup()
    const failure = new Error('read failed')

    await settle(() => fake.save(connection('a')))
    await settle(() => fake.reads[0].reject(failure))
    await settle(() => fake.save(connection('b')))
    surfaced.restore()

    expect(surfaced.errors).toEqual([])
    expect(latest.current.loading).toBe(true)

    // Nothing calls `loaded` after a failure, so call it here to see what was held.
    const changes = buffers.mock.results[0].value as ReturnType<typeof recordState.bufferUntilLoaded>
    await settle(() => changes.loaded({ records: [], loading: false }))
    buffers.mockRestore()

    expect(listed()).toEqual([])
  })

  it.each(['while loading', 'after loading'])('leaves no listener when unmounted %s', async (when) => {
    const { fake, unmount } = setup()
    if (when === 'after loading') await settle(() => fake.reads[0].resolve([]))

    unmount()

    expect(fake.listenerCount()).toBe(0)
  })
})
