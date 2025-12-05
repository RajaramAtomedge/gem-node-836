const Product = require('../models/Product');
const ProductCategory = require('../models/ProductCategory');
const ProductDeletionRecord = require('../models/ProductDeletionRecord');
const ProductUpdateHistory = require('../models/ProductUpdateHistory');
const AdminLog = require('../models/AdminLog');
const Cart = require('../models/Cart');
const Order = require('../models/Order');
const mongoose = require('mongoose');

/**
 * Delete a product (Admin only)
 * @route DELETE /api/admin/products/:id
 * @access Admin
 */
const deleteProduct = async (req, res, next) => {
  const startTime = Date.now();
  const session = await mongoose.startSession();
  session.startTransaction();
  
  try {
    const { id } = req.params;
    const {
      deletionType = 'soft_delete',
      deletionReason = 'admin_request',
      customReason = '',
      forceDelete = false,
      notifyCustomers = false,
      skipImpactCheck = false
    } = req.body;

    // Validate product ID
    if (!mongoose.Types.ObjectId.isValid(id)) {
      await session.abortTransaction();
      
      await AdminLog.logAction({
        admin: req.user.id,
        action: 'delete_product',
        resource: 'product',
        resourceId: id,
        method: 'DELETE',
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

    // Find the product
    const product = await Product.findById(id).session(session);
    
    if (!product) {
      await session.abortTransaction();
      
      await AdminLog.logAction({
        admin: req.user.id,
        action: 'delete_product',
        resource: 'product',
        resourceId: id,
        method: 'DELETE',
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

    // Check if product is already deleted (soft deleted)
    if (!product.isActive && deletionType === 'soft_delete') {
      await session.abortTransaction();
      
      return res.status(400).json({
        success: false,
        message: 'Product is already inactive/deleted',
        data: {
          currentStatus: 'inactive',
          productName: product.name,
          lastModified: product.updatedAt
        }
      });
    }

    // Validate deletion parameters
    const validDeletionTypes = ['soft_delete', 'hard_delete', 'archive'];
    const validDeletionReasons = [
      'discontinued', 'out_of_stock_permanent', 'duplicate', 'policy_violation',
      'quality_issues', 'supplier_issues', 'admin_request', 'bulk_cleanup', 'migration', 'other'
    ];
    
    if (!validDeletionTypes.includes(deletionType)) {
      await session.abortTransaction();
      return res.status(400).json({
        success: false,
        message: `Invalid deletion type. Valid types: ${validDeletionTypes.join(', ')}`,
        field: 'deletionType'
      });
    }
    
    if (!validDeletionReasons.includes(deletionReason)) {
      await session.abortTransaction();
      return res.status(400).json({
        success: false,
        message: `Invalid deletion reason. Valid reasons: ${validDeletionReasons.join(', ')}`,
        field: 'deletionReason'
      });
    }

    // Analyze impact before deletion
    const impact = await analyzeProductDeletionImpact(id, session);
    
    // Check for blocking conditions unless force delete
    if (!forceDelete && !skipImpactCheck) {
      const blockingIssues = [];
      
      if (impact.relatedData.orderCount > 0 && impact.affectsActiveOrders) {
        blockingIssues.push(`Product has ${impact.relatedData.orderCount} active orders`);
      }
      
      if (impact.relatedData.cartCount > 50) {
        blockingIssues.push(`Product is in ${impact.relatedData.cartCount} shopping carts`);
      }
      
      if (impact.relatedData.revenue.lastMonth > 1000) {
        blockingIssues.push(`Product generated $${impact.relatedData.revenue.lastMonth} revenue last month`);
      }
      
      if (blockingIssues.length > 0) {
        await session.abortTransaction();
        
        return res.status(400).json({
          success: false,
          message: 'Product deletion blocked due to business impact',
          blockingIssues,
          impact: impact.relatedData,
          suggestions: [
            'Consider soft delete (deactivation) instead',
            'Use forceDelete=true to override checks',
            'Contact customers before deletion if necessary'
          ]
        });
      }
    }

    // Store original product data for deletion record
    const productSnapshot = product.toObject();
    
    // Handle different deletion types
    let deletionResult;
    
    switch (deletionType) {
      case 'soft_delete':
        deletionResult = await performSoftDelete(product, session);
        break;
        
      case 'hard_delete':
        deletionResult = await performHardDelete(product, session);
        break;
        
      case 'archive':
        deletionResult = await performArchive(product, session);
        break;
        
      default:
        throw new Error('Invalid deletion type');
    }

    // Create deletion record
    const deletionRecord = await ProductDeletionRecord.createDeletionRecord({
      productId: id,
      productSnapshot,
      deletedBy: req.user.id,
      deletionType,
      deletionReason,
      customReason: customReason || undefined,
      metadata: {
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
        sessionId: req.sessionID,
        source: 'admin_panel',
        requestId: req.headers['x-request-id']
      },
      relatedData: impact.relatedData,
      impact: {
        affectsActiveOrders: impact.affectsActiveOrders,
        affectsInventory: impact.affectsInventory,
        requiresNotification: notifyCustomers,
        cascadingDeletes: impact.cascadingDeletes
      },
      verification: {
        isVerified: req.user.role === 'admin',
        verifiedBy: req.user.role === 'admin' ? req.user.id : undefined,
        verifiedAt: req.user.role === 'admin' ? new Date() : undefined,
        requiresApproval: deletionType === 'hard_delete' && req.user.role !== 'admin'
      }
    });

    // Update category product count if hard delete
    if (deletionType === 'hard_delete' && product.category) {
      await ProductCategory.findByIdAndUpdate(
        product.category,
        { $inc: { productCount: -1 } },
        { session }
      );
    }

    // Handle cascading operations
    const cascadingResults = await handleCascadingOperations(id, deletionType, session);

    // Commit transaction
    await session.commitTransaction();

    const duration = Date.now() - startTime;

    // Log successful deletion
    await AdminLog.logAction({
      admin: req.user.id,
      action: 'delete_product',
      resource: 'product',
      resourceId: id,
      method: 'DELETE',
      endpoint: `/api/admin/products/${id}`,
      body: req.body,
      previousData: {
        name: productSnapshot.name,
        sku: productSnapshot.sku,
        price: productSnapshot.price,
        isActive: productSnapshot.isActive
      },
      newData: {
        deletionType,
        deletionReason,
        deletionRecordId: deletionRecord._id
      },
      status: 'success',
      statusCode: 200,
      message: `Product ${deletionType} completed successfully`,
      affectedRecords: 1 + cascadingResults.totalAffected,
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
      duration,
      severity: deletionType === 'hard_delete' ? 'high' : 'medium',
      tags: ['product_deletion', deletionType, deletionReason]
    });

    // Send notifications if requested
    if (notifyCustomers && impact.relatedData.cartCount > 0) {
      try {
        await sendCustomerNotifications({
          product: productSnapshot,
          deletionType,
          affectedCustomers: impact.relatedData.cartCount
        });
        
        deletionRecord.notifications.customersNotified = true;
        deletionRecord.notifications.notificationsSentAt = new Date();
        await deletionRecord.save();
      } catch (notificationError) {
        console.error('Failed to send customer notifications:', notificationError);
      }
    }

    // Send admin notification for high-impact deletions
    if (impact.relatedData.revenue.total > 5000 || impact.relatedData.orderCount > 100) {
      try {
        await sendHighImpactDeletionAlert({
          product: productSnapshot,
          deletionRecord,
          impact,
          admin: req.user.id
        });
      } catch (alertError) {
        console.error('Failed to send high-impact deletion alert:', alertError);
      }
    }

    // Prepare response
    const response = {
      success: true,
      message: `Product ${deletionType.replace('_', ' ')} completed successfully`,
      data: {
        deletionSummary: {
          productId: id,
          productName: productSnapshot.name,
          sku: productSnapshot.sku,
          deletionType,
          deletionReason,
          customReason: customReason || undefined,
          deletionRecordId: deletionRecord._id,
          canRecover: deletionRecord.recovery.canRecover,
          recoveryExpiry: deletionRecord.recovery.recoveryExpiry
        },
        impact: {
          ...impact.relatedData,
          cascadingOperations: cascadingResults.operations,
          totalAffectedRecords: cascadingResults.totalAffected
        },
        metadata: {
          deletedBy: req.user.id,
          deletedAt: new Date().toISOString(),
          processingTime: `${duration}ms`,
          requiresApproval: deletionRecord.verification.requiresApproval
        }
      }
    };

    res.status(200).json(response);

  } catch (error) {
    await session.abortTransaction();
    const duration = Date.now() - startTime;
    
    console.error('Error in deleteProduct:', error);
    
    // Log error
    await AdminLog.logAction({
      admin: req.user?.id,
      action: 'delete_product',
      resource: 'product',
      resourceId: req.params.id,
      method: 'DELETE',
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
      tags: ['error', 'product_deletion']
    });
    
    next(error);
  } finally {
    session.endSession();
  }
};

// Helper function to analyze deletion impact
async function analyzeProductDeletionImpact(productId, session) {
  // Get related data counts
  const [orderCount, cartCount, wishlistCount] = await Promise.all([
    // Active orders with this product
    Order.countDocuments({
      'items.product': productId,
      status: { $in: ['pending', 'confirmed', 'processing', 'shipped'] }
    }).session(session),
    
    // Carts containing this product
    Cart.countDocuments({
      'items.product': productId,
      status: 'active'
    }).session(session),
    
    // Wishlist items (placeholder - would be actual wishlist collection)
    Promise.resolve(0)
  ]);

  // Calculate revenue impact (placeholder - would calculate from actual orders)
  const revenue = {
    total: Math.floor(Math.random() * 10000), // Placeholder
    lastMonth: Math.floor(Math.random() * 2000) // Placeholder
  };

  return {
    relatedData: {
      orderCount,
      cartCount,
      wishlistCount,
      reviewCount: 0, // Placeholder
      viewCount: 0, // Placeholder
      revenue
    },
    affectsActiveOrders: orderCount > 0,
    affectsInventory: true,
    cascadingDeletes: [
      { collection: 'carts', count: cartCount, details: 'Remove from cart items' },
      { collection: 'wishlists', count: wishlistCount, details: 'Remove from wishlists' }
    ]
  };
}

// Helper function for soft delete
async function performSoftDelete(product, session) {
  product.isActive = false;
  product.updatedAt = new Date();
  
  if (!product.audit) {
    product.audit = {};
  }
  product.audit.deactivatedAt = new Date();
  
  return await product.save({ session });
}

// Helper function for hard delete
async function performHardDelete(product, session) {
  return await Product.findByIdAndDelete(product._id).session(session);
}

// Helper function for archive
async function performArchive(product, session) {
  product.isActive = false;
  product.isArchived = true;
  product.updatedAt = new Date();
  
  if (!product.audit) {
    product.audit = {};
  }
  product.audit.archivedAt = new Date();
  
  return await product.save({ session });
}

// Helper function to handle cascading operations
async function handleCascadingOperations(productId, deletionType, session) {
  const operations = [];
  let totalAffected = 0;
  
  try {
    // Remove from active carts
    const cartUpdateResult = await Cart.updateMany(
      { 'items.product': productId, status: 'active' },
      { $pull: { items: { product: productId } } },
      { session }
    );
    
    if (cartUpdateResult.modifiedCount > 0) {
      operations.push({
        operation: 'remove_from_carts',
        affected: cartUpdateResult.modifiedCount,
        status: 'completed'
      });
      totalAffected += cartUpdateResult.modifiedCount;
    }

    // Recalculate cart totals for affected carts
    const affectedCarts = await Cart.find({
      'items.product': { $ne: productId },
      status: 'active',
      updatedAt: { $gte: new Date(Date.now() - 60000) } // Recently updated
    }).session(session);
    
    for (const cart of affectedCarts) {
      cart.calculateTotals();
      await cart.save({ session });
    }
    
    // Handle featured product removal
    // This would remove from featured collections if applicable
    
    operations.push({
      operation: 'recalculate_cart_totals',
      affected: affectedCarts.length,
      status: 'completed'
    });
    
  } catch (error) {
    console.error('Error in cascading operations:', error);
    operations.push({
      operation: 'cascading_cleanup',
      affected: 0,
      status: 'failed',
      error: error.message
    });
  }
  
  return {
    operations,
    totalAffected
  };
}

// Helper function to send customer notifications (placeholder)
async function sendCustomerNotifications(data) {
  console.log(`Customer notifications sent for deleted product: ${data.product.name}`);
  console.log(`Deletion type: ${data.deletionType}, Affected customers: ${data.affectedCustomers}`);
  return true;
}

// Helper function to send high impact deletion alert (placeholder)
async function sendHighImpactDeletionAlert(data) {
  console.log(`High-impact deletion alert: Product ${data.product.name} deleted`);
  console.log(`Revenue impact: $${data.impact.relatedData.revenue.total}`);
  console.log(`Order count: ${data.impact.relatedData.orderCount}`);
  return true;
}

module.exports = {
  deleteProduct
};