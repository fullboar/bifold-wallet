import { useNavigation } from '@react-navigation/native'
import React, { useCallback } from 'react'

import { useAnimatedComponents } from '../contexts/animated-components'
import ProofRequestAcceptView from '../features/proof-request-accept/ProofRequestAcceptView'
import { Screens, TabStacks } from '../types/navigators'

export interface ProofRequestAcceptProps {
  visible: boolean
  proofId: string
  confirmationOnly?: boolean
}

const ProofRequestAccept: React.FC<ProofRequestAcceptProps> = ({ visible, proofId, confirmationOnly }) => {
  const navigation = useNavigation()
  const animations = useAnimatedComponents()

  const goHome = useCallback(() => {
    navigation.getParent()?.navigate(TabStacks.HomeStack, { screen: Screens.Home })
  }, [navigation])

  return (
    <ProofRequestAcceptView
      visible={visible}
      proofId={proofId}
      confirmationOnly={confirmationOnly}
      animations={animations}
      onDone={goHome}
      onLeft={goHome}
    />
  )
}

export default ProofRequestAccept
