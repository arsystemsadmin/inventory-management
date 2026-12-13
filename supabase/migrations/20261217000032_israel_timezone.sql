-- =============================================================================
-- Businesses default to Israel time. The original default was New York, so
-- every business created so far shows shift times, day closings (Z report),
-- week/month boundaries and payroll months seven hours off. Businesses still
-- on that old default are moved to Israel time.
-- =============================================================================
alter table public.businesses alter column timezone set default 'Asia/Jerusalem';

update public.businesses set timezone = 'Asia/Jerusalem' where timezone = 'America/New_York';
