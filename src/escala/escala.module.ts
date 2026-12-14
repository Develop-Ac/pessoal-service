import { Module } from '@nestjs/common';
import { EscalaColaboradorController, EscalaController } from './escala.controller';
import { EscalaAvisoService } from './escala-aviso.service';

@Module({
  controllers: [EscalaController, EscalaColaboradorController],
  providers: [EscalaAvisoService],
})
export class EscalaModule {}
