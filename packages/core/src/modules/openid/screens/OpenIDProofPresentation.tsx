import { useAgent } from '@bifold/react-hooks'
import { StackScreenProps } from '@react-navigation/stack'
import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { DeviceEventEmitter, View, StyleSheet, Text } from 'react-native'

import CommonRemoveModal from '../../../components/modals/CommonRemoveModal'
import { EventTypes } from '../../../constants'
import ScreenLayout from '../../../layout/ScreenLayout'
import ProofRequestAccept from '../../../screens/ProofRequestAccept'
import { BifoldError } from '../../../types/error'
import { DeliveryStackParams, Screens, TabStacks } from '../../../types/navigators'
import { ModalUsage } from '../../../types/remove'
import { useOpenIDCredentials } from '../context/OpenIDCredentialRecordProvider'
import OpenIdProofRequestDisplay from '../features/OpenIDProofPresentation/OpenIDProofRequestDisplay'
import { useTheme } from '../../../contexts/theme'
import {
  getOpenIDEntryCredentials,
  getOpenIDSelection,
  OpenIDCredentialChoiceFact,
} from '../../../features/openid-proof-request/rules'
import { formatOpenIdProofRequest } from '../displayProof'
import { shareProof } from '../resolverProof'
import { OpenIDCredentialRecord } from '../credentialRecord'

type OpenIDProofPresentationProps = StackScreenProps<DeliveryStackParams, Screens.OpenIDProofPresentation>

const OpenIDProofPresentation: React.FC<OpenIDProofPresentationProps> = ({
  navigation,
  route: {
    params: { credential },
  },
}: OpenIDProofPresentationProps) => {
  const { TextTheme } = useTheme()
  const [declineModalVisible, setDeclineModalVisible] = useState(false)
  const [buttonsVisible, setButtonsVisible] = useState(true)
  const [acceptModalVisible, setAcceptModalVisible] = useState(false)
  const [credentialsRequested, setCredentialsRequested] = useState<Array<OpenIDCredentialRecord>>([])
  const [choices, setChoices] = useState<OpenIDCredentialChoiceFact[]>([])

  const { getCredentialById } = useOpenIDCredentials()

  const { t } = useTranslation()
  const { agent } = useAgent()

  const toggleDeclineModalVisible = () => setDeclineModalVisible(!declineModalVisible)

  const submission = useMemo(() => (credential ? formatOpenIdProofRequest(credential) : undefined), [credential])

  const entryCredentials = useMemo(() => (submission ? getOpenIDEntryCredentials(submission) : undefined), [submission])

  //Fetch all credentials satisfying the proof
  useEffect(() => {
    async function fetchCreds() {
      // #74: a descriptor named "entries" loads nothing.
      if (!entryCredentials || entryCredentials.entries) return
      const creds: Array<OpenIDCredentialRecord> = []

      for (const [inputDescriptorID, credIDs] of Object.entries(entryCredentials)) {
        for (const { id } of credIDs) {
          const credential = await getCredentialById(id)

          if (credential && inputDescriptorID) {
            creds.push(credential)
          }
        }
      }
      setCredentialsRequested(creds)
    }
    fetchCreds()
  }, [entryCredentials, getCredentialById])

  const hasFoundRecord = credentialsRequested.length > 0
  const selectedCredentialsSubmission = useMemo(
    () => getOpenIDSelection({ request: credential, entryCredentials, choices, hasFoundRecord }),
    [credential, entryCredentials, choices, hasFoundRecord]
  )

  const { verifierName } = useMemo(() => {
    return { verifierName: credential?.verifierHostName }
  }, [credential])

  const handleAcceptTouched = async () => {
    try {
      if (!agent || !selectedCredentialsSubmission) {
        return
      }
      if (declineModalVisible) return
      // Also turns Decline off: on iOS an open confirmation can keep the result view from appearing.
      setButtonsVisible(false)
      await shareProof({
        agent,
        requestRecord: credential,
        selectedProofCredentials: selectedCredentialsSubmission,
      })
      setAcceptModalVisible(true)
    } catch (err: unknown) {
      setButtonsVisible(true)
      const error = new BifoldError(t('Error.Title1027'), t('Error.Message1027'), (err as Error)?.message ?? err, 1027)
      DeviceEventEmitter.emit(EventTypes.ERROR_ADDED, error)
    }
  }

  const handleDeclineTouched = async () => {
    toggleDeclineModalVisible()
  }

  const handleDismiss = async () => {
    toggleDeclineModalVisible()
    navigation.getParent()?.navigate(TabStacks.HomeStack, { screen: Screens.Home })
  }

  // The picker keeps the callback it was opened with, so a choice names that request and no later one.
  const onCredChange = useCallback(
    ({ inputDescriptorID, id }: { inputDescriptorID: string; id: string }) => {
      setChoices((prev) => [...prev, { request: credential, entryId: inputDescriptorID, credentialId: id }])
    },
    [credential]
  )

  const handleAltCredChange = useCallback(
    (inputDescriptorID: string, selectedCredID: string) => {
      const submissionEntries = submission?.entries.find((entry) => {
        return entry.inputDescriptorId === inputDescriptorID
      })
      const credsForEntry = submissionEntries?.credentials

      if (!credsForEntry) return

      navigation.navigate(Screens.OpenIDProofCredentialSelect, {
        inputDescriptorID: inputDescriptorID,
        selectedCredID: selectedCredID,
        altCredIDs: credsForEntry.map((cred) => {
          return {
            id: cred.id,
            claimFormat: cred.claimFormat,
          }
        }),
        onCredChange: onCredChange,
      })
    },
    [submission, navigation, onCredChange]
  )

  const styles = StyleSheet.create({
    headerContainer: {
      paddingVertical: 20,
      justifyContent: 'center',
      alignItems: 'center',
    },
  })

  return (
    <ScreenLayout screen={Screens.OpenIDProofPresentation}>
      <View style={styles.headerContainer}>
        <Text style={TextTheme.headerTitle}>{t('ProofRequest.OID4VCTitle')}</Text>
      </View>
      <OpenIdProofRequestDisplay
        // Removes an open image, which on iOS would keep the result view from appearing.
        key={String(acceptModalVisible)}
        buttonsVisible={buttonsVisible}
        credential={credential}
        credentialsRequested={credentialsRequested}
        onPressAltCredChange={handleAltCredChange}
        onPressAccept={handleAcceptTouched}
        onPressDecline={handleDeclineTouched}
        onPressDismiss={handleDismiss}
        selectedCredentialsSubmission={selectedCredentialsSubmission}
        submission={submission}
        verifierName={verifierName}
      />
      <ProofRequestAccept visible={acceptModalVisible} proofId={''} confirmationOnly={true} />
      <CommonRemoveModal
        usage={ModalUsage.ProofRequestDecline}
        visible={declineModalVisible}
        // iOS keeps a closing modal's buttons pressable, so a late press must find nothing to call.
        onSubmit={declineModalVisible ? handleDismiss : undefined}
        onCancel={declineModalVisible ? toggleDeclineModalVisible : undefined}
      />
    </ScreenLayout>
  )
}

export default OpenIDProofPresentation
