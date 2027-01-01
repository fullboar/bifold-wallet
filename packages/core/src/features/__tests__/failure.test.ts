import { BifoldError } from '../../types/error'
import { errorName, toBifoldError } from '../failure'

class StorageError extends Error {}

const marker = 'private-marker'

describe('errorName', () => {
  test.each([
    ['an Error', new Error(marker), 'Error'],
    ['a subclass', new StorageError(marker), 'StorageError'],
    ['a BifoldError', new BifoldError(marker, marker, marker, 1), 'BifoldError'],
    ['a string', marker, 'string'],
    ['undefined', undefined, 'undefined'],
    ['null', null, 'object'],
    ['a plain object', {}, 'object'],
    [
      'an object made to look like an error',
      { name: marker, message: marker, constructor: { name: marker } },
      'object',
    ],
  ])('names %s without its contents', (_, thrown, expected) => {
    expect(errorName(thrown)).toBe(expected)
  })
})

describe('toBifoldError', () => {
  const build = (thrown: unknown) => toBifoldError(thrown, 'title', 'description', 2000)

  test('passes a BifoldError on as it is', () => {
    const error = new BifoldError('another', 'another', 'another', 1)

    expect(build(error)).toBe(error)
  })

  test.each([
    ['an Error', new Error('no route')],
    ['a string', 'no route'],
  ])('builds one that keeps the text of %s', (_, thrown) => {
    expect(build(thrown)).toMatchObject({ title: 'title', description: 'description', message: 'no route', code: 2000 })
  })
})
