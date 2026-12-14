package com.yoyi.pilates.production;

import com.yoyi.pilates.booking.application.AttendanceCodeService;
import com.yoyi.pilates.booking.application.StockService;
import com.yoyi.pilates.common.constant.RedisKeys;
import com.yoyi.pilates.common.exception.BusinessException;
import com.yoyi.pilates.content.application.ContentService;
import com.yoyi.pilates.infra.state.SqlExpiringStore;
import com.yoyi.pilates.infra.state.OperationLocks;
import com.yoyi.pilates.home.infrastructure.entity.HomeHotCourseEntity;
import com.yoyi.pilates.home.infrastructure.entity.HomeTeamCoachEntity;
import com.yoyi.pilates.home.infrastructure.mapper.HomeHotCourseMapper;
import com.yoyi.pilates.home.infrastructure.mapper.HomeTeamCoachMapper;
import com.yoyi.pilates.marketing.application.PointsService;
import com.yoyi.pilates.marketing.application.CouponService;
import com.yoyi.pilates.support.BookingFixture;
import com.yoyi.pilates.user.application.AuthService;
import java.time.Duration;
import java.util.ArrayList;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.stream.IntStream;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.redisson.api.RedissonClient;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.ApplicationContext;
import org.springframework.data.redis.connection.RedisConnectionFactory;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.transaction.support.TransactionTemplate;

import static org.junit.jupiter.api.Assertions.*;

@EnabledIfEnvironmentVariable(named = "YOYI_STATE_BACKEND", matches = "mysql|postgresql")
class SqlRuntimeTest extends BookingFixture {
    @Autowired ApplicationContext context;
    @Autowired JdbcTemplate jdbc;
    @Autowired SqlExpiringStore state;
    @Autowired AttendanceCodeService codes;
    @Autowired OperationLocks locks;
    @Autowired PointsService points;
    @Autowired CouponService coupons;
    @Autowired AuthService auth;
    @Autowired PasswordEncoder passwords;
    @Autowired TransactionTemplate tx;
    @Autowired ContentService content;
    @Autowired HomeHotCourseMapper hotCourses;
    @Autowired HomeTeamCoachMapper team;

    @Test void homepagePlacementsAndDefaultCategoryCanBeUpdatedInPlace() {
        categories.ensureDefaultCategory();
        categories.ensureDefaultCategory();
        assertEquals(1, jdbc.queryForObject("SELECT COUNT(*) FROM course_category WHERE code='SYSTEM_GENERAL'", Integer.class));
        var course = new HomeHotCourseEntity();
        course.setCourseId(courseId);
        course.setEnabled(1);
        var coach = new HomeTeamCoachEntity();
        coach.setCoachId(coachId);
        coach.setEnabled(1);
        for (int i = 1; i <= 2; i++) {
            course.setSort(i);
            coach.setSort(i);
            coach.setIntro("教练" + i);
            hotCourses.savePlacement(course);
            team.savePlacement(coach);
        }
        assertEquals(2, jdbc.queryForObject("SELECT sort FROM home_hot_course", Integer.class));
        assertEquals("教练2", jdbc.queryForObject("SELECT intro FROM home_team_coach", String.class));
    }

    @Test void repeatedInsertDoesNotAbortOtherWorkInTheSameTransaction() {
        jdbc.update("INSERT INTO article(id,category_id,title) VALUES(1,1,'入门')");
        tx.executeWithoutResult(status -> {
            content.like(userId, 1L);
            content.like(userId, 1L);
            content.favorite(userId, 1L);
            content.favorite(userId, 1L);
            jdbc.update("UPDATE article SET views=views+1 WHERE id=1");
        });
        assertEquals(1, jdbc.queryForObject("SELECT likes FROM article WHERE id=1", Integer.class));
        assertEquals(1, jdbc.queryForObject("SELECT views FROM article WHERE id=1", Integer.class));
        assertEquals(1, jdbc.queryForObject("SELECT COUNT(*) FROM article_favorite WHERE article_id=1", Integer.class));
    }

    @Test void noRedisAndNoOverbooking() throws Exception {
        assertTrue(context.getBeansOfType(RedisConnectionFactory.class).isEmpty());
        assertTrue(context.getBeansOfType(RedissonClient.class).isEmpty());
        assertTrue(context.getBeansOfType(StockService.class).isEmpty());
        var requests = new ArrayList<Runnable>();
        for (int i = 0; i < 100; i++) {
            var member = newUser();
            requests.add(() -> bookings.book(member, scheduleId, null, null));
        }
        assertEquals(8, parallel(requests));
        assertEquals(8, schedules.selectById(scheduleId).getBookedCount());
        assertEquals(8, bookingMapper.selectCount(null));
        var booking = bookingMapper.selectList(null).get(0);
        bookings.cancel(booking.getUserId(), booking.getId());
        assertEquals(7, schedules.selectById(scheduleId).getBookedCount());
        assertEquals(1, parallel(java.util.Collections.nCopies(12,
                () -> bookings.book(userId, scheduleId, null, null))));
        assertEquals(8, schedules.selectById(scheduleId).getBookedCount());
    }

