import { useAgent } from '@bifold/react-hooks'
import { useNavigation } from '@react-navigation/native'
import { render, RenderAPI } from '@testing-library/react-native'
import startCase from 'lodash.startcase'
import React from 'react'

import { hiddenFieldValue } from '../../src/constants'
import OpenIDProofPresentation from '../../src/modules/openid/screens/OpenIDProofPresentation'
import { testIdWithKey } from '../../src/utils/testable'
import { BasicAppContext } from '../helpers/app'
import { addOpenIdApis } from '../helpers/openid'
import { collectErrors, expectNowAndLater, navigationDoubles, press, settle } from '../helpers/screen'
import { residentCard, residentCredential } from './fixtures/openid-credentials'
import { dcqlPayload, residentDcqlRequest, residentItem } from './fixtures/openid-proof-requests'

const texts = (tree: RenderAPI, key: 'AttributeName' | 'AttributeValue') =>
  tree.getAllByTestId(testIdWithKey(key)).map((element) => element.props.children)

describe('OpenIDProofPresentation: the listed details', () => {
  let doubles: ReturnType<typeof navigationDoubles>
  let apis: ReturnType<typeof addOpenIdApis>
  let raised: ReturnType<typeof collectErrors>

  beforeEach(() => {
    jest.clearAllMocks()
    jest.useFakeTimers()
    doubles = navigationDoubles(useNavigation())
    apis = addOpenIdApis(useAgent(), [residentCard])
    raised = collectErrors()
  })

  afterEach(() => {
    doubles.expectWentNowhere()
    expect(raised.errors).toEqual([])
    doubles.restore()
    apis.remove()
    raised.stop()
    jest.useRealTimers()
  })

  test('lists the details of each credential that will be shared', async () => {
    const tree = render(
      <BasicAppContext>
        <OpenIDProofPresentation
          navigation={doubles.navigation as never}
          route={{ params: { credential: residentDcqlRequest() } } as never}
        />
      </BasicAppContext>
    )
    await settle()

    const listed = texts(tree, 'AttributeName')
    expect(listed).toEqual(['Given Name', 'Family Name', 'Birth Date'])
    expect(texts(tree, 'AttributeValue')).toEqual([hiddenFieldValue, hiddenFieldValue, hiddenFieldValue])
    expect(tree.queryByText(/Ada|Lovelace|1990/)).toBeNull()
    expect(apis.acceptPresentation).not.toHaveBeenCalled()

    await press(tree, 'AcceptCredentialOffer')

    await expectNowAndLater(() => {
      expect(apis.acceptPresentation.mock.calls).toStrictEqual([[dcqlPayload({ resident: residentItem() })]])
    })
    const [[sent]] = apis.acceptPresentation.mock.calls as unknown as [
      [{ dcql: { credentials: { resident: [{ disclosedPayload: typeof residentCredential }] } } }],
    ]
    const shared = Object.keys(sent.dcql.credentials.resident[0].disclosedPayload.credentialSubject)
    expect(listed).toEqual(shared.map((detail) => startCase(detail)))
  })
})
