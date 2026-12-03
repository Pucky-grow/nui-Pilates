package com.yoyi.pilates.booking;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.yoyi.pilates.common.constant.RedisKeys;
import com.yoyi.pilates.common.util.StudioTime;
import com.yoyi.pilates.support.BookingFixture;
import com.yoyi.pilates.system.security.JwtService;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
class PrivateLessonRequestHttpTest extends BookingFixture {
    private static final String MEMBER = "/api/my/private-lesson-requests";
    private static final String ADMIN = "/api/admin/private-lesson-requests";
    private final HttpClient client = HttpClient.newHttpClient();
    @LocalServerPort int port;
    @Autowired ObjectMapper json;
    @Autowired JwtService jwt;
    @Autowired JdbcTemplate db;
    @Autowired PasswordEncoder passwords;

    @Test void memberAndStoreCompleteThePrivateRequestWithoutExposingADraftSlot() throws Exception {
        var course = courses.selectById(courseId);
        course.setType("PRIVATE");
        courses.updateById(course);
        String member = token(userId, "MP_USER");
        String otherMember = token(newUser(), "MP_USER");
        String admin = adminToken();
        long before = schedules.selectCount(null);

        var preferences = List.of(Map.of("date", StudioTime.today().plusDays(1).toString(), "period", "AFTERNOON"));
        var submission = Map.of("coachId", coachId, "preferences", preferences, "goal", "核心训练");
        long id = ok("POST", MEMBER, member, submission).path("id").asLong();
        assertTrue(id > 0);
        assertEquals(id, ok("POST", MEMBER, member, submission).path("id").asLong());
        assertEquals("PENDING", ok("GET", ADMIN, admin, null).path("list").get(0).path("state").asText());
        assertEquals(0, ok("GET", MEMBER, otherMember, null).path("list").size());
        assertNotEquals(0, call("GET", ADMIN, otherMember, null).path("code").asInt());

        ok("POST", ADMIN + "/" + id + "/offer", admin, offer("14:00", "15:00", 0));
        assertEquals(before, schedules.selectCount(null));
        assertEquals(0, bookingMapper.selectCount(null));
        var request = ok("GET", MEMBER, member, null).path("list").get(0);
        assertEquals("OFFERED", request.path("state").asText());
        assertTrue(request.path("canConfirm").asBoolean());
        assertEquals(1, request.path("version").asInt());
        assertNotEquals(0, call("POST", MEMBER + "/" + id + "/confirm", otherMember, Map.of("version", 1)).path("code").asInt());

        ok("POST", ADMIN + "/" + id + "/offer", admin, offer("15:00", "16:00", 1));
        assertNotEquals(0, call("POST", MEMBER + "/" + id + "/confirm", member, Map.of("version", 1)).path("code").asInt());
        assertEquals(before, schedules.selectCount(null));
        String confirm = MEMBER + "/" + id + "/confirm";
        long booking = ok("POST", confirm, member, Map.of("version", 2)).path("bookingId").asLong();
        assertEquals(booking, ok("POST", confirm, member, Map.of("version", 2)).path("bookingId").asLong());
        assertEquals(before + 1, schedules.selectCount(null));
        assertEquals(1, bookingMapper.selectCount(null));
        assertEquals(userId, bookingMapper.selectById(booking).getUserId());
        assertEquals("BOOKED", ok("GET", MEMBER, member, null).path("list").get(0).path("state").asText());
    }

    @Test void conflictingTimeAndUnavailablePackageLeaveTheRequestUnconfirmed() throws Exception {
        var course = courses.selectById(courseId);
        course.setType("PRIVATE");
        courses.updateById(course);
        String member = token(userId, "MP_USER");
        String admin = adminToken();
        long id = ok("POST", MEMBER, member, Map.of("preferences", List.of(
                Map.of("date", StudioTime.today().plusDays(1).toString(), "period", "MORNING")))).path("id").asLong();

        assertNotEquals(0, call("POST", ADMIN + "/" + id + "/offer", admin, offer("10:00", "11:00", 0)).path("code").asInt());
        ok("POST", ADMIN + "/" + id + "/offer", admin, offer("14:00", "15:00", 0));
        long before = schedules.selectCount(null);
        config.set("booking.paymentMode", "PACKAGE");
        assertNotEquals(0, call("POST", MEMBER + "/" + id + "/confirm", member, Map.of("version", 1)).path("code").asInt());
        assertEquals(before, schedules.selectCount(null));
        assertEquals(0, bookingMapper.selectCount(null));
        assertEquals("OFFERED", ok("GET", MEMBER, member, null).path("list").get(0).path("state").asText());
        ok("POST", MEMBER + "/" + id + "/withdraw", member, null);
        assertEquals("WITHDRAWN", ok("GET", MEMBER, member, null).path("list").get(0).path("state").asText());
    }

    private Map<String, Object> offer(String start, String end, int version) {
        return Map.of("courseId", courseId, "coachId", coachId, "classroomId", roomId,
                "courseDate", StudioTime.today().plusDays(1).toString(), "startTime", start, "endTime", end, "version", version);
    }

    private String adminToken() {
        db.update("INSERT INTO sys_role(code,name,status) VALUES('ADMIN','管理员','ACTIVE')");
        db.update("INSERT INTO sys_user(username,password,name,status) VALUES('private_request_admin',?,'门店管理员','ACTIVE')",
                passwords.encode(java.util.UUID.randomUUID().toString()));
        long id = db.queryForObject("SELECT id FROM sys_user WHERE username='private_request_admin'", Long.class);
        db.update("INSERT INTO sys_user_role(user_id,role_id) SELECT ?,id FROM sys_role WHERE code='ADMIN'", id);
        return token(id, "ADMIN");
    }

    private String token(long userId, String type) {
        String token = jwt.createToken(userId, type);
        redis.opsForValue().set(RedisKeys.loginToken(token), Long.toString(userId));
        return token;
    }

    private JsonNode ok(String method, String path, String token, Object input) throws Exception {
        var result = call(method, path, token, input);
        assertEquals(0, result.path("code").asInt(), result::toString);
        return result.path("data");
    }

    private JsonNode call(String method, String path, String token, Object input) throws Exception {
        var request = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + path))
                .header("Authorization", "Bearer " + token).header("Content-Type", "application/json")
                .method(method, input == null ? HttpRequest.BodyPublishers.noBody() :
                        HttpRequest.BodyPublishers.ofString(json.writeValueAsString(input)));
        var result = client.send(request.build(), HttpResponse.BodyHandlers.ofString());
        assertEquals(200, result.statusCode());
        return json.readTree(result.body());
    }
}
