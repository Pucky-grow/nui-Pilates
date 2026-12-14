package com.yoyi.pilates.infra.state;

import java.util.SortedSet;
import java.util.function.Supplier;
import org.springframework.transaction.support.TransactionTemplate;

public interface OperationLocks {
    /** Redis must cover both commit and cache repair. InnoDB holds rows until transaction completion. */
    <T> T schedule(SortedSet<String> keys, TransactionTemplate tx, Supplier<T> work, Runnable refreshCache);
    void lockUntilCompletion(String key);
    void tryTask(String name, Task task) throws Throwable;

    @FunctionalInterface
    interface Task {
        void run() throws Throwable;
    }
}
