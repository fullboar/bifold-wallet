import { Agent } from '@credo-ts/core'

export const WALLET_ATTEST_STORAGE_KEY = 'walletAttestStorage'

/** Rejects when no token is stored, and passes a failed read on. */
export const readStoredAttestationJWT = async (agent: Agent): Promise<string> => {
  const stored = await agent.genericRecords.findById(WALLET_ATTEST_STORAGE_KEY)
  const attestationJwt = stored?.content?.['attestationJwt'] as string | undefined
  if (!attestationJwt) throw new Error('No stored attestation data')

  return attestationJwt
}
