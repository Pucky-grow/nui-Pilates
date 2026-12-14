package com.yoyi.pilates.infra.state;

import java.time.Duration;

/** Shared short-lived state. Missing or expired entries read as null. */
public interface ExpiringStore {
    String get(String key);
    void put(String key, String value, Duration ttl);
    void delete(String key);
    boolean claim(String key, String value, Duration ttl);
    boolean deleteIfEqual(String key, String value);
    long incrementWindow(String key, int seconds);
}
