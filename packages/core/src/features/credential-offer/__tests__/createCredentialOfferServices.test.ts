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

const operations: [string, (services: Services) => Promise<unknown>, object, jest.Mock, unknown[]][] = [
  [
    'acceptOffer',
    (s) => s.acceptOffer('offer-id'),
    credentials,
    credentials.acceptOffer,
    [{ credentialExchangeRecordId: 'offer-id' }],
  ],
  [
    'declineOffer',
    (s) => s.declineOffer('offer-id'),
    credentials,
    credentials.declineOffer,
    [{ credentialExchangeRecordId: 'offer-id' }],
  ],
  [
    'sendProblemReport',
    (s) => s.sendProblemReport('offer-id', 'why'),
    credentials,
    credentials.sendProblemReport,
    [{ credentialExchangeRecordId: 'offer-id', description: 'why' }],
  ],
  ['findConnection', (s) => s.findConnection('connection-id'), connections, connections.findById, ['connection-id']],
  ['getOfferFormatData', (s) => s.getOfferFormatData('offer-id'), credentials, credentials.getFormatData, ['offer-id']],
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

  test.each(operations)('%s asks the agent and gives its answer', async (_, run, owner, call, args) => {
    const answer = {}
    call.mockResolvedValue(answer)

    await expect(run(build())).resolves.toBe(answer)

    expect(call.mock.calls).toEqual([args])
    expect(call.mock.contexts[0]).toBe(owner)
    expect(agentCalls()).toHaveLength(1)
  })

  test.each(operations)('%s passes a rejection on', async (_, run, __, call) => {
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

  test('setOfferAttributes sets preview attributes on the record it is given', () => {
    const attribute = { name: 'given_name', value: 'Ada', mimeType: 'text/plain' }
    const offer = {} as DidCommCredentialExchangeRecord

    build().setOfferAttributes(offer, [attribute])

    expect(offer.credentialAttributes).toStrictEqual([new DidCommCredentialPreviewAttribute(attribute)])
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
