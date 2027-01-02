import { act } from '@testing-library/react-native'

import { useServices } from '../../../container-api'
import { MockLogger } from '../../../testing/MockLogger'
import { CredentialErrors } from '../../../types/credentials'
import {
  anoncredsLookup,
  exchangeLookup,
  Holdings,
  mountRequest,
  Request,
  settle,
} from '../__fixtures__/requestHarness'

jest.mock('../../../container-api', () => ({
  ...jest.requireActual('../../../container-api'),
  useServices: jest.fn(),
}))

let logger: MockLogger
beforeEach(() => {
  logger = new MockLogger()
  jest.mocked(useServices).mockReturnValue([logger] as never)
})

// `A` answers both items and `B` only the first.
const twoItems: Request = { attributes: { first: { answeredBy: ['A', 'B'] }, second: { answeredBy: ['A'] } } }

const mount = async (request: Request, held: string[]) => {
  const holdings: Holdings = { held }
  const harness = await mountRequest({ lookup: anoncredsLookup(request, () => holdings), holdings })
  return { ...harness, holdings }
}

const onA = { 'attributes:first': ['A'], 'attributes:second': ['A'] }
const onBoth = { 'attributes:first': ['B'], 'attributes:second': ['A'] }
const sentOnBoth = { 'attributes:first': 'B', 'attributes:second': 'A' }

describe('the proof request with a choice of credential', () => {
  test('can be shared after choosing a credential that answers part of a card', async () => {
    const request = await mount(twoItems, ['A', 'B'])
    expect(request.listed()).toEqual(onA)

    await request.choose('A', 'B')

    expect(request.listed()).toEqual(onBoth)
    expect(request.model().isShareBlocked).toBe(false)
    expect(await request.sent()).toEqual(sentOnBoth)
  })

  test('keeps a choice when the next reload fails', async () => {
    const request = await mount(twoItems, ['A', 'B'])
    await request.choose('A', 'B')

    await request.reload({ fails: true })

    expect(request.callbacks.onFailed).toHaveBeenCalledTimes(1)
    expect(request.listed()).toEqual(onBoth)
    expect(await request.sent()).toEqual(sentOnBoth)
  })

  test('takes a choice made after a failed reload', async () => {
    const request = await mount(twoItems, ['A', 'B'])
    await request.reload({ fails: true })

    await request.choose('A', 'B')

    expect(request.listed()).toEqual(onBoth)
  })

  test('shows a chosen credential again when it returns, with the controls hidden until then', async () => {
    const request = await mount(twoItems, ['A', 'B'])
    await request.choose('A', 'B')

    request.holdings.held = ['A']
    await request.reload()
    expect(request.listed()).toEqual(onA)

    request.holdings.held = ['A', 'B']
    request.renders.length = 0
    const finish = await request.startReload()
    expect(request.renders.map((shown) => shown.isLoading)).not.toContain(false)
    await finish()

    expect(request.listed()).toEqual(onBoth)
    for (const shown of request.renders.filter((render) => !render.isLoading)) {
      expect(request.listed(shown)).toEqual(onBoth)
    }
    expect(await request.sent()).toEqual(sentOnBoth)
  })

  test('shows a choice in one render', async () => {
    const request = await mount(twoItems, ['A', 'B'])
    const answer = await request.ask('A')
    request.renders.length = 0

    await answer('B')

    // Copied, because sharing an earlier render adds renders.
    const afterChoice = [...request.renders]
    expect(afterChoice.length).toBeGreaterThan(0)
    for (const shown of afterChoice) {
      expect(request.listed(shown)).toEqual(onBoth)
      expect(await request.sent(shown)).toEqual(sentOnBoth)
    }
  })

  test('offers the change again when the chosen credential fails a condition', async () => {
    const both = { answeredBy: ['A', 'B'] }
    const holdings: Holdings = { held: ['A', 'B'], failing: ['B'] }
    const lookup = anoncredsLookup({ attributes: { name: both }, predicates: { age: both } }, () => holdings)
    const request = await mountRequest({ lookup, holdings })

    await request.choose('A', 'B')

    expect(request.cards().map(({ item, errors }) => [item.credId, errors])).toEqual([
      ['B', [CredentialErrors.PredicateError]],
    ])
    expect(request.model().isShareBlocked).toBe(true)

    await request.choose('B', 'A')

    expect(request.model().isShareBlocked).toBe(false)
    expect(await request.sent()).toEqual({ 'attributes:name': 'A', 'predicates:age': 'A' })
  })

  test('keeps the controls hidden for a choice made while a lookup runs', async () => {
    const request = await mount(twoItems, ['A', 'B'])
    const answer = await request.ask('A')
    const finish = await request.startReload()
    request.renders.length = 0

    await answer('B')

    expect(request.renders.length).toBeGreaterThan(0)
    expect(request.renders.map((shown) => shown.isLoading)).not.toContain(false)
    await finish()
    expect(request.model().isLoading).toBe(false)
    expect(request.listed()).toEqual(onBoth)
  })

  test('applies a reply after a reload to the items that were asked about', async () => {
    const request = await mount(
      { attributes: { first: { answeredBy: ['A', 'C', 'B'] }, second: { answeredBy: ['A', 'C'] } } },
      ['A', 'B', 'C']
    )
    const answer = await request.ask('A')
    request.holdings.held = ['B', 'C']
    await request.reload()
    expect(request.listed()).toEqual({ 'attributes:first': ['C'], 'attributes:second': ['C'] })

    await answer('B')

    expect(request.listed()).toEqual({ 'attributes:first': ['B'], 'attributes:second': ['C'] })
  })

  test('can be shared after a choice that answers one of two cards', async () => {
    const request = await mount(
      { attributes: { first: { answeredBy: ['A', 'B'] }, second: { answeredBy: ['C', 'B'] } } },
      ['A', 'B', 'C']
    )

    await request.choose('A', 'B')

    expect(request.listed()).toEqual({ 'attributes:first': ['B'], 'attributes:second': ['C'] })
    expect(request.model().isShareBlocked).toBe(false)
    expect(await request.sent()).toEqual({ 'attributes:first': 'B', 'attributes:second': 'C' })
  })

  test('drops a reply that answers nothing that was asked about', async () => {
    const request = await mount(twoItems, ['A', 'B'])
    const answer = await request.ask('A')
    request.holdings.held = ['A']
    await request.reload()

    await answer('B')
    request.holdings.held = ['A', 'B']
    await request.reload()

    expect(request.listed()).toEqual(onA)
    expect(logger.warn.mock.calls).toEqual([
      ['[ProofRequest] Ignored a credential choice that answers nothing that was asked about'],
    ])
  })

  test('offers every credential that answers an item on the card', async () => {
    const request = await mount(
      { attributes: { first: { answeredBy: ['A', 'B'] }, second: { answeredBy: ['A', 'C'] } } },
      ['A', 'B', 'C']
    )

    await request.ask('A')

    expect(request.callbacks.onChooseCredential).toHaveBeenCalledWith({
      proofId: 'proof-id',
      selectedCredentialId: 'A',
      alternativeCredentialIds: ['A', 'B', 'C'],
    })
    expect(request.cards()[0].item.altCredentials).toEqual(['A', 'B', 'C'])
  })

  test('can be shared once a chosen credential is usable', async () => {
    const holdings: Holdings = { held: ['A', 'B'], revoked: ['A'] }
    const request = { attributes: { first: { answeredBy: ['A', 'B'], nonRevokedTo: 4102444800 } } }
    const lookup = anoncredsLookup(request, () => ({ held: holdings.held }))
    const harness = await mountRequest({ lookup, holdings })
    expect(harness.model().isShareBlocked).toBe(true)

    await harness.choose('A', 'B')

    expect(harness.model().isShareBlocked).toBe(false)
    expect(await harness.sent()).toEqual({ 'attributes:first': 'B' })
  })
})

