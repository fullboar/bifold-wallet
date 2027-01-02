import { useOptionalAgent } from '@bifold/react-hooks'
import { StackScreenProps } from '@react-navigation/stack'
import React, { useCallback, useEffect, useState } from 'react'
import { BackHandler, View, StyleSheet } from 'react-native'

import { DeliveryStackParams, Screens } from '../../../types/navigators'
import { useServices, TOKENS } from '../../../container-api'
import LoadingSpinner from '../../../components/animated/LoadingSpinner'
import FullScreenErrorModal from '../../../components/modals/FullScreenErrorModal'
import OpenIDLoadingView from '../../../features/openid-loading/OpenIDLoadingView'
import { OpenIDLoadingActions } from '../../../features/openid-loading/useOpenIDLoadingViewModel'
import { TabStacks } from '../../../types/navigators'
import { BifoldError } from '../../../types/error'
import { useTheme } from '../../../contexts/theme'
import { useOpenIDLoadingServices } from '../hooks/openid'

type ConnectionProps = StackScreenProps<DeliveryStackParams, Screens.OpenIDConnection>

const OpenIDConnection: React.FC<ConnectionProps> = ({ navigation, route }) => {
  const { openIDUri, openIDPresentationUri } = route.params
  const [logger] = useServices([TOKENS.UTIL_LOGGER])
  const { ColorPalette } = useTheme()
  const services = useOpenIDLoadingServices(useOptionalAgent().agent)
  const [failure, setFailure] = useState<BifoldError>()

  const styles = StyleSheet.create({
    pageContainer: {
      flex: 1,
      justifyContent: 'center',
      alignItems: 'center',
    },
  })

  useEffect(() => {
    const backHandler = BackHandler.addEventListener('hardwareBackPress', () => true)
    return () => backHandler.remove()
  }, [])

  const onOfferReady = useCallback<OpenIDLoadingActions['onOfferReady']>(
    ({ credential }) => {
      logger?.info(`Connection: Handling OpenID4VCi Credential, navigate to CredentialOffer`)
      navigation.replace(Screens.OpenIDCredentialOffer, { credential })
    },
    [logger, navigation]
  )

  const onProofRequestReady = useCallback<OpenIDLoadingActions['onProofRequestReady']>(
    ({ request }) => {
      navigation.replace(Screens.OpenIDProofPresentation, { credential: request })
    },
    [navigation]
  )

  const onFailed = useCallback<OpenIDLoadingActions['onFailed']>(({ error }) => setFailure(error), [])

  const actions = { onOfferReady, onProofRequestReady, onFailed }

  const loading = () => {
    if (services && openIDUri) {
      return <OpenIDLoadingView openIDUri={openIDUri} services={services} {...actions} />
    }

    if (services && openIDPresentationUri) {
      return <OpenIDLoadingView openIDPresentationUri={openIDPresentationUri} services={services} {...actions} />
    }

    return (
      <View style={styles.pageContainer}>
        <LoadingSpinner color={ColorPalette.brand.loadingIcon} name="loading" size={50} />
      </View>
    )
  }

  return (
    <>
      {loading()}
      <FullScreenErrorModal
        errorTitle={failure?.title ?? ''}
        errorDescription={failure?.description ?? ''}
        visible={Boolean(failure)}
        onPressCTA={() => {
          navigation.getParent()?.navigate(TabStacks.HomeStack, { screen: Screens.Home })
        }}
      />
    </>
  )
}

export default OpenIDConnection
