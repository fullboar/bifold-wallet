import { useConnectionById, useProofById } from '@bifold/react-hooks'
import {
  AnonCredsCredentialsForProofRequest,
  AnonCredsRequestedAttributeMatch,
  AnonCredsRequestedPredicateMatch,
  DidCommRequestPresentationV1Message,
} from '@credo-ts/anoncreds'
import { ClaimFormat, CredoError, DifPexInputDescriptorToCredentials, SubmissionEntryCredential } from '@credo-ts/core'
import { DidCommProofState, DidCommRequestPresentationV2Message } from '@credo-ts/didcomm'
import { useIsFocused } from '@react-navigation/native'
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { DeviceEventEmitter, FlatList, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'

import Button, { ButtonType } from '../components/buttons/Button'
import ConnectionImage from '../components/misc/ConnectionImage'
import InfoBox, { InfoBoxType } from '../components/misc/InfoBox'
import CommonRemoveModal from '../components/modals/CommonRemoveModal'
import ProofCancelModal from '../components/modals/ProofCancelModal'
import InfoTextBox from '../components/texts/InfoTextBox'
import LoadingPlaceholder, { LoadingPlaceholderWorkflowType } from '../components/views/LoadingPlaceholder'
import { EventTypes } from '../constants'
import { TOKENS, useServices } from '../container-api'
import { useNetwork } from '../contexts/network'
import { DispatchAction } from '../contexts/reducers/store'
import { useStore } from '../contexts/store'
import { useTheme } from '../contexts/theme'
import { useTour } from '../contexts/tour/tour-context'
import { useOutOfBandByConnectionId } from '../hooks/connections'
import { useOutOfBandByReceivedInvitationId } from '../hooks/oob'
import { useAllCredentialsForProof } from '../hooks/proofs'
import {
  arePredicatesSatisfied,
  getActiveCredentials,
  getChosenCredentialIds,
  getChosenMatches,
  getCredentialFields,
  getCredentialsByOwnership,
  getShareBlockers,
  hasFlaggedAttribute,
  hasMatchForEveryItem,
  hasRevocationOffense,
  isShareBlocked,
} from '../state/proof-request/rules'
import { isTourDue } from '../state/tours/rules'
import { AttestationEventTypes } from '../types/attestation'
import { CredentialProvisioningEventTypes } from '../types/auto-credential'
import { BifoldError } from '../types/error'
import { Screens, Stacks, TabStacks } from '../types/navigators'
import { CredentialDataForProof, ProofCredentialItems } from '../types/proof-items'
import { ModalUsage } from '../types/remove'
import { useAppAgent } from '../utils/agent'
import { DescriptorMetadata } from '../utils/anonCredsProofRequestMapper'
import { evaluatePredicates, Fields, getConnectionName } from '../utils/helpers'
import { testIdWithKey } from '../utils/testable'

import CredentialCardGen from '../components/misc/CredentialCardGen'
import { ThemedText } from '../components/texts/ThemedText'
import { HistoryCardType, HistoryRecord } from '../modules/history/types'
import { CredentialErrors } from '../types/credentials'
import { BaseTourID } from '../types/tour'
import ProofRequestAccept from './ProofRequestAccept'

type ProofRequestProps = {
  navigation: any
  proofId: string
}

type CredentialListProps = {
  header?: React.ReactElement | null
  footer?: React.ReactElement | null
  items: ProofCredentialItems[]
  missing: boolean
}

const ProofRequest: React.FC<ProofRequestProps> = ({ navigation, proofId }) => {
  const { agent } = useAppAgent()
  const { t } = useTranslation()
  const { assertNetworkConnected } = useNetwork()
  const { height } = useWindowDimensions()
  const proof = useProofById(proofId)
  const connection = useConnectionById(proof?.connectionId ?? '')
  const [pendingModalVisible, setPendingModalVisible] = useState(false)
  const [revocationOffense, setRevocationOffense] = useState(false)
  const [retrievedCredentials, setRetrievedCredentials] = useState<AnonCredsCredentialsForProofRequest>()
  // all credentials in the users wallet
  const [userCredentials, setUserCredentials] = useState<ProofCredentialItems[]>([])
  const [missingCredentials, setMissingCredentials] = useState<ProofCredentialItems[]>([])
  const [descriptorMetadata, setDescriptorMetadata] = useState<DescriptorMetadata | undefined>()
  const [loading, setLoading] = useState<boolean>(true)
  const [declineModalVisible, setDeclineModalVisible] = useState(false)
  const [cancelModalVisible, setCancelModalVisible] = useState(false)
  const { ColorPalette, ListItems, TextTheme } = useTheme()
  const goalCode = useOutOfBandByConnectionId(proof?.connectionId ?? '')?.outOfBandInvitation.goalCode
  const outOfBandInvitation = useOutOfBandByReceivedInvitationId(proof?.parentThreadId ?? '')?.outOfBandInvitation
  const [containsPI, setContainsPI] = useState(false)
  const [activeCreds, setActiveCreds] = useState<ProofCredentialItems[]>([])
  const [selectedCredentials, setSelectedCredentials] = useState<string[]>([])
  const [attestationLoading, setAttestationLoading] = useState(false)
  const [credentialProvisioningLoading, setCredentialProvisioningLoading] = useState(false)
  const [showDetailsModal, setShowDetailsModal] = useState(false)
  const [showErrorModal, setShowErrorModal] = useState(false)
  const isHandlingLocalProofExit = useRef(false)

  const [store, dispatch] = useStore()
  const credProofPromise = useAllCredentialsForProof(proofId)
  const [ConnectionAlert] = useServices([TOKENS.COMPONENT_CONNECTION_ALERT])
  const proofConnectionLabel = useMemo(
    () => getConnectionName(connection, store.preferences.alternateContactNames),
    [connection, store.preferences.alternateContactNames]
  )
  const { start } = useTour()
  const screenIsFocused = useIsFocused()
  const [
    bundleResolver,
    attestationMonitor,
    credentialProvisioningMonitor,
    { enableTours: enableToursConfig },
    logger,
    historyManagerCurried,
    historyEnabled,
    historyEventsLogger,
  ] = useServices([
    TOKENS.UTIL_OCA_RESOLVER,
    TOKENS.UTIL_ATTESTATION_MONITOR,
    TOKENS.UTIL_CREDENTIAL_PROVISIONING_MONITOR,
    TOKENS.CONFIG,
    TOKENS.UTIL_LOGGER,
    TOKENS.FN_LOAD_HISTORY,
    TOKENS.HISTORY_ENABLED,
    TOKENS.HISTORY_EVENTS_LOGGER,
  ])
  const styles = StyleSheet.create({
    pageContainer: {
      flex: 1,
    },
    pageContent: {
      flexGrow: 1,
      justifyContent: 'space-between',
    },
    pageMargin: {
      marginHorizontal: 20,
    },
    pageFooter: {
      marginVertical: 15,
    },
    headerTextContainer: {
      paddingVertical: 16,
    },
    headerText: {
      ...ListItems.recordAttributeText,
      flexShrink: 1,
    },
    footerButton: {
      paddingTop: 10,
    },
    link: {
      ...ListItems.recordAttributeText,
      ...ListItems.recordLink,
      paddingVertical: 2,
    },
    valueContainer: {
      minHeight: ListItems.recordAttributeText.fontSize,
      paddingVertical: 4,
    },
    detailsButton: {
      ...ListItems.recordAttributeText,
      color: ColorPalette.brand.link,
      textDecorationLine: 'underline',
    },
  })

  useEffect(() => {
    if (!proof) {
      return
    }
    if (proof.state === DidCommProofState.RequestReceived) {
      setShowErrorModal(false)
      isHandlingLocalProofExit.current = false
      return
    }

    if (proof.state === DidCommProofState.Declined || proof.state === DidCommProofState.Abandoned) {
      if (!isHandlingLocalProofExit.current) {
        navigation.getParent()?.navigate(TabStacks.HomeStack, { screen: Screens.Home })
      }
      return
    }

    setShowErrorModal(true)
  }, [navigation, proof])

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
  }, [attestationMonitor])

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

  useEffect(() => {
    const shouldShowTour = isTourDue({
      isEnabledByApp: enableToursConfig,
      isEnabledByUser: store.tours.enableTours,
      hasBeenSeen: store.tours.seenProofRequestTour,
    })

    if (shouldShowTour && screenIsFocused) {
      start(BaseTourID.ProofRequestTour)
      dispatch({
        type: DispatchAction.UPDATE_SEEN_PROOF_REQUEST_TOUR,
        payload: [true],
      })
    }
  }, [enableToursConfig, store.tours.enableTours, store.tours.seenProofRequestTour, screenIsFocused, start, dispatch])

  useEffect(() => {
    if (!agent || !proof) {
      DeviceEventEmitter.emit(
        EventTypes.ERROR_ADDED,
        new BifoldError(t('Error.Title1034'), t('Error.Message1034'), t('ProofRequest.ProofRequestNotFound'), 1034)
      )
    }
  }, [agent, proof, t])

  useEffect(() => {
    setLoading(true)
    const credPromise = async () => {
      let value: CredentialDataForProof | undefined = undefined
      try {
        value = await credProofPromise

        if (!value) {
          setLoading(false)
          return
        }
      } catch (err) {
        const error = new BifoldError(
          t('Error.Title1026'),
          t('Error.Message1026'),
          (err as Error)?.message ?? err,
          1026
        )
        DeviceEventEmitter.emit(EventTypes.ERROR_ADDED, error)
        setLoading(false)
        return
      }

      const { groupedProof, retrievedCredentials, fullCredentials, descriptorMetadata } = value
      setLoading(false)
      setDescriptorMetadata(descriptorMetadata)

      const credentialIds = getChosenCredentialIds(groupedProof, selectedCredentials)
      setRetrievedCredentials(getChosenMatches(retrievedCredentials, credentialIds))

      const activeCreds = getActiveCredentials(groupedProof, credentialIds)
      setActiveCreds(activeCreds)

      const { userCredentials, missingCredentials } = getCredentialsByOwnership(activeCreds, fullCredentials)
      setUserCredentials(userCredentials)
      setMissingCredentials(missingCredentials)

      setRevocationOffense(hasRevocationOffense(fullCredentials, credentialIds, activeCreds))
    }

    credPromise()
  }, [selectedCredentials, credProofPromise, t])

  const toggleDeclineModalVisible = useCallback(() => setDeclineModalVisible((prev) => !prev), [])
  const toggleCancelModalVisible = useCallback(() => setCancelModalVisible((prev) => !prev), [])

  const getCredentialsFields = useCallback(
    (): Fields => getCredentialFields(retrievedCredentials),
    [retrievedCredentials]
  )

  // A layout effect so the cleanup runs during the commit. A passive one runs later, and an old
  // lookup could answer in between, before it is marked stale.
  useLayoutEffect(() => {
    // A check started for other credentials must not set the answer.
    let isStale = false

    const isFlagged = async (item: ProofCredentialItems): Promise<boolean> => {
      if (!(item.credDefId || item.schemaId)) {
        return false
      }
      const overlay = await bundleResolver.resolveAllBundles({
        identifiers: { credentialDefinitionId: item.credDefId, schemaId: item.schemaId },
      })
      const found = hasFlaggedAttribute(item.attributes, overlay)
      // The only place that warns: one flag is enough, without waiting for the other lookups.
      if (found && !isStale) {
        setContainsPI(true)
      }
      return found
    }

    Promise.allSettled(activeCreds.map(isFlagged)).then((results) => {
      if (isStale) {
        return
      }
      if (results.some((result) => result.status === 'rejected')) {
        logger.warn(`[${ProofRequest.name}] Could not check every credential for sensitive attributes`)
      }
      // A failed lookup leaves the answer as it is: an incomplete check can't clear a warning.
      if (results.every((result) => result.status === 'fulfilled' && !result.value)) {
        setContainsPI(false)
      }
    })

    return () => {
      isStale = true
    }
  }, [activeCreds, bundleResolver, logger])

  const hasAvailableCredentials = useMemo(() => hasMatchForEveryItem(retrievedCredentials), [retrievedCredentials])

  const hasSatisfiedPredicates = useCallback(
    (fields: Fields, credId?: string) => arePredicatesSatisfied(activeCreds, fields, credId),
    [activeCreds]
  )

  const logHistoryRecord = useCallback(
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

  const handleAcceptPress = useCallback(async () => {
    try {
      if (!(agent && proof && assertNetworkConnected())) {
        return
      }
      setPendingModalVisible(true)

      if (!retrievedCredentials) {
        throw new Error(t('ProofRequest.RequestedCredentialsCouldNotBeFound'))
      }
      const format = await agent.modules.didcomm.proofs.getFormatData(proof.id)

      if (format.request?.presentationExchange) {
        if (!descriptorMetadata) throw new Error(t('ProofRequest.PresentationMetadataNotFound'))

        const selectedCredentials: DifPexInputDescriptorToCredentials = Object.fromEntries(
          Object.entries(descriptorMetadata).map(([descriptorId, meta]) => {
            const activeCredentialIds = activeCreds.map((cred) => cred.credId)
            const selectedRecord = meta.find((item) => activeCredentialIds.includes(item.record.id))
            if (!selectedRecord) {
              throw new Error(t('ProofRequest.CredentialMetadataNotFound'))
            }
            const recordReturn: SubmissionEntryCredential = {
              claimFormat: ClaimFormat.JwtVc,
              credentialRecord: selectedRecord.record,
            }
            return [descriptorId, [recordReturn]]
          })
        )

        await agent.modules.didcomm.proofs.acceptRequest({
          proofExchangeRecordId: proof.id,
          proofFormats: { presentationExchange: { credentials: selectedCredentials } },
        })

        if (proof.connectionId && goalCode?.endsWith('verify.once')) {
          agent.modules.didcomm.connections.deleteById(proof.connectionId)
        }
        return
      }

      const formatToUse = format.request?.anoncreds ? 'anoncreds' : 'indy'

      const formatCredentials = (
        retrievedItems: Record<string, (AnonCredsRequestedAttributeMatch | AnonCredsRequestedPredicateMatch)[]>,
        credList: string[]
      ) => {
        return Object.keys(retrievedItems)
          .map((key) => {
            return {
              [key]: retrievedItems[key].find((cred) => credList.includes(cred.credentialId)),
            }
          })
          .reduce((prev, current) => {
            return { ...prev, ...current }
          }, {})
      }

      // this is the best way to supply our desired credentials in the proof, otherwise it selects them automatically
      const credObject = {
        ...retrievedCredentials,
        attributes: formatCredentials(
          retrievedCredentials.attributes,
          activeCreds.map((item) => item.credId)
        ),
        predicates: formatCredentials(
          retrievedCredentials.predicates,
          activeCreds.map((item) => item.credId)
        ),
        selfAttestedAttributes: {},
      }
      const automaticRequestedCreds = { proofFormats: { [formatToUse]: { ...credObject } } }

      if (!automaticRequestedCreds) {
        throw new Error(t('ProofRequest.RequestedCredentialsCouldNotBeFound'))
      }

      await agent.modules.didcomm.proofs.acceptRequest({
        proofExchangeRecordId: proof.id,
        proofFormats: automaticRequestedCreds.proofFormats,
      })
      if (proof.connectionId && goalCode?.endsWith('verify.once')) {
        agent.modules.didcomm.connections.deleteById(proof.connectionId)
      }

      if (historyEventsLogger.logInformationSent) {
        logHistoryRecord(HistoryCardType.InformationSent)
      }
    } catch (err: unknown) {
      setPendingModalVisible(false)
      const error = new BifoldError(t('Error.Title1027'), t('Error.Message1027'), (err as Error)?.message ?? err, 1027)
      DeviceEventEmitter.emit(EventTypes.ERROR_ADDED, error)
    }
  }, [
    agent,
    proof,
    assertNetworkConnected,
    retrievedCredentials,
    activeCreds,
    descriptorMetadata,
    goalCode,
    t,
    historyEventsLogger.logInformationSent,
    logHistoryRecord,
  ])

  const handleDeclineTouched = useCallback(async () => {
    isHandlingLocalProofExit.current = true
    try {
      if (agent && proof) {
        const connectionId = proof.connectionId ?? ''
        const connection = await agent.modules.didcomm.connections.findById(connectionId)

        if (connection) {
          await agent.modules.didcomm.proofs.sendProblemReport({
            proofExchangeRecordId: proof.id,
            description: t('ProofRequest.Declined'),
          })
        }

        await agent.modules.didcomm.proofs.declineRequest({ proofExchangeRecordId: proof.id })

        if (connectionId && goalCode?.endsWith('verify.once')) {
          agent.modules.didcomm.connections.deleteById(connectionId)
        }
      }
    } catch (err: unknown) {
      const error = new BifoldError(t('Error.Title1028'), t('Error.Message1028'), (err as Error)?.message ?? err, 1028)
      DeviceEventEmitter.emit(EventTypes.ERROR_ADDED, error)
    }

    toggleDeclineModalVisible()

    if (historyEventsLogger.logInformationNotSent) {
      logHistoryRecord(HistoryCardType.InformationNotSent)
    }
    navigation.getParent()?.navigate(TabStacks.HomeStack, { screen: Screens.Home })
  }, [
    agent,
    proof,
    goalCode,
    t,
    navigation,
    toggleDeclineModalVisible,
    historyEventsLogger.logInformationNotSent,
    logHistoryRecord,
  ])

  const handleCancelTouched = useCallback(async () => {
    isHandlingLocalProofExit.current = true
    try {
      toggleCancelModalVisible()

      if (agent && proof) {
        await agent.modules.didcomm.proofs.sendProblemReport({
          proofExchangeRecordId: proof.id,
          description: t('ProofRequest.Declined'),
        })
        await agent.modules.didcomm.proofs.declineRequest({ proofExchangeRecordId: proof.id })

        if (proof.connectionId && goalCode?.endsWith('verify.once')) {
          agent.modules.didcomm.connections.deleteById(proof.connectionId)
        }
      }
    } catch (err: unknown) {
      const error = new BifoldError(t('Error.Title1028'), t('Error.Message1028'), (err as Error)?.message ?? err, 1028)
      DeviceEventEmitter.emit(EventTypes.ERROR_ADDED, error)
    }
  }, [toggleCancelModalVisible, agent, proof, t, goalCode])

  const onCancelDone = useCallback(() => {
    navigation.getParent()?.navigate(TabStacks.HomeStack, { screen: Screens.Home })
  }, [navigation])

  const callViewJSONDetails = useCallback(() => {
    navigation.navigate(Stacks.ContactStack, {
      screen: Screens.JSONDetails,
      params: {
        jsonBlob:
          '"proof":' +
          JSON.stringify(proof, null, 2) +
          '\n"retrievedCredentials":' +
          JSON.stringify(retrievedCredentials, null, 2),
      },
    })
  }, [navigation, proof, retrievedCredentials])

  const shareDisabledErrors = useMemo(() => {
    return getShareBlockers({
      hasMatchForEveryItem: hasAvailableCredentials,
      arePredicatesSatisfied: hasSatisfiedPredicates(getCredentialsFields()),
      hasRevocationOffense: revocationOffense,
      proofState: proof?.state,
    })
  }, [hasAvailableCredentials, hasSatisfiedPredicates, getCredentialsFields, revocationOffense, proof])

  const isShareDisabled = useMemo(() => isShareBlocked(shareDisabledErrors), [shareDisabledErrors])

  // True while any background credential workflow (attestation or just-in-time
  // provisioning) is in progress — used to show the loading overlay and hide
  // interactive UI elements that require credentials to be ready.
  const isCredentialLoading = attestationLoading || credentialProvisioningLoading

  const proofPageHeader = () => {
    return (
      <>
        {loading || isCredentialLoading ? (
          <LoadingPlaceholder
            workflowType={LoadingPlaceholderWorkflowType.ProofRequested}
            timeoutDurationInMs={10000}
            loadingProgressPercent={30}
            isCredentialLoading={isCredentialLoading}
            onCancelTouched={async () => {
              await handleDeclineTouched()
            }}
            testID={testIdWithKey('ProofRequestLoading')}
          />
        ) : (
          <View style={styles.pageMargin}>
            <ConnectionImage connectionId={proof?.connectionId} />
            <View style={styles.headerTextContainer}>
              <ThemedText style={styles.headerText} testID={testIdWithKey('HeaderText')}>
                <ThemedText variant="title">
                  {proofConnectionLabel || outOfBandInvitation?.label || t('ContactDetails.AContact')}
                </ThemedText>{' '}
                <ThemedText>{t('ProofRequest.IsRequestingYouToShare')}</ThemedText>
                <ThemedText variant="title">{` ${activeCreds?.length} `}</ThemedText>
                <ThemedText>
                  {activeCreds?.length > 1 ? t('ProofRequest.Credentials') : t('ProofRequest.Credential')}
                </ThemedText>
              </ThemedText>
              {isShareDisabled && (
                <InfoTextBox type={InfoBoxType.Error} style={{ marginTop: 16 }} textStyle={{ fontWeight: 'normal' }}>
                  <View style={{ flex: 1, flexWrap: 'wrap' }}>
                    <ThemedText
                      style={{
                        alignSelf: 'center',
                        flex: 1,
                        flexWrap: 'wrap',
                        color: ColorPalette.notification.errorText,
                      }}
                    >
                      {t('ProofRequest.YouCantRespond')}{' '}
                      <ThemedText
                        style={{
                          fontWeight: TextTheme.normal.fontWeight,
                          color: ColorPalette.brand.link,
                        }}
                        onPress={() => setShowDetailsModal(true)}
                      >
                        {t('Global.ShowDetails')}
                      </ThemedText>
                    </ThemedText>
                  </View>
                </InfoTextBox>
              )}
            </View>
          </View>
        )}
      </>
    )
  }

  const shareDisabledMessage = useMemo(() => {
    let finalMessage = `${t('ProofRequest.YouCantRespondReasons')}\n`

    if (shareDisabledErrors.hasCredentialError) {
      finalMessage += `\n \u2022 ${t('ProofRequest.CredentialIsMissing')}`
    }
    if (shareDisabledErrors.hasSatisfiedPredicateError) {
      finalMessage += `\n \u2022 ${t('ProofRequest.ProofRequestPredicateError')}`
    }
    if (shareDisabledErrors.hasRevokedOffense) {
      finalMessage += `\n \u2022 ${t('ProofRequest.CredentialForProofIsRevoked')}`
    }
    if (shareDisabledErrors.hasProofStateReceivedError) {
      finalMessage += `\n \u2022 ${t('ProofRequest.ProofRequestStateError', { state: proof?.state })}`
    }

    finalMessage += `\n\n${t('ProofRequest.PleaseAddress')}`
    return finalMessage
  }, [t, shareDisabledErrors, proof])

  const handleAltCredChange = useCallback(
    (selectedCred: string, altCredentials: string[]) => {
      const onCredChange = (cred: string) => {
        const newSelectedCreds = (
          selectedCredentials.length > 0 ? selectedCredentials : activeCreds.map((item) => item.credId)
        ).filter((id) => !altCredentials.includes(id))
        setSelectedCredentials([cred, ...newSelectedCreds])
      }
      navigation.getParent()?.navigate(Stacks.ProofRequestsStack, {
        screen: Screens.ProofChangeCredential,
        params: {
          selectedCred,
          altCredentials,
          proofId,
          onCredChange,
        },
      })
    },
    [selectedCredentials, activeCreds, proofId, navigation]
  )

  const proofPageFooter = () => {
    return (
      <View style={[styles.pageFooter, styles.pageMargin]}>
        {containsPI && (
          <InfoTextBox
            type={InfoBoxType.Warn}
            style={{ marginTop: 16 }}
            textStyle={{ fontSize: TextTheme.title.fontSize }}
          >
            {t('ProofRequest.SensitiveInformation')}
          </InfoTextBox>
        )}
        {!loading && Boolean(proofConnectionLabel) && goalCode === 'aries.vc.verify' && (
          <ConnectionAlert connectionLabel={proofConnectionLabel} />
        )}
        {!loading && isShareDisabled ? (
          <View style={styles.footerButton}>
            <Button
              title={t('Global.Cancel')}
              accessibilityLabel={t('Global.Cancel')}
              testID={testIdWithKey('Cancel')}
              buttonType={ButtonType.Primary}
              onPress={handleCancelTouched}
            />
          </View>
        ) : (
          <>
            {!loading && (
              <>
                <View style={styles.footerButton}>
                  <Button
                    title={t('Global.Share')}
                    accessibilityLabel={t('Global.Share')}
                    testID={testIdWithKey('Share')}
                    buttonType={ButtonType.Primary}
                    onPress={handleAcceptPress}
                  />
                </View>
                <View style={styles.footerButton}>
                  <Button
                    title={t('Global.Decline')}
                    accessibilityLabel={t('Global.Decline')}
                    testID={testIdWithKey('Decline')}
                    buttonType={!retrievedCredentials ? ButtonType.Primary : ButtonType.Secondary}
                    onPress={toggleDeclineModalVisible}
                  />
                </View>
                {store.preferences.developerModeEnabled && (
                  <>
                    <View style={styles.footerButton}>
                      <Button
                        title={t('Global.ViewJSON')}
                        accessibilityLabel={t('Global.ViewJSON')}
                        testID={testIdWithKey('JSONDetails')}
                        buttonType={ButtonType.Secondary}
                        onPress={callViewJSONDetails}
                      />
                    </View>
                  </>
                )}
              </>
            )}
          </>
        )}
      </View>
    )
  }

  const CredentialList: React.FC<CredentialListProps> = ({ header, footer, items, missing }) => {
    return (
      <FlatList
        data={items}
        scrollEnabled={false}
        ListHeaderComponent={header}
        ListFooterComponent={footer}
        renderItem={({ item }) => {
          const errors: CredentialErrors[] = []
          missing && errors.push(CredentialErrors.NotInWallet)
          item.credExchangeRecord?.revocationNotification?.revocationDate && errors.push(CredentialErrors.Revoked)
          !hasSatisfiedPredicates(getCredentialsFields(), item.credId) && errors.push(CredentialErrors.PredicateError)
          return (
            <View>
              {loading || isCredentialLoading ? null : (
                <View style={{ marginVertical: 10, marginHorizontal: 20 }}>
                  {/*  Use for new arch CredentialCardGen */}
                  <CredentialCardGen
                    credential={item.credExchangeRecord}
                    credDefId={item.credDefId}
                    schemaId={item.schemaId}
                    displayItems={[
                      ...(item.attributes ?? []),
                      ...evaluatePredicates(getCredentialsFields(), item.credId)(item),
                    ]}
                    credName={item.credName}
                    hasAltCredentials={item.altCredentials && item.altCredentials.length > 1}
                    handleAltCredChange={
                      item.altCredentials && item.altCredentials.length > 1
                        ? () => {
                            handleAltCredChange(item.credId, item.altCredentials ?? [item.credId])
                          }
                        : undefined
                    }
                    proof
                    credentialErrors={errors}
                  />
                </View>
              )}
            </View>
          )
        }}
      />
    )
  }

  const credentialListHeader = (headerText: string) => {
    return (
      <View style={styles.pageMargin}>
        {!(loading || isCredentialLoading) && (
          <ThemedText
            variant="title"
            testID={testIdWithKey('ProofRequestHeaderText')}
            style={{
              marginTop: 10,
            }}
          >
            {headerText}
          </ThemedText>
        )}
      </View>
    )
  }
  return (
    <SafeAreaView style={styles.pageContainer} edges={['bottom', 'left', 'right']}>
      {showErrorModal && (
        <SafeAreaView
          style={{
            minHeight: height,
            flexDirection: 'column',
            justifyContent: 'center',
            alignItems: 'center',
            backgroundColor: ColorPalette.brand.primaryBackground,
          }}
        >
          <InfoBox
            title={t('Error.Title1027')}
            description={t('ProofRequest.ProofRequestErrorMessage')}
            message={t('ProofRequest.ProofRequestStateError', { state: proof?.state })}
            notificationType={InfoBoxType.Error}
            onCallToActionLabel={t('Global.TryAgain')}
            onCallToActionPressed={() => {
              setShowErrorModal(false)
              handleCancelTouched()
            }}
            showVersionFooter={true}
          />
        </SafeAreaView>
      )}
      {showDetailsModal && (
        <SafeAreaView
          style={{
            minHeight: height,
            flexDirection: 'column',
            justifyContent: 'center',
            alignItems: 'center',
            backgroundColor: ColorPalette.brand.primaryBackground,
          }}
        >
          <InfoBox
            title={t('Error.Title1027')}
            description={t('ProofRequest.ProofRequestErrorMessage')}
            message={shareDisabledMessage}
            notificationType={InfoBoxType.Error}
            onCallToActionPressed={() => setShowDetailsModal(false)}
            onCallToActionLabel={t('Global.GotIt')}
            showVersionFooter={true}
            renderShowDetails={true}
            onClosePressed={() => setShowDetailsModal(false)}
          />
        </SafeAreaView>
      )}
      <ScrollView>
        <View style={styles.pageContent}>
          {proofPageHeader()}
          {/* This list will render if any credentials in a proof request are not in the users wallet */}
          <CredentialList
            header={
              missingCredentials.length > 0 && userCredentials.length > 0
                ? credentialListHeader(t('ProofRequest.MissingCredentials'))
                : undefined
            }
            items={missingCredentials}
            missing={true}
            footer={
              missingCredentials.length > 0 && userCredentials.length > 0 ? (
                <View
                  style={{
                    width: 'auto',
                    borderWidth: 1,
                    borderColor: ColorPalette.grayscale.lightGrey,
                    marginTop: 20,
                  }}
                />
              ) : undefined
            }
          />
          <CredentialList
            header={
              missingCredentials.length > 0 && userCredentials.length > 0
                ? credentialListHeader(t('ProofRequest.FromYourWallet'))
                : undefined
            }
            items={userCredentials}
            missing={false}
          />
          {proofPageFooter()}
        </View>
        <ProofRequestAccept visible={pendingModalVisible} proofId={proofId} />
        <CommonRemoveModal
          usage={ModalUsage.ProofRequestDecline}
          visible={declineModalVisible}
          onSubmit={handleDeclineTouched}
          onCancel={toggleDeclineModalVisible}
        />
        <ProofCancelModal visible={cancelModalVisible} onDone={onCancelDone} />
      </ScrollView>
    </SafeAreaView>
  )
}

export default ProofRequest
