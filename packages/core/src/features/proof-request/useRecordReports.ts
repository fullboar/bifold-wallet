import { DidCommProofExchangeRecord, DidCommProofState } from '@credo-ts/didcomm'
import { MutableRefObject, useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { BifoldError } from '../../types/error'

import type { ProofRequestOutcomeActions, ProofRequestResult } from './useProofRequestViewModel'

export const toProofRequestResult = (
  proofId: string,
  proof: DidCommProofExchangeRecord | undefined,
  contactName: string
): ProofRequestResult => ({ proofId, connectionId: proof?.connectionId, contactName: contactName || undefined })

export const useMissingRecordReport = (
  proof: DidCommProofExchangeRecord | undefined,
  onFailed: ProofRequestOutcomeActions['onFailed']
) => {
  const { t } = useTranslation()

  useEffect(() => {
    if (!proof) {
      const error = new BifoldError(
        t('Error.Title1034'),
        t('Error.Message1034'),
        t('ProofRequest.ProofRequestNotFound'),
        1034
      )
      onFailed({ operation: 'load', error })
    }
  }, [proof, t, onFailed])
}

export const useStateError = (
  proof: DidCommProofExchangeRecord | undefined,
  isLocalExit: MutableRefObject<boolean>
) => {
  const { t } = useTranslation()
  const [isStateErrorVisible, setStateErrorVisible] = useState(false)

  // Keyed on the record alone: running again for the same record would clear the mark in the middle of a decline.
  useEffect(() => {
    if (!proof) {
      return
    }
    if (proof.state === DidCommProofState.RequestReceived) {
      setStateErrorVisible(false)
      isLocalExit.current = false
      return
    }
    if (proof.state !== DidCommProofState.Declined && proof.state !== DidCommProofState.Abandoned) {
      setStateErrorVisible(true)
    }
  }, [proof, isLocalExit])

  const hideStateError = useCallback(() => setStateErrorVisible(false), [])

  return {
    isStateErrorVisible,
    stateErrorMessage: t('ProofRequest.ProofRequestStateError', { state: proof?.state }),
    hideStateError,
  }
}

type EndedElsewhereArgs = {
  proofId: string
  proof: DidCommProofExchangeRecord | undefined
  contactName: string
  isLocalExit: MutableRefObject<boolean>
  abandonQuestion: () => void
  onEndedElsewhere: ProofRequestOutcomeActions['onEndedElsewhere']
}

export const useEndedElsewhereReport = ({
  proofId,
  proof,
  contactName,
  isLocalExit,
  abandonQuestion,
  onEndedElsewhere,
}: EndedElsewhereArgs) => {
  const reportedIds = useRef(new Set<string>())

  useEffect(() => {
    const state = proof?.state
    if (state !== DidCommProofState.Declined && state !== DidCommProofState.Abandoned) {
      return
    }
    if (isLocalExit.current || reportedIds.current.has(proofId)) {
      return
    }
    reportedIds.current.add(proofId)
    abandonQuestion()
    onEndedElsewhere({ ...toProofRequestResult(proofId, proof, contactName), state })
  }, [proofId, proof, contactName, isLocalExit, abandonQuestion, onEndedElsewhere])
}
