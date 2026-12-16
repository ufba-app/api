import { Global, Module } from '@nestjs/common';
import { OAUTH_STORE, USER_DIRECTORY } from '../../application/oauth/oauth-ports';
import {
  ApiKeyRepository,
  SigaaCredentialRepository,
  SigaaSessionStore,
  SigaaMasterSlotRepository,
  SigaaPairingRepository,
  SigaaVaultRepository,
  SourceBindingRepository,
  SourceAccountRepository,
  StudentRegistrations,
  UserRepository,
} from '../../application/ports/repositories';
import {
  PrismaStudentRegistrations,
  PrismaApiKeyRepository,
  PrismaSigaaCredentialRepository,
  PrismaSourceBindingRepository,
  PrismaSourceAccountRepository,
  PrismaUserRepository,
} from './prisma-identity.repositories';
import { MemoryUserRepository } from '../../application/memory/memory-ports';
import { PrismaMemoryUserRepository } from './prisma-memory.repositories';
import { DeviceAuthorizationRepository, MemoryComputerRepository } from '../../application/memory/device-ports';
import { MemoryProjectRepository, MemorySyncJobRepository } from '../../application/memory/project-ports';
import { TeamRoleRepository, UserLister } from '../../application/memory/team-ports';
import { ProxyKeyStore } from '../../application/memory/proxy-key-rotation';
import { PrismaProxyKeyStore } from './prisma-proxy-key.store';
import { PrismaTeamRoleRepository, PrismaUserLister } from './prisma-team.repositories';
import { PrismaMemoryProjectRepository, PrismaMemorySyncJobRepository } from './prisma-project.repositories';
import { PrismaDeviceAuthorizationRepository, PrismaMemoryComputerRepository } from './prisma-device.repositories';
import { PrismaOAuthStore, PrismaUserDirectory } from './prisma-oauth.repositories';
import { PrismaSigaaSessionStore } from './prisma-sigaa-session.store';
import { PrismaSigaaMasterSlotRepository } from './prisma-sigaa-master-slot.repository';
import { PrismaSigaaPairingRepository } from './prisma-sigaa-pairing.repository';
import { PrismaSigaaVaultRepository } from './prisma-sigaa-vault.repository';
import { PrismaCatalogRepository } from './prisma-catalog.repository';
import { PrismaAcademicRepository } from './prisma-academic.repository';
import { AcademicRepository } from '../../application/ports/academic';
import { PrismaCalendarLogRepository } from './prisma-calendar-log.repository';
import { PrismaClientPermissionRepository } from './prisma-client-permission.repository';
import { ClientPermissionRepository } from '../../application/ports/permissions';
import { SiasbCopyRepository } from '../../application/ports/siasb-copy';
import { PrismaSiasbCopyRepository } from './prisma-siasb-copy.repository';
import { GmailSendAuditRepository } from '../../application/ports/gmail-send-audit';
import { PrismaGmailSendAuditRepository } from './prisma-gmail-send-audit.repository';
import { SavedGradeRepository } from '../../application/ports/saved-grades';
import { PrismaSavedGradeRepository } from './prisma-saved-grade.repository';
import { SiasbWriteAuditRepository } from '../../application/ports/siasb-write-audit';
import { SourceHealthRepository } from '../../application/ports/source-health';
import { PrismaSourceHealthRepository } from './prisma-source-health.repository';
import { PrismaSiasbWriteAuditRepository } from './prisma-siasb-write-audit.repository';
import { CalendarLogRepository } from '../../application/ports/calendar';
import { CatalogRepository } from '../../application/ports/catalog';
import { AlertLogRepository, NotificationSettingRepository, PushDeviceRepository } from '../../application/ports/notifications';
import { PrismaAlertLogRepository, PrismaNotificationSettingRepository, PrismaPushDeviceRepository } from './prisma-notifications.repositories';
import { PrismaService } from './prisma.service';
import { SigaaAgendaStore } from '../../application/ports/sigaa-agenda-store';
import { AesSecretCipher } from '../crypto/aes-secret-cipher';
import { PrismaSigaaAgendaStore } from './prisma-sigaa-agenda-store';

