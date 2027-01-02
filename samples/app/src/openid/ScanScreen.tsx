import {
  Button,
  ButtonType,
  QrCodeScanError,
  ScanCamera,
  Stacks,
  testIdWithKey,
  ThemedText,
  useTheme,
} from '@bifold/core'
import { NavigationProp, ParamListBase, useIsFocused, useNavigation } from '@react-navigation/native'
import React, { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ActivityIndicator, AppState, Linking, Platform, StyleSheet, View } from 'react-native'
import { check, PermissionStatus, PERMISSIONS, request, RESULTS } from 'react-native-permissions'
import { SafeAreaView } from 'react-native-safe-area-context'

import { useOpenLink } from './openLink'

type CameraPermission = 'checking' | 'askable' | 'blocked' | 'granted'

const CAMERA = Platform.OS === 'ios' ? PERMISSIONS.IOS.CAMERA : PERMISSIONS.ANDROID.CAMERA

const toCameraPermission = (status: PermissionStatus): CameraPermission => {
  if (status === RESULTS.GRANTED) {
    return 'granted'
  }

  return status === RESULTS.DENIED ? 'askable' : 'blocked'
}

const useCameraPermission = () => {
  const [permission, setPermission] = useState<CameraPermission>('checking')

  const read = useCallback(async (method: (camera: typeof CAMERA) => Promise<PermissionStatus>) => {
    try {
      setPermission(toCameraPermission(await method(CAMERA)))
    } catch {
      setPermission('blocked')
    }
  }, [])

  useEffect(() => {
    read(check)

    // Only a grant made in Settings is applied here: Android's check reports a blocked
    // permission as one that can still be asked for.
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        check(CAMERA)
          .then((status) => status === RESULTS.GRANTED && setPermission('granted'))
          // A failed re-read leaves the message on screen, with its button.
          .catch(() => undefined)
      }
    })

    return () => subscription.remove()
  }, [read])

  return { permission, ask: () => read(request) }
}

const ScanScreen: React.FC = () => {
  const { t } = useTranslation()
  const { ColorPalette } = useTheme()
  const navigation = useNavigation<NavigationProp<ParamListBase>>()
  const isFocused = useIsFocused()
  const { permission, ask } = useCameraPermission()
  const [error, setError] = useState<QrCodeScanError | null>(null)

  const openFlow = useCallback(
    (link: string) => {
      navigation.getParent()?.navigate(Stacks.CustomNavStack1, { screen: 'TrialOpenIDFlow', params: { link } })
    },
    [navigation]
  )
  const openLink = useOpenLink(openFlow)

  const handleCodeScan = useCallback(
    async (value: string) => {
      setError(null)
      try {
        await openLink(value)
      } catch {
        setError(new QrCodeScanError(t('Trial.ScanInvalid'), value))
      }
    },
    [openLink, t]
  )

  const styles = StyleSheet.create({
    screen: { flex: 1, backgroundColor: ColorPalette.brand.primaryBackground },
    camera: { flex: 1, overflow: 'hidden', justifyContent: 'center' },
    access: { margin: 20, gap: 20 },
    footer: { margin: 20, gap: 20 },
    message: { textAlign: 'center' },
  })

  const cameraAccess = () => {
    if (permission === 'checking') {
      return <ActivityIndicator color={ColorPalette.brand.primary} />
    }

    const label = permission === 'askable' ? t('Trial.AllowCamera') : t('Trial.OpenSettings')

    return (
      <View style={styles.access}>
        <ThemedText style={styles.message}>{t('Trial.CameraNeeded')}</ThemedText>
        <Button
          title={label}
          accessibilityLabel={label}
          testID={testIdWithKey('TrialCameraAccess')}
          buttonType={ButtonType.Primary}
          onPress={permission === 'askable' ? ask : () => Linking.openSettings()}
        />
      </View>
    )
  }

  return (
    <SafeAreaView style={styles.screen} edges={['left', 'right', 'bottom']}>
      <View style={styles.camera}>
        {permission === 'granted'
          ? // ScanCamera stops after one code, so it is mounted afresh each time the screen is returned to.
            isFocused && <ScanCamera handleCodeScan={handleCodeScan} error={error} enableCameraOnError />
          : cameraAccess()}
      </View>
      <View style={styles.footer}>
        <ThemedText style={styles.message} testID={testIdWithKey('TrialScanMessage')}>
          {error?.message ?? t('Trial.ScanHint')}
        </ThemedText>
        <Button
          title={t('Trial.PasteLink')}
          accessibilityLabel={t('Trial.PasteLink')}
          testID={testIdWithKey('TrialPasteLink')}
          buttonType={ButtonType.Secondary}
          onPress={() => navigation.getParent()?.navigate(Stacks.CustomNavStack1, { screen: 'TrialPasteLink' })}
        />
      </View>
    </SafeAreaView>
  )
}

export default ScanScreen
