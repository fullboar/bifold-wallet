import { Attribute, DefaultOCABundleResolver, Predicate } from '@bifold/oca/build/legacy'
import {
  AnonCredsCredentialsForProofRequest,
  AnonCredsRequestedAttributeMatch,
  AnonCredsRequestedPredicateMatch,
} from '@credo-ts/anoncreds'
import {
  CredentialRecordBinding,
  DidCommCredentialExchangeRecord,
  DidCommCredentialRole,
  DidCommCredentialState,
  DidCommProofState,
  DidCommRevocationNotification,
} from '@credo-ts/didcomm'
import lodash from 'lodash'

import { anonCredsCredentialsForProofRequest } from '../../../../__tests__/screens/fixtures/w3c-proof-request'
import { ProofCredentialItems } from '../../../types/proof-items'
import {
  arePredicatesSatisfied,
  getActiveCredentials,
  getChosenCredentialIds,
  getChosenMatches,
  getCredentialFields,
  getCredentialsByOwnership,
  getShareBlockers,
  hasFlaggedAttribute,
  hasMatchForEveryItem,
  hasRevocationOffense,
  isShareBlocked,
} from '../rules'

const schemaId = 'Issuer111111111111111:2:contact:1.0'
const credDefId = 'Issuer111111111111111:3:CL:1:contact'

// The W3C fixture's record id and the id of a second record.
const w3cId = '8eba4449-8a85-4954-b11c-e0590f39cbdb'
const otherW3cId = '8eba4449-8a85-4954-b11c-e0590f39cbdc'
const didIndySchemaId = 'did:indy:bcovrin:test:TfuPA6whW681GfU6fj1e3k/anoncreds/v0/SCHEMA/Identity/1.0.0'
const didIndyCredDefId = 'did:indy:bcovrin:test:TfuPA6whW681GfU6fj1e3k/anoncreds/v0/CLAIM_DEF/462230/latest'

const noBlockers = {
  hasCredentialError: false,
  hasSatisfiedPredicateError: false,
  hasRevokedOffense: false,
  hasProofStateReceivedError: false,
}

const item = (credId: string, rest: Partial<ProofCredentialItems> = {}): ProofCredentialItems => ({
  credId,
  credName: 'Card',
  ...rest,
})

const match = (credentialId: string, attributes: Record<string, string | number> = {}) =>
  ({
    credentialId,
    revealed: true,
    credentialInfo: { credentialId, attributes },
  }) as unknown as AnonCredsRequestedAttributeMatch

const retrievedWith = (
  attributes: AnonCredsCredentialsForProofRequest['attributes'] = {},
  predicates: AnonCredsCredentialsForProofRequest['predicates'] = {}
): AnonCredsCredentialsForProofRequest => ({ attributes, predicates })

const anoncreds = (credentialRecordId: string): CredentialRecordBinding => ({
  credentialRecordType: 'anoncreds',
  credentialRecordId,
})

const w3c = (credentialRecordId: string): CredentialRecordBinding => ({
  credentialRecordType: 'w3c',
  credentialRecordId,
})

type WalletRecordOptions = {
  bindings?: CredentialRecordBinding[]
  metadata?: { schemaId?: string; credentialDefinitionId?: string }
  revokedAt?: string
}

const walletRecord = ({ bindings = [], metadata, revokedAt }: WalletRecordOptions = {}) => {
  const record = new DidCommCredentialExchangeRecord({
    role: DidCommCredentialRole.Holder,
    threadId: 'thread',
    state: DidCommCredentialState.Done,
    protocolVersion: 'v1',
    credentials: bindings,
  })
  if (metadata) {
    record.metadata.add('_anoncreds/credential', metadata)
  }
  if (revokedAt) {
    record.revocationNotification = new DidCommRevocationNotification('revoked', new Date(revokedAt))
  }
  return record
}

const attribute = (credentialId: string, nonRevoked?: { to?: number; from?: number }) =>
  new Attribute({ name: 'email', value: 'a@example.com', credentialId, nonRevoked })

const predicate = (credentialId: string, pType: string, pValue: number, nonRevoked?: { to?: number; from?: number }) =>
  new Predicate({ name: 'age', pType, pValue, credentialId, nonRevoked })