/** Só identidade, contas conectadas (token cifrado) e OAuth. Conteúdo das fontes não é gravado (leitura ao vivo). */
@Global()
@Module({
  providers: [
    PrismaService,
    // A cifra é a mesma do resto (SECRETS_KEY); o módulo de persistência não enxerga os providers da raiz, então cria a sua.
    { provide: SigaaAgendaStore, useFactory: (prisma: PrismaService) => new PrismaSigaaAgendaStore(prisma, new AesSecretCipher()), inject: [PrismaService] },
    { provide: UserRepository, useClass: PrismaUserRepository },
    { provide: ApiKeyRepository, useClass: PrismaApiKeyRepository },
    { provide: SourceAccountRepository, useClass: PrismaSourceAccountRepository },
    { provide: SigaaCredentialRepository, useClass: PrismaSigaaCredentialRepository },
    { provide: SigaaSessionStore, useClass: PrismaSigaaSessionStore },
    { provide: SigaaMasterSlotRepository, useClass: PrismaSigaaMasterSlotRepository },
    { provide: SigaaPairingRepository, useClass: PrismaSigaaPairingRepository },
    { provide: SigaaVaultRepository, useClass: PrismaSigaaVaultRepository },
    { provide: CatalogRepository, useClass: PrismaCatalogRepository },
    { provide: AcademicRepository, useClass: PrismaAcademicRepository },
    { provide: CalendarLogRepository, useClass: PrismaCalendarLogRepository },
    { provide: ClientPermissionRepository, useClass: PrismaClientPermissionRepository },
    { provide: SiasbCopyRepository, useClass: PrismaSiasbCopyRepository },
    { provide: SiasbWriteAuditRepository, useClass: PrismaSiasbWriteAuditRepository },
    { provide: GmailSendAuditRepository, useClass: PrismaGmailSendAuditRepository },
    { provide: SavedGradeRepository, useClass: PrismaSavedGradeRepository },
    { provide: SourceHealthRepository, useClass: PrismaSourceHealthRepository },
    { provide: PushDeviceRepository, useClass: PrismaPushDeviceRepository },
    { provide: NotificationSettingRepository, useClass: PrismaNotificationSettingRepository },
    { provide: AlertLogRepository, useClass: PrismaAlertLogRepository },
    { provide: SourceBindingRepository, useClass: PrismaSourceBindingRepository },
    { provide: StudentRegistrations, useClass: PrismaStudentRegistrations },
    { provide: MemoryUserRepository, useClass: PrismaMemoryUserRepository },
    { provide: DeviceAuthorizationRepository, useClass: PrismaDeviceAuthorizationRepository },
    { provide: MemoryComputerRepository, useClass: PrismaMemoryComputerRepository },
    { provide: MemoryProjectRepository, useClass: PrismaMemoryProjectRepository },
    { provide: MemorySyncJobRepository, useClass: PrismaMemorySyncJobRepository },
    { provide: TeamRoleRepository, useClass: PrismaTeamRoleRepository },
    { provide: UserLister, useClass: PrismaUserLister },
    { provide: ProxyKeyStore, useClass: PrismaProxyKeyStore },
    { provide: OAUTH_STORE, useClass: PrismaOAuthStore },
    { provide: USER_DIRECTORY, useClass: PrismaUserDirectory },
  ],
  exports: [
    SigaaAgendaStore,
    UserRepository,
    ApiKeyRepository,
    SourceAccountRepository,
    SigaaCredentialRepository,
    SigaaSessionStore,
    SigaaMasterSlotRepository,
    SigaaPairingRepository,
    SigaaVaultRepository,
    CatalogRepository,
    AcademicRepository,
    CalendarLogRepository,
    ClientPermissionRepository,
    SiasbCopyRepository,
    SiasbWriteAuditRepository,
    GmailSendAuditRepository,
    SavedGradeRepository,
    SourceHealthRepository,
    PushDeviceRepository,
    NotificationSettingRepository,
    AlertLogRepository,
    SourceBindingRepository,
    StudentRegistrations,
    MemoryUserRepository,
    DeviceAuthorizationRepository,
    MemoryComputerRepository,
    MemoryProjectRepository,
    MemorySyncJobRepository,
    TeamRoleRepository,
    UserLister,
    ProxyKeyStore,
    OAUTH_STORE,
    USER_DIRECTORY,
  ],
})
export class PersistenceModule {}
