# Active patch

## TOY-EC-032 / TOY-PATCH-032

- Outcome: Restore Auto Catalog when OpenAI rejects the legacy model.
- Baseline: `7777fc7`.
- Scope: POST /api/admin/ai/catalog-fill and its regression test. Empty or legacy model configuration selects GPT-5.4 mini. Existing web search, JSON schema, and MG identity handling are preserved.
- Verification: reproduced the legacy model in the outgoing request with the mocked API, then passed all 26 tests after the fix.
- Phase: PATCH_READY. Commit and push the patch branch, then verify with the real OpenAI project when production deployment is authorized.

## Pending database work

- Event: `TOY-EC-031`
- Outcome: รวมสินค้า MG จากซีรีส์ Iron-Blooded Orphans ไว้ใต้หัวข้อเดียว และนำร้าน VCA ออกจากพื้นที่โฆษณา
- Acceptance: `IRON-BLOODED ORPHANS` และ `Mobile Suit Gundam: Iron-Blooded Orphans` แสดงเป็นหมวด `IRON-BLOODED ORPHANS`; หลังบ้านบันทึกชื่อ canonical เดียว; ข้อมูล D1 เดิมถูกรวม; ชื่อซีรีส์ในรายละเอียดสินค้ายังคงเดิม; RG/MGSD ไม่เปลี่ยน; ไม่แสดงชื่อ โลโก้ หรือลิงก์ VCA ในร้านโฆษณา; ช่องโฆษณาทั้ง 6 ช่องยังอยู่; หน้าเว็บโหลด asset version ใหม่
- Phase: PATCH_BLOCKED
- Scope: MG series-group canonicalization in frontend, database normalization, legacy D1 migration, VCA sponsor removal, tests and production verification
- Baseline: `317e0f3`
- Evidence: screenshot shows Vidar and Barbatos Lupus split into two sections only because their seriesGroup strings use short and full-name variants
- Verification: regression reproduced full-name group splitting from canonical IBO group; frontend alias and database normalization now converge on `IRON-BLOODED ORPHANS`; migration preserves the detailed `series`; VCA name, logo and Shopee link are absent while all 6 advertising slots remain; 26/26 tests and catalog validation with 0 errors pass
- Delivery: VCA removal committed as `048fd79`, pushed and verified on the active Production deployment `3aad192c-9753-49ca-b433-b8994bf2fd51`; D1 legacy migration still awaits D1 OAuth permission
- Next: authorize Wrangler D1 access, apply `migrations/0012_catalog_mg_ibo_series_group.sql`, verify production data, then mark the patch delivered

## TOY-EC-033 / TOY-PATCH-033
- Base 74c1e2e. Only stock/toys gets grade buttons, SD subgroups and query persistence. No changes to order logic, schema or card listings.
- Verified keyboard filtering and reload on 375 and 1280 px. Stock import is independent of this UI patch. Revert the patch commit to undo the UI.

## TOY-EC-034 / TOY-PATCH-034
- Base 9a34a14. Independent public catalog and One Piece sales controls. Admin-only PUT, public status, D1 migration 0013 defaults both on. New card order inserts check the flag in the same statement. Existing orders stay accessible.
- Verified D1 simulation, stale checkout, keyboard switches and reload on 375/1280. Existing price-only stock adjustment verified separately. No inventory mutations.
- Rollback: turn both controls on and revert this UI/API commit. Leave the additive settings table in place.

## TOY-EC-035 / TOY-PATCH-035
- Base d4ae571. Local search for stock/toys by name or code with grade, subgroup and shareable URL. No order, schema or pricing changes. Revert the search commit to undo.

## TOY-EC-036 / TOY-PATCH-036
- Base bf9e721. Owner-issued expiring one-time device pairing for stock quantities on sv- toys. Additive 0014 schema and event triggers. No automatic changes to stock or legacy orders. Revocation via /admin/.
- Local isolated API, desktop and mobile tests cover comparison, sale, quantity, stale retry, reserve, paid, cancel, revoke. Revert this commit to remove sync access and keep the additive schema for recovery.

## TOY-EC-037 / TOY-PATCH-037
- Base b332613. Stock product detail views use existing analytics rollups with stock: prefix. Limit to one successful view per product per tab session. Admin view ranking supports 7/30 UTC days and total. No stock or price changes.
- Tests cover retries, duplicate opens, zero counts, independent products, missing analytics schema, ranges. Roll back by reverting the patch. Existing counters remain intact.
- Owner approved production with public detail count and admin rankings. Public count loads after tracking and fails independently of checkout.
