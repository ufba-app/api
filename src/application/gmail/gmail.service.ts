import { Injectable, Logger, Optional } from '@nestjs/common';
import { ConsultaService, FonteNaoConectadaError, type Quem } from '../live/consulta.service';
import { SourceHealthRecorder } from '../live/source-health-recorder';
import { GmailGateway, type MailSummary, type MailThread, type OutgoingMail, type RawMessageBuilder, type ReplyContext } from '../ports/gmail';
import { GmailSendAuditRepository, type GmailSendResult } from '../ports/gmail-send-audit';
import { finalSubject, normalizeMail } from './outgoing-mail';
import { SendGuard } from './send-guard';
import { SourceAccountRepository, type SourceAccountRecord } from '../ports/repositories';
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
    private readonly audit: GmailSendAuditRepository,
    private readonly buildRaw: RawMessageBuilder,
    @Optional() private readonly saude?: SourceHealthRecorder,
    private readonly guard: SendGuard = new SendGuard(),
  ) {}

  private readonly logger = new Logger(GmailService.name);

  search(quem: Quem, i: { consulta?: string; remetente?: string; desde?: string; ate?: string; limite?: number }): Promise<MailSummary[]> {
    const limit = Math.min(Math.max(Math.trunc(i.limite ?? LIMITE_PADRAO) || LIMITE_PADRAO, 1), LIMITE_MAX);
    return this.com(quem, (token) =>
      this.gateway.search(token, { query: i.consulta, from: i.remetente, since: i.desde, until: i.ate, limit }),
    );
  }

  thread(quem: Quem, threadId: string): Promise<MailThread> {
    return this.com(quem, (token) => this.gateway.thread(token, threadId));
  }

  /**
   * 1ª etapa do envio: valida e normaliza, confere a conversa (se for resposta) e devolve o resumo para a pessoa
   * conferir. NÃO envia nada. O remetente é sempre a conta conectada.
   */
  async prepararEnvio(
    quem: Quem,
    m: OutgoingMail,
  ): Promise<{ de: string; para: string[]; cc: string[]; assunto: string; mensagem: string; externos: string[]; resumoId: string; resposta: boolean }> {
    const mail = normalizeMail(m);
    return this.com(quem, async (token, account) => {
      const { mail: final } = await this.comAssuntoFinal(token, mail);
      const { resumoId, externos } = this.guard.summary(quem.userId, final, account.accountKey);
      return {
        de: account.accountKey,
        para: final.to,
        cc: final.cc,
        assunto: final.subject,
        mensagem: final.text,
        externos,
        resumoId,
        resposta: !!final.replyTo,
      };
    });
  }

  /**
   * 2ª etapa: exige o mesmo conteúdo do resumo (uso único), respeita 10 envios/hora, envia, audita (só metadados).
   * Sem retry automático. Falha ao gravar a auditoria nunca altera o resultado do envio.
   */
  async enviar(quem: Quem, m: OutgoingMail, resumoId: string): Promise<{ messageId: string; threadId: string }> {
    const mail = normalizeMail(m);
    return this.com(quem, async (token, account) => {
      // O assunto final (resposta: o da conversa) entra no hash: se a conversa mudou desde o resumo, a confirmação falha.
      const { mail: final, reply } = await this.comAssuntoFinal(token, mail);
      this.guard.confirm(quem.userId, resumoId, final, account.accountKey);
      this.guard.checkRate(quem.userId);
      let result: GmailSendResult = 'error';
      try {
        const raw = this.buildRaw(account.accountKey, final, reply && { messageId: reply.messageId, references: reply.references });
        const r = await this.gateway.send(token, raw, final.replyTo?.threadId);
        result = 'sent';
        return r;
      } finally {
        await this.registrar(quem, final, result);
      }
    });
  }

  /** Busca o contexto da conversa (se for resposta) e devolve o e-mail com o assunto FINAL já derivado. */
  private async comAssuntoFinal(token: Secret, mail: OutgoingMail): Promise<{ mail: OutgoingMail; reply?: ReplyContext }> {
    if (!mail.replyTo) return { mail: { ...mail, subject: finalSubject(mail.subject) } };
    const reply = await this.gateway.replyContext(token, mail.replyTo.threadId);
    return { mail: { ...mail, subject: finalSubject(mail.subject, reply) }, reply };
  }

  private async registrar(quem: Quem, mail: OutgoingMail, result: GmailSendResult): Promise<void> {
    try {
      await this.audit.record({
        userId: quem.userId,
        clientId: quem.cliente?.clientId ?? 'api-key',
        at: new Date(),
        recipientCount: mail.to.length + mail.cc.length,
        result,
      });
    } catch {
      // nunca bloqueia nem muda o resultado do envio; sem detalhes (podem conter dados)
      this.logger.warn('falha ao gravar a auditoria de envio do Gmail');
    }
  }

  private async com<T>(quem: Quem, fn: (refreshToken: Secret, account: SourceAccountRecord) => Promise<T>): Promise<T> {
    const account = await this.consulta.conta(quem, 'GMAIL');
    const token = Secret.of(this.cipher.decrypt(account.secret!));
    try {
      const r = await fn(token, account);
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
