import { useConnectionById, useProofById } from '@bifold/react-hooks'
import { Attribute, Predicate } from '@bifold/oca/build/legacy'
import {
  AcceptProofRequestOptions,
  DidCommCredentialExchangeRecord,
  DidCommProofExchangeRecord,
  DidCommProofState,
} from '@credo-ts/didcomm'
import { TFunction } from 'i18next'
import { MutableRefObject, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { TOKENS, useServices } from '../../container-api'
import {
  arePredicatesSatisfied,
  getCredentialFields,
  getShareBlockers,
  hasMatchForEveryItem,
  isShareBlocked,
  ShareBlockers,
} from '../../state/proof-request/rules'
import { CredentialErrors } from '../../types/credentials'
import { BifoldError } from '../../types/error'
import { CredentialDataForProof, ProofCredentialItems } from '../../types/proof-items'
import { getConnectionName } from '../../utils/helpers'
import { errorName, Failure } from '../failure'
import { FindGoalCode, useGoalCode } from '../useGoalCode'
import { ResolveOcaBundle, useSensitiveAttributeWarning } from './useSensitiveAttributeWarning'

import { toProofRequestResult } from './reports'
import { useCredentialsForRequest } from './useCredentialsForRequest'
import { useOpenQuestion } from './useOpenQuestion'
import { useProofRequestResponses } from './useProofRequestResponses'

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
  /** `declineRequest` has resolved. Final. Can fire after the feature is removed. */
  onDeclined: (result: ProofRequestResult) => void
  /** `declineRequest` has resolved, for a request the user gave up on. Final. Can fire after the feature is removed. */
  onCancelled: (result: ProofRequestResult) => void
  /** At most once for the proof id, however the record changes afterwards. */
  onEndedElsewhere: (result: ProofRequestResult & { state: 'declined' | 'abandoned' }) => void
  /** Can fire more than once. Keep it stable: a new identity reports a missing record again. */
  onFailed: (failure: Failure<'load' | 'share' | 'decline' | 'cancel'>) => void
  /** Without it, no card offers a change. */
  onChooseCredential?: (request: ChooseCredentialRequest) => Promise<ChooseCredentialReply>
  /** The text holds credential values. Never log it. */
  onViewJson?: (json: string) => void
}

export type ShareFormats = NonNullable<AcceptProofRequestOptions['proofFormats']>

type RequestFormatData = { request?: { anoncreds?: unknown; indy?: unknown; presentationExchange?: unknown } }

export type ProofRequestServices = {
  /** Resolves with nothing for a record that isn't `request-received`. Throws when the credentials can't be read. A new identity starts a new lookup. */
  getCredentialsForRequest: (
    proof: DidCommProofExchangeRecord,
    walletCredentials: DidCommCredentialExchangeRecord[]
  ) => Promise<CredentialDataForProof | undefined>
  /** Credo's `getFormatData(proofId)`: the id goes in as a plain string, not in an options object. */
  getRequestFormatData: (proofId: string) => Promise<RequestFormatData>
  acceptRequest: (proofId: string, proofFormats: ShareFormats) => Promise<unknown>
  declineRequest: (proofId: string) => Promise<unknown>
  sendProblemReport: (proofId: string, description: string) => Promise<unknown>
  /** Resolves with nothing when there is none. Called with `''` for a request without a connection. */
  findConnection: (connectionId: string) => Promise<unknown>
  /** Best effort and not awaited. A failure is logged and changes no outcome. */
  deleteConnection: (connectionId: string) => Promise<unknown>
  /** A new identity restarts the sensitive attribute check. */
  resolveOcaBundle: ResolveOcaBundle
  findGoalCode: FindGoalCode
  /** Resolves with nothing when there is none. */
  findInvitation: (receivedInvitationId: string) => Promise<{ label?: string } | undefined>
}

export type ProofRequestViewModelArgs = {
  proofId: string
  services: ProofRequestServices
  /** The user's own names for contacts, by connection id. */
  contactNames: Record<string, string>
  workflowInProgress: boolean
  /** Asked on each Share press, after the record is found. On `false`, nothing happens and nothing is reported. */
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
  connectionId: string | undefined
  /** The credentials for the request are being read. The footer follows this alone. */
  isLoading: boolean
  /** `isLoading` or `workflowInProgress`: the loading view replaces the header and the cards. */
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
  /** Each of these four settles when its outcome has been reported. Give them to the buttons as they are. */
  handleShare: () => Promise<void>
  handleConfirmDecline: () => Promise<void>
  handleCancel: () => Promise<void>
  handleRetryAfterStateError: () => Promise<void>
  handleToggleDeclineConfirmation: () => void
  handleShowShareBlockedDetails: () => void
  handleHideShareBlockedDetails: () => void
  /** Absent without `onViewJson`. */
  handleViewJson?: () => void
}

const useMissingRecordReport = (
  proof: DidCommProofExchangeRecord | undefined,
  onFailed: ProofRequestOutcomeActions['onFailed']
) => {
  const { t } = useTranslation()

  useEffect(() => {
    if (!proof) {
      const error = new BifoldError(
        t('Error.Title1034'),
        t('Error.Message1034'),
        t('ProofRequest.ProofRequestNotFound'),
        1034
      )
      onFailed({ operation: 'load', error })
    }
  }, [proof, t, onFailed])
}

