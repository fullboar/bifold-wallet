import { useAgent, useProofs } from '@bifold/react-hooks'
import { DidCommCredentialExchangeRecord, DidCommProofExchangeRecord } from '@credo-ts/didcomm'
import { useCallback, useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import { TOKENS, useServices } from '../container-api'
import type { KeyedCredentialData } from '../features/proof-request/useProofRequestViewModel'
import { findCredentialsForProof } from '../utils/helpers'

export const useProofsByConnectionId = (connectionId: string): DidCommProofExchangeRecord[] => {
  const { records: proofs } = useProofs()

  return useMemo(
    () => proofs.filter((proof: DidCommProofExchangeRecord) => proof.connectionId === connectionId),
    [proofs, connectionId]
  )
}

/** Emits nothing when the lookup rejects: the caller reports it. */
export const useFindCredentialsForProof = () => {
  const { t } = useTranslation()
  const { agent } = useAgent()
  const [groupByReferent] = useServices([TOKENS.GROUP_BY_REFERENT])

  return useCallback(
    async (proof: DidCommProofExchangeRecord, walletCredentials: DidCommCredentialExchangeRecord[]) =>
      // This lookup gives the request's key for each item on a card, which its declared type doesn't say.
      agent
        ? (findCredentialsForProof(agent, proof, walletCredentials, t, groupByReferent) as Promise<
            KeyedCredentialData | undefined
          >)
        : undefined,
    [agent, t, groupByReferent]
  )
}
