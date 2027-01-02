import { useAgent } from '@bifold/react-hooks'
import { StackScreenProps } from '@react-navigation/stack'
import React, { useCallback, useMemo } from 'react'
import { DeviceEventEmitter } from 'react-native'

import { EventTypes } from '../../../constants'
import { TOKENS, useServices } from '../../../container-api'
import { useAnimatedComponents } from '../../../contexts/animated-components'
import { createOpenIDCredentialOfferServices } from '../../../features/openid-credential-offer/createOpenIDCredentialOfferServices'
import OpenIDCredentialOfferView from '../../../features/openid-credential-offer/OpenIDCredentialOfferView'
import { OpenIDCredentialOfferOutcomeActions } from '../../../features/openid-credential-offer/useOpenIDCredentialOfferViewModel'
import ScreenLayout from '../../../layout/ScreenLayout'
import { useCredentialOfferAcceptNavigation } from '../../../screens/CredentialOfferAccept'
import { DeliveryStackParams, Screens, TabStacks } from '../../../types/navigators'
import { useOpenIDCredentials } from '../context/OpenIDCredentialRecordProvider'

type OpenIDCredentialDetailsProps = StackScreenProps<DeliveryStackParams, Screens.OpenIDCredentialOffer>

// Nothing to do: the view shows the result.
const onAccepted = () => {}

const onFailed: OpenIDCredentialOfferOutcomeActions['onFailed'] = ({ error }) => {
  DeviceEventEmitter.emit(EventTypes.ERROR_ADDED, error)
}

const OpenIDCredentialOffer: React.FC<OpenIDCredentialDetailsProps> = ({ navigation, route }) => {
  // FIXME: change params to accept credential id to avoid 'non-serializable' warnings
  const { credential } = route.params
  const [logger] = useServices([TOKENS.UTIL_LOGGER])
  const { agent } = useAgent()
  const { resolveBundleForCredential } = useOpenIDCredentials()
  const animations = useAnimatedComponents()
  const { onDone } = useCredentialOfferAcceptNavigation()

  const agentServices = useMemo(() => createOpenIDCredentialOfferServices(agent, logger), [agent, logger])
  const services = useMemo(
    () => ({ ...agentServices, resolveBundle: resolveBundleForCredential }),
    [agentServices, resolveBundleForCredential]
  )

  const onDeclined = useCallback(() => {
    navigation.getParent()?.navigate(TabStacks.HomeStack, { screen: Screens.Home })
  }, [navigation])

  return (
    <ScreenLayout screen={Screens.OpenIDCredentialDetails}>
      <OpenIDCredentialOfferView
        credential={credential}
        services={services}
        animations={animations}
        onAccepted={onAccepted}
        onDeclined={onDeclined}
        onDone={onDone}
        onFailed={onFailed}
      />
    </ScreenLayout>
  )
}

export default OpenIDCredentialOffer
