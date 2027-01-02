import { FormattedSubmission, OpenId4VPRequestRecord, SelectedCredentialsFormat } from '../../modules/openid/types'

// Keyed by input descriptor id, or by credential query id for DCQL.
type OpenIDEntryCredentials = Record<string, Array<{ id: string; claimFormat: string }>>

export type OpenIDCredentialChoiceFact = { request: OpenId4VPRequestRecord; entryId: string; credentialId: string }

export const getOpenIDEntryCredentials = (submission: FormattedSubmission): OpenIDEntryCredentials =>
  submission.entries.reduce((acc: OpenIDEntryCredentials, entry) => {
    acc[entry.inputDescriptorId] = entry.credentials.map(({ id, claimFormat }) => ({ id, claimFormat }))
    return acc
  }, {})

// There is no selection until a record has been found, and so no Send button.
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
    const choice = choices
      .filter(
        (c) => c.request === request && c.entryId === entryId && matches.some((match) => match.id === c.credentialId)
      )
      .pop()
    const selected = matches.find((match) => match.id === choice?.credentialId) ?? matches[0]
    acc[entryId] = { id: selected?.id, claimFormat: selected?.claimFormat }
    return acc
  }, {})
}
