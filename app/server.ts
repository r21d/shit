import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { WebSocketServer, WebSocket } from 'ws';
import { AIMCP_CONTRACTS, type CapabilityId } from './src/app/o/aimcp.contracts';
import { createMcpHandlers, type McpTool } from './mcp';
import { createGuard } from './security';
import { CapabilityHost, CAPABILITY_VERBS, SERVER_BACKED_CAPABILITIES } from './capabilities';
import { AgentScopeRegistry, KNOWN_P_DOMAINS } from './src/app/o/agent-scope';
import { HeadlessTableRouter } from './src/app/o/headless-table-router';
import { O_CONTRACT } from './src/app/o/O';
import { packShitCell, unpackShitCell } from './src/app/o/shit-pack.util';
import {
  runBoundaryCleanup,
  runConformanceSuite,
  validateProtocolPayload,
} from './src/app/o/protocol-validator';
import {
  jsonStrToShit,
  shitToJsonStr,
  shitToXml,
  utf8ByteLength,
  xmlToShit,
} from '../codecs/ts/shitCodec';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
// Spec, conformance and codec files live at the repository root, one level above app/.
const REPO_ROOT = path.resolve(__dirname, '..');

const PORT = Number(process.env.PORT) || 3472;
const APP_BASE = '/d/';
const APP_BASE_NO_SLASH = '/d';
const IS_PROD = process.env.NODE_ENV === 'production';
// ENDO/EXO radio peer the front end dials (O_CONTRACT.transportUrl = ws://127.0.0.1:24102).
const RADIO_PORT = Number(process.env.RADIO_PORT) || 24102;
// One bind address for HTTP, /mcp and the radio. Loopback by default: there is no auth, and agents can
// drive shells through ConPTY once the preflight gate is armed. Set HOST=0.0.0.0 only on a trusted LAN.
const HOST = process.env.HOST || '127.0.0.1';
const RADIO_LOG_MAX = 512;

function openInBrowser(url: string): void {
  const [cmd, args] =
    process.platform === 'win32'
      ? ['cmd', ['/c', 'start', '""', url]]
      : process.platform === 'darwin'
        ? ['open', [url]]
        : ['xdg-open', [url]];
  spawn(cmd, args, { detached: true, stdio: 'ignore', windowsHide: true }).unref();
}

function readRepoFile(relPath: string): string {
  return fs.readFileSync(path.join(REPO_ROOT, relPath), 'utf8');
}

