/** The names of the services that are not the same function as before. */
export const changedServices = <T extends object>(before: T, after: T) => {
  expect(Object.keys(after).sort()).toEqual(Object.keys(before).sort())

  return (Object.keys(before) as (keyof T & string)[]).filter((name) => before[name] !== after[name]).sort()
}
