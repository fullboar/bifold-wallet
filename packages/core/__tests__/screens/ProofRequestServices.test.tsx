import { useAgent } from '@bifold/react-hooks'
import { DidCommProofExchangeRecord } from '@credo-ts/didcomm'
import { useNavigation } from '@react-navigation/native'
import { render } from '@testing-library/react-native'
import React from 'react'

import { TOKENS } from '../../src/container-api'
import ProofRequestScreen from '../../src/features/proof-request/ProofRequestScreen'
import ProofRequest from '../../src/screens/ProofRequest'
// After the screen: loaded first, this trips an import cycle through the helpers mock.
import * as proofHooks from '../../src/hooks/proofs'
import { findCredentialsForProof } from '../../src/utils/helpers'
import { CustomBasicAppContext } from '../helpers/app'
import { changedServices } from '../helpers/services'
import { wiringContainer } from '../helpers/wiring'

jest.mock('../../src/features/proof-request/ProofRequestScreen', () => ({
  __esModule: true,
  default: jest.fn(() => null),
}))
jest.mock('../../src/utils/helpers', () => ({
  ...jest.requireActual('../../src/utils/helpers'),
  findCredentialsForProof: jest.fn(),
}))
// The shared mock always gives the same `t`, so a language change needs one of its own.
let mockT = (key: string) => key
jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: mockT, i18n: { language: 'en', t: mockT } }),
  initReactI18next: { type: '3rdParty', init: jest.fn() },
}))

const screen = jest.mocked(ProofRequestScreen)
const services = () => screen.mock.calls[screen.mock.calls.length - 1][0].services
const original = jest.mocked(useAgent)()
const proof = {} as DidCommProofExchangeRecord

// From the next render, the hooks give this agent.
const giveNextAgent = () => {
  const proofs = {
    getFormatData: jest.fn(),
    acceptRequest: jest.fn(),
    declineRequest: jest.fn(),
    sendProblemReport: jest.fn(),
  }
  const connections = { findById: jest.fn(), deleteById: jest.fn() }
  const oob = { findById: jest.fn(), findByReceivedInvitationId: jest.fn() }
  const { modules } = original.agent!
  const agent = {
    ...original.agent,
    modules: { ...modules, didcomm: { ...modules.didcomm, proofs, connections, oob } },
  }
  jest.mocked(useAgent).mockReturnValue({ ...original, agent } as never)

  return { agent, calls: [proofs, connections, oob].flatMap<jest.Mock>(Object.values) }
}

describe("the proof request screen's services", () => {
  let navigation: never

  const mount = () => {
    const { context } = wiringContainer()
    const element = () => (
      <CustomBasicAppContext container={context}>
        <ProofRequest proofId="a-proof" navigation={navigation} />
      </CustomBasicAppContext>
    )
    const tree = render(element())
    const rerender = () => {
      const renders = screen.mock.calls.length
      tree.rerender(element())
      expect(screen.mock.calls.length).toBeGreaterThan(renders)
    }

    return { context, rerender }
  }

  beforeEach(() => {
    jest.clearAllMocks()
    navigation = useNavigation() as never
    jest.mocked(useAgent).mockReturnValue(original)
  })

  test('are the same after a re-render', () => {
    const { rerender } = mount()
    const before = services()

    rerender()

    expect(changedServices(before, services())).toEqual([])
  })

  test('change only in the credential lookup after a new translation function, and use it', () => {
    const { rerender } = mount()
    const before = services()
    mockT = (key: string) => key

    rerender()

    expect(changedServices(before, services())).toEqual(['getCredentialsForRequest'])
    services().getCredentialsForRequest(proof, [])
    expect(jest.mocked(findCredentialsForProof).mock.calls[0][3]).toBe(mockT)
  })

  test('change only in the credential lookup after a new grouping option, and use it', () => {
    const { context, rerender } = mount()
    const before = services()
    const grouped = !context.resolve(TOKENS.GROUP_BY_REFERENT)
    context.container.registerInstance(TOKENS.GROUP_BY_REFERENT, grouped)

    rerender()

    expect(changedServices(before, services())).toEqual(['getCredentialsForRequest'])
    services().getCredentialsForRequest(proof, [])
    expect(jest.mocked(findCredentialsForProof).mock.calls[0][4]).toBe(grouped)
  })

  test('change only in the bundle lookup after a new bundle resolver, and use it', () => {
    const { context, rerender } = mount()
    const before = services()
    const resolveAllBundles = jest.fn()
    context.container.registerInstance(TOKENS.UTIL_OCA_RESOLVER, { resolveAllBundles } as never)

    rerender()

    expect(changedServices(before, services())).toEqual(['resolveOcaBundle'])
    const params = { identifiers: {} }
    services().resolveOcaBundle(params)
    expect(resolveAllBundles.mock.calls).toEqual([[params]])
  })

  test('renew the agent functions after a new agent, and ask it', () => {
    const { rerender } = mount()
    const before = services()
    const { agent, calls } = giveNextAgent()

    rerender()
    const after = services()

    expect(changedServices(before, after)).toEqual([
      'acceptRequest',
      'declineRequest',
      'deleteConnection',
      'findConnection',
      'findGoalCode',
      'findInvitation',
      'getCredentialsForRequest',
      'getRequestFormatData',
      'sendProblemReport',
    ])
    after.getRequestFormatData('a-proof')
    after.acceptRequest('a-proof', {})
    after.declineRequest('a-proof')
    after.sendProblemReport('a-proof', 'why')
    after.findConnection('a-connection')
    after.deleteConnection('a-connection')
    after.findGoalCode('an-invitation')
    after.findInvitation('a-received-id')
    after.getCredentialsForRequest(proof, [])
    calls.forEach((call) => expect(call).toHaveBeenCalledTimes(1))
    expect(jest.mocked(findCredentialsForProof).mock.calls[0][0]).toBe(agent)
  })

  // The real lookup also changes with the agent, which would hide a memo that ignores the other functions.
  test('renew the agent functions after a new agent while the credential lookup stays', () => {
    const lookup = jest.fn()
    const spy = jest.spyOn(proofHooks, 'useFindCredentialsForProof').mockReturnValue(lookup)
    const { rerender } = mount()
    const before = services()
    giveNextAgent()

    rerender()

    expect(changedServices(before, services())).toHaveLength(8)
    expect(services().getCredentialsForRequest).toBe(lookup)
    spy.mockRestore()
  })
})
