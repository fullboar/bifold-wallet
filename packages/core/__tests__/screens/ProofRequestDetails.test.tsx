import { useAgent } from '@bifold/react-hooks'
import { BrandingOverlayType } from '@bifold/oca/build/legacy'
import mockRNCNetInfo from '@react-native-community/netinfo/jest/netinfo-mock'
import { act, fireEvent, render, renderHook } from '@testing-library/react-native'
import React, { PropsWithChildren } from 'react'

import { useNavigation as testUseNavigation } from '../../__mocks__/@react-navigation/native'
import ProofRequestDetails from '../../src/screens/ProofRequestDetails'
import { ContainerProvider, MainContainer, TOKENS, testIdWithKey } from '../../src'
import { ProofRequestType } from '@bifold/verifier'
import { useTemplates, useTemplate } from '../../src/hooks/proof-request-templates'
import axios from 'axios'
import { applyTemplateMarkers, useRemoteProofBundleResolver } from '../../src/utils/proofBundle'
import { BasicAppContext } from '../helpers/app'
import { container } from 'tsyringe'
import { readFile } from 'react-native-fs'

const templates = [
  {
    id: 'Aries:5:StudentFullName:0.0.1:indy_G',
    name: 'Student full name',
    description: 'Verify the full name of a student',
    version: '0.0.1',
    payload: {
      type: ProofRequestType.AnonCreds,
      data: [
        {
          schema: 'XUxBrVSALWHLeycAUhrNr9:3:CL:26293:Student Card',
          requestedAttributes: [
            {
              names: ['student_first_name', 'student_last_name'],
              restrictions: [{ cred_def_id: 'XUxBrVSALWHLeycAUhrNr9:3:CL:26293:student_card' }],
              devRestrictions: [{ schema_name: 'student_card' }],
              non_revoked: { to: '@{now}' },
            },
          ],
          requestedPredicates: [
            {
              name: 'expiry_date',
              predicateType: '>=',
              predicateValue: '@{currentDate(0)}',
              restrictions: [{ cred_def_id: 'XUxBrVSALWHLeycAUhrNr9:3:CL:26293:student_card' }],
              devRestrictions: [{ schema_name: 'student_card' }],
            },
          ],
        },
      ],
    },
  },
]

const getMock = jest.fn().mockImplementation((url) => {
  const fileName = url.split('/').pop()
  switch (fileName) {
    case 'proof-templates.json':
      return Promise.resolve({
        status: 200,
        data: templates,
        headers: { etag: 'abc123' },
      })
    default:
      return Promise.reject(new Error('Not Found'))
  }
})

jest.mock('react-native-permissions', () => require('react-native-permissions/mock'))
jest.mock('@react-native-community/netinfo', () => mockRNCNetInfo)
jest.mock('react-native-device-info', () => () => jest.fn())
jest.mock('../../src/hooks/proof-request-templates', () => ({
  useTemplates: jest.fn(),
  useTemplate: jest.fn(),
}))
jest.mock('react-native-fs', () => ({
  exists: jest.fn().mockResolvedValue(true),
  mkdir: jest.fn().mockResolvedValue(true),
  readFile: jest.fn(),
  writeFile: jest.fn().mockResolvedValue(true),
  unlink: jest.fn().mockResolvedValue(true),
}))
jest.mock('axios', () => ({
  create: jest.fn().mockReturnValue({
    get: jest.fn(),
  }),
}))

jest.useFakeTimers({ legacyFakeTimers: true })
jest.spyOn(global, 'setTimeout')

// @ts-expect-error some weird type
readFile.mockResolvedValue(JSON.stringify(templates))
// @ts-expect-error useTemplates will be replaced with a mock which does have this method
useTemplates.mockImplementation(() => templates)
// @ts-expect-error useTemplate will be replaced with a mock which does have this method
useTemplate.mockImplementation(() => templates[0])
const templateId = templates[0].id
const connectionId = 'test'
const navigation = testUseNavigation()

