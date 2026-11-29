const NodeEnvironment = require(require.resolve('jest-environment-node', {paths: [require.resolve('jest')]}));

// Jest 27 predates Node's native fetch globals. Route tests need the same Web
// request/response primitives as the production Next.js runtime.
module.exports = class NodeWebEnvironment extends NodeEnvironment {
  async setup() {
    await super.setup();
    for (const key of ['Request', 'Response', 'Headers', 'fetch', 'TextEncoder', 'TextDecoder']) {
      this.global[key] = global[key];
    }
  }
};
