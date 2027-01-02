import { getCredentialsForAnonCredsProofRequest } from '@credo-ts/anoncreds'
import { useAgent } from '@bifold/react-hooks'
import { act, renderHook } from '@testing-library/react-native'

import { useServices } from '../../../container-api'
import { useFindCredentialsForProof } from '../../../hooks/proofs'
import { MockLogger } from '../../../testing/MockLogger'
import { ProofCredentialItems } from '../../../types/proof-items'
import { proofRecord } from '../__fixtures__/proofRequest'
import { anoncredsLookup, credentialRecord, mountRequest, Request, settle } from '../__fixtures__/requestHarness'
import type { KeyedCredentialData, ProofRequestServices } from '../useProofRequestViewModel'

jest.mock('../../../container-api', () => ({
  ...jest.requireActual('../../../container-api'),
  useServices: jest.fn(),
}))

jest.mock('@credo-ts/anoncreds', () => ({
  ...jest.requireActual('@credo-ts/anoncreds'),
  getCredentialsForAnonCredsProofRequest: jest.fn(),
  getAnonCredsTagsFromRecord: () => ({ anonCredsSchemaId: 'schema', anonCredsCredentialDefinitionId: 'definition' }),
}))

beforeEach(() => jest.mocked(useServices).mockReturnValue([new MockLogger()] as never))

/** The service the screens pass in, over a fake agent. */
const bifoldLookup = (agent: unknown, groupByReferent = false) => {
  jest.mocked(useAgent).mockReturnValue({ agent } as never)
  jest.mocked(useServices).mockReturnValue([groupByReferent] as never)
  const { result } = renderHook(() => useFindCredentialsForProof())
  jest.mocked(useServices).mockReturnValue([new MockLogger()] as never)

  return result.current
}

const match = (credentialId: string, names: string[]) => ({
  credentialId,
  revealed: true,
  credentialInfo: { credentialId, attributes: Object.fromEntries(names.map((name) => [name, '9'])) },
})

type Answers = Record<string, string[]>

const matchesFor = (answers: Answers, names: string[]) =>
  Object.fromEntries(Object.entries(answers).map(([key, ids]) => [key, ids.map((id) => match(id, names))]))

const passport = [{ schema_name: 'Passport' }]
const predicate = (name: string, restrictions: object[] = []) => ({ name, p_type: '>=', p_value: 1, restrictions })

const anoncredsAgent = (withMissing: boolean) => {
  const request = {
    requested_attributes: {
      colour: { name: 'colour', restrictions: [] },
      size: { names: ['width', 'height'], restrictions: [] },
      ...(withMissing ? { number: { names: ['number', 'expiry'], restrictions: passport } } : {}),
    },
    requested_predicates: {
      age: predicate('age'),
      ...(withMissing ? { years: predicate('years', passport) } : {}),
    },
  }
  const names = ['colour', 'width', 'height', 'age']
  const attributes = { colour: ['A', 'B'], size: ['A'], ...(withMissing ? { number: [] } : {}) }
  const predicates = { age: ['A'], ...(withMissing ? { years: [] } : {}) }

  return {
    modules: {
      didcomm: {
        proofs: {
          getFormatData: async () => ({ request: { anoncreds: request } }),
          getCredentialsForRequest: async () => ({
            proofFormats: {
              anoncreds: {
                attributes: matchesFor(attributes, names),
                predicates: matchesFor(predicates, names),
              },
            },
          }),
        },
      },
    },
  }
}

const field = (path: string, isPredicate = false) => ({
  path: [`$.credentialSubject.${path}`],
  ...(isPredicate ? { predicate: 'required', filter: { type: 'number', minimum: 1 } } : {}),
})

