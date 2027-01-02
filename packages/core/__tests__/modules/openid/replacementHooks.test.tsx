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
import { credentialRegistry } from '../../../src/modules/openid/refresh/registry'
import { OpenIDCustomNotificationType } from '../../../src/modules/openid/refresh/types'
import { Screens, Stacks } from '../../../src/types/navigators'
import { CustomBasicAppContext } from '../../helpers/app'
import { navigationDoubles, settle } from '../../helpers/screen'
import {
  testW3cCredentialRecord as replacement,
  testW3cCredentialRecord2 as held,
} from '../../screens/fixtures/w3c-proof-request'

const offerFor = (credential: unknown) => [
  Stacks.ConnectionStack,
  { screen: Screens.OpenIDCredentialOffer, params: { credential } },
]

describe('opening a replacement OpenID credential', () => {
  let doubles: ReturnType<typeof navigationDoubles>
  let resolveFull: jest.Mock
  let wrapper: React.FC<PropsWithChildren>
  const showToast = jest.spyOn(Toast, 'show')
  const navigate = jest.mocked(useNavigation().navigate)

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
    doubles = navigationDoubles(useNavigation())
    // The container's own orchestrator has issued nothing, so it would never find a record.
    // A method that needs its object, as the orchestrator's does.
    resolveFull = jest.fn(function (this: { issued: Map<string, unknown> }, id: string) {
      return this.issued.get(id)
    })
    const context = new MainContainer(container.createChildContainer()).init()
    context.container.registerInstance(TOKENS.UTIL_REFRESH_ORCHESTRATOR, {
      issued: new Map([[replacement.id, replacement]]),
      resolveFull,
    } as never)
    wrapper = ({ children }) => <CustomBasicAppContext container={context}>{children}</CustomBasicAppContext>
  })

  afterEach(() => {
    doubles.restore()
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
          metadata: { oldId: held.id, replacementId: replacement.id },
          onPressAction: expect.any(Function),
        },
      ])
      doubles.expectWentNowhere()

      act(() => notifications.current[0].onPressAction?.())

      expect(resolveFull.mock.calls).toEqual([[replacement.id]])
      expect(navigate.mock.calls).toEqual([offerFor(replacement)])
      expect(showToast).not.toHaveBeenCalled()
    })

    const missingId = { type: 'error', text1: 'Missing replacement', text2: 'No replacementId in notification.' }
    const notReady = { type: 'info', text1: 'Preparing credential', text2: 'Please try again in a moment.' }

    test.each([
      { given: 'no id', id: '', toast: missingId, looksUp: [] },
      { given: 'an id the orchestrator does not hold', id: held.id, toast: notReady, looksUp: [[held.id]] },
    ])('shows a toast and opens nothing for $given', async ({ id, toast, looksUp }) => {
      const open = await mount(() => useOpenIdReplacementNavigation())

      act(() => open.current(id))

      expect(showToast.mock.calls).toEqual([[toast]])
      expect(resolveFull.mock.calls).toEqual(looksUp)
      doubles.expectWentNowhere()
    })

    // The notification list is rebuilt whenever this function changes.
    test('returns the same function on a second render', async () => {
      const { result, rerender } = renderHook(() => useOpenIdReplacementNavigation(), { wrapper })
      await settle()
      const first = result.current

      rerender({})

      expect(result.current).toBe(first)
    })
  })
})
