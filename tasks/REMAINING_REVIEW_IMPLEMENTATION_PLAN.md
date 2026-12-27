# 残りレビュー項目 実装計画

作成日: 2026-12-27  
対象コミット: `69004c6 fix: harden AI action approvals and security`  
対象ブランチ: `main`

## 対象範囲

以下 3 項目のみを実装対象にする。

1. React Doctor advisory CI gate
2. Web fetch helper 小規模追加
3. CLI proposals list / show の read-only 追加

## 対象外

以下は今回実装しない。

- ESLint の新規導入
- React Doctor の blocking gate 化
- 巨大 React ページの分割
- Web 全ページの一括 fetch 置換
- CLI / MCP からの proposal approve / request-approval 追加
- `incident_action_proposals` の partial unique index
- FK 制約の導入
- DB schema / migration 変更

## 全体方針

- 3 項目は独立性が高いため、できれば別コミットまたは別 PR に分ける。
- Phase 1 の安全境界を維持する。
  - AI は承認できない。
  - CLI / MCP は任意コマンドを実行しない。
  - `stop` の admin only 制約を変えない。
  - proposal の approve 機能は新設しない。
- secrets / `.env` 値は出力・記録しない。
- CI の permission は `contents: read` を維持する。
- 既存の format / typecheck / unit test / build / E2E / audit を壊さない。

## 推奨実施順

```text
1. React Doctor advisory CI gate
2. Web fetch helper 小規模追加
3. CLI proposals list / show read-only 追加
```

3 は API の単一 proposal 取得 route 追加を含むが、1 / 2 とは独立している。並行実装も可能。

---

## 1. React Doctor advisory CI gate

### 目的

React 特有の問題を CI 上で可視化する。既存の警告が多い状態でも PR を red にせず、新規問題の増加に気づける状態を作る。

### 現状

- CI は format / typecheck / tests / build / audit / E2E を実行済み。
- React Doctor / ESLint は CI に未導入。
- 過去レビューでは `apps/web` の React Doctor スコアは `43 / 100`、警告 58 件、エラー 0 件。
- 既存警告が多いため、最初から blocking gate にすると実用的でない。

### 実装方針

- React Doctor を root の devDependency として exact version で固定する。
  - `@latest` の毎回取得は避ける。
  - lockfile で再現可能にする。
  - 依存追加が大きすぎる場合のみ、pinned な `npx react-doctor@<version>` に fallback する。
- root `package.json` に実行用 script を追加する。
- `.github/workflows/ci.yml` に advisory 用の job を追加する。
  - GitHub Action のコメント / commit status 機能は使わない。
  - workflow permission は `contents: read` のまま。
  - findings があっても fail しない `--blocking none` を使う。
- telemetry / score API は無効化する。
  - `--no-telemetry`
  - `--no-score`
- 初期 CI では Socket.dev 連携も切って deterministic にする。
  - `--no-supply-chain`
- PR では changed scope、main push では full scope を想定する。
  - PR は `fetch-depth: 0` で base と比較する。
  - base は PR の target branch を使う。
- 将来 `--blocking error` に上げる判断用に、job 内コメントで advisory であることを明記する。

### 変更対象ファイル

- `package.json`
- `pnpm-lock.yaml`
- `.github/workflows/ci.yml`
- 必要なら `tasks/REMAINING_REVIEW_DECISIONS.md` または `docs/CODE_REVIEW.md` の実施状況追記

### 想定コマンド

ローカル advisory:

```text
pnpm exec react-doctor apps/web --blocking none --no-telemetry --no-score --no-supply-chain
```

PR CI:

```text
pnpm exec react-doctor apps/web \
  --scope changed \
  --base origin/<target-branch> \
  --blocking none \
  --no-telemetry \
  --no-score \
  --no-supply-chain
```

main push CI:

```text
pnpm exec react-doctor apps/web \
  --scope full \
  --blocking none \
  --no-telemetry \
  --no-score \
  --no-supply-chain
```

