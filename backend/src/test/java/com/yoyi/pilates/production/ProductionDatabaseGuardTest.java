package com.yoyi.pilates.production;

import com.yoyi.pilates.common.config.ProductionDatabaseGuard;
import com.yoyi.pilates.ledger.StudioLedgerAccess;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.env.MockEnvironment;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class ProductionDatabaseGuardTest {
    private static final String HISTORY = "SELECT version,state,checksum,applied_steps,total_steps FROM schema_history ORDER BY version";
    private static final String V005 = "V005__private_lesson_request.sql";
    private static final String V005_SHA = "f7fc5a222976e58caa092f71bc133c5d12bf73a10d17664491f50f4f017f6afe";
    private final JdbcTemplate jdbc = mock(JdbcTemplate.class);
    private final ProductionDatabaseGuard guard = new ProductionDatabaseGuard(jdbc, new MockEnvironment());

    @Test
    void acceptsCompletedV005AndEarlierSupportedVersions() {
        when(jdbc.queryForList("SHOW GRANTS")).thenReturn(List.of(Map.of("grant",
                "GRANT SELECT, INSERT, UPDATE ON `uni_pilates_test`.`private_lesson_request` TO 'runtime'@'%'")));
        when(jdbc.queryForObject("SELECT @@session.time_zone", String.class)).thenReturn("+08:00");
        when(jdbc.queryForObject("SELECT @@session.sql_mode", String.class)).thenReturn("STRICT_TRANS_TABLES");
        when(jdbc.queryForObject("SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='user' AND column_name='openid' AND is_nullable='YES'", Integer.class)).thenReturn(1);
        when(jdbc.queryForObject("SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='sys_user' AND column_name='auth_version'", Integer.class)).thenReturn(1);
        when(jdbc.queryForObject("SELECT config_value FROM system_config WHERE config_key='booking.paymentMode' AND deleted=0", String.class)).thenReturn("FREE");

        var history = historyThroughV004();
        when(jdbc.queryForList(HISTORY)).thenReturn(List.copyOf(history.subList(0, 3)));
        assertDoesNotThrow(guard::afterSingletonsInstantiated);
        when(jdbc.queryForList(HISTORY)).thenReturn(List.copyOf(history));
        assertDoesNotThrow(guard::afterSingletonsInstantiated);
        history.add(migration(V005, "DONE", V005_SHA, 1, 1));
        when(jdbc.queryForList(HISTORY)).thenReturn(history);
        assertDoesNotThrow(guard::afterSingletonsInstantiated);
    }

    @Test
    void rejectsDirtyIncompleteOrChangedV005AndUnknownMigrations() {
        for (var invalid : List.of(
                migration(V005, "DIRTY", V005_SHA, 0, 1),
                migration(V005, "DONE", V005_SHA, 0, 1),
                migration(V005, "DONE", "different", 1, 1),
                migration("V006__unknown.sql", "DONE", V005_SHA, 1, 1))) {
            var history = historyThroughV004();
            history.add(invalid);
            when(jdbc.queryForList(HISTORY)).thenReturn(history);
            when(jdbc.queryForObject("SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='user' AND column_name='openid' AND is_nullable='YES'", Integer.class)).thenReturn(1);
            var error = assertThrows(IllegalStateException.class, guard::afterSingletonsInstantiated);
            assertEquals("Production database readiness rejected: migration history; values withheld.", error.getMessage());
        }
    }

    @Test void mysqlOnlyRequiresVerifiedV006AndRejectsPartialMigration() {
        var mysql = new ProductionDatabaseGuard(jdbc, new MockEnvironment().withProperty("yoyi.state.backend","mysql"));
        var history = historyThroughV004();
        history.add(migration(V005, "DONE", V005_SHA, 1, 1));
        when(jdbc.queryForObject("SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='user' AND column_name='openid' AND is_nullable='YES'", Integer.class)).thenReturn(1);
        when(jdbc.queryForList(HISTORY)).thenReturn(history);
        assertEquals("Production database readiness rejected: mysql runtime V006; values withheld.",
                assertThrows(IllegalStateException.class, mysql::afterSingletonsInstantiated).getMessage());
        String version = ProductionDatabaseGuard.RUNTIME_MIGRATION;
        String checksum = ProductionDatabaseGuard.RUNTIME_SHA256;
        for (var invalid : List.of(migration(version, "DIRTY", checksum, 2, 3),
                migration(version, "DONE", checksum, 2, 3), migration(version, "DONE", "changed", 3, 3))) {
            history.add(invalid);
            for (var profile : List.of(mysql, guard)) {
                assertEquals("Production database readiness rejected: migration history; values withheld.",
                        assertThrows(IllegalStateException.class, profile::afterSingletonsInstantiated).getMessage());
            }
            history.remove(invalid);
        }
    }

    private static List<Map<String, Object>> historyThroughV004() {
        return new ArrayList<>(List.of(
                migration("V001__structure.sql", "BASELINED", "", 55, 55),
                migration("V002__base.sql", "BASELINED", "", 24, 24),
                migration("V003__delivery.sql", "DONE", "", 5, 5),
                migration(StudioLedgerAccess.MIGRATION, "DONE", StudioLedgerAccess.MIGRATION_SHA256,
                        StudioLedgerAccess.MIGRATION_STEPS, StudioLedgerAccess.MIGRATION_STEPS)));
    }

    private static Map<String, Object> migration(String version, String state, String checksum, int applied, int total) {
        return Map.of("version", version, "state", state, "checksum", checksum,
                "applied_steps", applied, "total_steps", total);
    }
}
