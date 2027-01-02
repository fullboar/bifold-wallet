import React from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet, Text, View } from 'react-native'

import CommonRemoveModal from '../../components/modals/CommonRemoveModal'
import Record from '../../components/record/Record'
import RecordRemove from '../../components/record/RecordRemove'
import { useTheme } from '../../contexts/theme'
import OpenIDCredentialCard from '../../modules/openid/components/OpenIDCredentialCard'
import { ModalUsage } from '../../types/remove'
import { testIdWithKey } from '../../utils/testable'

import {
  OpenIDCredentialDetailsViewModelArgs,
  useOpenIDCredentialDetailsViewModel,
} from './useOpenIDCredentialDetailsViewModel'

export type OpenIDCredentialDetailsViewProps = OpenIDCredentialDetailsViewModelArgs

const paddingHorizontal = 24
const paddingVertical = 16

const OpenIDCredentialDetailsContent: React.FC<OpenIDCredentialDetailsViewProps> = (props) => {
  const {
    credential,
    credentialDisplay,
    fields,
    issuerName,
    isRemoveConfirmationVisible,
    handleToggleRemoveConfirmation,
    handleConfirmRemove,
  } = useOpenIDCredentialDetailsViewModel(props)
  const { t } = useTranslation()
  const { ColorPalette, TextTheme } = useTheme()

  const styles = StyleSheet.create({
    cardContainer: {
      paddingHorizontal: 10,
      paddingVertical: 30,
    },
    footerContainer: {
      marginBottom: 50,
    },
    issuerContainer: {
      backgroundColor: ColorPalette.brand.secondaryBackground,
      marginTop: paddingVertical,
      paddingHorizontal,
      paddingVertical,
    },
  })

  const header = () => (
    <View style={styles.cardContainer}>
      {credentialDisplay ? (
        <OpenIDCredentialCard credentialDisplay={credentialDisplay} credentialRecord={credential} />
      ) : null}
    </View>
  )

  const footer = () => {
    if (!credentialDisplay) return null

    return (
      <View style={styles.footerContainer}>
        <View style={styles.issuerContainer}>
          <Text testID={testIdWithKey('IssuerName')}>
            <Text style={TextTheme.title}>{t('CredentialDetails.IssuedBy') + ' '}</Text>
            <Text style={TextTheme.normal}>{issuerName}</Text>
          </Text>
        </View>
        <RecordRemove onRemove={handleToggleRemoveConfirmation} />
      </View>
    )
  }

  return (
    <>
      <Record fields={fields} hideFieldValues header={header} footer={footer} />
      <CommonRemoveModal
        usage={ModalUsage.CredentialRemove}
        visible={isRemoveConfirmationVisible}
        // iOS keeps a closing modal's buttons pressable, so a late press must find nothing to call.
        onSubmit={isRemoveConfirmationVisible ? handleConfirmRemove : undefined}
        onCancel={isRemoveConfirmationVisible ? handleToggleRemoveConfirmation : undefined}
      />
    </>
  )
}

// One mounting handles one credential, so another id or type starts with a fresh screen.
const OpenIDCredentialDetailsView: React.FC<OpenIDCredentialDetailsViewProps> = (props) => (
  <OpenIDCredentialDetailsContent key={`${props.type}:${props.credentialId}`} {...props} />
)

export default OpenIDCredentialDetailsView
