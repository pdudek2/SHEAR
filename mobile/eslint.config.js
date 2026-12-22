const js = require('@eslint/js')
const globals = require('globals')
const tseslint = require('typescript-eslint')
const reactHooks = require('eslint-plugin-react-hooks')
const { defineConfig, globalIgnores } = require('eslint/config')

module.exports = defineConfig([
  globalIgnores(['android', 'ios', '.expo', 'node_modules']),
  {
    files: ['**/*.{ts,tsx}'],
    extends: [js.configs.recommended, tseslint.configs.recommended],
    plugins: { 'react-hooks': reactHooks },
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',
      'no-restricted-syntax': ['error', {
        selector: 'JSXAttribute[name.name="selectTextOnFocus"]',
        message: 'Use SelectOnFocusInput. Android can reselect typed characters on the next layout.',
      }],
    },
    languageOptions: {
      globals: {
        ...globals.node,
      },
    },
  },
])
