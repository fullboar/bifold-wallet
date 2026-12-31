import type { Config } from '@jest/types'

import packageJson from './package.json'

const config: Config.InitialOptions = {
  testTimeout: 120000,
  preset: 'ts-jest',
  testEnvironment: 'node',
  coveragePathIgnorePatterns: ['/build/', '/node_modules/', '/__tests__/', 'tests'],
  coverageDirectory: '<rootDir>/coverage/',
  verbose: true,
  testMatch: ['**/?(*.)+(spec|test).[tj]s?(x)'],
  transform: {
    '^.+\\.tsx?$': [
      'ts-jest',
      {
        isolatedModules: true,
      },
    ],
    // Credo ships ESM only.
    '^.+\\.m?js$': [
      'ts-jest',
      {
        isolatedModules: true,
        diagnostics: false,
        tsconfig: { allowJs: true, module: 'commonjs', target: 'ES2022', esModuleInterop: true },
      },
    ],
  },
  transformIgnorePatterns: [
    '/node_modules/(?!(@credo-ts|@scure|@noble|@stablelib|@owf|@digitalcredentials|@verifiables|dcql|uuid|query-string|decode-uri-component|filter-obj|split-on-first)/)',
  ],
  moduleNameMapper: {
    // Exports only an `import` condition, which Jest's resolver does not follow.
    '^@verifiables/request-converter$': '<rootDir>/../../node_modules/@verifiables/request-converter/dist/index.js',
  },
  displayName: packageJson.name,
}

export default config
