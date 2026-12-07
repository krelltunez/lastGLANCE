// @vitest-environment node
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import net from 'node:net';
import type http from 'node:http';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { createIdempotencyStore, createWriteGate, generateMcpToken, type HostBridge, type WriteGate } from '@glance-apps/mcp-host';
import { MCP_ENDPOINT_PATH, startMcpServer } from './mcpServer.js';
import { createJournal, type McpJournal } from './mcpJournal.js';
import type { WriteToolDeps } from './mcpWriteTools.js';
import { answerMcpRequest } from '../src/mcp/useMcpBridge';
import { handleMcpWrite } from '../src/mcp/writeModel';
import { db } from '../src/db/client';
import { createCategory } from '../src/db/queries';

// Writes end to end: the real listener and the official client, the real write
// tools and pipeline (consent, replay, gate, journal), and behind the bridge
// the page's real write model on an in-memory database, so each call is
// checked where the app reads it: in the database, and through the read tools.

const store = new Map<string, string>();
(globalThis as { localStorage?: Storage }).localStorage = {
  getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
  setItem: (k: string, v: string) => { store.set(k, String(v)); },
  removeItem: (k: string) => { store.delete(k); },
  clear: () => { store.clear(); },
  key: (i: number) => Array.from(store.keys())[i] ?? null,
  get length() { return store.size; },
} as Storage;

const TOKEN = generateMcpToken();
const ctx = { meUserSyncId: null, multiUserEnabled: false, now: () => new Date(), changed: () => {}, activity: () => {} };

/** The page, answering over the bridge: reads from the database, writes through the write model. */
function pageBridge() {
  const methods: string[] = [];
  const bridge: HostBridge = {
    async request(method, params = {}) {
      methods.push(method);
      const r = await answerMcpRequest({ id: 1, method, params }, { write: (m, p) => handleMcpWrite(m, p, ctx) });
      return r as Awaited<ReturnType<HostBridge['request']>>;   // the extra id is ignored, as main ignores it
    },
    async ping() { return true; },
    dispose() {},
  };
  return { bridge, methods };
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address() as net.AddressInfo;
      probe.close(() => resolve(port));
    });
  });
}

/**
 * Starts the listener on a port the OS just handed out. It refuses port 0 by
 * design (one fixed port, never scanned), so the port is probed first, and
 * another test can take it before the listener binds. That is a bind error,
 * not a hang: try again on a fresh port, and fail loudly on anything else.
 */
async function listenOnFreePort(listen: (port: number) => http.Server | null): Promise<{ port: number; server: http.Server }> {
  for (let attempt = 1; ; attempt++) {
    const port = await freePort();
    const server = listen(port);
    if (!server) throw new Error('the listener refused to start');
    const failure = await new Promise<NodeJS.ErrnoException | null>((resolve) => {
      server.once('listening', () => resolve(null));
      server.once('error', resolve);
    });
    if (!failure) return { port, server };
    if (failure.code !== 'EADDRINUSE' || attempt >= 5) throw failure;
  }
}

const closers: (() => Promise<void>)[] = [];
afterEach(async () => { await Promise.all(closers.splice(0).map((c) => c())); });

interface Setup { client: Client; journal: McpJournal; methods: string[]; deps: WriteToolDeps }

async function start(over: Partial<WriteToolDeps> = {}, gate: WriteGate = createWriteGate()): Promise<Setup> {
  const { bridge, methods } = pageBridge();
  const journal = createJournal();
  const deps: WriteToolDeps = {
    bridge, gate, store: createIdempotencyStore(), token: () => TOKEN, includeWrites: () => true, includePeople: () => true,
    onWritesDisabled: vi.fn(), journal, onWrite: vi.fn(), ...over,
  };
  const { port, server } = await listenOnFreePort((p) => startMcpServer({
    token: TOKEN, portOverride: p, log: () => {}, logError: () => {},
    readDeps: { bridge, now: () => Date.now(), timeZone: () => 'UTC', includePeople: () => false },
    writeDeps: deps,
  }));
  const client = new Client({ name: 'lastglance-writes-test', version: '0.0.0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}${MCP_ENDPOINT_PATH}`), {
    requestInit: { headers: { Authorization: `Bearer ${TOKEN}` } },
  }));
  closers.push(async () => {
    await client.close().catch(() => {});
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });
  return { client, journal, methods, deps };
}

