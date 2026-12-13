'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { setupJSDOM } = require('./setupTest');

test('a failed new Admin login clears a previously authorized in-memory state', async () => {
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

    let shouldFail = false;
    window.firebase.functions = () => ({
      httpsCallable: () => async () => {
        if (shouldFail) {
          const error = new Error('permission denied');
          error.code = 'functions/permission-denied';
          throw error;
        }
        return { data: { success: true } };
      }
    });

    assert.equal(await runtime.AdminAuth.login('test-password'), true);
    assert.equal(runtime.AdminAuth.isAdmin, true);

    shouldFail = true;
    assert.equal(await runtime.AdminAuth.login('incorrect-password'), false);
    assert.equal(runtime.AdminAuth.isAdmin, false);
    assert.equal(runtime.AdminAuth.lastErrorCode, 'functions/permission-denied');
  } finally {
    window.close();
  }
});
