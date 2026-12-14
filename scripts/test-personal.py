#!/usr/bin/env python3
"""Test the Redis-free backend with a disposable local PostgreSQL or MySQL 8.
Never consumes an application URL, credentials, existing data directory or Redis instance.
"""
import argparse
import json
import os
from pathlib import Path
import secrets
import shutil
import socket
import subprocess
import tempfile
import time
import urllib.request

ROOT = Path(__file__).resolve().parents[1]
BUILD = ROOT / 'backend/target-personal'
JAR = BUILD / 'pilates-server.jar'
HOST = '127.0.0.1'
DB = 'personal_fixture'


def free_port():
    with socket.socket() as sock:
        sock.bind((HOST, 0))
        return sock.getsockname()[1]


def stop(process):
    if process.poll() is None:
        process.terminate()
        try:
            process.wait(timeout=15)
        except subprocess.TimeoutExpired:
            process.kill()
            process.wait()


def protected(path, contents):
    with path.open('x') as f:
        path.chmod(0o600)
        f.write(contents)
    return str(path)


def initialize_admin(directory, env, url, db_user, password, *options):
    admin_password = secrets.token_hex(20)
    cfg = protected(directory / 'bootstrap.properties',
                    f'url={url}\ndatabase={DB}\nuser={db_user}\npassword={password}\n'
                    'bootstrap.username=fixture_admin\nbootstrap.name=Fixture\n')
    subprocess.run(['java', '-Dloader.main=com.yoyi.pilates.infra.tools.DatabaseTool', '-cp', str(JAR),
                    'org.springframework.boot.loader.launch.PropertiesLauncher', '--config', cfg, *options],
                   input=admin_password + '\n', text=True, cwd=directory, env=env, check=True)
    return admin_password


def exercise_auth(client, port, password):
    def call(method, path, body=None, token=None):
        headers = {'Content-Type': 'application/json'}
        if token:
            headers['Authorization'] = 'Bearer ' + token
        data = json.dumps(body).encode() if body else None
        request = urllib.request.Request(f'http://{HOST}:{port}/api/auth/{path}', data, headers, method=method)
        with client.open(request, timeout=8) as response:
            return json.load(response)
    login = call('POST', 'admin-login', {'username': 'fixture_admin', 'password': password})
    if login['code'] != 0:
        raise SystemExit('Scoped runtime login failed')
    token = login['data']['token']
    if (call('GET', 'me', token=token)['code'] != 0 or call('POST', 'logout', token=token)['code'] != 0
            or call('GET', 'me', token=token)['code'] != 40100):
        raise SystemExit('Scoped runtime session revocation failed')
    print('Scoped account login / session / logout passed', flush=True)


def smoke(directory, env, url, user, password, admin_password):
    port = free_port()
    api = free_port()
    while api == port:
        api = free_port()
    # Bind both connectors to loopback. Disable all external integration and use temporary credentials.
    config = dict(env, SPRING_PROFILES_ACTIVE='staging', DATABASE_URL=url, SPRING_DATASOURCE_USERNAME=user,
                  SPRING_DATASOURCE_PASSWORD=password, JWT_SECRET=secrets.token_hex(48), WX_LOGIN_ENABLED='false',
                  STORAGE_TYPE='local', YOYI_STORAGE_LOCAL_FOR_ISOLATED_TEST='true',
                  PUBLIC_BASE_URL='https://isolated.example.test', STUDIO_LEDGER_ENABLED='true',
                  DELIVERY_WORKERS_ENABLED='false', SCHEDULING_ENABLED='true',
                  SERVER_ADDRESS=HOST, SERVER_PORT=str(api), MANAGEMENT_SERVER_ADDRESS=HOST,
                  MANAGEMENT_SERVER_PORT=str(port))
    with (directory / 'staging.log').open('w+') as log:
        app = subprocess.Popen(['java', '-Duser.timezone=Asia/Shanghai', '-Dpilates.production.artifact=true',
                                '-jar', str(JAR)], env=config, cwd=directory, stdout=log, stderr=subprocess.STDOUT)
        try:
            client = urllib.request.build_opener(urllib.request.ProxyHandler({}))
            for _ in range(180):
                if app.poll() is not None:
                    break
                try:
                    with client.open(f'http://{HOST}:{port}/actuator/health/readiness', timeout=2) as r:
                        if json.load(r)['status'] == 'UP':
                            mode = config.get('YOYI_STATE_BACKEND', 'default Redis')
                            print(f'Staging readiness UP with scoped account ({mode})', flush=True)
                            break
                except OSError:
                    pass
                time.sleep(.5)
            else:
                raise SystemExit('Isolated staging readiness timed out')
            if app.poll() is not None:
                log.seek(0)
                print(''.join(log.readlines()[-55:]))
                raise SystemExit('Isolated staging readiness failed')
            exercise_auth(client, api, admin_password)
        finally:
            stop(app)


