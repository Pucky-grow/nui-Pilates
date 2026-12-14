package com.yoyi.pilates.infra.scheduler;

import com.yoyi.pilates.common.util.StudioTime;
import com.yoyi.pilates.infra.state.SqlExpiringStore;
import java.time.LocalTime;
import lombok.RequiredArgsConstructor;
import com.yoyi.pilates.common.config.RuntimeBackend;
import org.springframework.context.annotation.Conditional;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

@Component
@Conditional(RuntimeBackend.SqlState.class)
@ConditionalOnProperty(name = "yoyi.scheduling.enabled", havingValue = "true", matchIfMissing = true)
@RequiredArgsConstructor
public class SqlMaintenance {
    private final SqlExpiringStore store;
    private final PilatesScheduler jobs;

    // The fixed-delay jobs already scan overdue work. Catch up the daily jobs missed at zero replicas.
    @Scheduled(initialDelay = 15000)
    public void catchUp() {
        jobs.expireEntities();
        if (!StudioTime.now().toLocalTime().isBefore(LocalTime.of(10, 7))) jobs.expireReminds();
    }

    @Scheduled(initialDelay = 10000, fixedDelay = 300000)
    public void prune() {
        store.pruneExpired();
    }
}
