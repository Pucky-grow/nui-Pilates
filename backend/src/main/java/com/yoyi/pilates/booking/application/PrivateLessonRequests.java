package com.yoyi.pilates.booking.application;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.yoyi.pilates.common.exception.BusinessException;
import com.yoyi.pilates.common.result.ResultCode;
import com.yoyi.pilates.common.util.StudioTime;
import com.yoyi.pilates.course.application.CourseQueryService;
import com.yoyi.pilates.course.application.ScheduleService;
import com.yoyi.pilates.course.interfaces.dto.ScheduleCreateRequest;
import com.yoyi.pilates.notify.application.NotificationService;
import com.yoyi.pilates.system.application.SystemConfigService;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import lombok.RequiredArgsConstructor;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.jdbc.support.GeneratedKeyHolder;
import org.springframework.stereotype.Service;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.LocalTime;
import java.util.List;
import java.util.Objects;

@Service
@RequiredArgsConstructor
public class PrivateLessonRequests {
    private static final int PAGE_SIZE = 20;
    private static final String VIEWS = """
            SELECT r.*, u.nickname AS member_name, preferred.name AS requested_coach_name,
                   c.name AS course_name, coach.name AS coach_name, room.name AS classroom_name
            FROM private_lesson_request r
            LEFT JOIN `user` u ON u.id=r.user_id
            LEFT JOIN coach preferred ON preferred.id=r.requested_coach_id
            LEFT JOIN course c ON c.id=r.course_id
            LEFT JOIN coach ON coach.id=r.coach_id
            LEFT JOIN classroom room ON room.id=r.classroom_id
            """;
    private static final RowMapper<State> STATE = (rs, row) -> new State(rs.getLong("user_id"),
            rs.getString("state"), rs.getInt("offer_version"), rs.getObject("booking_id", Long.class));

    private final JdbcTemplate db;
    private final ObjectMapper json;
    private final ScheduleExecution execution;
    private final ScheduleService schedules;
    private final CourseQueryService courseQueries;
    private final SystemConfigService config;
    private final NotificationService notifications;

    public enum Period { MORNING, AFTERNOON, EVENING }
    public record Preference(@NotNull LocalDate date, @NotNull Period period) {}
    public record Submission(Long coachId, @NotNull @Size(min = 1, max = 3) List<@NotNull @Valid Preference> preferences,
                             @Size(max = 120) String goal) {}
    public record Offer(@NotNull Long courseId, @NotNull Long coachId, @NotNull Long classroomId,
                        @NotNull LocalDate courseDate, @NotNull LocalTime startTime, @NotNull LocalTime endTime,
                        @Size(max = 200) String note, int version) {}
    public record Decision(@Size(max = 200) String note, int version) {}
    public record Arrangement(Long courseId, Long coachId, Long classroomId, String courseName, String coachName,
                              String classroomName, LocalDate courseDate, LocalTime startTime, LocalTime endTime) {
        ScheduleCreateRequest schedule() {
            var request = new ScheduleCreateRequest();
            request.setCourseId(courseId);
            request.setCoachId(coachId);
            request.setClassroomId(classroomId);
            request.setCourseDate(courseDate);
            request.setStartTime(startTime);
            request.setEndTime(endTime);
            request.setMaxCapacity(1);
            return request;
        }
    }
    public record View(long id, long userId, String memberName, Long requestedCoachId, String requestedCoachName,
                       List<Preference> preferences, String goal, String state, Arrangement offer,
                       int version, String note, Long bookingId, boolean canConfirm) {}
    public record Page(List<View> list, boolean more) {}
    private record State(long userId, String state, int version, Long bookingId) {}

