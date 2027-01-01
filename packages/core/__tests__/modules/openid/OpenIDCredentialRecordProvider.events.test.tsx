import type { AgentContext, AgentDependencies } from '@credo-ts/core'

import {
  EventEmitter,
  GenericRecord,
  MdocRecord,
  RepositoryEventTypes,
  SdJwtVcRecord,
  W3cCredentialRecord,
} from '@credo-ts/core'
import { act, renderHook } from '@testing-library/react-native'
import { EventEmitter as NodeEventEmitter } from 'events'
import React, { PropsWithChildren } from 'react'
import { Subject } from 'rxjs'

import {
  OpenIDCredentialRecordProvider,
  useOpenIDCredentials,
} from '../../../src/modules/openid/context/OpenIDCredentialRecordProvider'
import { useServices } from '../../../src/container-api'
import { useAppAgent } from '../../../src/utils/agent'

jest.mock('../../../src/utils/agent', () => ({ useAppAgent: jest.fn() }))
jest.mock('../../../src/container-api', () => ({
  TOKENS: { UTIL_LOGGER: 'UTIL_LOGGER', UTIL_OCA_RESOLVER: 'UTIL_OCA_RESOLVER' },
  useServices: jest.fn(),
}))

type Kind = 'w3c' | 'sdJwt' | 'mdoc'
type AnyRecord = W3cCredentialRecord | SdJwtVcRecord | MdocRecord

const segment = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url')
const jwtVc = (id: string) =>
  [
    segment({ alg: 'ES256', typ: 'JWT' }),
    segment({
      iss: 'did:example:issuer',
      sub: 'did:example:holder',
      nbf: 1700000000,
      jti: `urn:test:${id}`,
      vc: {
        '@context': ['https://www.w3.org/2018/credentials/v1'],
        type: ['VerifiableCredential'],
        credentialSubject: { id: 'did:example:holder' },
      },
    }),
    'c2ln',
  ].join('.')

// `content` tells apart two copies of the record with one id.
const make: Record<Kind, (id: string, content?: string) => AnyRecord> = {
  w3c: (id, content = id) => new W3cCredentialRecord({ id, credentialInstances: [{ credential: jwtVc(content) }] }),
  sdJwt: (id, content = id) =>
    new SdJwtVcRecord({ id, credentialInstances: [{ compactSdJwtVc: `compact-${content}` }] }),
  mdoc: (id, content = id) =>
    new MdocRecord({ id, credentialInstances: [{ issuerSignedBase64Url: `issuer-signed-${content}` }] }),
}

const deferred = <T,>() => {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((onResolve, onReject) => {
    resolve = onResolve
    reject = onReject
  })
  return { promise, resolve, reject }
}

// An agent with Credo's own event emitter and storage reads the test settles by hand.
const fakeAgent = (without?: Kind) => {
  const events = new EventEmitter(
    { EventEmitterClass: NodeEventEmitter } as unknown as AgentDependencies,
    new Subject<boolean>()
  )
  const context = { contextCorrelationId: 'test' } as AgentContext
  const emit = (type: string, record: unknown) => events.emit(context, { type, payload: { record } })
  const reads = { w3c: deferred<AnyRecord[]>(), sdJwt: deferred<AnyRecord[]>(), mdoc: deferred<AnyRecord[]>() }

  const getAll = {
    w3c: jest.fn(() => reads.w3c.promise),
    sdJwt: jest.fn(() => reads.sdJwt.promise),
    mdoc: jest.fn(() => reads.mdoc.promise),
  }
  const moduleFor = (kind: Kind) => (kind === without ? undefined : { getAll: getAll[kind] })

  return {
    agent: {
      events,
      w3cCredentials: moduleFor('w3c'),
      sdJwtVc: moduleFor('sdJwt'),
      mdoc: moduleFor('mdoc'),
    },
    getAll,
    reads,
    // What a `Repository` emits from `save` and `deleteById`.
    save: (record: AnyRecord | GenericRecord) => emit(RepositoryEventTypes.RecordSaved, record.clone()),
    removeById: (record: AnyRecord | GenericRecord) =>
      emit(RepositoryEventTypes.RecordDeleted, { id: record.id, type: record.type }),
    listenerCount: () => {
      const { eventEmitter } = events as unknown as { eventEmitter: NodeEventEmitter }
      return eventEmitter.eventNames().reduce((count, name) => count + eventEmitter.listenerCount(name), 0)
    },
  }
}

