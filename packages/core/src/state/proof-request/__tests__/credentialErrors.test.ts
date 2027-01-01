import { CredentialErrors } from '../../../types/credentials'
import { ProofCredentialItems } from '../../../types/proof-items'
import { getCredentialErrors } from '../rules'

const item = (revocationDate?: string): ProofCredentialItems => ({
  credId: 'paint-credential',
  credName: 'Paint',
  credExchangeRecord: { revocationNotification: revocationDate ? { revocationDate } : undefined } as any,
})

const revoked = item('2025-03-01T00:00:00Z')
const held = item()
const missing: ProofCredentialItems = { credId: 'Paint', credName: 'Paint' }

describe('getCredentialErrors', () => {
  test.each([
    { name: 'a held credential that satisfies its predicates', credential: held, expected: [] },
    {
      name: 'a credential not in the wallet',
      credential: missing,
      isMissing: true,
      expected: [CredentialErrors.NotInWallet],
    },
    { name: 'a revoked credential', credential: revoked, expected: [CredentialErrors.Revoked] },
    {
      name: 'an unsatisfied predicate',
      credential: held,
      arePredicatesSatisfied: false,
      expected: [CredentialErrors.PredicateError],
    },
    {
      name: 'all three, in the order the card lists them',
      credential: revoked,
      isMissing: true,
      arePredicatesSatisfied: false,
      expected: [CredentialErrors.NotInWallet, CredentialErrors.Revoked, CredentialErrors.PredicateError],
    },
  ])('$name', ({ credential, isMissing = false, arePredicatesSatisfied = true, expected }) => {
    expect(getCredentialErrors(credential, { isMissing, arePredicatesSatisfied })).toEqual(expected)
  })
})
