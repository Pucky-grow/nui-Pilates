package com.yoyi.pilates.common.aspect;

import com.yoyi.pilates.common.annotation.Idempotent;
import com.yoyi.pilates.common.constant.RedisKeys;
import com.yoyi.pilates.common.exception.BusinessException;
import com.yoyi.pilates.common.result.ResultCode;
import lombok.RequiredArgsConstructor;
import org.aspectj.lang.ProceedingJoinPoint;
import org.aspectj.lang.annotation.Around;
import org.aspectj.lang.annotation.Aspect;
import com.yoyi.pilates.infra.state.ExpiringStore;
import org.springframework.stereotype.Component;

import java.time.Duration;

/**
 * {@link Idempotent} 切面: 原子 占位, 防重复提交/防连点.
 * 注意: 这是第一道防线, 最终一致性仍由数据库唯一索引保证.
 */
@Aspect
@Component
@RequiredArgsConstructor
public class IdempotentAspect {

    private final ExpiringStore store;
    private final SpelKeyResolver spelKeyResolver;

    @Around("@annotation(idempotent)")
    public Object around(ProceedingJoinPoint pjp, Idempotent idempotent) throws Throwable {
        String key = RedisKeys.idempotent(spelKeyResolver.resolve(pjp, idempotent.key()));
        String owner = java.util.UUID.randomUUID().toString();
        if (!store.claim(key, owner, Duration.ofSeconds(idempotent.expireSeconds()))) {
            throw BusinessException.of(ResultCode.CONFLICT, idempotent.message());
        }
        try {
            return pjp.proceed();
        } catch (Throwable error) {
            store.deleteIfEqual(key, owner);
            throw error;
        }
    }
}