def smoke_v005(directory, env, url, runtime, admin_password):
    """Boot the previous schema without any mode override, against an owned Redis."""
    port, password = free_port(), secrets.token_hex(32)
    cfg = protected(directory / 'redis.conf',
                    f'bind {HOST}\nport {port}\nrequirepass {password}\nsave ""\nappendonly no\n')
    redis_env = dict(env, REDIS_HOST=HOST, REDIS_PORT=str(port), REDIS_PASSWORD=password)
    redis_env.pop('YOYI_STATE_BACKEND')
    process = subprocess.Popen(['redis-server', cfg], env=env, cwd=directory)
    try:
        for _ in range(100):
            if process.poll() is not None:
                raise SystemExit('Isolated Redis exited')
            ping = subprocess.run(['redis-cli', '-h', HOST, '-p', str(port), 'PING'], capture_output=True,
                                  text=True, env=dict(env, REDISCLI_AUTH=password))
            if ping.returncode == 0 and ping.stdout.strip() == 'PONG':
                break
            time.sleep(.05)
        else:
            raise SystemExit('Isolated Redis did not start')
        smoke(directory, redis_env, url, 'fixture_app', runtime, admin_password)
    finally:
        stop(process)


def verify_mysql(directory, env, binaries, maven, check_redis):
    server = [str(binaries / 'mysqld'), '--no-defaults', '--datadir=' + str(directory / 'data')]
    version = subprocess.check_output([*server, '--version'], text=True, env=env)
    if 'Ver 8.' not in version:
        raise SystemExit('Choose a MySQL 8 bin directory with --mysql-bin')
    print(version.strip(), flush=True)
    subprocess.run([*server, '--initialize-insecure'], check=True, env=env, cwd=directory)
    port = free_port()
    sock = directory / 'db.sock'
    admin, runtime, migrator = (secrets.token_hex(32) for _ in range(3))
    init = protected(directory / 'startup.sql',
                     f"ALTER USER 'root'@'localhost' IDENTIFIED BY '{admin}';\n")
    client_file = protected(directory / 'client.cnf', f'[client]\npassword={admin}\n')
    client = [str(binaries / 'mysql'), '--defaults-file=' + client_file, '--protocol=SOCKET',
              '--socket=' + str(sock), '--user=root', '--batch', '--skip-column-names']
    process = subprocess.Popen([*server, '--bind-address=' + HOST, f'--port={port}', '--mysqlx=OFF',
                                '--socket=' + str(sock), '--default-time-zone=+08:00',
                                '--innodb-buffer-pool-size=64M', '--init-file=' + init],
                               cwd=directory, env=env)
    try:
        for _ in range(200):
            if process.poll() is not None:
                raise SystemExit('Isolated MySQL exited')
            check = subprocess.run(client, text=True, capture_output=True, env=env,
                                   input='SELECT @@datadir,@@port,@@server_uuid;')
            if check.returncode == 0:
                break
            time.sleep(.1)
        else:
            raise SystemExit('Isolated MySQL did not start')
        path, actual, uuid = check.stdout.strip().split('\t')
        if Path(path).resolve() != directory / 'data' or int(actual) != port:
            raise SystemExit('Wrong fixture instance')
        subprocess.run(client, text=True, env=env, check=True, input=f'CREATE DATABASE {DB} CHARACTER SET utf8mb4;')
        url = (f'jdbc:mysql://{HOST}:{port}/{DB}?connectionTimeZone=Asia/Shanghai'
               '&sslMode=DISABLED&allowPublicKeyRetrieval=true')
        cfg = protected(directory / 'migration.properties',
                        f'url={url}\ndatabase={DB}\nuser=root\npassword={admin}\n'
                        f'runtime.username=fixture_app\nruntime.password={runtime}\nruntime.host={HOST}\n'
                        f'migrator.username=fixture_ddl\nmigrator.password={migrator}\nmigrator.host={HOST}\n')
        migrations = ROOT / 'database/production'
        previous = directory / 'through-v005'
        previous.mkdir()
        for sql in migrations.glob('V00[1-5]__*.sql'):
            shutil.copyfile(sql, previous / sql.name)
        tool = ['java', '-Dloader.main=com.yoyi.pilates.infra.tools.DatabaseTool', '-cp', str(JAR),
                'org.springframework.boot.loader.launch.PropertiesLauncher', '--config', cfg,
                '--expect-server-uuid', uuid]
        subprocess.run([*tool, '--directory', str(previous), '--mode', 'migrate'], cwd=directory, env=env, check=True)
        subprocess.run([*client, DB], text=True, env=env, check=True,
                       input="INSERT INTO `user`(openid,nickname,status) VALUES('fixture-only','before-v006','ACTIVE');")
        admin_password = initialize_admin(directory, env, url, 'root', admin,
                                          '--mode', 'bootstrap', '--expect-server-uuid', uuid)
        if check_redis:
            subprocess.run([*tool, '--mode', 'provision'], cwd=directory, env=env, check=True)
            smoke_v005(directory, env, url, runtime, admin_password)
        for _ in range(2):
            subprocess.run([*tool, '--directory', str(migrations), '--mode', 'migrate'], cwd=directory, env=env, check=True)
        if check_redis:
            subprocess.run([*client, DB], text=True, env=env, check=True, input=(
                f"GRANT SELECT,INSERT,UPDATE,DELETE ON {DB}.runtime_state TO 'fixture_app'@'{HOST}';\n"
                f"GRANT SELECT,INSERT,UPDATE ON {DB}.runtime_mutex TO 'fixture_app'@'{HOST}';\n"))
        else:
            subprocess.run([*tool, '--mode', 'provision'], cwd=directory, env=env, check=True)
        marker = subprocess.check_output([*client, DB], text=True, env=env,
                                         input="SELECT nickname FROM `user` WHERE openid='fixture-only';")
        if marker.strip() != 'before-v006':
            raise SystemExit('Pre-upgrade fixture missing')
        smoke(directory, env, url, 'fixture_app', runtime, admin_password)
        tests = dict(env, PILATES_TEST_MYSQL_URL=url, SPRING_DATASOURCE_URL=url,
                     SPRING_DATASOURCE_USERNAME='fixture_ddl', SPRING_DATASOURCE_PASSWORD=migrator)
        run_tests(maven, tests, 'com.mysql.cj.jdbc.Driver')
    finally:
        stop(process)


