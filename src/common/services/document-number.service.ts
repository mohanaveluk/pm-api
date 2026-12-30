import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { EntityManager, QueryRunner } from 'typeorm';
import { Project } from 'src/modules/project/entities/project.entity';
import { MasterCodeService } from './master-code.service';

/** Project documents numbered RFQ02-0000001 / MR02-0000001 / PO02-0000001. */
export enum DocumentNumberType {
  RFQ = 'RFQ',
  MATERIAL_REQUISITION = 'MR',
  PURCHASE_ORDER = 'PO',
  BID = 'BID',
}

/** Digits of the running number (0000001). */
export const DOCUMENT_NUMBER_DIGITS = 7;

/** The last two digits of the project code (project 0002 → "02"); "00" when the code has none. */
export function projectCodeSuffix(code: string | null | undefined): string {
  const digits = (code ?? '').replace(/\D/g, '');
  return digits.slice(-2).padStart(2, '0');
}

/** RFQ + 02 + '-' + 0000001. */
export function formatDocumentNumber(type: DocumentNumberType, suffix: string, sequence: string): string {
  return `${type}${suffix}-${sequence}`;
}

/**
 * Generated document numbers: document type + last two digits of the project
 * code + a 7-digit running number (RFQ02-0000001).
 *
 * The counter is kept per type and per two-digit suffix, not per project:
 * projects 0002 and 0102 both number "…02-…", so they share one series and can
 * never be handed the same number. The counter row is locked (SELECT … FOR
 * UPDATE in MasterCodeService) inside the caller's transaction, so concurrent
 * creates never collide; a number someone typed by hand is skipped.
 */
@Injectable()
export class DocumentNumberService {
  constructor(private readonly masterCodes: MasterCodeService) {}

  static counterKey(type: DocumentNumberType, suffix: string): string {
    return `${type}_NO:${suffix}`;
  }

  /** What the next number will be (display only — nothing is reserved). */
  async preview(manager: EntityManager, organizationId: string, projectId: string, type: DocumentNumberType): Promise<string> {
    const suffix = await this.suffix(manager, organizationId, projectId);
    const seq = await this.masterCodes.previewCode(organizationId, DocumentNumberService.counterKey(type, suffix), DOCUMENT_NUMBER_DIGITS);
    return formatDocumentNumber(type, suffix, seq);
  }

  /** The next free number, inside the caller's transaction. `taken` says whether a number is already used. */
  async next(
    queryRunner: QueryRunner, organizationId: string, projectId: string, type: DocumentNumberType,
    taken: (candidate: string) => Promise<boolean>,
  ): Promise<string> {
    const suffix = await this.suffix(queryRunner.manager, organizationId, projectId);
    const key = DocumentNumberService.counterKey(type, suffix);
    for (let attempt = 0; attempt < 100; attempt++) {
      const seq = await this.masterCodes.generateCode(queryRunner, organizationId, key, DOCUMENT_NUMBER_DIGITS);
      const candidate = formatDocumentNumber(type, suffix, seq);
      if (!(await taken(candidate))) return candidate;
    }
    throw new ConflictException('Could not find a free document number — type one');
  }

  private async suffix(manager: EntityManager, organizationId: string, projectId: string): Promise<string> {
    const project = await manager.findOne(Project, { where: { id: projectId, organizationId }, select: { id: true, code: true } });
    if (!project) throw new NotFoundException('Project not found');
    return projectCodeSuffix(project.code);
  }
}
