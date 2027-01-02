import { SdJwtVcRecord } from '@credo-ts/core'
import { act, renderHook } from '@testing-library/react-native'
import React from 'react'

import { useServices } from '../../../container-api'
import { setOpenId4VcCredentialMetadata } from '../../../modules/openid/metadata'
import { CredentialDisplay, OpenIDCredentialType } from '../../../modules/openid/types'
import { MockLogger } from '../../../testing/MockLogger'
import { BifoldError } from '../../../types/error'
import {
  OpenIDCredentialDetailsViewModelArgs,
  useOpenIDCredentialDetailsViewModel,
} from '../useOpenIDCredentialDetailsViewModel'

jest.mock('../../../container-api', () => ({
  ...jest.requireActual('../../../container-api'),
  useServices: jest.fn(),
}))

let mockLanguage = 'en'
const translateToKey = (key: string) => key
let mockTranslate = translateToKey
jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: mockTranslate, i18n: { language: mockLanguage } }),
  initReactI18next: { type: '3rdParty', init: jest.fn() },
}))

// Gives the display an attribute that can't be turned into a field.
let mockUnbuildable = false
jest.mock('../../../modules/openid/display', () => {
  const actual = jest.requireActual('../../../modules/openid/display')

  return {
    ...actual,
    getCredentialForDisplay: (record: unknown) => {
      const display = actual.getCredentialForDisplay(record)
      const loop: Record<string, unknown> = {}
      loop.self = loop
      return mockUnbuildable ? { ...display, attributes: { ...display.attributes, loop } } : display
    },
  }
})

// The display helper takes the language from here, not from the hook.
jest.mock('../../../localization', () => ({
  ...jest.requireActual('../../../localization'),
  i18n: {
    get language() {
      return mockLanguage
    },
  },
}))

const segment = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url')

const sdJwtRecord = (id: string, compactSdJwtVc: string) =>
  new SdJwtVcRecord({ id, credentialInstances: [{ compactSdJwtVc }] })

const employeeCard = ({ issuer = { id: 'https://issuer.example', name: 'Example Issuer' } } = {}) => {
  const payload = {
    iss: 'https://issuer.example',
    vct: 'EmployeeCard',
    cnf: { kid: 'did:example:holder#key-1' },
    employee_number: 'E-1001',
  }
  const record = sdJwtRecord('employee-card', `${segment({ alg: 'EdDSA' })}.${segment(payload)}.c2ln~`)
  setOpenId4VcCredentialMetadata(record, {
    credential: {
      display: [
        { name: 'Employee Card', locale: 'en' },
        { name: 'Carte d’employé', locale: 'fr' },
      ] as CredentialDisplay[],
      credential_subject: {
        employee_number: {
          display: [
            { name: 'Employee Number', locale: 'en' },
            { name: 'Numéro d’employé', locale: 'fr' },
          ],
        },
      },
    },
    issuer: { id: issuer.id, display: [{ name: issuer.name }] },
  })

  return record
}

const undisplayable = () => sdJwtRecord('undisplayable', 'not-an-sd-jwt')

const loadError = (code: number, title = 'Error.Title1033') => ({
  operation: 'load',
  error: expect.objectContaining({
    code,
    title,
    description: title.replace('Title', 'Message'),
    message: expect.stringContaining('CredentialDetails.CredentialNotFound'),
  }),
})

const deferred = <T = void>() => {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((done, fail) => {
    resolve = done
    reject = fail
  })

  return { promise, resolve, reject }
}

const settle = () => act(async () => {})
const wait = (ms: number) => act(async () => void jest.advanceTimersByTime(ms))

