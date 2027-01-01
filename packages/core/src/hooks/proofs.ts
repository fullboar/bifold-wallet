import { useAgent, useProofs } from '@bifold/react-hooks'
import { DidCommProofExchangeRecord } from '@credo-ts/didcomm'
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import { TOKENS, useServices } from '../container-api'
import { createProofCredentialLookup } from '../features/proof-request/createProofCredentialLookup'

export const useProofsByConnectionId = (connectionId: string): DidCommProofExchangeRecord[] => {
  const { records: proofs } = useProofs()

  return useMemo(
    () => proofs.filter((proof: DidCommProofExchangeRecord) => proof.connectionId === connectionId),
    [proofs, connectionId]
  )
}

export const useFindCredentialsForProof = () => {
  const { t } = useTranslation()
  const { agent } = useAgent()
  const [groupByReferent] = useServices([TOKENS.GROUP_BY_REFERENT])

  return useMemo(() => createProofCredentialLookup({ agent, t, groupByReferent }), [agent, t, groupByReferent])
}
