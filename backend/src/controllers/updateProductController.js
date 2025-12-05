const Product = require('../models/Product');
const ProductCategory = require('../models/ProductCategory');
const ProductUpdateHistory = require('../models/ProductUpdateHistory');
const AdminLog = require('../models/AdminLog');
const mongoose = require('mongoose');

/**
 * Update a product (Admin only)
 * @route PUT /api/admin/products/:id
 * @access Admin
 */
const updateProduct = async (req, res, next) => {
  const startTime = Date.now();
  const session = await mongoose.startSession();
  session.startTransaction();
  
  try {
    const { id } = req.params;
    const updateData = req.body;
    const { changeReason, forceUpdate = false } = updateData;
    
    // Remove meta fields from update data
    delete updateData.changeReason;
    delete updateData.forceUpdate;

    // Validate product ID
    if (!mongoose.Types.ObjectId.isValid(id)) {
      await session.abortTransaction();
      
      await AdminLog.logAction({
        admin: req.user.id,
        action: 'update_product',
        resource: 'product',
        resourceId: id,
        method: 'PUT',
        endpoint: `/api/admin/products/${id}`,
        body: req.body,
        status: 'failed',
        statusCode: 400,
        message: 'Invalid product ID format',
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
        duration: Date.now() - startTime,
        severity: 'low'
      });
      
      return res.status(400).json({
        success: false,
        message: 'Invalid product ID format',
        field: 'id'
      });
    }

    // Find existing product
    const existingProduct = await Product.findById(id).session(session);
    
    if (!existingProduct) {
      await session.abortTransaction();
      
      await AdminLog.logAction({
        admin: req.user.id,
        action: 'update_product',
        resource: 'product',
        resourceId: id,
        method: 'PUT',
        endpoint: `/api/admin/products/${id}`,
        body: req.body,
        status: 'failed',
        statusCode: 404,
        message: 'Product not found',
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
        duration: Date.now() - startTime,
        severity: 'low'
      });
      
      return res.status(404).json({
        success: false,
        message: 'Product not found'
      });
    }

    // Store original data for history
    const originalData = existingProduct.toObject();
    
    // Validate update data
    const validation = await validateUpdateData(updateData, existingProduct, session);
    if (!validation.isValid && !forceUpdate) {
      await session.abortTransaction();
      
      await AdminLog.logAction({
        admin: req.user.id,
        action: 'update_product',
        resource: 'product',
        resourceId: id,
        method: 'PUT',
        endpoint: `/api/admin/products/${id}`,
        body: req.body,
        status: 'failed',
        statusCode: 400,
        message: 'Validation failed',
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
        duration: Date.now() - startTime,
        severity: 'low'
      });
      
      return res.status(400).json({
        success: false,
        message: 'Validation failed',
        errors: validation.errors,
        warnings: validation.warnings
      });
    }

    // Prepare update data with validation
    const processedUpdateData = await processUpdateData(updateData, existingProduct, session);
    
    // Detect changes
    const changes = detectChanges(originalData, processedUpdateData);
    
    if (changes.fieldsModified.length === 0 && changes.addedFields.length === 0 && changes.removedFields.length === 0) {
      await session.abortTransaction();
      
      return res.status(400).json({
        success: false,
        message: 'No changes detected',
        data: {
          currentProduct: existingProduct,
          providedData: updateData
        }
      });
    }

    // Determine update type
    const updateType = determineUpdateType(changes);
    
    // Calculate impact
    const impact = calculateUpdateImpact(changes);

    // Increment version
    const newVersion = (existingProduct.version || 1) + 1;
    processedUpdateData.version = newVersion;
    processedUpdateData.updatedAt = new Date();
    
    // Set audit fields
    if (!processedUpdateData.audit) {
      processedUpdateData.audit = existingProduct.audit || {};
    }
    processedUpdateData.audit.lastModifiedBy = req.user.id;
    processedUpdateData.audit.lastModifiedAt = new Date();
    
    // Update the product
    Object.assign(existingProduct, processedUpdateData);
    
    // Handle special fields
    if (processedUpdateData.stockQuantity !== undefined) {
      existingProduct.inStock = processedUpdateData.stockQuantity > 0;
    }
    
    // Save updated product
    const updatedProduct = await existingProduct.save({ session });

    // Create update history record
    await ProductUpdateHistory.recordUpdate({
      productId: id,
      userId: req.user.id,
      version: newVersion,
      updateType,
      changes,
      previousData: originalData,
      newData: updatedProduct.toObject(),
      changeReason: changeReason || 'No reason provided',
      metadata: {
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
        sessionId: req.sessionID,
        source: 'admin_panel'
      },
      validation: {
        isValid: validation.isValid,
        errors: validation.errors,
        warnings: validation.warnings
      },
      impact
    });

    // Update category if changed
    if (changes.fieldsModified.some(change => change.field === 'category')) {
      const oldCategoryId = originalData.category;
      const newCategoryId = processedUpdateData.category;
      
      if (oldCategoryId && oldCategoryId.toString() !== newCategoryId.toString()) {
        await ProductCategory.findByIdAndUpdate(
          oldCategoryId,
          { $inc: { productCount: -1 } },
          { session }
        );
        
        await ProductCategory.findByIdAndUpdate(
          newCategoryId,
          { $inc: { productCount: 1 } },
          { session }
        );
      }
    }

    // Commit transaction
    await session.commitTransaction();

    // Populate for response
    await updatedProduct.populate([
      {
        path: 'category',
        select: 'name slug'
      }
    ]);

    const duration = Date.now() - startTime;

    // Log successful update
    await AdminLog.logAction({
      admin: req.user.id,
      action: 'update_product',
      resource: 'product',
      resourceId: id,
      method: 'PUT',
      endpoint: `/api/admin/products/${id}`,
      body: req.body,
      previousData: {
        name: originalData.name,
        sku: originalData.sku,
        price: originalData.price,
        version: originalData.version
      },
      newData: {
        name: updatedProduct.name,
        sku: updatedProduct.sku,
        price: updatedProduct.price,
        version: updatedProduct.version
      },
      status: 'success',
      statusCode: 200,
      message: `Product updated successfully. ${changes.fieldsModified.length} fields modified`,
      affectedRecords: 1,
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
      duration,
      severity: impact.affectsPrice || impact.affectsStock ? 'medium' : 'low',
      tags: ['product_update', updateType, ...(impact.affectsPrice ? ['price_change'] : []), ...(impact.affectsStock ? ['stock_change'] : [])]
    });

    // Send update notification if significant changes
    if (impact.affectsPrice || impact.affectsStock || impact.affectsVisibility) {
      try {
        await sendProductUpdateNotification({
          product: updatedProduct,
          changes,
          impact,
          admin: req.user.id
        });
      } catch (notificationError) {
        console.error('Failed to send product update notification:', notificationError);
      }
    }

    // Prepare response
    const response = {
      success: true,
      message: 'Product updated successfully',
      data: {
        product: {
          _id: updatedProduct._id,
          name: updatedProduct.name,
          description: updatedProduct.description,
          price: updatedProduct.price,
          category: updatedProduct.category,
          brand: updatedProduct.brand,
          sku: updatedProduct.sku,
          stockQuantity: updatedProduct.stockQuantity,
          inStock: updatedProduct.inStock,
          imageUrl: updatedProduct.imageUrl,
          images: updatedProduct.images,
          tags: updatedProduct.tags,
          specifications: updatedProduct.specifications,
          variants: updatedProduct.variants,
          isActive: updatedProduct.isActive,
          isFeatured: updatedProduct.isFeatured,
          discount: updatedProduct.discount,
          version: updatedProduct.version,
          createdAt: updatedProduct.createdAt,
          updatedAt: updatedProduct.updatedAt
        },
        updateSummary: {
          version: {
            previous: originalData.version || 1,
            current: newVersion
          },
          changes: {
            fieldsModified: changes.fieldsModified.length,
            fieldsAdded: changes.addedFields.length,
            fieldsRemoved: changes.removedFields.length,
            totalChanges: changes.fieldsModified.length + changes.addedFields.length + changes.removedFields.length
          },
          impact,
          updateType,
          changeReason: changeReason || 'No reason provided'
        },
        metadata: {
          updatedBy: req.user.id,
          processingTime: `${duration}ms`,
          timestamp: new Date().toISOString()
        }
      }
    };

    // Include validation warnings if any
    if (validation.warnings && validation.warnings.length > 0) {
      response.warnings = validation.warnings;
    }

    res.status(200).json(response);

  } catch (error) {
    await session.abortTransaction();
    const duration = Date.now() - startTime;
    
    console.error('Error in updateProduct:', error);
    
    // Log error
    await AdminLog.logAction({
      admin: req.user?.id,
      action: 'update_product',
      resource: 'product',
      resourceId: req.params.id,
      method: 'PUT',
      endpoint: `/api/admin/products/${req.params.id}`,
      body: req.body,
      status: 'error',
      statusCode: 500,
      message: error.message,
      errorCode: error.name,
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
      duration,
      severity: 'high',
      tags: ['error', 'product_update']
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

// Helper function to validate update data
async function validateUpdateData(updateData, existingProduct, session) {
  const errors = [];
  const warnings = [];
  
  // Price validation
  if (updateData.price !== undefined) {
    if (typeof updateData.price !== 'number' || updateData.price < 0) {
      errors.push({
        field: 'price',
        message: 'Price must be a non-negative number',
        code: 'INVALID_PRICE'
      });
    } else {
      // Check for significant price changes
      const priceChange = Math.abs(updateData.price - existingProduct.price) / existingProduct.price;
      if (priceChange > 0.5) { // 50% change
        warnings.push({
          field: 'price',
          message: 'Price change exceeds 50%, please verify',
          code: 'SIGNIFICANT_PRICE_CHANGE'
        });
      }
    }
  }
  
  // SKU validation
  if (updateData.sku && updateData.sku !== existingProduct.sku) {
    const existingSku = await Product.findOne({
      sku: updateData.sku,
      _id: { $ne: existingProduct._id }
    }).session(session);
    
    if (existingSku) {
      errors.push({
        field: 'sku',
        message: 'SKU already exists',
        code: 'DUPLICATE_SKU'
      });
    }
  }
  
  // Stock validation
  if (updateData.stockQuantity !== undefined) {
    if (typeof updateData.stockQuantity !== 'number' || updateData.stockQuantity < 0) {
      errors.push({
        field: 'stockQuantity',
        message: 'Stock quantity must be a non-negative number',
        code: 'INVALID_STOCK'
      });
    }
  }
  
  // Category validation
  if (updateData.category) {
    let categoryExists = false;
    
    if (mongoose.Types.ObjectId.isValid(updateData.category)) {
      const category = await ProductCategory.findById(updateData.category).session(session);
      categoryExists = !!category;
    }
    
    if (!categoryExists) {
      errors.push({
        field: 'category',
        message: 'Category does not exist',
        code: 'INVALID_CATEGORY'
      });
    }
  }
  
  return {
    isValid: errors.length === 0,
    errors,
    warnings
  };
}

// Helper function to process update data
async function processUpdateData(updateData, existingProduct, session) {
  const processedData = { ...updateData };
  
  // Process category
  if (processedData.category && !mongoose.Types.ObjectId.isValid(processedData.category)) {
    const category = await ProductCategory.findOne({
      $or: [
        { name: { $regex: new RegExp(`^${processedData.category}$`, 'i') } },
        { slug: processedData.category.toLowerCase() }
      ]
    }).session(session);
    
    if (category) {
      processedData.category = category._id;
    }
  }
  
  // Process arrays - ensure they are arrays
  if (processedData.tags && !Array.isArray(processedData.tags)) {
    processedData.tags = [];
  }
  
  if (processedData.images && !Array.isArray(processedData.images)) {
    processedData.images = [];
  }
  
  // Process specifications
  if (processedData.specifications && typeof processedData.specifications === 'object') {
    const cleanSpecs = {};
    for (const [key, value] of Object.entries(processedData.specifications)) {
      if (value !== null && value !== undefined && value !== '') {
        cleanSpecs[key] = value;
      }
    }
    processedData.specifications = cleanSpecs;
  }
  
  // Clean up null/undefined values
  Object.keys(processedData).forEach(key => {
    if (processedData[key] === null || processedData[key] === undefined) {
      delete processedData[key];
    }
  });
  
  return processedData;
}

// Helper function to detect changes
function detectChanges(originalData, updateData) {
  const changes = {
    fieldsModified: [],
    addedFields: [],
    removedFields: []
  };
  
  // Fields to exclude from comparison
  const excludeFields = ['_id', '__v', 'createdAt', 'updatedAt', 'version', 'audit'];
  
  // Check for modified and added fields
  for (const [key, newValue] of Object.entries(updateData)) {
    if (excludeFields.includes(key)) continue;
    
    const oldValue = originalData[key];
    
    if (oldValue === undefined) {
      changes.addedFields.push({
        field: key,
        value: newValue
      });
    } else if (!deepEqual(oldValue, newValue)) {
      changes.fieldsModified.push({
        field: key,
        previousValue: oldValue,
        newValue: newValue,
        dataType: typeof newValue
      });
    }
  }
  
  return changes;
}

// Helper function for deep comparison
function deepEqual(a, b) {
  if (a === b) return true;
  if (a == null || b == null) return false;
  if (typeof a !== typeof b) return false;
  
  if (typeof a === 'object') {
    if (Array.isArray(a) !== Array.isArray(b)) return false;
    
    if (Array.isArray(a)) {
      if (a.length !== b.length) return false;
      return a.every((val, i) => deepEqual(val, b[i]));
    }
    
    const keysA = Object.keys(a);
    const keysB = Object.keys(b);
    
    if (keysA.length !== keysB.length) return false;
    
    return keysA.every(key => deepEqual(a[key], b[key]));
  }
  
  return false;
}

// Helper function to determine update type
function determineUpdateType(changes) {
  const priceFields = ['price', 'compareAtPrice', 'costPrice', 'discount'];
  const inventoryFields = ['stockQuantity', 'inStock'];
  const imageFields = ['imageUrl', 'images'];
  const basicFields = ['name', 'description', 'brand'];
  const seoFields = ['metaTitle', 'metaDescription', 'metaKeywords'];
  
  const modifiedFields = changes.fieldsModified.map(change => change.field);
  
  if (modifiedFields.some(field => priceFields.includes(field))) {
    return 'pricing';
  }
  
  if (modifiedFields.some(field => inventoryFields.includes(field))) {
    return 'inventory';
  }
  
  if (modifiedFields.some(field => imageFields.includes(field))) {
    return 'images';
  }
  
  if (modifiedFields.some(field => seoFields.includes(field))) {
    return 'seo';
  }
  
  if (modifiedFields.some(field => basicFields.includes(field))) {
    return 'basic_info';
  }
  
  if (modifiedFields.includes('specifications')) {
    return 'specifications';
  }
  
  if (modifiedFields.includes('variants')) {
    return 'variants';
  }
  
  if (modifiedFields.includes('isActive') || modifiedFields.includes('isFeatured')) {
    return 'status_change';
  }
  
  return 'full_update';
}

// Helper function to calculate update impact
function calculateUpdateImpact(changes) {
  const modifiedFields = changes.fieldsModified.map(change => change.field);
  
  return {
    affectsPrice: modifiedFields.some(field => 
      ['price', 'compareAtPrice', 'discount'].includes(field)
    ),
    affectsStock: modifiedFields.some(field => 
      ['stockQuantity', 'inStock'].includes(field)
    ),
    affectsVisibility: modifiedFields.some(field => 
      ['isActive', 'isFeatured', 'category'].includes(field)
    ),
    requiresReindex: modifiedFields.some(field => 
      ['name', 'description', 'tags', 'category', 'specifications'].includes(field)
    )
  };
}

// Helper function to send product update notification (placeholder)
async function sendProductUpdateNotification(data) {
  console.log(`Product update notification: ${data.product.name} updated by admin ${data.admin}`);
  console.log('Changes:', data.changes.fieldsModified.map(c => c.field).join(', '));
  console.log('Impact:', data.impact);
  return true;
}

module.exports = {
  updateProduct
};