package com.yoyi.pilates.common.config;

import com.baomidou.mybatisplus.annotation.DbType;
import com.baomidou.mybatisplus.core.toolkit.PluginUtils;
import com.baomidou.mybatisplus.extension.plugins.inner.InnerInterceptor;
import java.sql.Connection;
import org.apache.ibatis.executor.statement.StatementHandler;
import org.apache.ibatis.mapping.DatabaseIdProvider;
import com.baomidou.mybatisplus.extension.plugins.MybatisPlusInterceptor;
import com.baomidou.mybatisplus.extension.plugins.inner.OptimisticLockerInnerInterceptor;
import com.baomidou.mybatisplus.extension.plugins.inner.PaginationInnerInterceptor;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

/**
 * MyBatis-Plus: 分页 + 乐观锁(@Version) 拦截器.
 */
@Configuration
public class MybatisPlusConfig {

    @Bean
    public DatabaseIdProvider databaseIdProvider(RuntimeBackend backend) {
        return dataSource -> backend.postgres() ? "postgresql" : "mysql";
    }

    @Bean
    public MybatisPlusInterceptor mybatisPlusInterceptor(RuntimeBackend backend) {
        MybatisPlusInterceptor interceptor = new MybatisPlusInterceptor();
        if (backend.postgres()) {
            // Translate reserved table/column identifiers before JDBC binds any user values.
            interceptor.addInnerInterceptor(new InnerInterceptor() {
                @Override public void beforePrepare(StatementHandler handler, Connection connection, Integer timeout) {
                    var bound = PluginUtils.mpBoundSql(handler.getBoundSql());
                    bound.sql(backend.identifiers(bound.sql()));
                }
            });
        }
        interceptor.addInnerInterceptor(new PaginationInnerInterceptor(backend.postgres() ? DbType.POSTGRE_SQL : DbType.MYSQL));
        interceptor.addInnerInterceptor(new OptimisticLockerInnerInterceptor());
        return interceptor;
    }
}
