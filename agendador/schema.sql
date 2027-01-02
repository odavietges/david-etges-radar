CREATE TABLE IF NOT EXISTS dispatch (
    mode TEXT NOT NULL,
    day TEXT NOT NULL,
    slot TEXT NOT NULL,
    state TEXT NOT NULL,
    PRIMARY KEY (mode, day, slot)
);