### テスト・確認

- `pnpm install --frozen-lockfile` が成功する。
- `pnpm exec react-doctor ...` がローカルで実行できる。
- findings があっても `--blocking none` で exit code 0 になる。
- CI 上で PR / main push の両方で job が動く。
- workflow permission が増えていない。
- `pnpm audit --prod` が失敗しない。
- 必要なら dev dependency を含む `pnpm audit` も確認する。
- `pnpm format:check` が通る。

### 受け入れ条件

- PR で React Doctor の結果が CI ログで確認できる。
- 既存警告があっても CI が fail しない。
- telemetry / score / GitHub コメント権限が不要。
- 後から blocking 化する場合、`--blocking error` に変更するだけで gate 化できる。

### リスクと緩和

| リスク                                  | 緩和                                                                            |
| --------------------------------------- | ------------------------------------------------------------------------------- |
| 既存警告で CI が常に赤くなる            | `--blocking none` の advisory 固定                                              |
| 外部 telemetry / score API へ送信される | `--no-telemetry --no-score`                                                     |
| Dependency 追加が重い                   | まず exact pinned devDependency を試し、重すぎる場合のみ pinned npx に fallback |
| `@latest` による再現性低下              | version 固定                                                                    |
| CI 時間増加                             | 別 job にし、PR は changed scope のみ                                           |

---

## 2. Web fetch helper 小規模追加

### 目的

Web の client page に散在している `fetch()` のうち、認証確認・エラー整形・JSON 取得を共通化する。全ページを一度に書き換えず、小さく安全に導入する。

### 現状

- `apps/web/app` 配下に直接 `fetch()` が多数ある。
- `/api/auth/me` の取得が 10 ページで重複している。
- 401 時の `/login` 遷移、problem JSON の detail 表示、`!response.ok` の扱いがページごとに実装されている。
- React Doctor でも fetch / effect 系警告が複数出ている。

### 実装方針

#### 共通 helper

新規に `apps/web/lib/api.ts` を追加する。

最小 API 案:

```ts
export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: "admin" | "operator" | "viewer";
}

export interface ApiProblem {
  type?: string;
  title?: string;
  status?: number;
  detail?: string;
}

export class ApiError extends Error {
  status: number;
  problem: ApiProblem | null;
}

export interface ApiRequestInit extends RequestInit {
  redirectOn401?: boolean;
}

export async function apiFetch(
  path: string,
  init?: ApiRequestInit,
): Promise<Response>;

export async function apiJson<T>(
  path: string,
  init?: ApiRequestInit,
): Promise<T>;

export function apiErrorMessage(error: unknown): string;

export function fetchAuthUser(): Promise<AuthUser>;
```

想定 behavior:

- GET / HEAD は既定で `cache: "no-store"` を使う。明示指定があれば尊重する。
- 401 の場合、既定で `/login` に遷移する。
  - `redirectOn401: false` で抑止可能にする。
  - SSR / 非ブラウザ環境では `typeof window !== "undefined"` を確認する。
- `!response.ok` の場合は problem JSON を parse し、`ApiError` を throw する。
  - `detail` → `title` → status ベースの fallback の順で message を作る。
- `apiJson<T>()` は `apiFetch()` の結果を JSON として返す。
- `fetchAuthUser()` は `/api/auth/me` を `apiJson<AuthUser>()` で取得する。
- リダイレクト以外の副作用やグローバル state は持たない。
- 自動 retry は入れない。

#### 移行範囲

段階的に移行する。

Phase A: 認証確認の共通化

- 10 ページの `/api/auth/me` 個別 fetch を `fetchAuthUser()` に置き換える。
- 各ページの local `AuthUser` interface は共通型に寄せる。
- 各ページの loading / error / active flag の挙動は変えない。
- `Promise.all` 内の auth fetch も同じ helper に置換する。

