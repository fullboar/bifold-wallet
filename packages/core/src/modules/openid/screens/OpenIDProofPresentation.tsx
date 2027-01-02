import { useAgent } from '@bifold/react-hooks'
import { StackScreenProps } from '@react-navigation/stack'
import React, { useCallback, useMemo } from 'react'
import { DeviceEventEmitter, Linking } from 'react-native'

import { EventTypes } from '../../../constants'
import { TOKENS, useServices } from '../../../container-api'
import { useAnimatedComponents } from '../../../contexts/animated-components'
import { errorName } from '../../../features/failure'
import { createOpenIDProofRequestServices } from '../../../features/openid-proof-request/createOpenIDProofRequestServices'
import OpenIDProofRequestView from '../../../features/openid-proof-request/OpenIDProofRequestView'
import { getOpenIDEntryCredentials } from '../../../features/openid-proof-request/rules'
import {
  OpenIDChooseCredentialReply,
  OpenIDChooseCredentialRequest,
  OpenIDProofRequestOutcomeActions,
} from '../../../features/openid-proof-request/useOpenIDProofRequestViewModel'
import ScreenLayout from '../../../layout/ScreenLayout'
import { useProofRequestAcceptNavigation } from '../../../screens/ProofRequestAccept'
import { DeliveryStackParams, Screens, TabStacks } from '../../../types/navigators'
import { useOpenIDCredentials } from '../context/OpenIDCredentialRecordProvider'
import { formatOpenIdProofRequest } from '../displayProof'
import { OpenId4VPRequestRecord } from '../types'

type OpenIDProofPresentationProps = StackScreenProps<DeliveryStackParams, Screens.OpenIDProofPresentation>

// Nothing to do: the view shows the result.
const onShared = () => {}

const onFailed: OpenIDProofRequestOutcomeActions['onFailed'] = ({ error }) => {
  DeviceEventEmitter.emit(EventTypes.ERROR_ADDED, error)
}

// The picker's route takes each alternative with its claim format.
const alternativesFor = (
  request: OpenId4VPRequestRecord,
  { entryId, alternativeCredentialIds }: OpenIDChooseCredentialRequest
) => {
  const submission = formatOpenIdProofRequest(request)
  const matches = submission ? getOpenIDEntryCredentials(submission)[entryId] : []
  return matches.filter(({ id }) => alternativeCredentialIds.includes(id))
}

const OpenIDProofPresentation: React.FC<OpenIDProofPresentationProps> = ({ navigation, route }) => {
  const { credential } = route.params
  const [logger] = useServices([TOKENS.UTIL_LOGGER])
  const { agent } = useAgent()
  const { getCredentialById } = useOpenIDCredentials()
  const animations = useAnimatedComponents()
  const { onDone } = useProofRequestAcceptNavigation()

  const agentServices = useMemo(() => createOpenIDProofRequestServices(agent), [agent])
  const services = useMemo(() => ({ ...agentServices, getCredentialById }), [agentServices, getCredentialById])

  const onLeave = useCallback(() => {
    navigation.getParent()?.navigate(TabStacks.HomeStack, { screen: Screens.Home })
  }, [navigation])

  const onRedirect = useCallback(
    async ({ url }: { url: string }) => {
      try {
        await Linking.openURL(url)
      } catch (error) {
        logger.error('Failed to open the address from a verifier', { errorName: errorName(error) })
      }
    },
    [logger]
  )

  const onChooseCredential = useCallback(
    (question: OpenIDChooseCredentialRequest) =>
      new Promise<OpenIDChooseCredentialReply>((resolve) => {
        navigation.navigate(Screens.OpenIDProofCredentialSelect, {
          inputDescriptorID: question.entryId,
          selectedCredID: question.selectedCredentialId,
          altCredIDs: alternativesFor(credential, question),
          onCredChange: ({ id }) => resolve({ status: 'chosen', credentialId: id }),
        })
      }),
    [credential, navigation]
  )

  return (
    <ScreenLayout screen={Screens.OpenIDProofPresentation}>
      <OpenIDProofRequestView
        request={credential}
        services={services}
        animations={animations}
        onShared={onShared}
        onRedirect={onRedirect}
        onDeclined={onLeave}
        onCancelled={onLeave}
        onDone={onDone}
        onFailed={onFailed}
        onChooseCredential={onChooseCredential}
      />
    </ScreenLayout>
  )
}

export default OpenIDProofPresentation