describe('useOpenIDCredentialDetailsViewModel', () => {
  let record: SdJwtVcRecord
  let logger: MockLogger
  let services: {
    getCredential: jest.Mock
    removeCredential: jest.Mock
  }
  let onRemoved: jest.Mock
  let onFailed: jest.Mock

  const args = (
    overrides: Partial<OpenIDCredentialDetailsViewModelArgs> = {}
  ): OpenIDCredentialDetailsViewModelArgs => ({
    credentialId: record.id,
    type: OpenIDCredentialType.SdJwtVc,
    services,
    onRemoved,
    onFailed,
    ...overrides,
  })

  // New identities for everything a caller may rebuild on a render.
  const rebuiltArgs = () => {
    mockTranslate = (key: string) => key

    return args({
      services: {
        getCredential: (...params) => services.getCredential(...params),
        removeCredential: (...params) => services.removeCredential(...params),
      },
      onRemoved: (result) => onRemoved(result),
      onFailed: (failure) => onFailed(failure),
    })
  }

  const renderViewModel = (options: { wrapper?: React.ComponentType<React.PropsWithChildren> } = {}) =>
    renderHook((props: OpenIDCredentialDetailsViewModelArgs) => useOpenIDCredentialDetailsViewModel(props), {
      initialProps: args(),
      ...options,
    })

  type Rendered = ReturnType<typeof renderViewModel>

  const renderSettled = async () => {
    const hook = renderViewModel()
    await settle()
    return hook
  }

  const toggle = ({ result }: Rendered) => act(async () => result.current.handleToggleRemoveConfirmation())

  // Not awaited: it settles only once the removal has.
  const confirm = async ({ result }: Rendered) => {
    let removal!: Promise<void>
    await act(async () => {
      removal = result.current.handleConfirmRemove()
    })
    return { removal }
  }

  const confirmRemoval = async (hook: Rendered) => {
    await toggle(hook)
    const confirmed = await confirm(hook)
    await wait(500)
    return confirmed
  }

  const expectNothingRemovedOrReported = () => {
    expect(services.removeCredential).not.toHaveBeenCalled()
    expect(onRemoved).not.toHaveBeenCalled()
    expect(onFailed).not.toHaveBeenCalled()
  }

  beforeEach(() => {
    jest.clearAllMocks()
    jest.useFakeTimers()
    mockLanguage = 'en'
    mockTranslate = translateToKey
    mockUnbuildable = false
    record = employeeCard()
    logger = new MockLogger()
    jest.mocked(useServices).mockReturnValue([logger] as never)
    services = {
      getCredential: jest.fn(async () => record),
      removeCredential: jest.fn(async () => undefined),
    }
    onRemoved = jest.fn()
    onFailed = jest.fn()
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  test('reports the removal only once it has resolved', async () => {
    const removal = deferred()
    services.removeCredential.mockReturnValue(removal.promise)
    const hook = await renderSettled()

    await toggle(hook)
    await confirm(hook)
    expect(onRemoved).not.toHaveBeenCalled()
    await wait(499)
    expect(onRemoved).not.toHaveBeenCalled()
    await wait(1)
    expect(services.removeCredential.mock.calls).toEqual([[record]])
    expect(onRemoved).not.toHaveBeenCalled()

    await act(async () => removal.resolve())

    expect(onRemoved.mock.calls).toEqual([[{ credentialId: record.id }]])
    expect(onFailed).not.toHaveBeenCalled()
  })

  test('starts the removal half a second after it is confirmed, with the confirmation closed', async () => {
    const hook = await renderSettled()

    await toggle(hook)
    expect(hook.result.current.isRemoveConfirmationVisible).toBe(true)
    await confirm(hook)
    expect(hook.result.current.isRemoveConfirmationVisible).toBe(false)
    await wait(499)
    expect(services.removeCredential).not.toHaveBeenCalled()
    await wait(1)

    expect(services.removeCredential.mock.calls).toEqual([[record]])
  })

  class Anonymous extends Error {}
  // The test transform names every class, so the name is taken away by hand.
  Object.defineProperty(Anonymous, 'name', { value: '' })

  test.each([
    ['an Error subclass', new TypeError('marker-text'), 'TypeError'],
    ['a string', 'marker-text', 'string'],
    ['an error of an anonymous class', new Anonymous('marker-text'), 'Error'],
  ])('reports a removal that rejects with %s once, as 1032, and never as removed', async (_, thrown, message) => {
    services.removeCredential.mockRejectedValue(thrown)
    const hook = await renderSettled()

    await confirmRemoval(hook)

    expect(onFailed.mock.calls).toEqual([
      [
        {
          operation: 'remove',
          error: expect.objectContaining({
            code: 1032,
            title: 'Error.Title1032',
            description: 'Error.Message1032',
            message,
          }),
        },
      ],
    ])
    const [[{ error }]] = onFailed.mock.calls
    expect(error).toBeInstanceOf(BifoldError)
    expect(JSON.stringify(error, Object.getOwnPropertyNames(error))).not.toContain('marker-text')
    expect(onRemoved).not.toHaveBeenCalled()
  })

  test('reports a BifoldError from the removal as it is', async () => {
    const thrown = new BifoldError('a title', 'a description', 'a message', 9999)
    services.removeCredential.mockRejectedValue(thrown)
    const hook = await renderSettled()

    await confirmRemoval(hook)

    expect(onFailed.mock.calls).toEqual([[{ operation: 'remove', error: thrown }]])
    expect(onFailed.mock.calls[0][0].error).toBe(thrown)
  })

  test('does not report a finished removal as failed when onRemoved throws', async () => {
    onRemoved.mockImplementation(() => {
      throw new Error('the app failed')
    })
    const hook = await renderSettled()

    await toggle(hook)
    const { removal } = await confirm(hook)
    const thrown = removal.catch((error: Error) => error.message)
    await wait(500)

    await expect(thrown).resolves.toBe('the app failed')
    expect(onRemoved).toHaveBeenCalledTimes(1)
    expect(onFailed).not.toHaveBeenCalled()
  })

  test('removes once: Remove and a second confirm do nothing while it waits, runs and after it', async () => {
    const removal = deferred()
    services.removeCredential.mockReturnValue(removal.promise)
    const hook = await renderSettled()
    await toggle(hook)
    const { handleConfirmRemove } = hook.result.current
    await confirm(hook)

    const pressAgain = async () => {
      await toggle(hook)
      expect(hook.result.current.isRemoveConfirmationVisible).toBe(false)
      await act(async () => void handleConfirmRemove())
      await confirm(hook)
      await wait(500)
    }

    await pressAgain()
    await pressAgain()
    await act(async () => removal.resolve())
    await pressAgain()

    expect(services.removeCredential).toHaveBeenCalledTimes(1)
    expect(onRemoved).toHaveBeenCalledTimes(1)
    expect(onFailed).not.toHaveBeenCalled()
  })

  test('runs the removal again after it rejects, also after a Cancel and a second rejection', async () => {
    const second = deferred()
    services.removeCredential.mockRejectedValueOnce(new Error('delete failed')).mockReturnValueOnce(second.promise)
    const hook = await renderSettled()

    await confirmRemoval(hook)
    await toggle(hook)
    await toggle(hook)
    await confirmRemoval(hook)
    await toggle(hook)
    expect(hook.result.current.isRemoveConfirmationVisible).toBe(false)
    await confirm(hook)
    await wait(500)
    expect(services.removeCredential).toHaveBeenCalledTimes(2)
    await act(async () => second.reject(new Error('delete failed')))
    await confirmRemoval(hook)

    expect(services.removeCredential.mock.calls).toEqual([[record], [record], [record]])
    const failure = { operation: 'remove', error: expect.objectContaining({ code: 1032 }) }
    expect(onFailed.mock.calls).toEqual([[failure], [failure]])
    expect(onRemoved.mock.calls).toEqual([[{ credentialId: record.id }]])

    await toggle(hook)
    expect(hook.result.current.isRemoveConfirmationVisible).toBe(false)
  })

  test('lets Remove work again when `onFailed` throws', async () => {
    services.removeCredential.mockRejectedValue(new Error('delete failed'))
    onFailed.mockImplementationOnce(() => {
      throw new Error('the app failed')
    })
    const hook = await renderSettled()

    await toggle(hook)
    const { removal } = await confirm(hook)
    const thrown = removal.catch((error: Error) => error.message)
    await wait(500)

    await expect(thrown).resolves.toBe('the app failed')
    await toggle(hook)
    expect(hook.result.current.isRemoveConfirmationVisible).toBe(true)
  })

  test('lets Remove work again from inside `onFailed`', async () => {
    services.removeCredential.mockRejectedValue(new Error('delete failed'))
    const hook = await renderSettled()
    onFailed.mockImplementation(() => hook.result.current.handleToggleRemoveConfirmation())

    await confirmRemoval(hook)

    expect(onFailed).toHaveBeenCalledTimes(1)
    expect(hook.result.current.isRemoveConfirmationVisible).toBe(true)
  })

  test('does nothing on a confirm while the confirmation was never opened', async () => {
    const hook = await renderSettled()

    await confirm(hook)
    await wait(500)

    expectNothingRemovedOrReported()
  })

  test('does nothing on a confirm after Cancel, also from the button that has closed', async () => {
    const hook = await renderSettled()
    await toggle(hook)
    const { handleConfirmRemove } = hook.result.current
    await toggle(hook)
    expect(hook.result.current.isRemoveConfirmationVisible).toBe(false)

    await act(async () => void handleConfirmRemove())
    await confirm(hook)
    await wait(500)

    expectNothingRemovedOrReported()
  })

  test('does nothing on a confirm without a credential', async () => {
    services.getCredential.mockReturnValue(new Promise(() => {}))
    const hook = await renderSettled()

    await confirmRemoval(hook)

    expect(hook.result.current.isRemoveConfirmationVisible).toBe(true)
    expectNothingRemovedOrReported()
  })

  test('removes on a confirm that comes before the confirmation has been drawn', async () => {
    const hook = await renderSettled()

    await act(async () => {
      hook.result.current.handleToggleRemoveConfirmation()
      hook.result.current.handleConfirmRemove()
    })
    await wait(500)

    expect(services.removeCredential.mock.calls).toEqual([[record]])
  })

  test('uses the removal service and callback of the newest render', async () => {
    const hook = await renderSettled()
    const newer = { removeCredential: jest.fn(async () => undefined), onRemoved: jest.fn() }
    hook.rerender(
      args({ services: { ...services, removeCredential: newer.removeCredential }, onRemoved: newer.onRemoved })
    )

    await confirmRemoval(hook)

    expect(newer.removeCredential.mock.calls).toEqual([[record]])
    expect(newer.onRemoved.mock.calls).toEqual([[{ credentialId: record.id }]])
    expect(services.removeCredential).not.toHaveBeenCalled()
    expect(onRemoved).not.toHaveBeenCalled()
  })

  test('reports a failed removal with the callback and texts of the newest render', async () => {
    services.removeCredential.mockRejectedValue(new Error('delete failed'))
    const hook = await renderSettled()
    const newer = jest.fn()
    mockTranslate = (key: string) => `newer ${key}`
    hook.rerender(args({ onFailed: newer }))

    await confirmRemoval(hook)

    expect(newer.mock.calls).toEqual([
      [
        {
          operation: 'remove',
          error: expect.objectContaining({
            code: 1032,
            title: 'newer Error.Title1032',
            description: 'newer Error.Message1032',
          }),
        },
      ],
    ])
    expect(onFailed).not.toHaveBeenCalled()
  })

  test.each([
    ['the wait', 0],
    ['the removal', 500],
  ])('still reports the removal when the feature is removed during %s', async (_, elapsed) => {
    const removal = deferred()
    services.removeCredential.mockReturnValue(removal.promise)
    const hook = await renderSettled()
    await toggle(hook)
    await confirm(hook)
    await wait(elapsed)

    hook.unmount()
    await wait(500)
    await act(async () => removal.resolve())

    expect(onRemoved.mock.calls).toEqual([[{ credentialId: record.id }]])
  })

  test('reports a removal that rejects after the feature is removed, as failed and never as removed', async () => {
    const removal = deferred()
    services.removeCredential.mockReturnValue(removal.promise)
    const hook = await renderSettled()
    await confirmRemoval(hook)

    hook.unmount()
    await act(async () => removal.reject(new Error('delete failed')))

    expect(onFailed.mock.calls).toEqual([
      [{ operation: 'remove', error: expect.objectContaining({ code: 1032, message: 'Error' }) }],
    ])
    expect(onRemoved).not.toHaveBeenCalled()
  })

  test('reads a missing credential once and reports it once for a mounting', async () => {
    services.getCredential.mockRejectedValue(new Error('no record'))
    const hook = await renderSettled()

    for (let render = 0; render < 3; render++) {
      hook.rerender(rebuiltArgs())
      await settle()
    }

    expect(services.getCredential.mock.calls).toEqual([[record.id, OpenIDCredentialType.SdJwtVc]])
    expect(onFailed.mock.calls).toEqual([[loadError(1035)]])
    expect(hook.result.current.credential).toBeUndefined()
    expect(hook.result.current.issuerName).toBe('ContactDetails.AContact')

    await renderSettled()

    expect(services.getCredential).toHaveBeenCalledTimes(2)
    expect(onFailed).toHaveBeenCalledTimes(2)
  })

  test('reports a read that throws before it returns a promise', async () => {
    services.getCredential.mockImplementation(() => {
      throw new Error('no store')
    })

    await renderSettled()

    expect(onFailed.mock.calls).toEqual([[loadError(1035)]])
  })

  test('reads once when React runs its effects twice', async () => {
    services.getCredential.mockRejectedValue(new Error('no record'))

    renderViewModel({ wrapper: React.StrictMode })
    await settle()

    expect(services.getCredential).toHaveBeenCalledTimes(1)
    expect(onFailed).toHaveBeenCalledTimes(1)
  })

  test('reports a failed read with the callback and texts of the newest render', async () => {
    const read = deferred<SdJwtVcRecord>()
    services.getCredential.mockReturnValue(read.promise)
    const hook = await renderSettled()
    const newer = jest.fn()
    mockTranslate = (key: string) => `newer ${key}`
    hook.rerender(args({ onFailed: newer }))

    await act(async () => read.reject(new Error('no record')))

    expect(newer.mock.calls).toEqual([[loadError(1035, 'newer Error.Title1033')]])
    expect(onFailed).not.toHaveBeenCalled()
  })

  test('reports a credential that can’t be shown once for a mounting, also across a language change', async () => {
    record = undisplayable()
    const hook = await renderSettled()

    hook.rerender(rebuiltArgs())
    mockLanguage = 'fr'
    hook.rerender(rebuiltArgs())
    await settle()

    expect(services.getCredential).toHaveBeenCalledTimes(1)
    expect(onFailed.mock.calls).toEqual([[loadError(1034)]])
    expect(hook.result.current.credentialDisplay).toBeUndefined()

    await renderSettled()

    expect(onFailed).toHaveBeenCalledTimes(2)
  })

  test('reports a read that rejects after the feature is removed', async () => {
    const read = deferred<SdJwtVcRecord>()
    services.getCredential.mockReturnValue(read.promise)
    const hook = await renderSettled()

    hook.unmount()
    await act(async () => read.reject(new Error('no record')))

    expect(onFailed.mock.calls).toEqual([[loadError(1035)]])
  })

  test('does not check a credential that arrives after the feature is removed', async () => {
    const read = deferred<SdJwtVcRecord>()
    services.getCredential.mockReturnValue(read.promise)
    const hook = await renderSettled()

    hook.unmount()
    await act(async () => read.resolve(undisplayable()))

    expect(onFailed).not.toHaveBeenCalled()
  })

  test('builds the fields from the credential’s display, and keeps the same array', async () => {
    const hook = await renderSettled()

    const { credential, credentialDisplay, fields, issuerName } = hook.result.current
    expect(credential).toBe(record)
    expect(issuerName).toBe('Example Issuer')
    expect(credentialDisplay?.id).toBe('sd-jwt-vc-employee-card')
    expect(fields).toEqual([expect.objectContaining({ name: 'Employee Number', value: 'E-1001' })])

    hook.rerender(rebuiltArgs())
    await settle()

    // Revealed values stay revealed while the screen is open.
    expect(hook.result.current.fields).toBe(fields)
  })

  test('has the fields in the same render as the display', async () => {
    const renders: [string | undefined, string[]][] = []
    renderHook(
      (props: OpenIDCredentialDetailsViewModelArgs) => {
        const { credentialDisplay, fields } = useOpenIDCredentialDetailsViewModel(props)
        renders.push([credentialDisplay?.display.name, fields.map(({ name }) => name)])
      },
      { initialProps: args() }
    )
    await settle()

    expect(renders).toContainEqual(['Employee Card', ['Employee Number']])
    expect(renders.filter(([name, fieldNames]) => name && fieldNames.length === 0)).toEqual([])
  })

  test('names an issuer with an empty name as a contact', async () => {
    record = employeeCard({ issuer: { id: '', name: '' } })

    const hook = await renderSettled()

    expect(hook.result.current.credentialDisplay?.display.issuer.name).toBe('')
    expect(hook.result.current.issuerName).toBe('ContactDetails.AContact')
  })

  test('logs fields that can’t be built by their error’s class, once, and reports nothing', async () => {
    mockUnbuildable = true

    const hook = renderViewModel({ wrapper: React.StrictMode })
    await settle()
    hook.rerender(rebuiltArgs())
    await settle()

    expect(logger.warn.mock.calls).toEqual([
      ['Failed to build the fields of an OpenID credential', { errorName: 'TypeError' }],
    ])
    expect(onFailed).not.toHaveBeenCalled()
    expect(hook.result.current.credentialDisplay?.display.name).toBe('Employee Card')
    expect(hook.result.current.fields).toEqual([])
  })

  test('logs again when the next language fails with the same class of error', async () => {
    mockUnbuildable = true
    const hook = await renderSettled()

    mockLanguage = 'fr'
    hook.rerender(args())
    await settle()

    expect(logger.warn).toHaveBeenCalledTimes(2)
  })

  test('follows a language change without reading again', async () => {
    const hook = await renderSettled()
    expect(hook.result.current.credentialDisplay?.display.name).toBe('Employee Card')

    mockLanguage = 'fr'
    hook.rerender(args())
    await settle()

    expect(hook.result.current.credentialDisplay?.display.name).toBe('Carte d’employé')
    expect(hook.result.current.fields.map(({ name }) => name)).toEqual(['Numéro d’employé'])
    expect(services.getCredential).toHaveBeenCalledTimes(1)
  })

  test('empties the fields when they can’t be built after a language change, until they can', async () => {
    const hook = await renderSettled()
    const fieldNamesIn = async (language: string) => {
      mockLanguage = language
      hook.rerender(args())
      await settle()
      return hook.result.current.fields.map(({ name }) => name)
    }

    mockUnbuildable = true
    await expect(fieldNamesIn('fr')).resolves.toEqual([])

    mockUnbuildable = false
    await expect(fieldNamesIn('en')).resolves.toEqual(['Employee Number'])
    expect(logger.warn).toHaveBeenCalledTimes(1)

    mockUnbuildable = true
    await expect(fieldNamesIn('fr')).resolves.toEqual([])
    expect(logger.warn).toHaveBeenCalledTimes(2)
  })
})
