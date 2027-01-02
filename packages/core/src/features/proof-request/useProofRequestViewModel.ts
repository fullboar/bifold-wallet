import { useProofById, useProofs } from '@bifold/react-hooks'
import { Attribute, Predicate } from '@bifold/oca/build/legacy'
import { AnonCredsCredentialsForProofRequest } from '@credo-ts/anoncreds'
import {
  AcceptProofRequestOptions,
  DidCommCredentialExchangeRecord,
  DidCommProofExchangeRecord,
  DidCommProofState,
} from '@credo-ts/didcomm'
import { TFunction } from 'i18next'
import { useCallback, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import {
  arePredicatesSatisfied,
  getCredentialFields,
  getShareBlockers,
  hasKeyForEveryField,
  hasMatchForEveryItem,
  hasRecordForEveryDescriptor,
  isShareBlocked,
  ShareBlockers,
} from '../../state/proof-request/rules'
import { CredentialErrors } from '../../types/credentials'
import { CredentialDataForProof, ProofCredentialItems } from '../../types/proof-items'
import { Failure } from '../failure'
import type { ProofRequestAcceptActions } from '../proof-request-accept/useProofRequestAcceptViewModel'
import { FindGoalCode } from '../useGoalCode'
import { ResolveOcaBundle, useSensitiveAttributeWarning } from './useSensitiveAttributeWarning'

import { useCredentialsForRequest } from './useCredentialsForRequest'
import { useOpenQuestion } from './useOpenQuestion'
import { useProofRequestResponses } from './useProofRequestResponses'
import { useEndedElsewhereReport, useMissingRecordReport, useReportHold, useStateError } from './useRecordReports'
import { useRequester } from './useRequester'

export type ProofRequestResult = { proofId: string; connectionId?: string; contactName?: string }

export type ChooseCredentialRequest = {
  proofId: string
  selectedCredentialId: string
  alternativeCredentialIds: string[]
}

export type ChooseCredentialReply = { status: 'chosen'; credentialId: string } | { status: 'cancelled' }

export type ProofRequestOutcomeActions = {
  /** `acceptRequest` has resolved. Deleting a one-time connection has started. Can fire after the feature is removed. */
  onShared: (result: ProofRequestResult & { format: 'anoncreds' | 'indy' | 'presentationExchange' }) => void
  /**
   * `declineRequest` has resolved. Final. Telling the verifier and deleting a one-time connection follow and are not
   * awaited, so don't shut the agent down here. Can fire after the feature is removed.
   */
  onDeclined: (result: ProofRequestResult) => void
  /** `declineRequest` has resolved, for a request the user gave up on. Final. Can fire after the feature is removed. */
  onCancelled: (result: ProofRequestResult) => void
  /** At most once for each proof id while the feature stays mounted, however the record changes afterwards. */
  onEndedElsewhere: (result: ProofRequestResult & { state: 'declined' | 'abandoned' }) => void
  /**
   * Can fire more than once, and after the feature is removed. A missing record (1034) is reported at most once, and
   * can follow a failed `share`, `decline` or `cancel`. A `decline` or `cancel` fails only when `declineRequest` rejects.
   */
  onFailed: (failure: Failure<'load' | 'share' | 'decline' | 'cancel'>) => void
  /** Without it, no card offers a change. */
  onChooseCredential?: (request: ChooseCredentialRequest) => Promise<ChooseCredentialReply>
  /** The text holds credential values. Never log it. */
  onViewJson?: (json: string) => void
}

export type ProofRequestActions = ProofRequestOutcomeActions & ProofRequestAcceptActions

export type ShareFormats = NonNullable<AcceptProofRequestOptions['proofFormats']>

type RequestFormatData = { request?: { anoncreds?: unknown; indy?: unknown; presentationExchange?: unknown } }

type KeyedCard = CredentialDataForProof['groupedProof'][number] &
  ({ attributes?: undefined } | { attributeKeys: string[] }) &
  ({ predicates?: undefined } | { predicateKeys: string[] })

/** What a lookup resolves with: the request's key for each item on a card. */
export type KeyedCredentialData = Omit<CredentialDataForProof, 'groupedProof'> & { groupedProof: KeyedCard[] }

export type ProofRequestServices = {
  /** Resolves with nothing for a record that isn't `request-received`. Throws when the credentials can't be read. A new identity starts a new lookup. */
  getCredentialsForRequest: (
    proof: DidCommProofExchangeRecord,
    walletCredentials: DidCommCredentialExchangeRecord[]
  ) => Promise<KeyedCredentialData | undefined>
  /** Credo's `getFormatData`. */
  getRequestFormatData: (proofId: string) => Promise<RequestFormatData>
  acceptRequest: (proofId: string, proofFormats: ShareFormats) => Promise<unknown>
  declineRequest: (proofId: string) => Promise<unknown>
  /** Best effort. A failure is logged and changes no outcome. */
  sendProblemReport: (proofId: string, description: string) => Promise<unknown>
  /**
   * Resolves with nothing when there is none. Called with `''` for a request without a connection. A decline calls it
   * after `declineRequest` has resolved, and a failure is logged and changes no outcome.
   */
  findConnection: (connectionId: string) => Promise<unknown>
  /** Best effort and not awaited. A failure is logged and changes no outcome. */
  deleteConnection: (connectionId: string) => Promise<unknown>
  /** A new identity restarts the sensitive attribute check. */
  resolveOcaBundle: ResolveOcaBundle
  findGoalCode: FindGoalCode
  findInvitation: (receivedInvitationId: string) => Promise<{ label?: string } | undefined>
}

export type ProofRequestViewModelArgs = {
  /** One mounting handles one proof request. For another id, mount again: the default view does this with a key. */
  proofId: string
  services: ProofRequestServices
  /** The user's own names for contacts, by connection id. */
  contactNames: Record<string, string>
  workflowInProgress: boolean
  /** Asked when a Share press starts, after the record is found. On `false`, nothing happens or is reported. */
  checkNetwork: () => boolean
} & ProofRequestOutcomeActions

export type ProofRequestCard = {
  item: ProofCredentialItems
  displayItems: (Attribute | Predicate)[]
  errors: CredentialErrors[]
  /** Only when the credential has alternatives and `onChooseCredential` was passed. */
  handleChooseCredential?: () => void
}

export type ProofRequestViewModel = {
  /** False while the record is missing. The view then draws none of the request's controls. */
  hasRecord: boolean
  connectionId: string | undefined
  /** Reading the request's credentials or, without a record, the proof list. */
  isLoading: boolean
  /** `isLoading` or `workflowInProgress`: the loading view replaces the header, the cards and the buttons. */
  isLoadingViewVisible: boolean
  /** The contact name, then the invitation's label, then "a contact". */
  headerContactName: string
  contactName: string
  credentialCount: number
  missingCards: ProofRequestCard[]
  heldCards: ProofRequestCard[]
  /** False when nothing was retrieved. Decline is then the primary button. */
  hasMatches: boolean
  isShareBlocked: boolean
  shareBlockedMessage: string
  isShareBlockedDetailsVisible: boolean
  hasSensitiveAttributes: boolean
  showsConnectionAlert: boolean
  isSendingViewVisible: boolean
  isDeclineConfirmationVisible: boolean
  isCancelledViewVisible: boolean
  isStateErrorVisible: boolean
  stateErrorMessage: string
  /**
   * Each of these four settles when its outcome has been reported. Give them to the buttons as they are. While Share,
   * Decline or Cancel is running, or has succeeded, a call of any of the three does nothing and settles at once.
   * Share does nothing while the proof request is loading.
   */
  handleShare: () => Promise<void>
  handleConfirmDecline: () => Promise<void>
  handleCancel: () => Promise<void>
  handleRetryAfterStateError: () => Promise<void>
  /** Closes an open confirmation. Opens a closed one, unless Share, Decline or Cancel is running or has succeeded. */
  handleToggleDeclineConfirmation: () => void
  handleShowShareBlockedDetails: () => void
  handleHideShareBlockedDetails: () => void
  /** Absent without `onViewJson`. */
  handleViewJson?: () => void
}

const getShareBlockedMessage = (
  t: TFunction<'translation', undefined>,
  blockers: ShareBlockers,
  proofState: DidCommProofState | undefined
) => {
  const reasons = [
    blockers.hasCredentialError && t('ProofRequest.CredentialIsMissing'),
    blockers.hasSatisfiedPredicateError && t('ProofRequest.ProofRequestPredicateError'),
    blockers.hasRevokedOffense && t('ProofRequest.CredentialForProofIsRevoked'),
    blockers.hasProofStateReceivedError && t('ProofRequest.ProofRequestStateError', { state: proofState }),
  ]
  const bullets = reasons
    .filter(Boolean)
    .map((reason) => `\n \u2022 ${reason}`)
    .join('')

  return `${t('ProofRequest.YouCantRespondReasons')}\n${bullets}\n\n${t('ProofRequest.PleaseAddress')}`
}

const useShareBlock = (
  proofState: DidCommProofState | undefined,
  {
    retrievedCredentials,
    activeCredentials,
    descriptorMetadata,
    hasRevocationOffense,
    lookupCards,
  }: {
    retrievedCredentials: AnonCredsCredentialsForProofRequest | undefined
    activeCredentials: ProofCredentialItems[]
    descriptorMetadata: CredentialDataForProof['descriptorMetadata']
    hasRevocationOffense: boolean
    lookupCards: ProofCredentialItems[]
  }
) => {
  const { t } = useTranslation()
  const [isShareBlockedDetailsVisible, setShareBlockedDetailsVisible] = useState(false)
  const handleShowShareBlockedDetails = useCallback(() => setShareBlockedDetailsVisible(true), [])
  const handleHideShareBlockedDetails = useCallback(() => setShareBlockedDetailsVisible(false), [])

  const blockers = getShareBlockers({
    hasMatchForEveryItem:
      hasMatchForEveryItem(retrievedCredentials) &&
      hasKeyForEveryField(lookupCards) &&
      hasRecordForEveryDescriptor(descriptorMetadata, activeCredentials, retrievedCredentials),
    arePredicatesSatisfied: arePredicatesSatisfied(activeCredentials, getCredentialFields(retrievedCredentials)),
    hasRevocationOffense,
    proofState,
  })

  return {
    isShareBlocked: isShareBlocked(blockers),
    shareBlockedMessage: getShareBlockedMessage(t, blockers, proofState),
    isShareBlockedDetailsVisible,
    handleShowShareBlockedDetails,
    handleHideShareBlockedDetails,
  }
}

const useViewJson = (
  onViewJson: ProofRequestOutcomeActions['onViewJson'],
  proof: DidCommProofExchangeRecord | undefined,
  retrievedCredentials: AnonCredsCredentialsForProofRequest | undefined
) => {
  const viewJson = useCallback(
    () =>
      onViewJson?.(
        '"proof":' +
          JSON.stringify(proof, null, 2) +
          '\n"retrievedCredentials":' +
          JSON.stringify(retrievedCredentials, null, 2)
      ),
    [onViewJson, proof, retrievedCredentials]
  )

  return onViewJson ? viewJson : undefined
}

// Without a record there are no credentials to read, so the proof list's loading counts instead.
const useRecordLoading = (proof: DidCommProofExchangeRecord | undefined, isCredentialsLoading: boolean) => {
  const { loading: isListLoading } = useProofs()

  return { isListLoading, isLoading: proof ? isCredentialsLoading : isListLoading }
}

type BoxVisibility = 'isStateErrorVisible' | 'isShareBlockedDetailsVisible' | 'isDeclineConfirmationVisible'

// A box left open would still be about a request that isn't there.
const getRecordVisibility = (
  proof: DidCommProofExchangeRecord | undefined,
  boxes: Pick<ProofRequestViewModel, BoxVisibility>
) => {
  const hasRecord = Boolean(proof)

  return {
    hasRecord,
    isStateErrorVisible: hasRecord && boxes.isStateErrorVisible,
    isShareBlockedDetailsVisible: hasRecord && boxes.isShareBlockedDetailsVisible,
    isDeclineConfirmationVisible: hasRecord && boxes.isDeclineConfirmationVisible,
  }
}

export const useProofRequestViewModel = (args: ProofRequestViewModelArgs): ProofRequestViewModel => {
  const { proofId, services, contactNames, workflowInProgress, onFailed } = args
  const proof = useProofById(proofId)
  const { contactName, headerContactName, goalCode } = useRequester(proof, contactNames, services)
  const isLocalExit = useRef(false)
  const { askQuestion, abandonQuestion } = useOpenQuestion()
  const reportHold = useReportHold()

  const { isStateErrorVisible, stateErrorMessage, hideStateError } = useStateError(proof, isLocalExit)
  useEndedElsewhereReport({
    proofId,
    proof,
    contactName,
    isLocalExit,
    ...reportHold,
    abandonQuestion,
    onEndedElsewhere: args.onEndedElsewhere,
  })
  const credentials = useCredentialsForRequest({
    proofId,
    proof,
    getCredentialsForRequest: services.getCredentialsForRequest,
    onFailed,
    onChooseCredential: args.onChooseCredential,
    askQuestion,
  })
  const { retrievedCredentials, activeCredentials } = credentials
  const { isListLoading, isLoading } = useRecordLoading(proof, credentials.isLoading)
  const hasSensitiveAttributes = useSensitiveAttributeWarning(activeCredentials, services.resolveOcaBundle)
  const isLoadingViewVisible = isLoading || workflowInProgress

  const responses = useProofRequestResponses({
    ...args,
    proof,
    contactName,
    goalCode,
    retrievedCredentials,
    activeCredentials,
    descriptorMetadata: credentials.descriptorMetadata,
    abandonQuestion,
    isLocalExit,
    ...reportHold,
    isLoadingViewVisible,
  })
  const { handleCancel } = responses
  const isHeld = responses.isSendingViewVisible || reportHold.isReportHeld
  useMissingRecordReport({ proofId, proof, isListLoading, isHeld, onFailed })

  const handleRetryAfterStateError = useCallback(async () => {
    hideStateError()
    await handleCancel()
  }, [hideStateError, handleCancel])

  const shareBlock = useShareBlock(proof?.state, credentials)
  const handleViewJson = useViewJson(args.onViewJson, proof, retrievedCredentials)

  return {
    connectionId: proof?.connectionId,
    isLoading,
    isLoadingViewVisible,
    headerContactName,
    contactName,
    credentialCount: activeCredentials.length,
    missingCards: credentials.missingCards,
    heldCards: credentials.heldCards,
    hasMatches: !!retrievedCredentials,
    hasSensitiveAttributes,
    showsConnectionAlert: !isLoading && Boolean(contactName) && goalCode === 'aries.vc.verify',
    stateErrorMessage,
    ...shareBlock,
    ...responses,
    ...getRecordVisibility(proof, { isStateErrorVisible, ...shareBlock, ...responses }),
    handleRetryAfterStateError,
    handleViewJson,
  }
}
