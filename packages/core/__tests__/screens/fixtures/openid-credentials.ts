import {
  Hasher,
  JsonTransformer,
  Mdoc,
  MdocRecord,
  SdJwtVcRecord,
  TypedArrayEncoder,
  W3cCredentialRecord,
} from '@credo-ts/core'

import { setOpenId4VcCredentialMetadata } from '../../../src/modules/openid/metadata'
import { CredentialDisplay } from '../../../src/modules/openid/types'
import { testW3cCredentialRecord } from './w3c-proof-request'

const createdAt = new Date('2024-01-01T00:00:00Z')

const segment = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url')

export const sdJwtPayload = (vct: string, claims: Record<string, string>) => ({
  iss: 'https://issuer.example',
  vct,
  cnf: { kid: 'did:example:holder#key-1' },
  ...claims,
})

// Unsigned: these screens decode it and verify nothing.
const sdJwtRecord = (id: string, compactSdJwtVc: string) =>
  new SdJwtVcRecord({ id, createdAt, credentialInstances: [{ compactSdJwtVc }] })

const compact = (payload: object, disclosures: string[] = []) =>
  `${segment({ alg: 'EdDSA', typ: 'dc+sd-jwt' })}.${segment(payload)}.c2ln~${disclosures.map((d) => `${d}~`).join('')}`

// Selectively disclosable, so a proof request that doesn't ask for it leaves it out.
const department = segment(['salt', 'department', 'Forestry'])

export const employeeCard = sdJwtRecord(
  'employee-card',
  compact(
    {
      ...sdJwtPayload('EmployeeCard', { employee_number: 'E-1001' }),
      _sd: [TypedArrayEncoder.toBase64Url(Hasher.hash(department, 'sha-256'))],
      _sd_alg: 'sha-256',
    },
    [department]
  )
)

setOpenId4VcCredentialMetadata(employeeCard, {
  credential: { display: [{ name: 'Employee Card' } as CredentialDisplay] },
  issuer: { id: 'https://issuer.example', display: [{ name: 'Example Issuer' }] },
})

export const contractorCard = sdJwtRecord(
  'contractor-card',
  compact(sdJwtPayload('ContractorCard', { contract_number: 'C-2002' }))
)

export const portraitCard = JsonTransformer.fromJSON(
  {
    ...JsonTransformer.toJSON(testW3cCredentialRecord),
    id: 'portrait-card',
    credential: {
      ...JsonTransformer.toJSON(testW3cCredentialRecord.firstCredential),
      credentialSubject: { portrait: 'data:image/png;base64,iVBORw0KGgo=' },
    },
  },
  W3cCredentialRecord
)

export const residentCredential = {
  '@context': ['https://www.w3.org/2018/credentials/v1'],
  type: ['VerifiableCredential', 'ResidentCard'],
  issuer: 'did:example:issuer',
  issuanceDate: '2024-01-01T00:00:00Z',
  credentialSubject: { given_name: 'Ada', family_name: 'Lovelace', birth_date: '1990-02-03' },
  proof: {
    type: 'Ed25519Signature2018',
    proofPurpose: 'assertionMethod',
    verificationMethod: 'did:example:issuer#key',
    created: '2024-01-01T00:00:00Z',
    jws: 'c2ln',
  },
}

export const residentCard = JsonTransformer.fromJSON(
  { id: 'resident-card', createdAt: createdAt.toISOString(), credential: residentCredential },
  W3cCredentialRecord
)

export const undisplayable = sdJwtRecord('undisplayable', 'not-an-sd-jwt')

export const drivingLicence = new MdocRecord({
  id: 'driving-licence',
  createdAt,
  credentialInstances: [{ issuerSignedBase64Url: 'driving-licence' }],
})

// A real mdoc needs signed CBOR, so its parsing is stubbed.
export const stubMdocParsing = () =>
  jest.spyOn(Mdoc, 'fromBase64Url').mockImplementation(
    (encoded) =>
      ({
        base64Url: encoded,
        docType: 'org.iso.18013.5.1.mDL',
        alg: 'ES256',
        issuerSignedNamespaces: { 'org.iso.18013.5.1': { family_name: 'Doe', birth_date: '1990-02-03' } },
        validityInfo: { validFrom: createdAt, validUntil: new Date('2030-01-01T00:00:00Z') },
      }) as unknown as Mdoc
  )