describe('ProofRequestDetails Screen', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    // @ts-expect-error some weird type
    axios.create().get.mockImplementation(getMock)
  })

  const renderView = (params: { templateId: string; connectionId?: string }) => {
    return render(
      <BasicAppContext>
        <ProofRequestDetails navigation={navigation as any} route={{ params: params } as any} />
      </BasicAppContext>
    )
  }

  test('Proof bundle resolver works correctly', async () => {
    const context = new MainContainer(container.createChildContainer()).init()
    // const context = useMemo(() => new MainContainer(container.createChildContainer()).init(), [])

    const wrapper = ({ children }: PropsWithChildren) => (
      <ContainerProvider value={context}>{children}</ContainerProvider>
    )
    const { result } = renderHook(() => useRemoteProofBundleResolver('http://localhost:3000'), { wrapper })
    const bundle = await result.current.resolve(true)

    expect((bundle?.[0].payload.data[0] as any).requestedAttributes[0].restrictions).toHaveLength(2)
  })

  test('Template is parsed correctly', async () => {
    const template = templates[0]
    const parsedTemplate = applyTemplateMarkers(template)
    expect(parsedTemplate.payload.data[0].requestedAttributes[0].non_revoked.to).not.toBe('@{now}')
    expect(parsedTemplate.payload.data[0].requestedPredicates[0].predicateValue.to).not.toBe('@{currentDate(0)}')
  })

  test('Renders correctly', async () => {
    const tree = renderView({ templateId })
    await act(async () => {})
    expect(tree).toMatchSnapshot()
  })

  test('Schema and attributes are human readable', async () => {
    const tree = renderView({ templateId })

    const schema = await tree.findByText('Student full name', { exact: false })
    const credential = await tree.findAllByText('Student', { exact: false })
    const givenNames = await tree.findByText('First Name', { exact: false })
    const familyName = await tree.findByText('Last Name', { exact: false })

    expect(schema).not.toBe(null)
    expect(credential).toHaveLength(3)
    expect(givenNames).not.toBe(null)
    expect(familyName).not.toBe(null)
  })

  test('Renders correctly when not pass connection id and pressing on a use proof request takes the user to a proof requesting screen', async () => {
    const tree = renderView({ templateId })

    await act(async () => {
      const useButton = tree.getByTestId(testIdWithKey('UseProofRequest'))

      fireEvent(useButton, 'press')

      expect(navigation.navigate).toBeCalledWith('Proof Requesting', {
        templateId,
        predicateValues: {},
      })
    })
  })

  test('Renders correctly when pass connection id and pressing on a send proof request takes the user to a chat', async () => {
    const tree = renderView({ templateId, connectionId })

    await act(async () => {
      const useButton = tree.getByTestId(testIdWithKey('SendThisProofRequest'))

      fireEvent(useButton, 'press')

      expect(navigation.navigate).toBeCalledWith('Chat', {
        connectionId,
      })
    })
  })
})

