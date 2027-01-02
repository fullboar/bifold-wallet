import React from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet, Text, View } from 'react-native'

import { AnimatedComponents } from '../../animated-components'
import CommonRemoveModal from '../../components/modals/CommonRemoveModal'
import { useTheme } from '../../contexts/theme'
import OpenIdProofRequestDisplay from '../../modules/openid/features/OpenIDProofPresentation/OpenIDProofRequestDisplay'
import { OpenId4VPRequestRecord } from '../../modules/openid/types'
import { ModalUsage } from '../../types/remove'
import ProofRequestAcceptView from '../proof-request-accept/ProofRequestAcceptView'

import { OpenIDProofRequestViewModelArgs, useOpenIDProofRequestViewModel } from './useOpenIDProofRequestViewModel'

export type OpenIDProofRequestViewProps = OpenIDProofRequestViewModelArgs & {
  onDone: () => void
  animations: Pick<AnimatedComponents, 'SendingProof' | 'SentProof'>
}

const OpenIDProofRequestContent: React.FC<OpenIDProofRequestViewProps> = ({ onDone, animations, ...args }) => {
  const { t } = useTranslation()
  const { TextTheme } = useTheme()
  const {
    submission,
    credentials,
    selection,
    verifierHostName,
    areButtonsEnabled,
    isSentViewVisible,
    isDeclineConfirmationVisible,
    handleShare,
    handleToggleDeclineConfirmation,
    handleConfirmDecline,
    handleDismiss,
    handleChooseCredential,
  } = useOpenIDProofRequestViewModel(args)

  const styles = StyleSheet.create({
    headerContainer: {
      paddingVertical: 20,
      justifyContent: 'center',
      alignItems: 'center',
    },
  })

  return (
    <>
      <View style={styles.headerContainer}>
        <Text style={TextTheme.headerTitle}>{t('ProofRequest.OID4VCTitle')}</Text>
      </View>
      <OpenIdProofRequestDisplay
        // Removes an open image, which on iOS would keep the result view from appearing.
        key={String(isSentViewVisible)}
        buttonsVisible={areButtonsEnabled}
        credential={args.request}
        credentialsRequested={credentials}
        onPressAltCredChange={handleChooseCredential}
        onPressAccept={handleShare}
        onPressDecline={handleToggleDeclineConfirmation}
        onPressDismiss={handleDismiss}
        selectedCredentialsSubmission={selection}
        submission={submission}
        verifierName={verifierHostName}
      />
      <ProofRequestAcceptView
        visible={isSentViewVisible}
        proofId={''}
        confirmationOnly
        animations={animations}
        onDone={onDone}
        onLeft={onDone}
      />
      <CommonRemoveModal
        usage={ModalUsage.ProofRequestDecline}
        visible={isDeclineConfirmationVisible}
        // iOS keeps a closing modal's buttons pressable, so a late press must find nothing to call.
        onSubmit={isDeclineConfirmationVisible ? handleConfirmDecline : undefined}
        onCancel={isDeclineConfirmationVisible ? handleToggleDeclineConfirmation : undefined}
      />
    </>
  )
}

const requestKeys = new WeakMap<OpenId4VPRequestRecord, number>()
let lastRequestKey = 0

// A request isn't saved and has no id of its own.
const keyFor = (request: OpenId4VPRequestRecord) => {
  const key = requestKeys.get(request) ?? ++lastRequestKey
  requestKeys.set(request, key)
  return key
}

// One mounting handles one request, so another request object starts with a fresh screen.
const OpenIDProofRequestView: React.FC<OpenIDProofRequestViewProps> = (props) => (
  <OpenIDProofRequestContent key={keyFor(props.request)} {...props} />
)

export default OpenIDProofRequestView
