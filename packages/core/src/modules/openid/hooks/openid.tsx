import { useAgent } from '@bifold/react-hooks'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { DeviceEventEmitter } from 'react-native'
import { EventTypes } from '../../../constants'
import { TOKENS, useServices } from '../../../container-api'
import { createOpenIDLoadingServices } from '../../../features/openid-loading/createOpenIDLoadingServices'
import { OpenIDLoadingServices } from '../../../features/openid-loading/useOpenIDLoadingViewModel'
import { BifoldError } from '../../../types/error'
import { BifoldAgent } from '../../../utils/agent'
import { getCredentialsForProofRequest } from '../resolverProof'
import { OpenId4VPRequestRecord } from '../types'
import { OpenIDCredentialRecord } from '../credentialRecord'
import { useAttestation } from '../../../hooks/attestation'

type OpenIDContextProps = {
  openIDUri?: string
  openIDPresentationUri?: string
}

/** Nothing until the agent is ready. */
export const useOpenIDLoadingServices = (agent: BifoldAgent | undefined): OpenIDLoadingServices | undefined => {
  const [{ enableAttestation, enableHardwareBackedHolderBinding }] = useServices([TOKENS.CONFIG])
  const { retrieveAttestationJWT } = useAttestation()

  return useMemo(
    () =>
      agent
        ? createOpenIDLoadingServices(agent, {
            enableAttestation,
            enableHardwareBackedHolderBinding,
            retrieveAttestationJWT,
          })
        : undefined,
    [agent, enableAttestation, enableHardwareBackedHolderBinding, retrieveAttestationJWT]
  )
}

export const useOpenID = ({
  openIDUri,
  openIDPresentationUri,
}: OpenIDContextProps): OpenIDCredentialRecord | OpenId4VPRequestRecord | undefined => {
  const [openIdRecord, setOpenIdRecord] = useState<OpenIDCredentialRecord | OpenId4VPRequestRecord>()

  const { agent } = useAgent()
  const { t } = useTranslation()
  const services = useOpenIDLoadingServices(agent)

  const resolveOpenIDCredential = useCallback(
    async (uri: string) => {
      if (!services) {
        return
      }
      try {
        return await services.openOffer(uri)
      } catch (err: unknown) {
        const errorMessage = err instanceof Error ? err.message : String(err)
        const error = new BifoldError(
          t('Error.Title1024'),
          errorMessage,
          errorMessage,
          1043
        )
        DeviceEventEmitter.emit(EventTypes.OPENID_CONNECTION_ERROR, error)
      }
    },
    [services, t]
  )

  const resolveOpenIDPresentationRequest = useCallback(
    async (uri: string) => {
      if (!agent) {
        return
      }
      try {
        const record = await getCredentialsForProofRequest({
          agent: agent,
          request: uri,
        })
        return record
      } catch (err: unknown) {
        const errorMessage = err instanceof Error ? err.message : String(err)
        const error = new BifoldError(
          t('Error.Title1043'),
          errorMessage,
          errorMessage,
          1043
        )
        DeviceEventEmitter.emit(EventTypes.OPENID_CONNECTION_ERROR, error)
      }
    },
    [agent, t]
  )

  useEffect(() => {
    if (!openIDPresentationUri) {
      return
    }
    resolveOpenIDPresentationRequest(openIDPresentationUri).then((value) => {
      if (value) {
        setOpenIdRecord(value)
      }
    })
  }, [openIDPresentationUri, resolveOpenIDPresentationRequest])

  useEffect(() => {
    if (!openIDUri) {
      return
    }
    resolveOpenIDCredential(openIDUri).then((value) => {
      if (value) {
        setOpenIdRecord(value)
      }
    })
  }, [openIDUri, resolveOpenIDCredential])

  return openIdRecord
}
