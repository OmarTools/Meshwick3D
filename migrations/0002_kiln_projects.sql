-- Named scenes saved from the Meshwick studio or by an MCP agent.
-- The local PC build uses a disk-backed store when DATABASE_URL is absent;
-- deployed builds use this table through the shared SQL client.
create table if not exists kiln_projects (
  id text primary key,
  name text not null,
  scene jsonb not null,
  updated_at timestamptz not null default now()
);

create index if not exists kiln_projects_updated_idx on kiln_projects (updated_at desc);
