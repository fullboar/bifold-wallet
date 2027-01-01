import React from 'react'
import { StyleSheet, View } from 'react-native'

import LoadingPlaceholder, { LoadingPlaceholderWorkflowType } from '../../components/views/LoadingPlaceholder'
import { testIdWithKey } from '../../utils/testable'

import { ConnectionViewModelArgs, useConnectionViewModel } from './useConnectionViewModel'

export type ConnectionViewProps = ConnectionViewModelArgs & {
  /** How long the loading view waits before it says it is slow and times out. 0 turns the timer off. */
  timeoutMs?: number
  /** Such as the offer or proof request. Drawn when not loading, unless finished while a workflow runs. */
  children?: React.ReactNode
}

const styles = StyleSheet.create({ pageContainer: { flex: 1 } })

const ConnectionView: React.FC<ConnectionViewProps> = ({ timeoutMs, children, ...args }) => {
  const { isLoading, isBlank, isOfferReady, isProofRequestReady, handleCancel, handleTimedOut } =
    useConnectionViewModel(args)

  const workflowType = () => {
    if (isProofRequestReady) {
      return LoadingPlaceholderWorkflowType.ProofRequested
    }

    if (isOfferReady) {
      return LoadingPlaceholderWorkflowType.ReceiveOffer
    }

    return LoadingPlaceholderWorkflowType.Connection
  }

  return (
    <View style={styles.pageContainer}>
      {isLoading ? (
        <LoadingPlaceholder
          workflowType={workflowType()}
          timeoutDurationInMs={timeoutMs ?? 10000}
          loadingProgressPercent={30}
          onCancelTouched={handleCancel}
          onTimeoutTriggered={handleTimedOut}
          testID={testIdWithKey('ConnectionLoading')}
        />
      ) : (
        !isBlank && children
      )}
    </View>
  )
}

export default ConnectionView