Phase B: 代表ページの API fetch を helper へ移行

- `apps/web/app/reports/page.tsx`
- `apps/web/app/approvals/page.tsx`
- `apps/web/app/audit/page.tsx`

上記では list / detail は `apiJson`、POST は `apiFetch`（または JSON 送信 helper）へ置換する。

- `login/page.tsx` は自動 `/login` redirect と相性が悪いため、今回の移行対象から外す。必要なら `redirectOn401: false` で別途対応する。
- dashboard / services / settings / incidents / logs の全 fetch は今回書き換えない。

### 変更対象ファイル

- 新規: `apps/web/lib/api.ts`
- 新規: `apps/web/lib/api.test.ts`
- `apps/web/package.json`
  - `tsx` devDependency 追加
  - `test` script 追加
- 認証確認を置換する 10 ページ:
  - `apps/web/app/page.tsx`
  - `apps/web/app/services/page.tsx`
  - `apps/web/app/incidents/page.tsx`
  - `apps/web/app/approvals/page.tsx`
  - `apps/web/app/logs/page.tsx`
  - `apps/web/app/hosts/page.tsx`
  - `apps/web/app/settings/page.tsx`
  - `apps/web/app/admin/users/page.tsx`
  - `apps/web/app/audit/page.tsx`
  - `apps/web/app/reports/page.tsx`
- 代表ページの fetch 移行:
  - `apps/web/app/reports/page.tsx`
  - `apps/web/app/approvals/page.tsx`
  - `apps/web/app/audit/page.tsx`

### テスト

`apps/web/lib/api.test.ts` を追加し、Node test + tsx で検証する。

- 正常 JSON 取得
- 既定 `no-store` が付く
- problem JSON の `detail` が `ApiError` に入る
- 401 で `/login` に遷移する
- `redirectOn401: false` で遷移しない
- `fetchAuthUser()` が `/api/auth/me` を呼ぶ
- `apiErrorMessage()` が `ApiError` / 通常 `Error` / 未知値を処理する

### 確認項目

- `pnpm format`
- `pnpm typecheck`
- `pnpm --filter @sys4sys/web test`
- `pnpm --filter @sys4sys/web build`
- `pnpm test`
- 手動 smoke:
  - ログイン成功
  - dashboard 表示
  - reports / approvals / audit の一覧・詳細・操作
  - session なし / 期限切れで `/login` に遷移する
  - 409 / 422 の problem detail が UI に表示される
  - `approvals` の承認 / 却下が従来通り動作する

### 受け入れ条件

- `/api/auth/me` の重複処理が helper に集約されている。
- reports / approvals / audit で問題 JSON の detail が一貫して表示される。
- 401 のリダイレクト挙動が既存通り。
- すべての page が既存の user role 判定を維持している。
- 全ページ一括の大規模書き換えになっていない。

### リスクと緩和

| リスク                                         | 緩和                                                                    |
| ---------------------------------------------- | ----------------------------------------------------------------------- |
| 401 redirect が login page で loop する        | login page は移行対象外。必要なら `redirectOn401: false`                |
| エラー文言が変わる                             | `detail` を優先し、fallback は既存相当にする。代表ページで manual smoke |
| `Promise.all` の戻り値変更で role 判定が壊れる | auth fetch のみ置換し、返却型を `AuthUser` に固定                       |
| 全ページ移行で差分が大きくなる                 | auth/me と 3 ページに限定する                                           |
| helper が過剰抽象化になる                      | `apiFetch` / `apiJson` / `fetchAuthUser` / error helper に限定する      |

---

## 3. CLI proposals list / show の read-only 追加

### 目的

人間の operator が CLI から AI action proposal を一覧 / 詳細確認できるようにする。承認操作や提案実行は追加しない。

### 現状

- API には以下がある。
  - `GET /api/action-proposals`
  - `POST /api/action-proposals/:id/request-approval`
