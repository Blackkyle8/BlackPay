-- The unconfirmed 2FA secret is shown to one session only.
alter table sessions add column totp_pending text;
update users set totp_secret = null where not totp_enabled;
alter table tax_payments add column cancelled_at timestamptz;
alter table tax_payments drop constraint tax_payments_country_region_reference_key;
create unique index one_live_tax_payment on tax_payments (country, region, reference) where cancelled_at is null;
