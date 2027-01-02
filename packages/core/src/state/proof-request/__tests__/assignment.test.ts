import { CredentialDataForProof, ProofCredentialItems } from '../../../types/proof-items'
import { DescriptorMetadata } from '../../../utils/anonCredsProofRequestMapper'
import { processProofAttributes, processProofPredicates } from '../../../utils/helpers'
import { assignCredentials, getAssignedCard, getAssignedRecords } from '../rules'

type Match = { credentialId: string; revoked?: boolean; timestamp?: number }

const match = (credentialId: string, rest: Omit<Match, 'credentialId'> = {}): Match => ({ credentialId, ...rest })

const matchesFor = (items: Record<string, (string | Match)[]>) =>
  Object.fromEntries(
    Object.entries(items).map(([key, matches]) => [
      key,
      matches.map((entry) => (typeof entry === 'string' ? match(entry) : entry)),
    ])
  )

const card = (credId: string, altCredentials: string[], rest: Partial<ProofCredentialItems> = {}) =>
  ({ credId, credName: credId, altCredentials, ...rest }) as ProofCredentialItems

// Only each card's first alternative is read for the default list.
const defaults = (...ids: string[]) => ids.map((id) => card(id, [id]))

const records = (items: Record<string, string[]>) =>
  Object.fromEntries(
    Object.entries(items).map(([id, ids]) => [id, ids.map((recordId) => ({ record: { id: recordId } }))])
  ) as unknown as DescriptorMetadata

type Data = {
  groupedProof?: ProofCredentialItems[]
  attributes?: Record<string, (string | Match)[]>
  predicates?: Record<string, (string | Match)[]>
  descriptorMetadata?: DescriptorMetadata
}

// The lookup makes a card for each match. One with no alternative adds nothing to the default list.
const requestOf = ({ groupedProof = [], attributes = {}, predicates = {}, descriptorMetadata }: Data) => {
  const retrievedCredentials = { attributes: matchesFor(attributes), predicates: matchesFor(predicates) }
  const matched = Object.values(retrievedCredentials).flatMap((items) => Object.values(items).flat())
  const others = [...new Set(matched.map(({ credentialId }) => credentialId))].filter(
    (id) => !groupedProof.some((item) => item.credId === id)
  )

  return {
    groupedProof: [...groupedProof, ...others.map((id) => card(id, []))],
    retrievedCredentials,
    fullCredentials: [],
    descriptorMetadata,
  } as unknown as CredentialDataForProof
}

const itemsOf = (data: Data, choices: Record<string, string> = {}) =>
  Object.fromEntries(assignCredentials(requestOf(data), choices).byItem)

