import type { FC, PropsWithChildren } from 'react'

import {
  DidCommCredentialExchangeRecord,
  DidCommCredentialRole,
  DidCommCredentialState,
  DidCommProofExchangeRecord,
  DidCommProofRole,
  DidCommProofState,
} from '@credo-ts/didcomm'

import CredentialFormatDataProvider, { useCredentialsFormatData } from '../src/CredentialFormatDataProvider'
import ProofFormatDataProvider, { useProofsFormatData } from '../src/ProofFormatDataProvider'

import { fakeAgent, FakeAgent, notFound, renderProvider, settle, surfacedErrors } from './helpers'

interface Case {
  name: string
  Provider: FC<PropsWithChildren<{ agent: never }>>
  // The API the records and their format data are read from.
  api: 'credentials' | 'proofs'
  useData: () => { loading: boolean; formattedData: Array<{ id: string; request?: unknown }> }
  make: (id: string) => DidCommCredentialExchangeRecord | DidCommProofExchangeRecord
}

const cases: Case[] = [
  {
    name: 'CredentialFormatDataProvider',
    Provider: CredentialFormatDataProvider,
    api: 'credentials',
    useData: useCredentialsFormatData,
    make: (id) =>
      new DidCommCredentialExchangeRecord({
        id,
        threadId: `thread-${id}`,
        protocolVersion: 'v2',
        role: DidCommCredentialRole.Holder,
        state: DidCommCredentialState.OfferReceived,
      }),
  },
  {
    name: 'ProofFormatDataProvider',
    Provider: ProofFormatDataProvider,
    api: 'proofs',
    useData: useProofsFormatData,
    make: (id) =>
      new DidCommProofExchangeRecord({
        id,
        threadId: `thread-${id}`,
        protocolVersion: 'v2',
        role: DidCommProofRole.Prover,
        state: DidCommProofState.RequestReceived,
      }),
  },
]

// The first two fetches are for one record: the older data, then the newer.
const finishBoth = async (finish: (index: number, version: string) => Promise<void>, olderFirst: boolean) => {
  if (olderFirst) await finish(0, 'v1')
  await finish(1, 'v2')
  if (!olderFirst) await finish(0, 'v1')
}

