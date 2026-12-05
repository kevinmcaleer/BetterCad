-- What a model holds, read from its latest version when it's saved (facts.py): its components, how many steps,
-- sketches and joints, its render shots. My models shows it in a card's peek without loading the model.
-- NULL until the model is next saved or peeked at.
ALTER TABLE models ADD COLUMN facts TEXT;
