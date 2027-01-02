import React from 'react'
import { StyleSheet, View } from 'react-native'

import LoadingSpinner from '../../components/animated/LoadingSpinner'
import { useTheme } from '../../contexts/theme'

import { OpenIDLoadingViewModelArgs, useOpenIDLoadingViewModel } from './useOpenIDLoadingViewModel'

export type OpenIDLoadingViewProps = OpenIDLoadingViewModelArgs

const styles = StyleSheet.create({ pageContainer: { flex: 1, justifyContent: 'center', alignItems: 'center' } })

const OpenIDLoadingContent: React.FC<OpenIDLoadingViewProps> = (props) => {
  useOpenIDLoadingViewModel(props)
  const { ColorPalette } = useTheme()

  return (
    <View style={styles.pageContainer}>
      <LoadingSpinner color={ColorPalette.brand.loadingIcon} name="loading" size={50} />
    </View>
  )
}

// One mounting loads one link, so another link starts with a fresh screen.
const OpenIDLoadingView: React.FC<OpenIDLoadingViewProps> = (props) => (
  <OpenIDLoadingContent
    key={props.openIDUri === undefined ? `request ${props.openIDPresentationUri}` : `offer ${props.openIDUri}`}
    {...props}
  />
)

export default OpenIDLoadingView
