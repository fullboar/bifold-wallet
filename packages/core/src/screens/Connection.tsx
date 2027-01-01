import { CommonActions } from '@react-navigation/native'
import { StackScreenProps } from '@react-navigation/stack'
import React, { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { DeviceEventEmitter, EmitterSubscription, BackHandler, View, StyleSheet } from 'react-native'

import { DeliveryStackParams, Screens, Stacks, TabStacks } from '../types/navigators'
import ProofRequest from './ProofRequest'
import CredentialOffer from './CredentialOffer'

import { useServices, TOKENS } from '../container-api'
import ConnectionView from '../features/connection/ConnectionView'
import { createConnectionServices } from '../features/connection/createConnectionServices'
import {
  ConnectionActions,
  ConnectionInfo,
  ConnectionServices,
  GoalCodes,
} from '../features/connection/useConnectionViewModel'
import { errorName } from '../features/failure'
import { AttestationFailureRaisedByParent, toAttestationFailure } from '../hooks/attestation-failure'
import { AttestationEventTypes } from '../types/attestation'
import { EventTypes } from '../constants'
import Toast from 'react-native-toast-message'
import { ToastType } from '../components/toast/BaseToast'
import { BifoldAgent, useAppAgent } from '../utils/agent'
import { HistoryCardType, HistoryRecord } from '../modules/history/types'

type ConnectionProps = StackScreenProps<DeliveryStackParams, Screens.Connection>

type ScreenState = {
  invitationId?: string
  hasReported: boolean
  readyProofId?: string
  readyCredentialId?: string
  isStoppedByTimeout: boolean
}

type ScreenEvent = { invitationId?: string; readyProofId?: string; readyCredentialId?: string; isTimeout?: boolean }

const nothingReported: ScreenState = { hasReported: false, isStoppedByTimeout: false }

const applyReport = (stored: ScreenState, { isTimeout, ...event }: ScreenEvent): ScreenState => {
  const state = stored.invitationId === event.invitationId ? stored : nothingReported

  return {
    ...state,
    ...event,
    hasReported: true,
    // With nothing reported before it there is nothing left to show, so the logic is removed and stops matching.
    isStoppedByTimeout: state.isStoppedByTimeout || (Boolean(isTimeout) && !state.hasReported),
  }
}

// History is for the connection the invitation created. A reused one carries another invitation's id.
const findConnectionForHistory = async (
  agent: BifoldAgent,
  invitationId: string,
  { connectionId, goalCode }: ConnectionInfo
) => {
  const { connections, oob } = agent.modules.didcomm
  const connection = connectionId ? await connections.findById(connectionId) : null

  if (connection?.outOfBandId !== invitationId) {
    return undefined
  }

  if (goalCode) {
    return goalCode === GoalCodes.proofRequestVerifyOnce ? undefined : connection
  }

  // A cancel or a timeout can come before the logic has looked the invitation up.
  const invitation = await oob.findById(invitationId)

  if (!invitation || invitation.outOfBandInvitation.goalCode === GoalCodes.proofRequestVerifyOnce) {
    return undefined
  }

  return connection
}

const styles = StyleSheet.create({
  pageContainer: {
    flex: 1,
  },
})

const useConnectionServices = (): ConnectionServices => {
  const { agent } = useAppAgent()

  return useMemo(() => createConnectionServices(agent), [agent])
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
  const services = useConnectionServices()

  const { t } = useTranslation()
  const [attestationLoading, setAttestationLoading] = useState(false)
  const [reports, dispatch] = useReducer(applyReport, nothingReported)
  // The screen keeps what was reported per invitation, so every new invitation starts with a fresh screen.
  const state = reports.invitationId === oobRecordId ? reports : nothingReported

  const logHistoryRecord = async (invitationId: string, info: ConnectionInfo) => {
    if (!historyEventsLogger.logConnection) {
      return
    }

    if (!(agent && historyEnabled)) {
      logger.trace(
        '[Connection]:[logHistoryRecord] Skipping history log, either history function disabled or agent undefined!'
      )
      return
    }

    let connection
    try {
      connection = await findConnectionForHistory(agent, invitationId, info)
    } catch (error: unknown) {
      logger.warn('[Connection]:[logHistoryRecord] Failed to look up the connection or its invitation', {
        errorName: errorName(error),
      })
    }

    if (!connection) {
      return
    }

    try {
      const historyManager = historyManagerCurried(agent)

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
  }

  // Read through a ref, because a new `onTimedOut` would restart the loading timer.
  const latest = useRef({ oobRecordId, logHistoryRecord })
  latest.current = { oobRecordId, logHistoryRecord }
  const invitationsWithHistoryDecided = useRef(new Set<string>())

  const recordReport = useCallback((info: ConnectionInfo, event: ScreenEvent = {}) => {
    const { oobRecordId: invitationId, logHistoryRecord: writeHistory } = latest.current
    dispatch({ ...event, invitationId })

    // The first action for an invitation decides its history, so a later one can't add a second entry.
    if (invitationId && !invitationsWithHistoryDecided.current.has(invitationId)) {
      invitationsWithHistoryDecided.current.add(invitationId)
      writeHistory(invitationId, info)
    }
  }, [])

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

    const handleFailedAttestation = (payload: unknown) => {
      setAttestationLoading(false)
      DeviceEventEmitter.emit(EventTypes.ERROR_ADDED, toAttestationFailure(payload, t))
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
  }, [attestationMonitor, t])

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

  // Keyed by record id: one mounting handles one record.
  const readyRecord = () => {
    const shownProofId = openedWithId ? proofId : state.readyProofId
    const shownCredentialId = openedWithId ? credentialId : state.readyCredentialId

    if (shownProofId) {
      return <ProofRequest key={shownProofId} proofId={shownProofId} navigation={navigation} />
    }

    if (shownCredentialId) {
      return <CredentialOffer key={shownCredentialId} credentialId={shownCredentialId} navigation={navigation} />
    }
  }

  // A route given an id afterwards still has that record to show.
  if (state.isStoppedByTimeout && !openedWithId) {
    return <View style={styles.pageContainer} />
  }

  return (
    <AttestationFailureRaisedByParent.Provider value={Boolean(attestationMonitor)}>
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
    </AttestationFailureRaisedByParent.Provider>
  )
}

export default Connection
