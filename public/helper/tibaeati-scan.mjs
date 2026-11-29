#!/usr/bin/env node
// Tibaeati scanner helper. Run on a computer on the same network as the printer:
//   node tibaeati-scan.mjs [--scanner http://printer.local/eSCL]
// It finds the printer's network scanner (eSCL / AirScan), connects out to the Tibaeati relay and
// scans when the app asks. Needs Node 22+ and no packages. Scans pass through the relay in memory
// only; nothing is stored. Stop with Ctrl+C.
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const RELAY = process.env.TIBAEATI_URL ?? 'https://tibaeati.steam-game-vault.workers.dev';
const CONFIG = join(homedir(), '.tibaeati-scan.json');
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'; // Crockford base32
const CHUNK = 256 * 1024; // Under the relay's per-message limit.
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...args) => {
  console.log(new Date().toLocaleTimeString(), ...args);
};

/** 80 random bits as 16 Crockford base32 characters. */
export function newCode(bytes = randomBytes(10)) {
  let bits = 0n;
  for (const b of bytes) bits = (bits << 8n) | BigInt(b);
  let out = '';
  for (let i = 15; i >= 0; i -= 1) out += ALPHABET[Number((bits >> BigInt(i * 5)) & 31n)];
  return out;
}

export const formatCode = (code) => code.match(/.{4}/g).join('-');

async function loadCode() {
  try {
    const { code } = JSON.parse(await readFile(CONFIG, 'utf8'));
    if (/^[0-9A-HJKMNP-TV-Z]{16}$/.test(code)) return code;
  } catch {
    // First run or unreadable file: make a new code below.
  }
  const code = newCode();
  await writeFile(CONFIG, JSON.stringify({ code }), { mode: 0o600 });
  return code;
}

/** Runs `dns-sd` (macOS Bonjour) for a few seconds and returns its output. */
function dnsSd(args, ms) {
  return new Promise((resolve) => {
    let out = '';
    const child = spawn('dns-sd', args);
    child.stdout.on('data', (d) => (out += d));
    child.on('error', () => resolve(''));
    setTimeout(() => {
      child.kill();
      resolve(out);
    }, ms);
  });
}

async function discover() {
  const browse = await dnsSd(['-B', '_uscan._tcp', 'local.'], 3000);
  const names = [...browse.matchAll(/\sAdd\s+\d+\s+\d+\s+\S+\s+\S+\s+(.+)$/gm)].map((m) =>
    m[1].trim(),
  );
  for (const name of new Set(names)) {
    const info = await dnsSd(['-L', name, '_uscan._tcp', 'local.'], 2500);
    const at = /can be reached at (\S+?)\.?:(\d+)/.exec(info);
    if (!at) continue;
    const rs = /\brs=(\S+)/.exec(info)?.[1] ?? 'eSCL';
    return `http://${at[1]}:${at[2]}/${rs.replace(/^\//, '')}`;
  }
  return undefined;
}

// One line, no DocumentFormatExt: Brother firmware (DCP-T720DW) silently falls back to its
// defaults (200 dpi, Letter) when the settings contain line breaks or that element.
export function scanSettingsXml({ version, width, height, resolution, color }) {
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<scan:ScanSettings xmlns:scan="http://schemas.hp.com/imaging/escl/2011/05/03" xmlns:pwg="http://www.pwg.org/schemas/2010/12/sm">',
    `<pwg:Version>${version}</pwg:Version>`,
    `<pwg:ScanRegions><pwg:ScanRegion><pwg:Height>${height}</pwg:Height><pwg:Width>${width}</pwg:Width><pwg:XOffset>0</pwg:XOffset><pwg:YOffset>0</pwg:YOffset><pwg:ContentRegionUnits>escl:ThreeHundredthsOfInches</pwg:ContentRegionUnits></pwg:ScanRegion></pwg:ScanRegions>`,
    '<pwg:InputSource>Platen</pwg:InputSource>',
    `<scan:ColorMode>${color}</scan:ColorMode>`,
    `<scan:XResolution>${resolution}</scan:XResolution>`,
    `<scan:YResolution>${resolution}</scan:YResolution>`,
    '<pwg:DocumentFormat>image/jpeg</pwg:DocumentFormat>',
    '</scan:ScanSettings>',
  ].join('');
}

/** Reads what the scan needs from ScannerCapabilities: version, model and the platen size. */
export function parseCapabilities(xml) {
  const tag = (name, text = xml) => new RegExp(`<${name}>([^<]+)</${name}>`).exec(text)?.[1];
  const platen = /<scan:Platen>[\s\S]*?<\/scan:Platen>/.exec(xml)?.[0] ?? '';
  return {
    version: tag('pwg:Version') ?? '2.0',
    model: tag('pwg:MakeAndModel') ?? 'Scanner',
    width: Number(tag('scan:MaxWidth', platen) ?? 2550),
    height: Number(tag('scan:MaxHeight', platen) ?? 3507),
  };
}

