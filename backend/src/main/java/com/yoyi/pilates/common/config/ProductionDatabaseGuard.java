package com.yoyi.pilates.common.config;
import lombok.RequiredArgsConstructor;import org.springframework.beans.factory.SmartInitializingSingleton;
import org.springframework.context.annotation.Profile;import org.springframework.stereotype.Component;import org.springframework.jdbc.core.JdbcTemplate;
import java.util.*;
import com.yoyi.pilates.ledger.StudioLedgerAccess;
import com.yoyi.pilates.infra.tools.DatabaseTool;
@Component @Profile({"prod","staging"}) @RequiredArgsConstructor
public class ProductionDatabaseGuard implements SmartInitializingSingleton {
 private static final String PRIVATE_LESSON_MIGRATION = "V005__private_lesson_request.sql";
 private static final String PRIVATE_LESSON_MIGRATION_SHA256 = "f7fc5a222976e58caa092f71bc133c5d12bf73a10d17664491f50f4f017f6afe";
 public static final String RUNTIME_MIGRATION = "V006__mysql_runtime.sql";
 public static final String RUNTIME_SHA256 = "b0582fcf9d9052323e46cd977290da50ec99878cef72d71b4d002dcf81bf8818";
 private final JdbcTemplate jdbc;
 private final org.springframework.core.env.Environment environment;
 @Override public void afterSingletonsInstantiated(){
  String check = "database identity";
  try {
   if(RuntimeBackend.postgres(environment)) {
    check = "PostgreSQL personal schema, role and booking rule";
    verifyPostgres();
    return;
   }
   if(CloudrunPrivateMysqlPolicy.enabled(environment))CloudrunPrivateMysqlPolicy.verifyTarget(jdbc.queryForObject("SELECT DATABASE()",String.class),jdbc.queryForObject("SELECT @@server_uuid",String.class),jdbc.queryForObject("SELECT VERSION()",String.class));
   check = "migration history";
   var history=jdbc.queryForList("SELECT version,state,checksum,applied_steps,total_steps FROM schema_history ORDER BY version");
   var names=history.stream().map(r->r.get("version").toString()).toList();
   var base=List.of("V001__structure.sql","V002__base.sql","V003__delivery.sql");
   var upgraded=new ArrayList<>(base);upgraded.add(StudioLedgerAccess.MIGRATION);
   var withPrivateLesson = new ArrayList<>(upgraded);
   withPrivateLesson.add(PRIVATE_LESSON_MIGRATION);
   var withRuntime = new ArrayList<>(withPrivateLesson);
   withRuntime.add(RUNTIME_MIGRATION);
   boolean runtimeMigrated = names.equals(withRuntime);
   boolean privateLessonMigrated = names.equals(withPrivateLesson) || runtimeMigrated;
   boolean ledgerMigrated = names.equals(upgraded) || privateLessonMigrated;
   if((!names.equals(base)&&!ledgerMigrated)
       || history.stream().anyMatch(r->!Set.of("DONE","BASELINED").contains(r.get("state").toString()))
       || (ledgerMigrated && !completeLedgerMigration(history.get(3)))
       || (privateLessonMigrated && !completeMigration(history.get(4), PRIVATE_LESSON_MIGRATION_SHA256, 1))
       || (runtimeMigrated && !completeMigration(history.get(5), RUNTIME_SHA256, 3))
       || (environment.getProperty(StudioLedgerAccess.ENABLED_PROPERTY,Boolean.class,false)&&!ledgerMigrated)) {
    throw new IllegalStateException("schema version");
   }
   Map<String,Set<String>> runtimeGrants = new HashMap<>();
   if(RuntimeBackend.sqlState(environment)) {
    check = "mysql runtime V006";
    if(!runtimeMigrated) throw new IllegalStateException("missing runtime migration");
    check = "mysql runtime tables";
    verifyRuntimeTables();
    String database = jdbc.queryForObject("SELECT DATABASE()", String.class);
    for (String table : List.of("runtime_state","runtime_mutex")) {
     runtimeGrants.put(database + "." + table, new HashSet<>(DatabaseTool.runtimePrivileges(table)));
    }
    verifyTaskRows();
   }
   check = "runtime grants";
   for(var row:jdbc.queryForList("SHOW GRANTS")){
    String grant=row.values().iterator().next().toString();var matcher=java.util.regex.Pattern.compile("^GRANT (.+?) ON (.+?) TO ",java.util.regex.Pattern.CASE_INSENSITIVE).matcher(grant);
    if(!matcher.find())throw new IllegalStateException("inherited account grant requires review");
    for(String privilege:matcher.group(1).split(","))if(!Set.of("USAGE","SELECT","INSERT","UPDATE","DELETE").contains(privilege.trim().toUpperCase(Locale.ROOT)))throw new IllegalStateException("runtime account has excessive grants");
    if(grant.toUpperCase(Locale.ROOT).contains("WITH GRANT OPTION"))throw new IllegalStateException("grant option");
    String scope = matcher.group(2).replace("`", "");
    if (runtimeGrants.containsKey(scope)) {
     for (String privilege : matcher.group(1).split(",")) {
      runtimeGrants.get(scope).remove(privilege.trim().toUpperCase(Locale.ROOT));
     }
    }
   }
   if(runtimeGrants.values().stream().anyMatch(required -> !required.isEmpty()))
    throw new IllegalStateException("missing runtime grants");
   check = "session timezone";
   if(!"+08:00".equals(jdbc.queryForObject("SELECT @@session.time_zone",String.class)))throw new IllegalStateException("session timezone");
   check = "strict SQL mode";
   Set<String> sqlMode=new HashSet<>(Arrays.asList(jdbc.queryForObject("SELECT @@session.sql_mode",String.class).split(",")));
   if(!sqlMode.contains("STRICT_TRANS_TABLES")&&!sqlMode.contains("STRICT_ALL_TABLES"))throw new IllegalStateException("strict SQL mode required");
   check = "account schema";
   if(jdbc.queryForObject("SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='sys_user' AND column_name='auth_version'",Integer.class)!=1)throw new IllegalStateException("account schema");
   check = "FREE booking rule";
   if(!"FREE".equals(jdbc.queryForObject("SELECT config_value FROM system_config WHERE config_key='booking.paymentMode' AND deleted=0",String.class)))throw new IllegalStateException("FREE launch requires matching database rule");
  } catch(Exception error){throw new IllegalStateException("Production database readiness rejected: " + check + "; values withheld.");}
 }
 private void verifyTaskRows() {
    if(jdbc.queryForObject("SELECT COUNT(*) FROM runtime_mutex WHERE lock_name IN ('pilates:task:closeTimeoutOrders','pilates:task:finishPassedSchedules','pilates:task:courseRemind','pilates:task:expireReminds','pilates:task:expireEntities')",Integer.class)!=5)
        throw new IllegalStateException("missing scheduler mutex");
 }
 private void verifyPostgres() {
  Boolean valid = jdbc.queryForObject("""
    SELECT current_schema()='pilates' AND current_setting('TimeZone')='Asia/Shanghai'
      AND current_setting('transaction_isolation')='read committed'
      AND NOT (rolsuper OR rolcreatedb OR rolcreaterole OR rolbypassrls)
      AND NOT has_schema_privilege(current_user,'pilates','CREATE')
      AND NOT has_table_privilege(current_user,'pilates.schema_history','INSERT,UPDATE,DELETE')
      AND NOT has_table_privilege(current_user,'pilates.studio_wallet_entry','UPDATE,DELETE')
      AND NOT has_table_privilege(current_user,'pilates.studio_admin_audit','UPDATE,DELETE')
      AND (SELECT count(*) FROM pilates.schema_history)=1
      AND EXISTS (SELECT 1 FROM pilates.schema_history WHERE version='P001__personal.sql' AND state='DONE')
      AND (SELECT count(*) FROM information_schema.tables WHERE table_schema='pilates' AND table_type='BASE TABLE')=73
      AND (SELECT config_value FROM pilates.system_config WHERE config_key='booking.paymentMode' AND deleted=0)='FREE'
    FROM pg_catalog.pg_roles WHERE rolname=current_user
    """, Boolean.class);
  if (!Boolean.TRUE.equals(valid)) throw new IllegalStateException("PostgreSQL schema or role");
  for(String table : List.of("runtime_state","runtime_mutex")) {
   for(String privilege : DatabaseTool.runtimePrivileges(table)) {
    if (!Boolean.TRUE.equals(jdbc.queryForObject("SELECT has_table_privilege(current_user,?,?)",
            Boolean.class, "pilates." + table, privilege))) throw new IllegalStateException("runtime grants");
   }
  }
  verifyTaskRows();
 }
 private void verifyRuntimeTables() {
  // Verify transactional primary keys without probing with a write.
  Integer count = jdbc.queryForObject("""
    SELECT COUNT(*) FROM information_schema.columns c
    JOIN information_schema.tables t ON t.table_schema=c.table_schema AND t.table_name=c.table_name
    WHERE c.table_schema=DATABASE() AND t.engine='InnoDB'
      AND ((c.table_name='runtime_state' AND c.column_name IN ('key_hash','state_value','expires_at'))
        OR (c.table_name='runtime_mutex' AND c.column_name='lock_name'))
      AND (c.column_name NOT IN ('key_hash','lock_name') OR c.column_key='PRI')
    """, Integer.class);
  if(count==null || count!=4) throw new IllegalStateException("runtime tables or grants");
 }
 private boolean completeLedgerMigration(Map<String,Object> row) {
  return completeMigration(row, StudioLedgerAccess.MIGRATION_SHA256, StudioLedgerAccess.MIGRATION_STEPS)
      && jdbc.queryForObject("SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='user' AND column_name='openid' AND is_nullable='YES'",Integer.class)==1;
 }

 private boolean completeMigration(Map<String,Object> row, String checksum, int steps) {
  return "DONE".equals(row.get("state"))
      && checksum.equals(row.get("checksum"))
      && ((Number)row.get("applied_steps")).intValue()==steps
      && ((Number)row.get("total_steps")).intValue()==steps;
 }
}
