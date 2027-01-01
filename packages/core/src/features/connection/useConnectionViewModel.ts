import { useConnections } from '@bifold/react-hooks'
import {
  DidCommConnectionRecord,
  DidCommCredentialExchangeRecord,
  DidCommCredentialState,
  DidCommOutOfBandRecord,
  DidCommProofExchangeRecord,
  DidCommProofState,
} from '@credo-ts/didcomm'
import { Dispatch, useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react'

import { TOKENS, useServices } from '../../container-api'
import type { NotificationReturnType } from '../../hooks/notifications'
import { BifoldLogger } from '../../services/logger'
import { errorName } from '../failure'

/** Both are absent when the feature was opened with `credentialId` or `proofId`. */
export type ConnectionInfo = { connectionId?: string; goalCode?: string }

export type ConnectionActions = {
  /**
   * A connection exists and the goal code is not one the wallet handles.
   * Nothing follows, unless an id is then given.
   */
  onConnected: (result: { connectionId: string; goalCode?: string }) => void
  /** Fires once, or once for each `credentialId` the feature is opened with. */
  onOfferReady: (result: ConnectionInfo & { credentialId: string }) => void
  /** Fires once, or once for each `proofId` the feature is opened with. */
  onProofRequestReady: (result: ConnectionInfo & { proofId: string }) => void
  /**
   * The user pressed Cancel. Nothing is undone: the connection may exist or still complete, and an offer or proof
   * request may still arrive or stays pending. Nothing follows, unless an id is then given.
   */
  onCancelled: (result: ConnectionInfo) => void
  /** Nothing has ended. Keep it stable: the loading view restarts its timer when it changes. */
  onTimedOut?: (result: ConnectionInfo) => void
}

export type ConnectionServices = {
  /** Resolves with nothing when there is none. A new one each render keeps asking without end, so keep it stable. */
  findOutOfBandRecord: (outOfBandId: string) => Promise<DidCommOutOfBandRecord | null | undefined>
  /** A new one each render keeps asking the agent without end and holds a reused connection back, so keep it stable. */
  listConnections: () => Promise<DidCommConnectionRecord[]>
}

export type ConnectionViewModelArgs = {
  /** One mounting handles one invitation. For another, mount again: the default view does this with a key. */
  oobRecordId?: string
  credentialId?: string
  proofId?: string
  /** The app's own list. Only these are matched to the invitation. */
  notifications: NotificationReturnType
  /** Keeps the feature loading until `onConnected` or `onCancelled`, then blank. It does not hold back any action. */
  workflowInProgress: boolean
  services: ConnectionServices
} & ConnectionActions

export type ConnectionViewModel = {
  isLoading: boolean
  /**
   * The view draws nothing, not even its children: a second fast Cancel could land on the proof request's own, which
   * declines.
   */
  isBlank: boolean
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

export enum InvitationOutcome {
  Waiting = 'Waiting',
  Connected = 'Connected',
  ProofRequestReady = 'ProofRequestReady',
  OfferReady = 'OfferReady',
}

export enum ItemKind {
  Offer = 'Offer',
  ProofRequest = 'ProofRequest',
}

type InvitationMatchFacts = {
  goalCode?: string
  threadIds: string[]
  receivedAt?: number // the invitation record's `createdAt`
  connectionId?: string // the created connection, or else the one reused by handshake
  isCreatedConnection: boolean
  // Saved with the invitation's first DID. Read only while no created connection is known.
  sameDidConnectionIds: string[]
}

type PendingItem = { id: string; kind: ItemKind; connectionId?: string; threadId?: string; createdAt?: number }

// The only states in which the offer and proof request screens can accept or decline.
const pendingTypes = new Map<unknown, { kind: ItemKind; state: string }>([
  [DidCommCredentialExchangeRecord.type, { kind: ItemKind.Offer, state: DidCommCredentialState.OfferReceived }],
  [DidCommProofExchangeRecord.type, { kind: ItemKind.ProofRequest, state: DidCommProofState.RequestReceived }],
])

const goalKinds = new Map<string | undefined, ItemKind>([
  [GoalCodes.credentialOffer, ItemKind.Offer],
  [GoalCodes.proofRequestVerify, ItemKind.ProofRequest],
  [GoalCodes.proofRequestVerifyOnce, ItemKind.ProofRequest],
])

const isText = (value: unknown): value is string => typeof value === 'string' && value !== ''

const isOptionalText = (value: unknown): value is string | undefined => value === undefined || isText(value)

const toTime = (value: unknown): number | undefined => {
  if (value instanceof Date || typeof value === 'string' || typeof value === 'number') {
    const time = new Date(value).getTime()
    return Number.isNaN(time) ? undefined : time
  }
}

// The app supplies the list, so an item can be anything. One that can't be read is skipped.
const readPendingItem = (item: unknown): PendingItem | undefined => {
  try {
    const { type, state, id, connectionId, threadId, createdAt } = item as Record<string, unknown>
    const pending = pendingTypes.get(type)

    if (!pending || state !== pending.state) {
      return undefined
    }

    if (isText(id) && isOptionalText(connectionId) && isOptionalText(threadId)) {
      return { id, kind: pending.kind, connectionId, threadId, createdAt: toTime(createdAt) }
    }
  } catch {
    return undefined
  }
}

const fitsInvitation = (item: PendingItem, facts: InvitationMatchFacts): boolean => {
  const { goalCode, threadIds, receivedAt, connectionId, isCreatedConnection, sameDidConnectionIds } = facts

  if (threadIds.length > 0) {
    const isOnConnection =
      !item.connectionId ||
      item.connectionId === connectionId ||
      (!isCreatedConnection && sameDidConnectionIds.includes(item.connectionId))

    return isOnConnection && threadIds.includes(item.threadId ?? '')
  }

  if (!connectionId || item.connectionId !== connectionId || item.kind !== goalKinds.get(goalCode)) {
    return false
  }

  // A reused connection also holds what was pending before this invitation.
  return (
    isCreatedConnection || (receivedAt !== undefined && item.createdAt !== undefined && item.createdAt >= receivedAt)
  )
}

// Undated items sort last, and the id settles a tie, so that list order never does.
const isEarlier = (item: PendingItem, other: PendingItem): boolean => {
  const time = item.createdAt ?? Infinity
  const otherTime = other.createdAt ?? Infinity

  return time === otherTime ? item.id < other.id : time < otherTime
}

export const findInvitationItem = (
  items: readonly unknown[],
  facts: InvitationMatchFacts
): { id: string; kind: ItemKind; connectionId?: string } | undefined => {
  let found: PendingItem | undefined

  for (const value of Array.isArray(items) ? items : []) {
    const item = readPendingItem(value)
    if (item && fitsInvitation(item, facts) && (!found || isEarlier(item, found))) {
      found = item
    }
  }

  return found && { id: found.id, kind: found.kind, connectionId: found.connectionId }
}

type InvitationFacts = {
  goalCode?: string
  hasConnection: boolean
  itemKind?: ItemKind
}

/** A missing goal code counts as one the wallet does not handle. */
export const getInvitationOutcome = ({ goalCode, hasConnection, itemKind }: InvitationFacts): InvitationOutcome => {
  if (hasConnection && !goalKinds.has(goalCode)) {
    return InvitationOutcome.Connected
  }

  if (!itemKind) {
    return InvitationOutcome.Waiting
  }

  return itemKind === ItemKind.Offer ? InvitationOutcome.OfferReady : InvitationOutcome.ProofRequestReady
}

type AgentAnswer = {
  oobRecordId: string
  listConnections: ConnectionServices['listConnections']
  connections: DidCommConnectionRecord[]
  // The connection ids, as nothing matching reads changes once a connection is created. Absent for a failure.
  key?: string
}

type State = {
  isConnecting: boolean
  isOfferReady: boolean
  isProofRequestReady: boolean
  // After `onConnected` or `onCancelled`, not after a "ready" or a timeout.
  isFinished: boolean
}

const initialState: State = { isConnecting: true, isOfferReady: false, isProofRequestReady: false, isFinished: false }

const merge = (current: State, next: Partial<State>): State => ({ ...current, ...next })

// The ref is for a call made before the next render, when `state` is still the old one.
const useFeatureState = () => {
  const [state, update] = useReducer(merge, initialState)
  const isFinished = useRef(false)

  const dispatch = useCallback((next: Partial<State>) => {
    isFinished.current = next.isFinished ?? isFinished.current
    update(next)
  }, [])

  return { state, dispatch, isFinished }
}

type FinishControls = Pick<ReturnType<typeof useFeatureState>, 'dispatch' | 'isFinished'>

const getDisplay = ({ isConnecting, isFinished }: State, workflowInProgress: boolean) => ({
  isLoading: isConnecting || (workflowInProgress && !isFinished),
  isBlank: isFinished && workflowInProgress,
})

const useOutOfBandRecord = (
  oobRecordId: string | undefined,
  findOutOfBandRecord: ConnectionServices['findOutOfBandRecord'],
  logger: BifoldLogger
) => {
  const [found, setFound] = useState<{
    oobRecordId: string
    findOutOfBandRecord: ConnectionServices['findOutOfBandRecord']
    record?: DidCommOutOfBandRecord
  }>()

  useEffect(() => {
    if (!oobRecordId) {
      return
    }

    let isReplaced = false

    // `await` inside `try` also catches a service that throws before it returns a promise.
    const lookUp = async () => {
      try {
        const record = (await findOutOfBandRecord(oobRecordId)) ?? undefined
        if (!isReplaced) {
          setFound({ oobRecordId, findOutOfBandRecord, record })
        }
      } catch (error) {
        if (!isReplaced) {
          logger.warn('Failed to look up the invitation', { errorName: errorName(error) })
        }
      }
    }

    lookUp()

    return () => {
      isReplaced = true
    }
  }, [oobRecordId, findOutOfBandRecord, logger])

  const isCurrent = found?.oobRecordId === oobRecordId && found?.findOutOfBandRecord === findOutOfBandRecord

  return isCurrent ? found?.record : undefined
}

type InvitationDetails = {
  // Absent when they can't be read, which is not the same as listing none.
  threadIds?: string[]
  firstDid?: string
  failure?: string
}

// `getTags()` and the DID getter can both throw.
const readInvitation = (oobRecord: DidCommOutOfBandRecord): InvitationDetails => {
  let threadIds: string[] | undefined

  try {
    const listed: unknown = oobRecord.getTags().invitationRequestsThreadIds
    const values = listed === undefined ? [] : listed

    if (!Array.isArray(values) || !values.every(isText)) {
      throw new TypeError('Invalid thread ids')
    }

    threadIds = values

    return { threadIds, firstDid: threadIds.length ? oobRecord.outOfBandInvitation.invitationDids[0] : undefined }
  } catch (error) {
    return { threadIds, failure: errorName(error) }
  }
}

// Credo records nothing on an invitation with a request attached when it reuses a connection, so
// this follows its `findExistingConnection`: a connection saved with the invitation's first DID.
export const getSameDidConnectionIds = (connections: DidCommConnectionRecord[], firstDid?: string): string[] =>
  firstDid ? connections.filter((connection) => connection.invitationDid === firstDid).map(({ id }) => id) : []

const useInvitationDetails = (oobRecord: DidCommOutOfBandRecord | undefined, logger: BifoldLogger) => {
  const details = useMemo(() => oobRecord && readInvitation(oobRecord), [oobRecord])

  useEffect(() => {
    if (details?.failure) {
      logger.warn('Failed to read the invitation', { errorName: details.failure })
    }
  }, [details, logger])

  return details
}

const noConnections: DidCommConnectionRecord[] = []

const useAgentAnswer = (oobRecordId: string | undefined, listConnections: ConnectionServices['listConnections']) => {
  const [answer, setAnswer] = useState<AgentAnswer>()
  const isCurrent = answer?.oobRecordId === oobRecordId && answer?.listConnections === listConnections
  const askedFor = useRef({ oobRecordId, listConnections })
  askedFor.current = { oobRecordId, listConnections }

  const storeAnswer = useCallback((next: AgentAnswer) => {
    // A late one for an earlier invitation or agent must not replace what is held for this one.
    const { oobRecordId, listConnections } = askedFor.current
    if (next.oobRecordId !== oobRecordId || next.listConnections !== listConnections) {
      return
    }

    setAnswer((previous) => {
      const isSameSource =
        previous?.oobRecordId === next.oobRecordId && previous.listConnections === next.listConnections

      // A failure replaces nothing. Keeping an unchanged answer stops a list that is new on every
      // render from asking forever.
      return isSameSource && (next.key === undefined || next.key === previous.key) ? previous : next
    })
  }, [])

  return {
    agentConnections: answer && isCurrent ? answer.connections : noConnections,
    isAgentSettled: isCurrent,
    storeAnswer,
  }
}

// A failed reuse creates a new connection but leaves `reuseConnectionId` on the record, so the
// invitation's own connection, listed or queried, comes first.
const useInvitationConnection = (
  oobRecordId: string | undefined,
  reuseConnectionId: string | undefined,
  agentConnections: DidCommConnectionRecord[]
) => {
  const { records: connections } = useConnections()

  return useMemo(() => {
    const isOwn = (connection: DidCommConnectionRecord) => connection.outOfBandId === (oobRecordId ?? '')
    const isReused = (connection: DidCommConnectionRecord) => connection.id === reuseConnectionId
    const created = connections.find(isOwn) ?? agentConnections.find(isOwn)

    return {
      connection: created ?? connections.find(isReused) ?? agentConnections.find(isReused),
      isCreatedConnection: Boolean(created),
      knownConnections: [...connections, ...agentConnections],
    }
  }, [connections, oobRecordId, reuseConnectionId, agentConnections])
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
      dispatch({ isConnecting: false, isProofRequestReady: true, isFinished: false })
      actionsRef.current.onProofRequestReady({ proofId })
      return
    }

    if (credentialId) {
      dispatch({ isConnecting: false, isOfferReady: true, isFinished: false })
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
  dispatch({ isConnecting: false, isFinished: true })
  onConnected(result)
}

const reportProofRequest = (
  result: ConnectionInfo & { proofId: string },
  hasConnection: boolean,
  { logger, dispatch, onProofRequestReady }: Reporters
) => {
  if (hasConnection) {
    logger.info(`Connection: Handling ${result.goalCode} goal code, navigate to ProofRequest`)
  }

  dispatch({ isConnecting: false, isProofRequestReady: true })
  onProofRequestReady(result)
}

const reportOffer = (
  result: ConnectionInfo & { credentialId: string },
  hasConnection: boolean,
  { logger, dispatch, onOfferReady }: Reporters
) => {
  if (hasConnection) {
    logger.info(`Connection: Handling ${result.goalCode} goal code, navigate to CredentialOffer`)
  }

  dispatch({ isConnecting: false, isOfferReady: true })
  onOfferReady(result)
}

type Found = {
  goalCode?: string
  connectionId?: string
  itemId?: string
  itemConnectionId?: string
}

// Reports nothing while the outcome is `Waiting`.
const reportOutcome = (
  outcome: InvitationOutcome,
  { goalCode, connectionId, itemId, itemConnectionId }: Found,
  reporters: Reporters
) => {
  const hasConnection = Boolean(connectionId)
  const info = { connectionId: connectionId ?? itemConnectionId, goalCode }

  if (connectionId && outcome === InvitationOutcome.Connected) {
    reportConnected({ connectionId, goalCode }, reporters)
  } else if (itemId && outcome === InvitationOutcome.ProofRequestReady) {
    reportProofRequest({ ...info, proofId: itemId }, hasConnection, reporters)
  } else if (itemId && outcome === InvitationOutcome.OfferReady) {
    reportOffer({ ...info, credentialId: itemId }, hasConnection, reporters)
  }
}

type DecisionArgs = Omit<Reporters, 'dispatch'> & {
  oobRecord?: DidCommOutOfBandRecord
  connection?: DidCommConnectionRecord
  item: ReturnType<typeof findInvitationItem>
  isConnecting: boolean
  isOpenedWithId: boolean
}

const useInvitationDecision = (
  {
    oobRecord,
    connection,
    item,
    isConnecting,
    isOpenedWithId,
    logger,
    onConnected,
    onOfferReady,
    onProofRequestReady,
  }: DecisionArgs,
  { dispatch, isFinished }: FinishControls
) => {
  // The item is worked out on every render, so the effect depends on what it holds.
  const { id: itemId, kind: itemKind, connectionId: itemConnectionId } = item ?? {}

  useEffect(() => {
    // A route's id is reported instead, and `isConnecting` is still true in the commit that does it.
    if (!oobRecord || !isConnecting || isOpenedWithId) {
      return
    }

    // A cancel made since this render has finished the feature, though `isConnecting` is still true here.
    if (isFinished.current) {
      return
    }

    const connectionId = connection?.id
    const { goalCode } = oobRecord.outOfBandInvitation
    const outcome = getInvitationOutcome({ goalCode, hasConnection: Boolean(connectionId), itemKind })

    reportOutcome(
      outcome,
      { goalCode, connectionId, itemId, itemConnectionId },
      { logger, dispatch, onConnected, onOfferReady, onProofRequestReady }
    )
  }, [
    oobRecord,
    isConnecting,
    isOpenedWithId,
    connection,
    itemId,
    itemKind,
    itemConnectionId,
    logger,
    onConnected,
    onOfferReady,
    onProofRequestReady,
    dispatch,
    isFinished,
  ])
}

type AgentQuery = Pick<ConnectionViewModelArgs, 'oobRecordId' | 'notifications'> & {
  isConnecting: boolean
  oobRecord?: DidCommOutOfBandRecord
  isCreatedConnection: boolean
  listConnections: ConnectionServices['listConnections']
  logger: BifoldLogger
}

// The hook may not list a new connection yet, so the agent is asked too.
const useAgentQuery = (
  { isConnecting, oobRecordId, oobRecord, isCreatedConnection, notifications, listConnections, logger }: AgentQuery,
  storeAnswer: (answer: AgentAnswer) => void
) => {
  const asked = useRef(0)
  const answered = useRef(0)

  useEffect(() => {
    if (!isConnecting || !oobRecordId || isCreatedConnection) {
      return
    }

    const ask = ++asked.current

    // An answer is still used when the effect has run again, unless a later ask was answered first.
    const query = async () => {
      try {
        const connections = await listConnections()
        const key = connections
          .map(({ id }) => id)
          .sort()
          .join()

        if (ask > answered.current) {
          answered.current = ask
          storeAnswer({ oobRecordId, listConnections, connections, key })
        }
      } catch (error) {
        logger.debug('[Connection] Failed to query connections, continuing', { errorName: errorName(error) })

        // A failure settles the wait, but doesn't stop an earlier ask's answer from being used.
        if (ask > answered.current) {
          storeAnswer({ oobRecordId, listConnections, connections: noConnections })
        }
      }
    }

    query()
    // A change to the list or the invitation is a reason to ask again.
  }, [isConnecting, oobRecordId, oobRecord, isCreatedConnection, notifications, listConnections, logger, storeAnswer])
}

// The record keeps the reused id after a failed reuse, so a reused connection waits for the agent.
const getUsableConnection = (
  { connection, isCreatedConnection }: ReturnType<typeof useInvitationConnection>,
  isAgentSettled: boolean
) => (isCreatedConnection || isAgentSettled ? connection : undefined)

type MatchSources = {
  oobRecord?: DidCommOutOfBandRecord
  invitation?: InvitationDetails
  notifications: NotificationReturnType
  isAgentSettled: boolean
} & ReturnType<typeof useInvitationConnection>

// Nothing is stored, so an item that arrives later is still found.
const findScannedItem = ({
  oobRecord,
  invitation,
  notifications,
  connection,
  isCreatedConnection,
  knownConnections,
  isAgentSettled,
}: MatchSources) => {
  // With no connection known, an agent that hasn't answered may still have one.
  if (!oobRecord || !invitation?.threadIds || !(connection || isAgentSettled)) {
    return undefined
  }

  const { threadIds, firstDid } = invitation

  return findInvitationItem(notifications, {
    goalCode: oobRecord.outOfBandInvitation.goalCode,
    threadIds,
    receivedAt: toTime(oobRecord.createdAt),
    connectionId: connection?.id,
    isCreatedConnection,
    sameDidConnectionIds: getSameDidConnectionIds(knownConnections, firstDid),
  })
}

// The handlers read the ids through a ref, so that their identity doesn't change when the ids do.
const useLoadingHandlers = (
  info: ConnectionInfo,
  { onCancelled, onTimedOut }: Pick<ConnectionActions, 'onCancelled' | 'onTimedOut'>,
  { dispatch, isFinished }: FinishControls
) => {
  const infoRef = useRef(info)
  infoRef.current = info

  const handleCancel = useCallback(() => {
    if (isFinished.current) {
      return
    }

    dispatch({ isConnecting: false, isFinished: true })
    onCancelled(infoRef.current)
  }, [onCancelled, dispatch, isFinished])

  const handleTimedOut = useMemo(
    () =>
      onTimedOut &&
      (() => {
        if (!isFinished.current) {
          onTimedOut(infoRef.current)
        }
      }),
    [onTimedOut, isFinished]
  )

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
  const invitation = useInvitationDetails(oobRecord, logger)
  const { state, dispatch, isFinished } = useFeatureState()
  const { agentConnections, isAgentSettled, storeAnswer } = useAgentAnswer(oobRecordId, listConnections)
  const known = useInvitationConnection(oobRecordId, oobRecord?.reuseConnectionId, agentConnections)
  const { isCreatedConnection } = known
  const connection = getUsableConnection(known, isAgentSettled)
  const item = findScannedItem({ oobRecord, invitation, notifications, isAgentSettled, ...known, connection })
  const { isConnecting } = state

  useOpenedWithId({ proofId, credentialId, onProofRequestReady, onOfferReady }, dispatch)
  const isOpenedWithId = Boolean(proofId || credentialId)
  useInvitationDecision(
    {
      oobRecord,
      connection,
      item,
      isConnecting,
      isOpenedWithId,
      logger,
      onConnected,
      onOfferReady,
      onProofRequestReady,
    },
    { dispatch, isFinished }
  )
  useAgentQuery(
    { isConnecting, oobRecordId, oobRecord, isCreatedConnection, notifications, listConnections, logger },
    storeAnswer
  )

  const handlers = useLoadingHandlers(
    {
      connectionId: known.connection?.id,
      goalCode: oobRecord?.outOfBandInvitation?.goalCode,
    },
    { onCancelled, onTimedOut },
    { dispatch, isFinished }
  )

  return {
    ...getDisplay(state, workflowInProgress),
    isOfferReady: state.isOfferReady,
    isProofRequestReady: state.isProofRequestReady,
    ...handlers,
  }
}
