import { Field } from '@bifold/oca/build/legacy'
import { RefObject, useCallback, useEffect, useMemo, useRef, useState } from 'react'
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

type Operation = 'idle' | 'accepting' | 'accepted' | 'declining' | 'declined'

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
    const isMoot = operation.current !== 'idle'
    if (!isMoot && isConfirmationOpen) {
      return
    }

    isSettled.current = true
    if (!isMoot) {
      const error = new BifoldError(t('Error.Title1053'), t('Error.Message1053'), errorName(thrown), 1053)
      onFailed({ operation: 'load', error })
    }
  }, [status, thrown, operation, isConfirmationOpen, onFailed, t])
}

export const useOpenIDCredentialOfferViewModel = ({
  credential,
  services,
  onAccepted,
  onDeclined,
  onFailed,
}: OpenIDCredentialOfferViewModelArgs): OpenIDCredentialOfferViewModel => {
  const { t } = useTranslation()
  const [logger] = useServices([TOKENS.UTIL_LOGGER])
  const { saveCredential, declineCredential, resolveBundle } = services
  const offer = usePreparedOffer(credential, resolveBundle, logger)
  const { display, fields, status } = offer

  // A ref, so two calls in one tick can't both run.
  const operation = useRef<Operation>('idle')
  // Stays set after a save that worked.
  const [isSaveHeld, setSaveHeld] = useState(false)
  const [isAcceptViewVisible, setAcceptViewVisible] = useState(false)
  const [isDeclineConfirmationVisible, setDeclineConfirmationVisible] = useState(false)

  useLoadFailureReport(onFailed, offer, operation, isDeclineConfirmationVisible)

  const handleAccept = useCallback(async () => {
    if (operation.current !== 'idle' || isDeclineConfirmationVisible || !canAccept(status)) {
      return
    }

    operation.current = 'accepting'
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
  }, [credential, status, isDeclineConfirmationVisible, saveCredential, onAccepted, onFailed, t])

  const handleToggleDeclineConfirmation = useCallback(() => {
    if (operation.current === 'idle') {
      setDeclineConfirmationVisible((visible) => !visible)
    }
  }, [])

  const handleConfirmDecline = useCallback(async () => {
    if (operation.current !== 'idle' || !isDeclineConfirmationVisible) {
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
  }, [credential, isDeclineConfirmationVisible, declineCredential, onDeclined, logger])

  const issuerName = display?.display.issuer.name

  return {
    credentialDisplay: display,
    fields,
    issuerName,
    headerIssuerName: issuerName || t('ContactDetails.AContact'),
    isAcceptEnabled: canAccept(status) && !isSaveHeld && !isDeclineConfirmationVisible,
    isDeclineEnabled: !isSaveHeld && !isDeclineConfirmationVisible,
    isAcceptViewVisible,
    isDeclineConfirmationVisible,
    handleAccept,
    handleToggleDeclineConfirmation,
    handleConfirmDecline,
  }
}
