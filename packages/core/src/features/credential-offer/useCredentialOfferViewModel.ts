import { useCredentialById, useCredentials } from '@bifold/react-hooks'
import { BrandingOverlay } from '@bifold/oca'
import { Attribute, CredentialOverlay, Field, OCABundleResolverType } from '@bifold/oca/build/legacy'
import { DidCommCredentialExchangeRecord, DidCommCredentialPreviewAttributeOptions } from '@credo-ts/didcomm'
import { TFunction } from 'i18next'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { TOKENS, useServices } from '../../container-api'
import { BifoldLogger } from '../../services/logger'
import { BifoldError } from '../../types/error'
import { fallbackDefaultCredentialNameValue } from '../../utils/cred-def'
import {
  getCredentialIdentifiers,
  getEffectiveCredentialName,
  isValidAnonCredsCredential,
} from '../../utils/credential'
import { useCredentialConnectionLabel } from '../../utils/helpers'
import { buildFieldsFromAnonCredsCredential } from '../../utils/oca'
import { CredentialOfferAcceptActions } from '../credential-offer-accept/useCredentialOfferAcceptViewModel'
import { errorName, Failure, toBifoldError } from '../failure'
import { FindGoalCode, useGoalCode } from '../useGoalCode'

export type CredentialOfferResult = { credentialId: string; credentialName: string; contactName?: string }

export type CredentialOfferOutcomeActions = {
  /** `acceptOffer` has resolved. The credential may not have arrived. Can fire after the feature is removed. */
  onAccepted: (result: CredentialOfferResult) => void
  /** `declineOffer` has resolved. The issuer may not have been told. Final. Can fire after the feature is removed. */
  onDeclined: (result: CredentialOfferResult) => void
  /**
   * Can fire more than once. After `accept` or `decline`, another try works only while the record is `offer-received`.
   * A missing record (1035) is reported once, and can follow a failed `accept` or `decline`.
   */
  onFailed: (failure: Failure<'load' | 'accept' | 'decline'>) => void
}

export type CredentialOfferActions = CredentialOfferOutcomeActions & CredentialOfferAcceptActions

export type OfferIds = { schema_id?: string; cred_def_id?: string }

export type OfferFormatData = {
  offer?: { anoncreds?: OfferIds; indy?: OfferIds }
  /** Credential values. Never log them. */
  offerAttributes?: DidCommCredentialPreviewAttributeOptions[]
}

export type CredentialOfferServices = {
  acceptOffer: (credentialId: string) => Promise<unknown>
  declineOffer: (credentialId: string) => Promise<unknown>
  /** Called only when `findConnection` found a connection. */
  sendProblemReport: (credentialId: string, description: string) => Promise<unknown>
  /**
   * Resolves with nothing when there is none. Called with `''` for an offer without a connection.
   * Called after `declineOffer` has resolved. A failure is logged, not reported.
   */
  findConnection: (connectionId: string) => Promise<unknown>
  /**
   * Preparing the offer runs again when this, `fillCredentialMetadata`, `setOfferAttributes` or `resolveOcaBundle`
   * changes identity, so keep them stable.
   * A run that a newer one replaces still makes its calls; only its result is dropped.
   */
  getOfferFormatData: (credentialId: string) => Promise<OfferFormatData>
  /**
   * Sets metadata on the record object it is given. It saves by reading the stored record again and changing only that
   * metadata, never by saving the object it was given.
   */
  fillCredentialMetadata: (credential: DidCommCredentialExchangeRecord, offerIds?: OfferIds) => Promise<unknown>
  /** Puts the offer's values where the credential card reads them. Called before the bundle is resolved. */
  setOfferAttributes: (
    credential: DidCommCredentialExchangeRecord,
    attributes: DidCommCredentialPreviewAttributeOptions[]
  ) => void
  resolveOcaBundle: OCABundleResolverType['resolveAllBundles']
  findGoalCode: FindGoalCode
}

export type CredentialOfferViewModelArgs = {
  /** One mounting handles one offer. For another id, mount again: the default view does this with a key. */
  credentialId: string
  services: CredentialOfferServices
  /** Asked on each Accept press, after the record is found. On `false`, nothing happens and nothing is reported. */
  checkNetwork: () => boolean
} & CredentialOfferOutcomeActions

export type CredentialOfferViewModel = {
  /** The record object the hook returned, for the components that read it. */
  credential: DidCommCredentialExchangeRecord | undefined
  isLoading: boolean
  fields: Field[]
  contactName: string
  headerContactName: string
  showsConnectionAlert: boolean
  isAcceptViewVisible: boolean
  isDeclineConfirmationVisible: boolean
  /** Settles when the accept has been reported. Give it to the button as it is: the button blocks a second press until then. */
  handleAccept: () => Promise<void>
  handleToggleDeclineConfirmation: () => void
  /** Settles when the decline has been reported. Give it to the button as it is, for the same reason. */
  handleConfirmDecline: () => Promise<void>
}

type Overlay = CredentialOverlay<BrandingOverlay> & { presentationFields: Field[] }