type FakeAgent = ReturnType<typeof fakeAgent>

const settle = (step: () => unknown) =>
  act(async () => {
    await step()
  })

const setup = (fake = fakeAgent()) => {
  let current = fake
  const logError = jest.fn()
  ;(useAppAgent as jest.Mock).mockImplementation(() => ({ agent: current.agent }))
  ;(useServices as jest.Mock).mockReturnValue([{ error: logError }, { resolveAllBundles: jest.fn() }])

  let renders = 0
  const wrapper = ({ children }: PropsWithChildren) => (
    <OpenIDCredentialRecordProvider>{children}</OpenIDCredentialRecordProvider>
  )
  const view = renderHook(
    () => {
      renders++
      return useOpenIDCredentials().openIdState
    },
    { wrapper }
  )
  const ids = (records: AnyRecord[]) => records.map((record) => record.id)

  return {
    fake,
    logError,
    view,
    renders: () => renders,
    setAgent: (next: FakeAgent) => {
      current = next
      view.rerender({})
    },
    loading: () => view.result.current.isLoading,
    listed: () => ({
      w3c: ids(view.result.current.w3cCredentialRecords),
      sdJwt: ids(view.result.current.sdJwtVcRecords),
      mdoc: ids(view.result.current.mdocVcRecords),
    }),
  }
}

class StorageError extends Error {}
const readFailed = '[OpenIDCredentialRecordProvider] Failed to read stored credentials'

const kinds: Kind[] = ['w3c', 'sdJwt', 'mdoc']
const others = (kind: Kind) => kinds.filter((other) => other !== kind)
const empty = { w3c: [], sdJwt: [], mdoc: [] }

