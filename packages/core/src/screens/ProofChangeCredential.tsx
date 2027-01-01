import { StackScreenProps } from '@react-navigation/stack'
import React, { useCallback, useMemo, useRef } from 'react'
import { DeviceEventEmitter } from 'react-native'

import { EventTypes } from '../constants'
import CredentialPickerScreen from '../features/credential-picker/CredentialPickerScreen'
import { CredentialPickerActions } from '../features/credential-picker/useCredentialPickerViewModel'
import { useFindCredentialsForProof } from '../hooks/proofs'
import { ProofRequestsStackParams, Screens } from '../types/navigators'

type ProofChangeProps = StackScreenProps<ProofRequestsStackParams, Screens.ProofChangeCredential>

const ProofChangeCredential: React.FC<ProofChangeProps> = ({ route, navigation }) => {
  if (!route?.params) {
    throw new Error('Change credential route params were not set properly')
  }
  const { proofId, selectedCred, altCredentials, onCredChange } = route.params
  const getCredentialsForRequest = useFindCredentialsForProof()
  const services = useMemo(() => ({ getCredentialsForRequest }), [getCredentialsForRequest])

  // A ref, because a second tap can come before the next render, and a second `goBack` closes the screen below.
  const hasChosen = useRef(false)
  const onChosen = useCallback(
    (credentialId: string) => {
      if (hasChosen.current) {
        return
      }
      hasChosen.current = true
      onCredChange(credentialId)
      navigation.goBack()
    },
    [onCredChange, navigation]
  )
  const onFailed = useCallback<CredentialPickerActions['onFailed']>(({ error }) => {
    DeviceEventEmitter.emit(EventTypes.ERROR_ADDED, error)
  }, [])

  return (
    <CredentialPickerScreen
      proofId={proofId}
      selectedCredentialId={selectedCred}
      alternativeCredentialIds={altCredentials}
      services={services}
      onChosen={onChosen}
      onFailed={onFailed}
    />
  )
}

export default ProofChangeCredential