// A wallet's own lookup can list a match that it makes no card for. Here that is `X`.
describe('a match without a card', () => {
  const mountWithout = async (answeredBy: string[]) => {
    const holdings: Holdings = { held: ['A', 'B', 'X'] }
    const request: Request = { attributes: { first: { answeredBy } } }
    const lookup = anoncredsLookup(request, () => holdings)

    return mountRequest({
      lookup: async (...args) => {
        const data = await lookup(...args)
        return data && { ...data, groupedProof: data.groupedProof.filter((card) => card.credId !== 'X') }
      },
      holdings,
    })
  }

  test('is not the default', async () => {
    const request = await mountWithout(['X', 'A'])

    expect(request.listed()).toEqual({ 'attributes:first': ['A'] })
    expect(await request.sent()).toEqual({ 'attributes:first': 'A' })
  })

  test('cannot be chosen', async () => {
    const request = await mountWithout(['A', 'X', 'B'])

    await request.choose('A', 'X')

    expect(request.callbacks.onChooseCredential.mock.lastCall![0].alternativeCredentialIds).toEqual(['A', 'B'])
    expect(await request.sent()).toEqual({ 'attributes:first': 'A' })
  })

  test('is no match when no other credential has a card', async () => {
    const request = await mountWithout(['X'])

    expect(request.model().isShareBlocked).toBe(true)
    expect(await request.share()).toEqual({
      anoncreds: { attributes: { first: undefined }, predicates: {}, selfAttestedAttributes: {} },
    })
  })
})

