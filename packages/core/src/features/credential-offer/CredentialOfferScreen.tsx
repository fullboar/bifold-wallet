import React from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'

import { AnimatedComponents } from '../../animated-components'
import Button, { ButtonType } from '../../components/buttons/Button'
import ConnectionImage from '../../components/misc/ConnectionImage'
import CredentialCardGen from '../../components/misc/CredentialCardGen'
import CommonRemoveModal from '../../components/modals/CommonRemoveModal'
import Record from '../../components/record/Record'
import { ThemedText } from '../../components/texts/ThemedText'
import { useTheme } from '../../contexts/theme'
import { ModalUsage } from '../../types/remove'
import { testIdWithKey } from '../../utils/testable'
import CredentialOfferAcceptView from '../credential-offer-accept/CredentialOfferAcceptView'

import {
  CredentialOfferActions,
  CredentialOfferViewModelArgs,
  useCredentialOfferViewModel,
} from './useCredentialOfferViewModel'

export type CredentialOfferScreenProps = CredentialOfferViewModelArgs &
  CredentialOfferActions & {
    /** For the accept view this screen draws. */
    timeoutMs?: number
    animations: Pick<AnimatedComponents, 'RecordLoading' | 'CredentialAdded' | 'CredentialPending'>
    ConnectionAlert: React.FC<{ connectionLabel?: string }>
  }

const CredentialOfferContent: React.FC<CredentialOfferScreenProps> = ({
  timeoutMs,
  animations,
  ConnectionAlert,
  onDone,
  onLeft,
  ...args
}) => {
  const { t } = useTranslation()
  const { ColorPalette } = useTheme()
  const {
    credential,
    isLoading,
    isPrepared,
    fields,
    contactName,
    headerContactName,
    showsConnectionAlert,
    isAcceptViewVisible,
    isDeclineConfirmationVisible,
    handleAccept,
    handleToggleDeclineConfirmation,
    handleConfirmDecline,
  } = useCredentialOfferViewModel(args)
  const { RecordLoading } = animations

  const styles = StyleSheet.create({
    headerTextContainer: {
      paddingHorizontal: 25,
      paddingVertical: 16,
    },
    headerText: {
      flexShrink: 1,
    },
    footerButton: {
      paddingTop: 10,
    },
  })

  const header = () => {
    return (
      <>
        <ConnectionImage connectionId={credential?.connectionId} />
        <View style={styles.headerTextContainer}>
          <ThemedText style={styles.headerText} testID={testIdWithKey('HeaderText')}>
            <ThemedText>{headerContactName}</ThemedText> {t('CredentialOffer.IsOfferingYouACredential')}
          </ThemedText>
        </View>
        {isPrepared && credential && (
          <View style={{ marginHorizontal: 15, marginBottom: 16 }}>
            <CredentialCardGen credential={credential} />
          </View>
        )}
      </>
    )
  }

  const footer = () => {
    return (
      <View
        style={{
          paddingHorizontal: 25,
          paddingVertical: 16,
          paddingBottom: 26,
          backgroundColor: ColorPalette.brand.secondaryBackground,
        }}
      >
        {isLoading ? <RecordLoading /> : null}
        {showsConnectionAlert && <ConnectionAlert connectionLabel={contactName} />}
        <View style={styles.footerButton}>
          <Button
            title={t('Global.Accept')}
            accessibilityLabel={t('Global.Accept')}
            testID={testIdWithKey('AcceptCredentialOffer')}
            buttonType={ButtonType.Primary}
            onPress={handleAccept}
            disabled={!isPrepared}
          />
        </View>
        <View style={styles.footerButton}>
          <Button
            title={t('Global.Decline')}
            accessibilityLabel={t('Global.Decline')}
            testID={testIdWithKey('DeclineCredentialOffer')}
            buttonType={ButtonType.Secondary}
            onPress={handleToggleDeclineConfirmation}
          />
        </View>
      </View>
    )
  }

  return (
    <SafeAreaView style={{ flexGrow: 1 }} edges={['bottom', 'left', 'right']}>
      {credential && <Record fields={fields} header={header} footer={footer} />}
      {!credential && isLoading && <RecordLoading />}
      <CredentialOfferAcceptView
        visible={isAcceptViewVisible}
        credentialId={args.credentialId}
        services={args.services}
        timeoutMs={timeoutMs}
        animations={animations}
        onDone={onDone}
        onLeft={onLeft}
      />
      <CommonRemoveModal
        usage={ModalUsage.CredentialOfferDecline}
        visible={isDeclineConfirmationVisible}
        onSubmit={handleConfirmDecline}
        // iOS keeps a closing modal's buttons pressable, and this toggle would open it again.
        onCancel={isDeclineConfirmationVisible ? handleToggleDeclineConfirmation : undefined}
      />
    </SafeAreaView>
  )
}

// One mounting handles one offer, so another `credentialId` starts with a fresh screen.
const CredentialOfferScreen: React.FC<CredentialOfferScreenProps> = (props) => (
  <CredentialOfferContent key={props.credentialId} {...props} />
)

export default CredentialOfferScreen