type RecordStateArgs = Pick<ProofRequestViewModelArgs, 'proofId' | 'onEndedElsewhere'> & {
  proof: DidCommProofExchangeRecord | undefined
  contactName: string
  isLocalExit: MutableRefObject<boolean>
  abandonQuestion: () => void
}

const useRecordState = ({
  proofId,
  proof,
  contactName,
  isLocalExit,
  abandonQuestion,
  onEndedElsewhere,
}: RecordStateArgs) => {
  const [isStateErrorVisible, setStateErrorVisible] = useState(false)
  const reportedIds = useRef(new Set<string>())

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
    if (proof.state !== DidCommProofState.Declined && proof.state !== DidCommProofState.Abandoned) {
      setStateErrorVisible(true)
    }
  }, [proof, isLocalExit])

  useEffect(() => {
    const state = proof?.state
    if (state !== DidCommProofState.Declined && state !== DidCommProofState.Abandoned) {
      return
    }
    if (isLocalExit.current || reportedIds.current.has(proofId)) {
      return
    }
    reportedIds.current.add(proofId)
    abandonQuestion()
    onEndedElsewhere({ ...toProofRequestResult(proofId, proof, contactName), state })
  }, [proofId, proof, contactName, isLocalExit, abandonQuestion, onEndedElsewhere])

  const hideStateError = useCallback(() => setStateErrorVisible(false), [])

  return { isStateErrorVisible, hideStateError }
}

const useInvitationLabel = (
  receivedInvitationId: string,
  findInvitation: ProofRequestServices['findInvitation']
): string | undefined => {
  const [logger] = useServices([TOKENS.UTIL_LOGGER])
  const [invitation, setInvitation] = useState<{ label?: string }>()

  useEffect(() => {
    let isMounted = true
    if (invitation) return

    if (!receivedInvitationId) return

    findInvitation(receivedInvitationId)
      .then((found) => {
        if (isMounted && found) setInvitation(found)
      })
      .catch((thrown) =>
        logger.warn('[ProofRequest] Failed to look up the invitation', { errorName: errorName(thrown) })
      )

    return () => {
      isMounted = false
    }
  }, [findInvitation, receivedInvitationId, invitation, logger])

  return invitation?.label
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

export const useProofRequestViewModel = (args: ProofRequestViewModelArgs): ProofRequestViewModel => {
  const { proofId, services, contactNames, workflowInProgress, onFailed, onViewJson } = args
  const { t } = useTranslation()
  const proof = useProofById(proofId)
  const connection = useConnectionById(proof?.connectionId ?? '')
  const contactName = useMemo(() => getConnectionName(connection, contactNames), [connection, contactNames])
  const goalCode = useGoalCode(proof?.connectionId, services.findGoalCode)
  const invitationLabel = useInvitationLabel(proof?.parentThreadId ?? '', services.findInvitation)
  const isLocalExit = useRef(false)
  const { askQuestion, abandonQuestion } = useOpenQuestion()

  const { isStateErrorVisible, hideStateError } = useRecordState({
    proofId,
    proof,
    contactName,
    isLocalExit,
    abandonQuestion,
    onEndedElsewhere: args.onEndedElsewhere,
  })
  useMissingRecordReport(proof, onFailed)
  const credentials = useCredentialsForRequest({
    proofId,
    proof,
    getCredentialsForRequest: services.getCredentialsForRequest,
    onFailed,
    onChooseCredential: args.onChooseCredential,
    askQuestion,
  })
  const { isLoading, retrievedCredentials, activeCredentials } = credentials
  const hasSensitiveAttributes = useSensitiveAttributeWarning(activeCredentials, services.resolveOcaBundle)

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
  })
  const { handleCancel } = responses

  const handleRetryAfterStateError = useCallback(async () => {
    hideStateError()
    await handleCancel()
  }, [hideStateError, handleCancel])

  const [isShareBlockedDetailsVisible, setShareBlockedDetailsVisible] = useState(false)
  const handleShowShareBlockedDetails = useCallback(() => setShareBlockedDetailsVisible(true), [])
  const handleHideShareBlockedDetails = useCallback(() => setShareBlockedDetailsVisible(false), [])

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

  const blockers = getShareBlockers({
    hasMatchForEveryItem: hasMatchForEveryItem(retrievedCredentials),
    arePredicatesSatisfied: arePredicatesSatisfied(activeCredentials, getCredentialFields(retrievedCredentials)),
    hasRevocationOffense: credentials.hasRevocationOffense,
    proofState: proof?.state,
  })

  return {
    connectionId: proof?.connectionId,
    isLoading,
    isLoadingViewVisible: isLoading || workflowInProgress,
    headerContactName: contactName || invitationLabel || t('ContactDetails.AContact'),
    contactName,
    credentialCount: activeCredentials.length,
    missingCards: credentials.missingCards,
    heldCards: credentials.heldCards,
    hasMatches: !!retrievedCredentials,
    isShareBlocked: isShareBlocked(blockers),
    shareBlockedMessage: getShareBlockedMessage(t, blockers, proof?.state),
    isShareBlockedDetailsVisible,
    hasSensitiveAttributes,
    showsConnectionAlert: !isLoading && Boolean(contactName) && goalCode === 'aries.vc.verify',
    isStateErrorVisible,
    stateErrorMessage: t('ProofRequest.ProofRequestStateError', { state: proof?.state }),
    ...responses,
    handleRetryAfterStateError,
    handleShowShareBlockedDetails,
    handleHideShareBlockedDetails,
    handleViewJson: onViewJson ? viewJson : undefined,
  }
}
