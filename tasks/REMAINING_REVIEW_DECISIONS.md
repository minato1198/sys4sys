# sys4sys 残りレビュー項目の実施判断メモ

作成日: 2026-11-08  
対象コミット: `69004c6 fix: harden AI action approvals and security`  
対象ブランチ: `main`

本メモは、前回レビュー後に意図的に未実施とした項目について、「今すぐ修正すべきか / 次に見送るべきか / 様子見でよいか」を判断するための情報整理です。実装済みかどうかの判断材料として、現状、リスク、コスト、推奨優先度、判断基準をまとめています。

---

## 結論サマリ

| 項目                                                              | 優先度 | 推奨                                                        |
| ----------------------------------------------------------------- | ------ | ----------------------------------------------------------- |
| React Doctor の fetch layer 共通化                                | 中〜高 | 小規模な共通ヘルパーから導入する価値は高い                  |
| 巨大 React ページの分割                                           | 低〜中 | 機能改修時に合わせて分割するのが良い                        |
| ESLint / React Doctor の CI gate 化                               | 高     | React Doctor を advisory gate から導入するのが妥当          |
| CLI からの AI 提案確認 / 承認拡張                                 | 中〜高 | 運用が CLI / MCP で行われるなら実装価値が高い               |
| `incident_action_proposals` の active status partial unique index | 低〜中 | 現状は必須ではない。追加するなら設計を絞る                  |
| FK 制約の本格導入                                                 | 低〜中 | 現状の削除設計では緊急度低。将来の hard delete 導入前に整備 |

---

## 1. React Doctor の fetch layer 共通化

### 現状

Web アプリは Next.js App Router の client component から直接 `fetch()` を呼んでいる箇所が多い。

現状の概算:

| ページ                              | 行数 | 直接 `fetch()` 数 |
| ----------------------------------- | ---: | ----------------: |
| `apps/web/app/services/page.tsx`    | 1905 |                13 |
| `apps/web/app/settings/page.tsx`    | 1110 |                10 |
| `apps/web/app/page.tsx`             | 1024 |                 9 |
| `apps/web/app/logs/page.tsx`        |  866 |                 9 |
| `apps/web/app/hosts/page.tsx`       |  478 |                 6 |
| `apps/web/app/incidents/page.tsx`   | 1219 |                 6 |
| `apps/web/app/admin/users/page.tsx` |  479 |                 5 |
| `apps/web/app/approvals/page.tsx`   |  647 |                 3 |
| `apps/web/app/reports/page.tsx`     |  492 |                 3 |
| `apps/web/app/audit/page.tsx`       |  373 |                 2 |
| `apps/web/app/login/page.tsx`       |  169 |                 1 |

また、複数のページで `/api/auth/me` を個別に fetch している。

### 実装価値

- 認証エラー処理の一貫性が高まる。
- 401 / 403 / 409 などの problem JSON 処理を共通化できる。
- 今後の fetch API 増加に対して変更点が減る。
- `auth/me` 取得・role 判定の重複を減らせる。
- accessibility / fetch 層の UI 修正がしやすくなる。

### 実施しない場合の影響

- 既存動作は問題なく継続する。
- 機能追加ごとに fetch 処理が増え、認証・エラー処理の揺れが大きくなる可能性がある。
- 修正時にページ個別対応が必要になり、保守性が落ちる。

### 実装コスト

- 小規模版なら低〜中。
- 提案しているのは完全な API client ではなく、まず共通ヘルパー程度。

例:

```text
apps/web/lib/api.ts
  - apiFetch(path, init)
  - apiJson(path, init)
  - authMe()
  - problemToMessage(errorBody)
```

さらに段階的に:

```text
apps/web/hooks/useAuth.ts
apps/web/lib/useApi.ts
```

### 推奨

実施した方が望ましい。ただし巨大抽象化は不要。

推奨方針:

