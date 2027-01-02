import AgentProvider from '@bifold/react-hooks'
import { render } from '@testing-library/react-native'
import React from 'react'
import { container } from 'tsyringe'

import { ContainerProvider } from '../../src/container-api'
import { MainContainer } from '../../src/container-impl'
import { fakeAgent } from '../../src/features/proof-request/__fixtures__/commitGap'
import OpenIDConnection from '../../src/modules/openid/screens/OpenIDConnection'
import { MockLogger } from '../../src/testing/MockLogger'
import { Screens } from '../../src/types/navigators'
import { addOpenIdApis } from '../helpers/openid'
import { addIssuerAndVerifier, OFFER_URI, screenNavigation } from '../helpers/openidFlow'
import { expectNowAndLater, settle, shown } from '../helpers/screen'
import { testW3cCredentialRecord } from './fixtures/w3c-proof-request'

jest.unmock('@bifold/react-hooks')
// The built hooks resolve the repository root's copy of React, and the renderer uses this package's.
jest.mock('../../../../node_modules/react', () => jest.requireActual('react'))

describe('OpenID loading screen, before the agent is ready', () => {
  beforeEach(() => jest.useFakeTimers())
  afterEach(() => jest.useRealTimers())

  test("with the package's own AgentProvider, it waits for the agent", async () => {
    const agent = Object.assign(fakeAgent().agent, { config: { logger: new MockLogger() } })
    const mocked = { agent } as never
    const apis = addOpenIdApis(mocked, [])
    const remote = addIssuerAndVerifier(mocked, { issues: testW3cCredentialRecord })
    const nav = screenNavigation()
    const services = new MainContainer(container.createChildContainer()).init()
    // Without `BasicAppContext`, whose record provider needs an agent from the start.
    const screen = (ready: boolean) => (
      <AgentProvider agent={ready ? agent : undefined}>
        <ContainerProvider value={services}>
          <OpenIDConnection
            navigation={nav.navigation as never}
            route={{ params: { openIDUri: OFFER_URI } } as never}
          />
        </ContainerProvider>
      </AgentProvider>
    )

    const tree = render(screen(false))

    await expectNowAndLater(() => {
      expect(shown(tree, 'Loading')).toBe(true)
      expect(remote.resolveOffer).not.toHaveBeenCalled()
      expect(nav.navigation.replace).not.toHaveBeenCalled()
    })

    tree.rerender(screen(true))
    await settle()

    await expectNowAndLater(() => {
      expect(remote.resolveOffer.mock.calls).toEqual([[OFFER_URI]])
      expect(nav.navigation.replace.mock.calls).toEqual([
        [Screens.OpenIDCredentialOffer, { credential: testW3cCredentialRecord }],
      ])
    })
    apis.remove()
  })
})
