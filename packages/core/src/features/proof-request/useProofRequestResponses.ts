import {
  AnonCredsCredentialsForProofRequest,
  AnonCredsRequestedAttributeMatch,
  AnonCredsRequestedPredicateMatch,
} from '@credo-ts/anoncreds'
import { ClaimFormat, DifPexInputDescriptorToCredentials, SubmissionEntryCredential } from '@credo-ts/core'
import { DidCommProofExchangeRecord } from '@credo-ts/didcomm'
import { MutableRefObject, useCallback, useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { TOKENS, useServices } from '../../container-api'
import { BifoldLogger } from '../../services/logger'
import { ProofCredentialItems } from '../../types/proof-items'
import { DescriptorMetadata } from '../../utils/anonCredsProofRequestMapper'
import { errorName, toBifoldError } from '../failure'

import type { ProofRequestServices, ProofRequestViewModelArgs } from './useProofRequestViewModel'
import { toProofRequestResult } from './useRecordReports'

type ShareSelection = {
  retrievedCredentials: AnonCredsCredentialsForProofRequest
  activeCredentials: ProofCredentialItems[]
  descriptorMetadata: DescriptorMetadata | undefined
}

type Translate = (key: string) => string

const getDescriptorRecords = (
  descriptorMetadata: DescriptorMetadata,
  activeCredentialIds: string[],
  t: Translate
): DifPexInputDescriptorToCredentials =>
  Object.fromEntries(
    Object.entries(descriptorMetadata).map(([descriptorId, meta]) => {
      const selected = meta.find((item) => activeCredentialIds.includes(item.record.id))
      if (!selected) {
        throw new Error(t('ProofRequest.CredentialMetadataNotFound'))
      }
      const entry: SubmissionEntryCredential = { claimFormat: ClaimFormat.JwtVc, credentialRecord: selected.record }
      return [descriptorId, [entry]]
    })
  )

const getFirstMatches = (
  matches: Record<string, (AnonCredsRequestedAttributeMatch | AnonCredsRequestedPredicateMatch)[]>,
  activeCredentialIds: string[]
) =>
  Object.fromEntries(
    Object.entries(matches).map(([referent, options]) => [
      referent,
      options.find((match) => activeCredentialIds.includes(match.credentialId)),
    ])
  )

const getShare = (
  request: Awaited<ReturnType<ProofRequestServices['getRequestFormatData']>>['request'],
  { retrievedCredentials, activeCredentials, descriptorMetadata }: ShareSelection,
  t: Translate
) => {
  const activeCredentialIds = activeCredentials.map((item) => item.credId)

  if (request?.presentationExchange) {
    if (!descriptorMetadata) {
      throw new Error(t('ProofRequest.PresentationMetadataNotFound'))
    }
    const credentials = getDescriptorRecords(descriptorMetadata, activeCredentialIds, t)
    return {
      format: 'presentationExchange' as const,
      proofFormats: { presentationExchange: { credentials } },
    }
  }

  const format = request?.anoncreds ? ('anoncreds' as const) : ('indy' as const)
  // Naming one credential for each item stops Credo from choosing for the user.
  const chosen = {
    ...retrievedCredentials,
    attributes: getFirstMatches(retrievedCredentials.attributes, activeCredentialIds),
    predicates: getFirstMatches(retrievedCredentials.predicates, activeCredentialIds),
    selfAttestedAttributes: {},
  }
  return { format, proofFormats: { [format]: chosen } }
}

const deleteOneTimeConnection = (
  connectionId: string | undefined,
  goalCode: string | undefined,
  deleteConnection: ProofRequestServices['deleteConnection'],
  logger: BifoldLogger
) => {
  if (!connectionId || !goalCode?.endsWith('verify.once')) {
    return
  }

  const deletion = async () => {
    await deleteConnection(connectionId)
  }
  // Not awaited: the exchange is over whatever becomes of the connection.
  deletion().catch((thrown) =>
    logger.warn('[ProofRequest] Failed to delete the one-time connection', { errorName: errorName(thrown) })
  )
}

// Best effort: a failure here must not stop or undo the decline, so it never reaches `onFailed`.
const tellVerifierOfDecline = async (send: () => Promise<unknown>, logger: BifoldLogger) => {
  try {
    await send()
  } catch (thrown) {
    logger.warn('[ProofRequest] Failed to tell the verifier the request was declined', {
      errorName: errorName(thrown),
    })
  }
}

type ResponseArgs = Pick<
  ProofRequestViewModelArgs,
  'proofId' | 'services' | 'checkNetwork' | 'onShared' | 'onDeclined' | 'onCancelled' | 'onFailed'
> & {
  proof: DidCommProofExchangeRecord | undefined
  isLoadingViewVisible: boolean
  contactName: string
  goalCode: string | undefined
  retrievedCredentials: AnonCredsCredentialsForProofRequest | undefined
  activeCredentials: ProofCredentialItems[]
  descriptorMetadata: DescriptorMetadata | undefined
  abandonQuestion: () => void
  /** Set when this screen ends the exchange itself, so the record's new state isn't taken for someone else's. */
  isLocalExit: MutableRefObject<boolean>
  /** Taken at the press of a decline or cancel. Released only when `declineRequest` rejects, before `onFailed`. */
  holdReport: () => void
  releaseReport: () => void
}

type GuardedArgs = ResponseArgs & {
  /** Set at the press of Share, Decline or Cancel, and cleared when that press ends without a success. */
  isResponding: MutableRefObject<boolean>
}

const useShare = ({
  proofId,
  proof,
  contactName,
  goalCode,
  retrievedCredentials,
  activeCredentials,
  descriptorMetadata,
  services,
  checkNetwork,
  onShared,
  onFailed,
  abandonQuestion,
  isLoadingViewVisible,
  isResponding,
}: GuardedArgs) => {
  const { t } = useTranslation()
  const [logger] = useServices([TOKENS.UTIL_LOGGER])
  const [isSendingViewVisible, setSendingViewVisible] = useState(false)
  const { getRequestFormatData, acceptRequest, deleteConnection } = services
  // A ref, so that a handler from an earlier render sees it too.
  const isLoadingNow = useRef(isLoadingViewVisible)
  useLayoutEffect(() => {
    isLoadingNow.current = isLoadingViewVisible
  }, [isLoadingViewVisible])

  const handleShare = useCallback(async () => {
    if (!proof || isResponding.current || isLoadingNow.current) {
      return
    }
    isResponding.current = true

    let format: ReturnType<typeof getShare>['format']
    try {
      if (!checkNetwork()) {
        isResponding.current = false
        return
      }

      abandonQuestion()
      setSendingViewVisible(true)
      if (!retrievedCredentials) {
        throw new Error(t('ProofRequest.RequestedCredentialsCouldNotBeFound'))
      }

      const { request } = await getRequestFormatData(proof.id)
      const share = getShare(request, { retrievedCredentials, activeCredentials, descriptorMetadata }, t)
      await acceptRequest(proof.id, share.proofFormats)
      format = share.format
    } catch (thrown) {
      isResponding.current = false
      setSendingViewVisible(false)
      const error = toBifoldError(thrown, t('Error.Title1027'), t('Error.Message1027'), 1027)
      onFailed({ operation: 'share', error })
      return
    }

    deleteOneTimeConnection(proof.connectionId, goalCode, deleteConnection, logger)
    onShared({ ...toProofRequestResult(proofId, proof, contactName), format })
  }, [
    proofId,
    proof,
    contactName,
    goalCode,
    retrievedCredentials,
    activeCredentials,
    descriptorMetadata,
    getRequestFormatData,
    acceptRequest,
    deleteConnection,
    checkNetwork,
    onShared,
    onFailed,
    abandonQuestion,
    isResponding,
    logger,
    t,
  ])

  return { isSendingViewVisible, handleShare }
}

const useDeclineConfirmation = (isResponding: MutableRefObject<boolean>) => {
  const [isDeclineConfirmationVisible, setDeclineConfirmationVisible] = useState(false)
  // Set from what the pressed view showed, so a press handled after the confirmation has closed can't open it again.
  const handleToggleDeclineConfirmation = useCallback(
    () => setDeclineConfirmationVisible(!isDeclineConfirmationVisible && !isResponding.current),
    [isDeclineConfirmationVisible, isResponding]
  )

  return { isDeclineConfirmationVisible, setDeclineConfirmationVisible, handleToggleDeclineConfirmation }
}

const useDecline = ({
  proofId,
  proof,
  contactName,
  goalCode,
  services,
  onDeclined,
  onFailed,
  abandonQuestion,
  isLocalExit,
  holdReport,
  releaseReport,
  isResponding,
}: GuardedArgs) => {
  const { t } = useTranslation()
  const [logger] = useServices([TOKENS.UTIL_LOGGER])
  const { isDeclineConfirmationVisible, setDeclineConfirmationVisible, handleToggleDeclineConfirmation } =
    useDeclineConfirmation(isResponding)
  const { findConnection, sendProblemReport, declineRequest, deleteConnection } = services

  const handleConfirmDecline = useCallback(async () => {
    if (!proof || isResponding.current) {
      return
    }

    isResponding.current = true
    isLocalExit.current = true
    abandonQuestion()
    holdReport()

    try {
      await declineRequest(proof.id)
    } catch (thrown) {
      isResponding.current = false
      releaseReport()
      // Closed before the failure is reported: iOS shows no second modal over one that is open.
      setDeclineConfirmationVisible(false)
      const error = toBifoldError(thrown, t('Error.Title1028'), t('Error.Message1028'), 1028)
      onFailed({ operation: 'decline', error })
      return
    }

    const tellVerifier = async () => {
      if (await findConnection(proof.connectionId ?? '')) {
        await sendProblemReport(proof.id, t('ProofRequest.Declined'))
      }
    }
    // Not awaited, and started first so a throwing `onDeclined` can't stop it. The report is sent before the
    // connection is removed.
    tellVerifierOfDecline(tellVerifier, logger).then(() =>
      deleteOneTimeConnection(proof.connectionId, goalCode, deleteConnection, logger)
    )

    // Set, not toggled: Cancel on the loading view declines with the confirmation closed.
    setDeclineConfirmationVisible(false)
    onDeclined(toProofRequestResult(proofId, proof, contactName))
  }, [
    proofId,
    proof,
    contactName,
    goalCode,
    findConnection,
    sendProblemReport,
    declineRequest,
    deleteConnection,
    onDeclined,
    onFailed,
    abandonQuestion,
    isLocalExit,
    holdReport,
    releaseReport,
    isResponding,
    setDeclineConfirmationVisible,
    logger,
    t,
  ])

  return { isDeclineConfirmationVisible, handleToggleDeclineConfirmation, handleConfirmDecline }
}

const useCancel = ({
  proofId,
  proof,
  contactName,
  goalCode,
  services,
  onCancelled,
  onFailed,
  abandonQuestion,
  isLocalExit,
  holdReport,
  releaseReport,
  isResponding,
}: GuardedArgs) => {
  const { t } = useTranslation()
  const [logger] = useServices([TOKENS.UTIL_LOGGER])
  const [isCancelledViewVisible, setCancelledViewVisible] = useState(false)
  const { sendProblemReport, declineRequest, deleteConnection } = services

  const handleCancel = useCallback(async () => {
    if (!proof || isResponding.current) {
      return
    }

    isResponding.current = true
    isLocalExit.current = true
    abandonQuestion()
    setCancelledViewVisible((visible) => !visible)
    holdReport()

    // Sent first: without a connection, Credo rejects a report once the record is declined.
    await tellVerifierOfDecline(() => sendProblemReport(proof.id, t('ProofRequest.Declined')), logger)
    try {
      await declineRequest(proof.id)
    } catch (thrown) {
      isResponding.current = false
      releaseReport()
      // Closed before the failure is reported, as the decline confirmation is.
      setCancelledViewVisible(false)
      const error = toBifoldError(thrown, t('Error.Title1028'), t('Error.Message1028'), 1028)
      onFailed({ operation: 'cancel', error })
      return
    }

    deleteOneTimeConnection(proof.connectionId, goalCode, deleteConnection, logger)
    onCancelled(toProofRequestResult(proofId, proof, contactName))
  }, [
    proofId,
    proof,
    contactName,
    goalCode,
    sendProblemReport,
    declineRequest,
    deleteConnection,
    onCancelled,
    onFailed,
    abandonQuestion,
    isLocalExit,
    holdReport,
    releaseReport,
    isResponding,
    logger,
    t,
  ])

  return { isCancelledViewVisible, handleCancel }
}

export const useProofRequestResponses = (args: ResponseArgs) => {
  // One for the three, and a ref: two presses can come before a render.
  const isResponding = useRef(false)
  const guarded = { ...args, isResponding }

  return { ...useShare(guarded), ...useDecline(guarded), ...useCancel(guarded) }
}
