import { getProofRequestTemplates } from '../../request-templates'
import { ProofRequestTemplate, ProofRequestType } from '../../types/proof-reqeust-template'
import {
  buildProofRequestDataForTemplate,
  createConnectionlessProofRequestInvitation,
  hasPredicates,
  sendProofRequest,
} from '../../utils/proof-request'

import SpyInstance = jest.SpyInstance

type Agent = Parameters<typeof sendProofRequest>[0]

describe('Helpers', () => {
  let spy: SpyInstance

  beforeAll(() => {
    spy = jest.spyOn(Date, 'now').mockImplementation(() => 1677766511505)
  })
  const templates = getProofRequestTemplates(false)

  test('Build anoncreds proof request from template containing two requested attributes', async () => {
    const template = templates[0]
    const proofRequest = buildProofRequestDataForTemplate(template)
    expect(proofRequest).toMatchSnapshot()
  })

  test('Build anoncreds proof request from template containing two requested attributes and predicate', async () => {
    const template = templates[1]
    const proofRequest = buildProofRequestDataForTemplate(template)
    expect(proofRequest).toMatchSnapshot()
  })

  test('Check if proof has predicates', async () => {
    expect(hasPredicates(templates[0])).toBeFalsy()
    expect(hasPredicates(templates[1])).toBeTruthy()
  })

  afterAll(() => {
    spy.mockRestore()
  })
})

describe('Custom predicate values', () => {
  const schema = 'XUxBrVSALWHLeycAUhrNr9:3:CL:26293:Student Card'
  const template: ProofRequestTemplate = {
    id: 'custom-values',
    name: 'Custom values',
    description: 'One editable and one fixed predicate',
    version: '0.0.1',
    payload: {
      type: ProofRequestType.AnonCreds,
      data: [
        {
          schema,
          requestedPredicates: [
            { name: 'age', predicateType: '>=', predicateValue: 18, parameterizable: true },
            { name: 'level', predicateType: '>=', predicateValue: 7 },
          ],
        },
      ],
    },
  }

  type ProofFormats = { anoncreds: { requested_predicates: Record<string, { name: string; p_value: number }> } }

  const pValues = (proofFormats: unknown) => {
    const predicates = Object.values((proofFormats as ProofFormats).anoncreds.requested_predicates)
    return Object.fromEntries(predicates.map((predicate) => [predicate.name, predicate.p_value]))
  }

  const build = (customValues?: Record<string, Record<string, number>>) =>
    pValues(buildProofRequestDataForTemplate(template, customValues))

  test('A custom 0 replaces the default', () => {
    expect(build({ [schema]: { age: 0 } })).toEqual({ age: 0, level: 7 })
  })

  test('A custom number replaces the default', () => {
    expect(build({ [schema]: { age: 21 } })).toEqual({ age: 21, level: 7 })
  })

  test('The default is used when there is no custom value', () => {
    expect(build()).toEqual({ age: 18, level: 7 })
    expect(build({})).toEqual({ age: 18, level: 7 })
    expect(build({ [schema]: {} })).toEqual({ age: 18, level: 7 })
  })

  test('A predicate that is not parameterizable keeps its default', () => {
    expect(build({ [schema]: { level: 0 } })).toEqual({ age: 18, level: 7 })
    expect(build({ [schema]: { level: 21 } })).toEqual({ age: 18, level: 7 })
  })

  test('A custom NaN gives the default', () => {
    expect(build({ [schema]: { age: NaN } })).toEqual({ age: 18, level: 7 })
  })

  test('A custom 0 is requested from the given connection', async () => {
    const requestProof = jest.fn().mockResolvedValue({ id: 'proof' })
    const agent = { modules: { didcomm: { proofs: { requestProof } } } } as unknown as Agent

    await sendProofRequest(agent, template, 'connection-1', { [schema]: { age: 0 } })

    expect(requestProof).toHaveBeenCalledTimes(1)
    expect(requestProof.mock.calls[0][0].connectionId).toBe('connection-1')
    expect(pValues(requestProof.mock.calls[0][0].proofFormats)).toEqual({ age: 0, level: 7 })
  })

  test('A custom 0 is put in a connectionless request', async () => {
    const createRequest = jest.fn().mockResolvedValue({ message: {}, proofRecord: { id: 'proof' } })
    const createLegacyConnectionlessInvitation = jest.fn().mockResolvedValue({ message: {}, invitationUrl: 'url' })
    const agent = {
      modules: { didcomm: { proofs: { createRequest }, oob: { createLegacyConnectionlessInvitation } } },
    } as unknown as Agent

    await createConnectionlessProofRequestInvitation(agent, template, { [schema]: { age: 0 } })

    expect(createRequest).toHaveBeenCalledTimes(1)
    expect(pValues(createRequest.mock.calls[0][0].proofFormats)).toEqual({ age: 0, level: 7 })
  })
})
