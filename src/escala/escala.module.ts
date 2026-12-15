import { Module } from '@nestjs/common';
import { EscalaColaboradorController, EscalaController, EscalaLiderController } from './escala.controller';
import { EscalaLiderService } from './escala-lider.service';
import { EscalaAvisoService } from './escala-aviso.service';
import { EscalaTelaController } from './escala-tela.controller';
import { EscalaTelaService } from './escala-tela.service';

@Module({
  controllers: [EscalaController, EscalaColaboradorController, EscalaTelaController, EscalaLiderController],
  providers: [EscalaAvisoService, EscalaTelaService, EscalaLiderService],
})
export class EscalaModule {}