1. 共通 fetch helper を 1 箇所追加。
2. 新規・変更ページから順に置き換え。
3. 既存ページは一度に全部書き換えない。
4. `auth/me` 取得だけ先に hook 化する。

### 判断基準

以下に 1 つでも当てはまるなら優先度を上げる。

- 今後 Web に AI 提案 / 承認操作 UI を追加する。
- CLI / MCP / API へ操作導線を増やす。
- 同一 API に対する fetch 処理が 2 箇所以上 duplicated する。
- 401 / 403 / 409 の表示仕様がページごとに違う。

---

## 2. 巨大 React ページの分割

### 現状

大きな page:

| ページ               | 行数 | Next.js build 後の page size | First Load JS |
| -------------------- | ---: | ---------------------------: | ------------: |
| `services`           | 1905 |                      9.83 kB |        120 kB |
| `incidents`          | 1219 |                      6.59 kB |        116 kB |
| `settings`           | 1110 |                      8.42 kB |        115 kB |
| `page.tsx` dashboard | 1024 |                      10.7 kB |        120 kB |
| `logs`               |  866 |                      5.12 kB |        115 kB |

Bundle size 自体は極端に大きいわけではない。問題は source の維持コストと状態の耦合度。

### 分割の利点

- review しやすくなる。
- UI 状態のバグを局所化できる。
- accessibility 修正がしやすくなる。
- React Doctor / lint での検出が読みやすくなる。
- 機能追加時の diff が小さくなる。

### 分割のリスク

- 一度に大きく分割すると UI 挙動を壊しやすい。
- 既存 state / effect の依存関係が複雑なページでは、分割中に制御系バグが混入する可能性がある。
- services / settings / dashboard 系は form・dialog・role 判定・polling が絡むため、回帰テストが必要。

### 実装コスト

- services: 高
- settings: 中〜高
- incidents: 中
- dashboard: 中
- logs: 中〜高

### 推奨

「今すぐ全部分割」は不要。

推奨方針:

1. 次回 services 機能を触るときに services を分割する。
2. 分割単位はまず UI block:
   - list/table
   - filters
   - detail panel
   - create/edit form
   - action buttons
   - deploy request section
3. state は page に残すか、custom hook へ移す。
4. 分割単位ごとに build + manual smoke + UI state 確認を行う。

### 判断基準

以下に当てはまるなら分割優先度を上げる。

- services ページに機能追加が続く。
- settings ページに AI 設定項目が増える。
- incidents / approvals の UX 改善が増える。
- 1 ファイル修正で影響範囲が把握しにくくなっている。

---

## 3. ESLint / React Doctor の CI gate 化

### 現状

CI には現在以下が入っている。

- `pnpm format:check`
- `pnpm test`
- `pnpm build`
- `pnpm --filter sys4sys test:e2e`
- `pnpm audit --prod`

一方、以下は未実施。

- ESLint
- React Doctor
- accessibility check CI
- dependency supply chain deep scan

`package.json` には ESLint / React Doctor 依存がない。

### React Doctor を使う利点

- React 特有の問題を deterministic に検出できる。
- fetch / state / effect / JSX / accessibility / performance / maintainability などを横断的に見れる。
- advisory mode で導入すれば既存 PR を即 red にしない。
- changed scope で「新規に導入した問題だけ」を gate 化できる。

### React Doctor の注意点

- 外部 CLI / GitHub Action を使う場合、CI 実行環境から外部サービスへアクセスする可能性がある。
- telemetry / score API / supply-chain 機能をどう扱うか決める必要がある。
- 最初から strict gate にすると、既存の警告が大量に出て信頼性が落ちる可能性がある。
- React 以外の package も monorepo にあるため、scan scope を絞らないとノイズが出やすい。

### ESLint との比較

ESLint は汎用的で config 自由度が高い。一方、React 特有の品質診断には別途設定と plugin 整備が必要。

React Doctor は今回の残り項目に近い診断を提供できる可能性が高い。

