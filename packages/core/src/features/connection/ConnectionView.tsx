import React from 'react'
import { StyleSheet, View } from 'react-native'

import LoadingPlaceholder, { LoadingPlaceholderWorkflowType } from '../../components/views/LoadingPlaceholder'
import { testIdWithKey } from '../../utils/testable'

import { ConnectionViewModelArgs, useConnectionViewModel } from './useConnectionViewModel'

export type ConnectionViewProps = ConnectionViewModelArgs & {
  /** How long the loading view waits before it says it is slow and times out. 0 turns the timer off. */
  timeoutMs?: number
  /** Such as the offer or proof request. */
  children?: React.ReactNode
}

const styles = StyleSheet.create({ pageContainer: { flex: 1 } })

const ConnectionContent: React.FC<ConnectionViewProps> = ({ timeoutMs, children, ...args }) => {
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

// One mounting handles one invitation, so another `oobRecordId` starts with a fresh screen.
const ConnectionView: React.FC<ConnectionViewProps> = (props) => (
  <ConnectionContent key={props.oobRecordId ?? ''} {...props} />
)

export default ConnectionView
