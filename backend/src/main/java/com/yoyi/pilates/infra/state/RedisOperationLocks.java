package com.yoyi.pilates.infra.state;

import java.util.ArrayList;
import java.util.Collections;
import java.util.SortedSet;
import java.util.function.Supplier;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.redisson.api.RLock;
import org.redisson.api.RedissonClient;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.transaction.support.TransactionTemplate;

@Component
@Slf4j
@RequiredArgsConstructor
@ConditionalOnProperty(name = "yoyi.state.backend", havingValue = "redis", matchIfMissing = true)
public class RedisOperationLocks implements OperationLocks {
    private final RedissonClient redis;

    public <T> T schedule(SortedSet<String> keys, TransactionTemplate tx, Supplier<T> work, Runnable refreshCache) {
        var held = new ArrayList<RLock>();
        try {
            for (String key : keys) {
                RLock lock = redis.getLock(key);
                lock.lock();
                held.add(lock);
            }
            T result = tx.execute(status -> work.get());
            refreshCache.run();
            return result;
        } finally {
            Collections.reverse(held);
            held.forEach(this::release);
        }
    }

    public void lockUntilCompletion(String key) {
        if (!TransactionSynchronizationManager.isSynchronizationActive()) throw new IllegalStateException("Transaction required");
        var lock = redis.getLock(key);
        lock.lock();
        TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
            @Override public void afterCompletion(int status) { release(lock); }
        });
    }

    public void tryTask(String name, Task task) throws Throwable {
        var lock = redis.getLock("pilates:task:" + name);
        if (!lock.tryLock()) return;
        try { task.run(); }
        finally { release(lock); }
    }

    private void release(RLock lock) {
        try { if (lock.isHeldByCurrentThread()) lock.unlock(); }
        catch (RuntimeException error) { log.error("Redis 锁释放失败，等待租期恢复", error); }
    }
}
