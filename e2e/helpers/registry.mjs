// Requirement-driven test registry for 《色块织旅》 E2E suite (F01-F39, Tiers 1-4).

export const ALL_FEATURES = Object.freeze(
  Array.from({ length: 39 }, (_, index) => `F${String(index + 1).padStart(2, '0')}`),
);

export const FEATURE_SET = new Set(ALL_FEATURES);

export const VALID_TIERS = Object.freeze([1, 2, 3, 4]);

export const COVERAGE_THRESHOLDS = Object.freeze({
  tier1PerFeature: 5,
  tier2PerFeature: 5,
  tier3Total: 39,
  tier3Target: 45,
  tier4Total: 20,
});

const _tests = [];
const _byId = new Map();

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function normalizeTestSpec(spec, { checkGlobalDuplicates = false } = {}) {
  if (!isPlainObject(spec)) {
    throw new TypeError('defineTest(spec): spec must be a non-null plain object');
  }

  if (typeof spec.id !== 'string' || spec.id.trim().length === 0) {
    throw new TypeError('defineTest(spec): id must be a non-empty string');
  }
  const id = spec.id.trim();

  if (checkGlobalDuplicates && _byId.has(id)) {
    throw new Error(`defineTest(spec): duplicate test id "${id}"`);
  }

  if (!Number.isInteger(spec.tier) || !VALID_TIERS.includes(spec.tier)) {
    throw new TypeError(
      `defineTest("${id}"): tier must be one of ${VALID_TIERS.join(', ')}; received ${String(spec.tier)}`,
    );
  }

  if (!Array.isArray(spec.features) || spec.features.length === 0) {
    throw new TypeError(`defineTest("${id}"): features must be a non-empty array of F01..F39`);
  }

  const invalidFeatures = [];
  const normalizedFeatures = [];
  const seenFeatures = new Set();
  for (const rawFeature of spec.features) {
    if (typeof rawFeature !== 'string' || !FEATURE_SET.has(rawFeature)) {
      invalidFeatures.push(String(rawFeature));
      continue;
    }
    if (!seenFeatures.has(rawFeature)) {
      seenFeatures.add(rawFeature);
      normalizedFeatures.push(rawFeature);
    }
  }
  if (invalidFeatures.length > 0) {
    throw new TypeError(
      `defineTest("${id}"): invalid feature IDs [${invalidFeatures.join(', ')}] (expected F01..F39)`,
    );
  }

  if (typeof spec.title !== 'string' || spec.title.trim().length === 0) {
    throw new TypeError(`defineTest("${id}"): title must be a non-empty string`);
  }
  const title = spec.title.trim();

  let tags = [];
  if (spec.tags !== undefined) {
    if (!Array.isArray(spec.tags)) {
      throw new TypeError(`defineTest("${id}"): tags must be an array of non-empty strings`);
    }
    tags = spec.tags.map((tag, idx) => {
      if (typeof tag !== 'string' || tag.trim().length === 0) {
        throw new TypeError(`defineTest("${id}"): tags[${idx}] must be a non-empty string`);
      }
      return tag.trim();
    });
  }

  let timeoutMs;
  if (spec.timeoutMs !== undefined) {
    if (typeof spec.timeoutMs !== 'number' || !Number.isFinite(spec.timeoutMs) || spec.timeoutMs <= 0) {
      throw new TypeError(`defineTest("${id}"): timeoutMs must be a positive finite number`);
    }
    timeoutMs = spec.timeoutMs;
  }

  if (typeof spec.run !== 'function') {
    throw new TypeError(`defineTest("${id}"): run must be a function`);
  }

  return Object.freeze({
    id,
    tier: spec.tier,
    features: Object.freeze(normalizedFeatures),
    title,
    tags: Object.freeze(tags),
    timeoutMs,
    run: spec.run,
  });
}

export function defineTest(spec) {
  const normalized = normalizeTestSpec(spec, { checkGlobalDuplicates: true });
  _tests.push(normalized);
  _byId.set(normalized.id, normalized);
  return normalized;
}

export function getRegisteredTests() {
  return [..._tests];
}

export const getRegistry = getRegisteredTests;

export function clearRegistry() {
  _tests.length = 0;
  _byId.clear();
}

function createEmptyFeatureCounter() {
  const counter = {};
  for (const feature of ALL_FEATURES) {
    counter[feature] = 0;
  }
  return counter;
}

