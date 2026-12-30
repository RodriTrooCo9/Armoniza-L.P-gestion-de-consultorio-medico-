const JSDOMEnvironmentModule = require('jest-environment-jsdom');
const JSDOMEnvironment = JSDOMEnvironmentModule.default || JSDOMEnvironmentModule.TestEnvironment || JSDOMEnvironmentModule;

/**
 * Extiende jest-environment-jsdom para exponer las Web APIs nativas de Node
 * (Fetch API, Streams, TextEncoder/TextDecoder, BroadcastChannel) requeridas por MSW v2.
 */
class JsdomMswEnvironment extends JSDOMEnvironment {
  constructor(config, context) {
    super(config, context);

    const globalsToForward = [
      'fetch',
      'Headers',
      'Request',
      'Response',
      'FormData',
      'ReadableStream',
      'WritableStream',
      'TransformStream',
      'TextEncoder',
      'TextDecoder',
      'BroadcastChannel',
      'AbortController',
      'AbortSignal',
      'structuredClone',
      'Blob',
      'File',
    ];

    for (const key of globalsToForward) {
      if (typeof globalThis[key] !== 'undefined') {
        this.global[key] = globalThis[key];
      }
    }
  }
}

module.exports = JsdomMswEnvironment;
