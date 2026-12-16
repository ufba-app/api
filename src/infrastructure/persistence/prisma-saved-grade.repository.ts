import { Injectable } from '@nestjs/common';
import { isGradeLetter } from '../../domain/academic/saved-grades';
import { SavedGradeRepository, type SavedGradeCourse, type SavedGradeRecord } from '../../application/ports/saved-grades';
import { PrismaService } from './prisma.service';

@Injectable()
export class PrismaSavedGradeRepository extends SavedGradeRepository {
  constructor(private readonly prisma: PrismaService) {
    super();
  }

  private toRecord(r: { letter: string; description: string; term: string; courses: unknown; savedAt: Date; expiresAt: Date }): SavedGradeRecord[] {
    // letra fora de A-C só existiria por escrita fora da aplicação: some da leitura em vez de quebrá-la
    if (!isGradeLetter(r.letter)) return [];
    return [{ letter: r.letter, description: r.description, term: r.term, courses: r.courses as SavedGradeCourse[], savedAt: r.savedAt, expiresAt: r.expiresAt }];
  }

  async listActive(userId: string, now: Date): Promise<SavedGradeRecord[]> {
    const rows = await this.prisma.savedGrade.findMany({ where: { userId, expiresAt: { gt: now } }, orderBy: { letter: 'asc' } });
    return rows.flatMap((r) => this.toRecord(r));
  }

  async save(userId: string, g: Omit<SavedGradeRecord, 'savedAt'>, now: Date): Promise<SavedGradeRecord> {
    const [row] = await this.prisma.$transaction([
      this.prisma.savedGrade.upsert({
        where: { userId_letter: { userId, letter: g.letter } },
        create: { userId, letter: g.letter, description: g.description, term: g.term, courses: g.courses as object[], savedAt: now, expiresAt: g.expiresAt },
        update: { description: g.description, term: g.term, courses: g.courses as object[], savedAt: now, expiresAt: g.expiresAt },
      }),
      // Todas as grades da pessoa vencem juntas: a data nova vale para as outras também.
      this.prisma.savedGrade.updateMany({ where: { userId, letter: { not: g.letter } }, data: { expiresAt: g.expiresAt } }),
    ]);
    return this.toRecord(row)[0];
  }

  async purgeExpired(now: Date): Promise<number> {
    return (await this.prisma.savedGrade.deleteMany({ where: { expiresAt: { lte: now } } })).count;
  }
}
