import { useCredentialById } from '@bifold/react-hooks'
import { useIsFocused } from '@react-navigation/native'
import React, { useCallback, useEffect, useMemo } from 'react'
import { DeviceEventEmitter } from 'react-native'

import { EventTypes } from '../constants'
import { TOKENS, useServices } from '../container-api'
import { useAnimatedComponents } from '../contexts/animated-components'
import { useNetwork } from '../contexts/network'
import { DispatchAction } from '../contexts/reducers/store'
import { useStore } from '../contexts/store'
import { useTour } from '../contexts/tour/tour-context'
import { createCredentialOfferServices } from '../features/credential-offer/createCredentialOfferServices'
import CredentialOfferScreen from '../features/credential-offer/CredentialOfferScreen'
import {
  CredentialOfferOutcomeActions,
  CredentialOfferResult,
  CredentialOfferServices,
} from '../features/credential-offer/useCredentialOfferViewModel'
import { HistoryCardType, HistoryRecord } from '../modules/history/types'
import { isTourDue } from '../state/tours/rules'
import { Screens, TabStacks } from '../types/navigators'
import { BaseTourID } from '../types/tour'
import { useAppAgent } from '../utils/agent'

import { useCredentialOfferAcceptNavigation } from './CredentialOfferAccept'

type CredentialOfferProps = {
  navigation: any
  credentialId: string
}

const useCredentialOfferServices = (): CredentialOfferServices => {
  const { agent } = useAppAgent()
  const [bundleResolver, logger] = useServices([TOKENS.UTIL_OCA_RESOLVER, TOKENS.UTIL_LOGGER])

  const agentServices = useMemo(() => createCredentialOfferServices(agent, logger), [agent, logger])
  const resolveOcaBundle = useCallback<CredentialOfferServices['resolveOcaBundle']>(
    (params) => bundleResolver.resolveAllBundles(params),
    [bundleResolver]
  )

  return useMemo(() => ({ ...agentServices, resolveOcaBundle }), [agentServices, resolveOcaBundle])
}

const useFailureHandler = (goHome: () => void) => {
  const { currentTour, stop } = useTour()

  return useCallback<CredentialOfferOutcomeActions['onFailed']>(
    ({ operation, error }) => {
      DeviceEventEmitter.emit(EventTypes.ERROR_ADDED, error)

      if (operation === 'load' && error.code === 1035) {
        // The tour overlay is drawn above the navigator, so it would stay up over Home.
        if (currentTour === BaseTourID.CredentialOfferTour) {
          stop()
        }
        goHome()
      }
    },
    [goHome, currentTour, stop]
  )
}

const CredentialOffer: React.FC<CredentialOfferProps> = ({ navigation, credentialId }) => {
  const { agent } = useAppAgent()
  const animations = useAnimatedComponents()
  const { assertNetworkConnected } = useNetwork()
  const [
    { enableTours: enableToursConfig, connectionTimerDelay },
    logger,
    historyManagerCurried,
    historyEnabled,
    historyEventsLogger,
  ] = useServices([
    TOKENS.CONFIG,
    TOKENS.UTIL_LOGGER,
    TOKENS.FN_LOAD_HISTORY,
    TOKENS.HISTORY_ENABLED,
    TOKENS.HISTORY_EVENTS_LOGGER,
  ])
  const [ConnectionAlert] = useServices([TOKENS.COMPONENT_CONNECTION_ALERT])
  const credential = useCredentialById(credentialId)
  const [store, dispatch] = useStore()
  const { start } = useTour()
  const screenIsFocused = useIsFocused()
  const services = useCredentialOfferServices()
  const { onDone, onLeft } = useCredentialOfferAcceptNavigation()

  useEffect(() => {
    const shouldShowTour = isTourDue({
      isEnabledByApp: enableToursConfig,
      isEnabledByUser: store.tours.enableTours,
      hasBeenSeen: store.tours.seenCredentialOfferTour,
    })
    const isOfferOnScreen = screenIsFocused && credential
    if (shouldShowTour && isOfferOnScreen) {
      start(BaseTourID.CredentialOfferTour)
      dispatch({
        type: DispatchAction.UPDATE_SEEN_CREDENTIAL_OFFER_TOUR,
        payload: [true],
      })
    }
  }, [
    enableToursConfig,
    store.tours.enableTours,
    store.tours.seenCredentialOfferTour,
    screenIsFocused,
    credential,
    start,
    dispatch,
  ])

  const logHistoryRecord = useCallback(
    (type: HistoryCardType, { credentialId, credentialName, contactName }: CredentialOfferResult) => {
      try {
        if (!(agent && historyEnabled)) {
          logger.trace(
            `[${CredentialOffer.name}]:[logHistoryRecord] Skipping history log, either history function disabled or agent undefined!`
          )
          return
        }
        const historyManager = historyManagerCurried(agent)

        if (!credential) {
          logger.error(`[${CredentialOffer.name}]:[logHistoryRecord] Cannot save history, credential undefined!`)
          return
        }

        /** Save history record for card accepted */
        const recordData: HistoryRecord = {
          type: type,
          message: credentialName,
          createdAt: credential?.createdAt,
          correspondenceId: credentialId,
          correspondenceName: contactName,
        }
        historyManager.saveHistory(recordData)
      } catch (err: unknown) {
        logger.error(`[${CredentialOffer.name}]:[logHistoryRecord] Error saving history: ${err}`)
      }
    },
    [agent, historyEnabled, logger, historyManagerCurried, credential]
  )

  const onAccepted = useCallback<CredentialOfferOutcomeActions['onAccepted']>(
    (result) => {
      if (historyEventsLogger.logAttestationAccepted) {
        logHistoryRecord(HistoryCardType.CardAccepted, result)
      }
    },
    [logHistoryRecord, historyEventsLogger.logAttestationAccepted]
  )

  const goHome = useCallback(() => {
    navigation.getParent()?.navigate(TabStacks.HomeStack, { screen: Screens.Home })
  }, [navigation])

  const onDeclined = useCallback<CredentialOfferOutcomeActions['onDeclined']>(
    (result) => {
      if (historyEventsLogger.logAttestationRefused) {
        logHistoryRecord(HistoryCardType.CardDeclined, result)
      }

      goHome()
    },
    [logHistoryRecord, historyEventsLogger.logAttestationRefused, goHome]
  )

  const onFailed = useFailureHandler(goHome)

  return (
    <CredentialOfferScreen
      credentialId={credentialId}
      services={services}
      checkNetwork={assertNetworkConnected}
      timeoutMs={connectionTimerDelay}
      animations={animations}
      ConnectionAlert={ConnectionAlert}
      onDone={onDone}
      onLeft={onLeft}
      onAccepted={onAccepted}
      onDeclined={onDeclined}
      onFailed={onFailed}
    />
  )
}

export default CredentialOffer
