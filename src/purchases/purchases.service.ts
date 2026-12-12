import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';

import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, Repository } from 'typeorm';

import { Purchase } from './entities/purchase.entity.js';
import { PurchaseItem } from './entities/purchase-item.entity.js';
import { Product } from '../products/entities/product.entity.js';

import { CloudinaryService } from '../cloudinary/cloudinary.service.js';
import { InventoryService } from '../inventory/inventory.service.js';
import { InventoryMovementType } from '../inventory/entities/inventory-movement.entity.js';

import { CreatePurchaseDto } from './dtos/create-purchase.dto.js';
import { FindPurchasesDto } from './dtos/find-purchases.dto.js';

@Injectable()
export class PurchasesService {
  constructor(
    @InjectRepository(Purchase)
    private purchaseRepository: Repository<Purchase>,
    private readonly inventoryService: InventoryService,
    private readonly cloudinaryService: CloudinaryService,
  ) {}

  private readonly logger = new Logger(PurchasesService.name);

  async create(dto: CreatePurchaseDto, invoice?: Express.Multer.File) {
    const uploaded = invoice
      ? await this.cloudinaryService.uploadImage(invoice)
      : null;
    try {
      return await this.purchaseRepository.manager.transaction(
        async (manager) => {
          const repo = manager.getRepository(Purchase);
          const purchase = repo.create({
            purchaseNumber: null,
            invoicePublicId: uploaded?.public_id ?? null,
            invoiceImageUrl: uploaded?.secure_url ?? null,
          });
          this.setHeader(purchase, dto);
          await repo.save(purchase);
          purchase.purchaseNumber = `PUR-${purchase.id}`;
          await repo.save(purchase);
          await this.reconcile(manager, purchase.id, [], dto.items);
          return this.reload(manager, purchase.id);
        },
      );
    } catch (error) {
      await this.cleanupInvoice(uploaded?.public_id);
      throw error;
    }
  }

  async edit(id: number, dto: CreatePurchaseDto) {
    return this.purchaseRepository.manager.transaction(async (manager) => {
      const { purchase, items } = await this.lockPurchase(manager, id);
      if (dto.items.some((item) => item.newProduct !== undefined)) {
        throw new BadRequestException(
          'Purchase edits require existing product IDs',
        );
      }
      this.setHeader(purchase, dto);
      await manager.getRepository(Purchase).save(purchase);
      await this.reconcile(manager, id, items, dto.items);
      return this.reload(manager, id);
    });
  }

  async delete(id: number) {
    const publicId = await this.purchaseRepository.manager.transaction(
      async (manager) => {
        const { purchase, items } = await this.lockPurchase(manager, id);
        await this.reconcile(manager, id, items, []);
        await manager.getRepository(Purchase).delete(id);
        return purchase.invoicePublicId;
      },
    );
    await this.cleanupInvoice(publicId);
    return { id };
  }

  private async cleanupInvoice(publicId?: string | null) {
    if (!publicId) return;
    try {
      await this.cloudinaryService.deleteImage(publicId);
    } catch (error) {
      this.logger.warn(
        `Failed to remove invoice image ${publicId}: ${String(error)}`,
      );
    }
  }

  private async lockPurchase(manager: EntityManager, id: number) {
    const purchase = await manager.getRepository(Purchase).findOne({
      where: { id },
      lock: { mode: 'pessimistic_write' },
    });
    if (!purchase)
      throw new NotFoundException(`Purchase with id ${id} not found`);
    const items = await manager
      .getRepository(PurchaseItem)
      .findBy({ purchaseId: id });
    return { purchase, items };
  }

  private setHeader(purchase: Purchase, dto: CreatePurchaseDto) {
    purchase.supplierName = dto.supplierName;
    purchase.purchaseDate = dto.purchaseDate;
    purchase.notes = dto.notes ?? null;
    const productsCostInCents = dto.items.reduce(
      (sum, item) => sum + Math.round(item.unitCost * 100) * item.quantity,
      0,
    );
    const deliveryCostInCents = Math.round((dto.deliveryCost ?? 0) * 100);
    purchase.productsCost = (productsCostInCents / 100).toFixed(2);
    purchase.deliveryCost = (deliveryCostInCents / 100).toFixed(2);
    purchase.totalCost = (
      (productsCostInCents + deliveryCostInCents) /
      100
    ).toFixed(2);
  }

