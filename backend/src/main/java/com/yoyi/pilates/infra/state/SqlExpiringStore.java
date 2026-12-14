package com.yoyi.pilates.infra.state;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Duration;
import lombok.RequiredArgsConstructor;
import com.yoyi.pilates.common.config.RuntimeBackend;
import org.springframework.context.annotation.Conditional;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

/** Store hashes of keys (including JWTs and QR codes). Expiry uses DB time, independent of cleanup. */
@Component
@RequiredArgsConstructor
@Conditional(RuntimeBackend.SqlState.class)
public class SqlExpiringStore implements ExpiringStore {
    private final JdbcTemplate jdbc;
    private final RuntimeBackend backend;

    private static byte[] hash(String key) {
        try {
            return MessageDigest.getInstance("SHA-256").digest(key.getBytes(StandardCharsets.UTF_8));
        } catch (NoSuchAlgorithmException impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    public String get(String key) {
        return read(hash(key), false);
    }

    // PostgreSQL CURRENT_TIMESTAMP is frozen at transaction start, including time spent waiting for locks.
    private String now() { return backend.postgres() ? "clock_timestamp()" : "CURRENT_TIMESTAMP(3)"; }

    private String read(byte[] hash, boolean lock) {
        return jdbc.query("SELECT state_value FROM runtime_state WHERE key_hash=? AND expires_at>" + now()
                        + (lock ? " FOR UPDATE" : ""),
                rs -> rs.next() ? new String(rs.getBytes(1), StandardCharsets.UTF_8) : null, hash);
    }

    public void put(String key, String value, Duration ttl) {
        byte[] bytes = value.getBytes(StandardCharsets.UTF_8);
        long micros = Math.multiplyExact(ttl.toMillis(), 1000);
        if (backend.postgres()) {
            jdbc.update("""
                    INSERT INTO runtime_state(key_hash,state_value,expires_at)
                    VALUES(?,?,clock_timestamp()+? * INTERVAL '1 microsecond')
                    ON CONFLICT (key_hash) DO UPDATE SET state_value=excluded.state_value,expires_at=excluded.expires_at
                    """, hash(key), bytes, micros);
            return;
        }
        jdbc.update("""
                INSERT INTO runtime_state(key_hash,state_value,expires_at)
                VALUES(?,?,TIMESTAMPADD(MICROSECOND,?,CURRENT_TIMESTAMP(3)))
                ON DUPLICATE KEY UPDATE state_value=?,expires_at=TIMESTAMPADD(MICROSECOND,?,CURRENT_TIMESTAMP(3))
                """, hash(key), bytes, micros, bytes, micros);
    }

    public void delete(String key) {
        jdbc.update("DELETE FROM runtime_state WHERE key_hash=?", hash(key));
    }

    public boolean deleteIfEqual(String key, String value) {
        return jdbc.update("DELETE FROM runtime_state WHERE key_hash=? AND state_value=? AND expires_at>" + now(),
                hash(key), value.getBytes(StandardCharsets.UTF_8)) == 1;
    }

    // Claim the unique row even on first use. A missing-row SELECT FOR UPDATE alone cannot serialize creators.
    private String lockAndRead(byte[] hash) {
        // An empty placeholder must be expired even when the database rounds a timestamp up to milliseconds.
        jdbc.update("INSERT INTO runtime_state(key_hash,state_value,expires_at) VALUES(?,?,'2000-01-01 00:00:00') "
                + (backend.postgres() ? "ON CONFLICT (key_hash) DO UPDATE SET key_hash=excluded.key_hash"
                                        : "ON DUPLICATE KEY UPDATE key_hash=key_hash"), hash, new byte[0]);
        return read(hash, true);
    }

    @Transactional
    public boolean claim(String key, String value, Duration ttl) {
        if (lockAndRead(hash(key)) != null) return false;
        put(key, value, ttl);
        return true;
    }

    @Transactional
    public long incrementWindow(String key, int seconds) {
        byte[] id = hash(key);
        String current = lockAndRead(id);
        if (current == null) {
            put(key, "1", Duration.ofSeconds(seconds));
            return 1L;
        }
        long count = Math.incrementExact(Long.parseLong(current));
        jdbc.update("UPDATE runtime_state SET state_value=? WHERE key_hash=?",
                Long.toString(count).getBytes(StandardCharsets.UTF_8), id);
        return count;
    }

    public int pruneExpired() {
        if (backend.postgres()) return jdbc.update("""
                DELETE FROM runtime_state WHERE key_hash IN (
                    SELECT key_hash FROM runtime_state WHERE expires_at<=statement_timestamp()
                    ORDER BY expires_at LIMIT 500 FOR UPDATE SKIP LOCKED)
                """);
        return jdbc.update("DELETE FROM runtime_state WHERE expires_at<=CURRENT_TIMESTAMP(3) ORDER BY expires_at LIMIT 500");
    }
}
