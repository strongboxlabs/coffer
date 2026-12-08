-- 311: a snapshot carries a digest of its ledger (ADR-0119).
--
-- A snapshot restore rewrites a ledger whole, through functions no runtime balance guard
-- can hold. So the capture records, beside the payload, a digest of the ledger as the
-- balance guard sees it: every cell (an account on a UTC day in a currency, or a holdings
-- account and security on a day) with its live, cleared and stored amounts and share
-- counts. The restore computes the same digest over what it wrote, in its own
-- transaction, and refuses to commit unless the two agree.
--
-- NULL on a snapshot captured before this release: the restore then has nothing to
-- compare and restores it as before. The column is metadata, outside the payload, so the
-- capture and restore functions are unchanged.

ALTER TABLE ledger_snapshots ADD COLUMN ledger_digest text NULL;

COMMENT ON COLUMN ledger_snapshots.ledger_digest IS
    'The rule version, a colon and the SHA-256 (hex) of the ledger''s balance-guard cells at capture '
    '(ADR-0119); NULL before 0.146.0. The restore refuses to commit unless what it wrote has the same '
    'digest, and compares only a digest of its own rule version.';
