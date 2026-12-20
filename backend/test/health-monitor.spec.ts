import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { createTestApp, TestApp } from './utils/test-app';
import { seed } from './utils/seed';
import { HealthService } from '../src/modules/health/health.service';
import { MqttService } from '../src/modules/mqtt/mqtt.service';

/** 검토 2026-12 2순위 — 서버가 죽으면 바깥에서 알 수 있게(데드맨 핑) + 상태 점검 확장 */
describe('서버 상태 점검·외부 감시 핑', () => {
  let t: TestApp;
  let svc: HealthService;
  const fetchMock = jest.fn();

  beforeAll(async () => {
    t = await createTestApp();
    await seed(t.ds);
    svc = t.app.get(HealthService);
    (global as any).fetch = fetchMock;
  });
  afterAll(async () => { await t?.app.close(); delete process.env.HEALTHCHECK_PING_URL; });
  beforeEach(() => { fetchMock.mockReset().mockResolvedValue({ ok: true, status: 200 }); });
  afterEach(() => jest.restoreAllMocks());

  it('백업 실패 파일·오래된 백업은 경고(degraded), 최근 백업은 정상', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bk-'));
    expect(svc.checkBackup(dir).status).toBe('degraded'); // 백업 파일 없음
    const f = path.join(dir, 'smartfarm-20261220.dump');
    fs.writeFileSync(f, 'x');
    expect(svc.checkBackup(dir).status).toBe('ok');
    const old = (Date.now() - 48 * 3_600_000) / 1000;
    fs.utimesSync(f, old, old);
    expect(svc.checkBackup(dir)).toMatchObject({ status: 'degraded' });
    fs.writeFileSync(path.join(dir, 'backup.fail'), '2026-12-20 03:10 pg_dump 실패');
    expect(svc.checkBackup(dir).detail).toContain('pg_dump 실패');
    expect(svc.checkBackup('/nonexistent-dir').status).toBe('unknown');
  });

  it('구역에 배정된 게이트웨이가 15분 넘게 조용하면 경고', async () => {
    const r = await svc.collect();
    expect(r.checks.database.status).toBe('ok');
    expect(r.checks.gateways.status).toBe('degraded'); // seed 게이트웨이는 last_seen 없음
    expect(String(r.checks.gateways.detail)).toContain('게이트웨이');
  });

  it('주소가 없으면 핑하지 않는다', async () => {
    delete process.env.HEALTHCHECK_PING_URL;
    await svc.ping();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('정상·경고면 기본 주소로, MQTT 가 끊기면 /fail 로 핑한다', async () => {
    process.env.HEALTHCHECK_PING_URL = 'https://hc-ping.example/abc';
    jest.spyOn(t.app.get(MqttService), 'isConnected').mockReturnValue(true);
    await svc.ping();
    expect(fetchMock.mock.calls[0][0]).toBe('https://hc-ping.example/abc');

    jest.spyOn(t.app.get(MqttService), 'isConnected').mockReturnValue(false);
    await svc.ping();
    expect(fetchMock.mock.calls[1][0]).toBe('https://hc-ping.example/abc/fail');
    expect(String(fetchMock.mock.calls[1][1].body)).toContain('mqtt: error');
  });

  it('핑 전송이 실패해도 예외를 던지지 않는다', async () => {
    process.env.HEALTHCHECK_PING_URL = 'https://hc-ping.example/abc';
    fetchMock.mockRejectedValue(new Error('network down'));
    await expect(svc.ping()).resolves.toBeUndefined();
  });
});
