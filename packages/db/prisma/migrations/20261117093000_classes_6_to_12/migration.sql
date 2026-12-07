INSERT INTO "CurriculumGrade" ("code", "label", "sortOrder")
SELECT v.code, v.label, v.sort_order
FROM (VALUES
  ('G6', 'Grade 6', 6),
  ('G7', 'Grade 7', 7),
  ('G8', 'Grade 8', 8),
  ('G9', 'Grade 9', 9),
  ('G11', 'Grade 11', 11)
) AS v(code, label, sort_order)
WHERE NOT EXISTS (
  SELECT 1 FROM "CurriculumGrade" g
  WHERE g."code" = v.code OR g."sortOrder" = v.sort_order
);
