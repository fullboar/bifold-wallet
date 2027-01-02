import React from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet, Text, View } from 'react-native'

import { AnimatedComponents } from '../../animated-components'
import Button, { ButtonType } from '../../components/buttons/Button'
import CommonRemoveModal from '../../components/modals/CommonRemoveModal'
import Record from '../../components/record/Record'
import { useTheme } from '../../contexts/theme'
import OpenIDCredentialCard from '../../modules/openid/components/OpenIDCredentialCard'
import { ModalUsage } from '../../types/remove'
import { testIdWithKey } from '../../utils/testable'
import CredentialAddedView from '../credential-offer-accept/CredentialAddedView'

import {
  OpenIDCredentialOfferViewModelArgs,
  useOpenIDCredentialOfferViewModel,
} from './useOpenIDCredentialOfferViewModel'

export type OpenIDCredentialOfferViewProps = OpenIDCredentialOfferViewModelArgs & {
  onDone: () => void
  animations: Pick<AnimatedComponents, 'CredentialAdded' | 'CredentialPending'>
}

const OpenIDCredentialOfferContent: React.FC<OpenIDCredentialOfferViewProps> = ({ onDone, animations, ...args }) => {
  const { t } = useTranslation()
  const { ColorPalette, TextTheme } = useTheme()
  const {
    credentialDisplay,
    fields,
    issuerName,
    headerIssuerName,
    isAcceptEnabled,
    isDeclineEnabled,
    isAcceptViewVisible,
    isDeclineConfirmationVisible,
    handleAccept,
    handleToggleDeclineConfirmation,
    handleConfirmDecline,
  } = useOpenIDCredentialOfferViewModel(args)

  const styles = StyleSheet.create({
    headerTextContainer: {
      paddingHorizontal: 25,
      paddingVertical: 16,
    },
    headerText: {
      ...TextTheme.normal,
      flexShrink: 1,
    },
    footerButton: {
      paddingTop: 10,
    },
  })

  const header = () => {
    return (
      <>
        <View style={styles.headerTextContainer}>
          <Text style={styles.headerText} testID={testIdWithKey('HeaderText')}>
            <Text>{headerIssuerName}</Text> {t('CredentialOffer.IsOfferingYouACredential')}
          </Text>
        </View>
        {credentialDisplay && (
          <View style={{ marginHorizontal: 15, marginBottom: 16 }}>
            <OpenIDCredentialCard credentialDisplay={credentialDisplay} credentialRecord={args.credential} />
          </View>
        )}
      </>
    )
  }

  const footer = () => {
    return (
      <View style={{ marginBottom: 50 }}>
        <View
          style={{
            paddingHorizontal: 24,
            paddingVertical: 16,
            paddingBottom: 26,
            backgroundColor: ColorPalette.brand.secondaryBackground,
          }}
        >
          <View style={styles.footerButton}>
            <Button
              title={t('Global.Accept')}
              accessibilityLabel={t('Global.Accept')}
              testID={testIdWithKey('AcceptCredentialOffer')}
              buttonType={ButtonType.Primary}
              onPress={handleAccept}
              disabled={!isAcceptEnabled}
            />
          </View>
          <View style={styles.footerButton}>
            <Button
              title={t('Global.Decline')}
              accessibilityLabel={t('Global.Decline')}
              testID={testIdWithKey('DeclineCredentialOffer')}
              buttonType={ButtonType.Secondary}
              onPress={handleToggleDeclineConfirmation}
              disabled={!isDeclineEnabled}
            />
          </View>
        </View>
      </View>
    )
  }

  return (
    <>
      <Record
        // Removes an enlarged image in the update that shows the result: iOS refuses a second dialog over it.
        key={String(isAcceptViewVisible)}
        fields={fields}
        hideFieldValues
        header={header}
        footer={footer}
      />
      <CredentialAddedView visible={isAcceptViewVisible} animations={animations} onDone={onDone} />
      <CommonRemoveModal
        usage={ModalUsage.CredentialOfferDecline}
        visible={isDeclineConfirmationVisible}
        // iOS keeps a closing modal's buttons pressable, so a late press must find nothing to call.
        onSubmit={isDeclineConfirmationVisible ? handleConfirmDecline : undefined}
        onCancel={isDeclineConfirmationVisible ? handleToggleDeclineConfirmation : undefined}
        extraDetails={issuerName}
      />
    </>
  )
}

// One mounting handles one offer, so another credential starts with a fresh screen.
const OpenIDCredentialOfferView: React.FC<OpenIDCredentialOfferViewProps> = (props) => (
  <OpenIDCredentialOfferContent key={props.credential.id} {...props} />
)

export default OpenIDCredentialOfferView
