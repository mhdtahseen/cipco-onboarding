-- Sub-sections on an abstract's measurement sheet (2026-12-28). Run AFTER 2026-12-abstract.sql. Safe to run again.
--
-- A work-order line's measurement rows can be grouped under named sub-sections (e.g. line 1.10 Loading: "Equipment, as per the packing list"
-- and "Piping"). The invoice keeps one line for the work-order line; only the abstract's sheet shows each sub-section with its own heading and sub-total.
-- Empty = no sub-section (a line with none prints as before). The measurement lock (wo_measurement_guard) already covers the column:
-- a row on an issued bill cannot be changed.
alter table public.wo_measurements add column if not exists section text;
alter table public.wo_measurements drop constraint if exists wo_measurements_section_len;
alter table public.wo_measurements add constraint wo_measurements_section_len check (section is null or char_length(btrim(section)) between 1 and 120);
