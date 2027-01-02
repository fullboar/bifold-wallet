// hooks/useOpenIdReplacementNavigation.ts
import { useCallback, useMemo } from 'react'
import { useNavigation, NavigationProp } from '@react-navigation/native'
import Toast from 'react-native-toast-message'
import { TOKENS, useServices } from '../../../container-api'
import {
  OpenIDReplacementActions,
  useOpenIDReplacement,
} from '../../../features/openid-replacement/useOpenIDReplacement'
import { RootStackParams, Screens, Stacks } from '../../../types/navigators'

type OpenReplacementOfferFn = (replacementId: string) => void

const onNotReady = () => {
  Toast.show({ type: 'info', text1: 'Preparing credential', text2: 'Please try again in a moment.' })
}

/**
 * A hook that returns a function to open the OpenID Credential Offer screen for a replacement credential
 */
export function useOpenIdReplacementNavigation(): OpenReplacementOfferFn {
  const navigation = useNavigation<NavigationProp<RootStackParams>>()
  const [orchestrator] = useServices([TOKENS.UTIL_REFRESH_ORCHESTRATOR])

  // The orchestrator's in-memory cache only: no repository lookup.
  const services = useMemo(
    () => ({ findReplacement: (replacementId: string) => orchestrator.resolveFull(replacementId) }),
    [orchestrator]
  )

  const onOfferReady = useCallback<OpenIDReplacementActions['onOfferReady']>(
    ({ credential }) => {
      navigation.navigate(Stacks.ConnectionStack, {
        screen: Screens.OpenIDCredentialOffer,
        params: { credential },
      })
    },
    [navigation]
  )

  const openReplacement = useOpenIDReplacement({ services, onOfferReady, onNotReady })

  return useCallback<OpenReplacementOfferFn>(
    (replacementId) => {
      if (!replacementId) {
        Toast.show({ type: 'error', text1: 'Missing replacement', text2: 'No replacementId in notification.' })
        return
      }

      openReplacement(replacementId)
    },
    [openReplacement]
  )
}
