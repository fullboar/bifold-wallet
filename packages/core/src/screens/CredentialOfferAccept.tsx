import { useAgent } from '@bifold/react-hooks'
import { DidCommCredentialExchangeRecord } from '@credo-ts/didcomm'
import { useNavigation } from '@react-navigation/native'
import React, { useCallback } from 'react'

import { TOKENS, useServices } from '../container-api'
import { useAnimatedComponents } from '../contexts/animated-components'
import CredentialOfferAcceptView from '../features/credential-offer-accept/CredentialOfferAcceptView'
import { Screens, TabStacks } from '../types/navigators'
import { ensureCredentialMetadata } from '../utils/credential'

export interface CredentialOfferAcceptProps {
  visible: boolean
  credentialId: string
  confirmationOnly?: boolean
}

const CredentialOfferAccept: React.FC<CredentialOfferAcceptProps> = ({ visible, credentialId, confirmationOnly }) => {
  const { agent } = useAgent()
  const navigation = useNavigation()
  const animations = useAnimatedComponents()
  const [{ connectionTimerDelay }, logger] = useServices([TOKENS.CONFIG, TOKENS.UTIL_LOGGER])

  const fillCredentialMetadata = useCallback(
    (credential: DidCommCredentialExchangeRecord) => ensureCredentialMetadata(credential, agent, undefined, logger),
    [agent, logger]
  )

  const onLeft = useCallback(() => {
    navigation.getParent()?.navigate(TabStacks.HomeStack, { screen: Screens.Home })
  }, [navigation])

  const onDone = useCallback(() => {
    navigation.getParent()?.navigate(TabStacks.CredentialStack, { screen: Screens.Credentials })
  }, [navigation])

  return (
    <CredentialOfferAcceptView
      visible={visible}
      credentialId={credentialId}
      confirmationOnly={confirmationOnly}
      services={{ fillCredentialMetadata }}
      timeoutMs={connectionTimerDelay}
      animations={animations}
      onDone={onDone}
      onLeft={onLeft}
    />
  )
}

export default CredentialOfferAccept
