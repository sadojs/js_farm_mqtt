import { Controller, Get } from '@nestjs/common';
import { HealthService, HealthReport } from './health.service';

@Controller('health')
export class HealthController {
  constructor(private readonly health: HealthService) {}

  /** DB·MQTT(error) + 게이트웨이 소식·센서 값·백업(degraded) */
  @Get()
  check(): Promise<HealthReport> {
    return this.health.collect();
  }

  @Get('live')
  liveness() {
    return { status: 'ok' };
  }
}