  private async reconcile(
    manager: EntityManager,
    purchaseId: number,
    previous: PurchaseItem[],
    input: CreatePurchaseDto['items'],
  ) {
    const productRepository = manager.getRepository(Product);
    const itemRepository = manager.getRepository(PurchaseItem);
    const productIds = input.flatMap((item) =>
      item.productId === undefined ? [] : [item.productId],
    );
    if (new Set(productIds).size !== productIds.length) {
      throw new BadRequestException(
        'A product can only be added once per purchase.',
      );
    }

    const oldQtyByProductId = new Map<number, number>();
    for (const item of previous) {
      oldQtyByProductId.set(
        item.productId,
        (oldQtyByProductId.get(item.productId) ?? 0) + item.quantity,
      );
    }
    const products = await this.inventoryService.lockProducts(manager, [
      ...oldQtyByProductId.keys(),
      ...productIds,
    ]);
    const newQtyByProductId = new Map<number, number>();
    const purchaseItems: PurchaseItem[] = [];
    for (const item of input) {
      let productId = item.productId;
      if (item.newProduct) {
        const details = item.newProduct;
        const product = productRepository.create({
          productNumber: null,
          name: details.name,
          brand: details.brand ?? null,
          slug: await this.generateUniqueSlug(details.name, productRepository),
          costPrice: item.unitCost.toFixed(2),
          defaultSalePrice: details.defaultSalePrice.toFixed(2),
          stockQuantity: 0,
          isAvailable: false,
          isVisible: false,
        });
        await productRepository.save(product);
        product.productNumber = `PRD-${product.id}`;
        await productRepository.save(product);
        productId = product.id;
        products.set(productId, product);
      }
      if (productId === undefined)
        throw new BadRequestException('Missing purchase product');
      newQtyByProductId.set(productId, item.quantity);
      purchaseItems.push(
        itemRepository.create({
          purchaseId,
          productId,
          quantity: item.quantity,
          unitCost: item.unitCost.toFixed(2),
        }),
      );
    }

    // Apply the net difference only. Units already reserved or sold stay consumed.
    for (const [productId, product] of products) {
      const oldQty = oldQtyByProductId.get(productId) ?? 0;
      const newQty = newQtyByProductId.get(productId) ?? 0;
      const quantityDifference = newQty - oldQty;
      if (quantityDifference === 0) continue;
      await this.inventoryService.changeStock(
        manager,
        {
          productId,
          quantityChange: quantityDifference,
          type: InventoryMovementType.PURCHASE,
          referenceId: purchaseId,
        },
        product,
      );
    }
    if (previous.length) await itemRepository.delete({ purchaseId });
    if (purchaseItems.length) await itemRepository.save(purchaseItems);
    await this.refreshCosts(manager, [...products.keys()]);
  }

  private async refreshCosts(manager: EntityManager, ids: number[]) {
    // Products are still locked. An inner join leaves the last known cost
    // untouched when there is no remaining invoice for a product.
    await manager.query(
      `
      UPDATE products AS product
      SET "costPrice" = latest."unitCost", "updatedAt" = now()
      FROM (
        SELECT DISTINCT ON (item."productId") item."productId", item."unitCost"
        FROM purchase_items item
        JOIN purchases p ON p.id = item."purchaseId"
        WHERE item."productId" = ANY($1::int[])
        ORDER BY item."productId", p."purchaseDate" DESC, p.id DESC
      ) latest
      WHERE product.id = latest."productId"
        AND product."costPrice" IS DISTINCT FROM latest."unitCost"
    `,
      [ids],
    );
  }

  private reload(manager: EntityManager, id: number) {
    return manager.getRepository(Purchase).findOneOrFail({
      where: { id },
      relations: { items: { product: true } },
    });
  }

  // GET ALL PURCHASES
  async findAll(query: FindPurchasesDto) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 10;

    const skip = (page - 1) * limit;

    const queryBuilder = this.purchaseRepository.createQueryBuilder('purchase');

    queryBuilder
      .leftJoinAndSelect('purchase.items', 'item')
      .leftJoinAndSelect('item.product', 'product');

    // Search by purchase number, supplier name or product name
    if (query.search?.trim()) {
      queryBuilder.andWhere(
        `(purchase.purchaseNumber ILIKE :search OR purchase.supplierName ILIKE :search OR EXISTS (SELECT 1 FROM purchase_items pi JOIN products p ON p.id = pi."productId" WHERE pi."purchaseId" = purchase.id AND p.name ILIKE :search))`,
        {
          search: `%${query.search.trim()}%`,
        },
      );
    }

    // Filter by date range
    if (query.from) {
      queryBuilder.andWhere('purchase.purchaseDate >= :from', {
        from: query.from,
      });
    }

    if (query.to) {
      queryBuilder.andWhere('purchase.purchaseDate <= :to', { to: query.to });
    }

    // Filter by supplier
    if (query.supplier?.trim()) {
      queryBuilder.andWhere('purchase.supplierName ILIKE :supplier', {
        supplier: `%${query.supplier.trim()}%`,
      });
    }

    // Filter by product
    if (query.productId !== undefined) {
      queryBuilder.andWhere(
        'EXISTS (SELECT 1 FROM purchase_items pi WHERE pi."purchaseId" = purchase.id AND pi."productId" = :productId)',
        {
          productId: query.productId,
        },
      );
    }

    queryBuilder
      .orderBy('purchase.createdAt', 'DESC')
      .addOrderBy('purchase.id', 'DESC');

    // Pagination
    queryBuilder.skip(skip).take(limit);

    const [data, total] = await queryBuilder.getManyAndCount();

    return {
      data,
      meta: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  // GET ONE PURCHASE
  async findOne(id: number) {
    const purchase = await this.purchaseRepository.findOne({
      where: { id },
      relations: { items: { product: true } },
    });

    if (!purchase) {
      throw new NotFoundException('Purchase not found');
    }

    return purchase;
  }

  // GENERATE UNIQUE PRODUCT SLUG
  private async generateUniqueSlug(
    name: string,
    productRepository: Repository<Product>,
  ): Promise<string> {
    const baseSlug =
      name
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .trim()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '') || 'product';

    let slug = ['search', 'storefront'].includes(baseSlug)
      ? `${baseSlug}-product`
      : baseSlug;
    let counter = 2;

    while (
      await productRepository.findOne({
        where: { slug },
        select: { id: true },
      })
    ) {
      slug = `${baseSlug}-${counter}`;
      counter++;
    }

    return slug;
  }
}
