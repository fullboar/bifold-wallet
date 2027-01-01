import { useProofById } from '@bifold/react-hooks'
import { DidCommProofExchangeRecord, DidCommProofState } from '@credo-ts/didcomm'
import { useCallback, useEffect, useState } from 'react'

export type ProofRequestAcceptActions = {
  /** The user pressed "Back to home" after the view showed the record as `presentation-sent` or `done`, or with `confirmationOnly`. Not proof that it was sent. */
  onDone: () => void
  /** The user pressed "Back to home" before the view showed "sent". The share may still finish or fail. */
  onLeft: () => void
}

export type ProofRequestAcceptViewModelArgs = {
  /** One mounting handles one proof request. For another id, mount again: the default view does this with a key. */
  proofId: string
  confirmationOnly?: boolean
} & ProofRequestAcceptActions

export type ProofRequestAcceptViewModel = {
  isSent: boolean
  handleClose: () => void
}

const wasSent = (record?: DidCommProofExchangeRecord) =>
  record?.state === DidCommProofState.PresentationSent || record?.state === DidCommProofState.Done

export const useProofRequestAcceptViewModel = ({
  proofId,
  confirmationOnly,
  onDone,
  onLeft,
}: ProofRequestAcceptViewModelArgs): ProofRequestAcceptViewModel => {
  const proof = useProofById(proofId)
  const [isSent, setIsSent] = useState(false)

  // Latched: once the view has said "sent", a later state such as `abandoned` doesn't take it back.
  useEffect(() => {
    if (confirmationOnly || wasSent(proof)) {
      setIsSent(true)
    }
  }, [proof, confirmationOnly])

  const handleClose = useCallback(() => {
    if (isSent) {
      onDone()
    } else {
      onLeft()
    }
  }, [isSent, onDone, onLeft])

  return { isSent, handleClose }
}
