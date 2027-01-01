import { BifoldAgent } from '../../../utils/agent'
import { createConnectionServices } from '../createConnectionServices'
import { ConnectionServices } from '../useConnectionViewModel'

const oob = { findById: jest.fn() }
const connections = { getAll: jest.fn() }
const agent = { modules: { didcomm: { oob, connections } } } as unknown as BifoldAgent
const agentCalls = () => [oob.findById, connections.getAll].flatMap((call) => call.mock.calls)

type Operation = {
  name: string
  run: (services: ConnectionServices) => Promise<unknown>
  owner: object
  call: jest.Mock
  args: unknown[]
}

const operations: Operation[] = [
  {
    name: 'findOutOfBandRecord',
    run: (s) => s.findOutOfBandRecord('the-invitation'),
    owner: oob,
    call: oob.findById,
    args: ['the-invitation'],
  },
  { name: 'listConnections', run: (s) => s.listConnections(), owner: connections, call: connections.getAll, args: [] },
]

describe('createConnectionServices', () => {
  beforeEach(() => jest.resetAllMocks())

  test('reads nothing from the agent until a function is called', () => {
    const untouchable = new Proxy({} as BifoldAgent, {
      get: (_, property) => {
        throw new Error(`read ${String(property)}`)
      },
    })

    expect(() => createConnectionServices(untouchable)).not.toThrow()
  })

  test.each(operations)('$name asks the agent and gives its answer', async ({ run, owner, call, args }) => {
    const answer = {}
    call.mockResolvedValue(answer)

    await expect(run(createConnectionServices(agent))).resolves.toBe(answer)

    expect(call.mock.calls).toEqual([args])
    expect(call.mock.contexts[0]).toBe(owner)
    expect(agentCalls()).toHaveLength(1)
  })

  test.each(operations)('$name passes a rejection on', async ({ run, call }) => {
    const error = new Error('agent')
    call.mockRejectedValue(error)

    await expect(run(createConnectionServices(agent))).rejects.toBe(error)
  })
})
