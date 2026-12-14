package com.yoyi.pilates.infra.state;

import java.time.Duration;
import java.util.List;
import lombok.RequiredArgsConstructor;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.script.DefaultRedisScript;
import org.springframework.stereotype.Component;

@Component
@RequiredArgsConstructor
@ConditionalOnProperty(name = "yoyi.state.backend", havingValue = "redis", matchIfMissing = true)
public class RedisExpiringStore implements ExpiringStore {
    private static final DefaultRedisScript<Long> INCREMENT = new DefaultRedisScript<>(
            "local n=redis.call('INCR',KEYS[1]); if n==1 then redis.call('EXPIRE',KEYS[1],ARGV[1]); end; return n", Long.class);
    private static final DefaultRedisScript<Long> REMOVE = new DefaultRedisScript<>(
            "if redis.call('GET',KEYS[1])==ARGV[1] then return redis.call('DEL',KEYS[1]) end; return 0", Long.class);
    private final StringRedisTemplate redis;

    public String get(String key) { return redis.opsForValue().get(key); }
    public void put(String key, String value, Duration ttl) { redis.opsForValue().set(key, value, ttl); }
    public void delete(String key) { redis.delete(key); }

    public boolean claim(String key, String value, Duration ttl) {
        return Boolean.TRUE.equals(redis.opsForValue().setIfAbsent(key, value, ttl));
    }

    public boolean deleteIfEqual(String key, String value) {
        return Long.valueOf(1).equals(redis.execute(REMOVE, List.of(key), value));
    }

    public long incrementWindow(String key, int seconds) {
        return redis.execute(INCREMENT, List.of(key), Integer.toString(seconds));
    }
}