const showsConnectionAlert = (contactName: string, goalCode?: string) =>
  Boolean(contactName) && goalCode === 'aries.vc.issue'

// Cached metadata that isn't a string makes the name function throw, which must not lose the outcome.
const readCredentialName = (
  credential: DidCommCredentialExchangeRecord,
  bundleName: string | undefined,
  logger: BifoldLogger
) => {
  try {
    return getEffectiveCredentialName(credential, bundleName)
  } catch (error) {
    logger.warn('Failed to read the credential name', { errorName: errorName(error) })
    return fallbackDefaultCredentialNameValue
  }
}

const useMissingRecordReport = (
  { credentialId, onFailed }: CredentialOfferViewModelArgs,
  credential: DidCommCredentialExchangeRecord | undefined,
  isListLoading: boolean,
  isHeld: boolean
) => {
  const { t } = useTranslation()
  const reportedFor = useRef<string | undefined>(undefined)

  useEffect(() => {
    if (credential || isListLoading) {
      return
    }

    if (isHeld || reportedFor.current === credentialId) {
      return
    }

    reportedFor.current = credentialId
    const error = new BifoldError(
      t('Error.Title1035'),
      t('Error.Message1035'),
      t('CredentialOffer.CredentialNotFound'),
      1035
    )
    onFailed({ operation: 'load', error })
  }, [credential, credentialId, isListLoading, isHeld, t, onFailed])
}

const addOfferToRecord = async (
  credential: DidCommCredentialExchangeRecord,
  {
    getOfferFormatData,
    fillCredentialMetadata,
    setOfferAttributes,
  }: Pick<CredentialOfferServices, 'getOfferFormatData' | 'fillCredentialMetadata' | 'setOfferAttributes'>
) => {
  const { offer, offerAttributes } = await getOfferFormatData(credential.id)
  const offerData = offer?.anoncreds ?? offer?.indy

  if (offerData) {
    await fillCredentialMetadata(credential, { schema_id: offerData.schema_id, cred_def_id: offerData.cred_def_id })
  }

  if (offerAttributes) {
    setOfferAttributes(credential, offerAttributes)
  }
}

const resolveOverlay = async (
  credential: DidCommCredentialExchangeRecord,
  resolveOcaBundle: CredentialOfferServices['resolveOcaBundle'],
  language: string
): Promise<Overlay> => {
  const identifiers = getCredentialIdentifiers(credential)
  const attributes = buildFieldsFromAnonCredsCredential(credential)
  const bundle = await resolveOcaBundle({ identifiers, attributes, language })
  const fields = (bundle?.presentationFields ?? []) as Attribute[]

  return { metaOverlay: bundle?.metaOverlay, presentationFields: fields.filter((field) => field.value) }
}

const usePreparedOffer = (
  credential: DidCommCredentialExchangeRecord | undefined,
  services: CredentialOfferServices,
  logger: BifoldLogger
) => {
  const { i18n } = useTranslation()
  const [isLoading, setLoading] = useState(true)
  const [overlay, setOverlay] = useState<Overlay>({ presentationFields: [] })
  // Not a cleanup: a record that stops being a valid offer starts no run, and the pending one must still end loading.
  const latestRun = useRef(0)
  // A caller may rebuild `services` on every render, so preparing depends on the functions alone.
  const { getOfferFormatData, fillCredentialMetadata, setOfferAttributes, resolveOcaBundle } = services

  useEffect(() => {
    if (!(credential && isValidAnonCredsCredential(credential))) {
      return
    }

    /**
     * FIXME: Formatted data needs to be added to the record in Credo extensions
     * For now the order here matters. The credential preview must be updated to
     * add attributes (since these are not available in the offer).
     * Once the credential is updated the presentation fields can be correctly resolved
     */
    setLoading(true)
    latestRun.current += 1
    const run = latestRun.current
    addOfferToRecord(credential, { getOfferFormatData, fillCredentialMetadata, setOfferAttributes })
      .then(() => resolveOverlay(credential, resolveOcaBundle, i18n.language))
      .then((resolved) => {
        if (run !== latestRun.current) {
          return
        }

        setOverlay(resolved)
        setLoading(false)
      })
      .catch((error) => {
        logger.error('Failed to prepare the credential offer for display', { errorName: errorName(error) })
      })
  }, [
    credential,
    getOfferFormatData,
    fillCredentialMetadata,
    setOfferAttributes,
    resolveOcaBundle,
    i18n.language,
    logger,
  ])

  return { isLoading, overlay }
}

