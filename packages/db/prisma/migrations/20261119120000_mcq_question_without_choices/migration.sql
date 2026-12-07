DO $backfill$
DECLARE
  q RECORD;
  choices text[];
  pattern text;
  name text;
  stem text;
  k int;
  letters text[] := ARRAY['a', 'b', 'c', 'd', 'e', 'f'];
  romans text[] := ARRAY['i', 'ii', 'iii', 'iv', 'v', 'vi'];
BEGIN
  FOR q IN
    SELECT id, prompt, options
    FROM "Question"
    WHERE prompt IS NOT NULL
      AND jsonb_typeof(options) = 'array'
      AND jsonb_array_length(options) BETWEEN 2 AND 6
  LOOP
    choices := ARRAY(
      SELECT btrim(o.value)
      FROM jsonb_array_elements_text(q.options) WITH ORDINALITY AS o(value, n)
      ORDER BY o.n
    );
    CONTINUE WHEN EXISTS (SELECT 1 FROM unnest(choices) AS c WHERE c = '');

    pattern := '';
    FOR k IN 1..array_length(choices, 1) LOOP
      name := '(?:' || letters[k] || '|' || upper(letters[k]) || '|' || romans[k] || '|'
        || upper(romans[k]) || '|' || k::text || ')';
      pattern := pattern
        || CASE WHEN k > 1 THEN '[\s,;]*' ELSE '' END
        || '(?:\(\s*' || name || '\s*\)|\[\s*' || name || '\s*\]|' || name || '\s*\)|'
        || name || '[.:](?=\s))\s*'
        || array_to_string(ARRAY(
             SELECT regexp_replace(
                      regexp_replace(w.word, '([.*+?^${}()|\[\]\\])', '\\\1', 'g'),
                      '[-–—−]', '[-–—−]', 'g')
             FROM regexp_split_to_table(choices[k], '\s+') WITH ORDINALITY AS w(word, n)
             ORDER BY w.n
           ), '\s*');
    END LOOP;

    stem := rtrim(
      regexp_replace(q.prompt, '(^|(?<=[\s:?.;,]))' || pattern || '[\s.;]*$', ''),
      E' \t\r\n'
    );
    IF stem <> q.prompt AND btrim(stem) <> '' THEN
      UPDATE "Question" SET prompt = stem WHERE id = q.id;
    END IF;
  END LOOP;
END
$backfill$;
