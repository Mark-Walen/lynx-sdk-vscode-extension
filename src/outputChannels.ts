import * as vscode from 'vscode';

// NOTE: plain OutputChannel (NOT LogOutputChannel). LogOutputChannel keeps an
// internal log ring buffer that survives a user/UI clear(); the next show()
// replays it, so previously-cleared lines reappear. Plain OutputChannel.clear()
// is definitive and show() only reveals the panel - no replay.
let buildOutputChannel: vscode.OutputChannel | null = null;
let lynxLogChannel: vscode.OutputChannel | null = null;
let snifferChannel: vscode.OutputChannel | null = null;
let flashChannel: vscode.OutputChannel | null = null;
let otaChannel: vscode.OutputChannel | null = null;

export function getBuildChannel(): vscode.OutputChannel {
  if (!buildOutputChannel) {
    buildOutputChannel = vscode.window.createOutputChannel('Lynx Build');
  }
  return buildOutputChannel;
}

export function getLynxLogChannel(): vscode.OutputChannel {
  if (!lynxLogChannel) {
    lynxLogChannel = vscode.window.createOutputChannel('Lynx');
  }
  return lynxLogChannel;
}

export function getSnifferChannel(): vscode.OutputChannel {
  if (!snifferChannel) {
    snifferChannel = vscode.window.createOutputChannel('Lynx Sniffer');
  }
  return snifferChannel;
}

export function getFlashChannel(): vscode.OutputChannel {
  if (!flashChannel) {
    flashChannel = vscode.window.createOutputChannel('Lynx Flash');
  }
  return flashChannel;
}

export function getOtaChannel(): vscode.OutputChannel {
  if (!otaChannel) {
    otaChannel = vscode.window.createOutputChannel('Lynx OTA');
  }
  return otaChannel;
}

export function disposeOutputChannels(): void {
  buildOutputChannel?.dispose();
  buildOutputChannel = null;
  lynxLogChannel?.dispose();
  lynxLogChannel = null;
  snifferChannel?.dispose();
  snifferChannel = null;
  flashChannel?.dispose();
  flashChannel = null;
  otaChannel?.dispose();
  otaChannel = null;
}
