-- A large rendered picture of each version, beside its small thumbnail: My models' peek shows it across the window,
-- where the 320 by 200 thumbnail would be stretched and blurred. NULL until the editor renders one after a save.
ALTER TABLE versions ADD COLUMN picture TEXT;
