import { useConnectionById, useProofById } from '@bifold/react-hooks'
import { DidCommRequestPresentationV1Message } from '@credo-ts/anoncreds'
import { CredoError } from '@credo-ts/core'
import { DidCommRequestPresentationV2Message } from '@credo-ts/didcomm'
import { useIsFocused } from '@react-navigation/native'
import React, { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { DeviceEventEmitter } from 'react-native'

import { EventTypes } from '../constants'
import { TOKENS, useServices } from '../container-api'
import { useAnimatedComponents } from '../contexts/animated-components'
import { useNetwork } from '../contexts/network'
import { DispatchAction } from '../contexts/reducers/store'
import { useStore } from '../contexts/store'
import { useTour } from '../contexts/tour/tour-context'
import { createProofRequestServices } from '../features/proof-request/createProofRequestServices'
import ProofRequestScreen from '../features/proof-request/ProofRequestScreen'
import {
  ChooseCredentialReply,
  ProofRequestOutcomeActions,
  ProofRequestServices,
} from '../features/proof-request/useProofRequestViewModel'
import { AttestationFailureRaisedByParent, toAttestationFailure } from '../hooks/attestation-failure'
import { useFindCredentialsForProof } from '../hooks/proofs'
import { HistoryCardType, HistoryRecord } from '../modules/history/types'
import { isTourDue } from '../state/tours/rules'
import { AttestationEventTypes } from '../types/attestation'
import { CredentialProvisioningEventTypes } from '../types/auto-credential'
import { BifoldError } from '../types/error'
import { Screens, Stacks, TabStacks } from '../types/navigators'
import { BaseTourID } from '../types/tour'
import { useAppAgent } from '../utils/agent'
import { getConnectionName } from '../utils/helpers'

import { useProofRequestAcceptNavigation } from './ProofRequestAccept'

type ProofRequestProps = {
  navigation: any
  proofId: string
}

const useProofRequestServices = (): ProofRequestServices => {
  const { agent } = useAppAgent()
  const [bundleResolver] = useServices([TOKENS.UTIL_OCA_RESOLVER])
  const getCredentialsForRequest = useFindCredentialsForProof()

  const agentServices = useMemo(() => createProofRequestServices(agent), [agent])
  const resolveOcaBundle = useCallback<ProofRequestServices['resolveOcaBundle']>(
    (params) => bundleResolver.resolveAllBundles(params),
    [bundleResolver]
  )

  return useMemo(
    () => ({ ...agentServices, getCredentialsForRequest, resolveOcaBundle }),
    [agentServices, getCredentialsForRequest, resolveOcaBundle]
  )
}

const useAttestationLoading = (): boolean => {
  const [attestationLoading, setAttestationLoading] = useState(false)
  const [attestationMonitor] = useServices([TOKENS.UTIL_ATTESTATION_MONITOR])
  const raisedByParent = useContext(AttestationFailureRaisedByParent)
  const { t } = useTranslation()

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
      if (!raisedByParent) {
        DeviceEventEmitter.emit(EventTypes.ERROR_ADDED, toAttestationFailure(payload, t))
      }
    }

    const subscriptions = [
      DeviceEventEmitter.addListener(AttestationEventTypes.Started, handleStartedAttestation),
      DeviceEventEmitter.addListener(AttestationEventTypes.Completed, handleStartedCompleted),
      DeviceEventEmitter.addListener(AttestationEventTypes.FailedHandleProof, handleFailedAttestation),
      DeviceEventEmitter.addListener(AttestationEventTypes.FailedHandleOffer, handleFailedAttestation),
      DeviceEventEmitter.addListener(AttestationEventTypes.FailedRequestCredential, handleFailedAttestation),
    ]

    return () => {
      subscriptions.forEach((subscription) => subscription.remove())
    }
  }, [attestationMonitor, raisedByParent, t])

  return attestationLoading
}

const useCredentialProvisioningLoading = (): boolean => {
  const [credentialProvisioningLoading, setCredentialProvisioningLoading] = useState(false)
  const [credentialProvisioningMonitor] = useServices([TOKENS.UTIL_CREDENTIAL_PROVISIONING_MONITOR])

  useEffect(() => {
    if (!credentialProvisioningMonitor) {
      return
    }

    const handleStarted = () => {
      setCredentialProvisioningLoading(true)
    }

    const handleCompleted = () => {
      setCredentialProvisioningLoading(false)
    }

    const handleFailed = (error: BifoldError) => {
      setCredentialProvisioningLoading(false)
      DeviceEventEmitter.emit(EventTypes.ERROR_ADDED, error)
    }
    const subscriptions = [
      DeviceEventEmitter.addListener(CredentialProvisioningEventTypes.Started, handleStarted),
      DeviceEventEmitter.addListener(CredentialProvisioningEventTypes.Completed, handleCompleted),
      DeviceEventEmitter.addListener(CredentialProvisioningEventTypes.FailedHandleProof, handleFailed),
      DeviceEventEmitter.addListener(CredentialProvisioningEventTypes.FailedHandleOffer, handleFailed),
      DeviceEventEmitter.addListener(CredentialProvisioningEventTypes.FailedRequestCredential, handleFailed),
    ]

    // clean up
    return () => {
      subscriptions.forEach((subscription) => subscription.remove())
    }
  }, [credentialProvisioningMonitor])

  return credentialProvisioningLoading
}