describe('the credential each requested item is sent from', () => {
  test.each<{ name: string; data: Data; choices?: Record<string, string>; expected: object }>([
    {
      name: 'the first of its matches that the default list holds',
      data: { groupedProof: defaults('A', 'C'), attributes: { a: ['B', 'C', 'A'] } },
      expected: { 'attributes:a': 'C' },
    },
    {
      name: 'its own first match when the default list holds none',
      data: { groupedProof: defaults('A'), attributes: { a: ['A'], b: ['B', 'C'] } },
      expected: { 'attributes:a': 'A', 'attributes:b': 'B' },
    },
    {
      name: 'a non-revoked match before a revoked one, when the default list holds none',
      data: { attributes: { a: [match('A', { revoked: true }), match('B')] } },
      expected: { 'attributes:a': 'B' },
    },
    {
      name: 'the newest match, when the default list holds none',
      data: { attributes: { a: [match('A', { timestamp: 1 }), match('B', { timestamp: 2 })] } },
      expected: { 'attributes:a': 'B' },
    },
    {
      name: 'none with no match',
      data: { attributes: { a: [] } },
      expected: { 'attributes:a': undefined },
    },
    {
      name: 'its own, for an attribute and a predicate that share a key',
      data: { attributes: { k: ['A'] }, predicates: { k: ['B'] } },
      expected: { 'attributes:k': 'A', 'predicates:k': 'B' },
    },
    {
      name: 'the chosen one, and no other item moves with it',
      data: { groupedProof: defaults('A'), attributes: { a: ['A', 'B'], b: ['A', 'B'] } },
      choices: { 'attributes:a': 'B' },
      expected: { 'attributes:a': 'B', 'attributes:b': 'A' },
    },
    {
      name: 'its default while the chosen one does not match it',
      data: { groupedProof: defaults('A'), attributes: { a: ['A', 'B'] } },
      choices: { 'attributes:a': 'C' },
      expected: { 'attributes:a': 'A' },
    },
  ])('is $name', ({ data, choices, expected }) => {
    expect(itemsOf(data, choices)).toEqual(expected)
  })

  const descriptor: Data = {
    groupedProof: defaults('B', 'A'),
    attributes: { d: ['A', 'B', 'C'] },
    predicates: { d_0: ['A', 'B'] },
    descriptorMetadata: records({ d: ['B', 'A', 'C'] }),
  }
  const both = (id: string) => ({ 'attributes:d': id, 'predicates:d_0': id })

  test.each<{ name: string; data: Data; choices?: Record<string, string>; items: object; record: string | undefined }>([
    {
      name: 'its first record that the default list holds, in the order of the records',
      data: descriptor,
      items: both('B'),
      record: 'B',
    },
    {
      name: 'the first in the order of the records, not in the order of the default list',
      data: { ...descriptor, groupedProof: defaults('A', 'B') },
      items: both('B'),
      record: 'B',
    },
    {
      name: 'a non-revoked match before a revoked one, when the default list holds none',
      data: {
        ...descriptor,
        groupedProof: [],
        attributes: { d: [match('A', { revoked: true }), match('B')] },
        predicates: { d_0: [match('A', { revoked: true }), match('B')] },
        descriptorMetadata: records({ d: ['A', 'B'] }),
      },
      items: both('B'),
      record: 'B',
    },
    {
      name: 'its first match of every item when the default list holds none',
      data: { ...descriptor, groupedProof: [], attributes: { d: ['C', 'A'] } },
      items: both('A'),
      record: 'A',
    },
    {
      name: 'a chosen credential that matches every item',
      data: descriptor,
      choices: { 'predicates:d_0': 'A' },
      items: both('A'),
      record: 'A',
    },
    {
      name: 'not a chosen credential that matches only some items',
      data: descriptor,
      choices: { 'attributes:d': 'C' },
      items: both('B'),
      record: 'B',
    },
    {
      name: 'a default that matches every item, before another record that does',
      data: { ...descriptor, attributes: { d: ['C', 'A', 'B'] }, predicates: { d_0: ['C', 'A'] } },
      items: both('A'),
      record: 'A',
    },
    {
      name: 'a record that matches every item, when no default does',
      data: { ...descriptor, groupedProof: defaults('B'), predicates: { d_0: ['C'] } },
      items: both('C'),
      record: 'C',
    },
    {
      name: 'the default record while none matches every item',
      data: { ...descriptor, attributes: { d: ['B', 'C'] }, predicates: { d_0: ['A'] } },
      items: { 'attributes:d': 'B', 'predicates:d_0': 'A' },
      record: 'B',
    },
  ])('goes to one record for a descriptor: $name', ({ data, choices = {}, items, record }) => {
    const { units, byItem } = assignCredentials(requestOf(data), choices)

    expect(Object.fromEntries(byItem)).toEqual(items)
    expect(getAssignedRecords(data.descriptorMetadata, units)?.d.map((entry) => entry.record.id)).toEqual([record])
  })

  test('is kept for each descriptor when ids hold underscores', () => {
    const data: Data = {
      attributes: { id: ['A'], id_card: ['B'], id_card_0: ['C'] },
      predicates: { id_0: ['A'], id_card_0: ['B'], id_card_0_0: ['C'] },
      descriptorMetadata: records({ id: ['A'], id_card: ['B'], id_card_0: ['C'] }),
    }

    const { units } = assignCredentials(requestOf(data), {})

    expect(units.map(({ descriptorId, itemIds, recordId }) => ({ descriptorId, itemIds, recordId }))).toEqual([
      { descriptorId: 'id', itemIds: ['attributes:id', 'predicates:id_0'], recordId: 'A' },
      { descriptorId: 'id_card', itemIds: ['attributes:id_card', 'predicates:id_card_0'], recordId: 'B' },
      { descriptorId: 'id_card_0', itemIds: ['attributes:id_card_0', 'predicates:id_card_0_0'], recordId: 'C' },
    ])
  })

  test('leaves the records of a descriptor with no requested item', () => {
    const descriptorMetadata = records({ d: ['A'], other: ['B', 'A'] })
    const { units } = assignCredentials(requestOf({ attributes: { d: ['A'] }, descriptorMetadata }), {})

    expect(getAssignedRecords(descriptorMetadata, units)?.other).toBe(descriptorMetadata.other)
  })
})

