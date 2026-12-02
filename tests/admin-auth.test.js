'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { setupJSDOM } = require('./setupTest');

test('admin session restore refreshes claims and drops a revoked admin claim', async () => {
  const { window } = setupJSDOM();
  try {
    const runtime = window.RebelStudentRuntime;
    await runtime.authSessionPromise;

    const refreshArguments = [];
    runtime.auth.currentUser = {
      getIdTokenResult: async forceRefresh => {
        refreshArguments.push(forceRefresh);
        return { claims: { admin: true } };
      }
    };

    await runtime.AdminAuth.restore();
    assert.equal(runtime.AdminAuth.isAdmin, true);
    assert.deepEqual(refreshArguments, [true]);

    // Simulate the server removing the custom claim after the first restore.
    runtime.auth.currentUser = {
      getIdTokenResult: async forceRefresh => {
        refreshArguments.push(forceRefresh);
        return { claims: { admin: false } };
      }
    };

    await runtime.AdminAuth.restore();
    assert.equal(runtime.AdminAuth.isAdmin, false);
    assert.deepEqual(refreshArguments, [true, true]);
  } finally {
    window.close();
  }
});

test('admin session restore fails closed when forced token refresh fails', async () => {
  const { window } = setupJSDOM();
  try {
    const runtime = window.RebelStudentRuntime;
    await runtime.authSessionPromise;

    runtime.auth.currentUser = {
      getIdTokenResult: async forceRefresh => {
        assert.equal(forceRefresh, true);
        return { claims: { admin: true } };
      }
    };
    await runtime.AdminAuth.restore();
    assert.equal(runtime.AdminAuth.isAdmin, true);

    let refreshAttempts = 0;
    runtime.auth.currentUser = {
      getIdTokenResult: async forceRefresh => {
        refreshAttempts += 1;
        assert.equal(forceRefresh, true);
        throw new Error('temporary token refresh failure');
      }
    };

    await runtime.AdminAuth.restore();

    assert.equal(refreshAttempts, 1);
    assert.equal(runtime.AdminAuth.isAdmin, false);
  } finally {
    window.close();
  }
});
