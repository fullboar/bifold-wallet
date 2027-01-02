import { Button, ButtonType, testIdWithKey, ThemedText, useTheme } from '@bifold/core'
import { StackScreenProps } from '@react-navigation/stack'
import React, { useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ScrollView, StyleSheet, TextInput } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'

import { useOpenLink } from './openLink'
import { TrialStackParams } from './routes'

const PasteLinkScreen: React.FC<StackScreenProps<TrialStackParams, 'TrialPasteLink'>> = ({ navigation }) => {
  const { t } = useTranslation()
  const { ColorPalette, TextTheme } = useTheme()
  const [link, setLink] = useState('')
  const [failed, setFailed] = useState(false)
  const [opening, setOpening] = useState(false)

  // Replaced, not pushed, so that leaving the flow goes back to the scanner.
  const openFlow = useCallback((value: string) => navigation.replace('TrialOpenIDFlow', { link: value }), [navigation])
  const openLink = useOpenLink(openFlow)

  const open = async () => {
    setFailed(false)
    setOpening(true)
    try {
      await openLink(link.trim())
    } catch {
      setFailed(true)
    }
    setOpening(false)
  }

  const styles = StyleSheet.create({
    screen: { flex: 1, backgroundColor: ColorPalette.brand.primaryBackground },
    content: { margin: 20, gap: 20 },
    input: {
      ...TextTheme.normal,
      textAlignVertical: 'top',
      borderColor: ColorPalette.grayscale.darkGrey,
      borderWidth: 1,
      borderRadius: 5,
      backgroundColor: ColorPalette.grayscale.lightGrey,
    },
  })

  return (
    <SafeAreaView style={styles.screen} edges={['left', 'right', 'bottom']}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <ThemedText>{t('Trial.PasteLabel')}</ThemedText>
        <TextInput
          testID={testIdWithKey('TrialLinkInput')}
          accessibilityLabel={t('Trial.PasteLabel')}
          style={styles.input}
          numberOfLines={10}
          multiline
          autoCapitalize="none"
          autoCorrect={false}
          value={link}
          onChangeText={(value) => {
            setLink(value)
            setFailed(false)
          }}
        />
        {failed && <ThemedText testID={testIdWithKey('TrialPasteError')}>{t('Trial.PasteInvalid')}</ThemedText>}
        <Button
          title={t('Trial.PasteOpen')}
          accessibilityLabel={t('Trial.PasteOpen')}
          testID={testIdWithKey('TrialOpenLink')}
          buttonType={ButtonType.Primary}
          onPress={open}
          disabled={opening || !link.trim()}
        />
      </ScrollView>
    </SafeAreaView>
  )
}

export default PasteLinkScreen
