import React from 'react'
import { useTranslation } from 'react-i18next'
import { FlatList, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'

import { AnimatedComponents } from '../../animated-components'
import Button, { ButtonType } from '../../components/buttons/Button'
import ConnectionImage from '../../components/misc/ConnectionImage'
import CredentialCardGen from '../../components/misc/CredentialCardGen'
import InfoBox, { InfoBoxType } from '../../components/misc/InfoBox'
import CommonRemoveModal from '../../components/modals/CommonRemoveModal'
import ProofCancelModal from '../../components/modals/ProofCancelModal'
import InfoTextBox from '../../components/texts/InfoTextBox'
import { ThemedText } from '../../components/texts/ThemedText'
import LoadingPlaceholder, { LoadingPlaceholderWorkflowType } from '../../components/views/LoadingPlaceholder'
import { useTheme } from '../../contexts/theme'
import { ModalUsage } from '../../types/remove'
import { testIdWithKey } from '../../utils/testable'
import ProofRequestAcceptView from '../proof-request-accept/ProofRequestAcceptView'
import { ProofRequestAcceptActions } from '../proof-request-accept/useProofRequestAcceptViewModel'

import {
  ProofRequestCard,
  ProofRequestViewModel,
  ProofRequestViewModelArgs,
  useProofRequestViewModel,
} from './useProofRequestViewModel'

export type ProofRequestScreenProps = ProofRequestViewModelArgs &
  ProofRequestAcceptActions & {
    /** For the sending view this screen draws. */
    animations: Pick<AnimatedComponents, 'SendingProof' | 'SentProof'>
    ConnectionAlert: React.FC<{ connectionLabel?: string }>
  }

const useStyles = () => {
  const { ListItems } = useTheme()

  return StyleSheet.create({
    pageContainer: {
      flex: 1,
    },
    pageContent: {
      flexGrow: 1,
      justifyContent: 'space-between',
    },
    pageMargin: {
      marginHorizontal: 20,
    },
    pageFooter: {
      marginVertical: 15,
    },
    headerTextContainer: {
      paddingVertical: 16,
    },
    headerText: {
      ...ListItems.recordAttributeText,
      flexShrink: 1,
    },
    footerButton: {
      paddingTop: 10,
    },
  })
}

const FullScreenBox: React.FC<React.PropsWithChildren> = ({ children }) => {
  const { height } = useWindowDimensions()
  const { ColorPalette } = useTheme()

  return (
    <SafeAreaView
      style={{
        minHeight: height,
        flexDirection: 'column',
        justifyContent: 'center',
        alignItems: 'center',
        backgroundColor: ColorPalette.brand.primaryBackground,
      }}
    >
      {children}
    </SafeAreaView>
  )
}

const RequestSummary: React.FC<{ viewModel: ProofRequestViewModel }> = ({ viewModel }) => {
  const { t } = useTranslation()
  const { ColorPalette, TextTheme } = useTheme()
  const styles = useStyles()
  const { connectionId, headerContactName, credentialCount, isShareBlocked, handleShowShareBlockedDetails } = viewModel

  return (
    <View style={styles.pageMargin}>
      <ConnectionImage connectionId={connectionId} />
      <View style={styles.headerTextContainer}>
        <ThemedText style={styles.headerText} testID={testIdWithKey('HeaderText')}>
          <ThemedText variant="title">{headerContactName}</ThemedText>{' '}
          <ThemedText>{t('ProofRequest.IsRequestingYouToShare')}</ThemedText>
          <ThemedText variant="title">{` ${credentialCount} `}</ThemedText>
          <ThemedText>{credentialCount > 1 ? t('ProofRequest.Credentials') : t('ProofRequest.Credential')}</ThemedText>
        </ThemedText>
        {isShareBlocked && (
          <InfoTextBox type={InfoBoxType.Error} style={{ marginTop: 16 }} textStyle={{ fontWeight: 'normal' }}>
            <View style={{ flex: 1, flexWrap: 'wrap' }}>
              <ThemedText
                style={{
                  alignSelf: 'center',
                  flex: 1,
                  flexWrap: 'wrap',
                  color: ColorPalette.notification.errorText,
                }}
              >
                {t('ProofRequest.YouCantRespond')}{' '}
                <ThemedText
                  style={{
                    fontWeight: TextTheme.normal.fontWeight,
                    color: ColorPalette.brand.link,
                  }}
                  onPress={handleShowShareBlockedDetails}
                >
                  {t('Global.ShowDetails')}
                </ThemedText>
              </ThemedText>
            </View>
          </InfoTextBox>
        )}
      </View>
    </View>
  )
}

const RequestHeader: React.FC<{ viewModel: ProofRequestViewModel; workflowInProgress: boolean }> = ({
  viewModel,
  workflowInProgress,
}) => {
  if (!viewModel.isLoadingViewVisible) {
    return viewModel.hasRecord ? <RequestSummary viewModel={viewModel} /> : null
  }

  return (
    <LoadingPlaceholder
      workflowType={LoadingPlaceholderWorkflowType.ProofRequested}
      timeoutDurationInMs={10000}
      loadingProgressPercent={30}
      isCredentialLoading={workflowInProgress}
      onCancelTouched={viewModel.hasRecord ? viewModel.handleConfirmDecline : undefined}
      testID={testIdWithKey('ProofRequestLoading')}
    />
  )
}

const ResponseButtons: React.FC<{ viewModel: ProofRequestViewModel }> = ({ viewModel }) => {
  const { t } = useTranslation()
  const styles = useStyles()
  const { hasMatches, handleShare, handleToggleDeclineConfirmation, handleViewJson } = viewModel

  return (
    <>
      <View style={styles.footerButton}>
        <Button
          title={t('Global.Share')}
          accessibilityLabel={t('Global.Share')}
          testID={testIdWithKey('Share')}
          buttonType={ButtonType.Primary}
          onPress={handleShare}
        />
      </View>
      <View style={styles.footerButton}>
        <Button
          title={t('Global.Decline')}
          accessibilityLabel={t('Global.Decline')}
          testID={testIdWithKey('Decline')}
          buttonType={!hasMatches ? ButtonType.Primary : ButtonType.Secondary}
          onPress={handleToggleDeclineConfirmation}
        />
      </View>
      {handleViewJson && (
        <View style={styles.footerButton}>
          <Button
            title={t('Global.ViewJSON')}
            accessibilityLabel={t('Global.ViewJSON')}
            testID={testIdWithKey('JSONDetails')}
            buttonType={ButtonType.Secondary}
            onPress={handleViewJson}
          />
        </View>
      )}
    </>
  )
}

const FooterActions: React.FC<{ viewModel: ProofRequestViewModel }> = ({ viewModel }) => {
  const { t } = useTranslation()
  const styles = useStyles()
  const { isLoadingViewVisible, isShareBlocked, handleCancel } = viewModel

  if (isLoadingViewVisible) {
    return null
  }

  if (!isShareBlocked) {
    return <ResponseButtons viewModel={viewModel} />
  }

  return (
    <View style={styles.footerButton}>
      <Button
        title={t('Global.Cancel')}
        accessibilityLabel={t('Global.Cancel')}
        testID={testIdWithKey('Cancel')}
        buttonType={ButtonType.Primary}
        onPress={handleCancel}
      />
    </View>
  )
}

const RequestFooter: React.FC<{
  viewModel: ProofRequestViewModel
  ConnectionAlert: ProofRequestScreenProps['ConnectionAlert']
}> = ({ viewModel, ConnectionAlert }) => {
  const { t } = useTranslation()
  const { TextTheme } = useTheme()
  const styles = useStyles()
  const { hasSensitiveAttributes, showsConnectionAlert, contactName } = viewModel

  return (
    <View style={[styles.pageFooter, styles.pageMargin]}>
      {hasSensitiveAttributes && (
        <InfoTextBox
          type={InfoBoxType.Warn}
          style={{ marginTop: 16 }}
          textStyle={{ fontSize: TextTheme.title.fontSize }}
        >
          {t('ProofRequest.SensitiveInformation')}
        </InfoTextBox>
      )}
      {showsConnectionAlert && <ConnectionAlert connectionLabel={contactName} />}
      <FooterActions viewModel={viewModel} />
    </View>
  )
}

const RequestCard: React.FC<{ card: ProofRequestCard }> = ({ card }) => {
  const { item, displayItems, errors, handleChooseCredential } = card

  return (
    <View style={{ marginVertical: 10, marginHorizontal: 20 }}>
      <CredentialCardGen
        credential={item.credExchangeRecord}
        credDefId={item.credDefId}
        schemaId={item.schemaId}
        displayItems={displayItems}
        credName={item.credName}
        hasAltCredentials={item.altCredentials && item.altCredentials.length > 1}
        handleAltCredChange={handleChooseCredential}
        proof
        credentialErrors={errors}
      />
    </View>
  )
}

const ListHeading: React.FC<{ text: string; isHidden: boolean }> = ({ text, isHidden }) => {
  const styles = useStyles()

  return (
    <View style={styles.pageMargin}>
      {!isHidden && (
        <ThemedText
          variant="title"
          testID={testIdWithKey('ProofRequestHeaderText')}
          style={{
            marginTop: 10,
          }}
        >
          {text}
        </ThemedText>
      )}
    </View>
  )
}

const ProofRequestContent: React.FC<ProofRequestScreenProps> = ({
  animations,
  ConnectionAlert,
  onDone,
  onLeft,
  ...args
}) => {
  const { t } = useTranslation()
  const { ColorPalette } = useTheme()
  const styles = useStyles()
  const viewModel = useProofRequestViewModel(args)
  const {
    hasRecord,
    isLoadingViewVisible,
    missingCards,
    heldCards,
    isStateErrorVisible,
    stateErrorMessage,
    handleRetryAfterStateError,
    isShareBlockedDetailsVisible,
    shareBlockedMessage,
    handleHideShareBlockedDetails,
    isSendingViewVisible,
    isDeclineConfirmationVisible,
    handleConfirmDecline,
    handleToggleDeclineConfirmation,
    isCancelledViewVisible,
  } = viewModel
  const showsListHeadings = missingCards.length > 0 && heldCards.length > 0

  // Declared inside the screen, so the cards are rebuilt on each render (#127).
  const CredentialList: React.FC<{
    header?: React.ReactElement
    footer?: React.ReactElement
    cards: ProofRequestCard[]
  }> = ({ header, footer, cards }) => (
    <FlatList
      data={cards.map((card) => card.item)}
      scrollEnabled={false}
      ListHeaderComponent={header}
      ListFooterComponent={footer}
      renderItem={({ index }) => <View>{isLoadingViewVisible ? null : <RequestCard card={cards[index]} />}</View>}
    />
  )

  const listHeading = (text: string) =>
    showsListHeadings ? <ListHeading text={text} isHidden={isLoadingViewVisible} /> : undefined

  return (
    <SafeAreaView style={styles.pageContainer} edges={['bottom', 'left', 'right']}>
      {isStateErrorVisible && (
        <FullScreenBox>
          <InfoBox
            title={t('Error.Title1027')}
            description={t('ProofRequest.ProofRequestErrorMessage')}
            message={stateErrorMessage}
            notificationType={InfoBoxType.Error}
            onCallToActionLabel={t('Global.TryAgain')}
            onCallToActionPressed={handleRetryAfterStateError}
            showVersionFooter={true}
          />
        </FullScreenBox>
      )}
      {isShareBlockedDetailsVisible && (
        <FullScreenBox>
          <InfoBox
            title={t('Error.Title1027')}
            description={t('ProofRequest.ProofRequestErrorMessage')}
            message={shareBlockedMessage}
            notificationType={InfoBoxType.Error}
            onCallToActionPressed={handleHideShareBlockedDetails}
            onCallToActionLabel={t('Global.GotIt')}
            showVersionFooter={true}
            renderShowDetails={true}
            onClosePressed={handleHideShareBlockedDetails}
          />
        </FullScreenBox>
      )}
      <ScrollView>
        <View style={styles.pageContent}>
          <RequestHeader viewModel={viewModel} workflowInProgress={args.workflowInProgress} />
          {hasRecord && (
            <>
              <CredentialList
                header={listHeading(t('ProofRequest.MissingCredentials'))}
                cards={missingCards}
                footer={
                  showsListHeadings ? (
                    <View
                      style={{
                        width: 'auto',
                        borderWidth: 1,
                        borderColor: ColorPalette.grayscale.lightGrey,
                        marginTop: 20,
                      }}
                    />
                  ) : undefined
                }
              />
              <CredentialList header={listHeading(t('ProofRequest.FromYourWallet'))} cards={heldCards} />
              <RequestFooter viewModel={viewModel} ConnectionAlert={ConnectionAlert} />
            </>
          )}
        </View>
        <ProofRequestAcceptView
          visible={isSendingViewVisible}
          proofId={args.proofId}
          animations={animations}
          onDone={onDone}
          onLeft={onLeft}
        />
        <CommonRemoveModal
          usage={ModalUsage.ProofRequestDecline}
          visible={isDeclineConfirmationVisible}
          onSubmit={handleConfirmDecline}
          // iOS keeps a closing modal's buttons pressable, and this toggle would open it again.
          onCancel={isDeclineConfirmationVisible ? handleToggleDeclineConfirmation : undefined}
        />
        <ProofCancelModal visible={isCancelledViewVisible} onDone={onDone} />
      </ScrollView>
    </SafeAreaView>
  )
}

// One mounting handles one proof request, so another `proofId` starts with a fresh screen.
const ProofRequestScreen: React.FC<ProofRequestScreenProps> = (props) => (
  <ProofRequestContent key={props.proofId} {...props} />
)

export default ProofRequestScreen
