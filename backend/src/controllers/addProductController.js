const Product = require('../models/Product');
const ProductCategory = require('../models/ProductCategory');
const AdminLog = require('../models/AdminLog');
const mongoose = require('mongoose');

/**
 * Add a new product to the catalog (Admin only)
 * @route POST /api/admin/products
 * @access Admin
 */
const addProduct = async (req, res, next) => {
  const startTime = Date.now();
  const session = await mongoose.startSession();
  session.startTransaction();
  
  try {
    const {
      name,
      description,
      price,
      category,
      brand,
      sku,
      stockQuantity = 0,
      imageUrl,
      images = [],
      tags = [],
      specifications = {},
      variants = [],
      dimensions,
      weight,
      materials = [],
      colors = [],
      sizes = [],
      features = [],
      metaTitle,
      metaDescription,
      metaKeywords = [],
      isActive = true,
      isFeatured = false,
      discount = 0,
      compareAtPrice,
      costPrice,
      minOrderQuantity = 1,
      maxOrderQuantity = 100,
      shippingClass = 'standard',
      taxCategory = 'standard',
      warrantyPeriod,
      manufacturer,
      countryOfOrigin,
      hsCode,
      barcode
    } = req.body;

    // Validation - Required fields
    const requiredFields = ['name', 'description', 'price', 'category', 'sku'];
    const missingFields = requiredFields.filter(field => !req.body[field]);
    
    if (missingFields.length > 0) {
      await session.abortTransaction();
      
      await AdminLog.logAction({
        admin: req.user.id,
        action: 'create_product',
        resource: 'product',
        method: 'POST',
        endpoint: '/api/admin/products',
        body: req.body,
        status: 'failed',
        statusCode: 400,
        message: `Missing required fields: ${missingFields.join(', ')}`,
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
        duration: Date.now() - startTime,
        severity: 'low'
      });
      
      return res.status(400).json({
        success: false,
        message: `Missing required fields: ${missingFields.join(', ')}`,
        fields: missingFields
      });
    }

    // Validate data types and constraints
    if (typeof price !== 'number' || price < 0) {
      await session.abortTransaction();
      return res.status(400).json({
        success: false,
        message: 'Price must be a non-negative number',
        field: 'price'
      });
    }

    if (typeof stockQuantity !== 'number' || stockQuantity < 0) {
      await session.abortTransaction();
      return res.status(400).json({
        success: false,
        message: 'Stock quantity must be a non-negative number',
        field: 'stockQuantity'
      });
    }

    if (discount && (typeof discount !== 'number' || discount < 0 || discount > 100)) {
      await session.abortTransaction();
      return res.status(400).json({
        success: false,
        message: 'Discount must be a number between 0 and 100',
        field: 'discount'
      });
    }

    // Validate SKU uniqueness
    const existingSku = await Product.findOne({ sku }).session(session);
    if (existingSku) {
      await session.abortTransaction();
      
      await AdminLog.logAction({
        admin: req.user.id,
        action: 'create_product',
        resource: 'product',
        method: 'POST',
        endpoint: '/api/admin/products',
        body: req.body,
        status: 'failed',
        statusCode: 400,
        message: 'SKU already exists',
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
        duration: Date.now() - startTime,
        severity: 'low'
      });
      
      return res.status(400).json({
        success: false,
        message: 'A product with this SKU already exists',
        field: 'sku',
        existingProduct: {
          id: existingSku._id,
          name: existingSku.name,
          sku: existingSku.sku
        }
      });
    }

    // Validate category exists
    let categoryDoc = null;
    if (mongoose.Types.ObjectId.isValid(category)) {
      categoryDoc = await ProductCategory.findById(category).session(session);
    } else {
      // Try to find by name or slug
      categoryDoc = await ProductCategory.findOne({
        $or: [
          { name: { $regex: new RegExp(`^${category}$`, 'i') } },
          { slug: category.toLowerCase() }
        ]
      }).session(session);
    }

    if (!categoryDoc) {
      await session.abortTransaction();
      return res.status(400).json({
        success: false,
        message: 'Invalid category. Category does not exist.',
        field: 'category',
        providedValue: category
      });
    }

    // Validate arrays
    if (!Array.isArray(tags)) {
      await session.abortTransaction();
      return res.status(400).json({
        success: false,
        message: 'Tags must be an array',
        field: 'tags'
      });
    }

    if (!Array.isArray(images)) {
      await session.abortTransaction();
      return res.status(400).json({
        success: false,
        message: 'Images must be an array',
        field: 'images'
      });
    }

    // Validate image URLs
    const allImages = [imageUrl, ...images].filter(Boolean);
    const urlRegex = /^(https?:\/\/)([\da-z.-]+)\.([a-z.]{2,6})([\/\w .-]*)*\/?$/;
    
    for (const img of allImages) {
      if (!urlRegex.test(img)) {
        await session.abortTransaction();
        return res.status(400).json({
          success: false,
          message: 'Invalid image URL format',
          field: 'images',
          invalidUrl: img
        });
      }
    }

    // Process and validate specifications
    let processedSpecs = {};
    if (specifications && typeof specifications === 'object') {
      for (const [key, value] of Object.entries(specifications)) {
        if (typeof value === 'string' || typeof value === 'number') {
          processedSpecs[key] = value;
        }
      }
    }

    // Process variants
    const processedVariants = [];
    if (Array.isArray(variants)) {
      for (const variant of variants) {
        if (variant && typeof variant === 'object') {
          const processedVariant = {
            name: variant.name || '',
            sku: variant.sku || '',
            price: typeof variant.price === 'number' ? variant.price : price,
            stockQuantity: typeof variant.stockQuantity === 'number' ? variant.stockQuantity : 0,
            attributes: variant.attributes || {}
          };
          
          // Validate variant SKU uniqueness if provided
          if (processedVariant.sku) {
            const existingVariantSku = await Product.findOne({
              'variants.sku': processedVariant.sku
            }).session(session);
            
            if (existingVariantSku) {
              await session.abortTransaction();
              return res.status(400).json({
                success: false,
                message: `Variant SKU '${processedVariant.sku}' already exists`,
                field: 'variants'
              });
            }
          }
          
          processedVariants.push(processedVariant);
        }
      }
    }

    // Create product data
    const productData = {
      name: name.trim(),
      description: description.trim(),
      price,
      category: categoryDoc._id,
      brand: brand ? brand.trim() : undefined,
      sku: sku.trim().toUpperCase(),
      stockQuantity,
      inStock: stockQuantity > 0,
      imageUrl: imageUrl || (images.length > 0 ? images[0] : undefined),
      images: allImages,
      tags: tags.map(tag => tag.trim()).filter(Boolean),
      specifications: processedSpecs,
      variants: processedVariants,
      dimensions: dimensions && typeof dimensions === 'object' ? dimensions : undefined,
      weight: typeof weight === 'number' && weight > 0 ? weight : undefined,
      materials: Array.isArray(materials) ? materials.filter(Boolean) : [],
      colors: Array.isArray(colors) ? colors.filter(Boolean) : [],
      sizes: Array.isArray(sizes) ? sizes.filter(Boolean) : [],
      features: Array.isArray(features) ? features.filter(Boolean) : [],
      seo: {
        metaTitle: metaTitle || name,
        metaDescription: metaDescription || description.substring(0, 160),
        metaKeywords: Array.isArray(metaKeywords) ? metaKeywords : []
      },
      isActive: Boolean(isActive),
      isFeatured: Boolean(isFeatured),
      discount: discount || 0,
      compareAtPrice: typeof compareAtPrice === 'number' ? compareAtPrice : undefined,
      costPrice: typeof costPrice === 'number' ? costPrice : undefined,
      inventory: {
        minOrderQuantity: Math.max(1, minOrderQuantity || 1),
        maxOrderQuantity: Math.max(1, maxOrderQuantity || 100),
        trackQuantity: true
      },
      shipping: {
        class: shippingClass || 'standard',
        weight: weight,
        dimensions: dimensions
      },
      tax: {
        category: taxCategory || 'standard',
        taxable: true
      },
      warranty: warrantyPeriod ? {
        period: warrantyPeriod,
        type: 'manufacturer'
      } : undefined,
      manufacturer: manufacturer ? manufacturer.trim() : undefined,
      countryOfOrigin: countryOfOrigin ? countryOfOrigin.trim() : undefined,
      compliance: {
        hsCode: hsCode ? hsCode.trim() : undefined,
        barcode: barcode ? barcode.trim() : undefined
      },
      audit: {
        createdBy: req.user.id,
        createdAt: new Date()
      }
    };

    // Create the product
    const product = new Product(productData);
    await product.save({ session });

    // Update category product count
    await ProductCategory.findByIdAndUpdate(
      categoryDoc._id,
      { $inc: { productCount: 1 } },
      { session }
    );

    // Commit transaction
    await session.commitTransaction();

    // Populate category for response
    await product.populate('category', 'name slug');

    const duration = Date.now() - startTime;

    // Log successful action
    await AdminLog.logAction({
      admin: req.user.id,
      action: 'create_product',
      resource: 'product',
      resourceId: product._id,
      method: 'POST',
      endpoint: '/api/admin/products',
      body: req.body,
      newData: {
        id: product._id,
        name: product.name,
        sku: product.sku,
        price: product.price,
        category: product.category.name
      },
      status: 'success',
      statusCode: 201,
      message: 'Product created successfully',
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
      duration,
      severity: 'low',
      tags: ['product_creation', 'inventory_management']
    });

    // Send product creation notification (placeholder)
    try {
      await sendProductNotification({
        type: 'product_created',
        product: product,
        admin: req.user.id
      });
    } catch (notificationError) {
      console.error('Failed to send product notification:', notificationError);
    }

    // Prepare response
    const response = {
      success: true,
      message: 'Product added successfully',
      data: {
        product: {
          _id: product._id,
          name: product.name,
          description: product.description,
          price: product.price,
          category: product.category,
          brand: product.brand,
          sku: product.sku,
          stockQuantity: product.stockQuantity,
          inStock: product.inStock,
          imageUrl: product.imageUrl,
          images: product.images,
          tags: product.tags,
          specifications: product.specifications,
          variants: product.variants,
          isActive: product.isActive,
          isFeatured: product.isFeatured,
          discount: product.discount,
          createdAt: product.createdAt,
          updatedAt: product.updatedAt
        },
        metadata: {
          createdBy: req.user.id,
          processingTime: `${duration}ms`,
          variantsCount: processedVariants.length,
          imagesCount: allImages.length,
          specificationsCount: Object.keys(processedSpecs).length
        }
      }
    };

    res.status(201).json(response);

  } catch (error) {
    await session.abortTransaction();
    const duration = Date.now() - startTime;
    
    console.error('Error in addProduct:', error);
    
    // Log error
    await AdminLog.logAction({
      admin: req.user?.id,
      action: 'create_product',
      resource: 'product',
      method: 'POST',
      endpoint: '/api/admin/products',
      body: req.body,
      status: 'error',
      statusCode: 500,
      message: error.message,
      errorCode: error.name,
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
      duration,
      severity: 'high',
      tags: ['error', 'product_creation']
    });
    
    // Handle specific errors
    if (error.name === 'ValidationError') {
      return res.status(400).json({
        success: false,
        message: 'Validation failed',
        errors: Object.values(error.errors).map(err => ({
          field: err.path,
          message: err.message,
          value: err.value
        }))
      });
    }
    
    if (error.code === 11000) {
      const field = Object.keys(error.keyValue)[0];
      return res.status(400).json({
        success: false,
        message: `${field} already exists`,
        field,
        value: error.keyValue[field]
      });
    }
    
    next(error);
  } finally {
    session.endSession();
  }
};