const useWorkflowInProgress = (): boolean => {
  const attestationLoading = useAttestationLoading()
  const credentialProvisioningLoading = useCredentialProvisioningLoading()

  return attestationLoading || credentialProvisioningLoading
}

const useProofRequestTour = (proofId: string) => {
  const [{ enableTours: enableToursConfig }] = useServices([TOKENS.CONFIG])
  const [store, dispatch] = useStore()
  const { start } = useTour()
  const screenIsFocused = useIsFocused()
  const proof = useProofById(proofId)

  useEffect(() => {
    const shouldShowTour = isTourDue({
      isEnabledByApp: enableToursConfig,
      isEnabledByUser: store.tours.enableTours,
      hasBeenSeen: store.tours.seenProofRequestTour,
    })

    const isRequestOnScreen = screenIsFocused && proof
    if (shouldShowTour && isRequestOnScreen) {
      start(BaseTourID.ProofRequestTour)
      dispatch({
        type: DispatchAction.UPDATE_SEEN_PROOF_REQUEST_TOUR,
        payload: [true],
      })
    }
  }, [
    enableToursConfig,
    store.tours.enableTours,
    store.tours.seenProofRequestTour,
    screenIsFocused,
    proof,
    start,
    dispatch,
  ])
}

const useLogHistoryRecord = (proofId: string) => {
  const { agent } = useAppAgent()
  const proof = useProofById(proofId)
  const connection = useConnectionById(proof?.connectionId ?? '')
  const [store] = useStore()
  const [logger, historyManagerCurried, historyEnabled] = useServices([
    TOKENS.UTIL_LOGGER,
    TOKENS.FN_LOAD_HISTORY,
    TOKENS.HISTORY_ENABLED,
  ])
  const proofConnectionLabel = useMemo(
    () => getConnectionName(connection, store.preferences.alternateContactNames),
    [connection, store.preferences.alternateContactNames]
  )

  return useCallback(
    async (type: HistoryCardType) => {
      try {
        if (!(agent && historyEnabled)) {
          logger.trace(
            `[${ProofRequest.name}]:[logHistoryRecord] Skipping history log, either history function disabled or agent undefined!`
          )
          return
        }
        const historyManager = historyManagerCurried(agent)

        if (!proof) {
          logger.error(`[${ProofRequest.name}]:[logHistoryRecord] Cannot save history, proof undefined!`)
          return
        }

        let message: DidCommRequestPresentationV2Message | DidCommRequestPresentationV1Message | null | undefined
        try {
          message = await agent?.modules.didcomm.proofs.findRequestMessage(proofId)
        } catch (error) {
          logger.error('Error finding request message:', error as CredoError)
        }

        /** Save history record for proof accepted/declined */
        const recordData: HistoryRecord = {
          type: type,
          message: message?.comment ?? '',
          createdAt: proof.createdAt,
          correspondenceId: proofId,
          correspondenceName: proofConnectionLabel,
        }
        historyManager.saveHistory(recordData)
      } catch (err: unknown) {
        logger.error(`[${ProofRequest.name}]:[logHistoryRecord] Error saving history: ${err}`)
      }
    },
    [agent, historyEnabled, logger, historyManagerCurried, proof, proofId, proofConnectionLabel]
  )
}

// Done closes both the sending view and the cancelled view, which go Home through different parents.
const useWaysOut = (goHome: () => void) => {
  const { onDone: leaveSendingView, onLeft } = useProofRequestAcceptNavigation()
  const hasCancelEnded = useRef(false)

  const noteCancelEnded = useCallback(() => {
    hasCancelEnded.current = true
  }, [])
  const onDone = useCallback(() => {
    if (hasCancelEnded.current) {
      goHome()
    } else {
      leaveSendingView()
    }
  }, [goHome, leaveSendingView])

  return { onDone, onLeft, noteCancelEnded }
}

const useMissingRecordExit = (goHome: () => void) => {
  const { currentTour, stop } = useTour()

  return useCallback<ProofRequestOutcomeActions['onFailed']>(
    ({ operation, error }) => {
      if (operation === 'load' && error.code === 1034) {
        // The tour overlay is drawn above the navigator, so it would stay up over Home.
        if (currentTour === BaseTourID.ProofRequestTour) {
          stop()
        }
        goHome()
      }
    },
    [goHome, currentTour, stop]
  )
}

