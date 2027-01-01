import { useConnectionById } from '@bifold/react-hooks'
import { CommonActions } from '@react-navigation/native'
import { StackScreenProps } from '@react-navigation/stack'
import React, { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { DeviceEventEmitter, EmitterSubscription, BackHandler, View, StyleSheet } from 'react-native'

import { useConnectionByOutOfBandId, useOutOfBandById } from '../hooks/connections'
import { DeliveryStackParams, Screens, Stacks, TabStacks } from '../types/navigators'
import ProofRequest from './ProofRequest'
import CredentialOffer from './CredentialOffer'

import { useServices, TOKENS } from '../container-api'
import ConnectionView from '../features/connection/ConnectionView'
import {
  ConnectionActions,
  ConnectionInfo,
  ConnectionServices,
  GoalCodes,
} from '../features/connection/useConnectionViewModel'
import { AttestationEventTypes } from '../types/attestation'
import { BifoldError } from '../types/error'
import { EventTypes } from '../constants'
import Toast from 'react-native-toast-message'
import { ToastType } from '../components/toast/BaseToast'
import { useAppAgent } from '../utils/agent'
import { HistoryCardType, HistoryRecord } from '../modules/history/types'

type ConnectionProps = StackScreenProps<DeliveryStackParams, Screens.Connection>

type Report = ConnectionInfo & {
  /** The `oobRecordId` the route had when the logic reported. */
  oobRecordId?: string
}

type ScreenState = {
  /** The latest action from the logic. */
  report?: Report
  readyProofId?: string
  readyCredentialId?: string
  isStoppedByTimeout: boolean
}

type ScreenEvent = { report: Report; readyProofId?: string; readyCredentialId?: string; isTimeout?: boolean }

const applyReport = (state: ScreenState, { isTimeout, ...event }: ScreenEvent): ScreenState => ({
  ...state,
  ...event,
  // With nothing reported before it there is nothing left to show, so the logic is removed and stops matching.
  isStoppedByTimeout: state.isStoppedByTimeout || (Boolean(isTimeout) && !state.report),
})

const styles = StyleSheet.create({
  pageContainer: {
    flex: 1,
  },
})

const useConnectionServices = () => {
  const { agent } = useAppAgent()
  // By invitation record id: the connection it reused by handshake, if any.
  const reusedConnectionIds = useRef<Record<string, string | undefined>>({})

  const findOutOfBandRecord = useCallback(
    async (id: string) => {
      const record = await agent.modules.didcomm.oob.findById(id)
      reusedConnectionIds.current[id] = record?.reuseConnectionId
      return record
    },
    [agent]
  )
  const listConnections = useCallback(() => agent.modules.didcomm.connections.getAll(), [agent])

  const services = useMemo<ConnectionServices>(
    () => ({ findOutOfBandRecord, listConnections }),
    [findOutOfBandRecord, listConnections]
  )

  return { services, reusedConnectionIds }
}

const Connection: React.FC<ConnectionProps> = ({ navigation, route }) => {
  const { oobRecordId, openIDUri, openIDPresentationUri, proofId, credentialId } = route.params
  const [
    logger,
    { useNotifications },
    { connectionTimerDelay, autoRedirectConnectionToHome, enableChat },
    attestationMonitor,
    historyManagerCurried,
    historyEnabled,
    historyEventsLogger,
  ] = useServices([
    TOKENS.UTIL_LOGGER,
    TOKENS.NOTIFICATIONS,
    TOKENS.CONFIG,
    TOKENS.UTIL_ATTESTATION_MONITOR,
    TOKENS.FN_LOAD_HISTORY,
    TOKENS.HISTORY_ENABLED,
    TOKENS.HISTORY_EVENTS_LOGGER,
  ])
  const notifications = useNotifications({ openIDUri: openIDUri, openIDPresentationUri: openIDPresentationUri })
  const { agent } = useAppAgent()
  const { services, reusedConnectionIds } = useConnectionServices()
  const oobRecord = useOutOfBandById(oobRecordId ?? '')
  const listedConnection = useConnectionByOutOfBandId(oobRecordId ?? '')

  const { t } = useTranslation()
  const [attestationLoading, setAttestationLoading] = useState(false)
  const [state, dispatch] = useReducer(applyReport, { isStoppedByTimeout: false })

  const report = state.report?.oobRecordId === oobRecordId ? state.report : undefined
  // A report can name the connection an offer or request is on. History keeps to the invitation's own
  // and the one it reused by handshake (#57).
  const reusedId = reusedConnectionIds.current[oobRecordId ?? '']
  const reusedConnection = useConnectionById(reusedId && report?.connectionId === reusedId ? reusedId : '')
  const connection = listedConnection ?? reusedConnection

  const logHistoryRecord = useCallback(() => {
    try {
      if (!(agent && historyEnabled)) {
        logger.trace(
          `[${CredentialOffer.name}]:[logHistoryRecord] Skipping history log, either history function disabled or agent undefined!`
        )
        return
      }
      const historyManager = historyManagerCurried(agent)

      if (!connection) {
        logger.error(`[${CredentialOffer.name}]:[logHistoryRecord] Cannot save history, credential undefined!`)
        return
      }

      /** Save history record for connection */
      const recordData: HistoryRecord = {
        type: HistoryCardType.Connection,
        message: HistoryCardType.Connection,
        createdAt: connection.createdAt,
        correspondenceId: connection.id,
        correspondenceName: connection.theirLabel,
      }
      historyManager.saveHistory(recordData)
    } catch (err: unknown) {
      logger.error(`[${CredentialOffer.name}]:[logHistoryRecord] Error saving history: ${err}`)
    }
  }, [agent, historyEnabled, logger, historyManagerCurried, connection])

  const oobRecordIdRef = useRef(oobRecordId)
  oobRecordIdRef.current = oobRecordId

  const recordReport = useCallback(
    ({ connectionId, goalCode }: ConnectionInfo, event?: Omit<ScreenEvent, 'report'>) => {
      dispatch({ ...event, report: { connectionId, goalCode, oobRecordId: oobRecordIdRef.current } })
    },
    []
  )

  const goHome = useCallback(() => {
    navigation.getParent()?.navigate(TabStacks.HomeStack, { screen: Screens.Home })
  }, [navigation])

  const onConnected = useCallback<ConnectionActions['onConnected']>(
    ({ connectionId, goalCode }) => {
      recordReport({ connectionId, goalCode })
      if (enableChat) {
        navigation.getParent()?.dispatch(
          CommonActions.reset({
            index: 1,
            routes: [{ name: Stacks.TabStack }, { name: Screens.Chat, params: { connectionId } }],
          })
        )
      } else {
        goHome()
        Toast.show({
          type: ToastType.Success,
          text1: t('Connection.ConnectionCompleted'),
        })
      }
    },
    [recordReport, goHome, navigation, enableChat, t]
  )

  const onCancelled = useCallback<ConnectionActions['onCancelled']>(
    (info) => {
      recordReport(info)
      goHome()
    },
    [recordReport, goHome]
  )

  const onTimedOut = useCallback(
    (info: ConnectionInfo) => {
      recordReport(info, { isTimeout: true })
      goHome()
    },
    [recordReport, goHome]
  )

  // A route opened with an id gets its title from the effect below, which follows a language change.
  const openedWithId = Boolean(proofId || credentialId)

  const onProofRequestReady = useCallback<ConnectionActions['onProofRequestReady']>(
    ({ proofId: readyProofId, ...info }) => {
      if (!openedWithId) {
        navigation.setOptions({ title: t('Screens.ProofRequest') })
      }
      recordReport(info, { readyProofId })
    },
    [recordReport, navigation, t, openedWithId]
  )

  const onOfferReady = useCallback<ConnectionActions['onOfferReady']>(
    ({ credentialId: readyCredentialId, ...info }) => {
      if (!openedWithId) {
        navigation.setOptions({ title: t('Screens.CredentialOffer') })
      }
      recordReport(info, { readyCredentialId })
    },
    [recordReport, navigation, t, openedWithId]
  )

  useEffect(() => {
    if (!attestationMonitor) {
      return
    }

    const handleStartedAttestation = () => {
      setAttestationLoading(true)
    }

    const handleStartedCompleted = () => {
      setAttestationLoading(false)
    }

    const handleFailedAttestation = (error: BifoldError) => {
      DeviceEventEmitter.emit(EventTypes.ERROR_ADDED, error)
    }

    const subscriptions = Array<EmitterSubscription>()
    subscriptions.push(DeviceEventEmitter.addListener(AttestationEventTypes.Started, handleStartedAttestation))
    subscriptions.push(DeviceEventEmitter.addListener(AttestationEventTypes.Completed, handleStartedCompleted))
    subscriptions.push(DeviceEventEmitter.addListener(AttestationEventTypes.FailedHandleProof, handleFailedAttestation))
    subscriptions.push(DeviceEventEmitter.addListener(AttestationEventTypes.FailedHandleOffer, handleFailedAttestation))
    subscriptions.push(
      DeviceEventEmitter.addListener(AttestationEventTypes.FailedRequestCredential, handleFailedAttestation)
    )

    return () => {
      subscriptions.forEach((subscription) => subscription.remove())
    }
  }, [attestationMonitor])

  useEffect(() => {
    const backHandler = BackHandler.addEventListener('hardwareBackPress', () => true)
    return () => backHandler.remove()
  }, [])

  useEffect(() => {
    if (proofId) {
      navigation.setOptions({ title: t('Screens.ProofRequest') })
    } else if (credentialId) {
      navigation.setOptions({ title: t('Screens.CredentialOffer') })
    }
  }, [proofId, credentialId, navigation, t])

  const hasReported = Boolean(state.report)
  // The logic's lookup can resolve before this screen's own, so the goal code it reported comes first (#57).
  const historyGoalCode = report?.goalCode ?? oobRecord?.outOfBandInvitation?.goalCode

  useEffect(() => {
    if (!hasReported) {
      return
    }

    if (historyEventsLogger.logConnection && historyGoalCode != GoalCodes.proofRequestVerifyOnce) {
      logHistoryRecord()
    }
  }, [
    hasReported,
    historyEventsLogger.logConnectionRemoved,
    logHistoryRecord,
    historyEventsLogger.logConnection,
    historyGoalCode,
  ])

  const readyRecord = () => {
    if (state.readyProofId) {
      return <ProofRequest proofId={proofId ?? state.readyProofId} navigation={navigation} />
    }

    if (state.readyCredentialId) {
      return <CredentialOffer credentialId={credentialId ?? state.readyCredentialId} navigation={navigation} />
    }
  }

  // A route given an id afterwards still has that record to show.
  if (state.isStoppedByTimeout && !openedWithId) {
    return <View style={styles.pageContainer} />
  }

  return (
    <ConnectionView
      oobRecordId={oobRecordId}
      credentialId={credentialId}
      proofId={proofId}
      notifications={notifications}
      workflowInProgress={attestationLoading}
      services={services}
      timeoutMs={connectionTimerDelay}
      onConnected={onConnected}
      onOfferReady={onOfferReady}
      onProofRequestReady={onProofRequestReady}
      onCancelled={onCancelled}
      onTimedOut={autoRedirectConnectionToHome ? onTimedOut : undefined}
    >
      {readyRecord()}
    </ConnectionView>
  )
}

export default Connection
