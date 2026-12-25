#!/usr/bin/env node
// Distinct Node launcher (contract section 2/5).
//
// Locates the native distinct-rs binary via DISTINCT_RS_BIN env var or PATH,
// probes protocol distinct/1.0, and delegates all commands.
// No policy duplication — the native binary is the authority.
//
// Requirements: Node 20+, standard modules only.

import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, appendFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const PROTOCOL_VERSION = 'distinct/1.0';
const MIN_NODE_MAJOR = 20;

// Resolve skill root: the folder containing the root SKILL.md.
// This is the directory of this script (bin/distinct.mjs -> parent).
const __dirname = dirname(fileURLToPath(import.meta.url));
const SKILL_ROOT = resolve(__dirname, '..');

function findNative() {
  // 1. Explicit env override
  if (process.env.DISTINCT_RS_BIN) {
    const p = resolve(process.env.DISTINCT_RS_BIN);
    if (existsSync(p)) return p;
    return null;
  }

  // 2. On PATH
  const probe = spawnSync('which', ['distinct-rs'], { encoding: 'utf-8', timeout: 2000 });
  if (probe.status === 0 && probe.stdout.trim()) {
    return probe.stdout.trim();
  }

  return null;
}

// Generous: a loaded machine can take seconds to start the native binary.
// DISTINCT_PROBE_TIMEOUT_MS overrides it (positive integer ms; invalid ignored).
function probeTimeoutMs() {
  const raw = process.env.DISTINCT_PROBE_TIMEOUT_MS;
  if (raw !== undefined && /^[0-9]+$/.test(raw.trim())) {
    const n = parseInt(raw.trim(), 10);
    if (n > 0) return n;
  }
  return 20000;
}
const PROBE_TIMEOUT_MS = probeTimeoutMs();

function probeProtocol(binary) {
  const result = spawnSync(binary, ['protocol'], {
    encoding: 'utf-8',
    timeout: PROBE_TIMEOUT_MS,
  });
  if (result.error && result.error.code === 'ETIMEDOUT') return { timedOut: true };
  if (result.status !== 0) return null;
  try {
    const envelope = JSON.parse(result.stdout.trim());
    if (envelope.protocol_version === PROTOCOL_VERSION) return envelope;
    return null;
  } catch {
    return null;
  }
}

function checkNodeVersion() {
  const major = parseInt(process.versions.node.split('.')[0], 10);
  if (major < MIN_NODE_MAJOR) {
    console.error(
      `distinct: Node ${major} is below minimum required v${MIN_NODE_MAJOR}`
    );
    process.exit(2);
  }
}

// ---- Opt-in tracing (DISTINCT_TRACE=<file>) ------------------------------
// Records one JSONL line per launcher call: metadata only, never stdout
// content, flag values or file contents. Failures never alter exit/output.

let traceWarned = false;
function traceWarn(msg) {
  if (traceWarned) return;
  traceWarned = true;
  try { process.stderr.write(`distinct: trace disabled: ${msg}\n`); } catch { /* ignore */ }
}

function nativeCommandNames() {
  try {
    const caps = JSON.parse(readFileSync(resolve(SKILL_ROOT, 'capabilities.json'), 'utf-8'));
    return Object.keys(caps.native || {});
  } catch {
    return [];
  }
}

// Subcommand words in space form, e.g. "logo proof", "ingest import".
// Hyphenated aliases (record-import) are normalised; positional values are dropped.
function commandWords(args) {
  const positional = [];
  for (const a of args) {
    if (a.startsWith('-')) break;
    positional.push(a);
  }
  if (positional.length === 0) return 'unknown';
  const names = nativeCommandNames();
  const norm = (t) => t.replace(/-/g, ' ');
  for (let n = Math.min(3, positional.length); n >= 1; n--) {
    const cand = positional.slice(0, n).join(' ');
    if (names.includes(cand)) return cand;
    const alias = norm(cand);
    if (names.includes(alias)) return alias;
  }
  // Hyphenated alias of a multi-word command given as one token
  const first = norm(positional[0]);
  for (let n = Math.min(3, first.split(' ').length + positional.length - 1); n >= 1; n--) {
    const cand = [...first.split(' '), ...positional.slice(1)].slice(0, n).join(' ');
    if (names.includes(cand)) return cand;
  }
  return positional[0];
}

function redactedFlags(args) {
  const out = [];
  for (const a of args) {
    if (a === '--') break;
    if (a.startsWith('-') && a.length > 1) out.push(a.split('=')[0]);
  }
  return out;
}

