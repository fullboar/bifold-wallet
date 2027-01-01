import { useAgent } from '@bifold/react-hooks'
import {
  AnonCredsProofRequestTemplatePayloadData,
  ProofRequestType,
  linkProofWithTemplate,
  sendProofRequest,
} from '@bifold/verifier'
import { MetaOverlay } from '@bifold/oca'
import { Field } from '@bifold/oca/build/legacy'
import { OverlayType } from '@bifold/oca/build/types/TypeEnums'
import { StackScreenProps } from '@react-navigation/stack'
import React, { memo, useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ScrollView, StyleSheet, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'

import Button, { ButtonType } from '../components/buttons/Button'
import VerifierCredentialCard from '../components/misc/VerifierCredentialCard'
import AlertModal from '../components/modals/AlertModal'
import { TOKENS, useServices } from '../container-api'
import { useStore } from '../contexts/store'
import { useTheme } from '../contexts/theme'
import { useTemplate } from '../hooks/proof-request-templates'
import { ProofRequestsStackParams, Screens } from '../types/navigators'
import { buildFieldsFromAnonCredsProofRequestTemplate } from '../utils/oca'
import { testIdWithKey } from '../utils/testable'
import { ThemedText } from '../components/texts/ThemedText'

const onlyNumberRegex = /^\d+$/

// AnonCreds stores this number as a 32-bit integer, so a holder's wallet can't read a larger one.
const maxPredicateValue = 2147483647

const isSendablePredicateText = (text: string) => onlyNumberRegex.test(text) && Number(text) <= maxPredicateValue

type PredicateTexts = Record<string, Record<string, { label: string; text: string }>>
type PredicateValueHandler = (schema: string, label: string, name: string, value: string) => void

const readPredicateTexts = (texts: PredicateTexts) => {
  const values: Record<string, Record<string, number>> = {}
  for (const [schema, predicates] of Object.entries(texts)) {
    for (const [name, { label, text }] of Object.entries(predicates)) {
      if (!isSendablePredicateText(text)) {
        return { values, invalidLabel: label }
      }
      values[schema] = { ...values[schema], [name]: Number(text) }
    }
  }
  return { values, invalidLabel: undefined }
}

type ProofRequestDetailsProps = StackScreenProps<ProofRequestsStackParams, Screens.ProofRequestDetails>

interface ProofRequestAttributesCardProps {
  data: AnonCredsProofRequestTemplatePayloadData
  onChangeValue: PredicateValueHandler
  onEditValue: PredicateValueHandler
}

const ProofRequestAttributesCard: React.FC<ProofRequestAttributesCardProps> = ({
  data,
  onChangeValue,
  onEditValue,
}) => {
  const { ColorPalette } = useTheme()
  const { i18n } = useTranslation()
  const [bundleResolver] = useServices([TOKENS.UTIL_OCA_RESOLVER])
  const [attributes, setAttributes] = useState<Field[] | undefined>(undefined)
  const [credDefId, setCredDefId] = useState<string | undefined>(undefined)

  useEffect(() => {
    const attributes = buildFieldsFromAnonCredsProofRequestTemplate(data)
    bundleResolver
      .presentationFields({
        identifiers: { schemaId: data.schema },
        attributes,
        language: i18n.language,
      })
      .then((fields) => {
        setAttributes(fields)
      })
  }, [data, bundleResolver, i18n.language])

  useEffect(() => {
    const credDefId = (data.requestedAttributes ?? data.requestedPredicates)
      ?.flatMap((reqItem) => reqItem.restrictions?.map((restrictionItem) => restrictionItem.cred_def_id))
      .find((item) => item !== undefined)
    setCredDefId(credDefId)
  }, [data.requestedAttributes, data.requestedPredicates])

  return (
    <View style={{ marginBottom: 15 }}>
      <VerifierCredentialCard
        onChangeValue={onChangeValue}
        onEditValue={onEditValue}
        displayItems={attributes}
        style={{ backgroundColor: ColorPalette.brand.secondaryBackground }}
        credDefId={credDefId}
        schemaId={data.schema}
        preview
        elevated
        brandingOverlayType={bundleResolver.getBrandingOverlayType()}
      />
    </View>
  )
}

interface ProofRequestCardsProps {
  attributes?: AnonCredsProofRequestTemplatePayloadData[]
  onChangeValue: PredicateValueHandler
  onEditValue: PredicateValueHandler
}

const ProofRequestCardsComponent: React.FC<ProofRequestCardsProps> = ({
  attributes = [],
  onChangeValue,
  onEditValue,
}) => {
  return attributes.map((item) => (
    <ProofRequestAttributesCard key={item.schema} data={item} onChangeValue={onChangeValue} onEditValue={onEditValue} />
  ))
}

// memo'd to prevent rerendering when onChangeValue is called from child and updates parent
const ProofRequestCards = memo(ProofRequestCardsComponent)

const ProofRequestDetails: React.FC<ProofRequestDetailsProps> = ({ route, navigation }) => {
  const { ColorPalette, TextTheme } = useTheme()
  const [store] = useStore()
  const { t } = useTranslation()
  const { i18n } = useTranslation()
  const [bundleResolver] = useServices([TOKENS.UTIL_OCA_RESOLVER])

  const { agent } = useAgent()
  if (!agent) {
    throw new Error('Unable to fetch agent from Credo')
  }

  if (!route?.params) {
    throw new Error('ProofRequestDetails route params were not set properly')
  }

  const { templateId, connectionId } = route.params

  const style = StyleSheet.create({
    container: {
      flexGrow: 1,
      backgroundColor: ColorPalette.brand.primaryBackground,
      padding: 16,
    },
    header: {
      marginTop: 12,
      marginBottom: 36,
    },
    description: {
      marginTop: 10,
      color: TextTheme.title.color,
      fontSize: 20,
    },
    footerButton: {
      marginTop: 'auto',
      marginBottom: 10,
    },
  })

  const [meta, setMeta] = useState<MetaOverlay | undefined>(undefined)
  const [attributes, setAttributes] = useState<Array<AnonCredsProofRequestTemplatePayloadData> | undefined>(undefined)
  const predicateTexts = useRef<PredicateTexts>({})
  const [invalidPredicate, setInvalidPredicate] = useState<string | undefined>(undefined)

  const template = useTemplate(templateId)

  useEffect(() => {
    if (!template) {
      return
    }
    const attributes = template.payload.type === ProofRequestType.AnonCreds ? template.payload.data : []

    bundleResolver.resolve({ identifiers: { templateId }, language: i18n.language }).then((bundle) => {
      const metaOverlay =
        bundle?.metaOverlay ||
        new MetaOverlay({
          capture_base: '',
          type: OverlayType.Meta10,
          name: template.name,
          description: template.description,
          language: i18n.language,
          credential_help_text: '',
          credential_support_url: '',
          issuer: '',
          issuer_description: '',
          issuer_url: '',
        })
      setMeta(metaOverlay)
      setAttributes(attributes)
    })
  }, [template, bundleResolver, templateId, i18n.language])

  const onEditValue = useCallback((schema: string, label: string, name: string, value: string) => {
    predicateTexts.current[schema] = { ...predicateTexts.current[schema], [name]: { label, text: value } }
  }, [])

  // Leaving a box records nothing, so a box that was only tapped keeps the template's default.
  const onChangeValue = useCallback((schema: string, label: string, name: string, value: string) => {
    if (predicateTexts.current[schema]?.[name] && !isSendablePredicateText(value)) {
      setInvalidPredicate(label)
    }
  }, [])

  const activateProofRequest = useCallback(async () => {
    if (!template) {
      return
    }

    const { values: customPredicateValues, invalidLabel } = readPredicateTexts(predicateTexts.current)
    if (invalidLabel !== undefined) {
      setInvalidPredicate(invalidLabel)
      return
    }

    if (connectionId) {
      // Send to specific contact and redirect to the chat with him
      sendProofRequest(agent, template, connectionId, customPredicateValues).then((result) => {
        if (result?.proofRecord) {
          linkProofWithTemplate(agent, result.proofRecord, templateId)
        }
      })

      navigation.getParent()?.navigate(Screens.Chat, { connectionId })
    } else {
      // Else redirect to the screen with connectionless request
      navigation.navigate(Screens.ProofRequesting, { templateId, predicateValues: customPredicateValues })
    }
  }, [template, connectionId, agent, templateId, navigation])

  const showTemplateUsageHistory = useCallback(async () => {
    navigation.navigate(Screens.ProofRequestUsageHistory, { templateId })
  }, [navigation, templateId])

  const Header: React.FC = () => {
    return (
      <View style={style.header}>
        <ThemedText variant="headingThree">{meta?.name}</ThemedText>
        <ThemedText style={style.description}>{meta?.description}</ThemedText>
      </View>
    )
  }

  const Footer: React.FC = () => {
    return (
      <View>
        <View style={style.footerButton}>
          <Button
            title={connectionId ? t('Verifier.SendThisProofRequest') : t('Verifier.UseProofRequest')}
            accessibilityLabel={connectionId ? t('Verifier.SendThisProofRequest') : t('Verifier.UseProofRequest')}
            testID={connectionId ? testIdWithKey('SendThisProofRequest') : testIdWithKey('UseProofRequest')}
            buttonType={ButtonType.Primary}
            onPress={() => activateProofRequest()}
          />
        </View>
        {store.preferences.useDataRetention && (
          <View style={style.footerButton}>
            <Button
              title={t('Verifier.ShowTemplateUsageHistory')}
              accessibilityLabel={t('Verifier.ShowTemplateUsageHistory')}
              testID={testIdWithKey('ShowTemplateUsageHistory')}
              buttonType={ButtonType.Secondary}
              onPress={() => showTemplateUsageHistory()}
            />
          </View>
        )}
      </View>
    )
  }

  return (
    <SafeAreaView style={style.container} edges={['left', 'right']}>
      {invalidPredicate !== undefined && (
        <AlertModal
          title={t('Verifier.InvalidPredicateValueTitle', { predicate: invalidPredicate })}
          message={t('Verifier.InvalidPredicateValueDetails')}
          submit={() => setInvalidPredicate(undefined)}
        />
      )}
      <ScrollView contentContainerStyle={{ flexGrow: 1 }}>
        <Header />
        <ProofRequestCards attributes={attributes} onChangeValue={onChangeValue} onEditValue={onEditValue} />
        <Footer />
      </ScrollView>
    </SafeAreaView>
  )
}

export default ProofRequestDetails
