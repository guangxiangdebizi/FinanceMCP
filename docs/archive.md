# Statement history / 财报版本库

Use `finance-snapshot append` after each authorized collection. The local
journal keeps all editions of one source per grant, separate from the
disposable quote cache. It does not fetch data, schedule jobs or backfill
missing versions. The [legacy freeze/verify commands](historical-research.md#replay)
still handle standalone **plaintext** files, not this journal.

## Operator grant / 授权

Set `FINANCE_ARCHIVE_POLICY` to a protected JSON file and provision an
independent random 32-byte key as 64 hex characters in `FINANCE_ARCHIVE_KEY`
through the operator's secret manager. Do not use a provider token.
Example policy (replace the directory with a new absolute path):

```json
{
  "scope":"desk-a", "source":"filings", "directory":"C:/private/desk-a/filings",
  "retention":"records", "allow_export":true, "access_through":"2027-03-31"
}
```

每个授权范围、来源和留存方式使用独立目录和密钥。父目录须已存在，并由操作系统限制访问。
命令行的 `--scope` 仅核对授权，不能切换身份。过期日按 UTC 含当日；过期后禁止读写，
不自动续期或删除。授权撤销、到期销毁、备份和密钥管理由运营方负责。能更改策略且掌握
密钥的人仍能解密；不要将命令行、策略文件或密钥直接开放给不受信的客户端。

- `records`: ingest only if local retention is permitted. `allow_export:false`
  returns counts and coverage metadata, not values, locators or a replay request.
- `reference_only`: supply `records:[]` and a non-secret `coverage.ref`.
  Values are rejected. The original is unavailable offline; no latest edition
  is substituted. Do not put document content or credentials in locators.

## Collect and replay / 采集与重放

Example `batch.json` (synthetic). Supply [statement/v1](historical-research.md)
records without `observed`. The CLI stamps the actual UTC ingestion day.
`end` is the reporting date; `filed` is the first public day for this edition.
Never assign today's values to an earlier filing without its original evidence.

```json
{
  "coverage":{"source":"filings","from":"2025-03-01","through":"2025-04-30","issues":["partial_page"]},
  "records":[{
    "issuer":"demo","concept":"assets","period":"instant","end":"2024-12-31",
    "source":"filings","standard":"CAS","scope":"consolidated","attribution":"group",
    "currency":"CNY","unit":"元","state":"reported","raw":"123456.000",
    "version":"first","filed":"2025-03-31","ref":"annual-page-3"
  }]
}
```

```sh
finance-snapshot append --scope desk-a --allow-retention --input batch.json --init
finance-snapshot append --scope desk-a --allow-retention --input correction.json --sha256 FIRST_HEAD
finance-snapshot replay --scope desk-a --as-of 2025-04-30
finance-snapshot replay --scope desk-a --as-of 2025-04-30 --observed-by 2025-04-30
finance-snapshot replay --scope desk-a
finance-snapshot replay --scope desk-a --sha256 FIRST_HEAD --as-of 2025-04-30
```

首次写入用 `--init` 新建目录。后续每批传前次回执中的 `sha256`，防止误接旧副本或覆盖并发结果。
重复采集保留首次观察日，不重复存事实。更正批次提供新版本号、披露日、值和出处。
按上述顺序，四次查询分别为：按公开日回看、仅看系统当日已采到的版本、当前库内最新、
锁定首次回执重算。日期均含当日；今天才导入的旧材料不会出现在过去的观察日。

Keep the receipt and both cutoffs separately. Each numbered batch uses
AES-256-GCM bound to scope, source, retention, sequence and the prior
batch digest. Missing or damaged batches stop replay. A pinned prefix can
still be used if later batches are damaged. An unpinned read cannot detect
removal of the entire tail. Use a single writer and protect the host clock.

`windows` preserves each collector-declared interval and its gaps. The
lookup day is `observed_by` when present, otherwise `as_of` (default: last
ingestion day). `issues` combines matching declarations and any gaps on the
original batches of the selected records. Outside the declared intervals,
`archive_gap` is explicit. Report `latest_only`, `partial_page`,
`observation_gap` or `archive_gap` even for empty collections. Mark unavailable
originals with `access_expired` or `reference_only` and omit values.

仅当 `status=supplied_rows_only` 时，才可将 `request` 交给获准处理该数据的
`fundamentals.snapshot` 复算。核对 `conflicts`、`issues` 与覆盖区间；
结果不保证收齐所有更正。缺披露日（`undated_inputs`）、无可见记录
（`no_visible_rows`）、原件不可用（`unavailable`）或禁止导出
（`export_denied`）均不生成复算请求，也不表示从未修订。
