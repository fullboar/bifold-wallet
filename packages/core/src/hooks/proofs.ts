import { useAgent, useCredentials, useProofById, useProofs } from '@bifold/react-hooks'
import { DidCommCredentialExchangeRecord, DidCommProofExchangeRecord } from '@credo-ts/didcomm'
import { useCallback, useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import { TOKENS, useServices } from '../container-api'
import { findCredentialsForProof, retrieveCredentialsForProof } from '../utils/helpers'

export const useProofsByConnectionId = (connectionId: string): DidCommProofExchangeRecord[] => {
  const { records: proofs } = useProofs()

  return useMemo(
    () => proofs.filter((proof: DidCommProofExchangeRecord) => proof.connectionId === connectionId),
    [proofs, connectionId]
  )
}

export const useAllCredentialsForProof = (proofId: string) => {
  const { t } = useTranslation()
  const { agent } = useAgent()
  const fullCredentials = useCredentials().records
  const proof = useProofById(proofId)
  const [groupByReferent] = useServices([TOKENS.GROUP_BY_REFERENT])

  return useMemo(() => {
    if (!proof || !agent) {
      return
    }

    return retrieveCredentialsForProof(agent, proof, fullCredentials, t, groupByReferent)
  }, [proof, agent, fullCredentials, t, groupByReferent])
}

/** The same lookup as `useAllCredentialsForProof`, for a caller that reports the failure itself. */
export const useFindCredentialsForProof = () => {
  const { t } = useTranslation()
  const { agent } = useAgent()
  const [groupByReferent] = useServices([TOKENS.GROUP_BY_REFERENT])

  return useCallback(
    async (proof: DidCommProofExchangeRecord, walletCredentials: DidCommCredentialExchangeRecord[]) =>
      agent ? findCredentialsForProof(agent, proof, walletCredentials, t, groupByReferent) : undefined,
    [agent, t, groupByReferent]
  )
}
