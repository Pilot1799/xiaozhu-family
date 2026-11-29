import assert from 'node:assert/strict';
import test from 'node:test';
import { createApp } from '../server.mjs';

// 家庭版账号骨架：首启向导只出现一次、公开注册关闭、本地登录/会话、管理员建家人账号、
// SSO 服务登录与会话校验、停用后会话失效。全部走真实 HTTP，不连任何外部服务。
const env = {
  HAPPY_MODE: 'demo',
  PIG_SSO_ENABLED: '1',
  HAPPY_SECRET: 'test-secret-test-secret-test-secret-0123456789abcdef',
  TING_ACCESS_TOKEN: 'ting-token-for-tests-0123456789abcdef',
  KAN_ACCESS_TOKEN: 'kan-token-for-tests-0123456789abcdef',
  READ_ACCESS_TOKEN: 'read-token-for-tests-0123456789abcdef'
};

test('family accounts: setup once, local login, admin-managed members, SSO service session', async () => {
  const app = await createApp({ database: ':memory:', env });
  await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve));
  const base = 'http://127.0.0.1:' + app.server.address().port;
  const call = async (path, { method = 'GET', body, cookie, headers = {} } = {}) => {
    const response = await fetch(base + path, {
      method,
      headers: {
        ...(body ? { 'Content-Type': 'application/json' } : {}),
        ...(cookie ? { Cookie: cookie } : {}),
        ...headers
      },
      body: body ? JSON.stringify(body) : undefined
    });
    const data = await response.json().catch(() => ({}));
    return { status: response.status, data, cookie: (response.headers.get('set-cookie') || '').split(';')[0] };
  };
  try {
    // 首启前：需要向导，公开注册关闭。
    const initial = await call('/api/state');
    assert.equal(initial.data.needsSetup, true);
    assert.equal(initial.data.registrationEnabled, false);

    // 向导建机主（必须是管理员）。
    const badSetup = await call('/api/setup', { method: 'POST', body: { username: 'owner', password: 'owner-pass-123' } });
    assert.equal(badSetup.status, 400);
    const setup = await call('/api/setup', { method: 'POST', body: { username: 'owner', password: 'owner-pass-123', isAdmin: true } });
    assert.equal(setup.status, 200);
    assert.match(setup.cookie, /^happy_session=/);
    const adminCookie = setup.cookie;

    // 向导只出现一次。
    const again = await call('/api/setup', { method: 'POST', body: { username: 'second', password: 'second-pass-123', isAdmin: true } });
    assert.equal(again.status, 409);
    const after = await call('/api/state');
    assert.equal(after.data.needsSetup, false);

    // 登录：错密码拒绝，对密码发会话。
    const wrong = await call('/api/auth/login', { method: 'POST', body: { username: 'owner', password: 'wrong-password' } });
    assert.notEqual(wrong.status, 200);
    const login = await call('/api/auth/login', { method: 'POST', body: { username: 'owner', password: 'owner-pass-123' } });
    assert.equal(login.status, 200);
    const state = await call('/api/state', { cookie: login.cookie });
    assert.equal(state.data.user.username, 'owner');
    assert.equal(state.data.user.admin, true);

    // 后台接口：无管理员会话进不去（按不存在处理）。
    const denied = await call('/api/admin/users');
    assert.equal(denied.status, 404);

    // 管理员建家人账号；不能再建第二个管理员。
    const created = await call('/api/admin/users/create', { method: 'POST', cookie: adminCookie, body: { username: 'family1', password: 'family-pass-123' } });
    assert.equal(created.status, 200);
    const adminViaApi = await call('/api/admin/users/create', { method: 'POST', cookie: adminCookie, body: { username: 'owner2', password: 'owner2-pass-123', isAdmin: true } });
    assert.notEqual(adminViaApi.status, 200);
    const list = await call('/api/admin/users', { cookie: adminCookie });
    assert.equal(list.data.items.length, 2);
    const family = list.data.items.find(u => u.username === 'family1');
    assert.ok(family && !family.isAdmin);

    // 家人账号能登录，且不是管理员。
    const familyLogin = await call('/api/auth/login', { method: 'POST', body: { username: 'family1', password: 'family-pass-123' } });
    assert.equal(familyLogin.status, 200);
    const familyState = await call('/api/state', { cookie: familyLogin.cookie });
    assert.equal(familyState.data.user.admin, false);

    // SSO：影视服务用服务令牌换会话，再校验会话有效。
    const serviceLogin = await call('/api/sso/service-login', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + env.KAN_ACCESS_TOKEN, 'X-Pig-Service': 'kan' },
      body: { username: 'family1', password: 'family-pass-123' }
    });
    assert.equal(serviceLogin.status, 200);
    assert.equal(serviceLogin.data.active, true);
    assert.ok(serviceLogin.data.session);
    const session = await call('/api/sso/session', {
      headers: { Authorization: 'Bearer ' + env.KAN_ACCESS_TOKEN, 'X-Pig-Service': 'kan', 'X-Pig-Session': serviceLogin.data.session }
    });
    assert.equal(session.status, 200);
    assert.equal(session.data.active, true);
    // 错令牌拒绝。
    const badToken = await call('/api/sso/session', {
      headers: { Authorization: 'Bearer wrong', 'X-Pig-Service': 'kan', 'X-Pig-Session': serviceLogin.data.session }
    });
    assert.equal(badToken.status, 401);

    // 停用家人账号后：网页登录与服务会话一起失效。
    const disabled = await call('/api/admin/users/disable', { method: 'POST', cookie: adminCookie, body: { id: family.id, disabled: true } });
    assert.equal(disabled.status, 200);
    const familyRelogin = await call('/api/auth/login', { method: 'POST', body: { username: 'family1', password: 'family-pass-123' } });
    assert.notEqual(familyRelogin.status, 200);
    const sessionAfter = await call('/api/sso/session', {
      headers: { Authorization: 'Bearer ' + env.KAN_ACCESS_TOKEN, 'X-Pig-Service': 'kan', 'X-Pig-Session': serviceLogin.data.session }
    });
    assert.notEqual(sessionAfter.status, 200);
  } finally {
    app.stopTimer();
    await new Promise(resolve => app.server.close(resolve));
    await app.store.db.close();
  }
});
