import { useAgent } from '@bifold/react-hooks'
import { useNavigation } from '@react-navigation/native'
import { fireEvent, render, RenderAPI } from '@testing-library/react-native'
import React from 'react'

import { toOpenIDCredentialLite } from '../../src/modules/openid/credentialRecord'
import { credentialRegistry } from '../../src/modules/openid/refresh/registry'
import OpenIDCredentialOffer from '../../src/modules/openid/screens/OpenIDCredentialOffer'
import { BasicAppContext } from '../helpers/app'
import { addOpenIdApis } from '../helpers/openid'
import { registryNow, screenNavigation, takeAgentAway } from '../helpers/openidFlow'
import {
  collectErrors,
  expectAdded,
  expectNowAndLater,
  imageAndResultCommits,
  imageIsOpen,
  navigationDoubles,
  press,
  settle,
  shown,
} from '../helpers/screen'
import { testIdWithKey } from '../../src/utils/testable'
import { portraitCard } from './fixtures/openid-credentials'
import { testW3cCredentialRecord as offered, testW3cCredentialRecord2 as held } from './fixtures/w3c-proof-request'

const button = (tree: RenderAPI, key: 'AcceptCredentialOffer' | 'DeclineCredentialOffer') =>
  tree.getByTestId(testIdWithKey(key))

