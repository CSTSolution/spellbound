/**
 * Asset test: the deployment files keep their promises.
 *
 * This test reads the disk (the same read-only exception as the voice and PWA
 * asset tests): the thing under test is the committed files in `deploy/`.
 * It parses the compose file with plain text rules, so it needs no YAML library.
 *
 * The three patterns that must not appear (a key prefix, a home path of a
 * developer's computer) are written in pieces, so this file does not contain
 * them itself. It is also skipped by the scan.
 *
 * Refs: DEPLOY-2.2, DEPLOY-2.3, DEPLOY-3.1, DEPLOY-3.2, DEPLOY-6.1.
 */

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const DEPLOY = dirname(fileURLToPath(import.meta.url));
const SELF = 'deploy-files.test.ts';
const SERVICES = ['spellbound-net', 'spellbound', 'spellbound-voice'] as const;

const compose = readFileSync(join(DEPLOY, 'docker-compose.yml'), 'utf8');
const caddyfile = readFileSync(join(DEPLOY, 'Caddyfile.spellbound'), 'utf8');

/** The text of one service: from `  name:` to the next two-space key or the next top-level key. */
function serviceBlock(name: string): string {
  const lines = compose.split('\n');
  const start = lines.findIndex((l) => l === `  ${name}:`);
  expect(start, `service ${name} exists`).toBeGreaterThanOrEqual(0);
  const out: string[] = [];
  for (let i = start + 1; i < lines.length; i += 1) {
    const line = lines[i] ?? '';
    if (/^ {2}\S/.test(line) || /^\S/.test(line)) break;
    out.push(line);
  }
  return out.join('\n');
}

function deployFiles(dir: string = DEPLOY, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === SELF) continue;
    const full = resolve(dir, name);
    if (statSync(full).isDirectory()) deployFiles(full, out);
    else out.push(full);
  }
  return out;
}

describe('docker-compose.yml', () => {
  it('has the three services', () => {
    for (const name of SERVICES) expect(serviceBlock(name).length).toBeGreaterThan(0);
  });

  it('gives every service a mem_limit', () => {
    for (const name of SERVICES) {
      expect(serviceBlock(name), name).toMatch(/^ {4}mem_limit: \S+/m);
    }
  });

  it('gives the voice service 1g of memory and of memory plus swap', () => {
    const voice = serviceBlock('spellbound-voice');
    expect(voice).toMatch(/^ {4}mem_limit: 1g$/m);
    expect(voice).toMatch(/^ {4}memswap_limit: 1g$/m);
  });

  it('publishes no ports', () => {
    expect(compose).not.toMatch(/^\s*ports:/m);
  });

  it('joins the external network and shares one network namespace', () => {
    expect(compose).toMatch(/^ {2}cst_default:\n {4}external: true$/m);
    expect(serviceBlock('spellbound')).toMatch(/network_mode: service:spellbound-net/);
    expect(serviceBlock('spellbound-voice')).toMatch(/network_mode: service:spellbound-net/);
  });
});

describe('Node version', () => {
  it('uses the version in .nvmrc as the Node tag in Dockerfile.api', () => {
    const nvmrc = readFileSync(join(DEPLOY, '..', '.nvmrc'), 'utf8').trim();
    const dockerfile = readFileSync(join(DEPLOY, 'Dockerfile.api'), 'utf8');
    expect(nvmrc).toMatch(/^\d+\.\d+\.\d+$/);
    expect(dockerfile).toMatch(new RegExp(`^FROM node:${nvmrc.replace(/\./g, '\\.')}`, 'm'));
  });
});

describe('Caddyfile.spellbound', () => {
  it('sets X-Client-IP from the client address', () => {
    expect(caddyfile).toMatch(/header_up X-Client-IP \{client_ip\}/);
  });

  it('compresses responses', () => {
    expect(caddyfile).toMatch(/^\s*encode\b/m);
  });

  it('has no fallback to the shell', () => {
    expect(caddyfile).not.toMatch(/try_files/);
  });

  it('waits for a restarting upstream', () => {
    expect(caddyfile).toMatch(/lb_try_duration 15s/);
    expect(caddyfile).toMatch(/lb_try_interval 500ms/);
  });
});

describe('public repository hygiene', () => {
  const files = deployFiles();
  const keyPrefix = 'sk-' + 'ant';
  const macHome = '/Us' + 'ers/';
  const ipv4 = /\b(?:\d{1,3}\.){3}\d{1,3}\b/g;
  const allowedIps = new Set(['127.0.0.1', '0.0.0.0']);

  it('finds the deployment files', () => {
    expect(files.length).toBeGreaterThanOrEqual(7);
  });

  it('contains no key-shaped text', () => {
    const bad = files.filter((f) => readFileSync(f, 'utf8').includes(keyPrefix));
    expect(bad).toEqual([]);
  });

  it('contains no IPv4 address except 127.0.0.1 and 0.0.0.0', () => {
    const bad: string[] = [];
    for (const f of files) {
      for (const m of readFileSync(f, 'utf8').matchAll(ipv4)) {
        if (!allowedIps.has(m[0])) bad.push(`${f}: ${m[0]}`);
      }
    }
    expect(bad).toEqual([]);
  });

  it('contains no path from a developer computer', () => {
    const bad = files.filter((f) => readFileSync(f, 'utf8').includes(macHome));
    expect(bad).toEqual([]);
  });
});
