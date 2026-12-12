# Active patch

- Event: `TOY-EC-031`
- Outcome: รวมสินค้า MG จากซีรีส์ Iron-Blooded Orphans ไว้ใต้หัวข้อเดียว
- Acceptance: `IRON-BLOODED ORPHANS` และ `Mobile Suit Gundam: Iron-Blooded Orphans` แสดงเป็นหมวด `IRON-BLOODED ORPHANS`; หลังบ้านบันทึกชื่อ canonical เดียว; ข้อมูล D1 เดิมถูกรวม; ชื่อซีรีส์ในรายละเอียดสินค้ายังคงเดิม; RG/MGSD ไม่เปลี่ยน; หน้าเว็บโหลด asset version ใหม่
- Phase: PATCH_READY
- Scope: MG series-group canonicalization in frontend, database normalization, legacy D1 migration, tests and production verification
- Baseline: `317e0f3`
- Evidence: screenshot shows Vidar and Barbatos Lupus split into two sections only because their seriesGroup strings use short and full-name variants
- Verification: regression reproduced full-name group splitting from canonical IBO group; frontend alias and database normalization now converge on `IRON-BLOODED ORPHANS`; migration preserves the detailed `series`; 26/26 tests and catalog validation with 0 errors pass
- Delivery: pending
- Next: reproduce, implement, test, commit, push, migrate and verify production
