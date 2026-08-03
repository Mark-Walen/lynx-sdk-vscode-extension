import type { WebviewToHost } from './types';

// acquireVsCodeApi is injected by the webview host exactly once per frame.
declare function acquireVsCodeApi(): { postMessage: (msg: unknown) => void };

let api: { postMessage: (msg: unknown) => void } | undefined;

export function getVsCodeApi(): { postMessage: (msg: unknown) => void } {
  if (!api) {
    api = acquireVsCodeApi();
  }
  return api;
}

export function postMessage(msg: WebviewToHost): void {
  getVsCodeApi().postMessage(msg);
}
