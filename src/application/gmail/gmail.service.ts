import { Injectable, Optional } from '@nestjs/common';
import { ConsultaService, FonteNaoConectadaError, type Quem } from '../live/consulta.service';
import { SourceHealthRecorder } from '../live/source-health-recorder';
import { GmailGateway, type MailSummary, type MailThread } from '../ports/gmail';
import { SourceAccountRepository } from '../ports/repositories';
import { SecretCipher } from '../ports/secret-cipher';
import { SourceError } from '../ports/source-gateway';
import { Secret } from '../shared/secret';

const LIMITE_PADRAO = 10;
const LIMITE_MAX = 20;

/**
 * Leitura AO VIVO do Gmail da pessoa: acha a conta GMAIL, decifra o refresh token só em memória e pergunta ao Gmail.
 * Nada do e-mail é gravado; só metadados (conta REAUTH_NEEDED, saúde da fonte). Nada do conteúdo vai para log ou erro.
 */
@Injectable()
export class GmailService {
  constructor(
    private readonly gateway: GmailGateway,
    private readonly consulta: ConsultaService,
    private readonly accounts: SourceAccountRepository,
    private readonly cipher: SecretCipher,
    @Optional() private readonly saude?: SourceHealthRecorder,
  ) {}

  search(quem: Quem, i: { consulta?: string; remetente?: string; desde?: string; ate?: string; limite?: number }): Promise<MailSummary[]> {
    const limit = Math.min(Math.max(Math.trunc(i.limite ?? LIMITE_PADRAO) || LIMITE_PADRAO, 1), LIMITE_MAX);
    return this.com(quem, (token) =>
      this.gateway.search(token, { query: i.consulta, from: i.remetente, since: i.desde, until: i.ate, limit }),
    );
  }

  thread(quem: Quem, threadId: string): Promise<MailThread> {
    return this.com(quem, (token) => this.gateway.thread(token, threadId));
  }

  private async com<T>(quem: Quem, fn: (refreshToken: Secret) => Promise<T>): Promise<T> {
    const account = await this.consulta.conta(quem, 'GMAIL');
    const token = Secret.of(this.cipher.decrypt(account.secret!));
    try {
      const r = await fn(token);
      void this.saude?.success(quem.userId, 'GMAIL', account.accountKey);
      return r;
    } catch (e) {
      if (e instanceof SourceError && e.code === 'REAUTH_NEEDED') {
        await this.accounts.setStatus(account.id, 'REAUTH_NEEDED', e.code);
        throw new FonteNaoConectadaError(
          `Gmail (${account.accountKey}) recusou o acesso guardado: conecte de novo na tela de autorização do serviço`,
        );
      }
      if (e instanceof SourceError && (e.code === 'UNAVAILABLE' || e.code === 'BLOCKED')) {
        void this.saude?.failure(quem.userId, 'GMAIL', account.accountKey, 'source_unavailable');
      }
      throw e;
    }
  }
}
