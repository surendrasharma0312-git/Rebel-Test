'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  createPublicStudentId,
  projectPublicLeaderboardResult,
  projectPublicStudentProfile
} = require('../public-projections');

const secret = 'test-only-public-id-secret-with-32-bytes-minimum';

test('public student IDs are stable, opaque, and secret-scoped', () => {
  const first = createPublicStudentId('firebase-auth-uid-private', secret);
  assert.equal(first, createPublicStudentId('firebase-auth-uid-private', secret));
  assert.notEqual(first, 'firebase-auth-uid-private');
  assert.notEqual(first, createPublicStudentId('firebase-auth-uid-private', 'different-test-secret-with-32-bytes'));
  assert.equal(first.length, 32);
  assert.equal(createPublicStudentId('firebase-auth-uid-private', 'short'), null);
});

test('leaderboard projection uses opaque public ID and excludes auth identifiers and arbitrary fields', () => {
  const projected = projectPublicLeaderboardResult({
    studentId: 'firebase-auth-uid-private', studentName: 'Student One',
    authUid: 'firebase-auth-uid-private', testDocId: 'test-1',
    testName: 'Vocabulary', testType: 'vocab',
    total: 20, correct: 18, wrong: 2, timeout: 0, pct: 90,
    durationSeconds: 120, createdAt: 'timestamp', privateNote: 'do not expose'
  }, secret);

  assert.deepEqual(projected, {
    publicStudentId: createPublicStudentId('firebase-auth-uid-private', secret),
    studentName: 'Student One', testDocId: 'test-1',
    testName: 'Vocabulary', testType: 'vocab',
    total: 20, correct: 18, wrong: 2, timeout: 0, pct: 90,
    durationSeconds: 120, createdAt: 'timestamp'
  });
  assert.equal(JSON.stringify(projected).includes('firebase-auth-uid-private'), false);
  assert.equal('studentId' in projected, false);
  assert.equal('authUid' in projected, false);
  assert.equal('privateNote' in projected, false);
});

test('invalid leaderboard records or missing secrets are not projected', () => {
  assert.equal(projectPublicLeaderboardResult({ authUid: 'private' }, secret), null);
  assert.equal(projectPublicLeaderboardResult({ studentId: 's1', studentName: 'One' }), null);
  assert.equal(projectPublicLeaderboardResult({ studentId: 's1', studentName: 'One' }, 'short'), null);
  assert.equal(projectPublicLeaderboardResult(null, secret), null);
});

test('public profile projection requires opt-in and never exposes contact fields', () => {
  const sourceId = 'private-auth-uid';
  const privateProfile = projectPublicStudentProfile({
    name: 'Student One', bio: 'Learner', photo: 'photo-data',
    phone: '9999999999', email: 'student@example.test',
    address: 'Private address', showPublic: false, authUid: sourceId
  }, sourceId, secret);
  assert.equal(privateProfile, null);

  const publicProfile = projectPublicStudentProfile({
    name: 'Student One', bio: 'Learner', photo: 'photo-data',
    phone: '9999999999', email: 'student@example.test',
    address: 'Private address', showPublic: true, authUid: sourceId
  }, sourceId, secret);

  assert.deepEqual(publicProfile, {
    publicStudentId: createPublicStudentId(sourceId, secret),
    name: 'Student One', bio: 'Learner', photo: 'photo-data'
  });
  const serialized = JSON.stringify(publicProfile);
  assert.equal(serialized.includes(sourceId), false);
  assert.equal(serialized.includes('9999999999'), false);
  assert.equal(serialized.includes('student@example.test'), false);
  assert.equal(serialized.includes('Private address'), false);
});

test('invalid profile projection input or missing secret is rejected', () => {
  assert.equal(projectPublicStudentProfile(null, 'student-1', secret), null);
  assert.equal(projectPublicStudentProfile({ name: 'Student', showPublic: true }, '', secret), null);
  assert.equal(projectPublicStudentProfile({ name: 'Student', showPublic: true }, 'student-1'), null);
  assert.equal(projectPublicStudentProfile({ name: 'Student', showPublic: true }, 'student-1', 'short'), null);
});
