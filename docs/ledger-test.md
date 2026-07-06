# ポイント台帳テストの実行方法

CI(`.github/workflows/ci.yml` の `ledger-rpc-test` ジョブ)で自動実行される。
ローカルで回す場合(素のPostgreSQL 16 + pgvector):

```bash
createdb kanteishi_test
psql -d kanteishi_test -v ON_ERROR_STOP=1 -f supabase/tests/auth_shim.sql   # ローカル専用シム
for f in supabase/migrations/*.sql; do psql -d kanteishi_test -v ON_ERROR_STOP=1 -f "$f"; done
psql -d kanteishi_test -v ON_ERROR_STOP=1 -f supabase/tests/ledger_test.sql
```

`=== ledger_test: ALL PASSED ===` が出れば成功。テストは全体をrollbackするためデータを残さない。

検証内容(§14.2 / FR-09):
- 付与(purchased/promo分離)と冪等性
- RESERVE(promo優先消費・内訳保持)と冪等性
- 残高不足の拒否(INSUFFICIENT_BALANCE)
- COMMIT(確定消費)・解決済み予約の再処理拒否
- RELEASE / REFUND(内訳どおり復帰)
- point_ledger の UPDATE/DELETE 拒否(append-only)
- 台帳リプレイとwalletsスナップショットの一致(wallet_audit)