describe('getChosenCredentialIds', () => {
  test.each([
    {
      name: 'takes the first alternative of each item in grouped order',
      items: [item('c', { altCredentials: ['c', 'd'] }), item('a', { altCredentials: ['a', 'b'] })],
      selected: [],
      expected: ['c', 'a'],
    },
    {
      name: 'lists a shared first alternative once',
      items: [item('a', { altCredentials: ['a'] }), item('b', { altCredentials: ['a', 'b'] })],
      selected: [],
      expected: ['a'],
    },
    {
      name: 'takes the first alternative, not the item id',
      items: [item('b', { altCredentials: ['a', 'b'] })],
      selected: [],
      expected: ['a'],
    },
    {
      name: 'skips items with no alternative to take',
      items: [
        item('a'),
        item('b', { altCredentials: [] }),
        item('c', { altCredentials: [''] }),
        item('d', { altCredentials: ['d'] }),
      ],
      selected: [],
      expected: ['d'],
    },
    {
      name: 'takes the name of a credential that is not held',
      items: [item('Passport', { altCredentials: ['Passport'] })],
      selected: [],
      expected: ['Passport'],
    },
    { name: 'is empty with no items', items: [], selected: [], expected: [] },
    {
      name: 'returns a selection as it is, even ids that match no item',
      items: [item('a', { altCredentials: ['a', 'b'] })],
      selected: ['z', 'b'],
      expected: ['z', 'b'],
    },
  ])('$name', ({ items, selected, expected }) => {
    expect(getChosenCredentialIds(items, selected)).toEqual(expected)
  })
})

describe('getChosenMatches', () => {
  const retrieved = retrievedWith(
    { name: [match('a'), match('b'), match('c')], other: [match('b')] },
    { age: [match('c'), match('a')] }
  )

  test.each([
    { name: 'keeps nothing retrieved as undefined', input: undefined, ids: ['a'], expected: undefined },
    {
      name: 'keeps the chosen matches in their order, and every referent',
      input: retrieved,
      ids: ['c', 'a'],
      expected: {
        attributes: { name: [match('a'), match('c')], other: [] },
        predicates: { age: [match('c'), match('a')] },
      },
    },
    {
      name: 'keeps empty maps empty',
      input: retrievedWith(),
      ids: ['a'],
      expected: { attributes: {}, predicates: {} },
    },
    {
      name: 'handles presentation exchange referents',
      input: retrievedWith({ email: [match(w3cId), match(otherW3cId)] }, { age_0: [match(w3cId), match(otherW3cId)] }),
      ids: [otherW3cId],
      expected: { attributes: { email: [match(otherW3cId)] }, predicates: { age_0: [match(otherW3cId)] } },
    },
  ])('$name', ({ input, ids, expected }) => {
    expect(getChosenMatches(input, ids)).toEqual(expected)
  })

  test('does not change its input', () => {
    const input = lodash.cloneDeep(retrieved)

    getChosenMatches(input, ['a'])

    expect(input).toEqual({
      attributes: { name: [match('a'), match('b'), match('c')], other: [match('b')] },
      predicates: { age: [match('c'), match('a')] },
    })
  })
})

describe('getActiveCredentials', () => {
  const a = item('a')
  const b = item('b')
  const c = item('c')
  const secondA = item('a', { credName: 'Second card' })

  test.each([
    { name: 'follows the grouped order', items: [c, a, b], ids: ['b', 'c'], expected: [c, b] },
    { name: 'ignores an unknown id', items: [a, b], ids: ['z', 'a'], expected: [a] },
    { name: 'is empty with no ids', items: [a, b], ids: [], expected: [] },
    { name: 'keeps both items that share an id', items: [a, secondA], ids: ['a'], expected: [a, secondA] },
  ])('$name', ({ items, ids, expected }) => {
    const active = getActiveCredentials(items, ids)

    expect(active).toHaveLength(expected.length)
    active.forEach((activeItem, index) => expect(activeItem).toBe(expected[index]))
  })
})

