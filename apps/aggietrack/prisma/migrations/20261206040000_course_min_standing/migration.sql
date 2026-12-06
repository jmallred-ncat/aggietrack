-- Minimum class standing parsed from catalog prerequisite text.
-- Null until the catalog seed rewrites each group.
ALTER TABLE "PrerequisiteGroup" ADD COLUMN "minStanding" "StudentStanding";
