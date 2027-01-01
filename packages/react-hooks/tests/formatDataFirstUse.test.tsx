import type { FC, PropsWithChildren } from 'react'

import {
  DidCommCredentialExchangeRecord,
  DidCommCredentialRole,
  DidCommCredentialState,
  DidCommProofExchangeRecord,
  DidCommProofRole,
  DidCommProofState,
} from '@credo-ts/didcomm'
import React, { useEffect } from 'react'
import { create, ReactTestRenderer } from 'react-test-renderer'

import AgentProvider from '../src/AgentProvider'
import CredentialFormatDataProvider, {
  useCredentialFormatDataById,
  useCredentialsFormatData,
} from '../src/CredentialFormatDataProvider'
import ProofFormatDataProvider, { useProofFormatDataById, useProofsFormatData } from '../src/ProofFormatDataProvider'

import { actEnvironment, fakeAgent, FakeAgent, mountProvider, settle } from './helpers'

interface FormatData {
  id: string
  request?: unknown
}

interface Data {
  loading: boolean
  formattedData: FormatData[]
}

interface Case {
  name: string
  Provider: FC<PropsWithChildren<{ agent: never }>>
  api: 'credentials' | 'proofs'
  useData: () => Data
  useDataById: (id: string) => FormatData | undefined
  make: (id: string) => DidCommCredentialExchangeRecord | DidCommProofExchangeRecord
}

