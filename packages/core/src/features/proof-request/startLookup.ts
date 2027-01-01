import { DidCommCredentialExchangeRecord, DidCommProofExchangeRecord } from '@credo-ts/didcomm'

import { CredentialDataForProof } from '../../types/proof-items'

import type { ProofRequestServices } from './useProofRequestViewModel'

export type LookupResult =
  | { isFailed: false; value: CredentialDataForProof | undefined }
  | { isFailed: true; thrown: unknown }

// The rejection is handled here, where the promise is made: a render that React throws away never runs the effect.
export const startLookup = (
  getCredentialsForRequest: ProofRequestServices['getCredentialsForRequest'],
  proof: DidCommProofExchangeRecord,
  walletCredentials: DidCommCredentialExchangeRecord[]
): Promise<LookupResult> => {
  const failed = (thrown: unknown): LookupResult => ({ isFailed: true, thrown })
  try {
    return getCredentialsForRequest(proof, walletCredentials).then(
      (value): LookupResult => ({ isFailed: false, value }),
      failed
    )
  } catch (thrown) {
    return Promise.resolve(failed(thrown))
  }
}
