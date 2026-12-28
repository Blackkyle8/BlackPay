alter table prices add column trial_days integer not null default 0 check (trial_days between 0 and 90);

create table discounts (
  id uuid primary key default gen_random_uuid(),
  seller_id uuid not null references sellers,
  code text not null,
  percent integer check (percent between 1 and 90),
  amount_cents integer check (amount_cents between 1 and 99999900),
  forever boolean not null default false,
  max_uses integer check (max_uses > 0),
  uses integer not null default 0,
  expires_at timestamptz,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (seller_id, code),
  check ((percent is null) <> (amount_cents is null))
);

create table affiliates (
  id uuid primary key default gen_random_uuid(),
  seller_id uuid not null references sellers,
  name text not null,
  email text not null,
  code text not null,
  percent integer not null check (percent between 1 and 80),
  paid_cents bigint not null default 0,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (seller_id, code)
);

create table product_files (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references products,
  name text not null,
  size integer not null,
  data bytea not null,
  created_at timestamptz not null default now()
);
create index on product_files (product_id);

create table broadcasts (
  id uuid primary key default gen_random_uuid(),
  seller_id uuid not null references sellers,
  subject text not null,
  body text not null,
  recipients integer not null,
  created_at timestamptz not null default now()
);

alter table discounts enable row level security;
alter table affiliates enable row level security;
alter table product_files enable row level security;
alter table broadcasts enable row level security;

alter table sellers add column slug text unique, add column store_on boolean not null default false, add column store_intro text not null default '';
alter table customers add column marketing_consent_at timestamptz, add column unsubscribe_token text unique;
alter table checkouts add column discount_id uuid references discounts, add column discount_cents integer not null default 0,
  add column affiliate_id uuid references affiliates, add column marketing boolean not null default false,
  add column setup_id text, add column setup_secret text, add column setup_customer_id text;
alter table orders add column discount_cents integer not null default 0,
  add column affiliate_id uuid references affiliates, add column affiliate_cents integer not null default 0;

alter table subscriptions drop constraint subscriptions_status_check;
alter table subscriptions add constraint subscriptions_status_check
  check (status in ('trialing','active','past_due','paused','cancelled','expired'));
alter table subscriptions add column checkout_id uuid unique references checkouts, add column trial_ends_at timestamptz,
  add column pending_price_id uuid references prices, add column discount_id uuid references discounts,
  add column discount_once boolean not null default false, add column affiliate_id uuid references affiliates,
  add column license_key text unique;
update subscriptions s set license_key = (select o.license_key from orders o where o.subscription_id = s.id order by o.created_at limit 1);
