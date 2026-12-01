'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { backfillCollection } = require('../scripts/backfill-public-projections');
const {
  createPublicStudentId,
  projectPublicLeaderboardResult,
  projectPublicStudentProfile
} = require('../public-projections');

const secret = 'test-only-public-id-secret-with-32-bytes-minimum';

function fakeDb(rows) {
  const writes = [];
  const collections = new Map();
  const db = {
    collection(name) {
      if (!collections.has(name)) collections.set(name, {
        orderBy() {
          let cursor = null;
          let pageSize = rows.length;
          return {
            limit(value) { pageSize = value; return this; },
            startAfter(doc) { cursor = doc.id; return this; },
            async get() {
              const start = cursor ? rows.findIndex(row => row.id === cursor) + 1 : 0;
              const docs = rows.slice(start, start + pageSize);
              return { docs, size: docs.length, empty: docs.length === 0 };
            }
          };
        },
        doc(id) { return { collection: name, id }; }
      });
      return collections.get(name);
    },
    batch() {
      const pending = [];
      return {
        set(ref, value, options) { pending.push({ ref, value, options }); },
        async commit() { writes.push(...pending); }
      };
    }
  };
  return { db, writes };
}

test('backfill dry run scans and counts projections without writing', async () => {
  const rows = [
    { id: 'a', data: () => ({ studentId: 's1', studentName: 'One' }) },
    { id: 'b', data: () => ({ authUid: 'private-only' }) }
  ];
  const { db, writes } = fakeDb(rows);
  const result = await backfillCollection({
    db, sourceName: 'testResults', targetName: 'publicLeaderboard',
    project: data => projectPublicLeaderboardResult(data, secret),
    pageSize: 1, dryRun: true
  });
  assert.deepEqual(result, {
    source: 'testResults', target: 'publicLeaderboard',
    scanned: 2, projected: 1, skipped: 1, written: 0
  });
  assert.equal(writes.length, 0);
});

test('backfill apply writes eligible sanitized projections in paginated batches', async () => {
  const rows = [
    { id: 'a', data: () => ({ studentId: 's1', studentName: 'One', authUid: 'private-a' }) },
    { id: 'b', data: () => ({ studentId: 's2', studentName: 'Two', authUid: 'private-b' }) }
  ];
  const { db, writes } = fakeDb(rows);
  const result = await backfillCollection({
    db, sourceName: 'testResults', targetName: 'publicLeaderboard',
    project: data => projectPublicLeaderboardResult(data, secret),
    pageSize: 1, dryRun: false
  });
  assert.equal(result.scanned, 2);
  assert.equal(result.written, 2);
  assert.deepEqual(writes.map(write => write.ref.id), ['a', 'b']);
  assert.ok(writes.every(write => write.options.merge === false));
  assert.ok(writes.every(write => !('studentId' in write.value) && !('authUid' in write.value)));
});

test('profile backfill uses the same HMAC public ID for the document path and payload', async () => {
  const sourceId = 'private-student-id';
  const rows = [
    { id: sourceId, data: () => ({
      name: 'Student One', bio: 'Learner', photo: 'photo',
      phone: '9999999999', email: 'private@example.test',
      address: 'Private address', showPublic: true
    }) }
  ];
  const { db, writes } = fakeDb(rows);
  const result = await backfillCollection({
    db, sourceName: 'studentProfiles', targetName: 'publicStudentProfiles',
    project: (data, id) => projectPublicStudentProfile(data, id, secret),
    targetId: (_doc, value) => value.publicStudentId,
    pageSize: 1, dryRun: false
  });

  const expectedId = createPublicStudentId(sourceId, secret);
  assert.equal(result.written, 1);
  assert.equal(writes[0].ref.id, expectedId);
  assert.equal(writes[0].value.publicStudentId, expectedId);
  assert.equal('phone' in writes[0].value, false);
  assert.equal('email' in writes[0].value, false);
  assert.equal('address' in writes[0].value, false);
});

test('profile backfill skips opted-out profiles without writing a public document', async () => {
  const rows = [
    { id: 'private-student-id', data: () => ({ name: 'Student One', showPublic: false }) }
  ];
  const { db, writes } = fakeDb(rows);
  const result = await backfillCollection({
    db, sourceName: 'studentProfiles', targetName: 'publicStudentProfiles',
    project: (data, id) => projectPublicStudentProfile(data, id, secret),
    targetId: (_doc, value) => value.publicStudentId,
    pageSize: 1, dryRun: false
  });
  assert.equal(result.projected, 0);
  assert.equal(result.skipped, 1);
  assert.equal(result.written, 0);
  assert.equal(writes.length, 0);
});
