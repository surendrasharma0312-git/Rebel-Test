'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { setupJSDOM } = require('./setupTest');

test('a failed new Admin login clears a previously authorized in-memory state', async () => {
  const { window } = setupJSDOM();
  try {
    // AdminAuth and the Firebase session are top-level lexical bindings in
    // index.html, not properties on window.
    const adminAuth = window.eval('AdminAuth');
    const auth = window.eval('auth');
    await window.eval('authSessionPromise');

    auth.currentUser = {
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

    assert.equal(await adminAuth.login('test-password'), true);
    assert.equal(adminAuth.isAdmin, true);

    shouldFail = true;
    assert.equal(await adminAuth.login('incorrect-password'), false);
    assert.equal(adminAuth.isAdmin, false);
    assert.equal(adminAuth.lastErrorCode, 'functions/permission-denied');
  } finally {
    window.close();
  }
});