const useAcceptOffer = (
  { credentialId, services, checkNetwork, onAccepted, onFailed }: CredentialOfferViewModelArgs,
  credential: DidCommCredentialExchangeRecord | undefined,
  describeOffer: (record: DidCommCredentialExchangeRecord) => Omit<CredentialOfferResult, 'credentialId'>
) => {
  const { t } = useTranslation()
  const [isAcceptViewVisible, setAcceptViewVisible] = useState(false)
  const { acceptOffer } = services

  const handleAccept = useCallback(async () => {
    if (!credential) {
      return
    }

    try {
      if (!checkNetwork()) {
        return
      }

      setAcceptViewVisible(true)
      await acceptOffer(credential.id)
    } catch (thrown) {
      setAcceptViewVisible(false)
      const error = toBifoldError(thrown, t('Error.Title1024'), t('Error.Message1024'), 1024)
      onFailed({ operation: 'accept', error })
      return
    }

    onAccepted({ credentialId, ...describeOffer(credential) })
  }, [credential, credentialId, checkNetwork, acceptOffer, describeOffer, onAccepted, onFailed, t])

  return { isAcceptViewVisible, handleAccept }
}

// Best effort: the offer is already declined, so a failure here must not reach `onFailed`.
const tellIssuerOfDecline = async (
  credential: DidCommCredentialExchangeRecord,
  { findConnection, sendProblemReport }: Pick<CredentialOfferServices, 'findConnection' | 'sendProblemReport'>,
  t: TFunction,
  logger: BifoldLogger
) => {
  try {
    const connection = await findConnection(credential.connectionId ?? '')
    if (connection) {
      await sendProblemReport(credential.id, t('CredentialOffer.Declined'))
    }
  } catch (error) {
    logger.warn('Failed to tell the issuer the offer was declined', { errorName: errorName(error) })
  }
}

const useDeclineOffer = (
  { credentialId, services, onDeclined, onFailed }: CredentialOfferViewModelArgs,
  credential: DidCommCredentialExchangeRecord | undefined,
  describeOffer: (record: DidCommCredentialExchangeRecord) => Omit<CredentialOfferResult, 'credentialId'>,
  logger: BifoldLogger
) => {
  const { t } = useTranslation()
  const [isDeclineConfirmationVisible, setDeclineConfirmationVisible] = useState(false)
  // A count, as Confirm can be pressed again mid-decline. State, so a rejection reruns the missing-record report.
  const [unrejectedDeclines, setUnrejectedDeclines] = useState(0)
  const { findConnection, declineOffer, sendProblemReport } = services

  useEffect(() => {
    if (!credential) {
      setDeclineConfirmationVisible(false)
    }
  }, [credential])

  const handleToggleDeclineConfirmation = useCallback(() => setDeclineConfirmationVisible((visible) => !visible), [])

  const handleConfirmDecline = useCallback(async () => {
    if (!credential) {
      return
    }

    setUnrejectedDeclines((count) => count + 1)
    try {
      await declineOffer(credential.id)
    } catch (thrown) {
      setUnrejectedDeclines((count) => count - 1)
      // Closed before the failure is reported: iOS shows no second modal over one that is open.
      setDeclineConfirmationVisible(false)
      const error = toBifoldError(thrown, t('Error.Title1025'), t('Error.Message1025'), 1025)
      onFailed({ operation: 'decline', error })
      return
    }

    // Not awaited, and started first so a throwing `onDeclined` can't stop it.
    tellIssuerOfDecline(credential, { findConnection, sendProblemReport }, t, logger)

    setDeclineConfirmationVisible(false)
    onDeclined({ credentialId, ...describeOffer(credential) })
  }, [
    credential,
    credentialId,
    findConnection,
    declineOffer,
    sendProblemReport,
    describeOffer,
    onDeclined,
    onFailed,
    t,
    logger,
  ])

  return {
    isDeclineConfirmationVisible,
    isDeclineHeld: unrejectedDeclines > 0,
    handleToggleDeclineConfirmation,
    handleConfirmDecline,
  }
}

export const useCredentialOfferViewModel = (args: CredentialOfferViewModelArgs): CredentialOfferViewModel => {
  const { credentialId, services } = args
  const { t } = useTranslation()
  const [logger] = useServices([TOKENS.UTIL_LOGGER])
  const credential = useCredentialById(credentialId)
  const { loading: isListLoading } = useCredentials()
  const goalCode = useGoalCode(credential?.connectionId, services.findGoalCode)

  const { isLoading: isPreparing, overlay } = usePreparedOffer(credential, services, logger)
  const contactName = useCredentialConnectionLabel(credential, overlay)

  const describeOffer = useCallback(
    (record: DidCommCredentialExchangeRecord) => ({
      credentialName: readCredentialName(record, overlay.metaOverlay?.name, logger),
      contactName,
    }),
    [overlay, contactName, logger]
  )
  const accept = useAcceptOffer(args, credential, describeOffer)
  const { isDeclineHeld, ...decline } = useDeclineOffer(args, credential, describeOffer, logger)
  useMissingRecordReport(args, credential, isListLoading, accept.isAcceptViewVisible || isDeclineHeld)

  return {
    credential,
    isLoading: credential ? isPreparing : isListLoading,
    fields: overlay.presentationFields,
    contactName,
    headerContactName: contactName || t('ContactDetails.AContact'),
    showsConnectionAlert: showsConnectionAlert(contactName, goalCode),
    ...accept,
    ...decline,
    isDeclineConfirmationVisible: Boolean(credential) && decline.isDeclineConfirmationVisible,
  }
}