describe.each(kinds)('%s records', (kind) => {
  const record = make[kind]
  const [first, second] = others(kind)

  const loadOthers = (fake: FakeAgent) =>
    settle(() => {
      fake.reads[first].resolve([])
      fake.reads[second].resolve([])
    })

  it('loads the stored records', async () => {
    const { fake, listed, loading } = setup()
    expect(loading()).toBe(true)

    await settle(() => fake.reads[kind].resolve([record('a'), record('b')]))

    expect(loading()).toBe(false)
    expect(listed()).toEqual({ ...empty, [kind]: ['a', 'b'] })
  })

  it('puts a saved record at the front, and drops a removed one', async () => {
    const { fake, listed } = setup()
    await settle(() => fake.reads[kind].resolve([record('a'), record('b')]))

    await settle(() => fake.save(record('c')))
    expect(listed()[kind]).toEqual(['c', 'a', 'b'])

    await settle(() => fake.removeById(record('a')))
    expect(listed()[kind]).toEqual(['c', 'b'])
  })

  describe('two events before a re-render', () => {
    it('keeps both saved records', async () => {
      const { fake, listed } = setup()
      await settle(() => fake.reads[kind].resolve([record('a')]))

      await settle(() => {
        fake.save(record('b'))
        fake.save(record('c'))
      })

      expect(listed()[kind]).toEqual(['c', 'b', 'a'])
    })

    it('drops a record saved and then removed', async () => {
      const { fake, listed } = setup()
      await settle(() => fake.reads[kind].resolve([record('a')]))

      await settle(() => {
        fake.save(record('b'))
        fake.removeById(record('b'))
      })

      expect(listed()[kind]).toEqual(['a'])
    })
  })

  describe('while no read has finished', () => {
    it('lists a record saved during its read', async () => {
      const { fake, listed } = setup()

      await settle(() => fake.save(record('b')))
      expect(listed()[kind]).toEqual([])
      await loadOthers(fake)
      expect(listed()[kind]).toEqual([])
      await settle(() => fake.reads[kind].resolve([record('a')]))

      expect(listed()[kind]).toEqual(['b', 'a'])
    })

    it('drops a record removed during its read', async () => {
      const { fake, listed } = setup()

      await settle(() => fake.removeById(record('a')))
      expect(listed()[kind]).toEqual([])
      await settle(() => fake.reads[kind].resolve([record('a'), record('b')]))

      expect(listed()[kind]).toEqual(['b'])
    })

    it('lists a saved record once when the read returns it too', async () => {
      const { fake, listed } = setup()

      await settle(() => fake.save(record('a')))
      expect(listed()[kind]).toEqual([])
      await settle(() => fake.reads[kind].resolve([record('a')]))

      expect(listed()[kind]).toEqual(['a'])
    })

    it('applies two saves in order', async () => {
      const { fake, listed } = setup()

      await settle(() => fake.save(record('b')))
      await settle(() => fake.save(record('c')))
      expect(listed()[kind]).toEqual([])
      await settle(() => fake.reads[kind].resolve([record('a')]))

      expect(listed()[kind]).toEqual(['c', 'b', 'a'])
    })

    it('applies a save and then a delete of one record in order', async () => {
      const { fake, listed } = setup()

      await settle(() => fake.save(record('b')))
      await settle(() => fake.removeById(record('b')))
      expect(listed()[kind]).toEqual([])
      await settle(() => fake.reads[kind].resolve([record('a')]))

      expect(listed()[kind]).toEqual(['a'])
    })

    it('applies a delete and then a save of one record in order', async () => {
      const { fake, listed } = setup()

      await settle(() => fake.removeById(record('a')))
      await settle(() => fake.save(record('a')))
      expect(listed()[kind]).toEqual([])
      await settle(() => fake.reads[kind].resolve([record('b'), record('a')]))

      expect(listed()[kind]).toEqual(['a', 'b'])
    })
  })

  describe('after its own read resolves and before React commits', () => {
    it('lists a saved record', async () => {
      const { fake, listed } = setup()

      await settle(async () => {
        fake.reads[kind].resolve([record('a')])
        await new Promise(setImmediate)
        fake.save(record('b'))
      })

      expect(listed()[kind]).toEqual(['b', 'a'])
    })

    it('drops a removed record', async () => {
      const { fake, listed } = setup()

      await settle(async () => {
        fake.reads[kind].resolve([record('a'), record('b')])
        await new Promise(setImmediate)
        fake.removeById(record('a'))
      })

      expect(listed()[kind]).toEqual(['b'])
    })
  })

  describe('after another read resolves and before React commits', () => {
    it('lists a saved record', async () => {
      const { fake, listed } = setup()

      await settle(async () => {
        fake.reads[first].resolve([])
        await new Promise(setImmediate)
        fake.save(record('b'))
      })
      expect(listed()[kind]).toEqual([])
      await settle(() => fake.reads[kind].resolve([record('a')]))

      expect(listed()[kind]).toEqual(['b', 'a'])
    })
  })

  describe('after the other reads have finished, while its own is pending', () => {
    it('keeps a saved record when the read returns an older list', async () => {
      const { fake, listed } = setup()
      await loadOthers(fake)

      await settle(() => fake.save(record('b')))
      expect(listed()[kind]).toEqual([])
      await settle(() => fake.reads[kind].resolve([record('a')]))

      expect(listed()[kind]).toEqual(['b', 'a'])
    })

    it('keeps a record removed when the read returns an older list', async () => {
      const { fake, listed } = setup()
      await loadOthers(fake)

      await settle(() => fake.removeById(record('a')))
      expect(listed()[kind]).toEqual([])
      await settle(() => fake.reads[kind].resolve([record('a'), record('b')]))

      expect(listed()[kind]).toEqual(['b'])
    })

    it('lists a saved record once when the read returns it too', async () => {
      const { fake, listed } = setup()
      await loadOthers(fake)

      await settle(() => fake.save(record('b')))
      expect(listed()[kind]).toEqual([])
      await settle(() => fake.reads[kind].resolve([record('a'), record('b')]))

      expect(listed()[kind]).toEqual(['a', 'b'])
    })
  })

  it('lists a record once when its save event follows a read that returned it', async () => {
    const { fake, listed } = setup()
    await loadOthers(fake)
    await settle(() => fake.reads[kind].resolve([record('a'), record('b')]))

    await settle(() => fake.save(record('b')))

    expect(listed()[kind]).toEqual(['a', 'b'])
  })

  it.each(['before', 'after'])("keeps the read's copy when the record's save event comes %s the read", async (when) => {
    const { fake, view } = setup()
    const read = record('a', 'read')
    const saved = record('a', 'saved')

    if (when === 'before') await settle(() => fake.save(saved))
    await settle(() => fake.reads[kind].resolve([read]))
    if (when === 'after') await settle(() => fake.save(saved))

    const state = view.result.current
    const lists = { w3c: state.w3cCredentialRecords, sdJwt: state.sdJwtVcRecords, mdoc: state.mdocVcRecords }
    expect(saved.credentialInstances).not.toEqual(read.credentialInstances)
    expect(lists[kind]).toHaveLength(1)
    expect(lists[kind][0].credentialInstances).toEqual(read.credentialInstances)
  })

  describe('a replaced agent', () => {
    it('ignores its read', async () => {
      const { fake, setAgent, listed } = setup()
      const next = fakeAgent()
      await settle(() => setAgent(next))

      await settle(() => next.reads[kind].resolve([record('b')]))
      await settle(() => fake.reads[kind].resolve([record('a')]))

      expect(listed()[kind]).toEqual(['b'])
    })

    it('ignores its events', async () => {
      const { fake, setAgent, listed } = setup()
      await settle(() => fake.reads[kind].resolve([record('a')]))
      const next = fakeAgent()
      await settle(() => setAgent(next))

      await settle(() => fake.save(record('c')))
      await settle(() => next.reads[kind].resolve([record('b')]))
      await settle(() => fake.save(record('d')))

      expect(listed()[kind]).toEqual(['b'])
      expect(fake.listenerCount()).toBe(0)
    })

    it('ignores its read when it has no observable', async () => {
      const unobservable = fakeAgent()
      Object.assign(unobservable.agent, { events: undefined })
      const { setAgent, listed } = setup(unobservable)
      const next = fakeAgent()
      await settle(() => setAgent(next))

      await settle(() => next.reads[kind].resolve([record('b')]))
      await settle(() => unobservable.reads[kind].resolve([record('a')]))

      expect(listed()[kind]).toEqual(['b'])
    })
  })

  it.each(['while loading', 'after loading'])('leaves no listener when unmounted %s', async (when) => {
    const { fake, view } = setup()
    if (when === 'after loading') await settle(() => fake.reads[kind].resolve([]))

    view.unmount()

    expect(fake.listenerCount()).toBe(0)
  })

  it('loads the other lists when its read fails, still gets changes, and logs only the class of the error', async () => {
    const { fake, listed, loading, logError } = setup()

    await settle(() => fake.save(record('held')))
    await settle(() => fake.reads[kind].reject(new StorageError('a message that must not be logged')))
    expect(loading()).toBe(true)
    expect(listed()).toEqual({ ...empty, [kind]: ['held'] })

    await settle(() => {
      fake.reads[first].resolve([make[first]('a')])
      fake.reads[second].resolve([make[second]('b')])
    })
    await settle(() => fake.save(record('c')))
    await settle(() => fake.removeById(record('held')))

    expect(loading()).toBe(false)
    expect(listed()).toEqual({ [first]: ['a'], [second]: ['b'], [kind]: ['c'] })
    expect(logError.mock.calls).toEqual([[readFailed, { errorName: 'StorageError' }]])
  })

  it.each(['its agent is replaced', 'the provider unmounts'])(
    'does not log a read that fails after %s',
    async (when) => {
      const { fake, setAgent, view, logError } = setup()
      if (when === 'its agent is replaced') await settle(() => setAgent(fakeAgent()))
      else view.unmount()

      await settle(() => fake.reads[kind].reject(new StorageError()))

      expect(logError).not.toHaveBeenCalled()
    }
  )

  it('shows what its read held even when the logger throws', async () => {
    const fake = fakeAgent()
    // A thenable for the read, so the test calls the failure handler itself and can catch what it throws.
    let fail!: (error: unknown) => void
    fake.getAll[kind].mockReturnValue({
      then: (_: unknown, onFailed: (error: unknown) => void) => {
        fail = onFailed
      },
    } as unknown as Promise<AnyRecord[]>)
    const { listed, logError } = setup(fake)
    logError.mockImplementation(() => {
      throw new Error('logger failed')
    })

    await settle(() => fake.save(record('held')))
    await settle(() => expect(() => fail(new StorageError())).toThrow('logger failed'))

    expect(listed()[kind]).toEqual(['held'])
  })

  it('keeps a record with the same id in the other lists when one is removed', async () => {
    const { fake, listed } = setup()
    await settle(() => kinds.forEach((each) => fake.reads[each].resolve([make[each]('a')])))

    await settle(() => fake.removeById(record('a')))

    expect(listed()).toEqual({ w3c: ['a'], sdJwt: ['a'], mdoc: ['a'], [kind]: [] })
  })

  it('lists a later change when the agent has no module for it', async () => {
    const { fake, listed, loading } = setup(fakeAgent(kind))
    await loadOthers(fake)

    await settle(() => fake.save(record('b')))

    expect(loading()).toBe(false)
    expect(listed()).toEqual({ ...empty, [kind]: ['b'] })
  })
})