describe('getCredentialsByOwnership', () => {
  const exchangeRecord = walletRecord()

  test.each([
    { schemaHeld: true, credDefHeld: true, record: true, list: 'user' },
    { schemaHeld: true, credDefHeld: true, record: false, list: 'user' },
    { schemaHeld: true, credDefHeld: false, record: true, list: 'user' },
    { schemaHeld: true, credDefHeld: false, record: false, list: 'user' },
    { schemaHeld: false, credDefHeld: true, record: true, list: 'user' },
    { schemaHeld: false, credDefHeld: true, record: false, list: 'user' },
    { schemaHeld: false, credDefHeld: false, record: true, list: 'user' },
    { schemaHeld: false, credDefHeld: false, record: false, list: 'missing' },
  ])(
    'schema held $schemaHeld, definition held $credDefHeld, exchange record $record: $list',
    ({ schemaHeld, credDefHeld, record, list }) => {
      const requested = item('a', { schemaId, credDefId, credExchangeRecord: record ? exchangeRecord : undefined })
      const wallet = walletRecord({
        metadata: {
          schemaId: schemaHeld ? schemaId : 'another-schema',
          credentialDefinitionId: credDefHeld ? credDefId : 'another-definition',
        },
      })

      expect(getCredentialsByOwnership([requested], [wallet])).toEqual({
        userCredentials: list === 'user' ? [requested] : [],
        missingCredentials: list === 'missing' ? [requested] : [],
      })
    }
  )

  const bare = item('bare')
  const bareWithRecord = item('bare', { credExchangeRecord: exchangeRecord })
  const requested = item('a', { schemaId, credDefId })
  const w3cItem = item(w3cId, { schemaId: didIndySchemaId, credDefId: didIndyCredDefId })
  const w3cItemWithRecord = { ...w3cItem, credExchangeRecord: walletRecord({ bindings: [w3c(w3cId)] }) }

  test.each([
    { name: 'no ids and no record is missing', items: [bare], wallet: [], user: [], missing: [bare] },
    { name: 'no ids but a record is held', items: [bareWithRecord], wallet: [], user: [bareWithRecord], missing: [] },
    {
      name: 'ids can be matched by a wallet credential that was not chosen',
      items: [requested],
      wallet: [walletRecord({ bindings: [anoncreds('z')], metadata: { schemaId } })],
      user: [requested],
      missing: [],
    },
    {
      name: 'a wallet record with no AnonCreds metadata adds nothing',
      items: [requested],
      wallet: [walletRecord({ bindings: [anoncreds('a')] })],
      user: [],
      missing: [requested],
    },
    {
      name: 'an item with no id matches a stored empty id',
      items: [bare],
      wallet: [walletRecord({ metadata: { schemaId: '' } })],
      user: [bare],
      missing: [],
    },
    {
      name: 'order is kept in both lists',
      items: [item('z'), requested, item('b'), bareWithRecord],
      wallet: [walletRecord({ metadata: { credentialDefinitionId: credDefId } })],
      user: [requested, bareWithRecord],
      missing: [item('z'), item('b')],
    },
    {
      name: 'a presentation exchange item with an exchange record is held',
      items: [w3cItemWithRecord],
      wallet: [w3cItemWithRecord.credExchangeRecord],
      user: [w3cItemWithRecord],
      missing: [],
    },
    {
      name: 'a presentation exchange item without an exchange record is missing',
      items: [w3cItem],
      wallet: [walletRecord({ bindings: [w3c(otherW3cId)] })],
      user: [],
      missing: [w3cItem],
    },
  ])('$name', ({ items, wallet, user, missing }) => {
    expect(getCredentialsByOwnership(items, wallet)).toEqual({ userCredentials: user, missingCredentials: missing })
  })
})

