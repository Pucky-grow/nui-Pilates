package com.yoyi.pilates.infra.state;

import java.util.SortedSet;
import java.util.function.Supplier;
import javax.sql.DataSource;
import lombok.RequiredArgsConstructor;
import com.yoyi.pilates.common.config.RuntimeBackend;
import org.springframework.context.annotation.Conditional;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.transaction.support.TransactionTemplate;

@Component
@RequiredArgsConstructor
@Conditional(RuntimeBackend.SqlState.class)
public class SqlOperationLocks implements OperationLocks {
    private final JdbcTemplate jdbc;
    private final RuntimeBackend backend;
    private final DataSource dataSource;

    public <T> T schedule(SortedSet<String> keys, TransactionTemplate tx, Supplier<T> work, Runnable refreshCache) {
        return tx.execute(status -> {
            keys.forEach(this::lockUntilCompletion);
            return work.get();
        });
    }

    public void lockUntilCompletion(String key) {
        if (!TransactionSynchronizationManager.isActualTransactionActive()) throw new IllegalStateException("Transaction required");
        // Both dialects acquire the key lock on insert or conflict update.
        jdbc.update("INSERT INTO runtime_mutex(lock_name) VALUES(?) "
                + (backend.postgres() ? "ON CONFLICT (lock_name) DO UPDATE SET lock_name=excluded.lock_name"
                                        : "ON DUPLICATE KEY UPDATE lock_name=lock_name"), key);
    }

    public void tryTask(String name, Task task) throws Throwable {
        if ("reconcileStock".equals(name)) return; // Only Redis has a separate inventory cache.
        // Separate connection: the scheduler invokes many independent business transactions.
        // A crashed process loses its row lock automatically. Never wait behind another worker.
        try (var connection = dataSource.getConnection()) {
            connection.setAutoCommit(false);
            try (var statement = connection.prepareStatement(
                    "SELECT lock_name FROM runtime_mutex WHERE lock_name=? FOR UPDATE SKIP LOCKED")) {
                statement.setString(1, "pilates:task:" + name);
                try (var rows = statement.executeQuery()) {
                    if (!rows.next()) return;
                }
                task.run();
            } finally {
                connection.rollback();
            }
        }
    }
}