- CLI には `approvals list / approve / reject` がある。
- CLI の `incidents get` はインシデント詳細内に AI proposals を表示できる。
- ただし proposal 単体の list / show コマンドはない。
- API に単一 proposal を取得する `GET /api/action-proposals/:id` がない。
- MCP には proposal 用 tool がない。今回 MCP は変更しない。

### 実装方針

#### API

`apps/api/src/routes/action-proposals.ts` に単一取得 route を追加する。

- `GET /api/action-proposals/:id`
- `preHandler: requireAuth`
- scope: `approvals:read`
- 認証済み user であれば取得可能。
- 見つからない場合は 404 problem を返す。
- response は以下の形にする。

```json
{
  "proposal": {
    "id": "...",
    "incidentId": "...",
    "serviceId": "...",
    "actionType": "restart",
    "status": "proposed",
    "risk": "low",
    "confidence": 0.9,
    "rationale": "...",
    "approvalId": null,
    "actionId": null,
    "createdAt": "...",
    "expiresAt": "...",
    "decidedAt": null,
    "executedAt": null,
    "error": null
  }
}
```

既存の `proposalResponse()` を再利用する。

#### CLI

新規に `apps/cli/src/commands/proposals.ts` を追加する。

実装コマンド:

```text
sys4sys proposals list [--incident <id>] [--status <status>] [--limit <n>] [--json]
sys4sys proposals show <proposalId> [--json]
```

`proposals list`:

- `actionProposalQuerySchema` で query を validation する。
- `--incident` は `incidentId` に mapping する。
- `--status` は proposal status を validation する。
- `--limit` は既定 50、1〜200。
- `GET /api/action-proposals?...` を呼ぶ。
- text 出力は table:
  - ID（short）
  - ACTION
  - STATUS
  - RISK
  - CONFIDENCE
  - INCIDENT
  - SERVICE
  - APPROVAL
  - EXPIRES
- `--json` は API response をそのまま出力する。
- `options.output` を尊重する。

`proposals show`:

- positional は proposal ID 1 つのみ。
- `GET /api/action-proposals/:id` を呼ぶ。
- text 出力は ID / Incident / Service / Action / Status / Risk / Confidence / Approval / Action ID / Created / Expires / Decided / Executed / Error / Rationale を表示する。
- `--json` は取得 response をそのまま出力する。
- `snapshot` は text では表示しない。必要なら `--json` で確認する。

#### CLI 登録

- `apps/cli/src/index.ts`
  - `proposals` group を追加。
  - `list` / `show` のみ許可。
- `apps/cli/src/commands/metadata.ts`
  - `proposals list`
  - `proposals show`
  - 両方 `mutating: false`, `requiresConfirmation: false`, `requiredScopes: ["approvals:read"]`
  - help と examples を追加。
- `apps/cli/src/commands/registry.test.ts`
  - `proposals` group の help / resolution を確認する test を追加。

### 明示的に追加しないもの

- `proposals request-approval`
- `proposals approve`
- `proposals reject`
- `proposals execute`
- MCP proposal tool
- IPC / shell 実行

これらは別途、安全境界の review を行う。

### 変更対象ファイル

- API:
  - `apps/api/src/routes/action-proposals.ts`
  - `apps/api/src/routes/action-proposals.test.ts`
  - `docs/openapi.yaml`
- CLI:
  - 新規: `apps/cli/src/commands/proposals.ts`
  - 新規: `apps/cli/src/commands/proposals.test.ts`
  - `apps/cli/src/index.ts`
  - `apps/cli/src/commands/metadata.ts`
  - `apps/cli/src/commands/registry.test.ts`
  - `docs/cli-schema.json`（`pnpm schema:generate` で更新）
- docs:
  - `tasks/AI_ACTION_APPROVAL_PLAN.md` の CLI 実施状況を必要に応じて追記
  - `docs/CODE_REVIEW.md` の残項目追記を必要に応じて更新