describe('hasRevocationOffense', () => {
  // 1704067200 in seconds.
  const revokedAt = '2024-01-01T00:00:00.000Z'
  const lateTo = { to: 4102444800 }
  const revoked = walletRecord({ bindings: [anoncreds('a')], revokedAt })
  const withInterval = [item('a', { attributes: [attribute('a', lateTo)] })]

  test.each([
    { name: 'to after the revocation', at: revokedAt, interval: { to: 1704067201 }, expected: true },
    { name: 'to equal to the revocation', at: revokedAt, interval: { to: 1704067200 }, expected: false },
    { name: 'to before the revocation', at: revokedAt, interval: { to: 1704067199 }, expected: false },
    { name: 'from after the revocation', at: revokedAt, interval: { from: 1704067201 }, expected: true },
    { name: 'from equal to the revocation', at: revokedAt, interval: { from: 1704067200 }, expected: false },
    { name: 'from before the revocation', at: revokedAt, interval: { from: 1704067199 }, expected: false },
    { name: 'to of 0', at: revokedAt, interval: { to: 0 }, expected: false },
    { name: 'from of 0', at: revokedAt, interval: { from: 0 }, expected: false },
    { name: 'to in the same second', at: '2024-01-01T00:00:00.500Z', interval: { to: 1704067200 }, expected: false },
    { name: 'to in the next second', at: '2024-01-01T00:00:00.500Z', interval: { to: 1704067201 }, expected: true },
    { name: 'no interval', at: revokedAt, interval: undefined, expected: false },
  ])('$name: $expected', ({ at, interval, expected }) => {
    const wallet = walletRecord({ bindings: [anoncreds('a')], revokedAt: at })
    const active = [item('a', { attributes: [attribute('a', interval)] })]

    expect(hasRevocationOffense([wallet], ['a'], active)).toBe(expected)
  })

  test('is false when nothing is revoked', () => {
    const wallet = walletRecord({ bindings: [anoncreds('a')] })

    expect(hasRevocationOffense([wallet], ['a'], withInterval)).toBe(false)
  })

  test('is false for a notification with no date', () => {
    const wallet = walletRecord({ bindings: [anoncreds('a')], revokedAt })
    // Credo fills in today's date, so it has to be cleared by hand.
    wallet.revocationNotification!.revocationDate = undefined as unknown as Date
    expect(wallet.revocationNotification?.revocationDate).toBeUndefined()

    expect(hasRevocationOffense([wallet], ['a'], withInterval)).toBe(false)
  })

  test.each([
    {
      name: 'a revoked alternative that was not chosen',
      wallet: [walletRecord({ bindings: [anoncreds('a')] }), walletRecord({ bindings: [anoncreds('b')], revokedAt })],
      chosen: ['a'],
      active: [
        item('a', { altCredentials: ['a', 'b'], attributes: [attribute('a', lateTo)] }),
        item('b', { attributes: [attribute('b', lateTo)] }),
      ],
      expected: false,
    },
    {
      name: 'a revoked record with no bindings',
      wallet: [walletRecord({ revokedAt })],
      chosen: ['a'],
      active: withInterval,
      expected: false,
    },
    {
      name: 'a match on the second binding of a record',
      wallet: [walletRecord({ bindings: [w3c('w'), anoncreds('a')], revokedAt })],
      chosen: ['a'],
      active: withInterval,
      expected: true,
    },
    {
      name: 'another binding of a chosen record',
      wallet: [walletRecord({ bindings: [anoncreds('a'), w3c('w')], revokedAt })],
      chosen: ['a'],
      active: [item('w', { attributes: [attribute('w', lateTo)] })],
      expected: true,
    },
    {
      name: 'an item with predicates only',
      wallet: [revoked],
      chosen: ['a'],
      active: [item('a', { predicates: [predicate('a', '>=', 19, lateTo)] })],
      expected: true,
    },
    {
      name: 'a presentation exchange item, whose fields have no intervals',
      wallet: [walletRecord({ bindings: [w3c(w3cId)], revokedAt })],
      chosen: [w3cId],
      active: [item(w3cId, { attributes: [attribute(w3cId)], predicates: [predicate(w3cId, '<=', 18)] })],
      expected: false,
    },
    {
      name: 'an interval on another chosen credential',
      wallet: [revoked, walletRecord({ bindings: [anoncreds('b')] })],
      chosen: ['a', 'b'],
      active: [item('a', { attributes: [attribute('a')] }), item('b', { attributes: [attribute('b', lateTo)] })],
      expected: false,
    },
    {
      name: 'an interval on the second attribute of a credential',
      wallet: [revoked],
      chosen: ['a'],
      active: [item('a', { attributes: [attribute('a'), attribute('a', lateTo)] })],
      expected: true,
    },
  ])('$name: $expected', ({ wallet, chosen, active, expected }) => {
    expect(hasRevocationOffense(wallet, chosen, active)).toBe(expected)
  })
})