const cases: Case[] = [
  {
    name: 'CredentialFormatDataProvider',
    Provider: CredentialFormatDataProvider,
    api: 'credentials',
    useData: useCredentialsFormatData,
    useDataById: useCredentialFormatDataById,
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
    useDataById: useProofFormatDataById,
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

describe.each(cases)('$name, read on first use', ({ Provider, api, useData, useDataById, make }) => {
  // What the consumers were given, render by render.
  const renders: Data[] = []
  const byId: Array<FormatData | undefined> = []
  const List = () => {
    renders.push(useData())
    return null
  }
  const ById = () => {
    byId.push(useDataById('a'))
    return null
  }

  const latest = () => renders[renders.length - 1]
  const listed = () =>
    latest().formattedData.map((entry) => `${entry.id}:${(entry.request as { version: string }).version}`)

  const finish = (fake: FakeAgent, index: number, version = 'v1') =>
    settle(() => fake.fetches[index]?.resolve({ request: { version } }))
  const read = (fake: FakeAgent, ...ids: string[]) => settle(() => fake.reads[0]?.resolve(ids.map(make)))

  beforeEach(() => {
    renders.length = 0
    byId.length = 0
  })

  describe('before a hook is used', () => {
    it('reads nothing and listens to nothing', async () => {
      const fake = fakeAgent()
      mountProvider(Provider, fake)

      await settle(() => fake.save(make('a')))
      await settle(() => fake.update(make('a')))

      expect(fake.reads).toHaveLength(0)
      expect(fake.requested).toEqual([])
      expect(fake.listenerCount()).toBe(0)
    })

    it('reads neither agent when one replaces the other, then only the new one', () => {
      const fake = fakeAgent()
      const next = fakeAgent()
      const view = mountProvider(Provider, fake)

      view.setAgent(next)

      expect([...fake.reads, ...next.reads]).toHaveLength(0)
      expect(fake.listenerCount() + next.listenerCount()).toBe(0)

      view.show(<List />)

      expect(fake.reads).toHaveLength(0)
      expect(next.reads.map((pending) => pending.from)).toEqual([[api]])
    })
  })

  describe('a hook first used later', () => {
    const late = () => {
      const fake = fakeAgent()
      const view = mountProvider(Provider, fake)
      return { fake, view }
    }

    it('starts loading, lists in the order of the read, and lists a record saved after it first', async () => {
      const { fake, view } = late()
      await settle(() => fake.save(make('b')))

      view.show(<List />)

      expect(renders[0]).toEqual({ formattedData: [], loading: true })
      expect(fake.reads).toHaveLength(1)

      await read(fake, 'a', 'b')
      await finish(fake, 0)
      await finish(fake, 1)

      expect(latest().loading).toBe(false)
      expect(listed()).toEqual(['a:v1', 'b:v1'])

      await settle(() => fake.save(make('c')))
      await finish(fake, 2)

      expect(listed()).toEqual(['c:v1', 'a:v1', 'b:v1'])
      expect(fake.requested).toEqual([`${api}:a`, `${api}:b`, `${api}:c`])
    })

    it('starts the read from the by-id hook alone', async () => {
      const { fake, view } = late()

      view.show(<ById />)

      expect(byId[0]).toBeUndefined()
      expect(fake.reads).toHaveLength(1)

      await read(fake, 'a')
      await finish(fake, 0)

      expect(byId[byId.length - 1]).toMatchObject({ id: 'a' })
    })

    it('starts one read for hooks first used together', () => {
      const { fake, view } = late()

      view.show(
        <>
          <List />
          <List />
          <ById />
        </>
      )

      expect(fake.reads).toHaveLength(1)
      expect(fake.listenerCount()).toBe(3)
    })

    it('lists a record saved while the first read runs', async () => {
      const { fake, view } = late()
      view.show(<List />)

      await settle(() => fake.save(make('c')))
      await read(fake, 'a', 'b')
      for (let index = 0; index < 3; index++) await finish(fake, index)

      expect(latest().loading).toBe(false)
      expect(listed()).toEqual(['c:v1', 'a:v1', 'b:v1'])
    })

    // A has been read and B is being read.
    const partlyRead = async () => {
      const { fake, view } = late()
      view.show(<List />)
      await read(fake, 'a', 'b')
      await finish(fake, 0)
      return fake
    }

    it('shows the new data of a record updated while the first read runs', async () => {
      const fake = await partlyRead()

      await settle(() => fake.update(make('a')))
      await finish(fake, 2, 'v2')
      await finish(fake, 1)

      expect(latest().loading).toBe(false)
      expect(listed()).toEqual(['a:v2', 'b:v1'])
    })

    it('does not bring back a record removed while the first read runs', async () => {
      const fake = await partlyRead()

      await settle(() => fake.remove(make('a')))
      await finish(fake, 1)

      expect(latest().loading).toBe(false)
      expect(listed()).toEqual(['b:v1'])
    })

    it('does not read again after the read failed, until the agent changes', async () => {
      const { fake, view } = late()
      view.show(<List />)
      await settle(() => fake.reads[0]?.reject(new Error('read failed')))

      view.show(null)
      view.show(<List />)

      expect(fake.reads).toHaveLength(1)
      expect(latest().loading).toBe(true)

      const next = fakeAgent()
      view.setAgent(next)
      await read(next)

      expect(latest()).toEqual({ formattedData: [], loading: false })
    })
  })

  describe('once a hook has been used', () => {
    it('keeps reading with no consumer, so one that returns does not wait', async () => {
      const fake = fakeAgent()
      const view = mountProvider(Provider, fake, <List />)
      await read(fake, 'a')
      await finish(fake, 0)

      view.show(null)
      await settle(() => fake.save(make('b')))
      await finish(fake, 1)
      renders.length = 0
      view.show(<List />)

      expect(renders[0].loading).toBe(false)
      expect(listed()).toEqual(['b:v1', 'a:v1'])
      expect(fake.reads).toHaveLength(1)
    })

    it('reads a new agent straight away with no consumer', () => {
      const fake = fakeAgent()
      const next = fakeAgent()
      const view = mountProvider(Provider, fake, <List />)
      view.show(null)

      view.setAgent(next)

      expect(next.reads.map((pending) => pending.from)).toEqual([[api]])
      expect(next.listenerCount()).toBe(3)
      expect(fake.listenerCount()).toBe(0)
    })

    it('goes back to loading when the agent goes away', async () => {
      const fake = fakeAgent()
      const view = mountProvider(Provider, fake, <List />)
      await read(fake, 'a')
      await finish(fake, 0)

      view.setAgent(undefined)

      expect(latest()).toEqual({ formattedData: [], loading: true })
      expect(fake.listenerCount()).toBe(0)
    })
  })

  describe('a hook used from the first render', () => {
    it('renders once before its read finishes', () => {
      const fake = fakeAgent()

      mountProvider(Provider, fake, <List />)

      expect(fake.reads).toHaveLength(1)
      expect(renders).toHaveLength(1)
    })

    it("lists first a record saved by an async call from a parent's mount effect", async () => {
      const fake = fakeAgent()
      const Parent = () => {
        useEffect(() => void Promise.resolve().then(() => fake.save(make('b'))), [])
        return (
          <Provider agent={fake.agent as never}>
            <List />
          </Provider>
        )
      }
      const idle = async () => {
        for (let turn = 0; turn < 10; turn++) await new Promise((resolve) => setTimeout(resolve))
      }

      // Outside act, which renders again before any microtask runs and so would hide a late start.
      actEnvironment.IS_REACT_ACT_ENVIRONMENT = false
      try {
        const renderer: ReactTestRenderer = create(<Parent />)
        await idle()
        // The read was asked for before the save, so it doesn't return the record.
        fake.reads[0]?.resolve([make('a')])
        await idle()
        fake.fetches.forEach((fetch) => fetch.resolve({ request: { version: 'v1' } }))
        await idle()

        expect(listed()).toEqual(['b:v1', 'a:v1'])
        renderer.unmount()
        await idle()
      } finally {
        actEnvironment.IS_REACT_ACT_ENVIRONMENT = true
      }
    })
  })

  describe('before there is an agent', () => {
    it('waits for the agent', () => {
      const fake = fakeAgent()
      const view = mountProvider(Provider, undefined, <List />)

      expect(latest()).toEqual({ formattedData: [], loading: true })

      view.setAgent(fake)

      expect(fake.reads).toHaveLength(1)
    })

    it('resets only once for a hook used from the first render', () => {
      mountProvider(Provider, undefined, <List />)

      // The first render and the one after the provider's reset.
      expect(renders).toHaveLength(2)
    })
  })

  it('reads once under StrictMode, ignores a superseded read and leaves no listener', async () => {
    const fake = fakeAgent()
    const next = fakeAgent()
    const view = mountProvider(Provider, fake, <List />, { strict: true })

    expect(fake.reads).toHaveLength(1)

    view.setAgent(next)
    await read(next, 'b')
    await finish(next, 0)

    await read(fake, 'a')

    expect(listed()).toEqual(['b:v1'])
    expect(fake.requested).toEqual([])

    view.unmount()

    expect(fake.listenerCount() + next.listenerCount()).toBe(0)
  })
})

describe('AgentProvider and the format data', () => {
  const Credentials = () => {
    useCredentialsFormatData()
    return null
  }
  const Proofs = () => {
    useProofsFormatData()
    return null
  }

  // One read is the record provider's, and a second is the format data provider's.
  it.each([
    ['no format data hook', null, { credentials: 1, proofs: 1 }],
    ['the credential hook', <Credentials key="credentials" />, { credentials: 2, proofs: 1 }],
    ['the proof hook', <Proofs key="proofs" />, { credentials: 1, proofs: 2 }],
  ])('reads for %s', (_, consumer, expected) => {
    const fake = fakeAgent()

    mountProvider(AgentProvider, fake, consumer)

    const count = (api: string) => fake.reads.filter((pending) => pending.from[0] === api).length
    expect({ credentials: count('credentials'), proofs: count('proofs') }).toEqual(expected)
  })
})