### 実装コスト

低〜中。

推奨手順:

1. ローカルでまず advisory scan を実行。

   ```text
   npx react-doctor@latest apps/web --scope full --blocking none --no-telemetry
   ```

2. 既存問題の量とノイズを確認。
3. CI では advisory gate から導入。

   ```text
   npx react-doctor@latest apps/web --scope changed --blocking none --no-telemetry
   ```

4. 信頼性が確認できたら error gate 化。

   ```text
   npx react-doctor@latest apps/web --scope changed --blocking error --no-telemetry
   ```

5. 必要なら React Doctor の公式 GitHub Action も検討。その場合、コメント・commit status・telemetry の可否を先に決める。

### 推奨

React Doctor advisory gate 化は優先度高。ESLint は当面不要。

推奨優先度:

```text
React Doctor advisory > ESLint generic lint
```

### 判断基準

以下に当てはまるなら CI gate 化を早く行う。

- AI agent が UI を変更する頻度が高い。
- accessibility / performance 診断を PR 単位で見たい。
- React Doctor をローカル skill として既に利用している。
- 巨大 page / fetch 層の問題を継続的に検出したい。

---

## 4. CLI からの AI 提案確認 / 承認拡張

### 現状

CLI には既存の approvals 操作がある。

- `sys4sys approvals list`
- `sys4sys approvals approve <id>`
- `sys4sys approvals reject <id>`

API には AI 提案関連 route がある。

- `GET /api/action-proposals`
- `POST /api/action-proposals/:id/request-approval`
- approvals list には proposal 情報が一部含まれる。

一方、CLI には以下が見当たらない。

- `proposals list`
- `proposals show`
- `proposals request-approval`
- `incidents proposals`

MCP にも AI action proposals 用の read/write tool は見当たらない。MCP には deploy request approve/reject 系はあるが、AI action proposal の一覧 / request-approval は整理されていない。

### 実装価値

- operator が CLI から AI 提案を見て、承認依頼できる。
- Web UI に限定されず、運用自動化や遠隔操作が可能になる。
- approvals 操作とのギャップが埋まる。
- incident / approval / proposal の追跡が CLI でも完結する。

### 安全上の重要ポイント

CLI / MCP に追加する場合でも、以下を崩してはいけない。

- AI は自分の提案を承認できない。
- CLI / MCP は arbitrary shell を実行しない。
- 承認は human actor の role / scope で守る。
- `stop` は admin only。
- high risk 提案は `AI_ACTION_HIGH_RISK_REQUIRE_ADMIN` を尊重する。
- `deploy` は Phase 1 で実行承認対象にしない、または既存 deploy approval 経路に限定する。
- 承認依頼はできるが、承認決定とは分離する。

### 想定コマンド

CLI:

```text
sys4sys proposals list --incident <incidentId>
sys4sys proposals show <proposalId>
sys4sys proposals request-approval <proposalId> --yes
```

または:

```text
sys4sys incidents proposals <incidentId>
```

MCP read tool:

```text
sys4sys_list_action_proposals
sys4sys_get_action_proposal
```

MCP write tool は慎重に:

```text
sys4sys_request_action_proposal_approval
```

これは approve ではない。request-approval 専用にする。

### 実装コスト

低〜中。API は存在するため、CLI client と command registration、test で済む可能性が高い。

### 推奨

CLI / MCP で運用するなら実装価値は高い。Web-only 運用を当面続けるなら優先度は下げてよい。

推奨範囲:

1. 最初に CLI list / show を追加。
2. 次に request-approval を `--yes` 付きで追加。
3. approve / reject は既存 `approvals` に任せる。
4. MCP は read tool から追加。write request-approval は後で検討。

### 判断基準

以下に当てはまるなら優先度を上げる。

- 管理者が headless server で運用する。
- Windows / WSL / NSSM 環境で Web にログインしにくい。
- 運用自動化や incident 対応 runbook に CLI を組み込みたい。
- 承認フローを CLI audit trail として使いたい。