describe('getCredentialFields', () => {
  test.each([
    { name: 'is empty with nothing retrieved', input: undefined, expected: {} },
    { name: 'is empty with empty maps', input: retrievedWith(), expected: {} },
    {
      name: 'has the attributes',
      input: retrievedWith({ email: [match('a')] }),
      expected: { email: [match('a')] },
    },
    {
      name: 'has the predicates',
      input: retrievedWith({}, { age: [match('a')] }),
      expected: { age: [match('a')] },
    },
    {
      name: 'has both',
      input: retrievedWith({ email: [match('a')] }, { age: [match('b')] }),
      expected: { email: [match('a')], age: [match('b')] },
    },
    {
      name: 'has presentation exchange referents',
      input: retrievedWith({ email: [match(w3cId)] }, { age_0: [match(w3cId)] }),
      expected: { email: [match(w3cId)], age_0: [match(w3cId)] },
    },
  ])('$name', ({ input, expected }) => {
    expect(getCredentialFields(input)).toEqual(expected)
  })
})

describe('hasMatchForEveryItem', () => {
  test.each([
    { name: 'nothing retrieved', input: undefined, expected: false },
    { name: 'nothing requested', input: retrievedWith(), expected: true },
    {
      name: 'everything matched',
      input: retrievedWith({ email: [match('a')] }, { age: [match('a')] }),
      expected: true,
    },
    {
      name: 'an attribute with no match',
      input: retrievedWith({ email: [] }, { age: [match('a')] }),
      expected: false,
    },
    {
      name: 'a predicate with no match',
      input: retrievedWith({ email: [match('a')] }, { age: [] }),
      expected: false,
    },
    {
      name: 'an input descriptor with no match',
      input: retrievedWith({ email: [match(w3cId)], passport: [] }),
      expected: false,
    },
    {
      name: 'an attribute with no match, and a matched predicate under the same key',
      input: retrievedWith({ k: [] }, { k: [match('a')] }),
      expected: false,
    },
    {
      name: 'a predicate with no match, and a matched attribute under the same key',
      input: retrievedWith({ k: [match('a')] }, { k: [] }),
      expected: false,
    },
    {
      name: 'an attribute and a predicate both matched under the same key',
      input: retrievedWith({ k: [match('a')] }, { k: [match('a')] }),
      expected: true,
    },
  ])('$name: $expected', ({ input, expected }) => {
    expect(hasMatchForEveryItem(input)).toBe(expected)
  })
})

describe('arePredicatesSatisfied', () => {
  const adult = item('a', { predicates: [predicate('a', '>=', 19)] })
  const minor = item('b', { predicates: [predicate('b', '>=', 19)] })
  const noPredicates = item('c', { attributes: [attribute('c')] })
  const mixed = item('a', { predicates: [predicate('a', '>=', 19), predicate('a', '<', 21)] })
  const fields = { age: [match('a', { age: '21' }), match('b', { age: '16' })] }
  const numeric = { age_0: [match(w3cId, { age: 16 })] }

  test.each([
    { name: 'no credentials', active: [], values: fields, credId: undefined, expected: true },
    { name: 'no predicates', active: [noPredicates], values: fields, credId: undefined, expected: true },
    { name: 'all satisfied', active: [adult], values: fields, credId: undefined, expected: true },
    { name: 'one of several not satisfied', active: [mixed], values: fields, credId: undefined, expected: false },
    {
      name: 'a later credential not satisfied',
      active: [adult, minor],
      values: fields,
      credId: undefined,
      expected: false,
    },
    {
      name: 'only the named credential, satisfied',
      active: [adult, minor],
      values: fields,
      credId: 'a',
      expected: true,
    },
    {
      name: 'only the named credential, not satisfied',
      active: [adult, minor],
      values: fields,
      credId: 'b',
      expected: false,
    },
    {
      name: 'a named credential with no predicates',
      active: [noPredicates, minor],
      values: fields,
      credId: 'c',
      expected: true,
    },
    {
      name: 'a placeholder predicate with no match',
      active: [item('Card', { predicates: [predicate('Card', '>=', 19)] })],
      values: { age: [] },
      credId: undefined,
      expected: false,
    },
    {
      name: 'a numeric presentation exchange claim that satisfies',
      active: [item(w3cId, { predicates: [predicate(w3cId, '<=', 18)] })],
      values: numeric,
      credId: undefined,
      expected: true,
    },
    {
      name: 'a numeric presentation exchange claim that does not satisfy',
      active: [item(w3cId, { predicates: [predicate(w3cId, '>=', 19)] })],
      values: numeric,
      credId: undefined,
      expected: false,
    },
  ])('$name: $expected', ({ active, values, credId, expected }) => {
    expect(arePredicatesSatisfied(active, values, credId)).toBe(expected)
  })
})

