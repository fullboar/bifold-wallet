import { Field, OCABundleResolverType } from '@bifold/oca/build/legacy'
import { TFunction } from 'i18next'
import { RefObject, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { TOKENS, useServices } from '../../container-api'
import { OpenIDCredentialRecord } from '../../modules/openid/credentialRecord'
import { getCredentialForDisplay } from '../../modules/openid/display'
import { OpenIDCredentialType, W3cCredentialDisplay } from '../../modules/openid/types'
import { BifoldLogger } from '../../services/logger'
import { BifoldError } from '../../types/error'
import { buildOverlayFromW3cCredential } from '../../utils/oca'
import { errorName, Failure, toBifoldError } from '../failure'

export type OpenIDCredentialDetailsActions = {
  /** The removal has resolved and the credential is deleted. Final. Fires once, also after the feature is removed. */
  onRemoved: (result: { credentialId: string }) => void
  /**
   * `load`: the credential wasn't found (1035) or can't be shown (1034), once each for a mounting.
   * `remove`: the removal rejected (1032, or the code of a thrown `BifoldError`). The user can then remove again.
   */
  onFailed: (failure: Failure<'load' | 'remove'>) => void
}

export type OpenIDCredentialDetailsServices = {
  /** Rejects when the wallet holds no such credential. */
  getCredential: (credentialId: string, type: OpenIDCredentialType) => Promise<OpenIDCredentialRecord>
  /** Deletes the credential, then clears its refresh notifications. */
  removeCredential: (credential: OpenIDCredentialRecord) => Promise<void>
  resolveOcaBundle: OCABundleResolverType['resolveAllBundles']
}

/** One mounting handles one credential. For another id or type, mount again: the default view does this with a key. */
export type OpenIDCredentialDetailsViewModelArgs = {
  credentialId: string
  type: OpenIDCredentialType
  services: OpenIDCredentialDetailsServices
} & OpenIDCredentialDetailsActions

export type OpenIDCredentialDetailsViewModel = {
  credential: OpenIDCredentialRecord | undefined
  credentialDisplay: W3cCredentialDisplay | undefined
  fields: Field[]
  issuerName: string
  isRemoveConfirmationVisible: boolean
  handleToggleRemoveConfirmation: () => void
  /** Does nothing unless the confirmation is open. Settles when the removal has been reported. */
  handleConfirmRemove: () => Promise<void>
}

const REMOVAL_DELAY_MS = 500

type Latest = RefObject<
  Pick<OpenIDCredentialDetailsViewModelArgs, 'services' | 'onFailed'> & {
    t: TFunction
    logger: BifoldLogger
  }
>

const toLoadError = (t: TFunction, code: 1034 | 1035) =>
  new BifoldError(t('Error.Title1033'), t('Error.Message1033'), t('CredentialDetails.CredentialNotFound'), code)

const useStoredCredential = (credentialId: string, type: OpenIDCredentialType, latest: Latest) => {
  const [credential, setCredential] = useState<OpenIDCredentialRecord>()
  const readFor = useRef<string | undefined>(undefined)

  useEffect(() => {
    const wanted = `${type}:${credentialId}`
    if (readFor.current === wanted) {
      return
    }
    readFor.current = wanted

    const read = async () => {
      try {
        setCredential(await latest.current.services.getCredential(credentialId, type))
      } catch {
        const { onFailed, t } = latest.current
        onFailed({ operation: 'load', error: toLoadError(t, 1035) })
      }
    }
    read()
  }, [credentialId, type, latest])

  return credential
}

// Computed rather than stored, as the card and issuer names are picked for the active language.
const useCredentialDisplay = (credential: OpenIDCredentialRecord | undefined, language: string, latest: Latest) => {
  const prepared = useMemo(() => {
    try {
      return { language, display: credential && getCredentialForDisplay(credential), isFailed: false }
    } catch {
      return { language, display: undefined, isFailed: true }
    }
  }, [credential, language])
  const isReported = useRef(false)

  useEffect(() => {
    if (!prepared.isFailed || isReported.current) {
      return
    }
    isReported.current = true
    const { onFailed, t } = latest.current
    onFailed({ operation: 'load', error: toLoadError(t, 1034) })
  }, [prepared, latest])

  return prepared.display
}

const useCredentialFields = (credentialDisplay: W3cCredentialDisplay | undefined, language: string, latest: Latest) => {
  const [fields, setFields] = useState<Field[]>([])

  useEffect(() => {
    if (!credentialDisplay?.display) {
      return
    }

    let isCurrent = true
    const { services, logger } = latest.current
    buildOverlayFromW3cCredential({
      credentialDisplay,
      language,
      resolver: { resolveAllBundles: services.resolveOcaBundle },
    })
      .then(({ presentationFields = [] }) => {
        if (isCurrent) {
          setFields(presentationFields)
        }
      })
      .catch((thrown) => {
        logger.warn('Failed to resolve the bundle of an OpenID credential', { errorName: errorName(thrown) })
      })

    return () => {
      isCurrent = false
    }
  }, [credentialDisplay, language, latest])

  return fields
}

const useRemoveCredential = (
  { credentialId, services, onRemoved, onFailed }: OpenIDCredentialDetailsViewModelArgs,
  credential: OpenIDCredentialRecord | undefined
) => {
  const { t } = useTranslation()
  const [isRemoveConfirmationVisible, setRemoveConfirmationVisible] = useState(false)
  // Refs, as a press can come before the next render, or from a confirmation that is closing.
  const isConfirmationOpen = useRef(false)
  const isRemovalStarted = useRef(false)
  const { removeCredential } = services

  const showConfirmation = useCallback((visible: boolean) => {
    isConfirmationOpen.current = visible
    setRemoveConfirmationVisible(visible)
  }, [])

  const handleToggleRemoveConfirmation = useCallback(() => {
    if (!isRemovalStarted.current) {
      showConfirmation(!isConfirmationOpen.current)
    }
  }, [showConfirmation])

  const handleConfirmRemove = useCallback(async () => {
    if (!isConfirmationOpen.current || !credential) {
      return
    }
    isRemovalStarted.current = true
    showConfirmation(false)
    // The confirmation has time to close before the app answers a report.
    await new Promise((resolve) => setTimeout(resolve, REMOVAL_DELAY_MS))

    try {
      await removeCredential(credential)
    } catch (thrown) {
      // Before `onFailed`, so a handler that throws can't leave Remove off.
      isRemovalStarted.current = false
      const error = toBifoldError(
        thrown instanceof BifoldError ? thrown : errorName(thrown) || 'Error',
        t('Error.Title1032'),
        t('Error.Message1032'),
        1032
      )
      onFailed({ operation: 'remove', error })
      return
    }

    onRemoved({ credentialId })
  }, [credential, credentialId, removeCredential, onRemoved, onFailed, showConfirmation, t])

  return { isRemoveConfirmationVisible, handleToggleRemoveConfirmation, handleConfirmRemove }
}

export const useOpenIDCredentialDetailsViewModel = (
  args: OpenIDCredentialDetailsViewModelArgs
): OpenIDCredentialDetailsViewModel => {
  const { credentialId, type, services, onFailed } = args
  const { t, i18n } = useTranslation()
  const [logger] = useServices([TOKENS.UTIL_LOGGER])
  // The newest values. A change in one is no reason to read, resolve or report again.
  const latest = useRef({ services, onFailed, t, logger })
  latest.current = { services, onFailed, t, logger }

  const credential = useStoredCredential(credentialId, type, latest)
  const credentialDisplay = useCredentialDisplay(credential, i18n.language, latest)
  const fields = useCredentialFields(credentialDisplay, i18n.language, latest)
  const removal = useRemoveCredential(args, credential)

  return {
    credential,
    credentialDisplay,
    fields,
    issuerName: credentialDisplay?.display.issuer.name || t('ContactDetails.AContact'),
    ...removal,
  }
}
