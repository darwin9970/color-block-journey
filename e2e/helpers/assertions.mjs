// Zero-dependency assertion helpers built over node:assert/strict.

import nodeAssert, { AssertionError } from 'node:assert/strict';

export { AssertionError };

function formatFailure(baseMessage, userMessage) {
  return userMessage ? `${userMessage}: ${baseMessage}` : baseMessage;
}

export function assert(condition, message = 'Expected condition to be truthy') {
  nodeAssert.ok(condition, message);
}

export function equal(actual, expected, message) {
  nodeAssert.strictEqual(actual, expected, message);
}

export function deepEqual(actual, expected, message) {
  nodeAssert.deepStrictEqual(actual, expected, message);
}

export function notEqual(actual, expected, message) {
  nodeAssert.notStrictEqual(actual, expected, message);
}

export function throws(fn, expected, message) {
  if (typeof fn !== 'function') {
    throw new AssertionError({
      message: formatFailure(`Expected a function, received ${typeof fn}`, message),
      actual: typeof fn,
      expected: 'function',
      operator: 'throws',
    });
  }

  let thrown = false;
  let caught;
  let result;
  try {
    result = fn();
  } catch (err) {
    thrown = true;
    caught = err;
  }

  if (!thrown && result !== null && (typeof result === 'object' || typeof result === 'function') && typeof result.then === 'function') {
    Promise.resolve(result).catch(() => {});
    throw new AssertionError({
      message: formatFailure(
        'Function returned a Promise/thenable without throwing synchronously; use await rejects(...) for async errors',
        message,
      ),
      operator: 'throws',
    });
  }

  if (!thrown) {
    nodeAssert.throws(() => {}, expected, message);
  }

  if (expected !== undefined) {
    nodeAssert.throws(
      () => {
        throw caught;
      },
      expected,
      message,
    );
  }

  return caught;
}

export async function rejects(promiseOrFn, expected, message) {
  let caught;
  await nodeAssert.rejects(
    async () => {
      try {
        if (typeof promiseOrFn === 'function') {
          return await promiseOrFn();
        }
        return await promiseOrFn;
      } catch (err) {
        caught = err;
        throw err;
      }
    },
    expected,
    message,
  );
  return caught;
}

export function match(actual, regex, message) {
  if (typeof actual !== 'string') {
    throw new AssertionError({
      message: formatFailure(`Expected a string to match, received ${typeof actual}`, message),
      actual,
      expected: String(regex),
      operator: 'match',
    });
  }
  if (!(regex instanceof RegExp)) {
    throw new AssertionError({
      message: formatFailure(`Expected a RegExp pattern, received ${typeof regex}`, message),
      actual: regex,
      expected: 'RegExp',
      operator: 'match',
    });
  }
  nodeAssert.match(actual, regex, message);
}

export function near(actual, expected, tolerance = 1e-6, message) {
  if (typeof actual !== 'number' || !Number.isFinite(actual)) {
    throw new AssertionError({
      message: formatFailure(`Expected finite number for actual, received ${String(actual)}`, message),
      actual,
      expected,
      operator: 'near',
    });
  }
  if (typeof expected !== 'number' || !Number.isFinite(expected)) {
    throw new AssertionError({
      message: formatFailure(`Expected finite number for expected, received ${String(expected)}`, message),
      actual,
      expected,
      operator: 'near',
    });
  }
  if (typeof tolerance !== 'number' || !Number.isFinite(tolerance) || tolerance < 0) {
    throw new AssertionError({
      message: formatFailure(`Expected non-negative finite tolerance, received ${String(tolerance)}`, message),
      actual: tolerance,
      expected: '>= 0',
      operator: 'near',
    });
  }

  const delta = Math.abs(actual - expected);
  if (delta > tolerance) {
    throw new AssertionError({
      message: formatFailure(
        `Expected ${actual} to be within ${tolerance} of ${expected} (delta=${delta})`,
        message,
      ),
      actual,
      expected,
      operator: 'near',
    });
  }
}

const HEX_COLOR_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;

export function isHexColor(value, message) {
  if (typeof value !== 'string' || !HEX_COLOR_RE.test(value)) {
    throw new AssertionError({
      message: formatFailure(`Expected valid hex color (#RGB/#RGBA/#RRGGBB/#RRGGBBAA), received ${JSON.stringify(value)}`, message),
      actual: value,
      expected: '#RRGGBB',
      operator: 'isHexColor',
    });
  }
}

export function withinBudget(actualBytes, maxBytes, message) {
  if (typeof actualBytes !== 'number' || !Number.isFinite(actualBytes) || actualBytes < 0) {
    throw new AssertionError({
      message: formatFailure(`Expected non-negative finite byte count, received ${String(actualBytes)}`, message),
      actual: actualBytes,
      expected: `<= ${maxBytes}`,
      operator: 'withinBudget',
    });
  }
  if (typeof maxBytes !== 'number' || !Number.isFinite(maxBytes) || maxBytes < 0) {
    throw new AssertionError({
      message: formatFailure(`Expected non-negative finite maxBytes, received ${String(maxBytes)}`, message),
      actual: actualBytes,
      expected: maxBytes,
      operator: 'withinBudget',
    });
  }

  if (actualBytes > maxBytes) {
    const actualMb = (actualBytes / (1024 * 1024)).toFixed(2);
    const maxMb = (maxBytes / (1024 * 1024)).toFixed(2);
    throw new AssertionError({
      message: formatFailure(
        `Size ${actualBytes} bytes (${actualMb} MB) exceeds budget ${maxBytes} bytes (${maxMb} MB)`,
        message,
      ),
      actual: actualBytes,
      expected: `<= ${maxBytes}`,
      operator: 'withinBudget',
    });
  }
}

export function includesAll(collection, expectedItems, message) {
  if (
    expectedItems === null ||
    expectedItems === undefined ||
    typeof expectedItems === 'string' ||
    expectedItems instanceof String ||
    typeof expectedItems[Symbol.iterator] !== 'function'
  ) {
    throw new AssertionError({
      message: formatFailure(
        `Expected expectedItems to be an Array or non-string Iterable, received ${
          expectedItems === null ? 'null' : typeof expectedItems
        }`,
        message,
      ),
      actual: expectedItems,
      expected: 'Array or non-string Iterable',
      operator: 'includesAll',
    });
  }

  const items = Array.isArray(expectedItems) ? expectedItems : [...expectedItems];

  if (typeof collection === 'string') {
    const missing = items.filter((item) => !collection.includes(String(item)));
    if (missing.length > 0) {
      throw new AssertionError({
        message: formatFailure(`String is missing expected substrings: ${JSON.stringify(missing)}`, message),
        actual: collection,
        expected: items,
        operator: 'includesAll',
      });
    }
    return;
  }

  if (collection == null || typeof collection[Symbol.iterator] !== 'function') {
    throw new AssertionError({
      message: formatFailure(`Expected string or iterable collection, received ${String(collection)}`, message),
      actual: collection,
      expected: items,
      operator: 'includesAll',
    });
  }

  const set = collection instanceof Set ? collection : new Set(collection);
  const missing = items.filter((item) => !set.has(item));
  if (missing.length > 0) {
    throw new AssertionError({
      message: formatFailure(`Collection is missing expected items: ${JSON.stringify(missing)}`, message),
      actual: [...set],
      expected: items,
      operator: 'includesAll',
    });
  }
}
