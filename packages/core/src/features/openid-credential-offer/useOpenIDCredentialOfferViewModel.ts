import { Field } from '@bifold/oca/build/legacy'
import { MutableRefObject, RefObject, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { TOKENS, useServices } from '../../container-api'
import { OpenIDCredentialRecord } from '../../modules/openid/credentialRecord'
import { getCredentialForDisplay } from '../../modules/openid/display'
import { W3cCredentialDisplay } from '../../modules/openid/types'
import { BifoldLogger } from '../../services/logger'
import { BifoldError } from '../../types/error'
import { errorName, Failure } from '../failure'

import { OpenIDCredentialOfferServices } from './createOpenIDCredentialOfferServices'

type Preparation = 'running' | 'worked' | 'failed'

// A lookup that never answers must not block Accept, so only a failure does.
const canAccept = (preparation: Preparation) => preparation !== 'failed'

type Operation = 'idle' | 'confirming' | 'accepting' | 'accepted' | 'declining' | 'declined'

export type OpenIDCredentialOfferResult = { credentialId: string }

export type OpenIDCredentialOfferOutcomeActions = {
  /** `saveCredential` has resolved. Can fire after the feature is removed. */
  onAccepted: (result: OpenIDCredentialOfferResult) => void
  /** The user confirmed Decline. Fires even if clearing a replacement's notification failed. Final. */
  onDeclined: (result: OpenIDCredentialOfferResult) => void
  /** `load` fires at most once. After `accept`, the offer stays and can be tried again or declined. */
  onFailed: (failure: Failure<'load' | 'accept'>) => void
}

export type OpenIDCredentialOfferViewModelArgs = {
  /** One mounting handles one offer. The default view keys by `credential.id`. */
  credential: OpenIDCredentialRecord
  services: OpenIDCredentialOfferServices
} & OpenIDCredentialOfferOutcomeActions

export type OpenIDCredentialOfferViewModel = {
  /** Undefined when the display couldn't be built: draw no card. */
  credentialDisplay: W3cCredentialDisplay | undefined
  fields: Field[]
  issuerName: string | undefined
  headerIssuerName: string
  isAcceptEnabled: boolean
  isDeclineEnabled: boolean
  isAcceptViewVisible: boolean
  isDeclineConfirmationVisible: boolean
  handleAccept: () => Promise<void>
  handleToggleDeclineConfirmation: () => void
  handleConfirmDecline: () => Promise<void>
}

type Lookup = { status: Preparation; fields: Field[]; thrown?: unknown }

const usePreparedOffer = (
  credential: OpenIDCredentialRecord,
  resolveBundle: OpenIDCredentialOfferServices['resolveBundle'],
  logger: BifoldLogger
) => {
  const built = useMemo((): { display?: W3cCredentialDisplay; thrown?: unknown } => {
    try {
      return { display: getCredentialForDisplay(credential) }
    } catch (thrown) {
      return { thrown }
    }
  }, [credential])
  // The field list keeps its identity between renders: a new one hides the values the user has revealed.
  const [lookup, setLookup] = useState<Lookup>({ status: 'running', fields: [] })
  const hasLookedUp = useRef(false)

  useEffect(() => {
    // Once for each mounting, as a caller may rebuild `services` on every render.
    if (!built.display || hasLookedUp.current) {
      return
    }
    hasLookedUp.current = true

    const lookUp = async () => {
      try {
        const { presentationFields } = await resolveBundle(credential)
        setLookup({ status: 'worked', fields: presentationFields ?? [] })
      } catch (thrown) {
        setLookup({ status: 'failed', fields: [], thrown })
      }
    }
    lookUp()
  }, [built, credential, resolveBundle])

  const status: Preparation = built.display ? lookup.status : 'failed'
  const thrown = built.display ? lookup.thrown : built.thrown

  useEffect(() => {
    if (status === 'failed') {
      logger.error('Failed to prepare the OpenID credential offer for display', { errorName: errorName(thrown) })
    }
  }, [status, thrown, logger])

  return { display: built.display, fields: lookup.fields, status, thrown }
}

// iOS shows no second modal over one that is open, so the report waits for the confirmation to close.
const useLoadFailureReport = (
  onFailed: OpenIDCredentialOfferOutcomeActions['onFailed'],
  { status, thrown }: { status: Preparation; thrown?: unknown },
  operation: RefObject<Operation>,
  isConfirmationOpen: boolean
) => {
  const { t } = useTranslation()
  const isSettled = useRef(false)

  useEffect(() => {
    if (status !== 'failed' || isSettled.current) {
      return
    }

    // The user has already answered the offer, or is doing so.
    const isMoot = operation.current !== 'idle' && operation.current !== 'confirming'
    if (!isMoot && isConfirmationOpen) {
      return
    }

    isSettled.current = true
    if (!isMoot) {
      const error = new BifoldError(t('Error.Title1053'), t('Error.Message1053'), errorName(thrown) || 'Error', 1053)
      onFailed({ operation: 'load', error })
    }
  }, [status, thrown, operation, isConfirmationOpen, onFailed, t])

  return isSettled
}

const useDeclineOffer = (
  { credential, services, onDeclined }: OpenIDCredentialOfferViewModelArgs,
  operation: MutableRefObject<Operation>,
  logger: BifoldLogger
) => {
  const [isDeclineConfirmationVisible, setDeclineConfirmationVisible] = useState(false)
  const { declineCredential } = services

  const handleToggleDeclineConfirmation = useCallback(() => {
    if (operation.current !== 'idle' && operation.current !== 'confirming') {
      return
    }

    const isOpening = operation.current === 'idle'
    operation.current = isOpening ? 'confirming' : 'idle'
    setDeclineConfirmationVisible(isOpening)
  }, [operation])

  const handleConfirmDecline = useCallback(async () => {
    if (operation.current !== 'confirming') {
      return
    }

    operation.current = 'declining'
    try {
      await declineCredential(credential)
    } catch (thrown) {
      // Nothing was saved and the user has refused, so the offer still ends as declined.
      logger.error('Failed to clear a declined replacement', { errorName: errorName(thrown) })
    }

    operation.current = 'declined'
    setDeclineConfirmationVisible(false)
    onDeclined({ credentialId: credential.id })
  }, [credential, operation, declineCredential, onDeclined, logger])

  return { isDeclineConfirmationVisible, handleToggleDeclineConfirmation, handleConfirmDecline }
}

const useAcceptOffer = (
  { credential, services, onAccepted, onFailed }: OpenIDCredentialOfferViewModelArgs,
  operation: MutableRefObject<Operation>,
  isAllowed: boolean,
  isLoadReportSettled: MutableRefObject<boolean>
) => {
  const { t } = useTranslation()
  // Also turns Decline off: on iOS an open confirmation can keep the result view from appearing.
  // Stays set after a save that worked.
  const [isSaveHeld, setSaveHeld] = useState(false)
  const [isAcceptViewVisible, setAcceptViewVisible] = useState(false)
  const { saveCredential } = services

  const handleAccept = useCallback(async () => {
    if (operation.current !== 'idle' || !isAllowed) {
      return
    }

    operation.current = 'accepting'
    // The app's error window holds one error, so a later 1053 would replace this save's 1024.
    isLoadReportSettled.current = true
    setSaveHeld(true)
    try {
      await saveCredential(credential)
    } catch (thrown) {
      operation.current = 'idle'
      setSaveHeld(false)
      const message = (thrown as Error)?.message ?? thrown
      const error = new BifoldError(t('Error.Title1024'), t('Error.Message1024'), message, 1024)
      onFailed({ operation: 'accept', error })
      return
    }

    operation.current = 'accepted'
    setAcceptViewVisible(true)
    onAccepted({ credentialId: credential.id })
  }, [credential, operation, isAllowed, isLoadReportSettled, saveCredential, onAccepted, onFailed, t])

  return { isSaveHeld, isAcceptViewVisible, handleAccept }
}

export const useOpenIDCredentialOfferViewModel = (
  args: OpenIDCredentialOfferViewModelArgs
): OpenIDCredentialOfferViewModel => {
  const { credential, services, onFailed } = args
  const { t } = useTranslation()
  const [logger] = useServices([TOKENS.UTIL_LOGGER])
  const offer = usePreparedOffer(credential, services.resolveBundle, logger)
  // A ref, so two calls in one tick can't both run.
  const operation = useRef<Operation>('idle')
  const decline = useDeclineOffer(args, operation, logger)
  const { isDeclineConfirmationVisible } = decline
  const isAcceptAllowed = canAccept(offer.status)
  const isLoadReportSettled = useLoadFailureReport(onFailed, offer, operation, isDeclineConfirmationVisible)
  const { isSaveHeld, ...accept } = useAcceptOffer(args, operation, isAcceptAllowed, isLoadReportSettled)

  const issuerName = offer.display?.display.issuer.name

  return {
    credentialDisplay: offer.display,
    fields: offer.fields,
    issuerName,
    headerIssuerName: issuerName || t('ContactDetails.AContact'),
    isAcceptEnabled: isAcceptAllowed && !isSaveHeld,
    isDeclineEnabled: !isSaveHeld,
    ...accept,
    ...decline,
  }
}