describe('the three lists together', () => {
  it('applies what each list held when two reads finish together', async () => {
    const { fake, listed } = setup()
    await settle(() => {
      fake.save(make.w3c('a'))
      fake.save(make.sdJwt('b'))
    })

    await settle(() => {
      fake.reads.w3c.resolve([])
      fake.reads.sdJwt.resolve([])
    })

    expect(listed()).toEqual({ w3c: ['a'], sdJwt: ['b'], mdoc: [] })
  })

  it('stays loading when every read fails, and lists a later change', async () => {
    const { fake, listed, loading, logError } = setup()

    await settle(() => {
      fake.reads.w3c.reject(new StorageError())
      fake.reads.sdJwt.reject(new StorageError())
      fake.reads.mdoc.reject(new StorageError())
    })
    await settle(() => fake.save(make.sdJwt('c')))

    expect(loading()).toBe(true)
    expect(listed()).toEqual({ ...empty, sdJwt: ['c'] })
    expect(logError.mock.calls).toEqual(Array(3).fill([readFailed, { errorName: 'StorageError' }]))
  })

  it('does not read again when the logger is a new object on each render', () => {
    const { fake, view } = setup()
    ;(useServices as jest.Mock).mockImplementation(() => [{ error: jest.fn() }, { resolveAllBundles: jest.fn() }])

    // No read has settled, so a provider that read again would fail here rather than loop.
    view.rerender({})
    view.rerender({})

    expect(fake.getAll.w3c).toHaveBeenCalledTimes(1)
    expect(fake.getAll.sdJwt).toHaveBeenCalledTimes(1)
    expect(fake.getAll.mdoc).toHaveBeenCalledTimes(1)
  })
})