describe('ProofRequestDetails Screen with editable conditions', () => {
  const schema = 'XUxBrVSALWHLeycAUhrNr9:3:CL:26293:Student Card'
  const templateOf = (data: object[]) => ({
    id: 'editable-conditions',
    name: 'Editable conditions',
    description: 'Verify age and score',
    version: '0.0.1',
    payload: { type: ProofRequestType.AnonCreds, data },
  })
  const editableTemplate = (requestedPredicates: object[]) => templateOf([{ schema, requestedPredicates }])
  const editable = (name: string, label: string, predicateValue: number) => ({
    name,
    label,
    predicateType: '>=',
    predicateValue,
    parameterizable: true,
  })
  const age = editable('age', 'Age', 18)
  const score = editable('score', 'Score', 50)
  const level = { name: 'level', label: 'Level', predicateType: '>=', predicateValue: 7 }
  const template = editableTemplate([age, score, level])
  const alertTitle = 'Verifier.InvalidPredicateValueTitle'
  const requestProof = (useAgent as jest.Mock)().agent.modules.didcomm.proofs.requestProof as jest.Mock

  // The shared react-i18next mock drops the options, and the alert names its box through them.
  const t = jest.fn((...args: [key: string, options?: object]) => args[0])
  const i18n = { language: 'en', t }
  let translation: jest.SpyInstance

  beforeAll(() => {
    translation = jest.spyOn(require('react-i18next'), 'useTranslation').mockImplementation(() => ({ t, i18n }))
  })

  afterAll(() => {
    translation.mockRestore()
  })

  beforeEach(() => {
    jest.clearAllMocks()
    useTemplateReturns(template)
  })

  const useTemplateReturns = (next: object | undefined) => {
    // @ts-expect-error useTemplate is a mock here, which does have this method
    useTemplate.mockImplementation(() => next)
  }

  const screen = (connectionId?: string) => (
    <ProofRequestDetails
      navigation={navigation as any}
      route={{ params: { templateId: template.id, connectionId } } as any}
    />
  )

  const settle = async () => {
    for (let i = 0; i < 5; i++) {
      await act(async () => {})
    }
  }

  const open = async (connectionId?: string) => {
    const tree = render(<BasicAppContext>{screen(connectionId)}</BasicAppContext>)
    await settle()
    return tree
  }

  type Tree = Awaited<ReturnType<typeof open>>

  const inputs = (tree: Tree) => tree.getAllByTestId(testIdWithKey('PredicateInput'))

  const type = async (tree: Tree, index: number, text: string) => {
    fireEvent.changeText(inputs(tree)[index], text)
    await settle()
  }

  const leave = async (tree: Tree, index: number) => {
    fireEvent(inputs(tree)[index], 'blur')
    await settle()
  }

  const enter = async (tree: Tree, index: number, text: string) => {
    await type(tree, index, text)
    await leave(tree, index)
  }

  const dismiss = async (tree: Tree) => {
    fireEvent(tree.getByText('Global.Okay'), 'press')
    await settle()
    expect(tree.queryByText(alertTitle)).toBeNull()
  }

  // One act, so that the box is left before it has rendered what was just typed.
  const typeAndLeaveAtOnce = async (tree: Tree, index: number, text: string) => {
    await act(async () => {
      fireEvent.changeText(inputs(tree)[index], text)
      fireEvent(inputs(tree)[index], 'blur')
    })
    await settle()
  }

  const press = async (tree: Tree, button: 'SendThisProofRequest' | 'UseProofRequest') => {
    fireEvent(tree.getByTestId(testIdWithKey(button)), 'press')
    await settle()
  }

  const send = (tree: Tree) => press(tree, 'SendThisProofRequest')

  const sentValues = () => {
    expect(requestProof).toHaveBeenCalledTimes(1)
    expect(requestProof.mock.calls[0][0].connectionId).toBe(connectionId)
    const predicates = requestProof.mock.calls[0][0].proofFormats.anoncreds.requested_predicates
    return Object.fromEntries(Object.values(predicates).map((p: any) => [p.name, p.p_value]))
  }

  const expectAlert = (tree: Tree, label: string) => {
    expect(tree.queryByText(alertTitle)).not.toBeNull()
    const titles = t.mock.calls.filter(([key]) => key === alertTitle)
    expect(titles[titles.length - 1][1]).toEqual({ predicate: label })
  }

  const expectNothingSent = () => {
    expect(requestProof).not.toHaveBeenCalled()
    expect(navigation.navigate).not.toHaveBeenCalled()
  }

  const expectHandedToQrScreen = (predicateValues: object) => {
    expect(navigation.navigate).toHaveBeenCalledTimes(1)
    expect(navigation.navigate).toHaveBeenCalledWith('Proof Requesting', {
      templateId: template.id,
      predicateValues,
    })
  }

  test('A typed 0 is sent to the contact as 0', async () => {
    const tree = await open(connectionId)
    await enter(tree, 0, '0')
    await send(tree)

    expect(sentValues()).toEqual({ age: 0, score: 50, level: 7 })
  })

  test('A typed 0 is handed to the QR screen as 0', async () => {
    const tree = await open()
    await enter(tree, 0, '0')
    await press(tree, 'UseProofRequest')

    expectHandedToQrScreen({ [schema]: { age: 0 } })
  })

  test('The defaults are sent when nothing was typed', async () => {
    const tree = await open(connectionId)
    await send(tree)

    expect(sentValues()).toEqual({ age: 18, score: 50, level: 7 })
  })

  test('A condition that is not editable has no input and keeps its default', async () => {
    const tree = await open(connectionId)
    expect(inputs(tree)).toHaveLength(2)

    await enter(tree, 0, '21')
    await enter(tree, 1, '60')
    await send(tree)

    expect(sentValues()).toEqual({ age: 21, score: 60, level: 7 })
  })

  test.each([
    ['empty', ''],
    ['spaces', '   '],
    ['letters', 'abc'],
    ['digits then letters', '12abc'],
    ['a negative number', '-5'],
    ['a decimal', '1.5'],
  ])('A box left holding %s is refused and nothing is sent', async (_description, text) => {
    const tree = await open(connectionId)
    await enter(tree, 0, '21')
    await enter(tree, 0, text)
    expectAlert(tree, 'Age')

    await dismiss(tree)
    await send(tree)

    expectAlert(tree, 'Age')
    expectNothingSent()
  })

  test('An invalid box still blocks sending after another box is edited', async () => {
    const tree = await open(connectionId)
    await enter(tree, 0, 'abc')
    await dismiss(tree)
    await enter(tree, 1, '60')
    await send(tree)

    expectAlert(tree, 'Age')
    expectNothingSent()
  })

  test('A value typed without leaving the box is sent', async () => {
    const tree = await open(connectionId)
    await type(tree, 0, '21')
    await send(tree)

    expect(sentValues()).toEqual({ age: 21, score: 50, level: 7 })
  })

  test('A box emptied without leaving it blocks sending', async () => {
    const tree = await open(connectionId)
    await type(tree, 0, '')
    await send(tree)

    expectAlert(tree, 'Age')
    expectNothingSent()
  })

  test.each([
    ['2147483648', '2147483648'],
    ['a number that cannot be parsed exactly', '9007199254740993'],
    ['a 400 digit number', '9'.repeat(400)],
  ])('Refuses %s, then sends the corrected number', async (_description, text) => {
    const tree = await open(connectionId)
    await enter(tree, 0, text)
    expectAlert(tree, 'Age')

    await dismiss(tree)
    await send(tree)
    expectAlert(tree, 'Age')
    expectNothingSent()

    await dismiss(tree)
    await enter(tree, 0, '2147483647')
    await send(tree)

    expect(sentValues()).toEqual({ age: 2147483647, score: 50, level: 7 })
  })

  test.each([
    ['2147483647', 2147483647],
    ['0002147483647', 2147483647],
    ['007', 7],
    ['00', 0],
  ])('Sends %s as %d', async (text, value) => {
    const tree = await open(connectionId)
    await enter(tree, 0, text)
    await send(tree)

    expect(sentValues()).toEqual({ age: value, score: 50, level: 7 })
  })

  test('An emptied box that is typed in again sends the new value', async () => {
    const tree = await open(connectionId)
    await enter(tree, 0, '')
    await dismiss(tree)
    await enter(tree, 0, '21')
    await send(tree)

    expect(sentValues()).toEqual({ age: 21, score: 50, level: 7 })
  })

  test.each([
    ['the contact', connectionId, 'SendThisProofRequest' as const],
    ['the QR screen', undefined, 'UseProofRequest' as const],
  ])('Text typed over a good value is not replaced by it on the way to %s', async (_route, to, button) => {
    const tree = await open(to)
    await enter(tree, 0, '21')
    await enter(tree, 0, 'abc')
    await dismiss(tree)
    await enter(tree, 1, '60')
    await press(tree, button)

    expectAlert(tree, 'Age')
    expectNothingSent()

    await dismiss(tree)
    await enter(tree, 0, '30')
    await press(tree, button)

    if (to) {
      expect(sentValues()).toEqual({ age: 30, score: 60, level: 7 })
    } else {
      expectHandedToQrScreen({ [schema]: { age: 30, score: 60 } })
    }
  })

  test('A value typed without leaving the box is handed to the QR screen', async () => {
    const tree = await open()
    await type(tree, 0, '21')
    await press(tree, 'UseProofRequest')

    expectHandedToQrScreen({ [schema]: { age: 21 } })
  })

  test.each(['before the press', 'after the press', 'never'])(
    'The typed value is sent once when the box loses focus %s',
    async (when) => {
      const tree = await open(connectionId)
      await type(tree, 0, '21')
      if (when === 'before the press') {
        await leave(tree, 0)
      }
      fireEvent(tree.getByTestId(testIdWithKey('SendThisProofRequest')), 'press')
      if (when === 'after the press') {
        fireEvent(inputs(tree)[0], 'blur')
      }
      await settle()

      expect(sentValues()).toEqual({ age: 21, score: 50, level: 7 })
    }
  )

  test('Tapping in and out of a date condition does not change the date that is sent', async () => {
    const dateTemplate = editableTemplate([
      { name: 'expiry_date', predicateType: '>=', predicateValue: 20240101, parameterizable: true },
    ])
    useTemplateReturns(dateTemplate)
    const dateContext = new MainContainer(container.createChildContainer()).init()
    dateContext.container.registerInstance(TOKENS.UTIL_OCA_RESOLVER, {
      resolve: jest.fn().mockResolvedValue(undefined),
      presentationFields: jest.fn(({ attributes }) => Promise.resolve(attributes)),
      getBrandingOverlayType: () => BrandingOverlayType.Branding10,
      resolveAllBundles: jest.fn().mockResolvedValue({
        bundle: { captureBase: { attributes: { expiry_date: 'DateTime' } }, attributes: [] },
      }),
    })
    const tree = render(
      <BasicAppContext>
        <ContainerProvider value={dateContext}>{screen(connectionId)}</ContainerProvider>
      </BasicAppContext>
    )
    await settle()

    await leave(tree, 0)
    await send(tree)

    expect(sentValues()).toEqual({ expiry_date: 20240101 })
  })

  test('Opening the screen again starts from the default', async () => {
    const view = (isOpen: boolean) => <BasicAppContext>{isOpen && screen(connectionId)}</BasicAppContext>
    const tree = render(view(true))
    await settle()
    await enter(tree, 0, '21')

    tree.rerender(view(false))
    tree.rerender(view(true))
    await settle()

    expect(inputs(tree)[0].props.children).toBe('18')
    await send(tree)
    expect(sentValues()).toEqual({ age: 18, score: 50, level: 7 })
  })

  test('The typed value stays in its box when the card is laid out again', async () => {
    const tree = await open(connectionId)
    await enter(tree, 0, '21')

    let card: any = tree.getByTestId(testIdWithKey('CredentialCard'))
    while (!card.props.onLayout) {
      card = card.parent
    }
    fireEvent(card, 'layout', { nativeEvent: { layout: { width: 300, height: 432 } } })
    await settle()

    expect(inputs(tree)[0].props.children).toBe('21')
    await send(tree)
    expect(sentValues()).toEqual({ age: 21, score: 50, level: 7 })
  })

  test('A box emptied and left in one go is warned about', async () => {
    const tree = await open(connectionId)
    await typeAndLeaveAtOnce(tree, 0, '')

    expectAlert(tree, 'Age')
  })

  test('A box corrected and left in one go is not warned about', async () => {
    const tree = await open(connectionId)
    await enter(tree, 0, 'abc')
    await dismiss(tree)
    await typeAndLeaveAtOnce(tree, 0, '21')

    expect(tree.queryByText(alertTitle)).toBeNull()
    await send(tree)
    expect(sentValues()).toEqual({ age: 21, score: 50, level: 7 })
  })

  test('The alert names the box that is bad, not the first one', async () => {
    const tree = await open(connectionId)
    await enter(tree, 0, '21')
    await enter(tree, 1, 'abc')
    expectAlert(tree, 'Score')

    await dismiss(tree)
    await send(tree)

    expectAlert(tree, 'Score')
    expectNothingSent()
  })

  test('Values typed under two schemas are both sent', async () => {
    useTemplateReturns(
      templateOf([
        { schema, requestedPredicates: [age] },
        { schema: `${schema} 2`, requestedPredicates: [age] },
      ])
    )
    const tree = await open(connectionId)
    await enter(tree, 0, '21')
    await enter(tree, 1, '60')
    await send(tree)

    expect(requestProof).toHaveBeenCalledTimes(1)
    const predicates = requestProof.mock.calls[0][0].proofFormats.anoncreds.requested_predicates
    expect(Object.values(predicates).map((p: any) => p.p_value)).toEqual([21, 60])
  })

  test('An untouched box named like an object property does not stop the request', async () => {
    useTemplateReturns(editableTemplate([age, editable('valueOf', 'Value', 18)]))
    const tree = await open(connectionId)
    await enter(tree, 0, '21')
    await leave(tree, 1)
    await send(tree)

    expect(tree.queryByText(alertTitle)).toBeNull()
    expect(sentValues()).toEqual(expect.objectContaining({ age: 21 }))
  })

  test('A box is warned about when the template arrives after the screen has opened', async () => {
    useTemplateReturns(undefined)
    const tree = await open(connectionId)
    useTemplateReturns(template)
    tree.rerender(<BasicAppContext>{screen(connectionId)}</BasicAppContext>)
    await settle()
    await enter(tree, 0, 'abc')

    expectAlert(tree, 'Age')
  })

  test('Tapping an untouched box whose default cannot be typed gives no alert', async () => {
    useTemplateReturns(editableTemplate([editable('age', 'Age', -5)]))
    const tree = await open(connectionId)
    await leave(tree, 0)

    expect(tree.queryByText(alertTitle)).toBeNull()
    await send(tree)
    expect(sentValues()).toEqual({ age: -5 })
  })

  test.each([
    [-5, '-6'],
    [1.5, '2.5'],
  ])('A default of %d typed back exactly is sent, and %s is still refused', async (predicateValue, other) => {
    useTemplateReturns(editableTemplate([editable('age', 'Age', predicateValue)]))
    const tree = await open(connectionId)
    await enter(tree, 0, other)
    expectAlert(tree, 'Age')
    await dismiss(tree)
    await send(tree)
    expectAlert(tree, 'Age')
    expectNothingSent()

    await dismiss(tree)
    await enter(tree, 0, `${predicateValue}`)
    expect(tree.queryByText(alertTitle)).toBeNull()
    await send(tree)

    expect(sentValues()).toEqual({ age: predicateValue })
  })

  test.each([
    ['is gone', editableTemplate([score, level]), ['60'], { score: 60, level: 7 }],
    [
      'can no longer be edited',
      editableTemplate([{ ...age, parameterizable: false }, score, level]),
      ['60'],
      { age: 18, score: 60, level: 7 },
    ],
    [
      'moved to another schema',
      templateOf([{ schema: `${schema} 2`, requestedPredicates: [age, score, level] }]),
      ['18', '50'],
      { age: 18, score: 50, level: 7 },
    ],
  ])(
    'After the template is replaced and an emptied condition %s, what is on screen is sent',
    async (_change, replacement, boxes, values) => {
      const tree = await open(connectionId)
      await enter(tree, 0, '')
      await dismiss(tree)
      await enter(tree, 1, '60')

      useTemplateReturns(replacement)
      tree.rerender(<BasicAppContext>{screen(connectionId)}</BasicAppContext>)
      await settle()

      expect(inputs(tree).map((input) => input.props.children)).toEqual(boxes)
      await send(tree)
      expect(tree.queryByText(alertTitle)).toBeNull()
      expect(sentValues()).toEqual(values)
    }
  )
})
