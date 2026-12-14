package com.yoyi.pilates.common.config;

import java.util.LinkedHashMap;
import java.util.Map;
import org.springframework.context.annotation.Condition;
import org.springframework.context.annotation.ConditionContext;
import org.springframework.core.type.AnnotatedTypeMetadata;
import org.springframework.stereotype.Component;
import org.springframework.core.env.ConfigurableEnvironment;
import org.springframework.core.env.Environment;
import org.springframework.core.env.MapPropertySource;

/** Choose one shared store before Boot binds any Redis properties or constructs clients. */
@Component
public final class RuntimeBackend {
    private final boolean postgres;

    public RuntimeBackend(Environment env) {
        postgres = postgres(env);
    }

    public boolean postgres() { return postgres; }

    public String identifiers(String sql) {
        return postgres ? sql.replace('`', '"') : sql;
    }

    static boolean postgres(Environment env) {
        return "postgresql".equals(env.getProperty("yoyi.state.backend"));
    }

    public static final class SqlState implements Condition {
        @Override public boolean matches(ConditionContext context, AnnotatedTypeMetadata metadata) {
            return sqlState(context.getEnvironment());
        }
    }

    public static boolean sqlState(Environment env) {
        return switch (env.getProperty("yoyi.state.backend", "redis")) {
            case "redis" -> false;
            case "mysql", "postgresql" -> true;
            default -> throw new IllegalStateException("yoyi.state.backend must be redis, mysql or postgresql");
        };
    }

    static void configure(ConfigurableEnvironment env) {
        if (!sqlState(env)) return;
        String excluded = String.join(",",
                "org.redisson.spring.starter.RedissonAutoConfigurationV2",
                "org.redisson.spring.starter.RedissonAutoConfigurationV4",
                "org.springframework.boot.data.redis.autoconfigure.DataRedisAutoConfiguration",
                "org.springframework.boot.data.redis.autoconfigure.DataRedisReactiveAutoConfiguration",
                "org.springframework.boot.data.redis.autoconfigure.DataRedisRepositoriesAutoConfiguration");
        String existing = env.getProperty("spring.autoconfigure.exclude", "");
        Map<String,Object> settings = new LinkedHashMap<>();
        settings.put("spring.autoconfigure.exclude", existing.isBlank() ? excluded : existing + "," + excluded);
        settings.put("management.endpoint.health.group.readiness.include", "readinessState,db");
        settings.put("management.health.redis.enabled", "false");
        // A transaction may have read other tables before waiting on a member/points mutex.
        settings.put("spring.datasource.hikari.transaction-isolation", "TRANSACTION_READ_COMMITTED");
        if (postgres(env)) {
            settings.put("spring.datasource.driver-class-name", "org.postgresql.Driver");
            settings.put("spring.datasource.hikari.connection-init-sql", "SET TIME ZONE 'Asia/Shanghai'");
        }
        env.getPropertySources().addFirst(new MapPropertySource("sqlRuntime", settings));
    }
}
