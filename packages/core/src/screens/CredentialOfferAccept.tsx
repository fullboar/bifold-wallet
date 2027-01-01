import { useAgent } from '@bifold/react-hooks'
import { DidCommCredentialExchangeRecord } from '@credo-ts/didcomm'
import { useNavigation } from '@react-navigation/native'
import React, { useCallback } from 'react'

import { TOKENS, useServices } from '../container-api'
import { useAnimatedComponents } from '../contexts/animated-components'
import CredentialOfferAcceptView from '../features/credential-offer-accept/CredentialOfferAcceptView'
import { CredentialOfferAcceptActions } from '../features/credential-offer-accept/useCredentialOfferAcceptViewModel'
import { Screens, TabStacks } from '../types/navigators'
import { ensureCredentialMetadata } from '../utils/credential'

export interface CredentialOfferAcceptProps {
  visible: boolean
  credentialId: string
  confirmationOnly?: boolean
}

/**
 * Today's navigation for the accept view: Done to the credential list, "Back to home" to Home, through the hook's parent.
 * Only for the old-screen wrappers in this folder. Goes when they do.
 */
export const useCredentialOfferAcceptNavigation = (): CredentialOfferAcceptActions => {
  const navigation = useNavigation()

  const onLeft = useCallback(() => {
    navigation.getParent()?.navigate(TabStacks.HomeStack, { screen: Screens.Home })
  }, [navigation])

  const onDone = useCallback(() => {
    navigation.getParent()?.navigate(TabStacks.CredentialStack, { screen: Screens.Credentials })
  }, [navigation])

  return { onDone, onLeft }
}

const CredentialOfferAccept: React.FC<CredentialOfferAcceptProps> = ({ visible, credentialId, confirmationOnly }) => {
  const { agent } = useAgent()
  const { onDone, onLeft } = useCredentialOfferAcceptNavigation()
  const animations = useAnimatedComponents()
  const [{ connectionTimerDelay }, logger] = useServices([TOKENS.CONFIG, TOKENS.UTIL_LOGGER])

  const fillCredentialMetadata = useCallback(
    (credential: DidCommCredentialExchangeRecord) => ensureCredentialMetadata(credential, agent, undefined, logger),
    [agent, logger]
  )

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
