import { BifoldAgent } from '../../../utils/agent'
import { createConnectionServices } from '../createConnectionServices'
import { ConnectionServices } from '../useConnectionViewModel'

const oob = { findById: jest.fn() }
const connections = { getAll: jest.fn() }
const agent = { modules: { didcomm: { oob, connections } } } as unknown as BifoldAgent
const agentCalls = () => [oob.findById, connections.getAll].flatMap((call) => call.mock.calls)

const operations: [string, (services: ConnectionServices) => Promise<unknown>, object, jest.Mock, unknown[]][] = [
  ['findOutOfBandRecord', (s) => s.findOutOfBandRecord('the-invitation'), oob, oob.findById, ['the-invitation']],
  ['listConnections', (s) => s.listConnections(), connections, connections.getAll, []],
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

  test.each(operations)('%s asks the agent and gives its answer', async (_, run, owner, call, args) => {
    const answer = {}
    call.mockResolvedValue(answer)

    await expect(run(createConnectionServices(agent))).resolves.toBe(answer)

    expect(call.mock.calls).toEqual([args])
    expect(call.mock.contexts[0]).toBe(owner)
    expect(agentCalls()).toHaveLength(1)
  })

  test.each(operations)('%s passes a rejection on', async (_, run, __, call) => {
    const error = new Error('agent')
    call.mockRejectedValue(error)

    await expect(run(createConnectionServices(agent))).rejects.toBe(error)
  })
})
