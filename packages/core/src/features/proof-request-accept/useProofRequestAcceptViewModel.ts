import { useProofById } from '@bifold/react-hooks'
import { DidCommProofState } from '@credo-ts/didcomm'
import { useCallback, useEffect, useState } from 'react'

export type ProofRequestAcceptActions = {
  /** The user pressed "Back to home" after the view showed the record as `presentation-sent` or `done`, or with `confirmationOnly`. Not proof that it was sent. */
  onDone: () => void
  /** The user pressed it before that. The share may still finish or fail. */
  onLeft: () => void
}

export type ProofRequestAcceptViewModelArgs = {
  proofId: string
  confirmationOnly?: boolean
} & ProofRequestAcceptActions

export type ProofRequestAcceptViewModel = {
  isSent: boolean
  handleClose: () => void
}

export const useProofRequestAcceptViewModel = ({
  proofId,
  confirmationOnly,
  onDone,
  onLeft,
}: ProofRequestAcceptViewModelArgs): ProofRequestAcceptViewModel => {
  const proof = useProofById(proofId)
  const [isSent, setIsSent] = useState(false)

  if (!proof && !confirmationOnly) {
    throw new Error('Unable to fetch proof from Credo')
  }

  // Latched: once the view has said "sent", a later state such as `abandoned` doesn't take it back.
  useEffect(() => {
    if (
      confirmationOnly ||
      proof?.state === DidCommProofState.PresentationSent ||
      proof?.state === DidCommProofState.Done
    ) {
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
