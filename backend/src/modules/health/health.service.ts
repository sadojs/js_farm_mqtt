import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { Cron, CronExpression } from '@nestjs/schedule';
import { DataSource } from 'typeorm';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { MqttService } from '../mqtt/mqtt.service';

/**
 * 서버 상태 점검 + 외부 감시 핑 (검토 2026-12 2순위).
 *
 * 서버가 통째로 죽으면 서버가 보내는 경보도 같이 죽는다(2026-10 6.5일 장애를 아무도 몰랐던 이유).
 * 그래서 1분마다 바깥 감시 서비스(예: healthchecks.io)에 "살아 있음"을 알린다.
 * 핑이 끊기면 바깥 서비스가 휴대폰·메일로 알린다. HEALTHCHECK_PING_URL 이 없으면 핑은 하지 않는다.
 *
 * 판정: DB·MQTT 가 안 되면 error(→ /fail 핑, 즉시 알림).
 *       게이트웨이 끊김·센서 값 멈춤·백업 실패는 degraded(정상 핑 + 본문에 경고).
 */

export type CheckStatus = 'ok' | 'degraded' | 'error' | 'unknown';
export interface Check { status: CheckStatus; detail?: string; [k: string]: unknown }
export interface HealthReport {
  status: 'ok' | 'degraded' | 'error';
  timestamp: string;
  uptime: number;
  checks: Record<string, Check>;
}

const GATEWAY_STALE_MIN = 15;
const SENSOR_STALE_MIN = 30;
const BACKUP_STALE_HOURS = 36;

@Injectable()
export class HealthService {
  private readonly logger = new Logger(HealthService.name);
  private lastPingOk: boolean | null = null;

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly mqttService: MqttService,
  ) {}

  async collect(): Promise<HealthReport> {
    const checks: Record<string, Check> = {
      database: await this.checkDatabase(),
      mqtt: { status: this.mqttService.isConnected() ? 'ok' : 'error' },
    };
    if (checks.database.status === 'ok') {
      checks.gateways = await this.checkGateways();
      checks.sensors = await this.checkSensors();
    }
    checks.backup = this.checkBackup();

    const values = Object.values(checks);
    const status = values.some((c) => c.status === 'error') ? 'error'
      : values.some((c) => c.status === 'degraded') ? 'degraded' : 'ok';
    return { status, timestamp: new Date().toISOString(), uptime: process.uptime(), checks };
  }

  private async checkDatabase(): Promise<Check> {
    try {
      const start = Date.now();
      await this.dataSource.query('SELECT 1');
      return { status: 'ok', latencyMs: Date.now() - start };
    } catch {
      return { status: 'error', detail: 'DB 연결 실패' };
    }
  }

  /** 구역에 배정된 게이트웨이 중 15분 넘게 소식이 없는 것 */
  private async checkGateways(): Promise<Check> {
    try {
      const rows: { name: string; last_seen: Date | null }[] = await this.dataSource.query(
        `SELECT name, last_seen FROM gateways WHERE group_id IS NOT NULL`);
      const cut = Date.now() - GATEWAY_STALE_MIN * 60_000;
      const stale = rows.filter((r) => !r.last_seen || new Date(r.last_seen).getTime() < cut).map((r) => r.name);
      return stale.length
        ? { status: 'degraded', detail: `${GATEWAY_STALE_MIN}분 넘게 소식 없는 게이트웨이: ${stale.join(', ')}`, total: rows.length, stale }
        : { status: 'ok', total: rows.length };
    } catch {
      return { status: 'unknown' };
    }
  }

  /** 센서 값이 전부 멈췄는지 (가장 최근 값의 나이) */
  private async checkSensors(): Promise<Check> {
    try {
      const r = await this.dataSource.query(
        `SELECT max(time) AS t FROM sensor_data WHERE time > now() - interval '1 day'`);
      const t = r[0]?.t ? new Date(r[0].t).getTime() : null;
      if (!t) return { status: 'unknown', detail: '최근 하루 센서 값 없음' };
      const ageMin = Math.round((Date.now() - t) / 60_000);
      return ageMin > SENSOR_STALE_MIN
        ? { status: 'degraded', detail: `마지막 센서 값이 ${ageMin}분 전`, ageMin }
        : { status: 'ok', ageMin };
    } catch {
      return { status: 'unknown' };
    }
  }

  /** scripts/backup-db.sh 결과 — backup.fail 파일 또는 오래된 덤프 */
  checkBackup(dir = process.env.BACKUP_DIR || path.join(os.homedir(), 'smartfarm-backups')): Check {
    try {
      if (!fs.existsSync(dir)) return { status: 'unknown', detail: '백업 폴더 없음' };
      const failFile = path.join(dir, 'backup.fail');
      if (fs.existsSync(failFile)) {
        return { status: 'degraded', detail: `백업 실패: ${fs.readFileSync(failFile, 'utf8').trim().slice(0, 200)}` };
      }
      const dumps = fs.readdirSync(dir).filter((f) => /^smartfarm-.*\.dump$/.test(f))
        .map((f) => fs.statSync(path.join(dir, f)).mtimeMs);
      if (dumps.length === 0) return { status: 'degraded', detail: '백업 파일 없음' };
      const ageH = Math.round((Date.now() - Math.max(...dumps)) / 3_600_000);
      return ageH > BACKUP_STALE_HOURS
        ? { status: 'degraded', detail: `마지막 백업이 ${ageH}시간 전`, ageH }
        : { status: 'ok', ageH };
    } catch {
      return { status: 'unknown' };
    }
  }

  /** 1분마다 바깥 감시 서비스에 핑. 서버가 멈추면 핑도 멈춰서 바깥에서 알게 된다. */
  @Cron(CronExpression.EVERY_MINUTE)
  async ping(): Promise<void> {
    const url = process.env.HEALTHCHECK_PING_URL;
    if (!url) return;
    const report = await this.collect();
    const target = report.status === 'error' ? `${url.replace(/\/$/, '')}/fail` : url;
    const body = HealthService.summary(report);
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 10_000);
    try {
      const res = await fetch(target, { method: 'POST', body, signal: ctrl.signal, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
      const ok = res.ok;
      if (ok !== this.lastPingOk) this.logger.log(`[health-ping] ${ok ? '전송 정상' : `전송 실패 HTTP ${res.status}`}`);
      this.lastPingOk = ok;
    } catch (err: any) {
      if (this.lastPingOk !== false) this.logger.warn(`[health-ping] 전송 실패: ${err?.message ?? err}`);
      this.lastPingOk = false;
    } finally {
      clearTimeout(timer);
    }
  }

  static summary(r: HealthReport): string {
    const lines = [`상태: ${r.status}`];
    for (const [k, c] of Object.entries(r.checks)) {
      if (c.status !== 'ok') lines.push(`${k}: ${c.status}${c.detail ? ` — ${c.detail}` : ''}`);
    }
    return lines.join('\n');
  }
}