describe('share blockers', () => {
  const clearFacts = {
    hasMatchForEveryItem: true,
    arePredicatesSatisfied: true,
    hasRevocationOffense: false,
    proofState: DidCommProofState.RequestReceived,
  }

  test.each([
    { name: 'all clear', facts: {}, expected: {} },
    { name: 'a missing match', facts: { hasMatchForEveryItem: false }, expected: { hasCredentialError: true } },
    {
      name: 'an unsatisfied predicate',
      facts: { arePredicatesSatisfied: false },
      expected: { hasSatisfiedPredicateError: true },
    },
    { name: 'a revocation offense', facts: { hasRevocationOffense: true }, expected: { hasRevokedOffense: true } },
    { name: 'no proof record', facts: { proofState: undefined }, expected: { hasProofStateReceivedError: true } },
    {
      name: 'all four at once',
      facts: {
        hasMatchForEveryItem: false,
        arePredicatesSatisfied: false,
        hasRevocationOffense: true,
        proofState: undefined,
      },
      expected: {
        hasCredentialError: true,
        hasSatisfiedPredicateError: true,
        hasRevokedOffense: true,
        hasProofStateReceivedError: true,
      },
    },
  ])('$name', ({ facts, expected }) => {
    expect(getShareBlockers({ ...clearFacts, ...facts })).toEqual({ ...noBlockers, ...expected })
  })

  test.each(Object.values(DidCommProofState).filter((state) => state !== DidCommProofState.RequestReceived))(
    'a proof in %s is in the wrong state',
    (proofState) => {
      expect(getShareBlockers({ ...clearFacts, proofState })).toEqual({
        ...noBlockers,
        hasProofStateReceivedError: true,
      })
    }
  )

  test('before any load only the credential is in error', () => {
    const blockers = getShareBlockers({
      ...clearFacts,
      hasMatchForEveryItem: hasMatchForEveryItem(undefined),
      arePredicatesSatisfied: arePredicatesSatisfied([], getCredentialFields(undefined)),
    })

    expect(blockers).toEqual({ ...noBlockers, hasCredentialError: true })
  })

  test('a predicate with no credential is both missing and unsatisfied', () => {
    const retrieved = retrievedWith({}, { age: [] })
    const placeholder = item('Card', { predicates: [predicate('Card', '>=', 19)] })

    const blockers = getShareBlockers({
      ...clearFacts,
      hasMatchForEveryItem: hasMatchForEveryItem(retrieved),
      arePredicatesSatisfied: arePredicatesSatisfied([placeholder], getCredentialFields(retrieved)),
    })

    expect(blockers).toEqual({ ...noBlockers, hasCredentialError: true, hasSatisfiedPredicateError: true })
  })

  test.each([
    { name: 'nothing', errors: {}, blocked: false },
    { name: 'a credential error', errors: { hasCredentialError: true }, blocked: true },
    { name: 'a predicate error', errors: { hasSatisfiedPredicateError: true }, blocked: true },
    { name: 'a revoked offense', errors: { hasRevokedOffense: true }, blocked: true },
    { name: 'a proof state error', errors: { hasProofStateReceivedError: true }, blocked: true },
    {
      name: 'all four',
      errors: {
        hasCredentialError: true,
        hasSatisfiedPredicateError: true,
        hasRevokedOffense: true,
        hasProofStateReceivedError: true,
      },
      blocked: true,
    },
  ])('isShareBlocked with $name: $blocked', ({ errors, blocked }) => {
    expect(isShareBlocked({ ...noBlockers, ...errors })).toBe(blocked)
  })
})

