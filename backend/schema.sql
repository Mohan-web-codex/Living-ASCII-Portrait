CREATE TABLE IF NOT EXISTS portraits (
    id BIGSERIAL PRIMARY KEY,
    slug TEXT NOT NULL UNIQUE,
    recipient_name VARCHAR(50) NOT NULL,
    occasion VARCHAR(64) NOT NULL,
    custom_reason TEXT,
    portrait_data JSONB NOT NULL,
    view_count INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_portraits_slug ON portraits (slug);
CREATE INDEX IF NOT EXISTS idx_portraits_created_at ON portraits (created_at DESC);
