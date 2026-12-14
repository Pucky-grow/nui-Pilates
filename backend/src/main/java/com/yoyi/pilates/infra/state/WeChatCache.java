package com.yoyi.pilates.infra.state;

import com.yoyi.pilates.common.constant.RedisKeys;
import java.time.Duration;
import java.util.Optional;
import java.util.function.Supplier;
import lombok.RequiredArgsConstructor;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.stereotype.Component;

/** Never persist WeChat credentials in the business database or its backups. */
@Component
@RequiredArgsConstructor
public class WeChatCache {
    private static final String TOKEN = "pilates:wx:access_token";
    private static final Duration TTL = Duration.ofSeconds(7000);
    private final Optional<StringRedisTemplate> redis;
    private String localToken;
    private long expires;

    public synchronized String accessToken(Supplier<String> load) {
        if (redis.isPresent()) {
            var values = redis.get().opsForValue();
            String token = values.get(TOKEN);
            if (token == null) {
                token = load.get();
                values.set(TOKEN, token, TTL);
            }
            return token;
        }
        if (localToken == null || System.nanoTime() - expires >= 0) {
            localToken = load.get();
            expires = System.nanoTime() + TTL.toNanos();
        }
        return localToken;
    }

    public void saveSession(String openid, String session) {
        // Only the legacy Redis mode has a session-key cache. Identity comes from code2session.
        redis.ifPresent(client -> client.opsForValue().set(RedisKeys.wxSession(openid), session, Duration.ofHours(2)));
    }
}