    public long submit(long userId, Submission input) {
        List<Preference> choices = input.preferences().stream().distinct().toList();
        if (choices.size() != input.preferences().size() || choices.stream().anyMatch(p -> p.date().isBefore(StudioTime.today()))) {
            throw BusinessException.of(ResultCode.BAD_REQUEST, "请选择不重复的上课日期和时段");
        }
        if (input.coachId() != null) courseQueries.requireCoach(input.coachId());
        String serialized = encode(choices);
        String goal = text(input.goal());
        return execution.run(null, userId, false, () -> {
            var existing = db.queryForList("""
                    SELECT id FROM private_lesson_request
                    WHERE user_id=? AND (requested_coach_id=? OR (requested_coach_id IS NULL AND ? IS NULL))
                      AND preferences=? AND goal=? AND state IN ('PENDING','OFFERED')
                    ORDER BY id DESC LIMIT 1
                    """, Long.class, userId, input.coachId(), input.coachId(), serialized, goal);
            if (!existing.isEmpty()) return existing.get(0);
            var key = new GeneratedKeyHolder();
            db.update(connection -> {
                var statement = connection.prepareStatement("""
                        INSERT INTO private_lesson_request (user_id, requested_coach_id, preferences, goal)
                        VALUES (?,?,?,?)
                        """, new String[]{"id"});
                statement.setLong(1, userId);
                statement.setObject(2, input.coachId());
                statement.setString(3, serialized);
                statement.setString(4, goal);
                return statement;
            }, key);
            return Objects.requireNonNull(key.getKey()).longValue();
        });
    }

    public Page member(long userId, int page) {
        long offset = (long) (Math.max(1, page) - 1) * PAGE_SIZE;
        return page(db.query(VIEWS + "WHERE r.user_id=? ORDER BY r.id DESC LIMIT ? OFFSET ?",
                mapper(), userId, PAGE_SIZE + 1, offset));
    }

    public Page admin(int page, boolean closed) {
        long offset = (long) (Math.max(1, page) - 1) * PAGE_SIZE;
        String filter = closed ? "WHERE r.state NOT IN ('PENDING','OFFERED')" : "WHERE r.state IN ('PENDING','OFFERED')";
        return page(db.query(VIEWS + filter + " ORDER BY r.id DESC LIMIT ? OFFSET ?", mapper(), PAGE_SIZE + 1, offset));
    }

    public void offer(long id, Offer input) {
        var proposed = new Arrangement(input.courseId(), input.coachId(), input.classroomId(), null, null, null,
                input.courseDate(), input.startTime(), input.endTime());
        execution.run(null, null, true, () -> {
            State current = lock(id);
            requireOpen(current, input.version());
            schedules.validatePrivateOffer(proposed.schedule());
            db.update("""
                    UPDATE private_lesson_request SET state='OFFERED', offer_version=offer_version+1,
                      course_id=?,coach_id=?,classroom_id=?,course_date=?,start_time=?,end_time=?,response_note=? WHERE id=?
                    """, input.courseId(), input.coachId(), input.classroomId(), input.courseDate(),
                    input.startTime(), input.endTime(), text(input.note()), id);
            notifications.sendText(current.userId(), "PRIVATE_LESSON_REQUEST", "私教时段待确认",
                    "门店已安排 " + input.courseDate() + " " + input.startTime() + " 的私教，请在小程序「预约」中确认。",
                    "PRIVATE_LESSON_OFFER", id + ":" + (current.version() + 1));
            return null;
        });
    }

    @org.springframework.transaction.annotation.Transactional
    public void decline(long id, Decision input) {
        State current = lock(id);
        requireOpen(current, input.version());
        db.update("UPDATE private_lesson_request SET state='DECLINED', response_note=? WHERE id=?",
                text(input.note()), id);
        notifications.sendText(current.userId(), "PRIVATE_LESSON_REQUEST", "私教申请已回复",
                "本次申请未能安排，请在小程序「预约」中查看回复。", "PRIVATE_LESSON_DECLINED", Long.toString(id));
    }

    @org.springframework.transaction.annotation.Transactional
    public void withdraw(long userId, long id) {
        State current = lock(id);
        requireOwner(current.userId(), userId);
        if ("WITHDRAWN".equals(current.state())) return;
        requireOpen(current, current.version());
        db.update("UPDATE private_lesson_request SET state='WITHDRAWN' WHERE id=?", id);
    }

