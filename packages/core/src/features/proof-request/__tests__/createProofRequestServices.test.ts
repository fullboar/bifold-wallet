import { BifoldAgent } from '../../../utils/agent'
import { createProofRequestServices } from '../createProofRequestServices'
import { ShareFormats } from '../useProofRequestViewModel'

const proofs = {
  getFormatData: jest.fn(),
  acceptRequest: jest.fn(),
  declineRequest: jest.fn(),
  sendProblemReport: jest.fn(),
}
const connections = { findById: jest.fn(), deleteById: jest.fn() }
const oob = { findById: jest.fn(), findByReceivedInvitationId: jest.fn() }
const agent = { modules: { didcomm: { proofs, connections, oob } } } as unknown as BifoldAgent
const agentCalls = () => [proofs, connections, oob].flatMap(Object.values).flatMap((call: jest.Mock) => call.mock.calls)

const proofFormats: ShareFormats = { anoncreds: { attributes: {}, predicates: {}, selfAttestedAttributes: {} } }

type Services = ReturnType<typeof createProofRequestServices>

type Operation = {
  name: string
  run: (services: Services) => Promise<unknown>
  owner: object
  call: jest.Mock
  args: unknown[]
}

const operations: Operation[] = [
  {
    name: 'getRequestFormatData',
    run: (s) => s.getRequestFormatData('proof-id'),
    owner: proofs,
    call: proofs.getFormatData,
    args: ['proof-id'],
  },
  {
    name: 'acceptRequest',
    run: (s) => s.acceptRequest('proof-id', proofFormats),
    owner: proofs,
    call: proofs.acceptRequest,
    args: [{ proofExchangeRecordId: 'proof-id', proofFormats }],
  },
  {
    name: 'declineRequest',
    run: (s) => s.declineRequest('proof-id'),
    owner: proofs,
    call: proofs.declineRequest,
    args: [{ proofExchangeRecordId: 'proof-id' }],
  },
  {
    name: 'sendProblemReport',
    run: (s) => s.sendProblemReport('proof-id', 'why'),
    owner: proofs,
    call: proofs.sendProblemReport,
    args: [{ proofExchangeRecordId: 'proof-id', description: 'why' }],
  },
  {
    name: 'findConnection',
    run: (s) => s.findConnection('connection-id'),
    owner: connections,
    call: connections.findById,
    args: ['connection-id'],
  },
  {
    name: 'deleteConnection',
    run: (s) => s.deleteConnection('connection-id'),
    owner: connections,
    call: connections.deleteById,
    args: ['connection-id'],
  },
]

const build = () => createProofRequestServices(agent)

describe('createProofRequestServices', () => {
  beforeEach(() => jest.resetAllMocks())

  test('reads nothing from the agent until a function is called', () => {
    const untouchable = new Proxy({} as BifoldAgent, {
      get: (_, property) => {
        throw new Error(`read ${String(property)}`)
      },
    })

    expect(() => createProofRequestServices(untouchable)).not.toThrow()
  })

  test.each(operations)('$name asks the agent and gives its answer', async ({ run, owner, call, args }) => {
    const answer = {}
    call.mockResolvedValue(answer)

    await expect(run(build())).resolves.toBe(answer)

    expect(call.mock.calls).toEqual([args])
    expect(call.mock.contexts[0]).toBe(owner)
    expect(agentCalls()).toHaveLength(1)
  })

  test.each(operations)('$name passes a rejection on', async ({ run, call }) => {
    const error = new Error('agent')
    call.mockRejectedValue(error)

    await expect(run(build())).rejects.toBe(error)
  })

  test('findGoalCode gives the goal code of the invitation with that id', async () => {
    oob.findById.mockResolvedValue({ outOfBandInvitation: { goalCode: 'aries.vc.verify' } })

    await expect(build().findGoalCode('the-invitation')).resolves.toBe('aries.vc.verify')

    expect(oob.findById.mock.calls).toEqual([['the-invitation']])
    expect(oob.findById.mock.contexts[0]).toBe(oob)
    expect(agentCalls()).toHaveLength(1)
  })

  test.each([
    ['record', null],
    ['invitation', {}],
  ])('findGoalCode gives nothing for a missing %s', async (_, found) => {
    oob.findById.mockResolvedValue(found)

    await expect(build().findGoalCode('the-invitation')).resolves.toBeUndefined()
  })

  test('findInvitation gives only the label of the invitation with that received id', async () => {
    oob.findByReceivedInvitationId.mockResolvedValue({
      id: 'record-id',
      outOfBandInvitation: { label: 'Faber College', goalCode: 'aries.vc.verify' },
    })

    await expect(build().findInvitation('received-id')).resolves.toStrictEqual({ label: 'Faber College' })

    expect(oob.findByReceivedInvitationId.mock.calls).toEqual([['received-id']])
    expect(oob.findByReceivedInvitationId.mock.contexts[0]).toBe(oob)
    expect(agentCalls()).toHaveLength(1)
  })

  test('findInvitation gives nothing for a missing record', async () => {
    oob.findByReceivedInvitationId.mockResolvedValue(null)

    await expect(build().findInvitation('received-id')).resolves.toBeUndefined()
  })

  test.each([
    ['no agent', undefined],
    ['an agent without modules', {}],
    ['an agent without DIDComm', { modules: {} }],
    ['an agent without an out-of-band module', { modules: { didcomm: {} } }],
    ['an out-of-band module without that lookup', { modules: { didcomm: { oob: {} } } }],
  ])('findInvitation gives nothing for %s', async (_, partial) => {
    const services = createProofRequestServices(partial as unknown as BifoldAgent)

    await expect(services.findInvitation('received-id')).resolves.toBeUndefined()
  })

  test.each([
    ['findGoalCode', oob.findById],
    ['findInvitation', oob.findByReceivedInvitationId],
  ] as const)('%s passes a rejection on', async (name, call) => {
    const error = new Error('agent')
    call.mockRejectedValue(error)

    await expect(build()[name]('an-id')).rejects.toBe(error)
  })
})
