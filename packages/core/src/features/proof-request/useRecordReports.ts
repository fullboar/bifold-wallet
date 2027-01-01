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

// A count: the ended report keeps its hold while a later decline or cancel takes and releases its own. State, so a
// release reruns the reports it held back.
export const useReportHold = () => {
  const [holds, setHolds] = useState(0)
  const holdReport = useCallback(() => setHolds((count) => count + 1), [])
  const releaseReport = useCallback(() => setHolds((count) => count - 1), [])

  return { isReportHeld: holds > 0, holdReport, releaseReport }
}

type MissingRecordArgs = {
  proofId: string
  proof: DidCommProofExchangeRecord | undefined
  isListLoading: boolean
  isHeld: boolean
  onFailed: ProofRequestOutcomeActions['onFailed']
}

export const useMissingRecordReport = ({ proofId, proof, isListLoading, isHeld, onFailed }: MissingRecordArgs) => {
  const { t } = useTranslation()
  const reportedFor = useRef<string | undefined>(undefined)

  useEffect(() => {
    if (proof || isListLoading) {
      return
    }

    if (isHeld || reportedFor.current === proofId) {
      return
    }

    reportedFor.current = proofId
    const error = new BifoldError(
      t('Error.Title1034'),
      t('Error.Message1034'),
      t('ProofRequest.ProofRequestNotFound'),
      1034
    )
    onFailed({ operation: 'load', error })
  }, [proof, proofId, isListLoading, isHeld, t, onFailed])
}

// The request was answered or has ended, so there is nothing to try again.
const statesWithoutStateError = [
  DidCommProofState.PresentationSent,
  DidCommProofState.Done,
  DidCommProofState.Declined,
  DidCommProofState.Abandoned,
]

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
    if (!statesWithoutStateError.includes(proof.state)) {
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
  isReportHeld: boolean
  abandonQuestion: () => void
  holdReport: () => void
  onEndedElsewhere: ProofRequestOutcomeActions['onEndedElsewhere']
}

export const useEndedElsewhereReport = ({
  proofId,
  proof,
  contactName,
  isLocalExit,
  isReportHeld,
  abandonQuestion,
  holdReport,
  onEndedElsewhere,
}: EndedElsewhereArgs) => {
  const reportedIds = useRef(new Set<string>())

  useEffect(() => {
    const state = proof?.state
    if (state !== DidCommProofState.Declined && state !== DidCommProofState.Abandoned) {
      return
    }
    // A decline or cancel that fails leaves the mark set, but releases its hold.
    const isOwnExit = isLocalExit.current && isReportHeld
    if (isOwnExit || reportedIds.current.has(proofId)) {
      return
    }
    reportedIds.current.add(proofId)
    abandonQuestion()
    holdReport()
    onEndedElsewhere({ ...toProofRequestResult(proofId, proof, contactName), state })
  }, [proofId, proof, contactName, isLocalExit, isReportHeld, abandonQuestion, holdReport, onEndedElsewhere])
}
