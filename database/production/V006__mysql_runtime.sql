-- Optional for Redis deployments. No business data or Redis sessions are imported.
CREATE TABLE runtime_state (
    key_hash BINARY(32) NOT NULL PRIMARY KEY,
    state_value VARBINARY(1024) NOT NULL,
    expires_at DATETIME(3) NOT NULL,
    INDEX idx_runtime_expiry (expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Transaction-scoped mutexes. The row itself never signifies ownership.
CREATE TABLE runtime_mutex (
    lock_name VARCHAR(160) NOT NULL PRIMARY KEY
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

INSERT INTO runtime_mutex (lock_name) VALUES
    ('pilates:task:closeTimeoutOrders'),
    ('pilates:task:finishPassedSchedules'),
    ('pilates:task:courseRemind'),
    ('pilates:task:expireReminds'),
    ('pilates:task:expireEntities');
