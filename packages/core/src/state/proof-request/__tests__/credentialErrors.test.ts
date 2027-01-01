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
    ['a held credential that satisfies its predicates', held, false, true, []],
    ['a credential not in the wallet', missing, true, true, [CredentialErrors.NotInWallet]],
    ['a revoked credential', revoked, false, true, [CredentialErrors.Revoked]],
    ['an unsatisfied predicate', held, false, false, [CredentialErrors.PredicateError]],
    [
      'all three, in the order the card lists them',
      revoked,
      true,
      false,
      [CredentialErrors.NotInWallet, CredentialErrors.Revoked, CredentialErrors.PredicateError],
    ],
  ])('%s', (_, credential, isMissing, arePredicatesSatisfied, expected) => {
    expect(getCredentialErrors(credential, { isMissing, arePredicatesSatisfied })).toEqual(expected)
  })
})
