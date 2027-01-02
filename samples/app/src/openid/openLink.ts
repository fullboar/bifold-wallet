import {
  BifoldAgent,
  connectFromScanOrDeepLink,
  isOpenIdCredentialOffer,
  isOpenIdPresentationRequest,
  TOKENS,
  useServices,
} from '@bifold/core'
import { useAgent } from '@bifold/react-hooks'
import { NavigationProp, ParamListBase, useNavigation } from '@react-navigation/native'
import { useCallback } from 'react'

export const isOpenIdLink = (link: string) => isOpenIdCredentialOffer(link) || isOpenIdPresentationRequest(link)

export const useOpenLink = (openFlow: (link: string) => void) => {
  const { agent } = useAgent<BifoldAgent>()
  const navigation = useNavigation<NavigationProp<ParamListBase>>()
  const [logger, { enableImplicitInvitations, enableReuseConnections }] = useServices([
    TOKENS.UTIL_LOGGER,
    TOKENS.CONFIG,
  ])

  return useCallback(
    async (link: string): Promise<void> => {
      if (isOpenIdLink(link)) {
        openFlow(link)
        return
      }

      await connectFromScanOrDeepLink(
        link,
        agent,
        logger,
        navigation.getParent(),
        false, // isDeepLink
        enableImplicitInvitations,
        enableReuseConnections
      )
    },
    [openFlow, agent, logger, navigation, enableImplicitInvitations, enableReuseConnections]
  )
}
