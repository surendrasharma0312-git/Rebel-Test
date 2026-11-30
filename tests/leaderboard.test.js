const test = require('node:test');
const assert = require('node:assert');
const { setupJSDOM } = require('./setupTest');

const { window } = setupJSDOM();
const {
  bestPerStudentPerTest,
  rankLeaderboardEntries,
  hasLeaderboardProfile,
  buildLeaderboardFilterOptions,
  getLeaderboardPercentage,
  getLeaderboardDate,
  normalizeCloudHistoryRecord,
  normalizeCloudHistoryRecords,
  normalizeHistoryRecord,
  parseLocalHistory,
  getLeaderboardTestKey,
  buildLeaderboardTestAliases,
  filterLeaderboardDocsByModule,
  getLeaderboardVisibleEntries
} = window;

function createDoc(id, data) {
  return { id, data: () => data };
}

test('All-Time leaderboard data integrity', async (t) => {
  await t.test('keeps two different students with the same display name separate', () => {
    const docs = [
      createDoc('attempt-1', { publicStudentId: 'student-a', studentName: 'Rahul', testDocId: 'test-1', total: 10, correct: 8, pct: 80 }),
      createDoc('attempt-2', { publicStudentId: 'student-b', studentName: 'Rahul', testDocId: 'test-1', total: 10, correct: 9, pct: 90 })
    ];

    assert.strictEqual(bestPerStudentPerTest(docs).length, 2);
  });

  await t.test('groups renamed attempts by opaque publicStudentId and keeps the best result', () => {
    const slower = createDoc('attempt-1', { publicStudentId: 'student-a', studentName: 'Rahul Sharma', testDocId: 'test-1', total: 10, correct: 8, pct: 80, durationSeconds: 40 });
    const faster = createDoc('attempt-2', { publicStudentId: 'student-a', studentName: 'Rahul S.', testDocId: 'test-1', total: 10, correct: 9, pct: 90, durationSeconds: 35 });

    const result = bestPerStudentPerTest([slower, faster]);
    assert.strictEqual(result.length, 1);
    assert.strictEqual(result[0].id, 'attempt-2');
  });

  await t.test('uses student name as a compatibility fallback for legacy records', () => {
    const docs = [
      createDoc('attempt-1', { studentName: '  Rahul ', testDocId: 'test-1', total: 10, correct: 7, pct: 70 }),
      createDoc('attempt-2', { studentName: 'rahul', testDocId: 'test-1', total: 10, correct: 8, pct: 80 })
    ];

    const result = bestPerStudentPerTest(docs);
    assert.strictEqual(result.length, 1);
    assert.strictEqual(result[0].id, 'attempt-2');
  });

  await t.test('isolates local history storage by verified student identity', () => {
    const originalSession = window.StudentSessionManager;
    const originalRuntime = window.RebelStudentRuntime;
    try {
      window.StudentSessionManager = { getSession: () => ({ studentId: 'student-a' }) };
      assert.strictEqual(window.getLocalHistoryStorageKey(), 'vocabTestApp_history:student:student-a');
      window.StudentSessionManager = { getSession: () => ({ studentId: 'student-b' }) };
      assert.strictEqual(window.getLocalHistoryStorageKey(), 'vocabTestApp_history:student:student-b');
      window.StudentSessionManager = { getSession: () => null };
      assert.strictEqual(window.getLocalHistoryStorageKey(), 'vocabTestApp_history:guest');
      window.RebelStudentRuntime = { AdminAuth: { isAdmin: true } };
      assert.strictEqual(window.getLocalHistoryStorageKey(), 'vocabTestApp_history:admin');
    } finally {
      window.StudentSessionManager = originalSession;
      window.RebelStudentRuntime = originalRuntime;
    }
  });

  await t.test('safely parses local history storage with malformed or unexpected shapes', () => {
    assert.strictEqual(JSON.stringify(parseLocalHistory(null)), '[]');
    assert.strictEqual(JSON.stringify(parseLocalHistory('')), '[]');
    assert.strictEqual(JSON.stringify(parseLocalHistory('{broken json')), '[]');
    assert.strictEqual(JSON.stringify(parseLocalHistory('{"attemptId":"not-an-array"}')), '[]');
    assert.strictEqual(
      JSON.stringify(parseLocalHistory('[null, 1, "bad", [], {"attemptId":"valid"}]')),
      '[{"attemptId":"valid"}]'
    );
  });

  await t.test('normalizes valid history records and excludes invalid scores or dates', () => {
    const valid = normalizeHistoryRecord({
      attemptId: 'valid',
      date: '2026-11-15T10:00:00.000Z',
      total: '10',
      correct: '8',
      wrong: 1,
      timeout: 1,
      pct: '80',
      durationSeconds: '42'
    });
    assert.strictEqual(valid.total, 10);
    assert.strictEqual(valid.correct, 8);
    assert.strictEqual(valid.pct, 80);
    assert.strictEqual(valid.durationSeconds, 42);
    assert.strictEqual(valid.date, '2026-11-15T10:00:00.000Z');

    const normalizedInconsistentPercentage = normalizeHistoryRecord({
      date: '2026-11-15T10:00:00.000Z',
      total: 10,
      correct: 8,
      wrong: 1,
      timeout: 1,
      pct: 20
    });
    assert.strictEqual(normalizedInconsistentPercentage.pct, 80);

    const normalizedMissingOptionalCounts = normalizeHistoryRecord({
      date: '2026-11-15T10:00:00.000Z',
      total: 10,
      correct: '8',
      pct: '80',
      durationSeconds: 'invalid'
    });
    assert.strictEqual(normalizedMissingOptionalCounts.wrong, 0);
    assert.strictEqual(normalizedMissingOptionalCounts.timeout, 0);
    assert.strictEqual(normalizedMissingOptionalCounts.durationSeconds, null);

    assert.strictEqual(normalizeHistoryRecord({
      date: '2026-11-15T10:00:00.000Z',
      total: 10,
      correct: 'not-a-number',
      wrong: -1,
      timeout: null,
      pct: 80
    }), null);
    assert.strictEqual(normalizeHistoryRecord({ total: 0, correct: 0, pct: 0, date: '2026-11-15' }), null);
    assert.strictEqual(normalizeHistoryRecord({ total: 10.5, correct: 8, pct: 80, date: '2026-11-15' }), null);
    assert.strictEqual(normalizeHistoryRecord({ total: 10, correct: 10.5, pct: 100, date: '2026-11-15' }), null);
    assert.strictEqual(normalizeHistoryRecord({ total: 10, correct: 11, pct: 100, date: '2026-11-15' }), null);
    assert.strictEqual(normalizeHistoryRecord({
      total: 10, correct: 8, wrong: 2, timeout: 1, pct: 80, date: '2026-11-15'
    }), null);
    assert.strictEqual(normalizeHistoryRecord({ total: 10, correct: 8, pct: 'NaN', date: '2026-11-15' }).pct, 80);
    assert.strictEqual(normalizeHistoryRecord({ total: 10, correct: 8, pct: 80, date: 'not-a-date' }), null);
    assert.strictEqual(normalizeHistoryRecord(null), null);
  });

  await t.test('rejects non-numeric count types instead of coercing them', () => {
    const validDate = '2026-11-15T10:00:00.000Z';
    const validRecord = {
      date: validDate, total: 10, correct: 8, wrong: 1, timeout: 1, pct: 80
    };

    assert.strictEqual(normalizeHistoryRecord({ ...validRecord, total: true }), null);
    assert.strictEqual(normalizeHistoryRecord({ ...validRecord, correct: false }), null);
    assert.strictEqual(normalizeHistoryRecord({ ...validRecord, total: [10] }), null);
    assert.strictEqual(normalizeHistoryRecord({ ...validRecord, correct: { value: 8 } }), null);
    assert.strictEqual(normalizeHistoryRecord({ ...validRecord, wrong: true }), null);
    assert.strictEqual(normalizeHistoryRecord({ ...validRecord, timeout: [1] }), null);
    assert.strictEqual(normalizeHistoryRecord({ ...validRecord, correct: '   ' }), null);
    assert.strictEqual(normalizeHistoryRecord({ ...validRecord, wrong: '   ' }), null);

    const legacyNumericStrings = normalizeHistoryRecord({
      ...validRecord, total: ' 10 ', correct: ' 8 ', wrong: '1', timeout: '1'
    });
    assert.strictEqual(legacyNumericStrings.total, 10);
    assert.strictEqual(legacyNumericStrings.correct, 8);
  });

  await t.test('normalizes duration seconds without coercing malformed values', () => {
    const base = {
      date: '2026-11-15T10:00:00.000Z',
      total: 10,
      correct: 8,
      wrong: 1,
      timeout: 1,
      pct: 80
    };

    for (const durationSeconds of [true, [42], { seconds: 42 }, 42.5, '42.5', -1, '-1', 86401, '86401', '   ']) {
      const normalized = normalizeHistoryRecord({ ...base, durationSeconds });
      assert.ok(normalized, 'invalid optional duration must not discard an otherwise valid history row');
      assert.strictEqual(normalized.durationSeconds, null);
    }

    assert.strictEqual(normalizeHistoryRecord({ ...base, durationSeconds: ' 42 ' }).durationSeconds, 42);
    assert.strictEqual(normalizeHistoryRecord({ ...base, durationSeconds: 0 }).durationSeconds, 0);
  });

  await t.test('renders untrusted history values as text instead of HTML', () => {
    const payload = '<img src=x onerror=alert(1)>';
    const row = window.createHistoryRow({
      date: '2026-11-15T10:00:00.000Z',
      correct: payload,
      total: 10,
      wrong: 2,
      timeout: 1,
      pct: payload
    }, 1);

    assert.strictEqual(row.querySelector('img'), null);
    assert.strictEqual(row.querySelector('.meta').textContent.includes(payload), true);
    assert.strictEqual(row.querySelector('.pctbadge').textContent, payload + '%');
  });

  await t.test('normalizes cloud history dates without failing on legacy date formats', () => {
    const now = new Date('2026-11-15T10:00:00.000Z');
    const records = [
      { id: 'timestamp', data: () => ({ createdAt: { toDate: () => new Date('2026-01-01T00:00:00.000Z') }, total: 10 }) },
      { id: 'string', data: () => ({ createdAt: '2026-02-01T00:00:00.000Z', total: 10 }) },
      { id: 'date', data: () => ({ createdAt: new Date('2026-03-01T00:00:00.000Z'), total: 10 }) },
      { id: 'number', data: () => ({ createdAt: Date.parse('2026-04-01T00:00:00.000Z'), total: 10 }) },
      { id: 'legacy-date', data: () => ({ createdAt: 'not-a-date', date: '2026-05-01T00:00:00.000Z', total: 10 }) },
      { id: 'missing-date', data: () => ({ total: 10 }) },
      { id: 'invalid-timestamp', data: () => ({ createdAt: { toDate: () => { throw new Error('invalid timestamp'); } }, total: 10 }) }
    ];

    const normalized = records.map(record => normalizeCloudHistoryRecord(record, now));
    assert.deepStrictEqual(normalized.map(record => record.attemptId), records.map(record => record.id));
    assert.deepStrictEqual(normalized.map(record => record.date), [
      '2026-01-01T00:00:00.000Z',
      '2026-02-01T00:00:00.000Z',
      '2026-03-01T00:00:00.000Z',
      '2026-04-01T00:00:00.000Z',
      '2026-05-01T00:00:00.000Z',
      '2026-11-15T10:00:00.000Z',
      '2026-11-15T10:00:00.000Z'
    ]);
  });

  await t.test('uses the current date fallback when cloud records are normalized through Array.map', () => {
    const now = new Date('2026-11-15T10:00:00.000Z');
    const records = [
      { id: 'missing-date', data: () => ({ total: 10 }) },
      { id: 'invalid-date', data: () => ({ createdAt: 'not-a-date', total: 10 }) }
    ];

    const normalized = normalizeCloudHistoryRecords(records, now);
    assert.deepStrictEqual(normalized.map(record => record.date), [
      now.toISOString(),
      now.toISOString()
    ]);
  });

  await t.test('selects a deterministic best attempt when score and duration are tied', () => {
    const older = createDoc('attempt-b', {
      publicStudentId: 'student-a', testDocId: 'test-1', total: 10, correct: 8, pct: 80,
      durationSeconds: 30, createdAt: '2026-01-01T10:00:00.000Z'
    });
    const newer = createDoc('attempt-a', {
      publicStudentId: 'student-a', testDocId: 'test-1', total: 10, correct: 8, pct: 80,
      durationSeconds: 30, createdAt: '2026-01-02T10:00:00.000Z'
    });

    assert.strictEqual(bestPerStudentPerTest([older, newer])[0].id, 'attempt-a');
    assert.strictEqual(bestPerStudentPerTest([newer, older])[0].id, 'attempt-a');

    const sameDateFirst = createDoc('attempt-z', {
      publicStudentId: 'student-b', testDocId: 'test-1', total: 10, correct: 8, pct: 80,
      durationSeconds: 30, createdAt: '2026-01-02T10:00:00.000Z'
    });
    const sameDateSecond = createDoc('attempt-c', {
      publicStudentId: 'student-b', testDocId: 'test-1', total: 10, correct: 8, pct: 80,
      durationSeconds: 30, createdAt: '2026-01-02T10:00:00.000Z'
    });
    assert.strictEqual(bestPerStudentPerTest([sameDateFirst, sameDateSecond])[0].id, 'attempt-c');
    assert.strictEqual(bestPerStudentPerTest([sameDateSecond, sameDateFirst])[0].id, 'attempt-c');
  });

  await t.test('normalizes repeated whitespace in legacy student names', () => {
    const docs = [
      createDoc('attempt-1', { studentName: 'Rahul  Sharma', testDocId: 'test-1', total: 10, correct: 7, pct: 70 }),
      createDoc('attempt-2', { studentName: '  rahul   sharma  ', testDocId: 'test-1', total: 10, correct: 8, pct: 80 })
    ];

    const result = bestPerStudentPerTest(docs);
    assert.strictEqual(result.length, 1);
    assert.strictEqual(result[0].id, 'attempt-2');
  });

  await t.test('normalizes repeated whitespace when matching legacy test names to IDs', () => {
    const docs = [
      createDoc('legacy-attempt', { publicStudentId: 'student-a', testName: 'Vocabulary  Set 1', total: 10, correct: 7, pct: 70 }),
      createDoc('modern-attempt', { publicStudentId: 'student-a', testDocId: 'test-1', testName: ' vocabulary   set 1 ', total: 10, correct: 9, pct: 90 })
    ];

    const aliases = buildLeaderboardTestAliases(docs);
    assert.strictEqual(getLeaderboardTestKey(docs[0].data(), aliases), 'id:test-1');
    assert.strictEqual(bestPerStudentPerTest(docs).length, 1);
    assert.strictEqual(bestPerStudentPerTest(docs)[0].id, 'modern-attempt');
  });

  await t.test('matches legacy name-only attempts to one unambiguous modern test ID', () => {
    const docs = [
      createDoc('legacy-attempt', { publicStudentId: 'student-a', studentName: 'Rahul', testName: 'Vocabulary Set 1', total: 10, correct: 7, pct: 70 }),
      createDoc('modern-attempt', { publicStudentId: 'student-a', studentName: 'Rahul', testDocId: 'test-1', testName: ' vocabulary set 1 ', total: 10, correct: 9, pct: 90 })
    ];

    const aliases = buildLeaderboardTestAliases(docs);
    assert.strictEqual(getLeaderboardTestKey(docs[0].data(), aliases), 'id:test-1');
    assert.strictEqual(bestPerStudentPerTest(docs).length, 1);
    assert.strictEqual(bestPerStudentPerTest(docs)[0].id, 'modern-attempt');
  });

  await t.test('ignores invalid result records when resolving legacy test-name aliases', () => {
    const docs = [
      createDoc('legacy-valid', {
        publicStudentId: 'student-a', testName: 'Vocabulary Set', total: 10, correct: 7, pct: 70
      }),
      createDoc('modern-valid', {
        publicStudentId: 'student-a', testDocId: 'test-1', testName: 'Vocabulary Set',
        total: 10, correct: 9, pct: 90
      }),
      createDoc('modern-invalid', {
        publicStudentId: 'student-a', testDocId: 'test-2', testName: 'Vocabulary Set',
        total: 0, correct: 0, pct: 0
      })
    ];

    const aliases = buildLeaderboardTestAliases(docs);
    assert.strictEqual(aliases.get('vocabulary set'), 'test-1');
    const result = bestPerStudentPerTest(docs);
    assert.strictEqual(result.length, 1);
    assert.strictEqual(result[0].id, 'modern-valid');
  });

  await t.test('does not guess when one test name maps to multiple IDs', () => {
    const docs = [
      createDoc('legacy-attempt', { publicStudentId: 'student-a', testName: 'Vocabulary Set', total: 10, correct: 7, pct: 70 }),
      createDoc('modern-one', { publicStudentId: 'student-a', testDocId: 'test-1', testName: 'Vocabulary Set', total: 10, correct: 8, pct: 80 }),
      createDoc('modern-two', { publicStudentId: 'student-a', testDocId: 'test-2', testName: 'Vocabulary Set', total: 10, correct: 9, pct: 90 })
    ];

    const aliases = buildLeaderboardTestAliases(docs);
    assert.strictEqual(aliases.has('vocabulary set'), false);
    assert.strictEqual(getLeaderboardTestKey(docs[0].data(), aliases), 'name:vocabulary set');
  });

  await t.test('rejects zero-total and non-recoverable invalid score records', () => {
    const docs = [
      createDoc('zero-total', { publicStudentId: 'a', testDocId: 't', total: 0, pct: 100 }),
      createDoc('nan-score', { publicStudentId: 'b', testDocId: 't', total: 10, pct: 'NaN' }),
      createDoc('infinite-score', { publicStudentId: 'c', testDocId: 't', total: 10, pct: 'Infinity' })
    ];

    assert.strictEqual(bestPerStudentPerTest(docs).length, 0);
  });

  await t.test('recovers an invalid stored percentage from valid correct/total counts', () => {
    const data = { total: 10, correct: 4, pct: 'Infinity' };
    assert.strictEqual(getLeaderboardPercentage(data), 40);
  });

  await t.test('accepts numeric percentage strings but rejects impossible totals', () => {
    assert.strictEqual(getLeaderboardPercentage({ total: 10, pct: '85' }), 85);
    assert.strictEqual(getLeaderboardPercentage({ total: 0, correct: 0, pct: 0 }), null);
  });

  await t.test('supports legacy testId and testName values in test filters', () => {
    assert.strictEqual(getLeaderboardTestKey({ testId: 'legacy-123' }), 'id:legacy-123');
    assert.strictEqual(getLeaderboardTestKey({ testName: '  Verb Forms ' }), 'name:verb forms');
    assert.strictEqual(getLeaderboardTestKey({}), null);
  });

  await t.test('parses Firestore timestamps and legacy string dates safely', () => {
    const expected = new Date('2025-05-01T12:00:00.000Z');
    const timestamp = { toDate: () => expected };
    const fromTimestamp = getLeaderboardDate(timestamp);
    const fromString = getLeaderboardDate('2025-05-01T12:00:00.000Z');
    const fromForeignRealmDate = getLeaderboardDate(expected);
    const fromWindowDate = getLeaderboardDate(new window.Date(expected.getTime()));

    assert.strictEqual(fromTimestamp.toISOString(), expected.toISOString());
    assert.strictEqual(fromString.toISOString(), expected.toISOString());
    assert.strictEqual(fromForeignRealmDate.toISOString(), expected.toISOString());
    assert.strictEqual(fromWindowDate.toISOString(), expected.toISOString());
    assert.strictEqual(getLeaderboardDate('not-a-date'), null);
  });
  await t.test('treats malformed durations as missing for best attempts and ranks', () => {
    const shared = {
      publicStudentId: 'student-a',
      testDocId: 'test-1',
      total: 10,
      correct: 9,
      pct: 90
    };
    const valid = createDoc('valid-duration', {
      ...shared, studentName: 'Zara', durationSeconds: 20
    });
    const malformed = createDoc('boolean-duration', {
      ...shared, studentName: 'Aman', durationSeconds: true
    });

    assert.strictEqual(bestPerStudentPerTest([malformed, valid])[0].id, 'valid-duration');

    const ranked = rankLeaderboardEntries([
      malformed,
      createDoc('array-duration', { ...shared, studentName: 'Ravi', durationSeconds: [20] }),
      createDoc('object-duration', { ...shared, studentName: 'Vikram', durationSeconds: { seconds: 20 } }),
      valid
    ]);
    assert.strictEqual(ranked[0].doc.id, 'valid-duration');
    assert.deepStrictEqual(ranked.slice(1).map(entry => entry.rank), [2, 2, 2]);
  });

  await t.test('assigns competition ranks when percentage and duration are tied', () => {
    const docs = [
      createDoc('z-attempt', { publicStudentId: 'z', studentName: 'Zara', total: 10, correct: 9, pct: 90, durationSeconds: 30 }),
      createDoc('b-attempt', { publicStudentId: 'b', studentName: 'Aman', total: 10, correct: 9, pct: 90, durationSeconds: 30 }),
      createDoc('c-attempt', { publicStudentId: 'c', studentName: 'Chetan', total: 10, correct: 8, pct: 80, durationSeconds: 35 })
    ];

    const ranked = rankLeaderboardEntries(docs);
    assert.deepStrictEqual(ranked.map(item => item.rank), [1, 1, 3]);
    assert.deepStrictEqual(ranked.map(item => item.doc.id), ['b-attempt', 'z-attempt', 'c-attempt']);
  });

  await t.test('does not tie students when their durations differ', () => {
    const docs = [
      createDoc('slower', { studentName: 'A', total: 10, correct: 9, pct: 90, durationSeconds: 31 }),
      createDoc('faster', { studentName: 'B', total: 10, correct: 9, pct: 90, durationSeconds: 30 })
    ];

    assert.deepStrictEqual(rankLeaderboardEntries(docs).map(item => item.rank), [1, 2]);
  });

  await t.test('treats two missing durations as a tie and keeps a stable name order', () => {
    const docs = [
      createDoc('z', { studentName: 'Zara', total: 10, correct: 9, pct: 90 }),
      createDoc('a', { studentName: 'Aman', total: 10, correct: 9, pct: 90 })
    ];

    const ranked = rankLeaderboardEntries(docs);
    assert.deepStrictEqual(ranked.map(item => item.rank), [1, 1]);
    assert.deepStrictEqual(ranked.map(item => item.doc.id), ['a', 'z']);
  });

  await t.test('renders leaderboard entries in pages without changing their global order or ranks', () => {
    const entries = Array.from({ length: 235 }, (_, index) => ({
      doc: createDoc('attempt-' + index, { studentName: 'Student ' + index }),
      rank: index + 1
    }));

    const firstPage = getLeaderboardVisibleEntries(entries, 100);
    assert.strictEqual(firstPage.visibleEntries.length, 100);
    assert.strictEqual(firstPage.visibleEntries[0].rank, 1);
    assert.strictEqual(firstPage.visibleEntries[99].rank, 100);
    assert.strictEqual(firstPage.hasMore, true);
    assert.strictEqual(firstPage.remaining, 135);

    const secondPage = getLeaderboardVisibleEntries(entries, 200);
    assert.strictEqual(secondPage.visibleEntries.length, 200);
    assert.strictEqual(secondPage.visibleEntries[100].rank, 101);
    assert.strictEqual(secondPage.hasMore, true);
    assert.strictEqual(secondPage.remaining, 35);

    const finalPage = getLeaderboardVisibleEntries(entries, 300);
    assert.strictEqual(finalPage.visibleEntries.length, 235);
    assert.strictEqual(finalPage.hasMore, false);
    assert.strictEqual(finalPage.remaining, 0);
  });

  await t.test('falls back to the default leaderboard page size for invalid limits', () => {
    const entries = Array.from({ length: 120 }, (_, index) => index);
    assert.strictEqual(getLeaderboardVisibleEntries(entries, 0).visibleEntries.length, 100);
    assert.strictEqual(getLeaderboardVisibleEntries(entries, NaN).visibleEntries.length, 100);
  });

  await t.test('only records with an opaque publicStudentId can open a public profile', () => {
    assert.strictEqual(hasLeaderboardProfile({ publicStudentId: 'opaque-student-a' }), true);
    assert.strictEqual(hasLeaderboardProfile({ publicStudentId: '  opaque-student-a  ' }), true);
    assert.strictEqual(hasLeaderboardProfile({ studentId: 'raw-firebase-uid' }), false);
    assert.strictEqual(hasLeaderboardProfile({ studentName: 'Rahul' }), false);
    assert.strictEqual(hasLeaderboardProfile({ publicStudentId: '  ' }), false);
  });

  await t.test('groups leaderboard rows by opaque public ID', () => {
    const sameStudent = [
      createDoc('attempt-1', { publicStudentId: 'opaque-a', studentName: 'Rahul', testDocId: 'test-1', total: 10, pct: 80 }),
      createDoc('attempt-2', { publicStudentId: 'opaque-a', studentName: 'Rahul S.', testDocId: 'test-1', total: 10, pct: 90 }),
      createDoc('attempt-3', { publicStudentId: 'opaque-b', studentName: 'Rahul', testDocId: 'test-1', total: 10, pct: 85 })
    ];
    const best = bestPerStudentPerTest(sameStudent);
    assert.strictEqual(best.length, 2);
    assert.strictEqual(best.map(doc => doc.id).sort().join(','), 'attempt-2,attempt-3');
  });

  await t.test('keeps profile module stats scoped to the selected leaderboard module', () => {
    const docs = [
      createDoc('vocab-attempt', { testType: 'vocab', total: 10, correct: 8, pct: 80 }),
      createDoc('verb-attempt', { testType: 'verb', total: 10, correct: 7, pct: 70 }),
      createDoc('legacy-verb-attempt', { testName: 'Verb Forms', total: 10, correct: 6, pct: 60 })
    ];

    assert.deepStrictEqual(filterLeaderboardDocsByModule(docs, 'vocab').map(doc => doc.id), ['vocab-attempt']);
    assert.deepStrictEqual(filterLeaderboardDocsByModule(docs, 'verb').map(doc => doc.id), ['verb-attempt', 'legacy-verb-attempt']);
    assert.strictEqual(filterLeaderboardDocsByModule(docs, 'all').length, 3);
  });

  await t.test('resolves legacy test aliases within the selected module only', () => {
    const docs = [
      createDoc('legacy-verb', { testName: 'Verb Daily Set', total: 10, correct: 7, pct: 70 }),
      createDoc('modern-verb', { testDocId: 'verb-test-id', testName: 'Verb Daily Set', testType: 'verb', total: 10, correct: 8, pct: 80 }),
      createDoc('modern-vocab', { testDocId: 'vocab-test-id', testName: 'Verb Daily Set', testType: 'vocab', total: 10, correct: 9, pct: 90 })
    ];

    const verbOptions = buildLeaderboardFilterOptions(docs, 'verb');
    assert.strictEqual(verbOptions.length, 1);
    assert.strictEqual(verbOptions[0].key, 'id:verb-test-id');
  });

  await t.test('excludes invalid-only tests and disambiguates duplicate test names', () => {
    const docs = [
      createDoc('modern-one', { testDocId: 'test-123456', testName: 'Vocabulary Set', testType: 'vocab', total: 10, correct: 8, pct: 80 }),
      createDoc('modern-two', { testDocId: 'test-abcdef', testName: 'Vocabulary Set', testType: 'vocab', total: 10, correct: 9, pct: 90 }),
      createDoc('invalid', { testDocId: 'test-invalid', testName: 'Broken Test', testType: 'vocab', total: 0, pct: 100 }),
      createDoc('verb', { testDocId: 'verb-1', testName: 'Verb Forms', testType: 'verb', total: 10, correct: 7, pct: 70 })
    ];

    const allOptions = buildLeaderboardFilterOptions(docs, 'all');
    assert.strictEqual(allOptions.length, 3);
    assert.notStrictEqual(allOptions[0].label, allOptions[1].label);
    assert.strictEqual(allOptions.some(option => option.label.includes('Broken Test')), false);

    const vocabOptions = buildLeaderboardFilterOptions(docs, 'vocab');
    assert.strictEqual(vocabOptions.length, 2);
    assert.strictEqual(vocabOptions.every(option => option.key.startsWith('id:')), true);
  });

});
