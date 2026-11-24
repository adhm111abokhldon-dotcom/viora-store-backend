import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Product } from './entities/product.entity.js';
import { Repository } from 'typeorm';
import { CreateProductDto } from './dtos/create-product.dto.js';
import { UpdateProductDto } from './dtos/update-product.dto.js';
// private readonly products: Product[] = [
//     {
// id: 'prod-001',
// slug: 'dr-althea-345-relief-cream',
// name: '345 Relief Cream',
// brand: 'Dr. Althea',
// category: 'Moisturizer',
// description: 'Daily hydration and skin barrier care.',
// price: 18,
// image:
//   'https://images.unsplash.com/photo-1608248543803-ba4f8c70ae0b?w=600',
// isAvailable: true,
//     },
//     {
//       id: 'prod-002',
//       slug: 'celimax-retinal-shot',
//       name: 'Retinal Shot',
//       brand: 'Celimax',
//       category: 'Serum',
//       description: 'Advanced skincare serum.',
//       price: 15,
//       image:
//         'https://images.unsplash.com/photo-1620916566398-39f1143ab7be?w=600',
//       isAvailable: true,
//     },
//     {
//       id: 'prod-006',
//       slug: 'medicube-cleanser',
//       name: 'Cleanser',
//       brand: 'Medicube',
//       category: 'Cleanser',
//       description: 'Daily facial cleansing.',
//       price: 12,
//       image: 'https://images.unsplash.com/photo-1556228720-195a672e8a03?w=600',
//       isAvailable: false,
//     },
//   ];

@Injectable()
export class ProductsService {
  constructor(
    @InjectRepository(Product) private productRepository: Repository<Product>,
  ) {}

  findAll() {
    return this.productRepository.find();
  }

  async findOne(slug: string) {
    const product = await this.productRepository.findOne({ where: { slug } });
    if (!product)
      throw new NotFoundException(`Product with slug ${slug} not found `);
    return product;
  }
  create(dto: CreateProductDto) {
    const newProduct = this.productRepository.create({
      ...dto,
      price: dto.price.toFixed(2),
    });
    return this.productRepository.save(newProduct);
  }
  async update(slug: string, dto: UpdateProductDto) {
    const newProduct = await this.productRepository.findOne({
      where: { slug },
    });
    if (!newProduct)
      throw new NotFoundException(`Product with slug ${slug} not found `);
    if (dto.name !== undefined) newProduct.name = dto.name;
    if (dto.brand !== undefined) newProduct.brand = dto.brand;
    if (dto.description !== undefined) newProduct.description = dto.description;
    if (dto.image !== undefined) newProduct.image = dto.image;
    if (dto.isAvailable !== undefined) newProduct.isAvailable = dto.isAvailable;
    if (dto.price !== undefined) newProduct.price = dto.price.toFixed(2);
    if (dto.slug !== undefined) newProduct.slug = dto.slug;

    return this.productRepository.save(newProduct);
    
  }
}
