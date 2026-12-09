import { Module } from '@nestjs/common';
import { EscalaController } from './escala.controller';
import { EscalaAvisoService } from './escala-aviso.service';

@Module({
  controllers: [EscalaController],
  providers: [EscalaAvisoService],
})
export class EscalaModule {}