---

## 5. `incident_action_proposals` の active status に対する partial unique index

### 現状

`approvals` にはすでに pending 重複を防ぐ partial unique index がある。

```text
uniqueIndex("approvals_pending_incident_uq")
  .on(table.incidentId)
  .where(approvals.status = 'pending')
```

migration:

```text
apps/api/drizzle/0009_gorgeous_nico_minoru.sql
```

これは既存重複 pending 承認を期限切れ处理后に index を作成する。

一方 `incident_action_proposals` には以下 index があるが、active status をまたぐ一意制約はない。

- incidentId + status
- serviceId + status
- approvalId
- actionId
- incidentId + dedupeKey

application 側は active proposal dedupe を行っている。

現状の active 扱い:

```text
proposed
pending_approval
approved
executing
succeeded
```

### この項目の目的

想定される目的:

- 同一 incident / service / action type で active 提案が重複するのを防ぐ。
- 同一 proposal に対して重複 approval を防ぐ。
- 再起動 / 起動操作の重複依頼を DB 層で止める。

### 現状リスク

application 側 dedupe と approvals pending unique があるため、緊急度は高くない。

ただし race condition に対しては DB 制約の方が強い。

### 実装候補

#### 案 A: 何もしない

メリット:

- 既存設計を変えない。
- 複数提案を許容する設計を維持できる。
- migration 作成不要。

デメリット:

- application race を完全には防止できない。
- 本番で active 重複が実際に起きた場合、原因追跡が難しい。

判断:

- 現時点で問題兆候がなければ様子見でよい。

#### 案 B: approvals 側の proposal 重複のみ防止

例:

```text
unique index on approvals(proposal_id)
where status = 'pending' and proposal_id is not null
```

メリット:

- 同一 proposal に対する pending approval 重複を DB 層で防止できる。
- 影響が狭い。

デメリット:

- 既に status migration がある可能性はあるが、既存データ cleanup が必要な場合がある。

判断:

- 追加するなら比較的安全。
- 今の `claimProposalApproval()` が proposal status を `proposed` からだけ `pending_approval` に更新しているため、優先度は高くない。

#### 案 C: active proposal の dedupe 限定で partial unique

例:

```text
unique index on incident_action_proposals(
  incident_id,
  action_type,
  service_id,
  dedupe_key
)
where status in ('proposed', 'pending_approval', 'approved', 'executing')
```

メリット:

- 同一 incident / service / action / rationale で active 重複しにくくなる。
- 承認依頼・実行の重複抑制に寄与する。

デメリット:

- rationale が少し変わると dedupeKey が変わるため、重複抑止力は限定的。
- 提案生成時に cleanup が必要になる可能性がある。
- `AI_ACTION_MAX_PROPOSALS` で複数提案を出す設計と相性が悪い箇所がある。

判断:

- 実装するならこの案が現実的。
- ただし「active status 全部に広い unique」より狭い条件が望ましい。

#### 案 D: incident 単位で active proposal を 1 件に制限

例:

```text
unique index on incident_action_proposals(incident_id)
where status in ('proposed', 'pending_approval', 'approved', 'executing')
```

メリット:

- 承認フローが単純化される。

デメリット:

- 複数提案を許容する現在設計に反する。
- 1 件の提案が stale だと他提案が作りにくくなる。
- UI / API で表示中の `proposed` 提案を大量に supersede する必要がある。

判断:

- 推奨しない。

### 推奨

現状は案 A、つまり様子見でよい。

追加する場合は案 B を優先。より強い active dedupe が欲しい場合は案 C を限定的に検討。

### 追加前に確認すべきデータ

実装前に query で確認すべきもの:

- 同一 incident に active proposal が重複している件数。
- 同一 incident / action_type / service_id で `proposed` / `pending_approval` が重複している件数。
- `approvals.proposal_id` を持つ pending approval が重複している件数。
- stale reconciliation 後に active proposal が残存している件数。