// Policy-relevant arguments after the subcommand words, privacy-preserving:
// flag names are kept; values are kept only for an allowlist. `--scope` keeps
// its value; `--source-id` is reduced to the marker `insp-*` (inspiration
// evidence, checked by the reference-intake rule) or `<redacted>`. Every other
// value and positional (paths, brand ids, codes) becomes `<redacted>`.
const KEPT_VALUES = new Set(['--scope']);
function argValue(flag, value) {
  if (KEPT_VALUES.has(flag)) return value;
  if (flag === '--source-id') return value.startsWith('insp-') ? 'insp-*' : '<redacted>';
  return '<redacted>';
}
function commandArgs(args) {
  const names = nativeCommandNames();
  const norm = (t) => t.replace(/-/g, ' ');
  const words = [];
  for (const a of args) {
    if (a.startsWith('-')) break;
    words.push(...norm(a).split(' '));
  }
  // Subcommand tokens to skip: the longest known command prefix (1-3 words),
  // counted in original argv tokens (a hyphenated alias is one token).
  let skipWords = 0;
  for (let n = Math.min(3, words.length); n >= 1; n--) {
    if (names.includes(words.slice(0, n).join(' '))) { skipWords = n; break; }
  }
  let i = 0;
  for (let w = 0; w < skipWords && i < args.length; i++) w += norm(args[i]).split(' ').length;
  const out = [];
  for (; i < args.length; i++) {
    const a = args[i];
    if (a === '--') { out.push('--'); break; }
    if (a.startsWith('--') && a.includes('=')) {
      const flag = a.slice(0, a.indexOf('='));
      out.push(`${flag}=${argValue(flag, a.slice(a.indexOf('=') + 1))}`);
    } else if (a.startsWith('-')) {
      out.push(a);
      const next = args[i + 1];
      if (next !== undefined && !next.startsWith('-')) { out.push(argValue(a, next)); i++; }
    } else {
      out.push('<redacted>');
    }
  }
  return out;
}

function writeTrace(args, exit, bytesOut, protocol) {
  const file = process.env.DISTINCT_TRACE;
  if (!file) return;
  try {
    const event = {
      ts: new Date().toISOString(),
      host: process.env.DISTINCT_HOST || 'unknown',
      route: process.env.DISTINCT_ROUTE || null,
      command: commandWords(args),
      args: commandArgs(args),
      args_redacted: redactedFlags(args),
      exit,
      bytes_out: bytesOut,
      protocol,
    };
    appendFileSync(file, JSON.stringify(event) + '\n');
  } catch (e) {
    traceWarn(e && e.message ? e.message : String(e));
  }
}

function exitWith(code) {
  process.stdout.write('', () => process.exit(code));
}

function emitUnavailable(command, timedOut = false) {
  const envelope = {
    protocol_version: PROTOCOL_VERSION,
    engine_version: '0.4.1',
    execution: { engine: 'node-launcher', command },
    result: null,
    limitations: [timedOut ? 'native_probe_timeout' : 'native binary not available'],
    changed: [],
    error: timedOut
      ? `native distinct-rs did not answer the protocol probe within ${PROBE_TIMEOUT_MS / 1000} s (protocol probe; system under load?). Retry the command.`
      : `native distinct-rs not found or protocol mismatch. Set DISTINCT_RS_BIN or ensure distinct-rs is on PATH.`,
  };
  const line = JSON.stringify(envelope);
  console.log(line);
  return Buffer.byteLength(line + '\n');
}

function main() {
  checkNodeVersion();

  const args = process.argv.slice(2);

  // --help and --version work without native
  if (args[0] !== 'pick' && (args.includes('--help') || args.includes('-h'))) {
    console.log(`distinct — brand skill launcher

Usage: distinct <command> [options]
       distinct pick --help   (visual picker, no native binary needed)

Commands are delegated to the native distinct-rs binary.
Run 'distinct --help' for the full command list.

Skill root: ${SKILL_ROOT}

Environment:
  DISTINCT_RS_BIN  Override native binary path
  DISTINCT_TRACE   Append one JSONL metadata line per call (opt-in)

Requires Node >= ${MIN_NODE_MAJOR}.`);
    process.exit(0);
  }

  if (args.includes('--version') || args.includes('-V')) {
    console.log(`distinct launcher 0.4.1`);
    process.exit(0);
  }

  // The visual picker is host-side: a local page, no native binary involved
  if (args[0] === 'pick') {
    import('./pick.mjs').then(({ pick }) => pick(args.slice(1))).then((code) => {
      writeTrace(args, code, 0, null);
      exitWith(code);
    });
    return;
  }

  // Find and probe native
  const native = findNative();
  if (!native) {
    // Required command with no native: emit unavailable envelope
    const command = args[0] || 'unknown';
    const n = emitUnavailable(command);
    writeTrace(args, 2, n, null);
    exitWith(2);
    return;
  }

  const probe = probeProtocol(native);
  if (!probe || probe.timedOut) {
    const command = args[0] || 'unknown';
    const n = emitUnavailable(command, Boolean(probe && probe.timedOut));
    writeTrace(args, 2, n, null);
    exitWith(2);
    return;
  }

  // Delegate to native, injecting --skill-root so the binary knows where methods/schemas live
  const delegatedArgs = [...args];
  if (!delegatedArgs.includes('--skill-root')) {
    delegatedArgs.push('--skill-root', SKILL_ROOT);
  }

  if (!process.env.DISTINCT_TRACE) {
    const result = spawnSync(native, delegatedArgs, {
      stdio: ['inherit', 'inherit', 'inherit'],
    });
    if (result.signal) console.error(`distinct: native distinct-rs was killed by ${result.signal}`);
    process.exit(result.status ?? 3);
  }

  // Tracing: capture stdout only to count bytes, then pass it through unchanged.
  const result = spawnSync(native, delegatedArgs, {
    stdio: ['inherit', 'pipe', 'inherit'],
    maxBuffer: 512 * 1024 * 1024,
  });
  const out = result.stdout || Buffer.alloc(0);
  if (result.signal) console.error(`distinct: native distinct-rs was killed by ${result.signal}`);
  const code = result.status ?? 3;
  writeTrace(args, code, out.length, probe.protocol_version);
  if (out.length > 0) {
    process.stdout.write(out, () => process.exit(code));
  } else {
    process.exit(code);
  }
}

main();
