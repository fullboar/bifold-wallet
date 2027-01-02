import { useAgent } from '@bifold/react-hooks'
import { useNavigation } from '@react-navigation/native'
import { render, RenderAPI } from '@testing-library/react-native'
import React from 'react'

import { credentialRegistry } from '../../src/modules/openid/refresh/registry'
import OpenIDCredentialDetails from '../../src/modules/openid/screens/OpenIDCredentialDetails'
import { OpenIDCredentialType } from '../../src/modules/openid/types'
import { BifoldError } from '../../src/types/error'
import { testIdWithKey } from '../../src/utils/testable'
import { BasicAppContext } from '../helpers/app'
import { addOpenIdApis } from '../helpers/openid'
import { routeNavigation } from '../helpers/routeNavigation'
import {
  collectErrors,
  expectNowAndLater,
  idsAskedFor,
  navigationDoubles,
  press,
  settle,
  shown,
} from '../helpers/screen'
import { drivingLicence, employeeCard, stubMdocParsing, undisplayable } from './fixtures/openid-credentials'
import { testW3cCredentialRecord } from './fixtures/w3c-proof-request'

const attributeNames = (tree: RenderAPI) =>
  tree.queryAllByTestId(testIdWithKey('AttributeName')).map((name) => name.props.children)

describe('OpenIDCredentialDetails', () => {
  let moves: ReturnType<typeof routeNavigation>
  let hook: ReturnType<typeof navigationDoubles>
  let apis: ReturnType<typeof addOpenIdApis>
  let raised: ReturnType<typeof collectErrors>
  let mdocParsing: ReturnType<typeof stubMdocParsing>

  const renderDetails = async (credentialId: string, type: OpenIDCredentialType) => {
    const tree = render(
      <BasicAppContext>
        <OpenIDCredentialDetails
          navigation={moves.navigation as never}
          route={{ params: { credentialId, type } } as never}
        />
      </BasicAppContext>
    )
    await settle()
    return tree
  }

  const renderEmployeeCard = () => renderDetails(employeeCard.id, OpenIDCredentialType.SdJwtVc)

  // Removal starts half a second after it is confirmed.
  const confirmRemoval = async (tree: RenderAPI) => {
    await press(tree, 'RemoveFromWallet')
    await press(tree, 'ConfirmRemoveButton')
    await settle(500)
  }

  const expectInRegistry = (id: string, listed: boolean) => {
    const { expired, checked } = credentialRegistry.getState()
    expect([expired.includes(id), checked.includes(id)]).toEqual([listed, listed])
  }

  const expectNoDeletion = () =>
    Object.values(apis.deleteById).forEach((deletion) => expect(deletion).not.toHaveBeenCalled())

  const expectNoMovesBut = (...except: jest.Mock[]) => {
    moves.expectNoOtherMoves(...except)
    hook.expectWentNowhere()
  }

  // #181: both failures borrow the texts of 1033.
  const expectReportedAsNotFound = (tree: RenderAPI, code: number) => {
    raised.errors.forEach((error) =>
      expect(error).toMatchObject({
        code,
        title: 'Error.Title1033',
        description: 'Error.Message1033',
        message: 'CredentialDetails.CredentialNotFound',
      })
    )
    expect(tree.queryByTestId(testIdWithKey('CredentialCard'))).toBeNull()
    expect(shown(tree, 'RemoveFromWallet')).toBe(false)
    expectNoMovesBut()
  }

  beforeEach(() => {
    jest.clearAllMocks()
    jest.useFakeTimers()
    credentialRegistry.getState().reset()
    mdocParsing = stubMdocParsing()
    moves = routeNavigation()
    hook = navigationDoubles(useNavigation())
    apis = addOpenIdApis(useAgent(), [testW3cCredentialRecord, employeeCard, drivingLicence, undisplayable])
    raised = collectErrors()
  })

  afterEach(() => {
    mdocParsing.mockRestore()
    hook.restore()
    apis.remove()
    raised.stop()
    jest.useRealTimers()
  })

  test.each([
    {
      kind: 'W3C',
      store: 'w3c' as const,
      id: testW3cCredentialRecord.id,
      type: OpenIDCredentialType.W3cCredential,
      cardName: 'Credential',
      attributes: ['Claims'],
      issuer: 'Unknown',
      value: /test@email\.com/,
    },
    {
      kind: 'SD-JWT',
      store: 'sdJwt' as const,
      id: employeeCard.id,
      type: OpenIDCredentialType.SdJwtVc,
      cardName: 'Employee Card',
      attributes: ['Employee Number', 'Department'],
      issuer: 'Example Issuer',
      value: /Forestry/,
    },
    {
      kind: 'mdoc',
      store: 'mdoc' as const,
      id: drivingLicence.id,
      type: OpenIDCredentialType.Mdoc,
      cardName: 'Credential',
      attributes: ['Family Name', 'Birth Date'],
      issuer: 'Unknown',
      value: /Doe/,
    },
  ])(
    'shows a $kind credential, looked up in its own store',
    async ({ store, id, type, cardName, attributes, issuer, value }) => {
      const tree = await renderDetails(id, type)

      expect(idsAskedFor(apis.lookups[store])).toEqual([id])
      Object.values(apis.lookups)
        .filter((lookup) => lookup !== apis.lookups[store])
        .forEach((lookup) => expect(lookup).not.toHaveBeenCalled())
      expect(tree.getByTestId(testIdWithKey('CredentialIssuer')).props.children).toBe(cardName)
      expect(attributeNames(tree)).toEqual(attributes)
      expect(tree.getByTestId(testIdWithKey('IssuerName'))).toHaveTextContent(`CredentialDetails.IssuedBy ${issuer}`)
      expect(tree.queryByText(value)).toBeNull()
      expect(shown(tree, 'RemoveFromWallet')).toBe(true)
      expect(raised.errors).toEqual([])
      expectNoMovesBut()
    }
  )

  test('Remove asks first; Cancel closes the confirmation and deletes nothing', async () => {
    credentialRegistry.getState().markInvalid(employeeCard.id)
    const tree = await renderEmployeeCard()

    await press(tree, 'RemoveFromWallet')
    expect(shown(tree, 'ConfirmRemoveButton')).toBe(true)
    await press(tree, 'CancelRemoveButton')

    await expectNowAndLater(() => {
      expect(shown(tree, 'ConfirmRemoveButton')).toBe(false)
      expectNoDeletion()
      expectInRegistry(employeeCard.id, true)
      expectNoMovesBut()
    })
    await press(tree, 'RemoveFromWallet')
    expect(shown(tree, 'ConfirmRemoveButton')).toBe(true)
    expect(raised.errors).toEqual([])
  })

  test('confirming removal deletes the credential from its store, clears its registry entry and pops the screen', async () => {
    credentialRegistry.getState().markInvalid(employeeCard.id)
    credentialRegistry.getState().markInvalid('unrelated')
    const tree = await renderEmployeeCard()
    // Another lookup during the removal would report the credential as missing.
    apis.lookups.sdJwt.mockRejectedValue(new Error('no record'))

    await confirmRemoval(tree)

    await expectNowAndLater(() => {
      expect(apis.deleteById.sdJwt.mock.calls).toEqual([[employeeCard.id]])
      expect(apis.deleteById.w3c).not.toHaveBeenCalled()
      expect(apis.deleteById.w3cV2).not.toHaveBeenCalled()
      expect(apis.deleteById.mdoc).not.toHaveBeenCalled()
      expectInRegistry(employeeCard.id, false)
      expectInRegistry('unrelated', true)
      expect(moves.pop.mock.calls).toEqual([[]])
      expectNoMovesBut(moves.pop)
      expect(raised.errors).toEqual([])
    })
  })

  test('#181: a credential that can’t be found is reported with code 1035 and the texts of 1033', async () => {
    const tree = await renderDetails('missing', OpenIDCredentialType.W3cCredential)

    await expectNowAndLater(() => expect(raised.errors).toHaveLength(1))
    expectReportedAsNotFound(tree, 1035)
  })

  test('#181: a credential that can’t be displayed is reported with code 1034 and the texts of 1033', async () => {
    const tree = await renderDetails(undisplayable.id, OpenIDCredentialType.SdJwtVc)

    await expectNowAndLater(() => expect(raised.errors).toHaveLength(1))
    expectReportedAsNotFound(tree, 1034)
  })

  test('a failed removal is reported with code 1032, keeps its registry entry, and can be tried again', async () => {
    credentialRegistry.getState().markInvalid(employeeCard.id)
    credentialRegistry.getState().markInvalid('unrelated')
    apis.deleteById.sdJwt.mockRejectedValueOnce(new Error('marker-text'))
    const tree = await renderEmployeeCard()

    await confirmRemoval(tree)

    await expectNowAndLater(() => expect(raised.errors).toHaveLength(1))
    expect(raised.errors[0]).toMatchObject({
      code: 1032,
      title: 'Error.Title1032',
      description: 'Error.Message1032',
      message: 'Error',
    })
    expect(JSON.stringify(raised.errors[0], Object.getOwnPropertyNames(raised.errors[0]))).not.toContain('marker-text')
    expectInRegistry(employeeCard.id, true)
    expectInRegistry('unrelated', true)
    expectNoMovesBut()

    await press(tree, 'RemoveFromWallet')
    expect(shown(tree, 'ConfirmRemoveButton')).toBe(true)
    await press(tree, 'CancelRemoveButton')
    await settle(500)
    expect(shown(tree, 'ConfirmRemoveButton')).toBe(false)
    expect(apis.deleteById.sdJwt.mock.calls).toEqual([[employeeCard.id]])

    await confirmRemoval(tree)

    await expectNowAndLater(() => {
      expect(apis.deleteById.sdJwt.mock.calls).toEqual([[employeeCard.id], [employeeCard.id]])
      expect(apis.deleteById.w3c).not.toHaveBeenCalled()
      expect(apis.deleteById.w3cV2).not.toHaveBeenCalled()
      expect(apis.deleteById.mdoc).not.toHaveBeenCalled()
      expectInRegistry(employeeCard.id, false)
      expectInRegistry('unrelated', true)
      expect(moves.pop.mock.calls).toEqual([[]])
      expectNoMovesBut(moves.pop)
      expect(raised.errors).toHaveLength(1)
    })
  })

  test('emits a `BifoldError` from the removal unchanged', async () => {
    const thrown = new BifoldError('a title', 'a description', 'a message', 9999)
    apis.deleteById.sdJwt.mockRejectedValue(thrown)
    const tree = await renderEmployeeCard()

    await confirmRemoval(tree)

    await expectNowAndLater(() => expect(raised.errors).toHaveLength(1))
    expect(raised.errors[0]).toBe(thrown)
  })
})
