import { ButtonLocation, IconButton, testIdWithKey, useDefaultStackOptions, useTheme } from '@bifold/core'
import { createStackNavigator } from '@react-navigation/stack'
import React from 'react'
import { useTranslation } from 'react-i18next'

import FlowScreen from './FlowScreen'
import PasteLinkScreen from './PasteLinkScreen'
import { TrialStackParams } from './routes'

const Stack = createStackNavigator<TrialStackParams>()

const TrialStack: React.FC = () => {
  const defaultStackOptions = useDefaultStackOptions(useTheme())
  const { t } = useTranslation()

  return (
    <Stack.Navigator screenOptions={defaultStackOptions}>
      <Stack.Screen
        name="TrialOpenIDFlow"
        component={FlowScreen}
        options={({ navigation }) => ({
          title: '',
          gestureEnabled: false,
          headerLeft: () => (
            <IconButton
              buttonLocation={ButtonLocation.Left}
              accessibilityLabel={t('Trial.Cancel')}
              testID={testIdWithKey('TrialCancel')}
              icon="close"
              onPress={() => navigation.goBack()}
            />
          ),
        })}
      />
      <Stack.Screen name="TrialPasteLink" component={PasteLinkScreen} options={{ title: t('Trial.PasteLink') }} />
    </Stack.Navigator>
  )
}

export default TrialStack
