import { OrchestratorToolkit } from "./tools.ts";
import { MCP_CONNECTOR_PRESETS, normalizeMcpConnectorUrl } from "@dak/shared/mcpConnectors";
import * as Effect from "effect/Effect";

import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import * as OrchestratorMcpService from "../../OrchestratorMcpService.ts";
import * as ThreadMetadataMcpService from "../../ThreadMetadataMcpService.ts";

const GENERIC_CONNECTOR_TOKENS = new Set([
  "mcp",
  "com",
  "googleapis",
  "https",
  "http",
  "www",
  "api",
]);

const resolveConnectorRequest = (query: string) => {
  const q = query.trim();
  const lower = q.toLowerCase();

  // A URL-shaped query is a custom connector, not a search: validate it the
  // same way connect() will (scheme, credentials, loopback-http) and only
  // surface it when valid. A bare domain counts only with a path, so
  // "notion.com" stays a search while "mcp.notion.com/mcp" is a URL.
  let candidateUrl: string | null = null;
  try {
    const url = new URL(q);
    if (url.protocol === "https:" || url.protocol === "http:") candidateUrl = q;
  } catch {
    if (/^[a-z0-9.-]+\.[a-z]{2,}(\/\S+)$/i.test(q)) candidateUrl = `https://${q}`;
  }
  const normalized = candidateUrl === null ? null : normalizeMcpConnectorUrl(candidateUrl);
  const customUrl = normalized?.ok ? normalized.url : null;

  const toMatch = (service: (typeof MCP_CONNECTOR_PRESETS)[number]) => ({
    id: service.presetId,
    name: service.name,
    url: service.url,
    description: `${service.name} MCP server`,
    authKind: service.auth,
    logoKey: service.presetId,
    kind: "preset" as const,
  });

  if (customUrl !== null) {
    const matches = MCP_CONNECTOR_PRESETS.filter((service) => {
      const presetUrl = normalizeMcpConnectorUrl(service.url);
      return presetUrl.ok && presetUrl.url === customUrl;
    }).map(toMatch);
    return { query: q, matches, customUrl };
  }
  if (lower.length < 2) return { query: q, matches: [], customUrl: null };

  const scored = MCP_CONNECTOR_PRESETS.flatMap((service) => {
    const name = service.name.toLowerCase();
    const id = service.presetId.toLowerCase();
    const hay = `${id} ${name} ${service.url.toLowerCase()}`;
    let score = 0;
    if (id === lower || name === lower) score = 100;
    else if (name.startsWith(lower) || id.startsWith(lower)) score = 80;
    else if (name.includes(lower) || id.includes(lower)) score = 60;
    else if (lower.length >= 3 && !GENERIC_CONNECTOR_TOKENS.has(lower) && hay.includes(lower)) {
      score = 40;
    }
    const tokens = lower
      .split(/[^a-z0-9]+/)
      .filter((token) => token.length >= 2 && !GENERIC_CONNECTOR_TOKENS.has(token));
    if (tokens.length > 0 && tokens.every((token) => hay.includes(token))) {
      score = Math.max(score, 50);
    }
    return score > 0 ? [{ service, score }] : [];
  }).sort((a, b) => b.score - a.score || a.service.name.localeCompare(b.service.name));

  return {
    query: q,
    matches: scored.slice(0, 8).map(({ service }) => toMatch(service)),
    customUrl,
  };
};

const handlers = {
  orchestrator_capabilities: McpToolAccess.reads(() =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const service = yield* OrchestratorMcpService.OrchestratorMcpService;
      return yield* service.capabilities(scope);
    }),
  ),
  delegate_task: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const service = yield* OrchestratorMcpService.OrchestratorMcpService;
      return yield* service.delegateTask(scope, input);
    }),
  ),
  task_status: McpToolAccess.actsAsCaller(({ taskId }) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const service = yield* OrchestratorMcpService.OrchestratorMcpService;
      return yield* service.taskStatus(scope, taskId);
    }),
  ),
  task_cancel: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const service = yield* OrchestratorMcpService.OrchestratorMcpService;
      return yield* service.cancelTask(scope, input);
    }),
  ),
  schedule_task: McpToolAccess.startsThreads(
    // A scheduled task runs with the caller's own modes.
    () => ({}),
    (input) =>
      Effect.gen(function* () {
        const scope = yield* McpInvocationContext.McpInvocationContext;
        const service = yield* OrchestratorMcpService.OrchestratorMcpService;
        return yield* service.scheduleTask(scope, input);
      }),
  ),
  list_scheduled_tasks: McpToolAccess.reads((input) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const service = yield* OrchestratorMcpService.OrchestratorMcpService;
      return yield* service.listScheduledTasks(scope, input);
    }),
  ),
  update_scheduled_task: McpToolAccess.writes((input) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const service = yield* OrchestratorMcpService.OrchestratorMcpService;
      return yield* service.updateScheduledTask(scope, input);
    }),
  ),
  delete_scheduled_task: McpToolAccess.writes((input) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const service = yield* OrchestratorMcpService.OrchestratorMcpService;
      return yield* service.deleteScheduledTask(scope, input);
    }),
  ),
  request_secret: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const service = yield* OrchestratorMcpService.OrchestratorMcpService;
      return yield* service.requestSecret(scope, input);
    }),
  ),
  request_connector: McpToolAccess.reads((input) =>
    Effect.sync(() => resolveConnectorRequest(input.query)),
  ),
  create_threads: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const service = yield* OrchestratorMcpService.OrchestratorMcpService;
      return yield* service.createThreads(scope, input);
    }),
  ),
  dak_thread_list: McpToolAccess.reads((input) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const service = yield* OrchestratorMcpService.OrchestratorMcpService;
      return yield* service.listThreads(scope, input);
    }),
  ),
  // Reading a child's finished result also acknowledges its delivery to the
  // reader's own thread. That is bookkeeping on the caller's own subagent, not
  // a change to anything it reads, so this stays a read.
  dak_thread_read: McpToolAccess.reads((input) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const service = yield* OrchestratorMcpService.OrchestratorMcpService;
      return yield* service.readThread(scope, input);
    }),
  ),
  dak_thread_update: McpToolAccess.writesThreads(
    (input) => [input.threadId],
    (input) =>
      Effect.gen(function* () {
        const scope = yield* McpInvocationContext.McpInvocationContext;
        const service = yield* ThreadMetadataMcpService.ThreadMetadataMcpService;
        return yield* service.update(scope, input);
      }),
  ),
  dak_thread_send: McpToolAccess.writesThreads(
    (input) => [input.threadId],
    (input) =>
      Effect.gen(function* () {
        const scope = yield* McpInvocationContext.McpInvocationContext;
        const service = yield* OrchestratorMcpService.OrchestratorMcpService;
        return yield* service.sendToThread(scope, input);
      }),
  ),
  dak_thread_wait: McpToolAccess.reads((input) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const service = yield* OrchestratorMcpService.OrchestratorMcpService;
      return yield* service.waitForThread(scope, input);
    }),
  ),
  dak_thread_interrupt: McpToolAccess.writesThreads(
    (input) => [input.threadId],
    (input) =>
      Effect.gen(function* () {
        const scope = yield* McpInvocationContext.McpInvocationContext;
        const service = yield* OrchestratorMcpService.OrchestratorMcpService;
        return yield* service.interruptThread(scope, input);
      }),
  ),
} satisfies McpToolAccess.Handlers<typeof OrchestratorToolkit.tools>;

export const layer = McpToolAccess.toLayer(OrchestratorToolkit, handlers);