export function validateRegistry(tests = getRegisteredTests(), options = {}) {
  const {
    enforceCoverage = false,
    tiers = VALID_TIERS,
  } = options;

  const activeTiers = Array.isArray(tiers) && tiers.length > 0
    ? [...new Set(tiers)].filter((tier) => VALID_TIERS.includes(tier))
    : [...VALID_TIERS];

  const metadataErrors = [];
  const coverageErrors = [];
  const targetWarnings = [];

  if (!Array.isArray(tests)) {
    metadataErrors.push('Registry tests input must be an array');
  }

  const tierCounts = { 1: 0, 2: 0, 3: 0, 4: 0, total: 0 };
  const perFeature = {
    tier1: createEmptyFeatureCounter(),
    tier2: createEmptyFeatureCounter(),
    tier3: createEmptyFeatureCounter(),
    tier4: createEmptyFeatureCounter(),
  };

  const seenIds = new Set();

  if (Array.isArray(tests)) {
    for (let i = 0; i < tests.length; i += 1) {
      const entry = tests[i];
      let normalized;
      try {
        normalized = normalizeTestSpec(entry, { checkGlobalDuplicates: false });
      } catch (err) {
        metadataErrors.push(`tests[${i}]: ${err.message}`);
        continue;
      }

      if (seenIds.has(normalized.id)) {
        metadataErrors.push(`Duplicate test id "${normalized.id}" at index ${i}`);
        continue;
      }
      seenIds.add(normalized.id);

      tierCounts[normalized.tier] += 1;
      tierCounts.total += 1;

      const bucket = perFeature[`tier${normalized.tier}`];
      for (const feature of normalized.features) {
        bucket[feature] += 1;
      }
    }
  }

  if (activeTiers.includes(1)) {
    const lacking = ALL_FEATURES.filter(
      (feature) => perFeature.tier1[feature] < COVERAGE_THRESHOLDS.tier1PerFeature,
    );
    if (lacking.length > 0) {
      coverageErrors.push(
        `Tier 1 requires >= ${COVERAGE_THRESHOLDS.tier1PerFeature} tests per feature; below threshold (${lacking.length}): ${lacking
          .map((f) => `${f}=${perFeature.tier1[f]}`)
          .join(', ')}`,
      );
    }
  }

  if (activeTiers.includes(2)) {
    const lacking = ALL_FEATURES.filter(
      (feature) => perFeature.tier2[feature] < COVERAGE_THRESHOLDS.tier2PerFeature,
    );
    if (lacking.length > 0) {
      coverageErrors.push(
        `Tier 2 requires >= ${COVERAGE_THRESHOLDS.tier2PerFeature} tests per feature; below threshold (${lacking.length}): ${lacking
          .map((f) => `${f}=${perFeature.tier2[f]}`)
          .join(', ')}`,
      );
    }
  }

  if (activeTiers.includes(3)) {
    if (tierCounts[3] < COVERAGE_THRESHOLDS.tier3Total) {
      coverageErrors.push(
        `Tier 3 requires >= ${COVERAGE_THRESHOLDS.tier3Total} pairwise tests; found ${tierCounts[3]}`,
      );
    } else if (tierCounts[3] < COVERAGE_THRESHOLDS.tier3Target) {
      targetWarnings.push(
        `Tier 3 meets minimum (${tierCounts[3]} >= ${COVERAGE_THRESHOLDS.tier3Total}) but is below target (${COVERAGE_THRESHOLDS.tier3Target})`,
      );
    }
  }

  if (activeTiers.includes(4)) {
    if (tierCounts[4] < COVERAGE_THRESHOLDS.tier4Total) {
      coverageErrors.push(
        `Tier 4 requires >= ${COVERAGE_THRESHOLDS.tier4Total} real-world scenarios; found ${tierCounts[4]}`,
      );
    }
  }

  const ok = metadataErrors.length === 0 && (!enforceCoverage || coverageErrors.length === 0);
  const errors = enforceCoverage
    ? [...metadataErrors, ...coverageErrors]
    : [...metadataErrors];
  const warnings = enforceCoverage
    ? [...targetWarnings]
    : [...coverageErrors, ...targetWarnings];

  return {
    ok,
    metadataErrors,
    coverageErrors,
    errors,
    warnings,
    summary: {
      total: tierCounts.total,
      tierCounts,
      perFeature,
      thresholds: COVERAGE_THRESHOLDS,
    },
  };
}

export function validateCoverageThresholds(tests = getRegisteredTests(), options = {}) {
  return validateRegistry(tests, { ...options, enforceCoverage: true });
}
