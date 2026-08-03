/**
 * Reusable terminal manager.
 * Tracks terminals by name so they can be focused and reused
 * instead of creating duplicates. Mirrors the ESP-IDF extension pattern.
 */

import * as vscode from 'vscode';

export class TerminalManager {
  private terminals = new Map<string, vscode.Terminal>();
  private running = new Set<vscode.Terminal>();
  private disposables: vscode.Disposable[] = [];

  constructor() {
    // Auto-remove terminals from tracking when the user closes them
    this.disposables.push(vscode.window.onDidCloseTerminal((terminal) => {
      this.running.delete(terminal);
      for (const [name, t] of this.terminals) {
        if (t === terminal) {
          this.terminals.delete(name);
          break;
        }
      }
    }));
    // Shell-execution events are feature-detected to retain compatibility
    // with the extension's older VS Code engine floor.
    if (typeof vscode.window.onDidStartTerminalShellExecution === 'function') {
      this.disposables.push(vscode.window.onDidStartTerminalShellExecution((event) => {
        if ([...this.terminals.values()].includes(event.terminal)) {
          this.running.add(event.terminal);
        }
      }));
    }
    if (typeof vscode.window.onDidEndTerminalShellExecution === 'function') {
      this.disposables.push(vscode.window.onDidEndTerminalShellExecution((event) => {
        this.running.delete(event.terminal);
      }));
    }
  }

  /**
   * Get an existing open terminal by name, or create one via the factory.
   * Returns the terminal and whether it was newly created.
   */
  getOrCreate(
    name: string,
    factory: () => vscode.Terminal
  ): { terminal: vscode.Terminal; created: boolean } {
    const resolved = this.resolve(name);
    if (resolved) {
      return { terminal: resolved, created: false };
    }

    // Also scan vscode.window.terminals for terminals with matching name
    // that were created outside the manager (e.g. before extension reload)
    for (const t of vscode.window.terminals) {
      if (t.name === name && !this.terminals.has(name)) {
        this.terminals.set(name, t);
        return { terminal: t, created: false };
      }
    }

    const terminal = factory();
    this.terminals.set(name, terminal);
    return { terminal, created: true };
  }

  /**
   * Run a command in a reusable terminal. A completed command can be launched
   * again in the same shell; an active interactive command is left alone.
   */
  executeCommand(
    name: string,
    factory: () => vscode.Terminal,
    command: string,
    args: string[] = [],
  ): { terminal: vscode.Terminal; started: boolean } {
    const { terminal } = this.getOrCreate(name, factory);
    terminal.show();
    if (this.running.has(terminal)) {
      return { terminal, started: false };
    }
    if (terminal.shellIntegration) {
      terminal.shellIntegration.executeCommand(command, args);
      this.running.add(terminal);
    } else {
      terminal.sendText([command, ...args.map(quoteShellArgument)].join(' '), true);
    }
    return { terminal, started: true };
  }

  /**
   * Get or create a Pseudoterminal-backed terminal.
   * When the terminal was closed by the user, the PTY's close() tears down
   * the underlying resource (e.g. serial port), so we always create a fresh
   * PTY when the terminal no longer exists.
   */
  getOrCreatePty(
    name: string,
    ptyFactory: () => vscode.Pseudoterminal
  ): { terminal: vscode.Terminal; created: boolean } {
    const resolved = this.resolve(name);
    if (resolved) {
      return { terminal: resolved, created: false };
    }

    for (const t of vscode.window.terminals) {
      if (t.name === name && !this.terminals.has(name)) {
        this.terminals.set(name, t);
        return { terminal: t, created: false };
      }
    }

    const pty = ptyFactory();
    const terminal = vscode.window.createTerminal({
      name,
      pty,
    } as vscode.ExtensionTerminalOptions);
    this.terminals.set(name, terminal);
    return { terminal, created: true };
  }

  /**
   * Verify that a tracked terminal is still open in VSCode.
   * Removes stale entries from the registry.
   */
  private resolve(name: string): vscode.Terminal | undefined {
    const tracked = this.terminals.get(name);
    if (!tracked) { return undefined; }
    if (!vscode.window.terminals.includes(tracked)) {
      this.terminals.delete(name);
      return undefined;
    }
    return tracked;
  }

  /**
   * Focus an existing terminal by name.
   * Returns true if a terminal with that name was found and focused.
   */
  show(name: string): boolean {
    const terminal = vscode.window.terminals.find((t) => t.name === name);
    if (terminal) {
      terminal.show();
      return true;
    }
    return false;
  }

  /**
   * Check whether a terminal with the given name is currently open.
   */
  has(name: string): boolean {
    return vscode.window.terminals.some((t) => t.name === name);
  }

  /**
   * Dispose a specific tracked terminal by name.
   */
  dispose(name: string): void {
    const terminal = this.terminals.get(name);
    if (terminal) {
      terminal.dispose();
      this.terminals.delete(name);
    }
  }

  /**
   * Dispose all tracked terminals and clean up listeners.
   * Called on extension deactivate.
   */
  disposeAll(): void {
    for (const [, terminal] of this.terminals) {
      terminal.dispose();
    }
    this.terminals.clear();
    this.running.clear();
    for (const disposable of this.disposables) {
      disposable.dispose();
    }
    this.disposables = [];
  }
}

function quoteShellArgument(value: string): string {
  return `"${value.replace(/"/g, '\\"')}"`;
}
