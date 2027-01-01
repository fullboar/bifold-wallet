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

type InvitationFacts = { goalCode?: string; hasConnection: boolean; hasMatchedItem: boolean }

/** A missing goal code counts as one the wallet does not handle. */
export const getInvitationOutcome = ({
  goalCode,
  hasConnection,
  hasMatchedItem,
}: InvitationFacts): InvitationOutcome => {
  if (hasConnection && !handledGoalCodes.includes(goalCode ?? '')) {
    return InvitationOutcome.Connected
  }

  if (!hasMatchedItem) {
    return InvitationOutcome.Waiting
  }

  // #83: any matched item without a connection counts as a proof request.
  if (!hasConnection) {
    return InvitationOutcome.ProofRequestReady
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

type State = {
  isConnecting: boolean
  isOfferReady: boolean
  isProofRequestReady: boolean
  matchedItem?: { id: string }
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

    findOutOfBandRecord(oobRecordId)
      .then((found) => setRecord(found ?? undefined))
      .catch((error) => {
        logger.warn('Failed to look up the invitation', { errorName: errorName(error) })
        setRecord(undefined)
      })
  }, [oobRecordId, findOutOfBandRecord, logger])

  return record
}

// The rule `useConnectionByOutOfBandId` uses, over the record this feature looked up.
const useInvitationConnection = (oobRecordId: string | undefined, reuseConnectionId: string | undefined) => {
  const { records: connections } = useConnections()

  return useMemo(
    () =>
      connections.find(
        (connection: DidCommConnectionRecord) =>
          connection.outOfBandId === (oobRecordId ?? '') || (reuseConnectionId && connection.id === reuseConnectionId)
      ),
    [connections, oobRecordId, reuseConnectionId]
  )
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

type DecisionArgs = Pick<ConnectionActions, 'onConnected' | 'onOfferReady' | 'onProofRequestReady'> & {
  oobRecord?: DidCommOutOfBandRecord
  connection?: DidCommConnectionRecord
  state: State
  logger: BifoldLogger
}

const useInvitationDecision = (
  { oobRecord, connection, state, logger, onConnected, onOfferReady, onProofRequestReady }: DecisionArgs,
  dispatch: Dispatch<Partial<State>>
) => {
  const { isConnecting, matchedItem, queriedConnection } = state

  useEffect(() => {
    if (!oobRecord || !isConnecting) {
      return
    }

    const connectionId = (connection || queriedConnection)?.id
    const { goalCode } = oobRecord.outOfBandInvitation
    const outcome = getInvitationOutcome({
      goalCode,
      hasConnection: Boolean(connectionId),
      hasMatchedItem: Boolean(matchedItem),
    })

    if (outcome === InvitationOutcome.Connected && connectionId) {
      logger.info('Connection: Handling connection without goal code, navigate to Chat')
      dispatch({ isConnecting: false })
      onConnected({ connectionId, goalCode })
    } else if (outcome === InvitationOutcome.ProofRequestReady && matchedItem) {
      if (connectionId) {
        logger.info(`Connection: Handling ${goalCode} goal code, navigate to ProofRequest`)
      }
      dispatch({ isConnecting: false, isProofRequestReady: true })
      onProofRequestReady({ connectionId, goalCode, proofId: matchedItem.id })
    } else if (outcome === InvitationOutcome.OfferReady && matchedItem) {
      logger.info(`Connection: Handling ${goalCode} goal code, navigate to CredentialOffer`)
      dispatch({ isConnecting: false, isOfferReady: true })
      onOfferReady({ connectionId, goalCode, credentialId: matchedItem.id })
    }
  }, [
    oobRecord,
    isConnecting,
    connection,
    queriedConnection,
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

const checkNotifications = async (search: Search, dispatch: Dispatch<Partial<State>>) => {
  const { oobRecordId, oobRecord, notifications } = search
  let foundConnection = search.connection

  if (!foundConnection && oobRecordId) {
    foundConnection = await queryConnection(search, '[Connection] Failed to query connections, continuing')
    if (foundConnection) {
      dispatch({ queriedConnection: foundConnection })
    }
  }

  for (const notification of notifications) {
    if (notification.type === 'BasicMessageRecord') {
      continue
    }

    assertNotOpenIdRecord(notification)

    const item = notification as DidCommCredentialExchangeRecord | DidCommProofExchangeRecord
    let oobConnectionId: string | undefined

    if (oobRecordId && item.connectionId && !foundConnection) {
      const message = '[Connection] Failed to query connections for OOB match, continuing'
      oobConnectionId = (await queryConnection(search, message))?.id
    }

    const matches = isForInvitation(item, {
      connectionId: foundConnection?.id,
      threadIds: oobRecord?.getTags()?.invitationRequestsThreadIds,
      reuseConnectionId: oobRecord?.reuseConnectionId,
      oobConnectionId,
    })

    if (matches) {
      dispatch({ matchedItem: item })
      break
    }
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

    checkNotifications(
      {
        oobRecordId,
        oobRecord,
        connection: connection || queriedConnection,
        notifications,
        listConnections,
        logger,
      },
      dispatch
    )
  }, [
    isConnecting,
    matchedItem,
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
  const connection = useInvitationConnection(oobRecordId, oobRecord?.reuseConnectionId)
  const [state, dispatch] = useReducer(merge, initialState)

  useOpenedWithId({ proofId, credentialId, onProofRequestReady, onOfferReady }, dispatch)
  useInvitationDecision(
    { oobRecord, connection, state, logger, onConnected, onOfferReady, onProofRequestReady },
    dispatch
  )
  useInvitationMatching({ oobRecordId, oobRecord, connection, notifications, listConnections, logger }, state, dispatch)

  // The handlers read the ids here, so that their identity doesn't change when the ids do.
  const infoRef = useRef<ConnectionInfo>({})
  infoRef.current = {
    connectionId: (connection || state.queriedConnection)?.id,
    goalCode: oobRecord?.outOfBandInvitation?.goalCode,
  }

  const handleCancel = useCallback(() => {
    dispatch({ isConnecting: false })
    onCancelled(infoRef.current)
  }, [onCancelled])

  const handleTimedOut = useMemo(() => onTimedOut && (() => onTimedOut(infoRef.current)), [onTimedOut])

  return {
    isLoading: state.isConnecting || workflowInProgress,
    isOfferReady: state.isOfferReady,
    isProofRequestReady: state.isProofRequestReady,
    handleCancel,
    handleTimedOut,
  }
}
