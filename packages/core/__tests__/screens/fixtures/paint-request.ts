import { walletCredential } from '../../../src/features/proof-request/__fixtures__/proofRequest'

// Raw agent answers, so that a test does not depend on which hook a screen calls.

const paintDefinition = 'MadeUpIssuer111111111:3:CL:1:paint'
const libraryDefinition = 'MadeUpIssuer111111111:3:CL:2:library'

export const definitions = {
  'paint-new': paintDefinition,
  'paint-old': paintDefinition,
  library: libraryDefinition,
} as const

type CredentialName = keyof typeof definitions

export const credentialNames: Record<CredentialName, string> = {
  'paint-new': 'New paint card',
  'paint-old': 'Old paint card',
  library: 'Library card',
}

export const schemaId = (name: CredentialName) => `MadeUpIssuer111111111:2:${name}:1.0`

export const match = (name: CredentialName, attributes: Record<string, string>) => ({
  credentialId: name,
  revealed: true,
  credentialInfo: {
    credentialId: name,
    credentialDefinitionId: definitions[name],
    schemaId: schemaId(name),
    attributes,
  },
})

export const paintFormatData = () => ({
  request: {
    indy: {
      requested_attributes: { colour: { name: 'colour', restrictions: [{ cred_def_id: paintDefinition }] } },
      requested_predicates: {
        shelf: { name: 'shelf', p_type: '>=', p_value: 3, restrictions: [{ cred_def_id: libraryDefinition }] },
      },
    },
  },
})

export const paintMatches = () => ({
  attributes: { colour: [match('paint-new', { colour: 'green' }), match('paint-old', { colour: 'blue' })] },
  predicates: { shelf: [match('library', { shelf: '4' })] },
})

export const credentialsAnswer = (matches: object = paintMatches()) => ({ proofFormats: { indy: matches } })

export const credential = (name: CredentialName, options?: Parameters<typeof walletCredential>[1]) => {
  const record = walletCredential(name, options)
  record.metadata.add('_anoncreds/credential', {
    schemaId: schemaId(name),
    credentialDefinitionId: definitions[name],
    schemaName: credentialNames[name],
  })
  return record
}

export const paintWallet = () => [credential('paint-new'), credential('paint-old'), credential('library')]

// One lookup asks twice: first leaving out revoked credentials, then with them.
export const lookupCalls = (proofExchangeRecordId = 'proof-id') =>
  [true, false].map((filterByNonRevocationRequirements) => [
    { proofExchangeRecordId, proofFormats: { indy: { filterByNonRevocationRequirements } } },
  ])
