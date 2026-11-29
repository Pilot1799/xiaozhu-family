import { Invalid } from './store.mjs';

// 家庭版机主后台：账号管理、服务连接、播放结果。播放统计逻辑在 playback-quality.mjs。
export async function createAdmin(store, accounts, members) {
  const validId = value => {
    if (!Number.isSafeInteger(value) || value < 1) throw new Invalid('账号编号无效');
    return value;
  };
  return {
    async list() {
      return {
        items: await members.list(),
        summary: await members.summary()
      };
    },
    async create(data, actor) {
      if (data.isAdmin === true) throw new Invalid('管理员只能有一个，由首次设置向导创建');
      const result = await members.create({
        username: data.username,
        password: data.password
      });
      await store.audit('account_created', `${actor}:${result.id}:${result.username}`);
      return result;
    },
    async setDisabled(data, actor) {
      const id = validId(data.id);
      const result = await members.setDisabled(id, data.disabled === true);
      await store.audit('account_toggled', `${actor}:${id}`);
      return result;
    },
    async remove(data, actor) {
      const id = validId(data.id);
      const result = await members.remove(id);
      await store.audit('account_removed', `${actor}:${id}`);
      return result;
    },
    async resetPassword(data, actor) {
      const id = validId(data.id);
      const result = await members.resetPassword(id, data.password);
      await store.audit('admin_password_reset', `${actor}:${id}`);
      return result;
    }
  };
}
