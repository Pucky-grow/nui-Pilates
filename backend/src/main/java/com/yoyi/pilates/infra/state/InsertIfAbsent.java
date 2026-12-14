package com.yoyi.pilates.infra.state;

import com.yoyi.pilates.common.config.RuntimeBackend;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.stereotype.Component;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;

/** Only for inserts whose callers explicitly treat a duplicate as success. */
@Component
public class InsertIfAbsent {
    private final RuntimeBackend backend;
    private final TransactionTemplate nested;

    public InsertIfAbsent(RuntimeBackend backend, PlatformTransactionManager manager) {
        this.backend = backend;
        nested = new TransactionTemplate(manager);
        nested.setPropagationBehavior(TransactionDefinition.PROPAGATION_NESTED);
    }

    public boolean insert(Runnable write) {
        try {
            // PostgreSQL needs a rollback to a savepoint before the business transaction can continue.
            if (backend.postgres()) nested.executeWithoutResult(status -> write.run());
            else write.run();
            return true;
        } catch (DuplicateKeyException duplicate) {
            return false;
        }
    }
}