class ScanError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

/** One flatbed scan over eSCL: create the job, then fetch its first document. */
async function scan(base, caps, { resolution, color }) {
  const body = scanSettingsXml({ ...caps, resolution, color });
  let created;
  // Right after a scan the device answers 500/503 for a moment before it takes the next job.
  for (let attempt = 0; ; attempt += 1) {
    created = await fetch(`${base}/ScanJobs`, {
      method: 'POST',
      headers: { 'content-type': 'text/xml' },
      body,
    }).catch(() => {
      throw new ScanError('scannerUnreachable');
    });
    await created.arrayBuffer().catch(() => undefined);
    if (created.status !== 500 && created.status !== 503) break;
    if (attempt === 20) throw new ScanError('busy');
    await sleep(1000);
  }
  const location = created.headers.get('location');
  if (created.status !== 201 || !location) throw new ScanError('scanner');
  const job = new URL(location, `${base}/`).href.replace(/\/$/, '');
  // The scanner answers 503 while the lamp warms up and the head moves.
  for (let attempt = 0; attempt < 120; attempt += 1) {
    const doc = await fetch(`${job}/NextDocument`);
    if (doc.status === 200) {
      const bytes = new Uint8Array(await doc.arrayBuffer());
      // The job stays open until NextDocument answers 404; until then new jobs get 503.
      await fetch(`${job}/NextDocument`)
        .then((r) => r.arrayBuffer())
        .catch(() => undefined);
      return { bytes, contentType: doc.headers.get('content-type') ?? 'image/jpeg' };
    }
    await doc.arrayBuffer().catch(() => undefined);
    if (doc.status !== 503) throw new ScanError('scanner');
    await sleep(1000);
  }
  throw new ScanError('timeout');
}

async function main() {
  const flag = process.argv.indexOf('--scanner');
  const base = (flag > 0 ? process.argv[flag + 1] : await discover())?.replace(/\/$/, '');
  if (!base) {
    console.error(
      'No network scanner found. Pass its address: node tibaeati-scan.mjs --scanner http://<printer>/eSCL',
    );
    process.exit(1);
  }
  const caps = parseCapabilities(await (await fetch(`${base}/ScannerCapabilities`)).text());
  const code = await loadCode();
  console.log(`\nTibaeati scanner helper\nScanner: ${caps.model} (${base})`);
  console.log(`Pairing code: ${formatCode(code)}`);
  console.log('In Tibaeati: Settings > Printer scanner, enter the code. Keep this window open.\n');

  let delay = 1000;
  let busy = false;
  for (;;) {
    await new Promise((done) => {
      const ws = new WebSocket(`${RELAY.replace(/^http/, 'ws')}/relay/agent`, {
        headers: { authorization: `Bearer ${code}` },
      });
      ws.binaryType = 'arraybuffer';
      let ping;
      ws.onopen = () => {
        delay = 1000;
        log('Connected to the relay.');
        ws.send(JSON.stringify({ type: 'hello', scanner: caps.model }));
        ping = setInterval(() => {
          ws.send('ping');
        }, 25_000);
      };
      ws.onmessage = async ({ data }) => {
        if (typeof data !== 'string' || data === 'pong') return;
        const message = JSON.parse(data);
        if (message.type !== 'scan') return;
        const reply = (body) => {
          ws.send(JSON.stringify({ ...body, id: message.id }));
        };
        if (busy) {
          reply({ type: 'error', code: 'busy' });
          return;
        }
        busy = true;
        log(`Scanning at ${message.resolution} dpi…`);
        try {
          const { bytes, contentType } = await scan(base, caps, message);
          reply({ type: 'result', contentType, size: bytes.byteLength });
          for (let i = 0; i < bytes.byteLength; i += CHUNK) ws.send(bytes.subarray(i, i + CHUNK));
          reply({ type: 'done' });
          log(`Sent ${(bytes.byteLength / 1024 / 1024).toFixed(1)} MB.`);
        } catch (error) {
          log('Scan failed:', error.code ?? error.message);
          reply({ type: 'error', code: error.code ?? 'scanner' });
        } finally {
          busy = false;
        }
      };
      ws.onclose = (event) => {
        clearInterval(ping);
        if (event.code === 4000) log('Another helper took over this code.');
        done();
      };
      ws.onerror = () => undefined; // onclose follows and reconnects.
    });
    log(`Relay connection lost; retrying in ${delay / 1000}s.`);
    await sleep(delay);
    delay = Math.min(delay * 2, 30_000);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main();
