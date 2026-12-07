import { BadRequestException, Injectable, Optional } from '@nestjs/common';
import { EntityManager, QueryRunner } from 'typeorm';
import { v4 as uuidv4 } from 'uuid';
import { MasterCodeService, MasterSequenceKey } from 'src/common/services/master-code.service';
import { Material } from '../material/entities/material.entity';
import { MaterialStatus } from '../material/enums/material-status.enum';
import { MaterialCodeService } from '../material/material-code.service';
import { MaterialCategory } from '../material-category/entities/material-category.entity';
import { MaterialGroup } from '../material-group/entities/material-group.entity';
import { UnitOfMeasurement } from '../unit-of-measurement/entities/unit-of-measurement.entity';
import { UomType } from '../unit-of-measurement/enums/uom-type.enum';
import { WorkflowTrackingService } from '../workflow-tracking/workflow-tracking.service';
import { WorkflowAction, WorkflowEntityType } from '../workflow-tracking/enums/workflow-tracking.enums';
import { RfqItemSource } from './enums/rfq.enums';

/** Category and group of the materials an uploaded material list adds to the Material Master. */
export const UPLOADED_MATERIAL_CATEGORY = 'General';
export const UPLOADED_MATERIAL_GROUP = 'General';

/** The wording of the single lump-sum line a PDF material list adds (it cannot be read line by line). */
export const PDF_LUMP_SUM_PREFIX = 'Quotation as per the attached material list';

/** The part of a resolved price-schedule line this service reads and fills in. */
export interface UploadedLine {
  source: RfqItemSource;
  materialId: string | null;
  itemCode: string;
  description: string;
  uom: string | null;
}

export interface MaterialLinkActor {
  userId?: string | null;
  email: string;
  name?: string | null;
}

/** Lower-cased, whitespace-collapsed (how names and codes are compared). */
export const normName = (v: string | null | undefined): string => (v ?? '').trim().replace(/\s+/g, ' ').toLowerCase();

/** As normName, with the last word made singular — "Nos" / "No", "Meters" / "Meter" (as the Material Master import does). */
export function unitKey(v: string | null | undefined): string {
  const words = normName(v).split(' ').filter(Boolean);
  if (!words.length) return '';
  const last = words[words.length - 1];
  if (last.length > 3) {
    if (/ies$/.test(last)) words[words.length - 1] = last.slice(0, -3) + 'y';
    else if (/(ses|xes|zes|ches|shes)$/.test(last)) words[words.length - 1] = last.slice(0, -2);
    else if (/s$/.test(last) && !/ss$/.test(last)) words[words.length - 1] = last.slice(0, -1);
  }
  return words.join(' ');
}

/**
 * Links the lines of an uploaded material list to the Material Master when the
 * RFQ is saved: each line is matched by material code, then by name; a line
 * with no match adds a new material (generated code, the line's name and unit,
 * category / group "General"), so it is in the Material Master from then on.
 * Runs inside the RFQ's save transaction — a failure leaves nothing behind.
 */
@Injectable()
export class RfqMaterialLinkService {
  constructor(
    private readonly codes: MaterialCodeService,
    private readonly masterCodes: MasterCodeService,
    @Optional() private readonly workflow?: WorkflowTrackingService,
  ) {}

  /** Fills materialId / itemCode of the uploaded lines (in place). Returns the materials it added. */
  async link(
    manager: EntityManager, organizationId: string, lines: UploadedLine[], actor: MaterialLinkActor, rfqNumber: string | null,
    skip: (line: UploadedLine) => boolean = () => false,
  ): Promise<Material[]> {
    const linkable = (l: UploadedLine) => l.source === RfqItemSource.FILE_UPLOAD && !skip(l);
    const uploaded = lines.filter(linkable);
    if (!uploaded.length) return [];
    const queryRunner = manager.queryRunner as QueryRunner;

    const materials = await manager.find(Material, {
      where: { organizationId, isDeleted: false },
      select: { id: true, code: true, shortDescription: true, status: true, organizationId: true, trackingId: true },
    });
    const byCode = new Map(materials.map((m) => [normName(m.code), m]));
    const byName = new Map<string, Material>();
    for (const m of materials) if (!byName.has(normName(m.shortDescription))) byName.set(normName(m.shortDescription), m);

    const created: Material[] = [];
    const seen = new Map<string, number>();
    let general: { categoryId: string; groupId: string; prefix: string } | null = null;
    const uoms = new Map<string, string>();

    for (const [index, line] of lines.entries()) {
      if (!linkable(line)) continue;
      const label = `Price-schedule line ${index + 1} (${line.description})`;
      let material = (line.itemCode && byCode.get(normName(line.itemCode))) || byName.get(normName(line.description));
      if (material && material.status !== MaterialStatus.ACTIVE) {
        throw new BadRequestException(`${label}: material ${material.code} is ${material.status.toLowerCase()} in the Material Master — activate it, or change the line`);
      }
      if (!material) {
        general ??= await this.generalCategory(manager, queryRunner, organizationId, actor.email);
        const uomId = await this.unitOf(manager, queryRunner, organizationId, line.uom, actor.email, uoms);
        const name = line.description.trim();
        material = manager.create(Material, {
          id: uuidv4(),
          dguid: uuidv4(),
          organizationId,
          code: await this.codes.generateCode(queryRunner, organizationId, general.prefix),
          materialCategoryId: general.categoryId,
          materialGroupId: general.groupId,
          unitOfMeasurementId: uomId,
          shortDescription: name.slice(0, 500),
          longDescription: name.length > 500 ? name : null,
          status: MaterialStatus.ACTIVE,
          remarks: rfqNumber ? `Added from the uploaded material list of RFQ ${rfqNumber}` : 'Added from an uploaded RFQ material list',
          createdBy: actor.email,
          updatedBy: actor.email,
        } as Partial<Material>);
        await manager.save(Material, material);
        await this.workflow?.track(Material, material, {
          entityType: WorkflowEntityType.MATERIAL,
          entityReference: material.code,
          action: WorkflowAction.CREATED,
          fromStatus: null,
          toStatus: MaterialStatus.ACTIVE,
          comments: material.remarks,
          actor: { userId: actor.userId ?? null, name: actor.name || actor.email, email: actor.email },
          metadata: { rfqNumber },
        }, manager);
        byCode.set(normName(material.code), material);
        byName.set(normName(material.shortDescription), material);
        created.push(material);
      }
      const first = seen.get(material.id);
      if (first !== undefined) {
        throw new BadRequestException(`${label}: ${material.code} is already on line ${first + 1} — a material can be on the RFQ only once`);
      }
      seen.set(material.id, index);
      line.materialId = material.id;
      line.itemCode = material.code;
    }
    return created;
  }

