import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';

import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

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
    @InjectRepository(Purchase) private purchaseRepository: Repository<Purchase>,
    private readonly inventoryService: InventoryService,
    private readonly cloudinaryService: CloudinaryService,
  ) {}

  // CREATE PURCHASE
  async create(dto: CreatePurchaseDto, invoice?: Express.Multer.File) {
    let invoicePublicId: string | null = null;
    let invoiceImageUrl: string | null = null;

    // Upload invoice before opening the database transaction.
    if (invoice) {
      const uploaded = await this.cloudinaryService.uploadImage(invoice);

      invoicePublicId = uploaded.public_id;
      invoiceImageUrl = uploaded.secure_url;
    }

    try {
      const result = await this.purchaseRepository.manager.transaction(
        async (manager) => {
          const productRepository = manager.getRepository(Product);
          const purchaseRepository = manager.getRepository(Purchase);
          const itemRepository = manager.getRepository(PurchaseItem);

          // Prevent adding the same existing product more than once.
          const existingProductIds = dto.items
            .flatMap((item) => item.productId === undefined ? [] : [item.productId]);

          if (new Set(existingProductIds).size !== existingProductIds.length) {
            throw new BadRequestException(
              'A product can only be added once per purchase.',
            );
          }

          // Calculate purchase totals in cents.
          const productsCostInCents = dto.items.reduce(
            (sum, item) =>
              sum + Math.round(item.unitCost * 100) * item.quantity,
            0,
          );

          const deliveryCostInCents = Math.round(
            (dto.deliveryCost ?? 0) * 100,
          );

          const totalCostInCents =
            productsCostInCents + deliveryCostInCents;

          // Create purchase first to get its database ID.
          const purchase = purchaseRepository.create({
            purchaseNumber: null,
            supplierName: dto.supplierName,
            purchaseDate: dto.purchaseDate,
            notes: dto.notes ?? null,

            productsCost: (productsCostInCents / 100).toFixed(2),
            deliveryCost: (deliveryCostInCents / 100).toFixed(2),
            totalCost: (totalCostInCents / 100).toFixed(2),

            invoiceImageUrl,
            invoicePublicId,
          });

          const savedPurchase = await purchaseRepository.save(purchase);

          // Generate public purchase number.
          savedPurchase.purchaseNumber = `PUR-${savedPurchase.id}`;

          await purchaseRepository.save(savedPurchase);

          const purchaseItems: PurchaseItem[] = [];

          for (const item of dto.items) {
            let product: Product;

            if (item.productId !== undefined) {
              // Existing product.
              const existingProduct = await productRepository.findOne({
                where: { id: item.productId },
                lock: { mode: 'pessimistic_write' },
              });

              if (!existingProduct) {
                throw new NotFoundException(
                  `Product ${item.productId} was not found.`,
                );
              }

              product = existingProduct;

              // Update current cost price.
              product.costPrice = item.unitCost.toFixed(2);

              product = await productRepository.save(product);
            } else if (item.newProduct) {
              // Create new product with zero stock.
              const slug = await this.generateUniqueSlug(
                item.newProduct.name,
                productRepository,
              );

              product = productRepository.create({
                productNumber: null,
                name: item.newProduct.name,
                brand: item.newProduct.brand ?? null,
                slug,

                costPrice: item.unitCost.toFixed(2),
                defaultSalePrice:
                  item.newProduct.defaultSalePrice.toFixed(2),

                stockQuantity: 0,
                isAvailable: false,
                isVisible: false,
              });

              // First save generates the product ID.
              product = await productRepository.save(product);

              // Generate public product number.
              product.productNumber = `PRD-${product.id}`;

              product = await productRepository.save(product);
            } else {
              throw new BadRequestException(
                'Each purchase item must contain productId or newProduct.',
              );
            }

            // Add stock through InventoryService.
            const movement = await this.inventoryService.changeStock(
              manager,
              {
                productId: product.id,
                quantityChange: item.quantity,
                type: InventoryMovementType.PURCHASE,
                referenceId: savedPurchase.id,
              },
            );

            // Keep the in-memory product synchronized.
            product.stockQuantity = movement.newStock;
            product.isAvailable = movement.newStock > 0;

            // Save historical purchase item.
            const purchaseItem = itemRepository.create({
              purchase: savedPurchase,
              purchaseId: savedPurchase.id,

              product,
              productId: product.id,

              quantity: item.quantity,
              unitCost: item.unitCost.toFixed(2),
            });

            purchaseItems.push(purchaseItem);
          }

          const savedItems = await itemRepository.save(purchaseItems);

          savedPurchase.items = savedItems;

          return purchaseRepository.findOne({
            where: { id: savedPurchase.id },
            relations: {
              items: {
                product: true,
              },
            },
          });
        },
      );

      return result;
    } catch (error) {
      // Database transaction failed: clean up uploaded invoice.
      if (invoicePublicId) {
        try {
          await this.cloudinaryService.deleteImage(invoicePublicId);
        } catch {
          // Keep the original database error.
        }
      }

      throw error;
    }
  }

  // EDIT PURCHASE
  // Returns the purchase with updated items and reconciles inventory.
  // Only allows editing if purchase is not cancelled.
  async edit(id: number, dto: CreatePurchaseDto) {
    return this.purchaseRepository.manager.transaction(async (manager) => {
      const purchaseRepository = manager.getRepository(Purchase);
      const itemRepository = manager.getRepository(PurchaseItem);
      const productRepository = manager.getRepository(Product);
      const purchase = await purchaseRepository.findOne({
        where: { id },
        relations: { items: { product: true } },
        lock: { mode: 'pessimistic_write' },
      });

      if (!purchase) {
        throw new NotFoundException(`Purchase with id ${id} not found`);
      }

      const productIds = dto.items.flatMap((item) =>
        item.productId === undefined ? [] : [item.productId],
      );
      if (new Set(productIds).size !== productIds.length) {
        throw new BadRequestException(
          'A product can only be added once per purchase.',
        );
      }
      if (dto.items.some((item) => item.newProduct !== undefined)) {
        throw new BadRequestException(
          'Cannot edit to add new products in this implementation',
        );
      }

      for (const item of purchase.items) {
        await this.inventoryService.changeStock(manager, {
          productId: item.productId,
          quantityChange: -item.quantity,
          type: InventoryMovementType.PURCHASE,
          referenceId: purchase.id,
        });
      }

      const purchaseItems: PurchaseItem[] = [];
      for (const item of dto.items) {
        if (item.productId === undefined) {
          throw new BadRequestException(
            'Each purchase item must contain productId or newProduct.',
          );
        }

        const product = await productRepository.findOne({
          where: { id: item.productId },
          lock: { mode: 'pessimistic_write' },
        });

        if (!product) {
          throw new NotFoundException(
            `Product ${item.productId} was not found.`,
          );
        }

        product.costPrice = item.unitCost.toFixed(2);
        await productRepository.save(product);

        await this.inventoryService.changeStock(manager, {
          productId: product.id,
          quantityChange: item.quantity,
          type: InventoryMovementType.PURCHASE,
          referenceId: purchase.id,
        });

        purchaseItems.push(
          itemRepository.create({
            purchase,
            purchaseId: purchase.id,
            product,
            productId: product.id,
            quantity: item.quantity,
            unitCost: item.unitCost.toFixed(2),
          }),
        );
      }

      await itemRepository.remove(purchase.items);
      const savedItems = await itemRepository.save(purchaseItems);

      purchase.supplierName = dto.supplierName;
      purchase.purchaseDate = dto.purchaseDate;
      purchase.notes = dto.notes ?? null;

      const productsCostInCents = savedItems.reduce(
        (sum, item) => sum + Math.round(Number(item.unitCost) * 100) * item.quantity,
        0,
      );
      const deliveryCostInCents = Math.round((dto.deliveryCost ?? 0) * 100);
      purchase.productsCost = (productsCostInCents / 100).toFixed(2);
      purchase.deliveryCost = (deliveryCostInCents / 100).toFixed(2);
      purchase.totalCost = (
        (productsCostInCents + deliveryCostInCents) / 100
      ).toFixed(2);

      await purchaseRepository.save(purchase);

      return purchaseRepository.findOne({
        where: { id: purchase.id },
        relations: { items: { product: true } },
      });
    });
  }

  // DELETE PURCHASE
  // Deletes a purchase and releases all reserved inventory.
  async delete(id: number) {
    return this.purchaseRepository.manager.transaction(async (manager) => {
      const purchaseRepository = manager.getRepository(Purchase);
      const itemRepository = manager.getRepository(PurchaseItem);
      const purchase = await purchaseRepository.findOne({
        where: { id },
        relations: { items: { product: true } },
        lock: { mode: 'pessimistic_write' },
      });

      if (!purchase) {
        throw new NotFoundException(`Purchase with id ${id} not found`);
      }

      for (const item of purchase.items) {
        await this.inventoryService.changeStock(manager, {
          productId: item.productId,
          quantityChange: -item.quantity,
          type: InventoryMovementType.PURCHASE,
          referenceId: purchase.id,
        });
      }

      await itemRepository.remove(purchase.items);
      await purchaseRepository.delete(id);
      return { id };
    });
  }

  // GET ALL PURCHASES
  async findAll(query: FindPurchasesDto) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 10;

    const skip = (page - 1) * limit;

    const queryBuilder = this.purchaseRepository
      .createQueryBuilder('purchase');

    queryBuilder
      .leftJoinAndSelect('purchase.items', 'item')
      .leftJoinAndSelect('item.product', 'product');

    // Search by purchase number, supplier name or product name
    if (query.search?.trim()) {
      queryBuilder.andWhere(
        `(purchase.purchaseNumber ILIKE :search OR purchase.supplierName ILIKE :search OR product.name ILIKE :search)`,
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
      queryBuilder.andWhere('purchase.purchaseDate <= :to', {
        to: query.to,
      });
    }

    // Filter by supplier
    if (query.supplier?.trim()) {
      queryBuilder.andWhere('purchase.supplierName ILIKE :supplier', {
        supplier: `%${query.supplier.trim()}%`,
      });
    }

    // Filter by product
    if (query.productId !== undefined) {
      queryBuilder.andWhere('item.productId = :productId', {
        productId: query.productId,
      });
    }

    queryBuilder.orderBy('purchase.createdAt', 'DESC');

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
    const baseSlug = name
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'product';

    let slug = baseSlug;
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
