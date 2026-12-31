import { BifoldError } from '../../types/error'
import { errorName } from '../failure'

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
