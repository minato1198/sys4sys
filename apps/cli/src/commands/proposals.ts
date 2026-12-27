import { actionProposalQuerySchema } from "@sys4sys/shared";
import { ZodError } from "zod";
import type { ApiClient } from "../client.js";
import { UsageError } from "../errors.js";
import {
  printJson,
  printTable,
  shortId,
  writeErr,
  writeOut,
} from "../output.js";
import { parseLimit, type CommandOptions } from "./services.js";

interface ActionProposalItem {
  id: string;
  incidentId: string;
  analysisId: string | null;
  serviceId: string;
  actionType: string;
  status: string;
  risk: string;
  confidence: number;
  rationale: string | null;
  parameters: Record<string, unknown> | null;
  snapshot: Record<string, unknown>;
  analysisRequestedBy: string | null;
  approvalId: string | null;
  actionId: string | null;
  createdAt: string | null;
  expiresAt: string | null;
  decidedAt: string | null;
  executedAt: string | null;
  error: string | null;
}

interface ActionProposalListResponse {
  items: ActionProposalItem[];
  total: number;
}

interface ActionProposalDetailResponse {
  proposal: ActionProposalItem;
}

function out(options: CommandOptions, text: string): void {
  void writeOut(options.output, text);
}

function requireId(positionals: string[], command: string): string {
  const id = positionals[0]?.trim();
  if (!id) throw new UsageError(`${command} には提案IDが必要です。`);
  if (positionals.length > 1) {
    throw new UsageError(
      `${command} には提案ID以外の引数を指定できません: ${positionals
        .slice(1)
        .join(" ")}`,
    );
  }
  return id;
}

function parseProposalQuery(options: CommandOptions): URLSearchParams {
  parseLimit(options.limit, 50, 200);
  try {
    const query = actionProposalQuerySchema.parse({
      incidentId: options.incident,
      status: options.status,
      limit: options.limit ?? 50,
    });
    const params = new URLSearchParams();
    if (query.incidentId) params.set("incidentId", query.incidentId);
    if (query.status) params.set("status", query.status);
    params.set("limit", String(query.limit));
    return params;
  } catch (error) {
    if (error instanceof ZodError) {
      throw new UsageError(
        `--incident / --status / --limit が不正です: ${error.issues
          .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
          .join("; ")}`,
      );
    }
    throw error;
  }
}

function confidenceLabel(value: number): string {
  return `${(value * 100).toFixed(0)}%`;
}

export async function listProposals(
  client: ApiClient,
  options: CommandOptions,
): Promise<void> {
  const params = parseProposalQuery(options);
  const response = await client.request<ActionProposalListResponse>(
    "GET",
    `/api/action-proposals?${params.toString()}`,
  );

  if (options.json) {
    printJson(response, options.output);
    return;
  }

  printTable(
    [
      "ID",
      "ACTION",
      "STATUS",
      "RISK",
      "CONFIDENCE",
      "INCIDENT",
      "SERVICE",
      "APPROVAL",
      "EXPIRES",
    ],
    response.items.map((item) => [
      shortId(item.id),
      item.actionType,
      item.status,
      item.risk,
      confidenceLabel(item.confidence),
      item.incidentId,
      item.serviceId,
      item.approvalId ?? "-",
      item.expiresAt ?? "-",
    ]),
    options.output,
  );
  writeErr(options.output, `total: ${response.total}\n`);
}

export async function showProposal(
  client: ApiClient,
  positionals: string[],
  options: CommandOptions,
): Promise<void> {
  const id = requireId(positionals, "proposals show");
  const response = await client.request<ActionProposalDetailResponse>(
    "GET",
    `/api/action-proposals/${encodeURIComponent(id)}`,
  );

  if (options.json) {
    printJson(response, options.output);
    return;
  }

  const proposal = response.proposal;
  out(options, `ID:         ${proposal.id}\n`);
  out(options, `Incident:   ${proposal.incidentId}\n`);
  out(options, `Service:    ${proposal.serviceId}\n`);
  out(options, `Action:     ${proposal.actionType}\n`);
  out(options, `Status:     ${proposal.status}\n`);
  out(options, `Risk:       ${proposal.risk}\n`);
  out(options, `Confidence: ${confidenceLabel(proposal.confidence)}\n`);
  out(options, `Approval:   ${proposal.approvalId ?? "-"}\n`);
  out(options, `Action ID:  ${proposal.actionId ?? "-"}\n`);
  out(options, `Created:    ${proposal.createdAt ?? "-"}\n`);
  out(options, `Expires:    ${proposal.expiresAt ?? "-"}\n`);
  out(options, `Decided:    ${proposal.decidedAt ?? "-"}\n`);
  out(options, `Executed:   ${proposal.executedAt ?? "-"}\n`);
  out(options, `Error:      ${proposal.error ?? "-"}\n`);
  out(options, `Rationale:  ${proposal.rationale ?? "-"}\n`);
}
