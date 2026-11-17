-- Grades 6, 7, 8, 9 and 11, beside the 10 and 12 the platform launched with,
-- so CBSE and ICSE run Classes 6 to 12.
--
-- Data, not schema: a grade is a row here (see
-- 20261007082103_curriculum_boards_and_grades_as_data), and a board·grade is
-- taught once CWY's tree has subjects for it. These rows add the classes only;
-- each class appears to schools and students when a platform operator builds
-- its syllabus in the curriculum console, and its first topic then reaches
-- every school on that board (`offerChapterToFollowers`).
--
-- Codes follow the console's convention, G<number>, which `gradeLabel()` reads
-- as the number. A code is permanent once used. The curriculum console can
-- already have added one of these classes under another code; a grade whose
-- number is taken (sortOrder is the number for a console-made class) is left
-- alone, so a class is never listed twice.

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
