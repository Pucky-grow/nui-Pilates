package com.yoyi.pilates.booking.interfaces;

import com.yoyi.pilates.booking.application.PrivateLessonRequests;
import com.yoyi.pilates.common.result.Result;
import com.yoyi.pilates.system.security.RequiresPerm;
import com.yoyi.pilates.system.security.SecurityUtils;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.*;

import java.util.Map;

@RestController
@RequiredArgsConstructor
public class PrivateLessonRequestController {
    private final PrivateLessonRequests requests;
    public record Confirmation(int version) {}

    @GetMapping("/api/my/private-lesson-requests")
    public Result<PrivateLessonRequests.Page> mine(@RequestParam(defaultValue = "1") int page) {
        return Result.ok(requests.member(SecurityUtils.requireMemberId(), page));
    }

    @PostMapping("/api/my/private-lesson-requests")
    public Result<Map<String, Long>> submit(@Valid @RequestBody PrivateLessonRequests.Submission input) {
        return Result.ok(Map.of("id", requests.submit(SecurityUtils.requireMemberId(), input)));
    }

    @PostMapping("/api/my/private-lesson-requests/{id}/confirm")
    public Result<Map<String, Long>> confirm(@PathVariable long id, @RequestBody Confirmation input) {
        return Result.ok(Map.of("bookingId", requests.confirm(SecurityUtils.requireMemberId(), id, input.version())));
    }

    @PostMapping("/api/my/private-lesson-requests/{id}/withdraw")
    public Result<Void> withdraw(@PathVariable long id) {
        requests.withdraw(SecurityUtils.requireMemberId(), id);
        return Result.ok();
    }

    @GetMapping("/api/admin/private-lesson-requests")
    @RequiresPerm("schedule:create")
    public Result<PrivateLessonRequests.Page> admin(@RequestParam(defaultValue = "1") int page,
                                                    @RequestParam(defaultValue = "false") boolean closed) {
        return Result.ok(requests.admin(page, closed));
    }

    @PostMapping("/api/admin/private-lesson-requests/{id}/offer")
    @RequiresPerm("schedule:create")
    public Result<Void> offer(@PathVariable long id, @Valid @RequestBody PrivateLessonRequests.Offer input) {
        requests.offer(id, input);
        return Result.ok();
    }

    @PostMapping("/api/admin/private-lesson-requests/{id}/decline")
    @RequiresPerm("schedule:create")
    public Result<Void> decline(@PathVariable long id, @Valid @RequestBody PrivateLessonRequests.Decision input) {
        requests.decline(id, input);
        return Result.ok();
    }
}
