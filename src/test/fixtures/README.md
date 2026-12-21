# Synthetic recovery history regression fixtures

`automatic-approval-histories.json` is the self-contained Admin projection fixture from validated candidate J. `recovery-provenance-histories.json` contains allowlisted genuine local synthetic attempt/event histories for legacy V1/V2, three original V3 corruption controls and a mixed managed chain. No production/customer financial snapshot, credential, database connection string or machine path is included.

Original source artifact hashes and field-selection provenance are retained in the publication evidence; these files are historical regression inputs, not newly executed database results. V3 retains all original corruption assertions. The opt-in final ownership, network and Admin API files reuse these inputs without depending on an original workstation's evidence directories.

Run pure tests with `npm test`. Database regressions require an explicitly isolated loopback database named `fin_checkpoint_*`, `FIN_BUG_002_TEST_DATABASE_ISOLATED=1`, and `C5C1332_DATABASE_IDENTITY` JSON matching actual `name`, `owner`, `port`, `directory`, `systemid` before fixture writes. Use only disposable PostgreSQL16/18 databases with all137 migration checksums verified. Process protocols additionally require their explicit phase/gate environment; they are not ordinary CI cases.
