import { useAgent } from '@bifold/react-hooks'
import { useNavigation } from '@react-navigation/native'
import { act, renderHook } from '@testing-library/react-native'
import React, { PropsWithChildren } from 'react'
import Toast from 'react-native-toast-message'
import { container } from 'tsyringe'

import { TOKENS } from '../../../src/container-api'
import { MainContainer } from '../../../src/container-impl'
import { toOpenIDCredentialLite } from '../../../src/modules/openid/credentialRecord'
import { useOpenIdReplacementNavigation } from '../../../src/modules/openid/hooks/useOpenIdReplacementNavigation'
import { useReplacementNotifications } from '../../../src/modules/openid/hooks/useReplacementNotifications'
import { useUpgradeExpiredCredential } from '../../../src/modules/openid/hooks/useUpgradeExpiredCredential'
import { refreshAccessToken } from '../../../src/modules/openid/refresh/refreshToken'
import { reissueCredentialWithAccessToken } from '../../../src/modules/openid/refresh/reIssuance'
import { credentialRegistry } from '../../../src/modules/openid/refresh/registry'
import { OpenIDCustomNotificationType } from '../../../src/modules/openid/refresh/types'
import { Screens, Stacks } from '../../../src/types/navigators'
import { CustomBasicAppContext } from '../../helpers/app'
import { addOpenIdApis } from '../../helpers/openid'
import { registryNow, takeAgentAway } from '../../helpers/openidFlow'
import { navigationDoubles, settle } from '../../helpers/screen'
import {
  testW3cCredentialRecord as replacement,
  testW3cCredentialRecord2 as held,
} from '../../screens/fixtures/w3c-proof-request'

jest.mock('../../../src/modules/openid/refresh/refreshToken', () => ({ refreshAccessToken: jest.fn() }))
jest.mock('../../../src/modules/openid/refresh/reIssuance', () => ({ reissueCredentialWithAccessToken: jest.fn() }))

const offerFor = (credential: unknown) => [
  Stacks.ConnectionStack,
  { screen: Screens.OpenIDCredentialOffer, params: { credential } },
]

