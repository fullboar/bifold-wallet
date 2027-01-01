import { useNavigation } from '@react-navigation/native'
import React, { useCallback } from 'react'

import { useAnimatedComponents } from '../contexts/animated-components'
import ProofRequestAcceptView from '../features/proof-request-accept/ProofRequestAcceptView'
import { ProofRequestAcceptActions } from '../features/proof-request-accept/useProofRequestAcceptViewModel'
import { Screens, TabStacks } from '../types/navigators'

export interface ProofRequestAcceptProps {
  visible: boolean
  proofId: string
  confirmationOnly?: boolean
}

/** The sending view's navigation, only for the old-screen wrappers in this folder. Goes when they do. */
export const useProofRequestAcceptNavigation = (): ProofRequestAcceptActions => {
  const navigation = useNavigation()

  const goHome = useCallback(() => {
    navigation.getParent()?.navigate(TabStacks.HomeStack, { screen: Screens.Home })
  }, [navigation])

  return { onDone: goHome, onLeft: goHome }
}

const ProofRequestAccept: React.FC<ProofRequestAcceptProps> = ({ visible, proofId, confirmationOnly }) => {
  const { onDone, onLeft } = useProofRequestAcceptNavigation()
  const animations = useAnimatedComponents()

  return (
    <ProofRequestAcceptView
      visible={visible}
      proofId={proofId}
      confirmationOnly={confirmationOnly}
      animations={animations}
      onDone={onDone}
      onLeft={onLeft}
    />
  )
}

export default ProofRequestAccept
