-- Custom SQL migration: btree_gist lets EXCLUDE constraints combine equality on scalar
-- columns (master_profile_id) with range overlap (booking time ranges). Spec §5.1.
CREATE EXTENSION IF NOT EXISTS btree_gist;