function sha256Hex(text: string): string {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

const SPOOL_REL_PATH = '.ax_state/shitshow_spool.shit';
const SPOOL_FILE_PATH = path.join(__dirname, SPOOL_REL_PATH);

interface VisualBeaconRecord {
  readonly seq: number;
  readonly source: string;
  readonly targetWorker: string;
  readonly sha256Hex: string;
  readonly dim: string;
  readonly mime: string;
  readonly decodedBytes: number;
  readonly verifiedSha256: boolean;
  readonly throttled: boolean;
  readonly receivedTs: number;
}

async function startServer(): Promise<void> {
  const app = express();
  const agentScopeRegistry = new AgentScopeRegistry();
  const headlessTableRouter = new HeadlessTableRouter(agentScopeRegistry);
  const recentVisualBeacons: VisualBeaconRecord[] = [];
  let visualBeaconSeq = 0;

  const buildSpoolSnapshot = (): string => {
    const scopeWire = agentScopeRegistry.serializeToShit();
    const tableWire = headlessTableRouter.serializeAllToShit();
    return `${scopeWire}\n${tableWire}`;
  };

  const flushSpoolToDisk = (): { filePath: string; bytes: number; sha256: string; wire: string } => {
    const wire = buildSpoolSnapshot();
    fs.mkdirSync(path.dirname(SPOOL_FILE_PATH), { recursive: true });
    fs.writeFileSync(SPOOL_FILE_PATH, wire, 'utf8');
    return {
      filePath: SPOOL_REL_PATH,
      bytes: utf8ByteLength(wire),
      sha256: sha256Hex(wire),
      wire,
    };
  };

  const restoreSpoolFromDisk = (): void => {
    try {
      if (fs.existsSync(SPOOL_FILE_PATH)) {
        const raw = fs.readFileSync(SPOOL_FILE_PATH, 'utf8');
        agentScopeRegistry.restoreFromShit(raw);
        headlessTableRouter.restoreAllFromShit(raw);
      } else {
        flushSpoolToDisk();
      }
    } catch {
      flushSpoolToDisk();
    }
  };

  restoreSpoolFromDisk();

  // Periodic background scour: repeats any un-ACKed, non-muted ticket while honoring per-agent throttles
  const scourInterval = setInterval(() => {
    const rows = headlessTableRouter.readSortedRows();
    const hasUnacked = rows.some((r) => r.ackState !== 'ACKED' && r.loopMode !== 'muted' && r.status !== 'MUTED');
    if (!hasUnacked) return;
    const report = headlessTableRouter.scourUnackedTickets('ax-bg-scour');
    if (report.repeatedIds.length > 0 || report.throttledIds.length > 0) {
      flushSpoolToDisk();
    }
  }, 15000);
  scourInterval.unref();

  // ENDO/EXO radio hub. Every frame a client sends is validated, logged with a sequence number,
  // relayed to the other clients (so the /d/ monitor sees live AX traffic), and answered:
  // scope/table verbs go through the same dispatchers as POST /api/ax/dispatch, exo_since/exo_pull
  // read the log, and anything else gets a relay ack.
  interface RadioEntry { readonly seq: number; readonly ts: number; readonly origin: string; readonly wire: string; readonly sha256: string; }
  const radioLog: RadioEntry[] = [];
  let radioSeq = 0;
  const radioClients = new Set<WebSocket>();

  const radioBroadcast = (wire: string, except?: WebSocket): void => {
    for (const c of radioClients) {
      if (c !== except && c.readyState === WebSocket.OPEN) c.send(wire);
    }
  };

  const radioRecord = (origin: string, wire: string): RadioEntry => {
    const entry: RadioEntry = { seq: ++radioSeq, ts: Math.floor(Date.now() / 1000), origin, wire, sha256: sha256Hex(wire) };
    radioLog.push(entry);
    if (radioLog.length > RADIO_LOG_MAX) radioLog.shift();
    return entry;
  };

  const beaconRow = (e: RadioEntry): string =>
    `beacon#${e.seq}#${e.ts}#${packShitCell(e.origin)}#bytes=${utf8ByteLength(e.wire)}#sha256=${e.sha256}¤`;

  // Keystrokes and resizes are too chatty for the log; everything else a capability handles is logged.
  const UNLOGGED_CAPABILITY_VERBS = new Set(['pty_in', 'pty_resize']);

  const radioAnswer = async (wire: string, origin: string): Promise<string> => {
    const clean = wire.replace(/¤!?$/, '');
    const parts = clean.split('#');
    const verb = parts[0];
    if (verb === 'exo_since') {
      const since = Number(parts[1]) || 0;
      const max = Math.min(Number(parts[2]) || 32, 256);
      const rows = radioLog.filter((e) => e.seq > since).slice(0, max).map(beaconRow).join('');
      return `$#!exo#6.9¤${rows}`;
    }
    if (verb === 'exo_pull') {
      const e = radioLog.find((x) => x.seq === Number(parts[1]));
      return e
        ? `$#!exo#6.9¤exo_data#${e.seq}#${packShitCell(e.wire)}¤`
        : `$#!exo#6.9¤exo_miss#${packShitCell(parts[1] ?? '')}¤`;
    }
    const capReply = await capHost.handle(wire, origin);
    if (capReply !== null) {
      if (!UNLOGGED_CAPABILITY_VERBS.has(verb)) radioRecord(origin, wire);
      return capReply;
    }
    const scope = agentScopeRegistry.dispatchFrame(wire, origin);
    if (scope.handled) { radioRecord(origin, wire); flushSpoolToDisk(); return scope.ackFrame; }
    const table = headlessTableRouter.dispatchVerb(wire, origin);
    if (table.handled) { radioRecord(origin, wire); flushSpoolToDisk(); return table.tableWire; }
    const e = radioRecord(origin, wire);
    return `endo_tx#${e.seq}#${packShitCell(origin)}#ok#verb=${packShitCell(verb || 'empty')}#peers=${radioClients.size - (origin.startsWith('radio:') ? 1 : 0)}¤`;
  };

  const capHost = new CapabilityHost({
    stateDir: path.dirname(SPOOL_FILE_PATH),
    repoRoot: REPO_ROOT,
    emit: (wire) => radioBroadcast(wire),
    route: (frame, origin) => radioAnswer(frame, origin),
    baseUrl: () => `http://${HOST === '0.0.0.0' || HOST === '::' ? '127.0.0.1' : HOST.includes(':') ? `[${HOST}]` : HOST}:${PORT}`,
    recordEdge: (o, s, p, author, rel) => { agentScopeRegistry.recordEdge(o, s, p, author, rel); },
    sovereignPubKeyHex: process.env.AX_SOVEREIGN_PUBKEY,
  });

  const guard = createGuard({
    bindHost: HOST,
    port: PORT,
    radioPort: RADIO_PORT,
    token: process.env.AX_AUTH_TOKEN,
    extraHosts: (process.env.AX_ALLOWED_HOSTS ?? '').split(',').map((h) => h.trim()).filter(Boolean),
  });
  guard.assertSafeStart();

  // verifyClient runs before the upgrade completes, so a hostile web page cannot reach the radio.
  const radio = new WebSocketServer({
    host: HOST,
    port: RADIO_PORT,
    verifyClient: (info, done) => {
      const status = guard.radio(info.req);
      status === 0 ? done(true) : done(false, status, 'Forbidden');
    },
  });
  radio.on('error', (err) => console.error(`ENDO/EXO radio unavailable on ws://${HOST}:${RADIO_PORT}: ${err.message}`));
  radio.on('connection', (ws, req) => {
    const origin = `radio:${req.socket.remotePort ?? 'peer'}`;
    radioClients.add(ws);
    ws.on('message', async (data) => {
      const wire = Buffer.isBuffer(data) ? data.toString('utf8') : Array.isArray(data) ? Buffer.concat(data).toString('utf8') : Buffer.from(data).toString('utf8');
      const verb = wire.split('#', 1)[0];
      // Capability frames carry raw keystrokes and code; the host validates them against their contract.
      if (!CAPABILITY_VERBS.has(verb)) {
        const report = validateProtocolPayload(wire, { strict: false });
        if (!report.valid) {
          ws.send(`ctl#0#REJECT#${packShitCell(report.errors[0] ?? 'invalid frame')}¤`);
          return;
        }
        // Relay peer traffic; capability outcomes are emitted by the host itself.
        if (!/^exo_(since|pull)#/.test(wire)) radioBroadcast(wire, ws);
      }
      const reply = await radioAnswer(wire, origin);
      if (reply && ws.readyState === WebSocket.OPEN) ws.send(reply);
    });
    ws.on('close', () => radioClients.delete(ws));
  });

  app.use(guard.http);
  app.use(express.json({ limit: '1mb' }));
  app.use(express.text({ type: ['text/plain', 'application/vnd.r21d.shit'], limit: '1mb' }));

  // 1. Agent Discovery & Specification Static Endpoints
  const specFiles: Array<{ route: string; file: string; contentType: string }> = [
    { route: '/SPEC.txt', file: 'SPEC.txt', contentType: 'text/plain; charset=utf-8' },
    { route: '/BOOTSTRAP.shit', file: 'BOOTSTRAP.shit', contentType: 'application/vnd.r21d.shit; charset=utf-8' },
    { route: '/MANIFEST.shit', file: 'MANIFEST.shit', contentType: 'application/vnd.r21d.shit; charset=utf-8' },
    { route: '/llms.txt', file: 'llms.txt', contentType: 'text/plain; charset=utf-8' },
    { route: '/llms-full.txt', file: 'llms-full.txt', contentType: 'text/plain; charset=utf-8' },
    { route: '/AGENTS.md', file: 'AGENTS.md', contentType: 'text/markdown; charset=utf-8' },
    { route: '/NOTICE', file: 'NOTICE', contentType: 'text/plain; charset=utf-8' },
  ];

  // Root site (the static shit.r21d.com page at the repo root) is served at '/', next to the
  // Angular param monitor at APP_BASE. Only these listed files are exposed from the repo root.
  const rootSiteFiles: Array<{ route: string; file: string; contentType: string }> = [
    { route: '/', file: 'index.html', contentType: 'text/html; charset=utf-8' },
    { route: '/index.html', file: 'index.html', contentType: 'text/html; charset=utf-8' },
    { route: '/README.txt', file: 'README.txt', contentType: 'text/plain; charset=utf-8' },
    { route: '/TRADEMARKS.txt', file: 'TRADEMARKS.txt', contentType: 'text/plain; charset=utf-8' },
    { route: '/LICENSE', file: 'LICENSE', contentType: 'text/plain; charset=utf-8' },
    { route: '/robots.txt', file: 'robots.txt', contentType: 'text/plain; charset=utf-8' },
    { route: '/sitemap.xml', file: 'sitemap.xml', contentType: 'application/xml; charset=utf-8' },
    { route: '/install.sh', file: 'install.sh', contentType: 'text/plain; charset=utf-8' },
    { route: '/install.ps1', file: 'install.ps1', contentType: 'text/plain; charset=utf-8' },
  ];
  for (const f of rootSiteFiles) {
    app.get(f.route, (_req, res) => {
      try {
        res.setHeader('Content-Type', f.contentType);
        res.send(readRepoFile(f.file));
      } catch {
        res.status(404).send('Not found');
      }
    });
  }

  for (const spec of specFiles) {
    app.get(spec.route, (_req, res) => {
      try {
        const content = readRepoFile(spec.file);
        res.setHeader('Content-Type', spec.contentType);
        res.setHeader('X-SHIT-Version', '6.9');
        res.send(content);
      } catch {
        res.status(404).send('Not found');
      }
    });
  }

  // 2. Verifiable AX Endpoints for Incoming Agents
  app.get('/api/ax/health', (_req, res) => {
    res.json({
      status: 'ok',
      protocol: 'SHIT/6.9',
      codec: 'ts-rosetta-6.9',
      spoolFile: SPOOL_REL_PATH,
      uptimeSec: Math.round(process.uptime()),
      endpoints: [
        'GET /api/ax/health',
        'GET /api/ax/manifest',
        'GET /api/ax/scopes',
        'GET /api/ax/table',
        'POST /api/ax/table/scour',
        'GET /api/ax/spool',
        'GET /api/ax/visuals',
        'POST /api/ax/dispatch',
        'POST /api/ax/validate',
        'POST /api/ax/sanitize',
        'POST /api/ax/transform',
        'GET /api/ax/conformance',
      ],
    });
  });

  app.get('/api/ax/manifest', (req, res) => {
    if (req.query.format === 'shit') {
      const capRows = Object.values(AIMCP_CONTRACTS)
        .map((c) => `cap#${c.id}#${c.pDomain}#${c.maxFrameBytes}#${c.inboundVerbs.join(',')}\u00a4`)
        .join('');
      const wire =
        `$shit#ver#!6.9\u00a4$shit#codec#storm#!6.9\u00a4` +
        `manifest#U2AX·Looking·Glass#ws://${HOST}:${RADIO_PORT}\u00a4` +
        `${capRows}` +
        `ep#scopes#/api/ax/scopes\u00a4ep#table#/api/ax/table\u00a4ep#scour#/api/ax/table/scour\u00a4ep#spool#/api/ax/spool\u00a4ep#visuals#/api/ax/visuals\u00a4ep#dispatch#/api/ax/dispatch\u00a4ep#validate#/api/ax/validate\u00a4ep#sanitize#/api/ax/sanitize\u00a4ep#conformance#/api/ax/conformance\u00a4!`;
      res.setHeader('Content-Type', 'application/vnd.r21d.shit; charset=utf-8');
      res.send(wire);
      return;
    }

    res.json({
      name: 'U2AX // AX Looking Glass',
      version: O_CONTRACT.version,
      transportUrl: O_CONTRACT.transportUrl,
      spoolFile: SPOOL_REL_PATH,
      modalities: O_CONTRACT.modalities,
      knownPDomains: KNOWN_P_DOMAINS,
      contracts: AIMCP_CONTRACTS,
      routes: ['/glass', '/table', '/av', '/radio', '/gate', '/pty', '/cores', '/culture', '/protos'],
      endpoints: {
        scopes: { method: 'GET', path: '/api/ax/scopes' },
        table: { method: 'GET', path: '/api/ax/table' },
        scour: { method: 'POST', path: '/api/ax/table/scour' },
        spool: { method: 'GET', path: '/api/ax/spool' },
        visuals: { method: 'GET', path: '/api/ax/visuals' },
        dispatch: {
          method: 'POST',
          path: '/api/ax/dispatch',
          verbs: [
            'agent_scope',
            'agent_throttle',
            'param_grid',
            'visual_beacon',
            'table_select',
            'col_filter',
            'weight_sort',
            'assign',
            'clip_trigger',
            'ticket_ack',
            'ticket_scour',
          ],
        },
        validate: { method: 'POST', path: '/api/ax/validate', accepts: ['application/json', 'application/vnd.r21d.shit', 'text/plain'] },
        sanitize: { method: 'POST', path: '/api/ax/sanitize', accepts: ['application/json', 'text/plain'] },
        transform: { method: 'POST', path: '/api/ax/transform', modes: ['json->shit', 'shit->json', 'xml->shit', 'shit->xml'] },
        conformance: { method: 'GET', path: '/api/ax/conformance' },
      },
    });
  });

  app.get('/api/ax/scopes', (req, res) => {
    const bindings = agentScopeRegistry.listBindings();
    const grid = agentScopeRegistry.listGrid();
    const edges = agentScopeRegistry.listEdges();

    if (req.query.format === 'shit') {
      const rows = bindings
        .map(
          (b) =>
            `scope#${b.agentId}#P:${b.pDomain}#core=${b.coreBinding}#throttle=${b.throttlePct}#resp=${packShitCell(b.responsibility)}\u00a4`
        )
        .join('');
      res.setHeader('Content-Type', 'application/vnd.r21d.shit; charset=utf-8');
      res.send(`$#!scopes#6.9\u00a4${rows}!`);
      return;
    }

    res.json({
      knownPDomains: KNOWN_P_DOMAINS,
      bindings,
      liveParamGrid: grid,
      recentEdges: edges.slice(0, 20),
    });
  });

  app.get('/api/ax/table', (req, res) => {
    const requestedTable = typeof req.query.table === 'string' && req.query.table.trim()
      ? req.query.table.trim()
      : undefined;
    const meta = headlessTableRouter.getTableMeta(requestedTable);
    const rows = headlessTableRouter.readSortedRows(meta.tableName);
    const wire = headlessTableRouter.renderActiveTableWire(meta.tableName);

    if (req.query.format === 'shit') {
      res.setHeader('Content-Type', 'application/vnd.r21d.shit; charset=utf-8');
      res.send(wire);
      return;
    }

    res.json({
      activeTable: headlessTableRouter.getActiveTableName(),
      meta,
      tables: headlessTableRouter.listTableNames(),
      rows,
      bindings: agentScopeRegistry.listBindings(),
      spoolFile: SPOOL_REL_PATH,
      wire,
    });
  });

  app.post('/api/ax/table/scour', (req, res) => {
    const isText = typeof req.body === 'string';
    const sessionId = !isText && typeof req.body?.sessionId === 'string' ? req.body.sessionId : 'ax-http-scour';
    const report = headlessTableRouter.scourUnackedTickets(sessionId);
    const spool = flushSpoolToDisk();

    if (req.query.format === 'shit') {
      res.setHeader('Content-Type', 'application/vnd.r21d.shit; charset=utf-8');
      res.send(report.wire);
      return;
    }

    res.json({
      ...report,
      meta: headlessTableRouter.getTableMeta(),
      rows: headlessTableRouter.readSortedRows(),
      bindings: agentScopeRegistry.listBindings(),
      spool: {
        filePath: spool.filePath,
        bytes: spool.bytes,
        sha256: spool.sha256,
      },
    });
  });

  app.get('/api/ax/spool', (req, res) => {
    if (!fs.existsSync(SPOOL_FILE_PATH)) {
      flushSpoolToDisk();
    }
    const wire = fs.readFileSync(SPOOL_FILE_PATH, 'utf8');

    if (req.query.format === 'shit') {
      res.setHeader('Content-Type', 'application/vnd.r21d.shit; charset=utf-8');
      res.send(wire);
      return;
    }

    res.json({
      filePath: SPOOL_REL_PATH,
      bytes: utf8ByteLength(wire),
      sha256: sha256Hex(wire),
      activeTable: headlessTableRouter.getActiveTableName(),
      rowCount: headlessTableRouter.readSortedRows().length,
      wire,
    });
  });

  app.get('/api/ax/visuals', (req, res) => {
    if (req.query.format === 'shit') {
      const rows = recentVisualBeacons
        .map(
          (v) =>
            `visual_hdr#${v.seq}#src=${v.source}#target=${v.targetWorker}#sha256=${v.sha256Hex}#dim=${v.dim}#bytes=${v.decodedBytes}#verified=${v.verifiedSha256 ? 1 : 0}\u00a4`
        )
        .join('');
      res.setHeader('Content-Type', 'application/vnd.r21d.shit; charset=utf-8');
      res.send(`$#!visuals#6.9\u00a4${rows}!`);
      return;
    }

    res.json({
      count: recentVisualBeacons.length,
      beacons: recentVisualBeacons,
    });
  });

  app.post('/api/ax/dispatch', async (req, res) => {
    const isText = typeof req.body === 'string';
    const frame: string = isText ? req.body : typeof req.body?.frame === 'string' ? req.body.frame : '';
    const sessionId: string = !isText && typeof req.body?.sessionId === 'string' ? req.body.sessionId : 'ax-agent';

    if (!frame) {
      res.status(400).json({ valid: false, error: 'Missing dispatch frame' });
      return;
    }

    if (frame.includes('visual_beacon#')) {
      const seg = frame
        .replace(/\r?\n/g, '')
        .split('\u00a4')
        .find((s) => s.startsWith('visual_beacon#')) ?? '';
      const kv: Record<string, string> = {};
      for (const cell of seg.split('#').slice(1)) {
        const eq = cell.indexOf('=');
        if (eq > 0) kv[cell.slice(0, eq)] = cell.slice(eq + 1);
      }

      const source = kv['src'] || 'camera';
      const targetWorker = kv['target'] || 'TERESA';
      const sha256HexClient = (kv['sha256'] || '').toLowerCase();
      const dim = kv['dim'] || '0x0';
      const mime = kv['mime'] || 'image/jpeg';
      const b64 = kv['b64'] || '';
      const rawBuf = b64 ? Buffer.from(b64, 'base64') : Buffer.alloc(0);
      const serverSha = b64 ? crypto.createHash('sha256').update(rawBuf).digest('hex') : sha256HexClient;
      const verifiedSha256 = sha256HexClient.length === 64 && serverSha === sha256HexClient;

      const throttleCheck = agentScopeRegistry.isThrottledNow(targetWorker);
      if (!throttleCheck.throttled) {
        agentScopeRegistry.markDispatched(targetWorker);
        agentScopeRegistry.recordEdge(
          `O:visual:${source}`,
          `S:${targetWorker}`,
          'studio_dsp_96k',
          sessionId,
          `sha256=${serverSha.slice(0, 16)}`
        );
      }

      const record: VisualBeaconRecord = {
        seq: ++visualBeaconSeq,
        source,
        targetWorker,
        sha256Hex: serverSha,
        dim,
        mime,
        decodedBytes: rawBuf.byteLength,
        verifiedSha256,
        throttled: throttleCheck.throttled,
        receivedTs: Math.floor(Date.now() / 1000),
      };
      recentVisualBeacons.unshift(record);
      radioRecord(`http:${sessionId}`, seg);
      if (recentVisualBeacons.length > 24) recentVisualBeacons.length = 24;

      const spool = flushSpoolToDisk();
      const ackFrame = throttleCheck.throttled
        ? `ctl#0#HALT#THROTTLED:${packShitCell(throttleCheck.reason ?? targetWorker)}\u00a4`
        : `visual_ok#${record.seq}#src=${source}#target=${targetWorker}#sha256=${serverSha}#bytes=${rawBuf.byteLength}#verified=${verifiedSha256 ? 1 : 0}\u00a4`;

      if (req.query.format === 'shit') {
        res.setHeader('Content-Type', 'application/vnd.r21d.shit; charset=utf-8');
        res.status(verifiedSha256 ? 200 : 422).send(ackFrame);
        return;
      }

      res.status(verifiedSha256 ? 200 : 422).json({
        handled: true,
        valid: verifiedSha256,
        ackFrame,
        beacon: record,
        recentVisualBeacons,
        bindings: agentScopeRegistry.listBindings(),
        spool: { filePath: spool.filePath, bytes: spool.bytes, sha256: spool.sha256 },
      });
      return;
    }

    const scopeOutcome = agentScopeRegistry.dispatchFrame(frame, sessionId);
    if (scopeOutcome.handled) {
      radioRecord(`http:${sessionId}`, frame);
      radioBroadcast(frame);
      const spool = flushSpoolToDisk();
      if (req.query.format === 'shit') {
        res.setHeader('Content-Type', 'application/vnd.r21d.shit; charset=utf-8');
        res.status(scopeOutcome.valid ? 200 : 422).send(scopeOutcome.ackFrame);
        return;
      }

      res.status(scopeOutcome.valid ? 200 : 422).json({
        ...scopeOutcome,
        bindings: agentScopeRegistry.listBindings(),
        liveParamGrid: agentScopeRegistry.listGrid(),
        tableMeta: headlessTableRouter.getTableMeta(),
        tableRows: headlessTableRouter.readSortedRows(),
        tableWire: headlessTableRouter.renderActiveTableWire(),
        spool: { filePath: spool.filePath, bytes: spool.bytes, sha256: spool.sha256 },
      });
      return;
    }

    const tableOutcome = headlessTableRouter.dispatchVerb(frame, sessionId);
    if (tableOutcome.handled) {
      radioRecord(`http:${sessionId}`, frame);
      radioBroadcast(frame);
      const spool = flushSpoolToDisk();
      if (req.query.format === 'shit') {
        res.setHeader('Content-Type', 'application/vnd.r21d.shit; charset=utf-8');
        res.status(tableOutcome.valid ? 200 : 422).send(tableOutcome.tableWire);
        return;
      }

      res.status(tableOutcome.valid ? 200 : 422).json({
        ...tableOutcome,
        bindings: agentScopeRegistry.listBindings(),
        liveParamGrid: agentScopeRegistry.listGrid(),
        tableMeta: tableOutcome.meta,
        tableRows: tableOutcome.rows,
        spool: { filePath: spool.filePath, bytes: spool.bytes, sha256: spool.sha256 },
      });
      return;
    }

    if (CAPABILITY_VERBS.has(frame.split('#', 1)[0])) {
      const reply = await radioAnswer(frame, `http:${sessionId}`);
      const valid = !/(^|¤)ctl#0#(ERR|REJECT|HALT)#/.test(reply);
      if (req.query.format === 'shit') {
        res.setHeader('Content-Type', 'application/vnd.r21d.shit; charset=utf-8');
        res.status(valid ? 200 : 422).send(reply);
        return;
      }
      res.status(valid ? 200 : 422).json({ handled: true, valid, capability: CAPABILITY_VERBS.get(frame.split('#', 1)[0]), reply });
      return;
    }

    res.status(422).json({
      handled: false,
      valid: false,
      error: `Unsupported dispatch verb. Supported: agent_scope, agent_throttle, param_grid, visual_beacon, table_*, and ${[...CAPABILITY_VERBS.keys()].join(', ')}`,
    });
  });

  app.post('/api/ax/validate', (req, res) => {
    const isText = typeof req.body === 'string';
    const wire = isText ? req.body : typeof req.body?.wire === 'string' ? req.body.wire : '';
    const strict = isText ? req.query.strict !== 'false' : req.body?.strict !== false;
    const capabilityId = (isText ? req.query.capability : req.body?.capability) as CapabilityId | undefined;

    if (!wire) {
      res.status(400).json({ valid: false, errors: ['Missing wire payload'] });
      return;
    }

    if (capabilityId && !(capabilityId in AIMCP_CONTRACTS)) {
      res.status(400).json({ valid: false, errors: [`Unknown capability '${capabilityId}'`] });
      return;
    }

    const report = validateProtocolPayload(wire, { strict, capabilityId: capabilityId ?? null });
    const digest = sha256Hex(wire);

    if (req.query.format === 'shit') {
      res.setHeader('Content-Type', 'application/vnd.r21d.shit; charset=utf-8');
      if (report.valid) {
        res.send(`$#!validate_ok#6.9\u00a4bytes#${report.canonicalUtf8Bytes}\u00a4rows#${report.rowCount}\u00a4codec#${report.codec}\u00a4sha256#${digest}\u00a4!`);
      } else {
        res.status(422).send(`$#!validate_err#6.9\u00a4err#${report.errors.join(';').replace(/ /g, '\u00b7')}\u00a4sha256#${digest}\u00a4!`);
      }
      return;
    }

    res.status(report.valid ? 200 : 422).json({
      sha256: digest,
      ...report,
    });
  });

  app.post('/api/ax/sanitize', (req, res) => {
    const isText = typeof req.body === 'string';
    const raw = isText ? req.body : typeof req.body?.raw === 'string' ? req.body.raw : '';

    if (!raw) {
      res.status(400).json({ error: 'Missing raw payload to sanitize' });
      return;
    }

    const report = runBoundaryCleanup(raw);
    const inputSha256 = sha256Hex(raw);
    const outputSha256 = sha256Hex(report.sanitizedWire);

    if (req.query.format === 'shit') {
      res.setHeader('Content-Type', 'application/vnd.r21d.shit; charset=utf-8');
      res.send(report.sanitizedWire);
      return;
    }

    res.json({
      inputSha256,
      outputSha256,
      ...report,
    });
  });

  app.post('/api/ax/transform', (req, res) => {
    const mode = String(req.body?.mode ?? 'json->shit');
    const payload = typeof req.body?.payload === 'string' ? req.body.payload : '';

    if (!payload) {
      res.status(400).json({ error: 'Missing payload' });
      return;
    }

    try {
      let output = '';
      if (mode === 'json->shit') output = jsonStrToShit(payload, true, false);
      else if (mode === 'shit->json') output = JSON.stringify(JSON.parse(shitToJsonStr(payload, true)), null, 2);
      else if (mode === 'xml->shit') output = xmlToShit(payload, true, false);
      else if (mode === 'shit->xml') output = shitToXml(payload, true);
      else {
        res.status(400).json({ error: `Unsupported transform mode: ${mode}` });
        return;
      }

      const sourceBytes = utf8ByteLength(payload);
      const outputBytes = utf8ByteLength(output);
      res.json({
        mode,
        sourceBytes,
        outputBytes,
        deltaPercent: sourceBytes > 0 ? Number((((outputBytes - sourceBytes) / sourceBytes) * 100).toFixed(1)) : 0,
        output,
      });
    } catch (err) {
      res.status(422).json({
        mode,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  app.get('/api/ax/conformance', (req, res) => {
    try {
      const vectors = JSON.parse(readRepoFile('conformance/vectors.json')) as Record<string, unknown>;
      const stormVectors = JSON.parse(readRepoFile('conformance/storm_vectors.json')) as {
        vectors?: Array<Record<string, unknown>>;
      };
      const suite = runConformanceSuite(vectors, stormVectors);

      if (req.query.format === 'shit') {
        res.setHeader('Content-Type', 'application/vnd.r21d.shit; charset=utf-8');
        res.send(`$#!conformance#6.9\u00a4passed#${suite.passed}\u00a4failed#${suite.failed}\u00a4total#${suite.total}\u00a4ms#${suite.durationMs}\u00a4!`);
        return;
      }

      res.json(suite);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  // MCP endpoint: the same validator, codec, dispatchers and radio as /api/ax/*, as MCP tools.
  // Every tool call is logged to the radio and relayed, so /d/ shows agent activity live.
  const realVerbs = (['agent_orchestrator', 'table_router'] as const).flatMap((c) => AIMCP_CONTRACTS[c].inboundVerbs);
  const str = (v: unknown, name: string): string => {
    if (typeof v !== 'string' || v.length === 0) throw new Error(`Missing string argument '${name}'`);
    return v;
  };
  const loadConformance = () =>
    runConformanceSuite(
      JSON.parse(readRepoFile('conformance/vectors.json')) as Record<string, unknown>,
      JSON.parse(readRepoFile('conformance/storm_vectors.json')) as { vectors?: Array<Record<string, unknown>> }
    );
  const mcpTools: McpTool[] = [
    {
      name: 'shit_validate',
      title: 'Validate SHIT wire',
      description: 'Parse and validate a SHIT v6.9 ($#!¤) payload. Returns rows, directives, byte counts, sha256 and errors. Optional capability checks the verb against that module contract.',
      inputSchema: {
        type: 'object',
        properties: {
          wire: { type: 'string', description: 'SHIT payload, e.g. "$#!t#6.9¤hello#world¤!"' },
          strict: { type: 'boolean', default: true },
          capability: { type: 'string', enum: Object.keys(AIMCP_CONTRACTS) },
        },
        required: ['wire'],
      },
      annotations: { readOnlyHint: true },
      run: (a) => {
        const wire = str(a.wire, 'wire');
        const capabilityId = typeof a.capability === 'string' ? (a.capability as CapabilityId) : null;
        if (capabilityId && !(capabilityId in AIMCP_CONTRACTS)) throw new Error(`Unknown capability '${capabilityId}'`);
        return { sha256: sha256Hex(wire), ...validateProtocolPayload(wire, { strict: a.strict !== false, capabilityId }) };
      },
    },
    {
      name: 'shit_sanitize',
      title: 'Sanitize model output to SHIT',
      description: 'Strip prose, code fences and stray text around a SHIT sheet (boundary cleanup), returning the clean wire and its validation.',
      inputSchema: { type: 'object', properties: { raw: { type: 'string' } }, required: ['raw'] },
      annotations: { readOnlyHint: true },
      run: (a) => {
        const raw = str(a.raw, 'raw');
        const report = runBoundaryCleanup(raw);
        return { inputSha256: sha256Hex(raw), outputSha256: sha256Hex(report.sanitizedWire), ...report };
      },
    },
    {
      name: 'shit_transform',
      title: 'Convert JSON/XML <-> SHIT',
      description: 'Convert between JSON or XML and SHIT, reporting the byte delta.',
      inputSchema: {
        type: 'object',
        properties: {
          mode: { type: 'string', enum: ['json->shit', 'shit->json', 'xml->shit', 'shit->xml'] },
          payload: { type: 'string' },
        },
        required: ['mode', 'payload'],
      },
      annotations: { readOnlyHint: true },
      run: (a) => {
        const mode = str(a.mode, 'mode');
        const payload = str(a.payload, 'payload');
        let output: string;
        if (mode === 'json->shit') output = jsonStrToShit(payload, true, false);
        else if (mode === 'shit->json') output = JSON.stringify(JSON.parse(shitToJsonStr(payload, true)), null, 2);
        else if (mode === 'xml->shit') output = xmlToShit(payload, true, false);
        else if (mode === 'shit->xml') output = shitToXml(payload, true);
        else throw new Error(`Unsupported transform mode: ${mode}`);
        const sourceBytes = utf8ByteLength(payload);
        const outputBytes = utf8ByteLength(output);
        return { mode, sourceBytes, outputBytes, deltaPercent: sourceBytes ? Number((((outputBytes - sourceBytes) / sourceBytes) * 100).toFixed(1)) : 0, output };
      },
    },
    {
      name: 'shit_conformance',
      title: 'Run conformance suite',
      description: 'Run the SHIT v6.9 conformance vectors against the TypeScript codec. Set failuresOnly to get just the failing cases.',
      inputSchema: { type: 'object', properties: { failuresOnly: { type: 'boolean', default: true } } },
      annotations: { readOnlyHint: true },
      run: (a) => {
        const suite = loadConformance();
        return a.failuresOnly === false ? suite : { ...suite, results: suite.results.filter((r) => !r.passed) };
      },
    },
    {
      name: 'ax_dispatch',
      title: 'Dispatch AX control frame',
      description:
        `Apply an agent-scope or table control frame to the live server state (persisted to the spool, relayed to /d/). Verbs: ${realVerbs.join(', ')}. ` +
        'Examples: "agent_throttle#CATI#25¤", "param_grid#AMY#throttle=50¤", "table_select#ops_grid¤", "ticket_ack#T-01¤".',
      inputSchema: {
        type: 'object',
        properties: { frame: { type: 'string' }, sessionId: { type: 'string', default: 'mcp-agent' } },
        required: ['frame'],
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
      run: (a) => {
        const frame = str(a.frame, 'frame');
        const sessionId = typeof a.sessionId === 'string' && a.sessionId ? a.sessionId : 'mcp-agent';
        const scope = agentScopeRegistry.dispatchFrame(frame, sessionId);
        const outcome = scope.handled
          ? { capability: 'agent_orchestrator', valid: scope.valid, ack: scope.ackFrame }
          : (() => {
              const t = headlessTableRouter.dispatchVerb(frame, sessionId);
              if (!t.handled) throw new Error(`Unsupported verb. Use one of: ${realVerbs.join(', ')}`);
              return { capability: 'table_router', valid: t.valid, ack: t.tableWire };
            })();
        radioRecord(`mcp:${sessionId}`, frame);
        radioBroadcast(frame);
        flushSpoolToDisk();
        return { ...outcome, liveParamGrid: agentScopeRegistry.listGrid(), tableMeta: headlessTableRouter.getTableMeta() };
      },
    },
    {
      name: 'ax_radio_send',
      title: 'Send on the ENDO/EXO radio',
      description:
        'Send a frame on the radio bus as an MCP peer: it is relayed to connected consoles and answered like any radio frame. ' +
        'exo_since#<seq>#<max>¤ lists logged frames as beacon rows; exo_pull#<seq>¤ returns one frame; any other frame is logged and acked with its seq.',
      inputSchema: { type: 'object', properties: { frame: { type: 'string' } }, required: ['frame'] },
      annotations: { readOnlyHint: false, destructiveHint: false },
      run: async (a) => {
        const wire = str(a.frame, 'frame');
        if (CAPABILITY_VERBS.has(wire.split('#', 1)[0])) throw new Error('Capability verbs go through ax_capability');
        const report = validateProtocolPayload(wire, { strict: false });
        if (!report.valid) throw new Error(`Invalid frame: ${report.errors.join('; ')}`);
        if (!/^exo_(since|pull)#/.test(wire)) radioBroadcast(wire);
        return { reply: await radioAnswer(wire, 'mcp:radio'), peers: radioClients.size };
      },
    },
    {
      name: 'ax_capability',
      title: 'Drive a capability module',
      description: [
        'Send one frame to a server-side capability module. Cells are #-separated; pack spaces as ·, # as %23, newlines as %0A.',
        'preflight_gate: preflight#<req>#P:<domain>#O:<o>|S:<s>|P:<p>#steps:<n>  arms the gate for n executions (10 min TTL);',
        '  fuck#<req>#<target|all>#<reason>#sig=<ed25519 hex>  halts sessions/cores and disarms.',
        'jit_cores: spool#<lua|js|r>#<label> -> core id; inject#<core>#<intent>#<code>; exec#<core>#<intent>#<expr>; diag#<filter>; kill#<core>.',
        'conpty_host: pty_spawn#<sid>#<cmd>#<cwd>; pty_in#<sid>#<text, %0D for Enter>; pty_resize#<sid>#<cols>#<rows>; pty_stop#<sid>.',
        'ether_culture: note#<got_stuck|im_perplexed|sovereign_insight>#<target>#<body>; notes#<tag or empty>#<limit>; graph_up#O:..#S:..#P:..#<rel>.',
        'proto_chains: proto_def#<name>#<domain>#<target>#<argc>#<step>#<step>...; proto_run#<name>#<arg1>...; proto_list#.',
        '  Steps: "GET|POST /api/ax/<x> [body]", any capability/scope/table frame, or "shit <cli args>".',
        'inject, exec, pty_spawn and shell proto steps each spend one armed preflight step; without one they HALT with PREFLIGHT_REQUIRED.',
        'Set waitMs (pty verbs) to wait for output and get the session screen back.',
      ].join('\n'),
      inputSchema: {
        type: 'object',
        properties: {
          frame: { type: 'string', description: 'e.g. "exec#calc-0001#sum#1+2" or "pty_in#pwsh-ax#Get-Date%0D"' },
          sessionId: { type: 'string', default: 'mcp-agent' },
          waitMs: { type: 'integer', minimum: 0, maximum: 10000, default: 0 },
        },
        required: ['frame'],
      },
      annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true },
      run: async (a) => {
        const frame = str(a.frame, 'frame');
        const verb = frame.split('#', 1)[0];
        if (!CAPABILITY_VERBS.has(verb)) throw new Error(`Not a capability verb: ${verb}. Use one of: ${[...CAPABILITY_VERBS.keys()].join(', ')}`);
        const sessionId = typeof a.sessionId === 'string' && a.sessionId ? a.sessionId : 'mcp-agent';
        const reply = await radioAnswer(frame.endsWith('¤') ? frame : `${frame}¤`, `mcp:${sessionId}`);
        const halted = /(^|¤)ctl#0#(ERR|REJECT|HALT)#/.test(reply);
        const waitMs = Math.max(0, Math.min(Number(a.waitMs) || 0, 10_000));
        let screen: string | undefined;
        if (verb.startsWith('pty_') && verb !== 'pty_stop' && !halted) {
          if (waitMs) await new Promise((r) => setTimeout(r, waitMs));
          try { screen = (capHost.snapshot('pty', { session: unpackShitCell(frame.split('#')[1] ?? ''), limit: 40 }) as { screen?: string }).screen; } catch { /* session gone */ }
        }
        return { capability: CAPABILITY_VERBS.get(verb), ok: !halted, reply, ...(screen !== undefined ? { screen } : {}), gate: capHost.snapshot('gate') };
      },
    },
    {
      name: 'ax_read',
      title: 'Read AX state',
      description:
        'Read live server state: contracts (module capabilities and verbs), scopes (agent bindings and param grid), table, spool (persisted wire), visuals, ' +
        'radio (recent radio log), gate (preflight state), cores (JIT cores and engines), pty (sessions, or one session screen with session=<sid>), notes (ether notes and edges), protos (proto chains).',
      inputSchema: {
        type: 'object',
        properties: {
          what: { type: 'string', enum: ['contracts', 'scopes', 'table', 'spool', 'visuals', 'radio', 'gate', 'cores', 'pty', 'notes', 'protos'] },
          session: { type: 'string', description: 'pty session id, for what=pty' },
          limit: { type: 'integer', default: 32 },
        },
        required: ['what'],
      },
      annotations: { readOnlyHint: true },
      run: (a) => {
        const limit = Math.max(1, Math.min(Number(a.limit) || 32, RADIO_LOG_MAX));
        switch (a.what) {
          case 'contracts': return { contracts: AIMCP_CONTRACTS, serverBacked: SERVER_BACKED_CAPABILITIES, engines: capHost.engines() };
          case 'gate':
          case 'cores':
          case 'pty':
          case 'notes':
          case 'protos':
            return capHost.snapshot(a.what, { session: typeof a.session === 'string' && a.session ? a.session : undefined, limit });
          case 'scopes': return { knownPDomains: KNOWN_P_DOMAINS, bindings: agentScopeRegistry.listBindings(), liveParamGrid: agentScopeRegistry.listGrid() };
          case 'table': return { meta: headlessTableRouter.getTableMeta(), tables: headlessTableRouter.listTableNames(), rows: headlessTableRouter.readSortedRows(), wire: headlessTableRouter.renderActiveTableWire() };
          case 'spool': { const wire = buildSpoolSnapshot(); return { filePath: SPOOL_REL_PATH, bytes: utf8ByteLength(wire), sha256: sha256Hex(wire), wire }; }
          case 'visuals': return { count: recentVisualBeacons.length, beacons: recentVisualBeacons };
          case 'radio': return { peers: radioClients.size, lastSeq: radioSeq, entries: radioLog.slice(-limit) };
          default: throw new Error("'what' must be one of contracts, scopes, table, spool, visuals, radio, gate, cores, pty, notes, protos");
        }
      },
    },
  ];
  const mcp = createMcpHandlers(
    {
      name: 'u2ax-looking-glass',
      title: 'U2AX Looking Glass (SHIT v6.9)',
      version: '0.1.0',
      instructions:
        'Tools for the SHIT v6.9 ($#!¤) wire protocol and the AX Looking Glass server. Rows end with ¤, columns split on #, spaces are written ·. ' +
        'Use shit_validate before sending frames, ax_read to inspect state, ax_dispatch to change agent scopes/throttles/table state, ax_radio_send to talk on the radio bus, ' +
        'and ax_capability for JIT cores, ConPTY shells, notes and proto chains. Code execution and shells need an armed preflight gate (preflight#...#steps:N), ' +
        'which a human operator normally arms from the /d/gate console. Spec: GET /SPEC.txt.',
    },
    mcpTools,
    (name, _args, ok) => radioRecord('mcp', `mcp_call#${packShitCell(name)}#${ok ? 'ok' : 'err'}¤`)
  );
  app.post('/mcp', mcp.post);
  app.get('/mcp', mcp.notAllowed);
  app.delete('/mcp', mcp.notAllowed);

  // The app is served under APP_BASE (/d/). Keep this in step with vite.config.ts `base`
  // and the <base href> in index.html.
  if (!IS_PROD) {
    const { createServer } = await import('vite');
    const vite = await createServer({
      server: { middlewareMode: true },
      appType: 'spa',
      base: APP_BASE,
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.join(__dirname, 'dist');
    app.use(APP_BASE_NO_SLASH, express.static(distDir));
    app.get(new RegExp(`^${APP_BASE_NO_SLASH}(/.*)?$`), (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, HOST, () => {
    const shown = HOST === '0.0.0.0' || HOST === '::' ? 'localhost' : HOST.includes(':') ? `[${HOST}]` : HOST;
    const base = `http://${shown}:${PORT}`;
    console.log(`AX Looking Glass listening on ${HOST}:${PORT}`);
    console.log(`  root site      ${base}/`);
    console.log(`  param monitor  ${base}${APP_BASE}`);
    console.log(`  ENDO/EXO radio ws://${shown}:${RADIO_PORT}`);
    console.log(`  MCP endpoint   ${base}/mcp`);
    if (process.env.AX_OPEN === '1') {
      openInBrowser(`${base}/`);
      openInBrowser(`${base}${APP_BASE}`);
    }
  });
}

startServer().catch((err) => {
  console.error('Failed to start AX Looking Glass server:', err);
  process.exit(1);
});
