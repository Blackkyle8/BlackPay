alter table orders add column tax_calculation text, add column tax_transaction text;
alter table refunds add column tax_cents integer not null default 0, add column tax_reported boolean not null default false;
create unique index one_row_per_provider_refund on refunds (provider_refund_id);
alter table invoices add column attempted_at timestamptz;
alter table checkouts add column payment_started_at timestamptz, add column tax_calculation text;
alter table subscriptions add column noticed_period_end timestamptz;
alter table idempotency add column request_hash text not null default '';
alter table users add column totp_secret text, add column totp_enabled boolean not null default false, add column totp_last_step bigint not null default 0;
alter table sellers add column payout_account text, add column payout_account_changed_at timestamptz;
create table emails (
  id uuid primary key default gen_random_uuid(),
  recipient text not null,
  subject text not null,
  body text not null,
  attempts integer not null default 0,
  next_attempt_at timestamptz default now(),
  sent_at timestamptz,
  created_at timestamptz not null default now()
);
alter table emails enable row level security;
alter table checkouts add column postal text, add column region text, add column payment_attempt integer not null default 0;
alter table customers add column postal text, add column region text;
-- The saved card belongs to the subscription it was entered for.
alter table subscriptions add column provider_customer_id text, add column provider_method_id text;
alter table invoices add column tax_cents integer, add column tax_calculation text;
alter table refunds add column status text not null default 'done' check (status in ('pending','done','failed'));
alter table disputes add column tax_cents integer not null default 0, add column tax_reported boolean not null default false;
alter table payouts add column account text;
create table duplicate_payments (
  provider_payment_id text primary key,
  amount_cents integer not null,
  refunded boolean not null default false,
  created_at timestamptz not null default now()
);
alter table duplicate_payments enable row level security;
