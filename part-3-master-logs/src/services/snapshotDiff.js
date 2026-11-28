function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function stableEqual(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * Produces a flat field-level diff list between two canonical snapshot objects.
 */
export function computeSnapshotDiff(beforeObj, afterObj, prefix = '') {
  if (!beforeObj || !afterObj) {
    return [];
  }

  const keys = Array.from(new Set([...Object.keys(beforeObj), ...Object.keys(afterObj)])).sort();
  const diffs = [];

  for (const key of keys) {
    const fieldPath = prefix ? `${prefix}.${key}` : key;
    const beforeVal = beforeObj[key];
    const afterVal = afterObj[key];

    if (beforeVal === undefined && afterVal === undefined) {
      continue;
    }
    if (beforeVal === undefined) {
      diffs.push({ field: fieldPath, before: null, after: afterVal, changeType: 'added' });
      continue;
    }
    if (afterVal === undefined) {
      diffs.push({ field: fieldPath, before: beforeVal, after: null, changeType: 'removed' });
      continue;
    }
    if (isPlainObject(beforeVal) && isPlainObject(afterVal)) {
      diffs.push(...computeSnapshotDiff(beforeVal, afterVal, fieldPath));
      continue;
    }
    if (!stableEqual(beforeVal, afterVal)) {
      diffs.push({
        field: fieldPath,
        before: beforeVal,
        after: afterVal,
        changeType: 'changed',
      });
    }
  }

  return diffs;
}

