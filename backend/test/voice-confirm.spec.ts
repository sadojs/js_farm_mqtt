import { createTestApp, TestApp } from './utils/test-app';
import { seed, USERS, id } from './utils/seed';
import { VoiceService } from '../src/modules/voice/voice.service';

/** 검토 2026-12 3순위 — 영향이 큰 음성 명령은 "네"를 받은 뒤에만 실행 */
describe('음성 명령 실행 전 확인', () => {
  let t: TestApp;
  let voice: any;
  const user = { id: USERS.f1.id, role: 'farm_admin' };
  const FAN = id(1, 41);

  beforeAll(async () => {
    t = await createTestApp();
    await seed(t.ds);
    voice = t.app.get(VoiceService);
  });
  afterAll(async () => { await t?.app.close(); });
  afterEach(() => { jest.restoreAllMocks(); voice.pending.clear(); });

  const claudeSays = (parsed: any) => jest.spyOn(voice, 'askClaude').mockResolvedValue(parsed);

  it('일괄 제어는 바로 실행하지 않고 무엇을 할지 묻는다', async () => {
    claudeSays({ action: 'bulk_control', deviceIds: [FAN], command: 'off', speech: '껐습니다' });
    const run = jest.spyOn(voice, 'handleBulkControl');
    const r = await voice.execute(user, '전부 꺼줘');
    expect(run).not.toHaveBeenCalled();
    expect(r.action).toBe('confirm');
    expect(r.speech).toContain('1개 장치');
    expect(r.speech).toContain('할까요?');
    expect(r.data.confirmId).toBeTruthy();
  });

  it('"네"라고 하면 AI 를 다시 부르지 않고 기다리던 명령을 실행한다', async () => {
    const ask = claudeSays({ action: 'bulk_control', deviceIds: [FAN], command: 'off' });
    const run = jest.spyOn(voice, 'handleBulkControl').mockResolvedValue({ success: true, speech: '1개 장치를 껐습니다.' });
    await voice.execute(user, '전부 꺼줘');
    const r = await voice.execute(user, '네');
    expect(ask).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledTimes(1);
    expect(r.speech).toBe('1개 장치를 껐습니다.');
  });

  it('"아니요"·[취소]·다른 말이면 실행하지 않는다', async () => {
    claudeSays({ action: 'automation_toggle', ruleId: id(1, 50) });
    const run = jest.spyOn(voice, 'handleAutomationToggle');
    await voice.execute(user, '환기룰 꺼줘');
    expect((await voice.execute(user, '아니요')).speech).toBe('취소했어요.');

    const r1 = await voice.execute(user, '환기룰 꺼줘');
    expect((await voice.confirm(user, r1.data.confirmId, false)).action).toBe('confirm_cancelled');

    await voice.execute(user, '환기룰 꺼줘');
    claudeSays({ action: 'chat', speech: '오늘은 맑아요' });
    await voice.execute(user, '날씨 어때');
    expect((await voice.execute(user, '네')).speech).not.toContain('룰을');
    expect(run).not.toHaveBeenCalled();
  });

  it('2분이 지나면 확인이 사라진다', async () => {
    claudeSays({ action: 'create_rule', name: '아침 환기', startTime: '07:00' });
    const r = await voice.execute(user, '아침 7시 환기 규칙 만들어');
    voice.pending.get(user.id).expiresAt = Date.now() - 1;
    expect((await voice.confirm(user, r.data.confirmId, true)).action).toBe('confirm_expired');
  });

  it('장치 하나 켜고 끄기·빠진 정보를 되묻는 응답은 확인 없이 그대로', () => {
    expect(VoiceService.needsConfirm({ action: 'control', deviceId: FAN }, 'farm_admin')).toBe(false);
    expect(VoiceService.needsConfirm({ action: 'create_rule', name: '아침' }, 'farm_admin')).toBe(false);
    expect(VoiceService.needsConfirm({ action: 'protection_start', groupId: 'g', durationMinutes: 60 }, 'farm_user')).toBe(false);
    expect(VoiceService.needsConfirm({ action: 'protection_start', groupId: 'g', durationMinutes: 60 }, 'farm_admin')).toBe(true);
    expect(VoiceService.isYes('네요')).toBe(true);
    expect(VoiceService.isYes('네 그리고 팬도 켜줘')).toBe(false);
  });
});
