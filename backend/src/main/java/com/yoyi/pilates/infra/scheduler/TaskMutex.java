package com.yoyi.pilates.infra.scheduler;

import com.yoyi.pilates.infra.state.OperationLocks;
import io.micrometer.core.instrument.MeterRegistry;
import lombok.RequiredArgsConstructor;
import org.aspectj.lang.ProceedingJoinPoint;
import org.aspectj.lang.annotation.Around;
import org.aspectj.lang.annotation.Aspect;
import org.springframework.stereotype.Component;

@Aspect
@Component
@RequiredArgsConstructor
public class TaskMutex {
    private final OperationLocks locks;
    private final MeterRegistry metrics;

    @Around("execution(public void com.yoyi.pilates.infra.scheduler.PilatesScheduler.*(..))")
    public void execute(ProceedingJoinPoint call) throws Throwable {
        String name = call.getSignature().getName();
        locks.tryTask(name, () -> {
            try {
                call.proceed();
                metrics.counter("pilates.task.runs", "task", name, "result", "success").increment();
            } catch (Throwable failure) {
                metrics.counter("pilates.task.runs", "task", name, "result", "failure").increment();
                throw failure;
            }
        });
    }
}
