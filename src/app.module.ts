import { Module } from '@nestjs/common';
import { ThrottlerModule } from '@nestjs/throttler';
import { ScheduleModule } from '@nestjs/schedule';
import { PrometheusModule } from '@willsoto/nestjs-prometheus';

import { AuthModule } from './auth/auth.module';
import { PrismaModule } from './prisma/prisma.module';
import { HealthController } from './health.controller';
import { ColaboradoresModule } from './colaboradores/colaboradores.module';
import { ImportacaoFolhaModule } from './importacao-folha/importacao-folha.module';
import { RateioModule } from './rateio/rateio.module';
import { ComissoesModule } from './comissoes/comissoes.module';
import { PaineisModule } from './paineis/paineis.module';
import { EscalaModule } from './escala/escala.module';
import { AvisosModule } from './common/avisos/avisos.module';
import { CATALOGO_PESSOAL } from './avisos.catalogo';

@Module({
  imports: [
    // Rate-limit base (60s).
    ThrottlerModule.forRoot([{ ttl: 60000, limit: 120 }]),
    // Agenda do sábado da escala (src/escala/escala-aviso.service.ts).
    ScheduleModule.forRoot(),
    // Avisos da intranet (catálogo em src/avisos.catalogo.ts; regras nascem inativas).
    AvisosModule.forRoot({ servico: 'pessoal', catalogo: CATALOGO_PESSOAL }),
    AuthModule,
    PrismaModule,
    ColaboradoresModule,
    ImportacaoFolhaModule,
    RateioModule,
    ComissoesModule,
    PaineisModule,
    EscalaModule,

    PrometheusModule.register({
      defaultMetrics: { enabled: true }, // CPU, memória, event loop, GC
    }),
  ],
  controllers: [HealthController],
})
export class AppModule {}
