import { ClaimFormat } from '@credo-ts/core'

import { FormattedSubmission, OpenId4VPRequestRecord, W3cCredentialDisplay } from '../../../modules/openid/types'
import {
  getOpenIDEntryCredentials,
  getOpenIDSelection,
  hasMoreThanOneSubject,
  OpenIDCredentialChoiceFact,
} from '../rules'

const entry = (inputDescriptorId: string, ids: string[]) => ({
  inputDescriptorId,
  name: inputDescriptorId,
  isSatisfied: ids.length > 0,
  credentials: ids.map((id) => ({ id, credentialName: id, claimFormat: ClaimFormat.SdJwtDc })),
})

const submission = (...entries: ReturnType<typeof entry>[]): FormattedSubmission => ({
  name: 'request',
  areAllSatisfied: entries.every(({ isSatisfied }) => isSatisfied),
  entries,
})

const match = (id: string, claimFormat: string = ClaimFormat.SdJwtDc) => ({ id, claimFormat })

describe('getOpenIDEntryCredentials', () => {
  test.each([
    {
      rule: 'keeps the order',
      entries: [entry('employment', ['b', 'a']), entry('identity', ['c'])],
      expected: [
        ['employment', [match('b'), match('a')]],
        ['identity', [match('c')]],
      ],
    },
    {
      rule: 'an entry with no match gives an empty list',
      entries: [entry('employment', [])],
      expected: [['employment', []]],
    },
    {
      rule: 'for two entries with the same id, the later one counts',
      entries: [entry('employment', ['a']), entry('identity', ['c']), entry('employment', ['b'])],
      expected: [
        ['employment', [match('b')]],
        ['identity', [match('c')]],
      ],
    },
  ])('$rule', ({ entries, expected }) => {
    expect(Object.entries(getOpenIDEntryCredentials(submission(...entries)))).toStrictEqual(expected)
  })
})

describe('getOpenIDSelection', () => {
  const request = { type: 'OpenId4VPRequestRecord' } as OpenId4VPRequestRecord
  // Equal in content, so only its identity tells it from `request`.
  const otherRequest = { ...request }
  const entryCredentials = {
    employment: [match('a'), match('b', ClaimFormat.LdpVc), match('c')],
    identity: [match('d'), match('e')],
  }
  const choice = (entryId: string, credentialId: string, forRequest = request): OpenIDCredentialChoiceFact => ({
    request: forRequest,
    entryId,
    credentialId,
  })
  const first = { employment: match('a'), identity: match('d') }

  test.each([
    {
      rule: 'has no selection before a lookup has found a record',
      facts: { choices: [choice('employment', 'b')], hasFoundRecord: false },
      expected: undefined,
    },
    {
      rule: 'has no selection without the credentials of each entry',
      facts: { entryCredentials: undefined },
      expected: undefined,
    },
    {
      rule: 'selects the first match of each entry',
      facts: {},
      expected: first,
    },
    {
      rule: 'keeps the chosen credential',
      facts: { choices: [choice('employment', 'b')] },
      expected: { ...first, employment: match('b', ClaimFormat.LdpVc) },
    },
    {
      rule: 'uses the latest choice for an entry',
      facts: { choices: [choice('employment', 'b'), choice('employment', 'c')] },
      expected: { ...first, employment: match('c') },
    },
    {
      rule: 'leaves the other entries alone',
      facts: { choices: [choice('employment', 'b'), choice('identity', 'e')] },
      expected: { employment: match('b', ClaimFormat.LdpVc), identity: match('e') },
    },
    {
      rule: 'ignores a choice made for another request',
      facts: { choices: [choice('employment', 'b', otherRequest)] },
      expected: first,
    },
    {
      rule: 'keeps a choice when a later one is for another request',
      facts: { choices: [choice('employment', 'b'), choice('employment', 'c', otherRequest)] },
      expected: { ...first, employment: match('b', ClaimFormat.LdpVc) },
    },
    {
      rule: "ignores a choice that isn't one of the entry's matches",
      facts: { choices: [choice('employment', 'e')] },
      expected: first,
    },
    {
      rule: 'an entry with no match keeps its place with no credential id',
      facts: { entryCredentials: { employment: [], identity: [match('d')] } },
      expected: { employment: { id: undefined, claimFormat: undefined }, identity: match('d') },
    },
  ])('$rule', ({ facts, expected }) => {
    expect(
      getOpenIDSelection({ request, entryCredentials, choices: [], hasFoundRecord: true, ...facts })
    ).toStrictEqual(expected)
  })
})

describe('hasMoreThanOneSubject', () => {
  test.each([
    { rule: 'two subjects', credential: { credentialSubject: [{}, {}] }, expected: true },
    { rule: 'a list of one subject', credential: { credentialSubject: [{}] }, expected: false },
    { rule: 'one subject', credential: { credentialSubject: {} }, expected: false },
    { rule: 'no W3C credential', credential: undefined, expected: false },
  ])('$rule: $expected', ({ credential, expected }) => {
    expect(hasMoreThanOneSubject({ credential } as unknown as W3cCredentialDisplay)).toBe(expected)
  })
})