describe('opening a replacement OpenID credential', () => {
  let apis: ReturnType<typeof addOpenIdApis>
  let doubles: ReturnType<typeof navigationDoubles>
  let resolveFull: jest.Mock
  let wrapper: React.FC<PropsWithChildren>
  let giveAgentBack = () => {}
  const showToast = jest.spyOn(Toast, 'show')
  const navigate = jest.mocked(useNavigation().navigate)
  const refreshToken = jest.mocked(refreshAccessToken)
  const reissue = jest.mocked(reissueCredentialWithAccessToken)

  const mount = async <T,>(hook: () => T) => {
    const { result } = renderHook(hook, { wrapper })
    await settle()
    return result
  }

  beforeEach(() => {
    jest.clearAllMocks()
    jest.useFakeTimers()
    credentialRegistry.getState().reset()
    showToast.mockImplementation(jest.fn())
    apis = addOpenIdApis(useAgent(), [held])
    doubles = navigationDoubles(useNavigation())
    // The container's own orchestrator has issued nothing, so it would never find a record.
    resolveFull = jest.fn((id: string) => (id === replacement.id ? replacement : undefined))
    const context = new MainContainer(container.createChildContainer()).init()
    context.container.registerInstance(TOKENS.UTIL_REFRESH_ORCHESTRATOR, { resolveFull } as never)
    wrapper = ({ children }) => <CustomBasicAppContext container={context}>{children}</CustomBasicAppContext>
  })

  afterEach(() => {
    giveAgentBack()
    doubles.restore()
    apis.remove()
    jest.useRealTimers()
  })

  afterAll(() => showToast.mockRestore())

  describe('from its notification', () => {
    test('opens the offer for the replacement the orchestrator holds', async () => {
      credentialRegistry.getState().markExpiredWithReplacement(held.id, toOpenIDCredentialLite(replacement))
      const notifications = await mount(() => useReplacementNotifications())

      expect(notifications.current).toEqual([
        {
          type: OpenIDCustomNotificationType.CredentialReplacementAvailable,
          createdAt: expect.any(Date),
          metadata: { oldId: held.id },
          onPressAction: expect.any(Function),
        },
      ])
      doubles.expectWentNowhere()

      act(() => notifications.current[0].onPressAction?.())

      expect(resolveFull.mock.calls).toEqual([[replacement.id]])
      expect(navigate.mock.calls).toEqual([offerFor(replacement)])
      expect(showToast).not.toHaveBeenCalled()
    })

    test.each([
      { given: 'no id', id: '', toast: 'error', looksUp: [] },
      { given: 'an id the orchestrator does not hold', id: held.id, toast: 'info', looksUp: [[held.id]] },
    ])('shows a toast and opens nothing for $given', async ({ id, toast, looksUp }) => {
      const open = await mount(() => useOpenIdReplacementNavigation())

      act(() => open.current(id))

      expect(showToast.mock.calls).toEqual([[expect.objectContaining({ type: toast })]])
      expect(resolveFull.mock.calls).toEqual(looksUp)
      doubles.expectWentNowhere()
    })
  })

  describe('for a held credential that needs replacing', () => {
    const upgrade = async (id: string, enableHardwareBackedHolderBinding = true) => {
      const hook = await mount(() => useUpgradeExpiredCredential())
      await act(() => hook.current.upgrade(id, enableHardwareBackedHolderBinding))
    }

    // Each step answers only for the held credential, so a step given another record opens nothing.
    const refreshGives = (token: unknown, record: unknown) => {
      refreshToken.mockImplementation(async ({ cred }) => (cred === held ? token : undefined) as never)
      reissue.mockImplementation(async (options) => (options.record === held ? record : undefined) as never)
    }

    test('opens the offer for the replacement and queues it against the held credential', async () => {
      refreshGives({ access_token: 'token' }, replacement)

      await upgrade(held.id)

      expect(navigate.mock.calls).toEqual([offerFor(replacement)])
      expect(registryNow()).toMatchObject({
        expired: [held.id],
        replacements: { [held.id]: toOpenIDCredentialLite(replacement) },
      })
      expect(showToast).not.toHaveBeenCalled()
    })

    test.each([true, false])('re-issues with the hardware-backed key setting it is given, %s', async (setting) => {
      refreshGives({ access_token: 'token' }, replacement)

      await upgrade(held.id, setting)

      expect(reissue.mock.calls.map(([options]) => options.enableHardwareBackedHolderBinding)).toEqual([setting])
    })

    test('opens nothing and queues nothing when the held credential is not found', async () => {
      refreshToken.mockResolvedValue({ access_token: 'token' } as never)
      reissue.mockResolvedValue(replacement)
      const before = registryNow()

      await upgrade('unknown')

      expect(registryNow()).toEqual(before)
      expect(showToast).not.toHaveBeenCalled()
      doubles.expectWentNowhere()
    })

    test.each([
      { given: 'no token', token: undefined, record: replacement },
      { given: 'no credential', token: { access_token: 'token' }, record: undefined },
    ])('opens nothing and queues nothing when the refresh gives $given back', async ({ token, record }) => {
      refreshGives(token, record)
      const before = registryNow()

      await upgrade(held.id)

      expect(registryNow()).toEqual(before)
      expect(showToast).not.toHaveBeenCalled()
      doubles.expectWentNowhere()
    })

    test('rejects, opening and queuing nothing, when the refresh throws', async () => {
      const stub = new Error('stub')
      refreshToken.mockRejectedValue(stub)
      const before = registryNow()

      await expect(upgrade(held.id)).rejects.toBe(stub)

      expect(registryNow()).toEqual(before)
      expect(showToast).not.toHaveBeenCalled()
      doubles.expectWentNowhere()
    })

    test('does nothing while there is no agent', async () => {
      refreshGives({ access_token: 'token' }, replacement)
      giveAgentBack = takeAgentAway()

      await upgrade(held.id)

      expect(apis.getById).not.toHaveBeenCalled()
      doubles.expectWentNowhere()
    })
  })
})
