import React, { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { AccessibilityInfo, StyleSheet, View } from 'react-native'

import { AnimatedComponents } from '../../animated-components'
import Button, { ButtonType } from '../../components/buttons/Button'
import SafeAreaModal from '../../components/modals/SafeAreaModal'
import { ThemedText } from '../../components/texts/ThemedText'
import ScreenWrapper from '../../components/views/ScreenWrapper'
import { useTheme } from '../../contexts/theme'
import { testIdWithKey } from '../../utils/testable'

import {
  CredentialOfferAcceptViewModelArgs,
  useCredentialOfferAcceptViewModel,
} from './useCredentialOfferAcceptViewModel'

export type CredentialOfferAcceptViewProps = CredentialOfferAcceptViewModelArgs & {
  animations: Pick<AnimatedComponents, 'CredentialAdded' | 'CredentialPending'>
}

const CredentialOfferAcceptContent: React.FC<CredentialOfferAcceptViewProps> = ({ animations, ...args }) => {
  const { t } = useTranslation()
  const { isDelivered, isTakingTooLong, handleClose } = useCredentialOfferAcceptViewModel(args)
  const { ListItems } = useTheme()
  const { CredentialAdded, CredentialPending } = animations
  const styles = StyleSheet.create({
    image: {
      marginTop: 20,
    },
    messageContainer: {
      alignItems: 'center',
    },
    messageText: {
      textAlign: 'center',
      marginTop: 30,
    },
    delayMessageText: {
      textAlign: 'center',
      marginTop: 20,
    },
  })

  useEffect(() => {
    if (isTakingTooLong) {
      AccessibilityInfo.announceForAccessibility(t('Connection.TakingTooLong'))
    }
  }, [isTakingTooLong, t])

  const controls = (
    <>
      {!isDelivered && (
        <Button
          title={t('Loading.BackToHome')}
          accessibilityLabel={t('Loading.BackToHome')}
          testID={testIdWithKey('BackToHome')}
          onPress={handleClose}
          buttonType={ButtonType.ModalSecondary}
        />
      )}

      {isDelivered && (
        <Button
          title={t('Global.Done')}
          accessibilityLabel={t('Global.Done')}
          testID={testIdWithKey('Done')}
          onPress={handleClose}
          buttonType={ButtonType.ModalPrimary}
        />
      )}
    </>
  )

  return (
    <SafeAreaModal visible={args.visible} transparent animationType="none">
      <ScreenWrapper edges={['bottom', 'top', 'left', 'right']} controls={controls}>
        <View style={styles.messageContainer}>
          {!isDelivered && (
            <ThemedText
              style={[ListItems.credentialOfferTitle, styles.messageText]}
              testID={testIdWithKey('CredentialOnTheWay')}
            >
              {t('CredentialOffer.CredentialOnTheWay')}
            </ThemedText>
          )}

          {isDelivered && (
            <ThemedText
              style={[ListItems.credentialOfferTitle, styles.messageText]}
              testID={testIdWithKey('CredentialAddedToYourWallet')}
            >
              {t('CredentialOffer.CredentialAddedToYourWallet')}
            </ThemedText>
          )}
        </View>

        <View style={[styles.image, { minHeight: 250, alignItems: 'center', justifyContent: 'flex-end' }]}>
          {isDelivered && <CredentialAdded />}
          {!isDelivered && <CredentialPending />}
        </View>

        {isTakingTooLong && (
          <ThemedText
            style={[ListItems.credentialOfferDetails, styles.delayMessageText]}
            testID={testIdWithKey('TakingTooLong')}
          >
            {t('Connection.TakingTooLong')}
          </ThemedText>
        )}
      </ScreenWrapper>
    </SafeAreaModal>
  )
}

// One mounting handles one offer, so another `credentialId` starts with a fresh screen.
const CredentialOfferAcceptView: React.FC<CredentialOfferAcceptViewProps> = (props) => (
  <CredentialOfferAcceptContent key={props.credentialId} {...props} />
)

export default CredentialOfferAcceptView
