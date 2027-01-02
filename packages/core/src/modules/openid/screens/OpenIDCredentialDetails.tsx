import { useAgent } from '@bifold/react-hooks'
import { StackScreenProps } from '@react-navigation/stack'
import React, { useCallback, useMemo } from 'react'
import { DeviceEventEmitter } from 'react-native'

import { EventTypes } from '../../../constants'
import { createOpenIDCredentialDetailsServices } from '../../../features/openid-credential-details/createOpenIDCredentialDetailsServices'
import OpenIDCredentialDetailsView from '../../../features/openid-credential-details/OpenIDCredentialDetailsView'
import { OpenIDCredentialDetailsActions } from '../../../features/openid-credential-details/useOpenIDCredentialDetailsViewModel'
import ScreenLayout from '../../../layout/ScreenLayout'
import { RootStackParams, Screens } from '../../../types/navigators'

export enum OpenIDCredScreenMode {
  offer,
  details,
}

type OpenIDCredentialDetailsProps = StackScreenProps<RootStackParams, Screens.OpenIDCredentialDetails>

const OpenIDCredentialDetails: React.FC<OpenIDCredentialDetailsProps> = ({ navigation, route }) => {
  const { credentialId, type } = route.params
  const { agent } = useAgent()

  const services = useMemo(() => createOpenIDCredentialDetailsServices(agent), [agent])

  const onRemoved = useCallback(() => navigation.pop(), [navigation])

  const onFailed = useCallback<OpenIDCredentialDetailsActions['onFailed']>(({ error }) => {
    DeviceEventEmitter.emit(EventTypes.ERROR_ADDED, error)
  }, [])

  return (
    <ScreenLayout screen={Screens.OpenIDCredentialDetails}>
      <OpenIDCredentialDetailsView
        credentialId={credentialId}
        type={type}
        services={services}
        onRemoved={onRemoved}
        onFailed={onFailed}
      />
    </ScreenLayout>
  )
}

export default OpenIDCredentialDetails
