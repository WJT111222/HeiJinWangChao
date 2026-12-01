import js from '@eslint/js';
import compat from 'eslint-plugin-compat';
import tseslint from 'typescript-eslint';

const unsupportedMethods = new Set([
  'toSorted', 'toSpliced', 'toReversed', 'with', 'isWellFormed', 'toWellFormed', 'union', 'intersection', 'difference',
  'symmetricDifference', 'isSubsetOf', 'isSupersetOf', 'isDisjointFrom',
]);

const unsupportedStatics = {
  Object: new Set(['groupBy']),
  Map: new Set(['groupBy']),
  Promise: new Set(['withResolvers', 'try']),
  Array: new Set(['fromAsync']),
  RegExp: new Set(['escape']),
  URL: new Set(['canParse', 'parse']),
};

const ios16 = {
  rules: {
    syntax: {
      create(context) {
        const services = context.sourceCode.parserServices;
        const checker = services.program.getTypeChecker();
        function isReadableStream(node) {
          const type = checker.getTypeAtLocation(services.esTreeNodeToTSNodeMap.get(node));
          return type.getProperty('getReader') && type.getProperty('cancel');
        }
        return {
          ForOfStatement(node) {
            if (node.await && isReadableStream(node.right))
              context.report({ node, message: 'Use ReadableStream.getReader() on iOS 16.' });
          },
          Literal(node) {
            if (node.regex && /\(\?<(?=[=!])/.test(node.regex.pattern))
              context.report({ node, message: 'RegExp lookbehind requires iOS 16.4. Check the preceding text explicitly.' });
          },
          MemberExpression(node) {
            const method = node.computed ? (node.property.type === 'Literal' && node.property.value) : node.property.name;
            const object = node.object.type === 'Identifier' && node.object.name;
            if (object && Object.hasOwn(unsupportedStatics, object) && unsupportedStatics[object].has(method))
              context.report({ node, message: 'This static API is unavailable in iOS 16. Use an iOS 16-compatible implementation.' });
            if (method === 'values' && isReadableStream(node.object))
              context.report({ node, message: 'Use ReadableStream.getReader() on iOS 16.' });
            if (method === 'union' && node.object.type === 'Identifier' && node.object.name === 'z') return;
            if (unsupportedMethods.has(method))
              context.report({ node, message: 'This instance API is unavailable in iOS 16. Use an iOS 16-compatible implementation.' });
          },
        };
      },
    },
  },
};

export default tseslint.config(
  { ignores: ['dist/**', 'coverage/**', 'node_modules/**', 'test-results/**', 'playwright-report/**'] },
  js.configs.recommended,
  tseslint.configs.recommended,
  {
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['src/tests/**', '**/*.test.{ts,tsx}', 'src/worker.ts', 'src/worker/**'],
    languageOptions: { parserOptions: { projectService: true } },
    plugins: { compat, ios16 },
    settings: { lintAllEsApis: true, polyfills: ['AbortSignal.any', 'AbortSignal.timeout'] },
    rules: {
      'compat/compat': 'error',
      'ios16/syntax': 'error',
    },
  },
);