// Each descriptor here asks for one attribute and one predicate.
describe("a presentation exchange descriptor's items are sent from one credential", () => {
  const mountDescriptor = async (answeredBy: string[], lacking: Record<string, string[]>, held = ['A', 'B']) => {
    const holdings: Holdings = { held }
    const descriptors = { d: { attributes: 1, predicates: 1, answeredBy, lacking } }
    const lookup = exchangeLookup(descriptors, () => holdings)
    const request = await mountRequest({ lookup, holdings, format: 'presentationExchange' })
    return { ...request, holdings }
  }
  const on = (id: string) => ({ 'attributes:d': [id], 'predicates:d_0': [id] })
  const record = (id: string) => [{ claimFormat: 'jwt_vc', credentialRecord: { id } }]
  const split = { 'attributes:d': ['A'], 'predicates:d_0': ['B'] }
  const neitherAnswersBoth = { d: ['B'], d_0: ['A'] }

  test('and it is one that answers them all', async () => {
    const request = await mountDescriptor(['B', 'A'], { d_0: ['B'] })

    expect(request.listed()).toEqual(on('A'))
    expect(request.model().isShareBlocked).toBe(false)
    expect((await request.share())?.presentationExchange.credentials.d).toEqual(record('A'))
  })

  test('and another that answers them all can be chosen', async () => {
    const request = await mountDescriptor(['B', 'A', 'C'], { d_0: ['B'] }, ['A', 'B', 'C'])

    await request.choose('A', 'C')

    expect(request.listed()).toEqual(on('C'))
    expect(request.model().isShareBlocked).toBe(false)
    expect((await request.share())?.presentationExchange.credentials.d).toEqual(record('C'))
  })

  test('so Share is not offered when no single credential answers them all', async () => {
    const request = await mountDescriptor(['B', 'A'], neitherAnswersBoth)

    expect(request.listed()).toEqual(split)
    expect(request.cards().map((card) => card.handleChooseCredential)).toEqual([undefined, undefined])
    expect(request.model().isShareBlocked).toBe(true)
  })

  test.each([
    { response: 'cancelled', report: 'onCancelled', respond: 'handleCancel' },
    { response: 'declined', report: 'onDeclined', respond: 'handleConfirmDecline' },
  ] as const)('and when Share is not offered the request can be $response', async ({ report, respond }) => {
    const request = await mountDescriptor(['B', 'A'], neitherAnswersBoth)

    await act(async () => request.model()[respond]())
    await settle()

    expect(request.services.declineRequest.mock.calls).toEqual([['proof-id']])
    expect(request.services.sendProblemReport.mock.calls).toEqual([['proof-id', 'ProofRequest.Declined']])
    expect(request.callbacks[report].mock.calls).toEqual([
      [{ proofId: 'proof-id', connectionId: 'connection-id', contactName: 'Library Desk' }],
    ])
    expect(request.services.acceptRequest).not.toHaveBeenCalled()
  })

  test('and a card with no requested item is not shown', async () => {
    const holdings: Holdings = { held: ['B', 'C'] }
    const descriptors = {
      one: { attributes: 1, answeredBy: ['B', 'C'] },
      two: { attributes: 1, answeredBy: ['B'], lacking: { two: ['B'] } },
    }
    const lookup = exchangeLookup(descriptors, () => holdings)
    const request = await mountRequest({ lookup, holdings, format: 'presentationExchange' })

    await request.choose('B', 'C')

    expect(request.cards().filter((card) => !card.displayItems.length)).toEqual([])
    expect(request.model().isShareBlocked).toBe(true)
  })

  test('and Share is offered once a credential that answers them all arrives', async () => {
    const request = await mountDescriptor(['B', 'A', 'C'], neitherAnswersBoth)
    expect(request.model().isShareBlocked).toBe(true)

    request.holdings.held = ['A', 'B', 'C']
    await request.reload()

    expect(request.listed()).toEqual(on('C'))
    expect(request.model().isShareBlocked).toBe(false)
    expect((await request.share())?.presentationExchange.credentials.d).toEqual(record('C'))
  })
})

describe('a presentation exchange request with a descriptor that asks for no readable field', () => {
  const descriptors = {
    named: { attributes: 1, answeredBy: ['A'] },
    unnamed: { answeredBy: ['B'] },
  }

  const mountExchange = async (answeredBy: string[]) => {
    const holdings: Holdings = { held: ['A', 'B'] }
    const lookup = exchangeLookup({ ...descriptors, unnamed: { answeredBy } }, () => holdings)
    return mountRequest({ lookup, holdings, format: 'presentationExchange' })
  }

  test('sends the record of a card for it', async () => {
    const request = await mountExchange(['B', 'A'])

    expect(request.model().isShareBlocked).toBe(false)
    expect((await request.share())?.presentationExchange.credentials.unnamed).toEqual([
      { claimFormat: 'jwt_vc', credentialRecord: { id: 'A' } },
    ])
  })

  test('cannot be shared when no card holds a record for it', async () => {
    const request = await mountExchange(['B'])

    expect(request.model().isShareBlocked).toBe(true)
    expect(await request.share()).toBeUndefined()
    expect(request.services.acceptRequest).not.toHaveBeenCalled()
    expect(request.callbacks.onFailed.mock.calls).toEqual([
      [{ operation: 'share', error: expect.objectContaining({ code: 1027 }) }],
    ])
  })
})
