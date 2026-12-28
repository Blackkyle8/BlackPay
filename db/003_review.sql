-- A changed bank account only marks a waiting payout: the money may already be sent.
alter table payouts add column account_changed boolean not null default false;
-- Tax place belongs to the subscription it was bought with.
alter table subscriptions add column country text, add column postal text, add column region text;
create table failed_refunds (provider_refund_id text primary key, created_at timestamptz not null default now());
alter table failed_refunds enable row level security;
