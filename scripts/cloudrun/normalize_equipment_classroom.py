#!/usr/bin/env python3
"""Preview or apply the studio's one-room cleanup through the authenticated admin API."""

import argparse
import json
from pathlib import Path
from urllib.parse import urlsplit
from urllib.request import Request, build_opener

from http_smoke import NoRedirect, protected_properties

ROOMS = '/api/admin/classrooms'
NAME = '器械教室'
TEST_NAMES = {'联调测试教室', '联调教室'}


def room_body(room, **changes):
    result = {key: room[key] for key in ('name', 'type', 'capacity', 'status', 'equipment', 'remark') if key in room}
    return {**result, **changes}


def plan(rooms, capacity=None):
    active = [room for room in rooms if room['status'] == 'ACTIVE']
    legacy = [room for room in active if room['name'] in TEST_NAMES]
    real = [room for room in active if room['name'] not in TEST_NAMES]
    if len(real) > 1:
        raise ValueError('当前有多个启用的业务教室，请先核对，整理未执行。')
    archived_canonical = [room for room in rooms if room['name'] == NAME and room['status'] == 'DISABLED']
    if not real and len(archived_canonical) > 1:
        raise ValueError('有多个停用的器械教室，请先核对，整理未执行。')
    if real:
        room = real[0]
        primary = None if room['name'] == NAME else ('PUT', f"{ROOMS}/{room['id']}", room_body(room, name=NAME))
    elif archived_canonical:
        room = archived_canonical[0]
        primary = ('PUT', f"{ROOMS}/{room['id']}", room_body(room, status='ACTIVE'))
    else:
        legacy_capacities = {room['capacity'] for room in legacy}
        if capacity is None and len(legacy_capacities) == 1:
            capacity, = legacy_capacities
        if capacity is None or not 1 <= capacity <= 2_147_483_647:
            raise ValueError('缺少可沿用的容量，请通过 --capacity 提供器械教室实际容量。')
        primary = ('POST', ROOMS, {'name': NAME, 'type': 'REFORMER', 'capacity': capacity, 'status': 'ACTIVE'})
    retire = [('PUT', f"{ROOMS}/{room['id']}", room_body(room, status='DISABLED')) for room in legacy]
    return primary, retire


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--config', required=True, type=Path, help='受保护的 properties，含 origin、admin.username 和 admin.password')
    parser.add_argument('--capacity', type=int, help='仅新增器械教室时的容量，默认沿用唯一的联调教室容量')
    parser.add_argument('--apply', action='store_true', help='实际写入，省略时仅预览')
    args = parser.parse_args()
    token = None
    stage = '读取配置'
    try:
        config = protected_properties(args.config)
        target = urlsplit(config['origin'])
        if (target.scheme != 'https' or not target.hostname or target.username is not None
                or target.path not in ('', '/') or target.query or target.fragment):
            raise ValueError('origin 必须为服务的 HTTPS 根地址。')
        origin = 'https://' + target.netloc
        opener = build_opener(NoRedirect())

        def api(method, path, body=None):
            headers = {'Content-Type': 'application/json', 'Accept': 'application/json'}
            if token:
                headers['Authorization'] = 'Bearer ' + token
            data = None if body is None else json.dumps(body).encode('utf-8')
            with opener.open(Request(origin + path, data, headers, method=method), timeout=25) as response:
                result = json.load(response)
            if result.get('code') != 0:
                raise RuntimeError(f"接口返回业务码 {result.get('code')}")
            return result.get('data')

        stage = '校验服务'
        if api('GET', '/health').get('service') != 'pilates-server':
            raise ValueError('目标服务校验失败。')
        stage = '管理员登录'
        login = api('POST', '/api/auth/admin-login', {'username': config['admin.username'], 'password': config['admin.password']})
        token = login['token']
        if 'ADMIN' not in login.get('roles', []):
            raise ValueError('整理需要管理员账号。')
        stage = '预览教室整理'
        primary, retire = plan(api('GET', ROOMS), args.capacity)
        print(json.dumps({'apply': args.apply, 'primary': None if primary is None else
                          {'method': primary[0], 'path': primary[1], 'name': NAME, 'capacity': primary[2]['capacity']},
                          'archive': [action[1] for action in retire]}, ensure_ascii=False))
        if not args.apply:
            return 0

        stage = '建立器械教室'
        if primary:
            api(*primary)
        for action in retire:
            stage = '停用联调教室 ' + action[1].rsplit('/', 1)[-1]
            api(*action)
        stage = '复查启用教室'
        names = [room['name'] for room in api('GET', ROOMS) if room['status'] == 'ACTIVE']
        if names != [NAME]:
            raise RuntimeError('启用教室仍需核对。')
        print('已核实，排课可选教室只有「器械教室」。')
        return 0
    except (OSError, ValueError, KeyError, RuntimeError) as error:
        detail = str(error) if type(error) in (RuntimeError, ValueError) else type(error).__name__
        print(f'{stage}失败，{detail}')
        return 1
    finally:
        if token:
            try:
                api('POST', '/api/auth/logout', {})
            except (OSError, ValueError, RuntimeError):
                pass


if __name__ == '__main__':
    raise SystemExit(main())
