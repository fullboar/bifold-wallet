import { useCredentialById } from '@bifold/react-hooks'
import { DidCommCredentialExchangeRecord, DidCommCredentialState } from '@credo-ts/didcomm'
import { Dispatch, SetStateAction, useCallback, useEffect, useState } from 'react'

import { TOKENS, useServices } from '../../container-api'
import { BifoldLogger } from '../../services/logger'

export type CredentialOfferAcceptActions = {
  /** The user pressed Done, after the record was seen as `credential-received` or `done`, or with `confirmationOnly`. */
  onDone: () => void
  /** The user pressed "Back to home" while still waiting. The exchange continues. */
  onLeft: () => void
}

export type CredentialOfferAcceptViewModelArgs = {
  visible: boolean
  credentialId: string
  confirmationOnly?: boolean
  services: {
    /** Best effort: the result is ignored, and an error is logged, so it must carry no private data. Runs again when its identity changes, so keep it stable. */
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
        logger.warn('Failed to restore credential metadata', { error: error as Error })
      }
    }
    restoreMetadata()
  }, [credential, fillCredentialMetadata, logger])
}

// Fires once: after `hasTimedOut` is set, waiting again starts no new timer.
const useTimeoutWhile = (
  isWaiting: boolean,
  timeoutMs: number | undefined,
  [hasTimedOut, setHasTimedOut]: [boolean, Dispatch<SetStateAction<boolean>>]
) => {
  const isRunning = isWaiting && !hasTimedOut

  useEffect(() => {
    if (!isRunning) {
      return
    }

    const timer = setTimeout(() => setHasTimedOut(true), timeoutMs ?? 10000)

    return () => clearTimeout(timer)
  }, [isRunning, timeoutMs, setHasTimedOut])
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
  const [hasTimedOut, setHasTimedOut] = useState(false)
  // A caller may rebuild `services` on every render, so the restore depends on the function alone.
  const { fillCredentialMetadata } = services

  if (!credential && !confirmationOnly) {
    throw new Error('Unable to fetch credential from Credo')
  }

  useEffect(() => {
    if (countsAsDelivered(credential, confirmationOnly)) {
      setIsDelivered(true)
    }
  }, [credential, confirmationOnly])

  useRestoreMetadata(credential, fillCredentialMetadata, logger)
  useTimeoutWhile(visible && !isDelivered, timeoutMs, [hasTimedOut, setHasTimedOut])

  const handleClose = useCallback(() => {
    if (isDelivered) {
      onDone()
    } else {
      onLeft()
    }
  }, [isDelivered, onDone, onLeft])

  return { isDelivered, isTakingTooLong: hasTimedOut && !isDelivered, handleClose }
}
