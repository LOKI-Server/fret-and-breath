CREATE TABLE IF NOT EXISTS songs (
    id TEXT PRIMARY KEY,
    account TEXT NOT NULL,
    name TEXT NOT NULL,
    parts TEXT NOT NULL,
    part_count INTEGER NOT NULL,
    piece_count INTEGER NOT NULL,
    revision INTEGER NOT NULL DEFAULT 1,
    updated INTEGER NOT NULL
)
