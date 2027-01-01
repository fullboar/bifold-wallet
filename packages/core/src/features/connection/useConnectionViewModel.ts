import { useConnections } from '@bifold/react-hooks'
import {
  DidCommConnectionRecord,
  DidCommCredentialExchangeRecord,
  DidCommOutOfBandRecord,
  DidCommProofExchangeRecord,
} from '@credo-ts/didcomm'
import { Dispatch, useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react'

import { TOKENS, useServices } from '../../container-api'
import type { NotificationReturnType } from '../../hooks/notifications'
import { isOpenIDCredentialRecord, isOpenIdProofRequestRecord } from '../../modules/openid/credentialRecord'
import { BifoldLogger } from '../../services/logger'
import { errorName } from '../failure'

/** Both are absent when the feature was opened with `credentialId` or `proofId`. */
export type ConnectionInfo = { connectionId?: string; goalCode?: string }

export type ConnectionActions = {
  /** A connection exists and the goal code is not one the wallet handles. Nothing follows. */
  onConnected: (result: { connectionId: string; goalCode?: string }) => void
  /** Fires once, or once for each `credentialId` the feature is opened with. */
  onOfferReady: (result: ConnectionInfo & { credentialId: string }) => void
  /** Fires once, or once for each `proofId` the feature is opened with. */
  onProofRequestReady: (result: ConnectionInfo & { proofId: string }) => void
  onCancelled: (result: ConnectionInfo) => void
  /** Nothing has ended. Keep it stable: the loading view restarts its timer when it changes. */
  onTimedOut?: (result: ConnectionInfo) => void
}

export type ConnectionServices = {
  /** Resolves with nothing when there is none. Called again when it changes identity, so keep it stable. */
  findOutOfBandRecord: (outOfBandId: string) => Promise<DidCommOutOfBandRecord | null | undefined>
  /** Notifications are checked again when it changes identity, so keep it stable. */
  listConnections: () => Promise<DidCommConnectionRecord[]>
}

export type ConnectionViewModelArgs = {
  oobRecordId?: string
  credentialId?: string
  proofId?: string
  /** The app's own list. Only these are matched to the invitation. */
  notifications: NotificationReturnType
  /** Keeps the feature loading. It does not hold back any action. */
  workflowInProgress: boolean
  services: ConnectionServices
} & ConnectionActions

export type ConnectionViewModel = {
  isLoading: boolean
  /** With `isProofRequestReady`, only for choosing the loading label. The proof request wins. */
  isOfferReady: boolean
  isProofRequestReady: boolean
  handleCancel: () => void
  /** For the loading view's timer. `undefined` without `onTimedOut`. */
  handleTimedOut: (() => void) | undefined
}

export const GoalCodes = {
  proofRequestVerify: 'aries.vc.verify',
  proofRequestVerifyOnce: 'aries.vc.verify.once',
  credentialOffer: 'aries.vc.issue',
} as const

const handledGoalCodes: string[] = Object.values(GoalCodes)

export enum InvitationOutcome {
  Waiting = 'Waiting',
  Connected = 'Connected',
  ProofRequestReady = 'ProofRequestReady',
  OfferReady = 'OfferReady',
}

type InvitationFacts = {
  goalCode?: string
  hasConnection: boolean
  hasMatchedItem: boolean
  isOfferMatchedByThread?: boolean
}

/** A missing goal code counts as one the wallet does not handle. */
export const getInvitationOutcome = ({
  goalCode,
  hasConnection,
  hasMatchedItem,
  isOfferMatchedByThread,
}: InvitationFacts): InvitationOutcome => {
  if (hasConnection && !handledGoalCodes.includes(goalCode ?? '')) {
    return InvitationOutcome.Connected
  }

  if (!hasMatchedItem) {
    return InvitationOutcome.Waiting
  }

  if (!hasConnection) {
    return isOfferMatchedByThread ? InvitationOutcome.OfferReady : InvitationOutcome.ProofRequestReady
  }

  return goalCode === GoalCodes.credentialOffer ? InvitationOutcome.OfferReady : InvitationOutcome.ProofRequestReady
}

type MatchFacts = {
  connectionId?: string
  threadIds?: (string | null)[]
  reuseConnectionId?: string
  oobConnectionId?: string
}

// #82: type and state are not checked.
export const isForInvitation = (
  item: { connectionId?: string; threadId?: string },
  { connectionId, threadIds, reuseConnectionId, oobConnectionId }: MatchFacts
): boolean =>
  Boolean(
    (connectionId && item.connectionId === connectionId) ||
      threadIds?.includes(item.threadId ?? '') ||
      (reuseConnectionId && item.connectionId === reuseConnectionId) ||
      (oobConnectionId && item.connectionId === oobConnectionId)
  )

type MatchedItem = { id: string; type?: string; threadId?: string }

// #82 replaces this: without a connection, only a thread id the invitation lists makes a match an offer.
const isOfferOnThread = ({ type, threadId }: MatchedItem, threadIds: (string | null)[] | undefined) =>
  type === DidCommCredentialExchangeRecord.type && Boolean(threadId && threadIds?.includes(threadId))

type State = {
  isConnecting: boolean
  isOfferReady: boolean
  isProofRequestReady: boolean
  matchedItem?: MatchedItem
  // Found by asking the agent, for a connection the hook doesn't list yet.
  queriedConnection?: DidCommConnectionRecord
}

const initialState: State = { isConnecting: true, isOfferReady: false, isProofRequestReady: false }

const merge = (current: State, next: Partial<State>): State => ({ ...current, ...next })

const useOutOfBandRecord = (
  oobRecordId: string | undefined,
  findOutOfBandRecord: ConnectionServices['findOutOfBandRecord'],
  logger: BifoldLogger
) => {
  const [record, setRecord] = useState<DidCommOutOfBandRecord>()

  useEffect(() => {
    if (!oobRecordId) {
      setRecord(undefined)
      return
    }

    // `await` inside `try` also catches a service that throws before it returns a promise.
    const lookUp = async () => {
      try {
        setRecord((await findOutOfBandRecord(oobRecordId)) ?? undefined)
      } catch (error) {
        logger.warn('Failed to look up the invitation', { errorName: errorName(error) })
        setRecord(undefined)
      }
    }

    lookUp()
  }, [oobRecordId, findOutOfBandRecord, logger])

  return record
}

// A failed reuse creates a new connection but leaves `reuseConnectionId` on the record, so the
// invitation's own connection, listed or queried, comes first. A queried one can be for an earlier id.
const useInvitationConnection = (
  oobRecordId: string | undefined,
  reuseConnectionId: string | undefined,
  queriedConnection: DidCommConnectionRecord | undefined
) => {
  const { records: connections } = useConnections()

  return useMemo(() => {
    const isOwn = (connection: DidCommConnectionRecord) => connection.outOfBandId === (oobRecordId ?? '')

    return (
      connections.find(isOwn) ??
      (queriedConnection && isOwn(queriedConnection) ? queriedConnection : undefined) ??
      connections.find((connection: DidCommConnectionRecord) => connection.id === reuseConnectionId)
    )
  }, [connections, oobRecordId, reuseConnectionId, queriedConnection])
}

const useOpenedWithId = (
  {
    proofId,
    credentialId,
    onProofRequestReady,
    onOfferReady,
  }: Pick<ConnectionViewModelArgs, 'proofId' | 'credentialId' | 'onProofRequestReady' | 'onOfferReady'>,
  dispatch: Dispatch<Partial<State>>
) => {
  // Read through a ref, so that a new callback doesn't report the same id again.
  const actionsRef = useRef({ onProofRequestReady, onOfferReady })
  actionsRef.current = { onProofRequestReady, onOfferReady }

  useEffect(() => {
    if (proofId) {
      dispatch({ isConnecting: false, isProofRequestReady: true })
      actionsRef.current.onProofRequestReady({ proofId })
      return
    }

    if (credentialId) {
      dispatch({ isConnecting: false, isOfferReady: true })
      actionsRef.current.onOfferReady({ credentialId })
    }
  }, [proofId, credentialId, dispatch])
}

type Reporters = Pick<ConnectionActions, 'onConnected' | 'onOfferReady' | 'onProofRequestReady'> & {
  logger: BifoldLogger
  dispatch: Dispatch<Partial<State>>
}

const reportConnected = (
  result: { connectionId: string; goalCode?: string },
  { logger, dispatch, onConnected }: Reporters
) => {
  logger.info('Connection: Handling connection without goal code, navigate to Chat')
  dispatch({ isConnecting: false })
  onConnected(result)
}

const reportProofRequest = (
  result: ConnectionInfo & { proofId: string },
  { logger, dispatch, onProofRequestReady }: Reporters
) => {
  if (result.connectionId) {
    logger.info(`Connection: Handling ${result.goalCode} goal code, navigate to ProofRequest`)
  }

  dispatch({ isConnecting: false, isProofRequestReady: true })
  onProofRequestReady(result)
}

const reportOffer = (
  result: ConnectionInfo & { credentialId: string },
  { logger, dispatch, onOfferReady }: Reporters
) => {
  if (result.connectionId) {
    logger.info(`Connection: Handling ${result.goalCode} goal code, navigate to CredentialOffer`)
  }

  dispatch({ isConnecting: false, isOfferReady: true })
  onOfferReady(result)
}

type Found = ConnectionInfo & { matchedItem?: { id: string } }

// Reports nothing while the outcome is `Waiting`.
const reportOutcome = (
  outcome: InvitationOutcome,
  { connectionId, goalCode, matchedItem }: Found,
  reporters: Reporters
) => {
  if (connectionId && outcome === InvitationOutcome.Connected) {
    reportConnected({ connectionId, goalCode }, reporters)
  } else if (matchedItem && outcome === InvitationOutcome.ProofRequestReady) {
    reportProofRequest({ connectionId, goalCode, proofId: matchedItem.id }, reporters)
  } else if (matchedItem && outcome === InvitationOutcome.OfferReady) {
    reportOffer({ connectionId, goalCode, credentialId: matchedItem.id }, reporters)
  }
}

type DecisionArgs = Omit<Reporters, 'dispatch'> & {
  oobRecord?: DidCommOutOfBandRecord
  connection?: DidCommConnectionRecord
  state: State
}

const useInvitationDecision = (
  { oobRecord, connection, state, logger, onConnected, onOfferReady, onProofRequestReady }: DecisionArgs,
  dispatch: Dispatch<Partial<State>>
) => {
  const { isConnecting, matchedItem } = state

  useEffect(() => {
    if (!oobRecord || !isConnecting) {
      return
    }

    const connectionId = connection?.id
    const { goalCode } = oobRecord.outOfBandInvitation
    const outcome = getInvitationOutcome({
      goalCode,
      hasConnection: Boolean(connectionId),
      hasMatchedItem: Boolean(matchedItem),
      isOfferMatchedByThread:
        matchedItem && isOfferOnThread(matchedItem, oobRecord.getTags()?.invitationRequestsThreadIds),
    })

    reportOutcome(
      outcome,
      { connectionId, goalCode, matchedItem },
      { logger, dispatch, onConnected, onOfferReady, onProofRequestReady }
    )
  }, [
    oobRecord,
    isConnecting,
    connection,
    matchedItem,
    logger,
    onConnected,
    onOfferReady,
    onProofRequestReady,
    dispatch,
  ])
}

const assertNotOpenIdRecord = (record: unknown) => {
  if (isOpenIDCredentialRecord(record) || isOpenIdProofRequestRecord(record)) {
    throw new Error('OpenID records must be handled by OpenIDConnection, not Connection.')
  }
}

type Search = Pick<ConnectionViewModelArgs, 'oobRecordId' | 'notifications'> & {
  oobRecord?: DidCommOutOfBandRecord
  connection?: DidCommConnectionRecord
  listConnections: ConnectionServices['listConnections']
  logger: BifoldLogger
}

const queryConnection = async (
  { oobRecordId, listConnections, logger }: Search,
  failureMessage: string
): Promise<DidCommConnectionRecord | undefined> => {
  try {
    const connections = await listConnections()
    return connections.find((connection) => connection.outOfBandId === oobRecordId)
  } catch (error) {
    logger.debug(failureMessage, { errorName: errorName(error) })
  }
}

// The hook may not list a new connection yet, so the agent is asked too.
const resolveConnection = async (search: Search, dispatch: Dispatch<Partial<State>>) => {
  if (search.connection || !search.oobRecordId) {
    return search.connection
  }

  const queriedConnection = await queryConnection(search, '[Connection] Failed to query connections, continuing')
  if (queriedConnection) {
    dispatch({ queriedConnection })
  }

  return queriedConnection
}

type MatchableItem = DidCommCredentialExchangeRecord | DidCommProofExchangeRecord

// Asks again for each item, because the connection can be created while the items are being checked.
const findOobConnectionId = async (search: Search, item: MatchableItem) => {
  if (!search.oobRecordId || !item.connectionId) {
    return undefined
  }

  const message = '[Connection] Failed to query connections for OOB match, continuing'
  return (await queryConnection(search, message))?.id
}

const findMatchingItem = async (search: Search, connectionId: string | undefined) => {
  const { oobRecord, notifications } = search

  for (const notification of notifications) {
    if (notification.type === 'BasicMessageRecord') {
      continue
    }

    assertNotOpenIdRecord(notification)

    const item = notification as MatchableItem
    const oobConnectionId = connectionId ? undefined : await findOobConnectionId(search, item)
    const matches = isForInvitation(item, {
      connectionId,
      threadIds: oobRecord?.getTags()?.invitationRequestsThreadIds,
      reuseConnectionId: oobRecord?.reuseConnectionId,
      oobConnectionId,
    })

    if (matches) {
      return item
    }
  }
}

const checkNotifications = async (search: Search, dispatch: Dispatch<Partial<State>>) => {
  const connection = await resolveConnection(search, dispatch)
  const matchedItem = await findMatchingItem(search, connection?.id)

  if (matchedItem) {
    dispatch({ matchedItem })
  }
}

const useInvitationMatching = (
  { oobRecordId, oobRecord, connection, notifications, listConnections, logger }: Search,
  { isConnecting, matchedItem, queriedConnection }: State,
  dispatch: Dispatch<Partial<State>>
) => {
  useEffect(() => {
    if (!isConnecting || matchedItem) {
      return
    }

    checkNotifications({ oobRecordId, oobRecord, connection, notifications, listConnections, logger }, dispatch)
  }, [
    isConnecting,
    matchedItem,
    // A newly queried connection starts another check, even when `connection` stays the same.
    queriedConnection,
    notifications,
    logger,
    connection,
    oobRecord,
    oobRecordId,
    listConnections,
    dispatch,
  ])
}

// The handlers read the ids through a ref, so that their identity doesn't change when the ids do.
const useLoadingHandlers = (
  info: ConnectionInfo,
  { onCancelled, onTimedOut }: Pick<ConnectionActions, 'onCancelled' | 'onTimedOut'>,
  dispatch: Dispatch<Partial<State>>
) => {
  const infoRef = useRef(info)
  infoRef.current = info

  const handleCancel = useCallback(() => {
    dispatch({ isConnecting: false })
    onCancelled(infoRef.current)
  }, [onCancelled, dispatch])

  const handleTimedOut = useMemo(() => onTimedOut && (() => onTimedOut(infoRef.current)), [onTimedOut])

  return { handleCancel, handleTimedOut }
}

export const useConnectionViewModel = ({
  oobRecordId,
  credentialId,
  proofId,
  notifications,
  workflowInProgress,
  services,
  onConnected,
  onOfferReady,
  onProofRequestReady,
  onCancelled,
  onTimedOut,
}: ConnectionViewModelArgs): ConnectionViewModel => {
  const [logger] = useServices([TOKENS.UTIL_LOGGER])
  const { findOutOfBandRecord, listConnections } = services
  const oobRecord = useOutOfBandRecord(oobRecordId, findOutOfBandRecord, logger)
  const [state, dispatch] = useReducer(merge, initialState)
  const connection = useInvitationConnection(oobRecordId, oobRecord?.reuseConnectionId, state.queriedConnection)

  useOpenedWithId({ proofId, credentialId, onProofRequestReady, onOfferReady }, dispatch)
  useInvitationDecision(
    { oobRecord, connection, state, logger, onConnected, onOfferReady, onProofRequestReady },
    dispatch
  )
  useInvitationMatching({ oobRecordId, oobRecord, connection, notifications, listConnections, logger }, state, dispatch)

  const handlers = useLoadingHandlers(
    {
      connectionId: connection?.id,
      goalCode: oobRecord?.outOfBandInvitation?.goalCode,
    },
    { onCancelled, onTimedOut },
    dispatch
  )

  return {
    isLoading: state.isConnecting || workflowInProgress,
    isOfferReady: state.isOfferReady,
    isProofRequestReady: state.isProofRequestReady,
    ...handlers,
  }
}