type Row = { [key: string]: unknown };
type ToolResult = { isError?: boolean; content: { text: string }[]; structuredContent?: Row };
const call = async (client: Client, name: string, args: Row = {}) => await client.callTool({ name, arguments: args }) as ToolResult;
const errorCode = (r: ToolResult) => JSON.parse(r.content[0].text).error.code as string;
const chore = (r: ToolResult) => r.structuredContent!.chore as Row;

beforeEach(async () => {
  await Promise.all([
    db.categories.clear(), db.chores.clear(), db.completionEvents.clear(), db.tombstones.clear(), db.users.clear(),
    db.people.clear(), db.interactions.clear(), db.personDates.clear(), db.personCircles.clear(), db.peopleTombstones.clear(),
  ]);
  await createCategory('Home', undefined, 'House', undefined, [], 'c-home');
});

describe('MCP writes', () => {
  it('registers the write tools, and refuses them all without "Allow changes", before the page is asked', async () => {
    const { client, methods } = await start({ includeWrites: () => false });
    const names = (await client.listTools()).tools.map((t) => t.name);
    expect(names).toEqual(expect.arrayContaining(['lastglance_create_chore', 'lastglance_complete_chore', 'lastglance_list_mcp_writes']));
    const r = await call(client, 'lastglance_create_chore', { name: 'Dust' });
    expect(errorCode(r)).toBe('read_only_mode');
    expect(methods).toEqual([]);
    expect(await db.chores.count()).toBe(0);
  });

  it('creates a chore, journals it, and replays a retried key without a second chore, even after the replay store forgets', async () => {
    const s = await start();
    const r = await call(s.client, 'lastglance_create_chore', { name: 'Dust', category_id: 'c-home', cadence_days: 7, idempotency_key: 'k-dust' });
    expect(r.isError).toBeFalsy();
    expect(chore(r)).toMatchObject({ name: 'Dust', icon: 'House', cadence_days: 7 });
    expect(r.structuredContent).not.toHaveProperty('undo');   // the undo record is main's, never output
    expect(s.journal.snapshot()).toMatchObject({ total: 1, entries: [{ tool: 'lastglance_create_chore', summary: 'Created “Dust”' }] });
    expect(s.deps.onWrite).toHaveBeenCalledTimes(1);

    expect((await call(s.client, 'lastglance_create_chore', { name: 'Dust', category_id: 'c-home', idempotency_key: 'k-dust' })).structuredContent!.replayed).toBe(true);
    s.deps.store.reset();
    const afterReset = await call(s.client, 'lastglance_create_chore', { name: 'Dust', category_id: 'c-home', idempotency_key: 'k-dust' });
    expect(afterReset.structuredContent!.replayed).toBe(true);
    expect(await db.chores.count()).toBe(1);
    expect(s.journal.entries()).toHaveLength(1);
  });

  it('marks done, edits, and lists what it changed; the undo puts everything back', async () => {
    const s = await start();
    const id = chore(await call(s.client, 'lastglance_create_chore', { name: 'Water plants', category_id: 'c-home', cadence_days: 7, icon: 'Sprout' })).id as string;
    const done = await call(s.client, 'lastglance_complete_chore', { chore_id: id, note: 'Ferns too' });
    expect(chore(done)).toMatchObject({ state: 'fresh', completions_total: 1 });
    const edited = await call(s.client, 'lastglance_update_chore', { chore_id: id, name: 'Water the ferns', icon: null, cadence_days: null });
    expect(chore(edited)).toMatchObject({ name: 'Water the ferns', icon: null, cadence_days: null });

    const list = (await call(s.client, 'lastglance_list_mcp_writes', { chore_id: id })).structuredContent!;
    expect((list.items as Row[]).map((i) => i.tool)).toEqual(['lastglance_update_chore', 'lastglance_complete_chore', 'lastglance_create_chore']);
    expect((list.items as Row[])[0].changes).toEqual(expect.arrayContaining([{ field: 'name', before: 'Water plants' }, { field: 'icon', before: 'Sprout' }]));

    // What main does for Settings' "Undo" on this item.
    const plan = s.journal.plan(`chore:${id}`);
    const undone = await s.deps.bridge.request('undo_mcp_writes', { ops: plan.ops });
    expect(undone).toMatchObject({ ok: true, data: { undone: 3, skipped: [] } });
    expect(await db.chores.count()).toBe(0);
    expect(await db.completionEvents.count()).toBe(0);
  });

  it('passes the page\'s by-design refusals through, and checks a time before the page is asked', async () => {
    const { client, methods } = await start();
    expect(errorCode(await call(client, 'lastglance_create_chore', { name: 'x', cadence_days: 0 }))).toBe('validation');
    expect(errorCode(await call(client, 'lastglance_complete_chore', { chore_id: 'ch-gone' }))).toBe('not_found');
    const before = methods.length;
    expect(errorCode(await call(client, 'lastglance_complete_chore', { chore_id: 'x', completed_at: 'yesterday' }))).toBe('validation');
    expect(methods.length).toBe(before);
  });

  it('takes a local wall-clock time, as dayGLANCE writes them, read in the server\'s zone', async () => {
    const { client } = await start({ timeZone: () => 'America/Denver' });
    const id = chore(await call(client, 'lastglance_create_chore', { name: 'Water plants', category_id: 'c-home', cadence_days: 7 })).id as string;
    const done = await call(client, 'lastglance_complete_chore', { chore_id: id, completed_at: '2026-11-12 18:30' });
    expect(done.isError).toBeFalsy();
    // 6:30 pm in Denver, the evening of the 12th, whatever zone the test machine is in; it comes back the same way.
    const at = (done.structuredContent!.completion as { completed_at: string }).completed_at;
    expect(Date.parse(at)).toBe(Date.parse('2026-11-13T01:30:00Z'));
  });

  it('completes several chores at once, each an ordinary completion, and a retried batch repeats nothing', async () => {
    const s = await start({ timeZone: () => 'America/Denver' });
    const a = chore(await call(s.client, 'lastglance_create_chore', { name: 'Bathroom 1', category_id: 'c-home', cadence_days: 7 })).id as string;
    const b = chore(await call(s.client, 'lastglance_create_chore', { name: 'Bathroom 2', category_id: 'c-home', cadence_days: 7 })).id as string;
    const args = {
      completions: [{ chore_id: a }, { chore_id: 'ch-gone' }, { chore_id: b, note: 'Grout too' }],
      completed_at: '2026-11-07 09:00', note: 'Saturday pass', idempotency_key: 'bath-sat',
    };
    const r = (await call(s.client, 'lastglance_complete_chores', args)).structuredContent!;
    expect(r).toMatchObject({ completed: 2, failed: 1 });
    const results = r.results as Row[];
    expect(results.map((x) => [x.chore_id, x.ok])).toEqual([[a, true], ['ch-gone', false], [b, true]]);
    expect((results[1].error as Row).code).toBe('not_found');
    expect(results[0].completion).toMatchObject({ note: 'Saturday pass' });
    expect(results[2].completion).toMatchObject({ note: 'Grout too' });
    expect(Date.parse((results[0].completion as Row).completed_at as string)).toBe(Date.parse('2026-11-07T16:00:00Z'));
    expect(await db.completionEvents.count()).toBe(2);
    // One journal entry per completion, each undone on its own.
    expect(s.journal.entries().filter((e) => e.tool === 'lastglance_complete_chores')).toHaveLength(2);

    const again = (await call(s.client, 'lastglance_complete_chores', args)).structuredContent!;
    expect((again.results as Row[]).filter((x) => x.ok).every((x) => x.replayed === true)).toBe(true);
    expect(await db.completionEvents.count()).toBe(2);
  });

  it('checks every time before writing any, and stops a batch at the rate limit', async () => {
    const s = await start({}, createWriteGate({ limit: 3, violationLimit: 5 }));
    const ids: string[] = [];
    for (const name of ['A', 'B']) ids.push(chore(await call(s.client, 'lastglance_create_chore', { name, cadence_days: 7 })).id as string);
    const bad = await call(s.client, 'lastglance_complete_chores', { completions: [{ chore_id: ids[0] }, { chore_id: ids[1], completed_at: 'Saturday' }] });
    expect(errorCode(bad)).toBe('validation');
    expect(await db.completionEvents.count()).toBe(0);

    // One write left in the minute: the first goes through, the second meets the limit, the rest are not tried.
    const r = (await call(s.client, 'lastglance_complete_chores', { completions: [{ chore_id: ids[0] }, { chore_id: ids[1] }, { chore_id: ids[0] }] })).structuredContent!;
    expect((r.results as Row[]).map((x) => (x.ok ? 'ok' : (x.error as Row).code))).toEqual(['ok', 'rate_limited', 'not_attempted']);
    expect(await db.completionEvents.count()).toBe(1);
  });

  it('sends a chore to dayGLANCE only with the integration on, and checks start before the page is asked', async () => {
    const s = await start();
    const id = chore(await call(s.client, 'lastglance_create_chore', { name: 'Mop kitchen', category_id: 'c-home', cadence_days: 14, duration_minutes: 25 })).id as string;
    expect((await call(s.client, 'lastglance_get_chore', { chore_id: id })).structuredContent!.duration_minutes).toBe(25);
    // No GLANCE intents transport is set up here: refused, naming the setting.
    const off = await call(s.client, 'lastglance_send_to_dayglance', { chore_id: id, start: '2026-11-15 09:00' });
    expect(errorCode(off)).toBe('not_connected');
    expect(JSON.parse(off.content[0].text).error.message).toContain('dayGLANCE Integration');
    const before = s.methods.length;
    expect(errorCode(await call(s.client, 'lastglance_send_to_dayglance', { chore_id: id, start: 'Saturday morning' }))).toBe('validation');
    expect(s.methods.length).toBe(before);
    // A duration on an all-day or inbox send is the page's to negotiate with
    // dayGLANCE (intents/capabilities.ts), not a validation error: it goes on
    // to the page, which refuses here only for want of a transport.
    expect(errorCode(await call(s.client, 'lastglance_send_to_dayglance', { chore_id: id, start: '2026-11-15', duration_minutes: 30 }))).toBe('not_connected');
    expect(errorCode(await call(s.client, 'lastglance_send_to_dayglance', { chore_id: id, duration_minutes: 30 }))).toBe('not_connected');
    // Not journaled: nothing in lastGLANCE to undo.
    expect(s.journal.entries().some((e) => e.tool === 'lastglance_send_to_dayglance')).toBe(false);
  });

  it('says in its description when an untimed send carries a duration, and how to move the task', async () => {
    const { client } = await start();
    const tool = (await client.listTools()).tools.find((t) => t.name === 'lastglance_send_to_dayglance')!;
    expect(tool.description).toMatch(/A timed send always carries it/);
    expect(tool.description).toMatch(/only once every dayGLANCE device takes a length on an untimed task/);
    expect(tool.description).toContain('dayglance_resize_block');
    expect(tool.description).toContain('dayglance_update_task');
    expect(tool.description).toMatch(/never another send/);
  });

  it('limits the rate, and turns writes off after repeated overruns, telling main once', async () => {
    const s = await start({}, createWriteGate({ limit: 2, violationLimit: 2 }));
    for (const name of ['A', 'B']) expect((await call(s.client, 'lastglance_create_chore', { name })).isError).toBeFalsy();
    expect(errorCode(await call(s.client, 'lastglance_create_chore', { name: 'C' }))).toBe('rate_limited');
    expect(errorCode(await call(s.client, 'lastglance_create_chore', { name: 'D' }))).toBe('writes_disabled');
    expect(errorCode(await call(s.client, 'lastglance_create_chore', { name: 'E' }))).toBe('writes_disabled');
    expect(s.deps.onWritesDisabled).toHaveBeenCalledTimes(1);
    expect(await db.chores.count()).toBe(2);
  });

  it('writes People only under the People tier, and a contact goes through the journal and undo', async () => {
    const chores = await start({ includePeople: () => false });
    expect((await chores.client.listTools()).tools.map((t) => t.name)).not.toContain('lastglance_log_interaction');

    const s = await start();
    const created = await call(s.client, 'lastglance_create_person', { name: 'Maya', preferred_channel: 'call', dates: [{ month: 11, day: 20 }] });
    const personId = (created.structuredContent!.person as Row).id as string;
    const logged = await call(s.client, 'lastglance_log_interaction', { person_ids: [personId], note: 'Caught up' });
    expect(logged.structuredContent!.interaction).toMatchObject({ channel: 'call', note: 'Caught up', person_ids: [personId] });
    const interactionId = (logged.structuredContent!.interaction as Row).id as string;

    const list = (await call(s.client, 'lastglance_list_mcp_writes', { interaction_id: interactionId })).structuredContent!;
    expect((list.items as Row[]).map((i) => i.tool)).toEqual(['lastglance_log_interaction']);
    expect(s.journal.snapshot().groups.map((g) => g.key).sort()).toEqual([`interaction:${interactionId}`, `person:${personId}`]);

    // Undo everything, newest first: the contact, then the person it was with.
    const undone = await s.deps.bridge.request('undo_mcp_writes', { ops: s.journal.plan().ops });
    expect(undone).toMatchObject({ ok: true, data: { undone: 2, skipped: [] } });
    expect(await db.people.count()).toBe(0);
    expect(await db.interactions.count()).toBe(0);
    expect(await db.personDates.count()).toBe(0);
  });
});
