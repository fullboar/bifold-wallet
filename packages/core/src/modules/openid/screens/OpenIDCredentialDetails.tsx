import { useAgent } from '@bifold/react-hooks'
import { StackScreenProps } from '@react-navigation/stack'
import React, { useCallback, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { DeviceEventEmitter } from 'react-native'

import { EventTypes } from '../../../constants'
import { TOKENS, useServices } from '../../../container-api'
import { createOpenIDCredentialDetailsServices } from '../../../features/openid-credential-details/createOpenIDCredentialDetailsServices'
import OpenIDCredentialDetailsView from '../../../features/openid-credential-details/OpenIDCredentialDetailsView'
import {
  OpenIDCredentialDetailsActions,
  OpenIDCredentialDetailsServices,
} from '../../../features/openid-credential-details/useOpenIDCredentialDetailsViewModel'
import ScreenLayout from '../../../layout/ScreenLayout'
import { BifoldError } from '../../../types/error'
import { RootStackParams, Screens } from '../../../types/navigators'

export enum OpenIDCredScreenMode {
  offer,
  details,
}

type OpenIDCredentialDetailsProps = StackScreenProps<RootStackParams, Screens.OpenIDCredentialDetails>

const OpenIDCredentialDetails: React.FC<OpenIDCredentialDetailsProps> = ({ navigation, route }) => {
  const { credentialId, type } = route.params
  const { t } = useTranslation()
  const { agent } = useAgent()
  const [bundleResolver] = useServices([TOKENS.UTIL_OCA_RESOLVER])

  const agentServices = useMemo(() => createOpenIDCredentialDetailsServices(agent), [agent])
  const resolveOcaBundle = useCallback<OpenIDCredentialDetailsServices['resolveOcaBundle']>(
    (params) => bundleResolver.resolveAllBundles(params),
    [bundleResolver]
  )
  const services = useMemo(() => ({ ...agentServices, resolveOcaBundle }), [agentServices, resolveOcaBundle])

  const onRemoved = useCallback(() => navigation.pop(), [navigation])

  const onFailed = useCallback<OpenIDCredentialDetailsActions['onFailed']>(
    ({ operation, error }) => {
      // #196: a failed removal is still shown as the decline error.
      const shown =
        operation === 'remove'
          ? new BifoldError(t('Error.Title1025'), t('Error.Message1025'), error.message, 1025)
          : error
      DeviceEventEmitter.emit(EventTypes.ERROR_ADDED, shown)
    },
    [t]
  )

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