describe('a presentation exchange request, from matches to blockers', () => {
  // The fixture's matches, plus a second credential that answers the same input descriptors.
  const withSecond = <T extends AnonCredsRequestedAttributeMatch | AnonCredsRequestedPredicateMatch>([first]: T[]) => [
    first,
    {
      ...first,
      credentialId: otherW3cId,
      credentialInfo: {
        ...first.credentialInfo,
        credentialId: otherW3cId,
        attributes: { ...first.credentialInfo.attributes, age: 17 },
      },
    },
  ]

  const { attributes, predicates } = anonCredsCredentialsForProofRequest
  const retrieved = retrievedWith(
    { email: withSecond(attributes.email), time: withSecond(attributes.time) },
    { age_0: withSecond(predicates.age_0) }
  )

  const wallet = [walletRecord({ bindings: [w3c(w3cId)] }), walletRecord({ bindings: [w3c(otherW3cId)] })]
  const grouped = [w3cId, otherW3cId].map((credId, index) =>
    item(credId, {
      altCredentials: [w3cId, otherW3cId],
      credExchangeRecord: wallet[index],
      schemaId: didIndySchemaId,
      credDefId: didIndyCredDefId,
      attributes: [attribute(credId)],
      predicates: [predicate(credId, '<=', 16)],
    })
  )

  const followThrough = (matches: AnonCredsCredentialsForProofRequest, selected: string[]) => {
    const ids = getChosenCredentialIds(grouped, selected)
    const chosen = getChosenMatches(matches, ids)
    const active = getActiveCredentials(grouped, ids)
    const owned = getCredentialsByOwnership(active, wallet)
    const blockers = getShareBlockers({
      hasMatchForEveryItem: hasMatchForEveryItem(chosen),
      arePredicatesSatisfied: arePredicatesSatisfied(active, getCredentialFields(chosen)),
      hasRevocationOffense: hasRevocationOffense(wallet, ids, active),
      proofState: DidCommProofState.RequestReceived,
    })
    return {
      ids,
      active: active.map((activeItem) => activeItem.credId),
      held: owned.userCredentials.map((userItem) => userItem.credId),
      missing: owned.missingCredentials,
      blockers,
      blocked: isShareBlocked(blockers),
    }
  }

  test.each([
    {
      name: 'the default choice can be shared',
      matches: retrieved,
      selected: [],
      id: w3cId,
      errors: {},
      blocked: false,
    },
    {
      name: 'the other choice fails the predicate',
      matches: retrieved,
      selected: [otherW3cId],
      id: otherW3cId,
      errors: { hasSatisfiedPredicateError: true },
      blocked: true,
    },
    {
      name: 'an input descriptor with no match is reported as missing',
      matches: { ...retrieved, attributes: { ...retrieved.attributes, passport: [] } },
      selected: [],
      id: w3cId,
      errors: { hasCredentialError: true },
      blocked: true,
    },
  ])('$name', ({ matches, selected, id, errors, blocked }) => {
    expect(followThrough(matches, selected)).toEqual({
      ids: [id],
      active: [id],
      held: [id],
      missing: [],
      blockers: { ...noBlockers, ...errors },
      blocked,
    })
  })
})