const exchangeAgent = (withMissing: boolean) => {
  const descriptors = [
    { id: 'paint', fields: [field('colour'), field('age', true)], held: ['A'] },
    { id: 'frame', fields: [field('width'), field('height')], held: ['B'] },
    ...(withMissing ? [{ id: 'passport', fields: [field('number'), field('years', true)], held: [] }] : []),
  ]
  const answers: Answers = Object.fromEntries(
    descriptors.flatMap(({ id, held }) => [
      [id, held],
      [`${id}_0`, held],
    ])
  )
  const names = ['colour', 'age', 'width', 'height']
  jest.mocked(getCredentialsForAnonCredsProofRequest).mockImplementation(async (_, request) => {
    const only = (items: object) =>
      matchesFor(Object.fromEntries(Object.keys(items).map((key) => [key, answers[key]])), names)

    return {
      attributes: only(request.requested_attributes),
      predicates: only(request.requested_predicates),
    } as never
  })

  const submissionEntry = descriptors.map(({ id, held }) => ({
    inputDescriptorId: id,
    verifiableCredentials: held.map((heldId) => ({ claimFormat: 'ldp_vc', credentialRecord: { id: heldId } })),
  }))
  const presentationDefinition = {
    id: 'definition',
    input_descriptors: descriptors.map(({ id, fields }) => ({ id, constraints: { fields } })),
  }

  return {
    context: {},
    modules: {
      didcomm: {
        proofs: {
          getFormatData: async () => ({
            request: { presentationExchange: { presentation_definition: presentationDefinition } },
          }),
          getCredentialsForRequest: async () => ({
            proofFormats: { presentationExchange: { requirements: [{ submissionEntry }] } },
          }),
        },
      },
    },
  }
}

const pairs = (fields: { name?: string | null }[] | undefined, keys: string[] | undefined) =>
  fields?.map((item, index) => `${keys?.[index]}: ${item.name}`)

/** Each card as its id and `key: name` for every item on it. */
const keyedFields = (data: KeyedCredentialData | undefined) =>
  data!.groupedProof.map((card: ProofCredentialItems) => [
    card.credId,
    ...(pairs(card.attributes, card.attributeKeys) ?? []),
    ...(pairs(card.predicates, card.predicateKeys) ?? []),
  ])

describe("a lookup gives the request's key for each item on a card", () => {
  const records = ['A', 'B'].map((id) => credentialRecord(id, false))
  const heldCards = [
    ['A', 'colour: colour', 'size: width', 'size: height', 'age: age'],
    ['B', 'colour: colour'],
  ]

  test.each([
    { groupByReferent: false, missing: [['Passport', 'number: number', 'number: expiry', 'years: years']] },
    {
      groupByReferent: true,
      missing: [
        ['Passport', 'number: number', 'number: expiry'],
        ['Passport', 'years: years'],
      ],
    },
  ])('for an AnonCreds request, grouped by referent: $groupByReferent', async ({ groupByReferent, missing }) => {
    const data = await bifoldLookup(anoncredsAgent(true), groupByReferent)(proofRecord(), records)

    expect(keyedFields(data)).toEqual(expect.arrayContaining([...heldCards, ...missing]))
    expect(keyedFields(data)).toHaveLength(heldCards.length + missing.length)
  })

  test.each([
    { groupByReferent: false, missing: [['Credential', 'passport: number', 'passport_0: years']] },
    {
      groupByReferent: true,
      missing: [
        ['Credential', 'passport: number'],
        ['Credential', 'passport_0: years'],
      ],
    },
  ])(
    'for a presentation exchange request, grouped by referent: $groupByReferent',
    async ({ groupByReferent, missing }) => {
      const data = await bifoldLookup(exchangeAgent(true), groupByReferent)(proofRecord(), records)
      const expected = [['A', 'paint: colour', 'paint_0: age'], ['B', 'frame: width', 'frame: height'], ...missing]

      expect(keyedFields(data)).toEqual(expect.arrayContaining(expected))
      expect(keyedFields(data)).toHaveLength(expected.length)
    }
  )

  test.each([
    { format: 'anoncreds' as const, agent: anoncredsAgent },
    { format: 'presentationExchange' as const, agent: exchangeAgent },
  ])('and Share is offered for a request the wallet can answer: $format', async ({ format, agent }) => {
    const lookup = bifoldLookup(agent(false))
    const harness = await mountRequest({ lookup, holdings: { held: ['A', 'B'] }, format })

    expect(harness.model().isShareBlocked).toBe(false)
    expect(await harness.share()).toHaveProperty(format)
  })
})