describe('other records', () => {
  it('ignores a W3C record that is not a JWT VC, and other record types', async () => {
    const { fake, listed } = setup()
    await settle(() => kinds.forEach((kind) => fake.reads[kind].resolve([make[kind]('a')])))

    const ldp = make.w3c('ldp')
    jest
      .spyOn(ldp, 'clone')
      .mockReturnValue(Object.assign(make.w3c('ldp'), { getTags: () => ({ claimFormat: 'ldp_vc' }) }))
    await settle(() => fake.save(ldp))
    await settle(() => fake.save(new GenericRecord({ id: 'b', content: {} })))
    await settle(() => fake.removeById(new GenericRecord({ id: 'a', content: {} })))

    expect(listed()).toEqual({ w3c: ['a'], sdJwt: ['a'], mdoc: ['a'] })
  })
})

describe('renders', () => {
  it('renders once per read and once per later event, and not for an event it holds', async () => {
    const { fake, renders, loading } = setup()
    const counts = [renders()]

    await settle(() => fake.save(make.sdJwt('held')))
    counts.push(renders())
    expect(loading()).toBe(true)

    await settle(() => fake.reads.sdJwt.resolve([]))
    counts.push(renders())
    await settle(() => fake.reads.w3c.resolve([]))
    counts.push(renders())
    await settle(() => fake.reads.mdoc.resolve([]))
    counts.push(renders())
    await settle(() => fake.save(make.sdJwt('a')))
    counts.push(renders())
    await settle(() => fake.removeById(make.sdJwt('a')))
    counts.push(renders())

    expect(counts).toEqual([1, 1, 2, 3, 4, 5, 6])
  })
})