確認クエリの方向性:

```sql
SELECT
  incident_id,
  action_type,
  service_id,
  COUNT(*) AS count
FROM incident_action_proposals
WHERE status IN ('proposed', 'pending_approval', 'approved', 'executing')
GROUP BY
  incident_id,
  action_type,
  service_id
HAVING COUNT(*) > 1;
```

この query の結果が実運用で 0 件なら、急いで追加する理由は薄い。

---

## 6. FK 制約の本格導入

### 現状

API の SQLite 接続では `foreign_keys = ON` が有効。

```text
apps/api/src/db/index.ts
```

ただし schema には Drizzle の FK 定義がない。migration SQL にも `REFERENCES` はない。

つまり DB は FK 機能を使う設定だが、アプリ schema は FK 制約を定義していない。

### 現状の削除設計

- service delete は soft delete。
  - `isActive = false`
  - `status = stopped`
  - log sources は `enabled = false`
- incidents は hard delete が見当たらない。
- approvals / proposals / actions は hard delete していない。
- logs retention / port reservation などで delete はあるが、FK で守る必要が高いわけではない。

### FK を導入する利点

- 不正な incidentId / serviceId / approvalId / actionId を DB 層で排除できる。
- hard delete 時に cascade / restrict を設計できる。
- 参照整合性テストを増やせる。
- 将来の admin purge / retention 削除を安全にできる。

### FK を導入するリスク

SQLite での FK 追加は table rebuild を伴う場合があり、migration が複雑になる。

特に monorepo で既に migration journal がある場合、drizzle migration の生成・手動調整・既存 DB での検証が必要。

### 段階導入案

#### Phase A: 現状維持

- FK なし。
- application validation + indexes で維持。

妥当性:

- 現状 service soft delete 中心なら十分。
- 緊急度は低い。

#### Phase B: 読み取り整合性テスト追加

- FK 制約を追加する前に、不正参照を検出する test / query を増やす。

例:

- approvals.incident_id -> incidents.id 不正
- incident_action_proposals.incident_id -> incidents.id 不正
- incident_action_proposals.service_id -> services.id 不正
- actions.incident_id -> incidents.id 不正
- actions.proposal_id -> incident_action_proposals.id 不正

#### Phase C: 新規 table から FK を追加

将来新しい table を追加するなら、最初から FK を定義する方が安全。

#### Phase D: 既存 table へ FK を追加

hard delete 導入や purge 導入前に、以下を検討する。

- `RESTRICT` を基本にする。
- cascade は audit trail を壊さない範囲だけにする。
- migration 前に不正参照を cleanup する。
- SQLite table rebuild を伴う migration を local + CI で確認する。

### 推奨

今は Phase A でよい。

ただし以下が決まったら優先度を上げる。

- service hard delete を導入する。
- incident hard delete を導入する。
- retention purge で incident / approval / action を物理削除する。
- 監査証跡の完全性要件が強まる。

---

## 総合推奨順番

### 次に見る優先順位

1. React Doctor advisory CI gate
2. fetch / auth helper の小規模共通化
3. CLI proposals list / show
4. CLI proposals request-approval
5. accessibility check CI 化の拡張
6. services ページ分割
7. incidents / settings ページ分割
8. proposal 重複抑止の DB 制約追加
9. FK 制約の本格導入

### 当面見送ってよい項目

- 巨大 React ページの一括分割
- FK 制約の本格導入
- 広い条件の `incident_action_proposals` active unique index
- ESLint 導入

### 導入時に注意すべきガードレール

- React Doctor は advisory から開始する。
- fetch 共通化は巨大抽象を作らない。
- CLI 提案承認は approve 機能を新設しない。既存 approval decision API に委譲する。
- MCP 経由で AI に承認決定をさせない。
- active proposal unique は incident 全体を狭くしすぎない。
- FK cascade は監査ログを壊さない設計にする。

