import { useCredentialById } from '@bifold/react-hooks'
import { DidCommCredentialExchangeRecord, DidCommCredentialState } from '@credo-ts/didcomm'
import { useCallback, useEffect, useState } from 'react'

import { TOKENS, useServices } from '../../container-api'
import { BifoldLogger } from '../../services/logger'
import { errorName } from '../failure'

export type CredentialOfferAcceptActions = {
  /** The user pressed Done, after the record was seen as `credential-received` or `done`, or with `confirmationOnly`. */
  onDone: () => void
  /** The user pressed "Back to home" while still waiting. The exchange continues. */
  onLeft: () => void
}

export type CredentialOfferAcceptViewModelArgs = {
  visible: boolean
  /** One mounting handles one offer. For another id, mount again: the default view does this with a key. */
  credentialId: string
  confirmationOnly?: boolean
  services: {
    /**
     * Best effort: the result is ignored, and only the class name of a thrown error is logged.
     * Runs again when its identity changes, so keep it stable.
     */
    fillCredentialMetadata: (credential: DidCommCredentialExchangeRecord) => Promise<unknown>
  }
  /** Milliseconds the view is shown before "taking too long". Default 10,000; 0 means at once. */
  timeoutMs?: number
} & CredentialOfferAcceptActions

export type CredentialOfferAcceptViewModel = {
  isDelivered: boolean
  isTakingTooLong: boolean
  handleClose: () => void
}

const holdsCredential = (record?: DidCommCredentialExchangeRecord) =>
  record?.state === DidCommCredentialState.CredentialReceived || record?.state === DidCommCredentialState.Done

const countsAsDelivered = (record?: DidCommCredentialExchangeRecord, confirmationOnly?: boolean) =>
  confirmationOnly || holdsCredential(record)

const useRestoreMetadata = (
  credential: DidCommCredentialExchangeRecord | undefined,
  fillCredentialMetadata: CredentialOfferAcceptViewModelArgs['services']['fillCredentialMetadata'],
  logger: BifoldLogger
) => {
  useEffect(() => {
    if (!credential || !holdsCredential(credential)) {
      return
    }

    const restoreMetadata = async () => {
      try {
        await fillCredentialMetadata(credential)
      } catch (error) {
        logger.warn('Failed to restore credential metadata', { errorName: errorName(error) })
      }
    }
    restoreMetadata()
  }, [credential, fillCredentialMetadata, logger])
}

// Each stretch of waiting has its own timer, so a second accept counts from zero.
const useHasTimedOut = (isWaiting: boolean, timeoutMs: number | undefined) => {
  const [hasTimedOut, setHasTimedOut] = useState(false)

  useEffect(() => {
    if (!isWaiting) {
      setHasTimedOut(false)
      return
    }

    if (hasTimedOut) {
      return
    }

    const timer = setTimeout(() => setHasTimedOut(true), timeoutMs ?? 10000)

    return () => clearTimeout(timer)
  }, [isWaiting, hasTimedOut, timeoutMs])

  return hasTimedOut
}

export const useCredentialOfferAcceptViewModel = ({
  visible,
  credentialId,
  confirmationOnly,
  services,
  timeoutMs,
  onDone,
  onLeft,
}: CredentialOfferAcceptViewModelArgs): CredentialOfferAcceptViewModel => {
  const [logger] = useServices([TOKENS.UTIL_LOGGER])
  const credential = useCredentialById(credentialId)
  const [isDelivered, setIsDelivered] = useState(false)
  // A caller may rebuild `services` on every render, so the restore depends on the function alone.
  const { fillCredentialMetadata } = services

  useEffect(() => {
    if (countsAsDelivered(credential, confirmationOnly)) {
      setIsDelivered(true)
    }
  }, [credential, confirmationOnly])

  useRestoreMetadata(credential, fillCredentialMetadata, logger)
  const hasTimedOut = useHasTimedOut(visible && !isDelivered, timeoutMs)

  const handleClose = useCallback(() => {
    if (isDelivered) {
      onDone()
    } else {
      onLeft()
    }
  }, [isDelivered, onDone, onLeft])

  return { isDelivered, isTakingTooLong: hasTimedOut && !isDelivered, handleClose }
}
