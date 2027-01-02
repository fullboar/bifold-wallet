import { testIdWithKey, ThemedText, useTheme } from '@bifold/core'
import { ParamListBase } from '@react-navigation/native'
import { StackNavigationProp, StackScreenProps } from '@react-navigation/stack'
import React, { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { ActivityIndicator, StyleSheet, View } from 'react-native'

import { isOpenIdLink } from './openLink'
import { TrialStackParams } from './routes'

// Placeholder: nothing is loaded from the link yet.
const FlowScreen: React.FC<StackScreenProps<TrialStackParams, 'TrialOpenIDFlow'>> = ({ navigation, route }) => {
  const { t } = useTranslation()
  const { ColorPalette } = useTheme()
  const supported = isOpenIdLink(route.params.link)

  // The custom stack slot takes no options, so the back gesture is turned off from inside it.
  useEffect(() => {
    navigation.getParent<StackNavigationProp<ParamListBase>>()?.setOptions({ gestureEnabled: false })
  }, [navigation])

  const styles = StyleSheet.create({
    screen: {
      flex: 1,
      justifyContent: 'center',
      alignItems: 'center',
      padding: 20,
      gap: 20,
      backgroundColor: ColorPalette.brand.primaryBackground,
    },
    message: { textAlign: 'center' },
  })

  return (
    <View style={styles.screen}>
      {supported && <ActivityIndicator size="large" color={ColorPalette.brand.primary} />}
      <ThemedText style={styles.message} testID={testIdWithKey('TrialFlowMessage')}>
        {supported ? t('Trial.Loading') : t('Trial.UnsupportedLink')}
      </ThemedText>
    </View>
  )
}

export default FlowScreen
