import { useAgent } from '@bifold/react-hooks'
import { DidCommCredentialExchangeRecord } from '@credo-ts/didcomm'
import { useNavigation } from '@react-navigation/native'
import { render } from '@testing-library/react-native'
import React from 'react'

import { TOKENS } from '../../src/container-api'
import CredentialOfferScreen from '../../src/features/credential-offer/CredentialOfferScreen'
import CredentialOffer from '../../src/screens/CredentialOffer'
import { MockLogger } from '../../src/testing/MockLogger'
import { ensureCredentialMetadata } from '../../src/utils/credential'
import { CustomBasicAppContext } from '../helpers/app'
import { changedServices } from '../helpers/services'
import { wiringContainer } from '../helpers/wiring'

jest.mock('../../src/features/credential-offer/CredentialOfferScreen', () => ({
  __esModule: true,
  default: jest.fn(() => null),
}))
jest.mock('../../src/utils/credential', () => ({
  ...jest.requireActual('../../src/utils/credential'),
  ensureCredentialMetadata: jest.fn(),
}))

const screen = jest.mocked(CredentialOfferScreen)
const services = () => screen.mock.calls[screen.mock.calls.length - 1][0].services
const original = jest.mocked(useAgent)()
const record = {} as DidCommCredentialExchangeRecord

const agentFunctions = [
  'acceptOffer',
  'declineOffer',
  'fillCredentialMetadata',
  'findConnection',
  'findGoalCode',
  'getOfferFormatData',
  'sendProblemReport',
]

describe("the credential offer screen's services", () => {
  let navigation: never

  const mount = () => {
    const { context } = wiringContainer()
    const element = () => (
      <CustomBasicAppContext container={context}>
        <CredentialOffer credentialId="an-offer" navigation={navigation} />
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

  test('renew the agent functions after a new logger, and hand it on', () => {
    const { context, rerender } = mount()
    const before = services()
    const logger = new MockLogger()
    context.container.registerInstance(TOKENS.UTIL_LOGGER, logger)

    rerender()

    expect(changedServices(before, services())).toEqual(agentFunctions)
    services().fillCredentialMetadata(record)
    expect(jest.mocked(ensureCredentialMetadata).mock.calls[0][3]).toBe(logger)
  })

  test('renew the agent functions after a new agent, and ask it', () => {
    const { rerender } = mount()
    const before = services()
    const credentials = {
      acceptOffer: jest.fn(),
      declineOffer: jest.fn(),
      sendProblemReport: jest.fn(),
      getFormatData: jest.fn(),
    }
    const connections = { findById: jest.fn() }
    const oob = { findById: jest.fn() }
    const { modules } = original.agent!
    const agent = {
      ...original.agent,
      modules: { ...modules, didcomm: { ...modules.didcomm, credentials, connections, oob } },
    }
    jest.mocked(useAgent).mockReturnValue({ ...original, agent } as never)

    rerender()
    const after = services()

    expect(changedServices(before, after)).toEqual(agentFunctions)
    after.acceptOffer('an-offer')
    after.declineOffer('an-offer')
    after.sendProblemReport('an-offer', 'why')
    after.findConnection('a-connection')
    after.getOfferFormatData('an-offer')
    after.findGoalCode('an-invitation')
    after.fillCredentialMetadata(record)
    Object.values(credentials).forEach((call) => expect(call).toHaveBeenCalledTimes(1))
    expect(connections.findById).toHaveBeenCalledTimes(1)
    expect(oob.findById).toHaveBeenCalledTimes(1)
    expect(jest.mocked(ensureCredentialMetadata).mock.calls[0][1]).toBe(agent)
  })
})
