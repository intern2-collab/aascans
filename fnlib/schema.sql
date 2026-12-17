-- AASCANS logins and portfolios (Cloudflare D1 database 'aascans', binding DB). Applied by tools/portfolios.py.
CREATE TABLE IF NOT EXISTS users (id INTEGER PRIMARY KEY, email TEXT UNIQUE NOT NULL, name TEXT, pass TEXT,
  role TEXT NOT NULL DEFAULT 'user', active INTEGER NOT NULL DEFAULT 1, created_at TEXT, updated_at TEXT);
CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, user_id INTEGER NOT NULL, created_at TEXT, expires_at TEXT);
CREATE TABLE IF NOT EXISTS invites (token TEXT PRIMARY KEY, user_id INTEGER NOT NULL, created_at TEXT, expires_at TEXT, used_at TEXT);
CREATE TABLE IF NOT EXISTS attempts (k TEXT, at TEXT);
CREATE INDEX IF NOT EXISTS attempts_k ON attempts (k, at);
CREATE TABLE IF NOT EXISTS portfolios (id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, name TEXT, market TEXT, capital REAL,
  source TEXT, created_at TEXT, start_date TEXT);
CREATE INDEX IF NOT EXISTS portfolios_user ON portfolios (user_id);
CREATE TABLE IF NOT EXISTS holdings (id INTEGER PRIMARY KEY, portfolio_id INTEGER NOT NULL, symbol TEXT, name TEXT, amount REAL,
  entry_date TEXT, entry_price REAL, shares REAL);
CREATE INDEX IF NOT EXISTS holdings_pf ON holdings (portfolio_id);
-- AASCANS model portfolios: the top 3 of a group, saved every six months (picks: JSON list of {symbol, name, score, tests})
CREATE TABLE IF NOT EXISTS models (id TEXT PRIMARY KEY, cycle TEXT, market TEXT, kind TEXT, grp TEXT, created_at TEXT,
  start_date TEXT, picks TEXT, bench TEXT, data_read TEXT);
-- daily closes (Yahoo symbols) of every stock held and every benchmark, recorded by every build: Yahoo keeps no
-- history for some NSE indices, and a delisted stock's history can vanish
CREATE TABLE IF NOT EXISTS closes (sym TEXT NOT NULL, d TEXT NOT NULL, close REAL, PRIMARY KEY (sym, d));
-- who did what in the admin page
CREATE TABLE IF NOT EXISTS audit (id INTEGER PRIMARY KEY, at TEXT, actor INTEGER, action TEXT, target INTEGER, detail TEXT);
-- news and filings (tools/news_poll.py, every minute): one row per item, sorted into a section
CREATE TABLE IF NOT EXISTS news (id TEXT PRIMARY KEY, section TEXT NOT NULL, market TEXT, symbol TEXT, company TEXT,
  title TEXT, detail TEXT, url TEXT, source TEXT, filed_at TEXT, seen_at TEXT,
  headline TEXT, summary TEXT, importance INTEGER, sum_tries INTEGER, summarized_at TEXT, sum_model TEXT);
CREATE INDEX IF NOT EXISTS news_section ON news (section, filed_at);
CREATE INDEX IF NOT EXISTS news_symbol ON news (market, symbol, filed_at);
CREATE INDEX IF NOT EXISTS news_filed ON news (filed_at);
CREATE TABLE IF NOT EXISTS news_meta (k TEXT PRIMARY KEY, v TEXT);
CREATE TABLE IF NOT EXISTS news_tags (id TEXT NOT NULL, tag TEXT NOT NULL, market TEXT, symbol TEXT, filed_at TEXT, PRIMARY KEY (id, tag));
CREATE INDEX IF NOT EXISTS news_tags_mkt ON news_tags (market, filed_at);   -- more news indexes: tools/news_poll.py LATER_INDEXES
