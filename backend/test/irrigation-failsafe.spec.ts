import { createTestApp, TestApp } from './utils/test-app';
import { seed, USERS, id } from './utils/seed';
import { IrrigationSchedulerService, attachMaxOn } from '../src/modules/automation/irrigation-scheduler.service';
import { DevicesService } from '../src/modules/devices/devices.service';
import { MqttService } from '../src/modules/mqtt/mqtt.service';

/** 검토 2026-12 1순위 — 관수가 서버 장애로 켜진 채 남지 않게 (Pi 자동 끄기 시간 + 수동 켜기 상한) */
describe('관수 안전장치', () => {
  let t: TestApp;
  let devices: DevicesService;
  const IRR = id(1, 70);

  beforeAll(async () => {
    t = await createTestApp();
    await seed(t.ds);
    devices = t.app.get(DevicesService);
    await t.ds.query(
      `insert into devices (id, user_id, gateway_id, friendly_name, name, category, device_type, equipment_type, online, created_at, updated_at)
       values ($1,$2,$3,'F1-관수','F1-관수','actuator','actuator','irrigation',true,now(),now())`,
      [IRR, USERS.f1.id, id(1, 30)]);
  });
  afterAll(async () => { await t?.app.close(); });
  afterEach(() => jest.restoreAllMocks());

  it('예약 관수의 켜기마다 짝이 되는 끄기까지 + 2분을 최대 유지 시간으로 붙인다', () => {
    const sched: any = t.app.get(IrrigationSchedulerService);
    const timeline = sched.buildTimeline({
      zones: [
        { zone: 1, name: '1구역', enabled: true, duration: 10, waitTime: 1 },
        { zone: 2, name: '2구역', enabled: true, duration: 20, waitTime: 0 },
      ],
      mixer: { enabled: true },
      fertilizer: { enabled: true, duration: 3, preStopWait: 2 },
    }, { zone_1: 'switch_2', zone_2: 'switch_3', mixer: 'switch_usb1', fertilizer_motor: 'switch_usb2' });
    const on = (label: string) => timeline.find((a: any) => a.value && a.label.startsWith(label));
    expect(on('1구역').maxOnMs).toBe((10 + 2) * 60_000);
    expect(on('2구역').maxOnMs).toBe((20 + 2) * 60_000);
    expect(on('액비모터 ON (1구역').maxOnMs).toBe((3 + 2) * 60_000);
    expect(timeline.filter((a: any) => !a.value).every((a: any) => a.maxOnMs === undefined)).toBe(true);
  });

  it('짝이 되는 끄기가 없으면 최대 시간을 붙이지 않는다(잘못된 시간으로 자르지 않게)', () => {
    const r = attachMaxOn([{ time: 0, type: 'zone_on', switchCode: 's', value: true, label: 'x' }]);
    expect(r[0].maxOnMs).toBeUndefined();
  });

  it('온보드 관수 켜기는 gpio-agent 에 자동 끄기 시간을 함께 보낸다', async () => {
    const spy = jest.spyOn(devices as any, 'publishOnboardRelay').mockResolvedValue(undefined);
    await devices.publishDeviceSwitch({ source: 'onboard' } as any, { gatewayId: 'f1-gw', id: 'g' } as any, 'relay_zone_1', true, 720_000);
    expect(spy).toHaveBeenCalledWith('f1-gw', 'g', 'relay_zone_1', true, 720_000);
  });

  it('사람이 켠 관수 구역은 60분 뒤 꺼지도록 표시하고, 손으로 끄면 표시를 지운다', async () => {
    jest.spyOn(t.app.get(MqttService), 'controlDevice').mockResolvedValue(undefined as any);
    await devices.controlDevice(IRR, USERS.f1.id, [{ code: 'switch_2', value: true }]);
    let s = (await t.ds.query(`select device_settings from devices where id = $1`, [IRR]))[0].device_settings;
    const ov = s.channelOverrides?.zone_1;
    expect(ov?.autoCap).toBe(true);
    const mins = (new Date(ov.until).getTime() - Date.now()) / 60_000;
    expect(mins).toBeGreaterThan(58);
    expect(mins).toBeLessThanOrEqual(60);

    // 예약 관수는 상한 표시를 "수동 타이머"로 보지 않는다 → 구역을 건너뛰지 않음
    const sched: any = t.app.get(IrrigationSchedulerService);
    expect(sched.heldChannelKeys({ deviceSettings: s }).has('zone_1')).toBe(false);

    await devices.controlDevice(IRR, USERS.f1.id, [{ code: 'switch_2', value: false }]);
    s = (await t.ds.query(`select device_settings from devices where id = $1`, [IRR]))[0].device_settings;
    expect(s.channelOverrides?.zone_1).toBeUndefined();
  });

  it('자동제어·타이머 만료가 끄는 명령에는 상한 표시를 만들지 않는다', async () => {
    jest.spyOn(t.app.get(MqttService), 'controlDevice').mockResolvedValue(undefined as any);
    await devices.controlDevice(IRR, USERS.f1.id, [{ code: 'switch_3', value: true }], 'admin', 'automation');
    const s = (await t.ds.query(`select device_settings from devices where id = $1`, [IRR]))[0].device_settings;
    expect(s.channelOverrides?.zone_2).toBeUndefined();
  });
});