def run_tests(maven, env, driver):
    subprocess.run([*maven, '-Dspring.profiles.active=junit', '-Dspring.sql.init.mode=never',
                    '-Dspring.datasource.driver-class-name=' + driver, '-Dserver.address=127.0.0.1',
                    '-Dtest=SqlRuntimeTest,MemberHttpBoundaryTest,StudioLedgerHttpTest,ProductionServiceTest,'
                    'Round3HttpTest,!Round3HttpTest#realBrowserViteProxyAndProductionNginx', 'test'],
                   env=env, cwd=ROOT, check=True)


def verify_postgres(directory, env, binaries, maven):
    import psycopg
    from psycopg import sql
    owner, runtime = (secrets.token_hex(32) for _ in range(2))
    data = directory / 'data'
    password_file = protected(directory / 'password', owner + '\n')
    subprocess.run([str(binaries / 'initdb'), '-D', str(data), '-U', 'fixture_owner', '--no-locale',
                    '--encoding=UTF8', '--auth=scram-sha-256', '--pwfile=' + password_file], check=True, env=env)
    port = free_port()
    process = subprocess.Popen([str(binaries / 'postgres'), '-D', str(data), '-h', HOST, '-p', str(port),
                                '-k', str(directory), '-c', 'timezone=Asia/Shanghai', '-c', 'log_statement=none',
                                '-c', 'log_min_error_statement=panic'], cwd=directory, env=env)
    try:
        params = dict(user='fixture_owner', password=owner, host=str(directory), port=port, autocommit=True)
        for _ in range(100):
            if process.poll() is not None:
                raise SystemExit('Isolated PostgreSQL exited')
            try:
                db = psycopg.connect(dbname='postgres', **params)
                break
            except psycopg.OperationalError:
                time.sleep(.1)
        else:
            raise SystemExit('Isolated PostgreSQL did not start')
        with db:
            if Path(db.execute('SHOW data_directory').fetchone()[0]).resolve() != data:
                raise SystemExit('Wrong fixture instance')
            db.execute(sql.SQL('CREATE ROLE pilates_runtime LOGIN PASSWORD {}').format(sql.Literal(runtime)))
            db.execute(sql.SQL('CREATE DATABASE {}').format(sql.Identifier(DB)))
        with psycopg.connect(dbname=DB, **params) as db:
            db.execute((ROOT / 'database/postgresql/P001__personal.sql').read_text())
        url = f'jdbc:postgresql://{HOST}:{port}/{DB}?currentSchema=pilates&sslmode=disable'
        admin_password = initialize_admin(directory, env, url, 'fixture_owner', owner,
                                          '--mode', 'bootstrap-postgresql', '--expect-postgres-host', HOST)
        smoke(directory, env, url, 'pilates_runtime', runtime, admin_password)
        tests = dict(env, PILATES_TEST_POSTGRES_URL=url, SPRING_DATASOURCE_URL=url,
                     SPRING_DATASOURCE_USERNAME='fixture_owner', SPRING_DATASOURCE_PASSWORD=owner)
        run_tests(maven, tests, 'org.postgresql.Driver')
    finally:
        stop(process)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    engines = parser.add_mutually_exclusive_group()
    engines.add_argument('--mysql-bin', type=Path)
    engines.add_argument('--postgres-bin', type=Path)
    parser.add_argument('--check-redis', action='store_true', help='Also boot V005 on temporary MySQL + Redis')
    parser.add_argument('--maven-repo', type=Path)
    parser.add_argument('--online', action='store_true', help='Permit Maven dependency downloads')
    opts = parser.parse_args()
    if opts.check_redis and (opts.postgres_bin or not all(shutil.which(x) for x in ('redis-server', 'redis-cli'))):
        parser.error('--check-redis needs MySQL, redis-server and redis-cli')
    binaries = opts.postgres_bin or opts.mysql_bin or Path(shutil.which('mysqld') or '/missing/mysqld').parent
    names = ('initdb', 'postgres') if opts.postgres_bin else ('mysql', 'mysqld')
    if not all((binaries / name).is_file() for name in names):
        parser.error('Pass --mysql-bin or --postgres-bin with the database binaries')
    env = {k: os.environ[k] for k in ('PATH', 'JAVA_HOME', 'HOME', 'LANG', 'LC_ALL', 'TMPDIR') if k in os.environ}
    if 'JAVA_HOME' not in env:
        settings = subprocess.run(['java', '-XshowSettings:properties', '-version'], env=env, capture_output=True, text=True)
        env['JAVA_HOME'] = next(line.split('=', 1)[1].strip() for line in settings.stderr.splitlines() if 'java.home =' in line)
    env['PATH'] = str(Path(env['JAVA_HOME']) / 'bin') + os.pathsep + env['PATH']
    env['YOYI_STATE_BACKEND'] = 'postgresql' if opts.postgres_bin else 'mysql'
    maven = ['mvn', '-B', '-ntp', '-f', str(ROOT / 'backend/pom.xml'), '-Dpilates.build.directory=' + str(BUILD)]
    if not opts.online:
        maven.append('-o')
    if opts.maven_repo:
        maven.append('-Dmaven.repo.local=' + str(opts.maven_repo.resolve()))
    subprocess.run([*maven, '-DskipTests', 'package'], cwd=ROOT, env=env, check=True)
    with tempfile.TemporaryDirectory(prefix='pilates-', dir='/tmp') as tmp:
        directory = Path(tmp).resolve()
        env['MYSQL_TEST_LOGIN_FILE'] = str(directory / 'no-login-file')
        if opts.postgres_bin:
            verify_postgres(directory, env, binaries.resolve(), maven)
        else:
            verify_mysql(directory, env, binaries.resolve(), maven, opts.check_redis)


if __name__ == '__main__':
    main()
