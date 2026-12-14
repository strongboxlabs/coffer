-- =============================================================================
-- 315 — an investment account's default dividend and fee categories (FU-055)
-- =============================================================================
--
-- WHY
-- ---
-- A dividend's income category and a fee's expense category were chosen by hand on every
-- transaction, the same two answers for the life of the account. A taxable brokerage and a
-- retirement account often want different income categories, so the default belongs to the
-- account, not to the ledger.
--
-- WHAT
-- ----
--   accounts.default_dividend_category_id and accounts.default_fee_category_id: nullable.
--   NULL means not set: nothing is derived or stored on the owner's behalf. The investment
--   editor prefills an empty Category on a new dividend, and an empty fee category when a
--   fee amount is typed; the server still refuses a dividend with no category.
--
--   Each is a composite foreign key on (column, ledger_id) to accounts (id, ledger_id), the
--   ledger-coherence pattern of the loan terms. Unlike the loan terms, which pin the account
--   they name with RESTRICT, a default is a convenience: deleting its category clears it
--   (ON DELETE SET NULL on the one column, as the composite includes the NOT NULL ledger_id,
--   which a plain SET NULL would violate; the column-list form is Postgres 15 and later).
--   A category merge repoints a default to the surviving category in the API.
--
--   Both are DEFERRABLE INITIALLY DEFERRED, as the other references from accounts to
--   accounts are (mig 124, 247): a snapshot restore inserts accounts in one statement per
--   chunk, and a default may name a category in a later chunk.
--
--   A default is set only on an investment account (the CHECK is the backstop; the API
--   refuses the write first and names why). That the target is a category is the API's to
--   check: a foreign key cannot say it.
--
-- DETERMINISTIC. No value is derived: both columns start NULL on every existing account.
--
-- RERUNNABLE OVER ITS OWN RESULT. The runner journals the script after the COMMIT below, so
-- a stop between the two runs it again: the columns are added if missing, and each
-- constraint is dropped if present before it is added.
--
-- SNAPSHOTS capture accounts whole-row, the new columns with them, and are not rewritten. A
-- restore refuses a snapshot whose schema version is not the live one.
-- =============================================================================

BEGIN;

ALTER TABLE public.accounts
    ADD COLUMN IF NOT EXISTS default_dividend_category_id uuid NULL,
    ADD COLUMN IF NOT EXISTS default_fee_category_id uuid NULL;

COMMENT ON COLUMN public.accounts.default_dividend_category_id IS
    'FU-055, mig 315: the category a new dividend in this investment account starts on. '
    'NULL = not set. Prefills the investment editor only; cleared when the category is '
    'deleted, moved to the survivor when it is merged.';
COMMENT ON COLUMN public.accounts.default_fee_category_id IS
    'FU-055, mig 315: the category a fee typed in this investment account starts on. '
    'NULL = not set. Prefills the investment editor only; cleared when the category is '
    'deleted, moved to the survivor when it is merged.';

ALTER TABLE public.accounts DROP CONSTRAINT IF EXISTS fk_accounts_default_dividend_category;
ALTER TABLE public.accounts
    ADD CONSTRAINT fk_accounts_default_dividend_category
    FOREIGN KEY (default_dividend_category_id, ledger_id)
    REFERENCES public.accounts (id, ledger_id)
    ON DELETE SET NULL (default_dividend_category_id)
    DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE public.accounts DROP CONSTRAINT IF EXISTS fk_accounts_default_fee_category;
ALTER TABLE public.accounts
    ADD CONSTRAINT fk_accounts_default_fee_category
    FOREIGN KEY (default_fee_category_id, ledger_id)
    REFERENCES public.accounts (id, ledger_id)
    ON DELETE SET NULL (default_fee_category_id)
    DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE public.accounts DROP CONSTRAINT IF EXISTS ck_accounts_default_categories_investment_only;
ALTER TABLE public.accounts
    ADD CONSTRAINT ck_accounts_default_categories_investment_only
    CHECK (
        (default_dividend_category_id IS NULL AND default_fee_category_id IS NULL)
        OR account_type = 'investment'
    );

COMMIT;