### テスト

API:

- 既存 proposal を `GET /api/action-proposals/:id` で取得できる。
- 存在しない ID で 404。
- 未認証で 401。
- response に `proposal` が含まれる。
- `proposalResponse()` の既存 list と field が一致する。

CLI:

- `proposals list` が `incidentId` / `status` / `limit` を API query に mappingする。
- `proposals list --json` が API response を JSON 出力する。
- `proposals show <id>` が `/api/action-proposals/<id>` を呼ぶ。
- `proposals show <id> --json` が JSON を出力する。
- ID なし / 余分な positional で `UsageError`。
- 不正 status / limit で `UsageError`。
- list / show が POST を送らない。

### 確認項目

- `pnpm format`
- `pnpm typecheck`
- `pnpm --filter @sys4sys/api test`
- `pnpm --filter sys4sys test`
- `pnpm schema:generate`
- `git diff --exit-code -- docs/cli-schema.json`
- `pnpm test`
- `pnpm build`
- `pnpm test:e2e`
- 手動 smoke:
  - `sys4sys proposals list --incident <id>`
  - `sys4sys proposals list --status proposed --json`
  - `sys4sys proposals show <id>`
  - `sys4sys approvals list` が従来通り動く

### 受け入れ条件

- operator が CLI から proposal を一覧 / 詳細確認できる。
- read-only であり、POST / approve / request-approval を一切送らない。
- scope は `approvals:read` のみ。
- API 単体取得 route が OpenAPI に反映されている。
- CLI schema が最新化されている。
- 既存 approvals / incidents コマンドに回帰がない。

### リスクと緩和

| リスク                                            | 緩和                                               |
| ------------------------------------------------- | -------------------------------------------------- |
| `show` のために全 proposal を client 側で走査する | API に `GET /action-proposals/:id` を追加する      |
| 余分な書き込み機能まで実装してしまう              | read-only の list / show に限定する                |
| API response shape が list とずれる               | 既存 `proposalResponse()` を再利用する             |
| CLI schema 更新漏れ                               | `pnpm schema:generate` と CI の diff check を使う  |
| snapshot など詳細を text に出しすぎる             | text は summary と rationale まで。raw は `--json` |

---

## 推奨コミット分割

### Commit 1: React Doctor advisory CI gate

```text
chore: add advisory React Doctor CI check
```

含むもの:

- root devDependency / script
- lockfile
- CI job
- docs status note（必要なら）

### Commit 2: Web fetch helper

```text
refactor(web): add shared fetch and auth helpers
```

含むもの:

- `apps/web/lib/api.ts`
- `apps/web/lib/api.test.ts`
- `apps/web/package.json`
- `/api/auth/me` 置換
- reports / approvals / audit の限定的移行

### Commit 3: CLI proposals read-only

```text
feat(cli): add read-only proposal list and show commands
```

含むもの:

- API 単一 proposal GET
- CLI proposals list / show
- metadata / help / schema
- tests
- OpenAPI / docs

---

## 最終検証

3 項目実装後に以下を実行する。

```text
pnpm format
pnpm format:check
pnpm typecheck
pnpm test
pnpm --filter @sys4sys/web build
pnpm --filter @sys4sys/api test
pnpm --filter sys4sys test
pnpm schema:generate
git diff --exit-code -- docs/cli-schema.json
pnpm build
pnpm test:e2e
pnpm audit --prod
```

## 完了判定

- React Doctor が PR / main push で advisory 実行される。
- React Doctor が CI を fail させず、telemetry / score / PR コメント権限を使わない。
- Web の `/api/auth/me` が共通 helper に集約され、代表ページの fetch が helper を使う。
- CLI から proposal の list / show ができる。
- CLI proposal 操作は read-only で、POST を送らない。
- DB schema / migration / Phase 1 の承認・実行境界に変更がない。
- 既存の全 validation が成功する。
