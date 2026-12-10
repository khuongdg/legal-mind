-- Enable extensions
CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS unaccent;
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- 1. Legal Documents Table (Văn bản quy phạm pháp luật)
CREATE TABLE IF NOT EXISTS legal_documents (
    id VARCHAR(64) PRIMARY KEY, -- 'blds-2015', 'luat-thuong-mai-2005'
    title TEXT NOT NULL,
    code_number VARCHAR(100) NOT NULL,
    document_type VARCHAR(50) NOT NULL, -- 'BO_LUAT', 'LUAT', 'NGHI_DINH', 'THONG_TU', 'AN_LE'
    issuing_authority VARCHAR(100), -- 'QUOC_HOI', 'CHINH_PHU', 'TOA_AN_TOI_CAO'
    issued_date DATE,
    effective_date DATE,
    status VARCHAR(30) DEFAULT 'ACTIVE', -- 'ACTIVE', 'EXPIRED', 'AMENDED'
    official_source_url TEXT,
    source_hash CHAR(64),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

ALTER TABLE legal_documents ADD COLUMN IF NOT EXISTS source_hash CHAR(64);

CREATE TABLE IF NOT EXISTS legal_collections (
    id VARCHAR(64) PRIMARY KEY,
    name VARCHAR(255) NOT NULL,
    description TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS legal_collection_documents (
    collection_id VARCHAR(64) NOT NULL REFERENCES legal_collections(id) ON DELETE CASCADE,
    document_id VARCHAR(64) NOT NULL REFERENCES legal_documents(id) ON DELETE CASCADE,
    PRIMARY KEY (collection_id, document_id)
);

CREATE INDEX IF NOT EXISTS idx_legal_collection_documents_document_id
    ON legal_collection_documents(document_id);

-- 2. Legal Chunks (Phân đoạn theo Điều/Khoản)
CREATE TABLE IF NOT EXISTS legal_chunks (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    document_id VARCHAR(64) NOT NULL REFERENCES legal_documents(id) ON DELETE CASCADE,
    article_number INT NOT NULL,
    article_title TEXT,
    clause_number VARCHAR(20),
    point_letter VARCHAR(10),
    content TEXT NOT NULL,
    context_prefix TEXT NOT NULL,
    sort_order NUMERIC(8, 2) DEFAULT 0,
    is_latest BOOLEAN DEFAULT TRUE,
    effective_from DATE,
    effective_to DATE,
    amendment_action VARCHAR(20) DEFAULT 'ORIGINAL', -- 'ORIGINAL', 'MODIFIED', 'ADDED', 'ABOLISHED'
    amended_by_doc_code VARCHAR(100),
    amendment_note TEXT,
    embedding vector(1536), -- Vector embeddings (OpenAI text-embedding-3-large or Vietnamese Bi-Encoder)
    search_vector tsvector, -- Full-text search vector
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

ALTER TABLE legal_chunks ALTER COLUMN article_title TYPE TEXT;
ALTER TABLE legal_documents ALTER COLUMN title TYPE TEXT;
ALTER TABLE legal_chunks ALTER COLUMN clause_number TYPE VARCHAR(20) USING clause_number::text;
ALTER TABLE legal_chunks ADD COLUMN IF NOT EXISTS sort_order NUMERIC(8, 2) DEFAULT 0;
ALTER TABLE legal_chunks ADD COLUMN IF NOT EXISTS is_latest BOOLEAN DEFAULT TRUE;
ALTER TABLE legal_chunks ADD COLUMN IF NOT EXISTS effective_from DATE;
ALTER TABLE legal_chunks ADD COLUMN IF NOT EXISTS effective_to DATE;
ALTER TABLE legal_chunks ADD COLUMN IF NOT EXISTS amendment_action VARCHAR(20) DEFAULT 'ORIGINAL';
ALTER TABLE legal_chunks ADD COLUMN IF NOT EXISTS amended_by_doc_code VARCHAR(100);
ALTER TABLE legal_chunks ADD COLUMN IF NOT EXISTS amendment_note TEXT;

-- Bảng quan hệ văn bản pháp luật (Văn bản sửa đổi, hướng dẫn, hợp nhất)
CREATE TABLE IF NOT EXISTS legal_document_relations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    source_doc_id VARCHAR(64) NOT NULL REFERENCES legal_documents(id) ON DELETE CASCADE,
    target_doc_id VARCHAR(64) NOT NULL REFERENCES legal_documents(id) ON DELETE CASCADE,
    relation_type VARCHAR(50) NOT NULL, -- 'AMENDS', 'REPLACES', 'CONSOLIDATES', 'GUIDES'
    effective_date DATE,
    note TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_legal_doc_relations_target 
    ON legal_document_relations(target_doc_id);
CREATE INDEX IF NOT EXISTS idx_legal_doc_relations_source 
    ON legal_document_relations(source_doc_id);

-- Trigger to automatically update search_vector with unaccent
CREATE OR REPLACE FUNCTION legal_chunks_search_vector_update() RETURNS trigger AS $$
BEGIN
    NEW.search_vector := to_tsvector('simple', unaccent(NEW.context_prefix || ' ' || coalesce(NEW.article_title, '') || ' ' || NEW.content));
    RETURN NEW;
END
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_legal_chunks_search_vector ON legal_chunks;
CREATE TRIGGER trg_legal_chunks_search_vector
BEFORE INSERT OR UPDATE ON legal_chunks
FOR EACH ROW EXECUTE FUNCTION legal_chunks_search_vector_update();

-- Indexes for Hybrid Search
CREATE INDEX IF NOT EXISTS idx_legal_chunks_doc_id ON legal_chunks(document_id);
CREATE INDEX IF NOT EXISTS idx_legal_chunks_fts ON legal_chunks USING gin(search_vector);
CREATE INDEX IF NOT EXISTS idx_legal_chunks_embedding ON legal_chunks USING hnsw (embedding vector_cosine_ops);
CREATE INDEX IF NOT EXISTS idx_legal_chunks_active_version ON legal_chunks(document_id, article_number, is_latest);
CREATE INDEX IF NOT EXISTS idx_legal_chunks_sort ON legal_chunks(document_id, article_number, sort_order);

-- 3. Contract Reviews (Hợp đồng & Rà soát)
CREATE TABLE IF NOT EXISTS contracts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID,
    title VARCHAR(255) NOT NULL,
    file_url TEXT,
    contract_type VARCHAR(50) NOT NULL,
    raw_content TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS contract_reviews (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    contract_id UUID NOT NULL REFERENCES contracts(id) ON DELETE CASCADE,
    overall_risk_score INT NOT NULL,
    summary JSONB NOT NULL,
    analysis_details JSONB NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- 4. Legal Drafting Sessions (Phiên soạn thảo đơn từ)
CREATE TABLE IF NOT EXISTS drafting_sessions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID,
    template_id VARCHAR(100) NOT NULL,
    form_data JSONB NOT NULL,
    generated_content TEXT,
    category VARCHAR(50) NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- 5. Chat Sessions & Messages (Lịch sử chat & tra cứu pháp lý)
CREATE TABLE IF NOT EXISTS chat_sessions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    title VARCHAR(255) NOT NULL,
    category VARCHAR(80) DEFAULT 'Pháp luật chung',
    scope VARCHAR(120) DEFAULT 'Pháp luật Việt Nam',
    is_pinned BOOLEAN DEFAULT FALSE,
    last_message_preview TEXT DEFAULT '',
    citations_count INT DEFAULT 0,
    message_count INT DEFAULT 0,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS chat_messages (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    session_id UUID NOT NULL REFERENCES chat_sessions(id) ON DELETE CASCADE,
    role VARCHAR(20) NOT NULL,
    content TEXT NOT NULL,
    citations JSONB DEFAULT '[]'::jsonb,
    reasoning_steps JSONB DEFAULT '[]'::jsonb,
    scenario_result JSONB,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_chat_sessions_updated_at
    ON chat_sessions(is_pinned DESC, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_chat_messages_session_id
    ON chat_messages(session_id, created_at ASC);
