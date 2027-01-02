import { ClaimFormat, CredentialMultiInstanceUseMode, SdJwtVcRecord } from '@credo-ts/core'

import {
  contractorCard,
  drivingLicence,
  employeeCard,
  portraitCard,
  residentCard,
  residentCredential,
  sdJwtPayload,
} from './openid-credentials'
import { difPexCredentialsForRequest2, testW3cCredentialRecord } from './w3c-proof-request'

const requestPayload = () => ({ response_uri: 'https://verifier.example/response', nonce: 'request-nonce' })

const record = () => ({
  type: 'OpenId4VPRequestRecord',
  verifierHostName: 'verifier.example',
  authorizationRequestPayload: requestPayload(),
})

const sent = (credentials: { presentationExchange?: object; dcql?: object }) => ({
  authorizationRequestPayload: requestPayload(),
  presentationExchange: undefined,
  dcql: undefined,
  origin: undefined,
  ...credentials,
})

const employeeDisclosed = () => sdJwtPayload('EmployeeCard', { employee_number: 'E-1001' })
const contractorDisclosed = () => sdJwtPayload('ContractorCard', { contract_number: 'C-2002' })

const sdJwtMatch = (credentialRecord: SdJwtVcRecord, disclosedPayload: Record<string, unknown>) => ({
  claimFormat: ClaimFormat.SdJwtDc,
  credentialRecord,
  disclosedPayload,
})

export const employeeMatch = () => sdJwtMatch(employeeCard, employeeDisclosed())
export const contractorMatch = () => sdJwtMatch(contractorCard, contractorDisclosed())
export const identityMatch = () => ({ claimFormat: ClaimFormat.LdpVc, credentialRecord: testW3cCredentialRecord })

const descriptor = (inputDescriptorId: string, verifiableCredentials: object[]) => ({
  rule: 'pick',
  needsCount: 1,
  submissionEntry: [{ inputDescriptorId, name: undefined, purpose: undefined, verifiableCredentials }],
  isRequirementSatisfied: verifiableCredentials.length > 0,
})

const pexRecord = (requirements: ReturnType<typeof descriptor>[]) => ({
  ...record(),
  presentationExchange: {
    credentialsForRequest: {
      areRequirementsSatisfied: requirements.every((requirement) => requirement.isRequirementSatisfied),
      requirements,
    },
  },
})

export const pexRequest = () =>
  pexRecord([descriptor('employment', [employeeMatch(), contractorMatch()]), descriptor('identity', [identityMatch()])])

export const pexPayload = (selected: Record<string, object>) =>
  sent({
    presentationExchange: {
      credentials: Object.fromEntries(Object.entries(selected).map(([id, match]) => [id, [match]])),
    },
  })

export const portraitMatch = () => ({ claimFormat: ClaimFormat.LdpVc, credentialRecord: portraitCard })
export const portraitPexRequest = () => pexRecord([descriptor('identity', [portraitMatch()])])

export const unsatisfiedPexRequest = () => pexRecord([descriptor('employment', [])])

export const entriesDescriptorRequest = () => pexRecord([descriptor('entries', [identityMatch()])])

const licenceDisclosed = () => ({ 'org.iso.18013.5.1': { family_name: 'Doe' } })

const dcqlValid = (credentialRecord: object, output: object) => ({
  record: credentialRecord,
  claims: { valid_claim_sets: [{ output }] },
})

export const dcqlRequest = () => ({
  ...record(),
  dcql: {
    queryResult: {
      can_be_satisfied: true,
      credentials: [
        {
          id: 'employment',
          format: 'dc+sd-jwt',
          claims: [
            { id: 'employee', path: ['employee_number'] },
            { id: 'contractor', path: ['contract_number'] },
          ],
          claim_sets: [['employee'], ['contractor']],
        },
        { id: 'licence', format: 'mso_mdoc', claims: [{ path: ['org.iso.18013.5.1', 'family_name'] }] },
      ],
      credential_matches: {
        employment: {
          success: true,
          valid_credentials: [
            dcqlValid(employeeCard, employeeDisclosed()),
            dcqlValid(contractorCard, contractorDisclosed()),
          ],
        },
        licence: { success: true, valid_credentials: [dcqlValid(drivingLicence, licenceDisclosed())] },
      },
    },
  },
})

const dcqlItem = (claimFormat: ClaimFormat, credentialRecord: object, disclosedPayload: object) => ({
  claimFormat,
  credentialRecord,
  disclosedPayload,
  useMode: CredentialMultiInstanceUseMode.NewOrFirst,
})

export const employeeItem = () => dcqlItem(ClaimFormat.SdJwtDc, employeeCard, employeeDisclosed())
export const contractorItem = () => dcqlItem(ClaimFormat.SdJwtDc, contractorCard, contractorDisclosed())
export const licenceItem = () => dcqlItem(ClaimFormat.MsoMdoc, drivingLicence, licenceDisclosed())

export const dcqlPayload = (selected: Record<string, object>) =>
  sent({
    dcql: { credentials: Object.fromEntries(Object.entries(selected).map(([id, item]) => [id, [item]])) },
  })

// The shape `DcqlService.getCredentialsForRequest` returns for an `ldp_vc` query, cut to what is read.
export const residentDcqlRequest = () => ({
  ...record(),
  dcql: {
    queryResult: {
      can_be_satisfied: true,
      credentials: [{ id: 'resident', format: 'ldp_vc', claims: [{ path: ['credentialSubject', 'given_name'] }] }],
      credential_matches: {
        resident: {
          success: true,
          valid_credentials: [dcqlValid(residentCard, { credentialSubject: { given_name: 'Ada' } })],
        },
      },
    },
  },
})

export const residentItem = () => dcqlItem(ClaimFormat.LdpVc, residentCard, residentCredential)

// Three entries that the same two credentials match.
export const repeatedCredentialRequest = () => ({
  ...record(),
  presentationExchange: { credentialsForRequest: difPexCredentialsForRequest2 },
})