describe('the ids for cards and checks', () => {
  const data: Data = {
    groupedProof: [card('A', ['A']), card('B', ['A']), card('Passport', ['Passport'])],
    attributes: { a: ['A', 'B'], passport: [] },
  }

  test('include a card for items nothing answers, and no default that no item goes to', () => {
    const { shownIds } = assignCredentials(requestOf({ ...data, groupedProof: defaults('A', 'B', 'Passport') }), {
      'attributes:a': 'B',
    })

    expect(shownIds).toEqual(['B', 'Passport'])
  })

  test('drop a default that a choice has replaced, for checks', () => {
    const { checkedIds } = assignCredentials(requestOf(data), { 'attributes:a': 'B' })

    expect(checkedIds).toEqual(['B', 'Passport'])
  })

  test('keep a default that no item goes to, for checks', () => {
    const { checkedIds } = assignCredentials(requestOf({ ...data, groupedProof: defaults('A', 'B') }), {})

    expect(checkedIds).toEqual(['A', 'B'])
  })
})

describe('a card', () => {
  const field = (name: string) => ({ name }) as never
  const listing = card('A', ['A'], {
    attributes: [field('a'), field('b')],
    predicates: [field('c')],
  })
  const data: Data = { attributes: { a: ['A'], b: ['B', 'A'] }, predicates: { c: ['A', 'C'] } }
  const assignment = assignCredentials(requestOf({ ...data, groupedProof: defaults('A', 'B') }), {
    'attributes:b': 'B',
  })

  test('lists its own items, and every credential that can answer one of them', () => {
    const assigned = getAssignedCard({ ...listing, attributeKeys: ['a', 'b'], predicateKeys: ['c'] }, assignment)

    expect(assigned).toMatchObject({
      attributes: [{ name: 'a' }],
      attributeKeys: ['a'],
      predicates: [{ name: 'c' }],
      predicateKeys: ['c'],
      altCredentials: ['A', 'C'],
    })
  })

  test('offers only its own credential when no record matches every item of a descriptor', () => {
    const data: Data = {
      groupedProof: defaults('B'),
      attributes: { d: ['B', 'C'] },
      predicates: { d_0: ['A'] },
      descriptorMetadata: records({ d: ['B', 'A', 'C'] }),
    }
    const assignment = assignCredentials(requestOf(data), {})

    expect(['A', 'B'].map((id) => getAssignedCard(card(id, ['X']), assignment).altCredentials)).toEqual([['A'], ['B']])
  })

  test('lists everything when it has no request keys', () => {
    const assigned = getAssignedCard(listing, assignment)

    expect(assigned.attributes).toBe(listing.attributes)
    expect(assigned.predicates).toBe(listing.predicates)
  })
})

describe('the lookup', () => {
  const request = {
    requested_attributes: {
      held: { names: ['x', 'y'], restrictions: [] },
      absent: { names: ['z'], restrictions: [] },
      lost: { names: ['w'], restrictions: [] },
    },
    requested_predicates: {
      age: { name: 'age', p_type: '>=', p_value: 1, restrictions: [] },
      gone: { name: 'gone', p_type: '>=', p_value: 1, restrictions: [] },
      more: { name: 'more', p_type: '>=', p_value: 1, restrictions: [] },
    },
  } as never
  const held = { credentialId: 'A', credentialInfo: { attributes: { x: '1', y: '2', age: '3' } } }
  const retrieved = {
    attributes: { held: [held], absent: [], lost: [] },
    predicates: { age: [held], gone: [], more: [] },
  } as never

  test('records the request key of each field, matched or not', async () => {
    const attributes = await processProofAttributes(((key: string) => key) as never, request, retrieved, [])
    const predicates = await processProofPredicates(request, retrieved, [])

    expect(Object.values(attributes).map((entry) => entry.attributeKeys)).toEqual([
      ['held', 'held'],
      ['absent', 'lost'],
    ])
    expect(Object.values(predicates).map((entry) => entry.predicateKeys)).toEqual([['age'], ['gone', 'more']])
  })
})
