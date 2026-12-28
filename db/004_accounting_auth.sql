-- Where each sale was taxed, so it can be reported by country.
alter table orders add column country text, add column region text;
update orders o set country = c.country, region = c.region from checkouts c where c.id = o.checkout_id;
update orders o set country = coalesce(s.country, c.country), region = coalesce(s.region, c.region)
  from customers c, subscriptions s where o.country is null and c.id = o.customer_id and s.id = o.subscription_id;
alter table ledger_entries add column country text, add column region text;
create index ledger_by_month on ledger_entries (created_at);
create table tax_payments (
  id uuid primary key default gen_random_uuid(),
  country text not null,
  region text not null default '',
  period text not null,
  amount_cents bigint not null check (amount_cents > 0),
  reference text not null,
  actor uuid not null references users,
  created_at timestamptz not null default now(),
  unique (country, region, reference)
);
alter table tax_payments enable row level security;
alter table users add column email_verified boolean not null default false;
update users set email_verified = true;
create table user_tokens (
  token_hash text primary key,
  user_id uuid not null references users on delete cascade,
  kind text not null check (kind in ('verify','reset')),
  expires_at timestamptz not null
);
alter table user_tokens enable row level security;
create table recovery_codes (
  user_id uuid not null references users on delete cascade,
  code_hash text not null,
  primary key (user_id, code_hash)
);
alter table recovery_codes enable row level security;