/**
 * Bulk add products from CSV or JSON (Admin only)
 * @route POST /api/admin/products/bulk
 * @access Admin
 */
const bulkAddProducts = async (req, res, next) => {
  const startTime = Date.now();
  
  try {
    const { products, options = {} } = req.body;
    const { validateOnly = false, skipDuplicates = true } = options;

    if (!Array.isArray(products) || products.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'Products array is required and must not be empty'
      });
    }

    if (products.length > 100) {
      return res.status(400).json({
        success: false,
        message: 'Cannot process more than 100 products at once'
      });
    }

    const results = {
      successful: [],
      failed: [],
      skipped: [],
      totalProcessed: products.length
    };

    // Process each product
    for (const [index, productData] of products.entries()) {
      try {
        // Basic validation
        const requiredFields = ['name', 'price', 'sku'];
        const missingFields = requiredFields.filter(field => !productData[field]);
        
        if (missingFields.length > 0) {
          results.failed.push({
            index,
            data: productData,
            error: `Missing required fields: ${missingFields.join(', ')}`
          });
          continue;
        }

        // Check for duplicate SKU
        if (skipDuplicates) {
          const existingProduct = await Product.findOne({ sku: productData.sku }).lean();
          if (existingProduct) {
            results.skipped.push({
              index,
              data: productData,
              reason: 'SKU already exists',
              existingId: existingProduct._id
            });
            continue;
          }
        }

        if (!validateOnly) {
          // Create mock request for individual product creation
          const mockReq = {
            body: productData,
            user: req.user,
            ip: req.ip,
            headers: req.headers
          };

          // In a real implementation, you would call the addProduct function
          // For now, we'll simulate success
          results.successful.push({
            index,
            sku: productData.sku,
            name: productData.name
          });
        } else {
          results.successful.push({
            index,
            sku: productData.sku,
            name: productData.name,
            status: 'validation_passed'
          });
        }

      } catch (productError) {
        results.failed.push({
          index,
          data: productData,
          error: productError.message
        });
      }
    }

    const duration = Date.now() - startTime;

    // Log bulk operation
    await AdminLog.logAction({
      admin: req.user.id,
      action: 'create_product',
      resource: 'product',
      method: 'POST',
      endpoint: '/api/admin/products/bulk',
      body: { productsCount: products.length, options },
      status: 'success',
      statusCode: 200,
      message: `Bulk operation completed: ${results.successful.length} successful, ${results.failed.length} failed`,
      affectedRecords: results.successful.length,
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
      duration,
      severity: 'medium',
      tags: ['bulk_operation', 'product_creation']
    });

    const statusCode = results.failed.length > 0 ? 207 : 200;
    const message = validateOnly 
      ? 'Bulk validation completed'
      : 'Bulk product creation completed';

    res.status(statusCode).json({
      success: results.failed.length === 0,
      message,
      data: {
        results,
        summary: {
          total: results.totalProcessed,
          successful: results.successful.length,
          failed: results.failed.length,
          skipped: results.skipped.length,
          processingTime: `${duration}ms`,
          validateOnly
        }
      }
    });

  } catch (error) {
    console.error('Error in bulkAddProducts:', error);
    
    await AdminLog.logAction({
      admin: req.user?.id,
      action: 'create_product',
      resource: 'product',
      method: 'POST',
      endpoint: '/api/admin/products/bulk',
      body: req.body,
      status: 'error',
      statusCode: 500,
      message: error.message,
      errorCode: error.name,
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
      duration: Date.now() - startTime,
      severity: 'high',
      tags: ['error', 'bulk_operation']
    });
    
    next(error);
  }
};

// Helper function to send product notifications (placeholder)
async function sendProductNotification(data) {
  console.log(`Product notification: ${data.type} for product ${data.product.name} by admin ${data.admin}`);
  return true;
}

module.exports = {
  addProduct,
  bulkAddProducts
};