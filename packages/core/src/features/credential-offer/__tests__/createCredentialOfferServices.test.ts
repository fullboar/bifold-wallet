import { DidCommCredentialExchangeRecord, DidCommCredentialPreviewAttribute } from '@credo-ts/didcomm'

import { MockLogger } from '../../../testing/MockLogger'
import { BifoldAgent } from '../../../utils/agent'
import { ensureCredentialMetadata } from '../../../utils/credential'
import { createCredentialOfferServices } from '../createCredentialOfferServices'

jest.mock('../../../utils/credential', () => ({ ensureCredentialMetadata: jest.fn() }))

const credentials = {
  acceptOffer: jest.fn(),
  declineOffer: jest.fn(),
  sendProblemReport: jest.fn(),
  getFormatData: jest.fn(),
}
const connections = { findById: jest.fn() }
const oob = { findById: jest.fn() }
const agent = { modules: { didcomm: { credentials, connections, oob } } } as unknown as BifoldAgent
const logger = new MockLogger()
const agentCalls = () =>
  [...Object.values(credentials), connections.findById, oob.findById].flatMap((call) => call.mock.calls)

const record = {} as DidCommCredentialExchangeRecord
const offerIds = { schema_id: 'offered-schema', cred_def_id: 'offered-cred-def' }

type Services = ReturnType<typeof createCredentialOfferServices>

type Operation = {
  name: string
  run: (services: Services) => Promise<unknown>
  owner: object
  call: jest.Mock
  args: unknown[]
}

const operations: Operation[] = [
  {
    name: 'acceptOffer',
    run: (s) => s.acceptOffer('offer-id'),
    owner: credentials,
    call: credentials.acceptOffer,
    args: [{ credentialExchangeRecordId: 'offer-id' }],
  },
  {
    name: 'declineOffer',
    run: (s) => s.declineOffer('offer-id'),
    owner: credentials,
    call: credentials.declineOffer,
    args: [{ credentialExchangeRecordId: 'offer-id' }],
  },
  {
    name: 'sendProblemReport',
    run: (s) => s.sendProblemReport('offer-id', 'why'),
    owner: credentials,
    call: credentials.sendProblemReport,
    args: [{ credentialExchangeRecordId: 'offer-id', description: 'why' }],
  },
  {
    name: 'findConnection',
    run: (s) => s.findConnection('connection-id'),
    owner: connections,
    call: connections.findById,
    args: ['connection-id'],
  },
  {
    name: 'getOfferFormatData',
    run: (s) => s.getOfferFormatData('offer-id'),
    owner: credentials,
    call: credentials.getFormatData,
    args: ['offer-id'],
  },
]

const build = () => createCredentialOfferServices(agent, logger)

describe('createCredentialOfferServices', () => {
  beforeEach(() => jest.resetAllMocks())

  test('reads nothing from the agent until a function is called', () => {
    const untouchable = new Proxy({} as BifoldAgent, {
      get: (_, property) => {
        throw new Error(`read ${String(property)}`)
      },
    })

    expect(() => createCredentialOfferServices(untouchable, logger)).not.toThrow()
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

  test('fillCredentialMetadata hands on the record, agent, offer ids and logger', async () => {
    jest.mocked(ensureCredentialMetadata).mockResolvedValue(true)

    await expect(build().fillCredentialMetadata(record, offerIds)).resolves.toBe(true)

    expect(jest.mocked(ensureCredentialMetadata).mock.calls).toEqual([[record, agent, offerIds, logger]])
    expect(jest.mocked(ensureCredentialMetadata).mock.calls[0][0]).toBe(record)
    expect(jest.mocked(ensureCredentialMetadata).mock.calls[0][1]).toBe(agent)
    expect(jest.mocked(ensureCredentialMetadata).mock.calls[0][3]).toBe(logger)
  })

  test('fillCredentialMetadata passes a rejection on', async () => {
    const error = new Error('metadata')
    jest.mocked(ensureCredentialMetadata).mockRejectedValue(error)

    await expect(build().fillCredentialMetadata(record, offerIds)).rejects.toBe(error)
  })

  test('setOfferAttributes replaces the attributes of the record it is given', () => {
    const attributes = [
      { name: 'given_name', value: 'Ada', mimeType: 'text/plain' },
      { name: 'family_name', value: 'Byron', mimeType: 'text/plain' },
    ]
    const earlier = new DidCommCredentialPreviewAttribute({ name: 'nickname', value: 'Countess' })
    const offer = { credentialAttributes: [earlier] } as DidCommCredentialExchangeRecord

    build().setOfferAttributes(offer, attributes)

    // `toStrictEqual` also compares the class of each item.
    expect(offer.credentialAttributes).toStrictEqual(
      attributes.map((attribute) => new DidCommCredentialPreviewAttribute(attribute))
    )
  })

  test('findGoalCode gives the goal code of the invitation with that id', async () => {
    oob.findById.mockResolvedValue({ outOfBandInvitation: { goalCode: 'aries.vc.issue' } })

    await expect(build().findGoalCode('the-invitation')).resolves.toBe('aries.vc.issue')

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

  test('findGoalCode passes a rejection on', async () => {
    const error = new Error('agent')
    oob.findById.mockRejectedValue(error)

    await expect(build().findGoalCode('the-invitation')).rejects.toBe(error)
  })
})
