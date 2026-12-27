import assert from "node:assert/strict";
import test from "node:test";
import { ApiClient } from "../client.js";
import { UsageError } from "../errors.js";
import { memoryOutput, type MemoryOutput } from "../test-output.js";
import { json, queryOf, startTestServer } from "../test-server.js";
import type { CommandOptions } from "./services.js";
import { listProposals, showProposal } from "./proposals.js";

function baseOptions(
  memory: MemoryOutput,
  overrides: Partial<CommandOptions> = {},
): CommandOptions {
  return {
    json: false,
    showEnv: false,
    dryRun: false,
    yes: false,
    wait: false,
    output: memory.output,
    ...overrides,
  };
}

function proposalItem(overrides: Record<string, unknown> = {}) {
  return {
    id: "prop-1",
    incidentId: "inc-1",
    analysisId: "ana-1",
    serviceId: "svc-1",
    actionType: "restart",
    status: "proposed",
    risk: "low",
    confidence: 0.9,
    rationale: "service is down",
    parameters: null,
    snapshot: { serviceStatus: "stopped" },
    analysisRequestedBy: null,
    approvalId: null,
    actionId: null,
    createdAt: "2026-10-01T00:00:00.000Z",
    expiresAt: "2026-10-01T00:30:00.000Z",
    decidedAt: null,
    executedAt: null,
    error: null,
    ...overrides,
  };
}

test("proposals list maps filters to API and outputs JSON", async () => {
  const server = await startTestServer((request, response) => {
    const url = queryOf(request.url ?? "/");
    if (request.method === "GET" && url.pathname === "/api/action-proposals") {
      json(response, { items: [proposalItem()], total: 1 });
      return;
    }

    json(
      response,
      { type: "about:blank", title: "Not Found", status: 404, detail: "no" },
      404,
    );
  });

  const memory = memoryOutput();
  try {
    await listProposals(
      new ApiClient({ apiUrl: server.url, sessionCookie: "test" }),
      baseOptions(memory, {
        incident: "inc-1",
        status: "proposed",
        limit: "20",
        json: true,
      }),
    );
    const url = queryOf(server.requests[0]?.url ?? "");
    assert.equal(url.pathname, "/api/action-proposals");
    assert.equal(url.searchParams.get("incidentId"), "inc-1");
    assert.equal(url.searchParams.get("status"), "proposed");
    assert.equal(url.searchParams.get("limit"), "20");
    assert.equal(JSON.parse(memory.out).total, 1);
    assert.equal(
      server.requests.some((request) => request.method === "POST"),
      false,
    );
  } finally {
    await server.close();
  }
});

test("proposals list renders a read-only table", async () => {
  const server = await startTestServer((request, response) => {
    const url = queryOf(request.url ?? "/");
    if (request.method === "GET" && url.pathname === "/api/action-proposals") {
      json(response, { items: [proposalItem()], total: 1 });
      return;
    }

    json(
      response,
      { type: "about:blank", title: "Not Found", status: 404, detail: "no" },
      404,
    );
  });

  const memory = memoryOutput();
  try {
    await listProposals(
      new ApiClient({ apiUrl: server.url, sessionCookie: "test" }),
      baseOptions(memory),
    );
    assert.match(memory.out, /ID/);
    assert.match(memory.out, /restart/);
    assert.match(memory.out, /proposed/);
    assert.match(memory.out, /90%/);
    assert.match(memory.out, /inc-1/);
    assert.match(memory.out, /svc-1/);
    assert.match(memory.err, /total: 1/);
    assert.equal(
      server.requests.some((request) => request.method === "POST"),
      false,
    );
  } finally {
    await server.close();
  }
});

test("proposals show fetches one proposal and prints details", async () => {
  const server = await startTestServer((request, response) => {
    const url = queryOf(request.url ?? "/");
    if (
      request.method === "GET" &&
      url.pathname === "/api/action-proposals/prop-1"
    ) {
      json(response, { proposal: proposalItem() });
      return;
    }

    json(
      response,
      { type: "about:blank", title: "Not Found", status: 404, detail: "no" },
      404,
    );
  });

  const memory = memoryOutput();
  try {
    await showProposal(
      new ApiClient({ apiUrl: server.url, sessionCookie: "test" }),
      ["prop-1"],
      baseOptions(memory),
    );
    assert.match(memory.out, /ID:\s+prop-1/);
    assert.match(memory.out, /Incident:\s+inc-1/);
    assert.match(memory.out, /Service:\s+svc-1/);
    assert.match(memory.out, /Rationale:\s+service is down/);
    assert.equal(server.requests.length, 1);
    assert.equal(server.requests[0]?.method, "GET");
  } finally {
    await server.close();
  }
});

test("proposals show --json prints the API response", async () => {
  const server = await startTestServer((request, response) => {
    const url = queryOf(request.url ?? "/");
    if (
      request.method === "GET" &&
      url.pathname === "/api/action-proposals/prop-1"
    ) {
      json(response, { proposal: proposalItem() });
      return;
    }

    json(
      response,
      { type: "about:blank", title: "Not Found", status: 404, detail: "no" },
      404,
    );
  });

  const memory = memoryOutput();
  try {
    await showProposal(
      new ApiClient({ apiUrl: server.url, sessionCookie: "test" }),
      ["prop-1"],
      baseOptions(memory, { json: true }),
    );
    assert.equal(JSON.parse(memory.out).proposal.id, "prop-1");
    assert.equal(
      server.requests.some((request) => request.method === "POST"),
      false,
    );
  } finally {
    await server.close();
  }
});

test("proposals show rejects missing or extra positional arguments", async () => {
  const server = await startTestServer((_request, response) => {
    json(
      response,
      { type: "about:blank", title: "Not Found", status: 404, detail: "no" },
      404,
    );
  });

  const memory = memoryOutput();
  const client = new ApiClient({
    apiUrl: server.url,
    sessionCookie: "test",
  });
  try {
    await assert.rejects(
      showProposal(client, [], baseOptions(memory)),
      UsageError,
    );
    await assert.rejects(
      showProposal(client, ["prop-1", "extra"], baseOptions(memory)),
      UsageError,
    );
    assert.equal(server.requests.length, 0);
  } finally {
    await server.close();
  }
});

test("proposals list rejects invalid status and limit", async () => {
  const server = await startTestServer((_request, response) => {
    json(
      response,
      { type: "about:blank", title: "Not Found", status: 404, detail: "no" },
      404,
    );
  });

  const memory = memoryOutput();
  const client = new ApiClient({
    apiUrl: server.url,
    sessionCookie: "test",
  });
  try {
    await assert.rejects(
      listProposals(client, baseOptions(memory, { status: "bogus" })),
      UsageError,
    );
    await assert.rejects(
      listProposals(client, baseOptions(memory, { limit: "201" })),
      UsageError,
    );
    await assert.rejects(
      listProposals(client, baseOptions(memory, { limit: "abc" })),
      UsageError,
    );
    assert.equal(server.requests.length, 0);
  } finally {
    await server.close();
  }
});
