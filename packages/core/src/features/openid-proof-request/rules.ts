import {
  FormattedSubmission,
  OpenId4VPRequestRecord,
  SelectedCredentialsFormat,
  W3cCredentialDisplay,
} from '../../modules/openid/types'

// Keyed by input descriptor id, or by credential query id for DCQL.
type OpenIDEntryCredentials = Record<string, Array<{ id: string; claimFormat: string }>>

export type OpenIDCredentialChoiceFact = { request: OpenId4VPRequestRecord; entryId: string; credentialId: string }

export const getOpenIDEntryCredentials = (submission: FormattedSubmission): OpenIDEntryCredentials =>
  submission.entries.reduce((acc: OpenIDEntryCredentials, entry) => {
    acc[entry.inputDescriptorId] = entry.credentials.map(({ id, claimFormat }) => ({ id, claimFormat }))
    return acc
  }, {})

// Without a selection the screen offers no Send button.
export const getOpenIDSelection = ({
  request,
  entryCredentials,
  choices,
  hasFoundRecord,
}: {
  request: OpenId4VPRequestRecord
  entryCredentials: OpenIDEntryCredentials | undefined
  choices: OpenIDCredentialChoiceFact[]
  hasFoundRecord: boolean
}): SelectedCredentialsFormat | undefined => {
  if (!entryCredentials || !hasFoundRecord) return undefined

  return Object.entries(entryCredentials).reduce((acc: SelectedCredentialsFormat, [entryId, matches]) => {
    const latest = choices.filter((choice) => choice.request === request && choice.entryId === entryId).pop()
    const selected = matches.find((match) => match.id === latest?.credentialId) ?? matches[0]
    acc[entryId] = { id: selected?.id, claimFormat: selected?.claimFormat }
    return acc
  }, {})
}

// Send isn't offered for a credential with more than one subject.
export const hasMoreThanOneSubject = ({ credential }: W3cCredentialDisplay): boolean =>
  Array.isArray(credential?.credentialSubject) && credential.credentialSubject.length > 1
