import { TFunction } from 'i18next'
import { MutableRefObject, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { TOKENS, useServices } from '../../container-api'
import { OpenIDCredentialRecord } from '../../modules/openid/credentialRecord'
import { getCredentialForDisplay } from '../../modules/openid/display'
import { formatOpenIdProofRequest } from '../../modules/openid/displayProof'
import { OpenIDShareAnswer, OpenIDShareError, OpenIDShareFailure } from '../../modules/openid/resolverProof'
import { FormattedSubmission, OpenId4VPRequestRecord, SelectedCredentialsFormat } from '../../modules/openid/types'
import { BifoldLogger } from '../../services/logger'
import { BifoldError } from '../../types/error'
import { buildFieldsFromW3cCredsCredential } from '../../utils/oca'
import { errorName, Failure } from '../failure'
import { AskQuestion, useOpenQuestion } from '../proof-request/useOpenQuestion'

import { OpenIDProofRequestServices } from './createOpenIDProofRequestServices'
import {
  getOpenIDEntryCredentials,
  getOpenIDSelection,
  hasMoreThanOneSubject,
  OpenIDCredentialChoiceFact,
} from './rules'

export type OpenIDProofRequestResult = { verifierHostName?: string }

export type OpenIDChooseCredentialRequest = {
  /** A presentation exchange input descriptor id, or a DCQL credential query id. */
  entryId: string
  selectedCredentialId: string
  /** Stored credential ids that can answer the entry, and the selected one. */
  alternativeCredentialIds: string[]
}

export type OpenIDChooseCredentialReply = { status: 'chosen'; credentialId: string } | { status: 'cancelled' }

export type OpenIDProofRequestOutcomeActions = {
  /** The send has resolved. Can fire after the feature is removed. */
  onShared: (result: OpenIDProofRequestResult) => void
  /** Final. Nothing is sent to the verifier. */
  onDeclined: (result: OpenIDProofRequestResult) => void
  /** Dismiss. Final. Nothing is sent to the verifier. */
  onCancelled: (result: OpenIDProofRequestResult) => void
  /** The verifier returned an address. Fires straight before that send's `onShared` or `onFailed`. */
  onRedirect: (result: { url: string }) => void
  /** After `share`, the request stays and can be sent again or declined. */
  onFailed: (failure: Failure<'load' | 'share'>) => void
  onChooseCredential?: (request: OpenIDChooseCredentialRequest) => Promise<OpenIDChooseCredentialReply>
}

export type OpenIDProofRequestViewModelArgs = {
  /** One mounting handles one request. The default view keys by this object. */
  request: OpenId4VPRequestRecord
  services: OpenIDProofRequestServices
} & OpenIDProofRequestOutcomeActions

export type OpenIDProofRequestViewModel = {
  /** Each entry lists only its loaded credentials. */
  submission: FormattedSubmission | undefined
  credentials: OpenIDCredentialRecord[]
  /** Undefined: offer Dismiss, not Send and Decline. */
  selection: SelectedCredentialsFormat | undefined
  verifierHostName: string | undefined
  areButtonsEnabled: boolean
  isSentViewVisible: boolean
  isDeclineConfirmationVisible: boolean
  handleShare: () => Promise<void>
  handleToggleDeclineConfirmation: () => void
  handleConfirmDecline: () => void
  handleDismiss: () => void
  handleChooseCredential: ((entryId: string, selectedCredentialId: string) => void) | undefined
}

type Operation = 'idle' | 'confirming' | 'sending' | 'sent' | 'declined' | 'cancelled'

type LoadFailure = { thrown: unknown }

type PreparedRequest = {
  submission?: FormattedSubmission
  /** Set when there is something to look up. */
  entryCredentials?: ReturnType<typeof getOpenIDEntryCredentials>
  failure?: LoadFailure
}

type Lookup = { records: Map<string, OpenIDCredentialRecord>; failures: Map<string, unknown> }

class CredentialNotFoundError extends Error {}

class MultipleSubjectsError extends Error {}

// Nothing more is asked of the user once they send, decline or dismiss.
const isAnswered = (operation: Operation) => operation !== 'idle' && operation !== 'confirming'

const toLoadError = (t: TFunction, thrown: unknown) =>
  new BifoldError(t('Error.Title1043'), t('Error.Message1043'), errorName(thrown) || 'Error', 1043)

const shareFailureSentence = (failure: OpenIDShareFailure) => {
  switch (failure.reason) {
    case 'selection-mismatch':
      return "The chosen credentials don't match the request."
    case 'refused':
      return `The verifier answered with an error: status ${failure.status}.`
    default:
      return `The answer couldn't be built or sent: ${failure.className || 'Error'}.`
  }
}

const toShareError = (t: TFunction, thrown: unknown) => {
  const failure: OpenIDShareFailure =
    thrown instanceof OpenIDShareError ? thrown.failure : { reason: 'not-sent', className: errorName(thrown) }
  return new BifoldError(t('Error.Title1027'), t('Error.Message1027'), shareFailureSentence(failure), 1027)
}

// The selection keeps one entry for an id and the display draws one, so they must agree.
const expectOneListPerId = ({ entries }: FormattedSubmission) => {
  const listed = new Map<string, string>()
  entries.forEach(({ inputDescriptorId, credentials }) => {
    const ids = JSON.stringify(credentials.map(({ id }) => id))
    if ((listed.get(inputDescriptorId) ?? ids) !== ids) {
      throw new Error('Entries that share an id list different credentials')
    }
    listed.set(inputDescriptorId, ids)
  })
}

const prepareRequest = (request: OpenId4VPRequestRecord): PreparedRequest => {
  try {
    const submission = formatOpenIdProofRequest(request)
    if (!submission?.areAllSatisfied || submission.entries.length === 0) {
      return { submission }
    }

    expectOneListPerId(submission)
    const entryCredentials = getOpenIDEntryCredentials(submission)
    // #74: a descriptor named "entries" loads nothing.
    return { submission, entryCredentials: entryCredentials.entries ? undefined : entryCredentials }
  } catch (thrown) {
    return { failure: { thrown } }
  }
}

const loadCredential = async (id: string, getCredentialById: OpenIDProofRequestServices['getCredentialById']) => {
  const record = await getCredentialById(id)
  if (!record) {
    throw new CredentialNotFoundError()
  }

  const display = getCredentialForDisplay(record)
  if (hasMoreThanOneSubject(display)) {
    throw new MultipleSubjectsError()
  }

  // Throws for a credential the screen couldn't list.
  buildFieldsFromW3cCredsCredential(display)
  return record
}

const lookUpCredentials = async (
  ids: string[],
  getCredentialById: OpenIDProofRequestServices['getCredentialById'],
  logger: BifoldLogger
): Promise<Lookup> => {
  const lookup: Lookup = { records: new Map(), failures: new Map() }

  await Promise.all(
    ids.map(async (id) => {
      try {
        lookup.records.set(id, await loadCredential(id, getCredentialById))
      } catch (thrown) {
        logger.warn('Failed to load a credential for an OpenID proof request', { errorName: errorName(thrown) })
        lookup.failures.set(id, thrown)
      }
    })
  )

  return lookup
}

const useCredentialLookup = (
  request: OpenId4VPRequestRecord,
  entryCredentials: PreparedRequest['entryCredentials'],
  getCredentialById: OpenIDProofRequestServices['getCredentialById'],
  logger: BifoldLogger
) => {
  const [lookup, setLookup] = useState<Lookup & { request: OpenId4VPRequestRecord }>()

  useEffect(() => {
    if (!entryCredentials) {
      return
    }

    let isReplaced = false
    const ids = Object.values(entryCredentials).flatMap((matches) => matches.map(({ id }) => id))
    lookUpCredentials([...new Set(ids)], getCredentialById, logger).then((found) => {
      if (!isReplaced) {
        setLookup({ request, ...found })
      }
    })

    return () => {
      isReplaced = true
    }
  }, [request, entryCredentials, getCredentialById, logger])

  return lookup?.request === request ? lookup : undefined
}

const listLoaded = (submission: FormattedSubmission, records?: Lookup['records']): FormattedSubmission => ({
  ...submission,
  entries: submission.entries.map((entry) => ({
    ...entry,
    credentials: entry.credentials.filter(({ id }) => records?.has(id)),
  })),
})

const usePreparedRequest = (request: OpenId4VPRequestRecord, logger: BifoldLogger) => {
  const prepared = useMemo(() => prepareRequest(request), [request])

  useEffect(() => {
    if (prepared.failure) {
      const { thrown } = prepared.failure
      logger.error('Failed to prepare an OpenID proof request', { errorName: errorName(thrown) })
    }
  }, [prepared, logger])

  return prepared
}

// Every selected credential has to be loaded. Otherwise there is nothing to send.
const useCheckedSelection = (
  prepared: PreparedRequest,
  lookup: Lookup | undefined,
  selection: SelectedCredentialsFormat | undefined
) => {
  const missingId = Object.values(selection ?? {}).find(({ id }) => !lookup?.records.has(id))?.id
  const isMissing = missingId !== undefined
  const failure = useMemo(
    () => (isMissing ? { thrown: lookup?.failures.get(missingId) } : prepared.failure),
    [prepared, lookup, missingId, isMissing]
  )

  return isMissing ? { failure } : { failure, selection, workedLookup: lookup }
}

const useRequestCredentials = (
  request: OpenId4VPRequestRecord,
  getCredentialById: OpenIDProofRequestServices['getCredentialById'],
  logger: BifoldLogger
) => {
  const prepared = usePreparedRequest(request, logger)
  const { entryCredentials } = prepared
  const lookup = useCredentialLookup(request, entryCredentials, getCredentialById, logger)
  const [choices, setChoices] = useState<OpenIDCredentialChoiceFact[]>([])
  const addChoice = useCallback((choice: OpenIDCredentialChoiceFact) => setChoices((prev) => [...prev, choice]), [])

  const selection = useMemo(
    () => getOpenIDSelection({ request, entryCredentials, choices, hasFoundRecord: lookup !== undefined }),
    [request, entryCredentials, choices, lookup]
  )
  const submission = useMemo(
    () => prepared.submission && listLoaded(prepared.submission, lookup?.records),
    [prepared, lookup]
  )
  const credentials = useMemo(() => Array.from(lookup?.records.values() ?? []), [lookup])

  return { submission, credentials, addChoice, ...useCheckedSelection(prepared, lookup, selection) }
}

// iOS shows no second modal over one that is open, so the report waits for the confirmation to close.
const useLoadFailureReport = (
  onFailed: OpenIDProofRequestOutcomeActions['onFailed'],
  { failure, workedLookup }: { failure?: LoadFailure; workedLookup?: Lookup },
  operation: MutableRefObject<Operation>,
  isConfirmationOpen: boolean
) => {
  const { t } = useTranslation()
  const isSettled = useRef(false)

  // A lookup that works lets a later failure be reported.
  useEffect(() => {
    if (workedLookup) {
      isSettled.current = false
    }
  }, [workedLookup])

  useEffect(() => {
    if (!failure || isSettled.current) {
      return
    }

    const isMoot = isAnswered(operation.current)
    if (!isMoot && isConfirmationOpen) {
      return
    }

    isSettled.current = true
    if (!isMoot) {
      onFailed({ operation: 'load', error: toLoadError(t, failure.thrown) })
    }
  }, [failure, operation, isConfirmationOpen, onFailed, t])

  return isSettled
}

type Shared = {
  operation: MutableRefObject<Operation>
  abandonQuestion: () => void
  logger: BifoldLogger
}

const useLeaveRequest = (
  { request, onDeclined, onCancelled }: OpenIDProofRequestViewModelArgs,
  { operation, abandonQuestion }: Shared
) => {
  const [isDeclineConfirmationVisible, setDeclineConfirmationVisible] = useState(false)
  const { verifierHostName } = request

  const handleToggleDeclineConfirmation = useCallback(() => {
    if (isAnswered(operation.current)) {
      return
    }

    const isOpening = operation.current === 'idle'
    operation.current = isOpening ? 'confirming' : 'idle'
    setDeclineConfirmationVisible(isOpening)
  }, [operation])

  const handleConfirmDecline = useCallback(() => {
    if (operation.current !== 'confirming') {
      return
    }

    operation.current = 'declined'
    abandonQuestion()
    setDeclineConfirmationVisible(false)
    onDeclined({ verifierHostName })
  }, [operation, abandonQuestion, onDeclined, verifierHostName])

  const handleDismiss = useCallback(() => {
    if (operation.current !== 'idle') {
      return
    }

    operation.current = 'cancelled'
    abandonQuestion()
    onCancelled({ verifierHostName })
  }, [operation, abandonQuestion, onCancelled, verifierHostName])

  return { isDeclineConfirmationVisible, handleToggleDeclineConfirmation, handleConfirmDecline, handleDismiss }
}

const addressOf = (thrown: unknown) => {
  const redirectUri = (thrown as { redirectUri?: unknown } | null | undefined)?.redirectUri
  return typeof redirectUri === 'string' ? redirectUri : undefined
}

const reportRedirect = (
  url: string | undefined,
  onRedirect: OpenIDProofRequestOutcomeActions['onRedirect'],
  logger: BifoldLogger
) => {
  if (!url) {
    return
  }

  // A throw here must not cost the send its outcome.
  try {
    onRedirect({ url })
  } catch (thrown) {
    logger.error('Failed to report the address from a verifier', { errorName: errorName(thrown) })
  }
}

const useSendProof = (
  { request, services, onShared, onRedirect, onFailed }: OpenIDProofRequestViewModelArgs,
  selection: SelectedCredentialsFormat | undefined,
  { operation, abandonQuestion, logger }: Shared,
  isLoadReportSettled: MutableRefObject<boolean>
) => {
  const { t } = useTranslation()
  // Stays set after a send that worked.
  const [isSendHeld, setSendHeld] = useState(false)
  const [isSentViewVisible, setSentViewVisible] = useState(false)
  const { sharePresentation } = services

  const reportFailure = useCallback(
    (thrown: unknown) => {
      operation.current = 'idle'
      // The app's error window holds one error, so a later 1043 would replace this send's 1027.
      isLoadReportSettled.current = true
      setSendHeld(false)
      reportRedirect(addressOf(thrown), onRedirect, logger)
      onFailed({ operation: 'share', error: toShareError(t, thrown) })
    },
    [operation, isLoadReportSettled, onRedirect, onFailed, logger, t]
  )

  const handleShare = useCallback(async () => {
    if (operation.current !== 'idle' || !selection) {
      return
    }

    operation.current = 'sending'
    abandonQuestion()
    setSendHeld(true)
    let answer: OpenIDShareAnswer
    try {
      answer = await sharePresentation(request, selection)
    } catch (thrown) {
      reportFailure(thrown)
      return
    }

    operation.current = 'sent'
    setSentViewVisible(true)
    reportRedirect(answer.redirectUri, onRedirect, logger)
    onShared({ verifierHostName: request.verifierHostName })
  }, [request, selection, operation, abandonQuestion, sharePresentation, reportFailure, onRedirect, onShared, logger])

  return { isSendHeld, isSentViewVisible, handleShare }
}

const useChooseCredential = (
  { request, onChooseCredential }: OpenIDProofRequestViewModelArgs,
  { submission, addChoice }: ReturnType<typeof useRequestCredentials>,
  askQuestion: AskQuestion,
  { operation, logger }: Shared
) => {
  const handleChooseCredential = useCallback(
    (entryId: string, selectedCredentialId: string) => {
      if (operation.current !== 'idle') {
        return
      }

      const entry = submission?.entries.find(({ inputDescriptorId }) => inputDescriptorId === entryId)
      if (!onChooseCredential || !entry) {
        return
      }

      const alternativeCredentialIds = entry.credentials.map(({ id }) => id)
      askQuestion(
        () => onChooseCredential({ entryId, selectedCredentialId, alternativeCredentialIds }),
        (reply) => {
          if (reply.status !== 'chosen') {
            return
          }
          if (!alternativeCredentialIds.includes(reply.credentialId)) {
            logger.warn('A credential that was not offered was chosen for an OpenID proof request')
            return
          }
          addChoice({ request, entryId, credentialId: reply.credentialId })
        },
        (thrown) => {
          logger.warn('Failed to choose a credential for an OpenID proof request', { errorName: errorName(thrown) })
        }
      )
    },
    [request, submission, onChooseCredential, addChoice, askQuestion, operation, logger]
  )

  return onChooseCredential ? handleChooseCredential : undefined
}

export const useOpenIDProofRequestViewModel = (args: OpenIDProofRequestViewModelArgs): OpenIDProofRequestViewModel => {
  const { request, services, onFailed } = args
  const [logger] = useServices([TOKENS.UTIL_LOGGER])
  // A ref, so two calls in one tick can't both run.
  const operation = useRef<Operation>('idle')
  const { askQuestion, abandonQuestion } = useOpenQuestion()
  const shared = { operation, abandonQuestion, logger }

  const answer = useRequestCredentials(request, services.getCredentialById, logger)
  const leave = useLeaveRequest(args, shared)
  const isLoadReportSettled = useLoadFailureReport(onFailed, answer, operation, leave.isDeclineConfirmationVisible)
  const { isSendHeld, ...send } = useSendProof(args, answer.selection, shared, isLoadReportSettled)
  const handleChooseCredential = useChooseCredential(args, answer, askQuestion, shared)

  return {
    submission: answer.submission,
    credentials: answer.credentials,
    selection: answer.selection,
    verifierHostName: request.verifierHostName,
    areButtonsEnabled: !isSendHeld,
    handleChooseCredential,
    ...send,
    ...leave,
  }
}
