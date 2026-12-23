import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { CONSOLE_EXCEPTIONS } from './failure-report-registry';
import { listSourceFiles, stripComments } from './source-scan';

const CONSOLE_CALL = /\bconsole\s*\.\s*(?:error|warn)\b/g;

function consoleCalls(source: string): number {
  return stripComments(source).match(CONSOLE_CALL)?.length ?? 0;
}

/** Scripts run at a terminal, where the console is the output. */
const productionFiles = listSourceFiles({
  roots: ['src', 'convex'],
  extensions: ['.ts', '.tsx'],
  skipDirectories: ['__tests__', '_generated', 'scripts'],
  skipSuffixes: ['.test.ts', '.test.tsx', '.setup.ts', '.d.ts'],
});

test('every handled failure goes through reportFailure, so a new feature cannot log one without storing it', () => {
  const found = Object.fromEntries(
    productionFiles.flatMap((file) => {
      const calls = consoleCalls(readFileSync(file, 'utf8'));
      return calls > 0 ? [[file, calls]] : [];
    }),
  );
  const allowed = Object.fromEntries(Object.entries(CONSOLE_EXCEPTIONS).map(([file, { calls }]) => [file, calls]));
  expect(found).toEqual(allowed);
});

test('every exception says why its message is not a stored failure', () => {
  for (const [file, { justification }] of Object.entries(CONSOLE_EXCEPTIONS)) {
    expect(justification.length, file).toBeGreaterThan(40);
  }
});

test('the scan sees direct, spaced and passed-on console calls, and skips comments', () => {
  expect(consoleCalls("console.error('x');\nconsole . warn(1);\npromise.catch(console.error);")).toBe(3);
  expect(consoleCalls("// console.error('x')\n/* console.warn('y') */\nconsole.info('z');")).toBe(0);
});
