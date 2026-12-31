import { DidCommConnectionRecord, DidCommDidExchangeRole, DidCommDidExchangeState } from '@credo-ts/didcomm'

import ConnectionProvider, { useConnections } from '../src/ConnectionProvider'

import { fakeAgent, renderProvider, settle } from './helpers'

const connection = (id: string, state = DidCommDidExchangeState.Completed) =>
  new DidCommConnectionRecord({ id, role: DidCommDidExchangeRole.Requester, state })

describe('ConnectionProvider', () => {
  it('loads the stored records', async () => {
    const fake = fakeAgent()
    const { latest } = renderProvider(ConnectionProvider, useConnections, fake)

    await settle(() => fake.reads[0].resolve([connection('a')]))

    expect(latest.current.records.map((record) => record.id)).toEqual(['a'])
    expect(latest.current.loading).toBe(false)
  })
})