describe.each(cases)('$name', ({ Provider, api, useData, make }) => {
  const setup = () => {
    const fake = fakeAgent()
    const view = renderProvider(Provider, useData, fake)
    // Fetches are numbered in the order they were started.
    const finish = (index: number, version = 'v1', from: FakeAgent = fake) =>
      settle(() => from.fetches[index]?.resolve({ request: { version } }))

    return {
      ...view,
      fake,
      finish,
      read: (...ids: string[]) => settle(() => fake.reads[0].resolve(ids.map(make))),
      listed: () =>
        view.latest.current.formattedData.map(
          (entry) => `${entry.id}:${(entry.request as { version: string }).version}`
        ),
    }
  }

  const loaded = async (...ids: string[]) => {
    const view = setup()
    await view.read(...ids)
    for (let index = 0; index < ids.length; index++) await view.finish(index)

    return view
  }

  it('loads the stored records', async () => {
    const { fake, latest, listed } = await loaded('a', 'b')

    expect(fake.reads[0].from).toEqual([api])
    expect(fake.requested).toEqual([`${api}:a`, `${api}:b`])
    expect(latest.current.loading).toBe(false)
    expect(listed()).toEqual(['a:v1', 'b:v1'])
  })

  it('fetches a saved and an updated record by its record id', async () => {
    const { fake } = await loaded()

    await settle(() => fake.save(make('a')))
    await settle(() => fake.update(make('b')))

    expect(fake.requested).toEqual([`${api}:a`, `${api}:b`])
  })

  it('stays loading and surfaces the error when a fetch of the first load fails', async () => {
    const surfaced = surfacedErrors()
    const { fake, latest, read } = setup()
    await read('a')
    const failure = new Error('fetch failed')

    await settle(() => fake.fetches[0].reject(failure))
    surfaced.restore()

    expect(surfaced.errors).toEqual([failure])
    expect(latest.current.loading).toBe(true)
  })

  describe('two events before a re-render', () => {
    it('keeps both saved records', async () => {
      const { fake, listed } = await loaded()
      await settle(() => {
        fake.save(make('a'))
        fake.save(make('b'))
      })

      await settle(() => {
        fake.fetches[0].resolve({ request: { version: 'v1' } })
        fake.fetches[1].resolve({ request: { version: 'v1' } })
      })

      expect(listed()).toEqual(['b:v1', 'a:v1'])
    })
  })

  describe('events during a fetch', () => {
    it('does not undo a removal made during the fetch of another record', async () => {
      const { fake, finish, listed } = await loaded('a')

      await settle(() => fake.save(make('b')))
      await settle(() => fake.remove(make('a')))
      await finish(1)

      expect(listed()).toEqual(['b:v1'])
    })

    it('leaves out a record deleted before the fetch for its save finishes', async () => {
      const { fake, finish, listed } = await loaded()

      await settle(() => fake.save(make('a')))
      await settle(() => fake.remove(make('a')))
      await finish(0)

      expect(listed()).toEqual([])
    })

    it('leaves out a record deleted before the fetch for its update finishes', async () => {
      const { fake, finish, listed } = await loaded('a')

      await settle(() => fake.update(make('a')))
      await settle(() => fake.remove(make('a')))
      await finish(1, 'v2')

      expect(listed()).toEqual([])
    })

    it.each(['save', 'update'] as const)(
      'carries on when the fetch for a %s fails because the record is already deleted',
      async (event) => {
        const { fake, finish, listed } = await loaded()

        await settle(() => fake[event](make('a')))
        await settle(() => {
          fake.deleteFromStorage('a')
          fake.fetches[0].reject(notFound('a'))
        })
        await settle(() => fake.remove(make('a')))
        await settle(() => fake.save(make('b')))
        await finish(1)

        expect(listed()).toEqual(['b:v1'])
      }
    )

    it.each([
      ['save', 'update'],
      ['update', 'save'],
    ])('lists a saved then updated record once when the %s fetch finishes first', async (first) => {
      const { fake, finish, listed } = await loaded()
      await settle(() => fake.save(make('a')))
      await settle(() => fake.update(make('a')))

      await finishBoth(finish, first === 'save')

      expect(listed()).toEqual(['a:v2'])
    })

    it('keeps the newer data when two updates finish in reverse order', async () => {
      const { fake, finish, listed } = await loaded('a')
      await settle(() => fake.update(make('a')))
      await settle(() => fake.update(make('a')))

      await finish(2, 'v3')
      await finish(1, 'v2')

      expect(listed()).toEqual(['a:v3'])
    })

    it.each(['newer', 'older'])(
      'keeps the older data when the newer fetch fails, with the %s fetch settling first',
      async (first) => {
        const surfaced = surfacedErrors()
        const { fake, finish, listed } = await loaded()
        await settle(() => fake.save(make('a')))
        await settle(() => fake.update(make('a')))
        const failure = new Error('fetch failed')
        const failNewer = () => settle(() => fake.fetches[1].reject(failure))

        if (first === 'newer') await failNewer()
        await finish(0)
        if (first === 'older') await failNewer()
        surfaced.restore()

        expect(listed()).toEqual(['a:v1'])
        expect(surfaced.errors).toEqual([failure])
      }
    )

    it('drops an older fetch once a newer one finds the record deleted', async () => {
      const { fake, finish, listed } = await loaded()
      await settle(() => fake.save(make('a')))
      await settle(() => fake.update(make('a')))

      await settle(() => {
        fake.deleteFromStorage('a')
        fake.fetches[1].reject(notFound('a'))
      })
      await finish(0)

      expect(listed()).toEqual([])
    })

    it('lists only the newer data for a record deleted and saved again', async () => {
      const { fake, finish, listed } = await loaded()

      await settle(() => fake.save(make('a')))
      await settle(() => fake.remove(make('a')))
      await settle(() => fake.save(make('a')))
      await finish(0, 'v1')
      expect(listed()).toEqual([])
      await finish(1, 'v2')

      expect(listed()).toEqual(['a:v2'])
    })
  })

  describe('events during the first load', () => {
    it('lists a record saved while the read is pending', async () => {
      const { fake, read, finish, listed } = setup()

      await settle(() => fake.save(make('b')))
      await read('a')
      await finish(0)
      await finish(1)

      expect(listed()).toEqual(['b:v1', 'a:v1'])
    })

    it('lists a record saved while format data is being fetched', async () => {
      const { fake, read, finish, listed } = setup()
      await read('a')

      await settle(() => fake.save(make('b')))
      await finish(1)
      await finish(0)

      expect(listed()).toEqual(['b:v1', 'a:v1'])
    })

    it.each(['while', 'after'])('leaves out a record removed %s its data is fetched', async (when) => {
      const { fake, read, finish, listed } = setup()
      await read('a', 'b')

      if (when === 'after') await finish(0)
      await settle(() => fake.remove(make('a')))
      if (when === 'while') await finish(0)
      await finish(1)

      expect(listed()).toEqual(['b:v1'])
    })

    it.each([
      ['load', 'update'],
      ['update', 'load'],
    ])('lists an updated record once when the %s fetch finishes first', async (first) => {
      const { fake, read, finish, listed } = setup()
      await read('a')
      await settle(() => fake.update(make('a')))

      await finishBoth(finish, first === 'load')

      expect(listed()).toEqual(['a:v2'])
    })

    it.each(['before', 'after'])(
      'finishes loading when a record is deleted and its removal event arrives %s the fetch fails',
      async (when) => {
        const { fake, latest, read, finish, listed } = setup()
        await read('a', 'b', 'c')

        await settle(() => (when === 'before' ? fake.remove(make('b')) : fake.deleteFromStorage('b')))
        await finish(0)
        await finish(1)
        if (when === 'after') await settle(() => fake.remove(make('b')))

        expect(latest.current.loading).toBe(false)
        expect(listed()).toEqual(['a:v1', 'c:v1'])

        await settle(() => fake.save(make('d')))
        await finish(2)

        expect(listed()).toEqual(['d:v1', 'a:v1', 'c:v1'])
      }
    )
  })

  describe('a record changed during the first load', () => {
    // B changes while A is being fetched. Fetch 0 is A's, then one per update, then the load's for B.
    const changedWhileLoading = async (updates: number) => {
      const view = setup()
      await view.read('a', 'b')
      for (let update = 0; update < updates; update++) await settle(() => view.fake.update(make('b')))
      await view.finish(0)

      return view
    }

    it.each(['refresh', 'load'])('keeps what the load read, with the %s fetch finishing first', async (first) => {
      const { finish, listed } = await changedWhileLoading(1)

      if (first === 'refresh') await finish(1, 'v1')
      await finish(2, 'v2')
      if (first === 'load') await finish(1, 'v1')

      expect(listed()).toEqual(['a:v1', 'b:v2'])
    })

    it.each(['refresh', 'load'])(
      'keeps what the load read when a later refresh fails, with the %s fetch finishing first',
      async (first) => {
        const surfaced = surfacedErrors()
        const { fake, finish, listed } = await changedWhileLoading(2)
        const failure = new Error('fetch failed')
        await settle(() => fake.fetches[2].reject(failure))

        if (first === 'refresh') await finish(1, 'v1')
        await finish(3, 'v2')
        if (first === 'load') await finish(1, 'v1')
        surfaced.restore()

        expect(listed()).toEqual(['a:v1', 'b:v2'])
        expect(surfaced.errors).toEqual([failure])
      }
    )

    it('lists a record deleted and saved again before the load fetched it, when that save fetch fails', async () => {
      const surfaced = surfacedErrors()
      const { fake, read, finish, listed } = setup()
      await read('b', 'a')
      await settle(() => fake.remove(make('a')))
      await settle(() => fake.save(make('a')))
      const failure = new Error('fetch failed')
      await settle(() => fake.fetches[1].reject(failure))

      await finish(0)
      await finish(2, 'v2')
      surfaced.restore()

      expect(listed()).toEqual(['a:v2', 'b:v1'])
      expect(surfaced.errors).toEqual([failure])
    })

    it('drops an older refresh once the load finds the record deleted', async () => {
      const { fake, read, finish, listed } = setup()
      await read('a', 'b')
      await settle(() => fake.update(make('b')))
      await settle(() => fake.deleteFromStorage('b'))

      await finish(0)
      await finish(1, 'v1')

      expect(listed()).toEqual(['a:v1'])
    })

    it('keeps the read order when a later refresh beats the fetch of the load', async () => {
      const { fake, read, finish, listed } = setup()
      await read('a', 'b')
      await finish(0)
      await settle(() => fake.update(make('b')))

      await finish(2, 'v2')
      await finish(1, 'v1')

      expect(listed()).toEqual(['a:v1', 'b:v2'])
    })
  })

  describe('lifecycle', () => {
    it('ignores events and fetches of a replaced agent', async () => {
      const { fake, setAgent, finish, listed } = await loaded('a')
      await settle(() => fake.save(make('b')))
      await settle(() => fake.save(make('c')))
      const next = fakeAgent()
      setAgent(next)

      await finish(1)
      expect(listed()).toEqual(['a:v1'])

      await settle(() => next.reads[0].resolve([make('d')]))
      await finish(0, 'v1', next)
      await finish(2)
      await settle(() => fake.save(make('e')))

      expect(listed()).toEqual(['d:v1'])
      expect(fake.listenerCount()).toBe(0)
    })

    it('stops the first load of a replaced agent', async () => {
      const { fake, setAgent, read, finish, listed } = setup()
      await read('a', 'b')
      const next = fakeAgent()
      setAgent(next)

      await settle(() => next.reads[0].resolve([make('c')]))
      await finish(0, 'v1', next)
      await finish(0)
      await finish(1)

      expect(fake.requested).toEqual([`${api}:a`])
      expect(listed()).toEqual(['c:v1'])
    })

    it.each(['while loading', 'after loading'])('leaves no listener when unmounted %s', async (when) => {
      const { fake, unmount, read, finish } = setup()
      await read('a')
      if (when === 'after loading') await finish(0)

      unmount()

      expect(fake.listenerCount()).toBe(0)
    })
  })
})
