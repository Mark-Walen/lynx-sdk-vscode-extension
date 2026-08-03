import * as vscode from 'vscode';
import * as path from 'path';

let diagnosticCollection: vscode.DiagnosticCollection | null = null;

// GCC error/warning pattern
// Examples:
//   src/main.c:42:10: error: expected ';' before '}'
//   include/foo.h:15:5: warning: implicit declaration
//   lib/core.c:128:1: fatal error: file not found
const GCC_PATTERN = /^(.+?):(\d+):(\d+):\s*(fatal error|error|warning):\s*(.+)$/;

export function getDiagnosticCollection(): vscode.DiagnosticCollection {
  if (!diagnosticCollection) {
    diagnosticCollection = vscode.languages.createDiagnosticCollection('lynx-build');
  }
  return diagnosticCollection;
}

export function clearDiagnostics(): void {
  getDiagnosticCollection().clear();
}

let pendingDiagnostics: Map<string, vscode.Diagnostic[]> = new Map();

/**
 * Parse a single build output line for GCC diagnostics.
 * Accumulates into batches flushed periodically.
 */
export function addDiagnosticFromLine(line: string, sourceDir: string): void {
  const match = line.match(GCC_PATTERN);
  if (!match) { return; }

  const [, file, lineStr, colStr, severityStr, message] = match;

  // Resolve file path relative to source directory
  let filePath = file;
  if (!path.isAbsolute(filePath)) {
    filePath = path.resolve(sourceDir, filePath);
  }

  const range = new vscode.Range(
    Math.max(0, parseInt(lineStr, 10) - 1),
    Math.max(0, parseInt(colStr, 10) - 1),
    Math.max(0, parseInt(lineStr, 10) - 1),
    Math.max(0, parseInt(colStr, 10) - 1) + 1
  );

  const severity = severityStr.includes('error') || severityStr.includes('fatal')
    ? vscode.DiagnosticSeverity.Error
    : vscode.DiagnosticSeverity.Warning;

  const diagnostic = new vscode.Diagnostic(range, message, severity);
  diagnostic.source = 'gcc (lynx)';

  const existing = pendingDiagnostics.get(filePath) || [];
  existing.push(diagnostic);
  pendingDiagnostics.set(filePath, existing);
}

/**
 * Flush pending diagnostics to the collection.
 * Called on a debounced timer (every 200ms during build).
 */
export function flushDiagnostics(): void {
  const coll = getDiagnosticCollection();
  for (const [file, diags] of pendingDiagnostics) {
    const uri = vscode.Uri.file(file);
    const existing = coll.get(uri) || [];
    coll.set(uri, [...existing, ...diags]);
  }
  pendingDiagnostics.clear();
}

export function disposeDiagnosticCollection(): void {
  diagnosticCollection?.dispose();
  diagnosticCollection = null;
}
