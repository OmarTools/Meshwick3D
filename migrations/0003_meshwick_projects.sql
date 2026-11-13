-- The first project table shipped under the old product name. Keep 0002 as
-- migration history, then move existing data to the Meshwick table name.
alter table if exists kiln_projects rename to meshwick_projects;
alter index if exists kiln_projects_pkey rename to meshwick_projects_pkey;
alter index if exists kiln_projects_updated_idx rename to meshwick_projects_updated_idx;
