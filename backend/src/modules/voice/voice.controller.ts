import { Controller, Post, Body, Req, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { VoiceService, VoiceResponse } from './voice.service';

@Controller('voice')
export class VoiceController {
  constructor(private voiceService: VoiceService) {}

  @Post('command')
  @UseGuards(JwtAuthGuard)
  async handleCommand(
    @Req() req,
    @Body() body: { text: string },
  ): Promise<VoiceResponse> {
    return this.voiceService.execute(req.user, body.text);
  }

  /** 영향이 큰 음성 명령의 [실행]/[취소] */
  @Post('confirm')
  @UseGuards(JwtAuthGuard)
  async confirm(
    @Req() req,
    @Body() body: { confirmId: string; accept: boolean },
  ): Promise<VoiceResponse> {
    return this.voiceService.confirm(req.user, String(body.confirmId || ''), body.accept === true);
  }
}
