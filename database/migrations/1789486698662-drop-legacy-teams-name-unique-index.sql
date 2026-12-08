-- Written by hand (#71). Team names stopped being unique: every sign-up gets a
-- personal team named after its owner, so a unique name refused the second
-- person with the same name.
--
-- The generated migration before this one drops `teams_name_unique`, the name
-- the model snapshot knows. The index a migrated database actually holds is
-- `teams_teams_name_unique`: 0000000134-auto-misc.sql rebuilt the teams table
-- with a query-builder version that prefixed the table name twice. Dropping
-- both names leaves no unique index on teams.name either way.
DROP INDEX IF EXISTS "teams_teams_name_unique";