const useProofRequestOutcomes = (navigation: ProofRequestProps['navigation'], proofId: string) => {
  const [historyEventsLogger] = useServices([TOKENS.HISTORY_EVENTS_LOGGER])
  const logHistoryRecord = useLogHistoryRecord(proofId)
  const goHome = useCallback(() => {
    navigation.getParent()?.navigate(TabStacks.HomeStack, { screen: Screens.Home })
  }, [navigation])
  const { onDone, onLeft, noteCancelEnded } = useWaysOut(goHome)
  const leaveIfRecordMissing = useMissingRecordExit(goHome)

  const onShared = useCallback<ProofRequestOutcomeActions['onShared']>(
    ({ format }) => {
      // A presentation exchange share writes no history (#44).
      if (historyEventsLogger.logInformationSent && format !== 'presentationExchange') {
        logHistoryRecord(HistoryCardType.InformationSent)
      }
    },
    [historyEventsLogger.logInformationSent, logHistoryRecord]
  )

  const leaveDeclined = useCallback(() => {
    if (historyEventsLogger.logInformationNotSent) {
      logHistoryRecord(HistoryCardType.InformationNotSent)
    }
    goHome()
  }, [historyEventsLogger.logInformationNotSent, logHistoryRecord, goHome])

  const onFailed = useCallback<ProofRequestOutcomeActions['onFailed']>(
    ({ operation, error }) => {
      DeviceEventEmitter.emit(EventTypes.ERROR_ADDED, error)
      leaveIfRecordMissing({ operation, error })
    },
    [leaveIfRecordMissing]
  )

  return {
    onShared,
    onDeclined: leaveDeclined,
    onCancelled: noteCancelEnded,
    onEndedElsewhere: goHome,
    onFailed,
    onDone,
    onLeft,
  }
}

type PickerQuestion = { resolve: (reply: ChooseCredentialReply) => void }

// The one open question. It is answered once, and "cancelled" if the screen is removed first.
const useOpenPickerQuestion = () => {
  const openQuestion = useRef<PickerQuestion | undefined>(undefined)

  const settle = useCallback((reply: ChooseCredentialReply) => {
    const question = openQuestion.current
    openQuestion.current = undefined
    question?.resolve(reply)
  }, [])

  useEffect(() => () => settle({ status: 'cancelled' }), [settle])

  return { openQuestion, settle }
}

// The picker route only calls back with a choice, so coming back without one is the "cancelled" answer.
const usePickerQuestion = (
  navigation: ProofRequestProps['navigation']
): NonNullable<ProofRequestOutcomeActions['onChooseCredential']> => {
  const { openQuestion, settle } = useOpenPickerQuestion()
  const isFocused = useIsFocused()

  // Layout, so it finishes during the commit, before another press can open a question.
  useLayoutEffect(() => {
    if (isFocused) {
      settle({ status: 'cancelled' })
    }
  }, [isFocused, settle])

  return useCallback(
    ({ proofId, selectedCredentialId, alternativeCredentialIds }) => {
      settle({ status: 'cancelled' })

      return new Promise((resolve) => {
        const question = { resolve }
        openQuestion.current = question
        const onCredChange = (credentialId: string) => {
          // An older picker must not answer a newer question.
          if (openQuestion.current === question) {
            settle({ status: 'chosen', credentialId })
          }
        }

        navigation.getParent()?.navigate(Stacks.ProofRequestsStack, {
          screen: Screens.ProofChangeCredential,
          params: {
            selectedCred: selectedCredentialId,
            altCredentials: alternativeCredentialIds,
            proofId,
            onCredChange,
          },
        })
      })
    },
    [navigation, openQuestion, settle]
  )
}

const ProofRequest: React.FC<ProofRequestProps> = ({ navigation, proofId }) => {
  const { assertNetworkConnected } = useNetwork()
  const animations = useAnimatedComponents()
  const [store] = useStore()
  const [ConnectionAlert] = useServices([TOKENS.COMPONENT_CONNECTION_ALERT])
  const services = useProofRequestServices()
  const workflowInProgress = useWorkflowInProgress()
  const outcomes = useProofRequestOutcomes(navigation, proofId)
  const onChooseCredential = usePickerQuestion(navigation)
  useProofRequestTour(proofId)

  const viewJson = useCallback(
    (jsonBlob: string) => {
      navigation.navigate(Stacks.ContactStack, { screen: Screens.JSONDetails, params: { jsonBlob } })
    },
    [navigation]
  )

  return (
    <ProofRequestScreen
      proofId={proofId}
      services={services}
      contactNames={store.preferences.alternateContactNames}
      workflowInProgress={workflowInProgress}
      checkNetwork={assertNetworkConnected}
      animations={animations}
      ConnectionAlert={ConnectionAlert}
      onChooseCredential={onChooseCredential}
      onViewJson={store.preferences.developerModeEnabled ? viewJson : undefined}
      {...outcomes}
    />
  )
}

export default ProofRequest
