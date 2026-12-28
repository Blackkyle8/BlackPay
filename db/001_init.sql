-- Every table has row level security on and no policy: only the server's own
-- connection (the owner role) reads or writes.
create table users (
  id uuid primary key default gen_random_uuid(),
  email text not null unique,
  password_hash text not null,
  is_admin boolean not null default false,
  created_at timestamptz not null default now()
);
create table sessions (
  token_hash text primary key,
  user_id uuid not null references users on delete cascade,
  csrf text not null,
  expires_at timestamptz not null
);
create table sellers (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null unique references users,
  name text not null,
  website text not null,
  description text not null,
  status text not null default 'pending' check (status in ('pending','approved','suspended','rejected')),
  status_reason text,
  approved_at timestamptz,
  created_at timestamptz not null default now()
);
create table api_keys (
  id uuid primary key default gen_random_uuid(),
  seller_id uuid not null references sellers,
  name text not null,
  key_hash text not null unique,
  prefix text not null,
  revoked_at timestamptz,
  created_at timestamptz not null default now()
);
create table products (
  id uuid primary key default gen_random_uuid(),
  seller_id uuid not null references sellers,
  name text not null,
  description text not null default '',
  active boolean not null default true,
  created_at timestamptz not null default now()
);
-- A price is never edited: a new price is a new row.
create table prices (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references products,
  amount_cents integer not null check (amount_cents between 100 and 99999900),
  currency text not null default 'USD' check (currency = 'USD'),
  interval text check (interval in ('month','year')),
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create table customers (
  id uuid primary key default gen_random_uuid(),
  seller_id uuid not null references sellers,
  email text not null,
  country text,
  provider_customer_id text,
  provider_method_id text,
  portal_token_hash text,
  portal_expires_at timestamptz,
  created_at timestamptz not null default now(),
  unique (seller_id, email)
);
create table checkouts (
  id uuid primary key default gen_random_uuid(),
  seller_id uuid not null references sellers,
  price_id uuid not null references prices,
  email text,
  country text,
  custom jsonb not null default '{}',
  success_url text,
  subtotal_cents integer,
  tax_cents integer,
  total_cents integer,
  provider_payment_id text unique,
  provider_client_secret text,
  status text not null default 'open' check (status in ('open','processing','complete','expired')),
  expires_at timestamptz not null default now() + interval '24 hours',
  created_at timestamptz not null default now()
);
create table subscriptions (
  id uuid primary key default gen_random_uuid(),
  seller_id uuid not null references sellers,
  customer_id uuid not null references customers,
  price_id uuid not null references prices,
  status text not null check (status in ('active','past_due','cancelled','expired')),
  current_period_start timestamptz not null,
  current_period_end timestamptz not null,
  billing_anchor_day integer not null,
  attempts integer not null default 0,
  next_attempt_at timestamptz,
  custom jsonb not null default '{}',
  created_at timestamptz not null default now()
);
create table orders (
  id uuid primary key default gen_random_uuid(),
  seller_id uuid not null references sellers,
  customer_id uuid not null references customers,
  price_id uuid not null references prices,
  checkout_id uuid unique references checkouts,
  subscription_id uuid references subscriptions,
  provider_payment_id text not null unique,
  subtotal_cents integer not null,
  tax_cents integer not null,
  total_cents integer not null,
  fee_cents integer not null,
  refunded_cents integer not null default 0 check (refunded_cents <= total_cents),
  status text not null default 'paid' check (status in ('paid','partially_refunded','refunded','disputed','lost')),
  license_key text,
  created_at timestamptz not null default now()
);
-- One charge per subscription period, whatever retries or restarts happen.
create table invoices (
  id uuid primary key default gen_random_uuid(),
  subscription_id uuid not null references subscriptions,
  period_start timestamptz not null,
  status text not null default 'open' check (status in ('open','paid','failed')),
  order_id uuid references orders,
  provider_payment_id text,
  unique (subscription_id, period_start)
);
create table refunds (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references orders,
  amount_cents integer not null check (amount_cents > 0),
  provider_refund_id text,
  idempotency_key text not null unique,
  created_at timestamptz not null default now()
);
create table disputes (
  id text primary key,
  order_id uuid not null references orders,
  amount_cents integer not null,
  status text not null default 'open' check (status in ('open','won','lost')),
  created_at timestamptz not null default now()
);
create table payouts (
  id uuid primary key default gen_random_uuid(),
  seller_id uuid not null references sellers,
  amount_cents integer not null check (amount_cents > 0),
  status text not null default 'pending' check (status in ('pending','paid','failed')),
  reference text,
  created_at timestamptz not null default now(),
  decided_at timestamptz
);
create unique index one_pending_payout on payouts (seller_id) where status = 'pending';
-- Double entry: debits positive, credits negative, each transaction sums to zero.
create table ledger_entries (
  id bigint generated always as identity primary key,
  txn uuid not null,
  account text not null check (account in ('cash','tax_payable','fee_revenue','seller','reserve','payout_clearing')),
  seller_id uuid references sellers,
  amount_cents bigint not null,
  available_at timestamptz not null default now(),
  order_id uuid references orders,
  payout_id uuid references payouts,
  memo text not null,
  created_at timestamptz not null default now()
);
create index on ledger_entries (seller_id, account, available_at);
create function ledger_balanced() returns trigger language plpgsql as $$
begin
  if (select coalesce(sum(amount_cents),0) from ledger_entries where txn = new.txn) <> 0 then
    raise exception 'ledger transaction % does not balance', new.txn;
  end if;
  return null;
end $$;
create constraint trigger ledger_balanced after insert on ledger_entries
  deferrable initially deferred for each row execute function ledger_balanced();
create function ledger_immutable() returns trigger language plpgsql as $$
begin raise exception 'ledger entries are never changed'; end $$;
create trigger ledger_immutable before update or delete on ledger_entries
  for each row execute function ledger_immutable();
create table webhook_endpoints (
  id uuid primary key default gen_random_uuid(),
  seller_id uuid not null references sellers,
  url text not null,
  secret text not null,
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create table webhook_deliveries (
  id uuid primary key default gen_random_uuid(),
  endpoint_id uuid not null references webhook_endpoints on delete cascade,
  event text not null,
  body text not null,
  attempts integer not null default 0,
  next_attempt_at timestamptz default now(),
  delivered_at timestamptz,
  last_status integer,
  created_at timestamptz not null default now()
);
create table provider_events (id text primary key, type text not null, created_at timestamptz not null default now());
create table idempotency (
  seller_id uuid not null references sellers,
  key text not null,
  response jsonb,
  created_at timestamptz not null default now(),
  primary key (seller_id, key)
);
create table audit_log (
  id bigint generated always as identity primary key,
  actor uuid,
  action text not null,
  target text not null,
  detail text,
  created_at timestamptz not null default now()
);
do $$ declare t text; begin
  for t in select tablename from pg_tables where schemaname = current_schema() loop
    execute format('alter table %I enable row level security', t);
  end loop;
end $$;