  /** Category and group "General" (created when missing). */
  private async generalCategory(manager: EntityManager, queryRunner: QueryRunner, organizationId: string, email: string) {
    const categories = await manager.find(MaterialCategory, { where: { organizationId, isDeleted: false } });
    let category = categories.find((c) => unitKey(c.name) === unitKey(UPLOADED_MATERIAL_CATEGORY));
    if (category && !category.isActive) {
      throw new BadRequestException(`Material Category "${category.name}" is inactive — activate it so the uploaded materials can be added to the Material Master`);
    }
    if (!category) {
      category = await manager.save(MaterialCategory, manager.create(MaterialCategory, {
        id: uuidv4(), dguid: uuidv4(), organizationId,
        code: await this.masterCodes.generateCode(queryRunner, organizationId, MasterSequenceKey.MATERIAL_CATEGORY),
        name: UPLOADED_MATERIAL_CATEGORY, isActive: true, isSystem: false, displayOrder: 0, createdBy: email, updatedBy: email,
      }));
    }
    const groups = await manager.find(MaterialGroup, { where: { organizationId, materialCategoryId: category.id, isDeleted: false } });
    let group = groups.find((g) => unitKey(g.name) === unitKey(UPLOADED_MATERIAL_GROUP));
    if (group && !group.isActive) {
      throw new BadRequestException(`Material Group "${group.name}" is inactive — activate it so the uploaded materials can be added to the Material Master`);
    }
    if (!group) {
      group = await manager.save(MaterialGroup, manager.create(MaterialGroup, {
        id: uuidv4(), dguid: uuidv4(), organizationId, materialCategoryId: category.id,
        code: await this.masterCodes.generateCode(queryRunner, organizationId, MasterSequenceKey.MATERIAL_GROUP),
        name: UPLOADED_MATERIAL_GROUP, isActive: true, isSystem: false, displayOrder: 0, createdBy: email, updatedBy: email,
      }));
    }
    return { categoryId: category.id, groupId: group.id, prefix: this.codes.deriveCategoryPrefix(category.name) };
  }

  /** The unit of measurement named on the line — by code, name, symbol or short name; created when missing. */
  private async unitOf(
    manager: EntityManager, queryRunner: QueryRunner, organizationId: string, text: string | null, email: string, cache: Map<string, string>,
  ): Promise<string> {
    const name = (text ?? '').trim();
    const key = unitKey(name);
    if (!key) throw new BadRequestException('Enter the unit of each uploaded line');
    if (cache.has(key)) return cache.get(key)!;
    const all = await manager.find(UnitOfMeasurement, { where: { organizationId, isDeleted: false } });
    const found = all.find((u) => [u.code, u.name, u.symbol, u.shortName].some((v) => v && unitKey(v) === key));
    if (found && !found.isActive) {
      throw new BadRequestException(`Unit of measurement "${found.name}" is inactive — activate it, or use another unit`);
    }
    const id = found?.id ?? (await manager.save(UnitOfMeasurement, manager.create(UnitOfMeasurement, {
      id: uuidv4(), dguid: uuidv4(), organizationId,
      code: await this.masterCodes.generateCode(queryRunner, organizationId, MasterSequenceKey.UNIT_OF_MEASUREMENT),
      name: name.slice(0, 255), symbol: name.length <= 20 ? name : null, uomType: UomType.OTHER, isActive: true, displayOrder: 0,
      createdBy: email, updatedBy: email,
    } as Partial<UnitOfMeasurement>))).id;
    cache.set(key, id);
    return id;
  }
}