describe("Share isn't offered without the keys", () => {
  const request: Request = {
    attributes: { colour: { answeredBy: ['A', 'B'] }, size: { answeredBy: ['C'], names: 2 } },
    predicates: { age: { answeredBy: ['D'] }, years: { answeredBy: ['D'] } },
  }
  const held = ['A', 'B', 'C', 'D']

  const mountWith = async (change: (card: ProofCredentialItems) => void, cardId: string) => {
    const base = anoncredsLookup(request, () => ({ held }))
    const lookup: typeof base = async (proof, records) => {
      const data = await base(proof, records)
      change(data!.groupedProof.find((card) => card.credId === cardId)!)
      return data
    }

    return mountRequest({ lookup, holdings: { held } })
  }

  const changes = [
    {
      name: 'a card has no attribute keys',
      cardId: 'C',
      change: (card: ProofCredentialItems) => delete card.attributeKeys,
    },
    {
      name: 'a card has no predicate keys',
      cardId: 'D',
      change: (card: ProofCredentialItems) => delete card.predicateKeys,
    },
    {
      name: 'a card has too few attribute keys',
      cardId: 'C',
      change: (card: ProofCredentialItems) => card.attributeKeys!.pop(),
    },
    {
      name: 'a card has too few predicate keys',
      cardId: 'D',
      change: (card: ProofCredentialItems) => card.predicateKeys!.pop(),
    },
    {
      name: 'a card for another choice has no keys',
      cardId: 'B',
      change: (card: ProofCredentialItems) => delete card.attributeKeys,
    },
  ]

  const response = { proofId: 'proof-id', connectionId: 'connection-id', contactName: 'Library Desk' }

  test('the same request is offered when every key is there', async () => {
    const harness = await mountWith(() => undefined, 'A')

    expect(harness.model().isShareBlocked).toBe(false)
  })

  test.each(changes)('when $name', async ({ cardId, change }) => {
    const harness = await mountWith(change, cardId)

    expect(harness.model().isShareBlocked).toBe(true)
    expect(harness.model().shareBlockedMessage).toContain('ProofRequest.CredentialIsMissing')
  })

  test.each(changes)('and the request can be declined when $name', async ({ cardId, change }) => {
    const harness = await mountWith(change, cardId)

    await act(async () => harness.model().handleConfirmDecline())
    await settle()

    expect(harness.services.declineRequest.mock.calls).toEqual([['proof-id']])
    expect(harness.services.sendProblemReport.mock.calls).toEqual([['proof-id', 'ProofRequest.Declined']])
    expect(harness.callbacks.onDeclined.mock.calls).toEqual([[response]])
    expect(harness.services.acceptRequest).not.toHaveBeenCalled()
  })

  test.each(changes)('and the request can be cancelled when $name', async ({ cardId, change }) => {
    const harness = await mountWith(change, cardId)

    await act(async () => harness.model().handleCancel())
    await settle()

    expect(harness.services.declineRequest.mock.calls).toEqual([['proof-id']])
    expect(harness.services.sendProblemReport.mock.calls).toEqual([['proof-id', 'ProofRequest.Declined']])
    expect(harness.callbacks.onCancelled.mock.calls).toEqual([[response]])
    expect(harness.services.acceptRequest).not.toHaveBeenCalled()
  })
})

type Card = NonNullable<Awaited<ReturnType<ProofRequestServices['getCredentialsForRequest']>>>['groupedProof'][number]

// Checked by `yarn typecheck`, which fails on an expected error that doesn't happen.
test("the lookup's type asks for the key of each kind a card has", () => {
  const named = { credId: 'A', credName: 'A' }
  const attributes = { attributes: [], attributeKeys: [] }
  const predicates = { predicates: [], predicateKeys: [] }

  const accepted: Card[] = [
    { ...named, ...attributes },
    { ...named, ...predicates },
    { ...named, ...attributes, ...predicates },
  ]
  const refused: Card[] = [
    // @ts-expect-error attributes without their keys
    { ...named, attributes: [] },
    // @ts-expect-error predicates without their keys
    { ...named, predicates: [] },
    // @ts-expect-error one kind's keys don't stand for the other's
    { ...named, ...attributes, predicates: [] },
    // @ts-expect-error one kind's keys don't stand for the other's
    { ...named, ...predicates, attributes: [] },
  ]

  expect([accepted.length, refused.length]).toEqual([3, 4])
})
