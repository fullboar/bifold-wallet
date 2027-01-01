import React, { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { AccessibilityInfo, FlatList, StyleSheet, TouchableOpacity, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'

import RecordLoading from '../../components/animated/RecordLoading'
import CredentialCardGen from '../../components/misc/CredentialCardGen'
import { ThemedText } from '../../components/texts/ThemedText'
import { hitSlop } from '../../constants'
import { useTheme } from '../../contexts/theme'
import { testIdWithKey } from '../../utils/testable'

import { CredentialPickerViewModelArgs, useCredentialPickerViewModel } from './useCredentialPickerViewModel'

export type CredentialPickerScreenProps = CredentialPickerViewModelArgs

const CredentialPickerContent: React.FC<CredentialPickerScreenProps> = (props) => {
  const { isLoading, cards } = useCredentialPickerViewModel(props)
  const { ColorPalette, SelectedCredTheme } = useTheme()
  const { t } = useTranslation()
  const styles = StyleSheet.create({
    pageContainer: {
      flex: 1,
    },
    pageMargin: {
      marginHorizontal: 20,
    },
    cardLoading: {
      backgroundColor: ColorPalette.brand.secondaryBackground,
      flex: 1,
      flexGrow: 1,
      marginVertical: 35,
      borderRadius: 15,
      paddingHorizontal: 10,
    },
  })
  const isNothingToChoose = !isLoading && cards.length === 0

  useEffect(() => {
    if (isNothingToChoose) {
      AccessibilityInfo.announceForAccessibility(t('ProofRequest.NoCredentialsToChoose'))
    }
  }, [isNothingToChoose, t])

  const listHeader = () => {
    return (
      <View style={{ ...styles.pageMargin, marginVertical: 20 }}>
        {isLoading ? (
          <View style={styles.cardLoading}>
            <RecordLoading />
          </View>
        ) : (
          <ThemedText>
            {t(isNothingToChoose ? 'ProofRequest.NoCredentialsToChoose' : 'ProofRequest.MultipleCredentials')}
          </ThemedText>
        )}
      </View>
    )
  }

  return (
    <SafeAreaView style={styles.pageContainer} edges={['bottom', 'left', 'right']}>
      <FlatList
        data={cards}
        ListHeaderComponent={listHeader}
        renderItem={({ item: { item, displayItems, errors, isSelected, handleChoose } }) => {
          return (
            <View style={styles.pageMargin}>
              {/* The card names the credential for screen readers, so it carries the button role and
                  selected state; this touchable only handles the tap. */}
              <TouchableOpacity
                accessible={false}
                testID={testIdWithKey(`select:${item.credId}`)}
                onPress={handleChoose}
                hitSlop={{ ...hitSlop, top: 0, bottom: 0 }}
                style={[isSelected ? SelectedCredTheme : undefined, { marginBottom: 10 }]}
              >
                <CredentialCardGen
                  credential={item.credExchangeRecord}
                  credDefId={item.credDefId}
                  schemaId={item.schemaId}
                  displayItems={displayItems}
                  credName={item.credName}
                  proof
                  credentialErrors={errors}
                  accessibilityRole="button"
                  accessibilityState={{ selected: isSelected }}
                ></CredentialCardGen>
              </TouchableOpacity>
            </View>
          )
        }}
      ></FlatList>
    </SafeAreaView>
  )
}

// One mounting handles one proof request, so another `proofId` starts with a fresh screen.
const CredentialPickerScreen: React.FC<CredentialPickerScreenProps> = (props) => (
  <CredentialPickerContent key={props.proofId} {...props} />
)

export default CredentialPickerScreen
