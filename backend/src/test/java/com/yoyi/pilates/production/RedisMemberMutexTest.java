package com.yoyi.pilates.production;

import com.yoyi.pilates.booking.application.ScheduleExecution;
import com.yoyi.pilates.support.BookingFixture;
import java.util.ArrayList;
import org.junit.jupiter.api.Test;
import org.redisson.api.RLock;
import org.redisson.api.RedissonClient;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.mockito.Mockito.*;

class RedisMemberMutexTest extends BookingFixture {
    @Autowired JdbcTemplate jdbc;
    @MockitoSpyBean RedissonClient redissonSpy;

    @Test void databaseMemberMutexProtectsDailyLimitWhenRedisMemberMutexIsUnavailable() throws Exception {
        var missing = mock(RLock.class);
        when(missing.isHeldByCurrentThread()).thenReturn(true);
        doReturn(missing).when(redissonSpy).getLock(ScheduleExecution.memberLock(userId));
        var calls = new ArrayList<Runnable>();
        for (int n = 0; n < 6; n++) {
            long schedule = newSchedule(8, 1, 12 + n);
            calls.add(() -> bookings.book(userId, schedule, null, null));
        }
        assertEquals(3, parallel(calls));
        assertEquals(3, jdbc.queryForObject("SELECT COUNT(*) FROM booking WHERE status='BOOKED'", Integer.class));
    }
}