describe('accepting an OpenID credential offer', () => {
  let apis: ReturnType<typeof addOpenIdApis>
  let nav: ReturnType<typeof screenNavigation>
  let hook: ReturnType<typeof navigationDoubles>
  let raised: ReturnType<typeof collectErrors>
  let giveAgentBack = () => {}

  const offer = (credential = offered) => (
    <BasicAppContext>
      <OpenIDCredentialOffer navigation={nav.navigation as never} route={{ params: { credential } } as never} />
    </BasicAppContext>
  )

  const openOffer = async (stored = [held], credential = offered, renderScreen: typeof render = render) => {
    apis = addOpenIdApis(jest.mocked(useAgent)(), stored)
    const tree = renderScreen(offer(credential))
    await settle()
    return tree
  }

  beforeEach(() => {
    jest.clearAllMocks()
    jest.useFakeTimers()
    credentialRegistry.getState().reset()
    nav = screenNavigation()
    hook = navigationDoubles(useNavigation())
    raised = collectErrors()
  })

  afterEach(() => {
    giveAgentBack()
    raised.stop()
    hook.restore()
    apis.remove()
    jest.useRealTimers()
  })

  describe('that replaces a held credential', () => {
    // Queued first, for another credential, so choosing a replacement by position shows.
    const unrelated = { ...toOpenIDCredentialLite(offered), id: 'unrelated-new' }
    const replaced = {
      byId: { [offered.id]: toOpenIDCredentialLite(offered) },
      expired: ['unrelated-old'],
      checked: ['unrelated-old', held.id],
      replacements: { 'unrelated-old': unrelated },
      refreshing: {},
      blocked: [held.id],
    }

    beforeEach(() => {
      credentialRegistry.getState().markExpiredWithReplacement('unrelated-old', unrelated)
      credentialRegistry.getState().markExpiredWithReplacement(held.id, toOpenIDCredentialLite(offered))
    })

    test('stores the new one, deletes the old one and ends the replacement', async () => {
      const tree = await openOffer()

      await press(tree, 'AcceptCredentialOffer')

      await expectNowAndLater(() => {
        expectAdded(tree)
        expect(apis.store.mock.calls).toEqual([[{ record: offered }]])
        expect(apis.deleteById.w3c.mock.calls).toEqual([[held.id]])
        expect(registryNow()).toEqual(replaced)
      })
      expect(raised.errors).toEqual([])
      expect(nav.parentNavigate).not.toHaveBeenCalled()
      hook.expectWentNowhere()
    })

    test('keeps the held credential and its replacement unless the new one is stored', async () => {
      const waiting = registryNow()
      const tree = await openOffer()
      let failStoring = () => {}
      apis.store.mockReturnValueOnce(
        new Promise<undefined>((_, reject) => {
          failStoring = () => reject(new Error('stub'))
        })
      )
      const expectKept = () => {
        expect(apis.deleteById.w3c).not.toHaveBeenCalled()
        expect(registryNow()).toEqual(waiting)
        expect(shown(tree, 'CredentialAddedToYourWallet')).toBe(false)
      }

      await press(tree, 'AcceptCredentialOffer')

      await expectNowAndLater(() => {
        expectKept()
        expect(raised.errors).toEqual([])
      })

      failStoring()
      await settle()

      await expectNowAndLater(() => {
        expectKept()
        expect(raised.errors).toHaveLength(1)
      })
      expect(apis.store.mock.calls).toEqual([[{ record: offered }]])
      expect(raised.errors[0]).toMatchObject({ code: 1024, title: 'Error.Title1024' })
    })

    test('ends the replacement when the old one is already gone', async () => {
      const tree = await openOffer([])

      await press(tree, 'AcceptCredentialOffer')

      await expectNowAndLater(() => {
        expectAdded(tree)
        expect(apis.store.mock.calls).toEqual([[{ record: offered }]])
        expect(registryNow()).toEqual(replaced)
      })
      Object.values(apis.deleteById).forEach((deleteById) => expect(deleteById).not.toHaveBeenCalled())
      expect(raised.errors).toEqual([])
    })

    // https://github.com/fullboar/bifold-wallet/issues/216
    test('reports error 1024 when the old one cannot be deleted, with the new one stored (#216)', async () => {
      const waiting = registryNow()
      const tree = await openOffer()
      apis.deleteById.w3c.mockRejectedValueOnce(new Error('stub'))

      await press(tree, 'AcceptCredentialOffer')

      await expectNowAndLater(() => {
        expect(raised.errors).toHaveLength(1)
        expect(apis.store.mock.calls).toEqual([[{ record: offered }]])
        expect(apis.deleteById.w3c.mock.calls).toEqual([[held.id]])
        expect(registryNow()).toEqual(waiting)
        expect(shown(tree, 'CredentialAddedToYourWallet')).toBe(false)
      })
      expect(raised.errors[0]).toMatchObject({ code: 1024, title: 'Error.Title1024' })
      expect(nav.parentNavigate).not.toHaveBeenCalled()
      hook.expectWentNowhere()

      await press(tree, 'AcceptCredentialOffer')

      await expectNowAndLater(() => expectAdded(tree))
      expect(apis.store.mock.calls).toEqual([[{ record: offered }], [{ record: offered }]])
      expect(apis.deleteById.w3c.mock.calls).toEqual([[held.id], [held.id]])
      expect(registryNow()).toEqual(replaced)
      expect(raised.errors).toHaveLength(1)
    })
  })

  // https://github.com/fullboar/bifold-wallet/issues/73
  test('Accept stores once, and Accept and Decline are off while it does (#73)', async () => {
    const tree = await openOffer([])
    let finishStoring = () => {}
    apis.store.mockReturnValueOnce(
      new Promise<undefined>((resolve) => {
        finishStoring = () => resolve(undefined)
      })
    )
    const expectHeld = () => {
      expect(button(tree, 'AcceptCredentialOffer')).toBeDisabled()
      expect(button(tree, 'DeclineCredentialOffer')).toBeDisabled()
      expect(shown(tree, 'ConfirmDeclineButton')).toBe(false)
      expect(apis.store.mock.calls).toEqual([[{ record: offered }]])
    }

    await press(tree, 'AcceptCredentialOffer')
    await press(tree, 'AcceptCredentialOffer')
    await press(tree, 'DeclineCredentialOffer')

    await expectNowAndLater(expectHeld)

    finishStoring()
    await settle()

    await expectNowAndLater(() => {
      expectAdded(tree)
      expect(apis.store.mock.calls).toEqual([[{ record: offered }]])
    })
    expect(raised.errors).toEqual([])
  })

  test('a failed store turns Accept and Decline on again, and each works', async () => {
    const tree = await openOffer([])
    apis.store.mockRejectedValueOnce(new Error('stub'))

    await press(tree, 'AcceptCredentialOffer')

    await expectNowAndLater(() => {
      expect(raised.errors).toHaveLength(1)
      expect(button(tree, 'AcceptCredentialOffer')).toBeEnabled()
      expect(button(tree, 'DeclineCredentialOffer')).toBeEnabled()
    })
    expect(raised.errors[0]).toMatchObject({ code: 1024, title: 'Error.Title1024' })

    await press(tree, 'DeclineCredentialOffer')
    expect(shown(tree, 'ConfirmDeclineButton')).toBe(true)
    await press(tree, 'CancelDeclineButton')
    await press(tree, 'AcceptCredentialOffer')

    await expectNowAndLater(() => expectAdded(tree))
    expect(apis.store.mock.calls).toEqual([[{ record: offered }], [{ record: offered }]])
    expect(raised.errors).toHaveLength(1)
  })

  test('after Cancel, Decline asks again and Accept stores once', async () => {
    const tree = await openOffer([])
    await press(tree, 'DeclineCredentialOffer')
    await press(tree, 'CancelDeclineButton')

    await press(tree, 'DeclineCredentialOffer')
    expect(shown(tree, 'ConfirmDeclineButton')).toBe(true)
    await press(tree, 'CancelDeclineButton')
    expect(shown(tree, 'ConfirmDeclineButton')).toBe(false)

    await press(tree, 'AcceptCredentialOffer')

    await expectNowAndLater(() => {
      expectAdded(tree)
      expect(apis.store.mock.calls).toEqual([[{ record: offered }]])
    })
    expect(raised.errors).toEqual([])
    expect(nav.parentNavigate).not.toHaveBeenCalled()
    hook.expectWentNowhere()
  })

  test('an image enlarged while Accept is held is removed when the added view is shown', async () => {
    const commits = imageAndResultCommits('CredentialAddedToYourWallet')
    const tree = await openOffer([], portraitCard, commits.render)
    let finishStoring = () => {}
    apis.store.mockReturnValueOnce(
      new Promise<undefined>((resolve) => {
        finishStoring = () => resolve(undefined)
      })
    )
    await press(tree, 'AcceptCredentialOffer')

    fireEvent.press(tree.getByTestId(testIdWithKey('ShowHide')))
    await settle()
    fireEvent.press(tree.getByTestId(testIdWithKey('zoom')))
    await settle()
    expect(imageIsOpen(tree)).toBe(true)
    expect(shown(tree, 'CredentialAddedToYourWallet')).toBe(false)

    finishStoring()
    await settle()

    await expectNowAndLater(() => {
      expect(imageIsOpen(tree)).toBe(false)
      expectAdded(tree)
      expect(apis.store.mock.calls).toEqual([[{ record: portraitCard }]])
      expect(raised.errors).toEqual([])
    })
    commits.expectNeverTogether()
  })

  test('Accept pressed straight after Decline starts nothing, and works after Cancel', async () => {
    const tree = await openOffer([])
    const accept = button(tree, 'AcceptCredentialOffer')
    const decline = button(tree, 'DeclineCredentialOffer')

    // Two presses with nothing awaited between them.
    fireEvent.press(decline)
    fireEvent.press(accept)

    await expectNowAndLater(() => {
      expect(shown(tree, 'ConfirmDeclineButton')).toBe(true)
      expect(apis.store).not.toHaveBeenCalled()
      expect(shown(tree, 'CredentialAddedToYourWallet')).toBe(false)
      expect(raised.errors).toEqual([])
    })

    await press(tree, 'CancelDeclineButton')
    await press(tree, 'AcceptCredentialOffer')

    await expectNowAndLater(() => {
      expectAdded(tree)
      expect(apis.store.mock.calls).toEqual([[{ record: offered }]])
    })
    expect(raised.errors).toEqual([])
  })

  test('Decline stays on while its confirmation is open', async () => {
    const tree = await openOffer([])
    await press(tree, 'DeclineCredentialOffer')

    expect(button(tree, 'DeclineCredentialOffer')).toBeEnabled()
    await press(tree, 'DeclineCredentialOffer')

    // Decline toggles, so a press that reaches it closes the confirmation.
    expect(shown(tree, 'ConfirmDeclineButton')).toBe(false)
    expect(apis.store).not.toHaveBeenCalled()
    expect(nav.parentNavigate).not.toHaveBeenCalled()
  })

  test('does nothing while there is no agent', async () => {
    const tree = await openOffer([])
    giveAgentBack = takeAgentAway()
    tree.rerender(offer())
    await settle()

    await press(tree, 'AcceptCredentialOffer')

    await expectNowAndLater(() => {
      expect(apis.store).not.toHaveBeenCalled()
      expect(shown(tree, 'CredentialAddedToYourWallet')).toBe(false)
      expect(raised.errors).toEqual([])
      expect(nav.parentNavigate).not.toHaveBeenCalled()
      hook.expectWentNowhere()
    })
  })
})