    @Test void loginAttemptsPersistAndOnlyLoggedOutSessionIsRevoked() {
        jdbc.update("INSERT INTO sys_user(username,password,name,status,auth_version) VALUES(?,?,?,'ACTIVE',0)",
                "teacher", passwords.encode("test-only"), "教练");
        var first = auth.adminLogin("teacher", "test-only").getToken();
        var second = auth.adminLogin("teacher", "test-only").getToken();
        assertNotEquals(first, second);
        auth.logout(first);
        assertNull(state.get(RedisKeys.loginToken(first)));
        assertNotNull(state.get(RedisKeys.loginToken(second)));
        for (int i = 0; i < 10; i++) {
            assertThrows(BusinessException.class, () -> auth.adminLogin("teacher", "wrong"));
        }
        assertThrows(BusinessException.class, () -> auth.adminLogin("teacher", "test-only"));
    }

    @Test void expiryIsEnforcedBeforeCleanupAndOldOwnerCannotRemoveNewClaim() {
        openCheckin();
        String code = codes.issue(schedules.selectById(scheduleId)).code();
        assertEquals(scheduleId, codes.requireScheduleId(code));
        assertTrue(state.claim("submit", "first", Duration.ofMinutes(1)));
        assertFalse(state.claim("submit", "second", Duration.ofMinutes(1)));
        jdbc.update("UPDATE runtime_state SET expires_at=?", java.time.LocalDateTime.of(2000, 1, 1, 0, 0));
        assertThrows(BusinessException.class, () -> codes.requireScheduleId(code));
        assertTrue(state.claim("submit", "second", Duration.ofMinutes(1)));
        assertFalse(state.deleteIfEqual("submit", "first"));
        assertEquals(1, state.pruneExpired());
        assertEquals("second", state.get("submit"));
        assertTrue(state.deleteIfEqual("submit", "second"));
    }

    @Test void countersAndClaimsAreAtomic() throws Exception {
        var winners = new AtomicInteger();
        assertEquals(40, parallel(java.util.Collections.nCopies(40, () -> {
            state.incrementWindow("count", 60);
            if (state.claim("request", "test", Duration.ofSeconds(60))) winners.incrementAndGet();
        })));
        assertEquals(1, winners.get());
        assertEquals("40", state.get("count"));
        jdbc.update("UPDATE runtime_state SET expires_at=?", java.time.LocalDateTime.of(2000, 1, 1, 0, 0));
        assertEquals(1, state.incrementWindow("count", 60));
    }

    @Test void pointsAreSerializedAndIdempotent() throws Exception {
        assertEquals(20, parallel(IntStream.range(0, 20).mapToObj(i -> (Runnable)
                () -> points.earn(userId, 5, "签到", "BOOKING", String.valueOf(i / 2))).toList()));
        assertEquals(50, points.balanceOf(userId));
        assertEquals(5, parallel(IntStream.range(0, 15).mapToObj(i -> (Runnable)
                () -> points.spend(userId, 10, "兑换", "ORDER", String.valueOf(i))).toList()));
        assertEquals(0, points.balanceOf(userId));
    }

    @Test void concurrentCouponClaimsRespectPerMemberLimitAndTotalStock() throws Exception {
        jdbc.update("""
                INSERT INTO coupon(name,type,total_count,per_limit,valid_from,valid_until)
                VALUES('新人券','NEW_USER',3,1,?,?)
                """, java.time.LocalDateTime.now().minusDays(1), java.time.LocalDateTime.now().plusDays(1));
        var couponId = jdbc.queryForObject("SELECT id FROM coupon", Long.class);
        assertEquals(1, parallel(java.util.Collections.nCopies(12, () -> coupons.receive(userId, couponId))));
        var requests = new ArrayList<Runnable>();
        for (int i = 0; i < 10; i++) {
            var member = newUser();
            requests.add(() -> coupons.receive(member, couponId));
        }
        assertEquals(2, parallel(requests));
        assertEquals(3, jdbc.queryForObject("SELECT COUNT(*) FROM user_coupon", Integer.class));
        assertEquals(3, jdbc.queryForObject("SELECT issued_count FROM coupon", Integer.class));
    }

    @Test void taskLockSkipsOverlapAndReleasesOnFailure() throws Throwable {
        var runs = new AtomicInteger();
        var task = "finishPassedSchedules";
        assertThrows(IllegalStateException.class, () -> locks.tryTask(task, () -> {
            locks.tryTask(task, runs::incrementAndGet);
            throw new IllegalStateException("rollback");
        }));
        assertEquals(0, runs.get());
        locks.tryTask(task, runs::incrementAndGet);
        assertEquals(1, runs.get());
        tx.executeWithoutResult(status -> {
            locks.lockUntilCompletion("rollback-test");
            state.put("rollback", "temporary", Duration.ofMinutes(1));
            status.setRollbackOnly();
        });
        assertNull(state.get("rollback"));
    }
}