    public long confirm(long userId, long id, int version) {
        View snapshot = db.query(VIEWS + "WHERE r.id=? AND r.user_id=?", mapper(), id, userId).stream()
                .findFirst().orElseThrow(PrivateLessonRequests::missing);
        if ("BOOKED".equals(snapshot.state()) && snapshot.version() == version) return snapshot.bookingId();
        requireOffer(snapshot.state(), snapshot.version(), version);
        return schedules.bookPrivateOffer(snapshot.offer().schedule(), userId, snapshot.goal(), book -> {
            State current = lock(id);
            requireOwner(current.userId(), userId);
            if ("BOOKED".equals(current.state()) && current.version() == version) return current.bookingId();
            requireOffer(current.state(), current.version(), version);
            Long bookingId = book.get();
            db.update("UPDATE private_lesson_request SET state='BOOKED', booking_id=? WHERE id=?", bookingId, id);
            return bookingId;
        });
    }

    private RowMapper<View> mapper() {
        int deadline = config.getInt("booking.deadline_minutes", 30);
        var now = StudioTime.now();
        return (rs, row) -> {
            Long courseId = rs.getObject("course_id", Long.class);
            Arrangement offer = courseId == null ? null : new Arrangement(courseId,
                    rs.getObject("coach_id", Long.class), rs.getObject("classroom_id", Long.class),
                    rs.getString("course_name"), rs.getString("coach_name"), rs.getString("classroom_name"),
                    rs.getObject("course_date", LocalDate.class), rs.getObject("start_time", LocalTime.class),
                    rs.getObject("end_time", LocalTime.class));
            String state = rs.getString("state");
            boolean canConfirm = "OFFERED".equals(state) && offer != null &&
                    now.isBefore(LocalDateTime.of(offer.courseDate(), offer.startTime()).minusMinutes(deadline));
            return new View(rs.getLong("id"), rs.getLong("user_id"), rs.getString("member_name"),
                    rs.getObject("requested_coach_id", Long.class), rs.getString("requested_coach_name"),
                    decode(rs.getString("preferences")), rs.getString("goal"), state, offer,
                    rs.getInt("offer_version"), rs.getString("response_note"), rs.getObject("booking_id", Long.class), canConfirm);
        };
    }

    private State lock(long id) {
        return db.query("SELECT user_id,state,offer_version,booking_id FROM private_lesson_request WHERE id=? FOR UPDATE",
                STATE, id).stream().findFirst().orElseThrow(PrivateLessonRequests::missing);
    }

    private static Page page(List<View> rows) {
        return new Page(rows.stream().limit(PAGE_SIZE).toList(), rows.size() > PAGE_SIZE);
    }

    private static void requireOwner(long owner, long userId) {
        if (owner != userId) throw missing();
    }

    private static BusinessException missing() {
        return BusinessException.of(ResultCode.NOT_FOUND, "私教申请不存在");
    }

    private static void requireOpen(State current, int version) {
        if (current.version() != version || !List.of("PENDING", "OFFERED").contains(current.state())) {
            throw BusinessException.of(ResultCode.CONFLICT, "申请状态已更新，请刷新后再处理");
        }
    }

    private static void requireOffer(String state, int version, int expectedVersion) {
        if (!"OFFERED".equals(state) || version != expectedVersion) {
            throw BusinessException.of(ResultCode.CONFLICT, "私教时段已更新，请重新查看");
        }
    }

    private String encode(List<Preference> preferences) {
        try { return json.writeValueAsString(preferences); }
        catch (JsonProcessingException e) { throw new IllegalStateException("无法保存预约时间偏好", e); }
    }

    private List<Preference> decode(String value) {
        try { return json.readValue(value, new TypeReference<List<Preference>>() {}); }
        catch (JsonProcessingException e) { throw new IllegalStateException("无法读取预约时间偏好", e); }
    }

    private static String text(String input) { return input == null ? "" : input.strip(); }
}