describe('hasFlaggedAttribute', () => {
  const field = (name: string, label?: string) => new Attribute({ name, label, value: '' })
  const lockerCode = [field('locker_code')]
  const shoeSize = [field('shoe_size')]

  const onInnerBundle = (flaggedAttributes: unknown) => ({ bundle: { bundle: { flaggedAttributes } } })
  const onBundle = (flaggedAttributes: unknown) => ({ bundle: { flaggedAttributes } })
  const onCaptureBase = (flaggedAttributes: unknown) => ({ bundle: { captureBase: { flaggedAttributes } } })

  const asStrings = ['locker_code']
  const asObjects = [{ name: 'locker_code' }]
  const mixed = ['locker_code', { name: 'shoe_size' }]
  const innerWithoutList = {
    bundle: {
      bundle: {},
      flaggedAttributes: ['locker_code'],
      captureBase: { flaggedAttributes: ['shoe_size'] },
    },
  }

  test.each([
    { name: 'objects on the inner bundle', overlay: onInnerBundle(asObjects), expected: true },
    { name: 'strings on the inner bundle', overlay: onInnerBundle(asStrings), expected: true },
    { name: 'objects on the resolved bundle', overlay: onBundle(asObjects), expected: true },
    { name: 'strings on the resolved bundle', overlay: onBundle(asStrings), expected: true },
    { name: 'objects on the capture base', overlay: onCaptureBase(asObjects), expected: true },
    { name: 'strings on the capture base', overlay: onCaptureBase(asStrings), expected: true },
    {
      name: 'an empty inner list, which the capture base does not replace',
      overlay: { bundle: { bundle: { flaggedAttributes: [] }, captureBase: { flaggedAttributes: asStrings } } },
      expected: false,
    },
    { name: 'an inner bundle with no list, past the resolved bundle', overlay: innerWithoutList, expected: false },
    {
      name: 'an inner bundle with no list, to the capture base',
      overlay: innerWithoutList,
      attributes: shoeSize,
      expected: true,
    },
    { name: 'a string in a mixed list', overlay: onInnerBundle(mixed), expected: false },
    { name: 'an object in a mixed list', overlay: onInnerBundle(mixed), attributes: shoeSize, expected: true },
    { name: 'a list that is not an array', overlay: onInnerBundle('locker_code'), expected: false },
    { name: 'only entries with no name', overlay: onInnerBundle([{}, null]), expected: false },
    {
      name: 'a name after entries with no name',
      overlay: onInnerBundle([{}, null, ...asObjects]),
      expected: true,
    },
    { name: "another credential's attribute", overlay: onInnerBundle(['shoe_size']), expected: false },
    {
      name: 'a label that is flagged',
      overlay: onInnerBundle(asStrings),
      attributes: [field('code', 'locker_code')],
      expected: true,
    },
    {
      name: 'a name that is flagged beside a label that is not',
      overlay: onInnerBundle(asStrings),
      attributes: [field('locker_code', 'code')],
      expected: true,
    },
    {
      name: 'a flag on the second attribute',
      overlay: onInnerBundle(asStrings),
      attributes: [...shoeSize, ...lockerCode],
      expected: true,
    },
    { name: 'an empty list', overlay: onInnerBundle([]), expected: false },
    { name: 'no list', overlay: onInnerBundle(undefined), expected: false },
    { name: 'no bundle', overlay: { bundle: undefined }, expected: false },
    { name: 'no overlay', overlay: undefined, expected: false },
    { name: 'no attributes', overlay: onInnerBundle(asStrings), attributes: undefined, expected: false },
    { name: 'empty attributes', overlay: onInnerBundle(asStrings), attributes: [], expected: false },
  ])('$name: $expected', (row) => {
    const attributes = 'attributes' in row ? row.attributes : lockerCode

    expect(hasFlaggedAttribute(attributes, row.overlay)).toBe(row.expected)
  })

  test('reads what the stock resolver returns', async () => {
    const resolver = new DefaultOCABundleResolver({
      [credDefId]: {
        capture_base: {
          type: 'spec/capture_base/1.0',
          classification: '',
          attributes: { given_name: 'Text' },
          flagged_attributes: ['given_name'],
        },
        overlays: [],
      },
    })
    const isFlaggedFor = async (credentialDefinitionId: string) =>
      hasFlaggedAttribute(
        [field('given_name')],
        await resolver.resolveAllBundles({ identifiers: { credentialDefinitionId } })
      )

    await expect(isFlaggedFor(credDefId)).resolves.toBe(true)
    await expect(isFlaggedFor('Issuer222222222222222:3:CL:2:other')).resolves.toBe(false)
  })
})