---

## 実装判断用チェックリスト

### 今すぐ着手すべきか？

| 項目                 | はいの場合                                    | いいえの場合                               |
| -------------------- | --------------------------------------------- | ------------------------------------------ |
| React Doctor CI gate | CI 診断を追加したい / AI agent が UI を変える | CI 負荷を増やしたくない / 既存 gate で十分 |
| fetch 共通化         | 新規 API 操作 UI が増える                     | 既存 UI を触らない                         |
| ページ分割           | services 改修が続く                           | UI を安定維持したい                        |
| CLI 提案操作         | CLI 運用がある                                | Web 運用のみ                               |
| proposal unique      | active 重複が実データで出ている               | 現状 duplicate なし                        |
| FK 制約              | hard delete / purge を導入する                | soft delete 中心で問題なし                 |

### 変更したら何が良くなるか / 悪くなるか

| 項目                 | 変更したら良くなる点                                                                                                                               | 変更すると悪くなる点・リスク                                                                                                                                                                |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| React Doctor CI gate | React 特有の問題が PR 単位で早期に見える。accessibility / state / effect 問題を早期に止められる。AI agent の UI 変更に対する品質監視が増える。     | 既存の警告が CI を汚す可能性がある。advisory 導入直後は信頼性が低くなる。外部 CLI / GitHub Action への依存が増える。telemetry 設定を誤ると privacy 面で気になった CI になる。               |
| fetch 共通化         | 401 / 403 / 409 処理が統一される。API 操作 UI 追加時の変更点が減る。auth/me 処理の重複が減る。UI エラー表示の揺れが減る。                          | 小規模 helper を作っても段階移行が終わらないと二重構造になる。移行ミスで既存ページのエラー表示や polling が壊れる可能性がある。過度に抽象化すると読みやすさが落ちる。                       |
| ページ分割           | 変更 diff が小さくなる。services / settings 内の state 問題が局所化できる。UI 修正や accessibility 対応がしやすくなる。                            | services / dashboard の polling、role 判定、dialog 状態を移行中に壊すリスクがある。一時的に component 間 prop が多くなる可能性がある。分割直後は UX 動作確認が増える。                      |
| CLI 提案操作         | Web に依存せず AI 提案を確認できる。headless 環境や remote ops で運用しやすくなる。CLI audit trail が増える。                                      | CLI 操作が承認フローを分かりにくくする可能性がある。誤って proposal approve 専用機能を作ると four-eyes を崩しやすい。MCP 経由で AI に request-approval を許可すると承認疲れが起きる。       |
| proposal unique      | active 提案の重複を DB 層で止められる。承認依頼や実行依頼の race に対する安心感が増える。監査データがきれいになりやすい。                          | 既存提案を migration 前に掃除する必要がある。狭い条件でないと複数提案の設計と衝突する。duplicate 期待値が厳しすぎると本来の AI 提案が出せなくなる。migration 失敗時の影響が DB 側まで及ぶ。 |
| FK 制約              | 不正 incidentId / serviceId / approvalId を DB 層で排除できる。hard delete 時に cascade / restrict を設計できる。将来の purge 機能の安全性が増す。 | SQLite migration が複雑になる。既存 DB の不正参照を掃除しないと migration が失敗する。FK 追加によって soft delete 前提の照会が壊れる可能性がある。cascade 設計を誤ると監査ログが消える。    |

---

## 最終判断

今回残した項目は、安全面では Phase 1 の blockers ではない。ただし品質・運用面では優先度に差がある。

最も導入コストが低く、将来の保守に効くのは React Doctor advisory gate 化。次に有効なのは fetch / auth helper 小規模共通化。CLI 提案確認は運用要件次第で優先度が上がる。巨大ページ分割、proposal active unique、FK 制約は、実データや機能方針を見てから導入するのが妥当。
