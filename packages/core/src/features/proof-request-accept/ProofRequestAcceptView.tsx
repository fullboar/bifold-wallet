import React from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet, View } from 'react-native'

import { AnimatedComponents } from '../../animated-components'
import Button, { ButtonType } from '../../components/buttons/Button'
import SafeAreaModal from '../../components/modals/SafeAreaModal'
import { ThemedText } from '../../components/texts/ThemedText'
import ScreenWrapper from '../../components/views/ScreenWrapper'
import { useTheme } from '../../contexts/theme'
import { testIdWithKey } from '../../utils/testable'

import { ProofRequestAcceptViewModelArgs, useProofRequestAcceptViewModel } from './useProofRequestAcceptViewModel'

export type ProofRequestAcceptViewProps = ProofRequestAcceptViewModelArgs & {
  visible: boolean
  animations: Pick<AnimatedComponents, 'SendingProof' | 'SentProof'>
}

const ProofRequestAcceptContent: React.FC<ProofRequestAcceptViewProps> = ({ visible, animations, ...args }) => {
  const { t } = useTranslation()
  const { isSent, handleClose } = useProofRequestAcceptViewModel(args)
  const { TextTheme } = useTheme()
  const { SendingProof, SentProof } = animations

  const styles = StyleSheet.create({
    image: {
      marginTop: 20,
    },
    messageContainer: {
      alignItems: 'center',
    },
    messageText: {
      fontWeight: TextTheme.normal.fontWeight,
      textAlign: 'center',
      marginTop: 30,
    },
  })

  const controls = (
    <Button
      title={t('Loading.BackToHome')}
      accessibilityLabel={t('Loading.BackToHome')}
      testID={testIdWithKey('BackToHome')}
      onPress={handleClose}
      buttonType={ButtonType.ModalSecondary}
    />
  )

  return (
    <SafeAreaModal visible={visible} transparent={true} animationType={'none'}>
      <ScreenWrapper edges={['bottom', 'top', 'left', 'right']} controls={controls}>
        <View style={styles.messageContainer}>
          {!isSent && (
            <ThemedText
              variant="modalHeadingThree"
              style={styles.messageText}
              testID={testIdWithKey('SendingProofRequest')}
            >
              {t('ProofRequest.SendingTheInformationSecurely')}
            </ThemedText>
          )}

          {isSent && (
            <ThemedText
              variant="modalHeadingThree"
              style={styles.messageText}
              testID={testIdWithKey('SentProofRequest')}
            >
              {t('ProofRequest.InformationSentSuccessfully')}
            </ThemedText>
          )}
        </View>

        <View style={[styles.image, { minHeight: 250, alignItems: 'center', justifyContent: 'flex-end' }]}>
          {!isSent && <SendingProof />}
          {isSent && <SentProof />}
        </View>
      </ScreenWrapper>
    </SafeAreaModal>
  )
}

// One mounting handles one proof request, so another `proofId` starts with a fresh screen.
const ProofRequestAcceptView: React.FC<ProofRequestAcceptViewProps> = (props) => (
  <ProofRequestAcceptContent key={props.proofId} {...props} />
)

export default ProofRequestAcceptView
